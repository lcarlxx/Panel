use rusqlite::Connection;

pub const CURRENT_SCHEMA_VERSION: i32 = 6;

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    added_at INTEGER NOT NULL,
    last_scanned_at INTEGER
);

CREATE TABLE IF NOT EXISTS comics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    path TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    format TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    modified_time INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    series TEXT,
    issue_number TEXT,
    year INTEGER,
    page_count INTEGER NOT NULL DEFAULT 0,
    current_page INTEGER NOT NULL DEFAULT 0,
    read_status TEXT NOT NULL DEFAULT 'unread',
    reading_direction TEXT NOT NULL DEFAULT 'ltr',
    is_missing INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    cover_accent TEXT,
    added_at INTEGER NOT NULL,
    last_read_at INTEGER,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comics_folder_id ON comics(folder_id);
CREATE INDEX IF NOT EXISTS idx_comics_content_hash ON comics(content_hash);
CREATE INDEX IF NOT EXISTS idx_comics_read_status ON comics(read_status);
CREATE INDEX IF NOT EXISTS idx_comics_last_read_at ON comics(last_read_at);

CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE(comic_id, page_index)
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_comic_id ON bookmarks(comic_id);

CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS comic_tags (
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (comic_id, tag_id)
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
"#;

const MIGRATION_V2: &str = r#"
ALTER TABLE comics ADD COLUMN writer TEXT;
ALTER TABLE comics ADD COLUMN penciller TEXT;
ALTER TABLE comics ADD COLUMN summary TEXT;

CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_comics (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (collection_id, comic_id)
);

CREATE TABLE IF NOT EXISTS reading_arcs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS arc_items (
    arc_id INTEGER NOT NULL REFERENCES reading_arcs(id) ON DELETE CASCADE,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (arc_id, comic_id)
);

CREATE INDEX IF NOT EXISTS idx_arc_items_order ON arc_items(arc_id, position);

CREATE TABLE IF NOT EXISTS panel_guides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    panel_order INTEGER NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL,
    h REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual'
);

CREATE INDEX IF NOT EXISTS idx_panel_guides_page ON panel_guides(comic_id, page_index, panel_order);

CREATE TABLE IF NOT EXISTS page_ticks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'chapter',
    UNIQUE(comic_id, page_index, kind)
);

CREATE INDEX IF NOT EXISTS idx_page_ticks_comic ON page_ticks(comic_id, page_index);

CREATE TABLE IF NOT EXISTS page_text_index (
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (comic_id, page_index)
);
"#;

const MIGRATION_V3: &str = r#"
ALTER TABLE comics ADD COLUMN title_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comics ADD COLUMN metadata_source TEXT NOT NULL DEFAULT 'filename';
ALTER TABLE page_text_index ADD COLUMN file_size INTEGER;
ALTER TABLE page_text_index ADD COLUMN modified_time INTEGER;
"#;

const MIGRATION_V4: &str = r#"
ALTER TABLE comics ADD COLUMN spread_offset INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS epub_highlights (
    id TEXT PRIMARY KEY,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    chapter_index INTEGER NOT NULL,
    chapter_title TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'yellow',
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_epub_highlights_comic ON epub_highlights(comic_id, chapter_index);

CREATE TABLE IF NOT EXISTS epub_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reader_prefs (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
    pages_read INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    day_key TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(comic_id, day_key)
);

CREATE INDEX IF NOT EXISTS idx_reading_sessions_day ON reading_sessions(day_key);
"#;

const MIGRATION_V5: &str = r#"
ALTER TABLE comics ADD COLUMN volume TEXT;

CREATE TABLE IF NOT EXISTS series_display_presets (
    series_key TEXT PRIMARY KEY,
    cleanup_preset TEXT NOT NULL DEFAULT 'off',
    cleanup_intensity REAL NOT NULL DEFAULT 0.0,
    updated_at INTEGER NOT NULL
);
"#;

const MIGRATION_V6: &str = r#"
ALTER TABLE comics ADD COLUMN cover_page_index INTEGER;
"#;

pub fn run_migrations(conn: &mut Connection) -> Result<(), rusqlite::Error> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    let mut version: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;

    if version < 1 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V1)?;
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
        version = 1;
    }

    if version < 2 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V2)?;
        tx.pragma_update(None, "user_version", 2)?;
        tx.commit()?;
        version = 2;
    }

    if version < 3 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V3)?;
        tx.pragma_update(None, "user_version", 3)?;
        tx.commit()?;
        version = 3;
    }

    if version < 4 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V4)?;
        tx.pragma_update(None, "user_version", 4)?;
        tx.commit()?;
        version = 4;
    }

    if version < 5 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V5)?;
        tx.pragma_update(None, "user_version", 5)?;
        tx.commit()?;
    }

    if version < 6 {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATION_V6)?;
        tx.pragma_update(None, "user_version", 6)?;
        tx.commit()?;
    }

    Ok(())
}
