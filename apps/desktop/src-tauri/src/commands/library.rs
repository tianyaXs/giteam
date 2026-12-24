//! 「资料」模块命令：设置/引导、索引对账、列表查询、文件 watcher。
//!
//! 分层：文件系统真相与设置在 giteam-core `pi_agent::library`；
//! SQLite 索引（library_files）与 notify watcher 在本层。
//! 索引非 agent 真相源——agent 的 pi 工具直读磁盘，本索引只服务 UI。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use super::db::open_db;
use giteam_core::pi_agent::library;
use giteam_core::pi_agent::library::safe_library_rel;
use giteam_core::pi_agent::ensure_data_dir;

const LIBRARY_CHANGED_EVENT: &str = "giteam://library-changed";
/// watcher 防抖：事件突发合批后一次重扫（个人库体量下全量重扫远快于增量维护）。
const WATCH_DEBOUNCE: Duration = Duration::from_millis(800);
/// 「文档」组扩展名白名单（§5.3；产物/上传经 provenance 区分，此表只按类型收窄文档组）。
const DOCUMENT_EXTS: &[&str] = &[
    "md", "markdown", "txt", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pdf", "csv",
    "tsv", "pages", "numbers", "key", "html", "htm", "org", "adoc",
];

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFileRow {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size: u64,
    pub mtime_ms: u64,
    /// 'user' | 'upload' | 'import' | 'agent'
    pub provenance: String,
    pub pinned: bool,
    pub hidden_recent: bool,
    pub deleted: bool,
    pub indexed_at_ms: i64,
    /// 「最近」打点（打开命令写入 / rescan 发现内容变化写入；0=从未）。
    pub bumped_at_ms: i64,
}

impl LibraryFileRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            path: row.get(0)?,
            name: row.get(1)?,
            ext: row.get(2)?,
            size: row.get::<_, i64>(3)?.max(0) as u64,
            mtime_ms: row.get::<_, i64>(4)?.max(0) as u64,
            provenance: row.get(5)?,
            pinned: row.get::<_, i64>(6)? != 0,
            hidden_recent: row.get::<_, i64>(7)? != 0,
            deleted: row.get::<_, i64>(8)? != 0,
            indexed_at_ms: row.get(9)?,
            bumped_at_ms: row.get(10)?,
        })
    }
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 「最近」打开打点（PR6 三类事件之「打开」；「编辑/收到」由 rescan 的 mtime 变化打点覆盖）。
/// best-effort：索引行缺失（未 rescan）时静默。
fn mark_bumped(conn: &Connection, path: &str) {
    let _ = conn.execute(
        "UPDATE library_files SET bumped_at_ms = ?2 WHERE path = ?1",
        params![path, now_millis()],
    );
}

/// 回收站过期清理（§5.3：保留 30 天）。过期锚点 = bumped_at_ms（.trash 内条目是新路径新行，
/// 首扫打点时刻 ≈ 删除时刻；文件本身 mtime/size 在回收站内不变，打点不会被误刷新）。
fn purge_expired_trash(conn: &Connection, root: &Path, now: i64) -> usize {
    const THIRTY_DAYS_MS: i64 = 30 * 24 * 3600 * 1000;
    let cutoff = now - THIRTY_DAYS_MS;
    let mut stale: Vec<String> = Vec::new();
    if let Ok(mut stmt) =
        conn.prepare("SELECT path FROM library_files WHERE deleted = 1 AND bumped_at_ms > 0 AND bumped_at_ms < ?1")
    {
        if let Ok(rows) = stmt.query_map(params![cutoff], |row| row.get::<_, String>(0)) {
            for item in rows.flatten() {
                stale.push(item);
            }
        }
    }
    let mut removed = 0;
    for path in stale {
        let abs = root.join(&path);
        let result = if abs.is_dir() {
            std::fs::remove_dir_all(&abs)
        } else {
            std::fs::remove_file(&abs)
        };
        if result.is_ok() {
            let _ = conn.execute("DELETE FROM library_files WHERE path = ?1", params![path]);
            removed += 1;
        }
    }
    removed
}

// ---------------------------------------------------------------------------
// 库内路径安全（§7）：词法校验复用 core `library::safe_library_rel`（DRY）；
// 存在文件再 canonicalize 校验前缀。
// ---------------------------------------------------------------------------

fn library_abs_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let cleaned = safe_library_rel(rel)?;
    let path = root.join(&cleaned);
    if path.exists() {
        let canonical = path.canonicalize().map_err(|e| format!("canonicalize failed: {e}"))?;
        let root_canonical = root.canonicalize().map_err(|e| format!("canonicalize root failed: {e}"))?;
        if !canonical.starts_with(&root_canonical) {
            return Err(format!("path escapes library root: {rel}"));
        }
    }
    Ok(path)
}

fn library_root_or_err() -> Result<PathBuf, String> {
    library::resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())
}

/// 文件操作后的统一收尾：pinned 等状态列已随 path 键定向迁移，rescan 只做对账兜底。
fn after_fs_change(app_handle: &AppHandle) -> Result<(), String> {
    let root = library_root_or_err()?;
    let entries = library::scan_library(&root);
    rescan_into(&open_db(app_handle)?, &root, &entries)?;
    let _ = app_handle.emit(LIBRARY_CHANGED_EVENT, 0);
    Ok(())
}

/// path 键迁移（rename/move/trash/restore 共用）：状态列（provenance/pinned/hidden_recent）跟随。
fn migrate_index_path(app_handle: &AppHandle, old_rel: &str, new_rel: &str) -> Result<(), String> {
    let conn = open_db(app_handle)?;
    conn.execute(
        "UPDATE library_files SET path = ?2, indexed_at_ms = ?3 WHERE path = ?1",
        params![old_rel, new_rel, now_millis()],
    )
    .map_err(|e| format!("migrate library index path failed: {e}"))?;
    Ok(())
}

fn rel_from_abs(root: &Path, abs: &Path) -> Result<String, String> {
    abs.strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .map_err(|_| "path outside library root".to_string())
}

// ---------------------------------------------------------------------------
// 文件操作（PR3）：读写文本 / 软删除 / 还原 / 彻底删除 / 新建文档 / 新建分组
// ---------------------------------------------------------------------------

