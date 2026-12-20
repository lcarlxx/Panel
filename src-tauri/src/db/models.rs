use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderRecord {
    pub id: i64,
    pub path: String,
    pub added_at: i64,
    pub last_scanned_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicRecord {
    pub id: i64,
    pub folder_id: Option<i64>,
    pub path: String,
    pub file_name: String,
    pub format: String,
    pub file_size: i64,
    pub modified_time: i64,
    pub content_hash: String,
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub year: Option<i32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub page_count: i64,
    pub current_page: i64,
    pub read_status: String,
    pub reading_direction: String,
    pub is_missing: bool,
    pub error_message: Option<String>,
    pub cover_accent: Option<String>,
    pub added_at: i64,
    pub last_read_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ScannedComicInput {
    pub folder_id: Option<i64>,
    pub path: String,
    pub file_name: String,
    pub format: String,
    pub file_size: i64,
    pub modified_time: i64,
    pub content_hash: String,
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub year: Option<i32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub page_count: i64,
    pub reading_direction: String,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkRecord {
    pub id: i64,
    pub comic_id: i64,
    pub page_index: i64,
    pub label: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRecord {
    pub id: i64,
    pub name: String,
    pub comic_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionRecord {
    pub id: i64,
    pub name: String,
    pub description: Option<String>,
    pub comic_count: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingArcRecord {
    pub id: i64,
    pub name: String,
    pub description: Option<String>,
    pub created_at: i64,
    pub comics: Vec<ComicRecord>,
    pub completed_count: usize,
    pub total_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelRectRecord {
    pub id: i64,
    pub comic_id: i64,
    pub page_index: i64,
    pub panel_order: i64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelRectInput {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageTickRecord {
    pub id: i64,
    pub comic_id: i64,
    pub page_index: i64,
    pub title: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSearchHit {
    pub comic_id: i64,
    pub page_index: i64,
    pub snippet: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub content_hash: String,
    pub comics: Vec<ComicRecord>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryQuery {
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub filter_status: Option<String>,
    pub folder_id: Option<i64>,
    pub tag_id: Option<i64>,
    pub collection_id: Option<i64>,
    pub search: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme: String,
    pub text_scale: f64,
    pub default_layout: String,
    pub default_fit_mode: String,
    pub default_reading_direction: String,
    pub default_paper_stock: String,
    pub spot_color_sampling: bool,
    pub touch_sensitivity: f64,
    pub language: String,
    pub check_updates_prompt: bool,
    #[serde(default)]
    pub comicvine_api_key: String,
    #[serde(default = "default_true")]
    pub show_format_badge: bool,
    #[serde(default = "default_epub_theme")]
    pub epub_theme: String,
}

fn default_true() -> bool {
    true
}

fn default_epub_theme() -> String {
    "dark".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "comic".to_string(),
            text_scale: 1.0,
            default_layout: "single".to_string(),
            default_fit_mode: "fit-screen".to_string(),
            default_reading_direction: "ltr".to_string(),
            default_paper_stock: "raw".to_string(),
            spot_color_sampling: true,
            touch_sensitivity: 1.0,
            language: "en".to_string(),
            check_updates_prompt: true,
            comicvine_api_key: String::new(),
            show_format_badge: true,
            epub_theme: "dark".to_string(),
        }
    }
}
