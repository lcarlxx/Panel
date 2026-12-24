//! Schema v4 database operations:
//! - Per-comic `spread_offset` toggle
//! - Series-level metadata apply (never overwrites manual titles)
//! - SQLite-backed EPUB highlights, custom presets, and reader preferences
//! - Offline reading statistics & streak tracking
//! - Local single-file JSON backup/restore (non-destructive merge)

use crate::db::{DbError, EpubHighlightRecord, EpubPresetRecord, LibraryDb, ReadingStatsRecord};
use chrono::{Duration, Local, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupPayload {
    version: i32,
    exported_at: i64,
    settings_json: Option<String>,
    epub_highlights: Vec<EpubHighlightRecord>,
    epub_presets: Vec<EpubPresetRecord>,
    reader_prefs: Vec<(String, String)>,
    bookmarks: Vec<(String, i64, Option<String>)>,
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
            "SELECT COALESCE(SUM(current_page), 0) FROM comics WHERE is_missing = 0",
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
        let settings_json: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;

        let mut hl_stmt = conn.prepare(
            "SELECT id, comic_id, chapter_index, chapter_title, text, color, note, created_at FROM epub_highlights",
        )?;
        let epub_highlights = hl_stmt
            .query_map([], |row| {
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
             FROM bookmarks b JOIN comics c ON c.id = b.comic_id",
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

        let payload = BackupPayload {
            version: 1,
            exported_at: Utc::now().timestamp_millis(),
            settings_json,
            epub_highlights,
            epub_presets,
            reader_prefs,
            bookmarks,
        };
        Ok(serde_json::to_string_pretty(&payload)?)
    }

    pub fn import_backup_json(&self, json: &str) -> Result<usize, DbError> {
        let payload: BackupPayload = serde_json::from_str(json)?;
        let mut restored = 0usize;
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock();

        if let Some(settings_json) = payload.settings_json {
            let parsed = crate::db::parse_settings_resilient(&settings_json);
            let sanitized = serde_json::to_string(&parsed)?;
            conn.execute(
                "INSERT INTO settings (key, value_json, updated_at)
                 VALUES ('app_settings', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![sanitized, now],
            )?;
            restored += 1;
        }

        for preset in payload.epub_presets {
            conn.execute(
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
            conn.execute(
                "INSERT INTO reader_prefs (key, value_json, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![k, v, now],
            )?;
            restored += 1;
        }

        for hl in payload.epub_highlights {
            let exists: Option<i64> = conn
                .query_row(
                    "SELECT id FROM comics WHERE id = ?1",
                    params![hl.comic_id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_some() {
                conn.execute(
                    "INSERT INTO epub_highlights (id, comic_id, chapter_index, chapter_title, text, color, note, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(id) DO UPDATE SET
                         note = excluded.note,
                         color = excluded.color",
                    params![
                        hl.id,
                        hl.comic_id,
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
            if let Ok(Some(comic_id)) = conn
                .query_row(
                    "SELECT id FROM comics WHERE content_hash = ?1 LIMIT 1",
                    params![hash],
                    |r| r.get::<_, i64>(0),
                )
                .optional()
            {
                conn.execute(
                    "INSERT INTO bookmarks (comic_id, page_index, label, created_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(comic_id, page_index) DO NOTHING",
                    params![comic_id, page_index, label, now],
                )?;
                restored += 1;
            }
        }

        Ok(restored)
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
