import assert from "node:assert/strict";
import test from "node:test";

import { deriveWorkspaceRef } from "../src/lib/workspaceRef.ts";

const repos = [
  { id: "r1", path: "/Users/t/demo", name: "demo", addedAt: "2026-01-01" },
  { id: "r2", path: "C:\\work\\app", name: "app", addedAt: "2026-01-02" }
];

const DEFAULT_WS = "/Users/tianya/.giteam";

test("resolves a registered project by exact path", () => {
  const ref = deriveWorkspaceRef("/Users/t/demo", repos, DEFAULT_WS);
  assert.equal(ref.kind, "project");
  assert.equal(ref.repo.id, "r1");
});

test("normalizes separators, trailing slashes and case before matching", () => {
  assert.equal(deriveWorkspaceRef("/users/t/demo/", repos, DEFAULT_WS).kind, "project");
  assert.equal(deriveWorkspaceRef("c:/WORK/APP", repos, DEFAULT_WS).kind, "project");
});

test("resolves the default workspace", () => {
  const ref = deriveWorkspaceRef("/Users/tianya/.giteam", [], DEFAULT_WS);
  assert.equal(ref.kind, "default");
  assert.equal(ref.path, DEFAULT_WS);
});

test("prefers a project when the default workspace path is itself registered", () => {
  const ref = deriveWorkspaceRef(
    DEFAULT_WS,
    [{ id: "r3", path: DEFAULT_WS, name: "ws", addedAt: "" }],
    DEFAULT_WS
  );
  assert.equal(ref.kind, "project");
});

test("never resolves default when defaultWorkspacePath is empty", () => {
  assert.equal(deriveWorkspaceRef("/Users/tianya/.giteam", [], "").kind, "directory");
});

test("falls back to a directory for unregistered paths", () => {
  const ref = deriveWorkspaceRef("/tmp/scratch", repos, DEFAULT_WS);
  assert.equal(ref.kind, "directory");
  assert.equal(ref.path, "/tmp/scratch");
});

test("keeps empty draft paths as an empty directory (caller filters)", () => {
  const ref = deriveWorkspaceRef("", repos, DEFAULT_WS);
  assert.equal(ref.kind, "directory");
  assert.equal(ref.path, "");
});