/// 文本类扩展名白名单（预览与用户侧编辑；二进制类型走系统打开）。
/// `gtable` = 多维表格（JSON 文本承载，agent 可直读改写，§「磁盘真相」原则）。
const TEXT_EXTS: &[&str] = &[
    "md", "markdown", "txt", "csv", "tsv", "json", "yaml", "yml", "toml", "html", "htm", "org",
    "adoc", "log", "rs", "ts", "tsx", "js", "py", "go", "sh", "css", "gtable",
];
const TEXT_READ_LIMIT: u64 = 1024 * 1024;

/// FTS 正文入库上限（与预览同限；PR6 全文检索数据源）。
fn read_text_body(abs: &Path, ext: &str) -> Option<String> {
    if !TEXT_EXTS.contains(&ext) {
        return None;
    }
    let meta = std::fs::metadata(abs).ok()?;
    if meta.len() > TEXT_READ_LIMIT {
        return None;
    }
    std::fs::read_to_string(abs).ok()
}

/// FTS 重建：全量清空后按本次扫描集合重灌文本正文（个人库体量下远快于增量维护，
/// 且天然与 library_files 一致；§5.1 索引非真相源，此处只服务搜索新鲜度）。
fn rebuild_fts(conn: &Connection, root: &Path, entries: &[library::LibraryFileEntry]) -> Result<(), String> {
    conn.execute("DELETE FROM library_fts", [])
        .map_err(|e| format!("clear library_fts failed: {e}"))?;
    for entry in entries {
        if entry.deleted {
            continue; // 回收站内容不进全文检索。
        }
        let Some(body) = read_text_body(&root.join(&entry.path), &entry.ext) else {
            continue;
        };
        conn.execute(
            "INSERT INTO library_fts (path, name, content) VALUES (?1, ?2, ?3)",
            params![entry.path, entry.name, body],
        )
        .map_err(|e| format!("insert library_fts failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn library_read_text(app_handle: AppHandle, path: &str) -> Result<String, String> {
    let root = library_root_or_err()?;
    let abs = library_abs_path(&root, path)?;
    let meta = std::fs::metadata(&abs).map_err(|e| format!("stat failed: {e}"))?;
    if !meta.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let ext = abs
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !TEXT_EXTS.contains(&ext.as_str()) {
        return Err(format!("unsupported text preview ext: {ext}"));
    }
    if meta.len() > TEXT_READ_LIMIT {
        return Err(format!("file too large for text preview (>1MB): {path}"));
    }
    let content = std::fs::read_to_string(&abs).map_err(|e| format!("read failed: {e}"))?;
    mark_bumped(&open_db(&app_handle)?, path);
    Ok(content)
}

#[tauri::command]
pub fn library_write_text(app_handle: AppHandle, path: &str, content: String) -> Result<(), String> {
    let root = library_root_or_err()?;
    let abs = library_abs_path(&root, path)?;
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create dirs failed: {e}"))?;
    }
    std::fs::write(&abs, content).map_err(|e| format!("write failed: {e}"))?;
    after_fs_change(&app_handle)
}

/// 预览/编辑二进制白名单（DocumentPreviewViewer 支持面 + 常见媒体）。
const BINARY_PREVIEW_EXTS: &[&str] = &[
    "pdf", "docx", "doc", "xls", "xlsx", "csv", "pptx", "ppt",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg",
    "mp4", "mov", "webm", "mp3", "wav", "ogg", "m4a",
];
const BINARY_READ_LIMIT: u64 = 32 * 1024 * 1024;

fn ext_from_path(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc" => "application/msword",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "ppt" => "application/vnd.ms-powerpoint",
        "csv" => "text/csv",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

/// 预览载荷（base64 走 IPC；前端喂 DocumentPreviewViewer / 编辑器）。
#[derive(serde::Serialize)]
pub struct LibraryBinaryContent {
    pub base64: String,
    pub mime: String,
}

#[tauri::command]
pub fn library_read_binary(app_handle: AppHandle, path: &str) -> Result<LibraryBinaryContent, String> {
    let _ = &app_handle;
    let root = library_root_or_err()?;
    let abs = library_abs_path(&root, path)?;
    let meta = std::fs::metadata(&abs).map_err(|e| format!("stat failed: {e}"))?;
    if !meta.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let ext = ext_from_path(&abs);
    if !BINARY_PREVIEW_EXTS.contains(&ext.as_str()) {
        return Err(format!("unsupported preview ext: {ext}"));
    }
    if meta.len() > BINARY_READ_LIMIT {
        return Err(format!("file too large for preview (>32MB): {path}"));
    }
    let bytes = std::fs::read(&abs).map_err(|e| format!("read failed: {e}"))?;
    mark_bumped(&open_db(&app_handle)?, path);
    use base64::Engine as _;
    Ok(LibraryBinaryContent {
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        mime: mime_for_ext(&ext).to_string(),
    })
}

/// 编辑器写回（Univer 保存 xlsx/csv；base64 入参，白名单同预览）。
#[tauri::command]
pub fn library_write_binary(app_handle: AppHandle, path: &str, base64_data: String) -> Result<(), String> {
    use base64::Engine as _;
    let root = library_root_or_err()?;
    let abs = library_abs_path(&root, path)?;
    let ext = ext_from_path(&abs);
    if !BINARY_PREVIEW_EXTS.contains(&ext.as_str()) {
        return Err(format!("unsupported write ext: {ext}"));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|e| format!("decode base64 failed: {e}"))?;
    if bytes.len() as u64 > BINARY_READ_LIMIT {
        return Err(format!("payload too large (>32MB): {path}"));
    }
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create dirs failed: {e}"))?;
    }
    std::fs::write(&abs, bytes).map_err(|e| format!("write failed: {e}"))?;
    after_fs_change(&app_handle)
}

/// 递归统计文件数（迁移校验用；目录自身不计）。
fn count_files(dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            if path.is_dir() {
                count_files(&path)
            } else {
                1
            }
        })
        .sum()
}

/// 整库迁移（PR7 §5.4，D1 已裁决可迁移）：文件移动 → settings 写新根 → repositories 表改 path
/// → 会话桶改绑（core rebind：pi-sessions/memory/mcp 三桶 + catalog 前缀）→ 索引重建。
/// 两阶段保证中断可回滚：跨卷 copy 全量校验通过后才动旧库；校验失败新库回删、旧库原样。
#[tauri::command]
pub async fn library_migrate(app_handle: AppHandle, target_dir: String) -> Result<(), String> {
    let app = app_handle.clone();
    tauri::async_runtime::spawn_blocking(move || migrate_blocking(&app, target_dir.trim().to_string()))
        .await
        .map_err(|e| format!("join migrate failed: {e}"))?
}

