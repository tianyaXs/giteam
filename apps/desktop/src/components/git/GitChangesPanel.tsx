import type { CSSProperties, ReactNode } from "react";
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Decoration, Diff, Hunk, getCollapsedLinesCountBetween, markEdits, parseDiff, tokenize, type FileData, type HunkData } from "react-diff-view";
import "react-diff-view/style/index.css";
import {
  CheckIcon as StageAllIcon,
  ChevronDownIcon as ChevronDownGlyph,
  CopyIcon as CopyGlyph,
  DownloadIcon as DownloadGlyph,
  FolderOpenIcon as FolderOpenGlyph,
  ListTreeIcon,
  MaximizeIcon as MaximizeGlyph,
  MessageSquarePlusIcon as MessageSquarePlusGlyph,
  MinusIcon as UnstageAllIcon,
  PanelRightIcon as PanelRightGlyph,
  RefreshCwIcon,
  RotateCcwIcon
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TurnDiffViewer } from "../agent/TurnDiffViewer";
import type { TurnModifiedFile } from "../agent/TurnDiffViewer";
import type { DesktopTheme } from "../../lib/desktopPreferences";
import type { GitWorktreeEntry, GitWorktreeFileContent } from "../../lib/types";
import {
  getMonacoLanguage,
  getWorktreeDisplayStatus,
  type WorktreeTreeNode
} from "../../lib/worktreeDiff";
import { CheckIcon, ChevronDownIcon, CopyIcon } from "../icons";
import { IconButton } from "../ui/icon-button";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Card } from "../ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import { GitStageToggle } from "./GitStageToggle";
import { WorktreeChangesList } from "./WorktreeFileTree";

const MonacoDiffViewer = lazy(() => import("./MonacoDiffViewer"));
const DocumentPreviewToolbar = lazy(() => import("./DocumentPreviewToolbar").then((module) => ({
  default: module.DocumentPreviewToolbar
})));
const DocumentPreviewViewer = lazy(() => import("./DocumentPreviewViewer").then((module) => ({
  default: module.DocumentPreviewViewer
})));

const DIFF_STREAM_BATCH_SIZE = 10;
const DIFF_STREAM_PRELOAD_SIZE = 10;
const DIFF_STREAM_SELECTOR = ".worktree-diff-stream";

type WorktreeChangeStats = {
  total: number;
  staged: number;
  unstaged: number;
};

type GitChangesPanelProps = {
  /** 「本轮改动」查看器数据：设置时面板切换为回合 diff 视图（右侧栏页签体系）。 */
  turnDiffFiles?: TurnModifiedFile[] | null;
  /** 查看器标题（区分轮次，如「第 3 轮改动」）。 */
  turnDiffTitle?: string;
  /** 初始选中文件（点卡片某文件行进入时定位到它）。 */
  turnDiffInitialPath?: string;
  branchName: string;
  changesSidebarWidth: number;
  isResizing: boolean;
  changeStats: WorktreeChangeStats;
  lineStats: { added: number; deleted: number };
  entries: GitWorktreeEntry[];
  patchByPath: Record<string, string>;
  stagedTree: WorktreeTreeNode[];
  unstagedTree: WorktreeTreeNode[];
  expandedDirs: string[];
  selectedFile: string;
  selectedEntry: GitWorktreeEntry | null;
  selectedContent: GitWorktreeFileContent;
  canRestoreOfficeVersion?: boolean;
  onRestoreOfficeVersion?: () => void;
  /** 附件预览模式：右侧展示的是会话附件而非 git 工作区文件。 */
  attachmentPreviewPath?: string;
  /** 请求修改：把右侧预览文件及其可用内容（路径/base64/mime）一起交给 composer 附件管线。 */
  onRequestModify?: (path: string, content?: GitWorktreeFileContent) => void;
  onOpenExternalAttachment?: () => void;
  onDownloadAttachment?: (base64: string, fileName: string, mime?: string) => void;
  onCloseAttachmentPreview?: () => void;
  onCollapseRightPane?: () => void;
  selectedLine?: number;
  viewMode?: "auto" | "editor" | "diff";
  committing: boolean;
  pushing: boolean;
  gitOperationLabel: string;
  commitMenuAvailable: boolean;
  /** 可同步的提交数（ahead）与落后数（behind）：>0 时主按钮切为 VSCode 式「Sync Changes N↑」入口。 */
  syncAhead: number;
  syncBehind: number;
  stagingFile: string;
  unstagingFile: string;
  discardingFile: string;
  discardingAll: boolean;
  theme: DesktopTheme;
  onToggleStageAll: () => void;
  onOpenDiscardAllConfirm: () => void;
  onCommit: () => void;
  onCommitAndPush: () => void;
  onCommitAndSync: () => void;
  /** 无可提交更改但有可推送/拉取内容时的同步入口（pull --ff-only + push）。 */
  onSync: () => void;
  onPatchWindowChange: (count: number) => void;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  onStageFile: (path: string) => void;
  onUnstageFile: (path: string) => void;
  onStagePaths: (paths: string[], label: string) => void;
  onUnstagePaths: (paths: string[], label: string) => void;
  onDiscardFile: (path: string, isUntracked: boolean) => void;
  onDiscardEntries: (entries: GitWorktreeEntry[], label: string) => void;
  onCopyText: (text: string) => void;
  onBeginResize: (clientX: number) => void;
};

