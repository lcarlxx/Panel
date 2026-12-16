use chrono::Local;
use log::{LevelFilter, Log, Metadata, Record};
use parking_lot::Mutex;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

pub fn log_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|e| format!("failed to resolve app log dir: {e}"))?;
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
    Ok(String::from_utf8_lossy(&buf).into_owned())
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
        assert_eq!(tail, "line2\nline3\n");
        let _ = fs::remove_dir_all(&dir);
    }
}