fn migrate_blocking(app: &AppHandle, target: String) -> Result<(), String> {
    if target.is_empty() {
        return Err("empty target directory".to_string());
    }
    let old_root = library_root_or_err()?;
    let new_root = PathBuf::from(&target);
    if new_root == old_root {
        return Ok(());
    }
    // 防呆：目标不得在旧库内部（含回收站）。
    if new_root.starts_with(&old_root) {
        return Err("target directory is inside the current library".to_string());
    }
    // 两阶段：先尝试同卷 rename（原子）；失败（跨卷 ExDev 等）走 copy → 校验 → 旧库改名。
    let moved_by_rename = match std::fs::rename(&old_root, &new_root) {
        Ok(()) => true,
        Err(_) => {
            std::fs::create_dir_all(&new_root).map_err(|e| format!("create target failed: {e}"))?;
            fs_extra_copy_dir(&old_root, &new_root).map_err(|e| format!("copy library failed: {e}"))?;
            let (src_count, dst_count) = (count_files(&old_root), count_files(&new_root));
            if src_count != dst_count {
                // 回滚：新库不完整 → 回删；旧库原样，可重试。
                let _ = std::fs::remove_dir_all(&new_root);
                return Err(format!(
                    "migration verification failed (files {src_count} → {dst_count}); old library intact"
                ));
            }
            let retired = old_root.parent().unwrap_or(&old_root).join("library.migrating");
            let _ = std::fs::remove_dir_all(&retired);
            std::fs::rename(&old_root, &retired)
                .map_err(|e| format!("retire old library failed: {e}"))?;
            false
        }
    };
    let _ = moved_by_rename;
    // 元数据：settings 写新根。
    giteam_core::pi_agent::library::save_library_settings(
        &giteam_core::pi_agent::library::LibrarySettings {
            library_root_path: Some(new_root.to_string_lossy().to_string()),
        },
    );
    // repositories 表：资料库注册条目改 path（会话归组派生随之生效）。
    {
        let conn = open_db(app)?;
        conn.execute(
            "UPDATE repositories SET path = ?2, name = ?3 WHERE path = ?1",
            params![
                old_root.to_string_lossy(),
                new_root.to_string_lossy(),
                new_root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "library".to_string())
            ],
        )
        .map_err(|e| format!("rebind repository row failed: {e}"))?;
        // 会话桶改绑（core：pi-sessions/memory/mcp 三桶 + catalog 前缀，R8 集中一处）。
        library::rebind_repo_paths(&old_root, &new_root)
            .map_err(|e| format!("rebind session buckets failed: {e}"))?;
        // 索引重建（新根全量扫描；相对路径键不变，收藏/来源列天然跟随新行）。
        conn.execute("DELETE FROM library_files", [])
            .map_err(|e| format!("reset library index failed: {e}"))?;
    }
    let entries = library::scan_library(&new_root);
    let count = rescan_into(&open_db(app)?, &new_root, &entries)?;
    let _ = app.emit(LIBRARY_CHANGED_EVENT, count);
    Ok(())
}

/// 在目标目录内为冲突项分配 `stem 2.ext` / `stem 3.ext`…（保留目录与扩展名）。
/// `is_dir` 为 true 时整名递增（不把目录名中的 `.` 当作扩展名分隔符）。
fn deduplicated_rel(base_rel: &str, is_dir: bool, exists: impl Fn(&str) -> bool) -> String {
    if !exists(base_rel) {
        return base_rel.to_string();
    }
    let (dir, name) = match base_rel.rsplit_once('/') {
        Some((d, n)) => (format!("{d}/"), n),
        None => (String::new(), base_rel),
    };
    let (stem, ext) = if is_dir {
        (name, "")
    } else {
        match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() => (s, &name[s.len()..]),
            _ => (name, ""),
        }
    };
    for attempt in 2..=10_000usize {
        let candidate = format!("{dir}{stem} {attempt}{ext}");
        if !exists(&candidate) {
            return candidate;
        }
    }
    // 极端兜底：附上进程号与时间戳，避免理论死循环。
    format!("{dir}{stem} {}-{now}{ext}", std::process::id(), now = now_millis())
}

/// 软删除：移入 `.trash/<原相对路径>`（保留子路径结构，还原靠前缀解码，§4.1）。
/// 回收站已有同名项时自动递增为 `名称 2.ext`…，不覆盖旧回收项也不打断删除。
#[tauri::command]
pub fn library_trash(app_handle: AppHandle, path: &str) -> Result<(), String> {
    let root = library_root_or_err()?;
    let cleaned = safe_library_rel(path)?;
    if cleaned.starts_with(".trash/") || cleaned == ".trash" {
        return Err("already in trash".to_string());
    }
    // 默认骨架目录（bootstrap 创建）不允许删除：收件箱是上传/交付的默认落点。
    if cleaned == "收件箱" {
        return Err("default group cannot be deleted".to_string());
    }
    let src = root.join(&cleaned);
    if !src.exists() {
        return Err(format!("not found: {path}"));
    }
    let is_dir = src.is_dir();
    let base_rel = format!(".trash/{cleaned}");
    let dst_rel = deduplicated_rel(&base_rel, is_dir, |rel| root.join(rel).exists());
    let dst = root.join(&dst_rel);
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create trash dirs failed: {e}"))?;
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("move to trash failed: {e}"))?;
    migrate_index_path(&app_handle, &cleaned, &dst_rel)?;
    after_fs_change(&app_handle)
}

/// 还原：从 `.trash/<…>` 移回原路径（目标已存在时报错，不覆盖）。
#[tauri::command]
pub fn library_restore(app_handle: AppHandle, path: &str) -> Result<(), String> {
    let root = library_root_or_err()?;
    let cleaned = safe_library_rel(path)?;
    let Some(original) = cleaned.strip_prefix(".trash/") else {
        return Err("not a trash item".to_string());
    };
    let src = root.join(&cleaned);
    let dst = root.join(original);
    if !src.exists() {
        return Err(format!("not found in trash: {path}"));
    }
    if dst.exists() {
        return Err(format!("target already exists: {original}"));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create dirs failed: {e}"))?;
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("restore failed: {e}"))?;
    migrate_index_path(&app_handle, &cleaned, original)?;
    after_fs_change(&app_handle)
}

