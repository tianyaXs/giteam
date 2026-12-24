import assert from "node:assert/strict";
import test from "node:test";

import {
  artifactCategoryOf,
  candidateToGraphRef,
  encodeRefPath,
  filterLibraryRefCandidates,
  libraryRowToRefCandidate,
  sessionToGraphRef,
  workspacePathToGraphRef
} from "../src/lib/resourceRefs.ts";
import { formatGraphContextBlock, parseGraphContextBlock, stripGraphContextBlock } from "../src/lib/graphContextRefs.ts";

const row = (overrides = {}) => ({
  path: "收件箱/季度 报告.md",
  name: "季度 报告.md",
  ext: "md",
  size: 2048,
  mtimeMs: 1_760_000_000_000,
  provenance: "agent",
  pinned: false,
  hiddenRecent: false,
  deleted: false,
  indexedAtMs: 0,
  bumpedAtMs: 0,
  ...overrides
});

test("library artifact candidate encodes giteam://file URI and absolute path", () => {
  const candidate = libraryRowToRefCandidate(row(), "/Users/t/giteam/library");
  assert.equal(candidate.typeLabel, "产物");
  assert.equal(candidate.isArtifact, true);
  assert.equal(candidate.nodeId, "giteam://file/%E6%94%B6%E4%BB%B6%E7%AE%B1/%E5%AD%A3%E5%BA%A6%20%E6%8A%A5%E5%91%8A.md");

  const ref = candidateToGraphRef(candidate);
  assert.equal(ref.nodeType, "library_file");
  assert.match(ref.snippet, /path: \/Users\/t\/giteam\/library\/收件箱\/季度 报告\.md/);
  assert.match(ref.snippet, /use file tools with the absolute path/);
});

test("non-agent provenance is labeled as library material, not artifact", () => {
  const candidate = libraryRowToRefCandidate(row({ provenance: "upload" }), "/lib");
  assert.equal(candidate.typeLabel, "资料");
  assert.equal(candidate.isArtifact, false);
});

test("artifactCategoryOf separates app/doc/media deliverables", () => {
  assert.equal(artifactCategoryOf(row({ ext: "html" })), "app");
  assert.equal(artifactCategoryOf(row({ ext: "gtable" })), "app");
  assert.equal(artifactCategoryOf(row({ ext: "md" })), "doc");
  assert.equal(artifactCategoryOf(row({ ext: "PNG" })), "media");
});

test("filterLibraryRefCandidates excludes trash and matches path/name", () => {
  const rows = [row(), row({ path: "docs/api.md", name: "api.md" }), row({ path: ".trash/old.md", deleted: true })];
  assert.equal(filterLibraryRefCandidates(rows, "").length, 2);
  assert.deepEqual(filterLibraryRefCandidates(rows, "api").map((r) => r.path), ["docs/api.md"]);
});

test("workspacePathToGraphRef builds absolute path without double slashes", () => {
  const fileRef = workspacePathToGraphRef("src/App.tsx", "/Users/t/proj/", false);
  assert.equal(fileRef.typeLabel, "工作区文件");
  assert.match(fileRef.snippet, /path: \/Users\/t\/proj\/src\/App\.tsx/);

  const dirRef = workspacePathToGraphRef("crates/giteam-core", "/Users/t/proj", true);
  assert.equal(dirRef.typeLabel, "目录");
  assert.match(dirRef.snippet, /path: \/Users\/t\/proj\/crates\/giteam-core/);
});

test("sessionToGraphRef carries session identity and workspace", () => {
  const ref = sessionToGraphRef({ id: "s-1", title: "调研资料库", updatedAt: 1_760_000_000_000, repoPath: "/Users/t/proj" });
  assert.equal(ref.nodeType, "agent_session");
  assert.equal(ref.nodeId, "giteam://session/s-1");
  assert.match(ref.snippet, /session_id: s-1/);
  assert.match(ref.snippet, /workspace: \/Users\/t\/proj/);
});

test("resource refs round-trip through graph_context injection block", () => {
  const refs = [
    candidateToGraphRef(libraryRowToRefCandidate(row(), "/lib")),
    workspacePathToGraphRef("README.md", "/proj", false),
    sessionToGraphRef({ id: "s-1", title: "调研资料库", updatedAt: 0 })
  ];
  const block = formatGraphContextBlock(refs);
  const userPrompt = `帮我基于这些写个总结\n\n${block}`;
  assert.equal(stripGraphContextBlock(userPrompt), "帮我基于这些写个总结");
  const parsed = parseGraphContextBlock(block);
  assert.deepEqual(parsed.map((r) => r.nodeId), refs.map((r) => r.nodeId));
});

