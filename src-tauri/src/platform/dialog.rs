//! Native Save As file dialog with explicit error logging and proper COM lifecycle on Windows.

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

/// Formats extension lists into Win32 filter spec patterns (e.g. `["jpg", "jpeg"]` -> `"*.jpg;*.jpeg"`).
pub fn format_filter_pattern(extensions: &[String]) -> String {
    let cleaned: Vec<String> = extensions
        .iter()
        .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|ext| !ext.is_empty())
        .map(|ext| format!("*.{ext}"))
        .collect();
    if cleaned.is_empty() {
        "*.*".to_string()
    } else {
        cleaned.join(";")
    }
}

/// Strips Windows-forbidden filename characters and trims excessive length.
pub fn sanitize_default_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            other => other,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        return "page.png".to_string();
    }
    trimmed.chars().take(120).collect()
}

/// Returns `true` for `HRESULT_FROM_WIN32(ERROR_CANCELLED)` (`0x800704C7`).
pub fn is_cancelled_hresult(code: i32) -> bool {
    code == 0x8007_04C7u32 as i32
}

#[cfg(target_os = "windows")]
mod imp {
    use super::{
        format_filter_pattern, is_cancelled_hresult, sanitize_default_filename, SaveDialogFilter,
    };
    use crate::platform::normalize_fs_path;
    use std::ffi::c_void;
    use std::path::PathBuf;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, RPC_E_CHANGED_MODE, S_FALSE, S_OK};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileSaveDialog, IFileSaveDialog, IShellItem, SHCreateItemFromParsingName,
        FOS_FORCEFILESYSTEM, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
    };

    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init_sta() -> Result<Self, String> {
            let hr =
                unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
            if hr == S_OK || hr == S_FALSE {
                Ok(Self {
                    should_uninit: true,
                })
            } else if hr == RPC_E_CHANGED_MODE {
                Ok(Self {
                    should_uninit: false,
                })
            } else {
                Err(format!("COM initialization failed: 0x{:08X}", hr.0 as u32))
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    unsafe fn run_save_dialog(
        owner: Option<HWND>,
        title: Option<&str>,
        default_name: Option<&str>,
        default_dir: Option<&PathBuf>,
        filters: &[SaveDialogFilter],
    ) -> Result<Option<PathBuf>, String> {
        let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("CoCreateInstance(FileSaveDialog) failed: {e}"))?;

        let opts = dialog
            .GetOptions()
            .map_err(|e| format!("IFileSaveDialog::GetOptions failed: {e}"))?;
        dialog
            .SetOptions(opts | FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)
            .map_err(|e| format!("IFileSaveDialog::SetOptions failed: {e}"))?;

        // Build owned wide strings before creating COMDLG_FILTERSPEC pointers.
        let owned_filters: Vec<(Vec<u16>, Vec<u16>)> = if filters.is_empty() {
            vec![(to_wide("All Files"), to_wide("*.*"))]
        } else {
            filters
                .iter()
                .map(|f| {
                    (
                        to_wide(&f.name),
                        to_wide(&format_filter_pattern(&f.extensions)),
                    )
                })
                .collect()
        };
        let specs: Vec<COMDLG_FILTERSPEC> = owned_filters
            .iter()
            .map(|(name, spec)| COMDLG_FILTERSPEC {
                pszName: PCWSTR(name.as_ptr()),
                pszSpec: PCWSTR(spec.as_ptr()),
            })
            .collect();

        if let Some(first_ext) = filters
            .first()
            .and_then(|f| f.extensions.first())
            .map(|e| e.trim().trim_start_matches('.'))
            .filter(|e| !e.is_empty())
        {
            let wide_ext = to_wide(first_ext);
            dialog
                .SetDefaultExtension(PCWSTR(wide_ext.as_ptr()))
                .map_err(|e| format!("SetDefaultExtension failed: {e}"))?;
        }

        dialog
            .SetFileTypes(&specs)
            .map_err(|e| format!("SetFileTypes failed: {e}"))?;

        if let Some(dir) = default_dir.filter(|p| p.is_dir()) {
            let dir_str = dir.to_string_lossy();
            let clean = dir_str.strip_prefix(r"\\?\").unwrap_or(&dir_str);
            let wide_dir = to_wide(clean);
            match SHCreateItemFromParsingName::<_, _, IShellItem>(PCWSTR(wide_dir.as_ptr()), None) {
                Ok(folder_item) => {
                    if let Err(e) = dialog.SetFolder(&folder_item) {
                        log::warn!("SetFolder({clean}) failed: {e}");
                    }
                }
                Err(e) => {
                    log::warn!("SHCreateItemFromParsingName({clean}) failed: {e}");
                }
            }
        }

        if let Some(name) = default_name {
            let safe = sanitize_default_filename(name);
            let wide_name = to_wide(&safe);
            dialog
                .SetFileName(PCWSTR(wide_name.as_ptr()))
                .map_err(|e| format!("SetFileName({safe}) failed: {e}"))?;
        }

        if let Some(t) = title.filter(|s| !s.trim().is_empty()) {
            let wide_title = to_wide(t);
            if let Err(e) = dialog.SetTitle(PCWSTR(wide_title.as_ptr())) {
                log::warn!("SetTitle failed: {e}");
            }
        }

        match dialog.Show(owner) {
            Ok(()) => {}
            Err(e) if is_cancelled_hresult(e.code().0) => return Ok(None),
            Err(e) => {
                return Err(format!(
                    "IFileSaveDialog::Show failed: {e} (0x{:08X})",
                    e.code().0 as u32
                ));
            }
        }

        let item = dialog
            .GetResult()
            .map_err(|e| format!("IFileSaveDialog::GetResult failed: {e}"))?;
        let raw_pwstr: PWSTR = item
            .GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|e| format!("IShellItem::GetDisplayName failed: {e}"))?;
        let path_string = raw_pwstr
            .to_string()
            .map_err(|e| format!("Selected path is not valid UTF-16: {e}"));
        CoTaskMemFree(Some(raw_pwstr.0 as *const c_void));

        let path = normalize_fs_path(&PathBuf::from(path_string?));
        Ok(Some(path))
    }

    pub fn pick_save_file(
        parent_hwnd: Option<isize>,
        title: Option<String>,
        default_name: Option<String>,
        default_dir: Option<PathBuf>,
        filters: Vec<SaveDialogFilter>,
    ) -> Result<Option<PathBuf>, String> {
        // Spawn a clean STA thread so we never block WebView2's UI loop or inherit MTA mode.
        let handle = std::thread::Builder::new()
            .name("panel-save-dialog".to_string())
            .spawn(move || {
                let _com = ComGuard::init_sta()?;
                let owner = parent_hwnd
                    .filter(|&h| h != 0)
                    .map(|h| HWND(h as *mut c_void));

                let first = unsafe {
                    run_save_dialog(
                        owner,
                        title.as_deref(),
                        default_name.as_deref(),
                        default_dir.as_ref(),
                        &filters,
                    )
                };
                match first {
                    Err(err) if owner.is_some() => {
                        log::warn!("Owned save dialog failed ({err}); retrying unowned");
                        unsafe {
                            run_save_dialog(
                                None,
                                title.as_deref(),
                                default_name.as_deref(),
                                default_dir.as_ref(),
                                &filters,
                            )
                        }
                    }
                    other => other,
                }
            })
            .map_err(|e| format!("failed to spawn save dialog thread: {e}"))?;

        handle
            .join()
            .map_err(|_| "save dialog thread panicked".to_string())?
    }
}

#[cfg(target_os = "windows")]
pub use imp::pick_save_file;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_filter_patterns() {
        assert_eq!(format_filter_pattern(&["png".into()]), "*.png");
        assert_eq!(
            format_filter_pattern(&[".JPG".into(), " jpeg ".into()]),
            "*.jpg;*.jpeg"
        );
        assert_eq!(format_filter_pattern(&[]), "*.*");
    }

    #[test]
    fn sanitizes_default_filenames() {
        assert_eq!(
            sanitize_default_filename("Batman: Year One? #1.png"),
            "Batman_ Year One_ #1.png"
        );
        assert_eq!(sanitize_default_filename("   ...  "), "page.png");
        let long = "a".repeat(200);
        assert_eq!(sanitize_default_filename(&long).len(), 120);
    }

    #[test]
    fn detects_error_cancelled_hresult() {
        assert!(is_cancelled_hresult(0x8007_04C7u32 as i32));
        assert!(!is_cancelled_hresult(0x8000_4005u32 as i32));
    }
}
