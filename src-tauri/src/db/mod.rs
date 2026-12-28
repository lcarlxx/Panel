pub mod migrations;
pub mod models;
pub mod phase2;
pub mod v4;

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

pub(crate) fn is_path_under_root(path: &str, root: &str) -> bool {
    let norm_path = path.replace('\\', "/");
    let norm_root = root.replace('\\', "/");
    #[cfg(windows)]
    let (norm_path, norm_root) = (norm_path.to_lowercase(), norm_root.to_lowercase());
    let root_trimmed = norm_root.trim_end_matches('/');
    if root_trimmed.is_empty() {
        return norm_path.starts_with('/');
    }
    if norm_path == root_trimmed {
        return true;
    }
    norm_path
        .strip_prefix(root_trimmed)
        .is_some_and(|rest| rest.starts_with('/'))
}

pub(crate) fn escape_like_pattern(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 4);
    for ch in raw.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub(crate) fn parse_settings_resilient(json: &str) -> AppSettings {
    if let Ok(full) = serde_json::from_str::<AppSettings>(json) {
        return full;
    }
    let mut out = AppSettings::default();
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(json) else {
        log::warn!("Settings JSON malformed; using defaults");
        return out;
    };
    if let Some(v) = map.get("theme").and_then(|v| v.as_str()) {
        out.theme = v.to_string();
    }
    if let Some(v) = map.get("textScale").and_then(|v| v.as_f64()) {
        out.text_scale = v;
    }
    if let Some(v) = map.get("defaultLayout").and_then(|v| v.as_str()) {
        out.default_layout = v.to_string();
    }
    if let Some(v) = map.get("defaultFitMode").and_then(|v| v.as_str()) {
        out.default_fit_mode = v.to_string();
    }
    if let Some(v) = map.get("defaultReadingDirection").and_then(|v| v.as_str()) {
        out.default_reading_direction = v.to_string();
    }
    if let Some(v) = map.get("defaultPaperStock").and_then(|v| v.as_str()) {
        out.default_paper_stock = v.to_string();
    }
    if let Some(v) = map.get("spotColorSampling").and_then(|v| v.as_bool()) {
        out.spot_color_sampling = v;
    }
    if let Some(v) = map.get("touchSensitivity").and_then(|v| v.as_f64()) {
        out.touch_sensitivity = v;
    }
    if let Some(v) = map.get("language").and_then(|v| v.as_str()) {
        out.language = v.to_string();
    }
    if let Some(v) = map.get("checkUpdatesPrompt").and_then(|v| v.as_bool()) {
        out.check_updates_prompt = v;
    }
    if let Some(v) = map.get("comicvineApiKey").and_then(|v| v.as_str()) {
        out.comicvine_api_key = v.to_string();
    }
    if let Some(v) = map.get("showFormatBadge").and_then(|v| v.as_bool()) {
        out.show_format_badge = v;
    }
    if let Some(v) = map.get("showGetComicsButton").and_then(|v| v.as_bool()) {
        out.show_get_comics_button = v;
    }
    if let Some(v) = map.get("showReadingArcs").and_then(|v| v.as_bool()) {
        out.show_reading_arcs = v;
    }
    if let Some(v) = map.get("showCollectionsBar").and_then(|v| v.as_bool()) {
        out.show_collections_bar = v;
    }
    if let Some(v) = map.get("epubTheme").and_then(|v| v.as_str()) {
        out.epub_theme = v.to_string();
    }
    if let Some(v) = map.get("readComicInfoXml").and_then(|v| v.as_bool()) {
        out.read_comic_info_xml = v;
    }
    if let Some(v) = map.get("tapZoneMode").and_then(|v| v.as_str()) {
        out.tap_zone_mode = v.to_string();
    }
    if let Some(serde_json::Value::Object(km)) = map.get("customKeymap") {
        for (k, val) in km {
            if let Some(s) = val.as_str() {
                out.custom_keymap.insert(k.clone(), s.to_string());
            }
        }
    }
    out
}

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

        // Check remaining watched folders so overlapping child/parent folders keep their comics.
        let other_folders: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, path FROM folders WHERE id != ?1")?;
            let rows = stmt
                .query_map(params![folder_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let affected_comics: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, path FROM comics WHERE folder_id = ?1")?;
            let rows = stmt
                .query_map(params![folder_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        for (comic_id, comic_path) in affected_comics {
            let fallback = other_folders
                .iter()
                .filter(|(_, root)| is_path_under_root(&comic_path, root))
                .max_by_key(|(_, root)| root.len())
                .map(|(id, _)| *id);
            if let Some(new_folder_id) = fallback {
                tx.execute(
                    "UPDATE comics SET folder_id = ?1 WHERE id = ?2",
                    params![new_folder_id, comic_id],
                )?;
            } else {
                tx.execute("DELETE FROM comics WHERE id = ?1", params![comic_id])?;
            }
        }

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
                    title = CASE WHEN title_manual = 1 THEN title ELSE ?7 END,
                    series = CASE WHEN metadata_source = 'online' AND series IS NOT NULL THEN series ELSE ?8 END,
                    issue_number = CASE WHEN metadata_source = 'online' AND issue_number IS NOT NULL THEN issue_number ELSE ?9 END,
                    volume = COALESCE(?10, volume),
                    year = CASE WHEN metadata_source = 'online' AND year IS NOT NULL THEN year ELSE ?11 END,
                    writer = CASE WHEN metadata_source = 'online' AND writer IS NOT NULL THEN writer ELSE ?12 END,
                    penciller = CASE WHEN metadata_source = 'online' AND penciller IS NOT NULL THEN penciller ELSE ?13 END,
                    summary = CASE WHEN metadata_source = 'online' AND summary IS NOT NULL THEN summary ELSE ?14 END,
                    page_count = CASE WHEN ?15 > 0 THEN ?15 ELSE page_count END,
                    reading_direction = ?16,
                    is_missing = 0,
                    error_message = ?17,
                    updated_at = ?18
                WHERE id = ?19"#,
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
                    input.volume,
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
            // 2. Check missing comics with identical content_hash AND file_size.
            //    Auto-relink ONLY when there is a single unambiguous match (count == 1).
            let relink_id: Option<i64> = if !input.content_hash.is_empty() {
                let mut stmt = conn.prepare(
                    "SELECT id FROM comics WHERE content_hash = ?1 AND file_size = ?2 AND is_missing = 1 ORDER BY updated_at DESC",
                )?;
                let matches: Vec<i64> = stmt
                    .query_map(params![input.content_hash, input.file_size], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                if matches.len() == 1 {
                    Some(matches[0])
                } else {
                    if matches.len() > 1 {
                        log::warn!(
                            "Ambiguous relink for {} ({} missing comics share hash/size); leaving unlinked for manual choice",
                            input.path,
                            matches.len()
                        );
                    }
                    None
                }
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
                        title = CASE WHEN title_manual = 1 THEN title ELSE ?7 END,
                        series = CASE WHEN metadata_source = 'online' AND series IS NOT NULL THEN series ELSE ?8 END,
                        issue_number = CASE WHEN metadata_source = 'online' AND issue_number IS NOT NULL THEN issue_number ELSE ?9 END,
                        volume = COALESCE(?10, volume),
                        year = CASE WHEN metadata_source = 'online' AND year IS NOT NULL THEN year ELSE ?11 END,
                        writer = COALESCE(CASE WHEN metadata_source = 'online' THEN writer ELSE ?12 END, writer),
                        penciller = COALESCE(CASE WHEN metadata_source = 'online' THEN penciller ELSE ?13 END, penciller),
                        summary = COALESCE(CASE WHEN metadata_source = 'online' THEN summary ELSE ?14 END, summary),
                        page_count = CASE WHEN ?15 > 0 THEN ?15 ELSE page_count END,
                        is_missing = 0,
                        error_message = ?16,
                        updated_at = ?17
                    WHERE id = ?18"#,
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
                        input.volume,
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
                        content_hash, title, series, issue_number, volume, year,
                        writer, penciller, summary, page_count,
                        current_page, read_status, reading_direction, is_missing,
                        error_message, added_at, updated_at
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6,
                        ?7, ?8, ?9, ?10, ?11, ?12,
                        ?13, ?14, ?15, ?16,
                        0, 'unread', ?17, 0,
                        ?18, ?19, ?19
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
                        input.volume,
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

    /// Returns groups where a present (non-missing) comic matches 2+ missing comics
    /// by `(content_hash, file_size)`, so the user can manually choose which record to relink.
    pub fn list_ambiguous_relinks(&self) -> Result<Vec<AmbiguousRelinkGroup>, DbError> {
        let conn = self.conn.lock();
        let mut present_stmt = conn.prepare(
            "SELECT DISTINCT content_hash, file_size, path FROM comics
             WHERE is_missing = 0 AND content_hash != ''",
        )?;
        let present: Vec<(String, i64, String)> = present_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(present_stmt);

        let mut out = Vec::new();
        for (hash, size, new_path) in present {
            let mut stmt = conn.prepare(&format!(
                "{SELECT_COMIC} WHERE content_hash = ?1 AND file_size = ?2 AND is_missing = 1 ORDER BY updated_at DESC"
            ))?;
            let candidates: Vec<ComicRecord> = stmt
                .query_map(params![hash, size], map_comic)?
                .collect::<Result<Vec<_>, _>>()?;
            if candidates.len() >= 2 {
                out.push(AmbiguousRelinkGroup {
                    content_hash: hash,
                    file_size: size,
                    new_path,
                    candidates,
                });
            }
        }
        Ok(out)
    }

    /// Manually relinks a missing comic record to a newly discovered file record
    /// (preserving all progress, bookmarks, tags, collections, arcs, highlights, and settings).
    pub fn resolve_relink(
        &self,
        missing_comic_id: i64,
        new_comic_id: i64,
    ) -> Result<ComicRecord, DbError> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let (new_folder_id, new_path, new_file_name, new_format, new_size, new_mtime, new_hash): (
            Option<i64>,
            String,
            String,
            String,
            i64,
            i64,
            String,
        ) = tx.query_row(
            "SELECT folder_id, path, file_name, format, file_size, modified_time, content_hash
             FROM comics WHERE id = ?1",
            params![new_comic_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )?;

        if missing_comic_id != new_comic_id {
            tx.execute("DELETE FROM comics WHERE id = ?1", params![new_comic_id])?;
        }
        let now = Utc::now().timestamp();
        tx.execute(
            "UPDATE comics SET
                folder_id = COALESCE(?1, folder_id),
                path = ?2,
                file_name = ?3,
                format = ?4,
                file_size = ?5,
                modified_time = ?6,
                content_hash = ?7,
                is_missing = 0,
                error_message = NULL,
                updated_at = ?8
             WHERE id = ?9",
            params![
                new_folder_id,
                new_path,
                new_file_name,
                new_format,
                new_size,
                new_mtime,
                new_hash,
                now,
                missing_comic_id
            ],
        )?;
        let updated = tx.query_row(
            &format!("{SELECT_COMIC} WHERE id = ?1"),
            params![missing_comic_id],
            map_comic,
        )?;
        tx.commit()?;
        Ok(updated)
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
                 summary = COALESCE(?7, summary),
                 metadata_source = 'online'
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
            "UPDATE comics SET title = ?2, title_manual = 1 WHERE id = ?1",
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

        let mut unicode_search_lower: Option<String> = None;
        if let Some(ref search) = query.search {
            let trimmed = search.trim();
            if !trimmed.is_empty() {
                if trimmed.is_ascii() {
                    let escaped = escape_like_pattern(trimmed);
                    let pattern = format!("%{escaped}%");
                    params_vec.push(Box::new(pattern.clone()));
                    let p1 = params_vec.len();
                    params_vec.push(Box::new(pattern.clone()));
                    let p2 = params_vec.len();
                    params_vec.push(Box::new(pattern.clone()));
                    let p3 = params_vec.len();
                    params_vec.push(Box::new(pattern));
                    let p4 = params_vec.len();
                    conditions.push(format!(
                        "(title LIKE ?{p1} ESCAPE '\\' OR COALESCE(series, '') LIKE ?{p2} ESCAPE '\\' OR COALESCE(writer, '') LIKE ?{p3} ESCAPE '\\' OR file_name LIKE ?{p4} ESCAPE '\\')"
                    ));
                } else {
                    // SQLite's built-in NOCASE LIKE folds ASCII only; filter Unicode in Rust.
                    unicode_search_lower = Some(trimmed.to_lowercase());
                }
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
        if let Some(needle) = unicode_search_lower {
            let filtered = rows
                .into_iter()
                .filter(|c| {
                    c.title.to_lowercase().contains(&needle)
                        || c.series
                            .as_deref()
                            .map(|s| s.to_lowercase().contains(&needle))
                            .unwrap_or(false)
                        || c.writer
                            .as_deref()
                            .map(|s| s.to_lowercase().contains(&needle))
                            .unwrap_or(false)
                        || c.file_name.to_lowercase().contains(&needle)
                })
                .collect();
            return Ok(filtered);
        }
        Ok(rows)
    }

    pub fn update_reading_progress(
        &self,
        comic_id: i64,
        current_page: i64,
        page_count: Option<i64>,
    ) -> Result<ComicRecord, DbError> {
        let conn = self.conn.lock();
        let now_secs = Utc::now().timestamp();
        let now_ms = Utc::now().timestamp_millis();

        let (existing_count, prev_page, prev_status): (i64, i64, String) = conn.query_row(
            "SELECT page_count, current_page, read_status FROM comics WHERE id = ?1",
            params![comic_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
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
                updated_at = ?5
            WHERE id = ?6"#,
            params![
                clamped_page,
                effective_count,
                status,
                now_secs,
                now_ms,
                comic_id
            ],
        )?;

        // Cap per-turn delta to 2 pages so scrubbing/jumping doesn't inflate `pagesToday`.
        let delta = (clamped_page - prev_page).clamp(0, 2);
        let became_completed = status == "completed" && prev_status != "completed";
        if delta > 0 || became_completed {
            let day_key = chrono::Local::now().format("%Y-%m-%d").to_string();
            let _ = conn.execute(
                "INSERT INTO reading_sessions (comic_id, pages_read, completed, day_key, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(comic_id, day_key) DO UPDATE SET
                     pages_read = reading_sessions.pages_read + excluded.pages_read,
                     completed = MAX(reading_sessions.completed, excluded.completed),
                     updated_at = excluded.updated_at",
                params![comic_id, delta, i64::from(became_completed), day_key, now_ms],
            );
        }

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
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE comics SET error_message = ?1, updated_at = ?2 WHERE id = ?3",
            params![error_message, now, comic_id],
        )?;
        Ok(())
    }

    pub fn update_comic_page_count(&self, comic_id: i64, page_count: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE comics SET page_count = ?1, updated_at = ?2 WHERE id = ?3",
            params![page_count, now, comic_id],
        )?;
        Ok(())
    }

    pub fn update_comic_accent(&self, comic_id: i64, accent: &str) -> Result<(), DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE comics SET cover_accent = ?1, updated_at = ?2 WHERE id = ?3",
            params![accent, now, comic_id],
        )?;
        Ok(())
    }

    pub fn set_comic_cover_page(
        &self,
        comic_id: i64,
        page_index: Option<i64>,
    ) -> Result<Option<ComicRecord>, DbError> {
        let conn = self.conn.lock();
        let now = Utc::now().timestamp_millis();
        let normalized = page_index.filter(|&i| i > 0);
        let changed = conn.execute(
            "UPDATE comics SET cover_page_index = ?1, updated_at = ?2 WHERE id = ?3",
            params![normalized, now, comic_id],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        let record = conn
            .query_row(
                &format!("{SELECT_COMIC} WHERE id = ?1"),
                params![comic_id],
                map_comic,
            )
            .optional()?;
        Ok(record)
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
            Some(json) => Ok(parse_settings_resilient(&json)),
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
    if crate::platform::is_cloud_placeholder(path) {
        return Err(DbError::Io(std::io::Error::new(
            std::io::ErrorKind::WouldBlock,
            "cloud-only placeholder; skipping download",
        )));
    }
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
    comics.cover_accent, comics.added_at, comics.last_read_at, comics.spread_offset, comics.volume,
    comics.cover_page_index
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
        spread_offset: row.get::<_, i64>(24).unwrap_or(0) != 0,
        volume: row.get(25).unwrap_or(None),
        cover_page_index: row.get(26).unwrap_or(None),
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
            volume: None,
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
        assert_eq!(
            db.schema_version().expect("version"),
            migrations::CURRENT_SCHEMA_VERSION
        );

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

    #[test]
    fn escapes_like_wildcards_and_folds_unicode_case() {
        let db = LibraryDb::open_in_memory().expect("db");
        let f = db.add_folder(r"C:\QA").expect("f");
        let c1 = db
            .upsert_comic_from_scan(&sample_input(f.id, r"C:\QA\cafe.cbz", "h1", "Café Hero"))
            .expect("c1");
        db.upsert_comic_from_scan(&sample_input(f.id, r"C:\QA\pct.cbz", "h2", "100% Pure"))
            .expect("c2");

        let pct = db
            .list_comics(&LibraryQuery {
                search: Some("%".into()),
                ..Default::default()
            })
            .expect("pct");
        assert_eq!(pct.len(), 1);
        assert_eq!(pct[0].title, "100% Pure");

        let und = db
            .list_comics(&LibraryQuery {
                search: Some("_".into()),
                ..Default::default()
            })
            .expect("und");
        assert!(und.is_empty());

        let uni = db
            .list_comics(&LibraryQuery {
                search: Some("CAFÉ".into()),
                ..Default::default()
            })
            .expect("uni");
        assert_eq!(uni.len(), 1);
        assert_eq!(uni[0].id, c1.id);

        db.upsert_page_text_with_sig(c1.id, 0, "Normal Café page", "text", Some(10), Some(1))
            .expect("t0");
        db.upsert_page_text_with_sig(c1.id, 1, "50% off sale", "text", Some(10), Some(1))
            .expect("t1");
        assert_eq!(db.search_comic_text(c1.id, "%").expect("spct").len(), 1);
        assert_eq!(db.search_comic_text(c1.id, "CAFÉ").expect("suni").len(), 1);
        assert_eq!(
            db.get_indexed_page_indices_for_sig(c1.id, 10, 1)
                .expect("sig1")
                .len(),
            2
        );
        assert!(db
            .get_indexed_page_indices_for_sig(c1.id, 11, 1)
            .expect("sig2")
            .is_empty());
    }

    #[test]
    fn dedups_case_insensitive_tags_collections_arcs_and_protects_manual_rename_and_overlap() {
        let db = LibraryDb::open_in_memory().expect("db");
        let f1 = db.add_folder(r"C:\QA\Comics").expect("f1");
        let f2 = db.add_folder(r"C:\QA\Comics\Sub").expect("f2");
        let c1 = db
            .upsert_comic_from_scan(&sample_input(
                f1.id,
                r"C:\QA\Comics\Sub\hero.cbz",
                "h1",
                "Original",
            ))
            .expect("c1");

        let t1 = db.add_tag_to_comic(c1.id, "Manga").expect("t1");
        let t2 = db.add_tag_to_comic(c1.id, "manga").expect("t2");
        assert_eq!(t1.id, t2.id);

        let col1 = db.create_collection("Favs", None).expect("col1");
        let col2 = db.create_collection("favs", None).expect("col2");
        assert_eq!(col1.id, col2.id);

        let a1 = db.create_arc("Saga", None).expect("a1");
        let a2 = db.create_arc("saga", None).expect("a2");
        assert_eq!(a1.id, a2.id);

        db.rename_comic(c1.id, "My Custom Name").expect("rename");
        let mut rescanned = sample_input(f1.id, r"C:\QA\Comics\Sub\hero.cbz", "h1", "Filename");
        rescanned.file_size = 999;
        let updated = db.upsert_comic_from_scan(&rescanned).expect("rescan");
        assert_eq!(updated.title, "My Custom Name");

        // Removing parent folder must preserve comic inside overlapping child folder f2
        db.remove_folder(f1.id).expect("rm f1");
        let survivor = db.get_comic(c1.id).expect("get").expect("still exists");
        assert_eq!(survivor.folder_id, Some(f2.id));

        assert!(is_path_under_root(
            r"C:\QA\Comics\Sub\hero.cbz",
            r"C:\QA\Comics\Sub"
        ));
        assert!(is_path_under_root(
            r"C:\QA\Comics\Sub\hero.cbz",
            r"C:\QA\Comics\Sub\"
        ));
        assert!(!is_path_under_root(
            r"C:\QA\Comics2\hero.cbz",
            r"C:\QA\Comics"
        ));
        assert!(is_path_under_root(
            "/home/user/comics/a.cbz",
            "/home/user/comics"
        ));
        assert!(!is_path_under_root(
            "/home/user/comics2/a.cbz",
            "/home/user/comics"
        ));
    }

    #[test]
    fn parses_partially_corrupt_settings_without_wiping_api_key() {
        let json = r#"{"theme":"light","textScale":"BROKEN","comicvineApiKey":"KEEP_ME","epubTheme":"sepia","showGetComicsButton":true,"showReadingArcs":true,"showCollectionsBar":false}"#;
        let parsed = parse_settings_resilient(json);
        assert_eq!(parsed.theme, "light");
        assert_eq!(parsed.text_scale, AppSettings::default().text_scale);
        assert_eq!(parsed.comicvine_api_key, "KEEP_ME");
        assert_eq!(parsed.epub_theme, "sepia");
        assert!(parsed.show_get_comics_button);
        assert!(parsed.show_reading_arcs);
        assert!(!parsed.show_collections_bar);
    }

    #[test]
    fn set_comic_cover_page_roundtrips_and_normalizes_zero_to_none() {
        let db = LibraryDb::open_in_memory().expect("db");
        assert_eq!(
            db.schema_version().expect("ver"),
            migrations::CURRENT_SCHEMA_VERSION
        );
        let folder = db.add_folder(r"C:\QA\Covers").expect("folder");
        let comic = db
            .upsert_comic_from_scan(&sample_input(folder.id, r"C:\QA\Covers\a.cbz", "ha", "A"))
            .expect("insert");
        assert_eq!(comic.cover_page_index, None);

        let updated = db
            .set_comic_cover_page(comic.id, Some(7))
            .expect("set 7")
            .expect("exists");
        assert_eq!(updated.cover_page_index, Some(7));

        let reset_zero = db
            .set_comic_cover_page(comic.id, Some(0))
            .expect("set 0")
            .expect("exists");
        assert_eq!(reset_zero.cover_page_index, None);

        let reset_none = db
            .set_comic_cover_page(comic.id, None)
            .expect("set none")
            .expect("exists");
        assert_eq!(reset_none.cover_page_index, None);

        assert!(db
            .set_comic_cover_page(9999, Some(3))
            .expect("missing")
            .is_none());
    }
}
