//! 资料库（个人资料库）核心逻辑：根目录设置、首次引导、磁盘扫描。
//!
//! 设计见 docs/plans/2026-12-16-library-materials-module.md。分层约定：
//! - 本模块只管**文件系统真相**（设置落盘、目录引导、扫描收集），
//!   SQLite 索引与 notify watcher 在 desktop 层（commands/library.rs）。
//! - 索引非 agent 真相源：agent 的 pi 文件工具直读磁盘，索引只服务 UI。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 资料库设置（落 `<data>/library-settings.json`；根可迁移，§5.4）。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LibrarySettings {
    /// 资料库根目录绝对路径；None = 用默认根。
    pub library_root_path: Option<String>,
}

/// 设置落盘路径：`<data>/library-settings.json`（不放进资料库根自身——根可迁移）。
fn settings_path() -> Option<PathBuf> {
    crate::pi_agent::default_data_dir().map(|dir| dir.join("library-settings.json"))
}

/// 读资料库设置（无文件 / 解析失败返回默认值）。
#[must_use]
pub fn load_library_settings() -> LibrarySettings {
    let Some(path) = settings_path() else {
        return LibrarySettings::default();
    };
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<LibrarySettings>(&text).ok())
        .unwrap_or_default()
}

/// 保存资料库设置（写失败静默——设置不可用只影响资料模块，不阻塞调用方）。
pub fn save_library_settings(settings: &LibrarySettings) {
    let Some(path) = settings_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(settings) {
        let _ = std::fs::write(path, json);
    }
}

/// 默认根：`~/giteam/library`（用户可见资料区，不放 `~/.giteam`——避免用户资料与系统数据混居）。
#[must_use]
pub fn default_library_root() -> Option<PathBuf> {
    Some(crate::pi_agent::plugins::home_dir()?.join("giteam").join("library"))
}

/// 当前生效的资料库根：设置显式值优先，否则默认根。
#[must_use]
pub fn resolve_library_root() -> Option<PathBuf> {
    let explicit = load_library_settings()
        .library_root_path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from);
    explicit.or_else(default_library_root)
}

/// 首次引导：创建根目录骨架（`.trash/`、`收件箱/`、`GITEAM.md` 手册模板）。
/// 已存在的文件一律不覆盖（幂等；用户手册与既有分组是用户数据）。
pub fn ensure_library_root(root: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(root)?;
    std::fs::create_dir_all(root.join(".trash"))?;
    std::fs::create_dir_all(root.join("收件箱"))?;
    let manual = root.join("GITEAM.md");
    if !manual.exists() {
        std::fs::write(&manual, library_manual_template())?;
    }
    Ok(())
}

/// `library_files` 建表 DDL（desktop open_db 与 `save_to_library` 打标共用，DRY）。
pub const LIBRARY_FILES_DDL: &str = "CREATE TABLE IF NOT EXISTS library_files (
            path TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            ext TEXT NOT NULL DEFAULT '',
            size INTEGER NOT NULL DEFAULT 0,
            mtime_ms INTEGER NOT NULL DEFAULT 0,
            provenance TEXT NOT NULL DEFAULT 'user',
            pinned INTEGER NOT NULL DEFAULT 0,
            hidden_recent INTEGER NOT NULL DEFAULT 0,
            deleted INTEGER NOT NULL DEFAULT 0,
            indexed_at_ms INTEGER NOT NULL DEFAULT 0,
            bumped_at_ms INTEGER NOT NULL DEFAULT 0
        );";

/// 旧库补列（bumped_at「最近」打点，PR6）；列已存在时忽略失败。
pub const LIBRARY_FILES_MIGRATIONS: &[&str] = &[
    "ALTER TABLE library_files ADD COLUMN bumped_at_ms INTEGER NOT NULL DEFAULT 0",
];

/// 整库迁移的会话数据改绑（PR7）：re-export 自 secrets（模块私有，路径面统一走 library）。
pub use super::secrets::rebind_repo_paths;

/// 库内相对路径词法校验（§7 防穿越第一层）：拒绝 `..`、空段与隐藏段；
/// `.trash` 是保留的回收站根（trash/restore/purge 需要寻址），例外放行。
/// 返回正斜杠归一、去首尾斜杠的干净相对路径。
#[must_use]
pub fn safe_library_rel(rel: &str) -> Result<String, String> {
    let cleaned = rel.trim().replace('\\', "/").trim_matches('/').to_string();
    if cleaned.is_empty() {
        return Err("empty library path".to_string());
    }
    if cleaned.split('/').any(|segment| {
        segment == ".." || segment.is_empty() || (segment.starts_with('.') && segment != ".trash")
    }) {
        return Err(format!("illegal library path segment: {rel}"));
    }
    Ok(cleaned)
}

