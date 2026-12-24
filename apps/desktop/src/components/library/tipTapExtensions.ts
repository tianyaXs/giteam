import StarterKit from "@tiptap/starter-kit";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import Typography from "@tiptap/extension-typography";
import Placeholder from "@tiptap/extension-placeholder";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table/row";
import { TableHeader } from "@tiptap/extension-table/header";
import { TableCell } from "@tiptap/extension-table/cell";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { Markdown } from "@tiptap/markdown";
import SlashCommand from "./tipTapSlashCommand";
import { common, createLowlight } from "lowlight";

/**
 * 扩展装配（Multica 集成方式）：
 * - 模块级常量一次装配，编辑器实例永不重建（Multica: extensions useState）。
 * - Link 在 Markdown 之前（Multica 注释：linkOnPaste 的 handlePaste 须先于 markdown 粘贴通配）。
 * - Table renderWrapper:true —— 表格包 overflow-x:auto wrapper（Multica 同款，宽表横滚收在表内）。
 * - 代码块走 lowlight 常用语言集（Multica: codeLowlight）。
 * - Markdown 单一管线：加载 contentType:'markdown'，保存 getMarkdown()（GFM 表格/任务列表）。
 * - StarterKit 的 link/codeBlock 关闭，用下方独立配置替换（独立可调参数）。
 */
const lowlight = createLowlight(common);

export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: false,
    codeBlock: false,
  }),
  CodeBlockLowlight.configure({
    lowlight,
    defaultLanguage: "text",
    HTMLAttributes: { class: "library-tt-codeblock" },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Link.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: "https",
  }),
  Image.configure({ HTMLAttributes: { class: "library-tt-img" } }),
  Highlight.configure({ multicolor: false }),
  Typography,
  Table.configure({ resizable: false, renderWrapper: true }),
  TableRow,
  TableHeader,
  TableCell,
  Placeholder.configure({ placeholder: "输入正文，输入 / 唤起命令菜单" }),
  SlashCommand,
  Markdown.configure({
    markedOptions: { gfm: true },
  }),
];
