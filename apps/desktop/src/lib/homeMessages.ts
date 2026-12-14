// 首页消息流：系统层 agent 数据推送的前端数据源。
// 生产方 = 系统检查 agent / home_notify 工具 / 自动化任务失败（确定性），
// 统一落盘 ~/.giteam/curator/home-messages.json；前端拉取 + 事件即时刷新。

import { invoke } from "@tauri-apps/api/core";

/** 消息引用：指向一个可跳转的对象（会话 / 任务 / 记忆条目 / 仓库）。 */
export type HomeMessageRef = {
  /** "session" | "task" | "memory" | "repo"。 */
  kind: string;
  /** 目标 id：sessionId / 任务 id / 仓库路径等。 */
  id: string;
  /** chip 显示文本。 */
  label: string;
};

/** 首页消息流的一条：一句话、来源、级别、时间；可带引用（点击跳转）。 */
export type HomeMessage = {
  id: string;
  text: string;
  /** 来源标签（仓库名 / 「系统检查」 / 任务标题）。 */
  source: string;
  /** "info" | "warn"；warn 琥珀色呈现。 */
  level: "info" | "warn";
  createdAtMs: number;
  refs?: HomeMessageRef[];
  /** 叠加徽章（≤2 个短标签），渲染成会话行同款滑动折叠徽章。 */
  tags?: string[];
  /** 报告正文（markdown，可选）：非空时消息渲染成可打开的阅读文档。 */
  body?: string | null;
  /** 报告标题（可选，生产 agent 设计）：缺省从 body 首个 `# ` 行取。 */
  title?: string | null;
};

/** 后端追加消息时 emit；前端据此即时重拉。 */
export const HOME_MESSAGES_EVENT = "giteam://home-messages-changed";

/** 拉取消息流（时间倒序，后端已惰性清理过期项）。 */
export function fetchHomeMessages(): Promise<HomeMessage[]> {
  return invoke<HomeMessage[]>("home_messages_list");
}

/** 点火一轮系统检查（后台跑，结论推送到消息流）。未开启主动 / 已在跑返回 false。 */
export function runSystemInspect(hint?: string): Promise<boolean> {
  return invoke<boolean>("system_inspect_run", { hint: hint ?? null });
}

/** 主动设置：总开关 + 检查间隔 + 数据源授权（每项需显式开启）。 */
export type ProactiveSources = {
  /** 会话：最近会话标题（不含内容）。 */
  sessions: boolean;
  /** 记忆：各仓库未闭环事项 / 近期意图。 */
  memory: boolean;
  /** 操作记录：自动化运行历史。 */
  activity: boolean;
  /** 创办的任务：自动化任务清单。 */
  tasks: boolean;
};

/**
 * 锚点调度：「每天 / 每周」档的固定时刻（间隔 ≥ 一天时按锚点跑，null = 间隔语义）。
 * weekday 1=周一 … 7=周日（ISO 顺序，与后端一致）。
 */
export type ScheduleAnchor =
  | { kind: "daily"; time: string }
  | { kind: "weekly"; weekday: number; time: string };

export type ProactiveSettings = {
  /** 总开关：允许系统 agent 在后台自主检查并主动推消息。 */
  enabled: boolean;
  /** 主动检查间隔（分钟）。 */
  intervalMin: number;
  /** 锚点调度：「每天/每周」档的固定时刻。 */
  anchor?: ScheduleAnchor | null;
  sources: ProactiveSources;
};

/** 读主动设置（落盘 ~/.giteam，Rust 侧组装简报时同样读取）。 */
export function fetchProactiveSettings(): Promise<ProactiveSettings> {
  return invoke<ProactiveSettings>("home_proactive_get");
}

/** 保存主动设置（即时生效：调度与简报每轮读最新值）。 */
export function saveProactiveSettings(settings: ProactiveSettings): Promise<void> {
  return invoke<void>("home_proactive_set", { settings });
}

/** 上次巡检点火时间（毫秒；0 = 从未跑过）。「每天」锚点调度的持久依据。 */
export function fetchLastInspectAt(): Promise<number> {
  return invoke<number>("system_inspect_last_run");
}

/** giteam 系统数据目录（~/.giteam）。系统会话判定的唯一真相源。 */
export function fetchSystemDataDir(): Promise<string | null> {
  return invoke<string | null>("system_data_dir");
}
