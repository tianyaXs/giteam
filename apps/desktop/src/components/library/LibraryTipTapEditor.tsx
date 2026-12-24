import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import { FileText, Maximize2, Minimize2, Send, Star, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useInlineTitle } from "./useInlineTitle";
import { EDITOR_EXTENSIONS } from "./tipTapExtensions";
import { TipTapBubbleMenu } from "./tipTapBubbleMenu";
import { TipTapBlockSideMenu } from "./tipTapBlockSideMenu";
import { installSlashRender } from "./tipTapSlashPopup";

/**
 * 资料库 TipTap 版 Markdown 文档编辑器（Multica 集成方式重写版）。
 *
 * 架构决策全部照搬 Multica 生产验证（multica-ai/multica packages/views/editor）：
 * 1. 单一 Markdown 管线：@tiptap/markdown 双向转换，加载 contentType:'markdown'，保存 getMarkdown()。
 * 2. shouldRerenderOnTransaction:false —— 编辑器事务不触发 React 重渲染，打字零 React 开销。
 * 3. 扩展数组模块级常量一次装配，回调走 ref —— 编辑器实例永不重建。
 * 4. 交互层 = 气泡菜单（选区浮出，portal+floating-ui）+ 斜杠命令（/ 唤起块插入），
 *    均为 Multica 同构，桌面 webview 生产验证；不做固定工具栏妥协。
 * 5. 防抖包住「序列化+落盘」整体；lastEmittedRef 水线跳过无变化落盘；失败保持脏态可重试。
 *
 * 对外 props 与 BlockNote 版完全一致：切换接线只需换 import。
 */


type LibraryTipTapEditorProps = {
  path: string;
  /** 磁盘上的 markdown 原文（进入编辑器时的初始内容）。 */
  content: string;
  pinned?: boolean;
  onTogglePin?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onSendToAgent?: (selectedText: string) => void;
  onSaved: (content: string) => void;
  onClose: () => void;
};

