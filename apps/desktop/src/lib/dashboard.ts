import { invoke } from "@tauri-apps/api/core";
import type { AgentInteraction, AgentSessionSummary } from "./agent/client";
import type { AutomationTask } from "./automation";

/** 看板会话条目：会话摘要 + 后端统一计算的基础相关度（0~1）。 */
export type DashboardSession = AgentSessionSummary & { relevance: number };

/** 看板任务条目：自动化任务 + 后端规则相关度（临近运行/失败/未读 > 周期 > 暂停）。 */
export type DashboardTask = AutomationTask & { relevance: number };

/**
 * 首页看板首屏快照：一个命令聚合全部卡源，避免每卡一个 invoke 的首屏抖动。
 * 增量刷新由 DashboardBoard 订阅既有事件（agent-event / automation-notify）触发重拉。
 */
export type DashboardSnapshot = {
  generatedAtMs: number;
  sessions: DashboardSession[];
  tasks: DashboardTask[];
  /** 当前进程待裁决审批（可回复）。 */
  approvals: AgentInteraction[];
  /** 上次进程退出的未决审批（中断记录，不可回复，仅提示）。 */
  staleApprovals: AgentInteraction[];
};

export function fetchDashboardSnapshot(): Promise<DashboardSnapshot> {
  return invoke<DashboardSnapshot>("dashboard_snapshot");
}

/** 清除中断记录（用户看过「上次会话中断」提示后）。 */
export function clearStaleApprovals(): Promise<void> {
  return invoke<void>("dashboard_clear_stale_approvals");
}
