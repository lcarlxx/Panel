use panel_lib::db::migrations::CURRENT_SCHEMA_VERSION;
use panel_lib::db::{EpubHighlightRecord, LibraryDb, LibraryQuery, ScannedComicInput};
use rusqlite::{params, Connection};
use std::path::PathBuf;

fn temp_dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("panel_qa_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).expect("create temp dir");
    d
}

fn create_v2_database(path: &PathBuf) {
    let conn = Connection::open(path).expect("create v2 db");
    conn.execute_batch(
        r#"
        PRAGMA foreign_keys = ON;
        CREATE TABLE folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, last_scanned_at INTEGER);
        CREATE TABLE comics (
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
            updated_at INTEGER NOT NULL,
            writer TEXT,
            penciller TEXT,
            summary TEXT
        );
        CREATE TABLE bookmarks (id INTEGER PRIMARY KEY AUTOINCREMENT, comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, page_index INTEGER NOT NULL, label TEXT, created_at INTEGER NOT NULL, UNIQUE(comic_id, page_index));
        CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
        CREATE TABLE comic_tags (comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (comic_id, tag_id));
        CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE collections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT, created_at INTEGER NOT NULL);
        CREATE TABLE collection_comics (collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE, comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, added_at INTEGER NOT NULL, PRIMARY KEY (collection_id, comic_id));
        CREATE TABLE reading_arcs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT, created_at INTEGER NOT NULL);
        CREATE TABLE arc_items (arc_id INTEGER NOT NULL REFERENCES reading_arcs(id) ON DELETE CASCADE, comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, position INTEGER NOT NULL, PRIMARY KEY (arc_id, comic_id));
        CREATE TABLE panel_guides (id INTEGER PRIMARY KEY AUTOINCREMENT, comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, page_index INTEGER NOT NULL, panel_order INTEGER NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, source TEXT NOT NULL DEFAULT 'manual');
        CREATE TABLE page_ticks (id INTEGER PRIMARY KEY AUTOINCREMENT, comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, page_index INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chapter', UNIQUE(comic_id, page_index, kind));
        CREATE TABLE page_text_index (comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE, page_index INTEGER NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (comic_id, page_index));
        PRAGMA user_version = 2;
        "#,
    )
    .expect("init v2 schema");

    conn.execute(
        "INSERT INTO folders (path, added_at) VALUES (?1, 100)",
        params![r"C:\QA\Comics"],
    )
    .expect("folder");
    let fid = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO comics (folder_id, path, file_name, format, file_size, modified_time, content_hash, title, series, issue_number, year, page_count, current_page, read_status, reading_direction, is_missing, added_at, last_read_at, updated_at, writer)
         VALUES (?1, ?2, 'hero1.cbz', 'cbz', 1024, 1700000000, 'hash_hero_1', 'Hero #1', 'Hero', '1', 2024, 24, 7, 'reading', 'ltr', 0, 100, 200, 200, 'Writer A')",
        params![fid, r"C:\QA\Comics\hero1.cbz"],
    )
    .expect("comic 1");
    let cid = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO bookmarks (comic_id, page_index, label, created_at) VALUES (?1, 7, 'Twist', 200)",
        params![cid],
    )
    .expect("bookmark");
    conn.execute("INSERT INTO tags (name) VALUES ('Sci-Fi')", [])
        .expect("tag");
    let tid = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO comic_tags (comic_id, tag_id) VALUES (?1, ?2)",
        params![cid, tid],
    )
    .expect("comic_tag");
    conn.execute(
        "INSERT INTO collections (name, created_at) VALUES ('Favorites', 100)",
        [],
    )
    .expect("collection");
    let col_id = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO collection_comics (collection_id, comic_id, added_at) VALUES (?1, ?2, 100)",
        params![col_id, cid],
    )
    .expect("collection_comic");
    conn.execute(
        "INSERT INTO reading_arcs (name, created_at) VALUES ('Origin Arc', 100)",
        [],
    )
    .expect("arc");
    let aid = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO arc_items (arc_id, comic_id, position) VALUES (?1, ?2, 0)",
        params![aid, cid],
    )
    .expect("arc_item");
    let settings_json = r#"{"theme":"light","textScale":1.2,"defaultLayout":"double","comicvineApiKey":"SYNTH_CV_KEY_12345","language":"fr"}"#;
    conn.execute(
        "INSERT INTO settings (key, value_json, updated_at) VALUES ('app_settings', ?1, 100)",
        params![settings_json],
    )
    .expect("settings");
}

