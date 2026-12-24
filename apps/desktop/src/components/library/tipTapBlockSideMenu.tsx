import { useEffect, useRef, useState, type ComponentType, type DragEvent as ReactDragEvent, type RefObject } from "react";
import { type Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plus,
  GripVertical,
  Type,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code2,
  Copy,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { cn } from "../../lib/utils";

/**
 * 块侧边栏把手（Multica editor/block-handle.tsx 同构移植，非官方 drag-handle 插件）。
 *
 * 为什么不用 @tiptap/extension-drag-handle：其 keydown 钩子每次按键都回调
 * onNodeChange → setState → 每键重渲染（真机打字卡的直接来源）；Multica 生产实现是
 * 手写 mousemove + posAtCoords，打字只是 hide()（state 已是 null，React 直接 bail out，
 * 零重渲染）。
 *
 * 与 Multica 的两处刻意差异（底层库能力不同，行为对齐）：
 * - 锚定菜单：Multica 用 Base UI Positioner 的 anchor prop；radix 无此 prop，且其
 *   Trigger 的 onPointerDown preventDefault 会杀死 grip 的原生拖拽——故用社区惯例：
 *   受控菜单 + 覆在 grip 上的 0 尺寸隐藏 Trigger 做锚（pointer-events-none），
 *   grip 本体保持普通按钮（onClick 开菜单 + draggable）。
 * - 插入动画：Multica 用 motion 淡入；这里 CSS transition（块间滑动 150ms）。
 */

/** 把手行高；与块首行文字居中。 */
const HANDLE_HEIGHT = 24;
/** "+" 与把手总宽，加上与块的间隙。 */
const HANDLE_OFFSET = 48;
/** 列表圆点/数字在列表项盒左侧，把手需让开。 */
const LIST_MARKER_GAP = 20;
/** 指针离开编辑器后把手存活时长（去把手的路上常掠过编辑器外）。 */
const HIDE_DELAY_MS = 200;

/** 把手作用的块：列表项（最内层），或文档顶层块。 */
type BlockTarget = { pos: number; node: ProseMirrorNode };

/** 把手按钮的落点（包裹层坐标）+ 悬停热区。 */
type HandlePosition = {
  target: BlockTarget;
  /** 热区：从把手到块左缘、块的整个高度。 */
  top: number;
  left: number;
  width: number;
  height: number;
  /** 按钮在热区内的 top：与首行文字居中。 */
  buttonTop: number;
};

const LIST_ITEM_TYPES = new Set(["listItem", "taskItem"]);

/** 可「转换为」的块型；表格/图片等叶子保持原类型（Multica canTurnInto 同构）。 */
const TURNABLE_TYPES = new Set([
  "paragraph",
  "heading",
  "codeBlock",
  "blockquote",
  "listItem",
  "taskItem",
  "bulletList",
  "orderedList",
  "taskList",
]);

/**
 * 指针位置处的把手目标：所在列表项（最内层），否则所在顶层块。
 * 列表项单独给把手：移动单项远比移动整个列表常见（Multica 同判定）。
 */
function resolveBlockTarget(doc: ProseMirrorNode, pos: number): BlockTarget | null {
  if (pos < 0 || pos > doc.content.size) return null;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (LIST_ITEM_TYPES.has(node.type.name)) return { pos: $pos.before(depth), node };
  }
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) };
  // depth 0：pos 停在图片等顶层叶子前面。
  const node = doc.nodeAt(pos);
  return node ? { pos, node } : null;
}

/** 块首行文字的垂直中心（coordsAtPos），把手与文字对齐的关键。 */
function firstLineCenter(view: EditorView, target: BlockTarget): number | null {
  const { node, pos } = target;
  let textStart: number | null = node.isTextblock ? pos + 1 : null;
  if (textStart === null) {
    node.descendants((child, offset) => {
      if (textStart !== null) return false;
      if (child.isTextblock) {
        textStart = pos + 1 + offset + 1;
        return false;
      }
      return true;
    });
  }
  if (textStart === null) return null;
  try {
    const coords = view.coordsAtPos(textStart);
    return (coords.top + coords.bottom) / 2;
  } catch {
    return null;
  }
}

/** 最近的可裁剪祖先左缘（overflow-x 裁剪处），把手伸出去会被裁。 */
function horizontalClipLeft(container: HTMLElement): number {
  let node: HTMLElement | null = container.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowX = window.getComputedStyle(node).overflowX;
    if (overflowX === "hidden" || overflowX === "auto" || overflowX === "scroll" || overflowX === "clip") {
      return node.getBoundingClientRect().left;
    }
    node = node.parentElement;
  }
  return 0;
}

