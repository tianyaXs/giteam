import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  ChevronRight,
  Clock,
  Eye,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderClosed,
  FolderInput,
  FolderPlus,
  FolderSync,
  Globe,
  HardDrive,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Star,
  StarOff,
  Table2 as Table2Icon,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ARTIFACT_CATEGORIES,
  artifactCategoryOf,
  type ArtifactCategory,
} from "../../lib/resourceRefs";
import type { GitWorktreeFileContent } from "../../lib/types";
import { nextUntitledName } from "../../lib/untitledName";
import { handoffTargetToGraphRef } from "../../lib/resourceRefs";
import { cn } from "../../lib/utils";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../ui/context-menu";
import { LibraryShelfIcon } from "../icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { DocumentPreviewViewer } from "../git/DocumentPreviewViewer";
import { LibraryBitableEditor } from "./LibraryBitableEditor";
import { LibrarySheetEditor } from "./LibrarySheetEditor";
import { LibraryTipTapEditor } from "./LibraryTipTapEditor";

/** library_files 索引行（commands/library.rs LibraryFileRow 镜像）。 */
export type LibraryFileRow = {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  provenance: string;
  pinned: boolean;
  hiddenRecent: boolean;
  deleted: boolean;
  indexedAtMs: number;
  /** 「最近」打点（打开/内容变化；0=从未）。 */
  bumpedAtMs: number;
};

/** 「交给 Agent」投递载荷：App 据此创建资料库会话并直发（§6.3）。 */
export type LibraryHandoffPayload = {
  /** 会话标题（文件/目录展示名，不含后缀）；prompt 首行是任务描述，二者解耦。 */
  title: string;
  /** 任务文本（用户在对话框里可编辑的那段）；文件上下文走 graphRefs 引用通道。 */
  prompt: string;
  absPath: string;
  name: string;
  isDir: boolean;
  /** 文件引用 chip（GraphContextRef）：消息气泡上方 pill 展示 + 模型上下文块注入。
   *  prompt 只留任务文本，元数据不再以裸文本拼进正文（用户看到的不再是「提示词」）。 */
  graphRefs: import("../../lib/graphContextRefs").GraphContextRef[];
  /** 已有会话目标（路径 C）；缺省=新建资料库会话。投递=切会话+直发（运行中即排队）。 */
  targetSessionId?: string;
};

/** 「交给已有会话」候选（App 下发的会话摘要；子会话已剔除）。 */
export type HandoffSessionTarget = { id: string; title: string; repoPath?: string };

type LibraryGroup = "all" | "recent" | "pinned" | "artifacts" | "docs" | "trash";

const GROUPS: Array<{ id: LibraryGroup; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "all", label: "全部文件", icon: LibraryShelfIcon },
  { id: "recent", label: "最近", icon: Clock },
  { id: "pinned", label: "收藏", icon: Star },
  { id: "artifacts", label: "产物", icon: FolderClosed },
  { id: "docs", label: "文档", icon: FolderClosed },
  { id: "trash", label: "回收站", icon: Trash2 },
];

const PROVENANCE_BADGE: Record<string, string> = {
  user: "手动创建",
  upload: "上传",
  import: "导入",
  agent: "交付",
};

/** markdown：预览走富文本渲染，编辑走 BlockNote 块编辑器。 */
const MARKDOWN_EXTS = ["md", "markdown", "mdx"];

/** 文本白名单（与 commands/library.rs TEXT_EXTS 对齐；md 已单列）。 */
const TEXT_PREVIEW_EXTS = [
  "gtable", "txt", "tsv", "json", "yaml", "yml", "toml", "html", "htm", "org",
  "adoc", "log", "rs", "ts", "tsx", "js", "py", "go", "sh", "css",
];

/** 二进制预览白名单（与 commands/library.rs BINARY_PREVIEW_EXTS 对齐）。 */
const BINARY_PREVIEW_EXTS = [
  "pdf", "docx", "doc", "xls", "xlsx", "csv", "pptx", "ppt",
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg",
  "mp4", "mov", "webm", "mp3", "wav", "ogg", "m4a",
];

/** 可编辑格式：md 走 BlockNote；xlsx/csv 走 Univer；gtable 走多维表格编辑器（预览即编辑）。 */
const MD_EDITABLE = MARKDOWN_EXTS;
const SHEET_EDITABLE = ["xlsx", "xls", "csv"];
const BITABLE_EXTS = ["gtable"];
const HTML_EXTS = ["html", "htm"];

type PreviewPayload =
  | { kind: "text"; row: LibraryFileRow; content: string }
  | { kind: "binary"; row: LibraryFileRow; base64: string; mime: string };

/** 新建文档后打开预览所需的伪行（openPreview 只消费 path/ext/name）。 */
function pseudoRow(rel: string, ext: string): LibraryFileRow {
  return {
    path: rel,
    name: rel.split("/").pop() || rel,
    ext,
    size: 0,
    mtimeMs: Date.now(),
    provenance: "user",
    pinned: false,
    hiddenRecent: false,
    deleted: false,
    indexedAtMs: 0,
    bumpedAtMs: 0,
  };
}

/** 可编辑判定（xlsx/xls/csv 需切换编辑态；md/gtable 打开即编辑，不走 editing 开关）。 */
function canEditPreview(ext: string): boolean {
  return SHEET_EDITABLE.includes(ext);
}

/** 扩展名 → DocumentPreviewViewer previewKind。 */
function previewKindForExt(ext: string): NonNullable<GitWorktreeFileContent["previewKind"]> {
  if (ext === "pdf") return "pdf";
  if (ext === "docx" || ext === "doc") return "docx";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") return "spreadsheet";
  if (ext === "pptx" || ext === "ppt") return "slides";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].includes(ext)) return "image";
  return "document";
}

/** 文件类型视觉标识（对齐参考形态：多维表格绿 / 表格绿 / 文档蓝 / 网页橙 / Markdown 蓝灰）。 */
export function libraryFileVisual(ext: string): { Icon: typeof FileText; box: string; icon: string; kindLabel: string } {
  if (ext === "gtable") return { Icon: Table2Icon, box: "bg-emerald-500/15", icon: "text-emerald-500", kindLabel: "多维表格" };
  if (["xlsx", "xls", "csv"].includes(ext)) return { Icon: FileSpreadsheet, box: "bg-emerald-500/15", icon: "text-emerald-500", kindLabel: "表格" };
  if (HTML_EXTS.includes(ext)) return { Icon: Globe, box: "bg-orange-500/15", icon: "text-orange-500", kindLabel: "网页" };
  if (MARKDOWN_EXTS.includes(ext)) return { Icon: FileText, box: "bg-blue-500/15", icon: "text-blue-500", kindLabel: "文档" };
  if (["pdf", "doc", "docx", "ppt", "pptx"].includes(ext)) return { Icon: FileText, box: "bg-red-500/15", icon: "text-red-400", kindLabel: ext.toUpperCase() };
  if (TEXT_PREVIEW_EXTS.includes(ext)) return { Icon: FileCode2, box: "bg-violet-500/15", icon: "text-violet-400", kindLabel: "文本" };
  return { Icon: FileText, box: "bg-[var(--nav-item-hover-bg)]", icon: "text-[var(--text-secondary)]", kindLabel: ext ? ext.toUpperCase() : "文件" };
}

