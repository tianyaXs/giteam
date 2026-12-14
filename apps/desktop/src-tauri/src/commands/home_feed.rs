//! 首页消息流命令：系统层 agent 数据推送的前端入口。
//!
//! - `home_messages_list`：拉取消息流（挂载 + 60s 轮询 + 事件即时刷新）；
//! - `system_inspect_run`：点火系统检查 agent（后台跑，结论经统一出口落盘，
//!   完成后 `giteam://home-messages-changed` 事件推给前端）。

/// 拉取首页消息流（时间倒序，已惰性清理过期项）。
#[tauri::command]
pub fn home_messages_list() -> Result<Vec<giteam_core::pi_agent::HomeMessage>, String> {
    Ok(giteam_core::pi_agent::list_home_messages())
}

/// 点火一轮系统检查（自动化任务 / 审批积压 / 最近失败 → 首页消息）。
/// `hint`：可选提醒上下文（会话 agent 经 system_check 传来的关注点）。
/// 异步执行，立即返回是否成功启动（已在跑或主动开关关闭返回 false）。
#[tauri::command]
pub fn system_inspect_run(hint: Option<String>) -> Result<bool, String> {
    Ok(giteam_core::pi_agent::spawn_system_inspect(hint))
}

/// 读主动设置（总开关 + 检查间隔 + 每天锚点时刻 + 数据源授权）。
#[tauri::command]
pub fn home_proactive_get() -> Result<giteam_core::pi_agent::ProactiveSettings, String> {
    Ok(giteam_core::pi_agent::load_proactive_settings())
}

/// 保存主动设置（即时生效：调度与简报组装每轮读最新值）。
#[tauri::command]
pub fn home_proactive_set(settings: giteam_core::pi_agent::ProactiveSettings) -> Result<(), String> {
    giteam_core::pi_agent::save_proactive_settings(&settings);
    Ok(())
}

/// 上次巡检点火时间（毫秒；0 = 从未跑过）。前端「每天 HH:MM」锚点调度
/// 判断「该锚点之后跑过没有」的持久依据（跨重启，前端内存不可靠）。
#[tauri::command]
pub fn system_inspect_last_run() -> Result<u64, String> {
    Ok(giteam_core::pi_agent::system_inspect::last_inspect_at())
}

/// giteam 系统数据目录（`~/.giteam`）。前端据此判定「系统会话」：
/// repoPath 在此目录之下 = 系统 agent 会话（侧栏「系统」分组），不参与项目分组。
#[tauri::command]
pub fn system_data_dir() -> Result<Option<String>, String> {
    Ok(giteam_core::pi_agent::default_data_dir()
        .map(|dir| dir.to_string_lossy().to_string()))
}
