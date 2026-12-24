import type { CSSProperties } from "react";
import {
  CloudIcon,
  GitBranchIcon,
  Bot,
  Globe,
  FileDiff,
  FileText,
  HistoryIcon,
  ListChecksIcon,
  SparklesIcon,
  SquareTerminalIcon,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import layoutSidebarIconUrl from "./layout_sidebar_icon_159994.png";
import layoutSidebarReverseIconUrl from "./layout_sidebar_reverse_icon_184859.png";

export type RightPaneTab = "worktree" | "changes" | "review" | "terminal" | "skills" | "remoteRepos" | "browser" | "assetGraph" | "childSession" | "filePreview" | "turnDiff";

// 锚定页签（不可关闭、关闭他签后的回落目标）：terminal——审查/变更不再默认展开，
// git 数据只在用户真正打开 git 类页签后加载（App 侧 gitPaneArmed 门）。
export const PINNED_RIGHT_PANE_TAB = "terminal" satisfies RightPaneTab;

export type OptionalRightPaneTab = Exclude<RightPaneTab, typeof PINNED_RIGHT_PANE_TAB>;

export const RIGHT_PANE_TAB_ORDER: RightPaneTab[] = ["changes", "worktree", "review", "terminal", "remoteRepos", "browser", "childSession", "filePreview", "turnDiff"];

export const RIGHT_PANE_TAB_ICONS: Record<RightPaneTab, LucideIcon> = {
  changes: ListChecksIcon,
  worktree: GitBranchIcon,
  // 审查页签：点击展开时把 git 面板钉定到当前项目，之后不随会话/项目切换漂移。
  review: FileDiff,
  terminal: SquareTerminalIcon,
  remoteRepos: CloudIcon,
  skills: SparklesIcon,
  browser: Globe,
  assetGraph: Waypoints,
  // 子会话页签是事件驱动的轻量阅读入口，使用 Bot 突出 agent 身份而不是常规工具模块。
  childSession: Bot,
  // 附件/文档预览页签：事件驱动派生（点击附件卡打开），不属于用户可选模块。
  filePreview: FileText,
  // 回合改动页签：事件驱动派生（点回合汇总卡片打开），不属于用户可选模块。
  turnDiff: HistoryIcon,
};

export function ShellPanelToggle(props: {
  side: "left" | "right";
  title: string;
  className?: string;
  style?: CSSProperties;
  onClick: () => void;
}) {
  const { side, title, className, style, onClick } = props;

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        "size-7 text-muted-foreground hover:bg-transparent hover:text-foreground",
        className
      )}
      style={style}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      <PanelToggleIcon side={side} />
    </Button>
  );
}

export function PanelToggleIcon(props: { side: "left" | "right" }) {
  const iconUrl = props.side === "left" ? layoutSidebarIconUrl : layoutSidebarReverseIconUrl;
  return (
    <span
      aria-hidden="true"
      style={{
        display: "block",
        width: 15,
        height: 15,
        backgroundColor: "currentColor",
        WebkitMaskImage: `url(${iconUrl})`,
        maskImage: `url(${iconUrl})`,
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskSize: "contain",
        maskSize: "contain"
      }}
    />
  );
}

export function SendIcon(props: { busy: boolean }) {
  return props.busy ? (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="3" fill="currentColor" /></svg>
  ) : (
    // 箭头放大、线宽保持细精致，在圆钮里占更满的视觉比例。
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.25V18.25" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M5.75 10L12 3.25L18.25 10" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
