use crate::db::ComicRecord;
use crate::formats::{self, FormatError, PageContent};
use parking_lot::Mutex;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Maximum memory held in the decoded-page RAM cache (192 MiB).
/// Keeps total app RSS well below the 800 MiB target even on 300-page comics.
const MAX_RAM_CACHE_BYTES: usize = 192 * 1024 * 1024;
const MAX_RAM_CACHE_ITEMS: usize = 48;

#[derive(Debug, Clone)]
pub struct CachedImagePage {
    pub bytes: Arc<Vec<u8>>,
    pub mime_type: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

struct MemoryLru {
    map: HashMap<String, CachedImagePage>,
    order: VecDeque<String>,
    total_bytes: usize,
}

impl MemoryLru {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            total_bytes: 0,
        }
    }

    fn get(&mut self, key: &str) -> Option<CachedImagePage> {
        let entry = self.map.get(key)?.clone();
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.to_string());
        Some(entry)
    }

    fn insert(&mut self, key: String, val: CachedImagePage) {
        let item_bytes = val.bytes.len();
        if item_bytes > MAX_RAM_CACHE_BYTES / 2 {
            return;
        }
        if let Some(old) = self.map.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(old.bytes.len());
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
        }
        while (self.total_bytes + item_bytes > MAX_RAM_CACHE_BYTES
            || self.map.len() >= MAX_RAM_CACHE_ITEMS)
            && !self.order.is_empty()
        {
            if let Some(oldest_key) = self.order.pop_front() {
                if let Some(removed) = self.map.remove(&oldest_key) {
                    self.total_bytes = self.total_bytes.saturating_sub(removed.bytes.len());
                }
            }
        }
        self.total_bytes += item_bytes;
        self.order.push_back(key.clone());
        self.map.insert(key, val);
    }

    #[cfg(test)]
    fn total_bytes(&self) -> usize {
        self.total_bytes
    }
}

pub struct MediaCache {
    root_dir: PathBuf,
    thumbs_dir: PathBuf,
    filmstrip_dir: PathBuf,
    pages_dir: PathBuf,
    pdfium_dirs: Vec<PathBuf>,
    ram: Mutex<MemoryLru>,
    inflight_preloads: Mutex<HashSet<String>>,
    /// Dedicated background thread pool for disk writes and lookahead preloads so
    /// live interactive `panel://page` requests are never starved (`PERF-02`).
    bg_pool: Arc<rayon::ThreadPool>,
}