type DiffFileBlockProps = {
  entry: GitWorktreeEntry;
  stats: { added: number; deleted: number };
  isSelected: boolean;
  stagingFile: string;
  unstagingFile: string;
  discardingFile: string;
  onStageFile: (path: string) => void;
  onUnstageFile: (path: string) => void;
  onDiscardFile: (path: string, isUntracked: boolean) => void;
  onCopyText: (text: string) => void;
};

type DiffFileModel = {
  entry: GitWorktreeEntry;
  file: FileData | null;
  stats: { added: number; deleted: number };
  state: "loading" | "empty" | "ready";
};

function normalizePatchForDiffView(entry: GitWorktreeEntry, patch: string) {
  const cleanedPatch = patch
    .split(/\r?\n/)
    .filter((line) => line !== "# Staged" && line !== "# Working Tree")
    .join("\n")
    .trim();

  if (cleanedPatch.includes("diff --git")) return cleanedPatch;
  const oldPath = entry.untracked ? "/dev/null" : `a/${entry.path}`;
  const newPath = `b/${entry.path}`;
  return [
    `diff --git a/${entry.path} b/${entry.path}`,
    `--- ${oldPath}`,
    `+++ ${newPath}`,
    cleanedPatch
  ].filter(Boolean).join("\n");
}

function parsePatchForDiffView(entry: GitWorktreeEntry, patch: string): FileData | null {
  const files = parseDiff(normalizePatchForDiffView(entry, patch), { nearbySequences: "zip" });
  if (files.length === 0) return null;
  const [firstFile, ...restFiles] = files;
  if (restFiles.length === 0) return firstFile;
  return {
    ...firstFile,
    hunks: files.flatMap((file) => file.hunks),
    oldEndingNewLine: files.every((file) => file.oldEndingNewLine),
    newEndingNewLine: files.every((file) => file.newEndingNewLine)
  };
}

function getDiffFileStats(file: FileData | null) {
  if (!file) return { added: 0, deleted: 0 };
  let added = 0;
  let deleted = 0;
  for (const hunk of file.hunks) {
    for (const change of hunk.changes) {
      if (change.type === "insert") added += 1;
      if (change.type === "delete") deleted += 1;
    }
  }
  return { added, deleted };
}

function renderUnifiedLineNumber(change: HunkData["changes"][number]) {
  if (change.type === "normal") {
    return change.newLineNumber ?? change.oldLineNumber ?? "";
  }
  return change.lineNumber ?? "";
}

const DiffFileHeader = memo(function DiffFileHeader({
  entry,
  stats,
  isSelected,
  stagingFile,
  unstagingFile,
  discardingFile,
  onStageFile,
  onUnstageFile,
  onDiscardFile,
  onCopyText
}: DiffFileBlockProps) {
  const status = getWorktreeDisplayStatus(entry);
  const statusVariant = status.toLowerCase() === "d" ? "destructive" : status.toLowerCase() === "a" ? "success" : "secondary";

  return (
    <div
      className={cn(
        "sticky top-0 flex min-h-8 items-center justify-between gap-2 border-b border-border/35 bg-card px-3 py-1 pr-5",
        isSelected && "shadow-[inset_2px_0_0_var(--ring)]"
      )}
      id={`diff-${entry.path.replace(/[^a-zA-Z0-9_-]/g, "-")}`}
    >
      <div className="inline-flex min-w-0 flex-1 items-center gap-1">
        <strong className="min-w-0 truncate text-[11.25px] font-medium tracking-[-0.01em] text-foreground">{entry.path}</strong>
        <IconButton
          type="button"
          size="md"
          title="复制文件路径"
          onClick={() => onCopyText(entry.path)}
        >
          <CopyIcon />
        </IconButton>
      </div>
      <div className="inline-flex min-w-0 shrink-0 items-center gap-1">
        <div className="inline-flex min-w-0 items-center justify-end gap-1">
          {stats.added > 0 ? <Badge variant="success" className="px-1.5 tracking-normal">+{stats.added}</Badge> : null}
          {stats.deleted > 0 ? <Badge variant="destructive" className="px-1.5 tracking-normal">-{stats.deleted}</Badge> : null}
          <Badge variant={statusVariant} className="min-w-5 justify-center px-1.5 tracking-normal">{status}</Badge>
        </div>
        <div className="inline-flex w-14 shrink-0 justify-end gap-1">
          {(entry.staged || entry.unstaged || entry.untracked) ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-6 rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive [&_svg]:size-3.5"
              title="撤销修改"
              aria-label="撤销修改"
              onClick={() => onDiscardFile(entry.path, entry.untracked)}
              disabled={discardingFile === entry.path}
            >
              <RotateCcwIcon aria-hidden="true" />
            </Button>
          ) : null}
          <GitStageToggle
            checked={entry.staged}
            compact
            title={entry.staged ? "取消暂存" : "暂存"}
            onChange={() => {
              if (entry.staged) {
                onUnstageFile(entry.path);
              } else {
                onStageFile(entry.path);
              }
            }}
            disabled={(entry.staged ? unstagingFile : stagingFile) === entry.path}
          />
        </div>
      </div>
    </div>
  );
});

