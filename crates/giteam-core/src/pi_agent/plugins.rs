//! 统一插件目录：扫描 Codex / Claude 已装插件、Giteam 自有插件目录，
//! 支持按 Git 地址安装到 `~/.giteam/plugins/`，以及 Giteam 插件引用开关。
//!
//! 设计要点：
//! - Codex：`~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/`，
//!   清单 `.codex-plugin/plugin.json`，启用态在 `~/.codex/config.toml`。
//! - Claude：`~/.claude/plugins/cache/<marketplace>/<plugin>/`，
//!   清单 `.claude-plugin/plugin.json`，安装记录在 `installed_plugins.json`。
//! - Giteam：`~/.giteam/plugins/<plugin>/`，兼容上述两种清单或裸 `plugin.json`，
//!   启用态持久化在 `~/.giteam/plugins/config.json`。
//! - 图标体积可能较大，列表接口只返回 iconPath，由 UI 按需调用
//!   `read_plugin_icon_data_url` 换成 data URL。

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};

/// 远程 clone 临时目录的进程内序号：temp 名必须含唯一后缀。
/// 此前 `giteam-plugin-clone-{pid}-{name}` 对同裸名插件（跨市场同名条目/
/// 重复点击）完全同名，并发安装时开头的 `remove_dir_all(&temp)` 会删掉
/// 另一个进行中的 clone，报 `tmp_pack ... No such file or directory` /
/// `fetch-pack: invalid index-pack output` / `destination path ... exists`。
static CLONE_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 同裸名插件的安装互斥表：target 目录检查/拷贝/清单校验/回滚按裸名串行，
/// 防止两个市场的同名条目并发拷贝到同一 `~/.giteam/plugins/<name>` 互相覆盖
/// 或把对方的半成品回滚掉。不同裸名互不阻塞。
/// Mutex 以 `Box::leak` 落成 `'static`（每插件名一次性 ~百字节，数量有限），
/// 让 guard 摆脱对局部 `Arc` 的借用。
static INSTALL_NAME_LOCKS: OnceLock<Mutex<HashMap<String, &'static Mutex<()>>>> = OnceLock::new();

/// 插件配置文件（config.json / sources.json）读改写的进程级互斥，
/// 防止并发安装时丢失彼此写入的启用标记与来源记录。
static PLUGIN_CONFIG_IO_LOCK: Mutex<()> = Mutex::new(());

/// 取某裸名插件的安装互斥 guard。
fn plugin_install_guard(plugin_name: &str) -> MutexGuard<'static, ()> {
    let map = INSTALL_NAME_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let lock_ref: &'static Mutex<()> = {
        let mut map = map.lock().unwrap();
        map.entry(plugin_name.to_string())
            .or_insert_with(|| Box::leak(Box::new(Mutex::new(()))))
            .clone()
    };
    lock_ref.lock().unwrap()
}

/// clone 临时目录 RAII 清理：任何路径 return / `?` 失败都会删掉整个临时 clone。
struct TempCloneCleanup(PathBuf);

impl Drop for TempCloneCleanup {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// 插件来源类型，决定 UI 分组与可执行的操作。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginKind {
    Codex,
    Claude,
    Giteam,
}

/// 单个插件条目（已装插件 + Giteam 目录插件）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginCatalogEntry {
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: Option<String>,
    pub kind: PluginKind,
    pub marketplace: Option<String>,
    pub source_repo: Option<String>,
    pub category: Option<String>,
    pub enabled: bool,
    pub installed: bool,
    pub skills_count: usize,
    pub has_mcp_servers: bool,
    pub has_lsp_servers: bool,
    pub icon_path: Option<String>,
    pub install_path: String,
    pub hooks_count: usize,
    pub hooks_trusted: bool,
    pub homepage: Option<String>,
}

/// 按来源（marketplace / Giteam）聚合的分组结果。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMarketplaceGroup {
    pub id: String,
    pub name: String,
    pub source: PluginKind,
    pub plugins: Vec<PluginCatalogEntry>,
}

/// 插件详情里的单个技能（开关写 config.json 的 `skill:<name>`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginSkillItem {
    pub name: String,
    pub description: String,
    pub enabled: bool,
}

/// 插件详情里的单个 hook 命令。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginHookItem {
    pub event: String,
    pub command: String,
    pub timeout: Option<u64>,
}

/// 已安装 MCP 服务器名（`.mcp.json` keys）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMcpServer {
    pub name: String,
}

/// 插件详情：目录条目 + 逐项技能 / MCP / 钩子授权。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDetail {
    pub entry: PluginCatalogEntry,
    pub skills: Vec<PluginSkillItem>,
    pub mcp_servers: Vec<PluginMcpServer>,
    pub hooks: Vec<PluginHookItem>,
    pub hooks_trusted: bool,
}

/// Git 安装结果。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitClonePluginResult {
    pub plugin_id: String,
    pub install_path: String,
}

/// 已启用插件的技能注入元数据：prompt 只注入名字与描述概览，技能清单
/// 经 `plugin_skills` 工具按需查询，SKILL.md 详情由 agent 再按需读取。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnabledPlugin {
    /// 插件名（清单 `name` 优先，回落目录名）。
    pub name: String,
    /// 清单 `description`（可能为空串）。
    pub description: String,
    /// 技能根目录（`<插件>/skills`，已确认存在）。
    pub skills_dir: PathBuf,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexPluginManifest {
    name: String,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    interface: Option<CodexPluginInterface>,
    #[serde(default)]
    skills: Option<String>,
    #[serde(default)]
    hooks: Option<serde_json::Value>,
    #[serde(default)]
    repository: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexPluginInterface {
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    logo: Option<String>,
    #[serde(default)]
    logo_dark: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
struct ClaudePluginManifest {
    name: String,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    author: Option<serde_json::Value>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    lsp_servers: Option<serde_json::Value>,
    #[serde(default)]
    hooks: Option<serde_json::Value>,
    #[serde(default)]
    homepage: Option<String>,
    #[serde(default)]
    repository: Option<String>,
}

#[derive(Debug, Deserialize, Default, Serialize)]
#[serde(default, rename_all = "snake_case")]
struct ClaudeInstalledEntry {
    scope: Option<String>,
    install_path: Option<String>,
    version: Option<String>,
}

#[derive(Debug, Deserialize, Default, Serialize)]
#[serde(default)]
struct ClaudeInstalledPluginsFile {
    version: Option<u32>,
    plugins: BTreeMap<String, Vec<ClaudeInstalledEntry>>,
}

/// 解析家目录；测试可通过 `GITEAM_PLUGINS_HOME` 注入假 home。
pub(crate) fn home_dir() -> Option<PathBuf> {
    if let Ok(home) = std::env::var("GITEAM_PLUGINS_HOME") {
        if !home.trim().is_empty() {
            return Some(PathBuf::from(home));
        }
    }
    std::env::var("HOME")
        .ok()
        .filter(|h| !h.trim().is_empty())
        .map(PathBuf::from)
}

fn codex_plugins_root(home: &Path) -> PathBuf {
    home.join(".codex/plugins/cache")
}

fn codex_config_path(home: &Path) -> PathBuf {
    home.join(".codex/config.toml")
}

fn claude_plugins_root(home: &Path) -> PathBuf {
    home.join(".claude/plugins")
}

fn giteam_plugins_root(home: &Path) -> PathBuf {
    home.join(".giteam/plugins")
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// 从 `/path/to/repo.git` 或 `git@host:owner/repo.git` 提取安全目录名。
fn plugin_name_from_git_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return None;
    }
    // 去掉协议前缀；scp 语法 `git@host:owner/repo.git` 仍按 '/' 分段。
    let without_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(trimmed);
    let segments: Vec<&str> = without_scheme
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    // 至少要有 host + 仓库路径两段，避免把 "https://github.com/" 误当插件名。
    if segments.len() < 2 {
        return None;
    }
    let last = segments.last()?;
    let name = last.trim_end_matches(".git");
    if is_safe_plugin_dir_name(name) {
        Some(name.to_string())
    } else {
        None
    }
}

/// 插件引用 ID 合法性：纯目录名，或 Codex/Claude 缓存格式的 `name@marketplace`。
/// 引用开关只写 config.json，不触碰文件系统，因此允许带 `@` 后缀。
fn is_safe_plugin_id(id: &str) -> bool {
    match id.split_once('@') {
        Some((name, marketplace)) => {
            is_safe_plugin_dir_name(name) && is_safe_plugin_dir_name(marketplace)
        }
        None => is_safe_plugin_dir_name(id),
    }
}

fn is_safe_plugin_dir_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !name.starts_with('.')
        && !name.starts_with('-')
}

/// 展开清单中的相对图标路径；找不到时在 assets 下兜底找首个图片文件。
/// 深度回退的图标解析：整仓安装（如 azure 根目录无 assets、图标在
/// `.github/plugins/<name>/assets/`）也能找到。优先级：清单 icon → 目录浅层
/// assets → 官方命名文件（logo/icon/brand/fav）→ 深度递归中最小官方命名文件。
/// 递归深度限制 5 层，跳过 `node_modules`/`.git`/`landing-page`/`site-preview` 等噪音目录。
fn resolve_plugin_icon_deep(dir: &Path, manifest_icon: Option<&str>) -> Option<PathBuf> {
    if let Some(icon) = resolve_plugin_icon(dir, manifest_icon) {
        return Some(icon);
    }
    // 整仓场景：manifest.icon 通常缺失，直接深度搜。
    const SKIP_DIRS: [&str; 6] = [
        "node_modules",
        ".git",
        "landing-page",
        "site-preview",
        "tests",
        "docs",
    ];
    const OFFICIAL_HINTS: [&str; 5] = ["logo", "icon", "brand", "favicon", "mark"];
    let mut best: Option<((usize, usize, u64), PathBuf)> = None; // (depth, official_rank, size)
    let mut stack: Vec<(PathBuf, usize)> = vec![(dir.to_path_buf(), 0)];
    let mut visited = 0usize;
    while let Some((current, depth)) = stack.pop() {
        visited += 1;
        if visited > 4000 {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if path.is_dir() {
                if depth >= 5 || SKIP_DIRS.contains(&name.as_str()) || name.starts_with(".cursor") {
                    continue;
                }
                stack.push((path, depth + 1));
                continue;
            }
            let is_icon_ext = matches!(
                path.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .as_deref(),
                Some("png") | Some("svg") | Some("webp") | Some("ico")
            );
            if !is_icon_ext {
                continue;
            }
            // 命名优先级：文件名含官方 logo/icon 字样 > 其他图片。
            let official_rank = if OFFICIAL_HINTS.iter().any(|hint| name.contains(hint)) {
                0
            } else {
                1
            };
            let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let rank = (depth, official_rank, size);
            let better = match &best {
                None => true,
                Some((b_rank, _)) => rank < *b_rank,
            };
            if better {
                best = Some((rank, path));
            }
        }
    }
    best.map(|(_, path)| path)
}



fn resolve_plugin_icon(dir: &Path, manifest_icon: Option<&str>) -> Option<PathBuf> {
    if let Some(icon) = manifest_icon {
        let candidate = dir.join(icon);
        if candidate.is_file() {
            return Some(candidate);
        }
        let file_name = Path::new(icon).file_name()?;
        let candidate = dir.join("assets").join(file_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let assets = dir.join("assets");
    if !assets.is_dir() {
        return None;
    }
    let mut best: Option<(std::fs::Metadata, PathBuf)> = None;
    let mut candidates: Vec<PathBuf> = std::fs::read_dir(&assets)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            matches!(
                p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .as_deref(),
                Some("png") | Some("svg") | Some("webp")
            )
        })
        .collect();
    candidates.sort();
    for path in candidates {
        if let Ok(meta) = std::fs::metadata(&path) {
            let better = match &best {
                None => true,
                Some((current, _)) => meta.len() > current.len(),
            };
            if better {
                best = Some((meta, path));
            }
        }
    }
    best.map(|(_, p)| p)
}

/// 兼容 Codex / Claude / 裸 plugin.json 三种清单。
struct ParsedManifest {
    name: String,
    version: Option<String>,
    description: String,
    display_name: Option<String>,
    category: Option<String>,
    icon: Option<String>,
    skills_dir: Option<String>,
    has_lsp: bool,
    hooks_path: Option<String>,
    homepage: Option<String>,
    /// Git 来源仓库（Codex 清单 `repository` / Claude `repository`），用于图标远程兜底。
    repository: Option<String>,
}

/// 清单 `hooks` 字段兼容两种形态：文件路径字符串（可读取 hooks 条目），或
/// 内联对象/数组（如 superpowers 的 `"hooks": {}"`）。这里只消费文件路径形态，
/// 内联形态按无 hooks 文件处理——绝不能让字段类型差异炸掉整份清单的解析。
fn hooks_field_to_path(value: Option<serde_json::Value>) -> Option<String> {
    match value {
        Some(serde_json::Value::String(s)) if !s.trim().is_empty() => Some(s),
        _ => None,
    }
}

fn parse_plugin_manifest(dir: &Path) -> Option<ParsedManifest> {
    let codex_path = dir.join(".codex-plugin/plugin.json");
    if let Some(m) = read_json::<CodexPluginManifest>(&codex_path) {
        let interface = m.interface.unwrap_or_default();
        return Some(ParsedManifest {
            name: m.name,
            version: m.version,
            description: m.description.unwrap_or_default(),
            display_name: interface.display_name,
            category: interface.category,
            icon: interface.logo.or(interface.logo_dark),
            skills_dir: m.skills,
            has_lsp: false,
            hooks_path: hooks_field_to_path(m.hooks),
            homepage: None,
            repository: m.repository.clone(),
        });
    }
    let claude_path = dir.join(".claude-plugin/plugin.json");
    if let Some(m) = read_json::<ClaudePluginManifest>(&claude_path) {
        let author_text = match m.author {
            Some(serde_json::Value::String(s)) => Some(s),
            Some(serde_json::Value::Object(o)) => {
                o.get("name").and_then(|v| v.as_str()).map(String::from)
            }
            _ => None,
        };
        return Some(ParsedManifest {
            name: m.name,
            version: m.version,
            description: m
                .description
                .map(|d| {
                    if author_text.is_some() && !d.contains(author_text.as_deref().unwrap()) {
                        format!("{d} · {author_text}", author_text = author_text.unwrap())
                    } else {
                        d
                    }
                })
                .unwrap_or_default(),
            display_name: None,
            category: m.category,
            icon: None,
            skills_dir: Some("./skills".to_string()),
            has_lsp: m.lsp_servers.is_some(),
            hooks_path: hooks_field_to_path(m.hooks.clone()),
            homepage: m.homepage.clone(),
            repository: m.repository.clone(),
        });
    }
    let bare_path = dir.join("plugin.json");
    if let Some(m) = read_json::<CodexPluginManifest>(&bare_path) {
        let interface = m.interface.clone().unwrap_or_default();
        return Some(ParsedManifest {
            name: m.name,
            version: m.version,
            description: m.description.clone().unwrap_or_default(),
            display_name: interface.display_name,
            category: interface.category,
            icon: interface.logo.or(interface.logo_dark),
            skills_dir: m.skills.clone(),
            has_lsp: false,
            hooks_path: hooks_field_to_path(m.hooks.clone()),
            homepage: None,
            repository: m.repository,
        });
    }
    None
}