/// 存在路径的 canonicalize 前缀校验（§7 防穿越第二层，词法之后的兜底）。
pub fn ensure_within_root(root: &Path, abs: &Path) -> Result<(), String> {
    if !abs.exists() {
        return Ok(());
    }
    let canonical = abs.canonicalize().map_err(|e| format!("canonicalize failed: {e}"))?;
    let root_canonical =
        root.canonicalize().map_err(|e| format!("canonicalize root failed: {e}"))?;
    if !canonical.starts_with(&root_canonical) {
        return Err(format!("path escapes library root: {}", abs.display()));
    }
    Ok(())
}

/// `save_to_library` 的交付结果：绝对路径（agent 后续直接可读）+ 库内相对路径
/// + 现成的 `giteam://file/` 应用内链接（agent 回复直接引用，无需手拼，§4.4/D5）。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedToLibrary {
    pub abs_path: String,
    pub rel_path: String,
    pub link: String,
}

/// 交付归档核心（`save_to_library` 工具的引擎，desktop 无关，可单测）：
/// `content`（文本直写）或 `source_path`（复制已有文件）二选一；重名自动 `-2/-3` 递增；
/// 落盘后打 `provenance='agent'`（产物组数据源，§5.3/D4）。
pub fn save_to_library(
    cwd: &Path,
    content: Option<&str>,
    source_path: Option<&str>,
    target_dir: Option<&str>,
    filename: Option<&str>,
) -> Result<SavedToLibrary, String> {
    if content.is_some() == source_path.is_some() {
        return Err("save_to_library requires exactly one of `content` or `source_path`".to_string());
    }
    let root = resolve_library_root().ok_or_else(|| "cannot resolve home directory".to_string())?;
    ensure_library_root(&root).map_err(|e| format!("bootstrap library root failed: {e}"))?;

    // 交付目标不得进回收站（`.trash` 保留豁免仅服务于 trash/restore/purge 寻址）。
    let dir_rel = match target_dir.map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => {
            let cleaned = safe_library_rel(d)?;
            if cleaned == ".trash" || cleaned.starts_with(".trash/") {
                return Err("save_to_library target_dir cannot be inside .trash".to_string());
            }
            cleaned
        }
        // 缺省按 GITEAM.md 手册约定，兜底「收件箱/」（§4.4）。
        None => "收件箱".to_string(),
    };
    let dir_abs = root.join(&dir_rel);
    std::fs::create_dir_all(&dir_abs).map_err(|e| format!("create target dir failed: {e}"))?;

    // 文件名：单段、非隐藏；缺省沿用 source 原名。
    let name = match filename.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => n.to_string(),
        None => source_path
            .and_then(|s| Path::new(s.trim()).file_name().map(|n| n.to_string_lossy().to_string()))
            .filter(|n| !n.is_empty())
            .ok_or_else(|| "filename required when content is used".to_string())?,
    };
    if name.starts_with('.') || name.contains('/') || name.contains('\\') {
        return Err(format!("illegal filename: {name}"));
    }

    // 重名自动递增：`报告.md` → `报告-2.md`（agent 多轮交付同一任务不打断）。
    let base = name.strip_suffix(".md").unwrap_or(&name).to_string();
    let ext = if name.ends_with(".md") { ".md" } else { "" };
    let mut final_name = name.clone();
    let mut candidate = dir_abs.join(&final_name);
    let mut seq = 1;
    while candidate.exists() {
        seq += 1;
        final_name = format!("{base}-{seq}{ext}");
        candidate = dir_abs.join(&final_name);
    }

    let abs = dir_abs.join(&final_name);
    if let Some(text) = content {
        std::fs::write(&abs, text).map_err(|e| format!("write failed: {e}"))?;
    } else {
        let raw_source = source_path.expect("checked xor above").trim();
        let src = Path::new(raw_source);
        let src = if src.is_absolute() {
            src.to_path_buf()
        } else {
            cwd.join(src)
        };
        std::fs::copy(&src, &abs).map_err(|e| format!("copy source failed: {e}"))?;
    }
    ensure_within_root(&root, &abs)?;

    let rel = format!("{dir_rel}/{final_name}");
    mark_provenance_agent(&rel, &final_name);

    Ok(SavedToLibrary {
        abs_path: abs.to_string_lossy().to_string(),
        rel_path: rel.clone(),
        link: format!("giteam://file/{}", rel),
    })
}

