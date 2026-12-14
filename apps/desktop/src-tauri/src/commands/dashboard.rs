//! 首页动态看板数据源（P0）。
//!
//! 一个命令聚合全部卡源的首屏快照（会话 / 自动化任务 / 待审批 / 中断记录），
//! 避免每卡一个 invoke 造成首屏抖动；各卡后续增量刷新走既有事件
//! （automation-notify、agent 事件流）触发重拉。
//!
//! relevance 评分在后端统一计算：手机/CLI 复用同一排序语义时不再各自实现。

use std::time::{SystemTime, UNIX_EPOCH};

use giteam_core::automation::{self, AutomationTask, TaskFilter};
use giteam_core::pi_agent::{AgentInteraction, PiAgentService, PiSessionSummary};
use serde::Serialize;

/// 会话卡最多返回的条目数；看板单卡展示有限，全量列表仍在侧栏。
const MAX_SESSION_ITEMS: usize = 12;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSession {
    #[serde(flatten)]
    pub summary: PiSessionSummary,
    /// 0~1 基础相关度（时间衰减 + 主会话加权），前端可叠加本地信号。
    pub relevance: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardTask {
    #[serde(flatten)]
    pub task: AutomationTask,
    /// 0~1：临近运行/未读结果/失败 > 周期任务 > 暂停。
    pub relevance: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSnapshot {
    pub generated_at_ms: u64,
    pub sessions: Vec<DashboardSession>,
    pub tasks: Vec<DashboardTask>,
    /// 当前进程待裁决审批（可回复）。
    pub approvals: Vec<AgentInteraction>,
    /// 上次进程退出的未决审批（中断记录，不可回复）。
    pub stale_approvals: Vec<AgentInteraction>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

/// 会话基础相关度：2 小时半衰期的时间衰减（刚活跃 ≈ 1.0，每 2h 减半），
/// 主会话比 subagent 略高。
fn session_relevance(summary: &PiSessionSummary, now: u64) -> f32 {
    let elapsed_ms = now.saturating_sub(summary.updated_at_ms);
    let half_life_ms = 2.0 * 3600.0 * 1000.0;
    let decay = (-(elapsed_ms as f32) / half_life_ms).exp2();
    let kind_bonus = if summary.session_kind == "primary" { 0.1 } else { 0.0 };
    (decay * 0.9 + kind_bonus).clamp(0.0, 1.0)
}

/// 任务相关度：确定性规则（临近运行 > 失败/未读 > 周期 > 暂停）。
/// automation 存储的时间戳是 i64（毫秒），此处 now 取 u64 后转换比较。
fn task_relevance(task: &AutomationTask, now: u64) -> f32 {
    if !task.enabled {
        return 0.15;
    }
    let now_i64 = i64::try_from(now).unwrap_or(i64::MAX);
    // 5 分钟内即将运行。
    if let Some(next_run_at_ms) = task.next_run_at_ms {
        let delta = next_run_at_ms - now_i64;
        if delta > 0 && delta <= 5 * 60 * 1000 {
            return 0.95;
        }
    }
    // 最近一次运行失败。
    if task.last_status.as_deref() == Some("failed") {
        return 0.9;
    }
    // 运行结果未读（蓝点语义同自动化页）。
    let has_unread_run = matches!(task.last_run_at_ms, Some(last) if task.last_viewed_run_at_ms.is_none_or(|viewed| viewed < last));
    if has_unread_run {
        return 0.85;
    }
    // 其余启用任务给保底权重，让卡片按 next_run 排近未来优先。
    0.5
}

#[tauri::command]
pub async fn dashboard_snapshot() -> Result<DashboardSnapshot, String> {
    let now = now_ms();
    let service = PiAgentService::global();

    let mut sessions: Vec<DashboardSession> = service
        .list_sessions()
        .await
        .map_err(|error| error.to_string())?
        .into_iter()
        // 看板只关注主会话；subagent 会话在子会话抽屉查看。
        .filter(|summary| summary.session_kind == "primary")
        .map(|summary| {
            let relevance = session_relevance(&summary, now);
            DashboardSession {
                summary,
                relevance,
            }
        })
        .collect();
    sessions.sort_by(|a, b| {
        b.relevance
            .partial_cmp(&a.relevance)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    sessions.truncate(MAX_SESSION_ITEMS);

    let tasks: Vec<DashboardTask> = automation::with_store(|store| {
        store.list_tasks(TaskFilter::All, None)
    })
    .map_err(|error| error.to_string())?
    .into_iter()
    .map(|task| {
        let relevance = task_relevance(&task, now);
        DashboardTask { task, relevance }
    })
    .collect();

    let approvals = service.list_interactions(None);
    let stale_approvals = service.list_stale_interactions();

    Ok(DashboardSnapshot {
        generated_at_ms: now,
        sessions,
        tasks,
        approvals,
        stale_approvals,
    })
}

/// 清除中断记录（用户在看板看过提示后手动清除）。
#[tauri::command]
pub fn dashboard_clear_stale_approvals() -> Result<(), String> {
    PiAgentService::global().clear_stale_interactions();
    Ok(())
}
