import { useRef, useState } from "react";
import { LibraryTipTapEditor } from "./LibraryTipTapEditor";

const SAMPLE = `# 试点验证文档

这是 **TipTap 裸用**编辑器的对照试验。要点：

- 单一 markdown 管线（@tiptap/markdown）
- shouldRerenderOnTransaction 关闭，打字零 React 重渲染
- 气泡菜单（选区浮出）+ 斜杠命令（/ 唤起块插入）
- 防抖序列化 + 落盘

## 代码块

\`\`\`ts
const x: number = 42;
\`\`\`

## 表格

| 列 A | 列 B |
| --- | --- |
| 1 | 2 |

> 引用一段话验证样式。

- [ ] 任务项一
- [x] 任务项二
`;

export function TipTapLabApp() {
  const [markdown, setMarkdown] = useState(SAMPLE);
  const [savedAt, setSavedAt] = useState("");
  const savedRef = useRef(0);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)", color: "var(--text)" }}>
      <div style={{ padding: "8px 14px", fontSize: 12, opacity: 0.8 }}>
        TipTap lab — 保存次数 {savedRef.current} · 最近落盘 {savedAt || "无"}（lab 内存假写盘，不碰真实文件）
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <LibraryTipTapEditor
          key="lab-doc"
          path="lab/试点文档.md"
          content={markdown}
          onSaved={(next) => {
            savedRef.current += 1;
            savedRef.current; // 顶栏读同一 ref
            setSavedAt(new Date().toLocaleTimeString());
            setMarkdown(next);
          }}
          onClose={() => {}}
        />
      </div>
    </div>
  );
}