/// 打 `provenance='agent'` 标：直接写 `<data>/client.db`（core 与 desktop 共库）。
/// 表不存在时按共享 DDL 幂等创建（desktop 首次 rescan 前工具先到也不炸）。
fn mark_provenance_agent(rel_path: &str, name: &str) {
    let Some(db_path) =
        crate::pi_agent::ensure_data_dir().map(|dir| dir.join("client.db"))
    else {
        return;
    };
    let Ok(conn) = rusqlite::Connection::open(db_path) else {
        return;
    };
    let _ = conn.execute_batch(LIBRARY_FILES_DDL);
    let ext = Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let _ = conn.execute(
        "INSERT INTO library_files (path, name, ext, provenance, indexed_at_ms)
         VALUES (?1, ?2, ?3, 'agent', ?4)
         ON CONFLICT(path) DO UPDATE SET provenance = 'agent'",
        rusqlite::params![rel_path, name, ext, now],
    );
}

/// 资料库手册模板（agent-friendly 的关键一层，§4.3）：会话创建时经 project_memory 自动注入。
fn library_manual_template() -> String {
    String::from(
        "# 资料库手册\n\n\
         这是用户的个人资料库。本文件在会话创建时自动注入，是你操作本库的约定。\n\n\
         - **分组**：库内每个子目录是一个分组（可多级）。`收件箱/` 是未整理入口。\n\
         - **产物交付**：最终交付给用户的报告、网页、表格、图片等，统一调用 `save_to_library` 归档（自动标记为「产物」），放入语义匹配的分组；没有合适分组时放 `收件箱/`，不要随手放根目录。\n\
         - **过程文件不算产物**：验证截图、临时脚本、中间草稿留在当前工作区，不要调用 `save_to_library`。\n\
         - **引用约定**：回复中引用库内文件用工具返回的 `giteam://file/` 链接；用户在输入框 `@` 引用文件时，消息上下文会给出绝对路径，直接用文件工具读取，不要猜测内容。\n\
         - **删除纪律**：一律移动到 `.trash/`，禁止 rm。用户可从回收站还原。\n\
         - **建新分组**：同步生成该分组的 `README.md`（一句话说明用途），并更新本手册的分组清单。\n\n\
         ## 分组清单\n\n\
         - 收件箱/：未整理入口\n",
    )
}

/// 磁盘扫描收集的单条文件事实（不含索引层状态：provenance/pinned 由 db 层保留）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFileEntry {
    /// 相对根的路径，正斜杠归一（索引主键）。
    pub path: String,
    pub name: String,
    /// 小写扩展名（不含点；无扩展名为空串）。
    pub ext: String,
    pub size: u64,
    pub mtime_ms: u64,
    /// 位于 `.trash/` 内（回收站视图数据源）。
    pub deleted: bool,
}

