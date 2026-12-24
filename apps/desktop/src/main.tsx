import React from "react";
import ReactDOM from "react-dom/client";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";
import "lenis/dist/lenis.css";
import { App } from "./App";
import { invoke } from "./lib/platform";
import "./styles/shadcn.css";
import "./styles/composer.css";
import "./styles/index.css";

// 运行时错误落盘闭环：WKWebView 的控制台不可见，React 19 默认只打控制台，
// 统一落 ~/.giteam/ui-debug.log 才能离线排查。
function reportRuntimeError(error: unknown, errorInfo: { componentStack?: string | null }) {
  const message = String((error as Error)?.message || error || "");
  const stack = String((error as Error)?.stack || "").slice(0, 3500);
  const cs = errorInfo.componentStack ? String(errorInfo.componentStack).slice(0, 2000) : "none";
  void invoke("append_ui_debug_log", { line: `[runtime-error] ${message}\n[stack] ${stack}\n[componentStack] ${cs}` }).catch(() => {});
}

// 文档滚动兜底（纯保险层）：html overflow:hidden + body position:fixed/clip、
// .wb clip 已让文档在机制上不可滚（body/.wb 均为非滚动容器，native scroll-into-view
// 无处可推），但 WKWebView 的 native 行为不完全可控，保留最后防线：仅监听 window 级
// scroll（只在文档级滚动时触发，容器级滚动零开销），文档级滚动位非零即归零（含 body）。
window.addEventListener("scroll", () => {
  const doc = document.documentElement;
  const body = document.body;
  if (doc.scrollTop !== 0 || doc.scrollLeft !== 0 || body.scrollTop !== 0 || window.scrollY !== 0 || window.scrollX !== 0) {
    window.scrollTo(0, 0);
    body.scrollTop = 0;
    body.scrollLeft = 0;
  }
}, { passive: true });

// 全局禁用原生右键菜单（桌面应用语义）：右键菜单一律由应用自造（repo 图标/资料库列表/Grid
// 行菜单等），WKWebView 原生菜单（AutoFill/查找/服务）在自造菜单之上叠加弹出真机已复现。
// preventDefault 在派发完成后才执行默认动作判定，放 window bubble 阶段即可压掉且不干扰
// 各组件自己的 onContextMenu 处理器弹自造菜单。
window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!, {
  onUncaughtError: reportRuntimeError,
  onCaughtError: reportRuntimeError,
}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
