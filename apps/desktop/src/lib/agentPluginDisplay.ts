/**
 * 插件卡片展示辅助（纯函数，无 Tauri 依赖，便于 node:test 直接覆盖）。
 */

export type PluginKind = "codex" | "claude" | "giteam";

/** 卡片图标缺失时的两字符占位文本。 */
export function pluginIconFallbackLabel(name: string): string {
  const parts = name
    .trim()
    .split(/[^a-zA-Z0-9\u4e00-\u9fa5]+/)
    .filter(Boolean);
  if (parts.length === 0) return "PK";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || "P"}${parts[1][0] || "K"}`.toUpperCase();
}

/** 为来源分组选一个稳定的强调色（靠透明度融入明暗背景）。 */
export function pluginGroupAccent(kind: PluginKind): string {
  switch (kind) {
    case "codex":
      return "text-sky-600 dark:text-sky-400";
    case "claude":
      return "text-orange-600 dark:text-orange-400";
    case "giteam":
      return "text-emerald-600 dark:text-emerald-400";
    default:
      return "text-muted-foreground";
  }
}