/// 彻底删除（仅限 `.trash/` 内；前端确认后调用）。
#[tauri::command]
pub fn library_purge(app_handle: AppHandle, path: &str) -> Result<(), String> {
    let root = library_root_or_err()?;
    let cleaned = safe_library_rel(path)?;
    if !cleaned.starts_with(".trash/") {
        return Err("purge only allowed inside .trash".to_string());
    }
    let abs = root.join(&cleaned);
    let meta = std::fs::metadata(&abs).map_err(|e| format!("stat failed: {e}"))?;
    let result = if meta.is_dir() {
        std::fs::remove_dir_all(&abs)
    } else {
        std::fs::remove_file(&abs)
    };
    result.map_err(|e| format!("purge failed: {e}"))?;
    let conn = open_db(&app_handle)?;
    conn.execute("DELETE FROM library_files WHERE path = ?1", params![cleaned])
        .map_err(|e| format!("delete index row failed: {e}"))?;
    after_fs_change(&app_handle)
}

/// 清空回收站（设置「存储」模块）：删除 `.trash` 下全部条目 + 索引对应行。
#[tauri::command]
pub fn library_trash_empty(app_handle: AppHandle) -> Result<usize, String> {
    let root = library_root_or_err()?;
    let trash = root.join(".trash");
    if !trash.exists() {
        return Ok(0);
    }
    let mut removed = 0usize;
    let entries = std::fs::read_dir(&trash).map_err(|e| format!("read trash failed: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let is_dir = path.is_dir();
        let result = if is_dir {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        if result.is_ok() {
            removed += 1;
            let rel = path
                .strip_prefix(&root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            if !rel.is_empty() {
                let conn = open_db(&app_handle)?;
                let _ = conn.execute("DELETE FROM library_files WHERE path = ?1", params![rel]);
            }
        }
    }
    after_fs_change(&app_handle)?;
    Ok(removed)
}

/// 新建文档。`kind`: "md"（默认，markdown 模板）| "gtable"（多维表格，默认三列 schema）。
/// 父分组不存在时自动创建（§6.2）。
#[tauri::command]
pub fn library_create_doc(app_handle: AppHandle, dir: Option<String>, name: &str, kind: Option<String>) -> Result<String, String> {
    let root = library_root_or_err()?;
    let title = name.trim();
    if title.is_empty() {
        return Err("empty document name".to_string());
    }
    let kind = kind.unwrap_or_else(|| "md".to_string());
    let filename = match kind.as_str() {
        "gtable" => {
            if title.ends_with(".gtable") { title.to_string() } else { format!("{title}.gtable") }
        }
        _ => {
            if title.ends_with(".md") { title.to_string() } else { format!("{title}.md") }
        }
    };
    let dir_rel = match dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => format!("{}/", safe_library_rel(d)?),
        None => String::new(),
    };
    let dir_abs = root.join(dir_rel.trim_end_matches('/'));
    if !dir_rel.is_empty() {
        std::fs::create_dir_all(&dir_abs).map_err(|e| format!("create dirs failed: {e}"))?;
    }

    let content = match kind.as_str() {
        // 多维表格默认 schema：飞书同款起步列（标题/状态/负责人/截止日期），JSON 文本承载。
        "gtable" => serde_json::json!({
            "schemaVersion": 1,
            "name": title.trim_end_matches(".gtable"),
            "columns": [
                { "id": "c1", "name": "标题", "type": "text" },
                { "id": "c2", "name": "状态", "type": "select", "options": [
                    { "id": "o1", "label": "待办", "color": "gray" },
                    { "id": "o2", "label": "进行中", "color": "blue" },
                    { "id": "o3", "label": "已完成", "color": "green" }
                ]},
                { "id": "c3", "name": "负责人", "type": "text" },
                { "id": "c4", "name": "截止日期", "type": "date" }
            ],
            "rows": [],
            "view": { "mode": "table", "kanbanColumnId": "c2" }
        })
        .to_string(),
        // Markdown 正文留空：标题由编辑器大号标题唯一承载，避免正文重复同名 H1。
        _ => String::new(),
    };

    // 免命名（未命名文档 / 未命名表格）走原子防重递增：未命名X.md → 未命名X 2.md → …
    let is_untitled = title.starts_with("未命名文档") || title.starts_with("未命名表格");
    let ext = if kind == "gtable" { ".gtable" } else { ".md" };
    let stem = filename.strip_suffix(ext).unwrap_or(&filename);
    let mut attempt = 0usize;
    let rel = loop {
        let candidate_name = if is_untitled && attempt > 0 {
            format!("{stem} {}{ext}", attempt + 1)
        } else {
            filename.clone()
        };
        let candidate_rel = format!("{dir_rel}{candidate_name}");
        let candidate_abs = root.join(&candidate_rel);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&candidate_abs) {
            Ok(mut file) => {
                use std::io::Write;
                if !content.is_empty() {
                    file.write_all(content.as_bytes()).map_err(|e| format!("write failed: {e}"))?;
                }
                break candidate_rel;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if !is_untitled {
                    return Err(format!("document already exists: {candidate_rel}"));
                }
                attempt += 1;
                if attempt > 10_000 {
                    return Err("unable to allocate untitled document name".to_string());
                }
            }
            Err(e) => return Err(format!("write failed: {e}")),
        }
    };
    after_fs_change(&app_handle)?;
    Ok(rel)
}

/// 新建子分组（任意深度，D2）：只建目录（不落 README——空组是合法状态，说明文案由用户按需自写）。
#[tauri::command]
pub fn library_create_group(app_handle: AppHandle, parent: Option<String>, name: &str) -> Result<String, String> {
    let root = library_root_or_err()?;
    let group = name.trim();
    if group.is_empty() || group.starts_with('.') {
        return Err(format!("illegal group name: {name}"));
    }
    // 组名本身含路径分隔符/非法片段一律拒绝（「父组/子组」深路径由 parent 参数逐级表达）。
    if group.contains('/') || group.contains('\\') || group == ".." {
        return Err(format!("illegal group name: {name}"));
    }
    let parent_rel = match parent.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => format!("{}/", safe_library_rel(p)?),
        None => String::new(),
    };
    let rel = format!("{parent_rel}{group}");
    let abs = root.join(&rel);
    if abs.exists() {
        return Err(format!("group already exists: {rel}"));
    }
    // 同名嵌套防护：test/test、a/test 等会让目录树出现两个同显名节点，交互无法区分——整链禁建。
    let mut chain = parent_rel.trim_end_matches('/').to_string();
    loop {
        let probe = if chain.is_empty() { group.to_string() } else { format!("{chain}/{group}") };
        if root.join(&probe).exists() {
            return Err(format!("group name conflicts with existing group: {probe}"));
        }
        if chain.is_empty() { break; }
        chain = match chain.rsplit_once('/') {
            Some((prefix, _)) => prefix.to_string(),
            None => String::new(),
        };
    }
    std::fs::create_dir_all(&abs).map_err(|e| format!("create group failed: {e}"))?;
    after_fs_change(&app_handle)?;
    Ok(rel)
}

