/**
 * 插件目录数据层：`plugin_*` Tauri 命令薄壳。
 * 后端为 giteam-core `pi_agent::plugins`（扫描 Codex/Claude/Giteam 三类来源）。
 */

import { invoke } from "./platform";
import { pluginGroupAccent, pluginIconFallbackLabel, type PluginKind } from "./agentPluginDisplay";

export type { PluginKind };
export { pluginGroupAccent, pluginIconFallbackLabel };

export type PluginCatalogEntry = {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version: string | null;
  kind: PluginKind;
  marketplace: string | null;
  sourceRepo: string | null;
  category: string | null;
  enabled: boolean;
  installed: boolean;
  skillsCount: number;
  hasMcpServers: boolean;
  hasLspServers: boolean;
  iconPath: string | null;
  installPath: string;
  hooksCount: number;
  hooksTrusted: boolean;
  homepage: string | null;
};

export type PluginMarketplaceGroup = {
  id: string;
  name: string;
  source: PluginKind;
  plugins: PluginCatalogEntry[];
};

export type GitClonePluginResult = {
  pluginId: string;
  installPath: string;
};

export function listPluginMarketplaceGroups(repoPath: string): Promise<PluginMarketplaceGroup[]> {
  return invoke<PluginMarketplaceGroup[]>("plugin_marketplace_list", { repoPath });
}

export function readPluginIcon(path: string): Promise<string> {
  return invoke<string>("plugin_icon_read", { path });
}

/** 图标统一解析：本地图标 → 缓存 → 远程拉取（一次性）→ 占位。 */
export function resolvePluginIcon(
  iconPath: string | null | undefined,
  sourceRepo: string | null | undefined
): Promise<string> {
  return invoke<string>("plugin_icon_resolve", {
    iconPath: iconPath || null,
    sourceRepo: sourceRepo || null
  });
}

export function installPluginFromGit(
  repoPath: string,
  gitUrl: string,
  name?: string
): Promise<GitClonePluginResult> {
  return invoke<GitClonePluginResult>("plugin_install_from_git", {
    repoPath,
    gitUrl,
    name: name && name.trim() ? name.trim() : null
  });
}

export function setPluginEnabled(repoPath: string, pluginId: string, enabled: boolean): Promise<void> {
  return invoke<void>("plugin_set_enabled", { repoPath, pluginId, enabled });
}

export function installMarketplacePlugin(
  repoPath: string,
  pluginId: string
): Promise<GitClonePluginResult> {
  return invoke<GitClonePluginResult>("plugin_install_marketplace", { repoPath, pluginId });
}

export function removePlugin(repoPath: string, pluginId: string): Promise<void> {
  return invoke<void>("plugin_remove", { repoPath, pluginId });
}

export function setAgentSkillEnabled(
  repoPath: string,
  skillName: string,
  enabled: boolean
): Promise<void> {
  return invoke<void>("plugin_set_skill_enabled", { repoPath, skillName, enabled });
}

export type PluginSkillItem = {
  name: string;
  description: string;
  enabled: boolean;
};

export type PluginHookItem = {
  event: string;
  command: string;
  timeout: number | null;
};

export type PluginMcpServer = {
  name: string;
};

export type PluginDetail = {
  entry: PluginCatalogEntry;
  skills: PluginSkillItem[];
  mcpServers: PluginMcpServer[];
  hooks: PluginHookItem[];
  hooksTrusted: boolean;
};

/** 已安装（或可引用）插件的详情：逐项技能 / MCP / 钩子授权。 */
export function fetchPluginDetail(repoPath: string, pluginId: string): Promise<PluginDetail> {
  return invoke<PluginDetail>("plugin_detail", { repoPath, pluginId });
}

/** 钩子授权：全部信任 / 撤销信任。 */
export function setPluginHooksTrusted(
  repoPath: string,
  pluginId: string,
  trusted: boolean
): Promise<void> {
  return invoke<void>("plugin_set_hooks_trusted", { repoPath, pluginId, trusted });
}