const DiffFileContent = memo(function DiffFileContent({ model }: { model: DiffFileModel }) {
  const file = model.file;
  const tokens = useMemo(() => {
    if (!file || file.hunks.length === 0) return null;
    return tokenize(file.hunks, {
      enhancers: [markEdits(file.hunks, { type: "block" })]
    });
  }, [file]);

  if (model.state === "loading") {
    return (
      <div className="flex min-h-12 items-center px-3">
        <Skeleton className="h-4 w-40 rounded-full" />
      </div>
    );
  }

  if (!file || file.hunks.length === 0) {
    return (
      <Empty className="min-h-12 rounded-none border-0 py-2">
        <EmptyDescription>No visible diff for this file.</EmptyDescription>
      </Empty>
    );
  }

  return (
    <div className="gt-react-diff-shell">
      <Diff
        className="gt-react-diff"
        viewType="unified"
        diffType={file.type}
        hunks={file.hunks}
        tokens={tokens}
        renderGutter={({ change, side }) => (
          side === "new" ? <span>{renderUnifiedLineNumber(change)}</span> : null
        )}
      >
        {(hunks) => hunks.flatMap((hunk: HunkData, index: number) => {
          const previousHunk = hunks[index - 1];
          const collapsedLines = previousHunk ? getCollapsedLinesCountBetween(previousHunk, hunk) : 0;
          const nodes = [];
          if (collapsedLines > 0) {
            nodes.push(
              <Decoration key={`fold-${hunk.content}`} contentClassName="gt-react-diff-fold">
                <span className="gt-react-diff-fold-copy">{collapsedLines} unchanged lines</span>
              </Decoration>
            );
          }
          nodes.push(<Hunk key={hunk.content} hunk={hunk} />);
          return nodes;
        })}
      </Diff>
    </div>
  );
});