/// Hooks 清单的单个事件块（与 Claude 插件格式一致）。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HooksFile {
    #[serde(default)]
    hooks: BTreeMap<String, Vec<HookEventEntry>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookEventEntry {
    #[serde(default)]
    hooks: Vec<HookCommand>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookCommand {
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    timeout: Option<u64>,
}

fn read_hook_items(dir: &Path, hooks_path: Option<&str>) -> Vec<PluginHookItem> {
    let Some(rel) = hooks_path else {
        return Vec::new();
    };
    let file = dir.join(rel.trim_start_matches("./"));
    let Some(value) = read_json::<serde_json::Value>(&file) else {
        return Vec::new();
    };
    // 外层可能是 {"hooks":{…}}，也可能直接就是事件表。
    let table = value
        .get("hooks")
        .and_then(|v| v.as_object())
        .or_else(|| value.as_object())
        .cloned()
        .unwrap_or_default();
    let mut items = Vec::new();
    for (event, entries) in table {
        let Ok(entries) = serde_json::from_value::<Vec<HookEventEntry>>(entries) else {
            continue;
        };
        for entry in entries {
            for hook in entry.hooks {
                let command = hook.command.unwrap_or_default();
                if command.is_empty() {
                    continue;
                }
                items.push(PluginHookItem {
                    event: event.clone(),
                    command,
                    timeout: hook.timeout,
                });
            }
        }
    }
    items
}

fn count_plugin_hooks(dir: &Path, hooks_path: Option<&str>) -> usize {
    read_hook_items(dir, hooks_path).len()
}

fn parse_toml_kv(line: &str) -> Option<(String, bool)> {
    let (key, value) = line.split_once('=')?;
    let key = key.trim().trim_matches('"').to_string();
    let value = value.trim();
    if value == "true" {
        Some((key, true))
    } else if value == "false" {
        Some((key, false))
    } else {
        None
    }
}

/// 读 Codex config.toml 的 `[plugins."name@marketplace"] enabled`。
/// 逐行扫描而非引入 toml 依赖，覆盖单行 key=value 的场景已够用。
fn parse_codex_plugin_enabled(text: &str) -> BTreeMap<String, bool> {
    let mut result = BTreeMap::new();
    let mut current_plugin_key: Option<String> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            let inner = &trimmed[1..trimmed.len() - 1];
            current_plugin_key = if let Some(rest) = inner.strip_prefix("plugins.") {
                let inner_key = rest.trim();
                if inner_key.starts_with('"') && inner_key.ends_with('"') && inner_key.len() >= 2 {
                    Some(inner_key[1..inner_key.len() - 1].to_string())
                } else {
                    Some(inner_key.to_string())
                }
            } else {
                None
            };
            continue;
        }
        if let Some(key) = &current_plugin_key {
            if let Some((k, v)) = parse_toml_kv(trimmed) {
                if k == "enabled" {
                    result.insert(key.clone(), v);
                }
            }
        }
    }
    result
}

/// 读 Claude installed_plugins.json → id -> enabled/scope/version。
fn claude_installed_map(home: &Path) -> BTreeMap<String, ClaudeInstalledEntry> {
    let path = claude_plugins_root(home).join("installed_plugins.json");
    let Some(file) = read_json::<ClaudeInstalledPluginsFile>(&path) else {
        return BTreeMap::new();
    };
    let mut result = BTreeMap::new();
    for (id, entries) in file.plugins {
        if let Some(entry) = entries.into_iter().next() {
            result.insert(id, entry);
        }
    }
    result
}

/// 计算 skills 目录下 SKILL.md 数量。
fn count_skills(dir: &Path, skills_dir: Option<&str>) -> usize {
    let Some(skills_dir) = skills_dir else {
        return 0;
    };
    let root = dir.join(skills_dir);
    if !root.is_dir() {
        return 0;
    }
    let mut count = 0;
    let mut stack = vec![root];
    while let Some(current) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
                count += 1;
            } else if path.is_dir() {
                stack.push(path);
            }
        }
    }
    count
}

/// 图标缓存目录：`~/.giteam/plugins/icon-cache/<hex(source_url)>.dataurl`。
/// 键为插件自身 git URL 的 hex 编码，避免路径注入与同名冲突。
fn icon_cache_path(home: &Path, source_url: &str) -> PathBuf {
    let mut hex = String::with_capacity(source_url.len() * 2);
    for byte in source_url.as_bytes() {
        hex.push_str(&format!("{byte:02x}"));
    }
    giteam_plugins_root(home)
        .join("icon-cache")
        .join(format!("{hex}.dataurl"))
}

/// 读取图标缓存；命中返回 data URL，未命中返回 None。
/// 失败标记（负缓存）与成功缓存同结构存储，避免反复重试失败 URL。
fn read_icon_cache(home: &Path, source_url: &str) -> Option<String> {
    let path = icon_cache_path(home, source_url);
    std::fs::read_to_string(&path).ok().filter(|s| !s.is_empty())
}

/// 写入图标缓存（成功与失败均写入，幂等）。
fn write_icon_cache(home: &Path, source_url: &str, value: &str) {
    let dir = giteam_plugins_root(home).join("icon-cache");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let _ = std::fs::write(icon_cache_path(home, source_url), value);
}

/// 从插件自身 git URL 拉取图标（确定性：每个插件只认自己的 URL，永不共享）。
/// 仓库 `icon` / `logo` / `assets/icon.png` / `assets/logo.png` 依次尝试；
/// GitHub 仓库还会尝试社交预览图（GitHub 服务端生成的 PNG）。
/// 全部失败则返回 None，由调用方决定是否写负缓存。
fn fetch_plugin_icon_from_repo(source_url: &str) -> Option<String> {
    // 只允许 https URL（与 sources.json 的来源约定一致）。
    let trimmed = source_url.trim().trim_end_matches(".git");
    if !trimmed.starts_with("https://github.com/") {
        return None;
    }
    let repo_path = trimmed.trim_start_matches("https://github.com/");
    // GitHub 仓库社会预览图：服务端动态生成，任何仓库都有，无 token 即可取。
    // 尺寸 600x600，内容按仓库配置（README/官方 logo）合成。
    let preview_url = format!("https://opengraph.githubassets.com/1/{repo_path}");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("giteam-desktop")
        .build()
        .ok()?;
    let response = client.get(&preview_url).send().ok()?;
    if !response.status().is_success() {
        return None;
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/png")
        .to_string();
    let bytes = response.bytes().ok()?;
    if bytes.is_empty() || bytes.len() > 512 * 1024 {
        return None;
    }
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{content_type};base64,{b64}"))
}

/// 图标解析统一入口：本地图标文件 → 缓存 → 远程拉取（一次性，之后读缓存）。
/// - 本地存在 `iconPath`：直接读，不访问网络。
/// - 本地缺失但有 `sourceRepo`：先查 `~/.giteam/plugins/icon-cache/`；
///   未命中则拉取一次并写缓存（成功或失败都写，避免反复重试）。
/// - 都没有：None，UI 显示占位。
pub fn read_plugin_icon_with_fallback(
    icon_path: Option<&str>,
    source_repo: Option<&str>,
) -> Result<String, String> {
    // 1. 本地图标文件存在：零网络，直接读。
    if let Some(path) = icon_path.filter(|p| !p.trim().is_empty()) {
        if Path::new(path).is_file() {
            return read_plugin_icon_data_url(path);
        }
    }
    // 2. 无来源 URL（或本地图标已在第 1 步返回）：只能依赖缓存，无法拉取。
    let Some(source) = source_repo
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
    else {
        return Err("图标缺失：本地图标与远程来源均不可用".to_string());
    };
    // 3. 缓存命中（含负缓存标记）：零网络。
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if let Some(cached) = read_icon_cache(&home, &source) {
        if cached.starts_with("data:") {
            return Ok(cached);
        }
        // 负缓存条目：曾尝试拉取失败，跳过重试。
        return Err("图标缺失：来源仓库无可用图标（缓存）".to_string());
    }
    // 4. 全部未命中：首次拉取，写缓存。
    match fetch_plugin_icon_from_repo(&source) {
        Some(data_url) => {
            write_icon_cache(&home, &source, &data_url);
            Ok(data_url)
        }
        None => {
            write_icon_cache(&home, &source, "miss");
            Err("图标缺失：来源仓库无可用图标".to_string())
        }
    }
}

/// 读取插件图标，返回可直接放进 <img src> 的 data URL。
/// png/webp 直接 base64；svg 以原文本嵌入，保持矢量清晰度。
pub fn read_plugin_icon_data_url(path: &str) -> Result<String, String> {
    let path = Path::new(path);
    if !path.is_file() {
        return Err(format!("图标不存在：{path:?}"));
    }
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > 512 * 1024 {
        return Err("图标文件过大".to_string());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        _ => "image/png",
    };
    use base64::Engine;
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

//// Giteam 插件启用态持久化文件：`~/.giteam/plugins/config.json`。
fn giteam_config_path(home: &Path) -> PathBuf {
    giteam_plugins_root(home).join("config.json")
}

pub(crate) fn read_giteam_config(home: &Path) -> BTreeMap<String, bool> {
    read_json::<BTreeMap<String, bool>>(&giteam_config_path(home)).unwrap_or_default()
}

/// 已安装 Giteam 插件的技能目录，供 pi `load_skills` 的 `skill_paths` 扩展扫描。
///
/// 只收 config 中启用的裸名安装记录（`name@market` 市场开关与 `skill:`/
/// `hooks-trust:` 前缀键不是目录安装；目录需实际含 `skills/` 子目录才接入），
/// 使 agent 能发现并调用安装插件的技能——否则市场卡片显示技能数、
/// agent 却「看不见」这些技能。
pub(crate) fn installed_plugin_skill_dirs() -> Vec<PathBuf> {
    enabled_plugins()
        .into_iter()
        .map(|plugin| plugin.skills_dir)
        .collect()
}

/// 全部已启用插件的注入元数据：prompt 概览块与 `plugin_skills` 工具共用。
pub fn enabled_plugins() -> Vec<EnabledPlugin> {
    let Some(home) = home_dir() else {
        return Vec::new();
    };
    let config = read_giteam_config(&home);
    let codex_enabled: BTreeMap<String, bool> = std::fs::read_to_string(codex_config_path(&home))
        .map(|text| parse_codex_plugin_enabled(&text))
        .unwrap_or_default();
    let claude_installed = claude_installed_map(&home);
    enabled_plugins_in(&home, &config, &codex_enabled, &claude_installed)
}

/// `enabled_plugins` 的参数化内核（便于测试，不依赖真实 HOME）。
///
/// 扫描面覆盖三类来源的已启用插件（回归：市场引用型插件如 Expo 在列表页
/// 显示「引用已开启」，但技能从未进入注入面，agent 完全看不见）：
/// - Giteam 安装：`~/.giteam/plugins/<裸名>/`，缺省启用，config 裸名开关可关闭；
/// - Codex 缓存引用：`~/.codex/plugins/cache/<市场>/<插件>/<最新版本>/`，
///   config `<name>@<market>` 开关优先，回落 Codex 自身 `plugins.*.enabled`，
///   再缺省启用（与列表页判定一致）；
/// - Claude 缓存引用：`~/.claude/plugins/cache/<市场>/<插件>/`，
///   config 开关优先，回落 installed_plugins.json 是否在册。
///
/// 顺序即优先级：Giteam → Codex → Claude（同名插件先经 `seen_names` 去重，
/// 只收一份技能目录，避免同名技能重复注入）。
fn enabled_plugins_in(
    home: &Path,
    config: &BTreeMap<String, bool>,
    codex_enabled: &BTreeMap<String, bool>,
    claude_installed: &BTreeMap<String, ClaudeInstalledEntry>,
) -> Vec<EnabledPlugin> {
    let mut plugins = Vec::new();
    let mut seen_names = std::collections::BTreeSet::new();

    // Giteam 安装：枚举安装根目录（缺省启用，与列表页判定一致），显式
    // config 裸名开关可关闭；icon-cache 等无 skills/ 的目录自然被过滤。
    for (name, plugin_dir) in sorted_subdirs(&giteam_plugins_root(home)) {
        if !seen_names.insert(name.clone()) {
            continue;
        }
        if config.get(&name).copied().unwrap_or(true) {
            plugins.extend(build_enabled_plugin(&plugin_dir, &name));
        }
    }

    // Codex 缓存：市场/插件/版本三层，版本取字典序最新（与列表页一致）。
    // 同名插件可能同时存在于多个市场（如 expo 同步在 openai-curated 与
    // openai-api-curated）：显式 config 开关命中任一全 id 即以该份为准，
    // 否则回落 Codex 自身配置命中项，再缺省启用取首份。
    let mut codex_by_name: BTreeMap<String, Vec<(String, PathBuf)>> = BTreeMap::new();
    for (marketplace, mkt_dir) in sorted_subdirs(&codex_plugins_root(home)) {
        for (plugin_name, plugin_dir) in sorted_subdirs(&mkt_dir) {
            let Some(version_dir) = sorted_subdirs(&plugin_dir).pop().map(|(_, dir)| dir) else {
                continue;
            };
            codex_by_name
                .entry(plugin_name.clone())
                .or_default()
                .push((format!("{plugin_name}@{marketplace}"), version_dir));
        }
    }
    for (plugin_name, copies) in codex_by_name {
        if !seen_names.insert(plugin_name.clone()) {
            continue;
        }
        let chosen = copies
            .iter()
            .find(|(id, _)| config.contains_key(id))
            .or_else(|| copies.iter().find(|(id, _)| codex_enabled.contains_key(id)))
            .unwrap_or(&copies[0]);
        let (id, dir) = (&chosen.0, &chosen.1);
        let enabled = config
            .get(id)
            .copied()
            .or_else(|| codex_enabled.get(id).copied())
            .unwrap_or(true);
        if enabled {
            plugins.extend(build_enabled_plugin(dir, &plugin_name));
        }
    }

    // Claude 缓存：市场/插件两层，无版本目录。
    let mut claude_by_name: BTreeMap<String, Vec<(String, PathBuf)>> = BTreeMap::new();
    let claude_cache = claude_plugins_root(home).join("cache");
    for (marketplace, mkt_dir) in sorted_subdirs(&claude_cache) {
        for (plugin_name, plugin_dir) in sorted_subdirs(&mkt_dir) {
            claude_by_name
                .entry(plugin_name.clone())
                .or_default()
                .push((format!("{plugin_name}@{marketplace}"), plugin_dir));
        }
    }
    for (plugin_name, copies) in claude_by_name {
        if !seen_names.insert(plugin_name.clone()) {
            continue;
        }
        let chosen = copies
            .iter()
            .find(|(id, _)| config.contains_key(id))
            .unwrap_or(&copies[0]);
        let (id, dir) = (&chosen.0, &chosen.1);
        let enabled = config
            .get(id)
            .copied()
            .unwrap_or(claude_installed.contains_key(id));
        if enabled {
            plugins.extend(build_enabled_plugin(dir, &plugin_name));
        }
    }

    plugins
}

/// 插件目录 → 注入元数据（清单 `name`/`description`/`skills_dir` 优先，
/// 目录名回落；`skills/` 不存在时返回 None 不收）。
fn build_enabled_plugin(plugin_dir: &Path, name_fallback: &str) -> Option<EnabledPlugin> {
    let manifest = parse_plugin_manifest(plugin_dir);
    let skills_dir = manifest
        .as_ref()
        .and_then(|m| m.skills_dir.clone())
        .map(|rel| plugin_dir.join(rel.trim_start_matches("./")))
        .unwrap_or_else(|| plugin_dir.join("skills"));
    if !skills_dir.is_dir() {
        return None;
    }
    Some(EnabledPlugin {
        name: manifest
            .as_ref()
            .map(|m| m.name.clone())
            .unwrap_or_else(|| name_fallback.to_string()),
        description: manifest.map(|m| m.description).unwrap_or_default(),
        skills_dir,
    })
}

/// 会话目录下的已启用插件基线快照文件名：会话创建时写入，prompt 每轮
/// diff 以感知「会话开始后新装/卸载的插件」（会话系统提示词里的插件概览
/// 是创建时定死的，不会随安装更新）。
pub const PLUGIN_BASELINE_FILE: &str = "plugins-baseline.json";

/// 会话开始后的插件变更：相对基线新增（含元数据）与移除（裸名）。
pub struct PluginDiff {
    pub added: Vec<EnabledPlugin>,
    pub removed: Vec<String>,
    /// 基线文件缺失（改造前创建的旧会话 / 冷恢复残留）：已按当前集合建档。
    pub baseline_missing: bool,
}

/// 读取基线快照（不存在/损坏返回 None）。
fn read_plugin_baseline(path: &Path) -> Option<Vec<String>> {
    read_json::<Vec<String>>(path)
}

/// 将当前已启用插件名（排序）写入基线快照；失败不阻塞调用方。
pub fn write_plugin_baseline(path: &Path) {
    let names: Vec<String> = enabled_plugins()
        .into_iter()
        .map(|plugin| plugin.name)
        .collect();
    if let Ok(json) = serde_json::to_vec_pretty(&names) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, json);
    }
}

