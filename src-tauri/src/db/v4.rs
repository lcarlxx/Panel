//! Schema v4 database operations:
//! - Per-comic `spread_offset` toggle
//! - Series-level metadata apply (never overwrites manual titles)
//! - SQLite-backed EPUB highlights, custom presets, and reader preferences
//! - Offline reading statistics & streak tracking
//! - Local single-file JSON backup/restore (non-destructive merge)

use crate::db::{
    DbError, EpubHighlightRecord, EpubPresetRecord, LibraryDb, ReadingStatsRecord,
    SeriesDisplayPresetRecord,
};
use chrono::{Duration, Local, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupComicState {
    content_hash: String,
    file_size: i64,
    current_page: i64,
    read_status: String,
    last_read_at: Option<i64>,
    spread_offset: bool,
    reading_direction: String,
    #[serde(default)]
    title_manual: bool,
    title: Option<String>,
    series: Option<String>,
    issue_number: Option<String>,
    volume: Option<String>,
    year: Option<i32>,
    writer: Option<String>,
    penciller: Option<String>,
    summary: Option<String>,
    #[serde(default)]
    cover_page_index: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupHighlight {
    id: String,
    #[serde(default)]
    comic_id: i64,
    #[serde(default)]
    content_hash: String,
    chapter_index: i64,
    chapter_title: String,
    text: String,
    color: String,
    note: String,
    created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupCollection {
    name: String,
    description: Option<String>,
    comic_hashes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupArc {
    name: String,
    description: Option<String>,
    ordered_comic_hashes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupPayload {
    version: i32,
    exported_at: i64,
    settings_json: Option<String>,
    #[serde(default)]
    comic_states: Vec<BackupComicState>,
    #[serde(default)]
    tags: Vec<(String, Vec<String>)>,
    #[serde(default)]
    collections: Vec<BackupCollection>,
    #[serde(default)]
    reading_arcs: Vec<BackupArc>,
    #[serde(default)]
    epub_highlights: Vec<BackupHighlight>,
    #[serde(default)]
    epub_presets: Vec<EpubPresetRecord>,
    #[serde(default)]
    reader_prefs: Vec<(String, String)>,
    #[serde(default)]
    bookmarks: Vec<(String, i64, Option<String>)>,
    #[serde(default)]
    series_display_presets: Vec<SeriesDisplayPresetRecord>,
}

fn redact_settings_api_key(raw_json: &str) -> Result<String, DbError> {
    let mut parsed = crate::db::parse_settings_resilient(raw_json);
    parsed.comicvine_api_key.clear();
    Ok(serde_json::to_string(&parsed)?)
}

impl LibraryDb {
    pub fn set_comic_spread_offset(&self, comic_id: i64, offset: bool) -> Result<(), DbError> {
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE comics SET spread_offset = ?1, updated_at = ?2 WHERE id = ?3",
            params![i64::from(offset), now, comic_id],
        )?;
        Ok(())
    }

    /// Updates shared series credits (writer/penciller/summary/year) across all comics
    /// in the same case-insensitive series without ever touching manual titles.
    pub fn apply_series_metadata(
        &self,
        series_name: &str,
        writer: Option<&str>,
        penciller: Option<&str>,
        summary: Option<&str>,
        year: Option<i32>,
    ) -> Result<usize, DbError> {
        let trimmed = series_name.trim();
        if trimmed.is_empty() {
            return Ok(0);
        }
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock();
        let updated = conn.execute(
            "UPDATE comics
             SET writer = COALESCE(?1, writer),
                 penciller = COALESCE(?2, penciller),
                 summary = COALESCE(?3, summary),
                 year = COALESCE(?4, year),
                 updated_at = ?5
             WHERE LOWER(TRIM(COALESCE(series, ''))) = LOWER(TRIM(?6))",
            params![writer, penciller, summary, year, now, trimmed],
        )?;
        Ok(updated)
    }

    pub fn list_epub_highlights(&self, comic_id: i64) -> Result<Vec<EpubHighlightRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, comic_id, chapter_index, chapter_title, text, color, note, created_at
             FROM epub_highlights
             WHERE comic_id = ?1
             ORDER BY chapter_index ASC, created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![comic_id], |row| {
                Ok(EpubHighlightRecord {
                    id: row.get(0)?,
                    comic_id: row.get(1)?,
                    chapter_index: row.get(2)?,
                    chapter_title: row.get(3)?,
                    text: row.get(4)?,
                    color: row.get(5)?,
                    note: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn upsert_epub_highlight(&self, rec: &EpubHighlightRecord) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO epub_highlights (id, comic_id, chapter_index, chapter_title, text, color, note, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                 chapter_index = excluded.chapter_index,
                 chapter_title = excluded.chapter_title,
                 text = excluded.text,
                 color = excluded.color,
                 note = excluded.note",
            params![
                rec.id,
                rec.comic_id,
                rec.chapter_index,
                rec.chapter_title,
                rec.text,
                rec.color,
                rec.note,
                rec.created_at
            ],
        )?;
        Ok(())
    }

    pub fn delete_epub_highlight(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM epub_highlights WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn list_epub_presets(&self) -> Result<Vec<EpubPresetRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, settings_json, updated_at FROM epub_presets ORDER BY name COLLATE NOCASE ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(EpubPresetRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    settings_json: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn upsert_epub_preset(
        &self,
        id: &str,
        name: &str,
        settings_json: &str,
    ) -> Result<(), DbError> {
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO epub_presets (id, name, settings_json, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 settings_json = excluded.settings_json,
                 updated_at = excluded.updated_at",
            params![id, name.trim(), settings_json, now],
        )?;
        Ok(())
    }

    pub fn delete_epub_preset(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM epub_presets WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn get_reader_pref(&self, key: &str) -> Result<Option<String>, DbError> {
        let conn = self.conn.lock();
        let val = conn
            .query_row(
                "SELECT value_json FROM reader_prefs WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val)
    }

    pub fn set_reader_pref(&self, key: &str, value_json: &str) -> Result<(), DbError> {
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO reader_prefs (key, value_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET
                 value_json = excluded.value_json,
                 updated_at = excluded.updated_at",
            params![key, value_json, now],
        )?;
        Ok(())
    }

    pub fn record_reading_activity(
        &self,
        comic_id: i64,
        pages_delta: i64,
        completed: bool,
    ) -> Result<(), DbError> {
        if pages_delta <= 0 && !completed {
            return Ok(());
        }
        let now = Utc::now().timestamp_millis();
        let day_key = Local::now().format("%Y-%m-%d").to_string();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO reading_sessions (comic_id, pages_read, completed, day_key, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(comic_id, day_key) DO UPDATE SET
                 pages_read = reading_sessions.pages_read + excluded.pages_read,
                 completed = MAX(reading_sessions.completed, excluded.completed),
                 updated_at = excluded.updated_at",
            params![
                comic_id,
                pages_delta.max(0),
                i64::from(completed),
                day_key,
                now
            ],
        )?;
        Ok(())
    }

    pub fn get_reading_stats(&self) -> Result<ReadingStatsRecord, DbError> {
        let today = Local::now().date_naive();
        let today_key = today.format("%Y-%m-%d").to_string();
        let conn = self.conn.lock();

        let total_comics: i64 = conn.query_row(
            "SELECT COUNT(*) FROM comics WHERE is_missing = 0",
            [],
            |r| r.get(0),
        )?;
        let completed_comics: i64 = conn.query_row(
            "SELECT COUNT(*) FROM comics WHERE is_missing = 0 AND read_status = 'completed'",
            [],
            |r| r.get(0),
        )?;
        let reading_comics: i64 = conn.query_row(
            "SELECT COUNT(*) FROM comics WHERE is_missing = 0 AND read_status = 'reading'",
            [],
            |r| r.get(0),
        )?;
        let total_pages_read: i64 = conn.query_row(
            "SELECT COALESCE(SUM(
                CASE
                    WHEN read_status = 'completed' AND page_count > 0 THEN page_count
                    WHEN current_page > 0 THEN current_page + 1
                    ELSE 0
                END
            ), 0) FROM comics WHERE is_missing = 0",
            [],
            |r| r.get(0),
        )?;
        let pages_today: i64 = conn.query_row(
            "SELECT COALESCE(SUM(pages_read), 0) FROM reading_sessions WHERE day_key = ?1",
            params![today_key],
            |r| r.get(0),
        )?;

        let mut stmt = conn.prepare(
            "SELECT DISTINCT day_key FROM reading_sessions WHERE pages_read > 0 OR completed > 0",
        )?;
        let active_days: HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<HashSet<_>, _>>()?;

        let mut streak = 0i64;
        let mut cursor = today;
        if !active_days.contains(&cursor.format("%Y-%m-%d").to_string()) {
            cursor -= Duration::days(1);
        }
        while active_days.contains(&cursor.format("%Y-%m-%d").to_string()) {
            streak += 1;
            cursor -= Duration::days(1);
            if streak > 3650 {
                break;
            }
        }

        Ok(ReadingStatsRecord {
            total_comics,
            completed_comics,
            reading_comics,
            total_pages_read,
            pages_today,
            current_streak_days: streak,
        })
    }

    pub fn export_backup_json(&self) -> Result<String, DbError> {
        let conn = self.conn.lock();
        let raw_settings: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        // Never expose API keys inside exported backup JSON.
        let settings_json = match raw_settings {
            Some(ref s) => Some(redact_settings_api_key(s)?),
            None => None,
        };

        let mut cs_stmt = conn.prepare(
            "SELECT content_hash, file_size, current_page, read_status, last_read_at,
                    spread_offset, reading_direction, title_manual, title,
                    series, issue_number, volume, year, writer, penciller, summary, cover_page_index
             FROM comics WHERE content_hash != ''",
        )?;
        let comic_states = cs_stmt
            .query_map([], |row| {
                let is_manual = row.get::<_, i64>(7).unwrap_or(0) != 0;
                Ok(BackupComicState {
                    content_hash: row.get(0)?,
                    file_size: row.get(1)?,
                    current_page: row.get(2)?,
                    read_status: row.get(3)?,
                    last_read_at: row.get(4)?,
                    spread_offset: row.get::<_, i64>(5).unwrap_or(0) != 0,
                    reading_direction: row.get(6)?,
                    title_manual: is_manual,
                    title: if is_manual { Some(row.get(8)?) } else { None },
                    series: row.get(9)?,
                    issue_number: row.get(10)?,
                    volume: row.get(11).unwrap_or(None),
                    year: row.get(12)?,
                    writer: row.get(13)?,
                    penciller: row.get(14)?,
                    summary: row.get(15)?,
                    cover_page_index: row.get(16).unwrap_or(None),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut tag_stmt = conn.prepare("SELECT id, name FROM tags ORDER BY name ASC")?;
        let tag_rows: Vec<(i64, String)> = tag_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut tags = Vec::with_capacity(tag_rows.len());
        for (tid, tname) in tag_rows {
            let mut h_stmt = conn.prepare(
                "SELECT DISTINCT c.content_hash FROM comic_tags ct
                 JOIN comics c ON c.id = ct.comic_id
                 WHERE ct.tag_id = ?1 AND c.content_hash != ''",
            )?;
            let hashes = h_stmt
                .query_map(params![tid], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            tags.push((tname, hashes));
        }

        let mut col_stmt =
            conn.prepare("SELECT id, name, description FROM collections ORDER BY name ASC")?;
        let col_rows: Vec<(i64, String, Option<String>)> = col_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut collections = Vec::with_capacity(col_rows.len());
        for (col_id, name, description) in col_rows {
            let mut h_stmt = conn.prepare(
                "SELECT DISTINCT c.content_hash FROM collection_comics cc
                 JOIN comics c ON c.id = cc.comic_id
                 WHERE cc.collection_id = ?1 AND c.content_hash != ''",
            )?;
            let comic_hashes = h_stmt
                .query_map(params![col_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            collections.push(BackupCollection {
                name,
                description,
                comic_hashes,
            });
        }

        let mut arc_stmt =
            conn.prepare("SELECT id, name, description FROM reading_arcs ORDER BY name ASC")?;
        let arc_rows: Vec<(i64, String, Option<String>)> = arc_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut reading_arcs = Vec::with_capacity(arc_rows.len());
        for (arc_id, name, description) in arc_rows {
            let mut h_stmt = conn.prepare(
                "SELECT c.content_hash FROM arc_items ai
                 JOIN comics c ON c.id = ai.comic_id
                 WHERE ai.arc_id = ?1 AND c.content_hash != ''
                 ORDER BY ai.position ASC",
            )?;
            let ordered_comic_hashes = h_stmt
                .query_map(params![arc_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            reading_arcs.push(BackupArc {
                name,
                description,
                ordered_comic_hashes,
            });
        }

        let mut hl_stmt = conn.prepare(
            "SELECT h.id, h.comic_id, c.content_hash, h.chapter_index, h.chapter_title,
                    h.text, h.color, h.note, h.created_at
             FROM epub_highlights h
             JOIN comics c ON c.id = h.comic_id",
        )?;
        let epub_highlights = hl_stmt
            .query_map([], |row| {
                Ok(BackupHighlight {
                    id: row.get(0)?,
                    comic_id: row.get(1)?,
                    content_hash: row.get(2)?,
                    chapter_index: row.get(3)?,
                    chapter_title: row.get(4)?,
                    text: row.get(5)?,
                    color: row.get(6)?,
                    note: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut pr_stmt =
            conn.prepare("SELECT id, name, settings_json, updated_at FROM epub_presets")?;
        let epub_presets = pr_stmt
            .query_map([], |row| {
                Ok(EpubPresetRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    settings_json: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut pref_stmt = conn.prepare("SELECT key, value_json FROM reader_prefs")?;
        let reader_prefs = pref_stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut bm_stmt = conn.prepare(
            "SELECT c.content_hash, b.page_index, b.label
             FROM bookmarks b JOIN comics c ON c.id = b.comic_id
             WHERE c.content_hash != ''",
        )?;
        let bookmarks = bm_stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut sp_stmt = conn.prepare(
            "SELECT series_key, cleanup_preset, cleanup_intensity, updated_at
             FROM series_display_presets",
        )?;
        let series_display_presets = sp_stmt
            .query_map([], |row| {
                Ok(SeriesDisplayPresetRecord {
                    series_key: row.get(0)?,
                    cleanup_preset: row.get(1)?,
                    cleanup_intensity: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let payload = BackupPayload {
            version: 2,
            exported_at: Utc::now().timestamp_millis(),
            settings_json,
            comic_states,
            tags,
            collections,
            reading_arcs,
            epub_highlights,
            epub_presets,
            reader_prefs,
            bookmarks,
            series_display_presets,
        };
        Ok(serde_json::to_string_pretty(&payload)?)
    }

    pub fn import_backup_json(&self, json: &str) -> Result<usize, DbError> {
        let payload: BackupPayload = serde_json::from_str(json)?;
        if payload.version != 1 && payload.version != 2 {
            return Err(DbError::Sql(rusqlite::Error::InvalidParameterName(
                format!("Unsupported backup version: {}", payload.version),
            )));
        }

        let mut restored = 0usize;
        let now = Utc::now().timestamp_millis();
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;

        if let Some(settings_json) = payload.settings_json {
            let mut parsed = crate::db::parse_settings_resilient(&settings_json);
            // Always preserve the user's existing local API key (never let an imported backup overwrite it).
            if let Ok(Some(existing_raw)) = tx
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'app_settings'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .optional()
            {
                let existing = crate::db::parse_settings_resilient(&existing_raw);
                if !existing.comicvine_api_key.is_empty() {
                    parsed.comicvine_api_key = existing.comicvine_api_key;
                }
            }
            let sanitized = serde_json::to_string(&parsed)?;
            tx.execute(
                "INSERT INTO settings (key, value_json, updated_at)
                 VALUES ('app_settings', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![sanitized, now],
            )?;
            restored += 1;
        }

        for st in payload.comic_states {
            let matched: Vec<i64> = {
                let mut stmt =
                    tx.prepare("SELECT id FROM comics WHERE content_hash = ?1 AND file_size = ?2")?;
                let rows = stmt
                    .query_map(params![st.content_hash, st.file_size], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                rows
            };
            if matched.len() == 1 {
                let cid = matched[0];
                tx.execute(
                    "UPDATE comics SET
                        current_page = MAX(current_page, ?1),
                        read_status = CASE
                            WHEN read_status = 'completed' OR ?2 = 'completed' THEN 'completed'
                            WHEN ?2 = 'reading' THEN 'reading'
                            ELSE read_status
                        END,
                        last_read_at = CASE
                            WHEN last_read_at IS NULL AND ?3 IS NULL THEN NULL
                            WHEN last_read_at IS NULL THEN ?3
                            WHEN ?3 IS NULL THEN last_read_at
                            ELSE MAX(last_read_at, ?3)
                        END,
                        spread_offset = ?4,
                        reading_direction = ?5,
                        title = CASE WHEN ?6 = 1 AND ?7 IS NOT NULL THEN ?7 ELSE title END,
                        title_manual = CASE WHEN ?6 = 1 THEN 1 ELSE title_manual END,
                        series = COALESCE(?8, series),
                        issue_number = COALESCE(?9, issue_number),
                        volume = COALESCE(?10, volume),
                        year = COALESCE(?11, year),
                        writer = COALESCE(?12, writer),
                        penciller = COALESCE(?13, penciller),
                        summary = COALESCE(?14, summary),
                        cover_page_index = COALESCE(?15, cover_page_index),
                        updated_at = ?16
                     WHERE id = ?17",
                    params![
                        st.current_page,
                        st.read_status,
                        st.last_read_at,
                        i64::from(st.spread_offset),
                        st.reading_direction,
                        i64::from(st.title_manual),
                        st.title,
                        st.series,
                        st.issue_number,
                        st.volume,
                        st.year,
                        st.writer,
                        st.penciller,
                        st.summary,
                        st.cover_page_index,
                        now,
                        cid,
                    ],
                )?;
                restored += 1;
            }
        }

        for (tag_name, hashes) in payload.tags {
            let trimmed = tag_name.trim();
            if trimmed.is_empty() {
                continue;
            }
            let existing_tag: Option<i64> = tx
                .query_row(
                    "SELECT id FROM tags WHERE LOWER(TRIM(name)) = LOWER(TRIM(?1)) LIMIT 1",
                    params![trimmed],
                    |r| r.get(0),
                )
                .optional()?;
            let tag_id = match existing_tag {
                Some(id) => id,
                None => {
                    tx.execute("INSERT INTO tags (name) VALUES (?1)", params![trimmed])?;
                    tx.last_insert_rowid()
                }
            };
            for hash in hashes {
                let ids: Vec<i64> = {
                    let mut stmt = tx.prepare("SELECT id FROM comics WHERE content_hash = ?1")?;
                    let rows = stmt
                        .query_map(params![hash], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    rows
                };
                if ids.len() == 1 {
                    tx.execute(
                        "INSERT OR IGNORE INTO comic_tags (comic_id, tag_id) VALUES (?1, ?2)",
                        params![ids[0], tag_id],
                    )?;
                    restored += 1;
                }
            }
        }

        for col in payload.collections {
            let trimmed = col.name.trim();
            if trimmed.is_empty() {
                continue;
            }
            let existing_col: Option<i64> = tx
                .query_row(
                    "SELECT id FROM collections WHERE LOWER(TRIM(name)) = LOWER(TRIM(?1)) LIMIT 1",
                    params![trimmed],
                    |r| r.get(0),
                )
                .optional()?;
            let col_id = match existing_col {
                Some(id) => id,
                None => {
                    tx.execute(
                        "INSERT INTO collections (name, description, created_at) VALUES (?1, ?2, ?3)",
                        params![trimmed, col.description, now],
                    )?;
                    tx.last_insert_rowid()
                }
            };
            for hash in col.comic_hashes {
                let ids: Vec<i64> = {
                    let mut stmt = tx.prepare("SELECT id FROM comics WHERE content_hash = ?1")?;
                    let rows = stmt
                        .query_map(params![hash], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    rows
                };
                if ids.len() == 1 {
                    tx.execute(
                        "INSERT OR IGNORE INTO collection_comics (collection_id, comic_id, added_at) VALUES (?1, ?2, ?3)",
                        params![col_id, ids[0], now],
                    )?;
                    restored += 1;
                }
            }
        }

        for arc in payload.reading_arcs {
            let trimmed = arc.name.trim();
            if trimmed.is_empty() {
                continue;
            }
            let existing_arc: Option<i64> = tx
                .query_row(
                    "SELECT id FROM reading_arcs WHERE LOWER(TRIM(name)) = LOWER(TRIM(?1)) LIMIT 1",
                    params![trimmed],
                    |r| r.get(0),
                )
                .optional()?;
            let arc_id = match existing_arc {
                Some(id) => id,
                None => {
                    tx.execute(
                        "INSERT INTO reading_arcs (name, description, created_at) VALUES (?1, ?2, ?3)",
                        params![trimmed, arc.description, now],
                    )?;
                    tx.last_insert_rowid()
                }
            };
            let mut pos = 0i64;
            for hash in arc.ordered_comic_hashes {
                let ids: Vec<i64> = {
                    let mut stmt = tx.prepare("SELECT id FROM comics WHERE content_hash = ?1")?;
                    let rows = stmt
                        .query_map(params![hash], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    rows
                };
                if ids.len() == 1 {
                    tx.execute(
                        "INSERT INTO arc_items (arc_id, comic_id, position) VALUES (?1, ?2, ?3)
                         ON CONFLICT(arc_id, comic_id) DO UPDATE SET position = excluded.position",
                        params![arc_id, ids[0], pos],
                    )?;
                    pos += 1;
                    restored += 1;
                }
            }
        }

        for preset in payload.epub_presets {
            tx.execute(
                "INSERT INTO epub_presets (id, name, settings_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                     name = excluded.name,
                     settings_json = excluded.settings_json,
                     updated_at = excluded.updated_at",
                params![
                    preset.id,
                    preset.name,
                    preset.settings_json,
                    preset.updated_at
                ],
            )?;
            restored += 1;
        }

        for (k, v) in payload.reader_prefs {
            tx.execute(
                "INSERT INTO reader_prefs (key, value_json, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![k, v, now],
            )?;
            restored += 1;
        }

        for hl in payload.epub_highlights {
            let target_comic_id: Option<i64> = if !hl.content_hash.is_empty() {
                let ids: Vec<i64> = {
                    let mut stmt = tx.prepare("SELECT id FROM comics WHERE content_hash = ?1")?;
                    let rows = stmt
                        .query_map(params![hl.content_hash], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    rows
                };
                if ids.len() == 1 {
                    Some(ids[0])
                } else {
                    None
                }
            } else {
                tx.query_row(
                    "SELECT id FROM comics WHERE id = ?1",
                    params![hl.comic_id],
                    |r| r.get(0),
                )
                .optional()?
            };
            if let Some(comic_id) = target_comic_id {
                tx.execute(
                    "INSERT INTO epub_highlights (id, comic_id, chapter_index, chapter_title, text, color, note, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(id) DO UPDATE SET
                         note = excluded.note,
                         color = excluded.color",
                    params![
                        hl.id,
                        comic_id,
                        hl.chapter_index,
                        hl.chapter_title,
                        hl.text,
                        hl.color,
                        hl.note,
                        hl.created_at
                    ],
                )?;
                restored += 1;
            }
        }

        for (hash, page_index, label) in payload.bookmarks {
            let ids: Vec<i64> = {
                let mut stmt = tx.prepare("SELECT id FROM comics WHERE content_hash = ?1")?;
                let rows = stmt
                    .query_map(params![hash], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                rows
            };
            if ids.len() == 1 {
                let changed = tx.execute(
                    "INSERT INTO bookmarks (comic_id, page_index, label, created_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(comic_id, page_index) DO NOTHING",
                    params![ids[0], page_index, label, now],
                )?;
                if changed > 0 {
                    restored += 1;
                }
            }
        }

        for sp in payload.series_display_presets {
            tx.execute(
                "INSERT INTO series_display_presets (series_key, cleanup_preset, cleanup_intensity, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(series_key) DO UPDATE SET
                     cleanup_preset = excluded.cleanup_preset,
                     cleanup_intensity = excluded.cleanup_intensity,
                     updated_at = excluded.updated_at",
                params![
                    sp.series_key,
                    sp.cleanup_preset,
                    sp.cleanup_intensity,
                    sp.updated_at
                ],
            )?;
            restored += 1;
        }

        tx.commit()?;
        Ok(restored)
    }

    pub fn get_series_display_preset(
        &self,
        series_key: &str,
    ) -> Result<Option<SeriesDisplayPresetRecord>, DbError> {
        let conn = self.conn.lock();
        let rec = conn
            .query_row(
                "SELECT series_key, cleanup_preset, cleanup_intensity, updated_at
                 FROM series_display_presets WHERE series_key = ?1",
                params![series_key],
                |row| {
                    Ok(SeriesDisplayPresetRecord {
                        series_key: row.get(0)?,
                        cleanup_preset: row.get(1)?,
                        cleanup_intensity: row.get(2)?,
                        updated_at: row.get(3)?,
                    })
                },
            )
            .optional()?;
        Ok(rec)
    }

    pub fn set_series_display_preset(
        &self,
        series_key: &str,
        cleanup_preset: &str,
        cleanup_intensity: f64,
    ) -> Result<(), DbError> {
        let now = Utc::now().timestamp_millis();
        let clamped = cleanup_intensity.clamp(0.0, 1.0);
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO series_display_presets (series_key, cleanup_preset, cleanup_intensity, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(series_key) DO UPDATE SET
                 cleanup_preset = excluded.cleanup_preset,
                 cleanup_intensity = excluded.cleanup_intensity,
                 updated_at = excluded.updated_at",
            params![series_key, cleanup_preset, clamped, now],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{AppSettings, ScannedComicInput};

    fn sample_comic(db: &LibraryDb, title: &str, series: &str) -> crate::db::ComicRecord {
        db.upsert_comic_from_scan(&ScannedComicInput {
            folder_id: None,
            path: format!(r"C:\QA\{title}.cbz"),
            file_name: format!("{title}.cbz"),
            format: "cbz".into(),
            file_size: 123,
            modified_time: 10,
            content_hash: format!("hash-{title}"),
            title: title.into(),
            series: Some(series.into()),
            issue_number: Some("1".into()),
            volume: None,
            year: Some(2025),
            writer: None,
            penciller: None,
            summary: None,
            page_count: 20,
            reading_direction: "ltr".into(),
            error_message: None,
        })
        .expect("insert comic")
    }

    #[test]
    fn spread_offset_series_meta_epub_sync_stats_and_backup_roundtrip() {
        let db = LibraryDb::open_in_memory().expect("db");
        let c1 = sample_comic(&db, "Issue 1", "Saga");
        let c2 = sample_comic(&db, "Issue 2", "SAGA");

        // Spread offset
        db.set_comic_spread_offset(c1.id, true).expect("set offset");
        assert!(
            db.get_comic(c1.id)
                .expect("get comic")
                .expect("comic exists")
                .spread_offset
        );

        // Series metadata preserves manual rename
        db.rename_comic(c2.id, "My Saga #2").expect("rename");
        let count = db
            .apply_series_metadata("saga", Some("BKV"), Some("FS"), Some("Epic"), Some(2012))
            .expect("apply series meta");
        assert_eq!(count, 2);
        let c2_after = db.get_comic(c2.id).expect("get c2").expect("c2 exists");
        assert_eq!(c2_after.title, "My Saga #2");
        assert_eq!(c2_after.writer.as_deref(), Some("BKV"));

        // EPUB highlights & presets
        let hl = EpubHighlightRecord {
            id: "hl-1".into(),
            comic_id: c1.id,
            chapter_index: 0,
            chapter_title: "Ch 1".into(),
            text: "Hello".into(),
            color: "yellow".into(),
            note: "Great".into(),
            created_at: 1000,
        };
        db.upsert_epub_highlight(&hl).expect("upsert hl");
        assert_eq!(db.list_epub_highlights(c1.id).expect("list hl").len(), 1);

        db.upsert_epub_preset("p-1", "Night", "{\"fontSizePx\":20}")
            .expect("preset");
        assert_eq!(db.list_epub_presets().expect("list presets").len(), 1);

        db.set_reader_pref("showProgressRing", "false")
            .expect("set pref");
        assert_eq!(
            db.get_reader_pref("showProgressRing")
                .expect("get pref")
                .as_deref(),
            Some("false")
        );

        // Stats
        db.record_reading_activity(c1.id, 5, false)
            .expect("record 5");
        db.record_reading_activity(c1.id, 3, true)
            .expect("record 3");
        let stats = db.get_reading_stats().expect("stats");
        assert_eq!(stats.pages_today, 8);
        assert!(stats.current_streak_days >= 1);

        // Backup roundtrip
        db.save_settings(&AppSettings {
            tap_zone_mode: "left-handed".into(),
            ..Default::default()
        })
        .expect("save settings");
        let json = db.export_backup_json().expect("export backup");
        db.delete_epub_highlight("hl-1").expect("del hl");
        db.delete_epub_preset("p-1").expect("del preset");
        let restored = db.import_backup_json(&json).expect("import backup");
        assert!(restored >= 3);
        assert_eq!(db.list_epub_highlights(c1.id).expect("hl after").len(), 1);
        assert_eq!(db.list_epub_presets().expect("presets after").len(), 1);
    }
}