/** 文件名 → 展示标题：剥掉最后一个扩展名（列表/标题不露后缀，类型已由图标+副标题表达；与 useInlineTitle 同语义）。 */
function displayName(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

/** 列表行副标题：多维表格展示类型+体积（避免写死假字段名）；其余展示来源/路径。 */
function rowSubtitle(row: LibraryFileRow): string {
  if (row.ext === "gtable") {
    return `${libraryFileVisual(row.ext).kindLabel} · ${formatSize(row.size)}`;
  }
  if (row.path !== row.name) return row.path;
  return `${libraryFileVisual(row.ext).kindLabel} · ${PROVENANCE_BADGE[row.provenance] || row.provenance}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 目录树节点：从全量行的路径前缀推导（个人库体量下 O(n) 足够）。 */
type DirNode = { name: string; rel: string; children: DirNode[] };

function buildDirTree(paths: string[]): DirNode[] {
  const root: DirNode = { name: "", rel: "", children: [] };
  for (const path of paths) {
    const segments = path.split("/");
    // 最后一段是文件名，只取目录段；沿路径逐层下钻挂载（只在根层找会令深层组与顶层平级）。
    let parent = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const rel = segments.slice(0, i + 1).join("/");
      let node = parent.children.find((child) => child.rel === rel);
      if (!node) {
        node = { name: segments[i], rel, children: [] };
        parent.children.push(node);
      }
      parent = node;
    }
  }
  const sort = (nodes: DirNode[]): DirNode[] => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
    for (const node of nodes) sort(node.children);
    return nodes;
  };
  return sort(root.children);
}

function renderTreeNodes(
  nodes: DirNode[],
  depth: number,
  openSet: Set<string>,
  selectedDir: string,
  onToggle: (rel: string) => void,
  onSelect: (rel: string) => void,
  onContext: (event: React.MouseEvent, rel: string) => void,
  /** 内联新建子分组（可选）：parent=挂在哪个 rel 下，渲染行内输入框在展开子层首位。 */
  inlineNew?: { parent: string } | null,
  onInlineSubmit?: (name: string) => void,
  onInlineCancel?: () => void
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (const node of nodes) {
    const open = openSet.has(node.rel);
    out.push(
      <button
        key={node.rel}
        type="button"
        onClick={() => {
          // 箭头=纯折叠开关（VS Code 范式：不切视图）；行点击=选中并确保展开。
          if (selectedDir === node.rel) onSelect("");
          else onSelect(node.rel);
          if (!open) onToggle(node.rel);
        }}
        onContextMenu={(event) => onContext(event, node.rel)}
        className={cn(
          "group/treenode flex w-full items-center gap-1 rounded-lg py-1.5 pr-2 text-left text-[13px]",
          selectedDir === node.rel
            ? "bg-[var(--nav-item-active-bg)] text-[var(--nav-icon-active)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
        )}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        <ChevronRight
          className={cn("size-3.5 shrink-0 rounded transition-transform hover:bg-[var(--nav-item-hover-bg)]", open && "rotate-90")}
          aria-hidden
          onClick={(event) => {
            // 箭头独立接管折叠：阻止冒泡到行（行点击=选中语义），视图不漂移。
            event.stopPropagation();
            onToggle(node.rel);
          }}
        />
        <span className="truncate">{node.name}</span>
      </button>
    );
    const inlineHere = inlineNew && inlineNew.parent === node.rel;
    if (open && (node.children.length > 0 || inlineHere)) {
      out.push(...renderTreeNodes(node.children, depth + 1, openSet, selectedDir, onToggle, onSelect, onContext, inlineNew, onInlineSubmit, onInlineCancel));
      if (inlineHere && onInlineSubmit && onInlineCancel) {
        out.push(
          <InlineGroupInput
            key={`${node.rel}/__inline_new`}
            depth={depth + 1}
            onSubmit={onInlineSubmit}
            onCancel={onInlineCancel}
          />
        );
      }
    }
  }
  return out;
}

/** 树内行内新建分组输入框（VS Code 同款交互）：Enter 确认/Esc 取消/失焦取消；自动聚焦。
 *  非受控（打字 state 锁在组件内，仅提交时上报）——受控会令每个键全量重渲染 LibraryView 卡顿。 */
function InlineGroupInput(props: {
  depth: number;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef("");
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const submit = () => {
    const name = valueRef.current.trim();
    if (name) props.onSubmit(name);
    else props.onCancel();
  };
  return (
    <div className="flex items-center gap-1 py-0.5 pr-2" style={{ paddingLeft: 8 + props.depth * 14 }}>
      <FolderPlus className="size-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      <input
        ref={inputRef}
        defaultValue=""
        onChange={(event) => { valueRef.current = event.target.value; }}
        onKeyDown={(event) => {
          // IME 守卫（项目铁律）：组合输入中的 Enter 是选字不是提交。
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") { event.preventDefault(); submit(); }
          if (event.key === "Escape") props.onCancel();
        }}
        onBlur={props.onCancel}
        placeholder="分组名称"
        // 幽灵输入（Notion/VS Code 同款）：无框、与树文本同字号同色，仅极淡底线示意可编辑。
        className="min-w-0 flex-1 rounded border-b border-[var(--chrome-line)] bg-transparent px-0.5 py-0.5 text-[13px] text-[var(--text)] outline-none focus:border-[var(--text-tertiary)]"
      />
    </div>
  );
}

/** 文件右键菜单内容（radix ContextMenuItem）：原手造 fixed 菜单的声明式重写，条目语义不变。 */
function FileContextMenuContent(props: {
  row: LibraryFileRow;
  inRecent: boolean;
  onClose: () => void;
  actions: {
    onOpenSystem: () => void;
    onTogglePin: () => void;
    onRemoveRecent: () => void;
    onHandoff: () => void;
    onRename: () => void;
    onMove: () => void;
    onDelete: () => void;
    onRestore: () => void;
    onPurge: () => void;
  };
}) {
  if (props.row.deleted) {
    return (
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onRestore(); }}>
          <Undo2 className="size-3.5 shrink-0" aria-hidden />还原
        </ContextMenuItem>
        <ContextMenuItem className="text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" onSelect={() => { props.onClose(); props.actions.onPurge(); }}>
          <Trash2 className="size-3.5 shrink-0" aria-hidden />彻底删除
        </ContextMenuItem>
      </ContextMenuContent>
    );
  }
  return (
    <ContextMenuContent>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onOpenSystem(); }}>
        <ExternalLink className="size-3.5 shrink-0" aria-hidden />系统打开
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onTogglePin(); }}>
        {props.row.pinned
          ? (<><StarOff className="size-3.5 shrink-0" aria-hidden />取消收藏</>)
          : (<><Star className="size-3.5 shrink-0" aria-hidden />收藏</>)}
      </ContextMenuItem>
      {props.inRecent ? (
        <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onRemoveRecent(); }}>
          <Eye className="size-3.5 shrink-0" aria-hidden />从最近移除
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onHandoff(); }}>
        <Send className="size-3.5 shrink-0" aria-hidden />交给 Agent
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onRename(); }}>
        <Pencil className="size-3.5 shrink-0" aria-hidden />重命名
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onMove(); }}>
        <FolderSync className="size-3.5 shrink-0" aria-hidden />移动到分组
      </ContextMenuItem>
      <ContextMenuItem className="text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" onSelect={() => { props.onClose(); props.actions.onDelete(); }}>
        <Trash2 className="size-3.5 shrink-0" aria-hidden />删除
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

/** 目录右键菜单内容：分组类动作（新建/上传/重命名/删除），收件箱不渲染删除。 */
function DirContextMenuContent(props: {
  rel: string;
  onClose: () => void;
  actions: {
    onNewDoc: () => void;
    onNewTable: () => void;
    onNewSubgroup: () => void;
    onUpload: () => void;
    onRename: () => void;
    onDelete: () => void;
  };
}) {
  return (
    <ContextMenuContent>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onNewDoc(); }}>
        <FileText className="size-3.5 shrink-0" aria-hidden />新建文档
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onNewTable(); }}>
        <Table2Icon className="size-3.5 shrink-0" aria-hidden />新建多维表格
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onNewSubgroup(); }}>
        <FolderPlus className="size-3.5 shrink-0" aria-hidden />新建分组
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onUpload(); }}>
        <Upload className="size-3.5 shrink-0" aria-hidden />上传文件
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => { props.onClose(); props.actions.onRename(); }}>
        <Pencil className="size-3.5 shrink-0" aria-hidden />重命名
      </ContextMenuItem>
      {props.rel === "收件箱" ? null : (
        <ContextMenuItem className="text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" onSelect={() => { props.onClose(); props.actions.onDelete(); }}>
          <Trash2 className="size-3.5 shrink-0" aria-hidden />删除
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  );
}

/** 轻量输入对话框（重命名/新建共用；KISS：单输入 + 确认/取消）。 */
function InputDialog(props: {
  title: string;
  initial?: string;
  confirmLabel: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(props.initial || "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30" onMouseDown={props.onClose}>
      <div
        className="w-80 rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-4 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-3 text-[13px] font-semibold">{props.title}</div>
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            // IME 守卫（项目铁律）：组合输入中的 Enter 是选字不是提交。
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && value.trim()) props.onConfirm(value.trim());
            if (event.key === "Escape") props.onClose();
          }}
          className="mb-3 w-full rounded-lg border border-[var(--chrome-line)] bg-transparent px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--nav-icon-active)]"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={props.onClose} className="rounded-lg px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text)]">
            取消
          </button>
          <button
            type="button"
            disabled={!value.trim()}
            onClick={() => props.onConfirm(value.trim())}
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[12px] text-white disabled:opacity-40"
          >
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 单选圆点（分组选择器/移动对话框共用）。 */
function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      className={cn(
        "flex size-3.5 shrink-0 items-center justify-center rounded-full border",
        selected ? "border-[var(--nav-icon-active)]" : "border-[var(--chrome-line)]"
      )}
      aria-hidden
    >
      {selected ? <span className="size-1.5 rounded-full bg-[var(--nav-icon-active)]" /> : null}
    </span>
  );
}

/** 移动到分组对话框：单选分组列表（根目录 + 库内全部分组），当前分组预选中。
 *  分组从文件系统直读（library_groups，含空组）——索引只存文件行，
 *  dirTree（文件路径推导）会让空分组隐身。同名冲突/同分组=后端 library_move 校验。 */
function MoveToGroupDialog(props: {
  row: LibraryFileRow;
  groups: DirNode[];
  onConfirm: (targetDir: string) => void;
  onClose: () => void;
  /** 内联新建失败时把错误冒泡到 LibraryView 的 setError。 */
  onGroupError?: (message: string) => void;
}) {
  const currentDir = props.row.path.includes("/")
    ? props.row.path.slice(0, props.row.path.lastIndexOf("/"))
    : "";
  const [selected, setSelected] = useState(currentDir);
  // 文件系统权威列表；加载失败/未返回时降级 dirTree（至少有非空分组）。
  const [fsGroups, setFsGroups] = useState<string[] | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const reloadGroups = useCallback(async () => {
    try {
      const groups = await invoke<string[]>("library_groups");
      setFsGroups(groups);
    } catch { /* 保留现状（降级 dirTree） */ }
  }, []);
  useEffect(() => {
    let cancelled = false;
    invoke<string[]>("library_groups")
      .then((groups) => { if (!cancelled) setFsGroups(groups); })
      .catch(() => { /* 降级 dirTree */ });
    return () => { cancelled = true; };
  }, []);
  /** 内联新建分组：`名称` 或 `父组/名称`（斜杠=一次建深层）；成功即选中。
   *  空父级组由 library_create_group 逐级建（fs::create_dir_all）。 */
  const createGroupInline = useCallback(async () => {
    const name = newGroupName.trim().replace(/^\/+|\/+$/g, "");
    if (!name || creatingGroup) return;
    setCreatingGroup(true);
    try {
      const slashIdx = name.lastIndexOf("/");
      const parent = slashIdx > 0 ? name.slice(0, slashIdx) : null;
      const leaf = slashIdx > 0 ? name.slice(slashIdx + 1) : name;
      await invoke("library_create_group", { parent, name: leaf });
      await reloadGroups();
      setSelected((prev) => (parent && prev === name ? prev : name));
      setNewGroupName("");
    } catch (e) {
      props.onGroupError?.(String(e));
    } finally {
      setCreatingGroup(false);
    }
  }, [newGroupName, creatingGroup, reloadGroups, props]);
  const flat = useMemo(() => {
    if (fsGroups) {
      return fsGroups
        .filter((rel) => rel !== currentDir)
        .map((rel) => ({ rel, name: rel.split("/").pop() || rel, depth: rel.split("/").length - 1, disabled: false }));
    }
    const out: Array<{ rel: string; name: string; depth: number; disabled: boolean }> = [];
    const walk = (nodes: DirNode[], depth: number) => {
      for (const node of nodes) {
        if (node.rel !== currentDir) out.push({ rel: node.rel, name: node.name, depth, disabled: false });
        walk(node.children, depth + 1);
      }
    };
    walk(props.groups, 1);
    return out;
  }, [fsGroups, props.groups, currentDir]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30" onMouseDown={props.onClose}>
      <div
        className="w-80 rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-4 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-3 text-[13px] font-semibold">移动「{props.row.name}」到分组</div>
        <div className="mb-3 max-h-64 overflow-auto rounded-lg border border-[var(--chrome-line)]">
          <button
            type="button"
            disabled={currentDir === ""}
            onClick={() => setSelected("")}
            className={cn(
              "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors",
              currentDir === ""
                ? "text-[var(--text-secondary)] opacity-50"
                : selected === ""
                  ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
            )}
            title={currentDir === "" ? "当前所在分组" : "（根目录）"}
          >
            <RadioDot selected={selected === "" && currentDir !== ""} />
            <FolderClosed className="size-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden />
            <span className="min-w-0 truncate">（根目录）</span>
          </button>
          {flat.map((item) => (
            <button
              key={item.rel}
              type="button"
              onClick={() => setSelected(item.rel)}
              className={cn(
                "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors",
                selected === item.rel
                  ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
              )}
              style={{ paddingLeft: `${10 + item.depth * 16}px` }}
              title={item.rel}
            >
              <RadioDot selected={selected === item.rel} />
              <FolderClosed className="size-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden />
              <span className="min-w-0 truncate">{item.name}</span>
            </button>
          ))}
        </div>
        <div className="mb-3 flex items-center gap-2">
          <input
            value={newGroupName}
            onChange={(event) => setNewGroupName(event.target.value)}
            onKeyDown={(event) => {
              // IME 守卫（项目铁律）：组合输入中的 Enter 是选字不是提交。
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                void createGroupInline();
              }
              if (event.key === "Escape") props.onClose();
            }}
            placeholder="新建分组（父组/名称 可建子组）"
            className="min-w-0 flex-1 rounded-lg border border-[var(--chrome-line)] bg-transparent px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--nav-icon-active)]"
          />
          <button
            type="button"
            disabled={!newGroupName.trim() || creatingGroup}
            onClick={() => void createGroupInline()}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-[var(--chrome-line)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text)] disabled:opacity-40"
          >
            {creatingGroup
              ? <Loader2 className="size-3.5 animate-spin" aria-hidden />
              : <FolderPlus className="size-3.5" aria-hidden />}
            新建
          </button>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={props.onClose} className="rounded-lg px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text)]">
            取消
          </button>
          <button
            type="button"
            disabled={selected === currentDir}
            onClick={() => props.onConfirm(selected)}
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[12px] text-white disabled:opacity-40"
          >
            移动
          </button>
        </div>
      </div>
    </div>
  );
}

/** 「交给 Agent」对话框（§6.3）：任务模板预填 + 新会话投递；元数据包附在 prompt（§2.5 手术式上下文）。 */
function HandoffDialog(props: {
  target: { name: string; absPath: string; isDir: boolean };
  metaLines: string[];
  /** 库根（绝对路径）：引用 chip 的 giteam://file/ URI 从 absPath 剥根推导。 */
  libraryRoot: string;
  /** 预填任务（如文档选中段改写）。 */
  initialTask?: string;
  /** 已有会话候选（路径 C，§6.3）；缺省=只有新会话。 */
  sessions?: HandoffSessionTarget[];
  onClose: () => void;
  onSubmit: (payload: LibraryHandoffPayload) => void;
}) {
  const { target } = props;
  const [task, setTask] = useState(() =>
    props.initialTask ??
    (target.isDir
      ? `整理此目录：审查分组与命名，重组不合理之处，补全各组 README.md，先给出方案再执行`
      : `阅读此文件并总结要点，告诉我你的建议`)
  );
  // 目标模式："new" = 新建资料库会话；否则为已有会话 id。
  const [targetMode, setTargetMode] = useState<"new" | string>("new");
  const orderedSessions = useMemo(() => {
    const list = props.sessions || [];
    // 资料库会话优先（§6.3），其余按最近更新。
    return [...list].sort((a, b) => {
      const aLib = a.repoPath?.endsWith("/library") ? 1 : 0;
      const bLib = b.repoPath?.endsWith("/library") ? 1 : 0;
      return bLib - aLib;
    });
  }, [props.sessions]);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    areaRef.current?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30" onMouseDown={props.onClose}>
      <div
        className="w-[440px] rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-4 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-1 text-[13px] font-semibold">交给 Agent{target.isDir ? "（整理此目录）" : ""}</div>
        <div className="mb-3 truncate text-[11px] text-[var(--text-tertiary)]">{target.absPath}</div>
        {orderedSessions.length > 0 ? (
          <div className="mb-2">
            <div className="mb-1 text-[11px] text-[var(--text-tertiary)]">投递目标</div>
            <div className="max-h-28 overflow-y-auto rounded-lg border border-[var(--chrome-line)] p-1">
              <button
                type="button"
                onClick={() => setTargetMode("new")}
                className={cn(
                  "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[12px]",
                  targetMode === "new" ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]" : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
                )}
              >
                <FilePlus2 className="size-3 shrink-0" aria-hidden />新建资料库会话
              </button>
              {orderedSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => setTargetMode(session.id)}
                  className={cn(
                    "flex w-full items-center gap-1.5 truncate rounded-md px-2 py-1 text-left text-[12px]",
                    targetMode === session.id ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]" : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
                  )}
                >
                  <Send className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{session.title || "未命名会话"}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <textarea
          ref={areaRef}
          value={task}
          onChange={(event) => setTask(event.target.value)}
          rows={4}
          className="mb-3 w-full resize-none rounded-lg border border-[var(--chrome-line)] bg-transparent px-2.5 py-2 text-[13px] outline-none focus:border-[var(--nav-icon-active)]"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={props.onClose} className="rounded-lg px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text)]">
            取消
          </button>
          <button
            type="button"
            disabled={!task.trim()}
            onClick={() =>
              props.onSubmit({
                // 会话标题=目标展示名（不含后缀）；文件上下文以引用 chip 呈现
                // （气泡 pill + 模型上下文块），prompt 只留任务文本本身。
                title: displayName(target.name),
                prompt: task.trim(),
                absPath: target.absPath,
                name: target.name,
                isDir: target.isDir,
                graphRefs: [handoffTargetToGraphRef({
                  absPath: target.absPath,
                  name: target.name,
                  isDir: target.isDir,
                  libraryRoot: props.libraryRoot,
                  metaLines: props.metaLines
                })],
                targetSessionId: targetMode === "new" ? undefined : targetMode,
              })
            }
            className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[12px] text-white disabled:opacity-40"
          >
            <Send className="size-3.5" aria-hidden />
            发送
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 「资料」视图（docs/plans/2026-12-16-library-materials-module.md §6）。
 * 左栏固定组 + 多级目录树（D2）+ 来源过滤；主区列表 + 文本预览 + 右键操作
 * + 「交给 Agent」。文件操作走 commands/library.rs；索引刷新靠 watcher 事件。
 */
export function LibraryView(props: {
  onHandToAgent?: (payload: LibraryHandoffPayload) => void;
  /** `giteam://file/` 链接跳转目标（库内相对路径）：命中高亮滚动，未命中提示。 */
  focusPath?: string;
  /** 「交给已有会话」候选（App 下发的主会话摘要，路径 C）。 */
  handoffSessions?: HandoffSessionTarget[];
}) {
  const [root, setRoot] = useState("");
  const [rows, setRows] = useState<LibraryFileRow[]>([]);
  const [group, setGroup] = useState<LibraryGroup>("all");
  const [artifactCategory, setArtifactCategory] = useState<ArtifactCategory>("all");
  const [provenance, setProvenance] = useState<"all" | "upload" | "agent">("all");
  const [booting, setBooting] = useState(true);
  const [rescanning, setRescanning] = useState(false);
  const [error, setError] = useState("");
  const [dirPrefix, setDirPrefix] = useState("");
  const [highlightPath, setHighlightPath] = useState("");
  const [notFound, setNotFound] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchRows, setSearchRows] = useState<LibraryFileRow[] | null>(null);
  const [openDirs, setOpenDirs] = useState<Set<string>>(new Set());
  // 树内联新建子分组：值非空=在 parentRel 节点下显示行内输入框（Enter 确认/Esc·失焦取消）。
  const [inlineNewGroup, setInlineNewGroup] = useState<{ parent: string } | null>(null);
  // 右键菜单目标（radix ContextMenu 接管坐标/开闭/键盘；这里只存数据目标）。
  const [menuRow, setMenuRow] = useState<LibraryFileRow | null>(null);
  const [dirMenuRel, setDirMenuRel] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: "rename"; row: LibraryFileRow }
    | { kind: "move"; row: LibraryFileRow }
    | { kind: "handoff"; target: { name: string; absPath: string; isDir: boolean }; initialTask?: string }
    | null
  >(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [editing, setEditing] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const unlistenRef = useRef<UnlistenFn | null>(null);

  const refreshList = useCallback(async () => {
    try {
      const result = await invoke<LibraryFileRow[]>("library_list", {
        group: "all",
        provenance: "all",
        sort: "mtime",
        limit: 5000,
      });
      setRows(result);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // 首次挂载：引导根目录 → 全量对账 → 启动 watcher。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rootPath = await invoke<string>("library_bootstrap");
        if (cancelled) return;
        setRoot(rootPath);
        await invoke<number>("library_rescan");
        await invoke("library_watch_start");
        if (cancelled) return;
        await refreshList();
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // watcher 变更 → 对账 + 重拉（防抖合批由后端完成）。
  useEffect(() => {
    let active = true;
    void listen<number>("giteam://library-changed", () => {
      if (!active) return;
      void invoke<number>("library_rescan").then(refreshList).catch(() => { });
    }).then((unlisten) => {
      if (!active) {
        unlisten();
        return;
      }
      unlistenRef.current = unlisten;
    });
    return () => {
      active = false;
      unlistenRef.current?.();
      unlistenRef.current = null;
    };
  }, [refreshList]);

  // FTS 搜索（防抖 300ms）：有查询词时结果覆盖当前列表（PR6）。
  useEffect(() => {
    const query = searchInput.trim();
    if (!query) {
      setSearchRows(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void invoke<LibraryFileRow[]>("library_search", { query, limit: 300 })
        .then((result) => setSearchRows(result))
        .catch((e) => setError(String(e)));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // 主区列表：目录选中时按 dir: 前缀查询，固定组按组查询（都吃来源过滤）。
  const listRows = useMemo(() => {
    if (searchRows) {
      return searchRows.filter((row) => provenance === "all" || row.provenance === provenance);
    }
    const matchGroup = (row: LibraryFileRow): boolean => {
      if (dirPrefix) {
        return !row.deleted && row.path.startsWith(`${dirPrefix}/`);
      }
      switch (group) {
        case "recent":
          // 最近（PR6）：打开/内容变化打过点的活跃文件；「从最近移除」= hiddenRecent 位。
          return !row.deleted && !row.hiddenRecent && row.bumpedAtMs > 0;
        case "pinned":
          return row.pinned && !row.deleted;
        case "artifacts":
          return row.provenance === "agent" && !row.deleted;
        case "docs":
          return (
            !row.deleted &&
            ["user", "upload", "import"].includes(row.provenance) &&
            ["md", "markdown", "txt", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pdf", "csv", "tsv", "pages", "numbers", "key", "html", "htm", "org", "adoc"].includes(row.ext)
          );
        case "trash":
          return row.deleted;
        default:
          return !row.deleted;
      }
    };
    const matchProvenance = (row: LibraryFileRow): boolean =>
      provenance === "all" || row.provenance === provenance;
    const sorted = rows
      .filter((row) => matchGroup(row) && matchProvenance(row))
      .filter((row) => group === "artifacts" && artifactCategory !== "all" ? artifactCategoryOf(row) === artifactCategory : true);
    if (group === "recent") {
      // 最近组按打点时间降序，收藏位不参与置顶（§5.3）。
      return sorted.sort((a, b) => b.bumpedAtMs - a.bumpedAtMs);
    }
    return sorted.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path));
  }, [rows, group, artifactCategory, provenance, dirPrefix, searchRows]);

  // 侧栏目录树：文件系统权威（library_groups 含空组）——README 不再自动生成后，
  // 「文件路径推导」会让空分组从树上隐身（选目录类数据必须读文件系统权威）。
  const [fsGroupPaths, setFsGroupPaths] = useState<string[]>([]);
  const refreshFsGroups = useCallback(async () => {
    try {
      setFsGroupPaths(await invoke<string[]>("library_groups"));
    } catch { /* 静默：保留上次列表 */ }
  }, []);
  useEffect(() => {
    void refreshFsGroups();
  }, [refreshFsGroups, rows]);
  const dirTree = useMemo(() => buildDirTree(fsGroupPaths.map((rel) => `${rel}/.keep`)), [fsGroupPaths]);
  // 目录动作（删除/建组）后的显式刷新：空组删建不产生索引行变化（rows 不动），effect 不触发，
  // 树会停留在旧列表——文件系统权威列表必须在这些动作后主动重拉。
  const refreshGroupsAfterAction = useCallback(() => {
    void refreshFsGroups();
  }, [refreshFsGroups]);

  // giteam://file/ 跳转：命中 → 切到父目录视图 + 高亮滚动；未命中 → 提示（§6.4 读侧）。
  useEffect(() => {
    const target = (props.focusPath || "").trim();
    if (!target) return;
    const hit = rows.find((row) => row.path === target);
    if (!hit) {
      setNotFound(target);
      const timer = window.setTimeout(() => setNotFound(""), 4000);
      return () => window.clearTimeout(timer);
    }
    setNotFound("");
    setHighlightPath(target);
    const parent = target.includes("/") ? target.slice(0, target.lastIndexOf("/")) : "";
    setDirPrefix(parent);
    setGroup("all");
    const timer = window.setTimeout(() => {
      document.querySelector(`[data-library-path="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "center" });
    }, 120);
    const clear = window.setTimeout(() => setHighlightPath(""), 3200);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [props.focusPath, rows]);

  const runAction = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await action();
        await invoke<number>("library_rescan");
        await refreshList();
        setError("");
      } catch (e) {
        setError(String(e));
      } finally {
        setBusy(false);
      }
    },
    [refreshList]
  );

  const openPreview = useCallback(async (row: LibraryFileRow) => {
    setEditing(false);
    try {
      const ext = row.ext;
      if (MARKDOWN_EXTS.includes(ext)) {
        const content = await invoke<string>("library_read_text", { path: row.path });
        setPreview({ kind: "text", row, content });
        return;
      }
      if (TEXT_PREVIEW_EXTS.includes(ext)) {
        const content = await invoke<string>("library_read_text", { path: row.path });
        setPreview({ kind: "text", row, content });
        return;
      }
      if (BINARY_PREVIEW_EXTS.includes(ext)) {
        const content = await invoke<{ base64: string; mime: string }>("library_read_binary", { path: row.path });
        setPreview({ kind: "binary", row, base64: content.base64, mime: content.mime });
        return;
      }
      // 白名单外：走系统打开。
      await invoke("open_local_path", { path: `${root}/${row.path}` }).catch((e) => setError(String(e)));
    } catch {
      // 非文本/超大：走系统打开（右侧面板承载白名单内预览，§6.1）。
      await invoke("open_local_path", { path: `${root}/${row.path}` }).catch((e) => setError(String(e)));
    }
  }, [root]);

  const absOf = useCallback((rel: string) => `${root}/${rel}`, [root]);

  /** 新建后直达右侧预览（内容直接可见；多维表格与 Markdown 打开即编辑）。 */
  const openCreated = useCallback(
    async (rel: string, ext: string) => {
      await openPreview(pseudoRow(rel, ext));
    },
    [openPreview]
  );

  /** 新建免命名（对齐参考形态）：自动分配未占用名称直开右侧预览，标题在大标题就地改并落盘改名。
   *  dirOverride=目录右键入口的落点（该分组）；缺省=当前视图分组（选中分组即操作上下文）。
   *  成功后视图切到落点分组+树展开链路+高亮新文件——归属立刻可见，杜绝「建完不知道去哪了」。 */
  const createUntitled = useCallback(
    async (kind: "md" | "gtable", dirOverride?: string) => {
      if (busy) return;
      const targetDir = dirOverride !== undefined ? dirOverride : dirPrefix;
      const base = kind === "gtable" ? "未命名表格" : "未命名文档";
      const name = nextUntitledName(
        rows.map((row) => row.path),
        targetDir,
        base,
        kind === "gtable" ? ".gtable" : ".md"
      );
      try {
        const rel = await invoke<string>("library_create_doc", { dir: targetDir || null, name, kind });
        await runAction(async () => { });
        if (targetDir) {
          // 视图对齐落点：选中态与树展开一致（父链全展开），列表直接落在该分组。
          setGroup("all");
          setDirPrefix(targetDir);
          setOpenDirs((prev) => {
            const next = new Set(prev);
            const parts = targetDir.split("/");
            for (let i = 1; i <= parts.length; i += 1) next.add(parts.slice(0, i).join("/"));
            return next;
          });
          setHighlightPath(rel);
          window.setTimeout(() => setHighlightPath(""), 3200);
        }
        await openCreated(rel, kind);
      } catch (e) {
        setError(String(e));
      }
    },
    [busy, dirPrefix, rows, openCreated, runAction]
  );

  /** 上传入库（新建菜单与工具条共用单点）：弹选文件 → 复制入库并标注来源。 */
  const uploadIntoLibrary = useCallback(
    (provenance: "upload" | "import") => {
      void (async () => {
        try {
          const sources = await invoke<string[]>("library_pick_files");
          if (sources.length === 0) return;
          await runAction(() => invoke("library_upload", { sourcePaths: sources, targetDir: dirPrefix || null, provenance }));
        } catch (e) {
          setError(String(e));
        }
      })();
    },
    [dirPrefix, runAction]
  );

  const metaLinesFor = useCallback(
    (target: { row?: LibraryFileRow; rel?: string }): string[] => {
      if (target.row) {
        const row = target.row;
        const groupDir = row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "（根目录）";
        const siblings = rows.filter((item) => !item.deleted && item.path !== row.path && item.path.slice(0, item.path.lastIndexOf("/")) === (groupDir === "（根目录）" ? "" : groupDir));
        return [
          `- 类型：${row.ext || "无扩展名"} · ${formatSize(row.size)}`,
          `- 来源：${PROVENANCE_BADGE[row.provenance] || row.provenance}`,
          `- 所在分组：${groupDir}`,
          siblings.length > 0 ? `- 同分组相关文件：${siblings.slice(0, 5).map((s) => s.name).join("、")}${siblings.length > 5 ? ` 等 ${siblings.length} 个` : ""}` : "- 同分组无其他文件",
          `- 绝对路径：${absOf(row.path)}`,
        ];
      }
      const rel = target.rel || "";
      const children = rows.filter((item) => !item.deleted && item.path.startsWith(`${rel}/`));
      return [
        `- 类型：目录（${children.length} 个文件）`,
        children.length > 0 ? `- 内容概览：${children.slice(0, 6).map((c) => c.path.slice(rel.length + 1)).join("、")}${children.length > 6 ? ` 等 ${children.length} 个` : ""}` : "- 目录为空",
        `- 绝对路径：${absOf(rel)}`,
      ];
    },
    [rows, absOf]
  );

  const rescan = useCallback(async () => {
    setRescanning(true);
    try {
      await invoke<number>("library_rescan");
      await refreshList();
    } catch (e) {
      setError(String(e));
    } finally {
      setRescanning(false);
    }
  }, [refreshList]);

  const togglePin = useCallback(
    (row: LibraryFileRow) => {
      void runAction(async () => {
        await invoke("library_pin", { path: row.path, on: !row.pinned });
        setRows((prev) => prev.map((item) => (item.path === row.path ? { ...item, pinned: !item.pinned } : item)));
      });
    },
    [runAction]
  );

  return (
    <div className="library-root relative flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* 左栏：新建入口 + 固定组 + 多级目录树 + 来源过滤 */}
      <aside className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--chrome-line)] p-3">
        {/* 新建入口（常驻主按钮 + 下拉菜单，对齐参考形态；动作落点跟随当前目录视图。产物组由 agent 交付产生、回收站只提供还原/彻底删除——两者不提供创建/上传入口） */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={busy || group === "artifacts" || group === "trash"}
              title={group === "artifacts" || group === "trash" ? "该视图为系统视图，不支持新建" : undefined}
              className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--nav-icon-active)] px-2.5 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:text-[var(--bg)]"
            >
              <Plus className="size-4" aria-hidden />新建
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuItem
              onClick={() => {
                void createUntitled("md");
              }}
            >
              <FilePlus2 className="size-4 shrink-0 text-[var(--text-secondary)]" aria-hidden />文档
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                void createUntitled("gtable");
              }}
            >
              <Table2Icon className="size-4 shrink-0 text-emerald-500" aria-hidden />多维表格
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => uploadIntoLibrary("upload")}>
              <Upload className="size-4 shrink-0 text-[var(--text-secondary)]" aria-hidden />上传文件
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => uploadIntoLibrary("import")}>
              <FolderInput className="size-4 shrink-0 text-[var(--text-secondary)]" aria-hidden />从工作区添加
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                // 行内建组：dirPrefix 非空=在该目录下（自动展开）；空=树根层。视图不在目录树时落根层。
                const parent = dirPrefix;
                if (parent) setOpenDirs((prev) => new Set(prev).add(parent));
                setInlineNewGroup({ parent });
              }}
            >
              <FolderPlus className="size-4 shrink-0 text-[var(--text-secondary)]" aria-hidden />新建分组
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {GROUPS.map((item) => {
          const Icon = item.icon;
          const selected = group === item.id && !dirPrefix;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setGroup(item.id);
                setDirPrefix("");
              }}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
                selected
                  ? "bg-[var(--nav-item-active-bg)] text-[var(--nav-icon-active)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {item.label}
            </button>
          );
        })}
        {dirTree.length > 0 || inlineNewGroup?.parent === "" ? (
          <div className="mb-1 mt-3 px-2.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">分组</div>
        ) : null}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div>
        {renderTreeNodes(
          dirTree,
          0,
          openDirs,
          dirPrefix,
          (rel) =>
            setOpenDirs((prev) => {
              const next = new Set(prev);
              if (next.has(rel)) next.delete(rel);
              else next.add(rel);
              return next;
            }),
          (rel) => {
            // rel 为空=取消树选中，视图回「全部文件」（GROUPS 高亮自动恢复）。
            setDirPrefix(rel);
            setGroup("all");
          },
          (_event, rel) => {
            setDirMenuRel(rel);
          },
          inlineNewGroup,
          (name: string) => {
            // 提交：parent 为空=根层建组；成功后刷新树并保持视图（name 由行内组件非受控上报）。
            const target = inlineNewGroup;
            if (!target) return;
            void runAction(() => invoke("library_create_group", { parent: target.parent || null, name })).then(() => {
              setInlineNewGroup(null);
              refreshGroupsAfterAction();
              // 建在当前视图目录下时保持选中，用户立即看到新组内容区。
              setDirPrefix(target.parent);
              setGroup("all");
            });
          },
          () => setInlineNewGroup(null)
        )}
        {inlineNewGroup?.parent === "" ? (
          <InlineGroupInput
            depth={0}
            onSubmit={(name) => {
              void runAction(() => invoke("library_create_group", { parent: null, name })).then(() => {
                setInlineNewGroup(null);
                refreshGroupsAfterAction();
              });
            }}
            onCancel={() => setInlineNewGroup(null)}
          />
        ) : null}
            </div>
          </ContextMenuTrigger>
          {dirMenuRel ? (
            <DirContextMenuContent
              rel={dirMenuRel}
              onClose={() => setDirMenuRel(null)}
              actions={{
                onNewDoc: () => { void createUntitled("md", dirMenuRel); },
                onNewTable: () => { void createUntitled("gtable", dirMenuRel); },
                onNewSubgroup: () => {
                  setOpenDirs((prev) => new Set(prev).add(dirMenuRel));
                  setInlineNewGroup({ parent: dirMenuRel });
                },
                onUpload: () => {
                  void (async () => {
                    try {
                      const sources = await invoke<string[]>("library_pick_files");
                      if (sources.length === 0) return;
                      await runAction(() => invoke("library_upload", { sourcePaths: sources, targetDir: dirMenuRel || null }));
                    } catch (e) {
                      setError(String(e));
                    }
                  })();
                },
                onRename: () => {
                  const rel = dirMenuRel;
                  const name = window.prompt("重命名分组", rel.split("/").pop() || "");
                  if (name) void runAction(() => invoke("library_rename", { path: rel, newName: name })).then(() => refreshGroupsAfterAction());
                },
                onDelete: () => {
                  void runAction(() => invoke("library_trash", { path: dirMenuRel })).then(() => refreshGroupsAfterAction());
                },
              }}
            />
          ) : null}
        </ContextMenu>
        <div className="mb-1 mt-3 px-2.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">来源</div>
        {(
          [
            { id: "all", label: "全部" },
            { id: "upload", label: "上传" },
            { id: "agent", label: "交付" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setProvenance(item.id)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-left text-[12px]",
              provenance === item.id
                ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]"
                : "text-[var(--text-tertiary)] hover:text-[var(--text)]"
            )}
          >
            {item.label}
          </button>
        ))}
      </aside>

      {/* 主区：左侧列表栏（含顶栏/动作卡）与右侧通高预览栏并列 */}
      <main className="relative flex min-w-0 flex-1">
        <div className={cn("flex min-w-0 flex-1 flex-col", preview && "max-w-[46%] min-w-[360px]")}>
          {notFound ? (
            <div className="border-b border-[var(--chrome-line)] bg-[var(--nav-item-hover-bg)] px-4 py-1.5 text-[12px] text-[var(--text-secondary)]">
              文件已移动或删除：<span className="font-mono">{notFound}</span>
            </div>
          ) : null}
          <header className="flex items-center gap-1.5 border-b border-[var(--chrome-line)] px-3 py-2">
            <div className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-secondary)]">
              {searchInput.trim() ? `搜索：“${searchInput.trim()}”` : dirPrefix || GROUPS.find((g) => g.id === group)?.label || "全部文件"}
            </div>
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="搜索全文…"
              className={cn(
                "shrink-0 rounded-lg border border-[var(--chrome-line)] bg-transparent px-2.5 py-1 text-[12px] outline-none focus:border-[var(--nav-icon-active)]",
                preview ? "w-36" : "w-44"
              )}
            />
            <button type="button" onClick={rescan} disabled={rescanning} aria-label="重新扫描" title="重新扫描（索引对账）" className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)] disabled:opacity-50">
              {rescanning ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label="更改存储位置"
              title={`更改存储位置（整库迁移，当前：${root || "未初始化"}）`}
              onClick={() => {
                void (async () => {
                  try {
                    const picked = await invoke<string | null>("pick_repository_folder");
                    if (!picked) return;
                    if (!window.confirm(`把整个资料库迁移到：\n${picked}\n\n文件、收藏与来源标注、会话数据（含已有资料库会话的续聊）一并迁移。中断不会损坏旧库。`)) return;
                    await invoke("library_migrate", { targetDir: picked });
                    await invoke("library_watch_start");
                    await runAction(async () => { });
                  } catch (e) {
                    setError(String(e));
                  }
                })();
              }}
            >
              <HardDrive className="size-3.5" aria-hidden />
            </button>
          </header>
          {/* 产物分类（交付语义：网页/应用、文档/表格、图片/媒体；过程文件不入产物） */}
          {group === "artifacts" && !dirPrefix && !searchInput.trim() ? (
            <div className="flex items-center gap-1.5 border-b border-[var(--chrome-line)] px-3 py-1.5">
              {ARTIFACT_CATEGORIES.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setArtifactCategory(category.id)}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[11px]",
                    artifactCategory === category.id
                      ? "bg-[var(--nav-item-hover-bg)] font-medium text-[var(--text)]"
                      : "text-[var(--text-tertiary)] hover:text-[var(--text)]"
                  )}
                >
                  {category.label}
                </button>
              ))}
            </div>
          ) : null}
          {/* 文件右键菜单（radix ContextMenu：键盘导航/焦点圈定/越界翻转/动画开箱即用） */}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-2"
            data-lenis-prevent
            // 空白区右键：目标不在行上时清掉残留目标，防止弹错上一行的菜单（删错文件）。
            onContextMenu={(event) => {
              if (!(event.target as HTMLElement).closest("li")) setMenuRow(null);
            }}
          >
            {booting ? (
              <div className="flex h-32 items-center justify-center text-[13px] text-[var(--text-tertiary)]">
                <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                正在打开资料库…
              </div>
            ) : error ? (
              <div className="rounded-lg border border-[var(--danger)] px-3 py-2 text-[12px] text-[var(--danger)]">{error}</div>
            ) : listRows.length === 0 ? (
              <div className="flex h-32 flex-col items-center justify-center gap-1 text-[13px] text-[var(--text-tertiary)]">
                <FolderClosed className="mb-1 size-6" aria-hidden />
                这里还没有文件
              </div>
            ) : (
              <ul className="divide-y divide-[var(--chrome-line)]">
                {listRows.map((row) => {
                  const visual = libraryFileVisual(row.ext);
                  const active = preview?.row.path === row.path;
                  return (
                    <li
                      key={row.path}
                      data-library-path={row.path}
                      className={cn(
                        "group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-[var(--nav-item-hover-bg)]",
                        active && "bg-[var(--nav-item-hover-bg)] ring-1 ring-[var(--chrome-line)]",
                        highlightPath === row.path && "ring-1 ring-[var(--nav-icon-active)] bg-[var(--nav-item-hover-bg)]"
                      )}
                      onClick={() => void openPreview(row)}
                      onContextMenu={() => setMenuRow(row)}
                    >
                      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", visual.box)}>
                        <visual.Icon className={cn("size-4", visual.icon)} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={cn("truncate text-[13px]", active ? "font-medium text-[var(--nav-icon-active)]" : "text-[var(--text)]")}>
                          {displayName(row.name)}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-tertiary)]">
                          {rowSubtitle(row)}
                        </div>
                      </div>
                      {!preview ? (
                        <>
                          <span className="shrink-0 rounded bg-[var(--nav-item-hover-bg)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            {PROVENANCE_BADGE[row.provenance] || row.provenance}
                          </span>
                          <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-[var(--text-tertiary)]">{formatSize(row.size)}</span>
                          <span className="w-28 shrink-0 text-right text-[11px] tabular-nums text-[var(--text-tertiary)]">{formatTime(row.mtimeMs)}</span>
                        </>
                      ) : (
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-tertiary)]">{formatTime(row.mtimeMs)}</span>
                      )}
                      <button
                        type="button"
                        aria-label={row.pinned ? "取消收藏" : "收藏"}
                        onClick={(event) => {
                          event.stopPropagation();
                          togglePin(row);
                        }}
                        className="shrink-0 rounded p-0.5"
                      >
                        <Star
                          className={cn(
                            "size-3.5",
                            row.pinned
                              ? "fill-[var(--warning)] text-[var(--warning)]"
                              : "text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100"
                          )}
                          aria-hidden
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </ContextMenuTrigger>
        {/* 菜单内容：menuRow 非空才渲染，radix 管坐标/翻转/键盘；onCloseAutoFocus 归还焦点防滚动跳变 */}
        {menuRow ? (
          <FileContextMenuContent
            row={menuRow}
            inRecent={group === "recent"}
            onClose={() => setMenuRow(null)}
            actions={{
              onOpenSystem: () => { void invoke("open_local_path", { path: absOf(menuRow.path) }).catch((e) => setError(String(e))); },
              onTogglePin: () => togglePin(menuRow),
              onRemoveRecent: () => { void runAction(() => invoke("library_hide_recent", { path: menuRow.path, hidden: true })); },
              onHandoff: () => { setDialog({ kind: "handoff", target: { name: menuRow.name, absPath: absOf(menuRow.path), isDir: false } }); },
              onRename: () => { setDialog({ kind: "rename", row: menuRow }); },
              onMove: () => { setDialog({ kind: "move", row: menuRow }); },
              onDelete: () => { void runAction(() => invoke("library_trash", { path: menuRow.path })); },
              onRestore: () => { void runAction(() => invoke("library_restore", { path: menuRow.path })); },
              onPurge: () => { void runAction(() => invoke("library_purge", { path: menuRow.path })); },
            }}
          />
        ) : null}
      </ContextMenu>
        </div>
        {/* 右侧通高预览/编辑栏：从主区顶部贯穿到底部，不受左侧动作卡影响 */}
        {preview ? (
          (() => {
            const isBitable = preview.kind === "text" && BITABLE_EXTS.includes(preview.row.ext);
            const isSheet = preview.kind === "binary" && SHEET_EDITABLE.includes(preview.row.ext);
            const isMarkdown = preview.kind === "text" && MD_EDITABLE.includes(preview.row.ext);
            return (
              <aside
                className={cn(
                  "relative flex min-w-0 flex-1 flex-col border-l border-[var(--chrome-line)] bg-[var(--bg)]",
                  previewExpanded && "absolute inset-0 z-20 border-l-0"
                )}
              >
                {/* 多维表格 / 电子表格 / 文档编辑器自带完整工具顶栏；其余预览保留单一轻量标题行 */}
                {!isBitable && !isSheet && !isMarkdown ? (
                  <div className="flex items-center gap-2.5 border-b border-[var(--chrome-line)] px-3 py-2">
                    {(() => {
                      const visual = libraryFileVisual(preview.row.ext);
                      return (
                        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", visual.box)}>
                          <visual.Icon className={cn("size-3.5", visual.icon)} aria-hidden />
                        </span>
                      );
                    })()}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-medium" title={preview.row.path}>
                        {displayName(preview.row.name)}
                      </div>
                      <div className="truncate text-[11px] text-[var(--text-tertiary)]">
                        {libraryFileVisual(preview.row.ext).kindLabel} · {formatSize(preview.row.size)} · 修改于 {formatTime(preview.row.mtimeMs)}
                      </div>
                    </div>
                    {editing ? (
                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        className="rounded-md px-2 py-1 text-[11px] text-[var(--primary)] hover:bg-[var(--nav-item-hover-bg)]"
                      >
                        完成
                      </button>
                    ) : canEditPreview(preview.row.ext) ? (
                      <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className={cn(
                          "flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)]",
                          "hover:bg-[var(--nav-item-hover-bg)]"
                        )}
                      >
                        <Pencil className="size-3" aria-hidden />
                        编辑
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => togglePin(preview.row)}
                      aria-label={preview.row.pinned ? "取消收藏" : "收藏"}
                      title={preview.row.pinned ? "取消收藏" : "收藏"}
                      className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
                    >
                      <Star className={cn("size-3.5", preview.row.pinned && "fill-[var(--warning)] text-[var(--warning)]")} aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewExpanded((prev) => !prev)}
                      aria-label={previewExpanded ? "还原预览宽度" : "展开全宽预览"}
                      title={previewExpanded ? "还原预览宽度" : "展开全宽预览"}
                      className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
                    >
                      {previewExpanded ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditing(false); setPreviewExpanded(false); setPreview(null); }}
                      aria-label="关闭预览"
                      className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  </div>
                ) : null}
                <div className="flex min-h-0 flex-1 flex-col" key={preview.row.path}>
                  {isBitable ? (
                    /* 多维表格：点击文件右侧直接展示（预览即编辑，自动保存写回 JSON 磁盘真相）。 */
                    <LibraryBitableEditor
                      key={preview.row.path}
                      path={preview.row.path}
                      content={preview.content}
                      pinned={preview.row.pinned}
                      onTogglePin={() => togglePin(preview.row)}
                      expanded={previewExpanded}
                      onToggleExpand={() => setPreviewExpanded((prev) => !prev)}
                      /* 保存后列表刷新由 watcher（library-changed 合批）承担；这里跑
                         runAction 会在每次自动保存翻转 busy，动作卡按钮跟着闪。 */
                      onSaved={() => { }}
                      onClose={() => { setEditing(false); setPreviewExpanded(false); setPreview(null); }}
                    />
                  ) : null}
                  {!isBitable && !editing && preview.kind === "text" && HTML_EXTS.includes(preview.row.ext) ? (
                    /* html 预览：sandbox 关脚本只保内容渲染（§7 不可信内容边界）。 */
                    <iframe
                      title={preview.row.name}
                      sandbox=""
                      srcDoc={preview.content}
                      className="min-h-0 flex-1 border-0 bg-white"
                    />
                  ) : null}
                  {isMarkdown ? (
                    /* Markdown 文档：点击文件右侧直接块编辑（TipTap 单一 markdown 管线，自动保存写回 .md 磁盘真相）。 */
                    <LibraryTipTapEditor
                      key={preview.row.path}
                      path={preview.row.path}
                      content={preview.content}
                      pinned={preview.row.pinned}
                      onTogglePin={() => togglePin(preview.row)}
                      expanded={previewExpanded}
                      onToggleExpand={() => setPreviewExpanded((prev) => !prev)}
                      onSendToAgent={(selectedText) => {
                        const absPath = absOf(preview.row.path);
                        setDialog({
                          kind: "handoff",
                          target: { name: preview.row.name, absPath, isDir: false },
                          initialTask: selectedText
                            ? `请阅读 \`${absPath}\`，改写/优化以下选中段落（保持 Markdown 格式，直接给出改写结果）：\n\n${selectedText}`
                            : `请阅读 \`${absPath}\` 并继续完善这篇文档`,
                        });
                      }}
                      /* 保存后列表刷新由 watcher（library-changed 合批）承担；这里跑
                         runAction 会在每次自动保存翻转 busy，动作卡按钮跟着闪。 */
                      onSaved={() => { }}
                      onClose={() => { setEditing(false); setPreviewExpanded(false); setPreview(null); }}
                    />
                  ) : null}
                  {isSheet && editing ? (
                    <LibrarySheetEditor
                      path={preview.row.path}
                      base64={preview.base64}
                      ext={preview.row.ext}
                      /* 保存后列表刷新由 watcher（library-changed 合批）承担；这里跑
                         runAction 会在每次自动保存翻转 busy，动作卡按钮跟着闪。 */
                      onSaved={() => { }}
                      onClose={() => setEditing(false)}
                    />
                  ) : null}
                  {!isBitable && !isMarkdown && !editing && preview.kind === "text" && !HTML_EXTS.includes(preview.row.ext) ? (
                    <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-3 py-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">{preview.content}</pre>
                  ) : null}
                  {isSheet && !editing && preview.kind === "binary" ? (
                    <LibrarySheetEditor
                      key={`view:${preview.row.path}`}
                      path={preview.row.path}
                      base64={preview.base64}
                      ext={preview.row.ext}
                      readOnly
                      onEditRequest={() => setEditing(true)}
                      onTogglePin={() => togglePin(preview.row)}
                      pinned={preview.row.pinned}
                      expanded={previewExpanded}
                      onToggleExpand={() => setPreviewExpanded((prev) => !prev)}
                      /* 保存后列表刷新由 watcher（library-changed 合批）承担；这里跑
                         runAction 会在每次自动保存翻转 busy，动作卡按钮跟着闪。 */
                      onSaved={() => { }}
                      onClose={() => { setEditing(false); setPreviewExpanded(false); setPreview(null); }}
                    />
                  ) : null}
                  {!isSheet && !editing && preview.kind === "binary" ? (
                    <DocumentPreviewViewer
                      filePath={preview.row.name}
                      content={{
                        original: "",
                        modified: "",
                        previewKind: previewKindForExt(preview.row.ext),
                        mime: preview.mime,
                        dataBase64: preview.base64,
                      }}
                    />
                  ) : null}
                </div>
              </aside>
            );
          })()
        ) : null}
      </main>

      {/* 对话框们 */}
      {dialog?.kind === "rename" ? (
        <InputDialog
          title="重命名"
          initial={dialog.row.name}
          confirmLabel="重命名"
          onClose={() => setDialog(null)}
          onConfirm={(value) => {
            const row = dialog.row;
            setDialog(null);
            void runAction(() => invoke("library_rename", { path: row.path, newName: value }));
          }}
        />
      ) : null}
      {dialog?.kind === "move" ? (
        <MoveToGroupDialog
          row={dialog.row}
          groups={dirTree}
          onClose={() => setDialog(null)}
          onGroupError={(message) => setError(message)}
          onConfirm={(targetDir) => {
            const row = dialog.row;
            setDialog(null);
            void runAction(() => invoke("library_move", { path: row.path, targetDir }));
          }}
        />
      ) : null}
      {dialog?.kind === "handoff" ? (
        <HandoffDialog
          target={dialog.target}
          initialTask={dialog.initialTask}
          sessions={props.handoffSessions}
          libraryRoot={root}
          metaLines={
            dialog.target.isDir
              ? metaLinesFor({ rel: dirRelFromAbs(dialog.target.absPath, root) })
              : metaLinesFor({ row: rows.find((row) => absOf(row.path) === dialog.target.absPath) })
          }
          onClose={() => setDialog(null)}
          onSubmit={(payload) => {
            setDialog(null);
            props.onHandToAgent?.(payload);
          }}
        />
      ) : null}

      {busy ? (
        <div className="pointer-events-none absolute right-4 top-12 z-[60]">
          <Loader2 className="size-4 animate-spin text-[var(--text-tertiary)]" aria-hidden />
        </div>
      ) : null}
    </div>
  );
}

/** 绝对路径 → 库内相对路径（交给 Agent 目录目标用）。 */
function dirRelFromAbs(absPath: string, root: string): string {
  return root && absPath.startsWith(root) ? absPath.slice(root.length + 1) : absPath;
}