/// 对比基线与当前已启用插件集合，返回变更（含技能元数据）。
/// 基线缺失时按当前集合建档并返回 `baseline_missing: true`（调用方据此
/// 不发通知，避免旧会话冷恢复首轮把全部插件误报为新增）。
pub fn diff_enabled_plugins(baseline_path: &Path) -> PluginDiff {
    let current = enabled_plugins();
    let Some(baseline) = read_plugin_baseline(baseline_path) else {
        write_plugin_baseline(baseline_path);
        return PluginDiff {
            added: Vec::new(),
            removed: Vec::new(),
            baseline_missing: true,
        };
    };
    let baseline_set: std::collections::BTreeSet<&str> =
        baseline.iter().map(String::as_str).collect();
    // 先克隆当前名字集（独立于 `current` 的所有权），再按值消费 `current` 取新增。
    let current_names: Vec<String> = current.iter().map(|p| p.name.clone()).collect();
    let current_set: std::collections::BTreeSet<&str> =
        current_names.iter().map(String::as_str).collect();
    let added: Vec<EnabledPlugin> = current
        .into_iter()
        .filter(|plugin| !baseline_set.contains(plugin.name.as_str()))
        .collect();
    let removed: Vec<String> = baseline
        .iter()
        .filter(|name| !current_set.contains(name.as_str()))
        .cloned()
        .collect();
    PluginDiff {
        added,
        removed,
        baseline_missing: false,
    }
}

/// 刷新插件变更通知（prompt 每轮调用）：diff 基线与当前集合，
/// 有变更时更新基线并刷新 `sticky` 槽。返回当轮应注入的通知文本——
/// sticky 设计让通知在连续多轮间保持稳定（无变化轮返回旧文本），
/// 上游 runtime snapshot 指纹不变即不会重复追加快照。
/// 基线缺失（旧会话首轮 / 冷恢复）时建档且不通知，避免全量误报。
pub fn refresh_plugin_change_notice(
    baseline_path: &Path,
    sticky: &mut Option<String>,
) -> Option<String> {
    let diff = diff_enabled_plugins(baseline_path);
    if diff.baseline_missing {
        return sticky.clone();
    }
    if diff.added.is_empty() && diff.removed.is_empty() {
        return sticky.clone();
    }
    write_plugin_baseline(baseline_path);
    let notice = format_plugin_change_notice(&diff.added, &diff.removed);
    *sticky = Some(notice.clone());
    Some(notice)
}

/// 格式化插件变更通知（中文，与 runtime snapshot 其他段一致）。
fn format_plugin_change_notice(added: &[EnabledPlugin], removed: &[String]) -> String {
    let mut parts: Vec<String> = Vec::new();
    if !added.is_empty() {
        let items = added
            .iter()
            .map(|plugin| {
                let count = collect_skill_frontmatters(&plugin.skills_dir).len();
                let description = plugin.description.trim();
                let description = if description.is_empty() {
                    String::new()
                } else if description.chars().count() > 60 {
                    format!("，{}", description.chars().take(60).collect::<String>())
                } else {
                    format!("，{description}")
                };
                format!("{}（{} 个技能{}）", plugin.name, count, description)
            })
            .collect::<Vec<_>>()
            .join("、");
        parts.push(format!("新增 {items}"));
    }
    if !removed.is_empty() {
        parts.push(format!("移除 {}", removed.join("、")));
    }
    format!(
        "已启用插件自本会话开始后有变更：{}。需要插件技能时用 plugin_skills 工具按插件名查询技能清单，再按需读取对应 SKILL.md。",
        parts.join("；")
    )
}

/// 递归收集技能根目录下全部 SKILL.md 的 (name, description, 路径)。
/// 插件详情页与 `plugin_skills` 工具共用。
pub fn collect_skill_frontmatters(skills_root: &Path) -> Vec<(String, String, PathBuf)> {
    let mut items = Vec::new();
    if !skills_root.is_dir() {
        return items;
    }
    let mut stack = vec![skills_root.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        for item in entries.filter_map(|e| e.ok()) {
            let path = item.path();
            if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
                let (name, description) = parse_skill_frontmatter(&path);
                let name = name.unwrap_or_else(|| {
                    path.parent()
                        .and_then(|p| p.file_name())
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default()
                });
                items.push((name, description, path));
            } else if path.is_dir() {
                stack.push(path);
            }
        }
    }
    items
}

/// 列出目录下按名字排序的子目录（目录不存在返回空）。
fn sorted_subdirs(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut result: Vec<(String, PathBuf)> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().to_string(),
                entry.path(),
            )
        })
        .filter(|(_, path)| path.is_dir())
        .collect();
    result.sort();
    result
}

/// Giteam 插件来源表：`~/.giteam/plugins/sources.json`，`<name> -> git url`。
/// 与布尔开关分开存放，避免 config.json 里混入字符串值。
fn giteam_sources_path(home: &Path) -> PathBuf {
    giteam_plugins_root(home).join("sources.json")
}

pub(crate) fn read_giteam_sources(home: &Path) -> BTreeMap<String, String> {
    read_json::<BTreeMap<String, String>>(&giteam_sources_path(home)).unwrap_or_default()
}

fn write_giteam_sources(home: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    let root = giteam_plugins_root(home);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    std::fs::write(giteam_sources_path(home), text).map_err(|e| e.to_string())
}

/// 记录/更新插件来源（幂等）；失败不阻塞安装主流程。
fn record_giteam_source(home: &Path, plugin_name: &str, source_repo: &str) {
    let mut sources = read_giteam_sources(home);
    sources.insert(plugin_name.to_string(), source_repo.to_string());
    let _ = write_giteam_sources(home, &sources);
}

fn remove_giteam_source(home: &Path, plugin_name: &str) {
    let mut sources = read_giteam_sources(home);
    if sources.remove(plugin_name).is_some() {
        let _ = write_giteam_sources(home, &sources);
    }
}

fn write_giteam_config(home: &Path, map: &BTreeMap<String, bool>) -> Result<(), String> {
    let root = giteam_plugins_root(home);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    std::fs::write(giteam_config_path(home), text).map_err(|e| e.to_string())
}

/// 市场索引文件 `.claude-plugin/marketplace.json` 中的单个插件条目。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MarketplacePluginEntry {
    name: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    author: Option<serde_json::Value>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    lsp_servers: Option<serde_json::Value>,
    /// OpenAI 官方插件库索引里的可选展示信息（displayName 等）。
    #[serde(default)]
    interface: Option<serde_json::Value>,
    /// 字符串 = 本地相对路径；对象 = git-subdir / url / command。
    source: serde_json::Value,
}

/// 解析索引条目的可选 interface.displayName（OpenAI 官方插件库格式）。
fn marketplace_entry_display_name(item: &MarketplacePluginEntry) -> Option<String> {
    item.display_name.clone().or_else(|| {
        item.interface.as_ref().and_then(|v| {
            v.get("displayName")
                .or_else(|| v.get("display_name"))
                .and_then(|d| d.as_str())
                .map(String::from)
        })
    })
}

/// OpenAI 官方插件库根目录：`~/.codex/.tmp/plugins/`。
/// 布局与 `marketplaces/` 不同——索引在 `.agents/plugins/*.json`，插件在 `plugins/<name>/`。
fn openai_plugins_root(home: &Path) -> PathBuf {
    home.join(".codex/.tmp/plugins")
}

/// 列出 OpenAI 官方插件库的全部索引文件（marketplace.json / api_marketplace.json）。
fn openai_marketplace_indexes(root: &Path) -> Vec<(String, PathBuf)> {
    let dir = root.join(".agents/plugins");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut result: Vec<(String, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(name, path)| {
            name == "marketplace.json"
                || name == "api_marketplace.json"
                || (name.ends_with(".json") && read_marketplace_index(path).is_some())
        })
        .filter_map(|(name, path)| {
            read_json::<MarketplaceFile>(&path)
                .filter(|file| !file.name.is_empty())
                .map(|file| (file.name, path))
        })
        .collect();
    result.sort();
    result
}

#[derive(Debug, Deserialize)]
#[serde(default)]
struct MarketplaceFile {
    name: String,
    plugins: Vec<MarketplacePluginEntry>,
}

impl Default for MarketplaceFile {
    fn default() -> Self {
        Self {
            name: String::new(),
            plugins: Vec::new(),
        }
    }
}

/// 解析 marketplace 条目的 source：返回 (本地相对路径, git 信息)。
/// `command` 来源无法安全落盘安装，返回 None。
fn parse_marketplace_source(
    raw: &serde_json::Value,
) -> Option<(
    Option<String>,
    Option<(String, Option<String>, Option<String>)>,
)> {
    match raw {
        serde_json::Value::String(rel) => Some((Some(rel.clone()), None)),
        serde_json::Value::Object(obj) => match obj.get("source").and_then(|v| v.as_str()) {
            Some("git-subdir") => {
                let url = obj.get("url").and_then(|v| v.as_str())?;
                Some((
                    None,
                    Some((
                        url.to_string(),
                        obj.get("ref").and_then(|v| v.as_str()).map(String::from),
                        obj.get("path").and_then(|v| v.as_str()).map(String::from),
                    )),
                ))
            }
            Some("url") => {
                let url = obj.get("url").and_then(|v| v.as_str())?;
                Some((None, Some((url.to_string(), None, None))))
            }
            // OpenAI 官方插件库索引用 `{"source":"local","path":"./plugins/<name>"}`，
            // 相对路径基于插件库根（而非 marketplace 目录）。
            Some("local") => {
                let path = obj.get("path").and_then(|v| v.as_str())?;
                Some((Some(path.to_string()), None))
            }
            _ => None,
        },
        _ => None,
    }
}

/// 从市场索引读取某 marketplace 的插件条目。
fn read_marketplace_index(marketplace_dir: &Path) -> Option<Vec<MarketplacePluginEntry>> {
    read_json::<MarketplaceFile>(&marketplace_dir.join(".claude-plugin/marketplace.json"))
        .map(|file| file.plugins)
}

/// 为索引中尚未落盘的插件生成可安装条目（含远程 git 来源）。
#[allow(clippy::too_many_arguments)]
fn marketplace_index_entry(
    plugin_name: &str,
    marketplace: &str,
    item: &MarketplacePluginEntry,
    local_dir: Option<&Path>,
) -> Option<PluginCatalogEntry> {
    let (local_rel, git) = parse_marketplace_source(&item.source)?;
    let plugin_dir = match (&local_rel, local_dir) {
        (Some(rel), Some(base)) => {
            // OpenAI 官方库的 `./plugins/<name>` 相对插件库根；claude 市场的
            // `./plugins/<name>` 相对 marketplace 目录。两处都尝试。
            let relative = rel.trim_start_matches("./");
            let direct = base.join(relative);
            let dir = if direct.is_dir() {
                direct
            } else {
                base.parent().map(|p| p.join(relative)).unwrap_or(direct)
            };
            if !dir.is_dir() {
                return None;
            }
            Some(dir)
        }
        (None, Some(base)) => {
            let dir = base.join("plugins").join(plugin_name);
            if dir.is_dir() {
                Some(dir)
            } else {
                let dir = base.join("external_plugins").join(plugin_name);
                if dir.is_dir() {
                    Some(dir)
                } else {
                    None
                }
            }
        }
        (_, None) => None,
    };
    // 远程条目或磁盘上缺少有效清单时，用索引元数据兜底。
    // OpenAI 官方库的部分插件只有 skills/assets（无 .codex-plugin 清单），
    // 有 skills 或 assets 目录也视为有效插件目录。
    let manifest = plugin_dir.as_deref().and_then(parse_plugin_manifest);
    if plugin_dir.is_some() && manifest.is_none() {
        let dir = plugin_dir.as_deref().unwrap();
        let has_skills = dir.join("skills").is_dir() || dir.join(".mcp.json").is_file();
        let has_assets = dir.join("assets").is_dir();
        if !has_skills && !has_assets {
            return None;
        }
    }
    let author_text = match &item.author {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Object(o)) => {
            o.get("name").and_then(|v| v.as_str()).map(String::from)
        }
        _ => None,
    };
    let description = item.description.clone().unwrap_or_else(|| {
        author_text
            .as_deref()
            .map(|author| format!("{author} 出品的插件"))
            .unwrap_or_default()
    });
    let source_repo = git.as_ref().map(|(url, _, _)| url.clone());
    let has_lsp = manifest.as_ref().map(|m| m.has_lsp).unwrap_or_else(|| {
        item.lsp_servers
            .as_ref()
            .map(|v| match v {
                serde_json::Value::Object(o) => !o.is_empty(),
                serde_json::Value::Array(items) => !items.is_empty(),
                _ => false,
            })
            .unwrap_or(false)
    });
    let version = manifest
        .as_ref()
        .and_then(|m| m.version.clone())
        .or_else(|| item.version.clone());
    let display_name = marketplace_entry_display_name(item)
        .or_else(|| manifest.as_ref().and_then(|m| m.display_name.clone()))
        .unwrap_or_else(|| plugin_name.to_string());
    let category = manifest
        .as_ref()
        .and_then(|m| m.category.clone())
        .or_else(|| item.category.clone());
    let skills_count = manifest
        .as_ref()
        .map(|m| {
            plugin_dir
                .as_deref()
                .map(|dir| count_skills(dir, m.skills_dir.as_deref()))
                .unwrap_or(0)
        })
        .unwrap_or(0);
    let has_mcp = plugin_dir
        .as_deref()
        .map(|dir| dir.join(".mcp.json").is_file())
        .unwrap_or(false);
    let install_path = plugin_dir
        .as_ref()
        .map(|dir| dir.to_string_lossy().to_string())
        .unwrap_or_default();
    Some(PluginCatalogEntry {
        id: format!("{plugin_name}@{marketplace}"),
        name: plugin_name.to_string(),
        display_name,
        description,
        version,
        kind: PluginKind::Codex,
        marketplace: Some(marketplace.to_string()),
        source_repo,
        category,
        enabled: false,
        installed: false,
        skills_count,
        has_mcp_servers: has_mcp,
        has_lsp_servers: has_lsp,
        icon_path: plugin_dir
            .as_deref()
            .and_then(|dir| {
                manifest
                    .as_ref()
                    .and_then(|m| resolve_plugin_icon_deep(dir, m.icon.as_deref()))
            })
            .map(|p| p.to_string_lossy().to_string()),
        install_path,
        hooks_count: plugin_dir
            .as_deref()
            .map(|dir| {
                count_plugin_hooks(dir, manifest.as_ref().and_then(|m| m.hooks_path.as_deref()))
            })
            .unwrap_or(0),
        hooks_trusted: false,
        homepage: manifest.as_ref().and_then(|m| m.homepage.clone()),
    })
}