impl MediaCache {
    pub fn new(root_dir: PathBuf, pdfium_dirs: Vec<PathBuf>) -> std::io::Result<Self> {
        let thumbs_dir = root_dir.join("thumbs");
        let filmstrip_dir = root_dir.join("filmstrip");
        let pages_dir = root_dir.join("pages");
        fs::create_dir_all(&thumbs_dir)?;
        fs::create_dir_all(&filmstrip_dir)?;
        fs::create_dir_all(&pages_dir)?;
        let bg_threads = std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 4))
            .unwrap_or(2);
        let bg_pool = rayon::ThreadPoolBuilder::new()
            .num_threads(bg_threads)
            .thread_name(|i| format!("panel-bg-{i}"))
            .build()
            .map_err(std::io::Error::other)?;
        Ok(Self {
            root_dir,
            thumbs_dir,
            filmstrip_dir,
            pages_dir,
            pdfium_dirs,
            ram: Mutex::new(MemoryLru::new()),
            inflight_preloads: Mutex::new(HashSet::new()),
            bg_pool: Arc::new(bg_pool),
        })
    }

    pub fn pdfium_dirs(&self) -> &[PathBuf] {
        &self.pdfium_dirs
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    /// Computes a deterministic cache key from `(path, file_size, modified_time, qualifier)`.
    pub fn compute_key(path: &str, file_size: i64, modified_time: i64, qualifier: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(path.as_bytes());
        hasher.update(b"|");
        hasher.update(file_size.to_le_bytes());
        hasher.update(b"|");
        hasher.update(modified_time.to_le_bytes());
        hasher.update(b"|");
        hasher.update(qualifier.as_bytes());
        let digest = hasher.finalize();
        let mut hex = String::with_capacity(32);
        for byte in &digest[..16] {
            use std::fmt::Write as _;
            let _ = write!(&mut hex, "{byte:02x}");
        }
        hex
    }

    pub fn cover_qualifier(cover_page_index: Option<i64>) -> String {
        match cover_page_index {
            Some(idx) if idx > 0 => format!("cover_v1_p{idx}"),
            _ => "cover_v1".to_string(),
        }
    }

    pub fn thumbnail_disk_path(&self, comic: &ComicRecord) -> PathBuf {
        let qualifier = Self::cover_qualifier(comic.cover_page_index);
        let key = Self::compute_key(
            &comic.path,
            comic.file_size,
            comic.modified_time,
            &qualifier,
        );
        self.thumbs_dir.join(format!("{key}.jpg"))
    }

    pub fn has_cached_thumbnail(&self, comic: &ComicRecord) -> bool {
        self.thumbnail_disk_path(comic).exists()
    }

    /// Returns cached cover JPEG bytes or generates and atomically writes them to disk.
    /// Also returns a sampled spot color if freshly generated.
    pub fn get_or_generate_cover(
        &self,
        comic: &ComicRecord,
    ) -> Result<(Vec<u8>, Option<String>), FormatError> {
        let disk_path = self.thumbnail_disk_path(comic);
        if let Ok(bytes) = fs::read(&disk_path) {
            if !bytes.is_empty() {
                return Ok((bytes, comic.cover_accent.clone()));
            }
        }

        let target_page = comic
            .cover_page_index
            .and_then(|i| usize::try_from(i).ok())
            .filter(|&i| i > 0);
        let (bytes, accent) = match formats::generate_cover_thumbnail_at_page(
            Path::new(&comic.path),
            target_page,
            360,
            540,
            &self.pdfium_dirs,
        ) {
            Ok(result) => result,
            // If a replaced archive shrank below the custom cover page index, fall back to page 0.
            Err(FormatError::PageOutOfRange) if target_page.is_some() => {
                formats::generate_cover_thumbnail(
                    Path::new(&comic.path),
                    360,
                    540,
                    &self.pdfium_dirs,
                )?
            }
            Err(err) => return Err(err),
        };
        let _ = write_atomic(&disk_path, &bytes);
        Ok((bytes, accent))
    }

    /// Regenerates and persists the cover thumbnail (and spot accent color) for the comic's
    /// currently configured `cover_page_index`.
    pub fn regenerate_cover(
        &self,
        comic: &ComicRecord,
    ) -> Result<(Vec<u8>, Option<String>), FormatError> {
        let target_page = comic
            .cover_page_index
            .and_then(|i| usize::try_from(i).ok())
            .filter(|&i| i > 0);
        let (bytes, accent) = formats::generate_cover_thumbnail_at_page(
            Path::new(&comic.path),
            target_page,
            360,
            540,
            &self.pdfium_dirs,
        )?;
        let disk_path = self.thumbnail_disk_path(comic);
        let _ = write_atomic(&disk_path, &bytes);
        Ok((bytes, accent))
    }

    /// Returns a small (140x210) filmstrip thumbnail JPEG, cached on disk.
    pub fn get_or_generate_filmstrip_thumb(
        &self,
        comic: &ComicRecord,
        page_index: usize,
    ) -> Result<Vec<u8>, FormatError> {
        let key = Self::compute_key(
            &comic.path,
            comic.file_size,
            comic.modified_time,
            &format!("strip_p{page_index}"),
        );
        let disk_path = self.filmstrip_dir.join(format!("{key}.jpg"));
        if let Ok(bytes) = fs::read(&disk_path) {
            if !bytes.is_empty() {
                return Ok(bytes);
            }
        }

        let page = formats::read_document_page(
            Path::new(&comic.path),
            page_index,
            Some(220),
            &self.pdfium_dirs,
        )?;
        match page {
            PageContent::Image { bytes, .. } => {
                let img = formats::security::decode_image_safely(&bytes)?;
                let (thumb_bytes, _) =
                    formats::security::create_thumbnail_and_accent(&img, 140, 210)?;
                let _ = write_atomic(&disk_path, &thumb_bytes);
                Ok(thumb_bytes)
            }
            PageContent::TextChapter { .. } => Err(FormatError::UnsupportedFormat),
        }
    }

    /// Reads an image page with bounded RAM LRU + disk cache for rendered PDFs.
    pub fn get_or_decode_image_page(
        &self,
        comic: &ComicRecord,
        page_index: usize,
        target_width: Option<u32>,
    ) -> Result<CachedImagePage, FormatError> {
        // Quantize PDF target width into 200px buckets so minor resizes hit cache
        let bucket_w = target_width.map(|w| w.clamp(320, 6400).div_ceil(200) * 200);
        let qualifier = if comic.format == "pdf" {
            format!("page_p{page_index}_w{}", bucket_w.unwrap_or(2400))
        } else {
            format!("page_p{page_index}")
        };
        let key = Self::compute_key(
            &comic.path,
            comic.file_size,
            comic.modified_time,
            &qualifier,
        );

        if let Some(hit) = self.ram.lock().get(&key) {
            return Ok(hit);
        }

        // For rendered PDF pages, also check on-disk rendered page cache
        let pdf_disk_path = if comic.format == "pdf" {
            Some(self.pages_dir.join(format!("{key}.png")))
        } else {
            None
        };
        if let Some(ref p) = pdf_disk_path {
            if let Ok(bytes) = fs::read(p) {
                if let Ok((w, h, mime_type)) = formats::security::validate_and_probe_image(&bytes) {
                    let cached = CachedImagePage {
                        bytes: Arc::new(bytes),
                        mime_type,
                        width: Some(w),
                        height: Some(h),
                    };
                    self.ram.lock().insert(key, cached.clone());
                    return Ok(cached);
                }
            }
        }

        let content = formats::read_document_page(
            Path::new(&comic.path),
            page_index,
            bucket_w,
            &self.pdfium_dirs,
        )?;
        match content {
            PageContent::Image {
                bytes,
                mime_type,
                width,
                height,
            } => {
                let shared_bytes = Arc::new(bytes);
                if let Some(p) = pdf_disk_path {
                    let bytes_for_disk = Arc::clone(&shared_bytes);
                    self.bg_pool.spawn(move || {
                        let _ = write_atomic(&p, &bytes_for_disk);
                    });
                }
                let cached = CachedImagePage {
                    bytes: shared_bytes,
                    mime_type,
                    width,
                    height,
                };
                self.ram.lock().insert(key, cached.clone());
                Ok(cached)
            }
            PageContent::TextChapter { .. } => Err(FormatError::UnsupportedFormat),
        }
    }

    /// Spawns background worker tasks to preload the next `lookahead` pages into RAM cache.
    pub fn preload_ahead(
        self: &Arc<Self>,
        comic: ComicRecord,
        current_page: usize,
        lookahead: usize,
        target_width: Option<u32>,
    ) {
        if comic.format == "epub" || comic.format == "txt" {
            return;
        }
        let max_page = usize::try_from(comic.page_count).unwrap_or(0);
        if max_page == 0 {
            return;
        }

        let mut targets: Vec<usize> = Vec::with_capacity(lookahead + 3);
        let end = (current_page + 1 + lookahead).min(max_page);
        for idx in (current_page + 1)..end {
            targets.push(idx);
        }
        // Also warm 2 pages behind for instant backward flips
        for idx in (current_page.saturating_sub(2)..current_page).rev() {
            targets.push(idx);
        }
        // When near the start of a comic, warm the last page so jumping to the end is instant
        if current_page <= 2 && max_page > 1 {
            let last = max_page - 1;
            if last != current_page && !targets.contains(&last) {
                targets.push(last);
            }
        }

        for idx in targets {
            let preload_key = format!("{}:{idx}:{target_width:?}", comic.id);
            {
                let mut inflight = self.inflight_preloads.lock();
                if inflight.contains(&preload_key) {
                    continue;
                }
                inflight.insert(preload_key.clone());
            }

            let cache = Arc::clone(self);
            let comic_clone = comic.clone();
            self.bg_pool.spawn(move || {
                let _ = cache.get_or_decode_image_page(&comic_clone, idx, target_width);
                cache.inflight_preloads.lock().remove(&preload_key);
            });
        }
    }
}

