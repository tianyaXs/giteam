//! 插件目录 Tauri 命令薄壳：转发到 `giteam_core::pi_agent::plugins`。

use giteam_core::pi_agent::{
    GitClonePluginResult, PluginCatalogEntry, PluginDetail, PluginMarketplaceGroup,
};

// 插件目录扫描/图标读取/文件复制都是重 IO，用 async 命令丢到线程池执行，
// 避免同步命令阻塞主线程导致 UI 卡顿转圈。
#[tauri::command]
pub async fn plugin_marketplace_list(
    repo_path: String,
) -> Result<Vec<PluginMarketplaceGroup>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::list_plugin_marketplace_groups(&repo_path)
    })
    .await
    .map_err(|e| format!("插件扫描任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_icon_read(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::read_plugin_icon_data_url(&path)
    })
    .await
    .map_err(|e| format!("图标读取任务失败：{e}"))?
}

/// 图标统一读取入口：本地图标 → 缓存 → 远程拉取（一次性）→ 占位。
#[tauri::command]
pub async fn plugin_icon_resolve(
    icon_path: Option<String>,
    source_repo: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::read_plugin_icon_with_fallback(icon_path.as_deref(), source_repo.as_deref())
    })
    .await
    .map_err(|e| format!("图标解析任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_install_from_git(
    repo_path: String,
    git_url: String,
    name: Option<String>,
) -> Result<GitClonePluginResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::install_plugin_from_git(&repo_path, &git_url, name)
    })
    .await
    .map_err(|e| format!("插件安装任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_install_marketplace(
    repo_path: String,
    plugin_id: String,
) -> Result<GitClonePluginResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::install_marketplace_plugin(&repo_path, &plugin_id)
    })
    .await
    .map_err(|e| format!("插件安装任务失败：{e}"))?
}

// 删除会递归移除整个插件目录（可能含 node_modules 等大量文件），
// detail/开关/hooks 也会做目录扫描或文件 IO，统一丢线程池执行，
// 避免同步命令阻塞主线程导致整个应用冻结。
#[tauri::command]
pub async fn plugin_set_enabled(
    repo_path: String,
    plugin_id: String,
    enabled: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::set_giteam_plugin_enabled(&repo_path, &plugin_id, enabled)
    })
    .await
    .map_err(|e| format!("插件开关任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_remove(repo_path: String, plugin_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::remove_giteam_plugin(&repo_path, &plugin_id)
    })
    .await
    .map_err(|e| format!("插件删除任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_set_skill_enabled(
    repo_path: String,
    skill_name: String,
    enabled: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::set_agent_skill_enabled(&repo_path, &skill_name, enabled)
    })
    .await
    .map_err(|e| format!("技能开关任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_detail(repo_path: String, plugin_id: String) -> Result<PluginDetail, String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::plugin_detail(&repo_path, &plugin_id)
    })
    .await
    .map_err(|e| format!("插件详情任务失败：{e}"))?
}

#[tauri::command]
pub async fn plugin_set_hooks_trusted(
    repo_path: String,
    plugin_id: String,
    trusted: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        giteam_core::pi_agent::set_plugin_hooks_trusted(&repo_path, &plugin_id, trusted)
    })
    .await
    .map_err(|e| format!("钩子授权任务失败：{e}"))?
}

/// PluginCatalogEntry 仅供类型引用（避免未使用告警）。
#[allow(unused)]
type _Entry = PluginCatalogEntry;