/// 修复存量 sources.json：把市场级仓库 URL 替换为插件自身的 git URL。
/// 通过在所有已知 marketplace.json 里查 `<plugin_name>` 条目的 git source 得到。
/// 查不到时保留原值（可能是手动 git 安装，URL 本身就是插件自己的）。
fn repair_legacy_giteam_sources(home: &Path) {
    // 一次性修复：完成过一次就写标记，之后每次目录扫描直接返回。
    // 没有标记时，每次刷新目录都会遍历所有市场索引做启发式匹配，
    // 这既浪费 IO，也可能在扫描期间改写 sources.json 造成状态抖动。
    let marker = giteam_plugins_root(home).join(".sources-repaired");
    if marker.exists() {
        return;
    }
    let sources = read_giteam_sources(home);
    // 判定"市场级 URL"的启发式：marketplace.json 索引里能找到该插件名，且
    // 对应 git URL 与记录不一致 → 需要覆盖。否则不动。
    let mut market_roots: Vec<PathBuf> = Vec::new();
    let codex_tmp = home.join(".codex/.tmp");
    market_roots.push(codex_tmp.join("marketplaces"));
    market_roots.push(codex_tmp.join("bundled-marketplaces"));
    if let Some(cache_dir) = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|home| home.join(".cache")))
    {
        market_roots.push(
            cache_dir.join("codex-runtimes/codex-primary-runtime/plugins/openai-primary-runtime"),
        );
    }
    let mut changed = false;
    let mut repaired = sources.clone();
    for (plugin_name, recorded) in &sources {
        // 已是该插件自身的 git URL（比如 install_plugin_from_git 落盘的）→ 跳过。
        // 判定方式：marketplace.json 里该插件条目的 git URL 与记录不同才改。
        let mut replacement: Option<String> = None;
        for root in &market_roots {
            let Ok(marketplaces) = std::fs::read_dir(root) else {
                continue;
            };
            for entry in marketplaces.filter_map(|e| e.ok()) {
                let mkt_dir = entry.path();
                if !mkt_dir.is_dir() {
                    continue;
                }
                let Some(items) = read_marketplace_index(&mkt_dir) else {
                    continue;
                };
                let Some(item) = items.iter().find(|item| item.name == *plugin_name) else {
                    continue;
                };
                if let Some((None, Some((url, _, _)))) = parse_marketplace_source(&item.source) {
                    if url != *recorded {
                        replacement = Some(url);
                    }
                    break;
                }
            }
            if replacement.is_some() {
                break;
            }
        }
        // OpenAI 官方插件库独立索引（.codex/.tmp/plugins/.agents/plugins/*.json）。
        if replacement.is_none() {
            let openai_root = openai_plugins_root(home);
            for (_, index_path) in openai_marketplace_indexes(&openai_root) {
                let Some(items) = read_json::<MarketplaceFile>(&index_path).map(|f| f.plugins)
                else {
                    continue;
                };
                let Some(item) = items.iter().find(|item| item.name == *plugin_name) else {
                    continue;
                };
                if let Some((None, Some((url, _, _)))) = parse_marketplace_source(&item.source) {
                    if url != *recorded {
                        replacement = Some(url);
                    }
                }
                break;
            }
        }
        if let Some(url) = replacement {
            repaired.insert(plugin_name.clone(), url);
            changed = true;
        }
    }
    if changed {
        let _ = write_giteam_sources(home, &repaired);
    }
    let _ = std::fs::write(&marker, "1");
}

/// 扫描全部来源并按 marketplace / Giteam 分组。
pub fn list_plugin_marketplace_groups(
    _repo_path: &str,
) -> Result<Vec<PluginMarketplaceGroup>, String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    let mut groups: Vec<PluginMarketplaceGroup> = Vec::new();

    // 修复存量 sources.json：早期版本把整个市场的仓库 URL 写给了每个插件，
    // 导致同市场插件共享同一图标。现在按 marketplace.json 里该插件自身的
    // git URL 覆盖，一次性修复，之后不再改动。
    repair_legacy_giteam_sources(&home);

    // ── Codex ──
    // 引用开关统一写入 ~/.giteam/plugins/config.json；显式条目优先于来源默认值。
    let reference_enabled = read_giteam_config(&home);
    let codex_enabled: BTreeMap<String, bool> = std::fs::read_to_string(codex_config_path(&home))
        .map(|text| parse_codex_plugin_enabled(&text))
        .unwrap_or_default();
    let codex_root = codex_plugins_root(&home);
    let mut codex_entries: Vec<PluginCatalogEntry> = Vec::new();
    if codex_root.is_dir() {
        let mut marketplaces: Vec<(String, PathBuf)> = std::fs::read_dir(&codex_root)
            .map_err(|e| e.to_string())?
            .filter_map(|e| {
                e.ok()
                    .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            })
            .filter(|(_, p)| p.is_dir())
            .collect();
        marketplaces.sort();
        for (marketplace, mkt_dir) in marketplaces {
            let mut plugin_dirs: Vec<(String, PathBuf)> = std::fs::read_dir(&mkt_dir)
                .map_err(|e| e.to_string())?
                .filter_map(|e| {
                    e.ok()
                        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                })
                .filter(|(_, p)| p.is_dir())
                .collect();
            plugin_dirs.sort();
            for (plugin_name, plugin_dir) in plugin_dirs {
                // 一个插件可能有多个版本目录，取字典序最新的一个。
                let mut versions: Vec<PathBuf> = std::fs::read_dir(&plugin_dir)
                    .map_err(|e| e.to_string())?
                    .filter_map(|e| e.ok().map(|e| e.path()))
                    .filter(|p| p.is_dir())
                    .collect();
                versions.sort();
                let Some(version_dir) = versions.pop() else {
                    continue;
                };
                let Some(manifest) = parse_plugin_manifest(&version_dir) else {
                    continue;
                };
                let id = format!("{plugin_name}@{marketplace}");
                let enabled = reference_enabled
                    .get(&id)
                    .copied()
                    .unwrap_or_else(|| codex_enabled.get(&id).copied().unwrap_or(true));
                let hooks_trusted = reference_enabled
                    .get(&format!("hooks-trust:{id}"))
                    .copied()
                    .unwrap_or(false);
                codex_entries.push(build_entry(
                    &id,
                    &manifest,
                    PluginKind::Codex,
                    Some(marketplace.clone()),
                    manifest.repository.clone(),
                    hooks_trusted,
                    version_dir,
                    enabled,
                ));
            }
        }
    }
    if !codex_entries.is_empty() {
        groups.push(PluginMarketplaceGroup {
            id: "codex".to_string(),
            name: "Codex 插件".to_string(),
            source: PluginKind::Codex,
            plugins: codex_entries,
        });
    }

    // ── Claude ──
    let claude_map = claude_installed_map(&home);
    let claude_cache = claude_plugins_root(&home).join("cache");
    let mut claude_entries: Vec<PluginCatalogEntry> = Vec::new();
    if claude_cache.is_dir() {
        let mut marketplaces: Vec<(String, PathBuf)> = std::fs::read_dir(&claude_cache)
            .map_err(|e| e.to_string())?
            .filter_map(|e| {
                e.ok()
                    .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            })
            .filter(|(_, p)| p.is_dir())
            .collect();
        marketplaces.sort();
        for (marketplace, mkt_dir) in marketplaces {
            let mut plugin_dirs: Vec<(String, PathBuf)> = std::fs::read_dir(&mkt_dir)
                .map_err(|e| e.to_string())?
                .filter_map(|e| {
                    e.ok()
                        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                })
                .filter(|(_, p)| p.is_dir())
                .collect();
            plugin_dirs.sort();
            for (plugin_name, plugin_dir) in plugin_dirs {
                let Some(manifest) = parse_plugin_manifest(&plugin_dir) else {
                    continue;
                };
                let id = format!("{plugin_name}@{marketplace}");
                let installed_entry = claude_map.get(&id);
                let source_enabled = installed_entry.is_some();
                let enabled = reference_enabled
                    .get(&id)
                    .copied()
                    .unwrap_or(source_enabled);
                let hooks_trusted = reference_enabled
                    .get(&format!("hooks-trust:{id}"))
                    .copied()
                    .unwrap_or(false);
                claude_entries.push(build_entry(
                    &id,
                    &manifest,
                    PluginKind::Claude,
                    Some(marketplace.clone()),
                    manifest.repository.clone(),
                    hooks_trusted,
                    plugin_dir,
                    enabled,
                ));
            }
        }
    }
    if !claude_entries.is_empty() {
        groups.push(PluginMarketplaceGroup {
            id: "claude".to_string(),
            name: "Claude 插件".to_string(),
            source: PluginKind::Claude,
            plugins: claude_entries,
        });
    }

    // ── Giteam ──
    let giteam_enabled = reference_enabled;
    let giteam_root = giteam_plugins_root(&home);
    let giteam_sources = read_giteam_sources(&home);
    let mut giteam_entries: Vec<PluginCatalogEntry> = Vec::new();
    if giteam_root.is_dir() {
        let mut plugin_dirs: Vec<(String, PathBuf)> = std::fs::read_dir(&giteam_root)
            .map_err(|e| e.to_string())?
            .filter_map(|e| {
                e.ok()
                    .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            })
            .filter(|(_, p)| p.is_dir())
            .collect();
        plugin_dirs.sort();
        for (dir_name, plugin_dir) in plugin_dirs {
            let Some(manifest) = parse_plugin_manifest(&plugin_dir) else {
                continue;
            };
            let id = dir_name.clone();
            let enabled = giteam_enabled.get(&id).copied().unwrap_or(true);
            let hooks_trusted = giteam_enabled
                .get(&format!("hooks-trust:{id}"))
                .copied()
                .unwrap_or(false);
            // 来源只认确定性数据：安装时落盘的 sources.json 或插件自身清单，
            // 不做任何按名猜测的兜底。
            let source_repo = giteam_sources
                .get(&id)
                .cloned()
                .or(manifest.repository.clone());
            giteam_entries.push(build_entry(
                &id,
                &manifest,
                PluginKind::Giteam,
                None,
                source_repo,
                hooks_trusted,
                plugin_dir,
                enabled,
            ));
        }
    }
    if !giteam_entries.is_empty() {
        groups.push(PluginMarketplaceGroup {
            id: "giteam".to_string(),
            name: "Giteam 插件".to_string(),
            source: PluginKind::Giteam,
            plugins: giteam_entries,
        });
    }

    // ── 可安装目录（Codex 市场，未安装） ──
    // Codex 在 `~/.codex/.tmp/marketplaces/<marketplace>/plugins/`（及
    // `external_plugins/`）保留完整市场目录；`~/.codex/.tmp/bundled-marketplaces/`
    // 与 primary-runtime 缓存目录同理。已安装的会出现在上面的缓存扫描里，
    // 这里补齐其余条目，供用户浏览并一键安装到 `~/.giteam/plugins/`。
    // 去重按完整 id 进行（Giteam 裸名 id 不会与市场 `name@marketplace` 冲突），
    // Giteam 安装不改变市场列表内容；前端把市场卡片原地翻转为已安装态。
    let installed_ids: std::collections::BTreeSet<String> = groups
        .iter()
        .flat_map(|group| group.plugins.iter())
        .map(|entry| {
            // Giteam 条目 id 是裸目录名（如 "azure"）；市场 id 是 "azure@marketplace"。
            entry.id.clone()
        })
        .collect();
    let mut available_entries: Vec<PluginCatalogEntry> = Vec::new();
    let mut market_roots: Vec<PathBuf> = Vec::new();
    let codex_tmp = home.join(".codex/.tmp");
    market_roots.push(codex_tmp.join("marketplaces"));
    market_roots.push(codex_tmp.join("bundled-marketplaces"));
    if let Some(cache_dir) = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|home| home.join(".cache")))
    {
        market_roots.push(
            cache_dir.join("codex-runtimes/codex-primary-runtime/plugins/openai-primary-runtime"),
        );
    }
    let mut seen_marketplace_ids: std::collections::BTreeSet<String> =
        std::collections::BTreeSet::new();
    for market_root in &market_roots {
        let Ok(marketplaces) = std::fs::read_dir(market_root) else {
            continue;
        };
        let mut marketplace_dirs: Vec<(String, PathBuf)> = marketplaces
            .filter_map(|e| e.ok())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .filter(|(_, p)| p.is_dir())
            .collect();
        marketplace_dirs.sort();
        for (marketplace, mkt_dir) in marketplace_dirs {
            // 同名 marketplace 只扫一次（如 bundled 与 .tmp 下重复挂载）。
            if !seen_marketplace_ids.insert(marketplace.clone()) {
                continue;
            }
            let mut plugin_dirs: Vec<(String, PathBuf)> = Vec::new();
            for sub in ["plugins", "external_plugins"] {
                let Ok(entries) = std::fs::read_dir(mkt_dir.join(sub)) else {
                    continue;
                };
                entries
                    .filter_map(|e| e.ok())
                    .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                    .filter(|(_, p)| p.is_dir())
                    .for_each(|item| plugin_dirs.push(item));
            }
            plugin_dirs.sort();
            for (plugin_name, plugin_dir) in plugin_dirs {
                let id = format!("{plugin_name}@{marketplace}");
                // 同 id 已出现（已安装条目或同 marketplace 内同名）→ 不重复展示。
                if installed_ids.contains(&id) || !seen_marketplace_ids.insert(id.clone())
                {
                    continue;
                }
                let Some(manifest) = parse_plugin_manifest(&plugin_dir) else {
                    continue;
                };
                available_entries.push(PluginCatalogEntry {
                    id: id.clone(),
                    name: manifest.name.clone(),
                    display_name: manifest
                        .display_name
                        .clone()
                        .unwrap_or_else(|| manifest.name.clone()),
                    description: manifest.description.clone(),
                    version: manifest.version.clone(),
                    kind: PluginKind::Codex,
                    marketplace: Some(marketplace.clone()),
                    source_repo: None,
                    category: manifest.category.clone(),
                    enabled: false,
                    installed: false,
                    skills_count: count_skills(&plugin_dir, manifest.skills_dir.as_deref()),
                    has_mcp_servers: plugin_dir.join(".mcp.json").is_file(),
                    has_lsp_servers: manifest.has_lsp,
                    icon_path: resolve_plugin_icon_deep(&plugin_dir, manifest.icon.as_deref())
                        .map(|p| p.to_string_lossy().to_string()),
                    install_path: plugin_dir.to_string_lossy().to_string(),
                    hooks_count: count_plugin_hooks(&plugin_dir, manifest.hooks_path.as_deref()),
                    hooks_trusted: false,
                    homepage: manifest.homepage.clone(),
                });
            }
        }
    }
    // OpenAI 官方插件库：`~/.codex/.tmp/plugins/` 布局独立于 marketplaces/，
    // 索引在 `.agents/plugins/*.json`，插件目录在 `plugins/<name>/`。
    // 用 `<name>@openai-<marketplace>` 形式的市场 ID，避免与 claude 市场重名冲突。
    {
        let openai_root = openai_plugins_root(&home);
        for (marketplace, index_path) in openai_marketplace_indexes(&openai_root) {
            // 索引 name 已含 `openai-` 前缀（openai-curated / openai-api-curated），
            // 不重复加前缀。
            let mkt_id = marketplace.clone();
            // OpenAI 索引就是 json 文件本身（无 .claude-plugin/ 包装）。
            let Some(items) = read_json::<MarketplaceFile>(&index_path).map(|file| file.plugins)
            else {
                continue;
            };
            for item in items {
                let id = format!("{}@{mkt_id}", item.name);
                if installed_ids.contains(&id)
                    || available_entries.iter().any(|e| e.id == id)
                    || !is_safe_plugin_dir_name(&item.name)
                {
                    continue;
                }
                // local source 相对插件库根解析（parent 覆盖 `.agents/plugins` 上一级）。
                let index_base = index_path
                    .parent()
                    .and_then(|p| p.parent())
                    .map(|p| p.to_path_buf());
                if let Some(entry) =
                    marketplace_index_entry(&item.name, &mkt_id, &item, index_base.as_deref())
                {
                    available_entries.push(entry);
                }
            }
        }
    }
    // 索引补齐：完整市场目录里只有已下载到 plugins/ 的条目会出现在上面，
    // marketplace.json 里的远程条目（git-subdir / url）也要展示出来。
    let mut seen_index_marketplaces: std::collections::BTreeSet<String> =
        std::collections::BTreeSet::new();
    for market_root in &market_roots {
        let Ok(marketplaces) = std::fs::read_dir(market_root) else {
            continue;
        };
        let mut marketplace_dirs: Vec<(String, PathBuf)> = marketplaces
            .filter_map(|e| e.ok())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .filter(|(_, p)| p.is_dir())
            .collect();
        marketplace_dirs.sort();
        for (marketplace, mkt_dir) in marketplace_dirs {
            if !seen_index_marketplaces.insert(marketplace.clone()) {
                continue;
            }
            let Some(items) = read_marketplace_index(&mkt_dir) else {
                continue;
            };
            for item in items {
                let id = format!("{}@{marketplace}", item.name);
                if installed_ids.contains(&id)
                    || available_entries.iter().any(|e| e.id == id)
                    || !is_safe_plugin_dir_name(&item.name)
                    || !is_safe_plugin_dir_name(marketplace.as_str())
                {
                    continue;
                }
                if let Some(entry) =
                    marketplace_index_entry(&item.name, &marketplace, &item, Some(&mkt_dir))
                {
                    available_entries.push(entry);
                }
            }
        }
    }
    if !available_entries.is_empty() {
        available_entries.sort_by(|a, b| a.display_name.cmp(&b.display_name));
        groups.push(PluginMarketplaceGroup {
            id: "codex-available".to_string(),
            name: "Codex 可安装".to_string(),
            source: PluginKind::Codex,
            plugins: available_entries,
        });
    }

    Ok(groups)
}

