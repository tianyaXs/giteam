import type { GraphContextRef } from "./graphContextRefs";
import type { LibraryFileRow } from "../components/library/LibraryView";

/** 资料库行 → @ 引用候选（资料文件与产物共用；provenance=agent 标「产物」）。 */
export function libraryRowToRefCandidate(row: LibraryFileRow, libraryRoot: string) {
  const isArtifact = row.provenance === "agent";
  return {
    key: `lib:${row.path}`,
    kind: "library" as const,
    nodeId: `giteam://file/${encodeRefPath(row.path)}`,
    typeLabel: isArtifact ? "产物" : "资料",
    label: row.name,
    snippet: [
      `path: ${libraryRoot}/${row.path}`,
      `ext: ${row.ext || "(none)"}`,
      `provenance: ${row.provenance}`,
      `size: ${row.size} B`,
      row.pinned ? "pinned: true" : null,
      "content: use file tools with the absolute path above to read; do not guess contents",
    ]
      .filter(Boolean)
      .join("\n"),
    isArtifact,
    row,
  };
}

export type LibraryRefCandidate = ReturnType<typeof libraryRowToRefCandidate>;

/** `giteam://file/<逐段 URI 编码>`（与 §6.4 协议一致，保留 / 分隔）。 */
export function encodeRefPath(rel: string): string {
  return rel
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** 引用候选 → Composer chip（复用 graphRefs 槽；nodeId 即 giteam://file/ 定位 URI）。 */
export function candidateToGraphRef(candidate: LibraryRefCandidate): GraphContextRef {
  return {
    id: `lref-${candidate.key}`,
    nodeId: candidate.nodeId,
    nodeType: "library_file",
    typeLabel: candidate.typeLabel,
    label: candidate.label,
    snippet: candidate.snippet,
  };
}

/** 「交给 Agent」投递 → 文件引用 chip：气泡 pill 展示 + graph_context 块注入。
 *  metaLines（对话框侧的中文元数据行）作 snippet 给模型；库内相对路径从
 *  absPath 剥库根推导（giteam://file/ 定位 URI，报告跳转与 @ 引用同协议）。 */
export function handoffTargetToGraphRef(input: {
  absPath: string;
  name: string;
  isDir: boolean;
  libraryRoot: string;
  metaLines: string[];
}): GraphContextRef {
  const root = input.libraryRoot.replace(/\/+$/, "");
  const abs = input.absPath.replace(/\/+$/, "");
  const rel = abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
  return {
    id: `lref-handoff:${abs}`,
    nodeId: `giteam://file/${encodeRefPath(rel)}`,
    nodeType: input.isDir ? "library_dir" : "library_file",
    typeLabel: input.isDir ? "目录" : "资料",
    label: input.name,
    snippet: input.metaLines.join("\n"),
  };
}

/** 引用 chip → 附件卡数据（消息流复用手动发文件的 FileAttachmentChip 通道：
 *  FileTypeGlyph 徽标 + QuickLook 快照悬浮 + 点击右栏预览，与手动附件同一渲染路径）。
 *  仅文件型引用可派生；目录/会话/解析不出路径的返回 null（保留 pill 展示）。
 *  路径行两种来源：投递 metaLines「绝对路径：」与 @/工作区引用「path:」。 */
export function graphRefToFileAttachment(ref: GraphContextRef): {
  id: string;
  kind: "file";
  uri: string;
  filename: string;
} | null {
  if (ref.nodeType !== "library_file" && ref.nodeType !== "workspace_file") return null;
  const abs = absolutePathFromRefSnippet(ref.snippet);
  if (!abs || !abs.startsWith("/")) return null;
  // encodeRefPath 对 posix 绝对路径首段为空串，拼出 file:/// 三斜线标准形态
  // （与 openAttachmentInRightPane 的 fileUrlToPath 解析严格互逆）。
  return {
    id: `attach-${ref.id}`,
    kind: "file",
    uri: `file://${encodeRefPath(abs)}`,
    filename: ref.label || abs.split("/").filter(Boolean).pop() || abs,
  };
}

function absolutePathFromRefSnippet(snippet: string | undefined): string | null {
  if (!snippet) return null;
  for (const line of snippet.split("\n")) {
    const m = line.match(/^\s*(?:-\s*)?(?:绝对路径[：:]|path[：:])\s*(.+?)\s*$/);
    const candidate = m?.[1] ?? "";
    if (candidate.startsWith("/")) return candidate;
  }
  return null;
}

/** 工作区文件 / 目录 → Composer chip（绝对路径 + 工作区相对路径，agent 直接读）。 */
export function workspacePathToGraphRef(
  relPath: string,
  workspaceRoot: string,
  isDirectory: boolean
): GraphContextRef {
  const absPath = `${workspaceRoot.replace(/\/+$/, "")}/${relPath.replace(/^\/+/, "")}`;
  const name = relPath.split("/").filter(Boolean).pop() || relPath;
  return {
    id: `wref-${isDirectory ? "dir" : "file"}:${absPath}`,
    nodeId: `giteam://workspace/${encodeRefPath(relPath)}`,
    nodeType: isDirectory ? "workspace_dir" : "workspace_file",
    typeLabel: isDirectory ? "目录" : "工作区文件",
    label: name,
    snippet: [
      `path: ${absPath}`,
      `workspace_relative_path: ${relPath}`,
      `kind: ${isDirectory ? "directory" : "file"}`,
      isDirectory
        ? "content: use list/glob tools under this directory to inspect; do not guess contents"
        : "content: use file tools with the absolute path above to read; do not guess contents",
    ].join("\n"),
  };
}

/** 历史会话 → Composer chip（会话定位 + 最后一条用户意图摘要；agent 可继续追问或基于该上下文工作）。 */
export function sessionToGraphRef(session: {
  id: string;
  title: string;
  updatedAt: number;
  repoPath?: string;
}): GraphContextRef {
  const updated = session.updatedAt > 0 ? new Date(session.updatedAt).toISOString().slice(0, 10) : "";
  return {
    id: `sref-${session.id}`,
    nodeId: `giteam://session/${session.id}`,
    nodeType: "agent_session",
    typeLabel: "会话",
    label: session.title.trim() || "未命名会话",
    snippet: [
      `session_id: ${session.id}`,
      session.repoPath ? `workspace: ${session.repoPath}` : null,
      updated ? `updated: ${updated}` : null,
      "note: this references an existing conversation; if its details are needed, ask the user or inspect the workspace",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** 产物分类（§5.3 交付语义完善：过程文件不入产物；分类让「网页/应用」与文档/媒体各归其位）。 */
export const ARTIFACT_CATEGORIES = [
  { id: "all", label: "全部产物" },
  { id: "app", label: "网页 / 应用" },
  { id: "doc", label: "文档 / 表格" },
  { id: "media", label: "图片 / 媒体" },
] as const;

export type ArtifactCategory = (typeof ARTIFACT_CATEGORIES)[number]["id"];

const ARTIFACT_APP_EXTS = ["html", "htm", "gtable", "xlsx", "xls", "csv", "pptx", "ppt", "pdf", "docx"];
const ARTIFACT_MEDIA_EXTS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "mov", "webm", "mp3", "wav", "ogg", "m4a"];

export function artifactCategoryOf(row: LibraryFileRow): Exclude<ArtifactCategory, "all"> {
  const ext = row.ext.toLowerCase();
  if (ARTIFACT_MEDIA_EXTS.includes(ext)) return "media";
  if (ARTIFACT_APP_EXTS.includes(ext)) return "app";
  return "doc";
}

export function filterLibraryRefCandidates(
  rows: LibraryFileRow[],
  query: string,
  limit = 40
): LibraryFileRow[] {
  const q = query.trim().toLowerCase();
  const active = rows.filter((row) => !row.deleted);
  if (!q) return active;
  return active.filter(
    (row) => row.name.toLowerCase().includes(q) || row.path.toLowerCase().includes(q)
  ).slice(0, limit);
}
