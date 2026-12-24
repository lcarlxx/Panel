//! Platform-specific integration hooks.
//!
//! Keep all OS-specific code isolated here so Linux and macOS targets can be
//! added cleanly in later releases.

pub mod dialog;
pub mod ocr;
pub mod ocr_external;

use tauri::AppHandle;

/// Normalize paths on Windows to handle long paths and Unicode cleanly.
pub fn normalize_fs_path(path: &std::path::Path) -> std::path::PathBuf {
    #[cfg(target_os = "windows")]
    {
        // Strip extended-length UNC prefix (`\\?\`) for display/DB keys while
        // preserving full Unicode fidelity.
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return std::path::PathBuf::from(stripped);
        }
        path.to_path_buf()
    }
    #[cfg(not(target_os = "windows"))]
    {
        path.to_path_buf()
    }
}

/// Win32 file attribute flags indicating an unhydrated cloud-only placeholder (e.g. OneDrive).
pub const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
pub const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
pub const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;

/// Returns `true` when the raw Windows file attribute mask represents a cloud-only stub
/// whose contents should NOT be read/hashed (avoids triggering forced downloads).
pub fn is_cloud_placeholder_attrs(attrs: u32) -> bool {
    (attrs
        & (FILE_ATTRIBUTE_OFFLINE
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS))
        != 0
}

/// Returns `true` if `path` is a cloud-only placeholder (e.g., OneDrive Files On-Demand).
/// Uses metadata only and never reads file contents or triggers hydration.
pub fn is_cloud_placeholder(path: &std::path::Path) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        std::fs::symlink_metadata(path)
            .map(|m| is_cloud_placeholder_attrs(m.file_attributes()))
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        false
    }
}

/// Apply OS-specific window defaults (e.g., Windows dark title bar / DPI readiness).
pub fn configure_main_window(_app: &AppHandle) {
    // High-DPI awareness is enabled by default in Tauri 2 on Windows via the
    // embedded application manifest (PerMonitorV2).
}

#[cfg(test)]
mod tests {
    use super::{
        is_cloud_placeholder_attrs, normalize_fs_path, FILE_ATTRIBUTE_OFFLINE,
        FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_ATTRIBUTE_RECALL_ON_OPEN,
    };
    use std::path::Path;

    #[test]
    fn detects_cloud_only_file_attributes() {
        assert!(!is_cloud_placeholder_attrs(0));
        assert!(!is_cloud_placeholder_attrs(0x20)); // FILE_ATTRIBUTE_ARCHIVE
        assert!(is_cloud_placeholder_attrs(FILE_ATTRIBUTE_OFFLINE));
        assert!(is_cloud_placeholder_attrs(FILE_ATTRIBUTE_RECALL_ON_OPEN));
        assert!(is_cloud_placeholder_attrs(
            FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
        ));
        assert!(is_cloud_placeholder_attrs(
            0x20 | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
        ));
    }

    #[test]
    fn preserves_unicode_paths() {
        let p = Path::new(r"C:\Comics\日本語\issue_01.cbz");
        assert_eq!(normalize_fs_path(p), p);
    }

    #[test]
    fn handles_very_long_paths() {
        // Windows MAX_PATH is 260; a 300+ char path must not be truncated or
        // mangled by normalization.
        let deep = format!(
            r"C:\Comics\{}\issue_01.cbz",
            "very_long_folder_name".repeat(15)
        );
        assert!(deep.len() > 260, "fixture must exceed MAX_PATH");
        let p = Path::new(&deep);
        assert_eq!(normalize_fs_path(p), p);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn strips_verbatim_prefix_on_windows() {
        let p = Path::new(r"\\?\C:\Comics\LongPath\issue.cbz");
        assert_eq!(
            normalize_fs_path(p),
            Path::new(r"C:\Comics\LongPath\issue.cbz")
        );
    }
}