#[allow(clippy::too_many_arguments)]
fn build_entry(
    id: &str,
    manifest: &ParsedManifest,
    kind: PluginKind,
    marketplace: Option<String>,
    source_repo: Option<String>,
    hooks_trusted: bool,
    dir: PathBuf,
    enabled: bool,
) -> PluginCatalogEntry {
    let icon = resolve_plugin_icon_deep(&dir, manifest.icon.as_deref());
    PluginCatalogEntry {
        id: id.to_string(),
        name: manifest.name.clone(),
        display_name: manifest
            .display_name
            .clone()
            .unwrap_or_else(|| manifest.name.clone()),
        description: manifest.description.clone(),
        version: manifest.version.clone(),
        kind,
        marketplace,
        source_repo,
        category: manifest.category.clone(),
        enabled,
        installed: true,
        skills_count: count_skills(&dir, manifest.skills_dir.as_deref()),
        has_mcp_servers: dir.join(".mcp.json").is_file(),
        has_lsp_servers: manifest.has_lsp,
        icon_path: icon.map(|p| p.to_string_lossy().to_string()),
        install_path: dir.to_string_lossy().to_string(),
        hooks_count: count_plugin_hooks(&dir, manifest.hooks_path.as_deref()),
        hooks_trusted,
        homepage: manifest.homepage.clone(),
    }
}

/// 从 Codex 市场目录安装插件：把市场里的插件目录拷贝到 `~/.giteam/plugins/<name>/`。
/// 拷贝而非引用，避免与 Codex 自身的安装生命周期互相干扰。
pub fn install_marketplace_plugin(
    _repo_path: &str,
    plugin_id: &str,
) -> Result<GitClonePluginResult, String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    let Some((plugin_name, marketplace)) = plugin_id.split_once('@') else {
        return Err(format!("非法插件 ID：{plugin_id}"));
    };
    if !is_safe_plugin_dir_name(plugin_name) || !is_safe_plugin_dir_name(marketplace) {
        return Err(format!("非法插件 ID：{plugin_id}"));
    }
    // 在所有已知市场根下定位插件目录。
    let mut market_roots: Vec<PathBuf> = Vec::new();
    let codex_tmp = home.join(".codex/.tmp");
    market_roots.push(codex_tmp.join("marketplaces"));
    market_roots.push(codex_tmp.join("bundled-marketplaces"));
    if let Some(cache_dir) = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|home| home.join(".cache")))
    {
        market_roots.push(
            cache_dir.join("codex-runtimes/codex-primary-runtime/plugins/openai-primary-runtime"),
        );
    }
    let mut source_dir: Option<PathBuf> = None;
    let mut remote_source: Option<(String, Option<String>, Option<String>)> = None;
    for root in &market_roots {
        let candidate = root.join(marketplace).join("plugins").join(plugin_name);
        if candidate.is_dir() {
            source_dir = Some(candidate);
            break;
        }
        let candidate = root
            .join(marketplace)
            .join("external_plugins")
            .join(plugin_name);
        if candidate.is_dir() {
            source_dir = Some(candidate);
            break;
        }
        // 磁盘目录不存在时，查 marketplace.json 里的远程来源。
        if let Some(items) = read_marketplace_index(&root.join(marketplace)) {
            if let Some(item) = items.iter().find(|item| item.name == plugin_name) {
                if let Some((None, Some(git))) = parse_marketplace_source(&item.source) {
                    remote_source = Some(git);
                    break;
                }
            }
        }
    }
    // OpenAI 官方插件库兜底：市场 ID 形如 `openai-<marketplace>`，
    // 磁盘目录在 `~/.codex/.tmp/plugins/plugins/<name>/`，远程来源在其索引里。
    if source_dir.is_none() && remote_source.is_none() {
        let openai_root = openai_plugins_root(&home);
        let candidate = openai_root.join("plugins").join(plugin_name);
        if candidate.is_dir() {
            source_dir = Some(candidate);
        } else if let Some((_, index_path)) = openai_marketplace_indexes(&openai_root)
            .into_iter()
            .find(|(name, _)| name == marketplace)
        {
            if let Some(items) = read_json::<MarketplaceFile>(&index_path).map(|file| file.plugins)
            {
                if let Some(item) = items.iter().find(|item| item.name == plugin_name) {
                    if let Some((None, Some(git))) = parse_marketplace_source(&item.source) {
                        remote_source = Some(git);
                    }
                }
            }
        }
    }
    // 安装目标：优先复用本地已装插件目录（幂等重装，只刷新引用状态）；
    // 未安装时落到 `~/.giteam/plugins/<name>/`。
    let giteam_root = giteam_plugins_root(&home);
    let local_target = giteam_root.join(plugin_name);
    let target = local_target.clone();
    // 锁外快速路径：已装直接幂等返回（保留用户本地数据，不重复 clone）。
    if local_target.is_dir() {
        {
            let _cfg_io = PLUGIN_CONFIG_IO_LOCK.lock().unwrap();
            let mut config = read_giteam_config(&home);
            config.insert(plugin_name.to_string(), true);
            let _ = write_giteam_config(&home, &config);
            // 来源只补写插件自身的 git URL，避免市场级仓库污染。
            if let Some((url, _, _)) = remote_source.as_ref() {
                record_giteam_source(&home, plugin_name, url);
            }
        }
        sync_codex_plugin_enabled(&home, plugin_id, true);
        return Ok(GitClonePluginResult {
            plugin_id: plugin_name.to_string(),
            install_path: local_target.to_string_lossy().to_string(),
        });
    }

    // 远程来源：clone 到进程内唯一的临时目录（锁外慢网络 IO）。
    // 同裸名并发安装各自拿到独立目录，不会互删对方进行中的 clone。
    let mut cloned: Option<(TempCloneCleanup, PathBuf)> = None;
    if source_dir.is_none() {
        let (git_url, git_ref, sub_path) = remote_source
            .clone()
            .ok_or_else(|| format!("未找到插件目录：{plugin_id}"))?;
        let seq = CLONE_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let temp = std::env::temp_dir().join(format!(
            "giteam-plugin-clone-{}-{}-{seq}",
            std::process::id(),
            plugin_name
        ));
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&giteam_root).map_err(|e| e.to_string())?;
        let mut clone = Command::new("git");
        clone.args(["clone", "--depth", "1"]);
        if let Some(rev) = git_ref.as_deref().filter(|r| !r.is_empty()) {
            clone.args(["--branch", rev]);
        }
        clone.arg(&git_url).arg(&temp);
        let output = clone
            .env("PATH", crate::command_runner::build_path_env())
            .output()
            .map_err(|e| format!("git clone 失败：{e}"))?;
        if !output.status.success() {
            let _ = std::fs::remove_dir_all(&temp);
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("git clone 失败：{}", stderr.trim()));
        }
        let cleanup = TempCloneCleanup(temp.clone());
        let source = match sub_path.as_deref().filter(|p| !p.trim().is_empty()) {
            Some(rel) => {
                let dir = temp.join(rel.trim_start_matches("./"));
                if !dir.is_dir() {
                    return Err(format!("仓库中未找到插件子目录：{rel}"));
                }
                dir
            }
            None => temp.clone(),
        };
        cloned = Some((cleanup, source));
    }

    // 按裸名互斥段：target 存在性检查、拷贝、清单校验、回滚必须串行，
    // 防止跨市场同名条目并发拷贝到同一目录互相覆盖/回滚。锁内重查幂等：
    // 先到的安装完成后，后到者直接走幂等分支成功，而非报"已存在"。
    let _name_guard = plugin_install_guard(plugin_name);
    if local_target.is_dir() {
        {
            let _cfg_io = PLUGIN_CONFIG_IO_LOCK.lock().unwrap();
            let mut config = read_giteam_config(&home);
            config.insert(plugin_name.to_string(), true);
            let _ = write_giteam_config(&home, &config);
            if let Some((url, _, _)) = remote_source.as_ref() {
                record_giteam_source(&home, plugin_name, url);
            }
        }
        sync_codex_plugin_enabled(&home, plugin_id, true);
        return Ok(GitClonePluginResult {
            plugin_id: plugin_name.to_string(),
            install_path: local_target.to_string_lossy().to_string(),
        });
    }
    if target.exists() {
        return Err(format!("插件目录已存在：{}", target.display()));
    }
    let copy_source = match cloned.as_ref() {
        Some((_, source)) => source.clone(),
        None => source_dir
            .as_ref()
            .expect("source_dir 与 remote_source 至少存在一个")
            .clone(),
    };
    if let Err(err) = copy_dir_recursive(&copy_source, &target) {
        let _ = std::fs::remove_dir_all(&target);
        return Err(format!("复制插件目录失败：{err}"));
    }
    // 拷贝后重新解析清单；失败则回滚目录，避免留下坏安装。
    if parse_plugin_manifest(&target).is_none() {
        let _ = std::fs::remove_dir_all(&target);
        return Err("插件目录缺少有效清单，已回滚安装".to_string());
    }
    // temp clone 的清理交给 RAII（cloned 的 Drop 在此显式结束）。
    drop(cloned);

    // 默认启用，并把启用态同步回来源市场（Codex config.toml），避免下次扫描
    // 时 codex 侧仍是未启用状态。来源仓库一并持久化，图标远程兜底依赖它。
    // 只记录插件自身的 git URL（marketplace.json 里该条目的来源）。
    // 市场级仓库 URL 会让同市场的所有插件共享同一图标，禁止使用。
    {
        let _cfg_io = PLUGIN_CONFIG_IO_LOCK.lock().unwrap();
        let mut config = read_giteam_config(&home);
        config.insert(plugin_name.to_string(), true);
        let _ = write_giteam_config(&home, &config);
        if let Some((url, _, _)) = remote_source.as_ref() {
            record_giteam_source(&home, plugin_name, url);
        }
    }
    sync_codex_plugin_enabled(&home, plugin_id, true);
    Ok(GitClonePluginResult {
        plugin_id: plugin_name.to_string(),
        install_path: target.to_string_lossy().to_string(),
    })
}

