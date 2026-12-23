use chrono::Local;
use log::{LevelFilter, Log, Metadata, Record};
use parking_lot::Mutex;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

pub fn log_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match std::env::var_os("PANEL_DATA_DIR") {
        Some(val) if !val.is_empty() => PathBuf::from(val).join("logs"),
        _ => app
            .path()
            .app_log_dir()
            .map_err(|e| format!("failed to resolve app log dir: {e}"))?,
    };
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create log dir: {e}"))?;
    Ok(dir.join("panel.log"))
}

struct FileLogger {
    path: PathBuf,
    file: Mutex<File>,
}

impl FileLogger {
    fn open(path: PathBuf) -> io::Result<Self> {
        rotate_if_needed(&path)?;
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok(Self {
            path,
            file: Mutex::new(file),
        })
    }
}

impl Log for FileLogger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Info
    }

    fn log(&self, record: &Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let timestamp = Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let line = format!(
            "[{}] [{:<5}] [{}] {}\n",
            timestamp,
            record.level(),
            record.target(),
            record.args()
        );
        let mut guard = self.file.lock();
        if let Ok(meta) = guard.metadata() {
            if meta.len() > MAX_LOG_BYTES {
                drop(guard);
                let _ = rotate_if_needed(&self.path);
                if let Ok(reopened) = OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&self.path)
                {
                    let mut guard2 = self.file.lock();
                    *guard2 = reopened;
                    let _ = guard2.write_all(line.as_bytes());
                }
                return;
            }
        }
        let _ = guard.write_all(line.as_bytes());
    }

    fn flush(&self) {
        let mut guard = self.file.lock();
        let _ = guard.flush();
    }
}

fn rotate_if_needed(path: &Path) -> io::Result<()> {
    if let Ok(meta) = fs::metadata(path) {
        if meta.len() > MAX_LOG_BYTES {
            let backup = path.with_extension("log.prev");
            let _ = fs::remove_file(&backup);
            fs::rename(path, backup)?;
        }
    }
    Ok(())
}

pub fn init_file_logger(path: PathBuf) -> Result<(), String> {
    let logger = FileLogger::open(path).map_err(|e| e.to_string())?;
    log::set_boxed_logger(Box::new(logger))
        .map(|()| log::set_max_level(LevelFilter::Info))
        .map_err(|e| e.to_string())
}

pub fn redact_log_text(raw: &str) -> String {
    raw.lines()
        .map(redact_log_line)
        .collect::<Vec<_>>()
        .join("\n")
}

fn redact_log_line(line: &str) -> String {
    // Scrub API key query parameters if ever logged
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    let lower = line.to_ascii_lowercase();
    let mut offset = 0usize;
    while let Some(pos) = lower[offset..].find("api_key=") {
        let abs = offset + pos;
        out.push_str(&line[offset..abs + "api_key=".len()]);
        let after = abs + "api_key=".len();
        let end = line[after..]
            .find(['&', ' ', '"', '\'', ')', ']'])
            .map(|i| after + i)
            .unwrap_or(line.len());
        out.push_str("[REDACTED]");
        offset = end;
        rest = &line[offset..];
    }
    if out.is_empty() {
        out.push_str(line);
    } else {
        out.push_str(rest);
    }

    // Scrub Windows absolute paths (e.g. C:\Users\alice\Comics\issue.cbz -> <path>\issue.cbz)
    let bytes = out.as_bytes();
    let mut result = String::with_capacity(out.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 2 < bytes.len()
            && bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
        {
            let start = i;
            let mut j = i + 3;
            while j < bytes.len()
                && !matches!(
                    bytes[j],
                    b'"' | b'\'' | b'\r' | b'\n' | b',' | b';' | b')' | b']'
                )
            {
                if bytes[j] == b':' && j + 1 < bytes.len() && bytes[j + 1] == b' ' {
                    break;
                }
                j += 1;
            }
            let seg = out[start..j].trim_end();
            let trimmed_len = seg.len();
            if let Some(file_name) = Path::new(seg).file_name().and_then(|s| s.to_str()) {
                result.push_str("<path>/");
                result.push_str(file_name);
            } else {
                result.push_str("<path>");
            }
            i = start + trimmed_len;
            continue;
        }
        if out[i..].starts_with("/Users/")
            || out[i..].starts_with("/home/")
            || out[i..].starts_with("/mnt/")
        {
            let start = i;
            let mut j = i + 1;
            while j < bytes.len()
                && !matches!(
                    bytes[j],
                    b'"' | b'\'' | b'\r' | b'\n' | b',' | b';' | b')' | b']'
                )
            {
                if bytes[j] == b':' && j + 1 < bytes.len() && bytes[j + 1] == b' ' {
                    break;
                }
                j += 1;
            }
            let seg = out[start..j].trim_end();
            let trimmed_len = seg.len();
            if let Some(file_name) = Path::new(seg).file_name().and_then(|s| s.to_str()) {
                result.push_str("<path>/");
                result.push_str(file_name);
            } else {
                result.push_str("<path>");
            }
            i = start + trimmed_len;
            continue;
        }
        let ch = out[i..].chars().next().unwrap_or(' ');
        result.push(ch);
        i += ch.len_utf8();
    }
    result
}

pub fn read_recent_logs(path: &Path, max_bytes: u64) -> io::Result<String> {
    if !path.exists() {
        return Ok(String::from("No log entries recorded yet."));
    }
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    if len > max_bytes {
        file.seek(SeekFrom::Start(len - max_bytes))?;
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    let raw = String::from_utf8_lossy(&buf);
    Ok(redact_log_text(&raw))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tail_of_log_file() {
        let dir = std::env::temp_dir().join(format!("panel_log_test_{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("test.log");
        fs::write(&path, "line1\nline2\nline3\n").expect("write log");
        let tail = read_recent_logs(&path, 12).expect("read tail");
        assert_eq!(tail, "line2\nline3");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn redacts_paths_and_api_keys() {
        let sample = "WARN Skipping C:\\Users\\alice\\Comics\\secret.cbz: bad zip\nINFO GET https://example.com/?api_key=TOPSECRET123&format=json\nWARN Could not watch /home/bob/library/book.epub: missing";
        let redacted = redact_log_text(sample);
        assert!(!redacted.contains("C:\\Users\\alice"));
        assert!(!redacted.contains("/home/bob"));
        assert!(!redacted.contains("TOPSECRET123"));
        assert!(redacted.contains("<path>/secret.cbz"));
        assert!(redacted.contains("api_key=[REDACTED]"));
        assert!(redacted.contains("<path>/book.epub"));
    }
}
