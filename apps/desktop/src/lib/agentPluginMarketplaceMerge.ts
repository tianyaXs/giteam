/**
 * 视图层合并（纯函数，无 Tauri 依赖）：
 * 1. Giteam 已安装条目保留其原市场卡片位置（原地转已安装态），列表不跳变；
 * 2. 同名插件在缓存来源（已安装态）与可安装市场索引同时出现时，
 *    市场卡片让位给缓存条目（引用/开关走缓存来源的真实状态），
 *    避免"安装后市场卡片消失、被其他内容顶替"的列表回流。
 * 合并后条目 id 保持与来源一致（giteam 裸名 / name@marketplace 全 id）。
 */

import type { PluginCatalogEntry, PluginMarketplaceGroup } from "./agentPluginData";

const bareId = (id: string) => id.split("@")[0];

export function mergeInstalledIntoMarketplace(
  groups: PluginMarketplaceGroup[]
): PluginMarketplaceGroup[] {
  const giteamByName = new Map<string, PluginCatalogEntry>();
  for (const group of groups) {
    if (group.source !== "giteam") continue;
    for (const entry of group.plugins) giteamByName.set(entry.name || bareId(entry.id), entry);
  }
  // 缓存来源已安装条目（codex/claude 缓存扫描出 installed=true）按裸名登记。
  const cacheInstalledByBare = new Map<string, PluginCatalogEntry>();
  for (const group of groups) {
    if (group.source === "giteam") continue;
    for (const entry of group.plugins) {
      if (entry.installed) cacheInstalledByBare.set(bareId(entry.id), entry);
    }
  }

  const merged: PluginMarketplaceGroup[] = [];
  for (const group of groups) {
    if (group.source === "giteam") continue;
    let changed = false;
    const plugins: PluginCatalogEntry[] = [];
    for (const entry of group.plugins) {
      const bare = bareId(entry.id);
      const giteam = giteamByName.get(entry.name || bare);
      if (giteam) {
        // 实际安装产物归 giteam 管理：开关走 giteam config key，
        // 详情页卸载/删除入口也依赖 giteam 类型。
        plugins.push({
          ...entry,
          id: giteam.id,
          kind: giteam.kind,
          installed: true,
          enabled: giteam.enabled,
          iconPath: giteam.iconPath ?? entry.iconPath,
          installPath: giteam.installPath,
        });
        changed = true;
        continue;
      }
      // 同名缓存条目已经是已安装态：市场副本不展示（否则安装前后卡片
      // 来源切换会造成"消失/顶替"）。
      if (!entry.installed && cacheInstalledByBare.has(bare)) {
        changed = true;
        continue;
      }
      plugins.push(entry);
    }
    merged.push(changed ? { ...group, plugins } : group);
  }
  // 空组（如同名副本清空后的"可安装"组）一并剔除，避免渲染空壳分组。
  return merged.filter((group) => group.plugins.length > 0);
}