/// 列出库内全部分组（递归目录，含空组；按深度+名称排序供移动/新建对话框选择）。
/// 索引只存文件行，空分组不产生条目——这里直接读文件系统补齐。
#[tauri::command]
pub fn library_groups() -> Result<Vec<String>, String> {
    let root = library_root_or_err()?;
    let mut out = Vec::new();
    collect_group_dirs(&root, &root, String::new(), &mut out);
    out.sort();
    Ok(out)
}

fn collect_group_dirs(root: &Path, dir: &Path, prefix: String, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        out.push(rel.clone());
        collect_group_dirs(root, &path, rel, out);
    }
}

/// 重命名（同目录；索引 path 键迁移，收藏位跟随）。
#[tauri::command]
pub fn library_rename(app_handle: AppHandle, path: &str, new_name: &str) -> Result<String, String> {
    let root = library_root_or_err()?;
    let cleaned = safe_library_rel(path)?;
    let name = new_name.trim();
    if name.is_empty() || name.starts_with('.') || name.contains('/') {
        return Err(format!("illegal name: {new_name}"));
    }
    let src = root.join(&cleaned);
    if !src.exists() {
        return Err(format!("not found: {path}"));
    }
    let parent = src.parent().ok_or_else(|| "no parent dir".to_string())?;
    let dst = parent.join(name);
    if dst.exists() {
        return Err(format!("target already exists: {name}"));
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("rename failed: {e}"))?;
    let new_rel = rel_from_abs(&root, &dst)?;
    migrate_index_path(&app_handle, &cleaned, &new_rel)?;
    after_fs_change(&app_handle);
    Ok(new_rel)
}

/// 移动到库内另一目录（索引 path 键迁移，收藏位跟随）。
#[tauri::command]
pub fn library_move(app_handle: AppHandle, path: &str, target_dir: String) -> Result<String, String> {
    let root = library_root_or_err()?;
    let cleaned = safe_library_rel(path)?;
    if cleaned.starts_with(".trash/") {
        return Err("cannot move trash items with move; use restore".to_string());
    }
    let target_rel = target_dir.trim().trim_matches('/');
    let dst_dir = if target_rel.is_empty() {
        root.clone()
    } else {
        let d = safe_library_rel(target_rel)?;
        let p = root.join(&d);
        if !p.is_dir() {
            return Err(format!("target dir not found: {target_dir}"));
        }
        p
    };
    let src = root.join(&cleaned);
    if !src.exists() {
        return Err(format!("not found: {path}"));
    }
    let file_name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "no file name".to_string())?;
    let dst = dst_dir.join(&file_name);
    if dst.exists() {
        return Err(format!("target already exists: {file_name}"));
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("move failed: {e}"))?;
    let new_rel = rel_from_abs(&root, &dst)?;
    migrate_index_path(&app_handle, &cleaned, &new_rel)?;
    after_fs_change(&app_handle);
    Ok(new_rel)
}

/// 上传选源：系统文件多选对话框，返回绝对路径列表（取消返回空）。
#[tauri::command]
pub fn library_pick_files() -> Result<Vec<String>, String> {
    let picked = rfd::FileDialog::new().set_title("选择要上传的文件").pick_files();
    Ok(picked
        .unwrap_or_default()
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

/// 上传：外部文件复制入库（标 `upload`；用户主动系统文件选择，无 agent 参与，§7）。
#[tauri::command]
/// provenance: "upload"（上传文件）| "import"（从工作区导入，§5.3）——缺省 upload。
pub fn library_upload(
    app_handle: AppHandle,
    source_paths: Vec<String>,
    target_dir: Option<String>,
    provenance: Option<String>,
) -> Result<Vec<String>, String> {
    let root = library_root_or_err()?;
    let provenance = provenance.unwrap_or_else(|| "upload".to_string());
    if provenance != "upload" && provenance != "import" {
        return Err(format!("illegal upload provenance: {provenance}"));
    }
    let dir_rel = match target_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => {
            let rel = safe_library_rel(d)?;
            std::fs::create_dir_all(root.join(&rel)).map_err(|e| format!("create target dir failed: {e}"))?;
            rel
        }
        None => String::new(),
    };
    let mut uploaded = Vec::new();
    for source in source_paths {
        let src = PathBuf::from(source.trim());
        let file_name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| format!("illegal source path: {source}"))?;
        let dst_rel = if dir_rel.is_empty() {
            file_name.clone()
        } else {
            format!("{dir_rel}/{file_name}")
        };
        let dst = root.join(&dst_rel);
        if dst.exists() {
            return Err(format!("target already exists: {dst_rel}"));
        }
        let copied = if src.is_dir() {
            fs_extra_copy_dir(&src, &dst).map_err(|e| format!("copy dir failed: {e}"))?
        } else {
            std::fs::copy(&src, &dst).map_err(|e| format!("copy failed: {e}"))?
        };
        let _ = copied;
        uploaded.push(dst_rel);
    }
    // 打标：rescan 前按最终相对路径写入 provenance（新行缺省 user，先打标再对账）。
    {
        let conn = open_db(&app_handle)?;
        for rel in &uploaded {
            conn.execute(
                "INSERT INTO library_files (path, name, ext, provenance, indexed_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(path) DO UPDATE SET provenance = excluded.provenance",
                params![
                    rel,
                    rel.rsplit('/').next().unwrap_or(rel),
                    Path::new(rel)
                        .extension()
                        .map(|e| e.to_string_lossy().to_lowercase())
                        .unwrap_or_default(),
                    provenance,
                    now_millis()
                ],
            )
            .map_err(|e| format!("mark upload provenance failed: {e}"))?;
        }
    }
    after_fs_change(&app_handle)?;
    Ok(uploaded)
}

/// 递归复制目录（upload 支持整组导入；避免新增 fs_extra 依赖的手写版）。
fn fs_extra_copy_dir(src: &Path, dst: &Path) -> std::io::Result<u64> {
    std::fs::create_dir_all(dst)?;
    let mut total = 0u64;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            total += fs_extra_copy_dir(&entry.path(), &target)?;
        } else {
            total += std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(total)
}

