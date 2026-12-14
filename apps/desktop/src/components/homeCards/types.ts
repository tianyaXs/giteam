import type { ChatSessionSummary } from "../../lib/agentSessions";
import type { DashboardSession, DashboardSnapshot } from "../../lib/dashboard";
import type { RepositoryEntry } from "../../lib/types";

/** 首页项目行数据（App.tsx 侧栏节奏构造后传入）。 */
export type HomeWorkspaceRepo = {
  /** 仓库本体（已过滤掉 onboarding 工作区）。 */
  repo: RepositoryEntry;
  /** 侧栏已加载的会话（最多展示 3 条，完整列表在对话侧栏内）。 */
  sessions: ChatSessionSummary[];
  /** 会话列表是否仍在加载。 */
  sessionsLoading: boolean;
};

/** 看板卡共享 props：快照数据 + 宿主回调。 */
export type DashboardCardProps = {
  /** 首屏快照；仍在加载时为 null，卡片应返回 null 不出空壳。 */
  snapshot: DashboardSnapshot | null;
  repos: HomeWorkspaceRepo[];
  /** 正在执行中的会话 id 集合（并发跑的每个会话都要呈现执行中状态）。 */
  busySessionIds: string[];
  /** 会话/项目打开回调（repoPath 宽松匹配由宿主完成）。 */
  onOpenRepo: (repo: RepositoryEntry) => void;
  onOpenSession: (repo: RepositoryEntry, session: ChatSessionSummary) => void;
  /** 打开快照里的任意会话（sessions 卡用，repo 按 path 匹配）。 */
  onOpenSessionByPath: (repoPath: string, session: DashboardSession) => void;
  /** 快进自动化页。 */
  onOpenAutomation: () => void;
  /** 导入新项目（项目卡空态与「导入项目」按钮）。 */
  onAddProject: () => void;
};