#[test]
fn step3_schema_v2_to_v4_migration_and_reopen_idempotency() {
    let dir = temp_dir("mig_v4");
    let db_path = dir.join("panel.db");
    create_v2_database(&db_path);

    // First open: migrates v2 -> v3 -> v4 -> v5 -> v6
    {
        let db = LibraryDb::open(&db_path).expect("open & migrate v2->current");
        assert_eq!(db.schema_version().expect("ver"), CURRENT_SCHEMA_VERSION);

        let comics = db.list_comics(&LibraryQuery::default()).expect("comics");
        assert_eq!(comics.len(), 1);
        assert_eq!(comics[0].title, "Hero #1");
        assert_eq!(comics[0].current_page, 7);
        assert_eq!(comics[0].read_status, "reading");
        assert_eq!(comics[0].writer.as_deref(), Some("Writer A"));
        assert!(!comics[0].spread_offset);

        let cid = comics[0].id;
        let bms = db.list_bookmarks(cid).expect("bms");
        assert_eq!(bms.len(), 1);
        assert_eq!(bms[0].label.as_deref(), Some("Twist"));

        let tags = db.list_tags().expect("tags");
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].name, "Sci-Fi");

        let cols = db.list_collections().expect("cols");
        assert_eq!(cols.len(), 1);
        assert_eq!(cols[0].name, "Favorites");

        let arcs = db.list_arcs().expect("arcs");
        assert_eq!(arcs.len(), 1);
        assert_eq!(arcs[0].name, "Origin Arc");
        assert_eq!(arcs[0].comics.len(), 1);

        let settings = db.get_settings().expect("settings");
        assert_eq!(settings.theme, "light");
        assert_eq!(settings.language, "fr");
        assert_eq!(settings.comicvine_api_key, "SYNTH_CV_KEY_12345");

        // Verify new v4 table accepts EPUB highlights
        db.upsert_epub_highlight(&EpubHighlightRecord {
            id: "hl-v4".into(),
            comic_id: cid,
            chapter_index: 0,
            chapter_title: "Ch 1".into(),
            text: "Quote".into(),
            color: "yellow".into(),
            note: "Note".into(),
            created_at: 300,
        })
        .expect("insert epub highlight after migration");
    }

    // Second open: must stay at current version with all records intact and zero duplicates
    {
        let db = LibraryDb::open(&db_path).expect("reopen current");
        assert_eq!(db.schema_version().expect("ver"), CURRENT_SCHEMA_VERSION);
        let comics = db.list_comics(&LibraryQuery::default()).expect("comics");
        assert_eq!(comics.len(), 1);
        assert_eq!(comics[0].current_page, 7);
        assert_eq!(db.list_bookmarks(comics[0].id).expect("bms").len(), 1);
        assert_eq!(db.list_tags().expect("tags").len(), 1);
        assert_eq!(db.list_collections().expect("cols").len(), 1);
        assert_eq!(db.list_arcs().expect("arcs").len(), 1);
        assert_eq!(db.list_epub_highlights(comics[0].id).expect("hl").len(), 1);
        assert_eq!(
            db.get_settings().expect("settings").comicvine_api_key,
            "SYNTH_CV_KEY_12345"
        );
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn step4_audit_backup_v1_export_and_restore() {
    let src = LibraryDb::open_in_memory().expect("src");
    let c = src
        .upsert_comic_from_scan(&ScannedComicInput {
            folder_id: None,
            path: r"C:\QA\book.epub".into(),
            file_name: "book.epub".into(),
            format: "epub".into(),
            file_size: 500,
            modified_time: 10,
            content_hash: "hash_book_1".into(),
            title: "Book 1".into(),
            series: Some("Series A".into()),
            issue_number: Some("1".into()),
            volume: Some("2".into()),
            year: Some(2025),
            writer: None,
            penciller: None,
            summary: None,
            page_count: 10,
            reading_direction: "ltr".into(),
            error_message: None,
        })
        .expect("insert comic");
    src.update_reading_progress(c.id, 4, Some(10))
        .expect("progress");
    src.add_bookmark(c.id, 4, Some("Good part")).expect("bm");
    src.add_tag_to_comic(c.id, "Classic").expect("tag");
    let col = src.create_collection("Best", None).expect("col");
    src.add_comic_to_collection(col.id, c.id).expect("col add");
    let arc = src.create_arc("Read Next", None).expect("arc");
    src.set_arc_comics(arc.id, &[c.id]).expect("arc set");
    src.upsert_epub_highlight(&EpubHighlightRecord {
        id: "h1".into(),
        comic_id: c.id,
        chapter_index: 1,
        chapter_title: "Ch 2".into(),
        text: "Highlight text".into(),
        color: "blue".into(),
        note: "Note".into(),
        created_at: 50,
    })
    .expect("hl");
    src.upsert_epub_preset("p1", "Night", r#"{"fontSizePx":20}"#)
        .expect("preset");
    src.set_reader_pref("showProgressRing", "false")
        .expect("pref");

    let mut s = src.get_settings().expect("settings");
    s.comicvine_api_key = "SECRET_TEST_KEY_999".into();
    s.theme = "light".into();
    src.save_settings(&s).expect("save settings");

    let exported = src.export_backup_json().expect("export");
    // Backup v2 must NOT expose API keys and MUST include tags/collections/arcs/progress/highlights
    assert!(!exported.contains("SECRET_TEST_KEY_999"));
    assert!(exported.contains("Classic"));
    assert!(exported.contains("Best"));
    assert!(exported.contains("Read Next"));
    assert!(exported.contains("hash_book_1"));

    // Import into a DB that already has the matching comic file (different id/path) and its own API key
    let dst = LibraryDb::open_in_memory().expect("dst");
    let mut dst_s = dst.get_settings().expect("dst settings init");
    dst_s.comicvine_api_key = "KEEP_MY_LOCAL_KEY".into();
    dst.save_settings(&dst_s).expect("save dst settings");
    let dst_c = dst
        .upsert_comic_from_scan(&ScannedComicInput {
            folder_id: None,
            path: r"D:\Moved\book_renamed.epub".into(),
            file_name: "book_renamed.epub".into(),
            format: "epub".into(),
            file_size: 500,
            modified_time: 99,
            content_hash: "hash_book_1".into(),
            title: "book_renamed".into(),
            series: None,
            issue_number: None,
            volume: None,
            year: None,
            writer: None,
            penciller: None,
            summary: None,
            page_count: 10,
            reading_direction: "ltr".into(),
            error_message: None,
        })
        .expect("insert dst comic");

    dst.import_backup_json(&exported).expect("import 1");
    dst.import_backup_json(&exported).expect("import 2");

    // Verify full state restored without duplicates AND local API key preserved
    let reloaded_settings = dst.get_settings().expect("dst settings");
    assert_eq!(reloaded_settings.theme, "light");
    assert_eq!(reloaded_settings.comicvine_api_key, "KEEP_MY_LOCAL_KEY");
    let reloaded_c = dst.get_comic(dst_c.id).expect("get").expect("exists");
    assert_eq!(reloaded_c.current_page, 4);
    assert_eq!(reloaded_c.read_status, "reading");
    assert_eq!(reloaded_c.volume.as_deref(), Some("2"));
    assert_eq!(dst.list_bookmarks(dst_c.id).expect("bm").len(), 1);
    assert_eq!(dst.list_tags().expect("tags").len(), 1);
    assert_eq!(dst.list_collections().expect("cols").len(), 1);
    assert_eq!(dst.list_arcs().expect("arcs").len(), 1);
    assert_eq!(dst.list_epub_highlights(dst_c.id).expect("hl").len(), 1);
    assert_eq!(dst.list_epub_presets().expect("presets").len(), 1);
    assert_eq!(
        dst.get_reader_pref("showProgressRing").expect("pref"),
        Some("false".into())
    );

    // Malformed & truncated JSON must fail without wiping existing settings
    assert!(dst
        .import_backup_json("{\"version\":2,\"settingsJson\":")
        .is_err());
    assert!(dst.import_backup_json("not json").is_err());
    assert_eq!(dst.get_settings().expect("after bad import").theme, "light");
}

#[test]
fn ambiguous_relink_never_auto_links_and_manual_resolve_preserves_state() {
    let db = LibraryDb::open_in_memory().expect("db");
    let folder = db.add_folder(r"C:\QA").expect("folder");
    let mk = |path: &str, title: &str| ScannedComicInput {
        folder_id: Some(folder.id),
        path: path.into(),
        file_name: path.rsplit('\\').next().unwrap_or("a.cbz").into(),
        format: "cbz".into(),
        file_size: 2048,
        modified_time: 100,
        content_hash: "identical_hash".into(),
        title: title.into(),
        series: Some("Twins".into()),
        issue_number: Some("1".into()),
        volume: None,
        year: Some(2024),
        writer: None,
        penciller: None,
        summary: None,
        page_count: 20,
        reading_direction: "ltr".into(),
        error_message: None,
    };
    let c1 = db
        .upsert_comic_from_scan(&mk(r"C:\QA\copy1.cbz", "Copy 1"))
        .expect("c1");
    let c2 = db
        .upsert_comic_from_scan(&mk(r"C:\QA\copy2.cbz", "Copy 2"))
        .expect("c2");
    db.update_reading_progress(c1.id, 12, Some(20)).expect("p1");
    db.add_bookmark(c1.id, 12, Some("Keep me")).expect("bm1");

    // Both vanish -> marked missing (never deleted!)
    db.mark_missing_comics_in_folder(folder.id, &std::collections::HashSet::new())
        .expect("mark missing");
    assert!(db.get_comic(c1.id).expect("g").expect("e").is_missing);
    assert!(db.get_comic(c2.id).expect("g").expect("e").is_missing);

    // One reappears at a new path -> must NOT silently auto-link either missing record
    let new_rec = db
        .upsert_comic_from_scan(&mk(r"C:\QA\moved.cbz", "Moved"))
        .expect("moved");
    assert_ne!(new_rec.id, c1.id);
    assert_ne!(new_rec.id, c2.id);

    let amb = db.list_ambiguous_relinks().expect("amb");
    assert_eq!(amb.len(), 1);
    assert_eq!(amb[0].candidates.len(), 2);

    // User manually chooses c1 -> preserves c1's progress & bookmark and cleans up temp row
    let resolved = db.resolve_relink(c1.id, new_rec.id).expect("resolve");
    assert_eq!(resolved.id, c1.id);
    assert!(!resolved.is_missing);
    assert_eq!(resolved.current_page, 12);
    assert_eq!(db.list_bookmarks(c1.id).expect("bms").len(), 1);
    assert!(db.get_comic(new_rec.id).expect("gone").is_none());
}