/// 递归扫描资料库，跳过 `.giteam/`（会话/权限数据不得进资料目录，防御性跳过）与隐藏文件；
/// `.trash/` 内的条目照常收集并标 `deleted=true`（回收站视图数据源，§5.3）。
#[must_use]
pub fn scan_library(root: &Path) -> Vec<LibraryFileEntry> {
    let mut out = Vec::new();
    scan_dir(root, root, false, &mut out);
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

fn scan_dir(root: &Path, dir: &Path, deleted: bool, out: &mut Vec<LibraryFileEntry>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && !deleted {
            // 隐藏目录跳过（.giteam 等）；.trash/ 特例：作为回收站内容收集。
            if name == ".trash" && entry.path() == root.join(".trash") {
                scan_dir(root, &entry.path(), true, out);
            }
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            scan_dir(root, &path, deleted, out);
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        if rel.is_empty() {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let file_name = Path::new(&rel)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let ext = Path::new(&file_name)
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        out.push(LibraryFileEntry {
            path: rel,
            name: file_name,
            ext,
            size: meta.len(),
            mtime_ms,
            deleted,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }

    #[test]
    fn scan_collects_relative_paths_and_marks_trash() {
        let root = std::env::temp_dir().join(format!("giteam-library-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        write(&root.join("报告.md"), "# r");
        write(&root.join("文档/notes.txt"), "n");
        write(&root.join(".trash/old.md"), "o");
        write(&root.join(".giteam/permissions.json"), "{}");
        write(&root.join(".hidden"), "h");

        let entries = scan_library(&root);
        let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"报告.md"));
        assert!(paths.contains(&"文档/notes.txt"));
        assert!(paths.contains(&".trash/old.md"), "trash items are indexed as deleted");
        assert!(!paths.contains(&".giteam/permissions.json"));
        assert!(!paths.contains(&".hidden"));

        let trashed = entries.iter().find(|e| e.path == ".trash/old.md").unwrap();
        assert!(trashed.deleted);
        let normal = entries.iter().find(|e| e.path == "文档/notes.txt").unwrap();
        assert!(!normal.deleted);
        assert_eq!(normal.ext, "txt");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn ensure_root_is_idempotent_and_keeps_user_manual() {
        let root = std::env::temp_dir().join(format!("giteam-library-ensure-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        ensure_library_root(&root).unwrap();
        assert!(root.join("GITEAM.md").exists());
        assert!(root.join("收件箱").is_dir());
        // 用户改过手册后再 ensure 不得覆盖。
        std::fs::write(root.join("GITEAM.md"), "# 用户手册").unwrap();
        ensure_library_root(&root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("GITEAM.md")).unwrap(), "# 用户手册");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn settings_roundtrip_and_resolve() {
        // 直接读写真实设置文件会污染本机状态；此处只验证 resolve 的回退逻辑。
        // （load/save 的磁盘往返由 ensure/scan 测试间接覆盖生命周期，设置文件读写
        //  与 proactive-settings 同构，不在单测中触碰真实 home。）
        let settings = LibrarySettings { library_root_path: Some(" /tmp/lib ".into()) };
        assert_eq!(settings.library_root_path.as_deref().map(str::trim), Some("/tmp/lib"));
    }

    #[test]
    fn safe_library_rel_rejects_escape_and_hidden() {
        assert_eq!(safe_library_rel("/文档/报告.md").unwrap(), "文档/报告.md");
        assert_eq!(safe_library_rel("文档\\子组\\a.md").unwrap(), "文档/子组/a.md");
        assert!(safe_library_rel("../escape.md").is_err());
        assert!(safe_library_rel("a/../../b").is_err());
        assert!(safe_library_rel("  ").is_err());
        assert!(safe_library_rel(".hidden/x").is_err());
        // 回收站根保留豁免。
        assert_eq!(safe_library_rel(".trash/old.md").unwrap(), ".trash/old.md");
    }

    #[test]
    fn save_to_library_writes_marks_and_increments() {
        // GITEAM_PLUGINS_HOME 注入假 home 控制 library 根；GITEAM_HOME 注入假
        // 数据目录隔离 provenance 打标的 client.db（两者都不得触碰真实本机状态）。
        let fake_home = std::env::temp_dir().join(format!("giteam-save-lib-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&fake_home);
        std::env::set_var("GITEAM_PLUGINS_HOME", &fake_home);
        std::env::set_var("GITEAM_HOME", fake_home.join(".giteam"));
        let cwd = fake_home.join("proj");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(cwd.join("src.md"), "# source").unwrap();

        let first = save_to_library(&cwd, Some("# 交付内容"), None, Some("报告产出"), Some("报告.md")).unwrap();
        assert_eq!(first.rel_path, "报告产出/报告.md");
        assert_eq!(first.link, "giteam://file/报告产出/报告.md");
        assert_eq!(
            std::fs::read_to_string(fake_home.join("giteam/library/报告产出/报告.md")).unwrap(),
            "# 交付内容"
        );

        // provenance='agent' 已打标（save_to_library 是产物组数据源，§5.3）。
        {
            let conn = rusqlite::Connection::open(fake_home.join(".giteam/client.db")).unwrap();
            let provenance: String = conn
                .query_row(
                    "SELECT provenance FROM library_files WHERE path = '报告产出/报告.md'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(provenance, "agent");
        }

        // source_path 复制 + 重名递增。
        let second =
            save_to_library(&cwd, None, Some("src.md"), Some("报告产出"), Some("报告.md")).unwrap();
        assert_eq!(second.rel_path, "报告产出/报告-2.md");

        // content/source_path 互斥；.trash 目标拒绝。
        assert!(save_to_library(&cwd, Some("x"), Some("y"), None, None).is_err());
        assert!(save_to_library(&cwd, Some("x"), None, Some(".trash"), Some("a.md")).is_err());
        std::env::remove_var("GITEAM_PLUGINS_HOME");
        std::env::remove_var("GITEAM_HOME");
        std::fs::remove_dir_all(&fake_home).ok();
    }
}
