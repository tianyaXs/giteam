import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = await import("typescript");
const tsSource = `export ${readFileSync(new URL("../src/lib/onboarding.ts", import.meta.url), "utf8")
  .replace(/^import[^\n]*\n/m, "")}`;
const { outputText } = ts.transpileModule(tsSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
});
const module = { exports: {} };
new Function("exports", "require", "module", outputText)(module.exports, require, module);
const { parseOnboardingPhase } = module.exports;

test("parseOnboardingPhase normalizes known phases", () => {
  assert.equal(parseOnboardingPhase("interview"), "interview");
  assert.equal(parseOnboardingPhase("prepare"), "prepare");
  assert.equal(parseOnboardingPhase("done"), "done");
  assert.equal(parseOnboardingPhase("not_started"), "not_started");
  assert.equal(parseOnboardingPhase(""), "not_started");
  assert.equal(parseOnboardingPhase("unknown"), "not_started");
  assert.equal(parseOnboardingPhase(null), "not_started");
});