// ---------------------------------------------------------------------------
// 设置与引导
// ---------------------------------------------------------------------------

/// 存储总览行（设置「存储」模块数据源；体积字节，前端格式化）。
#[derive(serde::Serialize)]
pub struct LibraryStorageOverview {
    /// 资料库根绝对路径。
    pub library_root: String,
    /// 活跃文件数（deleted = 0）。
    pub active_count: u64,
    /// 活跃文件总字节。
    pub active_bytes: u64,
    /// 回收站条目数（deleted = 1）。
    pub trash_count: u64,
    /// 回收站总字节。
    pub trash_bytes: u64,
    /// 应用数据根（~/.giteam）绝对路径。
    pub app_data_root: String,
    /// 应用数据总字节（~/.giteam 递归，含索引/会话/记忆；与资料库重叠部分如实计入）。
    pub app_data_bytes: u64,
}

/// 递归目录体积（跟随符号链接不深；失败按 0 计，概览场景可接受）。
fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            if path.is_dir() {
                dir_size_bytes(&path)
            } else {
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            }
        })
        .sum()
}

/// 存储总览（设置「存储」模块）：路径直读 + 索引一次聚合，无全库遍历（体积走 SQL SUM）。
#[tauri::command]
pub fn library_storage_overview(app_handle: AppHandle) -> Result<LibraryStorageOverview, String> {
    let conn = open_db(&app_handle)?;
    let mut stmt = conn
        .prepare(
            "SELECT
                COALESCE(SUM(CASE WHEN deleted = 0 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN deleted = 0 THEN size ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN deleted = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN deleted = 1 THEN size ELSE 0 END), 0)
             FROM library_files",
        )
        .map_err(|e| format!("storage aggregate failed: {e}"))?;
    let (active_count, active_bytes, trash_count, trash_bytes) = stmt
        .query_row([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?, row.get::<_, i64>(3)?))
        })
        .map_err(|e| format!("storage row failed: {e}"))?;
    let app_data_root = ensure_data_dir().ok_or_else(|| "cannot resolve Giteam data dir".to_string())?;
    Ok(LibraryStorageOverview {
        library_root: library_root_or_err()?.to_string_lossy().to_string(),
        active_count: active_count.max(0) as u64,
        active_bytes: active_bytes.max(0) as u64,
        trash_count: trash_count.max(0) as u64,
        trash_bytes: trash_bytes.max(0) as u64,
        app_data_root: app_data_root.to_string_lossy().to_string(),
        // 体积异步递归较重：资料库/回收站走索引 SUM 零遍历；应用数据根只在打开设置时算一次。
        app_data_bytes: dir_size_bytes(&app_data_root),
    })
}

#[tauri::command]
pub fn library_settings_get() -> Result<library::LibrarySettings, String> {
    Ok(library::load_library_settings())
}

/// 更改资料库根位置（整库迁移的文件移动与会话改绑在 PR7；本命令只持久化设置）。
#[tauri::command]
pub fn library_settings_set(root_path: Option<String>) -> Result<(), String> {
    let trimmed = root_path.as_deref().map(str::trim).filter(|p| !p.is_empty());
    library::save_library_settings(&library::LibrarySettings {
        library_root_path: trimmed.map(String::from),
    });
    Ok(())
}

/// 解析当前生效的资料库根（设置显式值优先，否则 ~/giteam/library）。
#[tauri::command]
pub fn library_root() -> Result<Option<String>, String> {
    Ok(library::resolve_library_root()
        .map(|p| p.to_string_lossy().to_string()))
}

/// 首次引导：确保根目录骨架存在（幂等，不覆盖用户数据），返回根路径。
#[tauri::command]
pub fn library_bootstrap() -> Result<String, String> {
    let root = library::resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())?;
    library::ensure_library_root(&root).map_err(|e| format!("bootstrap library root failed: {e}"))?;
    Ok(root.to_string_lossy().to_string())
}

// ---------------------------------------------------------------------------
// 索引对账
// ---------------------------------------------------------------------------

/// 全量对账：磁盘扫描 ↔ 索引表（(size, mtime) 快扫语义，见设计 §5.1）。
/// 状态列（provenance/pinned/hidden_recent）在磁盘事实不变时保留既有值；
/// 新路径 provenance 缺省：`.trash` 内继承原路径标注，其余默认 'user'（D3 自动判定暂不实施）。
#[tauri::command]
pub fn library_rescan(app_handle: AppHandle) -> Result<usize, String> {
    let root = library::resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())?;
    let entries = library::scan_library(&root);
    let conn = open_db(&app_handle)?;
    let _ = purge_expired_trash(&conn, &root, now_millis());
    let count = rescan_into(&conn, &root, &entries)?;
    let _ = app_handle.emit(LIBRARY_CHANGED_EVENT, count);
    Ok(count)
}

