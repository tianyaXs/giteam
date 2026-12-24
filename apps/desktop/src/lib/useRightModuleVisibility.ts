import { useEffect, useState } from "react";
import type { RightPaneTab } from "../components/common/AppChromeIcons";
import { loadLocalJson, saveLocalJson } from "./localPreferences";
import { REMOTE_REPO_MODULE_ENABLED } from "./featureFlags";

const RIGHT_MODULE_VISIBILITY_KEY = "giteam.right-modules.visibility.v1";
// 右侧面板可选 tab。remoteRepos 受功能开关控制：开关为 false 时
// 该 tab 既不出现在列表里，也在下方 visibility 里被强制 false 覆盖 localStorage 缓存。
const RIGHT_PANE_TABS: RightPaneTab[] = ([
  "changes",
  "worktree",
  "terminal",
  "remoteRepos",
  "browser",
] as RightPaneTab[]).filter((tab) =>
  tab === "remoteRepos" ? REMOTE_REPO_MODULE_ENABLED : true
);

const DEFAULT_RIGHT_MODULE_VISIBILITY: Record<RightPaneTab, boolean> = {
  changes: true,
  worktree: true,
  terminal: true,
  remoteRepos: true,
  browser: true,
  // 技能/记忆已上移到总导航，右栏不再提供这些 tab。
  skills: false,
  assetGraph: false,
  // 子会话页签由任务事件驱动，不属于右侧模块可见性开关。
  childSession: true,
  // 审查=变更模块的钉定形态（点击展开时锚定当前项目），不是独立模块。
  review: true,
  // 文件预览=事件驱动派生页签（点附件卡/工具文件打开），不属于用户可选模块。
  filePreview: true,
  // 回合改动=事件驱动派生页签（点回合汇总卡片打开），不属于用户可选模块。
  turnDiff: true,
};

export function useRightModuleVisibility(
  activeTab: RightPaneTab | "",
  setActiveTab: (tab: RightPaneTab) => void
) {
  const [visibility, setVisibility] = useState<Record<RightPaneTab, boolean>>(() => {
    const stored = loadLocalJson<Partial<Record<RightPaneTab, boolean>>>(
      RIGHT_MODULE_VISIBILITY_KEY,
      DEFAULT_RIGHT_MODULE_VISIBILITY
    );
    return {
      ...DEFAULT_RIGHT_MODULE_VISIBILITY,
      ...stored,
      skills: false,
      assetGraph: false,
      ...(REMOTE_REPO_MODULE_ENABLED ? {} : { remoteRepos: false }),
    };
  });

  useEffect(() => {
    saveLocalJson(RIGHT_MODULE_VISIBILITY_KEY, visibility);
    // 初始无激活页签（""）时不抢占：等用户真正打开右栏再落到锚定页签。
    if (!activeTab || visibility[activeTab]) return;
    const next = RIGHT_PANE_TABS.find((tab) => visibility[tab]);
    if (next) setActiveTab(next);
  }, [activeTab, setActiveTab, visibility]);

  const toggleVisibility = (tab: RightPaneTab) => {
    setVisibility((prev) => {
      const enabledCount = Object.values(prev).filter(Boolean).length;
      if (prev[tab] && enabledCount <= 1) return prev;
      return { ...prev, [tab]: !prev[tab] };
    });
  };

  return {
    rightModuleVisibility: visibility,
    setRightModuleVisibility: setVisibility,
    toggleRightModuleVisibility: toggleVisibility
  };
}
