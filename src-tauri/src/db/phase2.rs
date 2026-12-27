use crate::db::{
    map_comic, CollectionRecord, ComicRecord, DbError, LibraryDb, PageTickRecord, PanelRectInput,
    PanelRectRecord, ReadingArcRecord, TagRecord, TextSearchHit, SELECT_COMIC,
};
use chrono::Utc;
use rusqlite::params;
use std::collections::HashSet;

impl LibraryDb {
    // ── Tags ─────────────────────────────────────────────────────────────────

    pub fn list_tags(&self) -> Result<Vec<TagRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            r#"SELECT t.id, t.name, COUNT(ct.comic_id) AS comic_count
               FROM tags t
               LEFT JOIN comic_tags ct ON ct.tag_id = t.id
               GROUP BY t.id, t.name
               ORDER BY t.name COLLATE NOCASE ASC"#,
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    comic_count: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_comic_tags(&self, comic_id: i64) -> Result<Vec<TagRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            r#"SELECT t.id, t.name,
                      (SELECT COUNT(*) FROM comic_tags ct2 WHERE ct2.tag_id = t.id)
               FROM tags t
               INNER JOIN comic_tags ct ON ct.tag_id = t.id
               WHERE ct.comic_id = ?1
               ORDER BY t.name COLLATE NOCASE ASC"#,
        )?;
        let rows = stmt
            .query_map(params![comic_id], |r| {
                Ok(TagRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    comic_count: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn add_tag_to_comic(&self, comic_id: i64, raw_name: &str) -> Result<TagRecord, DbError> {
        let name = raw_name.trim();
        let conn = self.conn.lock();
        let existing: Option<(i64, String)> = {
            let mut stmt = conn.prepare("SELECT id, name FROM tags")?;
            let mut rows = stmt.query([])?;
            let target_lower = name.to_lowercase();
            let mut found = None;
            while let Some(row) = rows.next()? {
                let id: i64 = row.get(0)?;
                let existing_name: String = row.get(1)?;
                if existing_name.to_lowercase() == target_lower {
                    found = Some((id, existing_name));
                    break;
                }
            }
            found
        };
        let (tag_id, canonical_name) = match existing {
            Some(pair) => pair,
            None => {
                conn.execute("INSERT INTO tags (name) VALUES (?1)", params![name])?;
                (conn.last_insert_rowid(), name.to_string())
            }
        };
        conn.execute(
            "INSERT OR IGNORE INTO comic_tags (comic_id, tag_id) VALUES (?1, ?2)",
            params![comic_id, tag_id],
        )?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM comic_tags WHERE tag_id = ?1",
            params![tag_id],
            |r| r.get(0),
        )?;
        Ok(TagRecord {
            id: tag_id,
            name: canonical_name,
            comic_count: count,
        })
    }

    pub fn remove_tag_from_comic(&self, comic_id: i64, tag_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM comic_tags WHERE comic_id = ?1 AND tag_id = ?2",
            params![comic_id, tag_id],
        )?;
        Ok(())
    }

    pub fn delete_tag(&self, tag_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM tags WHERE id = ?1", params![tag_id])?;
        Ok(())
    }

    // ── Collections ──────────────────────────────────────────────────────────

    pub fn list_collections(&self) -> Result<Vec<CollectionRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            r#"SELECT c.id, c.name, c.description, COUNT(cc.comic_id), c.created_at
               FROM collections c
               LEFT JOIN collection_comics cc ON cc.collection_id = c.id
               GROUP BY c.id, c.name, c.description, c.created_at
               ORDER BY c.name COLLATE NOCASE ASC"#,
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(CollectionRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    comic_count: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_collection(
        &self,
        raw_name: &str,
        description: Option<&str>,
    ) -> Result<CollectionRecord, DbError> {
        let name = raw_name.trim();
        let now = Utc::now().timestamp();
        let conn = self.conn.lock();
        let existing_id: Option<i64> = {
            let mut stmt = conn.prepare("SELECT id, name FROM collections")?;
            let mut rows = stmt.query([])?;
            let target_lower = name.to_lowercase();
            let mut found = None;
            while let Some(row) = rows.next()? {
                let id: i64 = row.get(0)?;
                let existing_name: String = row.get(1)?;
                if existing_name.to_lowercase() == target_lower {
                    found = Some(id);
                    break;
                }
            }
            found
        };
        let col_id = match existing_id {
            Some(id) => id,
            None => {
                conn.execute(
                    "INSERT INTO collections (name, description, created_at) VALUES (?1, ?2, ?3)",
                    params![name, description, now],
                )?;
                conn.last_insert_rowid()
            }
        };
        let rec = conn.query_row(
            r#"SELECT c.id, c.name, c.description, COUNT(cc.comic_id), c.created_at
               FROM collections c
               LEFT JOIN collection_comics cc ON cc.collection_id = c.id
               WHERE c.id = ?1
               GROUP BY c.id, c.name, c.description, c.created_at"#,
            params![col_id],
            |r| {
                Ok(CollectionRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    comic_count: r.get(3)?,
                    created_at: r.get(4)?,
                })
            },
        )?;
        Ok(rec)
    }

    pub fn delete_collection(&self, collection_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM collection_comics WHERE collection_id = ?1",
            params![collection_id],
        )?;
        conn.execute(
            "DELETE FROM collections WHERE id = ?1",
            params![collection_id],
        )?;
        Ok(())
    }

    pub fn add_comic_to_collection(
        &self,
        collection_id: i64,
        comic_id: i64,
    ) -> Result<(), DbError> {
        let now = Utc::now().timestamp();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT OR IGNORE INTO collection_comics (collection_id, comic_id, added_at) VALUES (?1, ?2, ?3)",
            params![collection_id, comic_id, now],
        )?;
        Ok(())
    }

    pub fn remove_comic_from_collection(
        &self,
        collection_id: i64,
        comic_id: i64,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM collection_comics WHERE collection_id = ?1 AND comic_id = ?2",
            params![collection_id, comic_id],
        )?;
        Ok(())
    }

    pub fn get_comic_collection_ids(&self, comic_id: i64) -> Result<Vec<i64>, DbError> {
        let conn = self.conn.lock();
        let mut stmt =
            conn.prepare("SELECT collection_id FROM collection_comics WHERE comic_id = ?1")?;
        let ids = stmt
            .query_map(params![comic_id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(ids)
    }

    // ── Reading Arcs (Arc Strip) ─────────────────────────────────────────────

    pub fn list_arcs(&self) -> Result<Vec<ReadingArcRecord>, DbError> {
        let conn = self.conn.lock();
        let mut arc_stmt = conn.prepare(
            "SELECT id, name, description, created_at FROM reading_arcs ORDER BY created_at DESC",
        )?;
        let raw_arcs: Vec<(i64, String, Option<String>, i64)> = arc_stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(arc_stmt);

        let mut results = Vec::with_capacity(raw_arcs.len());
        let item_sql = format!(
            "{SELECT_COMIC} INNER JOIN arc_items ai ON ai.comic_id = comics.id WHERE ai.arc_id = ?1 ORDER BY ai.position ASC"
        );

        for (id, name, description, created_at) in raw_arcs {
            let mut item_stmt = conn.prepare(&item_sql)?;
            let comics: Vec<ComicRecord> = item_stmt
                .query_map(params![id], map_comic)?
                .collect::<Result<Vec<_>, _>>()?;
            let completed_count = comics
                .iter()
                .filter(|c| c.read_status == "completed")
                .count();
            let total_count = comics.len();
            results.push(ReadingArcRecord {
                id,
                name,
                description,
                created_at,
                comics,
                completed_count,
                total_count,
            });
        }
        Ok(results)
    }

    pub fn create_arc(
        &self,
        raw_name: &str,
        description: Option<&str>,
    ) -> Result<ReadingArcRecord, DbError> {
        let name = raw_name.trim();
        let now = Utc::now().timestamp();
        let conn = self.conn.lock();
        let existing_id: Option<i64> = {
            let mut stmt = conn.prepare("SELECT id, name FROM reading_arcs")?;
            let mut rows = stmt.query([])?;
            let target_lower = name.to_lowercase();
            let mut found = None;
            while let Some(row) = rows.next()? {
                let id: i64 = row.get(0)?;
                let existing_name: String = row.get(1)?;
                if existing_name.to_lowercase() == target_lower {
                    found = Some(id);
                    break;
                }
            }
            found
        };
        let arc_id = match existing_id {
            Some(id) => id,
            None => {
                conn.execute(
                    "INSERT INTO reading_arcs (name, description, created_at) VALUES (?1, ?2, ?3)",
                    params![name, description, now],
                )?;
                conn.last_insert_rowid()
            }
        };
        let (id, canonical_name, desc, created_at): (i64, String, Option<String>, i64) = conn
            .query_row(
                "SELECT id, name, description, created_at FROM reading_arcs WHERE id = ?1",
                params![arc_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?;
        Ok(ReadingArcRecord {
            id,
            name: canonical_name,
            description: desc,
            created_at,
            comics: Vec::new(),
            completed_count: 0,
            total_count: 0,
        })
    }

    pub fn delete_arc(&self, arc_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM reading_arcs WHERE id = ?1", params![arc_id])?;
        Ok(())
    }

    pub fn set_arc_comics(&self, arc_id: i64, comic_ids: &[i64]) -> Result<(), DbError> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM arc_items WHERE arc_id = ?1", params![arc_id])?;
        let mut seen = HashSet::new();
        for (pos, &comic_id) in comic_ids.iter().enumerate() {
            if seen.insert(comic_id) {
                tx.execute(
                    "INSERT INTO arc_items (arc_id, comic_id, position) VALUES (?1, ?2, ?3)",
                    params![arc_id, comic_id, pos as i64],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    // ── Guided Panel Definitions & Filmstrip Ticks ───────────────────────────

    pub fn get_page_panels(
        &self,
        comic_id: i64,
        page_index: i64,
    ) -> Result<Vec<PanelRectRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            r#"SELECT id, comic_id, page_index, panel_order, x, y, w, h, source
               FROM panel_guides
               WHERE comic_id = ?1 AND page_index = ?2
               ORDER BY panel_order ASC"#,
        )?;
        let rows = stmt
            .query_map(params![comic_id, page_index], |r| {
                Ok(PanelRectRecord {
                    id: r.get(0)?,
                    comic_id: r.get(1)?,
                    page_index: r.get(2)?,
                    panel_order: r.get(3)?,
                    x: r.get(4)?,
                    y: r.get(5)?,
                    w: r.get(6)?,
                    h: r.get(7)?,
                    source: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn save_page_panels(
        &self,
        comic_id: i64,
        page_index: i64,
        panels: &[PanelRectInput],
    ) -> Result<Vec<PanelRectRecord>, DbError> {
        {
            let mut conn = self.conn.lock();
            let tx = conn.transaction()?;
            tx.execute(
                "DELETE FROM panel_guides WHERE comic_id = ?1 AND page_index = ?2",
                params![comic_id, page_index],
            )?;
            for (idx, p) in panels.iter().enumerate() {
                let x = p.x.clamp(0.0, 0.98);
                let y = p.y.clamp(0.0, 0.98);
                let w = p.w.clamp(0.02, 1.0 - x);
                let h = p.h.clamp(0.02, 1.0 - y);
                let src = p.source.as_deref().unwrap_or("manual");
                tx.execute(
                    r#"INSERT INTO panel_guides (comic_id, page_index, panel_order, x, y, w, h, source)
                       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"#,
                    params![comic_id, page_index, idx as i64, x, y, w, h, src],
                )?;
            }
            tx.commit()?;
        }
        self.get_page_panels(comic_id, page_index)
    }

    pub fn list_page_ticks(&self, comic_id: i64) -> Result<Vec<PageTickRecord>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            r#"SELECT id, comic_id, page_index, title, kind
               FROM page_ticks
               WHERE comic_id = ?1
               ORDER BY page_index ASC, kind ASC"#,
        )?;
        let rows = stmt
            .query_map(params![comic_id], |r| {
                Ok(PageTickRecord {
                    id: r.get(0)?,
                    comic_id: r.get(1)?,
                    page_index: r.get(2)?,
                    title: r.get(3)?,
                    kind: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn upsert_page_tick(
        &self,
        comic_id: i64,
        page_index: i64,
        title: &str,
        kind: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            r#"INSERT INTO page_ticks (comic_id, page_index, title, kind)
               VALUES (?1, ?2, ?3, ?4)
               ON CONFLICT(comic_id, page_index, kind) DO UPDATE SET title = excluded.title"#,
            params![comic_id, page_index, title.trim(), kind],
        )?;
        Ok(())
    }

    pub fn delete_page_tick(
        &self,
        comic_id: i64,
        page_index: i64,
        kind: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM page_ticks WHERE comic_id = ?1 AND page_index = ?2 AND kind = ?3",
            params![comic_id, page_index, kind],
        )?;
        Ok(())
    }

    // ── In-Page Text & OCR Cache ─────────────────────────────────────────────

    pub fn upsert_page_text(
        &self,
        comic_id: i64,
        page_index: i64,
        content: &str,
        source: &str,
    ) -> Result<(), DbError> {
        self.upsert_page_text_with_sig(comic_id, page_index, content, source, None, None)
    }

    pub fn upsert_page_text_with_sig(
        &self,
        comic_id: i64,
        page_index: i64,
        content: &str,
        source: &str,
        file_size: Option<i64>,
        modified_time: Option<i64>,
    ) -> Result<(), DbError> {
        let now = Utc::now().timestamp();
        let conn = self.conn.lock();
        conn.execute(
            r#"INSERT INTO page_text_index (comic_id, page_index, content, source, updated_at, file_size, modified_time)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
               ON CONFLICT(comic_id, page_index) DO UPDATE SET
                   content = excluded.content,
                   source = excluded.source,
                   updated_at = excluded.updated_at,
                   file_size = excluded.file_size,
                   modified_time = excluded.modified_time"#,
            params![comic_id, page_index, content, source, now, file_size, modified_time],
        )?;
        Ok(())
    }

    pub fn get_indexed_page_indices(&self, comic_id: i64) -> Result<HashSet<i64>, DbError> {
        let conn = self.conn.lock();
        let mut stmt =
            conn.prepare("SELECT page_index FROM page_text_index WHERE comic_id = ?1")?;
        let set = stmt
            .query_map(params![comic_id], |r| r.get(0))?
            .collect::<Result<HashSet<i64>, _>>()?;
        Ok(set)
    }

    pub fn get_indexed_page_indices_for_sig(
        &self,
        comic_id: i64,
        file_size: i64,
        modified_time: i64,
    ) -> Result<HashSet<i64>, DbError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT page_index FROM page_text_index WHERE comic_id = ?1 AND file_size = ?2 AND modified_time = ?3",
        )?;
        let set = stmt
            .query_map(params![comic_id, file_size, modified_time], |r| r.get(0))?
            .collect::<Result<HashSet<i64>, _>>()?;
        Ok(set)
    }

    pub fn search_comic_text(
        &self,
        comic_id: i64,
        raw_query: &str,
    ) -> Result<Vec<TextSearchHit>, DbError> {
        let needle = raw_query.trim();
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        let needle_lower = needle.to_lowercase();
        let conn = self.conn.lock();
        let rows: Vec<(i64, String, String)> = if needle.is_ascii() {
            let escaped = crate::db::escape_like_pattern(needle);
            let pattern = format!("%{escaped}%");
            let mut stmt = conn.prepare(
                r#"SELECT page_index, content, source
                   FROM page_text_index
                   WHERE comic_id = ?1 AND content LIKE ?2 ESCAPE '\' COLLATE NOCASE
                   ORDER BY page_index ASC
                   LIMIT 200"#,
            )?;
            let out = stmt
                .query_map(params![comic_id, pattern], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            out
        } else {
            let mut stmt = conn.prepare(
                r#"SELECT page_index, content, source
                   FROM page_text_index
                   WHERE comic_id = ?1
                   ORDER BY page_index ASC"#,
            )?;
            let out: Vec<(i64, String, String)> = stmt
                .query_map(params![comic_id], |r| {
                    Ok((r.get(0)?, r.get::<_, String>(1)?, r.get(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .filter(|(_, content, _)| content.to_lowercase().contains(&needle_lower))
                .take(200)
                .collect();
            out
        };

        let mut hits = Vec::new();
        let max_total = 300usize;
        let max_per_page = 50usize;
        for (page_index, content, source) in rows {
            if hits.len() >= max_total {
                break;
            }
            let remaining = max_total - hits.len();
            let snippets = make_all_snippets(&content, &needle_lower, max_per_page.min(remaining));
            for (match_index, snippet) in snippets {
                hits.push(TextSearchHit {
                    comic_id,
                    page_index,
                    match_index,
                    snippet,
                    source: source.clone(),
                });
            }
        }
        Ok(hits)
    }
}

fn make_all_snippets(content: &str, needle_lower: &str, max_hits: usize) -> Vec<(usize, String)> {
    let collapsed = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if needle_lower.is_empty() || max_hits == 0 {
        return Vec::new();
    }
    let chars: Vec<char> = collapsed.chars().collect();
    let mut lower = String::with_capacity(collapsed.len());
    let mut lower_char_to_orig: Vec<usize> = Vec::with_capacity(chars.len());
    for (orig_idx, &ch) in chars.iter().enumerate() {
        for lc in ch.to_lowercase() {
            lower.push(lc);
            lower_char_to_orig.push(orig_idx);
        }
    }
    let mut results = Vec::new();
    let mut search_from = 0usize;
    let mut match_index = 0usize;

    while results.len() < max_hits && search_from < lower.len() {
        let Some(rel_byte_idx) = lower[search_from..].find(needle_lower) else {
            break;
        };
        let byte_idx = search_from + rel_byte_idx;
        let match_end_byte = byte_idx + needle_lower.len();
        let lower_start_char = lower[..byte_idx].chars().count();
        let lower_end_char = lower[..match_end_byte].chars().count();
        let orig_start = lower_char_to_orig
            .get(lower_start_char)
            .copied()
            .unwrap_or(chars.len());
        let orig_end = if lower_end_char == 0 {
            orig_start
        } else {
            lower_char_to_orig
                .get(lower_end_char.saturating_sub(1))
                .map(|&i| (i + 1).min(chars.len()))
                .unwrap_or(chars.len())
        };
        let start = orig_start.saturating_sub(42).min(chars.len());
        let end = (orig_end + 68).min(chars.len()).max(start);
        let mut out = String::new();
        if start > 0 {
            out.push('…');
        }
        let slice: String = chars[start..end].iter().collect();
        out.push_str(&slice);
        if end < chars.len() {
            out.push('…');
        }
        results.push((match_index, out));
        match_index += 1;
        search_from = match_end_byte;
    }

    if results.is_empty() {
        results.push((0, chars.iter().take(120).collect()));
    }
    results
}

#[cfg(test)]
mod tests {
    use crate::db::{LibraryDb, LibraryQuery, PanelRectInput, ScannedComicInput};

    fn insert_sample(db: &LibraryDb, folder_id: i64, name: &str, hash: &str) -> i64 {
        db.upsert_comic_from_scan(&ScannedComicInput {
            folder_id: Some(folder_id),
            path: format!(r"C:\Comics\{name}"),
            file_name: name.to_string(),
            format: "cbz".to_string(),
            file_size: 2048,
            modified_time: 1_700_000_000,
            content_hash: hash.to_string(),
            title: name.to_string(),
            series: Some("X-Men".to_string()),
            issue_number: Some("1".to_string()),
            volume: None,
            year: Some(1980),
            writer: Some("Chris Claremont".to_string()),
            penciller: Some("John Byrne".to_string()),
            summary: Some("Dark Phoenix rises.".to_string()),
            page_count: 34,
            reading_direction: "ltr".to_string(),
            error_message: None,
        })
        .expect("insert comic")
        .id
    }

    #[test]
    fn manages_tags_collections_arcs_panels_ticks_and_text_search() {
        let db = LibraryDb::open_in_memory().expect("db");
        assert_eq!(
            db.schema_version().expect("v"),
            crate::db::migrations::CURRENT_SCHEMA_VERSION
        );

        let folder = db.add_folder(r"C:\Comics").expect("folder");
        let c1 = insert_sample(&db, folder.id, "issue1.cbz", "h1");
        let c2 = insert_sample(&db, folder.id, "issue2.cbz", "h2");

        // Tags & filtering
        let tag = db.add_tag_to_comic(c1, "Mutants").expect("add tag");
        assert_eq!(tag.comic_count, 1);
        let by_tag = db
            .list_comics(&LibraryQuery {
                tag_id: Some(tag.id),
                ..Default::default()
            })
            .expect("filter tag");
        assert_eq!(by_tag.len(), 1);
        assert_eq!(by_tag[0].id, c1);
        assert_eq!(by_tag[0].writer.as_deref(), Some("Chris Claremont"));

        // Collections & filtering
        let col = db
            .create_collection("Classics", Some("Must-read issues"))
            .expect("col");
        db.add_comic_to_collection(col.id, c2).expect("add to col");
        let by_col = db
            .list_comics(&LibraryQuery {
                collection_id: Some(col.id),
                ..Default::default()
            })
            .expect("filter col");
        assert_eq!(by_col.len(), 1);
        assert_eq!(by_col[0].id, c2);

        // Reading Arc Strip ordering & progress
        let arc = db
            .create_arc("Dark Phoenix Saga", Some("Reading order"))
            .expect("arc");
        db.set_arc_comics(arc.id, &[c2, c1]).expect("set arc");
        db.update_reading_progress(c2, 33, Some(34))
            .expect("complete c2");
        let arcs = db.list_arcs().expect("list arcs");
        assert_eq!(arcs.len(), 1);
        assert_eq!(arcs[0].total_count, 2);
        assert_eq!(arcs[0].completed_count, 1);
        assert_eq!(arcs[0].comics[0].id, c2);
        assert_eq!(arcs[0].comics[1].id, c1);

        // Panel guides & chapter ticks
        let saved = db
            .save_page_panels(
                c1,
                0,
                &[
                    PanelRectInput {
                        x: 0.0,
                        y: 0.0,
                        w: 0.5,
                        h: 0.5,
                        source: Some("manual".to_string()),
                    },
                    PanelRectInput {
                        x: 0.5,
                        y: 0.0,
                        w: 0.5,
                        h: 0.5,
                        source: Some("manual".to_string()),
                    },
                ],
            )
            .expect("save panels");
        assert_eq!(saved.len(), 2);

        db.upsert_page_tick(c1, 5, "Splash Page", "splash")
            .expect("tick");
        assert_eq!(db.list_page_ticks(c1).expect("ticks").len(), 1);

        // Text / OCR search index
        db.upsert_page_text(c1, 3, "Jean Grey unleashes the Phoenix Force!", "ocr")
            .expect("upsert text");
        let hits = db.search_comic_text(c1, "phoenix").expect("search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].page_index, 3);
        assert!(hits[0].snippet.contains("Phoenix"));
    }

    #[test]
    fn make_all_snippets_handles_unicode_case_expansion_without_panicking() {
        // Turkish capital dotted I ('İ') expands from 1 char to 2 chars under to_lowercase().
        let content = format!("{} target word", "İ".repeat(80));
        let snippets = super::make_all_snippets(&content, "target", 5);
        assert_eq!(snippets.len(), 1);
        assert!(snippets[0].1.contains("target"));
    }
}