// memo 闭合（2026-12-14「wb-right 每笔 App commit 全额重渲 660ms」定罪后的修复）：
// 数据 props 全部来自 state/useMemo（引用稳定），等值即整面板跳过重渲染；
// 回调 props 一律不比较（App 每渲染重建闭包是常态，被捕获的 repo/git 状态
// 均已反映在 entries/stagedTree/branchName 等数据 props 中，UI 与 handler
// 同帧陈旧、同帧刷新，操作语义自洽）。lineStats 是调用点内联新建对象，浅比较。
export const GitChangesPanel = memo(function GitChangesPanel({
  turnDiffFiles,
  turnDiffTitle,
  turnDiffInitialPath,
  branchName,
  changesSidebarWidth,
  isResizing,
  changeStats,
  lineStats,
  entries,
  patchByPath,
  stagedTree,
  unstagedTree,
  expandedDirs,
  selectedFile,
  selectedEntry,
  selectedContent,
  canRestoreOfficeVersion,
  onRestoreOfficeVersion,
  attachmentPreviewPath,
  onRequestModify,
  onOpenExternalAttachment,
  onDownloadAttachment,
  onCloseAttachmentPreview,
  onCollapseRightPane,
  selectedLine,
  viewMode = "auto",
  committing,
  pushing,
  gitOperationLabel,
  commitMenuAvailable,
  syncAhead,
  syncBehind,
  stagingFile,
  unstagingFile,
  discardingFile,
  discardingAll,
  theme,
  onToggleStageAll,
  onOpenDiscardAllConfirm,
  onCommit,
  onCommitAndPush,
  onCommitAndSync,
  onSync,
  onPatchWindowChange,
  onToggleDir,
  onOpenFile,
  onStageFile,
  onUnstageFile,
  onStagePaths,
  onUnstagePaths,
  onDiscardFile,
  onDiscardEntries,
  onCopyText,
  onBeginResize
}: GitChangesPanelProps) {
  const isGitBusy = committing || pushing;
  const standaloneFileView = viewMode !== "auto";
  const singleFile = viewMode === "editor" || (viewMode !== "diff" && !selectedEntry);
  const inlineDiff = true;
  const attachmentMode = Boolean(attachmentPreviewPath);
  const previewSupported = selectedContent.previewSupported !== false;
  const previewReason = selectedContent.previewReason || "该文件可能是二进制文件或包含不可解析内容，暂不支持文本预览。";
  const previewFileName = selectedFile.split(/[\\/]/).pop() || selectedFile;
  const selectedFileExt = previewFileName.split(".").pop()?.toLowerCase() || "";
  const shouldUseMarkdownPreview = selectedContent.previewKind === "markdown" || selectedFileExt === "md" || selectedFileExt === "markdown" || selectedFileExt === "mdx";
  const shouldUseDocumentPreview = shouldUseMarkdownPreview || (Boolean(selectedContent.dataBase64) && selectedContent.previewKind !== "text");
  // 优先级：有未提交文件（含未暂存/未跟踪）→ 提交状态；无未提交但有未推送/可拉取 → Sync 状态。
  // 提交弹窗会自动暂存未暂存文件（getCommitInput），所以只有未暂存更改时也能直接 Commit & Push。
  // 按钮常显：两者都没有时置灰，避免「出现后消失」的布局跳动。
  const hasCommittableChanges = changeStats.total > 0;
  const syncable = syncAhead > 0 || syncBehind > 0;
  const showSyncState = !hasCommittableChanges && syncable;
  const idleDisabled = !hasCommittableChanges && !syncable;
  const [directoryPaneOpen, setDirectoryPaneOpen] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewZoomAuto, setPreviewZoomAuto] = useState(true);
  const previewZoomAutoRef = useRef(true);
  const applyPreviewZoom = useCallback((zoom: number) => {
    setPreviewZoom(zoom);
  }, []);
  const applyAutoFitZoom = useCallback((zoom: number) => {
    if (!previewZoomAutoRef.current) return;
    setPreviewZoom(zoom);
  }, []);
  const applyPreviewZoomAuto = useCallback((auto: boolean) => {
    previewZoomAutoRef.current = auto;
    setPreviewZoomAuto(auto);
  }, []);
  const changePreviewZoom = useCallback((zoom: number) => {
    // -1 是工具栏「适合宽度」哨兵：回到自动适配，比例交由 viewer 测量回调下发。
    if (zoom < 0) {
      previewZoomAutoRef.current = true;
      setPreviewZoomAuto(true);
      return;
    }
    previewZoomAutoRef.current = false;
    setPreviewZoomAuto(false);
    setPreviewZoom(zoom);
  }, []);
  // 切换附件时恢复自动适配，避免上一文件的缩放残留。
  // 这里把 zoom 重置为 1（100%）作为"未量测"基线：viewer 会先按 100% 布局量出
  // fit-width，再回调把工具栏改成真实适配比例（大多数文档约为 60%~110%）。
  useEffect(() => {
    previewZoomAutoRef.current = true;
    setPreviewZoomAuto(true);
    setPreviewZoom(1);
  }, [attachmentPreviewPath]);
  const directoryPaneLabel = directoryPaneOpen ? "收起目录区" : "展开目录区";
  const directoryTrackWidth = directoryPaneOpen ? "min(var(--changes-sidebar-width, 276px), 42%)" : "0px";
  const changesGridColumns = directoryPaneOpen
    ? `${directoryTrackWidth} 1px minmax(0, 1fr)`
    : "0px 1px minmax(0, 1fr)";
  const gridTransitionClass = "transition-[grid-template-columns] duration-200 ease-out";
  const patchStreamKey = useMemo(
    () => entries.map((entry) => `${entry.path}:${entry.indexStatus}:${entry.worktreeStatus}`).join("|"),
    [entries]
  );
  const diffStreamRef = useRef<HTMLDivElement | null>(null);
  const diffPaneRef = useRef<HTMLDivElement | null>(null);
  const fileAnchorRefs = useRef<Map<string, HTMLElement>>(new Map());

  const resetDiffShellScroll = () => {
    diffPaneRef.current
      ?.querySelectorAll<HTMLElement>(".gt-react-diff-shell")
      .forEach((element) => {
        element.scrollLeft = 0;
      });
  };

  useEffect(() => {
    onPatchWindowChange(Math.min(DIFF_STREAM_BATCH_SIZE + DIFF_STREAM_PRELOAD_SIZE, entries.length));
    const stream = diffStreamRef.current;
    if (stream) stream.scrollTop = 0;
    window.requestAnimationFrame(() => {
      resetDiffShellScroll();
    });
  }, [entries.length, onPatchWindowChange, patchStreamKey]);

  const diffFileModels = useMemo<DiffFileModel[]>(() => entries.map((entry) => {
    const patch = patchByPath[entry.path];
    if (patch === undefined) {
      return { entry, file: null, stats: { added: 0, deleted: 0 }, state: "loading" };
    }

    const file = parsePatchForDiffView(entry, patch);
    return { entry, file, stats: getDiffFileStats(file), state: file ? "ready" : "empty" };
  }), [entries, patchByPath]);

  const [diffScrollbarGutter, setDiffScrollbarGutter] = useState(0);

  // 不用 react-virtuoso：其 root layout effect 每次 commit 无条件 publish props
  // （含 propsReady false→true），会话切换时 App 重渲染风暴会叠出
  // Maximum update depth exceeded（forceStoreRerender）。改为原生滚动 + 触底扩窗。
  const expandPatchWindowFromScroll = useCallback(() => {
    const stream = diffStreamRef.current;
    if (!stream || entries.length === 0) return;
    const remaining = stream.scrollHeight - stream.scrollTop - stream.clientHeight;
    if (remaining > 1200) return;
    const visibleApprox = Math.max(
      DIFF_STREAM_BATCH_SIZE,
      Math.ceil((stream.scrollTop + stream.clientHeight) / 280)
    );
    onPatchWindowChange(Math.min(visibleApprox + DIFF_STREAM_PRELOAD_SIZE, entries.length));
  }, [entries.length, onPatchWindowChange]);

  useEffect(() => {
    const stream = diffStreamRef.current;
    if (!stream) return;
    const onScroll = () => expandPatchWindowFromScroll();
    stream.addEventListener("scroll", onScroll, { passive: true });
    expandPatchWindowFromScroll();
    return () => stream.removeEventListener("scroll", onScroll);
  }, [expandPatchWindowFromScroll, patchStreamKey]);

  useEffect(() => {
    const selectedIndex = entries.findIndex((entry) => entry.path === selectedFile);
    if (selectedIndex < 0) return;
    onPatchWindowChange(Math.min(selectedIndex + 1 + DIFF_STREAM_PRELOAD_SIZE, entries.length));
    window.requestAnimationFrame(() => {
      const anchor = fileAnchorRefs.current.get(selectedFile);
      anchor?.scrollIntoView({ block: "start", behavior: "auto" });
      const stream = diffStreamRef.current;
      if (stream) stream.scrollLeft = 0;
      resetDiffShellScroll();
    });
  }, [entries, entries.length, onPatchWindowChange, selectedFile]);

  useEffect(() => {
    const pane = diffPaneRef.current;
    if (!pane || standaloneFileView) return;

    let animationFrame = 0;
    const measure = () => {
      const stream = pane.querySelector<HTMLElement>(DIFF_STREAM_SELECTOR);
      const gutter = stream ? Math.max(0, stream.offsetWidth - stream.clientWidth) : 0;
      setDiffScrollbarGutter((current) => current === gutter ? current : gutter);
    };
    const scheduleMeasure = () => {
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame);
      }
      animationFrame = window.requestAnimationFrame(measure);
    };

    scheduleMeasure();

    if (typeof ResizeObserver === "undefined") {
      return () => {
        if (animationFrame) window.cancelAnimationFrame(animationFrame);
      };
    }

    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(pane);
    const stream = pane.querySelector<HTMLElement>(DIFF_STREAM_SELECTOR);
    if (stream) {
      resizeObserver.observe(stream);
    }

    return () => {
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
    };
  }, [patchStreamKey, standaloneFileView]);

  // Sync 态进行中保持原内容、只把图标转起来——不切成 "Syncing..." 短文案，避免按钮变短跳动。
  const commitPrimaryContent = showSyncState ? (
    <span className="inline-flex items-center gap-2">
      <RefreshCwIcon data-icon="inline-start" className={isGitBusy ? "animate-spin" : undefined} />
      <span>Sync Changes</span>
      <span className="inline-flex items-center gap-1 tabular-nums opacity-85">
        {syncAhead > 0 ? `${syncAhead}↑` : ""}
        {syncBehind > 0 ? `${syncBehind}↓` : ""}
      </span>
    </span>
  ) : gitOperationLabel ? (
    <span>{gitOperationLabel}</span>
  ) : (
    <span className="inline-flex items-center gap-2">
      <CheckIcon data-icon="inline-start" />
      <span>Commit & Push</span>
    </span>
  );

  const renderUnsupportedPreview = () => (
    <Empty className="h-full rounded-none border-0 bg-background/60">
      <EmptyHeader>
        <EmptyTitle>不支持的预览类型</EmptyTitle>
        <EmptyDescription>
          <span className="block break-words font-mono text-foreground">{previewFileName}</span>
          <span className="block">{previewReason}</span>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );

  const renderBranchLabel = () => (
    <div className="inline-flex min-w-0 items-center gap-1">
      <Badge variant="outline" className="h-5 px-2 text-[10px] tracking-wide">Local</Badge>
      <span className="min-w-0 truncate text-[11px] font-medium text-foreground/78">{branchName || "no branch"}</span>
    </div>
  );

  const renderChangeStats = () => (
    <div className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] text-foreground/86">
      <span className="min-w-0 truncate">{changeStats.total} Uncommitted Changes</span>
      <Badge variant="success" className="shrink-0 px-1.5 text-[10px] tracking-normal">+{lineStats.added}</Badge>
      <Badge variant="destructive" className="shrink-0 px-1.5 text-[10px] tracking-normal">-{lineStats.deleted}</Badge>
    </div>
  );

  const renderDirectoryPaneToggle = () => (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        "size-6 shrink-0 rounded-sm text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground [&_svg]:size-3.5",
        directoryPaneOpen && "bg-accent/45 text-accent-foreground"
      )}
      title={directoryPaneLabel}
      aria-label={directoryPaneLabel}
      aria-pressed={directoryPaneOpen}
      onClick={() => setDirectoryPaneOpen((open) => !open)}
    >
      <ListTreeIcon aria-hidden="true" />
    </Button>
  );

  const renderPreviewContent = (shellClassName?: string) => {
    if (!selectedFile) {
      return (
        <Empty className="h-full rounded-none border-0">
          <EmptyDescription>没有可显示的文件。</EmptyDescription>
        </Empty>
      );
    }
    if (attachmentMode) {
      const shell = shellClassName ?? "gt-monaco-diff-shell";
      let body: ReactNode;
      if (shouldUseDocumentPreview) {
        body = (
          <Suspense fallback={(
            <Empty className="h-full rounded-none border-0">
              <EmptyDescription>Loading document preview...</EmptyDescription>
            </Empty>
          )}>
            <DocumentPreviewViewer
              filePath={selectedFile}
              content={selectedContent}
              zoom={previewZoom}
              zoomAuto={previewZoomAuto}
              onFitZoomReady={applyAutoFitZoom}
              canRestorePreviousVersion={canRestoreOfficeVersion}
              onRestorePreviousVersion={() => onRestoreOfficeVersion?.()}
              setPreviewZoom={applyPreviewZoom}
              setPreviewZoomAuto={applyPreviewZoomAuto}
            />
          </Suspense>
        );
      } else {
        body = renderUnsupportedPreview();
      }
      return (
        <div className={`${shell} gt-monaco-diff-shell-document`}>
          <Suspense fallback={<div className="h-11 shrink-0 border-b border-border/55 bg-card/70" aria-hidden="true" />}>
            <DocumentPreviewToolbar
              filePath={attachmentPreviewPath || selectedFile}
              mime={selectedContent.mime}
              hasBinary={Boolean(selectedContent.dataBase64)}
              zoom={previewZoom}
              zoomAuto={previewZoomAuto}
              onZoomChange={changePreviewZoom}
              onRequestModify={() => onRequestModify?.(selectedFile, selectedContent)}
              onDownload={() => void onDownloadAttachment?.(selectedContent.dataBase64 || "", selectedFile, selectedContent.mime)}
              onOpenExternal={() => onOpenExternalAttachment?.()}
              onCopyPath={() => onCopyText(selectedFile)}
              onCollapse={() => (onCollapseRightPane ? onCollapseRightPane() : onCloseAttachmentPreview?.())}
            />
          </Suspense>
          <div className="gt-document-preview-body min-h-0 flex-1">{body}</div>
        </div>
      );
    }
    if (shouldUseDocumentPreview) {
      const shell = shellClassName ?? "gt-monaco-diff-shell";
      return (
        <div className={`${shell} gt-monaco-diff-shell-document`}>
          <div className="gt-document-preview-body min-h-0 flex-1">
            <Suspense fallback={(
              <Empty className="h-full rounded-none border-0">
                <EmptyDescription>Loading document preview...</EmptyDescription>
              </Empty>
            )}>
              <DocumentPreviewViewer
                filePath={selectedFile}
                content={selectedContent}
                canRestorePreviousVersion={canRestoreOfficeVersion}
                onRestorePreviousVersion={() => onRestoreOfficeVersion?.()}
              />
            </Suspense>
          </div>
        </div>
      );
    }
    if (!previewSupported) {
      return renderUnsupportedPreview();
    }
    return (
      <div className={shellClassName ?? "gt-monaco-diff-shell"}>
        <Suspense fallback={(
          <Empty className="h-full rounded-none border-0">
            <EmptyDescription>Loading diff viewer...</EmptyDescription>
          </Empty>
        )}>
          <MonacoDiffViewer
            filePath={selectedFile}
            original={selectedContent.original}
            modified={selectedContent.modified}
            language={getMonacoLanguage(selectedFile)}
            theme={theme}
            focusLine={selectedLine}
            singleFile={singleFile}
            inlineDiff={inlineDiff}
          />
        </Suspense>
      </div>
    );
  };

  const renderPatchStream = () => {
    if (entries.length === 0) {
      return (
        <Empty className="h-full rounded-none border-0">
          <EmptyDescription>当前 worktree 没有待提交文件。</EmptyDescription>
        </Empty>
      );
    }

    return (
      <div
        ref={diffStreamRef}
        className="worktree-diff-stream h-full min-h-0 overflow-auto bg-background font-mono text-[11.6px] leading-[1.36] [scrollbar-gutter:stable]"
      >
        {diffFileModels.map((model) => (
          <section
            key={model.entry.path}
            ref={(node) => {
              if (node) fileAnchorRefs.current.set(model.entry.path, node);
              else fileAnchorRefs.current.delete(model.entry.path);
            }}
            className="min-w-0"
          >
            <DiffFileHeader
              entry={model.entry}
              stats={model.stats}
              isSelected={selectedFile === model.entry.path}
              stagingFile={stagingFile}
              unstagingFile={unstagingFile}
              discardingFile={discardingFile}
              onStageFile={onStageFile}
              onUnstageFile={onUnstageFile}
              onDiscardFile={onDiscardFile}
              onCopyText={onCopyText}
            />
            <DiffFileContent model={model} />
          </section>
        ))}
      </div>
    );
  };

  if (standaloneFileView) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {renderPreviewContent("gt-monaco-diff-shell min-h-0 flex-1 rounded-none border-0")}
      </div>
    );
  }

  // 「本轮改动」页签：数据在时整面板切换为回合 diff 视图（复用右侧栏容器与页签体系）。
  if (turnDiffFiles && turnDiffFiles.length > 0) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <TurnDiffViewer
          key={turnDiffInitialPath || "__default__"}
          files={turnDiffFiles}
          title={turnDiffTitle}
          initialPath={turnDiffInitialPath}
        />
      </div>
    );
  }

  return (
    <div
      className={cn("grid h-full min-h-0 overflow-hidden border-0 bg-border/55", gridTransitionClass)}
      style={{
        "--changes-sidebar-width": `${changesSidebarWidth}px`,
        gridTemplateColumns: changesGridColumns,
        gridTemplateRows: "auto minmax(0, 1fr)"
      } as CSSProperties}
    >
      <div className="col-span-full grid min-w-0 grid-rows-[33px_28px] border-b border-border/40 bg-background">
        <div className={cn("grid min-w-0 items-center border-b border-border/35", gridTransitionClass)} style={{ gridTemplateColumns: changesGridColumns }}>
          <div className={cn(
            "inline-flex min-w-0 items-center gap-1 text-muted-foreground",
            directoryPaneOpen ? "px-3" : "overflow-hidden"
          )}>
            {directoryPaneOpen ? renderBranchLabel() : null}
          </div>
          <div className="h-full bg-border/45" aria-hidden="true" />
          <div className="col-start-3 flex min-w-0 items-center justify-between gap-2 px-2" onClick={(event) => event.stopPropagation()}>
            {directoryPaneOpen ? <span className="min-w-0" /> : renderBranchLabel()}
            <div className="inline-flex items-center rounded-md shadow-sm">
              <Button
                variant="contrast"
                size="sm"
                className="rounded-r-none"
                onClick={showSyncState ? onSync : onCommitAndPush}
                disabled={isGitBusy || idleDisabled}
                aria-busy={isGitBusy}
                title={showSyncState ? "拉取并推送本地提交" : idleDisabled ? "没有可提交或同步的内容" : ""}
              >
                {commitPrimaryContent}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="contrast"
                    size="icon"
                    className="size-8 rounded-l-none border-l border-background/20 px-2"
                    disabled={isGitBusy || idleDisabled}
                    title="更多提交操作"
                    aria-label="更多提交操作"
                  >
                    <ChevronDownIcon data-icon="inline-start" />
                  </Button>
                </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>
                      提交操作
                    </DropdownMenuLabel>
                    <DropdownMenuGroup>
                      {syncable ? (
                        <DropdownMenuItem
                          onClick={onSync}
                          disabled={isGitBusy}
                        >
                          Sync Changes{syncAhead > 0 ? ` ${syncAhead}↑` : ""}{syncBehind > 0 ? ` ${syncBehind}↓` : ""}
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        onClick={onCommitAndPush}
                        disabled={isGitBusy || !hasCommittableChanges}
                      >
                        Commit & Push
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={onCommit}
                        disabled={isGitBusy || !hasCommittableChanges}
                      >
                        Commit
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        onClick={onCommitAndSync}
                        disabled={isGitBusy || !hasCommittableChanges}
                      >
                        Commit & Create PR
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
        <div className={cn("grid min-w-0 items-center bg-muted/10", gridTransitionClass)} style={{ gridTemplateColumns: changesGridColumns }}>
          <div className={cn(
            "flex min-w-0 items-center gap-2 px-2",
            directoryPaneOpen ? null : "overflow-hidden px-0"
          )}>
            {directoryPaneOpen ? renderChangeStats() : null}
          </div>
          <div className="h-full bg-border/45" aria-hidden="true" />
          <div className="col-start-3 flex min-w-0 items-center justify-between gap-2 pl-2" style={{ paddingRight: 20 + diffScrollbarGutter }}>
            <div className="inline-flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              {renderDirectoryPaneToggle()}
              {directoryPaneOpen ? null : renderChangeStats()}
            </div>
            <div className="inline-flex w-14 shrink-0 justify-end gap-1">
              {changeStats.total > 0 ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive [&_svg]:size-3.5"
                  title="撤销全部修改"
                  aria-label="撤销全部修改"
                  disabled={discardingAll}
                  onClick={onOpenDiscardAllConfirm}
                >
                  <RotateCcwIcon aria-hidden="true" />
                </Button>
              ) : null}
              {changeStats.total > 0 ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 rounded-sm text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground [&_svg]:size-3.5"
                  title={changeStats.unstaged > 0 ? "暂存所有更改" : "取消全部暂存"}
                  aria-label={changeStats.unstaged > 0 ? "暂存所有更改" : "取消全部暂存"}
                  onClick={onToggleStageAll}
                >
                  {changeStats.unstaged > 0 ? <StageAllIcon aria-hidden="true" /> : <UnstageAllIcon aria-hidden="true" />}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <Card
        className={cn(
          "flex min-h-0 flex-col overflow-hidden rounded-none border-0 bg-card shadow-none transition-[opacity,transform] duration-200 ease-out",
          directoryPaneOpen ? "translate-x-0 opacity-100" : "-translate-x-3 opacity-0 pointer-events-none"
        )}
        aria-hidden={!directoryPaneOpen}
      >
        <ScrollArea className="min-h-0 flex-1" viewportClassName="min-h-0">
          <div className="flex min-h-0 flex-col gap-1 p-1.5 pb-2 pr-7">
            <WorktreeChangesList
              stagedTree={stagedTree}
              unstagedTree={unstagedTree}
              stagedCount={changeStats.staged}
              unstagedCount={changeStats.unstaged}
              expandedDirs={expandedDirs}
              selectedFile={selectedFile}
              stagingFile={stagingFile}
              unstagingFile={unstagingFile}
              discardingFile={discardingFile}
              onToggleDir={onToggleDir}
              onOpenFile={onOpenFile}
              onStageFile={onStageFile}
              onUnstageFile={onUnstageFile}
              onStagePaths={onStagePaths}
              onUnstagePaths={onUnstagePaths}
              onDiscardFile={onDiscardFile}
              onDiscardEntries={onDiscardEntries}
            />
          </div>
        </ScrollArea>
      </Card>
      <div
        className={cn(
          "relative w-px cursor-col-resize bg-border/60 after:absolute after:inset-y-0 after:left-1/2 after:w-2.5 after:-translate-x-1/2 after:bg-transparent hover:bg-ring/60",
          isResizing && "bg-ring/60",
          !directoryPaneOpen && "cursor-default hover:bg-border/60 after:hidden"
        )}
        role="separator"
        aria-orientation="vertical"
        aria-label="调整 Changes 文件树宽度"
        onMouseDown={(event) => {
          if (!directoryPaneOpen) return;
          event.preventDefault();
          onBeginResize(event.clientX);
        }}
      />
      <Card
        ref={diffPaneRef}
        className="grid min-h-0 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-none border-0 bg-background shadow-none"
      >
        {renderPatchStream()}
      </Card>
    </div>
  );
}, (prev, next) => {
  const lineStatsSame =
    prev.lineStats?.added === next.lineStats?.added &&
    prev.lineStats?.deleted === next.lineStats?.deleted;
  return (
    prev.branchName === next.branchName &&
    prev.changesSidebarWidth === next.changesSidebarWidth &&
    prev.isResizing === next.isResizing &&
    prev.changeStats === next.changeStats &&
    lineStatsSame &&
    prev.entries === next.entries &&
    prev.patchByPath === next.patchByPath &&
    prev.stagedTree === next.stagedTree &&
    prev.unstagedTree === next.unstagedTree &&
    prev.expandedDirs === next.expandedDirs &&
    prev.selectedFile === next.selectedFile &&
    prev.selectedEntry === next.selectedEntry &&
    prev.selectedContent === next.selectedContent &&
    prev.turnDiffFiles === next.turnDiffFiles &&
    prev.turnDiffTitle === next.turnDiffTitle &&
    prev.turnDiffInitialPath === next.turnDiffInitialPath &&
    prev.canRestoreOfficeVersion === next.canRestoreOfficeVersion &&
    prev.attachmentPreviewPath === next.attachmentPreviewPath &&
    prev.selectedLine === next.selectedLine &&
    prev.viewMode === next.viewMode &&
    prev.committing === next.committing &&
    prev.pushing === next.pushing &&
    prev.gitOperationLabel === next.gitOperationLabel &&
    prev.commitMenuAvailable === next.commitMenuAvailable &&
    prev.syncAhead === next.syncAhead &&
    prev.syncBehind === next.syncBehind &&
    prev.stagingFile === next.stagingFile &&
    prev.unstagingFile === next.unstagingFile &&
    prev.discardingFile === next.discardingFile &&
    prev.discardingAll === next.discardingAll &&
    prev.theme === next.theme
  );
});
