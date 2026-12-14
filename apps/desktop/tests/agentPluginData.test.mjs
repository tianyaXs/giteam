import { test } from "node:test";
import assert from "node:assert/strict";

const { pluginIconFallbackLabel, pluginGroupAccent } = await import(
  "../src/lib/agentPluginDisplay.ts"
);

test("pluginIconFallbackLabel 取名称前两个词首字母", () => {
  assert.equal(pluginIconFallbackLabel("rust-analyzer-lsp"), "RA");
  assert.equal(pluginIconFallbackLabel("figma"), "FI");
  assert.equal(pluginIconFallbackLabel("   "), "PK");
});

test("pluginGroupAccent 按来源返回稳定色调类", () => {
  assert.match(pluginGroupAccent("codex"), /sky/);
  assert.match(pluginGroupAccent("claude"), /orange/);
  assert.match(pluginGroupAccent("giteam"), /emerald/);
});