fn rescan_into(conn: &Connection, root: &Path, entries: &[library::LibraryFileEntry]) -> Result<usize, String> {
    // path → (provenance, pinned, hidden_recent, size, mtime_ms, deleted)
    // 带入磁盘事实列用于逐行等值判断：无变化的行跳过写入（写放大治理）。
    let mut existing: HashMap<String, (String, i64, i64, i64, i64, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT path, provenance, pinned, hidden_recent, size, mtime_ms, deleted FROM library_files")
            .map_err(|e| format!("prepare existing scan failed: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })
            .map_err(|e| format!("query existing failed: {e}"))?;
        for row in rows.flatten() {
            existing.insert(row.0, (row.1, row.2, row.3, row.4, row.5, row.6));
        }
    }

    let now = now_millis();
    let mut seen: HashSet<&str> = HashSet::with_capacity(entries.len());
    // 实际发生了行写入才需要重建 FTS；无变化对账（常态路径）零写入、零文件读取。
    let mut changed = false;
    conn.execute("BEGIN IMMEDIATE", [])
        .map_err(|e| format!("begin rescan failed: {e}"))?;
    let result = (|| -> Result<(), String> {
        for entry in entries {
            seen.insert(entry.path.as_str());
            let prior = existing.get(&entry.path);
            let provenance = match prior {
                Some((p, ..)) => p.clone(),
                None => {
                    // 新入库：回收站内条目按原路径（去掉 .trash/ 前缀）继承标注，其余默认 'user'。
                    let original = entry.path.strip_prefix(".trash/").unwrap_or(&entry.path);
                    existing
                        .get(original)
                        .map(|(p, ..)| p.clone())
                        .unwrap_or_else(|| "user".to_string())
                }
            };
            let (pinned, hidden_recent) = match prior {
                Some((_, p, h, ..)) => (*p, *h),
                None => (0, 0),
            };
            let deleted = i64::from(entry.deleted);
            // 磁盘事实全等（size/mtime/deleted 不变）即跳过行写：path 不变则 name/ext
            // 派生值不变，provenance/pinned/hidden_recent 本就从 prior 继承。
            // 这是消除全量对账写放大的关键——无变化 rescan 不再逐行重写 indexed_at_ms。
            let unchanged = matches!(
                prior,
                Some((_, _, _, s, m, d)) if *s == entry.size as i64 && *m == entry.mtime_ms as i64 && *d == deleted
            );
            if !unchanged {
                changed = true;
                conn.execute(
                    "INSERT INTO library_files
                     (path, name, ext, size, mtime_ms, provenance, pinned, hidden_recent, deleted, indexed_at_ms, bumped_at_ms)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                     ON CONFLICT(path) DO UPDATE SET
                       name = excluded.name, ext = excluded.ext, size = excluded.size,
                       mtime_ms = excluded.mtime_ms, deleted = excluded.deleted,
                       indexed_at_ms = excluded.indexed_at_ms,
                       bumped_at_ms = CASE WHEN excluded.mtime_ms != library_files.mtime_ms
                                            OR excluded.deleted != library_files.deleted
                                      THEN excluded.bumped_at_ms ELSE library_files.bumped_at_ms END",
                    params![
                        entry.path,
                        entry.name,
                        entry.ext,
                        entry.size as i64,
                        entry.mtime_ms as i64,
                        provenance,
                        pinned,
                        hidden_recent,
                        deleted,
                        now,
                        now
                    ],
                )
                .map_err(|e| format!("upsert library_files failed: {e}"))?;
            }
        }
        for (path, _) in &existing {
            if !seen.contains(path.as_str()) {
                conn.execute("DELETE FROM library_files WHERE path = ?1", params![path])
                    .map_err(|e| format!("delete stale library row failed: {e}"))?;
                changed = true;
            }
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            if changed {
                rebuild_fts(conn, root, entries)?;
            }
            conn.execute("COMMIT", []).map_err(|e| format!("commit rescan failed: {e}"))?;
        }
        Err(e) => {
            let _ = conn.execute("ROLLBACK", []);
            return Err(e);
        }
    }
    Ok(entries.len())
}

// ---------------------------------------------------------------------------
// 列表查询
// ---------------------------------------------------------------------------

/// 虚拟组与目录组查询。`group`: all | pinned | artifacts | docs | trash | dir:<相对前缀>；
/// `provenance`: all | user | upload | import | agent；`sort`: mtime | name | size。
#[tauri::command]
pub fn library_list(
    app_handle: AppHandle,
    group: Option<String>,
    provenance: Option<String>,
    sort: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<LibraryFileRow>, String> {
    let conn = open_db(&app_handle)?;
    let group = group.unwrap_or_else(|| "all".to_string());
    let provenance = provenance.unwrap_or_else(|| "all".to_string());
    let safe_limit = limit.unwrap_or(500).clamp(1, 5000);

    let mut sql = String::from(
        "SELECT path, name, ext, size, mtime_ms, provenance, pinned, hidden_recent, deleted, indexed_at_ms, bumped_at_ms \
         FROM library_files WHERE 1=1",
    );
    let mut bind: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    match group.as_str() {
        "pinned" => sql.push_str(" AND pinned = 1 AND deleted = 0"),
        "artifacts" => sql.push_str(" AND provenance = 'agent' AND deleted = 0"),
        "docs" => {
            sql.push_str(&format!(
                " AND deleted = 0 AND provenance IN ('user','upload','import') AND ext IN ({})",
                DOCUMENT_EXTS.iter().map(|e| format!("'{e}'")).collect::<Vec<_>>().join(",")
            ));
        }
        "trash" => sql.push_str(" AND deleted = 1"),
        // 「最近」（PR6）：打开/内容变化打过点的活跃文件，按打点时间降序，单条可移除（hidden_recent）。
        "recent" => sql.push_str(" AND deleted = 0 AND hidden_recent = 0 AND bumped_at_ms > 0"),
        prefix if prefix.strip_prefix("dir:").is_some() => {
            let dir = prefix.strip_prefix("dir:").unwrap_or("").trim_matches('/');
            if dir.is_empty() {
                // 根层：path 无更深分隔符。
                sql.push_str(" AND deleted = 0 AND path NOT LIKE '%/%'");
            } else {
                sql.push_str(" AND deleted = 0 AND (path = ? || '/' OR path LIKE ? || '/%')");
                bind.push(Box::new(dir.to_string()));
                bind.push(Box::new(format!("{dir}/")));
            }
        }
        _ => sql.push_str(" AND deleted = 0"),
    }
    if provenance != "all" && group != "artifacts" {
        sql.push_str(" AND provenance = ?");
        bind.push(Box::new(provenance.clone()));
    }
    if group == "recent" {
        // 最近组按打点时间排序，收藏位不参与置顶（§5.3）。
        sql.push_str(" ORDER BY bumped_at_ms DESC");
    } else {
        match sort.as_deref() {
            Some("name") => sql.push_str(" ORDER BY pinned DESC, name COLLATE NOCASE ASC"),
            Some("size") => sql.push_str(" ORDER BY pinned DESC, size DESC"),
            _ => sql.push_str(" ORDER BY pinned DESC, mtime_ms DESC, path ASC"),
        }
    }
    sql.push_str(" LIMIT ?");
    bind.push(Box::new(safe_limit));

    let mut stmt = conn.prepare(&sql).map_err(|e| format!("prepare library_list failed: {e}"))?;
    let refs: Vec<&dyn rusqlite::ToSql> = bind.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), LibraryFileRow::from_row)
        .map_err(|e| format!("query library_list failed: {e}"))?;
    Ok(rows.flatten().collect())
}

/// FTS 全文搜索（PR6）：正文+文件名 MATCH；排序 = 相关性 + pinned/最近加权（§2.5 第 4 条）。
#[tauri::command]
pub fn library_search(
    app_handle: AppHandle,
    query: &str,
    limit: Option<i64>,
) -> Result<Vec<LibraryFileRow>, String> {
    let cleaned = query.trim();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    // FTS5 查询语法防御：包成引号短语，用户输入的引号剥掉（防语法错误/注入语义）。
    let phrase = cleaned.replace('"', " ");
    let conn = open_db(&app_handle)?;
    let safe_limit = limit.unwrap_or(200).clamp(1, 1000);
    let mut stmt = conn
        .prepare(
            "SELECT f.path, f.name, f.ext, f.size, f.mtime_ms, f.provenance, f.pinned,
                    f.hidden_recent, f.deleted, f.indexed_at_ms, f.bumped_at_ms
             FROM library_fts fts
             JOIN library_files f ON f.path = fts.path
             WHERE library_fts MATCH ?1 AND f.deleted = 0
             ORDER BY f.pinned DESC, f.mtime_ms DESC, bm25(library_fts) ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("prepare library_search failed: {e}"))?;
    let rows = stmt
        .query_map(params![format!("\"{phrase}\""), safe_limit], LibraryFileRow::from_row)
        .map_err(|e| format!("query library_search failed: {e}"))?;
    Ok(rows.flatten().collect())
}

/// 收藏位切换（只写索引，不落文件系统）。
#[tauri::command]
pub fn library_pin(app_handle: AppHandle, path: &str, on: bool) -> Result<(), String> {
    let conn = open_db(&app_handle)?;
    conn.execute(
        "UPDATE library_files SET pinned = ?2 WHERE path = ?1",
        params![path, i64::from(on)],
    )
    .map_err(|e| format!("update pinned failed: {e}"))?;
    let _ = app_handle.emit(LIBRARY_CHANGED_EVENT, path);
    Ok(())
}

/// 「从最近移除」位（PR6 最近视图消费，索引位先就位）。
#[tauri::command]
pub fn library_hide_recent(app_handle: AppHandle, path: &str, hidden: bool) -> Result<(), String> {
    let conn = open_db(&app_handle)?;
    conn.execute(
        "UPDATE library_files SET hidden_recent = ?2 WHERE path = ?1",
        params![path, i64::from(hidden)],
    )
    .map_err(|e| format!("update hidden_recent failed: {e}"))?;
    let _ = app_handle.emit(LIBRARY_CHANGED_EVENT, path);
    Ok(())
}

// ---------------------------------------------------------------------------
// Watcher（notify + 防抖重扫，单例；根变更时重启）
// ---------------------------------------------------------------------------

#[derive(Default)]
pub struct LibraryWatcherState {
    inner: Mutex<Option<LibraryWatcher>>,
}

struct LibraryWatcher {
    root: PathBuf,
    _watcher: notify::RecommendedWatcher,
    stop_tx: mpsc::Sender<()>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Drop for LibraryWatcher {
    fn drop(&mut self) {
        let _ = self.stop_tx.send(());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// 惰性启动/重启资料库 watcher：root 与已监听的不一致时重建（幂等）。
/// 事件 → 防抖 → 全量对账 → `giteam://library-changed` 事件（前端订阅刷新）。
#[tauri::command]
pub fn library_watch_start(
    app_handle: AppHandle,
    state: State<'_, LibraryWatcherState>,
) -> Result<(), String> {
    let root = library::resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())?;
    let mut guard = state.inner.lock().map_err(|_| "watcher state poisoned".to_string())?;
    if let Some(current) = guard.as_ref() {
        if current.root == root {
            return Ok(());
        }
    }

    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (event_tx, event_rx) = mpsc::channel::<()>();
    let watcher_root = root.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
        if res.is_ok() {
            // 阻塞 send 无妨：接收端常驻；失败（通道关闭）只意味着正在关闭。
            let _ = event_tx.send(());
        }
    })
    .map_err(|e| format!("create library watcher failed: {e}"))?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| format!("watch library root failed: {e}"))?;

    let handle = app_handle.clone();
    let thread = thread::Builder::new()
        .name("giteam-library-watcher".into())
        .spawn(move || {
            loop {
                // 防抖：收到首个事件后，持续吸收 quiet 窗口内的事件再重扫。
                if event_rx.recv().is_err() {
                    break; // watcher 已关闭，事件发送端全部 drop。
                }
                loop {
                    match event_rx.recv_timeout(WATCH_DEBOUNCE) {
                        Ok(()) => continue, // quiet 窗口内继续吸收突发。
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                if stop_rx.try_recv().is_ok() {
                    break;
                }
                if let Ok(count) = rescan_library(&handle) {
                    let _ = handle.emit(LIBRARY_CHANGED_EVENT, count);
                }
            }
        })
        .map_err(|e| format!("spawn library watcher thread failed: {e}"))?;

    *guard = Some(LibraryWatcher {
        root: watcher_root,
        _watcher: watcher,
        stop_tx,
        thread: Some(thread),
    });
    Ok(())
}

/// 供 watcher 线程复用的对账入口（无 tauri::command 宏包装）。
fn rescan_library(app_handle: &AppHandle) -> Result<usize, String> {
    let root = library::resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())?;
    let entries = library::scan_library(&root);
    rescan_into(&open_db(app_handle)?, &root, &entries)
}

#[cfg(test)]
mod tests {
    use super::deduplicated_rel;
    use std::collections::HashSet;

    #[test]
    fn dedup_keeps_free_path() {
        let existing = HashSet::from([".trash/未命名表格.gtable".to_string()]);
        assert_eq!(
            deduplicated_rel(".trash/未命名文档.md", false, |p| existing.contains(p)),
            ".trash/未命名文档.md"
        );
    }

    #[test]
    fn dedup_increments_file_name_preserving_dir_and_ext() {
        let existing = HashSet::from([
            ".trash/sub/未命名表格.gtable".to_string(),
            ".trash/sub/未命名表格 2.gtable".to_string(),
        ]);
        assert_eq!(
            deduplicated_rel(".trash/sub/未命名表格.gtable", false, |p| existing.contains(p)),
            ".trash/sub/未命名表格 3.gtable"
        );
    }

    #[test]
    fn dedup_treats_dotted_directory_as_whole_name() {
        let existing = HashSet::from([".trash/项目.v1".to_string()]);
        assert_eq!(
            deduplicated_rel(".trash/项目.v1", true, |p| existing.contains(p)),
            ".trash/项目.v1 2"
        );
    }

    #[test]
    fn dedup_handles_extensionless_file() {
        let existing = HashSet::from([".trash/LICENSE".to_string()]);
        assert_eq!(
            deduplicated_rel(".trash/LICENSE", false, |p| existing.contains(p)),
            ".trash/LICENSE 2"
        );
    }
}
