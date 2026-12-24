import { sameRepoPath } from "./workspaceBindings.ts";
import type { RepositoryEntry } from "./types";

/**
 * 会话工作区归属（派生，单一事实源见设计 docs/plans/2026-12-16-workspace-session-model.md §3.1）。
 * 会话只有「工作目录」一个空间属性：注册项目 / 默认工作区 / 未注册目录只是三种注册深度，
 * 不设「系统会话 / 临时会话」类型二分（功能身份由 sessionKind 表达，与归属解耦）。
 */
export type WorkspaceRef =
  | { kind: "project"; repo: RepositoryEntry }
  | { kind: "default"; path: string }
  | { kind: "directory"; path: string };

/**
 * 按会话 cwd 即时派生工作区归属：
 * 1. 命中注册项目（路径等价）→ project（优先，defaultWorkspacePath 同时被注册时归项目）
 * 2. 等价于 defaultWorkspacePath → default（未配置 defaultWorkspacePath 时永不命中）
 * 3. 其余（含空路径的 draft 会话，调用方自行过滤）→ directory
 */
export function deriveWorkspaceRef(
  repoPath: string,
  registeredRepos: RepositoryEntry[],
  defaultWorkspacePath: string
): WorkspaceRef {
  const path = String(repoPath || "").trim();
  const matched = registeredRepos.find((repo) => repo.path && sameRepoPath(path, repo.path));
  if (matched) return { kind: "project", repo: matched };
  const defaultPath = String(defaultWorkspacePath || "").trim();
  if (defaultPath && sameRepoPath(path, defaultPath)) return { kind: "default", path: defaultPath };
  return { kind: "directory", path };
}