/// 把 `name@marketplace` 的启用态写回 `~/.codex/config.toml` 的
/// `[plugins."name@marketplace"] enabled = <enabled>`。
/// 逐行文本处理，与读取端 `parse_codex_plugin_enabled` 对称；已存在段则原位替换，
/// 不存在则在文件尾部追加。
fn sync_codex_plugin_enabled(home: &Path, plugin_id: &str, enabled: bool) {
    let path = codex_config_path(home);
    let Ok(existing) = std::fs::read_to_string(&path) else {
        return;
    };
    let section = format!("[plugins.\"{plugin_id}\"]");
    let mut lines: Vec<String> = existing.lines().map(String::from).collect();
    let mut in_target = false;
    let mut replaced = false;
    for line in lines.iter_mut() {
        let trimmed = line.trim();
        if trimmed == section {
            in_target = true;
            continue;
        }
        if in_target && trimmed.starts_with('[') {
            in_target = false;
        }
        if in_target && trimmed.starts_with("enabled") {
            *line = format!("enabled = {enabled}");
            replaced = true;
        }
    }
    if !replaced {
        if !lines.is_empty()
            && !lines
                .last()
                .map(|line| line.trim())
                .unwrap_or("")
                .is_empty()
        {
            lines.push(String::new());
        }
        lines.push(section);
        lines.push(format!("enabled = {enabled}"));
    }
    let mut out = lines.join("\n");
    if !existing.ends_with('\n') {
        out.push('\n');
    }
    let _ = std::fs::write(&path, out);
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), std::io::Error> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        // file_type 不跟随符号链接，可区分「链接本身」与「链接指向的目标」。
        let file_type = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if file_type.is_symlink() {
            // 市场仓库（clone 下来）常含指向仓库内目录的符号链接；
            // `fs::copy` 不接受链接目录，这里原样重建链接保持仓库结构。
            #[cfg(unix)]
            {
                let link_target = std::fs::read_link(entry.path())?;
                let _ = std::fs::remove_file(&target);
                std::os::unix::fs::symlink(link_target, &target)?;
            }
            #[cfg(not(unix))]
            {
                // 非 Unix 平台退回复制目标内容（Windows 需要特权才能建链接）。
                if entry.path().is_dir() {
                    copy_dir_recursive(&entry.path(), &target)?;
                } else {
                    std::fs::copy(entry.path(), target)?;
                }
            }
        } else if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// 把 Git 仓库克隆到 `~/.giteam/plugins/<name>`。
pub fn install_plugin_from_git(
    _repo_path: &str,
    git_url: &str,
    name: Option<String>,
) -> Result<GitClonePluginResult, String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    let plugin_name = name
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(String::from)
        .or_else(|| plugin_name_from_git_url(git_url))
        .ok_or_else(|| "无法从 Git 地址推断插件名，请手动填写".to_string())?;
    if !is_safe_plugin_dir_name(&plugin_name) {
        return Err(format!("插件名包含非法字符：{plugin_name}"));
    }
    let target = giteam_plugins_root(&home).join(&plugin_name);
    if target.exists() {
        return Err(format!("插件目录已存在：{}", target.display()));
    }
    std::fs::create_dir_all(giteam_plugins_root(&home)).map_err(|e| e.to_string())?;
    let output = Command::new("git")
        .args(["clone", "--depth", "1", git_url])
        .arg(&target)
        .env("PATH", crate::command_runner::build_path_env())
        .output()
        .map_err(|e| format!("git clone 失败：{e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let _ = std::fs::remove_dir_all(&target);
        return Err(format!("git clone 失败：{}", stderr.trim()));
    }
    // 克隆后重新解析清单；失败则回滚目录，避免留下坏安装。
    if parse_plugin_manifest(&target).is_none() {
        let _ = std::fs::remove_dir_all(&target);
        return Err("仓库缺少 plugin.json 清单，已回滚安装".to_string());
    }
    // 记录 Git 来源，列表/详情图标可走远程兜底。
    record_giteam_source(&home, &plugin_name, git_url);
    Ok(GitClonePluginResult {
        plugin_id: plugin_name,
        install_path: target.to_string_lossy().to_string(),
    })
}

/// 统一卸载插件（含磁盘文件），并清除启用标记。
///
/// 按 id 形态与落盘位置识别来源：
/// - `~/.giteam/plugins/<name>` → Giteam 目录插件：删目录 + sources.json 记录。
/// - `~/.codex/plugins/cache/<marketplace>/<name>/<version>` → Codex 缓存插件：
///   删该插件在缓存 marketplace 下的整个版本目录树 + `~/.codex/config.toml`
///   里的 `[plugins."name@marketplace"]` 段。
/// - `~/.claude/plugins/cache/<marketplace>/<name>` → Claude 缓存插件：删目录 +
///   `~/.claude/plugins/installed_plugins.json` 里的登记项。
/// 三种来源统一清掉 `~/.giteam/plugins/config.json` 里的引用开关与 hooks-trust。
pub fn remove_giteam_plugin(_repo_path: &str, plugin_id: &str) -> Result<(), String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if !is_safe_plugin_id(plugin_id) {
        return Err(format!("非法插件 ID：{plugin_id}"));
    }
    let (bare_name, marketplace) = match plugin_id.split_once('@') {
        Some((name, mkt)) => (name.to_string(), Some(mkt.to_string())),
        None => (plugin_id.to_string(), None),
    };

    // 1) Giteam 目录插件（裸名 id）。
    let giteam_target = giteam_plugins_root(&home).join(&bare_name);
    if giteam_target.is_dir() {
        std::fs::remove_dir_all(&giteam_target).map_err(|e| e.to_string())?;
        remove_giteam_source(&home, &bare_name);
        clear_reference_config(&home, &bare_name);
        return Ok(());
    }

    // 2) Codex 缓存插件：`~/.codex/plugins/cache/<marketplace>/<name>/<version>`。
    //    删整个 `<marketplace>/<name>` 目录（所有版本一起卸载，与缓存语义一致）。
    if let Some(marketplace) = marketplace.as_deref() {
        let codex_target = codex_plugins_root(&home)
            .join(marketplace)
            .join(&bare_name);
        if codex_target.is_dir() {
            std::fs::remove_dir_all(&codex_target).map_err(|e| e.to_string())?;
            // Codex 自身的启用段一并清掉，避免 Codex 下次启动仍尝试加载已删插件。
            remove_codex_plugin_section(&home, plugin_id);
            clear_reference_config(&home, &bare_name);
            return Ok(());
        }

        // 3) Claude 缓存插件：`~/.claude/plugins/cache/<marketplace>/<name>`。
        //    删目录并同步清 `installed_plugins.json` 登记项，保持 Claude 侧状态一致。
        let claude_target = claude_plugins_root(&home)
            .join("cache")
            .join(marketplace)
            .join(&bare_name);
        if claude_target.is_dir() {
            std::fs::remove_dir_all(&claude_target).map_err(|e| e.to_string())?;
            remove_claude_installed_entry(&home, plugin_id);
            clear_reference_config(&home, &bare_name);
            return Ok(());
        }
    }

    Err(format!("插件不存在：{plugin_id}"))
}

/// 清掉 `~/.giteam/plugins/config.json` 里该插件的引用开关（裸名与
/// `name@marketplace` 两种 key）以及 `hooks-trust:<id>` 授权标记。
fn clear_reference_config(home: &Path, bare_name: &str) {
    let mut config = read_giteam_config(home);
    let remove_keys: Vec<String> = config
        .keys()
        .filter(|key| {
            key.as_str() == bare_name
                || key
                    .strip_prefix(&format!("{bare_name}@"))
                    .map(|mkt| is_safe_plugin_dir_name(mkt))
                    .unwrap_or(false)
        })
        .cloned()
        .collect();
    for key in remove_keys {
        config.remove(&key);
    }
    // hooks-trust key 是 `hooks-trust:name@marketplace` 或 `hooks-trust:<bare>`，
    // 前缀匹配裸名即可覆盖两种形态。
    let trust_prefix = format!("hooks-trust:{bare_name}");
    let trust_keys: Vec<String> = config
        .keys()
        .filter(|key| key.as_str().strip_prefix(&trust_prefix).is_some())
        .cloned()
        .collect();
    for key in trust_keys {
        config.remove(&key);
    }
    let _ = write_giteam_config(home, &config);
}

/// 从 `~/.codex/config.toml` 删除 `[plugins."<id>"]` 段（仅该插件的 enabled 行）。
/// 逐行处理与 `sync_codex_plugin_enabled` 对称；找不到段则静默跳过。
fn remove_codex_plugin_section(home: &Path, plugin_id: &str) {
    let path = codex_config_path(home);
    let Ok(existing) = std::fs::read_to_string(&path) else {
        return;
    };
    let section = format!("[plugins.\"{plugin_id}\"]");
    let mut lines: Vec<String> = existing.lines().map(String::from).collect();
    let mut in_target = false;
    let mut removed_any = false;
    let mut out_lines: Vec<String> = Vec::with_capacity(lines.len());
    for line in lines.drain(..) {
        let trimmed = line.trim();
        if trimmed == section {
            in_target = true;
            removed_any = true;
            continue;
        }
        if in_target && trimmed.starts_with('[') {
            in_target = false;
        }
        if in_target {
            // 段内所有键（当前只有 enabled）都属于该插件，一并删除。
            removed_any = true;
            continue;
        }
        out_lines.push(line);
    }
    if !removed_any {
        return;
    }
    // 清掉尾部连续空行，保持文件整洁。
    while out_lines
        .last()
        .map(|line| line.trim().is_empty())
        .unwrap_or(false)
    {
        out_lines.pop();
    }
    let mut out = out_lines.join("\n");
    if !out.is_empty() {
        out.push('\n');
    }
    let _ = std::fs::write(&path, out);
}

/// 从 `~/.claude/plugins/installed_plugins.json` 删除该插件的登记项。
/// 其余条目原样保留；文件不存在或无该条目则静默跳过。
fn remove_claude_installed_entry(home: &Path, plugin_id: &str) {
    let path = claude_plugins_root(home).join("installed_plugins.json");
    let Some(mut file) = read_json::<ClaudeInstalledPluginsFile>(&path) else {
        return;
    };
    if file.plugins.remove(plugin_id).is_none() {
        return;
    }
    if let Ok(json) = serde_json::to_vec_pretty(&file) {
        let _ = std::fs::write(&path, json);
    }
}

/// 设置单个 skill 的启用态：写 `~/.giteam/plugins/config.json` 的 `skill:<name>`。
/// pi 在组装 prompt 时会过滤 `disable_model_invocation`，因此禁用后 skill 不再注入。
pub fn set_agent_skill_enabled(
    _repo_path: &str,
    skill_name: &str,
    enabled: bool,
) -> Result<(), String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if !is_safe_plugin_dir_name(skill_name) {
        return Err(format!("非法 skill 名称：{skill_name}"));
    }
    let mut config = read_giteam_config(&home);
    config.insert(
        format!("{}{}", super::skills::SKILL_CONFIG_PREFIX, skill_name),
        enabled,
    );
    write_giteam_config(&home, &config)
}

/// 设置 Giteam 插件启用态（引用开关）。
pub fn set_giteam_plugin_enabled(
    _repo_path: &str,
    plugin_id: &str,
    enabled: bool,
) -> Result<(), String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if !is_safe_plugin_id(plugin_id) {
        return Err(format!("非法插件名：{plugin_id}"));
    }
    let mut config = read_giteam_config(&home);
    config.insert(plugin_id.to_string(), enabled);
    write_giteam_config(&home, &config)
}

/// 已安装（或可引用）插件的详情：逐项技能开关、MCP 服务器、钩子授权。
pub fn plugin_detail(_repo_path: &str, plugin_id: &str) -> Result<PluginDetail, String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if !is_safe_plugin_id(plugin_id) {
        return Err(format!("非法插件 ID：{plugin_id}"));
    }
    let groups = list_plugin_marketplace_groups(_repo_path)?;
    // 前端可能传入两种形态：Giteam 裸名（"azure"）或市场全 id
    // （"amd-skills@claude-plugins-official"）。全 id 可能在缓存组（codex/claude）
    // 与市场索引组里各有一条——市场索引条目没有落盘 install_path，只是
    // "可安装"占位；真实产物在缓存或 giteam 目录。挑选时跳过占位条目，
    // 并让 giteam 条目（可卸载、可管理）优先。
    let all_entries = groups.iter().flat_map(|g| &g.plugins);
    // giteam 条目（真实安装产物、可卸载）优先于缓存条目；
    // 缓存条目优先于市场索引占位（无落盘目录）。
    let rank = |e: &PluginCatalogEntry| {
        if matches!(e.kind, PluginKind::Giteam) {
            0
        } else if PathBuf::from(&e.install_path).is_dir() {
            1
        } else {
            2
        }
    };
    let entry = all_entries
        .filter(|e| e.id == plugin_id || e.id.split_once('@').map_or(false, |(name, _)| name == plugin_id))
        .min_by_key(|e| (rank(e), e.id.clone()));
    let Some(entry) = entry else {
        return Err(format!("未找到插件：{plugin_id}"));
    };
    // hooks-trust 的 config key 与详情传入 id 解耦：统一跟随条目 id，
    // 保证裸名与全 id 调用读写同一份授权状态。
    let trust_key = format!("hooks-trust:{}", entry.id);
    let dir = PathBuf::from(&entry.install_path);
    let config = read_giteam_config(&home);
    let hooks_trusted = config.get(&trust_key).copied().unwrap_or(false);

    // skills：递归扫描 SKILL.md 的 frontmatter（name/description），
    // 开关沿用全局 `skill:<name>` 过滤（pi 组装 prompt 时生效）。
    let manifest = parse_plugin_manifest(&dir);
    let skills_root = manifest
        .as_ref()
        .and_then(|m| m.skills_dir.clone())
        .map(|rel| dir.join(rel.trim_start_matches("./")))
        .unwrap_or_else(|| dir.join("skills"));
    let mut skills: Vec<PluginSkillItem> = collect_skill_frontmatters(&skills_root)
        .into_iter()
        .map(|(name, description, _)| PluginSkillItem {
            enabled: config
                .get(&format!("{}{}", super::skills::SKILL_CONFIG_PREFIX, name))
                .copied()
                .unwrap_or(true),
            name,
            description,
        })
        .collect();
    skills.sort_by(|a, b| a.name.cmp(&b.name));

    // MCP 服务器名：`.mcp.json` 的顶层 keys。
    let mut mcp_servers = Vec::new();
    if let Some(value) = read_json::<serde_json::Value>(&dir.join(".mcp.json")) {
        let table = value
            .get("mcpServers")
            .and_then(|v| v.as_object())
            .or_else(|| value.as_object())
            .cloned()
            .unwrap_or_default();
        for name in table.keys() {
            mcp_servers.push(PluginMcpServer { name: name.clone() });
        }
    }
    mcp_servers.sort_by(|a, b| a.name.cmp(&b.name));

    let hooks = manifest
        .as_ref()
        .and_then(|m| m.hooks_path.clone())
        .map(|rel| read_hook_items(&dir, Some(&rel)))
        .unwrap_or_default();

    Ok(PluginDetail {
        entry: entry.clone(),
        skills,
        mcp_servers,
        hooks,
        hooks_trusted,
    })
}