test("encodeRefPath preserves separators and encodes special characters", () => {
  assert.equal(encodeRefPath("a/b c/100%.html"), "a/b%20c/100%25.html");
});

test("handoffTargetToGraphRef strips library root and round-trips through injection block", async () => {
  const { handoffTargetToGraphRef } = await import("../src/lib/resourceRefs.ts");
  const metaLines = [
    "- 类型：md · 5.1 KB",
    "- 来源：手动创建",
    "- 绝对路径：/Users/t/giteam/library/评估测试文档.md",
  ];
  const ref = handoffTargetToGraphRef({
    absPath: "/Users/t/giteam/library/评估测试文档.md",
    name: "评估测试文档.md",
    isDir: false,
    libraryRoot: "/Users/t/giteam/library/",
    metaLines
  });
  assert.equal(ref.nodeType, "library_file");
  assert.equal(ref.label, "评估测试文档.md");
  assert.match(ref.nodeId, /^giteam:\/\/file\//);
  assert.ok(decodeURIComponent(ref.nodeId).includes("评估测试文档.md"));

  // 投递 prompt（任务文本 + 注入块）→ 气泡显示只留任务文本，refs 可反解析回 chip。
  const block = formatGraphContextBlock([ref]);
  const handoffPrompt = `阅读此文件并总结要点\n\n${block}`;
  assert.equal(stripGraphContextBlock(handoffPrompt), "阅读此文件并总结要点");
  const parsed = parseGraphContextBlock(block);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].nodeId, ref.nodeId);
  assert.match(parsed[0].snippet, /手动创建/);
});

test("graphRefToFileAttachment derives file attachment card from library/workspace refs", async () => {
  const { graphRefToFileAttachment, handoffTargetToGraphRef, workspacePathToGraphRef } = await import("../src/lib/resourceRefs.ts");

  // 投递引用（metaLines 含「绝对路径：」）→ 附件卡，file:// URI 与 fileUrlToPath 互逆。
  const handoffRef = handoffTargetToGraphRef({
    absPath: "/Users/t/giteam/library/未命名表格.gtable",
    name: "未命名表格.gtable",
    isDir: false,
    libraryRoot: "/Users/t/giteam/library",
    metaLines: ["- 类型：gtable · 2.0 KB", "- 绝对路径：/Users/t/giteam/library/未命名表格.gtable"],
  });
  const card = graphRefToFileAttachment(handoffRef);
  assert.ok(card, "library_file ref should derive an attachment card");
  assert.equal(card.kind, "file");
  assert.equal(card.filename, "未命名表格.gtable");
  assert.match(card.uri, /^file:\/\/\/Users\/t\/giteam\/library\/.+$/);
  assert.equal(decodeURIComponent(card.uri.replace("file://", "")), handoffRef.snippet.match(/绝对路径：(.+)/)[1]);

  // 中文文件名在 file:// URI 内逐段编码（openAttachmentInRightPane 可解码回原路径）。
  assert.ok(decodeURIComponent(card.uri).includes("未命名表格.gtable"));

  // @/工作区引用（snippet「path:」行）同样派生。
  const wsRef = workspacePathToGraphRef("src/main.tsx", "/Users/t/giteam/somerepo", false);
  const wsCard = graphRefToFileAttachment(wsRef);
  assert.ok(wsCard, "workspace_file ref should derive an attachment card");
  assert.equal(wsCard.uri, "file:///Users/t/giteam/somerepo/src/main.tsx");
  assert.equal(wsCard.filename, "main.tsx");

  // 目录/会话引用与无路径行文件引用 → null（保留 pill 展示，不派生卡）。
  const dirRef = handoffTargetToGraphRef({
    absPath: "/Users/t/giteam/library/子目录",
    name: "子目录",
    isDir: true,
    libraryRoot: "/Users/t/giteam/library",
    metaLines: ["- 类型：目录（3 个文件）", "- 绝对路径：/Users/t/giteam/library/子目录"],
  });
  assert.equal(graphRefToFileAttachment(dirRef), null);
  assert.equal(
    graphRefToFileAttachment({ id: "x", nodeId: "giteam://session/s1", nodeType: "agent_session", typeLabel: "会话", label: "会话" }),
    null
  );
  assert.equal(
    graphRefToFileAttachment({ id: "y", nodeId: "giteam://file/a.md", nodeType: "library_file", typeLabel: "资料", label: "a.md", snippet: "- 类型：md" }),
    null
  );
});
