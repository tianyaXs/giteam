import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { GitWorktreeFileContent } from "../../lib/types";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";

const DocumentPreviewToolbar = lazy(() => import("./DocumentPreviewToolbar").then((module) => ({
  default: module.DocumentPreviewToolbar
})));
const DocumentPreviewViewer = lazy(() => import("./DocumentPreviewViewer").then((module) => ({
  default: module.DocumentPreviewViewer
})));

type FilePreviewPanelProps = {
  /** 本地绝对路径（工具栏「打开/复制路径/恢复版本」语义锚点）。 */
  previewPath: string;
  /** 展示名（面板标题/不支持预览提示；相对路径或文件名）。 */
  displayName: string;
  content: GitWorktreeFileContent;
  /** office 版本栈深 >0 时显示「恢复上一版」按钮（App 侧管理计数与恢复动作）。 */
  canRestorePreviousVersion?: boolean;
  onRestorePreviousVersion?: () => void;
  onRequestModify?: (path: string, content: GitWorktreeFileContent) => void;
  onDownload?: (base64: string, fileName: string, mime?: string) => void;
  onOpenExternal?: () => void;
  onCopyPath?: (path: string) => void;
  /** 工具栏收起钮：优先折叠右栏，无折叠回调时关闭预览页签。 */
  onCollapse?: () => void;
  className?: string;
};

/** 右侧栏文件预览页签的独立面板：文档预览（markdown/office/pdf/图片）+ 工具栏。
 *  从 GitChangesPanel 抽出——附件/agent 产物预览不再寄宿「变更」页签，
 *  变更/审查回归纯 git 列表职责。zoom 状态面板自持，换文件自动恢复自动适配。 */
export function FilePreviewPanel({
  previewPath,
  displayName,
  content,
  canRestorePreviousVersion = false,
  onRestorePreviousVersion,
  onRequestModify,
  onDownload,
  onOpenExternal,
  onCopyPath,
  onCollapse,
  className
}: FilePreviewPanelProps) {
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

  // 切换附件时恢复自动适配，避免上一文件的缩放残留。zoom 重置为 1（100%）作为
  // "未量测"基线：viewer 会先按 100% 布局量出 fit-width，再回调把工具栏改成真实适配比例。
  useEffect(() => {
    previewZoomAutoRef.current = true;
    setPreviewZoomAuto(true);
    setPreviewZoom(1);
  }, [previewPath]);

  const previewSupported = content.previewSupported !== false;
  const previewReason = content.previewReason || "该文件可能是二进制文件或包含不可解析内容，暂不支持文本预览。";
  const previewFileName = displayName.split(/[\\/]/).pop() || displayName;
  const selectedFileExt = previewFileName.split(".").pop()?.toLowerCase() || "";
  const shouldUseMarkdownPreview = content.previewKind === "markdown" || selectedFileExt === "md" || selectedFileExt === "markdown" || selectedFileExt === "mdx";
  const shouldUseDocumentPreview = shouldUseMarkdownPreview || (Boolean(content.dataBase64) && content.previewKind !== "text");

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

  let body: ReactNode;
  if (shouldUseDocumentPreview) {
    body = (
      <Suspense fallback={(
        <Empty className="h-full rounded-none border-0">
          <EmptyDescription>Loading document preview...</EmptyDescription>
        </Empty>
      )}>
        <DocumentPreviewViewer
          filePath={displayName}
          content={content}
          zoom={previewZoom}
          zoomAuto={previewZoomAuto}
          onFitZoomReady={applyAutoFitZoom}
          canRestorePreviousVersion={canRestorePreviousVersion}
          onRestorePreviousVersion={onRestorePreviousVersion}
          setPreviewZoom={applyPreviewZoom}
          setPreviewZoomAuto={applyPreviewZoomAuto}
        />
      </Suspense>
    );
  } else {
    body = renderUnsupportedPreview();
  }

  return (
    <div className={cn("gt-monaco-diff-shell gt-monaco-diff-shell-document flex h-full min-h-0 flex-col", className)}>
      <Suspense fallback={<div className="h-11 shrink-0 border-b border-border/55 bg-card/70" aria-hidden="true" />}>
        <DocumentPreviewToolbar
          filePath={previewPath || displayName}
          mime={content.mime}
          hasBinary={Boolean(content.dataBase64)}
          zoom={previewZoom}
          zoomAuto={previewZoomAuto}
          onZoomChange={changePreviewZoom}
          onRequestModify={() => onRequestModify?.(displayName, content)}
          onDownload={() => onDownload?.(content.dataBase64 || "", displayName, content.mime)}
          onOpenExternal={onOpenExternal}
          onCopyPath={() => onCopyPath?.(previewPath || displayName)}
          onCollapse={onCollapse}
        />
      </Suspense>
      <div className="gt-document-preview-body min-h-0 flex-1">{body}</div>
    </div>
  );
}
