import { test } from "node:test";
import assert from "node:assert/strict";

const { mergeInstalledIntoMarketplace } = await import(
  "../src/lib/agentPluginMarketplaceMerge.ts"
);

const market = (id, overrides = {}) => ({
  id,
  name: id.split("@")[0],
  displayName: id.split("@")[0],
  description: "market copy",
  version: "1.0.0",
  kind: "codex",
  marketplace: id.split("@")[1],
  sourceRepo: null,
  category: "工具",
  enabled: false,
  installed: false,
  skillsCount: 2,
  hasMcpServers: false,
  hasLspServers: false,
  iconPath: "market-icon.png",
  installPath: "/tmp/market",
  hooksCount: 0,
  hooksTrusted: false,
  homepage: null,
  ...overrides,
});

const giteam = (id, overrides = {}) => ({
  id,
  name: id,
  displayName: id,
  description: "installed copy",
  version: "1.0.0",
  kind: "giteam",
  marketplace: null,
  sourceRepo: null,
  category: "工具",
  enabled: true,
  installed: true,
  skillsCount: 2,
  hasMcpServers: false,
  hasLspServers: false,
  iconPath: "giteam-icon.png",
  installPath: "/home/u/.giteam/plugins/" + id,
  hooksCount: 1,
  hooksTrusted: true,
  homepage: null,
  ...overrides,
});

test("合并：市场卡片原地转已安装，giteam 组剔除，id 归一为裸名", () => {
  const groups = mergeInstalledIntoMarketplace([
    { id: "codex-available", name: "可安装", source: "codex", plugins: [market("figma@openai-curated")] },
    { id: "giteam", name: "Giteam 插件", source: "giteam", plugins: [giteam("figma")] },
  ]);
  assert.equal(groups.length, 1);
  const card = groups[0].plugins[0];
  assert.equal(card.id, "figma");
  assert.equal(card.kind, "giteam");
  assert.equal(card.installed, true);
  assert.equal(card.enabled, true);
  assert.equal(card.iconPath, "giteam-icon.png");
  assert.equal(card.installPath, "/home/u/.giteam/plugins/figma");
});

test("合并：未安装市场条目保持原 id 与原状态", () => {
  const groups = mergeInstalledIntoMarketplace([
    { id: "codex-available", name: "可安装", source: "codex", plugins: [market("unity@openai-curated")] },
  ]);
  const card = groups[0].plugins[0];
  assert.equal(card.id, "unity@openai-curated");
  assert.equal(card.installed, false);
  assert.equal(card.enabled, false);
});

test("合并：缓存已安装条目与同名市场副本互斥，市场副本消失且位置不变", () => {
  const codexInstalled = market("amd-skills@claude-plugins-official", { installed: true, enabled: true });
  const marketCopy = market("amd-skills@claude-plugins-official", { description: "index copy" });
  const neighbour = market("apollo-skills@claude-plugins-official");
  const groups = mergeInstalledIntoMarketplace([
    { id: "claude", name: "Claude 插件", source: "claude", plugins: [codexInstalled, neighbour] },
    { id: "codex-available", name: "可安装", source: "codex", plugins: [marketCopy] },
  ]);
  assert.equal(groups.length, 1);
  const ids = groups[0].plugins.map((p) => `${p.kind}:${p.id}@${p.installed}`);
  assert.deepEqual(ids, ["codex:amd-skills@claude-plugins-official@true", "codex:apollo-skills@claude-plugins-official@false"]);
});

test("合并：giteam 安装优先于缓存已安装条目（卡片转为 giteam 可卸载态）", () => {
  const codexInstalled = market("amd-skills@claude-plugins-official", { installed: true, enabled: true });
  const groups = mergeInstalledIntoMarketplace([
    { id: "claude", name: "Claude 插件", source: "claude", plugins: [codexInstalled] },
    { id: "giteam", name: "Giteam 插件", source: "giteam", plugins: [giteam("amd-skills")] },
  ]);
  assert.equal(groups.length, 1);
  const card = groups[0].plugins[0];
  assert.equal(card.id, "amd-skills");
  assert.equal(card.kind, "giteam");
  assert.equal(card.installed, true);
});