fn write_atomic(dest: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = dest.with_extension(format!("tmp.{}.{seq}", std::process::id()));
    fs::write(&tmp, bytes)?;
    match fs::rename(&tmp, dest) {
        Ok(()) => Ok(()),
        Err(first_err) => {
            // Windows rename fails if destination exists and is temporarily held; try remove+rename
            if dest.exists() {
                let _ = fs::remove_file(dest);
                if fs::rename(&tmp, dest).is_ok() {
                    return Ok(());
                }
            }
            let _ = fs::remove_file(&tmp);
            Err(first_err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_lru_evicts_oldest_within_bounds() {
        let mut lru = MemoryLru::new();
        for i in 0..60 {
            lru.insert(
                format!("k{i}"),
                CachedImagePage {
                    bytes: Arc::new(vec![0u8; 1024]),
                    mime_type: "image/png".to_string(),
                    width: Some(10),
                    height: Some(10),
                },
            );
        }
        assert!(lru.map.len() <= MAX_RAM_CACHE_ITEMS);
        assert!(lru.total_bytes() <= MAX_RAM_CACHE_BYTES);
    }

    #[test]
    fn cache_key_changes_when_size_or_mtime_changes() {
        let k1 = MediaCache::compute_key("a.cbz", 100, 1000, "cover_v1");
        let k2 = MediaCache::compute_key("a.cbz", 101, 1000, "cover_v1");
        let k3 = MediaCache::compute_key("a.cbz", 100, 1001, "cover_v1");
        assert_ne!(k1, k2);
        assert_ne!(k1, k3);
    }

    #[test]
    fn cover_qualifier_preserves_default_and_isolates_custom_pages() {
        assert_eq!(MediaCache::cover_qualifier(None), "cover_v1");
        assert_eq!(MediaCache::cover_qualifier(Some(0)), "cover_v1");
        assert_eq!(MediaCache::cover_qualifier(Some(5)), "cover_v1_p5");
        let k_default =
            MediaCache::compute_key("a.cbz", 100, 1000, &MediaCache::cover_qualifier(None));
        let k_custom =
            MediaCache::compute_key("a.cbz", 100, 1000, &MediaCache::cover_qualifier(Some(5)));
        assert_ne!(k_default, k_custom);
    }
}