/** 读 html.dark / data-theme，MutationObserver 响应运行时切换（与 BlockNote 版一致）。 */
function useDomTheme(): "light" | "dark" {
  const read = () =>
    document.documentElement.classList.contains("dark") ||
    document.documentElement.getAttribute("data-theme") === "dark"
      ? "dark"
      : "light";
  const [theme, setTheme] = useState<"light" | "dark">(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/**
 * TipTap 版文档编辑器：顶栏/标题/保存链与 BlockNote 版完全一致。
 * 内容变更 → 防抖「getMarkdown + 写盘」；卸载/⌘S 立即冲刷；写盘失败保持脏态可重试。
 */
export function LibraryTipTapEditor({
  path,
  content,
  pinned = false,
  onTogglePin,
  expanded = false,
  onToggleExpand,
  onSendToAgent,
  onSaved,
  onClose,
}: LibraryTipTapEditorProps) {
  const theme = useDomTheme();
  const [activePath, setActivePath] = useState(path);
  const [error, setError] = useState("");
  const [selectedText, setSelectedText] = useState("");
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const lastEmittedRef = useRef(content);
  const fileName = activePath.split("/").pop() || activePath;
  const baseName = fileName.replace(/\.[^.]+$/, "");
  const title = useInlineTitle(activePath, fileName, (newRel) => {
    setActivePath(newRel);
    setError("");
  });

  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const pathRef = useRef(activePath);
  pathRef.current = activePath;
  // 编辑器内容包裹层（块把手坐标基准，Multica wrapperRef 同构）。
  const wrapperRef = useRef<HTMLDivElement>(null);

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    content,
    contentType: "markdown",
    extensions: EDITOR_EXTENSIONS,
    // onCreate：首行 H1 与文档标题同名时折叠进顶部大标题（与 BlockNote 版行为一致）；
    // 折叠是挂载期一次性文档变换，手动清脏：折叠不是用户输入，不应当作修改落盘。
    onCreate: ({ editor: ed }) => {
      const first = ed.state.doc.firstChild;
      if (!first || first.type.name !== "heading" || first.attrs.level !== 1) return;
      const headingText = first.textContent.trim();
      if (headingText !== baseName) return;
      const end = first.content.size + 1;
      ed.chain()
        .focus(undefined, { scrollIntoView: false })
        .deleteRange({ from: 0, to: Math.min(end, ed.state.doc.content.size) })
        .run();
      dirtyRef.current = false;
      lastEmittedRef.current = ed.getMarkdown();
    },
    onUpdate: ({ editor: ed }) => {
      dirtyRef.current = true;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        flushSave(ed);
      }, 800);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      const { from, to, empty } = ed.state.selection;
      setSelectedText(empty ? "" : ed.state.doc.textBetween(from, to, "\n").trim());
    },
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  // 斜杠命令弹层渲染器（组件层注入，Multica suggestion-popup 同构）。
  useEffect(() => {
    if (!editor) return;
    installSlashRender(editor);
  }, [editor]);

  /** 立即「序列化 + 落盘」（防抖到期 / 卸载 / ⌘S / 交给 Agent 前调用；无脏内容时 no-op）。 */
  const flushSave = useCallback(
    (ed: Editor | null) => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (!ed || ed.isDestroyed) return;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const markdown = ed.getMarkdown();
      if (markdown === lastEmittedRef.current) {
        return;
      }
      lastEmittedRef.current = markdown;
      void invoke("library_write_text", { path: pathRef.current, content: markdown })
        .then(() => {
          onSavedRef.current(markdown);
        })
        .catch((e) => {
          // 写盘失败保持脏态：内容仍在编辑器里，用户可 ⌘S 或继续编辑触发重试。
          dirtyRef.current = true;
          setError(String(e));
        });
    },
    []
  );

  // 卸载（切换文件/关闭预览）时立即落盘未保存修改。
  useEffect(
    () => () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const markdown = ed.getMarkdown();
      if (markdown === lastEmittedRef.current) return;
      lastEmittedRef.current = markdown;
      void invoke("library_write_text", { path: pathRef.current, content: markdown }).catch(() => {
        /* 卸载期无 UI 可报错，放弃重试（下次打开以磁盘为准）。 */
      });
    },
    []
  );

  // ⌘S / Ctrl+S 立即落盘。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        flushSave(editorRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flushSave]);

  const displayTitle = baseName || "未命名文档";

  return (
    <div className="library-md-editor flex h-full min-h-0 flex-col">
      {/* 单顶栏：与多维表格同一视觉语言 */}
      <div className="flex items-center gap-2.5 border-b border-[var(--chrome-line)] px-3 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/15">
          <FileText className="size-3.5 text-blue-500" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate px-0.5 text-[12px] font-medium" title={activePath}>
            {displayTitle}
          </div>
        </div>
        {title.error ? <span className="truncate text-[11px] text-red-400">{title.error}</span> : null}
        {error ? <span className="truncate text-[11px] text-red-400">{error}</span> : null}
        {onSendToAgent ? (
          <button
            type="button"
            title={selectedText ? `带着选中的 ${selectedText.length} 字交给 Agent` : "把文档交给 Agent 续写/整理"}
            onClick={() => {
              flushSave(editorRef.current);
              onSendToAgent(selectedText);
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            <Send className="size-3" aria-hidden />
            {selectedText ? "改写选中" : "交给 Agent"}
          </button>
        ) : null}
        {onTogglePin ? (
          <button
            type="button"
            onClick={onTogglePin}
            aria-label={pinned ? "取消收藏" : "收藏"}
            title={pinned ? "取消收藏" : "收藏"}
            className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            <Star className={cn("size-3.5", pinned && "fill-[var(--warning)] text-[var(--warning)]")} aria-hidden />
          </button>
        ) : null}
        {onToggleExpand ? (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={expanded ? "还原预览宽度" : "展开全宽预览"}
            title={expanded ? "还原预览宽度" : "展开全宽预览"}
            className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            {expanded ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            flushSave(editorRef.current);
            onClose();
          }}
          aria-label="关闭"
          className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {/* 大号文档标题（唯一改名入口）：左缘对齐正文 .tiptap 的 padding-left 56px（块把手区 48 + 呼吸 8）。 */}
      <div className="shrink-0 px-14 pb-1 pt-4">
        {title.editingTitle ? (
          <input
            autoFocus
            value={title.title}
            onChange={(e) => title.changeTitle(e.target.value)}
            onBlur={() => void title.commit()}
            onKeyDown={(e) => {
              // IME 守卫（项目铁律）：组合输入中的 Enter 是选字不是提交。
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") void title.commit();
              if (e.key === "Escape") title.stopEdit();
            }}
            aria-label="文档标题"
            // 幽灵编辑态（Notion 同款）：无框无底，仅靠 caret 指示可编辑——不与展示态几何互斥（零位移由两态同类保证）。
            className="w-full rounded-md border border-transparent bg-transparent px-0 py-0.5 text-[22px] font-semibold leading-[1.4] tracking-tight outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={title.startEdit}
            title="点击修改标题"
            // 幽灵边框占位：与编辑态 input 同几何（border+py+leading），进编辑只有边框透明→可见，零位移。
            className="block max-w-full truncate rounded-md border border-transparent px-0 py-0.5 text-left text-[22px] font-semibold leading-[1.4] tracking-tight hover:bg-[var(--nav-item-hover-bg)]"
          >
            {displayTitle}
          </button>
        )}
      </div>

      {/* 编辑区：气泡菜单/斜杠弹层均 portal 到 body（TipTapBubbleMenu / SlashPopup 内部处理） */}
      <div className="library-tiptap-body min-h-0 flex-1 overflow-y-auto" data-lenis-prevent data-theme={theme}>
        {editor ? (
          <>
            <div ref={wrapperRef} className="relative min-h-full">
              <EditorContent editor={editor} />
              <TipTapBlockSideMenu editor={editor} containerRef={wrapperRef} />
            </div>
            <TipTapBubbleMenu editor={editor} />
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-[var(--text-tertiary)]">加载编辑器…</div>
        )}
      </div>
    </div>
  );
}