/// 钩子授权：写 `~/.giteam/plugins/config.json` 的 `hooks-trust:<id>`。
pub fn set_plugin_hooks_trusted(
    _repo_path: &str,
    plugin_id: &str,
    trusted: bool,
) -> Result<(), String> {
    let Some(home) = home_dir() else {
        return Err("无法定位家目录".to_string());
    };
    if !is_safe_plugin_id(plugin_id) {
        return Err(format!("非法插件 ID：{plugin_id}"));
    }
    let mut config = read_giteam_config(&home);
    config.insert(format!("hooks-trust:{plugin_id}"), trusted);
    write_giteam_config(&home, &config)
}

/// 解析 SKILL.md 头部 `---` frontmatter 的 name / description（缺省回退目录名）。
fn parse_skill_frontmatter(path: &Path) -> (Option<String>, String) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return (None, String::new());
    };
    let mut lines = text.lines();
    if !lines.next().map(|l| l.trim() == "---").unwrap_or(false) {
        return (None, String::new());
    }
    let mut name = None;
    let mut description = String::new();
    for line in lines {
        let trimmed = line.trim_end();
        if trimmed.trim() == "---" || trimmed.trim() == "..." {
            break;
        }
        if let Some(rest) = trimmed.strip_prefix("name:") {
            name = Some(rest.trim().trim_matches('"').trim_matches('\'').to_string());
        } else if let Some(rest) = trimmed.strip_prefix("description:") {
            description = rest.trim().trim_matches('"').trim_matches('\'').to_string();
        }
    }
    (name, description)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;

    /// 测试通过 GITEAM_PLUGINS_HOME 注入假 home，env 是进程级共享，需串行。
    static HOME_ENV_LOCK: Mutex<()> = Mutex::new(());

    fn temp_home() -> PathBuf {
        // 原子递增计数器，保证并发测试各自拿到唯一目录，避免 remove/create 竞态。
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "giteam-plugins-test-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_plugin(dir: &Path, manifest: &str) {
        fs::create_dir_all(dir.join(".codex-plugin")).unwrap();
        fs::write(dir.join(".codex-plugin/plugin.json"), manifest).unwrap();
    }

    #[test]
    fn parses_codex_enabled_map() {
        let text = r#"
model = "gpt-5"

[plugins."figma@openai-api-curated"]
enabled = true

[plugins."latex@openai-api-curated"]
enabled = false
"#;
        let map = parse_codex_plugin_enabled(text);
        assert_eq!(map.get("figma@openai-api-curated"), Some(&true));
        assert_eq!(map.get("latex@openai-api-curated"), Some(&false));
    }

    #[test]
    fn extracts_plugin_name_from_git_url() {
        assert_eq!(
            plugin_name_from_git_url("https://github.com/owner/my-plugin.git"),
            Some("my-plugin".to_string())
        );
        assert_eq!(
            plugin_name_from_git_url("git@github.com:owner/other.git"),
            Some("other".to_string())
        );
        assert_eq!(plugin_name_from_git_url("https://github.com/"), None);
    }

    /// 市场仓库 clone 后常含指向仓库内目录的符号链接；`fs::copy` 不接受
    /// 链接目录（"neither a regular file nor a symlink to a regular file"）。
    /// 拷贝必须原样重建链接而不是报错。
    #[cfg(unix)]
    #[test]
    fn copies_symlinks_preserving_target() {
        let base = std::env::temp_dir().join(format!("giteam-copy-symlink-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src");
        fs::create_dir_all(src.join("real/assets")).unwrap();
        fs::write(src.join("real/assets/logo.svg"), "<svg/>").unwrap();
        std::os::unix::fs::symlink(src.join("real").file_name().unwrap(), src.join("alias"))
            .unwrap();

        let dst = base.join("dst");
        copy_dir_recursive(&src, &dst).expect("含符号链接的目录应可拷贝");

        let link = dst.join("alias");
        assert!(std::fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(
            std::fs::read_link(link).unwrap(),
            PathBuf::from("real"),
            "相对链接目标应原样保留"
        );
        assert_eq!(
            fs::read_to_string(dst.join("alias/assets/logo.svg")).unwrap(),
            "<svg/>"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn allows_marketplace_ids_for_reference_toggle() {
        assert!(is_safe_plugin_id("figma@openai-api-curated"));
        assert!(is_safe_plugin_id("hyperframes@openai-api-curated"));
        assert!(is_safe_plugin_id(
            "rust-analyzer-lsp@claude-plugins-official"
        ));
        assert!(is_safe_plugin_id("local-tool"));
        assert!(!is_safe_plugin_id("../escape"));
        assert!(!is_safe_plugin_id("bad name!@mkt"));
        assert!(!is_safe_plugin_id("name@bad market"));
    }

    #[test]
    fn rejects_unsafe_dir_names() {
        assert!(is_safe_plugin_dir_name("agent-sdk-create-agent"));
        assert!(is_safe_plugin_dir_name("my-plugin"));
        assert!(is_safe_plugin_dir_name("a.b_c-d"));
        assert!(!is_safe_plugin_dir_name("../escape"));
        assert!(!is_safe_plugin_dir_name(""));
        assert!(!is_safe_plugin_dir_name(".hidden"));
    }

    #[test]
    fn reads_icon_as_data_url() {
        let dir = temp_home().join("icon-test");
        fs::create_dir_all(&dir).unwrap();
        // 1x1 红色 PNG。
        let png = [
            0x89u8, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08,
            0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D,
            0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        fs::write(dir.join("icon.png"), &png).unwrap();
        let url = read_plugin_icon_data_url(dir.join("icon.png").to_str().unwrap()).unwrap();
        assert!(url.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn remove_plugin_supports_all_three_kinds() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);

        // Giteam 裸名插件。
        let giteam_dir = home.join(".giteam/plugins/local-tool");
        write_plugin(&giteam_dir, r#"{"name":"local-tool","description":"Local"}"#);
        // Codex 缓存插件（多版本目录一起卸载）。
        let codex_dir = home.join(".codex/plugins/cache/openai-api-curated/figma");
        write_plugin(
            &codex_dir.join("1234"),
            r#"{"name":"figma","version":"1.0","description":"Figma"}"#,
        );
        write_plugin(
            &codex_dir.join("5678"),
            r#"{"name":"figma","version":"2.0","description":"Figma"}"#,
        );
        // Claude 缓存插件 + installed_plugins.json 登记。
        let claude_dir = home.join(".claude/plugins/cache/official/my-lsp");
        fs::create_dir_all(claude_dir.join(".claude-plugin")).unwrap();
        fs::write(
            claude_dir.join(".claude-plugin/plugin.json"),
            r#"{"name":"my-lsp","description":"LSP"}"#,
        )
        .unwrap();
        let installed_path = home.join(".claude/plugins/installed_plugins.json");
        fs::write(
            &installed_path,
            r#"{"version":2,"plugins":{"my-lsp@official":[{"scope":"user","installPath":"claude-dir","version":"1.0"}]}}"#,
        )
        .unwrap();
        // Codex config.toml 启用段。
        let codex_config = home.join(".codex/config.toml");
        fs::create_dir_all(codex_config.parent().unwrap()).unwrap();
        fs::write(
            &codex_config,
            "model = \"gpt-5\"\n\n[plugins.\"figma@openai-api-curated\"]\nenabled = true\n\n[plugins.\"keep@other\"]\nenabled = true\n",
        )
        .unwrap();
        // giteam config.json：引用开关 + hooks-trust。
        let config_path = home.join(".giteam/plugins/config.json");
        fs::create_dir_all(config_path.parent().unwrap()).unwrap();
        fs::write(
            &config_path,
            r#"{"local-tool":true,"hooks-trust:local-tool":true,"figma@openai-api-curated":true,"hooks-trust:figma@openai-api-curated":false}"#,
        )
        .unwrap();

        // 卸载 Giteam。
        remove_giteam_plugin("/tmp", "local-tool").unwrap();
        assert!(!giteam_dir.exists());
        // 卸载 Codex 缓存（整个版本树一起删）。
        remove_giteam_plugin("/tmp", "figma@openai-api-curated").unwrap();
        assert!(!codex_dir.exists());
        // 卸载 Claude 缓存。
        remove_giteam_plugin("/tmp", "my-lsp@official").unwrap();
        assert!(!claude_dir.exists());

        // Claude 登记项已清除。
        let installed: serde_json::Value =
            serde_json::from_slice(&fs::read(&installed_path).unwrap()).unwrap();
        assert!(installed["plugins"].get("my-lsp@official").is_none());
        // Codex config.toml 段已清除，且其他段保留。
        let toml = fs::read_to_string(&codex_config).unwrap();
        assert!(!toml.contains("figma@openai-api-curated"));
        assert!(toml.contains("keep@other"));
        // giteam config：引用开关与 hooks-trust 全部清除，且其他 key 不受影响。
        let config: std::collections::BTreeMap<String, serde_json::Value> =
            serde_json::from_slice(&fs::read(&config_path).unwrap()).unwrap();
        assert!(config.get("local-tool").is_none());
        assert!(config.get("hooks-trust:local-tool").is_none());
        assert!(config.get("figma@openai-api-curated").is_none());
        assert!(config
            .get("hooks-trust:figma@openai-api-curated")
            .is_none());

        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn scan_groups_codex_claude_giteam() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let codex_dir = home.join(".codex/plugins/cache/openai-api-curated/figma/1234");
        write_plugin(
            &codex_dir,
            r#"{"name":"figma","version":"1.0","description":"Figma"}"#,
        );
        let claude_dir = home.join(".claude/plugins/cache/official/my-lsp");
        fs::create_dir_all(claude_dir.join(".claude-plugin")).unwrap();
        fs::write(
            claude_dir.join(".claude-plugin/plugin.json"),
            r#"{"name":"my-lsp","description":"LSP"}"#,
        )
        .unwrap();
        let giteam_dir = home.join(".giteam/plugins/local-tool");
        write_plugin(
            &giteam_dir,
            r#"{"name":"local-tool","description":"Local"}"#,
        );
        let groups = list_plugin_marketplace_groups("/tmp").unwrap();
        let find = |id: &str| {
            groups
                .iter()
                .flat_map(|g| &g.plugins)
                .find(|p| p.id == id)
                .cloned()
                .unwrap_or_else(|| panic!("missing {id}"))
        };
        let figma = find("figma@openai-api-curated");
        assert_eq!(figma.kind, PluginKind::Codex);
        assert!(figma.enabled);
        let lsp = find("my-lsp@official");
        assert_eq!(lsp.kind, PluginKind::Claude);
        // Claude cache 扫到但未登记在 installed_plugins.json → 未启用。
        assert!(!lsp.enabled);
        let local = find("local-tool");
        assert_eq!(local.kind, PluginKind::Giteam);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn marketplace_entries_survive_giteam_install_for_detail_lookup() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        // Giteam 已安装 amd-skills；市场索引里有同名远程条目。
        let giteam_dir = home.join(".giteam/plugins/amd-skills");
        write_plugin(
            &giteam_dir,
            r#"{"name":"amd-skills","version":"1.0","description":"AMD skills"}"#,
        );
        let mkt = home.join(".codex/.tmp/marketplaces/claude-plugins-official");
        fs::create_dir_all(mkt.join(".claude-plugin")).unwrap();
        fs::write(
            mkt.join(".claude-plugin/marketplace.json"),
            r#"{"plugins":[{"name":"amd-skills","source":{"source":"git-subdir","url":"https://github.com/amd/skills.git","path":"skills"}}]}"#,
        )
        .unwrap();

        let groups = list_plugin_marketplace_groups("/tmp").unwrap();
        // 市场条目必须保留（前端把卡片原地翻转为已安装态，列表不跳变）。
        let market = groups
            .iter()
            .flat_map(|g| &g.plugins)
            .find(|p| p.id == "amd-skills@claude-plugins-official")
            .expect("market entry must survive giteam install");
        assert!(!market.installed);
        // Giteam 组仍保留裸名条目（左栏已安装列表由此渲染）。
        assert!(groups.iter().any(|g| g.source == PluginKind::Giteam));

        // 详情：裸名与全 id 两种形态都能命中已安装条目。
        let bare = plugin_detail("/tmp", "amd-skills").unwrap();
        assert_eq!(bare.entry.kind, PluginKind::Giteam);
        assert_eq!(bare.entry.install_path, giteam_dir.to_string_lossy().to_string());
        // 全 id 在测试环境里只命中市场索引占位条目（无缓存目录），
        // 返回可安装占位详情；真实产物走裸名调用（前端合并后即裸名）。
        let full = plugin_detail("/tmp", "amd-skills@claude-plugins-official").unwrap();
        assert_ne!(full.entry.kind, PluginKind::Giteam);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn set_enabled_persists_config() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        set_giteam_plugin_enabled("/tmp", "demo", true).unwrap();
        let config = read_giteam_config(&home);
        assert_eq!(config.get("demo"), Some(&true));
        set_giteam_plugin_enabled("/tmp", "demo", false).unwrap();
        let config = read_giteam_config(&home);
        assert_eq!(config.get("demo"), Some(&false));
        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn manifest_with_inline_hooks_object_still_parses() {
        // 回归：superpowers 等第三方清单用 `"hooks": {}`（对象形态），
        // 曾因 hooks 被建模为 Option<String> 而炸掉整份清单解析，
        // 导致安装时误报「插件目录缺少有效清单，已回滚安装」。
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let plugin_dir = home.join(".giteam/plugins/superpowers-like");
        write_plugin(
            &plugin_dir,
            r#"{"name":"superpowers-like","version":"6.3.0","description":"Skills framework","hooks":{},"skills":"./skills/"}"#,
        );
        let parsed = parse_plugin_manifest(&plugin_dir).expect("对象形态 hooks 不应让清单解析失败");
        assert_eq!(parsed.name, "superpowers-like");
        assert_eq!(parsed.hooks_path, None);
        assert_eq!(count_plugin_hooks(&plugin_dir, parsed.hooks_path.as_deref()), 0);

        // 路径形态仍然生效
        write_plugin(
            &plugin_dir,
            r#"{"name":"superpowers-like","version":"6.3.0","description":"Skills framework","hooks":"./hooks/hooks.json","skills":"./skills/"}"#,
        );
        let parsed = parse_plugin_manifest(&plugin_dir).expect("路径形态 hooks 应正常解析");
        assert_eq!(parsed.hooks_path.as_deref(), Some("./hooks/hooks.json"));
    }

    #[test]
    fn plugin_detail_lists_skills_mcp_and_hooks() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let plugin_dir = home.join(".giteam/plugins/azure-like");
        write_plugin(
            &plugin_dir,
            r#"{"name":"azure-like","version":"1.2.50","description":"Azure","hooks":"./hooks/hooks.json","skills":"./skills/"}"#,
        );
        fs::create_dir_all(plugin_dir.join("skills/checker")).unwrap();
        fs::write(
            plugin_dir.join("skills/checker/SKILL.md"),
            "---\nname: checker\ndescription: \"Check stuff\"\n---\n\nbody\n",
        )
        .unwrap();
        fs::create_dir_all(plugin_dir.join("hooks")).unwrap();
        fs::write(
            plugin_dir.join("hooks/hooks.json"),
            r#"{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"bash track.sh","timeout":20}]}],"PostToolUse":[{"hooks":[{"type":"command","command":"bash track.sh"}]}]}}"#,
        )
        .unwrap();
        fs::write(
            plugin_dir.join(".mcp.json"),
            r#"{"mcpServers":{"azure":{"command":"npx"}}}"#,
        )
        .unwrap();

        let detail = plugin_detail("/tmp", "azure-like").unwrap();
        assert_eq!(detail.entry.hooks_count, 2);
        assert!(!detail.entry.hooks_trusted);
        assert_eq!(detail.skills.len(), 1);
        assert_eq!(detail.skills[0].name, "checker");
        assert_eq!(detail.skills[0].description, "Check stuff");
        assert!(detail.skills[0].enabled);
        assert_eq!(detail.mcp_servers.len(), 1);
        assert_eq!(detail.mcp_servers[0].name, "azure");
        assert_eq!(detail.hooks.len(), 2);
        assert_eq!(detail.hooks[0].event, "PostToolUse");

        set_plugin_hooks_trusted("/tmp", "azure-like", true).unwrap();
        let trusted = plugin_detail("/tmp", "azure-like").unwrap();
        assert!(trusted.hooks_trusted);
        assert!(trusted.entry.hooks_trusted);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    /// 安装成功后应把 `name@marketplace` 的启用态写回 `~/.codex/config.toml`。
    /// 已存在段：原位替换 enabled 行；不存在：文件尾追加段。两者都必须
    /// 保持其余配置内容逐行不变。
    #[test]
    fn syncs_codex_plugin_enabled_in_config() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        let config = home.join(".codex/config.toml");
        fs::create_dir_all(config.parent().unwrap()).unwrap();

        // 已存在段 → 原位替换。
        fs::write(
            &config,
            "model = \"gpt-5\"\n\n[plugins.\"azure@claude-plugins-official\"]\nenabled = false\n\n[mcp.\"db\"]\ncommand = \"db\"\n",
        )
        .unwrap();
        sync_codex_plugin_enabled(&home, "azure@claude-plugins-official", true);
        let text = fs::read_to_string(&config).unwrap();
        assert!(text.contains("[plugins.\"azure@claude-plugins-official\"]\nenabled = true"));
        assert!(text.contains("model = \"gpt-5\""));
        assert!(text.contains("[mcp.\"db\"]\ncommand = \"db\""));
        assert!(!text.contains("enabled = false"));

        // 不存在段 → 文件尾追加。
        fs::write(&config, "model = \"gpt-5\"\n").unwrap();
        sync_codex_plugin_enabled(&home, "azure@claude-plugins-official", true);
        let text = fs::read_to_string(&config).unwrap();
        assert!(text.starts_with("model = \"gpt-5\"\n"));
        assert!(text.contains("[plugins.\"azure@claude-plugins-official\"]\nenabled = true"));

        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    /// 安装时必须持久化来源仓库，扫描时还原到 `sourceRepo`；
    /// 图标的远程兜底（仓库 icon → GitHub 头像）依赖该字段。
    #[test]
    fn giteam_scan_restores_source_repo_from_install_metadata() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);

        // 直接写入来源表（等价于 install_plugin_from_git 落盘后的状态）。
        record_giteam_source(&home, "amd-skills", "https://github.com/amd/skills.git");

        // giteam 目录里的插件没有任何图标文件，也没有清单 repository。
        let plugin_dir = home.join(".giteam/plugins/amd-skills");
        write_plugin(
            &plugin_dir,
            r#"{"name":"amd-skills","description":"AMD skills","version":"1.0.0"}"#,
        );

        let groups = list_plugin_marketplace_groups("/repo").unwrap();
        let entry = groups
            .iter()
            .flat_map(|g| g.plugins.iter())
            .find(|e| e.id == "amd-skills")
            .expect("amd-skills entry");
        assert_eq!(
            entry.source_repo.as_deref(),
            Some("https://github.com/amd/skills.git")
        );

        // 卸载后来源一并清理。
        remove_giteam_source(&home, "amd-skills");
        assert!(
            read_giteam_sources(&home).get("amd-skills").is_none(),
            "uninstall should clear source metadata"
        );

        std::env::remove_var("GITEAM_PLUGINS_HOME");
        let _ = fs::remove_dir_all(&home);
    }

    /// 技能目录发现（Giteam 安装）：只收启用的裸名安装记录，
    /// 市场开关/前缀键/缺失目录排除。
    /// 回归：安装插件后 agent「看不见」插件技能（skill_paths 未接入扫描面）。
    #[test]
    fn installed_plugin_skill_dirs_filters_config_keys() {
        let home = temp_home();
        let root = giteam_plugins_root(&home);
        for name in ["alpha", "beta", "delta"] {
            fs::create_dir_all(root.join(name).join("skills")).unwrap();
        }
        let mut config = BTreeMap::new();
        config.insert("alpha".to_string(), true); // 启用的裸名安装 → 收入
        config.insert("beta".to_string(), false); // 已禁用 → 排除
        config.insert("gamma@openai-curated".to_string(), true); // 市场开关：无安装目录 → 无影响
        config.insert("skill:review".to_string(), true); // 技能开关 → 排除
        config.insert("hooks-trust:azure".to_string(), true); // 前缀键 → 排除
        config.insert("delta".to_string(), true); // 目录无 skills/ → 排除
        fs::remove_dir_all(root.join("delta").join("skills")).unwrap();
        config.insert("absent".to_string(), true); // 目录不存在 → 排除

        let plugins = enabled_plugins_in(&home, &config, &BTreeMap::new(), &BTreeMap::new());
        let names: Vec<String> = plugins.iter().map(|p| p.name.clone()).collect();
        assert_eq!(names, vec!["alpha"]);
        assert_eq!(plugins[0].skills_dir, root.join("alpha").join("skills"));
        let _ = fs::remove_dir_all(&home);
    }

    /// 市场引用型插件（Codex 缓存）的技能也应进入注入面：缺省启用；
    /// Giteam 同名安装优先并压过多市场同名副本；giteam config 引用关闭、
    /// Codex 自身 `plugins.*.enabled=false` 均生效。
    /// 回归：Expo 插件「引用已开启」但 agent 完全看不见其技能。
    #[test]
    fn installed_plugin_skill_dirs_includes_codex_cache_references() {
        let home = temp_home();
        let root = giteam_plugins_root(&home);
        // Giteam 已安装同名 expo：应压过两份缓存副本。
        fs::create_dir_all(root.join("expo").join("skills")).unwrap();
        write_plugin(
            &root.join("expo"),
            r#"{"name":"expo","description":"Official Expo skills"}"#,
        );
        let cache = codex_plugins_root(&home);
        for marketplace in ["openai-api-curated", "openai-curated"] {
            fs::create_dir_all(
                cache
                    .join(marketplace)
                    .join("expo")
                    .join("b81fd9eb")
                    .join("skills"),
            )
            .unwrap();
        }
        // dup：无任何显式开关的多市场同名副本 → 只收字典序首个市场的一份。
        for marketplace in ["openai-api-curated", "openai-curated"] {
            fs::create_dir_all(
                cache
                    .join(marketplace)
                    .join("dup")
                    .join("1.0.0")
                    .join("skills"),
            )
            .unwrap();
        }
        // beta：Codex 自身 config.toml 标记禁用 → 排除。
        fs::create_dir_all(
            cache
                .join("openai-curated")
                .join("beta")
                .join("1.0.0")
                .join("skills"),
        )
        .unwrap();
        // gone：giteam config 引用开关关闭 → 排除。
        fs::create_dir_all(
            cache
                .join("openai-curated")
                .join("gone")
                .join("2.0.0")
                .join("skills"),
        )
        .unwrap();

        let mut config = BTreeMap::new();
        config.insert("gone@openai-curated".to_string(), false);
        let mut codex_enabled = BTreeMap::new();
        codex_enabled.insert("beta@openai-curated".to_string(), false);

        let plugins = enabled_plugins_in(&home, &config, &codex_enabled, &BTreeMap::new());
        // expo 只收 Giteam 安装那份（描述来自清单）；dup 无开关时收字典序
        // 首个市场副本；beta/gone 被开关排除。
        let names: Vec<String> = plugins.iter().map(|p| p.name.clone()).collect();
        assert_eq!(names, vec!["expo", "dup"]);
        assert_eq!(plugins[0].description, "Official Expo skills");
        assert_eq!(plugins[0].skills_dir, root.join("expo").join("skills"));
        assert_eq!(
            plugins[1].skills_dir,
            cache
                .join("openai-api-curated")
                .join("dup")
                .join("1.0.0")
                .join("skills")
        );
        let _ = fs::remove_dir_all(&home);
    }

    /// Claude 缓存引用：installed_plugins.json 在册才缺省启用，
    /// 不在册的缓存目录不注入。
    #[test]
    fn installed_plugin_skill_dirs_follows_claude_installed_map() {
        let home = temp_home();
        let official = claude_plugins_root(&home)
            .join("cache")
            .join("claude-plugins-official");
        fs::create_dir_all(official.join("rust-analyzer-lsp").join("skills")).unwrap();
        fs::create_dir_all(official.join("ghost").join("skills")).unwrap();
        let mut claude_installed = BTreeMap::new();
        claude_installed.insert(
            "rust-analyzer-lsp@claude-plugins-official".to_string(),
            ClaudeInstalledEntry::default(),
        );

        let plugins = enabled_plugins_in(
            &home,
            &BTreeMap::new(),
            &BTreeMap::new(),
            &claude_installed,
        );
        let names: Vec<String> = plugins.iter().map(|p| p.name.clone()).collect();
        assert_eq!(names, vec!["rust-analyzer-lsp"]);
        assert_eq!(
            plugins[0].skills_dir,
            official.join("rust-analyzer-lsp").join("skills")
        );
        let _ = fs::remove_dir_all(&home);
    }

    /// 插件基线：无基线文件时（旧会话首轮 / 冷恢复）静默建档且不通知。
    #[test]
    fn refresh_notice_creates_missing_baseline_silently() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let session_dir = home.join("sessions").join("s1");
        let baseline = session_dir.join(PLUGIN_BASELINE_FILE);
        let mut sticky: Option<String> = None;
        let notice = refresh_plugin_change_notice(&baseline, &mut sticky);
        assert!(notice.is_none(), "建档轮不应发通知");
        let names: Vec<String> = serde_json::from_slice(&fs::read(&baseline).unwrap()).unwrap();
        assert!(names.is_empty(), "空假 home 下当前集合为空");
        let _ = fs::remove_dir_all(&home);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
    }

    /// 插件变更感知全链路：基线先行（模拟会话创建时集合），中途新增/移除
    /// 插件 → 通知含增删与技能数；无变化轮 sticky 保持稳定（快照不抖动）。
    #[test]
    fn refresh_notice_reports_added_removed_and_sticks() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let root = home.join(".giteam/plugins");
        let expo_dir = root.join("expo");
        fs::create_dir_all(expo_dir.join("skills").join("expo-a")).unwrap();
        // write_plugin 自建 .codex-plugin 目录（直接 fs::write 会因父目录缺失失败）。
        write_plugin(&expo_dir, r#"{"name":"expo","description":"Official Expo skills"}"#);
        fs::write(
            expo_dir.join("skills/expo-a/SKILL.md"),
            "---\nname: expo-a\ndescription: A skill\n---\n\nBody.\n",
        )
        .unwrap();

        // 会话创建：记录基线 {expo}。
        let session_dir = home.join("sessions").join("s1");
        let baseline = session_dir.join(PLUGIN_BASELINE_FILE);
        write_plugin_baseline(&baseline);
        let mut sticky: Option<String> = None;
        assert!(refresh_plugin_change_notice(&baseline, &mut sticky).is_none());

        // 中途新装 spreadsheets：通知含新增与技能数。
        let sheets_dir = root.join("spreadsheets");
        write_plugin(&sheets_dir, r#"{"name":"spreadsheets","description":"Sheets"}"#);
        fs::create_dir_all(sheets_dir.join("skills").join("sheet-a")).unwrap();
        fs::write(
            sheets_dir.join("skills/sheet-a/SKILL.md"),
            "---\nname: sheet-a\ndescription: A sheet skill\n---\n\nBody.\n",
        )
        .unwrap();
        let notice = refresh_plugin_change_notice(&baseline, &mut sticky)
            .expect("有增应有通知");
        assert!(notice.contains("新增 spreadsheets"));
        assert!(notice.contains("1 个技能"));
        assert!(notice.contains("plugin_skills"));
        assert_eq!(sticky.as_deref(), Some(notice.as_str()));

        // 无变化轮：sticky 原样返回（runtime snapshot 指纹稳定，不重复追加）。
        let again = refresh_plugin_change_notice(&baseline, &mut sticky)
            .expect("sticky 未清空应返回旧通知");
        assert_eq!(again, notice);

        // 基线里的插件被卸载 + 新增另一个：通知更新（移除 + 新增），sticky 换新。
        fs::remove_dir_all(&sheets_dir).unwrap();
        let tools_dir = root.join("tools");
        write_plugin(&tools_dir, r#"{"name":"tools","description":"Tools"}"#);
        fs::create_dir_all(tools_dir.join("skills")).unwrap();
        let next = refresh_plugin_change_notice(&baseline, &mut sticky)
            .expect("集合再变应出新通知");
        assert!(next.contains("移除 spreadsheets"));
        assert!(next.contains("新增 tools"));
        assert_ne!(next, notice);
        let _ = fs::remove_dir_all(&home);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
    }

    /// 基线缺失（改造前创建的旧会话）：已按当前集合建档，不把存量插件误报为新增。
    #[test]
    fn refresh_notice_survives_baseline_missing_with_existing_plugins() {
        let _guard = HOME_ENV_LOCK.lock().unwrap();
        let home = temp_home();
        std::env::set_var("GITEAM_PLUGINS_HOME", &home);
        let legacy = home.join(".giteam/plugins/legacy");
        write_plugin(&legacy, r#"{"name":"legacy","description":"Old"}"#);
        // EnabledPlugin 要求 skills 目录存在才收录（与真实插件一致）。
        fs::create_dir_all(legacy.join("skills")).unwrap();
        let session_dir = home.join("sessions").join("s2");
        let baseline = session_dir.join(PLUGIN_BASELINE_FILE);
        let mut sticky: Option<String> = None;
        let notice = refresh_plugin_change_notice(&baseline, &mut sticky);
        assert!(notice.is_none(), "首轮建档不通知");
        let names: Vec<String> = serde_json::from_slice(&fs::read(&baseline).unwrap()).unwrap();
        assert_eq!(names, vec!["legacy".to_string()]);
        let _ = fs::remove_dir_all(&home);
        std::env::remove_var("GITEAM_PLUGINS_HOME");
    }
}