/** 指针所在行的块目标与把手落点（Multica measureBlockHandle 同构）。 */
function measureBlockHandle(
  editor: Editor,
  container: HTMLElement,
  clientX: number,
  clientY: number,
): HandlePosition | null {
  if (editor.isDestroyed || !editor.isEditable) return null;
  const { view } = editor;
  const editorRect = view.dom.getBoundingClientRect();
  if (clientY < editorRect.top || clientY > editorRect.bottom) return null;
  // 探针收到文字列内：指针在页边空白也能找到所在行。
  const left = Math.min(Math.max(clientX, editorRect.left + 1), editorRect.right - 1);
  const hit = view.posAtCoords({ left, top: clientY });
  if (!hit) return null;
  const target = resolveBlockTarget(view.state.doc, hit.inside >= 0 ? hit.inside : hit.pos);
  if (!target) return null;
  const dom = view.nodeDOM(target.pos);
  if (!(dom instanceof HTMLElement)) return null;
  const containerRect = container.getBoundingClientRect();
  const blockRect = dom.getBoundingClientRect();
  const center = firstLineCenter(view, target) ?? blockRect.top + HANDLE_HEIGHT / 2;
  const markerGap = target.node.type.name === "listItem" ? LIST_MARKER_GAP : 0;
  // 窄视口放不下把手（会被祖先裁剪）时优雅隐藏。
  if (blockRect.width > 0) {
    const clipLeft = horizontalClipLeft(container);
    if (blockRect.left - HANDLE_OFFSET - markerGap < clipLeft - 4) return null;
  }
  // 热区从把手一直铺到块左缘、贯穿块全高：从块内任意一行左移都落在把手上，
  // 而不是穿过空白页边（那会离开编辑器触发隐藏）。
  return {
    target,
    top: blockRect.top - containerRect.top,
    left: blockRect.left - containerRect.left - HANDLE_OFFSET - markerGap,
    width: HANDLE_OFFSET + markerGap,
    height: Math.max(blockRect.height, HANDLE_HEIGHT),
    buttonTop: Math.max(0, center - blockRect.top - HANDLE_HEIGHT / 2),
  };
}

type TextBlockKind = "p" | "h1" | "h2" | "h3" | "bullet" | "ordered" | "task" | "quote" | "code";

const CONVERT_ITEMS: Array<{ kind: TextBlockKind; label: string; icon: ComponentType<{ className?: string }> }> = [
  { kind: "p", label: "正文", icon: Type },
  { kind: "h1", label: "标题 1", icon: Heading1 },
  { kind: "h2", label: "标题 2", icon: Heading2 },
  { kind: "h3", label: "标题 3", icon: Heading3 },
  { kind: "bullet", label: "无序列表", icon: List },
  { kind: "ordered", label: "有序列表", icon: ListOrdered },
  { kind: "task", label: "任务列表", icon: ListTodo },
  { kind: "quote", label: "引用", icon: Quote },
  { kind: "code", label: "代码块", icon: Code2 },
];

/** 列表项读作的块型 = 其所属列表的块型（Multica targetKind 同构）。 */
function targetKind(target: BlockTarget, doc: ProseMirrorNode): TextBlockKind | null {
  const node = target.node.type.name === "listItem" ? doc.resolve(target.pos).parent : target.node;
  switch (node.type.name) {
    case "paragraph": return "p";
    case "heading": {
      const level = node.attrs.level as number;
      return level === 1 ? "h1" : level === 2 ? "h2" : level === 3 ? "h3" : null;
    }
    case "codeBlock": return "code";
    case "blockquote": return "quote";
    case "bulletList": return "bullet";
    case "orderedList": return "ordered";
    case "taskList":
    case "taskItem": return "task";
    default: return null;
  }
}

/** 把选区换成目标块（不先选中会转换光标所在块，Multica selectBlockText 同构）。 */
function selectBlockText(editor: Editor, target: BlockTarget): void {
  const { state, view } = editor;
  const selection = TextSelection.between(
    state.doc.resolve(target.pos),
    state.doc.resolve(target.pos + target.node.nodeSize),
  );
  view.dispatch(state.tr.setSelection(selection));
}

/**
 * 「转换为」：先选中目标块，再清包裹（list/quote 的内容规则会让直接转换失败）、
 * 设目标块型；结束后留光标不留选区（选区会一直撑着气泡菜单）。Multica 同构。
 */
function turnBlockInto(editor: Editor, target: BlockTarget, kind: TextBlockKind): void {
  if (!TURNABLE_TYPES.has(target.node.type.name)) return;
  selectBlockText(editor, target);
  const chain = editor.chain().focus().clearNodes();
  switch (kind) {
    case "p": break;
    case "h1": chain.setNode("heading", { level: 1 }); break;
    case "h2": chain.setNode("heading", { level: 2 }); break;
    case "h3": chain.setNode("heading", { level: 3 }); break;
    case "bullet": chain.toggleBulletList(); break;
    case "ordered": chain.toggleOrderedList(); break;
    case "task": chain.toggleTaskList(); break;
    case "quote": chain.toggleBlockquote(); break;
    case "code": chain.toggleCodeBlock(); break;
  }
  chain.run();
  editor.commands.setTextSelection(editor.state.selection.to);
}

