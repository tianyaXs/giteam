import { Extension } from "@tiptap/core";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import type { Editor, Range } from "@tiptap/core";
import {
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code2,
  Minus,
  type LucideIcon,
} from "lucide-react";

/**
 * 斜杠命令（Multica slash-command-extension + suggestion-popup 同构）：
 * `/` 触发 → Suggestion 插件过滤 → ReactRenderer 渲染弹层 → floating-ui 定位（popup 组件内）。
 */

export type SlashItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  command: (props: { editor: Editor; range: Range }) => void;
  /** 别名（拼音头/英文），过滤用。 */
  keywords?: string;
  /** 菜单右侧的 markdown 提示符（Multica 同款：#/##/-/1./[ ]/>）。 */
  hint?: string;
};

export const SLASH_ITEMS: SlashItem[] = [
  { id: "h1", label: "一级标题", icon: Heading1, hint: "#", keywords: "h1 heading1 biaoji", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode("heading", { level: 1 }).run() },
  { id: "h2", label: "二级标题", icon: Heading2, hint: "##", keywords: "h2 heading2", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode("heading", { level: 2 }).run() },
  { id: "h3", label: "三级标题", icon: Heading3, hint: "###", keywords: "h3 heading3", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode("heading", { level: 3 }).run() },
  { id: "bullet", label: "无序列表", icon: List, hint: "-", keywords: "ul list liebiao", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleBulletList().run() },
  { id: "ordered", label: "有序列表", icon: ListOrdered, hint: "1.", keywords: "ol list youxu", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleOrderedList().run() },
  { id: "task", label: "任务列表", icon: ListTodo, hint: "[ ]", keywords: "todo task renwu", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleTaskList().run() },
  { id: "quote", label: "引用", icon: Quote, hint: ">", keywords: "quote blockquote yinyong", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleBlockquote().run() },
  { id: "code", label: "代码块", icon: Code2, hint: "```", keywords: "code daima", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleCodeBlock().run() },
  { id: "hr", label: "分割线", icon: Minus, hint: "---", keywords: "hr divider fengexian", command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setHorizontalRule().run() },
];

/** 中英混合前缀过滤（含 keywords 别名）。 */
export function filterSlashItems(query: string): SlashItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_ITEMS;
  return SLASH_ITEMS.filter(
    (item) => item.label.toLowerCase().includes(q) || (item.keywords ?? "").includes(q)
  );
}

/** popup 组件渲染器协议（组件层实现并注入，见 tipTapSuggestionRender.ts）。 */
export type SlashRenderInjector = (props: {
  editor: Editor;
  items: () => SlashItem[];
}) => {
  onStart: (props: SuggestionProps<SlashItem>) => void;
  onUpdate: (props: SuggestionProps<SlashItem>) => void;
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
  onExit: (props: SuggestionProps<SlashItem>) => void;
};

let renderInjector: SlashRenderInjector | null = null;

/** 组件层注入渲染器（避免扩展模块直接 import React 组件形成环）。 */
export function setSlashRenderInjector(injector: SlashRenderInjector) {
  renderInjector = injector;
}

const SlashCommand = Extension.create({
  name: "slashCommand",

  addOptions() {
    return {
      filter: filterSlashItems,
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      Suggestion({
        editor,
        char: "/",
        // 默认 [" "] 只允许空格前缀触发——句首/汉字后打 / 不激活（lab 实证）。
        // 文档编辑器没有命令边界语义，放宽为任意前缀（Multica builtin 同款 null）。
        allowedPrefixes: null,
        allowSpaces: false,
        startOfLine: false,
        items: ({ query }) => this.options.filter(query),
        command: ({ editor: ed, range, props }) => {
          props.command({ editor: ed, range });
        },
        // 渲染器注入点：钩子内实时取最新 injector（useEffect 注入晚于插件装配，闭包不能当场捕获）。
        render: () => ({
          onStart: (props) => renderInjector?.({ editor, items: () => SLASH_ITEMS }).onStart(props),
          onUpdate: (props) => renderInjector?.({ editor, items: () => SLASH_ITEMS }).onUpdate(props),
          onKeyDown: (props) => renderInjector?.({ editor, items: () => SLASH_ITEMS }).onKeyDown(props) ?? false,
          onExit: (props) => renderInjector?.({ editor, items: () => SLASH_ITEMS }).onExit(props),
        }),
      }),
    ];
  },
});

export default SlashCommand;
export type { SuggestionProps, SuggestionKeyDownProps };
