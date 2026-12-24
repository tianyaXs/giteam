import { useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { NodeSelection } from "@tiptap/pm/state";
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Highlighter,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code2,
  Link2,
  Unlink,
} from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * 编辑器气泡菜单：官方 @tiptap/react/menus BubbleMenu 组件 + giteam 主题内容。
 *
 * 官方插件层（BubbleMenuPlugin）承担全部生命周期，本组件只声明内容与 shouldShow 门槛：
 * - updateDelay=250 评估防抖：preedit 期间的瞬态选区事务不触发显隐翻转（自写版逐事务
 *   mount/unmount，中文输入每词闪一轮——用户实测症状，勿回退到自写定位/显隐）。
 * - view.composing 冻结 + compositionend 重估：IME 组合期完全不再评估。
 * - 常驻 DOM 元素翻 visibility/opacity（PLUGIN_MANAGED_STYLE_PROPERTIES），非 mount/unmount。
 * - createPortal 内置；appendTo 指定 document.body 逃逸祖先 overflow 裁剪（WKWebView 同款约束）。
 * - useEditorState 精确订阅格式态：事务不连带文档重渲染。
 */

type BubbleState = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  highlight: boolean;
  h1: boolean;
  h2: boolean;
  h3: boolean;
  bullet: boolean;
  ordered: boolean
  task: boolean;
  quote: boolean;
  codeBlock: boolean;
  link: boolean;
};

type ShouldShowProps = {
  editor: Editor;
  view: { composing: boolean };
  state: { selection: import("@tiptap/pm/state").Selection };
};

function shouldShow({ editor, state }: ShouldShowProps): boolean {
  // 空选区不显示；代码块内不显示行内格式（代码块有自己的操作面）。
  if (state.selection.empty) return false;
  if (editor.isActive("codeBlock")) return false;
  // NodeSelection（图片等）不显示行内格式菜单（官方默认会显示 NodeSelection，见 virtualElement 分支）。
  if (state.selection instanceof NodeSelection) return false;
  return true;
}

const TOOLBTN =
  "flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]";

type BtnProps = {
  active?: boolean;
  title: string;
  onRun: () => void;
  children: React.ReactNode;
};

function Btn({ active, title, onRun, children }: BtnProps) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onRun}
      className={cn(TOOLBTN, active && "bg-[var(--primary-soft)] text-[var(--stats-accent)]")}
    >
      {children}
    </button>
  );
}

const SEP = <span className="mx-1 h-4 w-px bg-[var(--chrome-line)]" />;

export function TipTapBubbleMenu({ editor }: { editor: Editor }) {
  const fmt = useEditorState({
    editor,
    selector: ({ editor: e }): BubbleState => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      highlight: e.isActive("highlight"),
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"),
      quote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
      link: e.isActive("link"),
    }),
  });

  if (!fmt) return null;
  const chain = () => editor.chain().focus();

  const toggleLink = () => {
    if (fmt.link) {
      editor.chain().focus().unsetLink().run();
      return;
    }
    // 试点版：为选区套 https 链接；完整 URL 输入弹层后续迭代（BlockNote 版同功能面对齐）。
    const url = window.prompt("链接地址（https://…）");
    if (!url) return;
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  return (
    <BubbleMenu
      editor={editor}
      appendTo={() => document.body}
      // 默认 updateDelay=250 官方已验：瞬态事务（IME preedit/瞬时选区抖动）不翻显隐。
      shouldShow={shouldShow}
      options={{ placement: "top", offset: 8 }}
    >
      <div
        className="library-tt-bubble flex items-center gap-0.5 rounded-lg border border-[var(--chrome-line)] bg-[var(--bg)] px-1 py-0.5 shadow-xl"
        onMouseDown={(e) => e.preventDefault()}
      >
        <Btn active={fmt.bold} title="加粗 ⌘B" onRun={() => chain().toggleBold().run()}>
          <Bold className="size-3.5" />
        </Btn>
        <Btn active={fmt.italic} title="斜体 ⌘I" onRun={() => chain().toggleItalic().run()}>
          <Italic className="size-3.5" />
        </Btn>
        <Btn active={fmt.strike} title="删除线" onRun={() => chain().toggleStrike().run()}>
          <Strikethrough className="size-3.5" />
        </Btn>
        <Btn active={fmt.code} title="行内代码" onRun={() => chain().toggleCode().run()}>
          <Code className="size-3.5" />
        </Btn>
        <Btn active={fmt.highlight} title="高亮" onRun={() => chain().toggleHighlight().run()}>
          <Highlighter className="size-3.5" />
        </Btn>
        {SEP}
        <Btn active={fmt.link} title={fmt.link ? "移除链接" : "添加链接"} onRun={toggleLink}>
          {fmt.link ? <Unlink className="size-3.5" /> : <Link2 className="size-3.5" />}
        </Btn>
        {SEP}
        <Btn active={fmt.h1} title="标题 1" onRun={() => chain().toggleHeading({ level: 1 }).run()}>
          <Heading1 className="size-4" />
        </Btn>
        <Btn active={fmt.h2} title="标题 2" onRun={() => chain().toggleHeading({ level: 2 }).run()}>
          <Heading2 className="size-4" />
        </Btn>
        <Btn active={fmt.h3} title="标题 3" onRun={() => chain().toggleHeading({ level: 3 }).run()}>
          <Heading3 className="size-4" />
        </Btn>
        {SEP}
        <Btn active={fmt.bullet} title="无序列表" onRun={() => chain().toggleBulletList().run()}>
          <List className="size-4" />
        </Btn>
        <Btn active={fmt.ordered} title="有序列表" onRun={() => chain().toggleOrderedList().run()}>
          <ListOrdered className="size-4" />
        </Btn>
        <Btn active={fmt.task} title="任务列表" onRun={() => chain().toggleTaskList().run()}>
          <ListTodo className="size-4" />
        </Btn>
        <Btn active={fmt.quote} title="引用" onRun={() => chain().toggleBlockquote().run()}>
          <Quote className="size-4" />
        </Btn>
        <Btn active={fmt.codeBlock} title="代码块" onRun={() => chain().toggleCodeBlock().run()}>
          <Code2 className="size-4" />
        </Btn>
      </div>
    </BubbleMenu>
  );
}