function duplicateBlock(editor: Editor, target: BlockTarget): void {
  const end = target.pos + target.node.nodeSize;
  editor.view.dispatch(editor.state.tr.insert(end, target.node).scrollIntoView());
}

function deleteBlock(editor: Editor, target: BlockTarget): void {
  editor.view.dispatch(
    editor.state.tr.deleteRange(target.pos, target.pos + target.node.nodeSize),
  );
}

/** 是否只有一个空段落的内容（空行上点 + 时不再另插一行）。 */
function emptyTextStart(target: BlockTarget): number | null {
  const { node, pos } = target;
  if (node.isTextblock && node.content.size === 0) return pos + 1;
  if (
    LIST_ITEM_TYPES.has(node.type.name) &&
    node.childCount === 1 &&
    node.firstChild?.isTextblock &&
    node.firstChild.content.size === 0
  ) {
    return pos + 2;
  }
  return null;
}

/**
 * 把手的 "+"：在目标块下方插入新行并把光标落上去、注入 "/" —— 直接复用斜杠菜单
 * （Multica openInsertMenuBelow 同构；不另做插入面板）。列表项得到的是兄弟项，
 * 在项下方加行保持在列表内。
 */
function openInsertBelow(editor: Editor, target: BlockTarget): void {
  const { state, view } = editor;
  const tr = state.tr;
  let caret = emptyTextStart(target);
  if (caret === null) {
    const end = target.pos + target.node.nodeSize;
    const sibling = LIST_ITEM_TYPES.has(target.node.type.name)
      ? target.node.type.createAndFill()
      : state.schema.nodes.paragraph?.create();
    if (!sibling) return;
    tr.insert(end, sibling);
    caret = sibling.isTextblock ? end + 1 : end + 2;
  }
  tr.setSelection(TextSelection.create(tr.doc, caret));
  tr.insertText("/");
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/**
 * 悬停把手：「+」在下方新行开斜杠菜单；grip 拖动块（ProseMirror 落点接管）
 * 或点开 转换/创建副本/删除 菜单。
 */
export function TipTapBlockSideMenu({
  editor,
  containerRef,
}: {
  editor: Editor;
  /** 编辑器内容的 relative 包裹层（把手坐标基准，与内容同层滚动不漂移）。 */
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const [position, setPosition] = useState<HandlePosition | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const hadPositionRef = useRef(false);
  // 块间滑动（150ms transition）只在把手已存在时启用；首次出现直接落位。
  const shouldGlide = hadPositionRef.current && position !== null;
  hadPositionRef.current = position !== null;
  // 菜单开启/拖拽进行中把手钉在块上；监听器读 ref，不重订阅（Multica 同款）。
  const pinnedRef = useRef(false);
  pinnedRef.current = menuOpen;
  const draggingRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frame = 0;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const cancelHide = () => {
      clearTimeout(hideTimer);
      hideTimer = undefined;
    };
    const hide = () => {
      cancelHide();
      if (pinnedRef.current || draggingRef.current) return;
      cancelAnimationFrame(frame);
      setPosition(null);
    };
    // 离开编辑器往往是把手指针的必经之路；给它一点时间抵达。
    const hideSoon = () => {
      cancelHide();
      hideTimer = setTimeout(hide, HIDE_DELAY_MS);
    };
    const onMove = (event: MouseEvent) => {
      cancelHide();
      // 按住按键 = 文本选区或拖拽进行中；挪动把手会扯断拖拽源。
      if (pinnedRef.current || draggingRef.current || event.buttons !== 0) return;
      if ((event.target as Element | null)?.closest?.("[data-block-handle]")) return;
      const { clientX, clientY } = event;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setPosition(measureBlockHandle(editor, container, clientX, clientY));
      });
    };
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", hideSoon);
    // 打字与远端更新会让块在把手下方移动；隐藏，等指针再次移动。
    editor.view.dom.addEventListener("keydown", hide);
    editor.on("update", hide);
    return () => {
      cancelAnimationFrame(frame);
      cancelHide();
      container.removeEventListener("mousemove", onMove);
      container.removeEventListener("mouseleave", hideSoon);
      editor.view.dom.removeEventListener("keydown", hide);
      editor.off("update", hide);
    };
  }, [editor, containerRef]);

  const run = (action: () => void) => {
    action();
    setMenuOpen(false);
    setPosition(null);
  };

  const onDragStart = (event: ReactDragEvent<HTMLButtonElement>) => {
    if (!position) return;
    const { target } = position;
    const { view } = editor;
    // 不 dispatch 成编辑器选区：选中块会在整个拖拽期撑起格式工具栏。
    const selection = NodeSelection.create(view.state.doc, target.pos);
    const slice = selection.content();
    const { dom, text } = view.serializeForClipboard(slice);
    event.dataTransfer.clearData();
    event.dataTransfer.setData("text/html", dom.innerHTML);
    event.dataTransfer.setData("text/plain", text);
    event.dataTransfer.effectAllowed = "copyMove";
    const blockDom = view.nodeDOM(target.pos);
    if (blockDom instanceof HTMLElement) event.dataTransfer.setDragImage(blockDom, 0, 0);
    // ProseMirror 自己的 drop 处理会读取：在落点插入 slice，`node` 负责删除原件。
    // `node` 是 prosemirror-view 运行时 Dragging 的字段，类型定义里没有。
    view.dragging = { slice, move: true, node: selection } as EditorView["dragging"];
    draggingRef.current = true;
  };

  const onDragEnd = () => {
    draggingRef.current = false;
    setMenuOpen(false);
    setPosition(null);
  };

  const target = position?.target ?? null;
  const current = target ? targetKind(target, editor.state.doc) : null;
  const canTurn = target ? TURNABLE_TYPES.has(target.node.type.name) : false;

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (!open) setPosition(null);
      }}
    >
      {position && target ? (
        <div
          data-block-handle=""
          className={cn(
            "absolute z-10",
            shouldGlide && "transition-[top,left] duration-150 ease-out motion-reduce:transition-none",
          )}
          style={{ top: position.top, left: position.left, width: position.width, height: position.height }}
        >
          <div
            className={cn(
              "absolute left-0 flex items-center gap-0.5",
              shouldGlide && "transition-[top] duration-150 ease-out motion-reduce:transition-none",
            )}
            style={{ top: position.buttonTop, height: HANDLE_HEIGHT }}
          >
            <button
              type="button"
              aria-label="在下方插入"
              title="在下方插入"
              className="flex size-6 items-center justify-center rounded-sm text-[var(--text-tertiary)] transition-colors hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
              // 光标留在编辑器里；点击后落点在新行上。
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(() => openInsertBelow(editor, target))}
            >
              <Plus className="size-4" />
            </button>
            {/* radix 锚点：0 尺寸 Trigger 覆在 grip 上（pointer-events-none 不抢事件），
                菜单弹出位置即 grip 所在；grip 本体保持原生拖拽。 */}
            <div className="relative flex h-6 w-4">
              <DropdownMenuTrigger asChild>
                <span className="pointer-events-none absolute inset-0" aria-hidden tabIndex={-1} />
              </DropdownMenuTrigger>
              <button
                type="button"
                draggable
                aria-label="块操作：点击打开菜单，拖动移动"
                title="点击打开菜单，拖动移动"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex h-6 w-4 cursor-grab items-center justify-center rounded-sm text-[var(--text-tertiary)] transition-colors hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)] active:cursor-grabbing"
                onClick={() => setMenuOpen(true)}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              >
                <GripVertical className="size-4" />
              </button>
            </div>
          </div>
          <DropdownMenuContent align="start" sideOffset={6} className="min-w-44">
            {canTurn ? (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px]">转换为</DropdownMenuLabel>
                  {/* 子菜单会被这个锚定菜单当成「兄弟」而关闭，块类型平铺为图标网格。 */}
                  <div className="grid grid-cols-5 gap-0.5 px-1 pb-1">
                    {CONVERT_ITEMS.map((item) => (
                      <DropdownMenuItem key={item.kind} asChild>
                        <button
                          type="button"
                          aria-label={item.label}
                          title={item.label}
                          className={cn(
                            "flex size-8 items-center justify-center rounded-md p-0 text-[var(--text-secondary)] data-[highlighted]:bg-[var(--nav-item-hover-bg)] data-[highlighted]:text-[var(--text)]",
                            current === item.kind && "bg-[var(--nav-item-hover-bg)] text-[var(--text)]",
                          )}
                          onClick={() => run(() => turnBlockInto(editor, target, item.kind))}
                        >
                          <item.icon className="size-4" />
                        </button>
                      </DropdownMenuItem>
                    ))}
                  </div>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem onClick={() => run(() => duplicateBlock(editor, target))}>
              <Copy className="size-3.5" />
              创建副本
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-red-500 data-[highlighted]:bg-red-500/10 data-[highlighted]:text-red-500"
              onClick={() => run(() => deleteBlock(editor, target))}
            >
              <Trash2 className="size-3.5" />
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </div>
      ) : null}
    </DropdownMenu>
  );
}
