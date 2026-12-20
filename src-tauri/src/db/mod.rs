pub mod migrations;
pub mod models;
pub mod phase2;

use chrono::Utc;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension, Row};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use thiserror::Error;

pub use models::*;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("serialization error: {0}")]
    Json(#[from] serde_json::Error),
}

pub struct LibraryDb {
    pub(crate) conn: Mutex<Connection>,
}

impl LibraryDb {
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrations::run_migrations(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn open_in_memory() -> Result<Self, DbError> {
        let mut conn = Connection::open_in_memory()?;
        migrations::run_migrations(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn schema_version(&self) -> Result<i32, DbError> {
        let conn = self.conn.lock();
        let v: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        Ok(v)
    }

    pub fn add_folder(&self, path: &str) -> Result<FolderRecord, DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "INSERT OR IGNORE INTO folders (path, added_at) VALUES (?1, ?2)",
            params![path, now],
        )?;
        let record = conn.query_row(
            "SELECT id, path, added_at, last_scanned_at FROM folders WHERE path = ?1",
            params![path],
            map_folder,
        )?;
        Ok(record)
    }

    pub fn remove_folder(&self, folder_id: i64) -> Result<(), DbError> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        // Remove comics belonging solely to this folder (never deletes files on disk).
        tx.execute(
            "DELETE FROM comics WHERE folder_id = ?1",
            params![folder_id],
        )?;
        tx.execute("DELETE FROM folders WHERE id = ?1", params![folder_id])?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_folders(&self) -> Result<Vec<FolderRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, path, added_at, last_scanned_at FROM folders ORDER BY added_at ASC",
        )?;
        let rows = stmt
            .query_map([], map_folder)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn touch_folder_scanned(&self, folder_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "UPDATE folders SET last_scanned_at = ?1 WHERE id = ?2",
            params![now, folder_id],
        )?;
        Ok(())
    }

    /// Inserts or updates a scanned comic. If the path is new but matches an existing
    /// missing comic by `content_hash`, re-links the record so reading progress and
    /// bookmarks survive file moves or renames.
    pub fn upsert_comic_from_scan(
        &self,
        input: &ScannedComicInput,
    ) -> Result<ComicRecord, DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();

        // 1. Existing record at exact path
        let existing_by_path: Option<i64> = conn
            .query_row(
                "SELECT id FROM comics WHERE path = ?1",
                params![input.path],
                |r| r.get(0),
            )
            .optional()?;

        let target_id = if let Some(id) = existing_by_path {
            conn.execute(
                r#"UPDATE comics SET
                    folder_id = COALESCE(?1, folder_id),
                    file_name = ?2,
                    format = ?3,
                    file_size = ?4,
                    modified_time = ?5,
                    content_hash = ?6,
                    title = ?7,
                    series = ?8,
                    issue_number = ?9,
                    year = ?10,
                    writer = ?11,
                    penciller = ?12,
                    summary = ?13,
                    page_count = CASE WHEN ?14 > 0 THEN ?14 ELSE page_count END,
                    reading_direction = ?15,
                    is_missing = 0,
                    error_message = ?16,
                    updated_at = ?17
                WHERE id = ?18"#,
                params![
                    input.folder_id,
                    input.file_name,
                    input.format,
                    input.file_size,
                    input.modified_time,
                    input.content_hash,
                    input.title,
                    input.series,
                    input.issue_number,
                    input.year,
                    input.writer,
                    input.penciller,
                    input.summary,
                    input.page_count,
                    input.reading_direction,
                    input.error_message,
                    now,
                    id,
                ],
            )?;
            id
        } else {
            // 2. Check for a missing comic with identical content_hash to re-link
            let relink_id: Option<i64> = if !input.content_hash.is_empty() {
                conn.query_row(
                    "SELECT id FROM comics WHERE content_hash = ?1 AND is_missing = 1 ORDER BY updated_at DESC LIMIT 1",
                    params![input.content_hash],
                    |r| r.get(0),
                )
                .optional()?
            } else {
                None
            };

            if let Some(id) = relink_id {
                conn.execute(
                    r#"UPDATE comics SET
                        folder_id = COALESCE(?1, folder_id),
                        path = ?2,
                        file_name = ?3,
                        format = ?4,
                        file_size = ?5,
                        modified_time = ?6,
                        title = ?7,
                        series = ?8,
                        issue_number = ?9,
                        year = ?10,
                        writer = COALESCE(?11, writer),
                        penciller = COALESCE(?12, penciller),
                        summary = COALESCE(?13, summary),
                        page_count = CASE WHEN ?14 > 0 THEN ?14 ELSE page_count END,
                        is_missing = 0,
                        error_message = ?15,
                        updated_at = ?16
                    WHERE id = ?17"#,
                    params![
                        input.folder_id,
                        input.path,
                        input.file_name,
                        input.format,
                        input.file_size,
                        input.modified_time,
                        input.title,
                        input.series,
                        input.issue_number,
                        input.year,
                        input.writer,
                        input.penciller,
                        input.summary,
                        input.page_count,
                        input.error_message,
                        now,
                        id,
                    ],
                )?;
                id
            } else {
                conn.execute(
                    r#"INSERT INTO comics (
                        folder_id, path, file_name, format, file_size, modified_time,
                        content_hash, title, series, issue_number, year,
                        writer, penciller, summary, page_count,
                        current_page, read_status, reading_direction, is_missing,
                        error_message, added_at, updated_at
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6,
                        ?7, ?8, ?9, ?10, ?11,
                        ?12, ?13, ?14, ?15,
                        0, 'unread', ?16, 0,
                        ?17, ?18, ?18
                    )"#,
                    params![
                        input.folder_id,
                        input.path,
                        input.file_name,
                        input.format,
                        input.file_size,
                        input.modified_time,
                        input.content_hash,
                        input.title,
                        input.series,
                        input.issue_number,
                        input.year,
                        input.writer,
                        input.penciller,
                        input.summary,
                        input.page_count,
                        input.reading_direction,
                        input.error_message,
                        now,
                    ],
                )?;
                conn.last_insert_rowid()
            }
        };

        let comic = conn.query_row(
            &format!("{SELECT_COMIC} WHERE id = ?1"),
            params![target_id],
            map_comic,
        )?;
        Ok(comic)
    }

    /// Marks comics in a folder that were not present during the latest scan as missing,
    /// preserving reading progress and bookmarks if the drive or file returns later.
    pub fn mark_missing_comics_in_folder(
        &self,
        folder_id: i64,
        seen_paths: &HashSet<String>,
    ) -> Result<usize, DbError> {
        let mut conn = self.conn.lock();
        let mut stmt = conn.prepare("SELECT id, path FROM comics WHERE folder_id = ?1")?;
        let existing: Vec<(i64, String)> = stmt
            .query_map(params![folder_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let now = Utc::now().timestamp();
        let tx = conn.transaction()?;
        let mut marked = 0usize;
        for (id, path) in existing {
            if !seen_paths.contains(&path) {
                tx.execute(
                    "UPDATE comics SET is_missing = 1, updated_at = ?1 WHERE id = ?2",
                    params![now, id],
                )?;
                marked += 1;
            }
        }
        tx.commit()?;
        Ok(marked)
    }

    /// Marks a single file path as missing (used by file watcher on delete/move).
    pub fn mark_comic_missing_by_path(&self, path: &str) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "UPDATE comics SET is_missing = 1, updated_at = ?1 WHERE path = ?2",
            params![now, path],
        )?;
        Ok(())
    }

    /// Removes a comic record from the library database only (never deletes the file on disk).
    pub fn remove_comic_entry(&self, comic_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM comics WHERE id = ?1", params![comic_id])?;
        Ok(())
    }

    pub fn get_comic(&self, comic_id: i64) -> Result<Option<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                &format!("{SELECT_COMIC} WHERE id = ?1"),
                params![comic_id],
                map_comic,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_comic_metadata(
        &self,
        comic_id: i64,
        series: Option<&str>,
        issue_number: Option<&str>,
        year: Option<i64>,
        writer: Option<&str>,
        penciller: Option<&str>,
        summary: Option<&str>,
    ) -> Result<Option<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE comics
             SET series = COALESCE(?2, series),
                 issue_number = COALESCE(?3, issue_number),
                 year = COALESCE(?4, year),
                 writer = COALESCE(?5, writer),
                 penciller = COALESCE(?6, penciller),
                 summary = COALESCE(?7, summary)
             WHERE id = ?1",
            params![
                comic_id,
                series,
                issue_number,
                year,
                writer,
                penciller,
                summary
            ],
        )?;
        let row = conn
            .query_row(
                &format!("{SELECT_COMIC} WHERE id = ?1"),
                params![comic_id],
                map_comic,
            )
            .optional()?;
        Ok(row)
    }

    pub fn rename_comic(&self, comic_id: i64, title: &str) -> Result<Option<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE comics SET title = ?2 WHERE id = ?1",
            params![comic_id, title],
        )?;
        let row = conn
            .query_row(
                &format!("{SELECT_COMIC} WHERE id = ?1"),
                params![comic_id],
                map_comic,
            )
            .optional()?;
        Ok(row)
    }

    pub fn get_comic_by_path(&self, path: &str) -> Result<Option<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                &format!("{SELECT_COMIC} WHERE path = ?1"),
                params![path],
                map_comic,
            )
            .optional()?;
        Ok(row)
    }

    pub fn list_comics(&self, query: &LibraryQuery) -> Result<Vec<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        let mut sql = String::from(SELECT_COMIC);
        let mut conditions: Vec<String> = Vec::new();
        let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(folder_id) = query.folder_id {
            params_vec.push(Box::new(folder_id));
            conditions.push(format!("comics.folder_id = ?{}", params_vec.len()));
        }

        if let Some(tag_id) = query.tag_id {
            params_vec.push(Box::new(tag_id));
            conditions.push(format!(
                "EXISTS (SELECT 1 FROM comic_tags ct WHERE ct.comic_id = comics.id AND ct.tag_id = ?{})",
                params_vec.len()
            ));
        }

        if let Some(collection_id) = query.collection_id {
            params_vec.push(Box::new(collection_id));
            conditions.push(format!(
                "EXISTS (SELECT 1 FROM collection_comics cc WHERE cc.comic_id = comics.id AND cc.collection_id = ?{})",
                params_vec.len()
            ));
        }

        if let Some(ref filter) = query.filter_status {
            match filter.as_str() {
                "unread" | "reading" | "completed" => {
                    params_vec.push(Box::new(filter.clone()));
                    conditions.push(format!(
                        "read_status = ?{} AND is_missing = 0",
                        params_vec.len()
                    ));
                }
                "missing" => {
                    conditions.push("is_missing = 1".to_string());
                }
                "errors" => {
                    conditions.push("error_message IS NOT NULL".to_string());
                }
                _ => {}
            }
        }

        if let Some(ref search) = query.search {
            let trimmed = search.trim();
            if !trimmed.is_empty() {
                let pattern = format!("%{trimmed}%");
                params_vec.push(Box::new(pattern.clone()));
                let p1 = params_vec.len();
                params_vec.push(Box::new(pattern.clone()));
                let p2 = params_vec.len();
                params_vec.push(Box::new(pattern.clone()));
                let p3 = params_vec.len();
                params_vec.push(Box::new(pattern));
                let p4 = params_vec.len();
                conditions.push(format!(
                    "(title LIKE ?{p1} OR COALESCE(series, '') LIKE ?{p2} OR COALESCE(writer, '') LIKE ?{p3} OR file_name LIKE ?{p4})"
                ));
            }
        }

        if !conditions.is_empty() {
            sql.push_str(" WHERE ");
            sql.push_str(&conditions.join(" AND "));
        }

        let dir = match query.sort_dir.as_deref() {
            Some("asc") => "ASC",
            Some("desc") => "DESC",
            _ => match query.sort_by.as_deref() {
                Some("date_added") | Some("last_read") => "DESC",
                _ => "ASC",
            },
        };

        let order_clause = match query.sort_by.as_deref() {
            Some("date_added") => format!(" ORDER BY added_at {dir}, title COLLATE NOCASE ASC"),
            Some("last_read") => {
                format!(" ORDER BY COALESCE(last_read_at, 0) {dir}, added_at DESC")
            }
            _ => format!(" ORDER BY title COLLATE NOCASE {dir}, id ASC"),
        };
        sql.push_str(&order_clause);

        let mut stmt = conn.prepare(&sql)?;
        let param_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|b| b.as_ref()).collect();
        let rows = stmt
            .query_map(param_refs.as_slice(), map_comic)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn update_reading_progress(
        &self,
        comic_id: i64,
        current_page: i64,
        page_count: Option<i64>,
    ) -> Result<ComicRecord, DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();

        let existing_count: i64 = conn.query_row(
            "SELECT page_count FROM comics WHERE id = ?1",
            params![comic_id],
            |r| r.get(0),
        )?;
        let effective_count = page_count.unwrap_or(existing_count).max(0);
        let clamped_page = if effective_count > 0 {
            current_page.clamp(0, effective_count - 1)
        } else {
            current_page.max(0)
        };

        let status = if effective_count > 0 && clamped_page >= effective_count - 1 {
            "completed"
        } else if clamped_page > 0 {
            "reading"
        } else {
            "unread"
        };

        conn.execute(
            r#"UPDATE comics SET
                current_page = ?1,
                page_count = ?2,
                read_status = ?3,
                last_read_at = ?4,
                updated_at = ?4
            WHERE id = ?5"#,
            params![clamped_page, effective_count, status, now, comic_id],
        )?;

        let record = conn.query_row(
            &format!("{SELECT_COMIC} WHERE id = ?1"),
            params![comic_id],
            map_comic,
        )?;
        Ok(record)
    }

    pub fn update_comic_error(
        &self,
        comic_id: i64,
        error_message: Option<&str>,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "UPDATE comics SET error_message = ?1, updated_at = ?2 WHERE id = ?3",
            params![error_message, now, comic_id],
        )?;
        Ok(())
    }

    pub fn update_comic_page_count(&self, comic_id: i64, page_count: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "UPDATE comics SET page_count = ?1, updated_at = ?2 WHERE id = ?3",
            params![page_count, now, comic_id],
        )?;
        Ok(())
    }

    pub fn update_comic_accent(&self, comic_id: i64, accent: &str) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            "UPDATE comics SET cover_accent = ?1, updated_at = ?2 WHERE id = ?3",
            params![accent, now, comic_id],
        )?;
        Ok(())
    }

    pub fn find_duplicate_groups(&self) -> Result<Vec<DuplicateGroup>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(&format!(
            "{SELECT_COMIC} WHERE is_missing = 0 AND content_hash != '' AND content_hash IN (
                SELECT content_hash FROM comics
                WHERE is_missing = 0 AND content_hash != ''
                GROUP BY content_hash HAVING COUNT(*) > 1
            ) ORDER BY content_hash ASC, added_at ASC"
        ))?;
        let comics = stmt
            .query_map([], map_comic)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut grouped: HashMap<String, Vec<ComicRecord>> = HashMap::new();
        for comic in comics {
            grouped
                .entry(comic.content_hash.clone())
                .or_default()
                .push(comic);
        }
        let mut groups: Vec<DuplicateGroup> = grouped
            .into_iter()
            .map(|(content_hash, comics)| DuplicateGroup {
                content_hash,
                comics,
            })
            .collect();
        groups.sort_by(|a, b| a.content_hash.cmp(&b.content_hash));
        Ok(groups)
    }

    pub fn list_bookmarks(&self, comic_id: i64) -> Result<Vec<BookmarkRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, comic_id, page_index, label, created_at FROM bookmarks WHERE comic_id = ?1 ORDER BY page_index ASC",
        )?;
        let rows = stmt
            .query_map(params![comic_id], |r| {
                Ok(BookmarkRecord {
                    id: r.get(0)?,
                    comic_id: r.get(1)?,
                    page_index: r.get(2)?,
                    label: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn add_bookmark(
        &self,
        comic_id: i64,
        page_index: i64,
        label: Option<&str>,
    ) -> Result<BookmarkRecord, DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        conn.execute(
            r#"INSERT INTO bookmarks (comic_id, page_index, label, created_at)
               VALUES (?1, ?2, ?3, ?4)
               ON CONFLICT(comic_id, page_index) DO UPDATE SET label = excluded.label"#,
            params![comic_id, page_index, label, now],
        )?;
        let row = conn.query_row(
            "SELECT id, comic_id, page_index, label, created_at FROM bookmarks WHERE comic_id = ?1 AND page_index = ?2",
            params![comic_id, page_index],
            |r| {
                Ok(BookmarkRecord {
                    id: r.get(0)?,
                    comic_id: r.get(1)?,
                    page_index: r.get(2)?,
                    label: r.get(3)?,
                    created_at: r.get(4)?,
                })
            },
        )?;
        Ok(row)
    }

    pub fn remove_bookmark(&self, comic_id: i64, page_index: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM bookmarks WHERE comic_id = ?1 AND page_index = ?2",
            params![comic_id, page_index],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings, DbError> {
        let conn = self.conn.lock();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp();
        let json = serde_json::to_string(settings)?;
        conn.execute(
            r#"INSERT INTO settings (key, value_json, updated_at)
               VALUES ('app_settings', ?1, ?2)
               ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"#,
            params![json, now],
        )?;
        Ok(())
    }
}

/// Computes a fast, collision-resistant content fingerprint (SHA-256 over file length
/// plus head, middle, and tail 64 KiB windows, or full content for files <= 256 KiB).
pub fn compute_fast_content_hash(path: &Path) -> Result<String, DbError> {
    const WINDOW: u64 = 64 * 1024;
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();

    let mut hasher = Sha256::new();
    hasher.update(len.to_le_bytes());

    if len <= WINDOW * 4 {
        let mut buf = Vec::with_capacity(len as usize);
        file.read_to_end(&mut buf)?;
        hasher.update(&buf);
    } else {
        let mut buf = vec![0u8; WINDOW as usize];
        file.read_exact(&mut buf)?;
        hasher.update(&buf);

        file.seek(SeekFrom::Start(len / 2))?;
        file.read_exact(&mut buf)?;
        hasher.update(&buf);

        file.seek(SeekFrom::Start(len - WINDOW))?;
        file.read_exact(&mut buf)?;
        hasher.update(&buf);
    }

    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Ok(hex)
}

pub(crate) const SELECT_COMIC: &str = r#"SELECT
    comics.id, comics.folder_id, comics.path, comics.file_name, comics.format,
    comics.file_size, comics.modified_time, comics.content_hash, comics.title,
    comics.series, comics.issue_number, comics.year, comics.writer, comics.penciller,
    comics.summary, comics.page_count, comics.current_page, comics.read_status,
    comics.reading_direction, comics.is_missing, comics.error_message,
    comics.cover_accent, comics.added_at, comics.last_read_at
FROM comics"#;

fn map_folder(row: &Row<'_>) -> Result<FolderRecord, rusqlite::Error> {
    Ok(FolderRecord {
        id: row.get(0)?,
        path: row.get(1)?,
        added_at: row.get(2)?,
        last_scanned_at: row.get(3)?,
    })
}

pub(crate) fn map_comic(row: &Row<'_>) -> Result<ComicRecord, rusqlite::Error> {
    Ok(ComicRecord {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        path: row.get(2)?,
        file_name: row.get(3)?,
        format: row.get(4)?,
        file_size: row.get(5)?,
        modified_time: row.get(6)?,
        content_hash: row.get(7)?,
        title: row.get(8)?,
        series: row.get(9)?,
        issue_number: row.get(10)?,
        year: row.get(11)?,
        writer: row.get(12)?,
        penciller: row.get(13)?,
        summary: row.get(14)?,
        page_count: row.get(15)?,
        current_page: row.get(16)?,
        read_status: row.get(17)?,
        reading_direction: row.get(18)?,
        is_missing: row.get::<_, i64>(19)? != 0,
        error_message: row.get(20)?,
        cover_accent: row.get(21)?,
        added_at: row.get(22)?,
        last_read_at: row.get(23)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_input(folder_id: i64, path: &str, hash: &str, title: &str) -> ScannedComicInput {
        ScannedComicInput {
            folder_id: Some(folder_id),
            path: path.to_string(),
            file_name: Path::new(path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("comic.cbz")
                .to_string(),
            format: "cbz".to_string(),
            file_size: 1024,
            modified_time: 1_700_000_000,
            content_hash: hash.to_string(),
            title: title.to_string(),
            series: Some("Test Series".to_string()),
            issue_number: Some("1".to_string()),
            year: Some(2024),
            writer: None,
            penciller: None,
            summary: None,
            page_count: 24,
            reading_direction: "ltr".to_string(),
            error_message: None,
        }
    }

    #[test]
    fn runs_migrations_and_persists_progress_across_moves() {
        let db = LibraryDb::open_in_memory().expect("open memory db");
        assert_eq!(db.schema_version().expect("version"), 2);

        let folder = db.add_folder(r"C:\Comics").expect("add folder");
        let comic = db
            .upsert_comic_from_scan(&sample_input(
                folder.id,
                r"C:\Comics\issue1.cbz",
                "abc123",
                "Test #1",
            ))
            .expect("insert comic");

        let updated = db
            .update_reading_progress(comic.id, 10, Some(24))
            .expect("update progress");
        assert_eq!(updated.current_page, 10);
        assert_eq!(updated.read_status, "reading");

        db.add_bookmark(comic.id, 10, Some("Cliffhanger"))
            .expect("add bookmark");

        // Simulate file moved away -> marked missing
        db.mark_missing_comics_in_folder(folder.id, &HashSet::new())
            .expect("mark missing");
        let missing = db.get_comic(comic.id).expect("get").expect("exists");
        assert!(missing.is_missing);

        // File reappears at a renamed path with the same content_hash
        let relinked = db
            .upsert_comic_from_scan(&sample_input(
                folder.id,
                r"C:\Comics\Renamed\issue1_renamed.cbz",
                "abc123",
                "Test #1",
            ))
            .expect("relink");
        assert_eq!(relinked.id, comic.id);
        assert!(!relinked.is_missing);
        assert_eq!(relinked.current_page, 10);
        assert_eq!(relinked.read_status, "reading");
        assert_eq!(db.list_bookmarks(comic.id).expect("bms").len(), 1);
    }

    #[test]
    fn detects_duplicates_and_persists_settings() {
        let db = LibraryDb::open_in_memory().expect("open db");
        let folder = db.add_folder(r"C:\Comics").expect("folder");

        db.upsert_comic_from_scan(&sample_input(
            folder.id,
            r"C:\Comics\a.cbz",
            "samehash",
            "Alpha",
        ))
        .expect("a");
        db.upsert_comic_from_scan(&sample_input(
            folder.id,
            r"C:\Comics\copy\a.cbz",
            "samehash",
            "Alpha Copy",
        ))
        .expect("b");

        let dups = db.find_duplicate_groups().expect("dups");
        assert_eq!(dups.len(), 1);
        assert_eq!(dups[0].comics.len(), 2);

        let mut s = db.get_settings().expect("default settings");
        s.theme = "high-contrast".to_string();
        s.text_scale = 1.25;
        db.save_settings(&s).expect("save settings");
        assert_eq!(db.get_settings().expect("reload settings"), s);
    }

    #[test]
    fn hashes_files_consistently() {
        let dir = std::env::temp_dir().join(format!("panel_hash_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("sample.bin");
        std::fs::write(&p, vec![42u8; 300_000]).expect("write");
        let h1 = compute_fast_content_hash(&p).expect("h1");
        let h2 = compute_fast_content_hash(&p).expect("h2");
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
