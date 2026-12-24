import assert from "node:assert/strict";
import test from "node:test";

import { nextUntitledName } from "../src/lib/untitledName.ts";

test("returns the base name when no conflict exists", () => {
  assert.equal(nextUntitledName([], "", "未命名文档", ".md"), "未命名文档.md");
});

test("increments from 2 when the base name already exists", () => {
  const existing = ["未命名文档.md"];
  assert.equal(nextUntitledName(existing, "", "未命名文档", ".md"), "未命名文档 2.md");
});

test("fills gaps in sequence numbers and scopes conflicts to the target directory", () => {
  const existing = [
    "未命名文档.md",
    "未命名文档 3.md",
    "子目录/未命名文档.md",
    "子目录/未命名文档 2.md",
  ];
  assert.equal(nextUntitledName(existing, "", "未命名文档", ".md"), "未命名文档 2.md");
  assert.equal(nextUntitledName(existing, "子目录", "未命名文档", ".md"), "未命名文档 3.md");
  assert.equal(nextUntitledName(existing, "其他目录/", "未命名文档", ".md"), "未命名文档.md");
});

test("keeps table and document namespaces separate", () => {
  const existing = ["未命名文档.md", "未命名表格.gtable"];
  assert.equal(nextUntitledName(existing, "", "未命名表格", ".gtable"), "未命名表格 2.gtable");
  assert.equal(nextUntitledName(existing, "", "未命名文档", ".md"), "未命名文档 2.md");
});
