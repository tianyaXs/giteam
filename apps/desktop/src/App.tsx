import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import QRCode from "qrcode";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { Component, Fragment, lazy, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, Profiler } from "react";
import { FileDiff, SquareTerminal } from "lucide-react";
import { AgentSessionLoadGate } from "./lib/agent/sessionHydrationGate";
import { flushSync } from "react-dom";
import { REMOTE_REPO_MODULE_ENABLED } from "./lib/featureFlags";
import {
  PINNED_RIGHT_PANE_TAB,
  RIGHT_PANE_TAB_ORDER,
  ShellPanelToggle,
  type OptionalRightPaneTab,
  type RightPaneTab,
} from "./components/common/AppChromeIcons";
import { GitChangesPanel } from "./components/git/GitChangesPanel";
import { FilePreviewPanel } from "./components/git/FilePreviewPanel";
import { GitTreeTopologyPanel } from "./components/git/GitTreeTopologyPanel";
import {
  CloseIcon,
  ArrowDownIcon,
  PlusIcon
} from "./components/icons";
import { ShimmerText } from "./components/transitions/ShimmerText";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "./components/ui/resizable";
import { AgentApiDialog } from "./components/agent/AgentApiDialog";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { AgentAuthDialog } from "./components/agent/AgentAuthDialog";
import { AgentCustomProviderDialog, normalizeOpenAICompatibleBaseUrl } from "./components/agent/AgentCustomProviderDialog";
import { AgentModulePanel, type AgentModuleTab } from "./components/agent/AgentModulePanel";
import { AgentProviderPickerDialog } from "./components/agent/AgentProviderPickerDialog";
import { AgentProviderSettingsPanel } from "./components/agent/AgentProviderSettingsPanel";
import { EditorSessionHeader } from "./components/agent/EditorSessionHeader";
import {
  AgentChatFrame,
  chatContentLeftCss,
  navigatorMinLeftGap
} from "./components/agent/AgentChatFrame";
import { AutomationView } from "./components/automation/AutomationView";
import { StatsView } from "./components/stats/StatsView";
import { LibraryView, type LibraryHandoffPayload } from "./components/library/LibraryView";
import { AgentComposerPanel } from "./components/agent/AgentComposerPanel";
import { AgentMessageStream } from "./components/agent/AgentMessageStream";
import { ChildSessionPanel, type ChildSessionPanelState } from "./components/agent/ChildSessionPanel";
import { TurnDiffViewer, type TurnManifestEntry, type TurnModifiedFile } from "./components/agent/TurnDiffViewer";
import { BrowserPanel } from "./components/agent/BrowserPanel";
import { AssetGraphPanel } from "./components/agent/AssetGraphPanel";
import {
  formatGraphContextBlock,
  IMAGE_ONLY_USER_PROMPT,
  isCompactionSummaryUserText,
  normalizeUserMessageForDisplay,
  type GraphContextRef,
} from "./lib/graphContextRefs";
import { SearchPanel } from "./components/search/SearchPanel";
import type { SearchHit, SearchScope } from "./lib/sessionSearch";
import { AgentTodoProgressCard } from "./components/agent/AgentTodoProgressCard";
import {
  AgentSettingsSkillsGrid,
  AgentSkillsMarketPanel
} from "./components/agent/AgentSkillsPanels";
import { MobileControlDialog } from "./components/settings/MobileControlDialog";
import { MobilePairQrDialog } from "./components/settings/MobilePairQrDialog";
import { listCloudMobileClients } from "./lib/cloudLink";
import { RuntimeSetupDialog } from "./components/settings/RuntimeSetupDialog";
import {
  SettingsDialog,
  PluginsSettingsSection,
  getSettingsText,
  useLenisWheelInertia,
  type GeneralSettingsDraft,
} from "./components/settings/SettingsDialog";
import { IdleDroplets } from "./components/IdleDroplets";
import { DesktopSidebar, type SidebarActions, type SidebarSessionMaps } from "./components/sidebar/DesktopSidebar";
import { GiteamFluidNav, type GiteamNavId } from "./components/nav/GiteamFluidNav";
import { RightSidebar, RightSidebarPanel } from "./components/sidebar/RightSidebar";
import { RemoteRepoCatalog } from "./components/remote-repo/RemoteRepoCatalog";
import { RemoteRepoCodeResourcePanel } from "./components/remote-repo/RemoteRepoCodeResourcePanel";
import { RemoteRepoWorkspacePanel } from "./components/remote-repo/RemoteRepoWorkspacePanel";
import {
  getRemoteWorkspaceGraph,
  listRemoteRepoActivities,
  listRemoteRepoWorkspaces,
  resumeRemoteWorkspace,
} from "./components/remote-repo/remoteRepoWorkspaceApi";
import {
  describeRemoteWorkspaceGraphAction,
  mapGraphStatusToRemoteRepoGitNexusStatus,
} from "./components/remote-repo/remoteRepoWorkspaceResources";
import {
  loadRemoteRepoServiceSetting,
  saveRemoteRepoServiceUrl,
  testRemoteRepoServiceUrl,
  type RemoteRepoServiceSetting,
} from "./components/remote-repo/remoteRepoServiceSettings";
import { RemoteRepoFormDialog, RemoteRepoRemoveDialog, type RemoteRepoFormValues } from "./components/remote-repo/RemoteRepoDialogs";
import { RemoteRepoOverview } from "./components/remote-repo/RemoteRepoOverview";
// 懒加载（同 GitChangesPanel/MonacoDiffViewer 先例）：xterm 及其 addon 约 300KB+
// minified,静态导入会把终端实现拖进首屏主包;首访终端 tab 时才拉取对应 chunk。
const TerminalPanel = lazy(() =>
  import("./components/terminal/TerminalPanel").then((module) => ({ default: module.TerminalPanel }))
);
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from "./components/ui/alert-dialog";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle
} from "./components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "./components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "./components/ui/dropdown-menu";
import { Input } from "./components/ui/input";
import { SidebarProvider } from "./components/ui/sidebar";
import { Skeleton } from "./components/ui/skeleton";
import { Field, FieldLabel, Textarea } from "./components/ui/textarea";
import type { PanelPlacement } from "./layout/Workbench";
import { Workbench } from "./layout/Workbench";
import { parseAgentContextText, parseStatusText } from "./lib/agentContextParser";
import { addRemoteRepo, listRemoteRepoBranches, listRemoteRepoFiles, listRemoteRepos, reloadRemoteRepoConfig, removeRemoteRepo, setRemoteRepoPinned, syncRemoteRepoConnection, touchRemoteRepoAccess, updateRemoteRepo } from "./components/remote-repo/remoteRepoApi";
import type {
  RemoteWorkspaceActivity,
  RemoteWorkspaceSession,
  RemoteWorkspaceSummary,
} from "./components/remote-repo/remoteRepoWorkspaceResources";
import type { RemoteRepo, RemoteRepoAction, RemoteRepoFileTreeStatus, RemoteRepoGitNexusStatus } from "./components/remote-repo/types";
import type { RemoteRepoBranch } from "./components/remote-repo/remoteRepoResources";
import {
  GITTREE_SIDEBAR_WIDTH_CACHE_KEY,
  RIGHT_PANE_WIDTH_CACHE_KEY,
  SIDEBAR_WIDTH_CACHE_KEY,
  getRuntimeLogTail,
  loadCachedRuntimeStatus,
  loadCachedWidth,
  saveCachedRuntimeStatus,
  saveCachedWidth,
  type RuntimeActionJobStatus,
  type RuntimeDepName,
  type RuntimeDependencyStatus,
  type RuntimeRequirementsStatus
} from "./lib/appCache";
import { clamp, makeId, scheduleAfterInteraction, waitForPaint } from "./lib/browserRuntime";
import {
  DEFAULT_CONTROL_SERVER_SETTINGS,
  controlServerSettingsChanged,
  normalizeControlAuthMode,
  normalizeControlPairMode,
  normalizeControlPublicBaseUrl,
  normalizeControlServerSettings,
  resolveControlPairCodeMode,
  type ControlAccessInfo,
  type ControlPairCodeInfo,
  type ControlServerSettings,
  type GiteamMobileServiceStatus
} from "./lib/controlServer";
import {
  markRuntimeFirstCheckCompleted,
  markRuntimeReady,
  setRuntimeSetupDismissed
} from "./lib/desktopPreferences";
import type { DesktopTheme } from "./lib/desktopPreferences";
import type { AgentToolFileTarget } from "./components/agent/AgentExecutionPartView";
import { explainCommit, explainCommitShort } from "./lib/entireAdapter";
import { parseExplainCommit } from "./lib/explainParser";
import {
  getAppText,
  loadGeneralSettings,
  playSettingsTone,
  saveGeneralSettings,
  showSettingsNotification,
  type AppText
} from "./lib/generalSettings";
import { fetchSystemDataDir, runSystemInspect } from "./lib/homeMessages";
import { useDesktopPet } from "./lib/useDesktopPet";
import { isWindowsDesktop } from "./lib/desktopPlatform";
import {
  checkAppUpdate,
  downloadAndInstallAppUpdate,
  getAppVersion,
  parseUpdateKind,
  readLastLaunchedVersion,
  readLastWhatsNew,
  relaunchApp,
  resolveStartupUpdateCelebration,
  splitReleaseNotesIntoSteps,
  writeLastWhatsNew,
  type AppUpdateState,
  type UpdateCelebration
} from "./lib/appUpdater";
import {
  AppUpdateAvailableDialog,
  AppUpdateWhatsNewDialog,
  getAppUpdateDialogText
} from "./components/settings/AppUpdateDialogs";
import { AppUpdateMajorWizard } from "./components/settings/AppUpdateMajorWizard";
import {
  clearRepoTerminalSession,
  closeRepoTerminalSession,
  getCommitChangedFiles,
  getCommitFilePatch,
  getGitWorktreeFileContent,
  getGitWorktreeFilePatch,
  getLocalBranches,
  readRepoTerminalOutput,
  resizeRepoTerminalSession,
  sendRepoTerminalInput,
  startGitWorktreeWatcher,
  startRepoTerminalSession,
  stopGitWorktreeWatcher,
} from "./lib/gitAdapter";
import {
  AGENT_ATTACHMENT_INPUT_ACCEPT,
  attachmentsFromLocalPaths,
  encodeFilePathForUrl,
  extractClipboardFilePaths,
  extractTransferFiles,
  fileUrlToPath,
  getAttachmentDataUrlMime,
  hasClipboardFileReference,
  hasPlainClipboardText,
  mergeUniqueAttachments,
  isImageAttachment,
  buildAgentFileAttachmentPromptParts,
  pickDesktopAttachments,
  readBrowserClipboardAttachments,
  readDesktopClipboardFilePaths,
  readDesktopClipboardImageAttachment,
  readFileAsAttachment,
  dataUrlToBase64Payload,
  readLocalAttachmentPreview,
  resolveAgentPromptImages,
  type AgentAttachment
} from "./lib/imageAttachments";
import {
  loadLocalBool,
  loadLocalString,
  migrateLocalStoragePrefix,
  saveLocalBool,
  saveLocalString
} from "./lib/localPreferences";
import { type AgentDefinition } from "./lib/agentDefinitions";
import {
  AGENT_COMPOSER_AGENT_OPTIONS,
  clampThinkingLevelToModel,
  composerAgentSessionOptions,
  isComposerAgentName,
  normalizeComposerAgentName,
  normalizeThinkingLevel,
  thinkingLevelMeta,
  thinkingLevelsForModel,
  toPiThinkingLevel,
  type ComposerAgentName,
  type AgentThinkingLevel
} from "./lib/agentComposerSettings";
import {
  autoAcceptFromPermissionPreset,
  loadPermissionPreset,
  parseAgentPermissionPreset,
  permissionPresetFromAutoAccept,
  savePermissionPreset,
  type AgentPermissionPreset
} from "./lib/agentPermissionPresets";
import {
  buildConfiguredModelCandidates,
  buildSyncModelRefs,
  normalizeModelRef,
  normalizeProviderId,
  parseModelRef,
  resolveProviderAliasWithNames,
} from "./lib/agentModels";
import {
  buildAgentImageAttachmentsFromParts,
  buildAgentMainLineMarkdownFromParts,
  mergeAgentMessageAttachments,
  mergeAgentMessageErrors,
  mergeAgentStreamText,
  pickPreferredAgentContent,
  appendMissingTextPartsToLive,
  livePartsHaveTextPart,
  livePartsHaveVisibleContent,
  canRemapAssistantPlaceholder,
  canRemapAssistantForTurn,
  canInsertUserBeforeAssistant,
  unionAgentParts,
  dedupeAgentDuplicateTextParts,
  hasVisibleTimelineGroups,
  isPauseFailureText,
  readAgentTodosFromMessages,
  readAgentTodosFromPart,
  parseAgentTodoItems,
  toDisplayJson
} from "./lib/agentParts";
import {
  type AgentPermissionReply,
  type PermissionInteraction
} from "./lib/agentPermissions";
import {
  applyAgentCatalog,
  buildAgentConfiguredProviderSnapshot,
  buildAgentProviderPickerCandidates,
  getAgentModelDisplayInfo,
  getAgentProviderSource as getAgentProviderSourceFromCatalog,
  getAgentProviderTag as getAgentProviderTagFromCatalog,
  canRemoveAgentCustomProvider,
  isOpenAICompatibleProviderId,
  isOAuthNativeApiLockedProvider,
  isRemovableCustomProviderId,
  normalizeAgentServerProviderState,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  resolveActiveAgentModel,
  type AgentConfigProviderCatalog,
  type AgentModelConfig,
  type AgentProviderAuthMethod,
  type AgentProviderConfig,
  type AgentServerConfig,
  type AgentServerConfigProvider,
  type AgentServerProviderState,
  type AgentServiceSettings
} from "./lib/agentProviderCatalog";
import { PROVIDER_PRESETS, getProviderDisplayName } from "./lib/agentProviders";
import {
  agentChatUsageEquals,
  clipAgentSessionTitle,
  compareAgentSessionActivity,
  filterActiveAgentSessionSummaries,
  isAgentSessionLoadingState,
  isPrimaryAgentSessionSummary,
  agentSessionFromSummary,
  modelRefFromChatSession,
  sortAgentSessionSummaries,
  appendAssistantMessage,
  applyTurnIdReconciliation,
  beginOpenUserTurn,
  bindOpenUserTurn,
  closeOpenUserTurn,
  reconcilePendingUserTurns,
  resolveBindLocalUserIdForCommit,
  upsertCommittedUserMessage,
  type OpenUserTurn,
  appendQueuedFollowUp,
  removeQueuedFollowUpById,
  type AgentChatMessage,
  type AgentQueuedFollowUp,
  type AgentChatSession,
  type AgentDetailedMessage,
  type AgentDetailedPart,
  type AgentMessagePageCacheEntry,
  type ChatSessionSummary,
  type AgentTodoItem,
  mergeHistoryWithLiveTimeline,
  reconcilePromptTailFromHistory,
  reconcileLiveTimelineFromHistory
} from "./lib/agentSessions";
import {
  type AgentSkillInfo,
  type AgentInstalledSkillGroup,
} from "./lib/agentSkillData";
import { setAgentSkillEnabled } from "./lib/agentPluginData";
import {
  createAgentClient,
  type AgentInteraction,
  type AgentInteractionReply,
  type AgentMessage,
  type AgentMessagePage,
  type AgentModelInfo,
  type AgentPart,
  type AgentProviderInfo,
  type AgentSessionSummary,
  type AgentEvent
} from "./lib/agent/client";
import {
  agentProvidersToConfigCatalog,
  agentProvidersToGlobalConfig,
  agentProvidersToServerState
} from "./lib/agent/providerState";
import { extractToolDetails, extractToolOutputText } from "./lib/agent/toolPresentation";
import { humanizeAgentError } from "./lib/humanizeAgentError";
import {
  applySubagentChildEventToPart,
  buildBatchTaskChildPartsFromDetails,
  enrichTaskToolPart,
  extractTaskDescriptionFromParentInput,
  extractTaskPromptFromParentInput,
  parseIndexedParentToolCallId
} from "./lib/subagentRun";
import { IS_TAURI, invoke, listen } from "./lib/platform";
import { ONBOARDING_APPEND_SYSTEM_PROMPT, ONBOARDING_FIRST_QUESTION } from "./components/onboarding/prompt";
import { isDefaultModelConfigured } from "./lib/onboardingGate";
import type { OnboardingProfile } from "./lib/onboarding";
import { useOnboardingFlow } from "./lib/onboardingFlow";
import { OnboardingInterviewView } from "./components/onboarding/OnboardingInterviewView";
import { OnboardingHomeSpace } from "./components/onboarding/OnboardingHomeSpace";
import { OnboardingModelSetup } from "./components/onboarding/OnboardingModelSetup";
import { EMPTY_PROFILE, onboardingGetProfile } from "./lib/onboarding";
import { DashboardBoard } from "./components/homeCards/DashboardBoard";
import type { HomeWorkspaceRepo } from "./components/homeCards/types";
import type { DashboardSession } from "./lib/dashboard";
import { runReviewForCommit } from "./lib/reviewOrchestrator";
import {
  addRepository,
  listRepositories,
  loadReviewActions,
  loadReviewRecords,
  pickRepositoryFolder,
  removeRepository,
  saveReviewAction,
  saveReviewRecord
} from "./lib/storage";
import {
  shareCreate,
  shareImport,
  shareImportCancel,
  listenShareImportProgress,
  isShareImportCancelled,
  type ShareCreateResult,
  type ShareImportProgress,
  type ShareImportResult
} from "./lib/share";
import {
  appendTerminalError,
  createTerminalTabState,
  recordTerminalCommand,
  writeTerminalTabSnapshot,
  type TerminalTabState
} from "./lib/terminalState";
import type {
  GitBranchSummary,
  GitCommitSummary,
  GitGraphNode,
  GitLinkedWorktree,
  GitUserIdentity,
  GitWorktreeFileContent,
  GitWorktreeOverview,
  QuestionAnswer,
  QuestionRequest,
  RepositoryEntry,
  ReviewAction,
  ReviewActionType,
  ReviewRecord
} from "./lib/types";

const agentClient = createAgentClient();
import { useAppearanceFontSize } from "./lib/useAppearanceFontSize";
import { useDesktopTheme } from "./lib/useDesktopTheme";
import { useGitWorkspaceController } from "./lib/useGitWorkspaceController";
import { useAgentInstalledSkills } from "./lib/useAgentInstalledSkills";
import { useAgentMessageCache } from "./lib/useAgentMessageCache";
import { useAgentModelSelection } from "./lib/useAgentModelSelection";
import { useAgentModelVisibility } from "./lib/useAgentModelVisibility";
import { shouldUsePromptHistoryKey, useAgentPromptHistory } from "./lib/useAgentPromptHistory";
import { useAgentSkillMarketplace } from "./lib/useAgentSkillMarketplace";
import { usePinnedRepoIds } from "./lib/usePinnedRepoIds";
import { useRightModuleVisibility } from "./lib/useRightModuleVisibility";
import { useTerminalTabs } from "./lib/useTerminalTabs";
import { cn } from "./lib/utils";
import {
  normalizeWorkspacePath,
  readBranchParentMap,
  readWorkspaceAgentBindings,
  readWorktreeParentMap,
  sameRepoPath,
  writeBranchParentMap,
  writeWorkspaceAgentBindings,
  writeWorktreeParentMap,
  type WorkspaceAgentBinding
} from "./lib/workspaceBindings";
import {
  buildWorktreeTree,
  collectWorktreeDirPaths,
  getDiscardableWorktreeEntryCount,
  getWorktreeChangeStats,
  toDiffRows
} from "./lib/worktreeDiff";
import {
  buildTopologyModel,
  pathLeaf,
  shortSha
} from "./lib/worktreeTopology";

type DetailTab = "diff" | "context" | "findings";
type AgentSlashCommand = {
  id: string;
  trigger: string;
  title: string;
  description?: string;
  source: "builtin" | "command" | "skill";
};

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null };
  static getDerivedStateFromError(err: unknown) {
    return { error: String(err) };
  }
  componentDidCatch(err: unknown) {
    // Keep it visible; Tauri devtools isn't always open.
    // eslint-disable-next-line no-console
    console.error("[ui] fatal render error", err);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-4 font-mono">
          <div className="mb-2 font-semibold">UI crashed</div>
          <pre className="m-0 whitespace-pre-wrap text-destructive">{this.state.error}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}
type AgentAuthPayload = { type: "api"; key: string };

function remoteRepoGraphStatusKey(repoId: string, refOrCommit: string): string {
  return `${repoId}::${refOrCommit.trim() || "HEAD"}`;
}

const EMPTY_WORKTREE: GitWorktreeOverview = {
  branch: "",
  tracking: "",
  ahead: 0,
  behind: 0,
  clean: true,
  stagedCount: 0,
  unstagedCount: 0,
  untrackedCount: 0,
  addedLines: 0,
  deletedLines: 0,
  entries: [],
  raw: ""
};

const EMPTY_GIT_IDENTITY: GitUserIdentity = {
  name: "",
  email: ""
};

/** 无 manifest 会话的共享空引用：`|| {}` 逐渲染新对象会把 AgentMessageStream 的 memo 击穿。 */
const EMPTY_TURN_MANIFEST: Record<number, TurnManifestEntry> = {};

const EMPTY_WORKTREE_FILE_CONTENT: GitWorktreeFileContent = {
  original: "",
  modified: "",
  previewSupported: true,
  previewReason: undefined,
  previewKind: "text",
  mime: "text/plain",
  dataBase64: undefined
};

const WORKTREE_DIFF_STREAM_BATCH_SIZE = 10;
const WORKTREE_DIFF_STREAM_PRELOAD_SIZE = 10;
const WORKTREE_DIFF_STREAM_INITIAL_LOAD = WORKTREE_DIFF_STREAM_BATCH_SIZE + WORKTREE_DIFF_STREAM_PRELOAD_SIZE;

const RUNTIME_FIRST_CHECK_KEY = "giteam.runtime.first-check.v1";
const MACOS_RUNTIME_BOOTSTRAP_NAME = "runtime";

/** 启动屏最小展示时长：避免数据过快就绪导致闪一下即消失。 */
const SPLASH_MIN_DISPLAY_MS = 600;
/** 启动屏兜底时长：启动链路挂起时强制放行，避免永久遮挡界面。 */
const SPLASH_MAX_DISPLAY_MS = 8000;
const AGENT_MODEL_VIS_KEY = "giteam.agent.model-visibility.v1";
/** 「初次相识」收起偏好：收起过 → 冷启动直接落卡；内容纸展开时清零。 */
const FIRST_MEET_COLLAPSED_KEY = "giteam.firstMeet.collapsed.v1";
/** 首页认识档案行折叠偏好：关过一次就不再自动出现。 */
const PROFILE_STRIP_COLLAPSED_KEY = "giteam.home.profileStripCollapsed.v1";
const AGENT_MODEL_ENABLE_KEY = "giteam.agent.model-enabled.v1";
const AGENT_MODEL_SELECTION_KEY = "giteam.agent.model-selection.v2";
const AGENT_SESSION_PAGE_SIZE = 3;
const AGENT_SIDEBAR_SESSION_POLL_MS = 45000;
const AGENT_BOOTSTRAP_RETRY_DELAYS_MS = [400, 1200, 2500, 4500, 8000];
const AGENT_INITIAL_MESSAGE_FETCH_LIMIT = 80;
// 真分页(DSH 控基数):首载只取尾页,翻页按 before 游标推进。页大小取 50:
// 每次翻页 Rust 侧都要整史重读(pi API 无分页),页太小会放大整读次数。
const AGENT_OLDER_MESSAGE_FETCH_LIMIT = 50;
const AGENT_INITIAL_MESSAGE_PAGE_LIMIT = 50;
/** 同屏多会话面板上限：超过后消息流（Lenis+全量 DOM）与并行流式的开销不再值得。 */
const AGENT_PANEL_MAX = 4;

// ── 多面板列布局（两层结构：横排列数组 × 列内纵向面板栈，VS Code 编辑器组同款）──
// 支持任意横竖组合：1×N / 2×2 / 1+3 / T 形等。dock 落点与指示框所见一致：
// 拖到目标左/右半=插入它同排（新列），上/下半=插入它同列的正上/正下方（等宽）。

type AgentPanelSlot = { col: number; row: number };
/** dock 落点（dockview 同款规则）：四周边缘带=变换布局（left/right=目标列旁新列，
 * top/bottom=目标列内目标面板上/下方等宽插入）；中央区=swap 交换两格；
 * 拖到源面板自己=无指示、无操作。 */
type AgentDockZone = "left" | "right" | "top" | "bottom" | "swap";

/** 列优先扁平序（列0自上而下 → 列1…；与 focusedAgentPanelIndexRef 的 index 语义一致）。 */
function flatAgentPanelColumns(columns: string[][]): string[] {
  return columns.flat();
}

/** 列模型不变量：列内去重、删空列；草稿唯一性由调用方维护。 */
function normalizeAgentPanelColumns(columns: string[][]): string[][] {
  return columns.map((col) => Array.from(new Set(col))).filter((col) => col.length > 0);
}

/** 扁平 index（列优先）→ 槽位；越界返回 null。 */
function agentPanelSlotAtFlatIndex(columns: string[][], flatIdx: number): AgentPanelSlot | null {
  let acc = 0;
  for (let c = 0; c < columns.length; c += 1) {
    const len = columns[c].length;
    if (flatIdx < acc + len) return { col: c, row: flatIdx - acc };
    acc += len;
  }
  return null;
}

/** 拖拽停靠：源面板出列（空列删）后落到目标槽位的 zone。纯函数。
 * left/right=目标列左/右插新列；top/bottom=目标列内、目标面板上/下插入（等宽）；
 * swap=源/目标两格互换（行结构不变）。 */
function dockAgentPanelColumns(
  columns: string[][],
  srcSid: string,
  dstSlot: AgentPanelSlot,
  zone: AgentDockZone
): string[][] {
  const src = srcSid.trim();
  const dstCol = columns[dstSlot.col];
  const dst = dstCol ? dstCol[dstSlot.row] : undefined;
  if (dst === undefined) return normalizeAgentPanelColumns(columns);
  if (zone === "swap") {
    if (dst === src) return normalizeAgentPanelColumns(columns);
    return normalizeAgentPanelColumns(
      columns.map((col) =>
        col.map((sid) => (sid === src ? dst : sid === dst ? src : sid))
      )
    );
  }
  // 源出列（空列删）；目标以 sid 重新定位（列号可能因删空列偏移）。
  const withoutSrc: string[][] = [];
  for (const col of columns) {
    const nextCol = col.filter((sid) => sid !== src);
    if (nextCol.length > 0) withoutSrc.push(nextCol);
  }
  const dstColIdx = withoutSrc.findIndex((col) => col.includes(dst));
  if (dstColIdx < 0) {
    withoutSrc.push([src]);
    return normalizeAgentPanelColumns(withoutSrc);
  }
  const dstRowIdx = withoutSrc[dstColIdx].indexOf(dst);
  const next = [...withoutSrc];
  if (zone === "left" || zone === "right") {
    next.splice(zone === "left" ? dstColIdx : dstColIdx + 1, 0, [src]);
  } else {
    const colCopy = [...next[dstColIdx]];
    colCopy.splice(zone === "top" ? dstRowIdx : dstRowIdx + 1, 0, src);
    next[dstColIdx] = colCopy;
  }
  return normalizeAgentPanelColumns(next);
}

/** 拖拽开始时一次快照全部面板 rect（dnd-kit 同款 shape 注册：拖动中零 DOM 读、零强制 layout）。 */
function snapshotAgentPanelRects(): Array<{ slot: AgentPanelSlot; rect: DOMRect }> {
  const out: Array<{ slot: AgentPanelSlot; rect: DOMRect }> = [];
  const nodes = document.querySelectorAll<HTMLElement>("[data-agent-panel-slot]");
  for (const node of nodes) {
    const row = Number(node.dataset.agentPanelRow);
    const col = Number(node.dataset.agentPanelCol);
    if (!Number.isFinite(row) || !Number.isFinite(col)) continue;
    out.push({ slot: { row, col }, rect: node.getBoundingClientRect() });
  }
  return out;
}

/** 落点探测（纯数学，输入为拖拽开始时的 rect 快照）。dockview
 * calculateQuadrantAsPercentage 同款规则：四周 25% 边缘带=dock 四向，
 * 中央区=swap 交换；命中源面板自己=返回 null（无指示、松手无操作）。 */
function agentPanelHitFromRects(
  rects: Array<{ slot: AgentPanelSlot; rect: DOMRect }>,
  x: number,
  y: number,
  srcSlot: AgentPanelSlot | null
): { slot: AgentPanelSlot; zone: AgentDockZone } | null {
  for (const { slot, rect } of rects) {
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
    if (srcSlot && slot.col === srcSlot.col && slot.row === srcSlot.row) return null;
    const xp = ((x - rect.left) / rect.width) * 100;
    const yp = ((y - rect.top) / rect.height) * 100;
    if (xp < 25) return { slot, zone: "left" };
    if (xp > 75) return { slot, zone: "right" };
    if (yp < 25) return { slot, zone: "top" };
    if (yp > 75) return { slot, zone: "bottom" };
    return { slot, zone: "swap" };
  }
  return null;
}

/** 窄/矮目标边缘带判定退化的宽度下界（dockview SMALL_WIDTH/HEIGHT_BOUNDARY 同款）：
 * 半区框在 <100px 的目标上窄到不可辨，改画贴边 4px 细条。 */
const AGENT_PANEL_HINT_SMALL_EDGE = 100;

/** 落点指示框直写（fixed 定位跟随快照 rect；hit=null 时隐藏）。 */
function positionAgentPanelDropHint(
  hint: HTMLDivElement | null,
  hit: { slot: AgentPanelSlot; zone: AgentDockZone } | null,
  rects: Array<{ slot: AgentPanelSlot; rect: DOMRect }>
) {
  if (!hint) return;
  const entry = hit
    ? rects.find((r) => r.slot.row === hit.slot.row && r.slot.col === hit.slot.col)
    : null;
  if (!hit || !entry) {
    hint.style.opacity = "0";
    return;
  }
  const { rect } = entry;
  const pad = 4;
  let left = rect.left + pad;
  let top = rect.top + pad;
  let width = rect.width - pad * 2;
  let height = rect.height - pad * 2;
  if (hit.zone === "left" || hit.zone === "right") {
    if (rect.width < AGENT_PANEL_HINT_SMALL_EDGE) {
      width = 4;
      if (hit.zone === "right") left = rect.right - 4;
    } else {
      width = rect.width / 2 - pad - 2;
      if (hit.zone === "right") left = rect.left + rect.width / 2 + 2;
    }
  } else if (hit.zone === "top" || hit.zone === "bottom") {
    if (rect.height < AGENT_PANEL_HINT_SMALL_EDGE) {
      height = 4;
      if (hit.zone === "bottom") top = rect.bottom - 4;
    } else {
      height = rect.height / 2 - pad - 2;
      if (hit.zone === "bottom") top = rect.top + rect.height / 2 + 2;
    }
  }
  hint.style.left = `${left}px`;
  hint.style.top = `${top}px`;
  hint.style.width = `${width}px`;
  hint.style.height = `${height}px`;
  hint.style.opacity = "1";
}

/** 拖拽幽灵（dockview PointerGhost 同款）：克隆面板头跟随指针，让「拖的是什么」可感知。
 * fixed + translate3d 逐帧直写（GPU 合成零 layout），pointer-events:none 不拦截落点命中。 */
function startAgentPanelDragGhost(source: HTMLElement, clientX: number, clientY: number): HTMLDivElement {
  const ghost = source.cloneNode(true) as HTMLDivElement;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.position = "fixed";
  ghost.style.left = "0px";
  ghost.style.top = "0px";
  ghost.style.width = `${source.getBoundingClientRect().width}px`;
  ghost.style.pointerEvents = "none";
  ghost.style.opacity = "0.9";
  ghost.style.zIndex = "3001";
  ghost.style.willChange = "transform";
  ghost.style.background = "var(--popover)";
  ghost.style.border = "1px solid var(--border)";
  ghost.style.borderRadius = "10px";
  ghost.style.boxShadow = "var(--gt-shadow-3, 0 8px 24px rgba(0,0,0,0.25))";
  ghost.style.transform = `translate3d(${clientX + 14}px, ${clientY + 14}px, 0)`;
  document.body.appendChild(ghost);
  return ghost;
}

/** 拖拽终止清理（pointerup / pointercancel / Escape 三路共用，DRY）：
 * 移除幽灵与 Escape 监听、按需恢复全局样式、隐藏指示框。 */
function abortAgentPanelDrag(
  drag: {
    started: boolean;
    ghost: HTMLDivElement | null;
    escapeHandler: ((event: KeyboardEvent) => void) | null;
  } | null,
  hint: HTMLElement | null
) {
  if (drag?.escapeHandler) window.removeEventListener("keydown", drag.escapeHandler);
  drag?.ghost?.remove();
  if (drag?.started) setPanelDragGlobalStyles(false);
  if (hint) hint.style.opacity = "0";
}

/** 拖拽期全局样式（dnd-kit DRAG_STYLES 同款）：禁选文本 + 抓手光标。
 * pointer capture 只重定向事件目标，不阻止浏览器默认的文本选择——
 * 不禁选的话拖拽把手会顺带划出大片选区（用户实测「总是会选中文本」）。 */
function setPanelDragGlobalStyles(on: boolean) {
  const root = document.documentElement;
  const body = document.body;
  if (on) {
    root.style.userSelect = "none";
    root.style.webkitUserSelect = "none";
    root.dataset.panelDragging = "true";
    body.style.cursor = "grabbing";
  } else {
    root.style.userSelect = "";
    root.style.webkitUserSelect = "";
    delete root.dataset.panelDragging;
    body.style.cursor = "";
  }
}

// ── 多面板派生辅助（纯函数，聚焦面板 memo 与每面板视图共用） ────────────────

type AgentRenderVisibilityMaps = {
  streamingId: string;
  running: boolean;
  serverMessageIdByLocalId: Record<string, string>;
  livePartsByServerMessageId: Record<string, AgentDetailedPart[]>;
  detailsByMessageId: Record<string, AgentDetailedMessage | null>;
  detailsLoadingByMessageId: Record<string, boolean>;
};

/** 消息可见性过滤（原 agentRenderedMessages 逻辑；多面板逐会话复用）。 */
function filterAgentRenderedMessages(
  visible: AgentChatMessage[],
  maps: AgentRenderVisibilityMaps
): AgentChatMessage[] {
  return visible.filter((msg) => {
    if (msg.role !== "assistant") return true;
    if (msg.error?.trim() || /^Run failed\s*\n/i.test(msg.content || "")) return true;
    if ((msg.content || "").trim()) return true;
    const mappedServerMid = (maps.serverMessageIdByLocalId[msg.id] || "").trim();
    const liveParts =
      (mappedServerMid && (maps.livePartsByServerMessageId[mappedServerMid] || []))
      || maps.livePartsByServerMessageId[msg.id]
      || [];
    if (liveParts.length > 0) return true;
    const detail = maps.detailsByMessageId[msg.id] || (mappedServerMid ? maps.detailsByMessageId[mappedServerMid] : undefined);
    const loading = maps.detailsLoadingByMessageId[msg.id] || (mappedServerMid ? maps.detailsLoadingByMessageId[mappedServerMid] : false);
    if (detail === undefined || loading) return true;
    // 保留：当前正在流式输出的消息，或已经有内容的非流式消息
    if (msg.id === maps.streamingId && maps.running) return true;
    // 新增：如果消息有 detail.parts 内容，也保留（避免流式结束后短暂消失）
    if (detail && Array.isArray(detail.parts) && detail.parts.length > 0) return true;
    return false;
  });
}

/** keyed 缓存：messages 数组与四个 map 引用全等时直接复用上次结果（同引用）。
 *  view 构造每轮对所有面板调用，未变面板必须拿到同引用，否则下游 stream 的整条
 *  派生链（行组装/回合合并）会因 deps 失效每轮全量重算——多面板切会话卡的主源。
 *  键=visible 数组引用，不同会话天然区分；map 对象是 App state，更新即换引用，不会脏。 */
const agentRenderedMessagesCache = new WeakMap<
  AgentChatMessage[],
  { maps: AgentRenderVisibilityMaps; result: AgentChatMessage[] }
>();
function filterAgentRenderedMessagesCached(
  visible: AgentChatMessage[],
  maps: AgentRenderVisibilityMaps
): AgentChatMessage[] {
  const hit = agentRenderedMessagesCache.get(visible);
  if (
    hit
    && hit.maps.serverMessageIdByLocalId === maps.serverMessageIdByLocalId
    && hit.maps.livePartsByServerMessageId === maps.livePartsByServerMessageId
    && hit.maps.detailsByMessageId === maps.detailsByMessageId
    && hit.maps.detailsLoadingByMessageId === maps.detailsLoadingByMessageId
    && hit.maps.streamingId === maps.streamingId
    && hit.maps.running === maps.running
  ) {
    return hit.result;
  }
  const result = filterAgentRenderedMessages(visible, maps);
  agentRenderedMessagesCache.set(visible, { maps, result });
  return result;
}

/** 最近一次 assistant usage 与分类占用（逐会话扫描，多面板复用）。 */
function scanAgentSessionUsage(session: AgentChatSession | null): {
  usage: AgentChatMessage["usage"] | null;
  breakdown: AgentChatMessage["contextBreakdown"] | null;
} {
  if (!session) return { usage: null, breakdown: null };
  const messages = session.messages;
  let usage: AgentChatMessage["usage"] | null = null;
  let breakdown: AgentChatMessage["contextBreakdown"] | null = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (!usage && messages[i].usage) usage = messages[i].usage;
    if (!breakdown && messages[i].contextBreakdown) breakdown = messages[i].contextBreakdown;
    if (usage && breakdown) break;
  }
  return { usage, breakdown };
}

/** view 派生字段的兜底空引用：`?? []` 逐轮新数组会让 view 快照比对永不命中。 */
const EMPTY_STRING_ARRAY: string[] = [];
const EMPTY_QUESTIONS: QuestionRequest[] = [];
const EMPTY_AGENT_ATTACHMENTS: AgentAttachment[] = [];
const EMPTY_GRAPH_CONTEXT_REFS: GraphContextRef[] = [];

/** keyed 引用缓存：deps 全等（引用比较）时复用上次结果。view 构造每轮对所有面板调用，
 * 未变面板必须拿到同引用，否则 view 快照比对失败 → 非聚焦面板被迫全量重渲染。 */
const agentViewDerivedCache = new Map<string, { deps: unknown[]; out: unknown }>();
function deriveViewField<T>(key: string, deps: unknown[], compute: () => T): T {
  const hit = agentViewDerivedCache.get(key) as { deps: unknown[]; out: T } | undefined;
  if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) {
    return hit.out;
  }
  const out = compute();
  agentViewDerivedCache.set(key, { deps, out });
  // 会话关闭后的残留条目每键只是一个小数组，超限整体清空即可。
  if (agentViewDerivedCache.size > 128) agentViewDerivedCache.clear();
  return out;
}

/** view 快照逐字段浅比较（字段同构固定）。 */
function isSamePanelViewShallow(a: AgentSessionPanelView, b: AgentSessionPanelView): boolean {
  for (const key of Object.keys(b) as (keyof AgentSessionPanelView)[]) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/** slash 建议按查询串过滤（聚焦面板 memo 与每面板视图共用）。 */
function filterAgentSlashSuggestions(
  query: string,
  builtin: AgentSlashCommand[],
  custom: AgentSlashCommand[]
): AgentSlashCommand[] {
  const all = [...builtin, ...custom];
  const seen = new Set<string>();
  return all
    .filter((cmd) => {
      const key = cmd.trigger.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return !query || key.includes(query) || cmd.title.toLowerCase().includes(query);
    });
}

/** 同屏会话面板的渲染视图（agentPanelViews 逐面板产出）。 */
type AgentSessionPanelView = {
  sid: string;
  session: AgentChatSession | null;
  isFocused: boolean;
  isDraft: boolean;
  busy: boolean;
  loading: boolean;
  empty: boolean;
  messages: AgentChatMessage[];
  renderedMessages: AgentChatMessage[];
  streamingAssistantId: string;
  model: string;
  thinkingLevel: AgentThinkingLevel;
  thinkingOptions: AgentThinkingLevel[];
  agentName: string;
  permissions: PermissionInteraction[];
  activeQuestions: QuestionRequest[];
  staleQuestions: QuestionRequest[];
  usage: AgentChatMessage["usage"] | undefined;
  breakdown: AgentChatMessage["contextBreakdown"] | undefined;
  contextWindow: number | null;
  workspaceRoot: string;
  workspaceFileCandidates: string[];
  workspaceDirectoryCandidates: string[];
  repoName: string;
  draftText: string;
  attachments: AgentAttachment[];
  showJumpLatest: boolean;
  stickSignal: number;
};

/** 审批卡按会话归属过滤（子 agent 卡按 parentSessionId 归到父会话；多面板逐会话复用）。 */
function filterAgentPermissionInteractions(
  sid: string,
  interactions: AgentInteraction[]
): PermissionInteraction[] {
  return interactions.filter((item): item is PermissionInteraction => {
    if (item.kind !== "permission") return false;
    const withParent = item as PermissionInteraction & { parentSessionId?: string };
    if (withParent.parentSessionId) return !sid || withParent.parentSessionId === sid;
    return !sid || item.sessionId === sid;
  });
}

/** PR6：从 agentInteractions 的 question kind 派生提问卡片数据（多面板逐会话复用）。 */
function deriveAgentQuestionRequests(
  sid: string,
  interactions: AgentInteraction[],
  dismissedIds: string[]
): QuestionRequest[] {
  const dismissed = new Set(dismissedIds);
  return interactions
    .filter((item) => item.kind === "question" && (!sid || item.sessionId === sid))
    .filter((item) => !dismissed.has(item.id))
    .map((item): QuestionRequest => {
      if (item.kind !== "question") return null as unknown as QuestionRequest;
      return {
        id: item.id,
        sessionID: item.sessionId,
        questions: item.questions.map((q) => ({
          question: q.question,
          header: q.header,
          options: (q.options || []).map((opt) => ({ label: opt.label, description: opt.description })),
          multiple: q.multiple === true,
          custom: q.custom !== false,
        })),
        tool: { messageID: "", callID: item.toolCallId },
      };
    })
    .filter(Boolean) as QuestionRequest[];
}

/** 历史消息里仍待回答的 question 工具卡（无实时 interaction 时的兜底；多面板逐会话复用）。 */
function deriveAgentStaleQuestionRequests(
  sid: string,
  visible: AgentChatMessage[],
  serverMessageIdByLocalId: Record<string, string>,
  detailsByMessageId: Record<string, AgentDetailedMessage | null>,
  livePartsByServerMessageId: Record<string, AgentDetailedPart[]>,
  dismissedIds: string[]
): QuestionRequest[] {
  const requests: QuestionRequest[] = [];
  const seenIds = new Set<string>();
  const dismissed = new Set(dismissedIds);
  for (let i = visible.length - 1; i >= 0; i -= 1) {
    const msg = visible[i];
    if (msg.role !== "assistant") continue;
    const serverMid = (serverMessageIdByLocalId[msg.id] || "").trim();
    const detail = detailsByMessageId[msg.id] || null;
    const fetchedParts = Array.isArray(detail?.parts) ? (detail.parts as AgentDetailedPart[]) : [];
    const liveParts = serverMid ? (livePartsByServerMessageId[serverMid] || []) : [];
    const detailParts = liveParts.length > 0 ? liveParts : fetchedParts;
    for (let j = detailParts.length - 1; j >= 0; j -= 1) {
      const part = detailParts[j] as any;
      // PR6：question 是 pi 原生工具，part 形状为 {type:"toolCall", toolName:"question", status, input:{questions}}。
      if (String(part?.type || "").trim() !== "toolCall") continue;
      if (String(part?.toolName || "").trim() !== "question") continue;
      const status = String(part?.status || "").trim().toLowerCase();
      // question 等待回答时 part 处于 running（未收到 completed）。
      if (status !== "running" && status !== "pending" && status !== "deciding") continue;
      const questions = part?.input?.questions;
      if (!Array.isArray(questions) || questions.length === 0) continue;
      const id = `stale-question-${msg.id}-${String(part?.id || j)}`;
      if (seenIds.has(id) || dismissed.has(id)) continue;
      seenIds.add(id);
      requests.push({
        id,
        sessionID: sid,
        questions: questions.map((q: any) => ({
          question: String(q?.question || "").trim(),
          header: String(q?.header || "").trim() || undefined,
          options: Array.isArray(q?.options)
            ? q.options
              .map((opt: any) => ({
                label: String(opt?.label || "").trim(),
                description: String(opt?.description || "").trim() || undefined,
              }))
              .filter((opt: any) => opt.label)
            : [],
          multiple: q?.multiple === true,
          custom: q?.custom !== false,
        })),
      });
    }
  }
  return requests;
}
// 与 macOS traffic light 视觉中心对齐：x=16 起算三色宽约 54（落在 84px activity 内），折叠钮紧跟侧栏标题区。
const TITLEBAR_LEFT_TOGGLE_X = 108;
// 顶部条（单面板标题带 / 多面板最左面板头）给 fixed 开关按钮预留的标题起点（editor 内 px）：
// 按钮区占窗口 x108~172（=editor 内 24~88），起点 112 留出 24px 呼吸，标题不再被按钮压住开头。
const AGENT_HEADER_TOGGLE_RESERVED = 112;
// 面板紧凑渲染模式（compact）宽度阈值：面板实际宽度低于此值即整体切换到紧凑形态
// （正文贴边、概览标尺/进度轨让位、Lenis 只挂聚焦面板）。判定基准是面板宽度而非
// 面板数量——两个宽面板不该紧凑，单个窄面板必须紧凑（VS Code 式模式切换语义）。
// 与 composer 容器查询断点（520/460/360）形成渐进层级：compact 先贴边，composer 再图标化。
const COMPACT_PANEL_MIN_WIDTH = 560;
// 面板 tab 模式阈值：所有面板都窄于此宽度时，并排失去可读性（消息流塌成逐字竖排），
// 多面板布局整体退化为「tab 条 + 单面板」（VS Code 编辑器组语义）——数据层列布局
// 不动，仅渲染退化；拖宽窗口或关面板到 1 个即退出，并排自动恢复。
const COMPACT_PANEL_TAB_WIDTH = 420;
// 与 Workbench 扫动同款曲线（对齐 --gt-sidebar-motion-ease）：标题让位 padding 与
// editor 让位 margin 必须同曲线同步渐变，标题起点才全程恒在按钮右侧（见下方使用点）。
const SIDEBAR_SWEEP_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const DRAG_REGION_INTERACTIVE_SELECTOR = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "[contenteditable='true']",
  "[data-tauri-no-drag]",
  "[role='button']",
  "[role='checkbox']",
  "[role='combobox']",
  "[role='menuitem']",
  "[role='option']",
  "[role='radio']",
  "[role='slider']",
  "[role='switch']",
  "[role='tab']"
].join(",");
const AGENT_COMPOSER_SELECTION_KEY = "giteam.agent.composer-agent.v1";
const AGENT_THINKING_SELECTION_KEY = "giteam.agent.thinking-selection.v1";
const AGENT_AUTO_ACCEPT_PERMISSIONS_KEY = "giteam.agent.auto-accept-permissions.v1";
const AGENT_PERMISSION_PRESET_KEY = "giteam.agent.permission-preset.v1";

// One-time migration from pre-Pi localStorage keys.
migrateLocalStoragePrefix("giteam.opencode.model-visibility.v1", AGENT_MODEL_VIS_KEY);
migrateLocalStoragePrefix("giteam.opencode.model-enabled.v1", AGENT_MODEL_ENABLE_KEY);
migrateLocalStoragePrefix("giteam.opencode.model-selection.v1", AGENT_MODEL_SELECTION_KEY);
migrateLocalStoragePrefix("giteam.agent.model-selection.v1", AGENT_MODEL_SELECTION_KEY);
migrateLocalStoragePrefix("giteam.opencode.agent-selection.v1", AGENT_COMPOSER_SELECTION_KEY);
migrateLocalStoragePrefix("giteam.opencode.thinking-selection.v1", AGENT_THINKING_SELECTION_KEY);
migrateLocalStoragePrefix("giteam.opencode.auto-accept-permissions.v1", AGENT_AUTO_ACCEPT_PERMISSIONS_KEY);
const GENERAL_SETTINGS_KEY = "giteam.settings.general.v1";
const SKILLSMP_API_KEY_STORAGE_KEY = "giteam.skillsmp.api-key.v1";

function agentPartText(part: AgentPart): string {
  if (part.type === "text") {
    // 与渲染层 detailParts 重分类（见 AgentMessageStream）同源：reasoning 流曾被误标成 text
    // （运行时 id 为 reasoning/reasoning:xxx），渲染时改回 reasoning 并剥离出正文。
    // content 也必须排除它，否则搜索/ fallback 会把思考过程当成可命中文本，
    // 与消息流里实际看到的可见正文不一致（表现为「搜索定位到了思考内容里」）。
    const id = String((part as { id?: unknown }).id || "").trim();
    if (id === "reasoning" || id.startsWith("reasoning:")) return "";
    return part.text;
  }
  // reasoning/toolCall 都不拼入正文：它们走时间线（ReasoningGroup/工具卡片）渲染，
  // 拼进 content 会在详情 parts 缺失时把过程信息当成回答文本显示。
  if (part.type === "toolResult") return part.isError ? `\n\n工具失败：${part.toolName}` : "";
  return "";
}

/** 构造 pi 原生形状的工具 part（参考 super_agent_mobile：不套 opencode 模型，
 * input 保留 pi 原始参数名（path/oldText/newText/pattern/command），
 * output 提取为文本、details 保留 pi 原始结构，渲染层用 toolPresentation
 * 纯函数直接解析）。 */
/** office 修改类工具（write/edit）：会改动文件 → 自动弹右侧实时预览；读取类不打扰用户。 */
function isMutatingOfficeToolName(name: string | undefined): boolean {
  return /^(write|edit)_(xlsx|docx|pptx)$/.test(String(name ?? "").trim());
}

function buildToolPart(options: {
  toolCallId: string;
  toolName: string;
  status: "running" | "completed" | "error";
  input?: unknown;
  output?: unknown;
}): AgentDetailedPart {
  const part: AgentDetailedPart = {
    id: options.toolCallId,
    type: "toolCall",
    toolCallId: options.toolCallId,
    toolName: options.toolName,
    status: options.status
  };
  // 缺省字段不写 key：upsert 浅合并时保留先前事件写入的值
  // （tool.completed 不带 input，不能覆盖 tool.started 的 input）。
  if (options.input !== undefined) part.input = options.input;
  if (options.output !== undefined) {
    part.output = extractToolOutputText(options.output);
    const details = extractToolDetails(options.output);
    if (details) part.details = details;
  }
  if (options.status === "error") part.isError = true;
  if (options.toolName === "task") return enrichTaskToolPart(part);
  return part;
}

function mergeCompletedUserChatMessage(
  mapped: AgentChatMessage,
  previous?: AgentChatMessage
): AgentChatMessage {
  const display = normalizeUserMessageForDisplay(mapped, previous);
  const turnId = previous?.turnId || mapped.turnId;
  return {
    ...mapped,
    // 替换乐观行时保留本地 id：服务端确认会把行 id 从 local 换成 server id，
    // Virtuoso computeItemKey 视为「旧行删除+新行插入」→ 卸载重挂（尺寸缓存丢失
    // 按 defaultItemHeight 估算再实测 → 整列跳动）+ React 子树全新（markdown
    // 词级淡入重播）= 用户观感「每次发消息其他消息闪一下后变正常」。
    // local→server 映射已由 serverIdByLocalId 承担，归并/对账路径不依赖行内 id。
    id: previous?.id || mapped.id,
    // 回合锚必须沿用乐观行：对账按 turn 成组，丢了会回落到同文「继续」错配。
    ...(turnId ? { turnId } : {}),
    content: display.content,
    graphRefs: display.graphRefs,
    attachments: previous?.attachments || mapped.attachments
  };
}

/**
 * 本地 / 远程 user completed 共用的唯一落地入口：
 * pending 消费 → 身份解析 → 已存在检查 → upsert → 映射回写 → 锚收口。
 * 调用方只负责会话容器更新；禁止在别处再 append 用户行。
 *
 * 返回三件套：messages（新列表）/ 已锚定的映射（可能为空）/ 最新身份锚。
 * 取消投递（anchorUpdate 为 null）时行 id 是服务端 id 且时间线已有该行，
 * 调用方必须放弃本次状态写入，防止把服务端行 id 注入列表形成双行。
 */
function commitUserCompletedIntoMessages(input: {
  sessionId: string;
  messages: AgentChatMessage[];
  mapped: AgentChatMessage;
  pendingBySession: Record<string, string[]>;
  openTurnBySession: Record<string, OpenUserTurn | null>;
  serverIdByLocalId: Record<string, string>;
  liveAssistantId: string;
  isStillOpenAssistant: (id: string) => boolean;
  onMapLocalToServer: (localUserId: string, serverUserId: string) => void;
}): {
  messages: AgentChatMessage[];
  anchorUpdate: { localUserId: string; serverUserId: string } | null;
  openTurnBySession: Record<string, OpenUserTurn | null>;
} {
  const {
    sessionId,
    messages,
    mapped,
    pendingBySession,
    openTurnBySession,
    serverIdByLocalId,
    liveAssistantId,
    isStillOpenAssistant,
    onMapLocalToServer
  } = input;

  const bag = pendingBySession[sessionId] || [];
  const pendingHead = bag[0] || "";
  const bindLocalUserId = resolveBindLocalUserIdForCommit({
    sessionId,
    serverUserId: mapped.id,
    pendingLocalId: pendingHead,
    openTurnBySession,
    serverIdByLocalId
  });
  const pendingConsumed = Boolean(pendingHead) && bindLocalUserId === pendingHead;
  if (pendingConsumed) {
    bag.shift();
    pendingBySession[sessionId] = bag;
  }

  const anchor = bindOpenUserTurn(
    openTurnBySession,
    sessionId,
    mapped.id,
    bindLocalUserId
  );
  // 未绑定任何本地身份 + 服务端行已在时间线：本次 completed 只是迟到重播，
  // 放弃投递。行 id 是服务端 id，继续走 upsert/插入必然造出双行。
  if (!anchor.localUserId && messages.some((item) => item.id === mapped.id)) {
    return { messages, anchorUpdate: null, openTurnBySession: anchor.openTurnBySession };
  }

  const previous = anchor.localUserId
    ? messages.find((item) => item.id === anchor.localUserId)
    : messages.find((item) => item.id === mapped.id);
  const turnId = previous?.turnId || anchor.openTurnBySession[sessionId]?.turnId || mapped.turnId;
  const incoming = mergeCompletedUserChatMessage(
    turnId ? { ...mapped, turnId } : mapped,
    previous
  );
  const upserted = upsertCommittedUserMessage(messages, incoming, {
    bindLocalUserId: anchor.localUserId || undefined,
    serverIdByLocalId,
    liveAssistantId,
    isStillOpenAssistant
  });
  const nextOpenTurnBySession =
    upserted.inserted
      ? closeOpenUserTurn(anchor.openTurnBySession, sessionId)
      : anchor.openTurnBySession;
  if (!upserted.inserted && upserted.localUserId && mapped.id && upserted.localUserId !== mapped.id) {
    onMapLocalToServer(upserted.localUserId, mapped.id);
  }
  return {
    messages: upserted.messages,
    anchorUpdate: upserted.inserted ? null : { localUserId: upserted.localUserId, serverUserId: mapped.id },
    openTurnBySession: nextOpenTurnBySession
  };
}

function agentMessageToChatMessage(message: AgentMessage): AgentChatMessage | null {
  if (message.role !== "user" && message.role !== "assistant") return null;
  const rawContent = message.parts.map(agentPartText).join("");
  let content = rawContent;
  let graphRefs: GraphContextRef[] | undefined;
  if (message.role === "user") {
    // Pi messages() 在压缩点注入 synthetic user 摘要；事件流不会推该气泡，history 对账需跳过。
    if (isCompactionSummaryUserText(rawContent)) return null;
    const normalized = normalizeUserMessageForDisplay({ content: rawContent });
    content = normalized.content;
    graphRefs = normalized.graphRefs;
  }
  const images = message.parts
    .filter((part): part is Extract<AgentPart, { type: "image" }> => part.type === "image")
    .map((part, index) => ({
      id: `${message.id}-image-${index}`,
      kind: "image" as const,
      uri: `data:${part.mimeType};base64,${part.data}`,
      mime: part.mimeType,
      filename: undefined
    }));
  return {
    id: message.id,
    role: message.role,
    content,
    graphRefs,
    attachments: images.length > 0 ? images : undefined,
    usage: message.usage
      ? {
          cacheRead: message.usage.cacheRead,
          cacheWrite: message.usage.cacheWrite,
          input: message.usage.input,
          output: message.usage.output
        }
      : undefined,
    sessionUsage: message.sessionUsage
      ? {
          cacheRead: message.sessionUsage.cacheRead,
          cacheWrite: message.sessionUsage.cacheWrite,
          input: message.sessionUsage.input,
          output: message.sessionUsage.output
        }
      : undefined,
    contextBreakdown: message.contextBreakdown
  };
}

function agentSummaryToChatSummary(summary: AgentSessionSummary): ChatSessionSummary {
  const updatedAt = summary.updatedAtMs > 0 ? summary.updatedAtMs : Date.now();
  const parentId = String(summary.parentSessionId || "").trim();
  const provider = String(summary.provider || "").trim();
  const model = String(summary.model || "").trim();
  const sessionKind = String(summary.sessionKind || "").trim();
  return {
    id: summary.sessionId,
    // 标题来自后端派生的首条用户消息摘要；空会话回退 id 前缀。
    title: String(summary.title || "").trim() || `Session ${summary.sessionId.slice(0, 8)}`,
    createdAt: updatedAt,
    updatedAt,
    ...(String(summary.repoPath || "").trim() ? { repoPath: String(summary.repoPath).trim() } : {}),
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(parentId ? { parentId } : {}),
    ...(sessionKind ? { sessionKind } : {})
  };
}

function modelRefFromAgentSummary(summary: Pick<AgentSessionSummary, "provider" | "model">): string {
  return normalizeModelRef(`${String(summary.provider || "").trim()}/${String(summary.model || "").trim()}`);
}


/** 收集会话内全部 ToolResult（pi 中它是独立的 tool 角色消息），按 toolCallId 索引，
 * 供 assistant 消息的 toolCall part 合并 output/error。 */
function agentToolResultsByCallId(agentMessages: AgentMessage[]): Map<string, Extract<AgentPart, { type: "toolResult" }>> {
  const map = new Map<string, Extract<AgentPart, { type: "toolResult" }>>();
  for (const message of agentMessages) {
    for (const part of message.parts) {
      if (part.type === "toolResult" && part.toolCallId) map.set(part.toolCallId, part);
    }
  }
  return map;
}

/** AgentMessage → 渲染层详情模型（AgentDetailedMessage），pi 数据唯一适配点。 */
function agentMessageToDetailedMessage(
  message: AgentMessage,
  toolResults?: Map<string, Extract<AgentPart, { type: "toolResult" }>>
): AgentDetailedMessage {
  const detailParts: AgentDetailedPart[] = [];
  message.parts.forEach((part, index) => {
    if (part.type === "text") detailParts.push({ id: message.id + "-text-" + index, type: "text", text: part.text });
    else if (part.type === "reasoning") detailParts.push({ id: message.id + "-reasoning-" + index, type: "reasoning", text: part.text });
    else if (part.type === "redactedReasoning") detailParts.push({ id: message.id + "-reasoning-" + index, type: "reasoning", redacted: true });
    else if (part.type === "image") detailParts.push({ id: message.id + "-image-" + index, type: "file", mime: part.mimeType, url: "data:" + part.mimeType + ";base64," + part.data });
    else if (part.type === "toolCall") {
      // toolResult 在 pi 中是另一条消息，这里按 toolCallId 合并回工具卡片。
      const result = toolResults?.get(part.toolCallId);
      detailParts.push(buildToolPart({
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        status: result ? (result.isError ? "error" : "completed") : "completed",
        input: part.input,
        output: result?.output
      }));
    }
    // toolResult 不单独渲染（已合并进对应 toolCall 卡片）。
    else if (part.type === "custom") detailParts.push({ id: message.id + "-custom-" + index, type: "custom", customType: part.customType, content: part.content, details: part.details });
  });
  return {
    info: {
      id: message.id,
      role: message.role,
      time: { created: message.createdAtMs }
    },
    parts: detailParts
  };
}

/** 子会话 messages → 嵌套 timeline（跳过 todowrite）。 */
function buildTaskTimelineFromChildMessages(messages: AgentMessage[]): AgentDetailedPart[] {
  const toolResults = agentToolResultsByCallId(messages);
  const timeline: AgentDetailedPart[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (part.type !== "toolCall" || !part.toolCallId) continue;
      if (String(part.toolName || "").trim() === "todowrite") continue;
      const result = toolResults.get(part.toolCallId);
      timeline.push(
        buildToolPart({
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          status: result ? (result.isError ? "error" : "completed") : "completed",
          input: part.input,
          output: result?.output
        })
      );
    }
  }
  return timeline;
}

/**
 * 冷启动：用 catalog 子会话回填 task 的 childSessionId / timeline。
 * abort 时父 JSONL 往往没有 details.childSessionId，导致 UI 把卡滤空。
 */
/** 单个子会话拉取的超时：pi 会话锁下子 agent 仍在运行时 getMessages 可能长时间挂起，
 *  超时降级为「该子卡无 timeline」，绝不让回填无限挂起。不取消底层 IPC（client 层无
 *  取消通道），只是不再等它。 */
const CHILD_TIMELINE_TIMEOUT_MS = 20000;
/** 主历史拉取超时:pi 会话锁/大序列化会让 invoke 长时间不返回,无界 await = inflight
 *  槽被永久占用 + 「加载会话中」死等(子会话拉取早有 20s 超时同款防线)。 */
const AGENT_MESSAGES_TIMEOUT_MS = 45_000;
const AGENT_MESSAGES_RETRY_DELAYS_MS = [8_000, 20_000];

function withTimeout<T>(promise: Promise<T>, ms: number, tag: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${tag} timeout ${ms}ms`)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** in-flight 回填去重：同一父会话的回填全局只跑一份——快速切走再切回时复用进行中的
 *  回填，不重复起实例（重复拉全部子会话 = 重复 IPC + promise 堆积）。完成/超时即摘除：
 *  下次进入重新回填（子会话 timeline 可能已更新），挂死的请求也不会永久占位。 */
const agentTaskHydrationInflight = new Map<string, Promise<Record<string, AgentDetailedMessage>>>();

function hydrateTaskPartsShared(
  parentSessionId: string,
  detailsById: Record<string, AgentDetailedMessage>
): Promise<Record<string, AgentDetailedMessage>> {
  const hit = agentTaskHydrationInflight.get(parentSessionId);
  if (hit) return hit;
  const task = hydrateTaskPartsFromChildSessions(parentSessionId, detailsById).finally(() => {
    agentTaskHydrationInflight.delete(parentSessionId);
  });
  agentTaskHydrationInflight.set(parentSessionId, task);
  return task;
}

async function hydrateTaskPartsFromChildSessions(
  parentSessionId: string,
  detailsById: Record<string, AgentDetailedMessage>
): Promise<Record<string, AgentDetailedMessage>> {
  let children: AgentSessionSummary[] = [];
  try {
    children = await withTimeout(
      agentClient.listChildSessions(parentSessionId),
      CHILD_TIMELINE_TIMEOUT_MS,
      "listChildSessions"
    );
  } catch {
    return detailsById;
  }
  if (!children.length) return detailsById;

  const byToolCallId = new Map<string, AgentSessionSummary>();
  for (const child of children) {
    const toolCallId = String(child.parentToolCallId || "").trim();
    if (!toolCallId) continue;
    // 同 toolCall 多次 spawn 时保留最新（updatedAtMs 更大）。
    const existing = byToolCallId.get(toolCallId);
    if (!existing || Number(child.updatedAtMs || 0) >= Number(existing.updatedAtMs || 0)) {
      byToolCallId.set(toolCallId, child);
    }
  }
  if (byToolCallId.size === 0) return detailsById;

  const timelineCache = new Map<string, AgentDetailedPart[]>();
  const loadTimeline = async (childSessionId: string): Promise<AgentDetailedPart[]> => {
    const cached = timelineCache.get(childSessionId);
    if (cached) return cached;
    try {
      const messages = await withTimeout(
        agentClient.getMessages(childSessionId),
        CHILD_TIMELINE_TIMEOUT_MS,
        "childMessages"
      );
      const timeline = buildTaskTimelineFromChildMessages(messages);
      timelineCache.set(childSessionId, timeline);
      return timeline;
    } catch {
      timelineCache.set(childSessionId, []);
      return [];
    }
  };

  // 两遍式：第一遍同步收集需要的子会话 id，并发拉取（串行在多子会话下时长线性放大，
  // 一个探索任务可 spawn 多个子 agent）；第二遍组装只读缓存，无 IO。切换会话不阻塞
  // 本函数——调用方已把它移出消息落地链，这里只影响 timeline 补齐的快慢。
  const neededChildIds = new Set<string>();
  for (const detail of Object.values(detailsById)) {
    const parts = Array.isArray(detail.parts) ? detail.parts : [];
    for (const part of parts) {
      if (String((part as { toolName?: string }).toolName || "").trim() !== "task") continue;
      const toolCallId = String(
        (part as { toolCallId?: string }).toolCallId || (part as { id?: string }).id || ""
      ).trim();
      const child = toolCallId ? byToolCallId.get(toolCallId) : undefined;
      if (!child) continue;
      const existingChild = String((part as { childSessionId?: string }).childSessionId || "").trim();
      const existingTimeline = Array.isArray((part as { timeline?: AgentDetailedPart[] }).timeline)
        ? (part as { timeline: AgentDetailedPart[] }).timeline
        : [];
      const childSessionId = existingChild || String(child.sessionId || "").trim();
      if (childSessionId && existingTimeline.length === 0) neededChildIds.add(childSessionId);
    }
  }
  await Promise.all(Array.from(neededChildIds, (childSessionId) => loadTimeline(childSessionId)));

  const next: Record<string, AgentDetailedMessage> = { ...detailsById };
  for (const [messageId, detail] of Object.entries(detailsById)) {
    const parts = Array.isArray(detail.parts) ? detail.parts : [];
    let changed = false;
    const nextParts: AgentDetailedPart[] = [];
    for (const part of parts) {
      if (String((part as { toolName?: string }).toolName || "").trim() !== "task") {
        nextParts.push(part);
        continue;
      }
      const toolCallId = String(
        (part as { toolCallId?: string }).toolCallId || (part as { id?: string }).id || ""
      ).trim();
      const child = toolCallId ? byToolCallId.get(toolCallId) : undefined;
      if (!child) {
        nextParts.push(enrichTaskToolPart(part));
        continue;
      }
      const existingChild = String((part as { childSessionId?: string }).childSessionId || "").trim();
      const existingTimeline = Array.isArray((part as { timeline?: AgentDetailedPart[] }).timeline)
        ? (part as { timeline: AgentDetailedPart[] }).timeline
        : [];
      const childSessionId = existingChild || String(child.sessionId || "").trim();
      let timeline = existingTimeline;
      if (childSessionId && timeline.length === 0) {
        timeline = timelineCache.get(childSessionId) || [];
      }
      const enriched = enrichTaskToolPart({
        ...part,
        childSessionId,
        toolCount: Number((part as { toolCount?: number }).toolCount || 0) || timeline.length,
        timeline,
        subagentStatus:
          String((part as { subagentStatus?: string }).subagentStatus || "").trim()
          || (Boolean((part as { isError?: boolean }).isError) ? "aborted" : "completed")
      });
      nextParts.push(enriched);
      changed = true;
    }
    // 批并行父 task：history 往往只有父 toolCall + details.tasks，没有 parent:index 子卡。
    // 冷加载时从 details 补齐终态，避免 UI 只剩父壳或误标中断。
    const existingIds = new Set(
      nextParts.map((part) =>
        String((part as { toolCallId?: string }).toolCallId || (part as { id?: string }).id || "").trim()
      ).filter(Boolean)
    );
    for (const part of nextParts.slice()) {
      if (String((part as { toolName?: string }).toolName || "").trim() !== "task") continue;
      const toolCallId = String(
        (part as { toolCallId?: string }).toolCallId || (part as { id?: string }).id || ""
      ).trim();
      if (!toolCallId || toolCallId.includes(":")) continue;
      const details = (part as { details?: unknown }).details;
      const children = buildBatchTaskChildPartsFromDetails(toolCallId, details, nextParts);
      for (const child of children) {
        const childId = String(
          (child as { toolCallId?: string }).toolCallId || (child as { id?: string }).id || ""
        ).trim();
        if (!childId || existingIds.has(childId)) continue;
        nextParts.push(child);
        existingIds.add(childId);
        changed = true;
      }
    }
    if (changed) {
      next[messageId] = { ...detail, parts: nextParts };
    }
  }
  return next;
}

type TauriDragWindow = {
  startDragging?: () => Promise<void> | void;
};

function useTauriDragRegions() {
  const windowRef = useRef<TauriDragWindow | null>(null);

  useEffect(() => {
    if (!IS_TAURI) return undefined;

    let disposed = false;

    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        if (!disposed) windowRef.current = getCurrentWindow() as TauriDragWindow;
      })
      .catch(() => {
        windowRef.current = null;
      });

    const onPointerDown = (event: PointerEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const region = target.closest("[data-tauri-drag-region]");
      if (!region || target.closest(DRAG_REGION_INTERACTIVE_SELECTOR)) return;

      event.preventDefault();
      void windowRef.current?.startDragging?.();
    };

    window.addEventListener("pointerdown", onPointerDown, { capture: true });

    return () => {
      disposed = true;
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
    };
  }, []);
}

function FloatingContextMenu({
  children,
  contentClassName,
  onOpenChange,
  open,
  x,
  y
}: {
  children: ReactNode;
  contentClassName?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  x: number;
  y: number;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          className="fixed size-px opacity-0"
          style={{ left: x, top: y }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={contentClassName} side="right" sideOffset={0}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 消息流全局动作：App 侧 ref 中转的稳定 stub 集（面板无关，身份恒定）。 */
type AgentPaneStreamActions = {
  onOpenTurnDiff: (files: TurnModifiedFile[], turnIndex?: number, initialPath?: string) => void;
  onOpenTaskSession: (sessionId: string, titleHint?: string, seedUserPrompt?: string) => void;
  onOpenToolFile: (target: AgentToolFileTarget) => void;
  onOpenBrowserUrl: (url: string) => void;
  /** giteam:// 引用点击（资料模块 file/ 链接跳资料视图）；openLibraryRefLink 稳定引用。 */
  onOpenRefLink: (href: string) => void;
  onPreviewImageGroup: (images: Array<{ uri: string; filename?: string }>, index: number) => void;
  onCopyAttachmentUri: (uri: string) => void;
};

/** 面板级易变依赖集：每渲染换新引用，AgentPane 内 latest-ref 持有，不进 memo 边界。 */
type AgentPaneLive = {
  isFocused: boolean;
  agentThreadRefBySessionRef: RefObject<Record<string, HTMLDivElement | null>>;
  agentThreadRef: RefObject<HTMLDivElement | null>;
  loadOlderAgentHistory: (sid: string) => void;
  handleAgentAtBottomChange: (atBottom: boolean, sid: string) => void;
  updateAgentViewportTodos: () => void;
  clearLocateRequest: () => void;
  jumpAgentToLatest: (sid: string) => void;
  setFocusedAgentSession: (sid: string) => void;
};

type AgentPaneProps = {
  view: AgentSessionPanelView;
  compact: boolean;
  theme: DesktopTheme;
  appText: AppText;
  navigatorStyle: "rail" | "sailing";
  navigatorSide: "left" | "right";
  navigatorScope: "sent" | "all";
  rightDrawerOpen: boolean;
  showSessionProgressBar: boolean;
  agentSideRailTodos: AgentTodoItem[];
  agentSideRailTodoProgress: { total: number; done: number; active: AgentTodoItem | null };
  turnManifest: Record<number, TurnManifestEntry>;
  serverMessageIdByLocalId: Record<string, string>;
  detailsByMessageId: Record<string, AgentDetailedMessage | null>;
  livePartsByServerMessageId: Record<string, AgentDetailedPart[]>;
  detailsLoadingByMessageId: Record<string, boolean>;
  detailsErrorByMessageId: Record<string, string>;
  showReasoningSummaries: boolean;
  shellToolPartsExpanded: boolean;
  editToolPartsExpanded: boolean;
  locateScrollMessageId: string;
  locateNonce: number;
  highlightKeyword: string;
  composer: ReactNode;
  streamActions: AgentPaneStreamActions;
  openers: {
    onOpenWorkspacePath: (path: string, line?: number) => void;
    onOpenWorkspaceDirectory: (path: string) => void;
    onOpenLocalDirectory: (absolutePath: string) => void;
    onOpenAttachment: (uri: string, filename?: string, mime?: string) => void;
  };
  live: AgentPaneLive;
};

/**
 * 单会话面板。本组件**不 memo**（composer 每渲染新建、AgentChatFrame 无 memo）——
 * memo 边界是内部的 AgentMessageStream：它的全部 props 中除 5 个 per-pane 回调
 * （下方 latest-ref 稳定）外引用全部稳定（view 快照/EMPTY manifest/state maps/
 * streamActions stub/Stable openers），App 因无关 state 全量渲染时消息流子树整体 bail out。
 */
function AgentPane(props: AgentPaneProps) {
  const {
    view, compact, theme, appText, navigatorStyle, navigatorSide, navigatorScope,
    rightDrawerOpen, showSessionProgressBar, agentSideRailTodos, agentSideRailTodoProgress,
    turnManifest, serverMessageIdByLocalId, detailsByMessageId, livePartsByServerMessageId,
    detailsLoadingByMessageId, detailsErrorByMessageId,
    showReasoningSummaries, shellToolPartsExpanded, editToolPartsExpanded,
    locateScrollMessageId, locateNonce, highlightKeyword, composer, streamActions, openers, live,
  } = props;
  const liveRef = useRef<AgentPaneLive>(live);
  liveRef.current = live;
  const sid = view.sid;
  // 滚动/定位回调一次性创建，行为读 liveRef（永远最新闭包）——AgentMessageStream 的
  // memo 浅比较不再被内联箭头击穿。
  const stable = useMemo(() => ({
    scrollerRef: (node: HTMLElement | Window | null) => {
      const hit = node instanceof HTMLDivElement ? node : null;
      const pane = liveRef.current;
      pane.agentThreadRefBySessionRef.current[sid || ":draft"] = hit;
      if (pane.isFocused) pane.agentThreadRef.current = hit;
    },
    onStartReached: () => liveRef.current.loadOlderAgentHistory(sid),
    onAtBottomChange: (atBottom: boolean) => liveRef.current.handleAgentAtBottomChange(atBottom, sid),
    onRangeChanged: () => {
      if (liveRef.current.isFocused) requestAnimationFrame(liveRef.current.updateAgentViewportTodos);
    },
    onPendingScrollDone: () => {
      if (liveRef.current.isFocused) liveRef.current.clearLocateRequest();
    },
  }), [sid]);
  return (
    <div
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background"
      onWheelCapture={() => {
        // 滚轮即聚焦：多面板下滚哪个面板，Lenis 惯性就迁移到哪个面板（聚焦切换
        // 走 source:"panel"，不抢输入框焦点；同面板重复滚轮由内部早退拦下）。
        if (compact && !view.isFocused) liveRef.current.setFocusedAgentSession(sid);
      }}
    >
      <div className={view.empty ? "flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden" : "flex min-h-0 flex-1 flex-col overflow-hidden"}>
        <AgentChatFrame
          empty={view.empty}
          theme={theme}
          compact={compact}
          navigatorStyle={navigatorStyle}
          navigatorSide={navigatorSide}
          jumpLatest={
            !view.empty && view.showJumpLatest ? (
              <Button
                className="size-9 rounded-full border border-border/60 bg-card shadow-md"
                onClick={() => liveRef.current.jumpAgentToLatest(sid)}
                aria-label="拉到最新"
                title="拉到最新"
                variant="ghost"
                size="icon"
              >
                <ArrowDownIcon />
              </Button>
            ) : null
          }
          stream={(
            <AgentMessageStream
              sessionLoading={view.loading}
              activeSessionId={sid}
              scrollerRef={stable.scrollerRef}
              onStartReached={stable.onStartReached}
              onAtBottomChange={stable.onAtBottomChange}
              onRangeChanged={stable.onRangeChanged}
              pendingScrollMessageId={view.isFocused ? locateScrollMessageId : ""}
              locateNonce={view.isFocused ? locateNonce : 0}
              onPendingScrollDone={stable.onPendingScrollDone}
              highlightKeyword={view.isFocused ? highlightKeyword : ""}
              text={appText}
              compact={compact}
              smoothScroll={view.isFocused || !compact}
              navigatorHidden={rightDrawerOpen || compact}
              navigatorSide={navigatorSide}
              navigatorScope={navigatorScope}
              navigatorStyle={navigatorStyle}
              stickResetSignal={view.stickSignal}
              messages={view.messages}
              renderedMessages={view.renderedMessages}
              activeStreamingAssistantId={view.streamingAssistantId}
              turnManifest={turnManifest}
              onOpenTurnDiff={streamActions.onOpenTurnDiff}
              activeSessionBusy={view.busy}
              serverMessageIdByLocalId={serverMessageIdByLocalId}
              detailsByMessageId={detailsByMessageId}
              livePartsByServerMessageId={livePartsByServerMessageId}
              detailsLoadingByMessageId={detailsLoadingByMessageId}
              detailsErrorByMessageId={detailsErrorByMessageId}
              showReasoningSummaries={showReasoningSummaries}
              shellToolPartsExpanded={shellToolPartsExpanded}
              editToolPartsExpanded={editToolPartsExpanded}
              workspaceRoot={view.workspaceRoot}
              workspaceFileCandidates={view.workspaceFileCandidates}
              workspaceDirectoryCandidates={view.workspaceDirectoryCandidates}
              onOpenTaskSession={streamActions.onOpenTaskSession}
              onOpenWorkspacePath={openers.onOpenWorkspacePath}
              onOpenWorkspaceDirectory={openers.onOpenWorkspaceDirectory}
              onOpenLocalDirectory={openers.onOpenLocalDirectory}
              onOpenToolFile={streamActions.onOpenToolFile}
              onOpenBrowserUrl={streamActions.onOpenBrowserUrl}
              onOpenRefLink={streamActions.onOpenRefLink}
              onPreviewImageGroup={streamActions.onPreviewImageGroup}
              onCopyAttachmentUri={streamActions.onCopyAttachmentUri}
              onOpenAttachment={openers.onOpenAttachment}
            />
          )}
          sideRail={!compact && view.isFocused && showSessionProgressBar && agentSideRailTodos.length > 0 ? (state: { collapsed: boolean }) => (
            <AgentTodoProgressCard
              todos={agentSideRailTodos}
              progress={agentSideRailTodoProgress}
              activeSessionBusy={view.busy}
              collapsed={state.collapsed}
            />
          ) : null}
          sideRailHidden={rightDrawerOpen}
          composer={composer}
        />
      </div>
    </div>
  );
}

export function App() {
  // 函数体自计时探针：render body（全部 hook 链 + useMemo 重算 + JSX 构造）的
  // 直接成本。与 Profiler actualDuration 对比即可拆分「App 本体」vs「子树渲染」
  // ——body ≈ commit 时长 → 治本只能拆组件；body ≪ commit → 贵的子树可精准治。
  const renderBodyT0 = performance.now();
  useTauriDragRegions();
  const [theme, toggleTheme] = useDesktopTheme();
  const [pinnedRepoIds, togglePinnedRepo] = usePinnedRepoIds();
  const { uiZoom, codeFontSize, setUiZoom, setCodeFontSize } = useAppearanceFontSize();
  const [agentPreviewImage, setAgentPreviewImage] = useState<{ images: Array<{ uri: string; filename?: string }>; index: number } | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<"general" | "appearance" | "modules" | "plugins" | "mobile" | "models" | "skillsmp">("general");
  const [pluginsInitialTab, setPluginsInitialTab] = useState<string>("runtime");
  const [settingsMobileVisible, setSettingsMobileVisible] = useState(false);
  const [generalSettings, setGeneralSettings] = useState<GeneralSettingsDraft>(() => (
    loadGeneralSettings(GENERAL_SETTINGS_KEY, AGENT_AUTO_ACCEPT_PERMISSIONS_KEY)
  ));
  const appText = useMemo(() => getAppText(generalSettings.language), [generalSettings.language]);
  const updateDialogText = useMemo(
    () => getAppUpdateDialogText(generalSettings.language),
    [generalSettings.language]
  );
  const [showMobileControlDialog, setShowMobileControlDialog] = useState(false);
  const [showMobilePairQr, setShowMobilePairQr] = useState(false);
  const [mobileClientConnected, setMobileClientConnected] = useState(false);
  const [mobileClientsRefreshTick, setMobileClientsRefreshTick] = useState(0);
  const [showAgentApiDialog, setShowAgentApiDialog] = useState(false);
  const [showEnvSetup, setShowEnvSetup] = useState(false);
  const [runtimeStartupChecking, setRuntimeStartupChecking] = useState(true);
  // 启动屏：等待首批仓库列表与运行时检测就绪后淡出。
  const [reposLoaded, setReposLoaded] = useState(false);
  // agent 工作区 bootstrap 首轮完成（会话已选中/已进入草稿态），供启动屏判定。
  const [agentBootstrapSettled, setAgentBootstrapSettled] = useState(false);
  const splashShownAtRef = useRef(Date.now());
  const [sidebarWidth, setSidebarWidth] = useState(() => loadCachedWidth(SIDEBAR_WIDTH_CACHE_KEY, 304, 292, 340));
  const [rightPaneWidth, setRightPaneWidth] = useState(() => loadCachedWidth(RIGHT_PANE_WIDTH_CACHE_KEY, 520, 520, 1120));
  const [changesSidebarWidth, setChangesSidebarWidth] = useState(276);
  const [gitTreeSidebarSize, setGitTreeSidebarSize] = useState(() => loadCachedWidth(GITTREE_SIDEBAR_WIDTH_CACHE_KEY, 34, 24, 48));
  // 小屏(视口 <1280)默认折叠左侧栏，把空间让给内容区；大屏保持展开。
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 1280
  );
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [expandedProjectIds, setExpandedProjectIds] = useState<string[]>([]);
  const [draggingSplit, setDraggingSplit] = useState<null | {
    kind: "sidebar" | "right" | "changes";
    startX: number;
    startWidth: number;
  }>(null);
  const [repoContextMenu, setRepoContextMenu] = useState<{ x: number; y: number; repo: RepositoryEntry } | null>(null);
  const [sessionContextMenu, setSessionContextMenu] = useState<{ x: number; y: number; repo: RepositoryEntry; session: AgentChatSession } | null>(null);
  const [composerContextMenu, setComposerContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [commitContextMenu, setCommitContextMenu] = useState<{ x: number; y: number; sha: string; branch?: string; subject?: string } | null>(null);
  const [commitHoverCard, setCommitHoverCard] = useState<{ x: number; y: number; sha: string; subject?: string; author?: string; date?: string; branch?: string } | null>(null);
  const [topologyContextMenu, setTopologyContextMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null);
  const [topologyCreateSourceNodeId, setTopologyCreateSourceNodeId] = useState("");
  const [topologyInspectNodeId, setTopologyInspectNodeId] = useState("");
  const [selectedWorktreePath, setSelectedWorktreePath] = useState("");

  // Panel is fused into the center reading area.

  const [repos, setRepos] = useState<RepositoryEntry[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<RepositoryEntry | null>(null);
  // selectedRepo 镜像：导入完成监测等事件闭包需要读最新选中工作区，不依赖渲染快照。
  const selectedRepoRef = useRef<RepositoryEntry | null>(null);
  useEffect(() => { selectedRepoRef.current = selectedRepo; }, [selectedRepo]);

  const [remoteRepos, setRemoteRepos] = useState<RemoteRepo[]>([]);
  const [remoteRepoBranches, setRemoteRepoBranches] = useState<Record<string, RemoteRepoBranch[]>>({});
  const [remoteRepoBranchErrors, setRemoteRepoBranchErrors] = useState<Record<string, string>>({});
  const [remoteRepoBranchesLoading, setRemoteRepoBranchesLoading] = useState<Record<string, boolean>>({});
  const [remoteRepoSelectedRefs, setRemoteRepoSelectedRefs] = useState<Record<string, string>>({});
  const [remoteRepoGitNexusStatuses, setRemoteRepoGitNexusStatuses] = useState<Record<string, RemoteRepoGitNexusStatus>>({});
  const [remoteRepoGitNexusBusyKey, setRemoteRepoGitNexusBusyKey] = useState("");
  const [remoteRepoFileTreeStatuses, setRemoteRepoFileTreeStatuses] = useState<Record<string, RemoteRepoFileTreeStatus>>({});
  const [remoteRepoWorkspaces, setRemoteRepoWorkspaces] = useState<Record<string, RemoteWorkspaceSummary[]>>({});
  const [remoteRepoActivities, setRemoteRepoActivities] = useState<Record<string, RemoteWorkspaceActivity[]>>({});
  const [activeRemoteWorkspaceSession, setActiveRemoteWorkspaceSession] = useState<RemoteWorkspaceSession | null>(null);
  const [remoteRepoServiceSetting, setRemoteRepoServiceSetting] = useState<RemoteRepoServiceSetting>({
    configuredUrl: "",
    effectiveUrl: "/remote-repo-service",
    apiKey: "",
    apiKeyConfigured: false,
    source: "proxy",
  });
  const [remoteRepoServiceDraft, setRemoteRepoServiceDraft] = useState("");
  const [remoteRepoServiceApiKeyDraft, setRemoteRepoServiceApiKeyDraft] = useState("");
  const [remoteRepoServiceBusy, setRemoteRepoServiceBusy] = useState(false);
  const [remoteRepoServiceNotice, setRemoteRepoServiceNotice] = useState("");
  const [selectedRemoteRepoId, setSelectedRemoteRepoId] = useState("");
  const [remoteRepoResourceMode, setRemoteRepoResourceMode] = useState<"branches" | "files" | "workspace" | null>(null);
  const [remoteRepoNotice, setRemoteRepoNotice] = useState("");
  const [remoteRepoLoading, setRemoteRepoLoading] = useState(false);
  const [remoteRepoLoadError, setRemoteRepoLoadError] = useState("");
  const [remoteRepoFormTarget, setRemoteRepoFormTarget] = useState<RemoteRepo | null | undefined>(undefined);
  const [remoteRepoMutationBusy, setRemoteRepoMutationBusy] = useState(false);
  const [remoteRepoMutationError, setRemoteRepoMutationError] = useState("");
  const [remoteRepoPendingRemoval, setRemoteRepoPendingRemoval] = useState<RemoteRepo | null>(null);
  const [gitPaneRepo, setGitPaneRepo] = useState<RepositoryEntry | null>(null);
  const [newSessionTargetRepoId, setNewSessionTargetRepoId] = useState("");

  const [branches, setBranches] = useState<GitBranchSummary[]>([]);
  const [commitGraph, setCommitGraph] = useState<GitGraphNode[]>([]);
  const [selectedBranch, setSelectedBranch] = useState("");
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [selectedCommit, setSelectedCommit] = useState("");

  const [changedFiles, setChangedFiles] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState("");
  const [selectedFilePatch, setSelectedFilePatch] = useState("");
  const [worktreeOverview, setWorktreeOverview] = useState<GitWorktreeOverview>(EMPTY_WORKTREE);
  const [linkedWorktrees, setLinkedWorktrees] = useState<GitLinkedWorktree[]>([]);
  const [gitUserIdentity, setGitUserIdentity] = useState<GitUserIdentity>(EMPTY_GIT_IDENTITY);
  const [selectedWorktreeFile, setSelectedWorktreeFile] = useState("");
  const [selectedWorktreePatch, setSelectedWorktreePatch] = useState("");
  const [worktreePatchByPath, setWorktreePatchByPath] = useState<Record<string, string>>({});
  const [worktreePatchLoadLimit, setWorktreePatchLoadLimit] = useState(WORKTREE_DIFF_STREAM_INITIAL_LOAD);
  const [selectedWorktreeContent, setSelectedWorktreeContent] = useState<GitWorktreeFileContent>(EMPTY_WORKTREE_FILE_CONTENT);
  const [selectedWorktreeLine, setSelectedWorktreeLine] = useState<number | undefined>(undefined);
  const [selectedWorktreeViewMode, setSelectedWorktreeViewMode] = useState<"auto" | "editor" | "diff">("auto");
  const [expandedWorktreeDirs, setExpandedWorktreeDirs] = useState<string[]>([]);
  const [topologySelectionId, setTopologySelectionId] = useState("");
  const [topologyZoom, setTopologyZoom] = useState(1);
  const [collapsedBranchIds, setCollapsedBranchIds] = useState<Set<string>>(new Set());
  const [creatingTopologyNode, setCreatingTopologyNode] = useState(false);
  const [showTopologyCreateDialog, setShowTopologyCreateDialog] = useState(false);
  const [showTopologyInspectDialog, setShowTopologyInspectDialog] = useState(false);
  const [topologyCreateBranchName, setTopologyCreateBranchName] = useState("");
  const [topologyCreateTargetPath, setTopologyCreateTargetPath] = useState("");
  const [topologyCreateMode, setTopologyCreateMode] = useState<"branch" | "worktree">("branch");
  const [topologyCreatingNode, setTopologyCreatingNode] = useState<{
    parentId: string;
    name: string;
    x: number;
    y: number;
    mode: "branch" | "worktree";
  } | null>(null);
  const [removingTopologyNode, setRemovingTopologyNode] = useState(false);
  const [selectedExplain, setSelectedExplain] = useState("");
  const [agentContextError, setAgentContextError] = useState("");
  const [statusText, setStatusText] = useState("");
  const [showAgentContextFull, setShowAgentContextFull] = useState(false);

  const [records, setRecords] = useState<ReviewRecord[]>([]);
  const [actions, setActions] = useState<ReviewAction[]>([]);

  const [detailTab, setDetailTab] = useState<DetailTab>("diff");
  // 初始无激活页签：右栏第一次展开才落到锚定页签（terminal）。审查/变更不再默认
  // 展开，git 数据随之只在用户真正打开 git 类页签后加载（gitPaneArmed 门）。
  const [rightPaneTab, setRightPaneTab] = useState<RightPaneTab | "">("");
  // 右面板重内容 tab（浏览器/改动/终端/worktree）懒保活：首次打开后常驻挂载，
  // 切 tab 仅隐藏——浏览器 webview 会话、Monaco diff、xterm 实例不再随切换销毁重建。
  const [visitedRightTabs, setVisitedRightTabs] = useState<Set<string>>(new Set());
  // git 面板武装门：打开过任一 git 类页签（变更/审查/工作树）后才允许加载 git
  // 数据（overview/watcher/自动刷新/重绑）。右栏展开与跨项目切会话默认零 git 负载。
  const gitPaneArmed =
    visitedRightTabs.has("changes") || visitedRightTabs.has("review") || visitedRightTabs.has("worktree");
  const gitPaneArmedRef = useRef(gitPaneArmed);
  useEffect(() => {
    gitPaneArmedRef.current = gitPaneArmed;
  }, [gitPaneArmed]);

  // 武装后首次需要绑定：没有 gitPaneRepo 就锚到当前选中仓库（取代 boot 期无条件首填）。
  useEffect(() => {
    if (!gitPaneArmed) return;
    if (gitPaneRepo) return;
    if (!selectedRepo) return;
    setGitPaneRepo((current) => (current?.id === selectedRepo.id ? current : selectedRepo));
  }, [gitPaneArmed, gitPaneRepo, selectedRepo]);

  useEffect(() => {
    setVisitedRightTabs((prev) => (prev.has(rightPaneTab) ? prev : new Set(prev).add(rightPaneTab)));
  }, [rightPaneTab]);
  const [mainMode, setMainMode] = useState<"home" | "agent" | "automation" | "memory" | "library" | "plugins" | "stats" | "settings">("home");
  // giteam://file/ 跳转焦点（库内相对路径）；LibraryView 消费后高亮/提示。
  const [libraryFocusPath, setLibraryFocusPath] = useState("");
  /** `giteam://file/<rel>` 链接 → 跳资料视图并高亮（未命中由视图提示，资料模块 §6.4）。
   *  useCallback 空依赖 + 定义于组件顶部：消息流编辑器 JSX 求值早于函数声明区（TDZ），
   *  且 AgentMessageStream 的 memo 生效前提是回调引用稳定。 */
  const openLibraryRefLink = useCallback((href: string) => {
    if (!href.startsWith("giteam://file/")) return;
    const rel = href
      .slice("giteam://file/".length)
      .split("/")
      .map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      })
      .join("/");
    setLibraryFocusPath(rel);
    setNavView("library");
    setMainMode("library");
  }, []);
  // 重内容浮层（记忆/插件/统计）懒保活：首次进入后常驻挂载，切走仅隐藏——
  // 避免每次点开都重扫数据 + 重建 Sigma/recharts 场景（与 home/agent 保活同思路）。
  const [visitedMainModes, setVisitedMainModes] = useState<Set<string>>(new Set());
  useEffect(() => {
    setVisitedMainModes((prev) => (prev.has(mainMode) ? prev : new Set(prev).add(mainMode)));
  }, [mainMode]);
  // 视图切换时关闭 radix 浮层（下拉菜单等）：它们 portal 到 body，不受失活层
  // pointer-events-none 约束，留着会在新视图里响应点击（首页点击误触任务页菜单的根因）。
  // 合成 Esc 走 radix dismissable-layer 的标准关闭通道，一次只关栈顶一层。
  const prevMainModeForDismiss = useRef(mainMode);
  useEffect(() => {
    if (prevMainModeForDismiss.current !== mainMode) {
      prevMainModeForDismiss.current = mainMode;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
  }, [mainMode]);
  const [navView, setNavView] = useState<GiteamNavId | null>(null);
  /** 模式切换通道：侧栏随整体单元淡入淡出；手动开关走纯覆盖/掀开扫动（不淡出）。 */
  const [sidebarInstant, setSidebarInstant] = useState(true);
  // 与 mainMode 配对：模式切换的那一次渲染里同步比对出 instant，保证 transition
  // 与新目标同一帧到达 motion（motion 子组件 layout effect 先于父级）。
  const [prevMainModeForInstant, setPrevMainModeForInstant] = useState(mainMode);
  if (prevMainModeForInstant !== mainMode) {
    setPrevMainModeForInstant(mainMode);
    setSidebarInstant(true);
  }
  useEffect(() => {
    if (!sidebarInstant) return;
    // 400ms：须覆盖 160ms 延迟落位时刻，保证落位瞬间的几何过渡走 duration:0 通道
    const timer = window.setTimeout(() => setSidebarInstant(false), 400);
    return () => window.clearTimeout(timer);
  }, [sidebarInstant]);
  // 系统减弱动态：侧栏几何走瞬变通道（Workbench instantShell），标题让位 padding
  // 同样直写不渐变（两处同帧才无重叠拍）。
  const reduceMotion = useReducedMotion();
  // ── 首次使用「认识你」流程 ──
  // 状态仓集中管理 phase/sessionId/homePath；ref 同帧镜像供事件闭包读取。
  const onboardingFlow = useOnboardingFlow();
  const onboardingPhase = onboardingFlow.state.phase;
  const onboardingSessionId = onboardingFlow.state.sessionId;
  const onboardingHomePath = onboardingFlow.state.homePath;
  /** 认识会话 id 镜像：闭包（列表过滤/打开路由）读 ref，避免 state 时序坑。 */
  const onboardingSessionIdRef = useRef("");
  useEffect(() => {
    onboardingSessionIdRef.current = onboardingSessionId.trim();
  }, [onboardingSessionId]);
  /** bootstrap 重复触发（多仓库/切仓库）时的创建互斥锁；恢复分支各自管理自己的锁。 */
  const onboardingStartInFlightRef = useRef(false);
  const onboardingFinishingRef = useRef(false);
  // 模型判定数据源镜像：bootstrap gate 所在的闭包可能在 setState 生效前执行，
  // 直接读 state 数组会读到空快照误伤已配置用户；判定统一走 ref。
  const agentCatalogProvidersRef = useRef<AgentProviderInfo[]>([]);
  // 访谈视图的失败提示（provider 拒绝等）；对话视图的错误横幅在首页大字模式下不可见。
  const [onboardingRunError, setOnboardingRunError] = useState("");
  const onboardingRunErrorRef = useRef("");
  const setOnboardingError = (text: string) => {
    onboardingRunErrorRef.current = text;
    setOnboardingRunError(text);
  };
  /** 最近一次发出的回答（重试入口用）。 */
  const onboardingLastPromptRef = useRef("");
  /** 「初次相识」纸张卡的用户画像（agent 写入 profile.json 的快照，done 后拉取）。 */
  const [onboardingProfile, setOnboardingProfile] = useState<OnboardingProfile | null>(null);
  /** 完成卡动作反馈：导入完成切入工作区后的一次性提示，随内容纸收起而消失。 */
  const [onboardingNotice, setOnboardingNotice] = useState("");
  /** 展开内容纸前的 active 会话：收起时恢复，避免「看一眼认识记录」打断当前工作会话。 */
  const firstMeetReturnSessionRef = useRef("");
  /** 认识内容纸的展开态：done 落地时保持展开（承接刚收束的对话），收起后首页落「初次相识」纸张卡。 */
  // 内容纸默认展开；收起过（localStorage）→ 冷启动直接落卡。
  const [firstMeetOpen, setFirstMeetOpen] = useState(() => {
    try { return window.localStorage.getItem(FIRST_MEET_COLLAPSED_KEY) !== "1"; } catch { return true; }
  });
  /** 首页认识档案行折叠偏好：关过一次就不再打扰，想看随时从会话历史进。 */
  const [profileStripCollapsed, setProfileStripCollapsed] = useState(() => {
    try { return window.localStorage.getItem(PROFILE_STRIP_COLLAPSED_KEY) === "1"; } catch { return false; }
  });
  // done 首次落地标记：只在第一次进入 done 时处理偏好，后续翻回不再触发。
  const onboardingDoneSeenRef = useRef(false);

  /** 总导航下：仅「对话」页保留会话侧栏与右栏工具壳。 */
  // done 后拉一次 profile.json：纸张卡显示用户画像摘要；失败静默（卡片回退骨架文案）。
  useEffect(() => {
    if (onboardingPhase !== "done") return;
    let cancelled = false;
    void onboardingGetProfile().then((profile) => {
      if (!cancelled) setOnboardingProfile(profile);
    });
    // done 首次落地：内容纸展开态由初始化偏好决定，无需在 effect 里二次覆盖。
    onboardingDoneSeenRef.current = true;
    return () => { cancelled = true; };
  }, [onboardingPhase]);
  const conversationChrome = mainMode === "agent";
  const showSettings = mainMode === "settings";
  const panelPlacement: PanelPlacement =
    conversationChrome && rightDrawerOpen ? "right" : "hidden";

  // 侧栏几何落位与页面切换解耦：模式切换时旧页面先淡出（160ms），几何在「空白瞬间」
  // 瞬时落位（编辑区只剩画布，落位不可见），新页面再整体浮入——模式切换不存在
  // 侧栏展开/收起动作，与其他模块的整页悬浮完全一致；手动开关不走延迟，立即落位扫动。
  const sidebarIntentCollapsed = !conversationChrome || !leftDrawerOpen;
  const [sidebarLayoutCollapsed, setSidebarLayoutCollapsed] = useState(sidebarIntentCollapsed);
  // 手动开关的落位必须在 render 期同步对账（React adjusting-state-during-render，
  // 与上方 prevMainModeForInstant 同款）：若留给下方 passive effect 异步一拍，
  // settled 会假闪 false 一轮——agentEditor 的「落位前隐藏+浮入」单元被手动开关
  // 误触发，animate 目标两拍抖动（opacity 半途折返、x 被拽到 keyframes 起点 24
  // 再滑回）=多面板瞬变下动作后的「回弹感」。模式切换的 intent 变化仍走 effect
  // 延迟落位（等旧页淡出），settled 假闪在那里是设计语义。
  const prevIntentForLayoutRef = useRef(sidebarIntentCollapsed);
  const prevModeForLayoutSyncRef = useRef(mainMode);
  if (prevModeForLayoutSyncRef.current !== mainMode) {
    prevModeForLayoutSyncRef.current = mainMode;
  } else if (prevIntentForLayoutRef.current !== sidebarIntentCollapsed) {
    prevIntentForLayoutRef.current = sidebarIntentCollapsed;
    setSidebarLayoutCollapsed(sidebarIntentCollapsed);
  }
  const prevModeForLayoutRef = useRef(mainMode);
  useEffect(() => {
    const modeChanged = prevModeForLayoutRef.current !== mainMode;
    prevModeForLayoutRef.current = mainMode;
    if (sidebarIntentCollapsed === sidebarLayoutCollapsed) return;
    if (modeChanged) {
      const timer = window.setTimeout(() => setSidebarLayoutCollapsed(sidebarIntentCollapsed), 160);
      return () => window.clearTimeout(timer);
    }
    setSidebarLayoutCollapsed(sidebarIntentCollapsed);
  }, [mainMode, sidebarIntentCollapsed, sidebarLayoutCollapsed]);
  // 几何未落位期间新旧页面都隐藏；落位后新页面整体入场
  const sidebarLayoutSettled = sidebarIntentCollapsed === sidebarLayoutCollapsed;

  // 标题让位只在侧栏收起时生效：展开态 fixed 开关按钮落在侧栏区域内（窗口 x108~172），
  // 不压 editor，左上标题保持原起点；收起后按钮才压在 editor 左缘上，标题才需要让位。
  const headerToggleReserved = conversationChrome && sidebarLayoutCollapsed;

  // 侧栏现为抽屉模型：收/展只动画「占据空间」，面板本体不动不淡出，
  // 被内容区渐进覆盖/掀开。模式切换与手动开关走同一套扫动动画，无需特殊通道。
  const [browserPaneUrl, setBrowserPaneUrl] = useState("");
  const [childSessionPane, setChildSessionPane] = useState<{ sessionId: string; title: string } | null>(null);
  /** 文件预览页签（事件驱动派生，同 childSession 模式）：点附件卡/工具文件打开。
   *  独立于 git 面板状态——变更/审查页签不再被附件预览寄宿/洗状态。 */
  const [rightFilePreviewPane, setRightFilePreviewPane] = useState<{
    path: string;
    label: string;
    content: GitWorktreeFileContent;
    officeRestoreCount: number;
  } | null>(null);
  /** 回合改动页签（事件驱动派生，同 filePreview 模式）：点消息流回合汇总卡片打开。
   *  独立页签——回合 diff 不再整面板寄宿「变更」，变更列表与查看器同屏并存。 */
  const [rightTurnDiffPane, setRightTurnDiffPane] = useState<{
    files: TurnModifiedFile[];
    label: string;
    initialPath?: string;
  } | null>(null);
  /** 事件回调闭包读实时设置，避免为了该开关重订阅事件流。 */
  const autoOpenChildSessionPaneRef = useRef(true);
  const [rightOptionalTabs, setRightOptionalTabs] = useState<OptionalRightPaneTab[]>([]);
  const rightOpenTabs = useMemo(
    (): RightPaneTab[] => {
      const optional = rightOptionalTabs
        .filter((tab) => tab !== "assetGraph" && tab !== "skills")
        // 页签条按规范顺序排列，不随打开先后漂移（审查固定在终端上方）。
        .sort((a, b) => RIGHT_PANE_TAB_ORDER.indexOf(a) - RIGHT_PANE_TAB_ORDER.indexOf(b));
      // 终端虽是锚定页签（不可关闭、他签关闭后的回落目标），但页签条只显示
      // 「已打开」的页签：没开过终端时不占位（空态选择器/派生页签直达）。
      const terminalOpen = visitedRightTabs.has(PINNED_RIGHT_PANE_TAB) || rightPaneTab === PINNED_RIGHT_PANE_TAB;
      return [
        ...(terminalOpen ? [PINNED_RIGHT_PANE_TAB as RightPaneTab] : []),
        ...optional,
        ...(childSessionPane ? ["childSession" as RightPaneTab] : []),
        ...(rightFilePreviewPane ? ["filePreview" as RightPaneTab] : []),
        ...(rightTurnDiffPane ? ["turnDiff" as RightPaneTab] : [])
      ];
    },
    [rightOptionalTabs, childSessionPane, rightFilePreviewPane, rightTurnDiffPane, visitedRightTabs, rightPaneTab]
  );
  const { rightModuleVisibility, setRightModuleVisibility, toggleRightModuleVisibility } = useRightModuleVisibility(rightPaneTab, setRightPaneTab);
  const [commitMessage, setCommitMessage] = useState("");
  const [commitDialogAction, setCommitDialogAction] = useState<"commit" | "commitPush" | "commitSync" | null>(null);
  const [commitDialogSubmitting, setCommitDialogSubmitting] = useState(false);
  // 检出被未提交变更挡住时的待切换分支：提交弹窗展示「提交后切换」，提交成功后自动完成切换。
  const [pendingSwitchBranch, setPendingSwitchBranch] = useState<string | null>(null);
  const [gitOperation, setGitOperation] = useState<"commit" | "push" | "sync" | "commitPush" | "commitSync" | "cherryPick" | "revert" | null>(null);
  const [committing, setCommitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [discardingFile, setDiscardingFile] = useState("");
  const [showDiscardAllConfirm, setShowDiscardAllConfirm] = useState(false);
  const [discardingAll, setDiscardingAll] = useState(false);
  const [worktreeContextMenu, setWorktreeContextMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [showRemoveWorktreeConfirm, setShowRemoveWorktreeConfirm] = useState(false);
  const [removingWorktreePath, setRemovingWorktreePath] = useState("");
  const [worktreeToRemove, setWorktreeToRemove] = useState("");
  const [stagingFile, setStagingFile] = useState("");
  const [unstagingFile, setUnstagingFile] = useState("");
  const [busy, setBusy] = useState(false);
  const [shareBusyRepoId, setShareBusyRepoId] = useState<string | null>(null);
  const [shareResult, setShareResult] = useState<{ repoName: string; result: ShareCreateResult } | null>(null);
  const [shareError, setShareError] = useState("");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [addProjectStep, setAddProjectStep] = useState<"type" | "local" | "remote">("type");
  const [addProjectSource, setAddProjectSource] = useState<"local" | "remote">("local");
  const [addProjectName, setAddProjectName] = useState("");
  const [addProjectLocalPath, setAddProjectLocalPath] = useState("");
  const [addProjectTargetPath, setAddProjectTargetPath] = useState("");
  const [addProjectShareUrl, setAddProjectShareUrl] = useState("");
  const [shareImportBusy, setShareImportBusy] = useState(false);
  const [shareImportProgress, setShareImportProgress] = useState<ShareImportProgress | null>(null);
  const [shareImportResult, setShareImportResult] = useState<ShareImportResult | null>(null);
  const [shareImportError, setShareImportError] = useState("");
  const [addProjectBusy, setAddProjectBusy] = useState(false);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const [runtimeChecking, setRuntimeChecking] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [appUpdateState, setAppUpdateState] = useState<AppUpdateState>({ status: "idle" });
  const [updateAvailablePrompt, setUpdateAvailablePrompt] = useState<{
    currentVersion: string;
    version: string;
    notes: string;
  } | null>(null);
  const [updateCelebration, setUpdateCelebration] = useState<UpdateCelebration | null>(null);
  // 内容丰富的更新（release notes 能切出 ≥2 个章节）走全屏分步向导，否则用提示窗。
  // 不再用 semver kind 判定：「查看更新内容」入口在 dev / 同版本场景下 fromVersion 会退化为「—」，
  // parseUpdateKind 随即误判 patch；而「内容多 = 大更新」本就是直观感知，章节数是更可靠的信号。
  const showUpdateWizard = useMemo(
    () =>
      Boolean(updateCelebration) &&
      splitReleaseNotesIntoSteps(updateCelebration?.notes || "").length >= 2,
    [updateCelebration]
  );
  // 「关于」页「查看更新内容」入口：优先用持久化的最近更新说明；没有缓存（dev/首次安装）
  // 时仅在 latest.json 仍对应当前运行版本时拉取，避免下次发版后被新 notes 顶替。
  const reopenUpdateCelebration = useCallback(async () => {
    const from = readLastLaunchedVersion();
    // 1) 离线缓存优先：真实更新后即时、有完整说明，下次发版后仍能看本次内容。
    const last = readLastWhatsNew();
    if (last && String(last.notes || "").trim()) {
      if (mainMode === "settings") {
        setNavView("home");
        setMainMode("agent");
      }
      setUpdateCelebration(last);
      return;
    }
    if (!appVersion || appVersion === "web") return;
    // 2) 无缓存（dev / 首次安装）：Rust 侧拉取最新版 release notes，绕开 webview CORS。
    let notes = "";
    let toVersion = appVersion;
    if (IS_TAURI) {
      try {
        const release = await invoke<{ version: string; notes: string } | null>("fetch_latest_release");
        // 只采纳「仍是当前运行版本」的 latest，防止下一次发布覆盖本次说明的展示。
        if (release && (!release.version || release.version === appVersion)) {
          notes = release.notes;
          toVersion = release.version || appVersion;
        }
      } catch {
        // 网络/解析失败：退化为空骨架。
      }
    }
    // 更新内容弹窗展示前先离开设置页，避免与设置主区抢焦点。
    if (mainMode === "settings") {
      setNavView("home");
      setMainMode("agent");
    }
    const sameVersion = toVersion === appVersion;
    const celebration: UpdateCelebration = {
      // 拿不到真实旧版本（dev / 同版本 / 无启动记录）时回退当前版本，避免左栏显示「—」；
      // from===to 时由 UI（向导 / VersionPath）退化为单版本展示。
      fromVersion: sameVersion ? (from && from !== appVersion ? from : appVersion) : appVersion,
      toVersion,
      notes,
      kind: parseUpdateKind(sameVersion ? (from || "") : appVersion, toVersion)
    };
    if (String(notes || "").trim()) writeLastWhatsNew(celebration);
    setUpdateCelebration(celebration);
  }, [appVersion, mainMode]);
  const installInFlightGuard = useRef(false);
  const installAppUpdateNow = useCallback(
    async (available: { currentVersion: string; version: string; notes: string }) => {
      if (installInFlightGuard.current) return;
      installInFlightGuard.current = true;
      setUpdateAvailablePrompt(null);
      setAppUpdateState({
        status: "downloading",
        currentVersion: available.currentVersion,
        version: available.version,
        notes: available.notes,
        progress: 0
      });
      try {
        const next = await downloadAndInstallAppUpdate((progress) => {
          setAppUpdateState((prev) =>
            prev.status === "downloading" ? { ...prev, progress } : prev
          );
        });
        setAppUpdateState(next);
        if (next.status === "ready") {
          await relaunchApp();
        }
      } finally {
        installInFlightGuard.current = false;
      }
    },
    []
  );
  const [checkingDeps, setCheckingDeps] = useState<Record<RuntimeDepName, boolean>>({
    git: false,
    entire: false,
    giteam: false
  });
  const [installingDep, setInstallingDep] = useState("");
  const [installingElapsed, setInstallingElapsed] = useState(0);
  const [runtimeJobId, setRuntimeJobId] = useState("");
  const [runtimeJob, setRuntimeJob] = useState<RuntimeActionJobStatus | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeRequirementsStatus>(() => loadCachedRuntimeStatus());
  const [runtimeInstallLog, setRuntimeInstallLog] = useState("");
  const [agentProviders, setAgentProviders] = useState<string[]>([]);
  const [agentConnectedProviders, setAgentConnectedProviders] = useState<string[]>([]);
  const [agentConfiguredProviders, setAgentConfiguredProviders] = useState<string[]>([]);
  const [agentProviderNames, setAgentProviderNames] = useState<Record<string, string>>({});
  const [agentProviderSourceById, setAgentProviderSourceById] = useState<Record<string, string>>({});
  const [agentModelsByProvider, setAgentModelsByProvider] = useState<Record<string, string[]>>({});
  const [agentModelInfoByRef, setAgentModelInfoByRef] = useState<Record<string, AgentModelInfo>>({});
  const [agentModelNamesByProvider, setAgentModelNamesByProvider] = useState<Record<string, Record<string, string>>>({});
  const [agentConfiguredModelsByProvider, setAgentConfiguredModelsByProvider] = useState<Record<string, string[]>>({});
  const [agentConfiguredModelNamesByProvider, setAgentConfiguredModelNamesByProvider] = useState<Record<string, Record<string, string>>>({});
  const [agentGlobalConfigProviderMap, setAgentGlobalConfigProviderMap] = useState<Record<string, AgentServerConfigProvider>>({});
  const [agentDisabledProviders, setAgentDisabledProviders] = useState<string[]>([]);
  const [agentCatalogLoading, setAgentCatalogLoading] = useState(false);
  const [agentModelProvider, setAgentModelProvider] = useState("");
  const [agentSelectedModel, setAgentSelectedModel] = useState("");
  const {
    savedModels: agentSavedModels,
    draftModel: agentDraftModel,
    rememberSavedModel: rememberAgentSavedModel,
    selectDraftModel: selectAgentDraftModel
  } = useAgentModelSelection(`${AGENT_MODEL_SELECTION_KEY}:global`);
  const [showAgentProviderPicker, setShowAgentProviderPicker] = useState(false);
  const [agentProviderPickerSearch, setAgentProviderPickerSearch] = useState("");
  const [agentProviderPickerProvider, setAgentProviderPickerProvider] = useState("");
  const [agentProviderPickerModelSearch, setAgentProviderPickerModelSearch] = useState("");
  const [showAgentCustomProvider, setShowAgentCustomProvider] = useState(false);
  const [agentConnectProviderId, setAgentConnectProviderId] = useState("");
  const [agentConnectProviderName, setAgentConnectProviderName] = useState("");
  const [agentConnectApiKey, setAgentConnectApiKey] = useState("");
  const [agentConnectBaseUrl, setAgentConnectBaseUrl] = useState("");
  const [agentConnectCustomName, setAgentConnectCustomName] = useState("");
  const [showAgentAuthDialogFor, setShowAgentAuthDialogFor] = useState("");
  const [agentProviderActionMenuFor, setAgentProviderActionMenuFor] = useState("");
  const [agentInlineAuthOpenFor, setAgentInlineAuthOpenFor] = useState("");
  const [agentConnectBusy, setAgentConnectBusy] = useState(false);
  const [agentDisconnectingProvider, setAgentDisconnectingProvider] = useState("");
  const [agentProviderAuthCache, setAgentProviderAuthCache] = useState<Record<string, AgentProviderAuthMethod[]>>({});
  const {
    hiddenModels: agentHiddenModels,
    enabledModels: agentEnabledModels,
    hideModel: hideAgentModel,
    enableModel: enableAgentModel,
    applyMobileModelVisibility: applyAgentModelVisibility
  } = useAgentModelVisibility({
    hidden: `${AGENT_MODEL_VIS_KEY}:global`,
    enabled: `${AGENT_MODEL_ENABLE_KEY}:global`
  });
  const [agentConfig, setAgentConfig] = useState<AgentModelConfig | null>(null);
  const [agentConfigBusy, setAgentConfigBusy] = useState(false);
  const [agentServiceSettings, setAgentServiceSettings] = useState<AgentServiceSettings>({
    port: 4098
  });
  const [agentServiceSettingsSavedPort, setAgentServiceSettingsSavedPort] = useState(4098);
  const [agentServiceSettingsBusy, setAgentServiceSettingsBusy] = useState(false);
  const [controlServerSettings, setControlServerSettings] = useState<ControlServerSettings>(DEFAULT_CONTROL_SERVER_SETTINGS);
  const [controlServerSettingsSaved, setControlServerSettingsSaved] = useState<ControlServerSettings>(DEFAULT_CONTROL_SERVER_SETTINGS);
  const [controlServerSettingsBusy, setControlServerSettingsBusy] = useState(false);
  const [controlPairCodeInfo, setControlPairCodeInfo] = useState<ControlPairCodeInfo | null>(null);
  const [controlAccessInfo, setControlAccessInfo] = useState<ControlAccessInfo | null>(null);
  const [controlPairQrUrl, setControlPairQrUrl] = useState("");
  const [controlSettingsLoaded, setControlSettingsLoaded] = useState(false);
  const controlSettingsDirty = controlServerSettingsChanged(controlServerSettings, controlServerSettingsSaved);
  const [mobileServiceStatus, setMobileServiceStatus] = useState<GiteamMobileServiceStatus | null>(null);
  const [mobileServiceStatusError, setMobileServiceStatusError] = useState("");

  const [agentProviderConfigBusy, setAgentProviderConfigBusy] = useState(false);
  const [agentPromptInput, setAgentPromptInput] = useState("");
  const [agentImageAttachments, setAgentImageAttachments] = useState<AgentAttachment[]>([]);
  const [agentGraphContextRefs, setAgentGraphContextRefs] = useState<GraphContextRef[]>([]);
  /** 面板级 `@`/图谱引用 chip（键与 agentPromptInputBySession 一致："" = 新建草稿；聚焦面板同步镜像到全局单例）。 */
  const [agentGraphContextRefsBySession, setAgentGraphContextRefsBySession] = useState<Record<string, GraphContextRef[]>>({});
  const [agentAttachmentMenuOpen, setAgentAttachmentMenuOpen] = useState(false);
  const [agentDefinitions, setAgentDefinitions] = useState<AgentDefinition[]>([]);
  const [agentDefinitionsLoading, setAgentDefinitionsLoading] = useState(false);
  const [agentDefinitionsError, setAgentDefinitionsError] = useState("");
  const [agentAgentSearch, setAgentAgentSearch] = useState("");
  const [agentDraftAgent, setAgentDraftAgent] = useState<ComposerAgentName>(() => normalizeComposerAgentName(loadLocalString(AGENT_COMPOSER_SELECTION_KEY, "build")));
  const [agentSessionAgent, setAgentSessionAgent] = useState<Record<string, string>>({});
  const [showAgentThinkingPicker, setShowAgentThinkingPicker] = useState(false);
  const [agentDraftThinkingLevel, setAgentDraftThinkingLevel] = useState<AgentThinkingLevel>(() => normalizeThinkingLevel(loadLocalString(AGENT_THINKING_SELECTION_KEY, "off")));
  const [agentSessionThinkingLevel, setAgentSessionThinkingLevel] = useState<Record<string, AgentThinkingLevel>>({});
  const [agentPermissionPreset, setAgentPermissionPreset] = useState<AgentPermissionPreset>(() =>
    loadPermissionPreset(AGENT_PERMISSION_PRESET_KEY, AGENT_AUTO_ACCEPT_PERMISSIONS_KEY, "default")
  );
  const agentAutoAcceptPermissions = autoAcceptFromPermissionPreset(agentPermissionPreset);
  const setAgentAutoAcceptPermissions = (enabled: boolean) => {
    setAgentPermissionPreset(permissionPresetFromAutoAccept(enabled));
  };
  const [agentPermissionLoading, setAgentPermissionLoading] = useState(false);
  const [showAgentModulePanel, setShowAgentModulePanel] = useState(false);
  const [agentModuleTab, setAgentModuleTab] = useState<AgentModuleTab>("permissions");
  const agentSkillsVisible = mainMode === "plugins" || (showAgentModulePanel && agentModuleTab === "skills");
  const [skillsmpApiKey, setSkillsmpApiKey] = useState(() => loadLocalString(SKILLSMP_API_KEY_STORAGE_KEY, ""));
  const [skillsmpApiKeyDraft, setSkillsmpApiKeyDraft] = useState(() => loadLocalString(SKILLSMP_API_KEY_STORAGE_KEY, ""));
  const [showSkillsmpSettings, setShowSkillsmpSettings] = useState(false);

  useEffect(() => {
    savePermissionPreset(AGENT_PERMISSION_PRESET_KEY, agentPermissionPreset);
    saveLocalBool(AGENT_AUTO_ACCEPT_PERMISSIONS_KEY, agentAutoAcceptPermissions);
    setGeneralSettings((prev) => {
      if (
        prev.autoAcceptPermissions === agentAutoAcceptPermissions
        && prev.permissionPreset === agentPermissionPreset
      ) {
        return prev;
      }
      const next = {
        ...prev,
        autoAcceptPermissions: agentAutoAcceptPermissions,
        permissionPreset: agentPermissionPreset,
        autoOpenChildSessionPane: prev.autoOpenChildSessionPane !== false
      };
      saveGeneralSettings(GENERAL_SETTINGS_KEY, AGENT_AUTO_ACCEPT_PERMISSIONS_KEY, next);
      return next;
    });
  }, [agentAutoAcceptPermissions, agentPermissionPreset]);

  useEffect(() => {
    const lang = generalSettings.language === "system" ? navigator.language || "zh-CN" : generalSettings.language;
    document.documentElement.lang = lang;
  }, [generalSettings.language]);

  // 子任务页签自动弹出开关：事件回调运行期间也能读到最新值。
  useEffect(() => {
    autoOpenChildSessionPaneRef.current = generalSettings.autoOpenChildSessionPane !== false;
  }, [generalSettings.autoOpenChildSessionPane]);
  const agentSkillsRepoPathRef = useRef("");
  const [agentSlashCommands, setAgentSlashCommands] = useState<AgentSlashCommand[]>([]);
  const [agentSlashOpen, setAgentSlashOpen] = useState(false);
  const [agentSlashActiveIndex, setAgentSlashActiveIndex] = useState(0);
  const [agentAutoFollowLatest, setAgentAutoFollowLatest] = useState(true);
  const [agentShowJumpLatest, setAgentShowJumpLatest] = useState(false);
  const [agentStickResetSignal, setAgentStickResetSignal] = useState(0);
  // ── 同屏多会话面板 ─────────────────────────────────────────────────────────
  // agentPanelColumns：打开的会话面板，两层列布局（横排列数组 × 列内纵向面板栈，
  // VS Code 编辑器组同款），支持 1×N / 2×2 / 1+3 等排布。"" 表示「新会话」草稿面板（全局最多一个）。
  // 不变式：activeAgentSessionId 恒等于「聚焦面板」的会话（聚焦面板 = 包含 active 的那个）；
  // focusedAgentPanelIndexRef 是列优先扁平 index；侧栏/新建/恢复等一切 active 变更入口
  // 统一回写面板。滚动/跳最新/钉底信号保留原单例（聚焦面板语义，onboarding 面也复用），
  // 另维护按会话键控的镜像供非聚焦面板各自消费。
  const [agentPanelColumns, setAgentPanelColumns] = useState<string[][]>([[""]]);
  // 拖拽停靠反馈：单例指示框 DOM 直写（pragmatic-drag-and-drop 同款哲学——拖动是高频事件，
  // 里面零 React 渲染、零 layout 读；rect 在拖拽开始时快照，move 只做纯数学）。
  const agentPanelDropHintRef = useRef<HTMLDivElement | null>(null);
  const agentPanelDragRef = useRef<{
    sid: string;
    started: boolean;
    startX: number;
    startY: number;
    rects: Array<{ slot: AgentPanelSlot; rect: DOMRect }>;
    srcSlot: AgentPanelSlot | null;
    lastHit: { slot: AgentPanelSlot; zone: AgentDockZone } | null;
    ghost: HTMLDivElement | null;
    escapeHandler: ((event: KeyboardEvent) => void) | null;
  } | null>(null);
  const agentPanelDragSuppressClickRef = useRef(false);
  const focusedAgentPanelIndexRef = useRef(0);
  // 每面板草稿/附件/滚动意图（键 = 会话 id；草稿面板键 = ""）。
  const [agentPromptInputBySession, setAgentPromptInputBySession] = useState<Record<string, string>>({});
  const [agentImageAttachmentsBySession, setAgentImageAttachmentsBySession] = useState<Record<string, AgentAttachment[]>>({});
  const [agentAutoFollowLatestBySession, setAgentAutoFollowLatestBySession] = useState<Record<string, boolean>>({});
  const [agentShowJumpLatestBySession, setAgentShowJumpLatestBySession] = useState<Record<string, boolean>>({});
  const [agentStickResetSignalBySession, setAgentStickResetSignalBySession] = useState<Record<string, number>>({});
  const agentPromptSubmitLockBySessionRef = useRef<Record<string, boolean>>({});
  const [agentSessionFetchLimit, setAgentSessionFetchLimit] = useState(AGENT_SESSION_PAGE_SIZE);
  const [draftAgentSession, setDraftAgentSession] = useState(false);
  const [agentRunBusyBySession, setAgentRunBusyBySession] = useState<Record<string, boolean>>({});
  useDesktopPet(agentRunBusyBySession);
  const [agentStreamingAssistantIdBySession, setAgentStreamingAssistantIdBySession] = useState<Record<string, string>>({});
  const [agentSessions, setAgentSessions] = useState<AgentChatSession[]>([]);
  const [sidebarAgentSessionsByRepo, setSidebarAgentSessionsByRepo] = useState<Record<string, AgentChatSession[]>>({});
  /**
   * 侧栏「系统」分组：不属于任何已注册项目的根会话（系统检查 / 首页策展等
   * 系统 agent 会话，repo 在 giteam 数据目录）+ 认识会话（onboarding 初始会话）。
   * 平铺展示，与项目分组并列；不参与工作区绑定。
   */
  const [sidebarSystemSessions, setSidebarSystemSessions] = useState<AgentChatSession[]>([]);
  const sidebarSystemSessionsRequestSeqRef = useRef(0);
  /** 系统数据目录（~/.giteam）：系统会话 = repoPath 在此目录之下。空 = 未就绪不判定。 */
  const systemDataDirRef = useRef("");
  /** 资料库根（首次「交给 Agent」投递时缓存）：库根会话也归侧栏系统分组，不注册为项目。 */
  const libraryRootRef = useRef("");
  /**
   * 子会话轻量阅读页签（右栏 childSession tab）。
   * 打开时主会话状态（列表/选中/流式）完全不动；同一时间只显示一个子会话。
   */
  /** 子会话思考流式进行中：reasoning.delta 已入 buffer 且未 flush；驱动面板段卡思考动效。 */
  const [agentChildSessionReasoningStreaming, setAgentChildSessionReasoningStreaming] = useState(false);
  const [agentChildSessionPanel, setAgentChildSessionPanel] = useState<{
    sessionId: string;
    title: string;
    messages: AgentChatMessage[];
    detailsById: Record<string, AgentDetailedMessage>;
    livePartsByMessageId: Record<string, AgentDetailedPart[]>;
    /** 运行中种子提问：pi run 结束才落 user 消息，打开时先由父 task prompt 兜底展示。 */
    seedUserPrompt?: string;
    loaded: boolean;
    loading: boolean;
    error: string;
  } | null>(null);
  // 已提交面板状态的同步镜像（agentSessionsRef 同款）：stream flush 定时器据此在
  // 事件期消费 buffer 并触发 reasoning 置位——updater 必须纯函数，副作用写在
  // updater 里会被并发渲染重试放大成 render-phase setState（Maximum update depth）。
  const agentChildSessionPanelRef = useRef<NonNullable<typeof agentChildSessionPanel> | null>(null);
  useEffect(() => {
    agentChildSessionPanelRef.current = agentChildSessionPanel;
  }, [agentChildSessionPanel]);
  const [sidebarAgentSessionFetchLimitByRepo, setSidebarAgentSessionFetchLimitByRepo] = useState<Record<string, number>>({});
  const [sidebarAgentSessionLoadingByRepo, setSidebarAgentSessionLoadingByRepo] = useState<Record<string, boolean>>({});
  const [sidebarAgentSessionPagingByRepo, setSidebarAgentSessionPagingByRepo] = useState<Record<string, boolean>>({});
  const [sidebarAgentSessionHasMoreByRepo, setSidebarAgentSessionHasMoreByRepo] = useState<Record<string, boolean>>({});
  // 会话选择的单一意图入口（selectAgentSession）所用类型。reason 仅用于对账日志，不驱动分支副作用。
  type AgentSelectionReason =
    | "click" | "new" | "restore" | "bootstrap" | "bootstrap-empty" | "neighbor"
    | "delete-empty" | "child" | "draft-clear" | "unbind" | "rollback";
  type AgentSelectionIntent = {
    seq: number;
    sessionId: string;
    reason: AgentSelectionReason;
    at: number;
    /** "panel" = 点击面板切换聚焦：不抢输入框焦点（读/选中文本不被打断）。 */
    source?: "panel";
  };
  const [activeAgentSessionId, setActiveAgentSessionId] = useState("");
  // 后台数据通道（refresh/被动同步/对齐 effect）无权改写 active；当它发现 active 对应会话不在列表时，
  // 仅置此标记提示用户，绝不替用户切换。仅 selectAgentSession 会清除此标记。
  const [agentActiveSessionStale, setAgentActiveSessionStale] = useState(false);
  const [workspaceAgentBindings, setWorkspaceAgentBindings] = useState<Record<string, WorkspaceAgentBinding>>(() => readWorkspaceAgentBindings());
  const [branchParentMap, setBranchParentMap] = useState<Record<string, string>>(() => readBranchParentMap());
  const [worktreeParentMap, setWorktreeParentMap] = useState<Record<string, string>>(() => readWorktreeParentMap());
  const [showAgentSessionRail, setShowAgentSessionRail] = useState(true);
  const [showAgentDebugLog, setShowAgentDebugLog] = useState(false);
  const [agentDebugLogs, setAgentDebugLogs] = useState<string[]>([]);
  const [agentServerMessageIdByLocalId, setAgentServerMessageIdByLocalId] = useState<Record<string, string>>({});
  const agentServerMessageIdByLocalIdRef = useRef<Record<string, string>>({});
  /** 当前未完成 remap 的用户回合：本地 user 身份唯一来源，禁止 completed 再 append。 */
  const agentOpenUserTurnBySessionRef = useRef<Record<string, OpenUserTurn | null>>({});
  const [agentLivePartsByServerMessageId, setAgentLivePartsByServerMessageId] = useState<Record<string, AgentDetailedPart[]>>({});
  const agentLivePartsByServerMessageIdRef = useRef<Record<string, AgentDetailedPart[]>>({});
  const agentDetailsByMessageIdRef = useRef<Record<string, AgentDetailedMessage | null>>({});
  /** 远程 run：当前挂工具的 assistant 服务端 id（tool.* 事件自身不带 messageId）。 */
  const remoteAgentServerAssistantIdBySessionRef = useRef<Record<string, string>>({});
  /** 远程 run：已 message.completed 的 assistant id，禁止再被下一条 message.started 改写。 */
  const remoteFrozenAssistantIdsBySessionRef = useRef<Record<string, Set<string>>>({});
  /** 远程流式 updatedAt 心跳节流：流式 delta 每批落地都写 updatedAt 会无条件换行
   * 对象引用（agentSessions 数组随之换）→ App 全量 commit（Profiler 实测 660ms/次，
   * 2026-12-14「列表卡几秒无法点击」直接机制）。updatedAt 只驱动侧栏排序/时间显示，
   * 1s 心跳足够；内容变化本身仍逐 delta 落地（渲染价值保留）。 */
  const remoteLiveUpdatedAtHeartbeatAtRef = useRef<Record<string, number>>({});
  const [agentDetailsLoadingByMessageId, setAgentDetailsLoadingByMessageId] = useState<Record<string, boolean>>({});
  const [agentDetailsErrorByMessageId, setAgentDetailsErrorByMessageId] = useState<Record<string, string>>({});
  const [agentDetailsByMessageId, setAgentDetailsByMessageId] = useState<Record<string, AgentDetailedMessage | null>>({});
  const [agentViewportTodos, setAgentViewportTodos] = useState<AgentTodoItem[]>([]);
  // onboarding 收尾判定用 todo 镜像（finalize 闭包里读 ref，避免读到旧 state）。
  const onboardingTodosRef = useRef<AgentTodoItem[]>([]);
  const [agentQuestionLoading, setAgentQuestionLoading] = useState(false);
  const [agentDismissedQuestionsBySession, setAgentDismissedQuestionsBySession] = useState<Record<string, string[]>>({});
  // PR6：审批/提问交互的单一真相源（事件驱动 + listInteractions 兜底）。
  const [agentInteractions, setAgentInteractions] = useState<AgentInteraction[]>([]);
  const agentThreadRef = useRef<HTMLDivElement | null>(null);
  // 会话搜索面板：open/范围/定位请求。定位用两段式——pendingScrollMessageId 触发消息流滚动，
  // pendingScrollTarget 在跨会话切换时等待目标会话加载完成后再下发给消息流。
  const [searchPanelOpen, setSearchPanelOpen] = useState(false);
  const [searchScope, setSearchScope] = useState<SearchScope>("current-session");
  const [pendingScrollMessageId, setPendingScrollMessageId] = useState("");
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ sessionId: string; messageId: string } | null>(null);
  /** 搜索定位进行中（含跨会话加载等待）。任何滚 LAST / 追底路径都应避开，直到定位结束或用户显式「跳到最新」。 */
  const locateInFlightRef = useRef(false);
  /** 每次点击搜索结果递增，驱动消息列表 remount（initialTopMostItemIndex 仅 mount 生效）。 */
  const [locateNonce, setLocateNonce] = useState(0);
  // 定位关键词：定位时写入，随消息选中态（AgentMessageStream 内 highlightMessageId）生效/失效——
  // 切会话时 highlightMessageId 被清、highlight 变 false 即停止高亮，故无需在此随会话切换清除，
  // 否则会把「跨会话定位」带过去的关键词一起清掉。
  const [highlightKeyword, setHighlightKeyword] = useState("");
  const agentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const handleCiteGraphNode = useCallback((ref: GraphContextRef) => {
    setNavView("home");
    setMainMode("agent");
    const sid = activeAgentSessionIdRef.current.trim();
    setAgentGraphContextRefsBySession((prev) => {
      const current = prev[sid] ?? EMPTY_GRAPH_CONTEXT_REFS;
      if (current.some((item) => item.nodeId === ref.nodeId)) return prev;
      const next = { ...prev, [sid]: [...current, ref] };
      setAgentGraphContextRefs(next[sid]);
      return next;
    });
    requestAnimationFrame(() => agentInputRef.current?.focus({ preventScroll: true }));
  }, []);
  const agentInputComposingRef = useRef(false);
  const agentImageInputRef = useRef<HTMLInputElement | null>(null);
  const agentViewportTodosSigRef = useRef("");
  const commitMessageInputRef = useRef<HTMLTextAreaElement | null>(null);
  const worktreePatchStreamSeqRef = useRef(0);
  const worktreePatchStreamKeyRef = useRef("");
  const worktreePatchByPathRef = useRef<Record<string, string>>({});
  const sidebarAgentSessionsByRepoRef = useRef<Record<string, AgentChatSession[]>>({});
  const reposRef = useRef<RepositoryEntry[]>([]);
  const sidebarAgentSessionFetchLimitByRepoRef = useRef<Record<string, number>>({});
  const sidebarAgentSessionLoadedByRepoRef = useRef<Record<string, boolean>>({});
  const archivedAgentSessionIdsByRepoRef = useRef<Record<string, Set<string>>>({});
  const agentRightPaneRef = useRef<HTMLDivElement | null>(null);
  const topologyViewportRef = useRef<HTMLDivElement | null>(null);
  const topologyDragStateRef = useRef<null | { x: number; y: number; left: number; top: number }>(null);
  /** 加载更早历史：在途会话集合（多面板各自加载互不阻塞）。 */
  const agentLoadingOlderRef = useRef<Set<string>>(new Set());
  const agentSessionsRepoIdRef = useRef("");
  const agentMessageCache = useAgentMessageCache();
  const agentPassiveSyncSeqRef = useRef(0);
  const pendingSidebarSessionSelectionRef = useRef<{ repoId: string; sessionId: string } | null>(null);
  // 会话消息 fetch 锁(纯命令式):同会话单飞 + 重入去重 + 完成防抖,一处判定。
  // UI「加载中」由数据派生(未 loaded/切换意图),不经过 gate——UI 门/看门狗/
  // state 镜像层层防御已按「做减法」裁决删除(2026-12-14)。
  const agentLoadGateRef = useRef<AgentSessionLoadGate | null>(null);
  if (!agentLoadGateRef.current) agentLoadGateRef.current = new AgentSessionLoadGate();
  const agentLoadGate = agentLoadGateRef.current;
  /** 回合级 git 变更文件（bash 间接写入也覆盖），按会话暂存，完成时展示在消息末尾。 */
  /** run manifest 结果按「轮次序号」持久关联：每轮的完整快照 diff 不随新一轮覆盖——
   * 该轮发送时的基线快照 → 该轮结束时的快照，历史轮也能展示全文件对比。 */
  const [turnManifestBySession, setTurnManifestBySession] = useState<
    Record<string, Record<number, TurnManifestEntry>>
  >({});
  const runManifestMetaRef = useRef<Record<string, { token: string; seq: number }>>({});
  /** 回合 manifest 令牌：发送时写入，结束时用于定位基线清单。 */
  const runManifestTokenRef = useRef<Record<string, string>>({});
  /** office 实时预览：toolCallId → 已打开路径与最后聚焦的表/选区/变更集（completed 回落用）。 */
  const agentOfficePreviewCallsRef = useRef<
    Map<string, { path: string; sheet?: string; range?: string; changes?: NonNullable<GitWorktreeFileContent["office"]>["changes"] }>
  >(new Map());
  // 用户选中会话的意图 token：seq 单调递增，供后台数据通道异步对账（只读，不由此修改 active）。
  const agentSelectionIntentRef = useRef<AgentSelectionIntent | null>(null);
  // agentSessions 列表镜像，供 refresh 锚定排序与 bootstrap 首选读取，避免闭包读到旧列表。
  const agentSessionsRef = useRef<AgentChatSession[]>([]);
  const activeAgentSessionIdRef = useRef("");
  /** 多面板镜像：事件回调/快捷键里同步读面板布局，不等 state 提交。 */
  const agentPanelColumnsRef = useRef<string[][]>([[""]]);
  /** 会话消息 load 并发与重入去重已收敛进 agentLoadGate（beginFetch 幂等），原
   * in-flight Set 废弃——三层去重（并发/重入/force）必须在同一处判定，分散即漏洞。 */
  /** 窗口标识：多窗口下各 WebView 独立 JS runtime 却共享 ui-debug.log，无 tag 时
   * 日志无法区分「哪个窗口的 load 落地打空」（2026-12-14 排查「落地无效」用）。 */
  const agentWindowTagRef = useRef("");
  if (!agentWindowTagRef.current) agentWindowTagRef.current = Math.random().toString(36).slice(2, 8);
  /** 面板会话所属仓库路径解析：sidebarAgentSessionsByRepo 以仓库路径为键。 */
  function resolveSessionRepoPath(sid: string): string {
    const trimmed = sid.trim();
    if (!trimmed) return "";
    for (const [repoPathKey, sessions] of Object.entries(sidebarAgentSessionsByRepoRef.current)) {
      if (sessions.some((s) => s.id === trimmed)) return repoPathKey;
    }
    return "";
  }
  /** 子会话 id 守门表：subagent.started 登记后，远程事件乐观建壳路径直接跳过这些 id。 */
  const subagentSessionIdsRef = useRef<Set<string>>(new Set());
  // 子会话纸张抽屉实时流缓冲：与主会话流式批处理同一节拍（24ms 合帧）后一次性写入面板。
  const childPanelStreamBuffer = useRef<Map<string, {
    reasoningDelta: string;
    reasoningSnapshot: string;
    textDelta: string;
    textSnapshot: string;
  }>>(new Map());
  const childPanelStreamTimer = useRef<number | null>(null);
  const childPanelToolsFlushTimer = useRef<number | null>(null);
  const CHILD_PANEL_STREAM_BATCH_MS = 24;
  const CHILD_PANEL_TOOLS_BATCH_MS = 24;
  const childPanelReasoningMidRef = useRef<Map<string, string>>(new Map());
  const childPanelTextMidRef = useRef<Map<string, string>>(new Map());
  // 子面板工具事件缓冲：key=sessionId，内层 key=toolCallId（合并 delta/started/completed）。
  const childPanelToolBuffer = useRef<Map<string, Map<string, {
    messageId: string;
    part: AgentDetailedPart;
    inputRaw: string;
  }>>>(new Map());
  const draftAgentSessionRef = useRef(false);
  const sidebarAgentSessionRequestSeqRef = useRef<Record<string, number>>({});
  const agentRunIdBySessionRef = useRef<Record<string, string>>({});
  /** 同步 busy：连发/排队判定不能等 React state，否则第二条会再开一套 prompt。 */
  const agentRunBusyBySessionRef = useRef<Record<string, boolean>>({});
  /** 本会话待 remap 的乐观 user id 队列（FIFO）；message.completed(user) 按队列消费，禁止同文匹配。 */
  const agentPendingLocalUserIdsBySessionRef = useRef<Record<string, string[]>>({});
  /** 待发送跟进：busy 时只进输入框上方预览，当前 prompt 结束后再开新 turn。不交给 core steer/follow_up。 */
  const agentQueuedFollowUpsBySessionRef = useRef<Record<string, AgentQueuedFollowUp[]>>({});
  const [agentQueuedFollowUpsBySession, setAgentQueuedFollowUpsBySession] = useState<
    Record<string, AgentQueuedFollowUp[]>
  >({});
  /** 远程路径已落地的 user 服务端 id；防止重复 completed 再吃 pending。 */
  const agentCompletedRemoteUserIdsBySessionRef = useRef<Record<string, Set<string>>>({});
  /** 防止 Enter/点击在 await 清空输入前触发两次 runAgentPrompt，同文会叠出多余气泡。 */
  const agentPromptSubmitLockRef = useRef(false);
  /**
   * Send-Now / 插队意图：打断当前回合后必须发出的正文。
   * 寿命：点击箭头 → 乐观 user 写入 transcript（或用户取消）。
   * 不可在 finalize 开头删除——abort 会连发 run.failed + session.status=aborted，
   * 第二个事件走全局 giteam://agent-event 时若意图已卸，会把队头清掉导致消息蒸发。
   */
  const agentSendNowIntentBySessionRef = useRef<Record<string, string>>({});
  const controlMobilePollTokenRef = useRef(0);
  const [agentProviderConfig, setAgentProviderConfig] = useState<AgentProviderConfig>({
    provider: "",
    npm: "",
    name: "",
    baseUrl: "",
    apiKey: "",
    headers: {},
    endpoint: "",
    region: "",
    profile: "",
    project: "",
    location: "",
    resourceName: "",
    enterpriseUrl: "",
    timeout: "",
    chunkTimeout: ""
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("Ready");
  const previousSessionBusyRef = useRef(false);
  const previousPermissionCountRef = useRef(0);

  function replaceQueuedFollowUps(sessionId: string, rows: AgentQueuedFollowUp[]) {
    const sid = sessionId.trim();
    if (!sid) return;
    const next = { ...agentQueuedFollowUpsBySessionRef.current, [sid]: rows };
    agentQueuedFollowUpsBySessionRef.current = next;
    setAgentQueuedFollowUpsBySession((prev) => ({ ...prev, [sid]: rows }));
  }

  function enqueueFollowUp(sessionId: string, content: string) {
    const sid = sessionId.trim();
    const text = content.trim();
    if (!sid || !text) return;
    const current = agentQueuedFollowUpsBySessionRef.current[sid] || [];
    replaceQueuedFollowUps(
      sid,
      appendQueuedFollowUp(current, text, () => "queue-" + makeId())
    );
  }

  function removeQueuedFollowUp(sessionId: string, followUpId: string) {
    const sid = sessionId.trim();
    const id = followUpId.trim();
    if (!sid || !id) return;
    const current = agentQueuedFollowUpsBySessionRef.current[sid] || [];
    if (current.length === 0) return;
    replaceQueuedFollowUps(sid, removeQueuedFollowUpById(current, id));
  }

  function peekQueuedFollowUps(sessionId: string): AgentQueuedFollowUp[] {
    const sid = sessionId.trim();
    if (!sid) return [];
    return agentQueuedFollowUpsBySessionRef.current[sid] || [];
  }

  function peekSendNowIntent(sessionId: string): string {
    return String(agentSendNowIntentBySessionRef.current[sessionId.trim()] || "").trim();
  }

  function setSendNowIntent(sessionId: string, content: string) {
    const sid = sessionId.trim();
    const text = content.trim();
    if (!sid || !text) return;
    agentSendNowIntentBySessionRef.current[sid] = text;
  }

  function clearSendNowIntent(sessionId: string) {
    const sid = sessionId.trim();
    if (!sid) return;
    delete agentSendNowIntentBySessionRef.current[sid];
  }

  /** 用户主动停止（abort）判定：停止只中止当前回合，不得清掉待发送队列。 */
  function isAgentAbortFailure(failure?: string): boolean {
    const text = String(failure || "").trim();
    if (!text) return false;
    return text === "已暂停" || /abort|aborted|中止|暂停|已停止/i.test(text);
  }

  /**
   * 冲刷下一条：插队意图优先于普通队头。
   * 意图路径不依赖队列重建，避免双终态窗口把队头抹掉。
   */
  function scheduleNextQueuedFollowUp(sessionId: string, delayMs = 0) {
    const sid = sessionId.trim();
    if (!sid) return;
    window.setTimeout(() => {
      if (agentRunBusyBySessionRef.current[sid] || String(agentRunIdBySessionRef.current[sid] || "").trim()) {
        scheduleNextQueuedFollowUp(sid, 48);
        return;
      }
      const sendNow = peekSendNowIntent(sid);
      if (sendNow) {
        // 多面板：冲刷必须锚定队列归属会话——它可能不是当前聚焦面板。
        void runAgentPrompt({ promptOverride: sendNow, fromQueue: true, fromSendNow: true, sessionOverride: sid });
        return;
      }
      const next = peekQueuedFollowUps(sid)[0];
      if (!next) return;
      void runAgentPrompt({ promptOverride: next.content, fromQueue: true, sessionOverride: sid });
    }, delayMs);
  }

  /** 多面板：草稿/附件按会话键控镜像的 ref（发送路径在回调里同步读，不等 state 提交）。 */
  const agentPromptInputBySessionRef = useRef<Record<string, string>>({});
  const agentImageAttachmentsBySessionRef = useRef<Record<string, AgentAttachment[]>>({});
  /** 最后输入草稿的面板会话（单例镜像归属；slash 建议只在该面板显示）。 */
  const slashOwnerSessionRef = useRef("");
  useEffect(() => {
    agentPromptInputBySessionRef.current = agentPromptInputBySession;
  }, [agentPromptInputBySession]);
  useEffect(() => {
    agentImageAttachmentsBySessionRef.current = agentImageAttachmentsBySession;
  }, [agentImageAttachmentsBySession]);

  /** 钉底信号按会话键控递增；聚焦面板同时递增旧单例（onboarding 面与旧消费点不动）。 */
  function bumpAgentStickResetSignal(sid: string) {
    const key = sid.trim();
    setAgentStickResetSignalBySession((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
    if (!key || key === activeAgentSessionIdRef.current.trim()) {
      setAgentStickResetSignal((value) => value + 1);
    }
  }

  function setAgentDraftText(text: string, options?: { focus?: boolean; sessionId?: string }) {    captureAgentPromptHistoryDraft(text);
    const sid = (options?.sessionId ?? activeAgentSessionIdRef.current).trim();
    // 键控镜像恒写（每面板草稿真相）；单例镜像跟随「最后输入的面板」——slash 建议、
    // 快捷键等全局消费点只认它，由 slashOwnerRef 标注归属面板。
    setAgentPromptInputBySession((prev) => (prev[sid] === text ? prev : { ...prev, [sid]: text }));
    slashOwnerSessionRef.current = sid;
    setAgentPromptInput(text);
    const isSlash = /^\/\S*$/.test(text);
    setAgentSlashOpen(isSlash);
    if (isSlash) setAgentSlashActiveIndex(0);
    if (options?.focus) requestAnimationFrame(() => agentInputRef.current?.focus({ preventScroll: true }));
  }

  function focusAgentComposer() {
    // 会话切换/布局切换后 textarea 可能尚未挂稳；等 React 提交后再抢输入态。
    const tryFocus = () => agentInputRef.current?.focus({ preventScroll: true });
    queueMicrotask(() => {
      requestAnimationFrame(tryFocus);
    });
  }

  function appendAgentAttachments(next: AgentAttachment[], sessionIdArg?: string) {
    if (next.length === 0) return;
    const sid = (sessionIdArg ?? activeAgentSessionIdRef.current).trim();
    const isFocused = sid === activeAgentSessionIdRef.current.trim();
    // 多面板：附件落发起面板的键控槽位；聚焦面板再同步单例镜像（旧消费点不变）。
    setAgentImageAttachmentsBySession((prev) => {
      const merged = mergeUniqueAttachments(prev[sid] || [], next);
      return { ...prev, [sid]: merged };
    });
    if (isFocused) {
      setAgentImageAttachments((prev) => mergeUniqueAttachments(prev, next));
    }
    // 粘贴/拖入附件后布局可能切换，异步读盘也会让焦点丢失；等 React 提交后再抢回输入态。
    if (isFocused) focusAgentComposer();
  }

  async function readTransferAttachments(transfer: DataTransfer | null | undefined): Promise<AgentAttachment[]> {
    const clipboardPaths = extractClipboardFilePaths(transfer);
    if (clipboardPaths.length > 0) {
      return attachmentsFromLocalPaths(clipboardPaths);
    }
    const desktopClipboardPaths = await readDesktopClipboardFilePaths();
    if (desktopClipboardPaths.length > 0) {
      return attachmentsFromLocalPaths(desktopClipboardPaths);
    }
    const files = extractTransferFiles(transfer);
    if (files.length > 0) {
      const attachments = await Promise.all(files.map((file) => readFileAsAttachment(file)));
      return attachments.filter(Boolean) as AgentAttachment[];
    }
    return [];
  }

  async function readAgentClipboardAttachments(transfer?: DataTransfer | null): Promise<AgentAttachment[]> {
    let attachments = transfer && hasClipboardFileReference(transfer) ? await readTransferAttachments(transfer) : [];
    if (attachments.length === 0) {
      attachments = await readBrowserClipboardAttachments();
    }
    if (attachments.length === 0) {
      attachments = await readDesktopClipboardImageAttachment();
    }
    if (attachments.length === 0) {
      const desktopClipboardPaths = await readDesktopClipboardFilePaths();
      attachments = attachmentsFromLocalPaths(desktopClipboardPaths);
    }
    return attachments;
  }

  async function openAgentAttachmentPicker(sessionIdArg?: string) {
    const sid = (sessionIdArg ?? activeAgentSessionIdRef.current).trim();
    setAgentAttachmentMenuOpen(false);
    if (IS_TAURI) {
      const attachments = await pickDesktopAttachments();
      appendAgentAttachments(attachments, sid);
      return;
    }
    getAgentImageInputRef(sid).current?.click();
  }
  const previousErrorRef = useRef("");

  const {
    terminalTabs,
    setTerminalTabs,
    activeTerminalTabId,
    setActiveTerminalTabId,
    terminalSidebarVisible,
    setTerminalSidebarVisible,
    terminalTabCounterRef,
    terminalSeqRef
  } = useTerminalTabs();
  const terminalRepoResetReadyRef = useRef(false);
  const agentModelConfigLoadedRef = useRef(false);
  const agentConfiguredModelsLoadedRef = useRef(false);
  const agentProviderCatalogLoadedRef = useRef(false);
  const agentCatalogLoadInFlightRef = useRef(false);
  const agentCatalogRefreshInFlightRef = useRef(false);
  const agentBootstrapTokenRef = useRef(0);
  const agentBootstrapDoneForRepoRef = useRef("");
  const agentBootstrapInFlightRef = useRef(false);
  const builtinAgentSlashCommands = useMemo<AgentSlashCommand[]>(() => [
    { id: "builtin-new", trigger: "new", title: "New session", description: "开始一个新会话", source: "builtin" },
    { id: "builtin-compact", trigger: "compact", title: "Compact", description: "压缩当前会话上下文", source: "builtin" },
    { id: "builtin-model", trigger: "model", title: "Model", description: "切换当前模型", source: "builtin" },
    { id: "builtin-agent", trigger: "agent", title: "Agent", description: "规划请让助手使用 task(plan)", source: "builtin" },
    { id: "builtin-open", trigger: "open", title: "Open", description: "搜索文件、命令和会话", source: "builtin" },
    { id: "builtin-terminal", trigger: "terminal", title: "Terminal", description: "打开或聚焦终端", source: "builtin" },
    { id: "builtin-workspace", trigger: "workspace", title: "Workspace", description: "在侧边栏启用或禁用多个工作区", source: "builtin" },
    { id: "builtin-init", trigger: "init", title: "Init", description: "create/update AGENTS.md", source: "builtin" },
    { id: "builtin-review", trigger: "review", title: "Review", description: "review changes [commit|branch|pr]", source: "builtin" }
  ], []);

  const agentSlashQuery = useMemo(() => {
    const match = agentPromptInput.match(/^\/(\S*)$/);
    return match ? match[1].toLowerCase() : "";
  }, [agentPromptInput]);

  const agentSlashSuggestions = useMemo(() => {
    if (!agentSlashOpen) return [];
    return filterAgentSlashSuggestions(agentSlashQuery, builtinAgentSlashCommands, agentSlashCommands);
  }, [builtinAgentSlashCommands, agentSlashCommands, agentSlashOpen, agentSlashQuery]);

  useEffect(() => {
    if (!IS_TAURI) return;
    // Overlay / 三色按钮只属 macOS；Windows 上勿调 setTitleBarStyle。
    const isMac =
      typeof navigator !== "undefined" && /Mac|Darwin/i.test(navigator.platform || navigator.userAgent);
    if (!isMac) return;
    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow() as unknown as { setTitleBarStyle?: (style: string) => Promise<void> | void };
        if (typeof win.setTitleBarStyle === "function") {
          await win.setTitleBarStyle("Overlay");
        }
        // Overlay 重置会打乱三色按钮；正式包挂载更晚，必须在 style 落定后再钉一次。
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("reposition_macos_traffic_lights");
        } catch {
          /* noop on older builds */
        }
      })
      .catch(() => {
        /* noop */
      });
  }, []);

  // 关闭按钮行为：tray=最小化到系统托盘（默认，后台运行）；quit=直接退出；ask=每次询问。
  // 托盘图标与菜单恢复窗口（见 main.rs build_tray）；首次最小化时发一条提示告知后台运行。
  useEffect(() => {
    if (!IS_TAURI) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
      if (disposed) return;
      const win = getCurrentWindow();
      win.onCloseRequested(async (event) => {
        event.preventDefault();
        const behavior = generalSettings.closeBehavior ?? "tray";
        if (behavior === "quit") {
          await win.destroy();
          return;
        }
        if (behavior === "ask") {
          // 每次询问：webview 原生 confirm。确定=最小化到托盘，取消=退出应用。
          const minimize = window.confirm("最小化到系统托盘后台运行？\n（取消则退出应用；可在设置中固定行为）");
          if (minimize) {
            await win.hide();
          } else {
            await win.destroy();
          }
          return;
        }
        await win.hide();
        if (!window.localStorage.getItem("giteam:closeHintShown")) {
          window.localStorage.setItem("giteam:closeHintShown", "1");
          void showSettingsNotification("Giteam", "已最小化到系统托盘，点击托盘图标恢复窗口");
        }
      }).then((fn) => {
        unlisten = fn;
      });
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [generalSettings.closeBehavior]);

  const repoPath = selectedRepo?.path ?? "";
  const gitPanePath = gitPaneRepo?.path ?? repoPath;
  const repoPathRef = useRef(repoPath);
  const gitPanePathRef = useRef(gitPanePath);
  const selectedWorktreeFileRef = useRef(selectedWorktreeFile);
  const rightPaneTabRef = useRef(rightPaneTab);
  const gitAutoRefreshBlockedRef = useRef(false);
  const gitAutoRefreshTimerRef = useRef<number | null>(null);
  const workspacePath = normalizeWorkspacePath(repoPath);
  const resolveProviderDisplayName = (providerId: string) => getProviderDisplayName(providerId, agentProviderNames);
  const {
    agentSkills,
    agentSkillsLoading,
    agentSkillsLoadedOnce,
    agentSkillsError,
    agentSkillInstallSpec,
    setAgentSkillInstallSpec,
    agentSkillInstallScope,
    setAgentSkillInstallScope,
    agentSkillInstallingSpec,
    agentSkillInstallNotice,
    agentSkillInstallLog,
    agentSkillListFilter,
    setAgentSkillListFilter,
    agentSkillListQuery,
    setAgentSkillListQuery,
    agentSkillSourceInput,
    setAgentSkillSourceInput,
    agentSkillSourceKind,
    setAgentSkillSourceKind,
    agentSkillBusy,
    agentSkillRemovingKey,
    groupedAgentSkills,
    filteredAgentSkills,
    skillsByRepoRef: agentSkillsByRepoRef,
    setAgentSkillsError,
    restoreCachedSkillsForRepo,
    refreshAgentSkills,
    installAgentSkillFromRegistry,
    removeAgentSkill,
    removeAgentSkillGroup,
    addAgentSkillSource
  } = useAgentInstalledSkills({
    repoPath,
    skillsVisible: agentSkillsVisible,
    ensureRepoSelected,
    appendDebugLog: appendAgentDebugLog,
    setMessage,
    setError,
    runCommandInTerminalModule
  });
  const {
    agentSkillMarketListRef,
    agentSkillSearchQuery,
    setAgentSkillSearchQuery,
    agentSkillSearchResults,
    agentSkillSearchLoading,
    agentSkillCatalogView,
    agentSkillSearchMeta,
    selectedMarketplaceSkill,
    setShowSkillInstallMenu,
    agentMarketplaceRows,
    visibleAgentMarketplaceRows,
    agentSkillsInitialLoading,
    agentSkillsSearching,
    agentSkillsPaging,
    warmSkillsMarketplace,
    searchAgentSkillRegistry,
    switchAgentSkillCatalogView,
    handleAgentSkillMarketScroll,
    selectMarketplaceSkill
  } = useAgentSkillMarketplace({
    repoPath,
    skillsVisible: agentSkillsVisible,
    skillsLoadedOnce: agentSkillsLoadedOnce,
    skillsLoading: agentSkillsLoading,
    skillsmpApiKey,
    ensureRepoSelected,
    appendDebugLog: appendAgentDebugLog,
    setSkillsError: setAgentSkillsError
  });

  useEffect(() => {
    if (!repoPath.trim()) return;
    const timer = scheduleAfterInteraction(() => {
      if (!agentSkillsLoadedOnce && !agentSkillsLoading) void refreshAgentSkills();
      void warmSkillsMarketplace();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [
    repoPath,
    agentSkillsLoadedOnce,
    agentSkillsLoading
  ]);

  useEffect(() => {
    // pi 无 opencode HTTP /command 端点；slash 建议由内置命令 + 已安装 skills 组成。
    if (!repoPath.trim()) {
      setAgentSlashCommands([]);
      return;
    }
    const skillCommands: AgentSlashCommand[] = agentSkills
      .filter((skill) => skill.enabled !== false)
      .map((skill): AgentSlashCommand | null => {
        const name = String(skill.name || "").trim().replace(/^\//, "");
        if (!name) return null;
        return {
          id: `skill-${skill.scope || "project"}-${name}`,
          trigger: name,
          title: name,
          description: String(skill.description || "Installed skill"),
          source: "skill"
        };
      })
      .filter(Boolean) as AgentSlashCommand[];
    setAgentSlashCommands(skillCommands);
  }, [repoPath, agentSkills]);

  useEffect(() => {
    if (!repoPath.trim()) return;
    void refreshAgentDefinitions();
  }, [repoPath]);

  const activeWorkspaceAgentBinding = workspacePath ? workspaceAgentBindings[workspacePath] || null : null;
  const activeTerminalTab = useMemo(
    () => terminalTabs.find((tab) => tab.id === activeTerminalTabId) ?? terminalTabs[0],
    [terminalTabs, activeTerminalTabId]
  );
  const worktreeTree = useMemo(() => buildWorktreeTree(worktreeOverview.entries), [worktreeOverview.entries]);
  const stagedTree = useMemo(() => buildWorktreeTree(worktreeOverview.entries.filter((e) => e.staged)), [worktreeOverview.entries]);
  const unstagedTree = useMemo(() => buildWorktreeTree(worktreeOverview.entries.filter((e) => e.unstaged || e.untracked)), [worktreeOverview.entries]);
  const workspaceFileCandidates = useMemo(() => worktreeOverview.entries.map((entry) => entry.path), [worktreeOverview.entries]);
  const workspaceDirectoryCandidates = useMemo(() => {
    const dirs = new Set<string>();
    worktreeOverview.entries.forEach((entry) => {
      const parts = entry.path.split("/").filter(Boolean);
      for (let index = 1; index < parts.length; index += 1) {
        dirs.add(parts.slice(0, index).join("/"));
      }
    });
    return Array.from(dirs);
  }, [worktreeOverview.entries]);
  const agentWorkspaceRoot = repoPath || gitPanePath;
  const agentUsesGitPaneWorkspace = normalizeWorkspacePath(agentWorkspaceRoot) === normalizeWorkspacePath(gitPanePath);
  const agentWorkspaceFileCandidates = useMemo(
    () => agentUsesGitPaneWorkspace ? workspaceFileCandidates : [],
    [agentUsesGitPaneWorkspace, workspaceFileCandidates]
  );
  const agentWorkspaceDirectoryCandidates = useMemo(
    () => agentUsesGitPaneWorkspace ? workspaceDirectoryCandidates : [],
    [agentUsesGitPaneWorkspace, workspaceDirectoryCandidates]
  );
  const selectedWorktreeEntry = useMemo(
    () => worktreeOverview.entries.find((entry) => entry.path === selectedWorktreeFile) ?? null,
    [worktreeOverview.entries, selectedWorktreeFile]
  );
  const worktreeChangeStats = useMemo(() => getWorktreeChangeStats(worktreeOverview.entries), [worktreeOverview.entries]);
  const worktreePatchStreamEntries = useMemo(
    () => worktreeOverview.entries.filter((entry) => entry.staged || entry.unstaged || entry.untracked),
    [worktreeOverview.entries]
  );
  const worktreePatchStreamKey = useMemo(
    () => worktreePatchStreamEntries.map((entry) => `${entry.path}:${entry.indexStatus}:${entry.worktreeStatus}`).join("|"),
    [worktreePatchStreamEntries]
  );
  const standaloneRightFileTab = useMemo(() => {
    // 文件预览已有专属页签（tab 条直显文件名），changes 内打开的工作区文件仍走文件胶囊。
    const changesLike = rightPaneTab === "changes" || rightPaneTab === "review";
    if (!changesLike || selectedWorktreeViewMode === "auto" || !selectedWorktreeFile) return null;
    const parts = selectedWorktreeFile.split("/").filter(Boolean);
    const label = parts[parts.length - 1] || selectedWorktreeFile;
    const ext = label.includes(".") ? (label.split(".").pop() || "").toUpperCase() : "FILE";
    return { label, ext };
  }, [rightPaneTab, selectedWorktreeFile, selectedWorktreeViewMode]);
  const discardAllCount = useMemo(
    () => getDiscardableWorktreeEntryCount(worktreeOverview.entries),
    [worktreeOverview.entries]
  );
  const hasCommittableChanges = worktreeChangeStats.staged > 0 || worktreeChangeStats.unstaged > 0;
  const needsGitSync = worktreeOverview.ahead > 0 || worktreeOverview.behind > 0;
  const commitMenuAvailable = hasCommittableChanges || needsGitSync;
  const gitOperationLabel = gitOperation === "push"
    ? "Pushing..."
    : gitOperation === "sync"
      ? "Syncing..."
      : gitOperation === "commitPush"
        ? "Commit & Push..."
        : gitOperation === "commitSync"
          ? "Commit & Sync..."
          : gitOperation === "commit"
            ? "Committing..."
            : gitOperation === "cherryPick"
              ? "Cherry-picking..."
              : gitOperation === "revert"
                ? "Reverting..."
                : "";

  useEffect(() => {
    worktreePatchByPathRef.current = worktreePatchByPath;
  }, [worktreePatchByPath]);

  useEffect(() => {
    sidebarAgentSessionsByRepoRef.current = sidebarAgentSessionsByRepo;
  }, [sidebarAgentSessionsByRepo]);

  /** `@` 面板「会话」候选：合并各仓库侧栏主会话 + 系统会话，按 id 去重。 */
  const mentionSessionCandidates = useMemo(() => {
    const byId = new Map<string, { id: string; title: string; updatedAt: number; repoPath?: string }>();
    for (const [repoPath, sessions] of Object.entries(sidebarAgentSessionsByRepo)) {
      for (const session of sessions) {
        if (session.sessionKind === "subagent" || byId.has(session.id)) continue;
        byId.set(session.id, { id: session.id, title: session.title, updatedAt: session.updatedAt, repoPath });
      }
    }
    for (const session of sidebarSystemSessions) {
      if (byId.has(session.id)) continue;
      byId.set(session.id, { id: session.id, title: session.title, updatedAt: session.updatedAt });
    }
    return Array.from(byId.values());
  }, [sidebarAgentSessionsByRepo, sidebarSystemSessions]);

  useEffect(() => {
    reposRef.current = repos;
  }, [repos]);

  useEffect(() => {
    sidebarAgentSessionFetchLimitByRepoRef.current = sidebarAgentSessionFetchLimitByRepo;
  }, [sidebarAgentSessionFetchLimitByRepo]);

  const handleWorktreePatchWindowChange = useCallback((count: number) => {
    setWorktreePatchLoadLimit((limit) => Math.max(limit, count));
  }, []);

  useEffect(() => {
    const isNewStream = worktreePatchStreamKeyRef.current !== worktreePatchStreamKey;
    const effectiveLimit = isNewStream ? WORKTREE_DIFF_STREAM_INITIAL_LOAD : worktreePatchLoadLimit;
    const paths = worktreePatchStreamEntries.slice(0, effectiveLimit).map((entry) => entry.path);
    const requestRepoPath = gitPanePath || repoPath;
    const seq = worktreePatchStreamSeqRef.current + 1;
    worktreePatchStreamSeqRef.current = seq;
    if (isNewStream) {
      worktreePatchStreamKeyRef.current = worktreePatchStreamKey;
      worktreePatchByPathRef.current = {};
      setWorktreePatchByPath({});
      setWorktreePatchLoadLimit(WORKTREE_DIFF_STREAM_INITIAL_LOAD);
    }
    if (!requestRepoPath || paths.length === 0) return;

    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = { ...worktreePatchByPathRef.current };
      let changedSinceFlush = 0;
      const flushPatchState = () => {
        worktreePatchByPathRef.current = { ...next };
        setWorktreePatchByPath(worktreePatchByPathRef.current);
        changedSinceFlush = 0;
      };
      for (let index = 0; index < paths.length; index += 1) {
        const path = paths[index];
        if (Object.prototype.hasOwnProperty.call(next, path)) continue;
        try {
          const patch = await getGitWorktreeFilePatch(requestRepoPath, path);
          if (cancelled || worktreePatchStreamSeqRef.current !== seq) return;
          next[path] = patch;
        } catch {
          if (cancelled || worktreePatchStreamSeqRef.current !== seq) return;
          next[path] = "";
        }
        changedSinceFlush += 1;
        if (changedSinceFlush >= 5 || index === paths.length - 1) {
          flushPatchState();
        }
      }
      if (changedSinceFlush > 0) {
        flushPatchState();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    gitPanePath,
    repoPath,
    worktreePatchLoadLimit,
    worktreePatchStreamEntries,
    worktreePatchStreamKey
  ]);

  useEffect(() => {
    repoPathRef.current = repoPath;
    gitPanePathRef.current = gitPanePath;
    selectedWorktreeFileRef.current = selectedWorktreeFile;
    rightPaneTabRef.current = rightPaneTab;
    gitAutoRefreshBlockedRef.current = busy || committing || pushing || discardingAll || !!discardingFile || !!stagingFile || !!unstagingFile;
  }, [repoPath, gitPanePath, selectedWorktreeFile, rightPaneTab, busy, committing, pushing, discardingAll, discardingFile, stagingFile, unstagingFile]);

  useEffect(() => {
    if (!agentSkillsVisible) return;
    if (agentSkillsRepoPathRef.current === repoPath) return;
    agentSkillsRepoPathRef.current = repoPath;
    const timer = scheduleAfterInteraction(() => {
      const cached = restoreCachedSkillsForRepo(repoPath, { resetFilter: true });
      if (!cached) {
        scheduleAfterInteraction(() => void refreshAgentSkills(), 220);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [agentSkillsVisible, repoPath]);

  const topologyModel = useMemo(
    () => buildTopologyModel({
      repoName: selectedRepo?.name || "Current Repo",
      repoPath,
      currentBranch: worktreeOverview.branch || selectedBranch,
      branches,
      worktrees: linkedWorktrees,
      branchCommits: commits,
      commitGraph,
      branchParentMap
    }),
    [selectedRepo?.name, repoPath, worktreeOverview.branch, selectedBranch, branches, linkedWorktrees, commits, commitGraph, branchParentMap]
  );
  const selectedTopologyNode = topologyModel.nodeById[topologySelectionId] || null;
  const topologyCreateSourceNode = topologyModel.nodeById[topologyCreateSourceNodeId] || null;
  const topologyInspectNode = topologyModel.nodeById[topologyInspectNodeId] || null;
  const selectedParsed = selectedExplain ? parseExplainCommit(selectedExplain) : undefined;
  const parsedStatus = useMemo(() => parseStatusText(statusText || ""), [statusText]);
  const parsedAgentContext = useMemo(() => parseAgentContextText(selectedExplain || ""), [selectedExplain]);
  const selectedReview = useMemo(
    () => records.find((r) => r.commitSha === selectedCommit),
    [records, selectedCommit]
  );
  const diffRows = useMemo(() => toDiffRows(selectedFilePatch), [selectedFilePatch]);
  const runtimeLogTail = useMemo(() => getRuntimeLogTail(runtimeInstallLog), [runtimeInstallLog]);

  const activeAgentSession = useMemo(() => {
    if (!activeAgentSessionId) return null;
    return agentSessions.find((s) => s.id === activeAgentSessionId) ?? null;
  }, [agentSessions, activeAgentSessionId]);
  // 系统分组会话不切 repo（repo 由后端会话记录决定）：composer 空态标题若沿用
  // selectedRepo 名，会显示上一个项目的名字（如在 Giteam 分组新建却显示「test」）。
  const activeSessionIsSystem = useMemo(
    () => Boolean(activeAgentSessionId) && sidebarSystemSessions.some((s) => s.id === activeAgentSessionId),
    [activeAgentSessionId, sidebarSystemSessions]
  );
  const composerRepoName = activeSessionIsSystem ? "Giteam" : selectedRepo?.name || "Giteam";
  const pendingSidebarSessionSelection = pendingSidebarSessionSelectionRef.current;
  const pendingSidebarSessionId = pendingSidebarSessionSelection?.sessionId || "";
  // 加载态纯数据派生:fetch 锁不带 UI 语义,点击/恢复的「加载中」由切换意图
  // (pendingSidebarSessionSelection)与会话未 loaded 直接得出;run-active 早开门
  // 置 loaded:true 后自动不转圈,无需任何额外标记层。
  const hydratingActiveAgentSession = false;
  const pendingSidebarSessionSwitch = Boolean(
    pendingSidebarSessionSelection?.repoId === (selectedRepo?.id || "")
    && pendingSidebarSessionId
    && (
      pendingSidebarSessionId !== activeAgentSessionId
      || !activeAgentSession
      || !activeAgentSession.loaded
    )
  );
  // 最近一次 assistant 单次 usage + 分类占用（非会话累计）。
  // 单次扫描产出两个视图：拆成两个 useMemo 会把全量消息扫描跑两遍。
  const sessionUsageInfo = useMemo(() => scanAgentSessionUsage(activeAgentSession), [activeAgentSession]);
  const sessionContextUsage = sessionUsageInfo.usage;
  const sessionContextBreakdown = sessionUsageInfo.breakdown;
  const activeAgentModel = useMemo(() => {
    return resolveActiveAgentModel({
      activeSessionId: activeAgentSessionId,
      // 有会话时只认会话对象上的 provider/model（服务端真相），禁止再读 localStorage 影子映射。
      sessionModelRef: modelRefFromChatSession(activeAgentSession),
      draftModel: agentDraftModel,
      configuredModel: agentConfig?.configuredModel || "",
      savedModels: agentSavedModels,
      connectedProviders: agentConnectedProviders,
      modelsByProvider: agentModelsByProvider,
      providerNames: agentProviderNames,
      enabledModels: agentEnabledModels
    });
  }, [
    activeAgentSessionId,
    activeAgentSession?.provider,
    activeAgentSession?.model,
    agentDraftModel,
    agentConfig?.configuredModel,
    agentSavedModels,
    agentConnectedProviders,
    agentModelsByProvider,
    agentEnabledModels,
    agentProviderNames
  ]);

  // 活动会话的 provider/model 变化时，同步旁路 picker state（禁止再用 draft 覆盖会话真相）。
  useEffect(() => {
    const sid = activeAgentSessionId.trim();
    if (!sid) return;
    const provider = String(activeAgentSession?.provider || "").trim();
    const model = String(activeAgentSession?.model || "").trim();
    if (!provider || !model) return;
    setAgentModelProvider(provider);
    setAgentSelectedModel(model);
  }, [activeAgentSessionId, activeAgentSession?.provider, activeAgentSession?.model]);

  const agentMessages = activeAgentSession?.messages ?? [];
  const agentSessionLoading = isAgentSessionLoadingState({
    hydratingActive: hydratingActiveAgentSession,
    pendingSidebarSwitch: pendingSidebarSessionSwitch,
    draft: draftAgentSession,
    activeSessionId: activeAgentSessionId,
    activeSession: activeAgentSession
  });
  const agentShowEmptyState = !hydratingActiveAgentSession && !pendingSidebarSessionSwitch && !agentSessionLoading && agentMessages.length === 0;
  // 切会话后空态/消息态会 remount 输入框；等 loading 结束再补一次焦点，避免落在已卸载节点上。
  // 点击面板切换聚焦（source="panel"）刻意不抢输入框焦点。
  useEffect(() => {
    const intent = agentSelectionIntentRef.current;
    if (!intent) return;
    if (Date.now() - intent.at > 2500) return;
    if (intent.source === "panel") return;
    if (intent.sessionId && intent.sessionId !== activeAgentSessionId) return;
    if (agentSessionLoading || hydratingActiveAgentSession || pendingSidebarSessionSwitch) return;
    focusAgentComposer();
  }, [
    activeAgentSessionId,
    agentSessionLoading,
    hydratingActiveAgentSession,
    pendingSidebarSessionSwitch,
    agentShowEmptyState,
  ]);
  const activeAgentSessionBusy = Boolean(activeAgentSessionId && agentRunBusyBySession[activeAgentSessionId]);
  // 首页执行中卡：全部在跑的会话 id（并发跑的每个会话都要流光，不限于前台活动会话）。
  const busySessionIds = useMemo(
    () => Object.keys(agentRunBusyBySession).filter((id) => agentRunBusyBySession[id]),
    [agentRunBusyBySession],
  );
  const activeAgentStreamingAssistantId = activeAgentSessionId ? (agentStreamingAssistantIdBySession[activeAgentSessionId] || "") : "";
  const visibleAgentDefinitions = useMemo(() => {
    const q = agentAgentSearch.trim().toLowerCase();
    const rows = agentDefinitions.filter((agent) => !agent.hidden && agent.mode !== "subagent");
    const filtered = q
      ? rows.filter((agent) => agent.name.toLowerCase().includes(q) || String(agent.description || "").toLowerCase().includes(q))
      : rows;
    return filtered.sort((a, b) => {
      const aPrimary = a.name === "build" || a.mode === "primary" ? 1 : 0;
      const bPrimary = b.name === "build" || b.mode === "primary" ? 1 : 0;
      if (aPrimary !== bPrimary) return bPrimary - aPrimary;
      return a.name.localeCompare(b.name);
    });
  }, [agentDefinitions, agentAgentSearch]);
  const activeAgentAgent = useMemo(() => {
    const sessionId = activeAgentSessionId.trim();
    const fromSession = sessionId ? (agentSessionAgent[sessionId] || "") : "";
    const normalizedFromSession = fromSession.trim().toLowerCase();
    if (isComposerAgentName(normalizedFromSession)) return normalizedFromSession;
    return normalizeComposerAgentName(agentDraftAgent);
  }, [activeAgentSessionId, agentSessionAgent, agentDraftAgent]);
  const activeAgentThinkingLevel = useMemo(() => {
    const sessionId = activeAgentSessionId.trim();
    const raw = normalizeThinkingLevel(
      sessionId ? (agentSessionThinkingLevel[sessionId] || agentDraftThinkingLevel) : agentDraftThinkingLevel
    );
    const modelInfo = agentModelInfoByRef[activeAgentModel] || null;
    return clampThinkingLevelToModel(raw, modelInfo);
  }, [
    activeAgentSessionId,
    agentSessionThinkingLevel,
    agentDraftThinkingLevel,
    activeAgentModel,
    agentModelInfoByRef
  ]);
  const activeAgentThinkingOptions = useMemo(
    () => thinkingLevelsForModel(agentModelInfoByRef[activeAgentModel] || null),
    [agentModelInfoByRef, activeAgentModel]
  );
  const agentActivePermissions = useMemo<PermissionInteraction[]>(
    // 审批卡片直接消费 pi 原生 permission 交互（tool/risk/input），不再套用旧模型。
    // 子 agent 镜像事件带 parentSessionId：按父会话归属放行（子会话卡在父窗口裁决）。
    () => filterAgentPermissionInteractions(activeAgentSessionId.trim(), agentInteractions),
    [agentInteractions, activeAgentSessionId]
  );

  useEffect(() => {
    const wasBusy = previousSessionBusyRef.current;
    previousSessionBusyRef.current = activeAgentSessionBusy;
    if (!wasBusy || activeAgentSessionBusy) return;
    if (generalSettings.soundsAgent) playSettingsTone("agent");
    if (generalSettings.notificationsAgent) void showSettingsNotification("Agent finished", activeAgentSession?.title || "Giteam session is idle");
  }, [activeAgentSessionBusy, activeAgentSession?.title, generalSettings.soundsAgent, generalSettings.notificationsAgent]);

  useEffect(() => {
    const previous = previousPermissionCountRef.current;
    previousPermissionCountRef.current = agentActivePermissions.length;
    if (agentActivePermissions.length <= previous) return;
    const latest = agentActivePermissions[agentActivePermissions.length - 1];
    if (generalSettings.soundsPermissions) playSettingsTone("permission");
    if (generalSettings.notificationsPermissions) void showSettingsNotification("Permission required", latest?.tool ? `${latest.tool} 需要授权` : "Giteam 正在等待授权");
  }, [agentActivePermissions, generalSettings.soundsPermissions, generalSettings.notificationsPermissions]);

  useEffect(() => {
    const nextError = String(error || "").trim();
    const previous = previousErrorRef.current;
    previousErrorRef.current = nextError;
    if (!nextError || nextError === previous) return;
    if (generalSettings.soundsErrors) playSettingsTone("error");
    if (generalSettings.notificationsErrors) void showSettingsNotification("Giteam error", nextError.slice(0, 120));
  }, [error, generalSettings.soundsErrors, generalSettings.notificationsErrors]);
  const settingsSkillsContent = (
    <AgentSettingsSkillsGrid
      error={agentSkillsError}
      groups={groupedAgentSkills}
      removingKey={agentSkillRemovingKey}
      onRemoveSkillGroup={(group) => void removeAgentSkillGroup(group as AgentInstalledSkillGroup)}
    />
  );

  useEffect(() => {
    if (!repoPath.trim() || !activeAgentSessionId.trim()) return;
    void refreshPendingPermissions(activeAgentSessionId);
    const shouldPollPermissions = activeAgentSessionBusy || agentAutoAcceptPermissions || (showAgentModulePanel && agentModuleTab === "permissions");
    if (!shouldPollPermissions) return;
    const timer = window.setInterval(() => {
      void refreshPendingPermissions(activeAgentSessionId);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [repoPath, activeAgentSessionId, activeAgentSessionBusy, showAgentModulePanel, agentModuleTab, agentAutoAcceptPermissions]);

  // UI 偏好是全局的，但 backend permission preset 挂在每个 session 的 hub 上；
  // 恢复/切换会话会新建 hub（默认 default），必须把偏好重新推到当前 session。
  // TTL 缓存：每次聚焦切换都打一次 IPC 写（full_access 还附带 listInteractions），
  // 快速切面板时成秒级写风暴；10s 内同会话同 preset 跳过，切回间隔超过窗口仍重推
  // （hub 重建场景覆盖）。
  const agentPresetPushAtRef = useRef<Record<string, { preset: AgentPermissionPreset; at: number }>>({});
  useEffect(() => {
    const sid = activeAgentSessionId.trim();
    if (!repoPath.trim() || !sid) return;
    const last = agentPresetPushAtRef.current[sid];
    if (last && last.preset === agentPermissionPreset && Date.now() - last.at < 10_000) return;
    agentPresetPushAtRef.current[sid] = { preset: agentPermissionPreset, at: Date.now() };
    void ensureSessionPermissionPreset(sid, agentPermissionPreset);
  }, [repoPath, activeAgentSessionId, agentPermissionPreset]);

  useEffect(() => {
    if (!showAgentModulePanel) return;
    if (agentModuleTab === "agents") void refreshAgentDefinitions();
    if (agentModuleTab === "permissions") void refreshPendingPermissions();
    if (agentModuleTab === "skills") {
      const timer = scheduleAfterInteraction(() => void refreshAgentSkills(), 280);
      return () => window.clearTimeout(timer);
    }
  }, [showAgentModulePanel, agentModuleTab, repoPath]);

  useEffect(() => {
    if (agentSkillsVisible) {
      if (!agentSkillsLoadedOnce && !agentSkillsLoading) {
        const timer = scheduleAfterInteraction(() => void refreshAgentSkills(), 280);
        return () => window.clearTimeout(timer);
      }
    }
  }, [agentSkillsVisible, repoPath, agentSkillsLoadedOnce, agentSkillsLoading]);

  function bindAgentSessionToWorkspace(sessionId: string, workspacePathInput = repoPath, branchInput = worktreeOverview.branch || selectedBranch) {
    const workspace = normalizeWorkspacePath(workspacePathInput);
    const sid = sessionId.trim();
    if (!workspace || !sid) return;
    setWorkspaceAgentBindings((prev) => {
      const current = prev[workspace];
      const sessionIds = [sid, ...(current?.sessionIds || []).filter((id) => id !== sid)];
      const next = {
        ...prev,
        [workspace]: {
          workspacePath: workspace,
          branch: branchInput.trim(),
          activeSessionId: sid,
          sessionIds,
          updatedAt: Date.now()
        }
      };
      writeWorkspaceAgentBindings(next);
      return next;
    });
  }

  function unbindWorkspaceAgent(workspacePathInput: string) {
    const workspace = normalizeWorkspacePath(workspacePathInput);
    if (!workspace) return;
    setWorkspaceAgentBindings((prev) => {
      if (!prev[workspace]) return prev;
      const next = { ...prev };
      delete next[workspace];
      writeWorkspaceAgentBindings(next);
      return next;
    });
  }

  function rememberBranchParent(childBranch: string, parentBranch: string) {
    const child = childBranch.trim();
    const parent = parentBranch.trim();
    if (!child || !parent || child === parent) return;
    setBranchParentMap((prev) => {
      const next = { ...prev, [child]: parent };
      writeBranchParentMap(next);
      return next;
    });
  }

  function forgetBranchParent(branchName: string) {
    const branch = branchName.trim();
    if (!branch) return;
    setBranchParentMap((prev) => {
      if (!prev[branch]) return prev;
      const next = { ...prev };
      delete next[branch];
      writeBranchParentMap(next);
      return next;
    });
  }

  function rememberWorktreeParent(worktreePath: string, parentBranch: string) {
    const path = normalizeWorkspacePath(worktreePath);
    const parent = parentBranch.trim();
    if (!path || !parent) return;
    setWorktreeParentMap((prev) => {
      const next = { ...prev, [path]: parent };
      writeWorktreeParentMap(next);
      return next;
    });
  }

  async function bindAgentToWorkspacePath(workspacePathInput: string, branchInput = "") {
    if (!ensureRepoSelected()) return;
    const target = normalizeWorkspacePath(workspacePathInput);
    if (!target) return;
    setTopologyContextMenu(null);
    setMessage(`正在绑定 Agent: ${pathLeaf(target)}...`);
    try {
      if (target !== repoPath) {
        await activateLinkedWorktree(target);
      }
      const title = `Agent · ${branchInput || pathLeaf(target)}`;
      const parsedModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
      const modelRef = parsedModel ? parseModelRef(parsedModel) : null;
      const mode = composerAgentSessionOptions(activeAgentAgent);
      const modelInfo = agentModelInfoByRef[parsedModel || ""] || null;
      const createdAgent = await agentClient.createSession({
        repoPath: target,
        provider: modelRef?.provider,
        model: modelRef?.model,
        maxToolIterations: generalSettings.maxToolIterations > 0 ? generalSettings.maxToolIterations : undefined,
        appendSystemPrompt: mode.appendSystemPrompt,
        ...(mode.enabledTools ? { enabledTools: mode.enabledTools } : {}),
        thinking: toPiThinkingLevel(activeAgentThinkingLevel, modelInfo)
      });
      const created = agentSummaryToChatSummary(createdAgent);
      created.title = title;
      const next = agentSessionFromSummary(created, agentSessions.length + 1);
      next.loaded = true;
      setAgentSessions((prev) => (prev.some((s) => s.id === created.id) ? prev : [next, ...prev]));
      const targetRepoId = repos.find((repo) => normalizeWorkspacePath(repo.path) === normalizeWorkspacePath(target))?.id || selectedRepo?.id || "";
      upsertSidebarAgentSession(targetRepoId, next);
      // provider/model 已随 agentSummaryToChatSummary → agentSessionFromSummary 写入 next。
      const createdModelRef = modelRefFromAgentSummary(createdAgent);
      if (createdModelRef) {
        selectAgentDraftModel(createdModelRef);
        const parsedCreated = parseModelRef(createdModelRef);
        if (parsedCreated) {
          setAgentModelProvider(parsedCreated.provider);
          setAgentSelectedModel(parsedCreated.model);
        }
      }
      selectAgentSession(created.id, "new");
      void ensureSessionPermissionPreset(created.id, agentPermissionPreset);
      if (activeAgentAgent) setAgentSessionAgent((prev) => ({ ...prev, [created.id]: activeAgentAgent }));
      bindAgentSessionToWorkspace(created.id, target, branchInput);
      setMessage(`已绑定 Agent: ${pathLeaf(target)}`);
    } catch (e) {
      setError(String(e));
      setMessage("绑定 Agent 失败");
    }
  }

  function unbindAgentFromWorkspacePath(workspacePathInput: string) {
    const target = normalizeWorkspacePath(workspacePathInput);
    if (!target) return;
    setTopologyContextMenu(null);
    unbindWorkspaceAgent(target);
    if (target === workspacePath) {
      clearAgentSessionHydration();
      selectAgentSession("", "unbind", { draft: true });
    }
    setMessage(`已解除 Agent 绑定: ${pathLeaf(target)}`);
  }

  function getRepoSessionFetchLimit(repoId: string): number {
    const id = repoId.trim();
    if (!id) return AGENT_SESSION_PAGE_SIZE;
    return sidebarAgentSessionFetchLimitByRepoRef.current[id] ?? sidebarAgentSessionFetchLimitByRepo[id] ?? AGENT_SESSION_PAGE_SIZE;
  }

  function getRepoSessionsForSidebar(repoId: string): AgentChatSession[] {
    const id = repoId.trim();
    if (!id) return [];
    return sidebarAgentSessionsByRepo[id] ?? [];
  }

  function hasLoadedSidebarRepoSessions(repoId: string): boolean {
    const id = repoId.trim();
    return Boolean(id && sidebarAgentSessionLoadedByRepoRef.current[id]);
  }

  function markAgentSessionArchived(repoId: string, sessionId: string) {
    const id = repoId.trim();
    const sid = sessionId.trim();
    if (!id || !sid) return;
    const prev = archivedAgentSessionIdsByRepoRef.current[id] || new Set<string>();
    archivedAgentSessionIdsByRepoRef.current = {
      ...archivedAgentSessionIdsByRepoRef.current,
      [id]: new Set([...prev, sid])
    };
  }

  function isLocallyArchivedAgentSession(repoId: string, sessionId: string): boolean {
    const id = repoId.trim();
    const sid = sessionId.trim();
    if (!id || !sid) return false;
    return archivedAgentSessionIdsByRepoRef.current[id]?.has(sid) ?? false;
  }

  function filterVisibleAgentSessionsForRepo(repoId: string, rows: ChatSessionSummary[]): ChatSessionSummary[] {
    const id = repoId.trim();
    return filterActiveAgentSessionSummaries(rows).filter((row) => !isLocallyArchivedAgentSession(id, row.id));
  }

  function upsertSidebarAgentSession(repoId: string, session: AgentChatSession) {
    const id = repoId.trim();
    if (!id || !session.id.trim()) return;
    // 子任务会话绝不能进侧栏（完成瞬间 list 竞态的最后一道防线）。
    if (!isPrimaryAgentSessionSummary(session)) return;
    // 认识会话属侧栏「系统」分组，不能经事件路径回流进项目列表。
    if (onboardingSessionIdRef.current && session.id === onboardingSessionIdRef.current) return;
    setSidebarAgentSessionsByRepo((prev) => {
      const limit = Math.max(AGENT_SESSION_PAGE_SIZE, getRepoSessionFetchLimit(id));
      const existing = prev[id] || [];
      const merged = [session, ...existing.filter((item) => item.id !== session.id)]
        .sort(compareAgentSessionActivity)
        .slice(0, limit);
      return { ...prev, [id]: merged };
    });
    setSidebarAgentSessionFetchLimitByRepo((prev) => ({
      ...prev,
      [id]: Math.max(AGENT_SESSION_PAGE_SIZE, prev[id] ?? AGENT_SESSION_PAGE_SIZE)
    }));
    sidebarAgentSessionFetchLimitByRepoRef.current = {
      ...sidebarAgentSessionFetchLimitByRepoRef.current,
      [id]: Math.max(AGENT_SESSION_PAGE_SIZE, sidebarAgentSessionFetchLimitByRepoRef.current[id] ?? AGENT_SESSION_PAGE_SIZE)
    };
  }

  function updateSidebarAgentSession(repoId: string, sessionId: string, updater: (session: AgentChatSession) => AgentChatSession) {
    const id = repoId.trim();
    const sid = sessionId.trim();
    if (!id || !sid) return;
    setSidebarAgentSessionsByRepo((prev) => {
      const sessions = prev[id] || [];
      if (!sessions.some((session) => session.id === sid)) return prev;
      const next = sessions
        .map((session) => (session.id === sid ? updater(session) : session))
        .sort(compareAgentSessionActivity);
      return { ...prev, [id]: next };
    });
  }

  function getVisibleRepoSessions(repoId: string): AgentChatSession[] {
    const sessions = getRepoSessionsForSidebar(repoId);
    const limit = getRepoSessionFetchLimit(repoId);
    const visibleLimit = Math.max(AGENT_SESSION_PAGE_SIZE, limit);
    return sessions.length > visibleLimit ? sessions.slice(0, visibleLimit) : sessions;
  }

  function hasMoreRepoSessions(repoId: string): boolean {
    return Boolean(sidebarAgentSessionHasMoreByRepo[repoId.trim()]);
  }

  function isRepoSessionsLoading(repoId: string): boolean {
    return Boolean(sidebarAgentSessionLoadingByRepo[repoId.trim()]);
  }

  function isRepoSessionsPaging(repoId: string): boolean {
    return Boolean(sidebarAgentSessionPagingByRepo[repoId.trim()]);
  }

  function expandProjectSessions(repoId: string) {
    const id = repoId.trim();
    if (!id) return;
    setExpandedProjectIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }

  function collapseProjectSessions(repoId: string) {
    const id = repoId.trim();
    if (!id) return;
    setExpandedProjectIds((prev) => prev.filter((item) => item !== id));
  }

  function toggleRepoSessions(repo: RepositoryEntry) {
    const expanded = expandedProjectIds.includes(repo.id);
    setNewSessionTargetRepoId(repo.id);
    if (expanded) {
      collapseProjectSessions(repo.id);
      return;
    }

    const sessionsLoaded = hasLoadedSidebarRepoSessions(repo.id);
    if (!expanded && !sessionsLoaded) {
      if (isRepoSessionsLoading(repo.id)) return;
      void refreshSidebarRepoSessions(repo)
        .then(() => {
          if (hasLoadedSidebarRepoSessions(repo.id)) expandProjectSessions(repo.id);
        })
        .catch((e) => setError(String(e)));
      return;
    }

    expandProjectSessions(repo.id);
  }

  function startDraftSessionForRepo(repo: RepositoryEntry) {
    setNavView("home");
    setMainMode("agent");
    setNewSessionTargetRepoId(repo.id);
    setExpandedProjectIds((prev) => (prev.includes(repo.id) ? prev : [...prev, repo.id]));
    agentSessionsRepoIdRef.current = repo.id;
    if (selectedRepo?.id !== repo.id) setSelectedRepo(repo);
    if ((rightPaneTabRef.current === "changes" || rightPaneTabRef.current === "worktree") && !rightOptionalTabs.includes("review") && gitPaneRepo?.id !== repo.id) setGitPaneRepo(repo);
    setAgentSessionFetchLimit(getRepoSessionFetchLimit(repo.id));
    clearPendingSidebarSessionSelection();
    clearAgentSessionHydration();
    selectAgentSession("", "draft-clear", { draft: true });
    setAgentPromptInput("");
  }
  const agentConfiguredModelCandidates = useMemo(() => {
    // Picker shows configured models + locally enabled models (OpenCode-like local visibility semantics).
    return buildConfiguredModelCandidates({
      configuredProviders: agentConfiguredProviders,
      configuredModelsByProvider: agentConfiguredModelsByProvider,
      configuredModelNamesByProvider: agentConfiguredModelNamesByProvider,
      liveModelNamesByProvider: agentModelNamesByProvider,
      enabledModels: agentEnabledModels,
      hiddenModels: agentHiddenModels,
      connectedProviders: agentConnectedProviders,
      liveModelsByProvider: agentModelsByProvider,
      providerNames: agentProviderNames
    });
  }, [
    agentConfiguredProviders,
    agentConfiguredModelsByProvider,
    agentHiddenModels,
    agentEnabledModels,
    agentConnectedProviders,
    agentConfiguredModelNamesByProvider,
    agentModelsByProvider,
    agentModelNamesByProvider,
    agentProviderNames
  ]);

  const agentSyncModelRefs = useMemo(() => {
    return buildSyncModelRefs({
      configuredProviders: agentConfiguredProviders,
      configuredModelsByProvider: agentConfiguredModelsByProvider,
      enabledModels: agentEnabledModels,
      hiddenModels: agentHiddenModels,
      connectedProviders: agentConnectedProviders,
      liveModelsByProvider: agentModelsByProvider,
      providerNames: agentProviderNames,
      activeModel: activeAgentModel,
      configuredModel: agentConfig?.configuredModel || ""
    });
  }, [
    activeAgentModel,
    agentConfig?.configuredModel,
    agentConfiguredModelsByProvider,
    agentConfiguredProviders,
    agentConnectedProviders,
    agentEnabledModels,
    agentHiddenModels,
    agentModelsByProvider,
    agentProviderNames
  ]);

  const agentProviderPickerCandidates = useMemo(() => {
    return buildAgentProviderPickerCandidates({
      search: agentProviderPickerSearch,
      presetProviderIds: PROVIDER_PRESETS.map((p) => p.id).filter(Boolean),
      providers: agentProviders,
      connectedProviders: agentConnectedProviders,
      providerNames: agentProviderNames,
      configProviderMap: agentGlobalConfigProviderMap,
      disabledProviders: agentDisabledProviders
    });
  }, [
    agentProviders,
    agentProviderNames,
    agentProviderPickerSearch,
    agentConnectedProviders,
    agentGlobalConfigProviderMap,
    agentDisabledProviders
  ]);

  /** 设置页外层：仅已连接（已配置）供应商 */
  const agentSettingsConfiguredProviders = useMemo(() => {
    return [...agentConnectedProviders].sort((a, b) => {
      const nameA = resolveProviderDisplayName(a);
      const nameB = resolveProviderDisplayName(b);
      return nameA.localeCompare(nameB, "zh") || a.localeCompare(b);
    });
  }, [agentConnectedProviders, agentProviderNames]);

  function getAgentModelDisplay(modelRef: string) {
    return getAgentModelDisplayInfo({
      modelRef,
      modelsByProvider: agentModelsByProvider,
      providerNames: agentProviderNames,
      modelNamesByProvider: agentModelNamesByProvider,
      configuredModelNamesByProvider: agentConfiguredModelNamesByProvider
    });
  }

  function getAgentProviderSource(providerId: string): string {
    return getAgentProviderSourceFromCatalog(providerId, agentProviderSourceById);
  }

  function getAgentProviderTag(providerId: string): string {
    return getAgentProviderTagFromCatalog({
      providerId,
      providerSourceById: agentProviderSourceById,
      providerMap: agentGlobalConfigProviderMap
    });
  }
  function beginSplitDrag(kind: "sidebar" | "right" | "changes", clientX: number) {
    // 同步禁用选中：不能等 useEffect，否则 mousedown→mousemove 之间会拖蓝选中左右栏文本。
    const root = document.documentElement;
    root.classList.add("wb-split-resizing");
    root.style.setProperty("cursor", "col-resize");
    root.style.setProperty("user-select", "none");
    (root.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "none";
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "none";
    window.getSelection()?.removeAllRanges();
    const startWidth =
      kind === "sidebar" ? sidebarWidth : kind === "right" ? rightPaneWidth : changesSidebarWidth;
    setDraggingSplit({
      kind,
      startX: clientX,
      startWidth
    });
  }

  function appendAgentDebugLog(text: string, fileOnly = false) {
    const stamp = new Date().toLocaleTimeString();
    // 同步落盘到 ~/.giteam/ui-debug.log，便于离线排查会话事件链路。
    void invoke("append_ui_debug_log", { line: `[${stamp}] ${text}` }).catch(() => {});
    // fileOnly：探针专用通道。大 commit 的探针行若也进 state，会形成
    // 「commit→记日志→setState→再 commit」自反馈环（2026-12-14 实测：
    // 纯 dbg 变化的 665ms commit 循环），探针必须只落盘不进 React。
    if (fileOnly) return;
    setAgentDebugLogs((prev) => {
      const next = [...prev, `[${stamp}] ${text}`];
      if (next.length > 400) return next.slice(next.length - 400);
      return next;
    });
  }

  function indexAgentModelInfoByRef(providers: AgentProviderInfo[]): Record<string, AgentModelInfo> {
    const next: Record<string, AgentModelInfo> = {};
    for (const provider of providers) {
      for (const model of provider.models || []) {
        const ref = normalizeModelRef(`${provider.provider}/${model.modelId}`);
        if (ref) next[ref] = model;
      }
    }
    return next;
  }

  async function applyAgentModel(model: string, options?: { sessionId?: string }) {
    if (!ensureRepoSelected()) return;
    const normalized = normalizeModelRef(model);
    if (!normalized) {
      setMessage("Invalid model format, expected provider/model");
      return;
    }
    setAgentConfigBusy(true);
    try {
      const parsed = parseModelRef(normalized);
      // 多面板：模型切换落到指定面板的会话（缺省 = 聚焦面板）。
      const sid = (options?.sessionId ?? activeAgentSessionId).trim();
      // 无会话：只更新草稿预选（新建会话时写入服务端）。
      // 有会话：唯一真相是 setModel 返回的 summary → 写回 AgentChatSession。
      if (!sid) {
        selectAgentDraftModel(normalized);
        if (parsed) {
          ensureProviderExists(parsed.provider);
          setAgentModelProvider(parsed.provider);
          setAgentSelectedModel(parsed.model);
        }
      } else if (parsed) {
        ensureProviderExists(parsed.provider);
        const prevProvider = String(activeAgentSession?.provider || agentModelProvider || "").trim();
        const prevModel = String(activeAgentSession?.model || agentSelectedModel || "").trim();
        // 乐观更新会话对象（显示立刻跟上选择）。
        updateAgentSessionById(sid, (session) => ({
          ...session,
          provider: parsed.provider,
          model: parsed.model
        }));
        setAgentModelProvider(parsed.provider);
        setAgentSelectedModel(parsed.model);
        selectAgentDraftModel(normalized); // 同时记住为下次新建默认
        try {
          const updated = await agentClient.setModel(sid, parsed.provider, parsed.model);
          const serverProvider = String(updated.provider || parsed.provider).trim();
          const serverModel = String(updated.model || parsed.model).trim();
          const serverRef = normalizeModelRef(`${serverProvider}/${serverModel}`) || normalized;
          updateAgentSessionById(sid, (session) => ({
            ...session,
            provider: serverProvider,
            model: serverModel
          }));
          setAgentModelProvider(serverProvider);
          setAgentSelectedModel(serverModel);
          selectAgentDraftModel(serverRef);
          rememberAgentSavedModel(serverRef);
          const piLevel = toPiThinkingLevel(
            clampThinkingLevelToModel(
              agentSessionThinkingLevel[sid] || agentDraftThinkingLevel,
              agentModelInfoByRef[serverRef] || agentModelInfoByRef[normalized] || null
            ),
            agentModelInfoByRef[serverRef] || agentModelInfoByRef[normalized] || null
          );
          if (piLevel) await agentClient.setThinking(sid, piLevel);
        } catch (error) {
          appendAgentDebugLog(`session.setModel.error ${sid} ${String(error)}`);
          // 整段回滚到切换前的会话模型（服务端未改动）。
          updateAgentSessionById(sid, (session) => ({
            ...session,
            ...(prevProvider ? { provider: prevProvider } : { provider: undefined }),
            ...(prevModel ? { model: prevModel } : { model: undefined })
          }));
          setAgentModelProvider(prevProvider);
          setAgentSelectedModel(prevModel);
          throw new Error(`模型切换失败：${String(error instanceof Error ? error.message : error)}`);
        }
        // 切换成功：清当前会话残留的运行失败错误占位（上一 provider 的报错）。
        updateAgentSessionById(sid, (session) => {
          let changed = false;
          const messages = session.messages.map((message) => {
            if (message.role === "assistant" && Boolean(message.error) && !(message.content || "").trim()) {
              changed = true;
              return { ...message, error: "" };
            }
            return message;
          });
          return changed ? { ...session, messages } : session;
        });
      }
      const clamped = clampThinkingLevelToModel(
        sid ? (agentSessionThinkingLevel[sid] || agentDraftThinkingLevel) : agentDraftThinkingLevel,
        agentModelInfoByRef[normalized] || null
      );
      if (sid) setAgentSessionThinkingLevel((prev) => ({ ...prev, [sid]: clamped }));
      else setAgentDraftThinkingLevel(clamped);
      saveLocalString(AGENT_THINKING_SELECTION_KEY, clamped);
      setMessage(`Switched model: ${normalized}`);
    } catch (e) {
      setError(String(e));
      setMessage("Switch model failed");
    } finally {
      setAgentConfigBusy(false);
    }
  }

  function applyAgentAgent(_agentName: string) {
    // Plan/Build 模式已由 task(plan) 子 agent 替代。
  }

  async function applyAgentThinkingLevel(level: AgentThinkingLevel, options?: { sessionId?: string; modelRef?: string }) {
    // 多面板：档位落到指定面板（缺省 = 聚焦面板）；模型按面板会话解析。
    const sid = (options?.sessionId ?? activeAgentSessionId).trim();
    const targetSession = sid ? agentSessions.find((s) => s.id === sid) || null : null;
    const modelRef = options?.modelRef
      || resolveActiveAgentModel({
        activeSessionId: sid,
        sessionModelRef: modelRefFromChatSession(targetSession),
        draftModel: agentDraftModel,
        configuredModel: agentConfig?.configuredModel || "",
        savedModels: agentSavedModels,
        connectedProviders: agentConnectedProviders,
        modelsByProvider: agentModelsByProvider,
        providerNames: agentProviderNames,
        enabledModels: agentEnabledModels
      })
      || activeAgentModel;
    const modelInfo = agentModelInfoByRef[modelRef] || null;
    const next = clampThinkingLevelToModel(level, modelInfo);
    if (sid) {
      setAgentSessionThinkingLevel((prev) => ({ ...prev, [sid]: next }));
    } else {
      setAgentDraftThinkingLevel(next);
    }
    saveLocalString(AGENT_THINKING_SELECTION_KEY, next);
    setShowAgentThinkingPicker(false);
    const piLevel = toPiThinkingLevel(next, modelInfo);
    if (sid && piLevel) {
      try {
        await agentClient.setThinking(sid, piLevel);
      } catch (error) {
        appendAgentDebugLog(`session.setThinking.error ${sid} ${String(error)}`);
        setError(String(error));
        return;
      }
    }
    setMessage(`推理强度: ${thinkingLevelMeta(next).label}`);
  }

  async function refreshAgentDefinitions() {
    // pi 桌面端固定 build/plan 两种 composer agent，不再查询 opencode agent 列表。
    setAgentDefinitionsLoading(true);
    setAgentDefinitionsError("");
    try {
      const rows = AGENT_COMPOSER_AGENT_OPTIONS.map((agent): AgentDefinition => ({
        name: agent.name,
        description: agent.title,
        mode: "primary",
        native: true
      }));
      setAgentDefinitions(rows);
    } finally {
      setAgentDefinitionsLoading(false);
    }
  }

  // PR6：从后端拉取当前 session 的全部待裁决交互（permission+question），同步单一真相源。
  // 事件已实时驱动，此函数仅作会话切换/重连后的兜底对账。
  async function syncAgentInteractions(sessionIdArg: string) {
    const sid = sessionIdArg.trim();
    if (!sid) return;
    setAgentPermissionLoading(true);
    setAgentQuestionLoading(true);
    try {
      const items = await agentClient.listInteractions(sid);
      // listInteractions(sid) 已由后端投影子会话 pending 审批到父会话列表：
      // sessionId === sid 是父会话自己的卡，sessionId !== sid 是投影来的子卡，
      // 两者都必须保留，否则 busy 轮询（2.5s）会把实时刚弹出的子审批卡清掉
      // （「审批窗口一闪而逝」的根因）。这里统一补 parentSessionId 供过滤与徽标。
      const mine = items.map((item) =>
        item.sessionId && item.sessionId !== sid
          ? { ...item, parentSessionId: sid }
          : item
      );
      setAgentInteractions((prev) => {
        // 替换本 session 的交互，保留其它 session 的（多窗口场景）。
        const rest = prev.filter(
          (item) =>
            item.sessionId !== sid &&
            (!item.parentSessionId || item.parentSessionId !== sid)
        );
        const next = [...rest, ...mine];
        // 兜底对账空转防线：IPC 反序列化每次都换新引用，逐项内容比对，
        // 全等时返回 prev，2.5s 兜底轮询不再空转触发全量重渲染。
        if (
          next.length === prev.length &&
          next.every(
            (item, i) => item === prev[i] || JSON.stringify(item) === JSON.stringify(prev[i])
          )
        ) {
          return prev;
        }
        return next;
      });
    } catch (e) {
      appendAgentDebugLog(`interaction.list.error ${String(e)}`);
    } finally {
      setAgentPermissionLoading(false);
      setAgentQuestionLoading(false);
    }
  }

  async function refreshPendingPermissions(sessionIdArg = activeAgentSessionId) {
    if (!repoPath.trim()) return;
    await syncAgentInteractions(sessionIdArg);
  }

  async function ensureSessionAutoAcceptPermissions(sessionId: string, enabled: boolean) {
    await ensureSessionPermissionPreset(
      sessionId,
      permissionPresetFromAutoAccept(enabled)
    );
  }

  async function ensureSessionPermissionPreset(sessionId: string, preset: AgentPermissionPreset) {
    // 显式接收 preset：调用方在 setAgentPermissionPreset 之后同步调用本函数，
    // 此时 state 尚未更新，闭包里仍是旧值；关闭时也必须同步到后端。
    if (!repoPath.trim() || !sessionId.trim()) return;
    try {
      const applied = parseAgentPermissionPreset(
        await agentClient.setPermissionPreset(sessionId, preset)
      );
      appendAgentDebugLog(`permission.session.preset ${sessionId} preset=${applied}`);
      if (autoAcceptFromPermissionPreset(applied)) {
        // 自动放行档打开时清掉已弹出的待审批，避免还要点一遍。
        const pending = (await agentClient.listInteractions(sessionId)).filter(
          (item) => item.kind === "permission"
        );
        for (const item of pending) {
          await sendPermissionReply(item.id, "once", { silent: true });
        }
      }
    } catch (e) {
      appendAgentDebugLog(`permission.session.preset.error ${sessionId} ${String(e)}`);
      // 旧后端无 preset RPC 时回退到 auto-approve 布尔。
      try {
        await agentClient.setAutoApprove(sessionId, autoAcceptFromPermissionPreset(preset));
      } catch (fallbackError) {
        appendAgentDebugLog(`permission.session.autoApprove.error ${sessionId} ${String(fallbackError)}`);
      }
    }
  }

  async function sendPermissionReply(requestId: string, reply: AgentPermissionReply, opts?: { message?: string; silent?: boolean }) {
    if (!repoPath.trim() || !requestId.trim()) return false;
    try {
      const decisionReply: AgentInteractionReply =
        reply === "once" ? { decision: "once" }
        : reply === "always" ? { decision: "always" }
        : { decision: "reject" };
      await agentClient.replyInteraction(requestId, decisionReply);
      setAgentInteractions((prev) => prev.filter((item) => item.id !== requestId));
      appendAgentDebugLog(`permission.reply ${requestId} ${reply}`);
      if (!opts?.silent) setMessage(reply === "reject" ? "Permission rejected" : "Permission accepted");
      return true;
    } catch (e) {
      appendAgentDebugLog(`permission.reply.error ${requestId} ${String(e)}`);
      if (!opts?.silent) setError(String(e));
      return false;
    }
  }

  function openAgentModulePanel(tab: AgentModuleTab) {
    setAgentModuleTab(tab);
    setShowAgentModulePanel(true);
    if (tab === "agents") void refreshAgentDefinitions();
    if (tab === "permissions") void refreshPendingPermissions();
    if (tab === "skills") void refreshAgentSkills();
  }

  function leaveSettingsPage() {
    if (settingsMobileVisible && controlSettingsDirty && !controlServerSettingsBusy) {
      void saveControlServerSettingsIfNeeded();
    }
    setShowMobileControlDialog(false);
    setShowAgentApiDialog(false);
    setSettingsMobileVisible(false);
  }

  function openSettingsPage(section: typeof settingsInitialSection = "general") {
    if (section === "skillsmp" || section === "plugins") {
      openPluginsPage();
      return;
    }
    if (mainMode === "settings") {
      leaveSettingsPage();
    }
    setSettingsInitialSection(section);
    setNavView("settings");
    setMainMode("settings");
    setRightDrawerOpen(false);
  }

  function openPluginsPage(_tab = "runtime") {
    if (mainMode === "settings") leaveSettingsPage();
    setNavView("plugins");
    setMainMode("plugins");
    setRightDrawerOpen(false);
    if (IS_TAURI) {
      void invoke("hide_all_browser").catch(() => {});
    }
  }

  function openReposHome() {
    if (mainMode === "home") return;
    if (mainMode === "settings") leaveSettingsPage();
    setNavView(null);
    setMainMode("home");
    setRightDrawerOpen(false);
    if (IS_TAURI) {
      void invoke("hide_all_browser").catch(() => {});
    }
  }

  function handleNavSelect(id: GiteamNavId) {
    // 设置页内点击不得误切回「对话」：仅显式点轨条项才切换
    if (mainMode === "settings" && id !== "settings") leaveSettingsPage();
    setNavView(id);
    if (id === "home") {
      setMainMode("agent");
    } else if (id === "tasks") {
      setMainMode("automation");
      setRightDrawerOpen(false);
      if (IS_TAURI) {
        void invoke("hide_all_browser").catch(() => {});
      }
    } else if (id === "memory") {
      setMainMode("memory");
      setRightDrawerOpen(false);
      if (IS_TAURI) {
        void invoke("hide_all_browser").catch(() => {});
      }
    } else if (id === "plugins") {
      openPluginsPage();
    } else if (id === "stats") {
      setMainMode("stats");
      setRightDrawerOpen(false);
      if (IS_TAURI) {
        void invoke("hide_all_browser").catch(() => {});
      }
    } else if (id === "library") {
      setMainMode("library");
      setRightDrawerOpen(false);
      if (IS_TAURI) {
        void invoke("hide_all_browser").catch(() => {});
      }
    } else if (id === "settings") {
      // 已在设置内再点设置：只保持设置，不经 leave/重进，避免闪回对话选中态
      if (mainMode === "settings") {
        setNavView("settings");
        return;
      }
      openSettingsPage("general");
    }
  }

  function openRepoFromHome(repo: RepositoryEntry) {
    const latest = getVisibleRepoSessions(repo.id)[0];
    if (latest) {
      openSidebarAgentSession(repo, latest);
      return;
    }
    // 会话尚未加载：先进入仓库对话，侧栏刷新后由 bootstrap 选中/草稿。
    startDraftSessionForRepo(repo);
    if (!hasLoadedSidebarRepoSessions(repo.id) && !isRepoSessionsLoading(repo.id)) {
      void refreshSidebarRepoSessions(repo)
        .then(() => {
          const ready = getVisibleRepoSessions(repo.id)[0];
          if (ready && (draftAgentSessionRef.current || !activeAgentSessionIdRef.current)) {
            openSidebarAgentSession(repo, ready);
          }
        })
        .catch((e) => setError(String(e)));
    }
  }

  function openSessionFromHome(repo: RepositoryEntry, session: ChatSessionSummary) {
    // 首页入口打点：与侧栏点击区分（同为 openSidebarAgentSession，但首页多一次
    // Home 大子树卸载+Agent 视图挂载）。
    appendAgentDebugLog(`home.openSession ${session.id.slice(0, 8)} repo=${repo.id}`);
    openSidebarAgentSession(repo, session);
  }

  /** 看板最近会话卡入口：按 repoPath 宽松匹配（canonicalize 差异不阻断）找到仓库后走统一打开链路。 */
  function openDashboardSession(repoPath: string, session: DashboardSession) {
    const lowered = repoPath.toLowerCase();
    const repo = repos.find((entry) => entry.path.toLowerCase() === lowered);
    if (!repo) return;
    openSidebarAgentSession(repo, {
      id: session.sessionId,
      title: session.title || "未命名会话",
      createdAt: session.updatedAtMs,
      updatedAt: session.updatedAtMs,
      repoPath: session.repoPath,
      provider: session.provider,
      model: session.model,
      sessionKind: session.sessionKind,
    });
  }

  function ensureHomeRepoSessions(repo: RepositoryEntry) {
    if (hasLoadedSidebarRepoSessions(repo.id) || isRepoSessionsLoading(repo.id)) return;
    void refreshSidebarRepoSessions(repo).catch((e) => setError(String(e)));
  }

  /**
   * 会话选择的单一意图入口（用户意图通道）。全文件唯一调用 setActiveAgentSessionId 的地方。
   * 仅写：意图 token（seq）、active、draft、清除 stale 标记。不切仓库/不 bind/不 load/不动 hydration
   * ——这些副作用由各调用入口自行叠加。后台数据通道（refresh/被动同步/对齐 effect）无权调用本函数。
   */
  function selectAgentSession(
    id: string,
    reason: AgentSelectionReason,
    options?: { draft?: boolean }
  ) {
    const sid = id.trim();
    // 振荡定罪日志:active 在会话间反复横跳(每秒 preset/加载风暴)时,此行区分
    // 用户点击 vs 某个 effect 自动拨动(reason+前后 sid 直接给出调用方指纹)。
    appendAgentDebugLog(
      `session.select ${sid || "-"} reason=${reason} prev=${activeAgentSessionIdRef.current || "-"}`
    );
    // seq 即时从 ref 读取（不依赖闭包），防止多入口并发写入导致序号回退。
    agentSelectionIntentRef.current = {
      seq: (agentSelectionIntentRef.current?.seq ?? 0) + 1,
      sessionId: sid,
      reason,
      at: Date.now(),
    };
    // 任何新的用户显式意图都表明选中是新鲜的，清除后台对账置起的 stale 提示。
    setAgentActiveSessionStale(false);
    setActiveAgentSessionId(sid);
    // 同步写 ref：点「新对话」后立刻发送时，不能等 useEffect，否则会误用旧 active 去发送。
    activeAgentSessionIdRef.current = sid;
    if (options?.draft === undefined) {
      // 选中具体会话时默认关闭草稿态；清空选中（sid=""）时不擅自动 draft，由调用方决定。
      if (sid) {
        setDraftAgentSession(false);
        draftAgentSessionRef.current = false;
      }
    } else {
      setDraftAgentSession(options.draft);
      draftAgentSessionRef.current = options.draft;
    }
    // 切换会话后默认进入输入态，方便直接打字。
    focusAgentComposer();
  }

  // ── 多面板：聚焦/开关/停靠面板 API ─────────────────────────────────────────
  /** 行优先扁平面板列表（事件回调里同步读，不等 state 提交）。 */
  function panelSessionsRefSynced(): string[] {
    return flatAgentPanelColumns(agentPanelColumnsRef.current);
  }

  /** 点击面板只切聚焦，不抢输入框焦点（读/滚动/选中文本不被打断）。 */
  function setFocusedAgentSession(sid: string) {
    const trimmed = sid.trim();
    const panels = panelSessionsRefSynced();
    const idx = panels.indexOf(trimmed);
    if (idx < 0) return;
    if (activeAgentSessionIdRef.current.trim() === trimmed) return;
    focusedAgentPanelIndexRef.current = idx;
    agentSelectionIntentRef.current = {
      seq: (agentSelectionIntentRef.current?.seq ?? 0) + 1,
      sessionId: trimmed,
      reason: "click",
      at: Date.now(),
      source: "panel",
    };
    setAgentActiveSessionStale(false);
    activeAgentSessionIdRef.current = trimmed;
    setActiveAgentSessionId(trimmed);
    const isDraft = !trimmed;
    if (draftAgentSessionRef.current !== isDraft) {
      draftAgentSessionRef.current = isDraft;
      setDraftAgentSession(isDraft);
    }
  }

  /** 提交行布局 + 聚焦跟随（保持「activeAgentSessionId ≡ 聚焦面板会话」不变式）。 */
  function commitAgentPanelColumns(next: string[][], focusFlatIdx: number) {
    agentPanelColumnsRef.current = next;
    const flat = flatAgentPanelColumns(next);
    focusedAgentPanelIndexRef.current = Math.min(Math.max(focusFlatIdx, 0), flat.length - 1);
    setAgentPanelColumns(next);
  }

  /** 追加一个面板 sid：在聚焦面板所在列的右侧开新列（VS Code「新建组」同款，
   * 侧栏连续点开会话=横排一列列铺开；同列纵向堆叠交给 dock 拖拽的 top/bottom）。 */
  function appendAgentPanelSid(sid: string): boolean {
    const columns = agentPanelColumnsRef.current;
    const flat = flatAgentPanelColumns(columns);
    if (flat.length >= AGENT_PANEL_MAX) {
      setMessage(`最多同时打开 ${AGENT_PANEL_MAX} 个会话面板`);
      return false;
    }
    const slot = agentPanelSlotAtFlatIndex(columns, focusedAgentPanelIndexRef.current)
      ?? { col: columns.length - 1, row: 0 };
    const next = [...columns];
    next.splice(slot.col + 1, 0, [sid]);
    const flatAfter = flatAgentPanelColumns(next);
    commitAgentPanelColumns(next, flatAfter.indexOf(sid));
    return true;
  }

  /** 把当前聚焦面板切成另一会话（侧栏点击走 selectAgentSession 后由对账 effect 落到这里）。 */
  function openAgentSessionInNewPanel(sid: string): boolean {
    const trimmed = sid.trim();
    if (!trimmed) return false;
    const panels = panelSessionsRefSynced();
    if (panels.includes(trimmed)) {
      setFocusedAgentSession(trimmed);
      return true;
    }
    // 唯一面板还是「新会话」草稿时视为待填充：替换而非追加——点开第一个会话
    // 不应凭空多出一栏空白草稿；想保留草稿栏再开会话，先点「+」即可。
    if (panels.length === 1 && !panels[0].trim()) {
      commitAgentPanelColumns([[trimmed]], 0);
      return true;
    }
    return appendAgentPanelSid(trimmed);
  }

  /** 新开一个「新会话」草稿面板；已有草稿面板则聚焦它（草稿面板全局最多一个）。 */
  function openAgentDraftPanel(): boolean {
    const panels = panelSessionsRefSynced();
    if (panels.includes("")) {
      setFocusedAgentSession("");
      return true;
    }
    if (!appendAgentPanelSid("")) return false;
    selectAgentSession("", "draft-clear", { draft: true });
    return true;
  }

  /** 侧栏会话行单击：多窗口开启时已开面板→聚焦/未开→新开面板（达上限回退替换聚焦）；
   *  关闭（默认）= 旧单窗口模式，只走 openSidebarAgentSession（selectAgentSession →
   *  对账 effect 把会话换进当前面板），行为与历史一致。
   * 之所以并进单击而非双击：双击必先触发 click，对账 effect 已把会话换进聚焦面板，
   * 双击到达时 openAgentSessionInNewPanel 只会命中「已打开」分支——双击交互天然失效。 */
  function openSessionFromSidebar(repo: RepositoryEntry, session: ChatSessionSummary) {
    if (generalSettings.multiWindowEnabled) {
      openAgentSessionInNewPanel(session.id);
    }
    openSidebarAgentSession(repo, session);
  }

  /** 按会话 id 摘面板（会话被归档/删除时的显式入口；面板数组内容不反推删除）。 */
  function removeAgentPanelSid(sid: string) {
    const trimmed = sid.trim();
    if (!trimmed) return;
    const index = panelSessionsRefSynced().indexOf(trimmed);
    if (index >= 0) closeAgentPanel(index);
  }

  /** 拖拽停靠：源面板落到目标槽位的 zone（边缘带=左右新列/上下等宽插入，中央=交换两格）。
   * 聚焦跟随被拖面板落到的新位置；rrp 只管尺寸，排布全由列数组表达。 */
  function dockAgentPanel(srcSid: string, slot: AgentPanelSlot, zone: AgentDockZone) {
    const src = srcSid.trim();
    const rows = agentPanelColumnsRef.current;
    const flat = flatAgentPanelColumns(rows);
    const srcFlatIdx = flat.indexOf(src);
    if (srcFlatIdx < 0) return;
    const srcSlot = agentPanelSlotAtFlatIndex(rows, srcFlatIdx);
    if (!srcSlot) return;
    // 拖回自己面板上：无意义，直接忽略。
    if (srcSlot.row === slot.row && srcSlot.col === slot.col) return;
    const next = dockAgentPanelColumns(agentPanelColumnsRef.current, src, slot, zone);
    const nextFlat = flatAgentPanelColumns(next);
    const newIdx = nextFlat.indexOf(src);
    commitAgentPanelColumns(next, newIdx >= 0 ? newIdx : focusedAgentPanelIndexRef.current);
    setFocusedAgentSession(src);
  }

  function closeAgentPanel(index: number) {
    const columns = agentPanelColumnsRef.current;
    const flat = flatAgentPanelColumns(columns);
    if (index < 0 || index >= flat.length || flat.length <= 1) return;
    const closedSid = flat[index];
    const slot = agentPanelSlotAtFlatIndex(columns, index);
    if (!slot) return;
    const next = columns
      .map((col, c) => (c === slot.col ? col.filter((_, r) => r !== slot.row) : col))
      .filter((col) => col.length > 0);
    if (next.length === 0) next.push([""]);
    // 聚焦修正：删的是聚焦面板→落相邻（列优先）；删的是其前面板→扁平 index 前移一位。
    let focusIdx = focusedAgentPanelIndexRef.current;
    if (focusIdx === index) focusIdx = Math.min(index, next.flat().length - 1);
    else if (focusIdx > index) focusIdx -= 1;
    commitAgentPanelColumns(next, focusIdx);
    const closedTrimmed = closedSid.trim();
    if (closedTrimmed) {
      // 面板关掉即弃草稿：输入框文本/附件是面板级工作台状态，不跨面板漂移。
      setAgentPromptInputBySession((prev) => {
        if (!(closedTrimmed in prev)) return prev;
        const { [closedTrimmed]: _drop, ...rest } = prev;
        return rest;
      });
      setAgentImageAttachmentsBySession((prev) => {
        if (!(closedTrimmed in prev)) return prev;
        const { [closedTrimmed]: _drop, ...rest } = prev;
        return rest;
      });
    }
    const focusSid = flatAgentPanelColumns(next)[focusedAgentPanelIndexRef.current] || "";
    if (focusSid !== activeAgentSessionIdRef.current.trim()) {
      // 落到草稿面板时必须带 draft 态：否则 active="" 而 draftAgentSession=false，
      // 草稿 UI（标题/空态/composer 语义）不出现。
      selectAgentSession(focusSid, "neighbor", focusSid ? undefined : { draft: true });
    }
  }

  function ensureActiveAgentSession(): string {
    if (draftAgentSession) return "";
    const current = activeAgentSessionId.trim();
    if (current && agentSessions.some((s) => s.id === current)) return current;
    // 绝不回落到列表第一条：空选中/失效选中时若误用 sessions[0]，会把新消息打进别人的会话。
    return "";
  }

  /** 发送瞬间用 ref 解析目标会话，避免 draft/active 的 setState 尚未提交时读到旧闭包。 */
  function resolvePromptTargetSessionId(): string {
    if (draftAgentSessionRef.current) return "";
    const current = activeAgentSessionIdRef.current.trim();
    if (current && agentSessionsRef.current.some((s) => s.id === current)) return current;
    return "";
  }

  function updateActiveAgentSession(
    updater: (session: AgentChatSession) => AgentChatSession
  ) {
    const id = ensureActiveAgentSession();
    setAgentSessions((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  }

  function updateAgentSessionById(sessionId: string, updater: (session: AgentChatSession) => AgentChatSession) {
    setAgentSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
  }

  /** 手机/HTTP 远程 run：把权威消息写入对应会话（可 upsert），不依赖「当前是否打开该会话」。 */
  async function applyRemoteAgentSessionSnapshot(
    sessionId: string,
    opts?: { repoPath?: string; reason?: string }
  ) {
    const sid = sessionId.trim();
    if (!sid) return;
    // 子会话绝不进主列表/侧栏：远程事件通道（手机/云端 run）终态会触发权威快照，
    // 若不拦截，applyRemoteAgentSessionSnapshot 里的 upsertSidebarAgentSession 会把
    // 子会话短暂写入侧栏（完成后 list 对账又清掉 → 「闪现又消失」）。
    if (subagentSessionIdsRef.current.has(sid)) return;
    const eventRepoPath = String(opts?.repoPath || "").trim();
    const currentPath = normalizeWorkspacePath(repoPath);
    const sameWorkspace =
      !eventRepoPath || !currentPath || normalizeWorkspacePath(eventRepoPath) === currentPath;
    // 归属判定以事件 repoPath 为准：解析不到对应项目（库根投递会话/已删项目残留）
    // 时绝不回落 selectedRepo——回落会把异工作区会话 upsert 进当前项目侧栏列表
    // （任务结束后 refreshSidebarRepoSessions 又按 repoPath 洗掉 = 「闪现又消失」）。
    // 这类会话归属系统分组（refreshSidebarSystemSessions 管理侧栏行），此处直接跳过。
    const targetRepo = eventRepoPath
      ? (repos.find((repo) => normalizeWorkspacePath(repo.path) === normalizeWorkspacePath(eventRepoPath)) || null)
      : selectedRepo;
    appendAgentDebugLog(
      `session.remote.sync sid=${sid} reason=${opts?.reason || "event"} sameWorkspace=${sameWorkspace ? 1 : 0}`
    );
    try {
      // 丢掉中途拉取的「仅有用户消息」缓存/inflight，否则终态会复用旧 Promise，桌面看不到回复。
      agentMessageCache.invalidate(eventRepoPath || repoPath, sid);
      if (sameWorkspace) {
        await refreshAgentSessions().catch(() => {});
      } else if (targetRepo) {
        await refreshSidebarRepoSessions(targetRepo, { silent: true }).catch(() => {});
      }
      const page = await fetchAgentDetailedMessagePage(
        sid,
        "",
        200,
        Date.now(),
        eventRepoPath || repoPath
      );
      setAgentDetailsByMessageId((prev) => {
        const next = { ...prev, ...page.detailsById };
        agentDetailsByMessageIdRef.current = next;
        return next;
      });
      const firstUser = page.items.find((item) => item.role === "user" && String(item.content || "").trim());
      const title =
        clipAgentSessionTitle(firstUser?.content) ||
        `Session ${sid.slice(0, 8)}`;
      const currentSession = agentSessionsRef.current.find((session) => session.id === sid);
      const coldStart = !(currentSession?.loaded || (currentSession?.messages?.length || 0) > 0);
      if (currentSession && currentSession.messages.length > 0 && page.items.length === 0) {
        // 服务端拉空但本地有消息：几乎必然是读取异常而非会话真空。空表替换会
        // 把本地 user 消息全清掉（回补只保 assistant），表现为「暂停后只剩
        // assistant 行」——跳过本次对账保留现状。
        appendAgentDebugLog(
          `session.remote.snapshot sid=${sid} server empty, keep local ${currentSession.messages.length}`
        );
        return;
      }
      const nextSession: AgentChatSession = {
        id: sid,
        title,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: page.items,
        turnStart: 0,
        loaded: true,
        nextCursor: undefined,
        hasMore: false
      };
      if (sameWorkspace) {
        // updater 必须纯函数：并发渲染被打断重试时 updater 反复执行，里面调
        // setState（appendAgentDebugLog）= render-phase setState × 重试次数 →
        // Maximum update depth exceeded（实证）。归并与日志都移到调度前，
        // 以 agentSessionsRef 同步镜像取本地时间线（coldStart 本就取自它，
        // 与 prev 合并反而存在不一致窗口）；不存在时乐观插入保持幂等守卫。
        const existing = agentSessionsRef.current.find((session) => session.id === sid);
        if (existing) {
          // 终态/首包对账时服务端 JSONL 可能落后于本地流式状态（abort 回滚 /
          // write-behind 未落盘）：以本地时间线为骨架归并——服务端缺失的
          // assistant 原位保留（正文同 id 取更长方），否则 run.failed 对账会把
          // 已输出内容清空、或把保留行挪到暂停后新发消息之后造成时序错乱
          // （2026-11-10 / 2026-11-12 实证）。
          // DSH 语义：冷启动才整表归并；会话中途保持 live 为事实源，只尾部对账，
          // history 的 user 行永不并排进时间线（2026-11-24 暂停双 user 根修）。
          const nextMessages = coldStart
            ? mergeHistoryWithLiveTimeline(
                page.items,
                existing.messages,
                {
                  serverIdByLocalId: agentServerMessageIdByLocalIdRef.current,
                  // 与 loadAgentSessionMessages 同判据：reasoning-only / retry / failure
                  // 保留行不算空白，不能被对账过滤掉（含 retry-pending 映射键）。
                  hasLiveParts: messageHasVisibleLiveParts
                }
              )
            : reconcileLiveTimelineFromHistory(existing.messages, page.items, {
                serverIdByLocalId: agentServerMessageIdByLocalIdRef.current,
                hasLiveParts: messageHasVisibleLiveParts
              }).messages;
          appendAgentDebugLog(
            `session.remote.snapshot sid=${sid} reason=${opts?.reason || "event"} ` +
            `server=${page.items.length} local=${existing.messages.length} merged=${nextMessages.length}`
          );
          setAgentSessions((prev) =>
            prev.map((session) =>
              session.id === sid
                ? {
                    ...session,
                    title: session.title.trim() || title,
                    messages: nextMessages,
                    loaded: true,
                    nextCursor: undefined,
                    hasMore: false,
                    updatedAt: Date.now()
                  }
                : session
            )
          );
        } else {
          setAgentSessions((prev) => (prev.some((session) => session.id === sid) ? prev : [nextSession, ...prev]));
        }
      }
      if (targetRepo?.id) {
        const cached = agentSessionsRef.current.find((session) => session.id === sid);
        upsertSidebarAgentSession(targetRepo.id, {
          ...(sameWorkspace && cached ? cached : nextSession),
          title: (sameWorkspace && cached?.title.trim()) || title,
          messages: page.items,
          loaded: true,
          updatedAt: Date.now()
        });
      }
      void syncAgentInteractions(sid).catch(() => {});
    } catch (error) {
      appendAgentDebugLog(`session.remote.sync.error sid=${sid} ${String(error)}`);
    }
  }

  /** 收集 message id + mapped（含 retry-pending）上的 live/details parts，供 phase 判定。 */
  function collectAssistantPartsForPhase(messageId: string): AgentDetailedPart[] {
    const mid = String(messageId || "").trim();
    if (!mid) return [];
    const ids = [mid];
    const mapped = String(agentServerMessageIdByLocalIdRef.current[mid] || "").trim();
    if (mapped && mapped !== mid) ids.push(mapped);
    const out: AgentDetailedPart[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      for (const part of agentLivePartsByServerMessageIdRef.current[id] || []) {
        const pid = String((part as { id?: string }).id || "").trim() || `${id}:${out.length}`;
        if (seen.has(pid)) continue;
        seen.add(pid);
        out.push(part);
      }
      for (const part of agentDetailsByMessageIdRef.current[id]?.parts || []) {
        const pid = String((part as { id?: string }).id || "").trim() || `detail:${id}:${out.length}`;
        if (seen.has(pid)) continue;
        seen.add(pid);
        out.push(part);
      }
    }
    return out;
  }

  /** DSH：末尾 assistant 是否仍可 remap（phase !== settled）。 */
  function canRemapOpenAssistantPlaceholder(last: AgentChatMessage | undefined): boolean {
    if (!last || last.role !== "assistant") return false;
    return canRemapAssistantPlaceholder(last, collectAssistantPartsForPhase(last.id));
  }

  /** DSH：新 user 是否可插到该助手前（phase === open）。 */
  function canInsertBeforeAssistantMessage(messageId: string): boolean {
    const mid = String(messageId || "").trim();
    if (!mid) return true;
    const session = agentSessionsRef.current.find((row) =>
      row.messages.some((msg) => msg.id === mid)
    );
    const msg = session?.messages.find((row) => row.id === mid);
    return canInsertUserBeforeAssistant(msg || { id: mid }, collectAssistantPartsForPhase(mid));
  }

  function migrateRemoteLiveParts(fromId: string, toId: string) {
    const from = String(fromId || "").trim();
    const to = String(toId || "").trim();
    if (!from || !to || from === to) return;
    commitAgentLiveParts((prev) => {
      const pending = prev[from];
      if (!pending?.length) return prev;
      const existing = prev[to] || [];
      const merged = [...existing];
      for (const part of pending) {
        const id = String((part as { id?: string }).id || "").trim();
        if (!id || merged.some((item) => String((item as { id?: string }).id || "") === id)) continue;
        merged.push(part);
      }
      const next = { ...prev, [to]: merged };
      delete next[from];
      return next;
    });
    setAgentDetailsByMessageId((prev) => {
      const detail = prev[from];
      if (!detail) return prev;
      const next = { ...prev, [to]: prev[to] || detail };
      delete next[from];
      agentDetailsByMessageIdRef.current = next;
      return next;
    });
  }

  /** 手机远程 run 的流式事件：直接写会话气泡/live parts（落盘轮询拿不到 delta）。 */
  function applyRemoteAgentLiveEvent(envelope: {
    sessionId?: string;
    runId?: string;
    event?: {
      type?: string;
      messageId?: string;
      index?: number;
      delta?: string;
      partial?: string;
      message?: AgentMessage;
      toolCallId?: string;
      toolName?: string;
      input?: unknown;
      output?: unknown;
      isError?: boolean;
      status?: string;
      error?: string | null;
      /** message.started 的角色（user 的 started 不能绑成 assistant 气泡）。 */
      role?: string;
    };
  }) {
    const sid = String(envelope.sessionId || "").trim();
    const event = envelope.event;
    if (!sid || !event) return;
    const type = String(event.type || "");

    const patchRemoteSession = (
      titleHint: string | undefined,
      updater: (session: AgentChatSession) => AgentChatSession
    ) => {
      setAgentSessions((prev) => {
        const existing = prev.find((session) => session.id === sid);
        if (existing) {
          return prev.map((session) => (session.id === sid ? updater(session) : session));
        }
        // 子会话绝不进主列表：远程事件（尤其手机/云端触发的 run）会为未知 sessionId
        // 乐观建壳，子任务完成后列表对账会把它清掉 → 「闪现又消失」。
        // 子会话跟踪表在 subagent.started 事件处理器中登记。
        if (subagentSessionIdsRef.current.has(sid)) {
          return prev;
        }
        const title =
          clipAgentSessionTitle(titleHint || "") ||
          `Session ${sid.slice(0, 8)}`;
        const created: AgentChatSession = {
          id: sid,
          title,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [],
          turnStart: 0,
          loaded: true,
          nextCursor: undefined,
          hasMore: false
        };
        return [updater(created), ...prev];
      });
    };

    const ensureRemoteAssistantBubble = (mid: string) => {
      const messageId = mid.trim();
      if (!messageId) return;
      remoteAgentServerAssistantIdBySessionRef.current[sid] = messageId;
      // 值守卫：reasoning.delta 每条都走这里，mid 未变时换引用=纯 churn（App 全量
      // commit 660ms/次的构成之一，Profiler 实测）。
      setAgentStreamingAssistantIdBySession((prev) => (prev[sid] === messageId ? prev : { ...prev, [sid]: messageId }));
      patchRemoteSession(undefined, (session) => {
        if (session.messages.some((item) => item.id === messageId)) {
          // 气泡已在：loaded 终态不变就保持原引用（updatedAt 心跳由 delta 分支节流）。
          return session.loaded ? session : { ...session, loaded: true };
        }
        const last = session.messages[session.messages.length - 1];
        const frozen = remoteFrozenAssistantIdsBySessionRef.current[sid];
        // 仅复用真正的空占位；已 completed / 工具 / 中止重试行绝不能改 id，
        // 否则 details/live 孤儿化，或把「已重试」吞进下一回合 → 时序错乱。
        const canRemap =
          canRemapOpenAssistantPlaceholder(last) &&
          !frozen?.has(last.id);
        if (canRemap) {
          if (last.id !== messageId) migrateRemoteLiveParts(last.id, messageId);
          return {
            ...session,
            messages: session.messages.map((item, index) =>
              index === session.messages.length - 1 ? { ...item, id: messageId } : item
            ),
            loaded: true,
            updatedAt: Date.now()
          };
        }
        return {
          ...session,
          messages: appendAssistantMessage(session.messages, {
            id: messageId,
            role: "assistant",
            content: ""
          }),
          loaded: true,
          updatedAt: Date.now()
        };
      });
    };

    const upsertRemoteToolPart = (part: AgentDetailedPart) => {
      let targetId = String(remoteAgentServerAssistantIdBySessionRef.current[sid] || "").trim();
      if (!targetId) {
        targetId = String(agentStreamingAssistantIdBySession[sid] || "").trim();
      }
      if (!targetId) return;
      const frozen = remoteFrozenAssistantIdsBySessionRef.current[sid];
      if (frozen?.has(targetId)) {
        // 已完成回合不再收新工具；等下一条 message.started 再建气泡。
        return;
      }
      upsertAgentLivePart(targetId, part);
    };

    if (
      type === "message.started" ||
      type === "message.delta" ||
      type === "reasoning.delta" ||
      type === "tool.started" ||
      type === "toolCall.started" ||
      type === "message.completed"
    ) {
      setAgentRunBusyBySession((prev) => (prev[sid] ? prev : { ...prev, [sid]: true }));
    }
    if (type === "session.status") {
      const status = String(event.status || "").trim();
      // 对齐手机：工具间隙可能短暂 idle，不能据此清 busy；终态靠 run.completed/failed。
      if (status === "running" || status === "busy") {
        setAgentRunBusyBySession((prev) => (prev[sid] ? prev : { ...prev, [sid]: true }));
      } else if (status === "aborted" || status === "failed") {
        setAgentRunBusyBySession((prev) => (prev[sid] ? { ...prev, [sid]: false } : prev));
        setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sid]: "" }));
        delete remoteAgentServerAssistantIdBySessionRef.current[sid];
        remoteFrozenAssistantIdsBySessionRef.current[sid]?.clear();
        // 待发送队列只由本地 finalize 管理；远程终态不得清队列（停止会误删跟进）。
      }
      // idle：忽略 busy 翻转（否则会在 run.completed 之后把 busy 再点着，或中途抖掉停止态）。
    }
    if (type === "run.completed" || type === "run.failed") {
      setAgentRunBusyBySession((prev) => (prev[sid] ? { ...prev, [sid]: false } : prev));
      setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sid]: "" }));
      delete remoteAgentServerAssistantIdBySessionRef.current[sid];
      remoteFrozenAssistantIdsBySessionRef.current[sid]?.clear();
    }

    if (type === "message.completed" && event.message && typeof event.message === "object") {
      const message = event.message;
      const mapped = agentMessageToChatMessage(message);
      if (!mapped) return;
      if (mapped.role === "user") {
        const toolResults = new Map();
        const detailed = agentMessageToDetailedMessage(message, toolResults);
        setAgentDetailsByMessageId((prev) => {
          const next = { ...prev, [message.id]: detailed };
          agentDetailsByMessageIdRef.current = next;
          return next;
        });
        patchRemoteSession(mapped.content, (session) => {
          const done = agentCompletedRemoteUserIdsBySessionRef.current[sid] || new Set<string>();
          if (done.has(mapped.id)) return session;
          done.add(mapped.id);
          agentCompletedRemoteUserIdsBySessionRef.current[sid] = done;

          const streamingId = String(
            remoteAgentServerAssistantIdBySessionRef.current[sid]
            || agentStreamingAssistantIdBySession[sid]
            || ""
          ).trim();
          const frozen = remoteFrozenAssistantIdsBySessionRef.current[sid];
          const liveActive = Boolean(streamingId) && !frozen?.has(streamingId);
          const committed = commitUserCompletedIntoMessages({
            sessionId: sid,
            messages: session.messages,
            mapped,
            pendingBySession: agentPendingLocalUserIdsBySessionRef.current,
            openTurnBySession: agentOpenUserTurnBySessionRef.current,
            serverIdByLocalId: agentServerMessageIdByLocalIdRef.current,
            liveAssistantId: liveActive ? streamingId : "",
            isStillOpenAssistant: (id) => canInsertBeforeAssistantMessage(id),
            onMapLocalToServer: (localUserId, serverUserId) => {
              commitAgentServerMessageIdByLocalId((prev) => (
                prev[localUserId] === serverUserId
                  ? prev
                  : { ...prev, [localUserId]: serverUserId }
              ));
            }
          });
          // 迟到重播（服务端行已在时间线且锚已收口）：放弃投递，保持现状。
          if (!committed.anchorUpdate) return session;
          return {
            ...session,
            title: session.title.trim() || clipAgentSessionTitle(mapped.content) || session.title,
            messages: committed.messages,
            loaded: true,
            updatedAt: Date.now()
          };
        });
        // 待发送队列只在 fromQueue 冲刷时 pop；这里按正文匹配会误删「同文跟进」
        //（例如首条与排队都是「你好」），队列空了但时间线不会多出一条。
        return;
      }
      if (mapped.role === "assistant") {
        const toolResults = new Map();
        const detailed = agentMessageToDetailedMessage(message, toolResults);
        setAgentDetailsByMessageId((prev) => {
          const next = { ...prev, [message.id]: detailed };
          agentDetailsByMessageIdRef.current = next;
          return next;
        });
        // 冻结本回合：后续 message.started 必须新开气泡，不能改写本 id。
        const frozen = remoteFrozenAssistantIdsBySessionRef.current[sid] || new Set<string>();
        frozen.add(message.id);
        remoteFrozenAssistantIdsBySessionRef.current[sid] = frozen;
        // 把 history 工具并入 live，避免仅有 text:* live 时整表盖掉 details 里的工具。
        const live = agentLivePartsByServerMessageIdRef.current[message.id] || [];
        const hasLiveTools = live.some((part) => {
          const partType = String((part as { type?: string }).type || "");
          return partType === "toolCall" || !!String((part as { toolCallId?: string }).toolCallId || "").trim();
        });
        if (!hasLiveTools) {
          for (const part of detailed.parts || []) {
            const partType = String((part as { type?: string }).type || "");
            if (partType === "toolCall") upsertAgentLivePart(message.id, part);
          }
        }
        patchRemoteSession(undefined, (session) => {
          const hit = session.messages.findIndex((item) => item.id === mapped.id);
          if (hit >= 0) {
            const messages = session.messages.slice();
            messages[hit] = { ...messages[hit], ...mapped };
            return { ...session, messages, loaded: true, updatedAt: Date.now() };
          }
          // 禁止把 tools 合并进「另一个」空 content assistant：那会丢 id 绑定。
          return {
            ...session,
            messages: [...session.messages, mapped],
            loaded: true,
            updatedAt: Date.now()
          };
        });
      }
      return;
    }

    if (type === "message.started") {
      const mid = String(event.messageId || "").trim();
      if (!mid) return;
      const startedRole = String(event.role || "").trim().toLowerCase();
      if (
        mid.startsWith("user-") ||
        startedRole === "user" ||
        startedRole === "tool" ||
        startedRole === "custom"
      ) {
        return;
      }
      ensureRemoteAssistantBubble(mid);
      return;
    }

    if (type === "toolCall.started") {
      const toolCallId = String(event.toolCallId || "").trim();
      if (!toolCallId) return;
      upsertRemoteToolPart(
        buildToolPart({
          toolCallId,
          toolName: event.toolName || "",
          status: "running"
        })
      );
      return;
    }

    if (type === "tool.started") {
      const toolCallId = String(event.toolCallId || "").trim();
      if (!toolCallId) return;
      upsertRemoteToolPart(
        buildToolPart({
          toolCallId,
          toolName: event.toolName || "",
          status: "running",
          input: event.input
        })
      );
      return;
    }

    if (type === "tool.progress") {
      const toolCallId = String(event.toolCallId || "").trim();
      if (!toolCallId) return;
      upsertRemoteToolPart(
        buildToolPart({
          toolCallId,
          toolName: event.toolName || "",
          status: "running",
          output: event.output
        })
      );
      return;
    }

    if (type === "tool.completed") {
      const toolCallId = String(event.toolCallId || "").trim();
      if (!toolCallId) return;
      upsertRemoteToolPart(
        buildToolPart({
          toolCallId,
          toolName: event.toolName || "",
          status: event.isError ? "error" : "completed",
          output: event.output
        })
      );
      return;
    }

    if (type === "message.delta") {
      const mid = String(event.messageId || "").trim();
      if (!mid) return;
      const snapshot = String(event.partial || "");
      const delta = String(event.delta || "");
      if (!snapshot && !delta) return;
      remoteAgentServerAssistantIdBySessionRef.current[sid] = mid;
      // 值守卫：mid 未变时保持引用（每 delta 换对象=纯 churn，见心跳表注释）。
      setAgentStreamingAssistantIdBySession((prev) => (prev[sid] === mid ? prev : { ...prev, [sid]: mid }));
      // updatedAt 心跳节流（1s）：行引用只在心跳到期时换；内容变化经 messages
      // 落地驱动渲染，不依赖 updatedAt。
      const heartbeatNow = Date.now();
      const heartbeatDue = heartbeatNow - (remoteLiveUpdatedAtHeartbeatAtRef.current[sid] || 0) > 1000;
      if (heartbeatDue) remoteLiveUpdatedAtHeartbeatAtRef.current[sid] = heartbeatNow;
      patchRemoteSession(undefined, (session) => {
        let found = false;
        let contentChanged = false;
        const messages = session.messages.map((item) => {
          if (item.id !== mid) return item;
          found = true;
          const content = snapshot || `${item.content || ""}${delta}`;
          if (content === item.content) return item;
          contentChanged = true;
          return { ...item, content };
        });
        if (!found) {
          contentChanged = true;
          messages.push({ id: mid, role: "assistant", content: snapshot || delta });
        }
        // 内容没变（重复投递/心跳外）且未到期：整行保持原引用，commit 零 diff。
        if (!contentChanged && !heartbeatDue && session.loaded) return session;
        return { ...session, messages, loaded: true, updatedAt: heartbeatDue ? heartbeatNow : session.updatedAt };
      });
      const textPartId = `text:${Number(event.index) || 0}`;
      if (snapshot) setAgentLivePartField(mid, textPartId, "text", snapshot);
      else patchAgentLivePartDelta(mid, textPartId, "text", delta);
      return;
    }

    if (type === "reasoning.delta") {
      const mid = String(event.messageId || "").trim();
      if (!mid) return;
      const snapshot = String(event.partial || "");
      const delta = String(event.delta || "");
      if (!snapshot && !delta) return;
      ensureRemoteAssistantBubble(mid);
      const reasoningPartId = `reasoning:${Number(event.index) || 0}`;
      if (snapshot) setAgentLivePartField(mid, reasoningPartId, "text", snapshot);
      else patchAgentLivePartDelta(mid, reasoningPartId, "text", delta);
    }
  }

  function beginAgentSessionHydration(sessionId: string) {
    // 加载态已纯数据派生(UI 门删除):调用点无需开门,fetch 锁由 load 入口自治。
  }

  function endAgentSessionHydration(sessionId: string) {
    // 同上;fetch 锁的释放统一在 loadAgentSessionMessages 的 finally(endFetch)。
  }

  function clearAgentSessionHydration() {
    // 同上。
  }

  function clearPendingSidebarSessionSelection() {
    pendingSidebarSessionSelectionRef.current = null;
  }

  function openSidebarAgentSession(repo: RepositoryEntry, session: ChatSessionSummary) {
    setNavView("home");
    setMainMode("agent");
    pendingSidebarSessionSelectionRef.current = { repoId: repo.id, sessionId: session.id };
    // 必须读 agentSessionsRef（同步镜像）而不是渲染闭包的 agentSessions：闭包是
    // 最后一次渲染的快照，落地晚于点击时（快照仍 loaded=false）会把已 loaded 的
    // 会话误判成待水合 → begin 后所有 load 路径被 loaded 守卫挡住 → 无人 end →
    // 单例 ref 永卡 → 永久「加载会话中」；切走再回时快照已新鲜 → end 清门 →
    // 表现为「切走再切回秒出」（2026-12-14 实锤根因）。
    const cachedSession = agentSessionsRef.current.find((item) => item.id === session.id) ?? null;
    // 远程 run 过程中会话可能已有 live 消息：直接展示，避免 hydration 卡在 getMessages 锁上转圈。
    const hasLiveMessages = Boolean(cachedSession?.messages?.length);
    const shouldHydrate =
      (selectedRepo?.id !== repo.id || !cachedSession?.loaded) && !hasLiveMessages;
    if (shouldHydrate) beginAgentSessionHydration(session.id);
    else endAgentSessionHydration(session.id);
    setAgentSessions((prev) => {
      const hit = prev.find((s) => s.id === session.id);
      if (hit) {
        // 值守卫（开源对照定罪的「多余动作」：切已打开会话不应换任何引用——
        // TanStack 结构共享/DSH 快照契约同款「unchanged keep references」）：
        // 元数据与 loaded 语义都无变化时整表返回 prev，下游 memo 链零工作。
        // title 侧栏 summary 不回写（本地标题即真相，避免列表刷新降级覆盖）。
        const loadedNext = hasLiveMessages ? true : hit.loaded;
        if (hit.createdAt === session.createdAt && hit.updatedAt === session.updatedAt && loadedNext === hit.loaded) {
          return prev;
        }
        return prev.map((s) =>
          s.id === session.id
            ? {
              ...s,
              createdAt: session.createdAt,
              updatedAt: session.updatedAt,
              loaded: loadedNext
            }
            : s
        );
      }
      return [
        {
          ...agentSessionFromSummary(session),
          loaded: false
        },
        ...prev
      ];
    });
    setAgentSessionFetchLimit(getRepoSessionFetchLimit(repo.id));
    setNewSessionTargetRepoId(repo.id);
    agentSessionsRepoIdRef.current = repo.id;
    if (selectedRepo?.id !== repo.id) setSelectedRepo(repo);
    if ((rightPaneTabRef.current === "changes" || rightPaneTabRef.current === "worktree") && !rightOptionalTabs.includes("review") && gitPaneRepo?.id !== repo.id) setGitPaneRepo(repo);
    setDraftAgentSession(false);
    selectAgentSession(session.id, "click");
    bindAgentSessionToWorkspace(session.id, repo.path, repo.name);
    // provider/model 由列表对账（refreshAgentSessions 服务端真相覆盖）维护；行上
    // 已有就不再随点击重复拉（DSH/React Query 同款：切换动作不触发 IPC）。冷会话
    // （行上缺）才拉一次补齐。
    if (!cachedSession?.provider || !cachedSession?.model) {
      void agentClient.getSession(session.id).then((summary) => {
        const provider = String(summary.provider || "").trim();
        const model = String(summary.model || "").trim();
        if (!provider || !model) return;
        updateAgentSessionById(summary.sessionId, (row) => ({ ...row, provider, model }));
        if (activeAgentSessionIdRef.current === summary.sessionId) {
          setAgentModelProvider(provider);
          setAgentSelectedModel(model);
        }
      }).catch((error) => {
        appendAgentDebugLog(`session.getModel.error ${session.id} ${String(error)}`);
      });
    }
    void loadAgentSessionMessages(session.id, repo.path).catch((e) => setError(String(e)));
  }

  /** 侧栏「系统」分组拉取：系统 agent 会话（repo 在数据目录之下）+ 认识会话。 */
  async function refreshSidebarSystemSessions() {
    // 数据目录未就绪先取：判定依赖它，绝不按「不匹配项目」反推（会把
    // 已删项目残留会话、目录形式差异的会话全部误吞进来）。
    if (!systemDataDirRef.current) {
      try {
        const dir = await fetchSystemDataDir();
        if (dir?.trim()) systemDataDirRef.current = normalizeWorkspacePath(dir);
      } catch {
        return;
      }
      if (!systemDataDirRef.current) return;
    }
    const seq = sidebarSystemSessionsRequestSeqRef.current + 1;
    sidebarSystemSessionsRequestSeqRef.current = seq;
    try {
      const listed = await agentClient.listSessions();
      if (sidebarSystemSessionsRequestSeqRef.current !== seq) return;
      // 系统会话 = 根会话（无 parent，任务子会话绝不入组）且 repoPath 在系统
      // 数据目录之下（认识一下 / 手动新建的系统会话 repo 都是 ~/.giteam），
      // 或等于资料库根（「交给 Agent」投递的资料库会话，库根不注册为项目）。
      // 巡检会话（kind="system"）在后端 list_sessions 已隐藏，不会到这里。
      const dataDir = systemDataDirRef.current;
      const libraryRoot = normalizeWorkspacePath(libraryRootRef.current);
      const onboardingId = onboardingSessionIdRef.current;
      const systemRows = listed.filter((row) => {
        if (onboardingId && row.sessionId === onboardingId) return true;
        if (String(row.parentSessionId || "").trim() || String((row as { parentId?: string }).parentId || "").trim()) return false;
        const repoPath = normalizeWorkspacePath(row.repoPath || "");
        if (!repoPath) return false;
        return repoPath.startsWith(dataDir) || (Boolean(libraryRoot) && repoPath === libraryRoot);
      });
      const mapped = systemRows
        .map((row) => {
          const summary = agentSummaryToChatSummary(row);
          if (onboardingId && summary.id === onboardingId) summary.title = "认识一下";
          // 空会话（刚建还没发首条消息）显示「新会话」，不用 id 前缀兜底；
          // 首条消息后后端派生标题，60s 轮询自动换上。
          if (!summary.title.trim() || /^Session /.test(summary.title)) summary.title = "新会话";
          return summary;
        })
        .sort(compareAgentSessionActivity)
        .map(agentSessionFromSummary);
      setSidebarSystemSessions((prev) => {
        // 60s 轮询空转防线：侧栏行只消费 id/title/updatedAt 等展示字段，
        // 指纹全等返回 prev 引用，.map() 的新数组不再把整树渲染当心跳跑。
        const fingerprint = (row: AgentChatSession) =>
          `${row.id}\u0000${row.title}\u0000${row.updatedAt}\u0000${row.provider || ""}\u0000${row.model || ""}\u0000${row.parentId || ""}\u0000${row.sessionKind || ""}`;
        if (
          prev.length === mapped.length &&
          prev.every((row, i) => fingerprint(row) === fingerprint(mapped[i]))
        ) {
          return prev;
        }
        return mapped;
      });
    } catch {
      // 静默：系统分组拉取失败不打扰用户（下次轮询重试）。
    }
  }

  /** 打开侧栏「系统」分组会话。认识会话仍走 Giteam 家目录 repo；其余不动工作区。 */
  function openSystemAgentSession(session: AgentChatSession) {
    const onboardingId = onboardingSessionIdRef.current;
    const homeRepo = onboardingId && session.id === onboardingId
      ? repos.find((repo) => normalizeWorkspacePath(repo.path) === normalizeWorkspacePath(onboardingHomePath))
      : undefined;
    if (homeRepo) {
      openSidebarAgentSession(homeRepo, session);
      return;
    }
    setNavView("home");
    setMainMode("agent");
    // 同 openSidebarAgentSession：必须读 agentSessionsRef 同步镜像，渲染闭包快照
    // 陈旧（落地晚于点击）会把已 loaded 会话误判成待水合，begin 后无人 end 永卡门。
    const cachedSession = agentSessionsRef.current.find((item) => item.id === session.id) ?? null;
    // 系统会话不切 repo、不写工作区绑定、不动新会话目标：发送只带 sessionId，
    // repo 由后端会话记录决定（系统会话的 repo 在 giteam 数据目录）。
    const hasLiveMessages = Boolean(cachedSession?.messages?.length);
    if (!hasLiveMessages && !cachedSession?.loaded) beginAgentSessionHydration(session.id);
    else endAgentSessionHydration(session.id);
    setAgentSessions((prev) => {
      const hit = prev.findIndex((item) => item.id === session.id);
      if (hit >= 0) {
        return prev.map((item) =>
          item.id === session.id
            ? { ...item, title: session.title.trim() || item.title, updatedAt: session.updatedAt }
            : item
        );
      }
      return [{ ...session, loaded: false }, ...prev];
    });
    selectAgentSession(session.id, "click");
    void loadAgentSessionMessages(session.id, repoPath || "~").catch((e) => setError(String(e)));
  }

  // 系统分组刷新：挂载即拉（判定只依赖系统数据目录，与项目表无关），认识会话
  // id 变化重拉，60s 兜底轮询（系统检查/策展产出新会话后自动出现）。
  useEffect(() => {
    void refreshSidebarSystemSessions();
    const timer = window.setInterval(() => void refreshSidebarSystemSessions(), 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onboardingSessionId]);

  /** 归档 Giteam 分组会话：移出列表 + 后端删除；active 被归档时切邻居或回草稿。 */
  async function archiveSystemAgentSession(sessionId: string) {
    const id = sessionId.trim();
    if (!id) return;
    appendAgentDebugLog(`system.session.archive requested ${id}`);
    const snapshot = sidebarSystemSessions;
    const next = snapshot.filter((session) => session.id !== id);
    setSidebarSystemSessions(next);
    setAgentSessions((prev) => prev.filter((session) => session.id !== id));
    removeAgentPanelSid(id);
    if (activeAgentSessionId === id) {
      const fallback = next[0] ?? null;
      if (fallback) {
        openSystemAgentSession(fallback);
      } else {
        clearAgentSessionHydration();
        selectAgentSession("", "delete-empty", { draft: true });
      }
    }
    try {
      await agentClient.deleteSession(id);
      setMessage("会话已归档");
    } catch (error) {
      setError(String(error));
    }
    void refreshSidebarSystemSessions();
  }

  /** 在 Giteam 数据目录新建会话（侧栏「Giteam」分组的新建入口）。 */
  async function createSystemAgentSession() {
    const dataDir = systemDataDirRef.current;
    if (!dataDir) return;
    // 模型跟随 UI 当前选中项（与项目会话一致）；缺省留给后端默认解析。
    const modelRef = parseModelRef(normalizeModelRef(activeAgentModel || agentDraftModel || ""));
    const modelInfo = agentModelInfoByRef[(activeAgentModel || agentDraftModel || "").trim()] || null;
    try {
      const createdAgent = await agentClient.createSession({
        repoPath: dataDir,
        // 会话记录与项目隔离：统一放数据目录的 sessions 子目录。
        sessionDir: `${dataDir}/sessions`,
        provider: modelRef?.provider,
        model: modelRef?.model,
        thinking: toPiThinkingLevel(activeAgentThinkingLevel, modelInfo)
      });
      const created = agentSessionFromSummary(agentSummaryToChatSummary(createdAgent));
      created.title = "新会话";
      setAgentSessions((prev) => (prev.some((item) => item.id === created.id) ? prev : [created, ...prev]));
      void refreshSidebarSystemSessions();
      openSystemAgentSession(created);
    } catch (error) {
      setError(String(error));
    }
  }

  /** 「资料 → 交给 Agent」：以资料库根为 cwd 新建会话并预填任务（资料模块 §6.3）。
   *  库根不是代码项目，不注册进侧栏项目区；资料库会话由系统分组判定（libraryRootRef）收进
   *  侧栏「Giteam」组（与系统会话同管线）。 */
  async function handoffLibraryToAgent(payload: LibraryHandoffPayload) {
    setError("");
    try {
      const root = ((await invoke<string>("library_root")) || "").trim();
      if (!root) {
        setError("资料库根目录不可用");
        return;
      }
      libraryRootRef.current = root;
      // 路径 C（§6.3）：投递到已有会话 = 切会话 + 直发。目标会话挂在库根，
      // repoPathOverride 同新建路径；目标在跑时 runAgentPrompt 自动入待发送队列。
      if (payload.targetSessionId) {
        const targetId = payload.targetSessionId;
        if (!agentSessions.some((item) => item.id === targetId)) {
          setError("目标会话不存在或已关闭");
          return;
        }
        selectAgentSession(targetId, "click");
        void runAgentPrompt({
          promptOverride: payload.prompt,
          sessionOverride: targetId,
          repoPathOverride: root,
          modelOverride: (activeAgentModel || agentDraftModel || "").trim(),
          graphRefsOverride: payload.graphRefs
        });
        setNavView("home");
        setMainMode("agent");
        return;
      }
      const modelRef = parseModelRef(normalizeModelRef(activeAgentModel || agentDraftModel || ""));
      const modelInfo = agentModelInfoByRef[(activeAgentModel || agentDraftModel || "").trim()] || null;
      const createdAgent = await agentClient.createSession({
        repoPath: root,
        provider: modelRef?.provider,
        model: modelRef?.model,
        maxToolIterations: generalSettings.maxToolIterations > 0 ? generalSettings.maxToolIterations : undefined,
        thinking: toPiThinkingLevel(activeAgentThinkingLevel, modelInfo),
        // 标题随会话创建写进后端 record：list_sessions 60s 轮询回来时不再被
        // 「空标题→新会话」规则洗掉（只写前端工作集会被后端列表整表覆盖）。
        displayTitle: payload.title?.trim() || undefined
      });
      const created = agentSummaryToChatSummary(createdAgent);
      // 标题兜底链：payload.title（目标展示名）> 后端已带 displayTitle 的 summary >
      // prompt 切片。created.title 的本地覆盖只管首帧，权威值已落 record。
      created.title = payload.title?.trim() || created.title.trim() || clipAgentSessionTitle(payload.prompt);
      created.repoPath = root;
      const next = agentSessionFromSummary(created, agentSessions.length + 1);
      next.loaded = true;
      setAgentSessions((prev) => (prev.some((item) => item.id === created.id) ? prev : [next, ...prev]));
      selectAgentSession(created.id, "new");
      // 按钮语义就是发送：直发而非停在输入框等第二次点击。runAgentPrompt 自带
      // 清草稿/提交锁/乐观气泡/事件订阅，失败时 restoreComposer 把 prompt 回填
      // 输入框（不丢字，可改可重发）。repoPathOverride=库根：库根不是项目
      // （selectedRepo 为空或指向别处），图片暂存/缓存失效/manifest/绑定全用它。
      // modelOverride：createSession 刚用它建了会话，直接显式传——启动窗口期
      // bootstrap 未拉起模型链时解析得空=投递静默失败（prompt 停输入框）。
      void runAgentPrompt({
        promptOverride: payload.prompt,
        sessionOverride: created.id,
        repoPathOverride: root,
        modelOverride: modelRef ? `${modelRef.provider}/${modelRef.model}` : (activeAgentModel || agentDraftModel || "").trim(),
        graphRefsOverride: payload.graphRefs
      });
      // 立刻刷新系统分组：新投递会话不等 60s 轮询，侧栏 Giteam 组即时出现。
      void refreshSidebarSystemSessions();
      // 项目区若有历史遗留的库根条目（「library」组），立即重摘除（不等下次
      // refreshRepositories 周期）；摘除只动项目列表，会话本体不丢。
      if (repos.some((repo) => sameRepoPath(repo.path, root))) {
        void refreshRepositories();
      }
      setNavView("home");
      setMainMode("agent");
    } catch (error) {
      setError(String(error));
    }
  }

  // ⌘F / Ctrl+F 全局打开搜索面板。Tauri webview 无原生 find 占用，安全拦截默认行为。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && (event.key === "f" || event.key === "F")) {
        event.preventDefault();
        event.stopPropagation();
        setSearchPanelOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 跨会话命中：目标会话 active 后即下发 messageId（不必等 loading 结束）。
  // 若等 loaded 才下发，loading→就绪首帧 pending 为空，wake/scrollToIndex(LAST) 会抢跑到底。
  const locateScrollMessageId = useMemo(() => {
    const direct = pendingScrollMessageId.trim();
    if (direct) return direct;
    if (!pendingScrollTarget) return "";
    if (activeAgentSessionId !== pendingScrollTarget.sessionId) return "";
    return pendingScrollTarget.messageId.trim();
  }, [pendingScrollMessageId, pendingScrollTarget, activeAgentSessionId]);

  function clearLocateRequest() {
    locateInFlightRef.current = false;
    setPendingScrollMessageId("");
    setPendingScrollTarget(null);
  }

  function handleSearchLocate(hit: SearchHit, query: string) {
    setSearchPanelOpen(false);
    setHighlightKeyword(query.trim());
    setLocateNonce((n) => n + 1);
    locateInFlightRef.current = true;
    // 定位后不应自动追底，否则 followOutput / 其它滚 LAST 会把视口再次拽走。
    setAgentAutoFollowLatest(false);
    setAgentShowJumpLatest(true);
    // 当前会话且已加载：直接定位。
    if (hit.sessionId === activeAgentSessionId && activeAgentSession?.loaded && !agentSessionLoading) {
      setPendingScrollTarget(null);
      setPendingScrollMessageId(hit.messageId);
      return;
    }
    // 先写入 pending，再切会话，确保切会话 effect 能看到定位意图。
    setPendingScrollMessageId("");
    setPendingScrollTarget({ sessionId: hit.sessionId, messageId: hit.messageId });
    const repo = repos.find((r) => normalizeWorkspacePath(r.path) === normalizeWorkspacePath(hit.repoPath)) ?? null;
    if (repo) {
      // 复用侧栏打开会话的完整范式：确保 agentSessions 占位、repo 切换、bind 一应俱全，
      // 否则 loadAgentSessionMessages 的 update 找不到目标会话、messages 写不进去。
      openSidebarAgentSession(repo, {
        id: hit.sessionId,
        title: hit.sessionTitle,
        createdAt: hit.updatedAtMs,
        updatedAt: hit.updatedAtMs
      });
    } else {
      // 命中仓库已不在列表（少见）：最小努力切换 + 绑定 + 加载。
      selectAgentSession(hit.sessionId, "click");
      bindAgentSessionToWorkspace(hit.sessionId, hit.repoPath, hit.repoName);
      void loadAgentSessionMessages(hit.sessionId, hit.repoPath).catch((e) => setError(String(e)));
    }
  }

  async function fetchAgentDetailedMessagePage(
    sessionId: string,
    before: string,
    limit: number,
    minFetchedAt = 0,
    repoPathArg = repoPath
  ) {
    const id = sessionId.trim();
    const targetRepoPath = repoPathArg.trim();
    const safeBefore = before.trim();
    const safeLimit = Math.max(2, limit);
    const cacheKey = agentMessageCache.getPageCacheKey(targetRepoPath, id, safeBefore, safeLimit);
    const cached = agentMessageCache.getPageCacheEntry(targetRepoPath, id, safeBefore, safeLimit);
    if (cached && cached.fetchedAt >= minFetchedAt) {
      appendAgentDebugLog("agent.messages page cache hit " + id);
      return cached;
    }
    const inflight = agentMessageCache.getPageInflight(cacheKey);
    if (inflight) return inflight;

    let task!: Promise<AgentMessagePageCacheEntry>;
    task = (async () => {
      // 真分页:Rust 侧 slice 后再 IPC(此前是全量拉取假装翻页,大史会话每次"翻页"
      // 都重复付出全量序列化 + JS 解析)。
      const page = await fetchSessionMessagePageWithRetry(id, safeBefore, safeLimit);
      const agentMessages = page.messages;
      const toolResults = agentToolResultsByCallId(agentMessages);
      const detailsById: Record<string, AgentDetailedMessage> = {};
      const mapped: AgentChatMessage[] = [];
      for (const message of agentMessages) {
        detailsById[message.id] = agentMessageToDetailedMessage(message, toolResults);
        if (message.role !== "user" && message.role !== "assistant") continue;
        const mappedMessage = agentMessageToChatMessage(message);
        if (mappedMessage) mapped.push(mappedMessage);
      }
      const entry: AgentMessagePageCacheEntry = {
        before: safeBefore,
        limit: safeLimit,
        items: mapped,
        detailsById,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        fetchedAt: Date.now()
      };
      // 仅当本 task 仍是当前 inflight 时写入缓存，避免被 force/invalidate 顶替后的旧请求回写脏数据。
      if (agentMessageCache.getPageInflight(cacheKey) === task) {
        agentMessageCache.setPageEntry(targetRepoPath, id, entry);
      }
      return entry;
    })().finally(() => {
      agentMessageCache.clearPageInflight(cacheKey, task);
    });
    agentMessageCache.setPageInflight(cacheKey, task);
    return task;
  }

  async function refreshSidebarRepoSessions(
    repo: RepositoryEntry,
    options?: {
      limit?: number;
      silent?: boolean;
      paging?: boolean;
    }
  ) {
    const repoId = repo.id.trim();
    const repoPathArg = repo.path.trim();
    if (!repoId || !repoPathArg) return;
    const limit = Math.max(AGENT_SESSION_PAGE_SIZE, options?.limit ?? getRepoSessionFetchLimit(repoId));
    const silent = options?.silent === true;
    const paging = options?.paging === true;
    const requestSeq = (sidebarAgentSessionRequestSeqRef.current[repoId] || 0) + 1;
    sidebarAgentSessionRequestSeqRef.current[repoId] = requestSeq;
    if (paging) {
      setSidebarAgentSessionPagingByRepo((prev) => ({ ...prev, [repoId]: true }));
    } else if (!silent) {
      setSidebarAgentSessionLoadingByRepo((prev) => ({ ...prev, [repoId]: true }));
    }
    try {
      const listed = (await agentClient.listSessions())
        .filter((session) => normalizeWorkspacePath(session.repoPath) === normalizeWorkspacePath(repoPathArg))
        .filter(isPrimaryAgentSessionSummary)
        // 认识会话归侧栏「系统」分组展示，不从任何项目列表里出。
        .filter((session) => session.sessionId !== onboardingSessionIdRef.current);
      const rows = listed
        .map(agentSummaryToChatSummary)
        // 先按活跃度排序再截断：后端分页顺序不该决定谁进第一页。
        .sort(compareAgentSessionActivity)
        .slice(0, limit + 1);
      if (sidebarAgentSessionRequestSeqRef.current[repoId] !== requestSeq) return;
      const sorted = sortAgentSessionSummaries(filterVisibleAgentSessionsForRepo(repoId, rows || []));
      const hasMore = sorted.length > limit;
      sidebarAgentSessionLoadedByRepoRef.current = {
        ...sidebarAgentSessionLoadedByRepoRef.current,
        [repoId]: true
      };
      setSidebarAgentSessionsByRepo((prev) => {
        const cachedSessions = (prev[repoId] || []).filter((session) => !isLocallyArchivedAgentSession(repoId, session.id));
        const cachedById = new Map(cachedSessions.map((item) => [item.id, item]));
        const activeById = new Map(agentSessions.map((item) => [item.id, item]));
        const mapped = sorted.slice(0, limit).map((s, i) => {
          const base = agentSessionFromSummary(s, i + 1);
          const cached = cachedById.get(base.id) || activeById.get(base.id);
          return cached && cached.title.trim() ? { ...base, title: cached.title } : base;
        });
        if (!paging) return { ...prev, [repoId]: mapped };

        const mappedById = new Map(mapped.map((item) => [item.id, item]));
        const kept = cachedSessions
          .map((session) => mappedById.get(session.id))
          .filter((session): session is AgentChatSession => Boolean(session));
        const keptIds = new Set(kept.map((session) => session.id));
        const appended = mapped.filter((session) => !keptIds.has(session.id));
        return { ...prev, [repoId]: [...kept, ...appended] };
      });
      sidebarAgentSessionFetchLimitByRepoRef.current = {
        ...sidebarAgentSessionFetchLimitByRepoRef.current,
        [repoId]: limit
      };
      setSidebarAgentSessionFetchLimitByRepo((prev) => ({ ...prev, [repoId]: limit }));
      setSidebarAgentSessionHasMoreByRepo((prev) => ({ ...prev, [repoId]: hasMore }));
    } finally {
      if (paging && sidebarAgentSessionRequestSeqRef.current[repoId] === requestSeq) {
        setSidebarAgentSessionPagingByRepo((prev) => ({ ...prev, [repoId]: false }));
      } else if (!silent && sidebarAgentSessionRequestSeqRef.current[repoId] === requestSeq) {
        setSidebarAgentSessionLoadingByRepo((prev) => ({ ...prev, [repoId]: false }));
      }
    }
  }

  async function loadMoreSidebarRepoSessions(repo: RepositoryEntry) {
    const repoId = repo.id.trim();
    if (!repoId) return;
    if (sidebarAgentSessionLoadingByRepo[repoId] || sidebarAgentSessionPagingByRepo[repoId]) return;
    const nextLimit = getRepoSessionFetchLimit(repoId) + AGENT_SESSION_PAGE_SIZE;
    await refreshSidebarRepoSessions(repo, { limit: nextLimit, paging: true });
    if (repoId === selectedRepo?.id) {
      setAgentSessionFetchLimit(nextLimit);
      await refreshAgentSessions(nextLimit);
    }
  }

  /** 编辑器工作集语义：多面板开着的会话行必须常驻 agentSessions。列表刷新/切仓库的
   * mapped 只覆盖当前仓库，直接整表替换会把面板里其他仓库的会话洗掉——面板随即变
   * 空壳（渲染/水合全查不到），再点又被误判已删除。此处把面板会话并回工作集。 */
  function withOpenPanelWorkset(mapped: AgentChatSession[]): AgentChatSession[] {
    const panels = panelSessionsRefSynced();
    if (panels.length <= 1) return mapped;
    const inMapped = new Set(mapped.map((s) => s.id));
    const extras: AgentChatSession[] = [];
    for (const panelSid of panels) {
      const sid = panelSid.trim();
      if (!sid || inMapped.has(sid)) continue;
      const row = agentSessionsRef.current.find((s) => s.id === sid);
      if (row && !extras.some((s) => s.id === sid)) extras.push(row);
    }
    return extras.length > 0 ? [...extras, ...mapped] : mapped;
  }

  async function refreshAgentSessions(
    limitArg?: number
  ): Promise<{ mapped: AgentChatSession[]; empty: boolean }> {
    if (!ensureRepoSelected()) return { mapped: [], empty: true };
    const repoIdAtRequest = selectedRepo?.id || "";
    const pendingAtRequest = pendingSidebarSessionSelectionRef.current;
    const limit = Math.max(AGENT_SESSION_PAGE_SIZE, limitArg ?? agentSessionFetchLimit);
    appendAgentDebugLog("session.list requested");
    const listed = (await agentClient.listSessions())
      .filter((session) => normalizeWorkspacePath(session.repoPath) === normalizeWorkspacePath(repoPath))
      .filter(isPrimaryAgentSessionSummary);
    const rows = listed
      .map(agentSummaryToChatSummary)
      // 先按活跃度排序再截断：后端分页顺序不该决定谁进第一页。
      .sort(compareAgentSessionActivity)
      .slice(0, limit);
    const visibleRows = filterVisibleAgentSessionsForRepo(repoIdAtRequest, rows || []);
    if (!visibleRows || visibleRows.length === 0) {
      appendAgentDebugLog("session.list empty");
      agentSessionsRepoIdRef.current = selectedRepo?.id || "";
      // 空列表：后台数据通道无权清空用户选中或擅自进入草稿态。仅按 pending 补入列表数据；
      // 是否进入草稿交由 bootstrap（仅末轮）决定。
      const pendingForEmptyRepo = pendingAtRequest && pendingAtRequest.repoId === repoIdAtRequest ? pendingAtRequest : null;
      if (pendingForEmptyRepo) {
        const sidebarHit = (sidebarAgentSessionsByRepo[repoIdAtRequest] || []).find((session) => session.id === pendingForEmptyRepo.sessionId);
        const cachedHit = agentSessions.find((session) => session.id === pendingForEmptyRepo.sessionId);
        const pendingSession = sidebarHit || cachedHit;
        if (pendingSession) {
          const rescued = [{ ...agentSessionFromSummary(pendingSession), loaded: false }];
          setAgentSessions(withOpenPanelWorkset(rescued));
          pendingSidebarSessionSelectionRef.current = null;
          return { mapped: rescued, empty: false };
        }
      }
      // 空列表=当前 repo 暂无会话，不是「其他 repo 的会话已删除」：工作集并回
      // 全部行（同下方 restored 语义），否则切空 repo 会把上一 repo 已加载的
      // 会话整批洗掉（跨 repo 横跳同病）。草稿态由 bootstrap 末轮显式判定，
      // 不依赖「行不在列表」。updater 纯函数读 prev（防调度时快照回滚同步落地）；
      // 返回值用镜像近似（updater 渲染期惰性执行，eager 求值可能被跳过）。
      setAgentSessions((prev) => withOpenPanelWorkset([...prev]));
      return { mapped: [...agentSessionsRef.current], empty: true };
    }
    appendAgentDebugLog(`session.list loaded ${visibleRows.length}`);
    // 列表锚定：保留已有会话的相对顺序仅合并元数据；新会话按活动时间降序头部追加。
    // 避免 passive-sync 每轮全排序重排导致用户失位，也消除「自动跳会话」的排序温床。
    const prevList = agentSessionsRef.current;
    const incomingById = new Map(visibleRows.map((s) => [s.id, s] as const));
    const preserved = prevList
      .filter((s) => incomingById.has(s.id))
      .map((s) => {
        const freshRow = incomingById.get(s.id)!;
        const title = s.title.trim() || freshRow.title;
        const createdAt = freshRow.createdAt;
        // updatedAt 单调化：catalog 值可能比本地事件刚盖的新值旧（跨 repo
        // bootstrap 的 catalog 滞后），倒写会白白换行引用触发全量重渲染。
        const updatedAt = Math.max(freshRow.updatedAt || 0, s.updatedAt || 0) || freshRow.updatedAt;
        const provider = freshRow.provider || s.provider;
        const model = freshRow.model || s.model;
        // 等值守卫（DSH unchanged-keep-references 语义）：合并内容没变就保持
        // 行引用——每 30s/1.5s 的列表刷新从「整表换对象」降为多数轮次零替换，
        // 下游行级 memo 全部命中。
        if (
          title === s.title &&
          createdAt === s.createdAt &&
          updatedAt === s.updatedAt &&
          provider === s.provider &&
          model === s.model
        ) {
          return s;
        }
        return {
          ...s,
          title,
          createdAt,
          updatedAt,
          ...(provider !== s.provider ? { provider } : {}),
          ...(model !== s.model ? { model } : {}),
        };
      });
    const freshRows = sortAgentSessionSummaries(visibleRows.filter((s) => !prevList.some((p) => p.id === s.id))).map((s, i) => agentSessionFromSummary(s, i + 1));
    let mappedBase = [...freshRows, ...preserved];
    const pendingForRepo = pendingAtRequest && pendingAtRequest.repoId === repoIdAtRequest ? pendingAtRequest : null;
    if (pendingForRepo && !mappedBase.some((session) => session.id === pendingForRepo.sessionId)) {
      const sidebarHit = (sidebarAgentSessionsByRepo[repoIdAtRequest] || []).find((session) => session.id === pendingForRepo.sessionId);
      const cachedHit = agentSessions.find((session) => session.id === pendingForRepo.sessionId);
      const pendingSession = sidebarHit || cachedHit;
      if (pendingSession) {
        mappedBase = [pendingSession, ...mappedBase];
      }
    }
    // 用户当前手选的会话即使不在本次 list 结果里（后端分页/延迟/排序差异），
    // 只要上一轮缓存或 sidebar 持久记录仍认得它，就补进列表——否则被动刷新
    // （passive-sync 每 1.5s/5s 触发一次）会让重选回退到 workspace 绑定会话或
    // 列表首个，表现为「点会话一、几秒后自动跳到会话二」。
    const activeIdForRescue = activeAgentSessionId;
    if (activeIdForRescue && !mappedBase.some((session) => session.id === activeIdForRescue)) {
      const cachedHit = agentSessions.find((session) => session.id === activeIdForRescue);
      if (cachedHit) {
        mappedBase = [cachedHit, ...mappedBase];
      } else {
        const sidebarHit = (sidebarAgentSessionsByRepo[repoIdAtRequest] || []).find((session) => session.id === activeIdForRescue);
        if (sidebarHit) {
          mappedBase = [agentSessionFromSummary(sidebarHit), ...mappedBase];
        }
      }
    }
    agentSessionsRepoIdRef.current = repoIdAtRequest;
    // restored 哨兵日志：用镜像 ref 近似读数（updater 内禁 setState——render-phase
    // setState × 并发重试 = Maximum update depth，2026-12-11 实证）。读数可能比
    // 提交时刻略旧，哨兵语义足够。
    const droppedRowsForLog = prevList.filter((s) => !mappedBase.some((m) => m.id === s.id));
    if (droppedRowsForLog.length > 0) {
      appendAgentDebugLog(
        `session.list restored tag=${agentWindowTagRef.current} repoAtRequest=${repoIdAtRequest} kept=${droppedRowsForLog.length} ids=${droppedRowsForLog.map((s) => s.id.slice(0, 8)).join(",")}`
      );
    }
    // 提交必须走 updater 形式（2026-12-14 探针 16:20:48 实锤）：值形式携带的是调度
    // 时构造的数组快照——落地改同步后，若 refresh 在 fetch 落地之后提交，快照里的
    // 行对象还是镜像 ref 读到的旧引用（镜像 useEffect 在 commit 后才更新），后提交
    // 的整表覆盖会把同步落地（loaded/messages）回滚 → 永久「加载会话中」复活。
    // updater 形式基于提交时最新 prev 做行合并/并回，与落地写天然串行化。
    setAgentSessions((prev) => {
      const cacheNow = new Map(prev.map((s) => [s.id, s] as const));
      const mapped = mappedBase.map((session) => {
        const cached = cacheNow.get(session.id);
        return cached
          ? {
            ...cached,
            title: cached.title.trim() || session.title,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            ...(session.provider ? { provider: session.provider } : {}),
            ...(session.model ? { model: session.model } : {}),
          }
          : session;
      });
      // 工作集语义（同日探针实锤「大多数会话卡加载中」第一根因）：列表刷新只增改、
      // 不删。本轮 list 只代表 repoIdAtRequest 的视图（limit 截断、其他 repo 不在
      // 查询范围），prev 里被挤掉的行并非已删除——整表替换会洗掉它们的工作集状态
      // （loaded/messages）：跨 repo 横跳时上一 repo 的已加载会话整批消失 → 切回
      // 全部重新水合。显式删除走 archive/remove 的专属 setState，不经过这里；侧栏
      // 列表读独立的 sidebarAgentSessionsByRepo 表，不受并回影响。
      const droppedRows = prev.filter((s) => !mapped.some((m) => m.id === s.id));
      return withOpenPanelWorkset(droppedRows.length > 0 ? [...mapped, ...droppedRows] : mapped);
    });
    // pending 命中后消费一次（active 已由 selectAgentSession 在点击入口同步设好，无需这里再写）。
    if (pendingSidebarSessionSelectionRef.current?.repoId === repoIdAtRequest) {
      pendingSidebarSessionSelectionRef.current = null;
    }
    setDraftAgentSession(false);

    // 数据通道对账：只观察意图 token 对应会话是否仍在列表，绝不改写 active。
    // 不在列表时置 stale 提示用户手动切换，是「点会话一、几秒后跳会话二」的最终防线。
    // mapped 本体已挪进提交 updater（行合并基于提交时 prev）；此处按 mappedBase 的
    // id 集合近似判定（列表成员资格与行对象合并无关）。
    const mappedIds = new Set(mappedBase.map((s) => s.id));
    const intent = agentSelectionIntentRef.current;
    if (intent?.sessionId && !mappedIds.has(intent.sessionId)) {
      appendAgentDebugLog(`session.reconcile.stale seq=${intent.seq} id=${intent.sessionId} reason=${intent.reason}`);
      setAgentActiveSessionStale(true);
    } else if (agentActiveSessionStale) {
      setAgentActiveSessionStale(false);
    }
    return { mapped: mappedBase as AgentChatSession[], empty: false };
  }

  async function loadMoreAgentSessions() {
    const nextLimit = agentSessionFetchLimit + AGENT_SESSION_PAGE_SIZE;
    setAgentSessionFetchLimit(nextLimit);
    await refreshAgentSessions(nextLimit);
  }

  /** 主历史拉取:带超时与有限退避重试。超时耗尽后 throw 走调用方 catch 落地 loaded
   *  终态(保留现有消息),UI 立即可用,不再无限等一个挂死的 invoke。 */
  async function fetchSessionMessagesWithRetry(sessionId: string): Promise<AgentMessage[]> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await withTimeout(
          agentClient.getMessages(sessionId),
          AGENT_MESSAGES_TIMEOUT_MS,
          "agent_get_session_messages"
        );
      } catch (error) {
        const delay = AGENT_MESSAGES_RETRY_DELAYS_MS[attempt];
        const timedOut = /timeout/i.test(String((error as Error)?.message || error));
        if (!timedOut || delay === undefined) throw error;
        appendAgentDebugLog(`session.messages load ${sessionId} timeout, retry in ${delay}ms (attempt ${attempt + 1})`);
        await new Promise((resolve) => window.setTimeout(resolve, delay));
      }
    }
  }

  /** 分页拉取(真分页首载/翻页共用):同一套超时+退避。 */
  async function fetchSessionMessagePageWithRetry(
    sessionId: string,
    before: string,
    limit: number
  ): Promise<AgentMessagePage> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await withTimeout(
          agentClient.getSessionMessagePage(sessionId, before, limit),
          AGENT_MESSAGES_TIMEOUT_MS,
          "agent_get_session_message_page"
        );
      } catch (error) {
        const delay = AGENT_MESSAGES_RETRY_DELAYS_MS[attempt];
        const timedOut = /timeout/i.test(String((error as Error)?.message || error));
        if (!timedOut || delay === undefined) throw error;
        appendAgentDebugLog(`session.messages page ${sessionId} timeout, retry in ${delay}ms (attempt ${attempt + 1})`);
        await new Promise((resolve) => window.setTimeout(resolve, delay));
      }
    }
  }

  async function loadAgentSessionMessages(sessionId: string, repoPathArg = repoPath, opts?: { force?: boolean; via?: string }) {
    if (!repoPathArg.trim() && !ensureRepoSelected()) return;
    const id = sessionId.trim();
    if (!id) return;
    // 全链路计时:点击→gate 判定→fetch(IPC+pi 锁)→落地,单条汇总日志定罪卡在哪一环。
    const loadT0 = performance.now();
    let fetchMs = -1;
    let msgCount = -1;
    // fetch 锁入口（与 UI 门独立）：并发去重（同会话 fetch 中）+ 重入去重（已 ready 且
    // 有内容，非 force）。调用点 begin 开的 UI 门不挡 fetch；直接调 load（面板水合）的
    // 路径由 beginFetch 置门。force 对账（passiveSync）不动 UI 门，不闪加载态。
    // 日志实证（15:24:42-43）同一会话 1-2s 内被完整落地 2-3 次（落地风暴打满主线程）
    // ——重入去重是落地风暴的根治。
    const loadedSession = agentSessionsRef.current.find((session) => session.id === id);
    const admitted = agentLoadGate.beginFetch(id, {
      force: opts?.force === true,
      loaded: loadedSession?.loaded === true,
      hasMessages: (loadedSession?.messages?.length || 0) > 0
    });
    if (!admitted) {
      appendAgentDebugLog(
        `session.messages load ${id} skipped (${agentLoadGate.isFetching(id) ? "fetch-inflight" : "loaded"})`
      );
      return;
    }
    // 已有 live 远程消息时先结束转圈，后台再对账；避免 prompt 持锁导致长时间空白。
    // 值守卫必须加：updateAgentSessionById 的 prev.map 无条件生成新数组，已 loaded
    // 的会话再走这里=纯引用 churn，喂给一切以 agentSessions 为 dep 的 effect。
    const existingBeforeLoad = agentSessionsRef.current.find((session) => session.id === id);
    if (existingBeforeLoad?.messages?.length && !existingBeforeLoad.loaded) {
      // loaded 翻转必须同步落地（2026-12-14 探针实证）：落地走 transition 在
      // bootstrap+轮询的重态环境可被反复打断推迟（1.2s+ 不提交），而 UI「加载中」
      // 派生与后续点击的快照判定全依赖它——「永久加载会话中」级正确性风险，
      // 不值得换让位收益。让位收益交给 applyDetails（真低优，缺失回退 content）。
      updateAgentSessionById(id, (session) => ({ ...session, loaded: true }));
      endAgentSessionHydration(id);
    }
    // 冷会话 + 已知运行中:pi 会话锁会让 getMessages 阻塞到 run 结束(「点进去一直加载」
    // 主因;子会话 getMessages 在子 agent 运行中同病,记忆有案)。事件流此刻已是消息
    // 事实来源(live 落地自带 loaded:true),先开门,历史拉取留在本函数链上后台进行:
    // 锁释放后照常走落地链与 live 并集对账;若一直不返回,loaded 门已挡住重复重试,UI 可用。
    if (!existingBeforeLoad?.messages?.length && String(agentRunIdBySessionRef.current[id] || "").trim()) {
      endAgentSessionHydration(id);
      updateAgentSessionById(id, (session) => ({ ...session, loaded: true }));
      appendAgentDebugLog(`session.messages load ${id} gate-open early (run active, history fetch continues)`);
    }
    try {
      // 真分页首载(DSH 控基数):只取尾页,更早历史按 before 游标上翻加载
      // (滚动到顶自动触发)。大史会话的 IPC 载荷与前端落地成本由此封顶。
      const fetchStartedAt = performance.now();
      const agentPage = await fetchSessionMessagePageWithRetry(id, "", AGENT_INITIAL_MESSAGE_PAGE_LIMIT);
      fetchMs = Math.round(performance.now() - fetchStartedAt);
      const agentMessages = agentPage.messages;
      // 历史是完成态的唯一事实来源：同步构建详情 parts（reasoning/工具卡片），
      // 否则渲染回退 content，过程时间线在完成后消失（且占位文案泄漏进正文）。
      const toolResults = agentToolResultsByCallId(agentMessages);
      const detailsById: Record<string, AgentDetailedMessage> = {};
      for (const message of agentMessages) {
        detailsById[message.id] = agentMessageToDetailedMessage(message, toolResults);
      }
      // 子会话 timeline 回填不再阻塞消息落地：hydrateTaskPartsFromChildSessions 会对每个
      // task 卡串行 getMessages(childSessionId)，pi 会话锁下任一子 agent 仍在运行/锁未释放
      // 就挂死整条 await 链——而 loaded:true 在其后才落地，父会话「加载中」永远不结束
      // （实证：切到「用子agent去探索」一直转圈）。先落原始 details 与消息（loading 立即
      // 结束，task 卡先显示基础状态），后台回填完成后用同一套合并规则补 timeline
      // （live 并集优先，不会盖掉事件流部件）。
      const applyDetails = (source: Record<string, AgentDetailedMessage>) => {
      // 详情落地走 transition（同下方消息落地）：大会话 O(N) 详情构建 + 全量 details
      // map 拷贝在 urgent 优先级会把加载窗口期的列表交互饿死；details 缺失时行渲染
      // 本就回退 content，低优先补齐无感知。
      startTransition(() => {
      setAgentDetailsByMessageId((prev) => {
        const next = { ...prev };
        for (const [messageId, detail] of Object.entries(source)) {
          const existing = prev[messageId];
          const existingParts = Array.isArray(existing?.parts) ? existing.parts : [];
          const incomingParts = Array.isArray(detail.parts) ? detail.parts : [];
          const liveParts = agentLivePartsByServerMessageIdRef.current[messageId] || [];
          // 暂停/中止后 history 往往比 live 瘦（无批并行子卡、无 timeline）：
          // 有 live 时用并集补齐缺失工具而不是让瘦 history 独占；无 live 时 history 直接盖掉。
          if (liveParts.length > 0) {
            next[messageId] = {
              ...detail,
              parts: unionAgentParts(liveParts, detail.parts)
            };
            continue;
          }
          if (existingParts.length > incomingParts.length) {
            if (!existing) next[messageId] = detail;
            continue;
          }
          next[messageId] = detail;
        }
        return next;
      });
      });
      };
      applyDetails(detailsById);
      void hydrateTaskPartsShared(id, detailsById)
        .then((enriched) => applyDetails(enriched))
        .catch(() => {});
      const currentSession = agentSessionsRef.current.find((s) => s.id === id);
      const coldStart = !(currentSession?.loaded || (currentSession?.messages?.length || 0) > 0);
      // 运行中：事件流是消息列表事实来源。history 整表替换会把尚未 remap 的 user-/assistant-
      // 与服务端 id 并排（同文连发必现双气泡）。只更新 details，不动 messages。
      // 但 loaded 必须置终态：否则 isAgentSessionLoadingState 因 !loaded 一直转「加载会话中…」，
      // 把正在推流的 live 消息盖住（切到运行中会话会永久转圈）。
      if (String(agentRunIdBySessionRef.current[id] || "").trim()) {
        appendAgentDebugLog(`session.messages load ${id} skipped (run active, details only)`);
        // 页游标照常落库:live 会话也保持「上翻加载更早历史」可用。loaded 翻转同步
        // （落地不确定性实证，见本函数入口注释）。
        if (!currentSession?.loaded) {
          updateAgentSessionById(id, (session) => ({
            ...session,
            loaded: true,
            nextCursor: agentPage.nextCursor,
            hasMore: agentPage.hasMore
          }));
        }
        return;
      }
      // 手动暂停后 runId 可能已清，但乐观 user-* 尚未 remap：此时拉 history 会与本地行并排。
      const pendingLocalUsers = agentPendingLocalUserIdsBySessionRef.current[id] || [];
      if (pendingLocalUsers.length > 0) {
        appendAgentDebugLog(
          `session.messages load ${id} skipped (pending local users=${pendingLocalUsers.length}, details only)`
        );
        if (!currentSession?.loaded) {
          updateAgentSessionById(id, (session) => ({
            ...session,
            loaded: true,
            nextCursor: agentPage.nextCursor,
            hasMore: agentPage.hasMore
          }));
        }
        return;
      }
      const baseMapped = agentMessages
        .map(agentMessageToChatMessage)
        .filter((message): message is AgentChatMessage => Boolean(message));
      // 纯文本模型能力分流会丢弃 image block（避免 provider HTTP 400），pi 历史 user message 因此无 image part。
      // 复用 mergeAgentMessageAttachments：按 id/content 把重载前 optimistic 消息里的用户图片补回，
      // 否则回复完成后用户发的图会从气泡消失。
      let mapped = mergeAgentMessageErrors(
        currentSession?.messages,
        mergeAgentMessageAttachments(currentSession?.messages, baseMapped)
      );
      // 非运行中：history 为唯一真相。按 local→server 映射回填更长正文，绝不 push 乐观影子行。
      if (currentSession?.messages?.length) {
        const localIdByServerId = new Map<string, string>();
        for (const [localId, serverId] of Object.entries(agentServerMessageIdByLocalIdRef.current)) {
          const sid = String(serverId || "").trim();
          const lid = String(localId || "").trim();
          if (sid && lid) localIdByServerId.set(sid, lid);
        }
        const liveTextFromParts = (serverMessageId: string, localId?: string) => {
          const parts =
            agentLivePartsByServerMessageIdRef.current[serverMessageId]
            || (localId ? agentLivePartsByServerMessageIdRef.current[localId] : undefined)
            || [];
          return parts
            .map((part) => {
              if (String((part as { type?: string }).type || "") !== "text") return "";
              return String((part as { text?: string }).text || "").trim();
            })
            .filter(Boolean)
            .join("\n\n");
        };
        mapped = mapped.map((item) => {
          if (item.role !== "assistant") return item;
          const localId = localIdByServerId.get(item.id);
          const live = currentSession.messages.find(
            (row) => row.id === item.id || (localId != null && row.id === localId)
          );
          const richer = pickPreferredAgentContent(
            item.content,
            live?.content,
            liveTextFromParts(item.id, localId)
          );
          if (richer && richer !== item.content) {
            return { ...item, content: richer };
          }
          return item;
        });
        // history 可能缺 assistant（JSONL write-behind 未落盘 / 暂停回滚）：以本地
        // 时间线为骨架归并，保留行留在原位——尾部追加会把它们挪到暂停后新发消息
        // 之后，时序错乱（2026-11-12 实证）。
        // DSH 语义：只有冷启动才做整表归并；会话中途一律尾部对账。暂停竞态下
        // 三类配对键可能全缺失，整表归并会把 history 回合与 live 回合并排放
        // （2026-11-24 实证），尾部对账结构上不可能产出第二条 user。
        if (coldStart) {
          mapped = mergeHistoryWithLiveTimeline(mapped, currentSession.messages, {
            hasLiveParts: messageHasVisibleLiveParts,
            pickContent: (historyContent, liveContent) =>
              pickPreferredAgentContent(historyContent, liveContent),
            serverIdByLocalId: agentServerMessageIdByLocalIdRef.current
          });
        } else {
          mapped = reconcileLiveTimelineFromHistory(currentSession.messages, mapped, {
            hasLiveParts: messageHasVisibleLiveParts,
            pickContent: (historyContent, liveContent) =>
              pickPreferredAgentContent(historyContent, liveContent),
            serverIdByLocalId: agentServerMessageIdByLocalIdRef.current
          }).messages;
        }
      }
      // 如果消息内容没有实际变化，避免替换数组引用导致重新渲染
      if (currentSession && currentSession.loaded && currentSession.messages.length > 0) {
        const current = currentSession.messages;
        if (current.length === mapped.length) {
          const isSame = current.every((msg, idx) => {
            const next = mapped[idx];
            if (!next || msg.id !== next.id || msg.role !== next.role || msg.content !== next.content) {
              return false;
            }
            const currentAttachments = msg.attachments || [];
            const nextAttachments = next.attachments || [];
            if (currentAttachments.length !== nextAttachments.length) return false;
            return currentAttachments.every((item, attachmentIndex) => {
              const other = nextAttachments[attachmentIndex];
              return Boolean(other) && item.uri === other.uri && item.mime === other.mime;
            });
          });
          if (isSame) {
            appendAgentDebugLog(`session.messages load ${id} skipped (unchanged)`);
            return;
          }
        }
      }
      // 消息落地必须同步（2026-12-14 探针实证，第四批的 transition 在此回退）：
      // 落地 transition 在 bootstrap+多轮询的重态环境会被反复打断推迟（16:16:07/
      // 16:16:36 两场景 landing t=1200ms 仍 loaded=0），UI「加载中」派生与后续点击
      // 的快照判定全依赖它提交——落地不确定性是「永久加载会话中」级正确性风险，
      // 大于让位收益（让位交给 applyDetails：真低优，缺失时行渲染回退 content）。
      // updater 纪律不变：纯函数，不调 setState（appendAgentDebugLog 在 updater 外）。
      const localCountBefore = agentSessionsRef.current.find((s) => s.id === id)?.messages.length ?? 0;
      const keepLocalHistory = mapped.length === 0 && localCountBefore > 0;
      updateAgentSessionById(id, (session) => {
        if (keepLocalHistory) {
          // 历史拉空但本地有消息：同 snapshot 对账守卫，空表替换会清掉 user 消息。
          // loaded 必须置终态——否则一切以 !loaded 为条件的加载/水合 effect
          // 永远重试（服务端历史就是空，重试不会变出内容）。
          return { ...session, loaded: true };
        }
        // 暂停/中止的进行中消息：pi 未必持久化半截运行，但用户亲眼看到过这些
        // 工具卡与正文——历史缺失时保留本地行，避免暂停瞬间整块内容消失。
        const mappedIds = new Set(mapped.map((msg) => msg.id));
        const preserved = session.messages.filter(
          (msg) => !mappedIds.has(msg.id) && msg.role === "assistant" && isPauseFailureText(msg.error || "")
        );
        return {
          ...session,
          messages: [...mapped, ...preserved],
          loaded: true,
          nextCursor: agentPage.nextCursor,
          hasMore: agentPage.hasMore,
          updatedAt: Date.now()
        };
      });
      if (keepLocalHistory) {
        appendAgentDebugLog(`agent.messages loaded ${id} empty history, keep local ${localCountBefore}`);
      }
      appendAgentDebugLog(`agent.messages loaded ${id} count=${mapped.length}`);
      msgCount = mapped.length;
    } catch (e) {
      appendAgentDebugLog(`session.messages load ${id} failed: ${e}`);
      // 错误兜底落地同样同步（同主路径）：保留现有乐观消息（尤其是失败卡片），
      // 避免一次网络抖动清空整个列表，且 loaded 终态必须确定生效。
      updateAgentSessionById(id, (session) => {
        return {
          ...session,
          messages: session.messages,
          turnStart: 0,
          loaded: true,
          updatedAt: Date.now()
        };
      });
    } finally {
      // 任何路径（成功/超时耗尽/异常）必达:释放 fetch 锁。
      agentLoadGate.endFetch(id);
      // 单条汇总:total>fetch 差值大=落地/构建慢;fetch 大=IPC/pi锁/超时链慢;
      // count=-1=fetch 失败。配合相邻 bootstrap/service.ready 行定位重启干扰。
      appendAgentDebugLog(
        `session.messages timing ${id} total=${Math.round(performance.now() - loadT0)}ms fetch=${fetchMs}ms count=${msgCount} ${opts?.via || "click"} tag=${agentWindowTagRef.current}`
      );
      // 落地生效探针：落地走 transition，agentSessionsRef 镜像在提交后才更新。
      // 两档采样区分「镜像延迟」与「永不生效/行被洗掉」——t=1200ms 仍 row=0 或
      // loaded=0 即落地打空（updateAgentSessionById 找不到行或 transition 未提交）。
      for (const [delayMs, mark] of [[100, "t=100ms"], [1200, "t=1200ms"]] as const) {
        window.setTimeout(() => {
          const row = agentSessionsRef.current.find((s) => s.id === id);
          appendAgentDebugLog(
            `session.messages landing ${id} ${mark} row=${row ? 1 : 0} loaded=${row?.loaded ? 1 : 0} msgs=${row?.messages?.length ?? -1} tag=${agentWindowTagRef.current}`
          );
        }, delayMs);
      }
    }
  }

  async function loadMoreAgentSessionMessages(sessionId: string) {
    if (!ensureRepoSelected()) return;
    const id = sessionId.trim();
    if (!id) return;
    const session = agentSessions.find((s) => s.id === id);
    if (!session) return;
    appendAgentDebugLog(`session.messages load more ${id}`);
    const before = (session.nextCursor || "").trim();
    if (!before) {
      agentLoadingOlderRef.current.delete(id);
      return;
    }
    try {
      const page = await fetchAgentDetailedMessagePage(id, before, AGENT_OLDER_MESSAGE_FETCH_LIMIT);
      const merged = [...page.items, ...session.messages].filter((msg, index, arr) => arr.findIndex((item) => item.id === msg.id) === index);
      if (Object.keys(page.detailsById).length > 0) {
        setAgentDetailsByMessageId((prev) => ({ ...prev, ...page.detailsById }));
      }
      // 真分页后旧页的 task 卡不在首载 details 里:直接走子会话回填(绕过 shared
      // 的按父会话 inflight 去重——那会把首载页的回填结果错误地当成整页结果)。
      if (Object.keys(page.detailsById).length > 0) {
        void hydrateTaskPartsFromChildSessions(id, page.detailsById)
          .then((enriched) => setAgentDetailsByMessageId((prev) => ({ ...prev, ...enriched })))
          .catch(() => {});
      }
      updateAgentSessionById(id, (s) => ({
        ...s,
        messages: merged,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        updatedAt: Date.now()
      }));
      appendAgentDebugLog(`session.messages load more ${id} count=${merged.length} hasMore=${page.hasMore}`);
      prefetchNextAgentHistoryPage({
        ...session,
        messages: merged,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      });
    } catch (e) {
      appendAgentDebugLog(`session.messages load more ${id} failed: ${e}`);
    } finally {
      // 头部插入由 AgentMessageStream 的 Virtuoso firstItemIndex 官方协议保持视觉锚点。
      agentLoadingOlderRef.current.delete(id);
    }
  }

  function prefetchNextAgentHistoryPage(session: AgentChatSession | null) {
    if (!session?.hasMore) return;
    const before = (session.nextCursor || "").trim();
    if (!before) return;
    void fetchAgentDetailedMessagePage(session.id, before, AGENT_OLDER_MESSAGE_FETCH_LIMIT).catch(() => {
      /* keep prefetch silent */
    });
  }

  async function loadAgentMessageDetails(sessionId: string, messageId: string, limit = 80) {
    if (!ensureRepoSelected()) return;
    const id = sessionId.trim();
    if (!id) return;
    const mid = messageId.trim();
    if (!mid) return;
    const serverMid = (agentServerMessageIdByLocalId[mid] || "").trim() || mid;
    setAgentDetailsErrorByMessageId((prev) => ({ ...prev, [mid]: "" }));
    setAgentDetailsLoadingByMessageId((prev) => ({ ...prev, [mid]: true }));
    appendAgentDebugLog(`session.messages detailed load ${id} message=${serverMid}`);
    try {
      const agentMessages = await fetchSessionMessagesWithRetry(id);
      const toolResults = agentToolResultsByCallId(agentMessages);
      const hit = agentMessages
        .map((message) => agentMessageToDetailedMessage(message, toolResults))
        .find((m) => String(m?.info?.id || "") === serverMid) ?? null;
      setAgentDetailsByMessageId((prev) => {
        const cur = prev[mid];
        try {
          if (cur && hit && JSON.stringify(cur) === JSON.stringify(hit)) return prev;
        } catch {
          /* ignore */
        }
        return { ...prev, [mid]: hit };
      });
      appendAgentDebugLog(`session.messages detailed loaded ${id} message=${serverMid} hit=${hit ? 1 : 0} total=${agentMessages.length}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e ?? "unknown error");
      setAgentDetailsErrorByMessageId((prev) => ({ ...prev, [mid]: msg }));
      appendAgentDebugLog(`session.messages detailed failed ${id} message=${serverMid} ${msg}`);
    } finally {
      setAgentDetailsLoadingByMessageId((prev) => ({ ...prev, [mid]: false }));
    }
  }

  async function createPersistedAgentSession(seedPrompt?: string): Promise<string> {
    if (!ensureRepoSelected()) return "";
    appendAgentDebugLog("session.create requested");
    const parsedModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
    const modelRef = parsedModel ? parseModelRef(parsedModel) : null;
    let createdAgent: AgentSessionSummary;
    try {
      const mode = composerAgentSessionOptions(activeAgentAgent);
      const modelInfo = agentModelInfoByRef[parsedModel || ""] || null;
      createdAgent = await agentClient.createSession({
        repoPath,
        provider: modelRef?.provider,
        model: modelRef?.model,
        maxToolIterations: generalSettings.maxToolIterations > 0 ? generalSettings.maxToolIterations : undefined,
        appendSystemPrompt: mode.appendSystemPrompt,
        ...(mode.enabledTools ? { enabledTools: mode.enabledTools } : {}),
        thinking: toPiThinkingLevel(activeAgentThinkingLevel, modelInfo)
      });
    } catch (error) {
      // 创建失败必须可见（如凭据缺失/模型未选），否则表现为"发不出消息"。
      appendAgentDebugLog(`session.create.error ${String(error)}`);
      setError(String(error));
      setMessage("创建会话失败，请检查模型与密钥配置");
      return "";
    }
    const created = agentSummaryToChatSummary(createdAgent);
    created.title = clipAgentSessionTitle(seedPrompt) || created.title;
    const next = agentSessionFromSummary(created, agentSessions.length + 1);
    next.loaded = true;
    setAgentSessions((prev) => {
      const exists = prev.some((session) => session.id === created.id);
      return exists ? prev : [next, ...prev];
    });
    const repoIdAtCreate = selectedRepo?.id || newSessionTargetRepoId;
    upsertSidebarAgentSession(repoIdAtCreate, next);
    if (repoIdAtCreate) setExpandedProjectIds((prev) => (prev.includes(repoIdAtCreate) ? prev : [...prev, repoIdAtCreate]));
    // provider/model 已写在 next（来自服务端 create summary）；草稿同步为下次新建默认。
    const createdModelRef = modelRefFromAgentSummary(createdAgent) || parsedModel;
    if (createdModelRef) {
      selectAgentDraftModel(createdModelRef);
      const parsedCreated = parseModelRef(createdModelRef);
      if (parsedCreated) {
        setAgentModelProvider(parsedCreated.provider);
        setAgentSelectedModel(parsedCreated.model);
      }
    }
    selectAgentSession(created.id, "new");
    if (activeAgentAgent) setAgentSessionAgent((prev) => ({ ...prev, [created.id]: activeAgentAgent }));
    setAgentSessionThinkingLevel((prev) => ({ ...prev, [created.id]: activeAgentThinkingLevel }));
    bindAgentSessionToWorkspace(created.id, repoPath, worktreeOverview.branch || selectedBranch);
    setAgentPromptInput("");
    appendAgentDebugLog(`session.created ${created.id}`);
    void ensureSessionPermissionPreset(created.id, agentPermissionPreset);
    return created.id;
  }

  async function createAndSwitchAgentSession(seedPrompt?: string) {
    if (!ensureRepoSelected()) return;
    clearPendingSidebarSessionSelection();
    clearAgentSessionHydration();
    selectAgentSession("", "draft-clear", { draft: true });
    setAgentPromptInput(seedPrompt?.trim() || "");
  }

  async function createAndSwitchAgentSessionForSidebar(seedPrompt?: string) {
    setNavView("home");
    setMainMode("agent");
    const targetRepo = repos.find((repo) => repo.id === newSessionTargetRepoId) || selectedRepo;
    if (!targetRepo) {
      setError("请先导入并选择一个工作区。");
      return;
    }
    agentSessionsRepoIdRef.current = targetRepo.id;
    if (selectedRepo?.id !== targetRepo.id) setSelectedRepo(targetRepo);
    // 未武装（没开过 git 页签）或审查打开期间不重绑，git 面板不随新建会话漂移。
    if (gitPaneArmed && !rightOptionalTabs.includes("review") && gitPaneRepo?.id !== targetRepo.id) setGitPaneRepo(targetRepo);
    setAgentSessionFetchLimit(getRepoSessionFetchLimit(targetRepo.id));
    setExpandedProjectIds((prev) => (prev.includes(targetRepo.id) ? prev : [...prev, targetRepo.id]));
    clearPendingSidebarSessionSelection();
    clearAgentSessionHydration();
    selectAgentSession("", "draft-clear", { draft: true });
    setAgentPromptInput(seedPrompt?.trim() || "");
  }

  /**
   * 子会话纸张抽屉：按 sessionId 拉一次 JSONL 权威快照并对账当前面板。
   * open 模式先建 loading 壳并解析标题；refresh 模式（完成后/事件对账）只做增量合并，
   * 不动标题。历史快照与流式 live parts 按「已加载消息优先 + 逐条合并」union，
   * 避免 run 期间 getMessages 的空/半截快照冲掉已到的事件流。
   */
  async function loadAgentChildSessionPanel(
    childSessionId: string,
    options?: { open?: boolean; titleHint?: string; seedUserPrompt?: string }
  ) {
    const id = childSessionId.trim();
    if (!id) return;
    if (!ensureRepoSelected()) return;
    // 子会话绝不进主列表：抽屉是独立视图（子会话查看重设计），主会话保持原样、
    // 关闭即回。此前这里是全量 selectAgentSession(id, "child")，导致无法返回主会话。
    subagentSessionIdsRef.current.add(id);
    const isOpen = options?.open === true;
    let resolvedTitle = options?.titleHint?.trim() || "";
    // 同一 sessionId 复用既有面板：自动展开（subagent.started）与手动「查看」
    // 必须是同一个进程视图。若点查看时重建 loading 壳，会清掉正在流入的 live
    // parts（getMessages 在运行中拿不到内容）→ 空白骨架 + 观感上像新开了一个会话。
    if (isOpen && agentChildSessionPanel?.sessionId === id) {
      setRightDrawerOpen(true);
      setRightPaneTab("childSession");
      const nextSeed = agentChildSessionPanel.seedUserPrompt?.trim()
        || options?.seedUserPrompt?.trim()
        || "";
      const nextTitle = agentChildSessionPanel.title || resolvedTitle;
      setAgentChildSessionPanel((prev) => (
        prev && prev.sessionId === id
          ? { ...prev, seedUserPrompt: nextSeed, title: nextTitle, error: "" }
          : prev
      ));
      void loadAgentChildSessionPanel(id, { titleHint: nextTitle });
      return;
    }
    if (isOpen) {
      // 先同步建轻量壳：loaded=true / loading=false，立即渲染 seed 提问 + 已流入的
      // live 事件。getMessages 在 pi run 期间拿不到权威快照，此前阻塞等待会让
      // 运行中「查看」停在骨架屏，直到子任务结束才有内容。
      const fallbackTitle = resolvedTitle || "子任务";
      setChildSessionPane({ sessionId: id, title: fallbackTitle });
      // 新面板壳从干净状态起步：思考流式标记不残留上一个子会话的 true。
      setAgentChildSessionReasoningStreaming(false);
      setAgentChildSessionPanel({
        sessionId: id,
        title: fallbackTitle,
        messages: [],
        detailsById: {},
        livePartsByMessageId: {},
        seedUserPrompt: options?.seedUserPrompt?.trim() || "",
        loaded: true,
        loading: false,
        error: ""
      });
      // 标题异步补齐（hint 已能保证首帧可读）；不阻塞首帧渲染。
      void agentClient.getSession(id).then((summary) => {
        resolvedTitle = String(summary.title || "").trim() || resolvedTitle;
        if (!resolvedTitle) return;
        setChildSessionPane((prev) => (prev && prev.sessionId === id ? { ...prev, title: resolvedTitle } : prev));
        setAgentChildSessionPanel((prev) => (prev && prev.sessionId === id ? { ...prev, title: resolvedTitle } : prev));
      }).catch(() => {
        // 标题拿不到就走 hint/前端兜底（后端已种「子任务 · goal」）。
      });
    }
    try {
      // open 模式的首轮快照改为 fire-and-forget 对账：结果走下方 refresh union 合并，
      // 不再阻塞首帧。这样运行中打开立即看到种子提问与实时步骤；快照可用后自动补历史。
      const rawMessages = await fetchSessionMessagesWithRetry(id);
      const chatMessages = rawMessages
        .map(agentMessageToChatMessage)
        .filter((item): item is AgentChatMessage => Boolean(item));
      const toolResults = agentToolResultsByCallId(rawMessages);
      const snapshotDetails: Record<string, AgentDetailedMessage> = {};
      for (const message of rawMessages) {
        snapshotDetails[message.id] = agentMessageToDetailedMessage(message, toolResults);
      }
      setAgentChildSessionPanel((prev) => {
        if (!prev || prev.sessionId !== id) return prev;
        // open 首轮与 refresh（运行中/终态）共用同一条 union 管线：
        // 首帧 live（user/assistant/panel-tools）不能被运行中的空/半截快照冲掉，
        // 否则「查看」后已渲染的实时步骤会闪没。
        // 快照权威 + live 补充。消息以快照顺序在前，live-only 消息追加尾部；
        // parts 用 unionAgentParts（工具按 toolCallId、text/reasoning 按内容互相
        // 包含判重）——panel-* 占位与真实历史 part id 不同源，只按 id 合并会留下
        // 两行同文思考；raw:* 是旧版 delta 遗留行，一律过滤。
        const mergedMessages = [
          ...chatMessages,
          ...prev.messages.filter(
            (item) => !chatMessages.some((peer) => peer.id === item.id) && item.id !== "seed-user"
          )
        ];
        const mergedDetails: Record<string, AgentDetailedMessage> = {};
        const allMessageIds = [
          ...Object.keys(snapshotDetails),
          ...Object.keys(prev.detailsById).filter((key) => !(key in snapshotDetails))
        ];
        for (const messageId of allMessageIds) {
          const snapshot = snapshotDetails[messageId];
          const live = prev.detailsById[messageId];
          const liveParts = Array.isArray(live?.parts) ? live.parts : [];
          const snapshotParts = Array.isArray(snapshot?.parts) ? snapshot.parts : [];
          const mergedLiveHistory = unionAgentParts(liveParts, snapshotParts);
          // 快照可用后把 running/pending 收口为 completed：这些事件对应的调用
          // 已出现在权威 JSONL 里（终态对账由 subagent.completed/failed 再兜一次底）。
          const hasLiveRunning = mergedLiveHistory.some(
            (part) => ["running", "pending", "deciding"].includes(
              String((part as { status?: string }).status || "").toLowerCase()
            )
          );
          const parts = hasLiveRunning
            ? mergedLiveHistory
            : mergedLiveHistory.map((part) => {
              const status = String((part as { status?: string }).status || "").toLowerCase();
              return status === "running" || status === "pending"
                ? ({ ...(part as object), status: "completed" } as AgentDetailedPart)
                : part;
            });
          const base = snapshot || live;
          if (!base) continue;
          mergedDetails[messageId] = { ...base, parts };
        }
        return mergeChildPanelSnapshot({
          ...prev,
          messages: mergedMessages,
          detailsById: mergedDetails,
          // 历史已含真实 user 消息后丢弃种子气泡，避免双份提问。
          seedUserPrompt: mergedMessages.some((item) => item.role === "user") ? "" : prev.seedUserPrompt
        });
      });
      setChildSessionPane((prev) => (
        prev && prev.sessionId === id
          ? { sessionId: id, title: prev.title || (resolvedTitle || `子任务 ${id.slice(0, 8)}`) }
          : prev
      ));
      if (isOpen) appendAgentDebugLog(`session.child.panel.opened ${id}`);
    } catch (error) {
      setAgentChildSessionPanel((prev) => (
        prev && prev.sessionId === id
          ? { ...prev, loading: false, error: String(error) }
          : prev
      ));
      appendAgentDebugLog(
        `session.child.panel.${isOpen ? "open" : "refresh"}.error ${id} ${String(error)}`
      );
    }
  }

  function refreshAgentChildSessionPanel(childSessionId: string) {
    return loadAgentChildSessionPanel(childSessionId);
  }

  /** 子会话查看统一入口：建立右栏 childSession 页签并立即加载实时事件。 */
  function openAgentChildSession(
    childSessionId: string,
    titleHint?: string,
    seedUserPrompt?: string
  ) {
    if (!childSessionId.trim()) return Promise.resolve();
    setRightDrawerOpen(true);
    setRightPaneTab("childSession");
    return loadAgentChildSessionPanel(childSessionId, {
      open: true,
      titleHint,
      seedUserPrompt
    });
  }

  function closeAgentChildSessionPanel() {
    setChildSessionPane(null);
    setAgentChildSessionPanel(null);
    setAgentChildSessionReasoningStreaming(false);
    // 子会话页签关闭后回到空态选择器，不自动激活终端/审查。
    setRightPaneTab((current) => (current === "childSession" ? "" : current));
    // 子会话是最后一个页签时，关闭后同步收回右侧栏。
    if (rightOptionalTabs.length === 0) {
      setRightDrawerOpen(false);
    }
  }

  /** 子会话纸张抽屉实时流：与主会话流式批处理同一节拍（24ms 合帧）后统一 flush。 */
  function applyChildPanelEvent(
    panel: NonNullable<typeof agentChildSessionPanel>,
    childEvent: AgentEvent["event"]
  ): NonNullable<typeof agentChildSessionPanel> {
    const type = String(childEvent?.type || "");
    const messageId = String((childEvent as { messageId?: string })?.messageId || "").trim();
    if (type === "reasoning.delta" || type === "message.delta") {
      if (!messageId) return panel;
      const sessionId = panel.sessionId;
      const entry = childPanelStreamBuffer.current.get(sessionId) || {
        reasoningDelta: "",
        reasoningSnapshot: "",
        textDelta: "",
        textSnapshot: ""
      };
      const delta = String((childEvent as { delta?: string })?.delta || "");
      const snapshot = String((childEvent as { partial?: string })?.partial || "");
      if (type === "reasoning.delta") {
        entry.reasoningDelta += delta;
        if (snapshot) entry.reasoningSnapshot = snapshot;
        childPanelReasoningMidRef.current.set(sessionId, messageId);
        // 思考流式标记立即置位：下一帧外层段卡思考动效即转；flush 后由定时器回退。
        setAgentChildSessionReasoningStreaming(true);
      } else {
        entry.textDelta += delta;
        if (snapshot) entry.textSnapshot = snapshot;
        childPanelTextMidRef.current.set(sessionId, messageId);
      }
      childPanelStreamBuffer.current.set(sessionId, entry);
      if (childPanelStreamTimer.current === null) {
        childPanelStreamTimer.current = window.setTimeout(() => {
          childPanelStreamTimer.current = null;
          // buffer 消费与 reasoning 置位都在事件期完成（updater 必须纯函数：并发渲染
          // 重试会反复执行 updater，副作用 × 重试次数 → Maximum update depth）。
          const current = agentChildSessionPanelRef.current;
          if (!current) return;
          const buffered = childPanelStreamBuffer.current.get(current.sessionId);
          if (!buffered) return;
          childPanelStreamBuffer.current.delete(current.sessionId);
          // 本帧思考增量已消费：置回 false，让外层段卡动效在「无新 delta」时收口。
          // 连续思考流下一条 delta 会立刻再置 true——24ms 合帧节奏下视觉连续不闪断。
          if (buffered.reasoningDelta || buffered.reasoningSnapshot) {
            setAgentChildSessionReasoningStreaming(false);
          }
          setAgentChildSessionPanel((prev) => {
            if (!prev || prev.sessionId !== current.sessionId) return prev;
            return flushChildPanelStream(prev, buffered);
          });
        }, CHILD_PANEL_STREAM_BATCH_MS);
      }
      return panel;
    }
    // 后端 subagent.childEvent 的 ToolStarted/Progress/Completed / ToolCallStarted
    // 都没有 messageId（toolCallId 才是稳定主键）；此前 !messageId 直接丢弃，
    // 导致运行中面板看不到任何工具步骤。无 messageId 时落到固定伪消息桶「panel-tools」。
    // 工具事件同样 24ms 合帧：JSON 工具的 delta 事件可能一帧几十条，逐条
    // setState 会与文本/思考的 flush 交错，造成段卡闪烁抖动。
    if (["toolCall.started", "toolCall.delta", "tool.started", "tool.progress", "tool.completed"].includes(type)) {
      const sessionId = panel.sessionId;
      const buffer = childPanelToolBuffer.current.get(sessionId) || new Map<string, {
        messageId: string;
        part: AgentDetailedPart;
        inputRaw: string;
      }>();
      const id = String((childEvent as { toolCallId?: string })?.toolCallId || "").trim();
      if (!id) return panel;
      const bucketId = messageId || "panel-tools";
      const existingDetail = panel.detailsById[bucketId];
      const parts = Array.isArray(existingDetail?.parts) ? existingDetail.parts : [];
      const liveIdx = parts.findIndex((item) => String(item?.id || "") === id);
      const liveBase = liveIdx >= 0 ? parts[liveIdx] as Record<string, unknown> : null;
      const buffered = buffer.get(id);
      const base = buffered?.part || liveBase || null;
      // 事件携带的字段：toolCall.started/tool.started 有 toolName；
      // tool.started 有完整 input；tool.completed 有 output/isError；
      // delta 只有输入参数片段。upsert 合并时保留 base 已有字段。
      const evToolName = String((childEvent as { toolName?: string })?.toolName || "").trim();
      const evInput = (childEvent as { input?: unknown }).input;
      const rawOutput = (childEvent as { output?: unknown })?.output;
      const isError = type === "tool.completed" && Boolean((childEvent as { isError?: boolean })?.isError);
      const mergedInputRaw = type === "toolCall.delta"
        ? `${String(base?.inputRaw || "")}${String((childEvent as { delta?: string })?.delta || "")}`
        : String(base?.inputRaw || "");
      const mergedInput = evInput !== undefined
        ? evInput
        : base?.input;
      const mergedOutput = rawOutput !== undefined
        ? {
          output: extractToolOutputText(rawOutput),
          details: extractToolDetails(rawOutput)
        }
        : base?.output !== undefined
          ? { output: base.output, ...(base.details !== undefined ? { details: base.details } : {}) }
          : {};
      const mergedPart = enrichTaskToolPart({
        id,
        type: "toolCall",
        toolCallId: id,
        toolName: evToolName || String(base?.toolName || "") || "tool",
        status: type === "tool.completed" ? (isError ? "error" : "completed")
          : type === "tool.progress" || type === "tool.started" || type === "toolCall.started" || type === "toolCall.delta"
            ? "running"
            : "running",
        ...(mergedInputRaw ? { inputRaw: mergedInputRaw } : {}),
        ...(mergedInput !== undefined ? { input: mergedInput } : {}),
        ...mergedOutput,
        ...(isError ? { isError } : {})
      } as AgentDetailedPart);
      buffer.set(id, { messageId: bucketId, part: mergedPart, inputRaw: mergedInputRaw });
      childPanelToolBuffer.current.set(sessionId, buffer);
      if (childPanelToolsFlushTimer.current === null) {
        childPanelToolsFlushTimer.current = window.setTimeout(() => {
          childPanelToolsFlushTimer.current = null;
          setAgentChildSessionPanel((prev) => {
            if (!prev) return prev;
            const pending = childPanelToolBuffer.current.get(prev.sessionId);
            if (!pending || pending.size === 0) return prev;
            childPanelToolBuffer.current.delete(prev.sessionId);
            let next = prev;
            for (const [toolCallId, entry] of pending) {
              next = upsertChildPanelPart(next, entry.messageId, {
                ...entry.part,
                id: toolCallId
              });
            }
            return next;
          });
        }, CHILD_PANEL_TOOLS_BATCH_MS);
      }
      return panel;
    }
    if (type === "message.completed") {
      const message = (childEvent as { message?: unknown })?.message;
      if (!message || typeof message === "string") return panel;
      const completed = message as AgentMessage;
      if (completed.role !== "assistant") return panel;
      const toolResults = agentToolResultsByCallId([completed]);
      const detail = agentMessageToDetailedMessage(completed, toolResults);
      const chat = agentMessageToChatMessage(completed);
      let nextMessages = chat
        ? (panel.messages.some((item) => item.id === chat.id)
          ? panel.messages.map((item) => (item.id === chat.id ? chat : item))
          : [...panel.messages, chat])
        : panel.messages;
      // completed 的权威 detail（{mid}-text-0 等新 id）整体替换该消息后，flush 写的
      // panel-text/panel-reasoning 占位行自然丢弃，避免双份同文；权威快照缺正文时
      // 保留占位行（流式已真实输出的内容不能因 completed 缺 text part 而消失）。
      const placeholderIds = new Set(["panel-text", "panel-reasoning"]);
      const detailParts = Array.isArray(detail.parts) ? detail.parts : [];
      const authoritativeText = detailParts
        .filter((part) => String(part.type || "") === "text")
        .map((part) => String((part as { text?: string }).text || ""))
        .join("\n\n");
      const finalDetail: AgentDetailedMessage = authoritativeText.trim()
        ? { ...detail, parts: detailParts }
        : {
          ...detail,
          parts: [
            ...detailParts,
            ...(panel.detailsById[completed.id]?.parts || [])
              .filter((part) => placeholderIds.has(String(part.id || "")))
          ]
        };
      const nextDetails = { ...panel.detailsById, [completed.id]: finalDetail };
      // completed 已带权威工具 parts：同 id 的 panel-tools 伪桶副本立即移除，
      // 避免同一调用渲染两行（steps 翻倍）。剩余其他工具不受影响。
      const completedToolCallIds = new Set(
        detailParts
          .filter((part) => String(part.type || "") === "toolCall")
          .map((part) => String((part as { toolCallId?: string }).toolCallId || part.id || "").trim())
          .filter(Boolean)
      );
      const toolBucket = nextDetails["panel-tools"];
      if (toolBucket && completedToolCallIds.size > 0) {
        const bucketParts = Array.isArray(toolBucket.parts) ? toolBucket.parts : [];
        const remaining = bucketParts.filter((part) => {
          if (String(part?.type || "") !== "toolCall") return true;
          const toolCallId = String(
            (part as { toolCallId?: string }).toolCallId || part?.id || ""
          ).trim();
          return !toolCallId || !completedToolCallIds.has(toolCallId);
        });
        if (remaining.length === 0) {
          delete nextDetails["panel-tools"];
          nextMessages = nextMessages.filter((item) => item.id !== "panel-tools");
        } else {
          nextDetails["panel-tools"] = { ...toolBucket, parts: remaining };
        }
      }
      return {
        ...panel,
        messages: nextMessages,
        detailsById: nextDetails
      };
    }
    return panel;
  }

/**
 * 子面板对账收口（open 首轮与 refresh 共用）：消息按 id 去重，过滤旧版本
 * raw:* delta 遗留行；快照已有同类型真实 part 时丢弃 panel-text /
 * panel-reasoning 占位，避免双份思考。
 */
function mergeChildPanelSnapshot(
  panel: NonNullable<typeof agentChildSessionPanel>
): NonNullable<typeof agentChildSessionPanel> {
  const seenMessageIds = new Set<string>();
  const mergedMessages = panel.messages.filter((item) => {
    const key = String(item?.id || "");
    if (!key || seenMessageIds.has(key)) return false;
    seenMessageIds.add(key);
    return true;
  });
  const mergedDetails: Record<string, AgentDetailedMessage> = {};
  // panel-tools 伪桶去重：真实消息（快照/message.completed）已收录的 toolCallId
  // 不再保留桶内副本，否则同一调用渲染两行、步骤计数翻倍。
  const knownToolCallIds = new Set<string>();
  for (const [bucketId, bucket] of Object.entries(panel.detailsById)) {
    if (bucketId === "panel-tools") continue;
    const parts = Array.isArray(bucket.parts) ? bucket.parts : [];
    for (const part of parts) {
      if (String(part?.type || "") !== "toolCall") continue;
      const toolCallId = String(
        (part as { toolCallId?: string }).toolCallId || part?.id || ""
      ).trim();
      if (toolCallId) knownToolCallIds.add(toolCallId);
    }
  }
  for (const [messageId, base] of Object.entries(panel.detailsById)) {
    const liveParts = Array.isArray(base.parts) ? base.parts : [];
    const liveTypes = new Set(liveParts.map((part) => String(part?.type || "")));
    const filteredParts = liveParts.filter((part) => {
      const liveId = String(part?.id || "");
      const liveType = String(part?.type || "");
      if (liveId.startsWith("raw:")) return false;
      if ((liveId === "panel-text" || liveId === "panel-reasoning") && liveTypes.has(liveType)) {
        const hasRealPeer = liveParts.some(
          (candidate) => String(candidate?.id || "") !== liveId && String(candidate?.type || "") === liveType
        );
        if (hasRealPeer) return false;
      }
      return true;
    });
    if (messageId === "panel-tools") {
      const remaining = filteredParts.filter((part) => {
        if (String(part?.type || "") !== "toolCall") return true;
        const toolCallId = String(
          (part as { toolCallId?: string }).toolCallId || part?.id || ""
        ).trim();
        return !toolCallId || !knownToolCallIds.has(toolCallId);
      });
      // 桶被真实消息吸收后整体消失（消息行 + 详情），不留空壳。
      if (remaining.length === 0) continue;
      mergedDetails[messageId] = { ...base, parts: remaining };
      continue;
    }
    mergedDetails[messageId] = { ...base, parts: filteredParts };
  }
  const nextMessages = mergedMessages.filter(
    (item) => !(item.id === "panel-tools" && !mergedDetails["panel-tools"])
  );
  return {
    ...panel,
    messages: nextMessages,
    detailsById: mergedDetails,
    // 历史已含真实 user 消息后丢弃种子气泡，避免双份提问。
    seedUserPrompt: nextMessages.some((item) => item.role === "user") ? "" : panel.seedUserPrompt,
    loaded: true,
    loading: false
  };
}

  function upsertChildPanelPart(
    panel: NonNullable<typeof agentChildSessionPanel>,
    messageId: string,
    part: AgentDetailedPart
  ): NonNullable<typeof agentChildSessionPanel> {
    const existingDetail = panel.detailsById[messageId];
    const base: AgentDetailedMessage = existingDetail || {
      info: { id: messageId, role: "assistant", time: { created: Date.now() } },
      parts: []
    };
    const parts = Array.isArray(base.parts) ? [...base.parts] : [];
    const idx = parts.findIndex((item) => String(item?.id || "") === String(part.id));
    if (idx >= 0) parts[idx] = { ...parts[idx], ...part };
    else parts.push(part);
    const detail = { ...base, parts };
    const nextDetails = { ...panel.detailsById, [messageId]: detail };
    let nextMessages = panel.messages;
    if (!nextMessages.some((item) => item.id === messageId)) {
      nextMessages = [...nextMessages, {
        id: messageId,
        role: "assistant",
        content: ""
      }];
    }
    return { ...panel, messages: nextMessages, detailsById: nextDetails };
  }

  function flushChildPanelStream(
    panel: NonNullable<typeof agentChildSessionPanel>,
    entry: { reasoningDelta: string; reasoningSnapshot: string; textDelta: string; textSnapshot: string }
  ): NonNullable<typeof agentChildSessionPanel> {
    let next = panel;
    const reasoningMid = childPanelReasoningMidRef.current.get(panel.sessionId) || "";
    if (reasoningMid) {
      const existingDetail = next.detailsById[reasoningMid];
      const parts = Array.isArray(existingDetail?.parts) ? [...existingDetail.parts] : [];
      const idx = parts.findIndex((item) => String(item?.id || "") === "panel-reasoning");
      const prevText = idx >= 0 ? String((parts[idx] as { text?: string })?.text || "") : "";
      const merged = entry.reasoningSnapshot || `${prevText}${entry.reasoningDelta}`;
      const part: AgentDetailedPart = { id: "panel-reasoning", type: "reasoning", text: merged };
      if (idx >= 0) parts[idx] = part;
      else parts.push(part);
      const nextDetails = { ...next.detailsById, [reasoningMid]: {
        info: existingDetail?.info || { id: reasoningMid, role: "assistant", time: { created: Date.now() } },
        parts
      } };
      let nextMessages = next.messages;
      if (!nextMessages.some((item) => item.id === reasoningMid)) {
        nextMessages = [...nextMessages, { id: reasoningMid, role: "assistant", content: "" }];
      }
      next = { ...next, messages: nextMessages, detailsById: nextDetails };
    }
    const textMid = childPanelTextMidRef.current.get(panel.sessionId) || "";
    if (textMid) {
      const existingDetail = next.detailsById[textMid];
      const parts = Array.isArray(existingDetail?.parts) ? [...existingDetail.parts] : [];
      const idx = parts.findIndex((item) => String(item?.id || "") === "panel-text");
      const prevText = idx >= 0 ? String((parts[idx] as { text?: string })?.text || "") : "";
      const merged = entry.textSnapshot || `${prevText}${entry.textDelta}`;
      const part: AgentDetailedPart = { id: "panel-text", type: "text", text: merged };
      if (idx >= 0) parts[idx] = part;
      else parts.push(part);
      const nextDetails = { ...next.detailsById, [textMid]: {
        info: existingDetail?.info || { id: textMid, role: "assistant", time: { created: Date.now() } },
        parts
      } };
      let nextMessages = next.messages;
      if (!nextMessages.some((item) => item.id === textMid)) {
        nextMessages = [...nextMessages, { id: textMid, role: "assistant", content: "" }];
      }
      next = { ...next, messages: nextMessages, detailsById: nextDetails };
    }
    return next;
  }

  function commitAgentLiveParts(
    updater: (prev: Record<string, AgentDetailedPart[]>) => Record<string, AgentDetailedPart[]>
  ) {
    setAgentLivePartsByServerMessageId((prev) => {
      const next = updater(prev);
      agentLivePartsByServerMessageIdRef.current = next;
      return next;
    });
  }

  function commitAgentServerMessageIdByLocalId(
    updater: (prev: Record<string, string>) => Record<string, string>
  ) {
    setAgentServerMessageIdByLocalId((prev) => {
      const next = updater(prev);
      agentServerMessageIdByLocalIdRef.current = next;
      return next;
    });
  }

/**
 * 回合终止后的权威身份对账：history（JSONL / 快照）是完成态事实来源。
 *
 * completed 丢失（超时 / 手动暂停）时 local→server 映射缺失，同一回合会在
 * history 与 live 时间线各有一行。这里按 FIFO 显式配对并回填 turnId，
 * 归并对账只认显式身份（id / 映射 / turnId），因此补齐映射后自然只出一行。
 */
function reconcileAuthoritativeUserTurns(sessionId: string, history: AgentMessage[]) {
  const localUsers = (
    agentSessionsRef.current.find((session) => session.id === sessionId)?.messages || []
  ).filter((row) => row.role === "user");
  const liveUserIds = new Set(localUsers.map((row) => row.id));
  const historyUsers = history
    .map((message) => agentMessageToChatMessage(message))
    .filter((row): row is AgentChatMessage => Boolean(row))
    .filter((row) => row.role === "user");
  const pending = agentPendingLocalUserIdsBySessionRef.current[sessionId] || [];
  const reconcile = reconcilePendingUserTurns({
    historyUsers,
    liveUserIds,
    pendingLocalUserIds: pending,
    serverIdByLocalId: agentServerMessageIdByLocalIdRef.current
  });
  if (reconcile.matchedCount > 0) {
    // 回合终止后唯一回填点：只补缺失映射，不覆盖已有的显式身份。
    const base = agentServerMessageIdByLocalIdRef.current;
    const additions: Record<string, string> = {};
    for (const [localId, serverId] of Object.entries(reconcile.serverIdByLocalId)) {
      if (!base[localId]) additions[localId] = serverId;
    }
    if (Object.keys(additions).length > 0) {
      commitAgentServerMessageIdByLocalId((prev) => ({ ...prev, ...additions }));
    }
  }
  const historyTurnIdByServerUserId = new Map(
    historyUsers.map((row) => [row.id, String(row.turnId || "").trim()])
  );
  updateAgentSessionById(sessionId, (session) => {
    const patch = applyTurnIdReconciliation(
      session.messages,
      reconcile.serverIdByLocalId,
      historyTurnIdByServerUserId
    );
    if (!patch.changed) return session;
    return { ...session, messages: patch.messages, updatedAt: Date.now() };
  });
  // 每个回合只清自己登记的乐观 id：并发/排队回合的 pending 互不越权。
  const remaining = pending.filter(
    (id) => reconcile.pendingLocalUserIds.includes(id)
      && agentPendingLocalUserIdsBySessionRef.current[sessionId]?.includes(id)
  );
  if (remaining.length !== pending.length) {
    agentPendingLocalUserIdsBySessionRef.current = {
      ...agentPendingLocalUserIdsBySessionRef.current,
      [sessionId]: remaining
    };
  }
  return { matchedCount: reconcile.matchedCount, remainingPending: remaining.length };
  }

  /** 对账时：local id 与 mapped server id（含 retry-pending）任一有可见 live 即保留。 */
  function messageHasVisibleLiveParts(messageId: string): boolean {
    const mid = String(messageId || "").trim();
    if (!mid) return false;
    if (livePartsHaveVisibleContent(agentLivePartsByServerMessageIdRef.current[mid])) {
      return true;
    }
    const mapped = String(agentServerMessageIdByLocalIdRef.current[mid] || "").trim();
    if (mapped && mapped !== mid) {
      return livePartsHaveVisibleContent(agentLivePartsByServerMessageIdRef.current[mapped]);
    }
    return false;
  }

  function upsertAgentLivePart(serverMessageId: string, incomingPart: unknown) {
    const mid = serverMessageId.trim();
    if (!mid || !incomingPart || typeof incomingPart !== "object") return;
    const part = incomingPart as AgentDetailedPart;
    const pid = String((part as any)?.id || "").trim();
    if (!pid) return;
    commitAgentLiveParts((prev) => {
      const current = prev[mid] || [];
      const next = [...current];
      const hit = next.findIndex((p) => String((p as any)?.id || "").trim() === pid);
      if (hit >= 0) {
        const previous = next[hit] as any;
        // pi 原生 part 缺省字段不写 key，浅合并即保留先前事件的值。
        const base = { ...previous, ...(part as any) };
        // 空 toolName 不覆盖已有的非空：buildToolPart 对 toolName 总是写值（type 必填），后续事件
        // （tool.progress / completed 等不带 toolName）会写成空串；若让空串盖掉已补全的 "ls"/"read"，
        // 该工具会被 isAgentRenderablePart 滤掉 → context 组工具数 3→2→3 抖动、整组短暂消失 =
        // 「数量更新就显隐」闪动（用户原话）。与 input/output「缺省不写 key」同理：缺省值不覆盖已写入值。
        const incomingToolName = String((part as any)?.toolName || "").trim();
        if (!incomingToolName && typeof previous?.toolName === "string" && previous.toolName.trim()) {
          base.toolName = previous.toolName;
        }
        // 工具身份锁定 type=toolCall：part 自带 toolName 或 previous 已有 toolName 即视为工具，强制
        // type=toolCall。type 抖动的真正源头是 patchAgentLivePartDelta/setAgentLivePartField（工具
        // inputRaw delta 的 field 不在 reasoning 判定内、被 resolveAgentLivePartType 当成 text，覆盖已
        // 确认的 toolCall）——那里已同样锁定 toolCall 不降级；此处为本函数（incoming 来自 buildToolPart、
        // 恒 toolCall）的同源兜底防御。一旦确认为工具即锁死、context 组恒存在，探索标签不再显隐闪。与空
        // toolName 守卫互补：空 toolName 时 isAgentRenderablePart 仍滤掉（等 toolName 到达），有
        // toolName 时 type 锁死。
        const hasToolName =
          !!incomingToolName || (typeof previous?.toolName === "string" && !!previous.toolName.trim());
        if (hasToolName) base.type = "toolCall";
        const ptype = String((part as any)?.type || (next[hit] as any)?.type || "");
        let rewrote = false;
        if (ptype === "text" || ptype === "reasoning") {
          const prevText = String(previous?.text || "");
          const incomingText = String((part as any)?.text || "");
          rewrote =
            ptype === "reasoning" &&
            !!prevText.trim() &&
            !!incomingText.trim() &&
            !incomingText.startsWith(prevText) &&
            !prevText.startsWith(incomingText);
          if (rewrote) {
            const snapshot = {
              ...previous,
              id: `${pid}:snap:${Date.now().toString(36)}`,
              _snapshot: true
            } as AgentDetailedPart;
            next.splice(hit, 0, snapshot);
          }
          base.text = mergeAgentStreamText(prevText, incomingText);
        }
        next[rewrote ? hit + 1 : hit] = base as AgentDetailedPart;
      } else {
        next.push(part);
      }
      return { ...prev, [mid]: next };
    });
  }

  function resolveAgentLivePartType(partId: string, field: string): "reasoning" | "text" | "toolCall" {
    const pid = partId.trim();
    // partId 才是类型来源：reasoning 流写入字段名是 text（ReasoningGroup 读 part.text），
    // 不能用 field === "reasoning" 判断，否则会把思考误标成普通 text，导致「正文在上、思考中标签在下」。
    if (pid === "reasoning" || pid.startsWith("reasoning:")) return "reasoning";
    if (field === "reasoning") return "reasoning";
    // 工具输入参数流式 delta（onAgentEvent 用 event.toolCallId 作 pid、field="inputRaw"）：若判成 text
    // 会把已确认的 toolCall 工具降级 → context 组整组消失、下个 toolCall 事件又修正 → 探索标签显隐闪。
    if (field === "inputRaw") return "toolCall";
    return "text";
  }

  function patchAgentLivePartDelta(serverMessageId: string, partId: string, field: string, delta: string) {
    const mid = serverMessageId.trim();
    const pid = partId.trim();
    if (!mid || !pid || !field || !delta) return;
    commitAgentLiveParts((prev) => {
      const current = prev[mid] || [];
      const next = [...current];
      const hit = next.findIndex((p) => String((p as any)?.id || "").trim() === pid);
      const prevPart = hit >= 0 ? ((next[hit] as any) ?? null) : null;
      // 已确认的工具调用（toolCall）不被降级：本函数按 pid+field 推断 type，但工具的 inputRaw delta
      // （event.toolCallId 为 pid、field="inputRaw"）会被 resolveAgentLivePartType 判成 text，强制覆盖
      // 已写入的 toolCall → 该工具被 isAgentRenderablePart 滤掉 → context 组整组消失、下个 toolCall 事件
      // 又修正回来 → 探索标签「显示→隐藏→显示」显隐闪（用户原话「数量更新就显隐」「我要求标签一定是稳定的」）。
      // previous 是 toolCall 即锁死，与 upsertAgentLivePart 的工具身份锁同源。
      const partType = prevPart?.type === "toolCall" ? "toolCall" : resolveAgentLivePartType(pid, field);
      const base =
        hit >= 0
          ? { ...(next[hit] as any), type: partType }
          : {
            id: pid,
            messageID: mid,
            type: partType
          };
      const old = String((base as any)[field] || "");
      (base as any)[field] = mergeAgentStreamText(old, old + delta);
      if (hit >= 0) next[hit] = base as AgentDetailedPart;
      else next.push(base as AgentDetailedPart);
      return { ...prev, [mid]: next };
    });
  }

  function setAgentLivePartField(serverMessageId: string, partId: string, field: string, value: string) {
    const mid = serverMessageId.trim();
    const pid = partId.trim();
    if (!mid || !pid || !field) return;
    commitAgentLiveParts((prev) => {
      const current = prev[mid] || [];
      const next = [...current];
      const hit = next.findIndex((p) => String((p as any)?.id || "").trim() === pid);
      const prevPart = hit >= 0 ? ((next[hit] as any) ?? null) : null;
      // 已确认的工具调用（toolCall）不被降级：本函数按 pid+field 推断 type，但工具的 inputRaw delta
      // （event.toolCallId 为 pid、field="inputRaw"）会被 resolveAgentLivePartType 判成 text，强制覆盖
      // 已写入的 toolCall → 该工具被 isAgentRenderablePart 滤掉 → context 组整组消失、下个 toolCall 事件
      // 又修正回来 → 探索标签「显示→隐藏→显示」显隐闪（用户原话「数量更新就显隐」「我要求标签一定是稳定的」）。
      // previous 是 toolCall 即锁死，与 upsertAgentLivePart 的工具身份锁同源。
      const partType = prevPart?.type === "toolCall" ? "toolCall" : resolveAgentLivePartType(pid, field);
      const base =
        hit >= 0
          ? { ...(next[hit] as any), type: partType }
          : {
            id: pid,
            messageID: mid,
            type: partType
          };
      (base as any)[field] = value;
      if (hit >= 0) next[hit] = base as AgentDetailedPart;
      else next.push(base as AgentDetailedPart);
      return { ...prev, [mid]: next };
    });
  }

  function removeAgentLivePart(serverMessageId: string, partId: string) {
    const mid = serverMessageId.trim();
    const pid = partId.trim();
    if (!mid || !pid) return;
    commitAgentLiveParts((prev) => {
      const current = prev[mid] || [];
      const hit = current.find((p) => String((p as any)?.id || "").trim() === pid);
      const hitType = String((hit as any)?.type || "");
      if (hitType === "reasoning" || hitType === "text") return prev;
      const next = current.filter((p) => String((p as any)?.id || "").trim() !== pid);
      if (next.length === current.length) return prev;
      return { ...prev, [mid]: next };
    });
  }

  async function archiveAgentSession(repo: RepositoryEntry, sessionId: string) {
    const id = sessionId.trim();
    if (!id) return;
    const repoId = repo.id.trim();
    const repoPathArg = repo.path.trim();
    if (!repoId || !repoPathArg) return;
    appendAgentDebugLog(`session.archive requested ${id}`);
    const sidebarSnapshot = sidebarAgentSessionsByRepo;
    const sessionSnapshot = agentSessions;
    const repoSessions = sidebarAgentSessionsByRepo[repoId] || [];
    const nextRepoSessions = repoSessions.filter((session) => session.id !== id);
    const idx = repoSessions.findIndex((session) => session.id === id);
    const fallback = nextRepoSessions[Math.max(0, idx - 1)] ?? nextRepoSessions[0] ?? null;
    setSidebarAgentSessionsByRepo((prev) => ({ ...prev, [repoId]: nextRepoSessions }));
    setAgentSessions((prev) => prev.filter((session) => session.id !== id));
    removeAgentPanelSid(id);
    markAgentSessionArchived(repoId, id);
    if (activeAgentSessionId === id) {
      if (fallback) {
        pendingSidebarSessionSelectionRef.current = { repoId, sessionId: fallback.id };
        beginAgentSessionHydration(fallback.id);
        setAgentSessions((prev) => [{ ...agentSessionFromSummary(fallback), loaded: false }, ...prev.filter((session) => session.id !== fallback.id)]);
        selectAgentSession(fallback.id, "neighbor");
      } else {
        clearAgentSessionHydration();
        selectAgentSession("", "delete-empty", { draft: true });
      }
    }
    try {
      await agentClient.deleteSession(id);
      appendAgentDebugLog(`agent.session.deleted ${id}`);
      setMessage("会话已归档");
    } catch (e) {
      appendAgentDebugLog(`session.archive.error ${id} ${String(e)}`);
      const archivedIds = archivedAgentSessionIdsByRepoRef.current[repoId];
      if (archivedIds) {
        const next = new Set(archivedIds);
        next.delete(id);
        archivedAgentSessionIdsByRepoRef.current = {
          ...archivedAgentSessionIdsByRepoRef.current,
          [repoId]: next
        };
      }
      setSidebarAgentSessionsByRepo(sidebarSnapshot);
      setAgentSessions(sessionSnapshot);
      if (activeAgentSessionId === id) selectAgentSession(id, "rollback");
      setError(String(e));
    }
  }

  async function removeAgentSession(sessionId: string) {
    const id = sessionId.trim();
    if (!id || agentSessions.length <= 1) return;
    if (!ensureRepoSelected()) return;
    appendAgentDebugLog(`session.delete requested ${id}`);
    const snapshot = agentSessions;
    const idx = snapshot.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const next = snapshot.filter((s) => s.id !== id);
    const fallback = next[Math.max(0, idx - 1)] ?? next[0] ?? null;
    setAgentSessions(next);
    removeAgentPanelSid(id);
    if (activeAgentSessionId === id && fallback) {
      beginAgentSessionHydration(fallback.id);
      selectAgentSession(fallback.id, "neighbor");
    } else if (next.length === 0) {
      clearAgentSessionHydration();
      selectAgentSession("", "delete-empty", { draft: true });
    }
    try {
      await agentClient.deleteSession(id);
      appendAgentDebugLog(`session.deleted ${id}`);
    } catch (e) {
      appendAgentDebugLog(`session.delete.error ${id} ${String(e)}`);
      setAgentSessions(snapshot);
      if (activeAgentSessionId === id) {
        selectAgentSession(id, "rollback");
      }
      throw e;
    }
  }

  useEffect(() => {
    if (!draggingSplit) return;
    const root = document.documentElement;
    // 侧栏 / 右侧面板由 ElasticSplitter 自己跟手；这里只锁光标，changes 仍走 window 拖拽。
    const ownsPointer = draggingSplit.kind === "changes";
    const onMove = (e: MouseEvent) => {
      if (!ownsPointer) return;
      e.preventDefault();
      const delta = e.clientX - draggingSplit.startX;
      setChangesSidebarWidth(clamp(draggingSplit.startWidth + delta, 232, 360));
    };
    const clearSplitResizeLock = () => {
      root.classList.remove("wb-split-resizing");
      root.style.removeProperty("cursor");
      root.style.removeProperty("user-select");
      (root.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "";
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "";
    };
    const onUp = () => {
      clearSplitResizeLock();
      setDraggingSplit(null);
    };
    root.classList.add("wb-split-resizing");
    root.style.setProperty("cursor", "col-resize");
    root.style.setProperty("user-select", "none");
    (root.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "none";
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = "none";
    window.getSelection()?.removeAllRanges();
    if (ownsPointer) {
      window.addEventListener("mousemove", onMove, { passive: false });
      window.addEventListener("mouseup", onUp);
      window.addEventListener("blur", onUp);
    }
    return () => {
      clearSplitResizeLock();
      if (ownsPointer) {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("blur", onUp);
      }
    };
  }, [draggingSplit]);
  function ensureRepoSelected(): boolean {
    if (!selectedRepo) {
      setError("请先导入并选择一个工作区。");
      return false;
    }
    return true;
  }

  function getAgentInvokeRepoPath(): string {
    return (selectedRepo?.path || repos[0]?.path || "").trim();
  }

  function applyAgentProviderSnapshot(snapshot: ReturnType<typeof normalizeAgentServerProviderState>) {
    const catalogIds = new Set(snapshot.providers);
    setAgentProviderNames((prev) => {
      const next: Record<string, string> = {};
      for (const [providerId, displayName] of Object.entries(prev)) {
        // 已删除的自定义实例不要靠旧 displayName 继续出现在搜索/列表里。
        if (!catalogIds.has(providerId) && isRemovableCustomProviderId(providerId)) continue;
        if (displayName) next[providerId] = displayName;
      }
      for (const [providerId, displayName] of Object.entries(snapshot.providerNames)) {
        if (displayName) next[providerId] = displayName;
      }
      return next;
    });
    setAgentProviderSourceById(snapshot.providerSources);
    setAgentModelNamesByProvider(snapshot.modelNamesByProvider);
    setAgentModelsByProvider(snapshot.modelsByProvider);
    setAgentProviders(snapshot.providers);
    setAgentConnectedProviders(snapshot.connectedProviders);
  }

  /** 从本地 UI 状态剔除供应商（删除自定义实例后立刻生效，不依赖部分刷新路径）。 */
  function pruneLocalAgentProvider(providerId: string) {
    const pid = providerId.trim();
    if (!pid) return;
    setAgentProviders((prev) => prev.filter((id) => id !== pid));
    setAgentConnectedProviders((prev) => prev.filter((id) => id !== pid));
    setAgentConfiguredProviders((prev) => prev.filter((id) => id !== pid));
    setAgentProviderNames((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentProviderSourceById((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentModelsByProvider((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentModelNamesByProvider((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentConfiguredModelsByProvider((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentConfiguredModelNamesByProvider((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentGlobalConfigProviderMap((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
    setAgentModelInfoByRef((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        if (key === pid || key.startsWith(`${pid}/`)) delete next[key];
      }
      return next;
    });
  }

  function ensureGitPaneSelected(): boolean {
    if (!gitPanePath.trim()) {
      setError("请先选择一个目录。");
      return false;
    }
    return true;
  }

  function resetGitPaneStateLite() {
    setBranches([]);
    setCommitGraph([]);
    setCommits([]);
    setSelectedBranch("");
    setSelectedCommit("");
    setBranchParentMap({});
    setRecords([]);
    setActions([]);
    setWorktreeOverview(EMPTY_WORKTREE);
    setLinkedWorktrees([]);
    setSelectedWorktreePath("");
    setGitUserIdentity(EMPTY_GIT_IDENTITY);
  }

  async function refreshRepositories() {
    try {
      const all = await listRepositories();
      // 存量收敛：库根不是代码项目，历史投递曾把它注册为项目（侧栏出现「library」组），
      // 刷新时静默摘除（幂等：无命中零开销；资料库会话归属侧栏系统分组，会话不丢）。
      // libraryRootRef 只在首次投递后才填，重启后为空——这里直取后端权威值兜底。
      let libraryRoot = libraryRootRef.current.trim();
      if (!libraryRoot) {
        try {
          libraryRoot = ((await invoke<string>("library_root")) || "").trim();
          if (libraryRoot) libraryRootRef.current = libraryRoot;
        } catch {
          /* 资料库后端不可用时跳过摘除，不影响项目列表 */
        }
      }
      const stale = libraryRoot ? all.filter((repo) => sameRepoPath(repo.path, libraryRoot)) : [];
      if (stale.length > 0) {
        for (const repo of stale) await removeRepository(repo.id);
        const rest = (await listRepositories()).filter((repo) => !stale.some((entry) => entry.id === repo.id));
        all.length = 0;
        all.push(...rest);
      }
      const preferredRepo = all.find((repo) => pinnedRepoIds.includes(repo.id)) || all[0] || null;
      setRepos(all);
      if (preferredRepo && !selectedRepo) setSelectedRepo(preferredRepo);
    } finally {
      // 幂等打点：仓库列表首次返回（含失败）即视为首批数据就绪，供启动屏判定。
      setReposLoaded(true);
    }
  }

  // 项目分享：右键「分享项目…」→ 导出快照上传云端，弹窗展示分享地址。
  async function shareRepository(repo: RepositoryEntry) {
    setShareBusyRepoId(repo.id);
    setShareError("");
    try {
      const result = await shareCreate(repo.path);
      setShareResult({ repoName: repo.name, result });
    } catch (error) {
      setShareError(error instanceof Error ? error.message : String(error));
    } finally {
      setShareBusyRepoId(null);
    }
  }

  // 落地页「在 Giteam 中打开」→ giteam://import?url=… 深链 → 确认导入。
  // 冷启动时 Opened 可能早于 React 挂载：listen 之外再拉一次 pending。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const openImport = (raw: string) => {
      if (disposed || !raw.trim()) return;
      setShareImportError("");
      setShareImportResult(null);
      setAddProjectShareUrl(raw.trim());
      setAddProjectName("");
      setAddProjectLocalPath("");
      setAddProjectTargetPath("");
      setAddProjectSource("remote");
      setAddProjectStep("remote");
      setAddProjectOpen(true);
    };

    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("giteam://share-import", (event) => {
          openImport(event.payload);
        })
      )
      .then(async (fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        // listen 就绪后再取 pending，避免冷启动 Opened 落在两者之间丢失。
        try {
          const pending = await invoke<string | null>("share_take_pending_import");
          if (pending) openImport(pending);
        } catch {
          /* 旧包无此命令时忽略 */
        }
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  function resetAddProjectDialog() {
    setShareImportError("");
    setShareImportProgress(null);
    setAddProjectShareUrl("");
    setAddProjectName("");
    setAddProjectLocalPath("");
    setAddProjectTargetPath("");
    setAddProjectSource("local");
    setAddProjectStep("type");
    setAddProjectBusy(false);
  }

  function sanitizeProjectName(raw: string): string {
    return raw.trim().replace(/[\\/]+/g, "-").replace(/^\.+/, "");
  }

  function joinProjectPath(parent: string, name: string): string {
    const base = parent.trim().replace(/[/\\]+$/, "");
    const leaf = sanitizeProjectName(name);
    const sep = base.includes("\\") ? "\\" : "/";
    return `${base}${sep}${leaf}`;
  }

  async function confirmShareImport() {
    const url = addProjectShareUrl.trim();
    const parent = addProjectTargetPath.trim();
    const name = sanitizeProjectName(addProjectName);
    if (!url || shareImportBusy) return;
    if (!parent) {
      setShareImportError("请选择保存位置");
      return;
    }
    if (!name) {
      setShareImportError("请填写项目名称");
      return;
    }
    setShareImportBusy(true);
    setShareImportError("");
    setShareImportProgress({
      stage: "meta",
      message: "正在准备导入…",
      percent: 1,
    });
    let unlistenProgress: (() => void) | undefined;
    try {
      unlistenProgress = await listenShareImportProgress((progress) => {
        setShareImportProgress(progress);
      });
      const targetDir = joinProjectPath(parent, name);
      const result = await shareImport(url, targetDir, undefined, name);
      setShareImportResult(result);
      setAddProjectOpen(false);
      resetAddProjectDialog();
      await refreshRepositories();
      const all = await listRepositories();
      const imported = all.find((repo) => sameRepoPath(repo.path, result.targetDir));
      if (imported) setSelectedRepo(imported);
      // 认识阶段从完成卡发起的远程导入：同样切入新工作区对话层。
      enterImportedWorkspaceFromOnboarding();
    } catch (error) {
      if (isShareImportCancelled(error)) {
        setShareImportError("");
        setShareImportProgress(null);
        setShareImportBusy(false);
        setAddProjectOpen(false);
        resetAddProjectDialog();
        return;
      }
      setShareImportError(error instanceof Error ? error.message : String(error));
      setShareImportProgress(null);
    } finally {
      unlistenProgress?.();
      setShareImportBusy(false);
    }
  }

  async function cancelShareImport() {
    if (!shareImportBusy) return;
    setShareImportProgress((prev) => ({
      stage: prev?.stage || "meta",
      message: "正在取消…",
      percent: prev?.percent ?? 0,
      bytesDone: prev?.bytesDone ?? null,
      bytesTotal: prev?.bytesTotal ?? null,
    }));
    try {
      await shareImportCancel();
    } catch {
      // ignore
    }
  }

  function openAddProjectDialog() {
    if (busy || shareImportBusy || addProjectBusy) return;
    resetAddProjectDialog();
    setAddProjectOpen(true);
  }

  /** 认识阶段导入工作区成功后的跳转：切入该工作区对话层，并在内容纸留一条去向提示。 */
  function enterImportedWorkspaceFromOnboarding() {
    const flowHome = onboardingFlow.read().homePath.trim();
    const repo = selectedRepoRef.current;
    if (!repo || !flowHome || repo.path.trim() === flowHome) return;
    setNavView("home");
    setMainMode("agent");
    setOnboardingNotice(
      `已进入工作区「${repo.name}」，认识会话保留在首页「初次相识」里。`
    );
  }

  function continueAddProjectStep() {
    if (addProjectSource === "local") {
      setAddProjectStep("local");
      return;
    }
    setAddProjectStep("remote");
  }

  async function pickAddProjectLocalPath() {
    setShareImportError("");
    try {
      const path = await pickRepositoryFolder();
      if (!path) return;
      setAddProjectLocalPath(path);
      if (!addProjectName.trim()) {
        const base = path.split(/[/\\]/).filter(Boolean).pop() || "";
        if (base) setAddProjectName(base);
      }
    } catch (error) {
      setShareImportError(error instanceof Error ? error.message : String(error));
    }
  }

  async function pickAddProjectTargetPath() {
    setShareImportError("");
    try {
      const path = await pickRepositoryFolder();
      if (!path) return;
      setAddProjectTargetPath(path);
    } catch (error) {
      setShareImportError(error instanceof Error ? error.message : String(error));
    }
  }

  async function confirmAddProjectLocal() {
    const path = addProjectLocalPath.trim();
    if (!path || addProjectBusy) return;
    setAddProjectBusy(true);
    setShareImportError("");
    try {
      const entry = await addRepository(path, sanitizeProjectName(addProjectName) || undefined);
      await refreshRepositories();
      setSelectedRepo(entry);
      setGitPaneRepo(entry);
      setMessage(`已导入仓库: ${entry.name}`);
      setAddProjectOpen(false);
      resetAddProjectDialog();
      // 认识阶段从完成卡发起的导入：成功后直接切入该工作区对话层。
      enterImportedWorkspaceFromOnboarding();
    } catch (error) {
      setShareImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setAddProjectBusy(false);
    }
  }

  // 启动屏隐藏判定：首批仓库列表 + 运行时检测 + agent 会话首轮加载均就绪后，
  // 补足最小展示时长再淡出——避免界面先露出"会话未加载完"的中间态。
  // 启动屏本体是 index.html 的雾面 + logo 旋转；这里只负责淡出并移除。
  // 另有兜底超时，防止启动链路挂起导致启动屏永久遮挡界面。
  useEffect(() => {
    const splash = document.getElementById("app-splash");
    if (!splash) return;
    const elapsed = Date.now() - splashShownAtRef.current;
    // 无仓库时不会有 agent bootstrap，直接视为会话侧就绪。
    const noWorkspace = reposLoaded && repos.length === 0;
    const sessionSettled = agentBootstrapSettled && !agentSessionLoading;
    const ready = reposLoaded && !runtimeStartupChecking && (noWorkspace || sessionSettled);
    const delay = ready
      ? Math.max(SPLASH_MIN_DISPLAY_MS - elapsed, 0)
      : Math.max(SPLASH_MAX_DISPLAY_MS - elapsed, 0);
    const timer = window.setTimeout(() => {
      splash.classList.add("app-splash-exit");
      window.setTimeout(() => splash.remove(), 400);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [reposLoaded, repos.length, runtimeStartupChecking, agentBootstrapSettled, agentSessionLoading]);

  const {
    activateLinkedWorktree,
    checkoutBranchFromTopology,
    createAndCheckoutBranch,
    checkoutRemoteBranchFromTopology,
    activateBranchWorkspace,
    deleteBranchFromTopology,
    inspectCommitFromTopology,
    applyCommitFromContextMenu,
    currentTopologyBaseBranch,
    topologyCreateSource,
    suggestedTopologyPath,
    commitWorktreeBranchName,
    openCommitWorktreeDialog,
    openTopologyCreateDialog,
    submitTopologyCreateDialog,
    openTopologyInspectDialog,
    removeTopologyWorktree,
    refreshStatus,
    refreshBranchesAndCommits,
    refreshWorktreeData,
    refreshGitUserIdentity,
    refreshSelectedWorktreePatch,
    chooseBranch,
    handleGitCommit,
    handleGitCommitAndPush,
    handleGitCommitAndSync,
    handleGitSync,
    refreshScm,
    pullLatest,
    pushCurrent,
    handleDiscardChanges,
    handleDiscardEntries,
    handleStageFile,
    handleStagePaths,
    handleUnstageFile,
    handleUnstagePaths,
    handleToggleStageAll,
    openDiscardAllConfirm,
    handleDiscardAllChanges,
    handleRemoveWorktree,
    toggleWorktreeDir,
  } = useGitWorkspaceController({
    selectedRepo,
    selectedBranch,
    selectedWorktreeFile,
    linkedWorktrees,
    branches,
    repoPath,
    gitPanePath,
    worktreeOverview,
    commitMessage,
    committing,
    pushing,
    topologyModel,
    topologySelectionId,
    topologyCreateSourceNodeId,
    topologyCreateMode,
    topologyCreateBranchName,
    topologyCreateTargetPath,
    topologyCreatingNode,
    commitContextMenu,
    gitPanePathRef,
    emptyWorktree: EMPTY_WORKTREE,
    emptyWorktreeFileContent: EMPTY_WORKTREE_FILE_CONTENT,
    emptyGitIdentity: EMPTY_GIT_IDENTITY,
    ensureRepoSelected,
    ensureGitPaneSelected,
    rememberBranchParent,
    forgetBranchParent,
    rememberWorktreeParent,
    unbindWorkspaceAgent,
    appendAgentDebugLog,
    setSelectedRepo,
    setMessage,
    setError,
    setBusy,
    setOverlayBusy,
    setWorktreeOverview,
    setLinkedWorktrees,
    setBranches,
    setCommitGraph,
    setSelectedBranch,
    setCommits,
    setSelectedCommit,
    setTopologyContextMenu,
    setTopologySelectionId,
    setCommitContextMenu,
    setGitOperation,
    setDetailTab,
    setTopologyCreateSourceNodeId,
    setTopologyCreateMode,
    setTopologyCreateBranchName,
    setTopologyCreateTargetPath,
    setTopologyCreatingNode,
    setShowTopologyCreateDialog,
    setCreatingTopologyNode,
    setTopologyInspectNodeId,
    setShowTopologyInspectDialog,
    setRemovingTopologyNode,
    setStatusText,
    setRecords,
    setActions,
    setCommitMessage,
    setCommitting,
    setPushing,
    setSelectedWorktreeFile,
    setSelectedWorktreePatch,
    setSelectedWorktreeContent,
    setGitUserIdentity,
    setDiscardingFile,
    setStagingFile,
    setUnstagingFile,
    setShowDiscardAllConfirm,
    setShowRemoveWorktreeConfirm,
    setDiscardingAll,
    setRemovingWorktreePath,
    setWorktreeContextMenu,
    setWorktreeToRemove,
    setExpandedWorktreeDirs,
    setBranchParentMap,
    pendingSwitchBranch,
    setPendingSwitchBranch,
    setCommitDialogAction
  });

  async function importRepository(pathFromPrompt: string): Promise<boolean> {
    setError("");
    const path = pathFromPrompt.trim();
    if (!path) {
      setError("请先选择本地仓库文件夹。");
      return false;
    }
    setBusy(true);
    setOverlayBusy(true);
    setMessage("正在导入仓库...");
    try {
      const entry = await addRepository(path);
      await refreshRepositories();
      setSelectedRepo(entry);
      setGitPaneRepo(entry);
      setMessage(`已导入仓库: ${entry.name}`);
      return true;
    } catch (e) {
      setError(String(e));
      setMessage("导入失败");
      return false;
    } finally {
      setBusy(false);
      setOverlayBusy(false);
    }
  }

  async function pickAndImportRepository() {
    if (busy) return;
    setError("");
    setMessage("请选择本地仓库文件夹...");
    try {
      const path = await pickRepositoryFolder();
      if (!path) {
        setMessage("已取消导入");
        return;
      }
      await importRepository(path);
    } catch (e) {
      setError(String(e));
      setMessage("选择目录失败");
    }
  }

  async function closeRepository(entry: RepositoryEntry) {
    setRepoContextMenu(null);
    setBusy(true);
    setError("");
    setMessage(`Closing: ${entry.name}...`);
    try {
      await removeRepository(entry.id);
      const all = await listRepositories();
      const preferredRepo = all.find((repo) => pinnedRepoIds.includes(repo.id)) || all[0] || null;
      setRepos(all);
      if (selectedRepo?.id === entry.id) {
        setSelectedRepo(preferredRepo);
      } else if (selectedRepo && !all.some((r) => r.id === selectedRepo.id)) {
        setSelectedRepo(preferredRepo);
      }
      if (gitPaneRepo?.id === entry.id) {
        setGitPaneRepo(preferredRepo);
      } else if (gitPaneRepo && !all.some((r) => r.id === gitPaneRepo.id)) {
        setGitPaneRepo(preferredRepo);
      }
      setMessage(`Closed: ${entry.name}`);
    } catch (e) {
      setError(String(e));
      setMessage("Close failed");
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      const el = document.createElement("textarea");
      el.value = text;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.focus();
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
  }

  async function copyCommitId(sha: string) {
    setCommitContextMenu(null);
    try {
      await copyText(sha);
      setMessage(`Copied commit id: ${sha.slice(0, 8)}`);
    } catch (e) {
      setError(String(e));
      setMessage("Copy failed");
    }
  }

  async function refreshRuntimeRequirements(options?: {
    silent?: boolean;
  }): Promise<RuntimeRequirementsStatus> {
    const silent = options?.silent === true;
    if (!silent) {
      setRuntimeChecking(true);
      setCheckingDeps({ git: true, entire: true, giteam: true });
    }
    try {
      const deps: Array<"git" | "entire" | "giteam"> = ["git", "entire", "giteam"];
      await Promise.all(
        deps.map(async (dep) => {
          try {
            const result = await invoke<RuntimeDependencyStatus>("check_runtime_dependency", { name: dep });
            setRuntimeStatus((prev) => ({ ...prev, [dep]: result }));
          } finally {
            if (!silent) {
              setCheckingDeps((prev) => ({ ...prev, [dep]: false }));
            }
          }
        })
      );

      const final = await invoke<RuntimeRequirementsStatus>("check_runtime_requirements");
      setRuntimeStatus(final);
      if (final.git.installed && final.entire.installed) markRuntimeReady();
      return final;
    } finally {
      if (!silent) setRuntimeChecking(false);
    }
  }

function runtimeJobFailureMessage(job: RuntimeActionJobStatus): string {
  const explicit = (job.error || "").trim();
  if (explicit) return explicit;
  const log = job.log || "";
  const lines = log.split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].replace(/\x1b\[[0-9;]*m/g, "").trim();
    if (line.includes("NETWORK_ERROR:")) {
      return line.replace(/^.*NETWORK_ERROR:\s*/, "").trim();
    }
    if (
      line.includes("桌面端无法卸载")
      || line.includes("卸载未完成")
      || line.includes("仍可检测到")
      || line.includes("仍存在于")
    ) {
      return line;
    }
    if (/^curl:\s/.test(line)) {
      return `网络连接失败（${line}）`;
    }
  }
  if (job.name === MACOS_RUNTIME_BOOTSTRAP_NAME && job.action === "bootstrap") {
    return "运行环境准备失败";
  }
  const actionText =
    job.action === "uninstall" ? "卸载" : job.action === "update" ? "更新" : "安装";
  return `${job.name} ${actionText}失败`;
}

function describeRuntimeJobResult(job: RuntimeActionJobStatus): string {
  if (job.status === "succeeded") {
    if (job.name === MACOS_RUNTIME_BOOTSTRAP_NAME && job.action === "bootstrap") {
      return "运行环境已准备完成";
    }
    const actionText =
      job.action === "uninstall" ? "卸载" : job.action === "update" ? "更新" : "安装";
    return `${job.name} ${actionText}完成`;
  }
  return runtimeJobFailureMessage(job);
}

/** 设置页「插件」里提示可装的依赖：git / entire；giteam CLI 仅手机端，不阻塞桌面。 */
function getMissingRuntimeDeps(status: RuntimeRequirementsStatus): RuntimeDepName[] {
  return (["git", "entire"] as RuntimeDepName[]).filter((name) => !status[name].installed);
}

  async function runDependencyAction(
    name: RuntimeDepName,
    action: "install" | "uninstall" | "update",
    options?: { showRuntimePanel?: boolean }
  ) {
    const actionLabel =
      action === "uninstall" ? "卸载" : action === "update" ? "更新" : "安装";
    flushSync(() => {
      setShowEnvSetup(options?.showRuntimePanel ?? false);
      setInstallingDep(name);
      setInstallingElapsed(0);
      setRuntimeInstallLog("");
      setRuntimeJob(null);
      setRuntimeJobId("");
      setError("");
      setMessage(`${name} ${actionLabel}中...`);
    });
    try {
      const jobId = await invoke<string>("start_runtime_dependency_action", { name, action });
      setRuntimeJob({
        jobId,
        name,
        action,
        status: "running",
        log: "",
        startedAtMs: Date.now()
      });
      setRuntimeJobId(jobId);
    } catch (e) {
      setRuntimeInstallLog(String(e));
      setError(String(e));
      setMessage(`${name} ${actionLabel}启动失败`);
      setInstallingDep("");
      setInstallingElapsed(0);
      setRuntimeJobId("");
    }
  }

  async function runRuntimeAutoInit(options?: { showRuntimePanel?: boolean }) {
    flushSync(() => {
      setShowEnvSetup(options?.showRuntimePanel ?? true);
      setInstallingDep(MACOS_RUNTIME_BOOTSTRAP_NAME);
      setInstallingElapsed(0);
      setRuntimeInstallLog("");
      setRuntimeJob(null);
      setRuntimeJobId("");
      setError("");
      setMessage("正在准备运行环境...");
      setRuntimeInstallLog("正在准备运行环境...\n请稍候。");
    });
    try {
      const jobId = await invoke<string>("start_runtime_dependency_action", {
        name: MACOS_RUNTIME_BOOTSTRAP_NAME,
        action: "bootstrap"
      });
      setRuntimeJobId(jobId);
    } catch (e) {
      setRuntimeInstallLog(String(e));
      setError(String(e));
      setMessage("运行环境准备启动失败");
      setInstallingDep("");
      setInstallingElapsed(0);
      setRuntimeJobId("");
    }
  }

  function runRuntimeSetupForMissing(
    status: RuntimeRequirementsStatus,
    options?: { showRuntimePanel?: boolean }
  ) {
    const missing = getMissingRuntimeDeps(status);
    if (missing.length === 0) return;
    if (status.platform === "macos" && missing.length === 1) {
      void runDependencyAction(missing[0], "install", options);
      return;
    }
    if (status.platform === "macos") {
      void runRuntimeAutoInit(options);
      return;
    }
    setShowEnvSetup(options?.showRuntimePanel ?? true);
  }

  async function fetchAgentProviders(): Promise<string[]> {
    const providers = await agentClient.listProviders();
    setAgentModelInfoByRef(indexAgentModelInfoByRef(providers));
    const state = agentProvidersToServerState(providers);
    const snapshot = normalizeAgentServerProviderState(state);
    const connectedSet = new Set(snapshot.connectedProviders);
    const stickyProviders = new Set<string>();
    if (agentModelProvider.trim()) stickyProviders.add(agentModelProvider.trim());
    const configured = parseModelRef(agentConfig?.configuredModel || "");
    if (configured?.provider) stickyProviders.add(configured.provider);
    const selectionCatalog = Object.fromEntries(
      Object.entries(snapshot.modelsByProvider).filter(([providerId]) => connectedSet.has(providerId) || stickyProviders.has(providerId))
    );
    const next = applyAgentCatalog(
      Object.keys(selectionCatalog).length > 0 ? selectionCatalog : snapshot.modelsByProvider,
      agentModelProvider,
      agentSelectedModel
    );
    setAgentProviderNames((prev) => ({ ...prev, ...snapshot.providerNames }));
    setAgentProviderSourceById((prev) => ({ ...prev, ...snapshot.providerSources }));
    setAgentModelsByProvider(snapshot.modelsByProvider);
    setAgentModelNamesByProvider(snapshot.modelNamesByProvider);
    setAgentProviders(snapshot.providers);
    setAgentConnectedProviders(snapshot.connectedProviders);
    setAgentModelProvider(next.provider);
    setAgentSelectedModel(next.model);
    return next.providers;
  }

  async function fetchAgentModels(provider: string): Promise<string[]> {
    const state = agentProvidersToServerState(await agentClient.listProviders());
    const rows = state?.providers || [];
    const entry = rows.find((p) => p.id === provider) || rows.find((p) => normalizeProviderId(p.id) === normalizeProviderId(provider));
    const models = (entry?.models || []).filter(Boolean).sort((a, b) => a.localeCompare(b));
    if (entry?.id) {
      setAgentModelsByProvider((prev) => ({ ...prev, [entry.id]: models }));
      setAgentModelNamesByProvider((prev) => ({ ...prev, [entry.id]: entry.modelNames || {} }));
      setAgentProviderNames((prev) => ({ ...prev, [entry.id]: prev[entry.id] || entry.name || entry.id }));
      if (entry.source) {
        setAgentProviderSourceById((prev) => ({ ...prev, [entry.id]: entry.source || "" }));
      }
      ensureProviderExists(entry.id);
    }
    return models;
  }

  async function refreshAgentCatalog(opts?: {
    syncSelection?: boolean;
    includeCurrentModel?: boolean;
    reloadProviders?: boolean;
  }) {
    if (!ensureRepoSelected()) return;
    if (agentCatalogRefreshInFlightRef.current) return;
    agentCatalogRefreshInFlightRef.current = true;
    setAgentCatalogLoading(true);
    try {
      await refreshAgentServerConfig(opts);
      if (opts?.reloadProviders || !agentProviderCatalogLoadedRef.current) {
        await loadAgentProviderCatalogOnce();
      } else {
        await refreshAgentConnectedProvidersOnly();
      }
      await refreshAgentConfiguredModels();
    } finally {
      agentCatalogRefreshInFlightRef.current = false;
      setAgentCatalogLoading(false);
    }
  }

  async function waitForAgentCatalogLoad(): Promise<void> {
    if (!agentCatalogLoadInFlightRef.current) return;
    await new Promise<void>((resolve) => {
      const check = () => {
        if (!agentCatalogLoadInFlightRef.current) {
          resolve();
          return;
        }
        window.setTimeout(check, 40);
      };
      check();
    });
  }

  async function loadAgentProviderCatalogOnce(): Promise<boolean> {
    const path = getAgentInvokeRepoPath();
    if (!path) return false;
    if (agentProviderCatalogLoadedRef.current) return true;
    if (agentCatalogLoadInFlightRef.current) {
      await waitForAgentCatalogLoad();
      return agentProviderCatalogLoadedRef.current;
    }
    agentCatalogLoadInFlightRef.current = true;
    try {
      const providers = await agentClient.listProviders();
      agentCatalogProvidersRef.current = providers;
      const state = agentProvidersToServerState(providers);
      const snapshot = normalizeAgentServerProviderState(state);
      if (snapshot.providers.length === 0) {
        appendAgentDebugLog("server.providers catalog empty on first load");
        return false;
      }
      applyAgentProviderSnapshot(snapshot);
      agentProviderCatalogLoadedRef.current = true;
      appendAgentDebugLog(
        `server.providers catalog loaded once providers=${snapshot.providers.length} connected=${snapshot.connectedProviders.length}`
      );
      return true;
    } catch (e) {
      appendAgentDebugLog(`server.providers catalog error ${String(e)}`);
      return false;
    } finally {
      agentCatalogLoadInFlightRef.current = false;
    }
  }

  async function refreshAgentConnectedProvidersOnly() {
    // 凭据在全局 vault，与工作区无关；旧逻辑用 repo path 早退会导致「key 已写入但 UI 仍未连接」。
    // 必须整表同步 providers/models：只改 connected 会在删除自定义供应商后留下僵尸条目。
    try {
      const providers = await agentClient.listProviders();
      agentCatalogProvidersRef.current = providers;
      setAgentModelInfoByRef(indexAgentModelInfoByRef(providers));
      const state = agentProvidersToServerState(providers);
      const snapshot = normalizeAgentServerProviderState(state);
      applyAgentProviderSnapshot(snapshot);
      if (snapshot.providers.length > 0) {
        agentProviderCatalogLoadedRef.current = true;
      }
    } catch (e) {
      appendAgentDebugLog(`server.connected error ${String(e)}`);
    }
  }

  useEffect(() => {
    if (!showAgentProviderPicker) return;
    // Reset filters so the modal shows the full provider list by default.
    setAgentProviderPickerSearch("");
    setAgentProviderPickerModelSearch("");
    setAgentProviderActionMenuFor("");
    setShowAgentAuthDialogFor("");
    appendAgentDebugLog(
      `providerPicker.open presets=${PROVIDER_PRESETS.length} serverProviders=${agentProviders.length} configuredProviders=${agentConfiguredProviders.length} connectedProviders=${agentConnectedProviders.length}`
    );
  }, [showAgentProviderPicker]);

  useEffect(() => {
    setAgentProviderActionMenuFor("");
  }, [agentProviderPickerProvider]);

  async function loadAgentModelConfig(opts?: { silent?: boolean }) {
    if (!ensureRepoSelected()) return false;
    try {
      // pi 没有 per-repo 模型配置文件：当前模型是客户端选择状态，
      // 这里只保留状态形状并记录已保存模型到历史。
      const configuredModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
      setAgentConfig((prev) => ({
        configPath: prev?.configPath || "",
        configuredModel: prev?.configuredModel || configuredModel || "",
        exists: false
      }));
      if (configuredModel) rememberAgentSavedModel(configuredModel);
      return true;
    } catch (e) {
      if (!opts?.silent) {
        setError(String(e));
        setMessage("Load model config failed");
      }
      return false;
    }
  }

  function resetAgentWorkspaceBootstrapState(nextRepoId?: string) {
    const prev = agentBootstrapDoneForRepoRef.current;
    if (prev && nextRepoId && prev === nextRepoId) return;
    agentProviderCatalogLoadedRef.current = false;
    agentModelConfigLoadedRef.current = false;
    agentConfiguredModelsLoadedRef.current = false;
    agentBootstrapDoneForRepoRef.current = "";
  }

  async function ensureAgentServiceReady(repoPathArg: string): Promise<boolean> {
    const path = repoPathArg.trim();
    if (!path) return false;
    try {
      // pi 是进程内 SDK，无需等待外部服务端口；runtimeInfo 探测后端可用性即可。
      await agentClient.runtimeInfo();
      appendAgentDebugLog("service.ready (pi in-process)");
      return true;
    } catch (e) {
      appendAgentDebugLog(`service.ready error ${String(e)}`);
      return false;
    }
  }

  // ── 首次使用「认识你」：bootstrap ~/giteam + 认识会话 ──

  /** 启动一次性 onboarding bootstrap（幂等）：确保 ~/giteam 存在并刷新状态。 */
  const onboardingBootstrappedRef = useRef(false);
  useEffect(() => {
    if (!IS_TAURI || onboardingBootstrappedRef.current) return;
    onboardingBootstrappedRef.current = true;
    onboardingFlow.bootstrap((next) => {
      appendAgentDebugLog(`onboarding.bootstrap phase=${next.phase} home=${next.homePath}`);
    });
  }, []);

  /** 模型闸门：判定逻辑收敛在 lib/onboardingGate，这里只提供目录快照。 */
  function onboardingModelConfigured(modelRef: string): boolean {
    return isDefaultModelConfigured(modelRef || "", agentCatalogProvidersRef.current);
  }

  /**
   * 启动认识会话：repoPath 指向 ~/giteam，注入 onboarding system prompt。
   * agent 第一条消息即「我该怎么称呼你？」（由 model 生成，prompt 只规定行为）。
   * modelOverride：模型面板选中后立即启动时传入，优先于 draft state（React 状态
   * 异步生效，闭包读 draft 会拿到旧值——这是「选了 A 跑了 B」的时序根因）。
   */
  async function startOnboardingSession(modelOverride?: string) {
    const flow = onboardingFlow.read();
    const homePath = flow.homePath.trim();
    if (!homePath) {
      // bootstrap 尚未返回：延迟重试一次，避免闭包读到空 home 的旧快照。
      appendAgentDebugLog("onboarding.start.skip home-not-ready");
      window.setTimeout(() => {
        if (!onboardingStartInFlightRef.current && onboardingFlow.read().homePath.trim()) {
          void startOnboardingSession();
        }
      }, 120);
      return;
    }
    // 幂等守卫：bootstrap 在仓库切换时可能被多次触发，只允许首个调用走到创建分支。
    if (onboardingStartInFlightRef.current) return;
    if (flow.sessionId.trim()) {
      // 恢复链路：重启后 state 里已有 session_id。旧实现只切主页，会话既不进 agent 列表
      // 也不被选中，首页访谈视图永远拿不到 activeAgentSessionId（onboardingSessionActive=false），
      // 问题与输入框都无法出现；这里补齐完整恢复。
      const sid = flow.sessionId.trim();
      const home = homePath;
      // 模型 gate 复检：磁盘 state 可能残留「模型还没配置时就写脏的 interview 阶段」
      // （此前 draft 误放行 bug 的遗留物）。恢复分支必须与 bootstrap gate 同语义，
      // 否则空模型直接进访谈，提问/回答链路全部无法工作。
      const pendingModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
      if (!onboardingModelConfigured(pendingModel)) {
        // 启动早期 draft/catalog 可能尚未恢复：这里只暂缓恢复本会话，不把已持久化的
        // interview 阶段降级回 model_setup。等 draft/catalog 就绪后由 model-setup
        // resolved effect 重新走恢复链路，避免状态机被启动时序搅乱。
        appendAgentDebugLog(`onboarding.resume.gate model-not-configured ref=${pendingModel || "(empty)"}`);
        return;
      }
      onboardingStartInFlightRef.current = true;
      try {
        onboardingFlow.patch({ phase: "interview" });
        const summary = await agentClient.getSession(sid);
        const restored = agentSessionFromSummary(agentSummaryToChatSummary(summary), agentSessions.length + 1);
        restored.title = "认识一下";
        setAgentSessions((prev) => (
          prev.some((session) => session.id === sid)
            ? prev
            : [restored, ...prev]
        ));
        bindAgentSessionToWorkspace(sid, home, "");
        setMainMode("home");
        if (activeAgentSessionIdRef.current.trim() !== sid) {
          // 未加载消息的会话由「active 变化」effect 自动 loadAgentSessionMessages；
          // onboarding 视图读 agentMessages（即该 effect 写入的数组），访谈问题因此恢复。
          selectAgentSession(sid, "restore");
        }
        appendAgentDebugLog(`onboarding.resume session=${sid}`);
      } catch (error) {
        // 会话已被删除或服务端丢失：清空引用，走新建分支（catch 外的下方逻辑）。
        appendAgentDebugLog(`onboarding.resume.missing ${sid} ${String(error)}`);
        onboardingFlow.patch({ sessionId: "" });
        onboardingFlow.persist({ sessionId: "" });
      } finally {
        onboardingStartInFlightRef.current = false;
      }
      return;
    }
    const parsedModel = normalizeModelRef(modelOverride || activeAgentModel || agentDraftModel || "");
    const modelRef = parsedModel ? parseModelRef(parsedModel) : null;
    const modelInfo = agentModelInfoByRef[parsedModel || ""] || null;
    try {
      appendAgentDebugLog("onboarding.start requested");
      const createdAgent = await agentClient.createSession({
        repoPath: homePath,
        provider: modelRef?.provider,
        model: modelRef?.model,
        appendSystemPrompt: ONBOARDING_APPEND_SYSTEM_PROMPT,
        thinking: toPiThinkingLevel(activeAgentThinkingLevel, modelInfo)
      });
      const created = agentSummaryToChatSummary(createdAgent);
      created.title = "认识一下";
      const next = agentSessionFromSummary(created, agentSessions.length + 1);
      next.loaded = true;
      setAgentSessions((prev) => (prev.some((s) => s.id === created.id) ? prev : [next, ...prev]));
      const repoId = repos.find((repo) => normalizeWorkspacePath(repo.path) === normalizeWorkspacePath(onboardingHomePath))?.id || "";
      if (repoId) upsertSidebarAgentSession(repoId, next);
      const createdModelRef = modelRefFromAgentSummary(createdAgent) || parsedModel;
      if (createdModelRef) {
        selectAgentDraftModel(createdModelRef);
        const parsedCreated = parseModelRef(createdModelRef);
        if (parsedCreated) {
          setAgentModelProvider(parsedCreated.provider);
          setAgentSelectedModel(parsedCreated.model);
        }
      }
      selectAgentSession(created.id, "new");
      setDraftAgentSession(false);
      bindAgentSessionToWorkspace(created.id, onboardingHomePath, "");
      // 首轮访谈全自动通过工具授权（写文件装技能需要）。
      void ensureSessionPermissionPreset(created.id, "full_access");
      onboardingFlow.patch({ phase: "interview", sessionId: created.id });
      onboardingFlow.persist({ phase: "interview", sessionId: created.id });
      appendAgentDebugLog(`onboarding.started session=${created.id}`);
    } catch (error) {
      appendAgentDebugLog(`onboarding.start.error ${String(error)}`);
      setError(String(error));
      setMessage("认识会话启动失败，请检查模型配置");
    }
  }

  /**
   * onboarding 收尾判定：run 结束 + 当前是 onboarding 会话 + todo 无未完成项 → done。
   * 由 prompt finalize 调用；todo 状态优先取 agentActiveTodosRef 镜像，为空回退权威历史。
   * 兜底：agent 漏标收口 todo 但已输出「准备完成」总结时，协议标记本身即收束信号，
   * 否则 phase 会永远停在 interview，首页的导入入口也无法出现。
   */
  function maybeCompleteOnboarding(
    sessionId: string,
    failure?: string,
    authoritativeTodos?: AgentTodoItem[],
    authorityMessages?: AgentMessage[]
  ) {
    // 硬失败恢复入口：清掉上一轮的 finishing 锁，agent 下轮完成后仍能正常判定 done。
    if (failure && !isAgentAbortFailure(failure)) {
      onboardingFinishingRef.current = false;
    }
    if (onboardingFinishingRef.current) return;
    const sid = sessionId.trim();
    const flow = onboardingFlow.read();
    if (!sid || sid !== flow.sessionId.trim()) return;
    if (flow.phase === "done") return;
    // UI 镜像在 run 收口阶段会换键/清空，finalize 时机优先读权威历史里的 todowrite；
    // 镜像非空时仍优先（与界面显示一致），为空才回退权威解析。
    const todos = onboardingTodosRef.current.length > 0
      ? onboardingTodosRef.current
      : (authoritativeTodos || []);
    const hasOpen = todos.some((todo) => todo.status === "pending" || todo.status === "in_progress");
    appendAgentDebugLog(
      `onboarding.complete.check session=${sid} mirror=${onboardingTodosRef.current.length}`
      + ` authority=${authoritativeTodos?.length ?? 0} used=${todos.length} open=${hasOpen}`
      + ` phase=${flow.phase} failure=${failure ? "1" : "0"}`
    );
    if (hasOpen) {
      // 协议兜底：prompt 阶段四要求最终总结以「准备完成」开头；todo 只是过程状态，
      // 收尾不该被一张漏更新的 todo 卡锁死。失败轮不兜底，让 agent 有机会重试。
      const lastAssistantText = (() => {
        const rows = Array.isArray(authorityMessages) ? authorityMessages : [];
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          const msg = rows[i];
          if (!msg || msg.role !== "assistant") continue;
          const text = msg.parts
            .map((part) => (part && part.type === "text" ? String(part.text || "") : ""))
            .join("")
            .trim();
          if (text) return text;
        }
        return "";
      })();
      if (!failure && lastAssistantText.startsWith("准备完成")) {
        appendAgentDebugLog(`onboarding.complete.protocol-fallback session=${sid}`);
      } else {
        return;
      }
    }
    if (todos.length === 0) return; // 还在访谈段：不收尾。
    // 硬失败（provider 断流等）不算准备完成：done 是不可逆状态，失败应留在会话里
    // 让 agent 重试/总结；用户主动停止不算失败。
    if (failure && !isAgentAbortFailure(failure)) {
      appendAgentDebugLog(`onboarding.complete.skipped run-failed session=${sid} ${String(failure)}`);
      return;
    }
    onboardingFinishingRef.current = true;
    onboardingFlow.patch({ phase: "done" });
    onboardingFlow.persist({ phase: "done", sessionId: sid });
    appendAgentDebugLog(`onboarding.done session=${sid}`);
  }

  async function bootstrapAgentWorkspace(targetRepoId: string) {
    const repo = repos.find((item) => item.id === targetRepoId) || selectedRepo;
    if (!repo?.id?.trim() || !repo.path?.trim()) return;
    const repoId = repo.id.trim();

    const token = ++agentBootstrapTokenRef.current;
    agentBootstrapInFlightRef.current = true;
    appendAgentDebugLog(`bootstrap.start repo=${repoId}`);

    let providersOk = agentProviderCatalogLoadedRef.current;
    let serviceOk = false;
    let configOk = false;
    let modelConfigOk = agentModelConfigLoadedRef.current;
    let configuredModelsOk = agentConfiguredModelsLoadedRef.current;
    let sessionsOk = hasLoadedSidebarRepoSessions(repoId);
    await waitForPaint();
    const bootstrapStartedAt = Date.now();
    const isCancelled = () => agentBootstrapTokenRef.current !== token;

    try {
      // pi 进程内运行，无需加载 opencode 服务端口设置。
      if (isCancelled()) return;

      for (let attempt = 0; attempt < AGENT_BOOTSTRAP_RETRY_DELAYS_MS.length; attempt++) {
        if (isCancelled()) return;

        const targetDelay = AGENT_BOOTSTRAP_RETRY_DELAYS_MS[attempt];
        const waitMs = targetDelay - (Date.now() - bootstrapStartedAt);
        if (waitMs > 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, waitMs));
        }
        if (isCancelled()) return;

        const isLastAttempt = attempt === AGENT_BOOTSTRAP_RETRY_DELAYS_MS.length - 1;

        if (!serviceOk) {
          serviceOk = await ensureAgentServiceReady(repo.path);
        }

        if (!providersOk) {
          providersOk = await loadAgentProviderCatalogOnce();
        }

        if (!configOk && selectedRepo?.id === repoId) {
          await refreshAgentServerConfig({ syncSelection: true, includeCurrentModel: true });
          configOk = true;
        }

        if (!modelConfigOk && selectedRepo?.id === repoId) {
          modelConfigOk = await loadAgentModelConfig({ silent: !isLastAttempt });
          if (modelConfigOk) agentModelConfigLoadedRef.current = true;
        }

        if (!configuredModelsOk && selectedRepo?.id === repoId) {
          await refreshAgentConfiguredModels();
          configuredModelsOk = true;
          agentConfiguredModelsLoadedRef.current = true;
        }

        if (!sessionsOk) {
          try {
            await refreshSidebarRepoSessions(repo);
            sessionsOk = hasLoadedSidebarRepoSessions(repoId);
            if (selectedRepo?.id === repoId) {
              // repoSwitched 必须在 refresh 之前读：refresh 内会把 agentSessionsRepoIdRef 置为新 repoId，
              // 之后再读就掩盖了仓库切换，导致切仓库后 active 仍停在旧仓库会话上。
              const repoSwitched = agentSessionsRepoIdRef.current !== repoId;
              const res = await refreshAgentSessions(getRepoSessionFetchLimit(repoId));
              if (isCancelled()) return;
              // 首次选中由 bootstrap 显式负责（用户意图：切仓库/启动恢复），不再依赖对齐 effect 越权写。
              // 幂等守卫 alreadyPicked：上一轮/用户已选则不覆盖；切仓库则允许重选。
              // 系统分组会话（~/.giteam 系统会话/资料库投递会话）不在项目侧栏工作集里，
              // 同样算已选中——否则启动窗口期投递后，bootstrap 会把面板洗回项目旧会话
              // （14:56 实证：投递 reason=new 24s 后被 reason=bootstrap 覆盖）。
              const intent = agentSelectionIntentRef.current;
              const activeSid = activeAgentSessionId.trim();
              const activeIsSystemSession = activeSid
                ? (sidebarSystemSessions.some((s) => s.id === activeSid) || activeSid === onboardingSessionIdRef.current)
                : false;
              const alreadyPicked = (!!intent?.sessionId && intent.sessionId === activeAgentSessionId) || activeIsSystemSession;
              if ((!alreadyPicked || repoSwitched) && !draftAgentSession) {
                const bound = workspaceAgentBindings[normalizeWorkspacePath(repo.path)]?.activeSessionId || "";
                const list = res.mapped;
                const target = bound && list.some((s) => s.id === bound) ? bound : (list[0]?.id ?? "");
                if (target) {
                  selectAgentSession(target, bound === target ? "restore" : "bootstrap");
                } else if (res.empty && (isLastAttempt || repoSwitched)) {
                  // 列表确实为空：进入草稿态。关键：必须同时清掉跨仓库残留的 active——
                  // 否则新导入的空仓库会把上一仓库的会话 id 留在 active 上，
                  // 「active 不在列表」令右侧永久停在「加载会话中…」。
                  // repoSwitched 时提前收尾（首轮 list 成功且为空即可给干净空态，
                  // 不必等末轮重试；若后续轮次真出现会话，!alreadyPicked 会放行重选）。
                  selectAgentSession("", "bootstrap-empty", { draft: true });
                }
              }
            }
            if (sessionsOk) expandProjectSessions(repoId);
          } catch (e) {
            appendAgentDebugLog(`bootstrap.sessions attempt=${attempt} error=${String(e)}`);
          }
        }

        if (serviceOk && providersOk && configOk && modelConfigOk && configuredModelsOk && sessionsOk) {
          break;
        }
      }

      if (isCancelled()) return;

      agentBootstrapDoneForRepoRef.current = serviceOk && providersOk ? repoId : "";
      // 启动屏信号：bootstrap 首轮结束（此时会话已选中，消息水合由 agentSessionLoading 覆盖）。
      setAgentBootstrapSettled(true);
      // 首次使用分流：not_started + 未配置 → 写入 model_setup，首页展示模型配置面板；
      // not_started + 已配置 → 直接进认识会话（老用户无感）。model_setup 是用户闸口：
      // 必须由面板里明确选择模型才推进，bootstrap 不得代跳，否则清掉配置也回不到配置页。
      if (onboardingFlow.read().phase !== "done") {
        const flowPhase = onboardingFlow.read().phase;
        if (flowPhase === "not_started" && !onboardingModelConfigured(activeAgentModel || agentDraftModel || "")) {
          onboardingFlow.patch({ phase: "model_setup" });
          onboardingFlow.persist({ phase: "model_setup" });
          appendAgentDebugLog("onboarding.model-setup gate");
        } else if (flowPhase !== "model_setup") {
          void startOnboardingSession();
        }
      }
      appendAgentDebugLog(
        `bootstrap.done repo=${repoId} service=${serviceOk} providers=${providersOk} config=${configOk} modelConfig=${modelConfigOk} configuredModels=${configuredModelsOk} sessions=${sessionsOk}`
      );
    } finally {
      if (agentBootstrapTokenRef.current === token) {
        agentBootstrapInFlightRef.current = false;
      }
    }
  }

  async function loadAgentServiceSettings() {
    // pi 嵌入式运行时无需独立服务端口；保留空实现以免设置页旧入口崩溃。
  }

  async function loadControlServerSettings() {
    try {
      setControlSettingsLoaded(false);
      const cfg = await invoke<ControlServerSettings>("giteam_cli_get_settings");
      const next = normalizeControlServerSettings(cfg);
      setControlServerSettings(next);
      setControlServerSettingsSaved(next);
      if (!next.enabled) {
        setControlPairCodeInfo(null);
        setControlAccessInfo(null);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setControlSettingsLoaded(true);
    }
  }

  async function loadControlPairCode() {
    try {
      const info = await invoke<ControlPairCodeInfo>("giteam_cli_get_pair_code");
      setControlPairCodeInfo(info);
    } catch (e) {
      const msg = String(e || "");
      if (!/starting/i.test(msg)) setError(msg);
    }
  }

  async function forceRefreshControlPairCode() {
    try {
      const info = await invoke<ControlPairCodeInfo>("giteam_cli_refresh_pair_code");
      setControlPairCodeInfo(info);
    } catch (e) {
      const msg = String(e || "");
      if (!/starting/i.test(msg)) setError(msg);
    }
  }

  function openMobileControlDialog() {
    setControlPairCodeInfo(null);
    setControlAccessInfo(null);
    setControlSettingsLoaded(false);
    setShowMobileControlDialog(true);
  }

  async function loadControlAccessInfo() {
    try {
      const info = await invoke<ControlAccessInfo>("giteam_cli_get_access_info");
      setControlAccessInfo(info);
    } catch (e) {
      const msg = String(e || "");
      if (!/starting/i.test(msg)) setError(msg);
    }
  }

  async function toggleControlServiceEnabled(enabled: boolean) {
    const draft: ControlServerSettings = {
      ...controlServerSettings,
      enabled
    };
    setControlServerSettings(draft);
    setControlServerSettingsBusy(true);
    setError("");
    try {
      const saved = await invoke<ControlServerSettings>("giteam_cli_set_settings", {
        settings: {
          enabled: draft.enabled,
          host: draft.host,
          port: draft.port,
          publicBaseUrl: draft.publicBaseUrl,
          pairCodeTtlMode: resolveControlPairCodeMode(draft)
        }
      });
      const normalized = normalizeControlServerSettings(saved, draft);
      setControlServerSettingsSaved(normalized);
      setControlServerSettings((current) => (
        controlServerSettingsChanged(current, draft) ? current : normalized
      ));
      if (normalized.enabled) {
        await Promise.all([loadControlPairCode(), loadControlAccessInfo()]);
      } else {
        setControlPairCodeInfo(null);
        setControlAccessInfo(null);
      }
    } catch (e) {
      setControlServerSettings((current) => (
        current.enabled === draft.enabled
          ? { ...current, enabled: controlServerSettingsSaved.enabled }
          : current
      ));
      setError(String(e));
    } finally {
      setControlServerSettingsBusy(false);
    }
  }

  async function saveAgentServiceSettingsIfNeeded() {
    // pi 进程内运行，忽略旧的 4098 端口保存入口。
    return true;
  }

  async function saveControlServerSettingsIfNeeded() {
    const draftBase = controlServerSettings;
    if (!controlServerSettingsChanged(draftBase, controlServerSettingsSaved)) return true;
    const port = Number(draftBase.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError("Control server port must be between 1 and 65535");
      return false;
    }
    let publicBaseUrl = "";
    try {
      publicBaseUrl = normalizeControlPublicBaseUrl(draftBase.publicBaseUrl);
    } catch {
      setError("Public URL 格式无效（示例: http://192.168.1.23:4100）");
      return false;
    }
    const draft = normalizeControlServerSettings({
      ...draftBase,
      port,
      publicBaseUrl,
      authMode: normalizeControlAuthMode(draftBase.authMode),
      pairCodeTtlMode: normalizeControlPairMode(draftBase.pairCodeTtlMode)
    }, draftBase);
    setControlServerSettingsBusy(true);
    try {
      const saved = await invoke<ControlServerSettings>("giteam_cli_set_settings", {
        settings: {
          enabled: draft.enabled,
          host: draft.host,
          port,
          publicBaseUrl,
          pairCodeTtlMode: resolveControlPairCodeMode(draft)
        }
      });
      const normalized = normalizeControlServerSettings(saved, draft);
      setControlServerSettingsSaved(normalized);
      setControlServerSettings((current) => (
        controlServerSettingsChanged(current, draft) ? current : normalized
      ));
      if (normalized.enabled) {
        void loadControlPairCode();
        void loadControlAccessInfo();
      } else {
        setControlPairCodeInfo(null);
        setControlAccessInfo(null);
      }
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setControlServerSettingsBusy(false);
    }
  }

  async function closeSettingsModal() {
    leaveSettingsPage();
    setNavView("home");
    setMainMode("agent");
  }

  async function closeMobileControlDialog() {
    const ok = await saveControlServerSettingsIfNeeded();
    if (ok) setShowMobileControlDialog(false);
  }

  async function closeAgentApiDialog() {
    const ok = await saveAgentServiceSettingsIfNeeded();
    if (ok) setShowAgentApiDialog(false);
  }

  async function refreshAgentConfiguredModels() {
    if (!ensureRepoSelected()) return;
    try {
      const configured = agentProvidersToConfigCatalog(await agentClient.listProviders());
      if (!configured || configured.length === 0) return;
      setAgentProviderNames((prev) => {
        const next = { ...prev };
        for (const p of configured) {
          if (!p?.id) continue;
          if (p.name && !next[p.id]) next[p.id] = p.name;
        }
        return next;
      });
      appendAgentDebugLog(`config.catalog names synced providers=${configured.length}`);
    } catch (e) {
      appendAgentDebugLog(`config.catalog error ${String(e)}`);
    }
  }

  async function refreshAgentServerProviders() {
    await loadAgentProviderCatalogOnce();
  }

  async function openConnectProvider(providerId: string) {
    if (!ensureRepoSelected()) return;
    const pid = providerId.trim();
    if (!pid) return;
    setAgentConnectProviderId(pid);
    setAgentConnectProviderName(resolveProviderDisplayName(pid));
    setAgentConnectApiKey("");
    try {
      if (!agentProviderAuthCache[pid]) {
        // pi 当前统一使用 api key 凭据（OAuth 类型 vault 已兼容，授权流程后续接入）。
        setAgentProviderAuthCache((prev) => ({ ...prev, [pid]: [{ type: "api", label: "API key" }] }));
      }
    } catch {
      // fallback: show API key input even if auth list fails
      setAgentProviderAuthCache((prev) => ({ ...prev, [pid]: prev[pid] ?? [{ type: "api", label: "API key" }] }));
    }
  }

  async function refreshAgentServerConfig(opts?: { syncSelection?: boolean; includeCurrentModel?: boolean }) {
    if (!ensureRepoSelected()) return;
    const syncSelection = opts?.syncSelection !== false;
    const includeCurrentModel = opts?.includeCurrentModel !== false;
    try {
      // pi 数据源：统一 catalog 的 hasCredential 即"已配置"语义。
      const agentProviders = await agentClient.listProviders();
      agentCatalogProvidersRef.current = agentProviders;
      setAgentModelInfoByRef(indexAgentModelInfoByRef(agentProviders));
      const snapshot = buildAgentConfiguredProviderSnapshot(agentProvidersToGlobalConfig(agentProviders));
      setAgentGlobalConfigProviderMap(snapshot.providerMap);
      setAgentDisabledProviders(snapshot.disabledProviders);

      // Prefer /provider-derived display names when available.
      // /config is often "power-user" config and may use terse ids (e.g. k2p5) even when /provider has a nicer name (e.g. kimi2.5).
      setAgentProviderNames((prev) => {
        const next = { ...prev };
        for (const [pid, display] of Object.entries(snapshot.providerNames)) {
          if (!pid) continue;
          if (!next[pid]) next[pid] = display;
        }
        return next;
      });
      setAgentConfiguredModelsByProvider(snapshot.modelsByProvider);
      setAgentConfiguredModelNamesByProvider(snapshot.modelNamesByProvider);
      setAgentConfiguredProviders(snapshot.configuredProviders);

      if (includeCurrentModel) {
        // 会话 provider/model 以服务端 catalog 为准；此处只同步草稿预选到旁路 picker state。
        const currentModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
        if (currentModel) {
          const parsed = parseModelRef(currentModel);
          if (parsed) {
            ensureProviderExists(parsed.provider);
            if (syncSelection) {
              setAgentModelProvider(parsed.provider);
              setAgentSelectedModel(parsed.model);
            }
          }
          setAgentConfig((prev) => ({
            configPath: prev?.configPath || (agentConfig?.configPath || ""),
            configuredModel: currentModel,
            exists: true
          }));
        }
      }
      appendAgentDebugLog(`server.config synced providers=${Object.keys(snapshot.providerMap).length} configured=${snapshot.configuredProviders.length}`);
    } catch (e) {
      appendAgentDebugLog(`server.config error ${String(e)}`);
    }
  }


  // 已连接 provider 的实时模型刷新：内置快照可能过期（如 deepseek v4 上线后
  // 快照仍只有退役的 chat/reasoner），对已配置 key 的 provider 静默拉一次
  // /v1/models 合并新模型；pi 侧有 5 分钟 TTL 缓存，重复调用代价低。
  const refreshedProvidersRef = useRef<Set<string>>(new Set());
  async function refreshConnectedProviderModels() {
    if (!selectedRepo?.path) return;
    try {
      const providers = await agentClient.listProviders();
      const stale = providers.filter((provider) => provider.hasCredential && !refreshedProvidersRef.current.has(provider.provider));
      if (!stale.length) return;
      let addedTotal = 0;
      for (const provider of stale) {
        refreshedProvidersRef.current.add(provider.provider);
        const added = (await agentClient.refreshProviderModels(provider.provider).catch(() => [] as string[])) ?? [];
        addedTotal += added.length;
        if (added.length) {
          appendAgentDebugLog(`实时模型目录已更新: ${provider.provider} +${added.length} (${added.join(", ")})`);
        }
      }
      if (addedTotal > 0) {
        await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false });
        await refreshAgentConnectedProvidersOnly();
      }
    } catch {
      // 静默：模型刷新失败不影响主流程
    }
  }

  useEffect(() => {
    if (!selectedRepo?.path) return;
    void refreshConnectedProviderModels();
  }, [selectedRepo?.path]);

  function ensureProviderExists(provider: string) {
    if (!provider) return;
    setAgentProviders((prev) => (prev.includes(provider) ? prev : [...prev, provider].sort((a, b) => a.localeCompare(b))));
  }

  async function disconnectAgentProvider(providerId: string) {
    const pid = providerId.trim();
    if (!pid) return;
    if (!ensureRepoSelected()) return;
    if (getAgentProviderSource(pid) === "env") {
      setMessage("Environment provider cannot be disconnected");
      return;
    }
    setAgentDisconnectingProvider(pid);
    setError("");
    try {
      // pi：断开 = 从 vault 移除该 provider 的凭据；env 注入的凭据由 hasCredential
      // 继续识别（adapter 中 source 不会标为 env 的凭据不受影响）。
      await agentClient.removeApiKey(pid);

      if (showAgentAuthDialogFor === pid) {
        setShowAgentAuthDialogFor("");
      }
      if (agentProviderActionMenuFor === pid) {
        setAgentProviderActionMenuFor("");
      }
      await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false });
      await refreshAgentConnectedProvidersOnly();
      setMessage(`Disconnected provider: ${pid}`);
    } catch (e) {
      setError(String(e));
      setMessage("Disconnect provider failed");
    } finally {
      setAgentDisconnectingProvider("");
    }
  }

  async function removeAgentCustomProvider(providerId: string) {
    const pid = providerId.trim();
    if (!pid) return;
    // 自定义供应商目录是全局的，不依赖当前工作区。
    if (!canRemoveAgentCustomProvider(pid, agentProviderSourceById) && !isRemovableCustomProviderId(pid)) {
      setError("只有自定义供应商可以删除");
      setMessage("Only custom providers can be deleted");
      return;
    }
    const label = resolveProviderDisplayName(pid) || pid;
    setAgentDisconnectingProvider(pid);
    setError("");
    try {
      await agentClient.removeCustomProvider(pid);
      pruneLocalAgentProvider(pid);
      if (showAgentAuthDialogFor === pid) {
        setShowAgentAuthDialogFor("");
      }
      if (agentProviderActionMenuFor === pid) {
        setAgentProviderActionMenuFor("");
      }
      if (agentProviderPickerProvider === pid) {
        setAgentProviderPickerProvider("");
      }
      if (agentInlineAuthOpenFor === pid) {
        setAgentInlineAuthOpenFor("");
      }
      if (agentConnectProviderId === pid) {
        setAgentConnectProviderId("");
        setAgentConnectApiKey("");
        setAgentConnectBaseUrl("");
        setAgentConnectCustomName("");
      }
      const active = parseModelRef(activeAgentModel);
      if (active?.provider === pid) {
        // 当前选中模型属于已删供应商时清空，避免继续发到失效端点。
        const sid = activeAgentSessionId.trim();
        if (sid) {
          updateAgentSessionById(sid, (session) => {
            const next = { ...session };
            delete next.provider;
            delete next.model;
            return next;
          });
        }
        setAgentModelProvider("");
        setAgentSelectedModel("");
      }
      await refreshAgentConnectedProvidersOnly();
      if (selectedRepo) {
        await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false });
      }
      setMessage(`已删除自定义供应商：${label}`);
    } catch (e) {
      setError(String(e));
      setMessage("删除自定义供应商失败");
    } finally {
      setAgentDisconnectingProvider("");
    }
  }

  async function runAgentPrompt(options?: {
    promptOverride?: string;
    attachmentsOverride?: AgentAttachment[];
    /** 从待发送队列冲刷下一条；显式标记，避免仅凭 promptOverride 误判。 */
    fromQueue?: boolean;
    /** Send-Now 插队冲刷：正文来自意图而非队头，出队逻辑不同。 */
    fromSendNow?: boolean;
    /** 目标会话（多面板）。"" = 新建；缺省 = 聚焦面板（activeAgentSessionId）。 */
    sessionOverride?: string;
    /** 工作区覆盖（库根投递直发）：会话不挂在选中项目上，图片暂存/缓存失效/回合
     *  manifest/工作区绑定全用它；缺省沿用 selectedRepo（既有路径零改动）。 */
    repoPathOverride?: string;
    /** 模型覆盖（投递直发）：createSession 刚用它建了会话，显式传避免启动
     *  窗口期模型链未就绪时解析得空走失败回填。 */
    modelOverride?: string;
    /** 图谱引用覆盖（投递直发）：文件引用 chip，注入 graph_context 块 + 气泡 pill 展示。 */
    graphRefsOverride?: GraphContextRef[];
  }) {
    const hasSessionOverride = options?.sessionOverride !== undefined;
    // 工作区覆盖优先（库根投递直发）：会话归属库根而非选中项目。
    const effectiveRepoPath = (options?.repoPathOverride ?? "").trim() || (selectedRepo?.path ?? "");
    const promptTargetSessionId = hasSessionOverride
      ? (options?.sessionOverride ?? "").trim()
      : resolvePromptTargetSessionId();
    // 草稿目标：未指定 override 时沿用全局草稿态；指定 "" 面板总是新建。
    const targetIsDraft = hasSessionOverride
      ? !promptTargetSessionId
      : draftAgentSessionRef.current;
    // onboarding 认识会话挂载在 ~/giteam，不要求用户先选中工作区（首次使用时没有其他仓库）。
    // 库根投递直发同理：会话带 repoPathOverride，不依赖选中项目。
    const isOnboardingPrompt = promptTargetSessionId === onboardingFlow.read().sessionId.trim()
      && Boolean(onboardingFlow.read().homePath.trim());
    if (!isOnboardingPrompt && !effectiveRepoPath && !ensureRepoSelected()) return;
    const isQueueFlush = Boolean(options?.fromQueue);
    const isSendNowFlush = Boolean(options?.fromSendNow);
    // 多面板：无 override 时草稿文本读聚焦面板镜像；有 override 时读该面板的键控草稿。
    const targetDraftKey = promptTargetSessionId;
    const fallbackDraftText = hasSessionOverride
      ? (agentPromptInputBySessionRef.current[targetDraftKey] || "")
      : agentPromptInput;
    const fallbackAttachments = hasSessionOverride
      ? (agentImageAttachmentsBySessionRef.current[targetDraftKey] || [])
      : agentImageAttachments;
    const typedPrompt = (options?.promptOverride ?? fallbackDraftText).trim();
    const prompt = typedPrompt;
    const attachments = options?.attachmentsOverride !== undefined
      ? options.attachmentsOverride
      : isQueueFlush
        ? []
        : fallbackAttachments;
    const graphRefs = isQueueFlush
      ? []
      : (options?.graphRefsOverride ?? (agentGraphContextRefsBySession[promptTargetSessionId] ?? EMPTY_GRAPH_CONTEXT_REFS));
    /** 写面板引用 chip：聚焦面板同步维护全局单例镜像（与 writeTargetDraft 同规则）。 */
    const writeTargetGraphRefs = (refs: GraphContextRef[]) => {
      setAgentGraphContextRefsBySession((prev) => {
        if ((prev[targetDraftKey] ?? EMPTY_GRAPH_CONTEXT_REFS) === refs) return prev;
        if (refs.length === 0 && !(targetDraftKey in prev)) return prev;
        return { ...prev, [targetDraftKey]: refs };
      });
      if (!hasSessionOverride || promptTargetSessionId === activeAgentSessionIdRef.current.trim()) {
        setAgentGraphContextRefs(refs);
      }
    };
    if (!prompt && attachments.length === 0 && graphRefs.length === 0) return;
    /** 面板级草稿写回：聚焦面板同时维护单例镜像（快捷键/slash 等旧消费点不改）。 */
    const writeTargetDraft = (text: string) => {
      setAgentPromptInputBySession((prev) => (
        prev[targetDraftKey] === text ? prev : { ...prev, [targetDraftKey]: text }
      ));
      setAgentImageAttachmentsBySession((prev) => (
        targetDraftKey in prev && (prev[targetDraftKey] || []).length === 0 ? prev : { ...prev, [targetDraftKey]: [] }
      ));
      if (!hasSessionOverride || promptTargetSessionId === activeAgentSessionIdRef.current.trim()) {
        setAgentPromptInput(text);
        setAgentImageAttachments([]);
      }
    };
    const restoreTargetAttachments = () => {
      if (attachments.length === 0) return;
      setAgentImageAttachmentsBySession((prev) => ({ ...prev, [targetDraftKey]: attachments }));
      if (!hasSessionOverride || promptTargetSessionId === activeAgentSessionIdRef.current.trim()) {
        setAgentImageAttachments(attachments);
      }
    };
    // 在任何 await 之前上锁并清空输入，避免连按 Enter 发出两次相同内容。
    // 锁按会话分键：两个面板可并行各自发送，互不吞键。
    if (agentPromptSubmitLockBySessionRef.current[promptTargetSessionId || ":draft"]) {
      // 冲刷被锁挡住时必须重试，否则插队意图会悬空既不在队列也不在时间线。
      if (isQueueFlush) {
        if (promptTargetSessionId) scheduleNextQueuedFollowUp(promptTargetSessionId, 48);
      }
      return;
    }
    agentPromptSubmitLockBySessionRef.current[promptTargetSessionId || ":draft"] = true;
    if (!isQueueFlush) {
      writeTargetDraft("");
      writeTargetGraphRefs([]);
    }
    const releaseSubmitLock = () => {
      agentPromptSubmitLockBySessionRef.current[promptTargetSessionId || ":draft"] = false;
    };
    const restoreComposer = () => {
      if (isQueueFlush) return;
      writeTargetDraft(prompt);
      restoreTargetAttachments();
      if (graphRefs.length > 0) writeTargetGraphRefs(graphRefs);
    };
    /** 插队冲刷在写入 user 前失败：把意图放回待发送区，避免静默蒸发。 */
    const bailSendNowToQueue = (sessionIdForBail: string) => {
      if (!isSendNowFlush) return;
      const sid = sessionIdForBail.trim();
      const text = (peekSendNowIntent(sid) || prompt).trim();
      clearSendNowIntent(sid);
      if (sid && text) enqueueFollowUp(sid, text);
    };

    // busy 入队必须在任何 await 之前：否则 setModel/setThinking 期间 submit lock
    // 会吞掉二次发送，待发送区永远进不去。
    const earlySessionId = promptTargetSessionId;
    if (
      earlySessionId
      && !isQueueFlush
      && (
        agentRunBusyBySessionRef.current[earlySessionId]
        || Boolean(String(agentRunIdBySessionRef.current[earlySessionId] || "").trim())
      )
    ) {
      if (!prompt || attachments.length > 0) {
        restoreComposer();
        releaseSubmitLock();
        setMessage("任务运行中：请等待当前回合完成或先停止，再发送附件");
        return;
      }
      enqueueFollowUp(earlySessionId, prompt);
      recordAgentPromptHistoryEntry(earlySessionId, prompt);
      appendAgentDebugLog(`agent.prompt.queued session=${earlySessionId} chars=${prompt.length}`);
      setMessage("已排队：当前回复结束后继续");
      releaseSubmitLock();
      return;
    }

    // 多面板：模型按目标会话解析（会话对象上的 provider/model 是唯一真相；
    // 草稿目标沿用全局模型草稿链），不再假设目标一定是聚焦面板。
    // modelOverride（投递直发）：createSession 刚用这个模型建了会话，直接采用——
    // 启动窗口期 bootstrap 尚未拉起模型链，解析会得空走失败分支（prompt 回填
    // 输入框的「静默失败」），显式传入绕开解析时序依赖。
    const targetSessionForModel = earlySessionId
      ? agentSessionsRef.current.find((s) => s.id === earlySessionId) || null
      : null;
    const selectedModel = normalizeModelRef(options?.modelOverride
      || resolveActiveAgentModel({
        activeSessionId: earlySessionId,
        sessionModelRef: modelRefFromChatSession(targetSessionForModel),
        draftModel: agentDraftModel,
        configuredModel: agentConfig?.configuredModel || "",
        savedModels: agentSavedModels,
        connectedProviders: agentConnectedProviders,
        modelsByProvider: agentModelsByProvider,
        providerNames: agentProviderNames,
        enabledModels: agentEnabledModels
      }) || "");
    if (!selectedModel) {
      bailSendNowToQueue(earlySessionId);
      restoreComposer();
      releaseSubmitLock();
      setError("请先配置并选择模型后再发送。");
      setMessage("请先选择模型");
      openSettingsPage("models");
      return;
    }

    const onboardingRunRepoPath = isOnboardingPrompt
      ? onboardingFlow.read().homePath.trim()
      : "";
    const repoIdAtRun = selectedRepo?.id || newSessionTargetRepoId;
    // 用 ref 解析：点「新对话」后立刻发送时，state 里的 draft/active 可能尚未提交。
    // 多面板：sessionOverride 指向具体会话时无视全局草稿态（那是聚焦面板的语义）。
    let sessionId = earlySessionId;
    const shouldCreate = !sessionId || targetIsDraft;
    if (shouldCreate) {
      const attachmentOnlySeedTitle = attachments.find(
        (attachment) => !isImageAttachment(attachment)
      )?.filename || attachments[0]?.filename || "";
      sessionId = await createPersistedAgentSession(prompt || attachmentOnlySeedTitle);
    }
    if (!sessionId) {
      bailSendNowToQueue(earlySessionId);
      restoreComposer();
      releaseSubmitLock();
      return;
    }

    // 防御：若仍落在草稿意图上却拿到旧会话，强制新建，避免消息进旁路会话。
    if (draftAgentSessionRef.current && activeAgentSessionIdRef.current !== sessionId) {
      // create 已 select 到 sessionId；仅打日志便于追查串会话。
      appendAgentDebugLog(
        `agent.prompt.target session=${sessionId} draft=1 active=${activeAgentSessionIdRef.current || "-"}`
      );
    }

    // 发消息前确保当前 session hub 已同步 permission preset（覆盖：新建竞态、冷启动恢复会话）。
    await ensureSessionPermissionPreset(sessionId, agentPermissionPreset);
    // 发送前把 UI 选择落到服务端会话，并以返回 summary 回写 AgentChatSession（唯一真相）。
    const selectedParsed = parseModelRef(selectedModel);
    if (selectedParsed) {
      try {
        const updated = await agentClient.setModel(sessionId, selectedParsed.provider, selectedParsed.model);
        const serverProvider = String(updated.provider || selectedParsed.provider).trim();
        const serverModel = String(updated.model || selectedParsed.model).trim();
        updateAgentSessionById(sessionId, (session) => ({
          ...session,
          provider: serverProvider,
          model: serverModel
        }));
        setAgentModelProvider(serverProvider);
        setAgentSelectedModel(serverModel);
      } catch (error) {
        appendAgentDebugLog(`session.setModel.beforePrompt.error ${sessionId} ${String(error)}`);
        bailSendNowToQueue(sessionId);
        restoreComposer();
        releaseSubmitLock();
        setError(`模型同步失败：${String(error instanceof Error ? error.message : error)}`);
        setMessage("模型与会话不一致，请重新选择模型后再发送");
        return;
      }
    }
    // 思考档位同样按目标会话解析（思考档位本身已按会话键控在 agentSessionThinkingLevel）。
    const targetModelInfo = agentModelInfoByRef[selectedModel] || null;
    const piThinking = toPiThinkingLevel(
      clampThinkingLevelToModel(
        agentSessionThinkingLevel[sessionId] || agentDraftThinkingLevel,
        targetModelInfo
      ),
      targetModelInfo
    );
    if (piThinking) {
      try {
        await agentClient.setThinking(sessionId, piThinking);
      } catch (error) {
        appendAgentDebugLog(`session.setThinking.error ${sessionId} ${String(error)}`);
      }
    }

    bindAgentSessionToWorkspace(sessionId, effectiveRepoPath, worktreeOverview.branch || selectedBranch);
    // 会话级 mode/thinking 已由 createPersistedAgentSession（新建）与 applyAgentAgent /
    // applyAgentThinkingLevel（切换）写入；此处不再「首次锁定」，避免切换后旧值覆盖。
    // busy 用 ref 同步判定：React state 尚未提交时第二条发送不得再开一套 prompt。
    // （主入队已在函数前部 early return；此处兜住 create/setModel await 窗口里才变 busy 的竞态。）
    if (agentRunBusyBySessionRef.current[sessionId] || String(agentRunIdBySessionRef.current[sessionId] || "").trim()) {
      if (isQueueFlush) {
        releaseSubmitLock();
        scheduleNextQueuedFollowUp(sessionId, 48);
        return;
      }
      // run 进行中：只进本地跟进队列，本轮结束后再开下一次 prompt（产品选择：新 turn）。
      // 故意不调 core `steer`（其 follow_up fetcher 会同 run 注入）；两端叠加会双发。
      if (!prompt || attachments.length > 0) {
        restoreComposer();
        releaseSubmitLock();
        setMessage("任务运行中：请等待当前回合完成或先停止，再发送附件");
        return;
      }
      enqueueFollowUp(sessionId, prompt);
      recordAgentPromptHistoryEntry(sessionId, prompt);
      appendAgentDebugLog(`agent.prompt.queued.late session=${sessionId} chars=${prompt.length}`);
      setMessage("已排队：当前回复结束后继续");
      releaseSubmitLock();
      return;
    }

    const assistantId = "assistant-" + makeId();
    const runId = "run-" + makeId();
    const userId = "user-" + makeId();
    // 图片落到仓库 .giteam/prompt-attachments/，始终随消息透传给后端（对齐 opencode：直传、不降级）。
    // 后端按当前模型 input 能力分流：支持图片 → multimodal；不支持 → 不发 image block（避免
    //   provider HTTP 400），让模型基于文字回复。前端不再判断 imageInput，图片照常预览展示。
    let promptImages: Array<{ mimeType: string; path: string; relativePath: string }> = [];
    try {
      promptImages = await resolveAgentPromptImages(attachments, effectiveRepoPath);
    } catch (error) {
      appendAgentDebugLog(`agent.prompt.images.stage.error ${String(error)}`);
      bailSendNowToQueue(sessionId);
      restoreComposer();
      releaseSubmitLock();
      setError("无法准备图片附件，请重试。");
      setMessage("Image attachment failed");
      return;
    }
    const multimodalImages = promptImages;
    const fileHints = await buildAgentFileAttachmentPromptParts(attachments, effectiveRepoPath);
    const graphContextBlock = formatGraphContextBlock(graphRefs);
    const sessionPrompt = [prompt, graphContextBlock, ...fileHints].filter(Boolean).join("\n\n").trim();
    if (!sessionPrompt && multimodalImages.length === 0) {
      bailSendNowToQueue(sessionId);
      if (attachments.some((attachment) => isImageAttachment(attachment))) {
        restoreComposer();
        releaseSubmitLock();
        setError("无法读取图片附件，请重试或改用文件选择器添加图片。");
        setMessage("Image attachment failed");
      } else {
        releaseSubmitLock();
      }
      return;
    }
    const displayAttachments = attachments.map((attachment) => {
      const sourcePath = String(attachment.sourcePath || "").trim();
      return {
        id: attachment.id,
        kind: attachment.kind,
        // 有源路径优先 file://（右侧面板/系统打开都依赖它）；否则退回 dataUrl 预览。
        uri: sourcePath
          ? `file://${encodeFilePathForUrl(sourcePath)}`
          : attachment.dataUrl,
        mime: attachment.mime,
        filename: attachment.filename
      };
    });

    agentMessageCache.invalidate(effectiveRepoPath, sessionId);
    setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sessionId]: assistantId }));
    // 回合基线：发送时写工作区 manifest（路径 + sha256），结束时差集 = 本轮修改的文件。
    const manifestRepo = effectiveRepoPath || onboardingRunRepoPath;
    if (manifestRepo) {
      // 轮次序号 = 本会话第几个 user 消息（与渲染层按用户行计数的口径严格一致，
      // 含历史消息与运行时注入的 user 行）——diff 结果按此序号归档到对应轮。
      const priorUserMessages = agentSessions
        .find((session) => session.id === sessionId)
        ?.messages.filter((message) => message.role === "user").length || 0;
      const seq = priorUserMessages + 1;
      const runToken = `${sessionId}-${Date.now()}`;
      runManifestTokenRef.current[sessionId] = runToken;
      runManifestMetaRef.current[sessionId] = { token: runToken, seq };
      void invoke<number>("office_run_manifest_begin", { repoPath: manifestRepo, runToken })
        .then((count) => appendAgentDebugLog(`turnFiles.begin ok files=${count} repo=${manifestRepo}`))
        .catch((error) => {
          runManifestTokenRef.current[sessionId] = "";
          appendAgentDebugLog(`turnFiles.begin FAIL repo=${manifestRepo} ${String(error)}`);
        });
    }
    if (isQueueFlush && !isSendNowFlush) {
      // 普通队头冲刷：按 id 摘掉。插队意图在点击时已离队，此处不再 pop。
      const head = peekQueuedFollowUps(sessionId)[0];
      if (head) removeQueuedFollowUp(sessionId, head.id);
    }

    const scrollToBottom = (options?: { force?: boolean }) => {
      if (!options?.force) return;
      // 仅 force（用户发送）时恢复贴底跟随：递增 signal 让 AgentMessageStream 的 stick ref 置 true，
      // 由其持续 rAF 物理钉底接管滚到底。不再用 scrollToIndex——它依赖 defaultItemHeight(160) 估算，
      // 实测校正那一帧就是「发送后气泡下移」抖动（问题2）。
      // 多面板：钉底信号按会话键控，非聚焦面板发送后同样钉自己的流。
      bumpAgentStickResetSignal(sessionId);
      if (activeAgentSessionId === sessionId) setAgentAutoFollowLatest(true);
    };

    // 同一 run 的 user + assistant 共享 turnId，归并对账按回合成组。
    const turnId = `turn-${runId}`;
    updateAgentSessionById(sessionId, (session) => {
      const nextMessages: AgentChatMessage[] = [
        ...session.messages,
        {
          id: userId,
          role: "user",
          content: prompt,
          turnId,
          graphRefs: graphRefs.length > 0 ? graphRefs : undefined,
          attachments: displayAttachments
        },
        { id: assistantId, role: "assistant", content: "", turnId }
      ];
      return {
        ...session,
        messages: nextMessages,
        updatedAt: Date.now()
      };
    });
    updateSidebarAgentSession(repoIdAtRun, sessionId, (session) => ({ ...session, updatedAt: Date.now() }));
    scrollToBottom({ force: true });
    recordAgentPromptHistoryEntry(sessionId, prompt);
    // 插队意图在乐观 user 入时间线后才卸锁；此前远程 aborted 不得清队列/意图。
    if (isSendNowFlush || peekSendNowIntent(sessionId) === prompt) {
      clearSendNowIntent(sessionId);
    }
    agentRunBusyBySessionRef.current[sessionId] = true;
    setAgentRunBusyBySession((prev) => ({ ...prev, [sessionId]: true }));
    agentRunIdBySessionRef.current[sessionId] = runId;
    const pendingUsers = agentPendingLocalUserIdsBySessionRef.current[sessionId] || [];
    pendingUsers.push(userId);
    agentPendingLocalUserIdsBySessionRef.current[sessionId] = pendingUsers;
    // 本回合用户身份锚：后续一切 user completed（本地/远程/暂停后）只能 upsert 到这一行。
    agentOpenUserTurnBySessionRef.current = beginOpenUserTurn(
      agentOpenUserTurnBySessionRef.current,
      sessionId,
      { localUserId: userId, turnId }
    );
    releaseSubmitLock();

    const localAssistantByMessageId = new Map<string, string>();
    const localAssistantIds = [assistantId];
    let currentLocalAssistantId = assistantId;
    // 工具事件（tool.started/completed 等）自身不带 messageId，需要跟踪
    // 当前 assistant 服务端消息 id 作为 live parts 的归组键；否则工具时间线
    // 无处挂载，永远渲染不出来（只能退化为 content 里的纯文本行）。
    let currentServerAssistantId = "";
    // message.completed 之后冻结该 id：下一回合的 toolCall 常在 message.started 前到达，
    // 若仍写入上一回合 live，合并展示时会与新回合重复 → 过程中「已运行 3/1/7」、结束后对账成 2/1/4。
    const frozenAssistantMessageIds = new Set<string>();
    /** 同一服务端 user id 只消费一次 pending，防止重复 completed 吃掉下一条连发乐观气泡。 */
    const completedUserMessageIds = new Set<string>();
    const pendingToolsBeforeMessage: AgentDetailedPart[] = [];
    const queueToolBeforeMessage = (part: AgentDetailedPart) => {
      const partIdOf = (item: AgentDetailedPart) =>
        String(
          (item as { id?: string }).id
          || (item as { toolCallId?: string }).toolCallId
          || ""
        ).trim();
      const pid = partIdOf(part);
      if (!pid) return;
      const hit = pendingToolsBeforeMessage.findIndex((item) => partIdOf(item) === pid);
      if (hit < 0) {
        pendingToolsBeforeMessage.push(part);
        return;
      }
      const previous = pendingToolsBeforeMessage[hit] as any;
      const merged = { ...previous, ...(part as any) };
      const incomingToolName = String((part as any)?.toolName || "").trim();
      if (!incomingToolName && String(previous?.toolName || "").trim()) {
        merged.toolName = previous.toolName;
      }
      pendingToolsBeforeMessage[hit] = merged as AgentDetailedPart;
    };
    let eventSubscription: { close: () => void } | null = null;
    let finalized = false;
    let finalizePromise: Promise<void> | null = null;
    const closeEventSubscription = () => {
      if (eventSubscription) {
        eventSubscription.close();
        eventSubscription = null;
      }
    };
    /** 订阅已收到的事件数；>0 时禁止再整段回放 result.events（二次 ensure 会叠出同文气泡）。 */
    let liveEventCount = 0;

    const migrateLivePartsKey = (fromId: string, toId: string) => {
      const from = fromId.trim();
      const to = toId.trim();
      if (!from || !to || from === to) return;
      commitAgentLiveParts((prev) => {
        const source = prev[from];
        if (!source?.length) {
          if (!(from in prev)) return prev;
          const next = { ...prev };
          delete next[from];
          return next;
        }
        const existing = prev[to] || [];
        const merged = [...existing];
        for (const part of source) {
          const pid = String((part as { id?: string }).id || "").trim();
          if (pid && merged.some((item) => String((item as { id?: string }).id || "") === pid)) continue;
          merged.push(part);
        }
        const next = { ...prev, [to]: merged };
        delete next[from];
        return next;
      });
      commitAgentServerMessageIdByLocalId((prev) => {
        if (!(from in prev) && prev[to] === to) return prev;
        const next = { ...prev };
        delete next[from];
        next[to] = to;
        return next;
      });
    };

    const remapAssistantIdInMessages = (
      messages: AgentChatMessage[],
      fromId: string,
      toId: string
    ): AgentChatMessage[] => {
      if (!fromId || !toId || fromId === toId) return messages;
      if (messages.some((item) => item.id === toId)) {
        return messages.filter((item) => item.id !== fromId);
      }
      return messages.map((item) => {
        if (item.id !== fromId) return item;
        // remap 只换 id，turnId 必须留下，否则回合锚断裂。
        return { ...item, id: toId };
      });
    };

    /**
     * 对齐远程 ensureRemoteAssistantBubble：列表身份尽快变成服务端 messageId。
     * 禁止长期保留 assistant-* 与 server id 两套行——那是同文连发双气泡的根因。
     */
    const ensureLocalAssistant = (messageId: string): string => {
      const id = messageId.trim();
      if (!id) return currentLocalAssistantId;
      const existing = localAssistantByMessageId.get(id);
      if (existing) return existing;

      if (localAssistantByMessageId.size === 0) {
        localAssistantByMessageId.set(id, id);
        migrateLivePartsKey(assistantId, id);
        const from = assistantId;
        const idx = localAssistantIds.indexOf(from);
        if (idx >= 0) localAssistantIds[idx] = id;
        currentLocalAssistantId = id;
        currentServerAssistantId = id;
        setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sessionId]: id }));
        updateAgentSessionById(sessionId, (session) => ({
          ...session,
          messages: remapAssistantIdInMessages(session.messages, from, id),
          updatedAt: Date.now()
        }));
        return id;
      }

      localAssistantByMessageId.set(id, id);
      currentLocalAssistantId = id;
      currentServerAssistantId = id;
      setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sessionId]: id }));
      let remappedFrom = "";
      updateAgentSessionById(sessionId, (session) => {
        if (session.messages.some((message) => message.id === id)) return session;
        const last = session.messages[session.messages.length - 1];
        // 同 turn（含 provider 重试的下一次 message.started）复用这一条气泡。
        // 跨 turn 仍只允许 open 占位 remap；settled 不能被下一回合吞掉。
        const canRemap = canRemapAssistantForTurn(
          last,
          turnId,
          last ? collectAssistantPartsForPhase(last.id) : null,
          {
            frozen: Boolean(last && frozenAssistantMessageIds.has(last.id)),
            pendingTools: pendingToolsBeforeMessage.length > 0
          }
        );
        if (canRemap) {
          remappedFrom = last.id;
          migrateLivePartsKey(last.id, id);
          return {
            ...session,
            messages: remapAssistantIdInMessages(session.messages, last.id, id),
            updatedAt: Date.now()
          };
        }
        return {
          ...session,
          messages: appendAssistantMessage(session.messages, {
            id,
            role: "assistant",
            content: "",
            turnId
          }),
          updatedAt: Date.now()
        };
      });
      if (remappedFrom) {
        const idx = localAssistantIds.indexOf(remappedFrom);
        if (idx >= 0) localAssistantIds[idx] = id;
        else if (!localAssistantIds.includes(id)) localAssistantIds.push(id);
        localAssistantByMessageId.delete(remappedFrom);
      } else if (!localAssistantIds.includes(id)) {
        localAssistantIds.push(id);
      }
      return id;
    };

    const replaceAssistantMessage = (
      message: AgentMessage,
      options?: { rebuildLive?: boolean }
    ) => {
      if (message.role !== "assistant") return;
      const localId = ensureLocalAssistant(message.id);
      const mapped = agentMessageToChatMessage(message);
      if (!mapped) return;
      const softAppendCompletedTextToLive = () => {
        const textBlocks = message.parts
          .filter(
            (part): part is Extract<AgentPart, { type: "text" }> =>
              part.type === "text" && Boolean(part.text.trim())
          )
          .map((part) => part.text);
        if (textBlocks.length === 0) return;
        commitAgentLiveParts((prev) => {
          const current = prev[message.id] || [];
          const { parts, changed } = appendMissingTextPartsToLive(current, textBlocks);
          if (!changed) return prev;
          return { ...prev, [message.id]: parts };
        });
      };
      updateAgentSessionById(sessionId, (session) => {
        const current = session.messages.find((item) => item.id === localId);
        // 手动暂停后 history replace 常不带 error；保留本地已写入的「已暂停」，避免被冲掉后又由 finalize 再塞一条。
        const preservedError = String(current?.error || mapped.error || "").trim();
        // message.completed 的 mapped 没有 turnId；丢掉后同 turn 无法复用/合并，
        // 下一次重试 message.started 会再 append 一行。
        const preservedTurnId = String(current?.turnId || turnId || "").trim();
        // 完成态若暂时没有 text block，不要用空/更短 content 盖掉已流式正文。
        // 但若 live 因 merge 拼出「双份假更长」，优先折叠后的完成态/单份正文。
        const nextContent = pickPreferredAgentContent(mapped.content, current?.content);
        if (!current) {
          return {
            ...session,
            messages: appendAssistantMessage(session.messages, {
              ...mapped,
              id: localId,
              content: nextContent,
              ...(preservedTurnId ? { turnId: preservedTurnId } : {}),
              ...(preservedError ? { error: preservedError } : {})
            }),
            updatedAt: Date.now()
          };
        }
        if (
          current.content === nextContent
          && String(current.error || "").trim() === preservedError
          && agentChatUsageEquals(current.usage, mapped.usage)
          && agentChatUsageEquals(current.sessionUsage, mapped.sessionUsage)
        ) {
          if (preservedTurnId && String(current.turnId || "") !== preservedTurnId) {
            return {
              ...session,
              messages: session.messages.map((item) =>
                item.id === localId ? { ...item, turnId: preservedTurnId } : item
              ),
              updatedAt: Date.now()
            };
          }
          return session;
        }
        return {
          ...session,
          messages: session.messages.map((item) =>
            item.id === localId
              ? {
                  ...mapped,
                  id: localId,
                  content: nextContent,
                  ...(preservedTurnId ? { turnId: preservedTurnId } : {}),
                  ...(preservedError ? { error: preservedError } : {})
                }
              : item
          ),
          updatedAt: Date.now()
        };
      });
      // 流式结束后的最终 replace 不要重建 live：否则刚稳定的时间线会被 history 结构换掉，列表闪一下。
      if (options?.rebuildLive === false) {
        softAppendCompletedTextToLive();
        return;
      }
      // 按完成态消息的 block 顺序重建 live：与 session jsonl 一致（thinking → toolCall* → text），
      // 丢掉流式期乱序/幽灵工具；status/output 仍从旧 live 按 toolCallId 继承。
      const finalTools = message.parts.filter(
        (part): part is Extract<AgentPart, { type: "toolCall" }> => part.type === "toolCall" && !!part.toolCallId
      );
      commitAgentLiveParts((prev) => {
        const current = prev[message.id] || [];
        const liveToolIds = current
          .filter((part) => String((part as { type?: string }).type || "") === "toolCall")
          .map((part) => String((part as { id?: string }).id || (part as { toolCallId?: string }).toolCallId || "").trim())
          .filter(Boolean);
        const finalToolIds = finalTools.map((part) => part.toolCallId);
        const finalToolIdSet = new Set(finalToolIds);
        const liveToolIdSet = new Set(liveToolIds);
        // 批并行子卡 id 为 parent:index，不会进 history message.parts；多出来的 live 子卡不算「不一致」。
        const liveOnlyIds = liveToolIds.filter((id) => !finalToolIdSet.has(id));
        const liveOnlyAreSubagentChildren = liveOnlyIds.every((id) => {
          const indexed = parseIndexedParentToolCallId(id);
          return Boolean(indexed && finalToolIdSet.has(indexed.parentId));
        });
        // 工具集合（按 id，不要求顺序）已与完成态一致时，只就地补正文/思考，
        // 避免按 history block 顺序整段重建导致 timeline remount、列表闪一下。
        const toolsMatch =
          finalToolIds.every((id) => liveToolIdSet.has(id))
          && (liveToolIds.length === finalToolIds.length || liveOnlyAreSubagentChildren)
          && current.length > 0;
        if (toolsMatch) {
          let changed = false;
          const finalTextBlocks = message.parts.filter(
            (part): part is Extract<AgentPart, { type: "text" }> =>
              part.type === "text" && Boolean(part.text.trim())
          );
          const finalReasoningBlocks = message.parts
            .map((part, index) =>
              part.type === "reasoning" || part.type === "redactedReasoning"
                ? { index, part }
                : null
            )
            .filter((item): item is { index: number; part: Extract<AgentPart, { type: "reasoning" | "redactedReasoning" }> } => Boolean(item));
          let textOrdinal = 0;
          let reasoningOrdinal = 0;
          const next = current.map((part) => {
            const type = String((part as { type?: string }).type || "");
            const id = String((part as { id?: string }).id || "");
            if (type === "text" || id.startsWith("text:")) {
              const block = finalTextBlocks[textOrdinal++];
              if (block) {
                const liveText = String((part as { text?: string }).text || "");
                const text = pickPreferredAgentContent(block.text, liveText);
                if (liveText !== text) {
                  changed = true;
                  return { ...(part as object), type: "text", text } as AgentDetailedPart;
                }
              }
              return part;
            }
            if (type === "reasoning" || id.startsWith("reasoning:")) {
              const entry = finalReasoningBlocks[reasoningOrdinal++];
              if (entry) {
                const text = entry.part.type === "reasoning" ? entry.part.text : "";
                const redacted = entry.part.type === "redactedReasoning";
                if (
                  String((part as { text?: string }).text || "") !== text ||
                  Boolean((part as { redacted?: boolean }).redacted) !== redacted
                ) {
                  changed = true;
                  return {
                    ...(part as object),
                    type: "reasoning",
                    text,
                    ...(redacted ? { redacted: true } : {})
                  } as AgentDetailedPart;
                }
              }
              return part;
            }
            return part;
          });
          // live 尚无正文、完成态已有时再追加；若已有同文/超集 text 则跳过，避免 text:0 + text:soft 双渲。
          while (textOrdinal < finalTextBlocks.length) {
            const block = finalTextBlocks[textOrdinal++];
            const blockText = pickPreferredAgentContent(block.text);
            if (!blockText) continue;
            const already = next.some((part) => {
              const type = String((part as { type?: string }).type || "");
              const id = String((part as { id?: string }).id || "");
              if (type !== "text" && !id.startsWith("text:")) return false;
              const prev = pickPreferredAgentContent(String((part as { text?: string }).text || ""));
              if (!prev) return false;
              return prev === blockText || prev.startsWith(blockText) || blockText.startsWith(prev);
            });
            if (already) continue;
            changed = true;
            next.push({
              id: `text:soft:${textOrdinal - 1}`,
              type: "text",
              text: blockText
            } as AgentDetailedPart);
          }
          const deduped = dedupeAgentDuplicateTextParts(next);
          if (!changed && deduped.length === next.length) return prev;
          return { ...prev, [message.id]: deduped };
        }
        const liveByToolId = new Map<string, AgentDetailedPart>();
        for (const part of current) {
          if (String((part as { type?: string }).type || "") !== "toolCall") continue;
          const id = String((part as { id?: string }).id || (part as { toolCallId?: string }).toolCallId || "").trim();
          if (id) liveByToolId.set(id, part);
        }
        const next: AgentDetailedPart[] = [];
        message.parts.forEach((part, index) => {
          if (part.type === "reasoning" || part.type === "redactedReasoning") {
            const text = part.type === "reasoning" ? part.text : "";
            if (part.type === "redactedReasoning" || text.trim()) {
              next.push({
                id: `reasoning:${index}`,
                type: "reasoning",
                text,
                ...(part.type === "redactedReasoning" ? { redacted: true } : {})
              } as AgentDetailedPart);
            }
            return;
          }
          if (part.type === "text") {
            if (part.text.trim()) {
              next.push({ id: `text:${index}`, type: "text", text: part.text } as AgentDetailedPart);
            }
            return;
          }
          if (part.type === "toolCall" && part.toolCallId) {
            const existing = liveByToolId.get(part.toolCallId);
            if (existing) {
              next.push({
                ...existing,
                toolName: part.toolName || (existing as { toolName?: string }).toolName,
                ...(part.input !== undefined ? { input: part.input } : {})
              } as AgentDetailedPart);
            } else {
              next.push(buildToolPart({
                toolCallId: part.toolCallId,
                toolName: part.toolName,
                status: "running",
                input: part.input
              }));
            }
          }
        });
        // 保留 history 没有的 live 工具：批并行子卡（parent:index）、以及中止前已投影的过程态。
        // 否则暂停后 message.completed 按 history 重建会把整段子任务时间线清掉。
        for (const part of current) {
          const type = String((part as { type?: string }).type || "");
          if (type !== "toolCall") continue;
          const id = String((part as { id?: string }).id || (part as { toolCallId?: string }).toolCallId || "").trim();
          if (!id || finalToolIdSet.has(id)) continue;
          if (next.some((item) => String((item as { id?: string }).id || (item as { toolCallId?: string }).toolCallId || "").trim() === id)) {
            continue;
          }
          const indexed = parseIndexedParentToolCallId(id);
          if (indexed && finalToolIdSet.has(indexed.parentId)) {
            next.push(part);
            continue;
          }
          // 中止时 history 可能比 live 少工具：仍保留已有 toolName 的 live 卡，避免「全丢」。
          if (String((part as { toolName?: string }).toolName || "").trim()) {
            next.push(part);
          }
        }
        // 保留流式期写入的重试/失败/记忆事件（history message.parts 不含这些 ephemeral 类型）。
        // 成功重试不保留，避免「已重试」标签黏在最新正文下方。
        for (const part of current) {
          const type = String((part as { type?: string }).type || "");
          if (type !== "runtime.retry" && type !== "runtime.failure") continue;
          if (
            type === "runtime.retry"
            && String((part as { phase?: string }).phase || "").trim() === "completed"
            && (part as { success?: boolean | null }).success === true
          ) {
            continue;
          }
          const id = String((part as { id?: string }).id || "").trim();
          if (!id) continue;
          if (next.some((item) => String((item as { id?: string }).id || "") === id)) continue;
          next.push(part);
        }
        // 完成态可能尚未带上 text block：保留 live 正文，避免时间线只剩工具卡。
        const nextHasText = next.some(
          (part) =>
            String((part as { type?: string }).type || "") === "text"
            && Boolean(String((part as { text?: string }).text || "").trim())
        );
        if (!nextHasText) {
          for (const part of current) {
            const type = String((part as { type?: string }).type || "");
            const id = String((part as { id?: string }).id || "");
            if (type !== "text" && !id.startsWith("text:")) continue;
            if (!String((part as { text?: string }).text || "").trim()) continue;
            next.push(part);
          }
        }
        const deduped = dedupeAgentDuplicateTextParts(next);
        const changed =
          deduped.length !== current.length ||
          deduped.some((part, index) => {
            const prevPart = current[index] as {
              id?: string;
              type?: string;
              text?: string;
              status?: string;
              error?: string;
              phase?: string;
              attempt?: number;
              success?: boolean | null;
            } | undefined;
            if (!prevPart) return true;
            if (String(prevPart.id || "") !== String((part as { id?: string }).id || "")) return true;
            if (String(prevPart.type || "") !== String((part as { type?: string }).type || "")) return true;
            if (String(prevPart.text || "") !== String((part as { text?: string }).text || "")) return true;
            if (String(prevPart.status || "") !== String((part as { status?: string }).status || "")) return true;
            if (String(prevPart.error || "") !== String((part as { error?: string }).error || "")) return true;
            if (String(prevPart.phase || "") !== String((part as { phase?: string }).phase || "")) return true;
            if (Number(prevPart.attempt || 0) !== Number((part as { attempt?: number }).attempt || 0)) return true;
            if (Boolean(prevPart.success) !== Boolean((part as { success?: boolean | null }).success)) return true;
            return false;
          });
        return changed ? { ...prev, [message.id]: deduped } : prev;
      });
    };

    // 流式渲染批处理（对齐 super_agent_mobile STREAM_UPDATE_BATCH_MS 的双层合帧思路）：
    // delta 先入账到缓冲，24ms 窗口内合并成一次 setState；partial 快照优先于 delta 拼接。
    const STREAM_UPDATE_BATCH_MS = 24;
    type PendingStreamEntry = { delta: string; snapshot: string; contentIndex: number };
    const pendingTextStream = new Map<string, PendingStreamEntry>();
    const pendingReasoningStream = new Map<string, PendingStreamEntry>();
    let streamFlushTimer: number | null = null;

    const streamPartKey = (messageId: string, contentIndex: number) => `${messageId}::${contentIndex}`;

    const applyTextStreamEntry = (messageId: string, entry: PendingStreamEntry) => {
      const localId = ensureLocalAssistant(messageId);
      updateAgentSessionById(sessionId, (session) => ({
        ...session,
        messages: session.messages.map((item) => {
          if (item.id !== localId) return item;
          const content = pickPreferredAgentContent(
            entry.snapshot || (item.content || "") + entry.delta,
            item.content
          );
          return content === item.content ? item : { ...item, content };
        }),
        updatedAt: Date.now()
      }));
      // 同步写入 live text part，否则有 tool/reasoning 时 timeline 优先 liveParts，正文会消失
      const textPartId = `text:${entry.contentIndex}`;
      if (entry.snapshot) setAgentLivePartField(messageId, textPartId, "text", entry.snapshot);
      else if (entry.delta) patchAgentLivePartDelta(messageId, textPartId, "text", entry.delta);
    };

    const flushStreamUpdates = () => {
      if (streamFlushTimer !== null) {
        window.clearTimeout(streamFlushTimer);
        streamFlushTimer = null;
      }
      // 先落盘 reasoning 再落盘 text：reasoning 模型思考先于正文（pi 流式 ThinkingDelta→TextDelta，
      // events.rs 发 reasoning.delta 先于 message.delta）。24ms 合帧窗口内若二者首帧同到，必须先创建
      // reasoning part、再创建 text part——否则 text 先 push 进 liveParts 会排在思考之前，渲染成
      // 「正文在上、思考跑到正文下面」（用户反馈 kimi 思考错位）。后续 flush 均命中已存在 part 原地
      // 更新、顺序由首帧锁定，故只需保证首帧 reasoning 在前即可。
      pendingReasoningStream.forEach((entry, key) => {
        const messageId = key.split("::")[0] || key;
        // 按 content block index 区分多段思考；字段名必须是 text（ReasoningGroup 读 part.text）
        const reasoningPartId = `reasoning:${entry.contentIndex}`;
        if (entry.snapshot) setAgentLivePartField(messageId, reasoningPartId, "text", entry.snapshot);
        else if (entry.delta) patchAgentLivePartDelta(messageId, reasoningPartId, "text", entry.delta);
      });
      pendingReasoningStream.clear();
      pendingTextStream.forEach((entry, key) => {
        const messageId = key.split("::")[0] || key;
        applyTextStreamEntry(messageId, entry);
      });
      pendingTextStream.clear();
      scrollToBottom();
    };

    const scheduleStreamFlush = () => {
      if (streamFlushTimer !== null) return;
      streamFlushTimer = window.setTimeout(flushStreamUpdates, STREAM_UPDATE_BATCH_MS);
    };

    const queueStreamDelta = (
      queue: Map<string, PendingStreamEntry>,
      messageId: string,
      contentIndex: number,
      delta: string,
      snapshot: string
    ) => {
      if (!messageId || (!delta && !snapshot)) return;
      const key = streamPartKey(messageId, contentIndex);
      const prev = queue.get(key) || { delta: "", snapshot: "", contentIndex };
      prev.delta += delta;
      if (snapshot) prev.snapshot = snapshot;
      prev.contentIndex = contentIndex;
      queue.set(key, prev);
      scheduleStreamFlush();
    };

    const cancelStreamBatch = () => {
      // 中断/失败收口也会走这里：必须先落盘合帧缓冲，再清 timer。
      // 否则已到前端、尚未 flush 的正文/思考会被直接丢掉，表现为「中断后回复空白」。
      if (pendingTextStream.size > 0 || pendingReasoningStream.size > 0) {
        flushStreamUpdates();
        return;
      }
      if (streamFlushTimer !== null) window.clearTimeout(streamFlushTimer);
      streamFlushTimer = null;
    };

    const updateToolPart = (messageId: string, part: AgentDetailedPart) => {
      // 禁止回退到 session 级孤儿桶：空 messageId 时工具无处归属，硬塞会在过程中虚增
      // 「已运行 N 条」，结束后 history 对账又对不上。等 message.started 建立 current 后再挂。
      let id = messageId.trim();
      if (!id) {
        // 某些运行时会先推 toolCall.started，再推 message.started。先缓存而不是丢弃，
        // 否则 MCP 工具会在首帧缺少 part，后续补齐时被追加到错误的位置。
        queueToolBeforeMessage(part);
        return;
      }
      if (frozenAssistantMessageIds.has(id)) {
        const pid = String(
          (part as { id?: string }).id
          || (part as { toolCallId?: string }).toolCallId
          || ""
        ).trim();
        const liveOnFrozen = agentLivePartsByServerMessageIdRef.current[id] || [];
        const partIdOf = (item: AgentDetailedPart) =>
          String(
            (item as { id?: string }).id
            || (item as { toolCallId?: string }).toolCallId
            || ""
          ).trim();
        const existsOnFrozen = Boolean(pid && liveOnFrozen.some((item) => partIdOf(item) === pid));
        const indexed = pid ? parseIndexedParentToolCallId(pid) : null;
        const parentOnFrozen = Boolean(
          indexed
          && liveOnFrozen.some((item) => partIdOf(item) === indexed.parentId)
        );
        // 子任务终态/进度：工具卡已在该冻结消息上（或父 task 在其上）时必须写回，不能丢到下一条。
        if (existsOnFrozen || parentOnFrozen) {
          upsertAgentLivePart(id, part);
          scrollToBottom();
          return;
        }
        // 已完成回合不再收全新工具；挂到尚未冻结的当前回合，否则先缓冲到下一次 message.started。
        const current = currentServerAssistantId.trim();
        if (current && current !== id && !frozenAssistantMessageIds.has(current)) {
          id = current;
        } else {
          queueToolBeforeMessage(part);
          return;
        }
      }
      upsertAgentLivePart(id, part);
      scrollToBottom();
    };

    const onAgentEvent = (envelope: AgentEvent) => {
      if (envelope.sessionId !== sessionId || envelope.runId !== runId) return;
      liveEventCount += 1;
      const event = envelope.event;
      switch (event.type) {
        case "message.delta":
          if (event.messageId) currentServerAssistantId = event.messageId;
          queueStreamDelta(
            pendingTextStream,
            event.messageId || "",
            Number(event.index) || 0,
            event.delta || "",
            event.partial || ""
          );
          break;
        case "reasoning.delta":
          if (event.messageId) {
            currentServerAssistantId = event.messageId;
            queueStreamDelta(
              pendingReasoningStream,
              event.messageId,
              Number(event.index) || 0,
              event.delta || "",
              event.partial || ""
            );
          }
          break;
        case "message.completed":
          // 先冲刷未落盘的 text/reasoning，再以完成态为准重建；只丢弃缓冲会导致
          // soft-append 另起 text:soft，与稍后/已有的 text:N 双份渲染。
          flushStreamUpdates();
          if (event.message && typeof event.message !== "string") {
            const completedId = event.message.id;
            for (const key of [...pendingTextStream.keys()]) {
              if (key === completedId || key.startsWith(`${completedId}::`)) pendingTextStream.delete(key);
            }
            for (const key of [...pendingReasoningStream.keys()]) {
              if (key === completedId || key.startsWith(`${completedId}::`)) pendingReasoningStream.delete(key);
            }
            // 用户消息正式落地：与远程路径共用 commitUserCompletedIntoMessages。
            if (event.message.role === "user") {
              const mappedUser = agentMessageToChatMessage(event.message);
              if (mappedUser) {
                if (completedUserMessageIds.has(mappedUser.id)) break;
                completedUserMessageIds.add(mappedUser.id);

                const liveId = currentServerAssistantId || currentLocalAssistantId;
                const liveActive = Boolean(liveId) && !frozenAssistantMessageIds.has(liveId);
                updateAgentSessionById(sessionId, (session) => {
                  const committed = commitUserCompletedIntoMessages({
                    sessionId,
                    messages: session.messages,
                    mapped: mappedUser,
                    pendingBySession: agentPendingLocalUserIdsBySessionRef.current,
                    openTurnBySession: agentOpenUserTurnBySessionRef.current,
                    serverIdByLocalId: agentServerMessageIdByLocalIdRef.current,
                    liveAssistantId: liveActive ? liveId : "",
                    isStillOpenAssistant: (id) => canInsertBeforeAssistantMessage(id),
                    onMapLocalToServer: (localUserId, serverUserId) => {
                      commitAgentServerMessageIdByLocalId((prev) => (
                        prev[localUserId] === serverUserId
                          ? prev
                          : { ...prev, [localUserId]: serverUserId }
                      ));
                    }
                  });
                  // 迟到重播（服务端行已在时间线且锚已收口）：放弃投递，保持现状。
                  if (!committed.anchorUpdate) return session;
                  return {
                    ...session,
                    messages: committed.messages,
                    updatedAt: Date.now()
                  };
                });
              }
              break;
            }
            // 已 finalize（含手动暂停）后不再按 history 重建 live，否则会冲掉已落盘的子卡/时间线。
            // 用户点停止后 busy 已先清掉：此时 history 往往还没带上半截流式正文，重建会把可见回复洗成空白。
            replaceAssistantMessage(event.message, {
              rebuildLive: !finalized && Boolean(agentRunBusyBySessionRef.current[sessionId])
            });
            if (completedId) frozenAssistantMessageIds.add(completedId);
          }
          break;
        case "message.started": {
          // 仅 assistant 的 started 绑定回复气泡。user 的 MessageStart 若误绑，
          // serverMessageId→assistant 会把用户正文当成助手流式输出（未请求模型也会「打字」）。
          const startedMessageId = String(event.messageId || "").trim();
          const startedRole = String((event as { role?: string }).role || "").trim().toLowerCase();
          const looksLikeUserId = startedMessageId.startsWith("user-");
          if (
            looksLikeUserId ||
            startedRole === "user" ||
            startedRole === "tool" ||
            startedRole === "custom"
          ) {
            break;
          }
          if (startedMessageId) {
            const previousServerId = currentServerAssistantId;
            currentServerAssistantId = startedMessageId;
            ensureLocalAssistant(startedMessageId);
            // 首包失败时重试事件可能写在 retry-pending 键下，迁到真实 messageId。
            if (
              previousServerId &&
              previousServerId.startsWith("retry-pending:") &&
              previousServerId !== startedMessageId
            ) {
              commitAgentLiveParts((prev) => {
                const pending = prev[previousServerId];
                if (!pending?.length) return prev;
                const existing = prev[startedMessageId] || [];
                const merged = [...existing];
                for (const part of pending) {
                  const id = String((part as { id?: string }).id || "").trim();
                  if (!id || merged.some((item) => String((item as { id?: string }).id || "") === id)) continue;
                  merged.push(part);
                }
                const next = { ...prev, [startedMessageId]: merged };
                delete next[previousServerId];
                return next;
              });
              localAssistantByMessageId.delete(previousServerId);
            }
            // Codex：缓冲工具挂到新的 active cell，不回写已冻结回合。
            if (pendingToolsBeforeMessage.length > 0) {
              const queued = pendingToolsBeforeMessage.splice(0, pendingToolsBeforeMessage.length);
              for (const part of queued) {
                upsertAgentLivePart(startedMessageId, part);
              }
              scrollToBottom();
            }
          }
          break;
        }
        case "toolCall.started": {
          // 先冲刷未落盘的 reasoning/text，避免 24ms 合帧窗口内 tool 先入列、思考后到而乱序
          flushStreamUpdates();
          // LLM 流式生成 tool call 的开始；执行开始时 tool.started 会用完整 input 覆盖同 id part。
          // 禁止 makeId()：空 toolCallId 时跳过，否则过程中会累积幽灵工具，结束后 history 对账数量变少。
          const startedToolCallId = String(event.toolCallId || "").trim();
          if (startedToolCallId) {
            updateToolPart(currentServerAssistantId, buildToolPart({
              toolCallId: startedToolCallId,
              toolName: event.toolName || "",
              status: "running"
            }));
          }
          break;
        }
        case "toolCall.delta": {
          // 流式参数增量：累积到 inputRaw，tool.started 到达后被完整 input 取代。
          const deltaToolCallId = String(event.toolCallId || "").trim();
          if (deltaToolCallId && event.delta) {
            const targetId = currentServerAssistantId.trim();
            if (targetId && frozenAssistantMessageIds.has(targetId)) {
              let pending = pendingToolsBeforeMessage.find(
                (item) => String((item as { id?: string }).id || "").trim() === deltaToolCallId
              ) as { id?: string; inputRaw?: string } | undefined;
              if (!pending) {
                pending = buildToolPart({ toolCallId: deltaToolCallId, toolName: "", status: "running" }) as {
                  id?: string;
                  inputRaw?: string;
                };
                pendingToolsBeforeMessage.push(pending as AgentDetailedPart);
              }
              pending.inputRaw = `${pending.inputRaw || ""}${event.delta}`;
            } else if (targetId) {
              patchAgentLivePartDelta(targetId, deltaToolCallId, "inputRaw", event.delta);
            } else {
              const pending = pendingToolsBeforeMessage.find(
                (item) => String((item as { id?: string }).id || "").trim() === deltaToolCallId
              );
              if (pending) {
                pending.inputRaw = `${(pending as { inputRaw?: string }).inputRaw || ""}${event.delta}`;
              } else {
                const pendingPart = buildToolPart({
                  toolCallId: deltaToolCallId,
                  toolName: "",
                  status: "running"
                });
                (pendingPart as { inputRaw?: string }).inputRaw = event.delta;
                queueToolBeforeMessage(pendingPart);
              }
            }
          }
          break;
        }
        case "runtime.retry": {
          // 兼容 camelCase / snake_case（旧事件曾漏 rename）。
          const rawMax =
            Number((event as { maxAttempts?: number }).maxAttempts)
            || Number((event as { max_attempts?: number }).max_attempts)
            || 0;
          const rawDelay =
            (event as { delayMs?: number | null }).delayMs
            ?? (event as { delay_ms?: number | null }).delay_ms
            ?? null;
          const attempt = Number(event.attempt) || 0;
          const maxAttempts = rawMax > 0 ? rawMax : 10;
          const phase = String(event.phase || "started");
          // 尚无 server messageId（首包即失败）时，用本地 assistant 占位键，流式映射建立后仍可读。
          if (!currentServerAssistantId && currentLocalAssistantId) {
            currentServerAssistantId = `retry-pending:${runId}`;
            localAssistantByMessageId.set(currentServerAssistantId, currentLocalAssistantId);
            commitAgentServerMessageIdByLocalId((prev) => ({
              ...prev,
              [currentLocalAssistantId]: currentServerAssistantId
            }));
          }
          if (currentServerAssistantId) {
            // 固定 id：同一条重试行原地更新，避免每次 attempt 堆一行「重试中」。
            // attempt 只升不降：abort 收口若带上较小 attempt（竞态/重复 End）不得把
            // 已展示的「重试中 3/10」落地成 2/10。
            const prevRetry = (agentLivePartsByServerMessageIdRef.current[currentServerAssistantId] || [])
              .find((part) => String((part as { id?: string }).id || "").trim() === "runtime.retry") as
              | { attempt?: number; maxAttempts?: number }
              | undefined;
            const prevAttempt = Number(prevRetry?.attempt) || 0;
            const settledAttempt = Math.max(prevAttempt, attempt);
            const retryPart: Record<string, unknown> = {
              id: "runtime.retry",
              type: "runtime.retry",
              phase,
              attempt: settledAttempt,
              delayMs: rawDelay,
              success: event.success ?? null,
              error: event.error || "",
              status: phase === "started" ? "running" : event.success ? "completed" : "error"
            };
            // completed 事件常不带 maxAttempts，缺省不覆盖已写入值。
            if (rawMax > 0) {
              retryPart.maxAttempts = rawMax;
            } else if (phase === "started") {
              retryPart.maxAttempts = maxAttempts;
            } else if (Number(prevRetry?.maxAttempts) > 0) {
              retryPart.maxAttempts = Number(prevRetry?.maxAttempts);
            }
            // 成功重试对用户已无信息量：直接移除，避免「已重试」永久挂在最新正文下方。
            if (phase === "completed" && event.success) {
              commitAgentLiveParts((prev) => {
                const mid = currentServerAssistantId.trim();
                const current = prev[mid];
                if (!Array.isArray(current) || current.length === 0) return prev;
                const next = current.filter(
                  (part) => String((part as { type?: string }).type || "") !== "runtime.retry"
                );
                if (next.length === current.length) return prev;
                return { ...prev, [mid]: next };
              });
            } else {
              upsertAgentLivePart(currentServerAssistantId, retryPart);
              // 清掉旧版按 attempt/phase 生成的多行 retry:*，只留 runtime.retry 一条。
              commitAgentLiveParts((prev) => {
                const mid = currentServerAssistantId.trim();
                const current = prev[mid];
                if (!Array.isArray(current) || current.length === 0) return prev;
                const next = current.filter((part) => {
                  const type = String((part as { type?: string }).type || "");
                  if (type !== "runtime.retry") return true;
                  return String((part as { id?: string }).id || "").trim() === "runtime.retry";
                });
                if (next.length === current.length) return prev;
                return { ...prev, [mid]: next };
              });
            }
          }
          setMessage(
            phase === "completed"
              ? event.success
                ? "请求重试成功"
                : `请求重试失败${event.error ? `: ${event.error}` : ""}`
              : `请求失败，正在自动重试 (${attempt || "?"}/${maxAttempts})${event.error ? `: ${event.error}` : ""}`
          );
          break;
        }
        case "runtime.compaction":
          setMessage(
            event.phase === "started"
              ? "上下文过长，正在自动压缩…"
              : event.error
                ? `上下文压缩失败: ${event.error}`
                : "上下文压缩完成"
          );
          break;
        case "runtime.notice":
          // 结构化运行期通知（如图片能力拒绝）：只在状态栏提示用户，不进入
          // 消息历史/标题，也不打扰助手气泡的正文流。
          if (typeof event.message === "string" && event.message) {
            setMessage(event.message);
          }
          break;
        case "runtime.warning":
          if (typeof event.message === "string" && event.message) {
            appendAgentDebugLog(`runtime.warning ${event.message}`);
            // Provider 错误以前只进 debug，余额不足/401 时 UI 会卡在空的「运行中 1 步骤」。
            // 立刻挂到助手气泡，并刷新状态栏，避免用户误以为无响应。
            const warningText = String(event.message).trim();
            if (/^Provider error\b/i.test(warningText)) {
              const readable = humanizeAgentError(warningText);
              setMessage(readable);
              if (!currentServerAssistantId && currentLocalAssistantId) {
                currentServerAssistantId = `warning-pending:${runId}`;
                localAssistantByMessageId.set(currentServerAssistantId, currentLocalAssistantId);
                commitAgentServerMessageIdByLocalId((prev) => ({
                  ...prev,
                  [currentLocalAssistantId]: currentServerAssistantId
                }));
              }
              if (currentServerAssistantId) {
                upsertAgentLivePart(currentServerAssistantId, {
                  id: "runtime.failure",
                  type: "runtime.failure",
                  error: readable,
                  status: "error"
                });
              }
            }
          }
          break;
        case "interaction.requested": {
          // PR6：工具执行前/提问发起的裁决请求。auto（自动接受）在后端只发单条
          // resolved(auto) 审计事件、不发 requested，因此这里永远不会收到 auto 的卡片。
          const interaction = event.interaction;
          // 事件只从其所属会话（或其子 agent 镜像）的 stream 到达：
          // 子 agent 审批的 sessionId 是子会话 id，不能按 sessionId 过滤，否则
          // 子任务权限卡永远不出现 → 审批静默挂满 300s 超时（stall 误杀根因）。
          // fromChildSession 标记让权限卡过滤放行（显示条件按 stream 归属判定）。
          // 标记位于 envelope 外层（镜像发布时置位），内层 event 不携带。
          if (interaction) {
            const tagged = envelope.fromChildSession
              ? { ...interaction, parentSessionId: sessionId }
              : interaction;
            setAgentInteractions((prev) => {
              const next = prev.filter((item) => item.id !== interaction.id);
              return [...next, tagged];
            });
          }
          break;
        }
        case "interaction.resolved": {
          // resolved（用户回复/超时/中止/自动）一律移除卡片。
          const resolvedId = String(event.id || "").trim();
          if (resolvedId) {
            setAgentInteractions((prev) => prev.filter((item) => item.id !== resolvedId));
          }
          break;
        }
        case "tool.started": {
          flushStreamUpdates();
          const toolStartedId = String(event.toolCallId || "").trim();
          // onboarding 收尾兜底：todowrite 的 started 事件携带完整 todo 快照，直接落
          // ref。finalize 时历史投影/换键可能让权威解析为空，事件链路是最可靠的来源。
          if (String(event.toolName || "").trim() === "todowrite"
            && sessionId === onboardingFlow.read().sessionId.trim()) {
            const eventTodos = parseAgentTodoItems(event.input);
            if (eventTodos.length > 0) onboardingTodosRef.current = eventTodos;
          }
          if (toolStartedId) {
            updateToolPart(currentServerAssistantId, buildToolPart({
              toolCallId: toolStartedId,
              toolName: event.toolName || "",
              status: "running",
              input: event.input
            }));
          }
          break;
        }
        case "tool.progress": {
          const toolProgressId = String(event.toolCallId || "").trim();
          if (toolProgressId) {
            updateToolPart(currentServerAssistantId, buildToolPart({
              toolCallId: toolProgressId,
              toolName: event.toolName || "",
              status: "running",
              output: event.output
            }));
          }
          // office 工具实时预览：progress details 带 path/sheet/range，首个进度
          // 打开右侧面板，其后每个检查点静默重读文件并跟随正在写的表/选区。
          if (isMutatingOfficeToolName(event.toolName)) {
            const progressDetails = extractToolDetails(event.output);
            const previewPath = String(progressDetails?.path || "").trim();
            if (toolProgressId && previewPath) {
              const known = agentOfficePreviewCallsRef.current.has(toolProgressId);
              const changes = Array.isArray(progressDetails?.changes) ? progressDetails?.changes : null;
              // edit_docx 且预览已打开：段落级 DOM patch（不重读文件、不整树重渲染）。
              if (known && event.toolName === "edit_docx" && changes) {
                setSelectedWorktreeContent((prev) =>
                  prev
                    ? {
                        ...prev,
                        office: {
                          ...prev.office,
                          changes: changes as NonNullable<GitWorktreeFileContent["office"]>["changes"]
                        }
                      }
                    : prev
                );
              } else {
                void refreshAgentOfficePreview(toolProgressId, previewPath, {
                  open: !known,
                  sheet: typeof progressDetails?.sheet === "string" ? progressDetails.sheet : undefined,
                  range: typeof progressDetails?.range === "string" ? progressDetails.range : undefined,
                  changes: changes as NonNullable<GitWorktreeFileContent["office"]>["changes"] | undefined
                });
              }
            }
          }
          break;
        }
        case "tool.completed": {
          const toolCompletedId = String(event.toolCallId || "").trim();
          if (toolCompletedId) {
            const completedPart = buildToolPart({
              toolCallId: toolCompletedId,
              toolName: event.toolName || "",
              status: event.isError ? "error" : "completed",
              output: event.output
            });
            updateToolPart(currentServerAssistantId, completedPart);
            // office 工具收尾：成功时以最终文件刷新一次预览（hint 沿用最后聚焦）。
            if (isMutatingOfficeToolName(event.toolName) && !event.isError) {
              const completedDetails = extractToolDetails(event.output);
              const known = agentOfficePreviewCallsRef.current.get(toolCompletedId);
              const previewPath = String(completedDetails?.path || known?.path || "").trim();
              if (previewPath) {
                const first = !agentOfficePreviewCallsRef.current.has(toolCompletedId);
                void refreshAgentOfficePreview(toolCompletedId, previewPath, {
                  open: first,
                  sheet: typeof completedDetails?.sheet === "string" ? completedDetails.sheet : undefined,
                  range: typeof completedDetails?.range === "string" ? completedDetails.range : undefined,
                  changes: Array.isArray(completedDetails?.changes)
                    ? (completedDetails?.changes as NonNullable<GitWorktreeFileContent["office"]>["changes"])
                    : undefined
                });
              }
            }
            const toolName = String(
              event.toolName
              || (completedPart as { toolName?: string }).toolName
              || ""
            ).trim();
            if (toolName === "task") {
              const details = (completedPart as { details?: unknown }).details;
              const live = agentLivePartsByServerMessageIdRef.current;
              const partIdOf = (item: AgentDetailedPart) =>
                String(
                  (item as { id?: string }).id
                  || (item as { toolCallId?: string }).toolCallId
                  || ""
                ).trim();
              let targetMid = currentServerAssistantId.trim();
              if (!(live[targetMid] || []).some((item) => partIdOf(item) === toolCompletedId)) {
                for (const mid of frozenAssistantMessageIds) {
                  if ((live[mid] || []).some((item) => partIdOf(item) === toolCompletedId)) {
                    targetMid = mid;
                    break;
                  }
                }
              }
              const existing = live[targetMid] || [];
              const children = buildBatchTaskChildPartsFromDetails(
                toolCompletedId,
                details,
                existing
              );
              for (const child of children) {
                updateToolPart(targetMid, child);
              }
            }
          }
          break;
        }
        case "subagent.started": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          if (!toolCallId) break;
          // 子会话 id 登记：远程事件乐观建壳的守门表（patchRemoteSession）。
          const childSid = String(event.childSessionId || "").trim();
          if (childSid) {
            subagentSessionIdsRef.current.add(childSid);
          }
          const indexed = parseIndexedParentToolCallId(toolCallId);
          let description = String(event.description || "").trim();
          if (!description && indexed) {
            const siblings =
              agentLivePartsByServerMessageIdRef.current[currentServerAssistantId.trim()] || [];
            const parent = siblings.find((candidate) => {
              const id = String(
                (candidate as { toolCallId?: string }).toolCallId
                  || (candidate as { id?: string }).id
                  || ""
              ).trim();
              return id === indexed.parentId;
            });
            description = extractTaskDescriptionFromParentInput(parent, indexed.index);
          }
          // 运行中种子提问：pi 内核 run 结束才落 user 消息，运行中抽屉拿不到。
          // 从父 task 的 prompt（tasks[i].prompt / input.prompt）种入完整原文。
          let promptSeed = "";
          if (childSid) {
            const siblingList = agentLivePartsByServerMessageIdRef.current[currentServerAssistantId.trim()] || [];
            const parentForPrompt = indexed
              ? siblingList.find((candidate) => {
                const id = String(
                  (candidate as { toolCallId?: string }).toolCallId
                    || (candidate as { id?: string }).id
                    || ""
                ).trim();
                return id === indexed.parentId;
              })
              : siblingList.find((candidate) => {
                const id = String(
                  (candidate as { toolCallId?: string }).toolCallId
                    || (candidate as { id?: string }).id
                    || ""
                ).trim();
                return id === toolCallId;
              });
            promptSeed = extractTaskPromptFromParentInput(
              parentForPrompt,
              indexed ? indexed.index : undefined
            );
          }
          // 不写 timeline: []，避免 started 晚于 childEvent 时清空已投影的工具步骤。
          if (childSid && autoOpenChildSessionPaneRef.current) {
            // 子任务出现时自动打开右栏轻量阅读页签（设置：子任务自动查看）。
            void openAgentChildSession(childSid, description, promptSeed);
          }
          updateToolPart(currentServerAssistantId, enrichTaskToolPart({
            id: toolCallId,
            type: "toolCall",
            toolCallId,
            toolName: "task",
            status: "running",
            subagentStatus: "running",
            childSessionId: event.childSessionId,
            childRunId: event.childRunId,
            subagentType: event.subagentType,
            startedAtMs: Date.now(),
            ...(description ? { description } : {})
          }));
          break;
        }
        case "subagent.progress": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          if (!toolCallId) break;
          // 只写进度字段；标题等由既有 part / enrich 保留，避免空 description 冲掉。
          updateToolPart(currentServerAssistantId, enrichTaskToolPart({
            id: toolCallId,
            type: "toolCall",
            toolCallId,
            toolName: "task",
            status: "running",
            subagentStatus: "running",
            toolCount: event.toolCount,
            currentToolName: event.currentToolName,
            elapsedMs: event.elapsedMs
          }));
          break;
        }
        case "subagent.childEvent": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          const nested = event.event;
          if (!toolCallId || !nested) break;
          commitAgentLiveParts((prev) => {
            const mid = currentServerAssistantId.trim();
            if (!mid) return prev;
            const list = prev[mid] || [];
            const idx = list.findIndex((p) => String((p as any).id || "") === toolCallId || String((p as any).toolCallId || "") === toolCallId);
            if (idx < 0) {
              const indexed = parseIndexedParentToolCallId(toolCallId);
              let description = "";
              if (indexed) {
                const parent = list.find((candidate) => {
                  const id = String(
                    (candidate as { toolCallId?: string }).toolCallId
                      || (candidate as { id?: string }).id
                      || ""
                  ).trim();
                  return id === indexed.parentId;
                });
                description = extractTaskDescriptionFromParentInput(parent, indexed.index);
              }
              const seeded = enrichTaskToolPart({
                id: toolCallId,
                type: "toolCall",
                toolCallId,
                toolName: "task",
                status: "running",
                subagentStatus: "running",
                childSessionId: event.childSessionId,
                timeline: [],
                ...(description ? { description } : {})
              });
              return {
                ...prev,
                [mid]: [...list, applySubagentChildEventToPart(seeded, nested)]
              };
            }
            const next = list.slice();
            next[idx] = applySubagentChildEventToPart(next[idx], nested);
            return { ...prev, [mid]: next };
          });
          // 纸张抽屉实时流：事件流与父卡投影同一来源（subagent.childEvent），
          // 面板打开期间增量写入 liveParts/reasoning/message 文本，切换即可见。
          const childPanelSid = String(event.childSessionId || "").trim();
          if (childPanelSid) {
            setAgentChildSessionPanel((panel) => {
              if (!panel || panel.sessionId !== childPanelSid) return panel;
              return applyChildPanelEvent(panel, nested);
            });
          }
          scrollToBottom();
          break;
        }
        case "subagent.completed": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          if (!toolCallId) break;
          updateToolPart(currentServerAssistantId, enrichTaskToolPart({
            id: toolCallId,
            type: "toolCall",
            toolCallId,
            toolName: "task",
            status: "completed",
            subagentStatus: "completed",
            childSessionId: event.childSessionId,
            summary: event.summary,
            output: event.summary,
            toolCount: event.toolCount,
            elapsedMs: event.elapsedMs,
            currentToolName: ""
          }));
          // 抽屉正在查看该子会话时，用 JSONL 权威快照对账一次：
          // 流式期间只投影工具与当前正文，结束后 history 才有完整 parts/usage。
          const completedChildSid = String(event.childSessionId || "").trim();
          if (completedChildSid) {
            void refreshAgentChildSessionPanel(completedChildSid);
          }
          break;
        }
        case "subagent.failed": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          if (!toolCallId) break;
          updateToolPart(currentServerAssistantId, enrichTaskToolPart({
            id: toolCallId,
            type: "toolCall",
            toolCallId,
            toolName: "task",
            status: "error",
            subagentStatus: "failed",
            childSessionId: event.childSessionId,
            isError: true,
            summary: event.error,
            output: event.error
          }));
          // 失败也要对账：JSONL 收尾窗口已落盘（含 abort 截止内容），
          // 抽屉正在查看该子会话时用权威快照刷新，避免永远停在流式/加载态。
          const failedChildSid = String(event.childSessionId || "").trim();
          if (failedChildSid) {
            void refreshAgentChildSessionPanel(failedChildSid);
          }
          break;
        }
        case "subagent.aborted": {
          const toolCallId = String(event.parentToolCallId || "").trim();
          if (!toolCallId) break;
          updateToolPart(currentServerAssistantId, enrichTaskToolPart({
            id: toolCallId,
            type: "toolCall",
            toolCallId,
            toolName: "task",
            status: "error",
            subagentStatus: "aborted",
            childSessionId: event.childSessionId,
            isError: true,
            summary: "子任务已中止",
            output: "子任务已中止"
          }));
          const abortedChildSid = String(event.childSessionId || "").trim();
          if (abortedChildSid) {
            void refreshAgentChildSessionPanel(abortedChildSid);
          }
          break;
        }
        case "run.failed": {
          cancelStreamBatch();
          const rawError = String(event.error || "").trim();
          const aborted = /abort/i.test(rawError) || /中止|暂停|已停止/.test(rawError);
          const failureText = aborted ? "已暂停" : (rawError || "agent run failed");
          // 先清 busy，再写 error，避免「运行失败」横幅与「运行中 N / 停止键」同框。
          agentRunBusyBySessionRef.current[sessionId] = false;
          setAgentRunBusyBySession((prev) => (prev[sessionId] ? { ...prev, [sessionId]: false } : prev));
          setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sessionId]: "" }));
          if (!currentServerAssistantId && currentLocalAssistantId) {
            currentServerAssistantId = `retry-pending:${runId}`;
            localAssistantByMessageId.set(currentServerAssistantId, currentLocalAssistantId);
            commitAgentServerMessageIdByLocalId((prev) => ({
              ...prev,
              [currentLocalAssistantId]: currentServerAssistantId
            }));
          }
          if (currentServerAssistantId) {
            upsertAgentLivePart(currentServerAssistantId, {
              id: "runtime.failure",
              type: "runtime.failure",
              error: failureText,
              status: "error"
            });
          }
          // 保留已有正文；暂停不应把 content 清空成空白气泡。
          updateAgentSessionById(sessionId, (session) => ({
            ...session,
            messages: session.messages.map((item) =>
              item.id === currentLocalAssistantId
                ? { ...item, error: failureText }
                : item
            ),
            updatedAt: Date.now()
          }));
          void finalize(failureText);
          break;
        }
        case "session.status":
          if (event.status === "idle" || event.status === "aborted" || event.status === "failed") {
            cancelStreamBatch();
            // abort 已由 run.failed 写入唯一 failure；此处只收口，避免再叠一条「已暂停」。
            if (event.status === "aborted" && finalized) break;
            void finalize(
              event.status === "aborted"
                ? "已暂停"
                : event.error || (event.status === "failed" ? "agent run failed" : undefined)
            );
          }
          break;
        case "run.completed":
          cancelStreamBatch();
          void finalize();
          break;
        default:
          break;
      }
    };

    const finalize = (failure?: string): Promise<void> => {
      if (finalizePromise) return finalizePromise;
      finalized = true;
      // 先冲刷合帧缓冲（cancelStreamBatch 内部会 flush），再挂上 message.started 前缓存的工具。
      cancelStreamBatch();
      if (pendingToolsBeforeMessage.length > 0) {
        const target =
          currentServerAssistantId.trim()
          || currentLocalAssistantId.trim()
          || (failure ? `retry-pending:${runId}` : "");
        if (target) {
          if (!currentServerAssistantId.trim() && currentLocalAssistantId.trim()) {
            currentServerAssistantId = target;
            localAssistantByMessageId.set(target, currentLocalAssistantId);
            commitAgentServerMessageIdByLocalId((prev) => ({
              ...prev,
              [currentLocalAssistantId]: target
            }));
          } else if (!localAssistantByMessageId.has(target) && currentLocalAssistantId) {
            localAssistantByMessageId.set(target, currentLocalAssistantId);
          }
          const queued = pendingToolsBeforeMessage.splice(0, pendingToolsBeforeMessage.length);
          for (const part of queued) {
            upsertAgentLivePart(target, part);
          }
        }
      }
      finalizePromise = (async () => {
        closeEventSubscription();
        if (agentRunIdBySessionRef.current[sessionId] === runId) {
          delete agentRunIdBySessionRef.current[sessionId];
        }
        // 权威身份对账（含失败/暂停）：completed 丢失时用 history 回填映射，补齐后归并对账只出一行。
        let authorityMessages: AgentMessage[] = [];
        try {
          authorityMessages = await fetchSessionMessagesWithRetry(sessionId);
          const reconciled = reconcileAuthoritativeUserTurns(sessionId, authorityMessages);
          appendAgentDebugLog(
            `agent.prompt.identityReconcile session=${sessionId} matched=${reconciled.matchedCount} pending=${reconciled.remainingPending}`
          );
        } catch (error) {
          appendAgentDebugLog(
            `agent.prompt.identityReconcile.error session=${sessionId} ${String(error)}`
          );
        }
        // 回合身份锚收口（唯一清理点）：此后迟到的 user completed 不再被本回合误绑；
        // 已补齐映射的服务端行会经归并对账与本地行合并，不会另起一行。
        agentOpenUserTurnBySessionRef.current = closeOpenUserTurn(
          agentOpenUserTurnBySessionRef.current,
          sessionId
        );
        const sendNow = peekSendNowIntent(sessionId);
        const aborted = isAgentAbortFailure(failure);
        // 停止/插队：保留待发送队列并在文末冲刷。硬失败才清空。
        if (failure && !sendNow && !aborted) {
          replaceQueuedFollowUps(sessionId, []);
        }
        // onboarding 收尾：run 结束（含失败——agent 可能在失败轮已完成部分 todo，
        // 这里只看 todo 是否还有未完成项）判定是否转入 done。
        // 访谈视图错误提示：失败原因要能透到首页大字模式（对话视图横幅在 home 不可见）。
        if (sessionId === onboardingFlow.read().sessionId.trim()) {
          setOnboardingError(failure && !isAgentAbortFailure(failure) ? failure : "");
        }
        maybeCompleteOnboarding(
          sessionId,
          failure,
          readAgentTodosFromMessages(authorityMessages),
          authorityMessages
        );
        // 成功收口不再按「正文已在 transcript」剔除排队：同文跟进会被误删且不会进列表。
        // 结束收口：只把 live 工具标成完成并写入 details，不再整表 reload history / 清空 live。
        // 否则会：本地 assistant id → 服务端 id 换键、live→history 结构切换、列表整段重挂，
        // 表现为「流式刚结束列表快速闪一下」。保持当前 DOM 稳定，下次进会话再冷加载 history。
        const liveMessageIds = new Set<string>();
        for (const serverId of localAssistantByMessageId.keys()) {
          if (serverId.trim()) liveMessageIds.add(serverId.trim());
        }
        if (currentServerAssistantId.trim()) liveMessageIds.add(currentServerAssistantId.trim());
        const settleStatus = failure ? "error" : "completed";
        const settledLiveByServerId: Record<string, AgentDetailedPart[]> = {};
        const liveSnapshot = agentLivePartsByServerMessageIdRef.current;
        // 失败横幅只挂到主消息键，避免多回合 messageId 各插一条 runtime.failure → UI 重复「运行失败」。
        const primaryFailureMid = (() => {
          const preferred = currentServerAssistantId.trim();
          if (preferred && liveMessageIds.has(preferred)) return preferred;
          let bestId = "";
          let bestScore = -1;
          for (const mid of liveMessageIds) {
            const parts = liveSnapshot[mid];
            if (!Array.isArray(parts)) continue;
            const score = parts.length;
            if (score > bestScore) {
              bestScore = score;
              bestId = mid;
            }
          }
          return bestId;
        })();
        for (const mid of liveMessageIds) {
          const parts = liveSnapshot[mid];
          if (!Array.isArray(parts) || parts.length === 0) continue;
          let nextParts = parts.map((part) => {
            const type = String((part as { type?: string }).type || "");
            if (type === "toolCall") {
              const toolName = String((part as { toolName?: string }).toolName || "").trim();
              const st = String((part as { status?: string }).status || "").trim().toLowerCase();
              const sub = String((part as { subagentStatus?: string }).subagentStatus || "").trim().toLowerCase();
              const stillOpen =
                st === "running" || st === "pending" || st === "deciding"
                || (toolName === "task" && (sub === "running" || sub === "pending"));
              if (!stillOpen) return part;
              const next = {
                ...(part as object),
                status: settleStatus,
                isError: Boolean(failure)
              } as AgentDetailedPart;
              if (toolName === "task") {
                (next as { subagentStatus?: string }).subagentStatus = failure ? "failed" : "completed";
              }
              return next;
            }
            // 中止/失败时把仍停在「重试中」的行收成终态，避免暂停后整段消失或一直 pulse。
            if (failure && type === "runtime.retry") {
              const phase = String((part as { phase?: string }).phase || "").trim();
              if (phase === "started" || String((part as { status?: string }).status || "") === "running") {
                return {
                  ...(part as object),
                  phase: "completed",
                  success: false,
                  status: "error",
                  error:
                    String((part as { error?: string }).error || "").trim() ||
                    failure
                } as AgentDetailedPart;
              }
            }
            // 非主消息上的失败行去掉，防止多键各留一条。
            if (failure && type === "runtime.failure" && mid !== primaryFailureMid) {
              return null;
            }
            return part;
          }).filter(Boolean) as AgentDetailedPart[];
          if (
            failure
            && mid === primaryFailureMid
            && !nextParts.some((part) => String((part as { type?: string }).type || "") === "runtime.failure")
          ) {
            const aborted =
              /abort/i.test(failure)
              || /中止|暂停|已停止/.test(failure);
            nextParts = [
              ...nextParts,
              {
                id: "runtime.failure",
                type: "runtime.failure",
                error: aborted ? "已暂停" : failure,
                status: "error"
              } as AgentDetailedPart
            ];
          }
          // 无论工具是否变化，都把含 runtime.retry/failure 的 live 快照写入 details，
          // 否则暂停后仅靠 ephemeral live，一旦键漂移就会整段消失。
          settledLiveByServerId[mid] = nextParts;
        }
        if (Object.keys(settledLiveByServerId).length > 0) {
          commitAgentLiveParts((prev) => {
            const next = { ...prev };
            for (const [mid, parts] of Object.entries(settledLiveByServerId)) {
              next[mid] = parts;
              // 同时挂到 local assistant id，避免暂停后只剩 local 键、server live 查不到而整段空白。
              const localId = localAssistantByMessageId.get(mid);
              if (localId) next[localId] = parts;
            }
            if (currentLocalAssistantId) {
              const preferred =
                settledLiveByServerId[currentServerAssistantId.trim()]
                || Object.values(settledLiveByServerId)[0];
              if (preferred) next[currentLocalAssistantId] = preferred;
            }
            return next;
          });
          setAgentDetailsByMessageId((prev) => {
            const next = { ...prev };
            for (const [serverId, parts] of Object.entries(settledLiveByServerId)) {
              if (parts.length === 0) continue;
              const detail = {
                info: {
                  id: serverId,
                  role: "assistant" as const,
                  time: { created: Date.now() }
                },
                parts
              };
              next[serverId] = detail;
              const localId = localAssistantByMessageId.get(serverId);
              if (localId) next[localId] = detail;
              // retry-pending 键也按当前 local assistant 再挂一份，保证映射丢失时仍可读。
              if (currentLocalAssistantId) next[currentLocalAssistantId] = detail;
            }
            return next;
          });
        }

        // Pi 式兜底：JSONL/history 已有最终总结但 live 漏事件时，只 patch 当前轮 tail，禁止整表 reload。
        if (!failure) {
          try {
            // 与身份对账共用同一次权威拉取，成功收口不做第二次 IPC。
            const agentMessages = authorityMessages.length > 0
              ? authorityMessages
              : await fetchSessionMessagesWithRetry(sessionId);
            const toolResults = agentToolResultsByCallId(agentMessages);
            const historyChat = agentMessages
              .map(agentMessageToChatMessage)
              .filter((row): row is AgentChatMessage => Boolean(row));
            let touchedAssistantIds: string[] = [];
            updateAgentSessionById(sessionId, (session) => {
              const result = reconcilePromptTailFromHistory(session.messages, historyChat, {
                pickContent: pickPreferredAgentContent,
                hasLiveParts: messageHasVisibleLiveParts,
                serverIdByLocalId: agentServerMessageIdByLocalIdRef.current
              });
              touchedAssistantIds = result.touchedAssistantIds;
              if (!result.changed) return session;
              return { ...session, messages: result.messages, updatedAt: Date.now() };
            });
            const touchedIdSet = new Set(touchedAssistantIds);
            const detailsPatch: Record<string, AgentDetailedMessage> = {};
            for (const agentMsg of agentMessages) {
              if (agentMsg.role !== "assistant") continue;
              const liveParts = agentLivePartsByServerMessageIdRef.current[agentMsg.id] || [];
              const isTouched = touchedIdSet.has(agentMsg.id);
              // 本回合有 live 的行即使正文没变化也要 union：流式漏事件的工具
              // （如 review 回合只收到部分 toolCall）在结束后由 JSONL 补齐。
              if (liveParts.length === 0 && !isTouched) continue;
              const textBlocks = agentMsg.parts
                .filter(
                  (part): part is Extract<AgentPart, { type: "text" }> =>
                    part.type === "text" && Boolean(part.text.trim())
                )
                .map((part) => part.text);
              let liveHasText = livePartsHaveTextPart(liveParts);
              if (textBlocks.length > 0 && isTouched) {
                commitAgentLiveParts((prev) => {
                  const current = prev[agentMsg.id] || [];
                  const { parts, changed } = appendMissingTextPartsToLive(current, textBlocks);
                  if (!changed) return prev;
                  liveHasText = true;
                  return { ...prev, [agentMsg.id]: parts };
                });
              }
              // live 已有 text part 时不再用 history 独占盖掉：union 补齐缺失工具，
              // 正文/思考按「更长的一份」去重，避免 fetched 与 live 双轨。
              const incoming = agentMessageToDetailedMessage(agentMsg, toolResults);
              if (liveParts.length === 0) {
                if (!liveHasText) detailsPatch[agentMsg.id] = incoming;
                continue;
              }
              detailsPatch[agentMsg.id] = {
                info: incoming.info,
                parts: unionAgentParts(liveParts, incoming.parts)
              };
            }
            if (Object.keys(detailsPatch).length > 0) {
              setAgentDetailsByMessageId((prev) => {
                const next = { ...prev };
                for (const [messageId, incoming] of Object.entries(detailsPatch)) {
                  const existing = prev[messageId];
                  const existingParts = Array.isArray(existing?.parts) ? existing.parts : [];
                  const incomingParts = Array.isArray(incoming.parts) ? incoming.parts : [];
                  if (existingParts.length > incomingParts.length) continue;
                  next[messageId] = incoming;
                }
                agentDetailsByMessageIdRef.current = next;
                return next;
              });
            }
            appendAgentDebugLog(
              `agent.prompt.tailReconcile session=${sessionId} touched=${touchedAssistantIds.length}`
            );
          } catch (error) {
            appendAgentDebugLog(`agent.prompt.tailReconcile.error session=${sessionId} ${String(error)}`);
          }
        }

        // 工具收口后再清 busy/streaming，避免「运行中→已运行」与 parts 切换分两帧闪。
        agentRunBusyBySessionRef.current[sessionId] = false;
        setAgentRunBusyBySession((prev) => (prev[sessionId] ? { ...prev, [sessionId]: false } : prev));
        setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sessionId]: "" }));

        // 回合结束：当前工作区 vs 基线 manifest 逐文件比较（含 bash 间接写入，不依赖 git）。
        const statRepo = selectedRepo?.path || repoPath;
        const meta = runManifestMetaRef.current[sessionId];
        const runToken = meta?.token || "";
        if (statRepo && runToken) {
          void invoke<{
            changed: string[];
            added: string[];
            deleted: string[];
            fileDiffs: Array<{ path: string; before: string; after: string }>;
          }>("office_run_manifest_diff", { repoPath: statRepo, runToken, sessionId, turnSeq: meta?.seq || 0 })
            .then((diff) => {
              appendAgentDebugLog(
                `turnFiles.diff ok changed=${diff.changed.length} fileDiffs=${diff.fileDiffs.length} seq=${meta?.seq} session=${sessionId}`
              );
              if (!meta) return;
              // 按轮次序号归档：该轮的完整快照归属该轮，不被后续轮覆盖。
              setTurnManifestBySession((prev) => ({
                ...prev,
                [sessionId]: {
                  ...(prev[sessionId] || {}),
                  [meta.seq]: { changed: diff.changed, fileDiffs: diff.fileDiffs }
                }
              }));
            })
            .catch((error) => {
              appendAgentDebugLog(`turnFiles.diff FAIL session=${sessionId} ${String(error)}`);
            });
        }

        // 仅就地修补必要字段，不替换整份 messages（保留本地 id / 合并行 stableKey）。
        updateAgentSessionById(sessionId, (session) => {
          const messages = [...session.messages];
          let changed = false;
          for (let index = messages.length - 1; index >= 0; index -= 1) {
            if (messages[index]?.role !== "user") continue;
            const existingAttachments = messages[index].attachments || [];
            const nextAttachments = displayAttachments.length > 0 ? displayAttachments : existingAttachments;
            const sameAttachments =
              (messages[index].attachments || []).length === nextAttachments.length &&
              (messages[index].attachments || []).every((item, attachmentIndex) => {
                const other = nextAttachments[attachmentIndex];
                return Boolean(other) && item.uri === other.uri && item.mime === other.mime;
              });
            if (messages[index].content !== prompt || !sameAttachments) {
              messages[index] = {
                ...messages[index],
                content: prompt,
                attachments: nextAttachments
              };
              changed = true;
            }
            break;
          }
          if (failure) {
            // 只在已有 assistant 上落一次 error；禁止再 push 新气泡（否则会叠多条「运行失败 已暂停」）。
            const targetIndex = (() => {
              const byCurrent = messages.findIndex((item) => item.id === currentLocalAssistantId);
              if (byCurrent >= 0) return byCurrent;
              return [...messages]
                .map((item, index) => ({ item, index }))
                .reverse()
                .find(({ item }) => item.role === "assistant")
                ?.index;
            })();
            if (targetIndex != null && targetIndex >= 0) {
              if (messages[targetIndex].error !== failure) {
                messages[targetIndex] = {
                  ...messages[targetIndex],
                  error: failure
                };
                changed = true;
              }
              // 同轮其它空 assistant 上的重复 error 清掉，避免多行横幅。
              for (let index = 0; index < messages.length; index += 1) {
                if (index === targetIndex) continue;
                const item = messages[index];
                if (item?.role !== "assistant") continue;
                if (!item.error?.trim()) continue;
                if (!(item.content || "").trim() && localAssistantIds.includes(item.id)) {
                  messages[index] = { ...item, error: undefined };
                  changed = true;
                }
              }
            }
          } else {
            for (const localId of localAssistantIds) {
              const idx = messages.findIndex((item) => item.id === localId);
              if (idx >= 0 && !(messages[idx].content || "").trim() && !messages[idx].error) {
                // 不写 "(empty response)" 占位：避免结束瞬间突然冒出一行文案造成闪动。
                // 时间线/空气泡保持原样即可。
              }
            }
          }
          if (!changed) return session;
          return { ...session, messages, updatedAt: Date.now() };
        });
        if (failure && !sendNow && !aborted) {
          setError(failure);
          setMessage("Agent run failed");
        } else {
          // 成功 / 停止 / 插队：冲刷意图或队头（停止只中止当前回合，队列继续发）。
          scheduleNextQueuedFollowUp(sessionId, sendNow || aborted ? 48 : 0);
        }
        appendAgentDebugLog(
          `agent.prompt.finalize session=${sessionId} run=${runId} sendNow=${sendNow ? 1 : 0} aborted=${aborted ? 1 : 0} failure=${failure ? 1 : 0}`
        );
      })();
      return finalizePromise;
    };

    try {
      appendAgentDebugLog("agent.prompt.subscribe session=" + sessionId + " run=" + runId);
      eventSubscription = await agentClient.subscribeEvents(sessionId, runId, onAgentEvent);
      appendAgentDebugLog("agent.prompt.send session=" + sessionId + " run=" + runId);
      const result = await agentClient.prompt({
        sessionId,
        runId,
        prompt: sessionPrompt || (multimodalImages.length > 0 ? IMAGE_ONLY_USER_PROMPT : ""),
        images: multimodalImages.map((image) => ({
          mimeType: image.mimeType,
          path: image.path
        }))
      });
      // 订阅已覆盖全程时禁止再回放 result.events：二次 message.started/completed
      // 会让 ensureLocalAssistant 再 push 一条同文影子气泡。
      if (liveEventCount === 0) {
        for (const event of result.events || []) onAgentEvent(event);
        // 无 live 订阅时才用最终 message 补洞；已有流式事件时再 replace 容易多出一条同文助手。
        replaceAssistantMessage(result.message, { rebuildLive: false });
      }
      await finalize();
    } catch (error) {
      const messageText = String(error);
      appendAgentDebugLog("agent.prompt.error " + messageText);
      await finalize(messageText);
    } finally {
      if (!finalized) await finalize();
    }
  }

  async function stopAgentPrompt(sessionIdInput?: string) {
    const sid = (sessionIdInput || activeAgentSessionId || "").trim();
    if (!sid) return;

    // 乐观停止：立刻清 busy / 流式态，按钮可再发；runId 留给后台 finalize 收口。
    agentRunBusyBySessionRef.current[sid] = false;
    setAgentRunBusyBySession((prev) => (prev[sid] ? { ...prev, [sid]: false } : prev));
    const streamingId = String(agentStreamingAssistantIdBySession[sid] || "").trim();
    setAgentStreamingAssistantIdBySession((prev) => ({ ...prev, [sid]: "" }));
    updateAgentSessionById(sid, (session) => {
      const targetId =
        streamingId
        || [...session.messages].reverse().find((item) => item.role === "assistant")?.id
        || "";
      if (!targetId) return session;
      return {
        ...session,
        messages: session.messages.map((item) =>
          item.id === targetId
            ? { ...item, error: item.error || "已暂停" }
            : item
        ),
        updatedAt: Date.now(),
      };
    });

    const runId = String(agentRunIdBySessionRef.current[sid] || "").trim();
    try {
      if (runId) {
        const aborted = await agentClient.abort(runId);
        appendAgentDebugLog("agent.prompt.abort session=" + sid + " run=" + runId + " ok=" + (aborted ? 1 : 0));
      } else {
        const aborted = await agentClient.abortSession(sid);
        appendAgentDebugLog("agent.prompt.abort.session session=" + sid + " ok=" + (aborted ? 1 : 0));
      }
    } catch (e) {
      appendAgentDebugLog("agent.prompt.abort.error session=" + sid + " " + String(e));
    } finally {
      // 手动暂停即回合终止：先做权威身份对账，再收口锚。暂停后的下一次 history
      // 对账因此有了显式 local→server 身份，同一回合不会再各出一行。
      try {
        const authority = await fetchSessionMessagesWithRetry(sid);
        const reconciled = reconcileAuthoritativeUserTurns(sid, authority);
        appendAgentDebugLog(
          `agent.prompt.abortIdentityReconcile session=${sid} matched=${reconciled.matchedCount} pending=${reconciled.remainingPending}`
        );
      } catch (error) {
        appendAgentDebugLog(
          `agent.prompt.abortIdentityReconcile.error session=${sid} ${String(error)}`
        );
      } finally {
        agentOpenUserTurnBySessionRef.current = closeOpenUserTurn(
          agentOpenUserTurnBySessionRef.current,
          sid
        );
      }
    }
  }

  function resizeAgentInput() {
    const el = agentInputRef.current;
    if (!el) return;
    const minHeight = agentShowEmptyState ? 24 : 28;
    // 与 ComposerEditor 的 max-h-40(160px) 对齐；空状态原先 64px 大约只能再长两行。
    const maxHeight = 160;
    const prev = el.offsetHeight || minHeight;
    const reduceMotion = typeof window !== "undefined"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 先关掉过渡再测真实 scrollHeight，再从 prev 动画到 next，避免 height:auto 打断过渡。
    el.style.transition = "none";
    el.style.height = "auto";
    const next = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
    el.style.height = `${prev}px`;
    void el.offsetHeight;
    if (!reduceMotion && prev !== next) {
      el.style.transition = "height 180ms cubic-bezier(0.22, 1, 0.36, 1)";
    } else {
      el.style.transition = "";
    }
    el.style.height = `${next}px`;
    el.scrollTop = 0;
  }

  function setAgentPromptInputFromHistory(value: string) {
    setAgentPromptInput(value);
    setAgentSlashOpen(false);
    requestAnimationFrame(() => {
      resizeAgentInput();
      const el = agentInputRef.current;
      if (!el) return;
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  }

  const {
    recordHistoryEntry: recordAgentPromptHistoryEntry,
    captureDraft: captureAgentPromptHistoryDraft,
    browseHistory: browseAgentPromptHistory
  } = useAgentPromptHistory({
    activeSessionId: activeAgentSessionId,
    currentInput: agentPromptInput,
    onApplyHistory: setAgentPromptInputFromHistory
  });

  function activateAgentSlashCommand(cmd: AgentSlashCommand) {
    const trigger = cmd.trigger.trim().toLowerCase();
    setAgentSlashOpen(false);
    if (cmd.source === "builtin") {
      if (trigger === "new") {
        void createAndSwitchAgentSession();
        return;
      }
      if (trigger === "model") {
        openSettingsPage("models");
        return;
      }
      if (trigger === "agent") {
        setMessage("规划请让助手使用 task(plan)");
        return;
      }
      if (trigger === "workspace") {
        setLeftDrawerOpen(true);
        return;
      }
      if (trigger === "terminal") {
        openRightPane("terminal");
        return;
      }
    }
    setAgentPromptInput(`/${cmd.trigger} `);
    requestAnimationFrame(() => agentInputRef.current?.focus({ preventScroll: true }));
  }

  function referenceAgentSkill(skill: AgentSkillInfo) {
    const fallback = skill.name.replace(/[^a-zA-Z0-9_-]/g, "").replace(/-/g, "");
    const matched = agentSlashCommands.find((cmd) => {
      const trigger = cmd.trigger.toLowerCase();
      const name = skill.name.toLowerCase();
      return cmd.source === "skill" && (trigger === name || trigger.replace(/-/g, "") === name.replace(/-/g, ""));
    });
    const trigger = (matched?.trigger || fallback || skill.name).replace(/^\//, "");
    setAgentPromptInput(`/${trigger} `);
    setAgentSlashOpen(false);
    requestAnimationFrame(() => {
      resizeAgentInput();
      const el = agentInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  }

  function insertAgentPromptTextAtSelection(text: string) {
    if (!text) return;
    const el = agentInputRef.current;
    const base = el?.value ?? agentPromptInput;
    const start = el?.selectionStart ?? base.length;
    const end = el?.selectionEnd ?? start;
    const next = `${base.slice(0, start)}${text}${base.slice(end)}`;
    const cursor = start + text.length;
    captureAgentPromptHistoryDraft(next);
    setAgentPromptInput(next);
    const isSlash = /^\//.test(next) && !next.includes(" ");
    setAgentSlashOpen(isSlash);
    setAgentSlashActiveIndex(0);
    requestAnimationFrame(() => {
      resizeAgentInput();
      const current = agentInputRef.current;
      if (!current) return;
      current.focus({ preventScroll: true });
      current.setSelectionRange(cursor, cursor);
    });
  }

  async function pasteIntoAgentPromptFromContextMenu() {
    setComposerContextMenu(null);
    const el = agentInputRef.current;
    el?.focus({ preventScroll: true });
    const attachments = await readAgentClipboardAttachments();
    if (attachments.length > 0) {
      appendAgentAttachments(attachments);
      return;
    }
    try {
      const text = await navigator.clipboard?.readText?.();
      if (text) {
        insertAgentPromptTextAtSelection(text);
        return;
      }
    } catch {
      // Some desktop shells deny Clipboard API reads; let the native paste event try next.
    }
    document.execCommand?.("paste");
  }

  async function sendQuestionReply(requestId: string, answers: QuestionAnswer[]) {
    try {
      await agentClient.replyInteraction(requestId, { decision: "answers", answers });
      setAgentInteractions((prev) => prev.filter((item) => item.id !== requestId));
      appendAgentDebugLog(`question.reply ${requestId}`);
      return true;
    } catch (e) {
      appendAgentDebugLog(`question.reply.error ${requestId} ${String(e)}`);
      return false;
    }
  }

  async function refreshPendingQuestions(sessionIdArg = activeAgentSessionId) {
    await syncAgentInteractions(sessionIdArg);
  }

  async function sendQuestionReject(requestId: string) {
    try {
      await agentClient.replyInteraction(requestId, { decision: "cancel" });
      setAgentInteractions((prev) => prev.filter((item) => item.id !== requestId));
      appendAgentDebugLog(`question.reject ${requestId}`);
      return true;
    } catch (e) {
      appendAgentDebugLog(`question.reject.error ${requestId} ${String(e)}`);
      return false;
    }
  }

  function openRepoContextMenu(x: number, y: number, repo: RepositoryEntry) {
    const menuW = 132;
    const menuH = 44;
    const cx = Math.min(x, window.innerWidth - menuW - 8);
    const cy = Math.min(y, window.innerHeight - menuH - 8);
    setRepoContextMenu({
      x: Math.max(8, cx),
      y: Math.max(8, cy),
      repo
    });
  }

  function openTopologyContextMenu(x: number, y: number, nodeId: string) {
    const menuW = 196;
    const menuH = 152;
    const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
    // macOS native WKWebView may still flash a small Reload menu near cursor;
    // offset our app menu so it stays readable and clickable.
    const anchorX = isMac ? x + 28 : x;
    const anchorY = isMac ? y + 54 : y;
    const cx = Math.min(anchorX, window.innerWidth - menuW - 8);
    const cy = Math.min(anchorY, window.innerHeight - menuH - 8);
    setTopologyContextMenu({
      x: Math.max(8, cx),
      y: Math.max(8, cy),
      nodeId
    });
  }

  function focusTopologyNode(nodeId: string) {
    setTopologySelectionId(nodeId);
    const node = topologyModel.nodeById[nodeId];
    if (!node) return;
    // 点击时自动滚动到节点并适当放大
    const viewport = topologyViewportRef.current;
    if (viewport && node) {
      const targetZoom = Math.min(1.4, Math.max(0.8, viewport.clientWidth / topologyModel.width * 2));
      setTopologyZoom(targetZoom);
      requestAnimationFrame(() => {
        const nextLeft = Math.max(0, (node.x + node.width / 2) * targetZoom - viewport.clientWidth / 2);
        const nextTop = Math.max(0, (node.y + node.height / 2) * targetZoom - viewport.clientHeight / 2);
        viewport.scrollTo({ left: nextLeft, top: nextTop, behavior: "smooth" });
      });
    }
    if (node.kind === "commit" && node.sha) {
      setSelectedCommit(node.sha);
      return;
    }
    if (node.kind === "branch" && node.branch) {
      void chooseBranch(node.branch);
    }
  }

  function centerTopologyOnCurrent() {
    const viewport = topologyViewportRef.current;
    const node = topologyModel.nodeById[topologyModel.primaryNodeId];
    if (!viewport || !node) return;
    const nextLeft = Math.max(0, (node.x + node.width / 2) * topologyZoom - viewport.clientWidth / 2);
    const nextTop = Math.max(0, (node.y + node.height / 2) * topologyZoom - viewport.clientHeight / 2);
    viewport.scrollTo({ left: nextLeft, top: nextTop, behavior: "smooth" });
    setTopologySelectionId(node.id);
  }

  function beginTopologyPan(clientX: number, clientY: number) {
    const viewport = topologyViewportRef.current;
    if (!viewport) return;
    topologyDragStateRef.current = {
      x: clientX,
      y: clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop
    };
    viewport.classList.add("is-dragging");
  }

  async function refreshReviewData() {
    if (!ensureGitPaneSelected()) return;
    const requestRepoPath = gitPanePath;
    const [reviewRows, actionRows] = await Promise.all([
      loadReviewRecords(gitPanePath),
      loadReviewActions(gitPanePath)
    ]);
    if (gitPanePathRef.current !== requestRepoPath) return;
    setRecords(reviewRows);
    setActions(actionRows);
  }

  function updateTerminalTabById(tabId: string, patch: Partial<TerminalTabState> | ((prev: TerminalTabState) => TerminalTabState)) {
    setTerminalTabs((prev) => {
      const idx = prev.findIndex((tab) => tab.id === tabId);
      if (idx < 0) return prev;
      const tab = prev[idx];
      const nextTab = typeof patch === "function" ? patch(tab) : { ...tab, ...patch };
      // 320ms 轮询空转防线：浅比较全部字段（覆盖 function/object 两种 patch 形态），
      // 全等返回原数组引用，终端静默期不再以 3.1Hz 心跳触发整树重渲染。
      const changed = (Object.keys(nextTab) as (keyof TerminalTabState)[]).some(
        (key) => nextTab[key] !== tab[key]
      );
      return changed ? prev.map((t, i) => (i === idx ? nextTab : t)) : prev;
    });
  }

  function createTerminalTab() {
    const n = terminalTabCounterRef.current++;
    const id = `terminal-${n}`;
    terminalSeqRef.current[id] = 0;
    setTerminalTabs((prev) => [
      ...prev,
      createTerminalTabState(id, `终端 ${n}`, selectedRepo?.path || repoPath || "")
    ]);
    setActiveTerminalTabId(id);
  }

  async function closeTerminalTab(tabId: string) {
    if (terminalTabs.length <= 1) return;
    if (selectedRepo?.path) {
      await closeRepoTerminalSession(selectedRepo.path, tabId).catch(() => {
        // ignore
      });
    }
    delete terminalSeqRef.current[tabId];
    // updater 必须纯函数：原实现在 updater 内 setActiveTerminalTabId，并发渲染重试
    // 会放大成 render-phase setState。改为事件期两次独立 setState（React 自动合批）。
    const closeIdx = terminalTabs.findIndex((t) => t.id === tabId);
    const nextTabs = terminalTabs.filter((t) => t.id !== tabId);
    setTerminalTabs(nextTabs);
    if (activeTerminalTabId === tabId) {
      const fallback = nextTabs[Math.max(0, closeIdx - 1)] || nextTabs[0];
      if (fallback) setActiveTerminalTabId(fallback.id);
    }
  }

  async function runTerminalCommand(command?: string) {
    if (!ensureRepoSelected()) return;
    if (!activeTerminalTab) return;
    const script = (command ?? activeTerminalTab.input).trim();
    if (!script) return;
    try {
      await sendRepoTerminalInput(repoPath, `${script}\r`, activeTerminalTab.id);
      updateTerminalTabById(activeTerminalTab.id, (prev) => recordTerminalCommand(prev, script));
    } catch (e) {
      const msg = String(e);
      updateTerminalTabById(activeTerminalTab.id, (prev) => appendTerminalError(prev, msg));
      setError(msg);
    }
  }

  async function sendTerminalData(tabId: string, data: string) {
    if (!ensureRepoSelected()) return;
    if (!data) return;
    try {
      await sendRepoTerminalInput(repoPath, data, tabId);
      updateTerminalTabById(tabId, { input: "" });
    } catch (e) {
      const msg = String(e);
      updateTerminalTabById(tabId, (prev) => appendTerminalError(prev, msg));
      setError(msg);
    }
  }

  async function runCommandInTerminalModule(script: string) {
    if (!ensureRepoSelected()) return;
    const command = script.trim();
    if (!command) return;
    const tab = activeTerminalTab || terminalTabs[0];
    if (!tab) return;
    setRightModuleVisibility((prev) => ({ ...prev, terminal: true }));
    openRightPane("terminal");
    setActiveTerminalTabId(tab.id);
    try {
      // 等面板露出并完成 fit，再同步 PTY 尺寸，避免安装 CLI 在 0 列宽度下逐字换行。
      await waitForPaint();
      await resizeRepoTerminalSession(repoPath, 120, 40, tab.id).catch(() => undefined);
      await sendRepoTerminalInput(repoPath, `${command}\r`, tab.id);
      updateTerminalTabById(tab.id, (prev) => recordTerminalCommand(prev, command));
    } catch (e) {
      const msg = String(e);
      updateTerminalTabById(tab.id, (prev) => appendTerminalError(prev, msg));
      setError(msg);
    }
  }

  async function refreshCommitContext(commitSha: string) {
    if (!ensureRepoSelected() || !commitSha) return;
    setError("");
    setAgentContextError("");
    setMessage("加载提交上下文...");
    let files: string[] = [];
    try {
      files = await getCommitChangedFiles(repoPath, commitSha);
    } catch (e) {
      setError(String(e));
      setMessage("加载提交文件列表失败");
      setChangedFiles([]);
      setSelectedFile("");
      setSelectedFilePatch("");
      setSelectedExplain("");
      return;
    }

    setChangedFiles(files);
    setSelectedFile(files[0] ?? "");
    setDetailTab("context");

    if (files.length > 0) {
      try {
        const patch = await getCommitFilePatch(repoPath, commitSha, files[0]);
        setSelectedFilePatch(patch);
      } catch (e) {
        setError(String(e));
        setSelectedFilePatch("");
      }
    } else {
      setSelectedFilePatch("该提交没有文件变更。");
    }

    try {
      const explainRes = await explainCommitShort(commitSha, repoPath);
      setSelectedExplain(explainRes.raw);
      const parsed = parseExplainCommit(explainRes.raw);
      setMessage(parsed.hasCheckpoint ? "已快速加载上下文摘要，可继续加载完整上下文。" : "该提交未关联 Entire checkpoint。");
    } catch (e) {
      setSelectedExplain("");
      setAgentContextError(String(e));
      setMessage("文件与 Diff 已加载；AI 上下文暂不可用（请检查 Entire CLI）。");
    }
  }

  async function loadCommitAgentContext(commitSha: string) {
    if (!commitSha) return;
    setSelectedExplain("");
    setAgentContextError("");
    try {
      const explainRes = await explainCommitShort(commitSha, repoPath);
      setSelectedExplain(explainRes.raw);
    } catch (e) {
      setSelectedExplain("");
      setAgentContextError(String(e));
    }
  }

  async function refreshFilePatch(filePath: string) {
    if (!ensureRepoSelected() || !selectedCommit || !filePath) return;
    setError("");
    setMessage(`加载文件 patch: ${filePath}`);
    try {
      const patch = await getCommitFilePatch(repoPath, selectedCommit, filePath);
      setSelectedFilePatch(patch);
      setDetailTab("diff");
      setMessage("文件 patch 已加载");
    } catch (e) {
      setError(String(e));
      setMessage("加载文件 patch 失败");
      setSelectedFilePatch("");
    }
  }

  async function loadFullAgentContext() {
    if (!ensureRepoSelected() || !selectedCommit) return;
    setBusy(true);
    setOverlayBusy(true);
    setError("");
    setMessage("加载完整上下文（无 pager 模式）...");
    try {
      const res = await explainCommit(selectedCommit, repoPath);
      setSelectedExplain(res.raw);
      setAgentContextError("");
      setDetailTab("context");
      setMessage(`完整上下文已加载（${res.raw.length} chars）`);
    } catch (e) {
      setAgentContextError(String(e));
      setError(String(e));
      setMessage("完整上下文加载失败");
    } finally {
      setBusy(false);
      setOverlayBusy(false);
    }
  }

  function normalizeFsPath(input: string): string {
    return input.replace(/\\/g, "/").replace(/\/+$/, "");
  }

  function normalizeRelativeFsPath(input: string): string {
    return normalizeFsPath(input.trim()).replace(/^\.\/+/, "").replace(/^\/+/, "");
  }

  function resolveWorkspaceCandidatePath(input: string, candidates: string[]): string | null {
    const normalized = normalizeRelativeFsPath(input);
    if (!normalized) return null;
    const normalizedCandidates = candidates
      .map((candidate) => normalizeRelativeFsPath(candidate))
      .filter(Boolean);
    const exact = normalizedCandidates.find((candidate) => candidate === normalized);
    if (exact) return exact;
    if (!normalized.includes("/")) return null;
    const matches = normalizedCandidates.filter((candidate) => candidate.endsWith(`/${normalized}`));
    return matches.length === 1 ? matches[0] : null;
  }

  function uniqueNormalizedFsPaths(paths: string[]): string[] {
    const seen = new Set<string>();
    return paths
      .map((path) => normalizeFsPath(path.trim()))
      .filter((path) => {
        if (!path || seen.has(path)) return false;
        seen.add(path);
        return true;
      });
  }

  function resolveWorkspacePathTarget(absolutePath: string, preferredRepoRoot?: string): { repoRoot: string; relativePath: string } | null {
    const normalizedAbs = normalizeFsPath(absolutePath.trim());
    const repoCandidates = uniqueNormalizedFsPaths([preferredRepoRoot || "", repoPath, gitPanePath, ...repos.map((repo) => repo.path)])
      .sort((a, b) => b.length - a.length);
    for (const root of repoCandidates) {
      if (normalizedAbs === root) return null;
      if (normalizedAbs.startsWith(`${root}/`)) {
        return {
          repoRoot: root,
          relativePath: normalizedAbs.slice(root.length + 1)
        };
      }
    }
    return null;
  }

  function resolveToolFileTarget(
    filePath: string,
    options: { preferredRepoRoot?: string; workspaceFileCandidates?: string[] } = {}
  ): { repoRoot: string; relativePath: string } | null {
    const normalized = normalizeFsPath(filePath.trim());
    if (!normalized) return null;
    const repoRoot = normalizeFsPath((options.preferredRepoRoot || repoPath || gitPanePath || "").trim());
    if (!repoRoot) return null;
    const candidates = options.workspaceFileCandidates ?? (
      normalizeWorkspacePath(repoRoot) === normalizeWorkspacePath(gitPanePath) ? workspaceFileCandidates : []
    );
    const workspaceRelative = resolveWorkspaceCandidatePath(normalized, candidates);
    if (workspaceRelative) {
      return {
        repoRoot,
        relativePath: workspaceRelative
      };
    }
    if (normalized.startsWith("/")) {
      return resolveWorkspacePathTarget(normalized, repoRoot);
    }
    return {
      repoRoot,
      relativePath: normalizeRelativeFsPath(normalized)
    };
  }

  function isEmptyPreviewContent(content: GitWorktreeFileContent): boolean {
    return content.previewSupported !== false && !content.original && !content.modified && !content.dataBase64;
  }

  function attachmentPreviewToWorktreeContent(preview: GitWorktreeFileContent): GitWorktreeFileContent {
    return {
      original: preview.original || "",
      modified: preview.modified || preview.original || "",
      previewSupported: preview.previewSupported !== false,
      previewReason: preview.previewReason,
      previewKind: preview.previewKind,
      mime: preview.mime,
      dataBase64: preview.dataBase64
    };
  }

  async function readWorkspaceRelativeLocalPreview(
    relativePath: string,
    preferredRepoRoot?: string
  ): Promise<{ repoRoot: string; absolutePath: string; content: GitWorktreeFileContent } | null> {
    const normalizedRelativePath = normalizeRelativeFsPath(relativePath);
    if (!normalizedRelativePath) return null;
    const repoCandidates = uniqueNormalizedFsPaths([preferredRepoRoot || "", repoPath, gitPanePath, ...repos.map((repo) => repo.path)]);
    for (const root of repoCandidates) {
      const absolutePath = `${root}/${normalizedRelativePath}`;
      const preview = await readLocalAttachmentPreview(absolutePath).catch(() => null);
      if (!preview || isEmptyPreviewContent(preview)) continue;
      return {
        repoRoot: root,
        absolutePath,
        content: attachmentPreviewToWorktreeContent(preview)
      };
    }
    return null;
  }

  async function getWorkspaceFileContentWithFallback(repoRoot: string, relativePath: string): Promise<GitWorktreeFileContent> {
    const content = await getGitWorktreeFileContent(repoRoot, relativePath);
    if (!isEmptyPreviewContent(content)) return content;
    const localPreview = await readWorkspaceRelativeLocalPreview(relativePath, repoRoot);
    return localPreview?.content || content;
  }

  function isWorktreeDiffFile(relativePath: string): boolean {
    const normalized = normalizeRelativeFsPath(relativePath);
    return Boolean(normalized && worktreeOverview.entries.some((entry) => entry.path === normalized));
  }

  function resolveFocusedWorktreeLine(source: string, focusText?: string, fallbackLine?: number): number | undefined {
    const fallback = Number.isFinite(Number(fallbackLine)) && Number(fallbackLine) > 0
      ? Math.floor(Number(fallbackLine))
      : undefined;
    const needle = String(focusText || "").trim();
    if (!source || !needle) return fallback;
    const indexToLine = (index: number) => source.slice(0, index).split(/\r?\n/).length;
    const collectLineMatches = (value: string): number[] => {
      const lines: number[] = [];
      if (!value) return lines;
      let index = source.indexOf(value);
      while (index >= 0) {
        lines.push(indexToLine(index));
        index = source.indexOf(value, index + Math.max(1, value.length));
      }
      return lines;
    };
    const firstNeedleLine = needle.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() || "";
    const candidates = [
      ...collectLineMatches(needle),
      ...collectLineMatches(firstNeedleLine)
    ].filter((line, index, rows) => line > 0 && rows.indexOf(line) === index);
    if (candidates.length === 0) return fallback;
    const needleLineCount = needle.split(/\r?\n/).length;
    const looksLikeWholeFileMatch =
      fallback &&
      fallback > 1 &&
      candidates.every((line) => line === 1) &&
      (needleLineCount > 12 || needle.length > source.length * 0.45);
    if (looksLikeWholeFileMatch) return fallback;
    if (!fallback) return candidates[0];
    return candidates.reduce((best, line) => (
      Math.abs(line - fallback) < Math.abs(best - fallback) ? line : best
    ), candidates[0]);
  }

  // MarkdownLite memo 生效前提：四个打开回调引用恒稳定。底层实现是组件内 async function
  // 声明（每 render 重建），ref 镜像把「指向最新实现」与「引用稳定」解耦，回调零依赖管理。
  const openWorkspacePathRef = useRef(openWorkspacePathInRightPane);
  openWorkspacePathRef.current = openWorkspacePathInRightPane;
  const openWorkspaceDirectoryRef = useRef(openWorkspaceDirectory);
  openWorkspaceDirectoryRef.current = openWorkspaceDirectory;
  const openLocalDirectoryRef = useRef(openLocalDirectory);
  openLocalDirectoryRef.current = openLocalDirectory;
  const openAttachmentRef = useRef(openAttachmentInRightPane);
  openAttachmentRef.current = openAttachmentInRightPane;
  const onOpenWorkspacePathStable = useCallback((path: string, line?: number) => {
    void openWorkspacePathRef.current(path, line);
  }, []);
  const onOpenWorkspaceDirectoryStable = useCallback((path: string) => {
    void openWorkspaceDirectoryRef.current(path);
  }, []);
  const onOpenLocalDirectoryStable = useCallback((path: string) => {
    void openLocalDirectoryRef.current(path);
  }, []);
  const onOpenAttachmentStable = useCallback((uri: string, filename?: string, mime?: string) => {
    void openAttachmentRef.current(uri, filename, mime);
  }, []);

  async function openWorkspacePathInRightPane(path: string, line?: number) {
    const target = resolveToolFileTarget(path, {
      preferredRepoRoot: agentWorkspaceRoot,
      workspaceFileCandidates: agentWorkspaceFileCandidates
    });
    if (!target) {
      setMessage("该路径不在当前仓库中，暂时无法在右侧打开。");
      return;
    }
    try {
      // 本地文档（md/office/pdf 等）走 filePreview 页签；diff 文件与不可本地预览的
      // 文件留在 changes（Monaco diff/编辑器语义，需要 git patch 上下文）。
      const localPreview = isWorktreeDiffFile(target.relativePath)
        ? null
        : await readWorkspaceRelativeLocalPreview(target.relativePath, target.repoRoot);
      if (localPreview) {
        openFilePreviewPane({
          path: localPreview.absolutePath,
          label: target.relativePath,
          content: localPreview.content
        });
        setMessage(line ? `已打开 ${target.relativePath} 第 ${line} 行` : `已打开 ${target.relativePath}`);
        return;
      }
      openRightPane("changes");
      setSelectedWorktreeFile(target.relativePath);
      setSelectedWorktreeLine(line);
      setSelectedWorktreeViewMode("editor");
      const [content, patch] = await Promise.all([
        getWorkspaceFileContentWithFallback(target.repoRoot, target.relativePath),
        getGitWorktreeFilePatch(target.repoRoot, target.relativePath).catch(() => "")
      ]);
      setSelectedWorktreeContent(content);
      setSelectedWorktreePatch(patch || "No staged or unstaged patch available for this file.");
      setMessage(line ? `已打开 ${target.relativePath} 第 ${line} 行` : `已打开 ${target.relativePath}`);
    } catch (error) {
      setError(String(error));
      setMessage("打开文件失败");
    }
  }

  async function openWorkspaceDirectory(path: string) {
    const repoRoot = normalizeFsPath((agentWorkspaceRoot || "").trim());
    const relativePath = resolveWorkspaceCandidatePath(path, agentWorkspaceDirectoryCandidates) || normalizeRelativeFsPath(path);
    if (!repoRoot || !relativePath) return;
    try {
      await invoke("open_local_path", { path: `${repoRoot}/${relativePath}` });
    } catch (error) {
      setError(String(error));
      setMessage("打开文件夹失败");
    }
  }

  async function openLocalDirectory(path: string) {
    const absolutePath = normalizeFsPath(path);
    if (!absolutePath) return;
    try {
      await invoke("open_local_path", { path: absolutePath });
    } catch (error) {
      setError(String(error));
      setMessage("打开文件夹失败");
    }
  }

  /** 打开（或刷新）文件预览页签：单点入口，附件卡/工作区文档/office 实时预览共用。
   *  骨架先落（label+空内容）让页签立即出现，内容异步回填——与浏览器页签同款两段式。 */
  function openFilePreviewPane(input: { path: string; label: string; content?: GitWorktreeFileContent }) {
    const label = input.label || input.path.split(/[\\/]/).filter(Boolean).pop() || input.path;
    setRightFilePreviewPane((prev) => ({
      path: input.path,
      label,
      content: input.content ?? EMPTY_WORKTREE_FILE_CONTENT,
      officeRestoreCount: prev?.path === input.path ? prev.officeRestoreCount : 0
    }));
    openRightPane("filePreview");
    if (!input.content) {
      void readLocalAttachmentPreview(input.path).then((preview) => {
        setRightFilePreviewPane((prev) => (prev?.path === input.path
          ? { ...prev, content: attachmentPreviewToWorktreeContent(preview) }
          : prev));
      }).catch((error) => {
        setError(String(error));
        setMessage("打开附件预览失败");
      });
    }
    if (input.path) {
      void invoke<number>("office_previous_version_count", { path: input.path })
        .then((count) => setRightFilePreviewPane((prev) => (prev?.path === input.path
          ? { ...prev, officeRestoreCount: Number(count) || 0 }
          : prev)))
        .catch(() => setRightFilePreviewPane((prev) => (prev?.path === input.path
          ? { ...prev, officeRestoreCount: 0 }
          : prev)));
    }
  }

  function closeFilePreviewPane() {
    setRightFilePreviewPane(null);
    setRightPaneTab((current) => (current === "filePreview" ? "" : current));
    // 文件预览是最后一个页签内容时，关闭后同步收回右侧栏。
    if (rightOptionalTabs.length === 0 && !childSessionPane) {
      setRightDrawerOpen(false);
    }
  }

  async function openAttachmentInRightPane(uri: string, filename?: string, mime?: string) {
    const absolutePath = fileUrlToPath(uri);
    if (!absolutePath) {
      // 粘贴附件没有源路径（仅 base64 dataUrl）时：临时落盘后走同一条右侧预览管线，
      // 不再 window.open 静默失败；解码失败才退回系统打开。
      const payload = dataUrlToBase64Payload(uri);
      if (payload) {
        const staged = await invoke<Array<{ path: string }>>("stage_agent_prompt_images", {
          repoPath: repoPath || ".",
          images: [{ mime: mime || payload.mimeType, dataBase64: payload.data, filename }]
        }).catch(() => []);
        const stagedPath = String(staged?.[0]?.path || "").trim();
        if (stagedPath) {
          await openAttachmentInRightPane(`file://${encodeFilePathForUrl(stagedPath)}`, filename, mime);
          return;
        }
      }
      if (!uri) return;
      window.open(uri, "_blank", "noopener,noreferrer");
      return;
    }
    // 附件预览走独立 filePreview 页签，不再寄宿「变更」页签（点文件不该带出审查）。
    openFilePreviewPane({
      path: absolutePath,
      label: filename || absolutePath.split("/").filter(Boolean).pop() || absolutePath
    });
    setMessage(`已预览 ${filename || absolutePath}`);
  }

  function downloadAttachmentCopy(base64: string, filename: string, mime?: string) {
    const payload = base64 || "";
    if (!payload) return;
    void (async () => {
      try {
        const staged = await invoke<Array<{ path: string }>>("stage_agent_prompt_images", {
          repoPath: repoPath || ".",
          images: [{ mime: mime || "application/octet-stream", dataBase64: payload, filename }]
        });
        const stagedPath = String(staged?.[0]?.path || "").trim();
        if (!stagedPath) return;
        await invoke("open_local_path", { path: stagedPath });
        setMessage(`已导出 ${filename}`);
      } catch (error) {
        setError(String(error));
        setMessage("下载附件失败");
      }
    })();
  }

  /** 旧文件视图清理入口（文件胶囊关闭钮）——统一收敛到 filePreview 页签的关闭函数。 */
  function closeRightFileView() {
    closeFilePreviewPane();
    setSelectedWorktreeFile("");
    setSelectedWorktreeViewMode("auto");
    setSelectedWorktreeLine(undefined);
    setSelectedWorktreePatch("");
    setSelectedWorktreeContent(EMPTY_WORKTREE_FILE_CONTENT);
  }

  function toggleRightDrawer() {
    // 展开时不自动激活页签：无内容即空态选择器（审查/终端），用户显式选择。
    setRightDrawerOpen((wasOpen) => !wasOpen);
  }

  // 审查页签钉定：展开瞬间把 git 面板锚到当前项目；打开期间会话/项目切换不再
  // 自动重绑（三处 gate），关闭时解除（见 closeRightPaneTab）。
  function pinGitPaneToSelectedRepo() {
    if (!selectedRepo) return;
    setGitPaneRepo((current) => (current?.id === selectedRepo.id ? current : selectedRepo));
  }

  function selectRightPaneTab(tab: RightPaneTab) {
    // childSession/filePreview/turnDiff 是事件驱动的临时页签，不走 rightOptionalTabs 的持久可选列表。
    if (tab !== PINNED_RIGHT_PANE_TAB && tab !== "childSession" && tab !== "filePreview" && tab !== "turnDiff" && !rightOptionalTabs.includes(tab)) return;
    if (tab === "childSession" && !childSessionPane) return;
    if (tab === "filePreview" && !rightFilePreviewPane) return;
    if (tab === "turnDiff" && !rightTurnDiffPane) return;
    // 审查：从其它页签切进来=展开 → 按当前项目钉定；已激活再点不重钉。
    if (tab === "review" && rightPaneTab !== "review") pinGitPaneToSelectedRepo();
    setRightPaneTab(tab);
  }

  function closeRightPaneTab(tab: RightPaneTab) {
    if (tab === PINNED_RIGHT_PANE_TAB) return;
    if (tab === "childSession") {
      closeAgentChildSessionPanel();
      return;
    }
    if (tab === "filePreview") {
      closeFilePreviewPane();
      return;
    }
    if (tab === "turnDiff") {
      closeTurnDiffPane();
      return;
    }
    // 审查关闭=解除钉定：gitPaneRepo 回 null 即回到「跟随当前项目」基线，
    // changes 激活时的重绑点会重新接管。
    if (tab === "review") setGitPaneRepo(null);
    setRightOptionalTabs((tabs) => {
      // 关闭最后一个可选页签后自动收回右侧栏，避免留下空面板。
      if (tabs.length <= 1 && !childSessionPane && !rightFilePreviewPane && !rightTurnDiffPane) {
        setRightDrawerOpen(false);
      }
      return tabs.filter((item) => item !== tab);
    });
    // 关闭激活页签回到空态选择器，不自动落终端。
    setRightPaneTab((current) => (current === tab ? "" : current));
  }

  function openRightPane(tab: RightPaneTab) {
    // 记忆/技能已是总导航主区，旧入口统一改走对应页面。
    if (tab === "assetGraph") {
      setNavView("memory");
      setMainMode("memory");
      setRightDrawerOpen(false);
      return;
    }
    if (tab === "skills") {
      openPluginsPage();
      return;
    }
    // childSession/filePreview/turnDiff 是派生页签：tab 条由 pane 状态派生（rightOpenTabs），
    // 不进持久可选列表（否则关闭预览后残留幽灵页签）。
    if (tab !== PINNED_RIGHT_PANE_TAB && tab !== "childSession" && tab !== "filePreview" && tab !== "turnDiff") {
      setRightOptionalTabs((tabs) => (tabs.includes(tab) ? tabs : [...tabs, tab]));
    }
    if (tab === "review" && rightPaneTab !== "review") pinGitPaneToSelectedRepo();
    setRightPaneTab(tab);
    setRightDrawerOpen(true);
  }

  // 分支选择浮层打开时的轻量刷新：只拉分支列表，不触碰提交图与状态栏消息。
  async function refreshBranchListForPicker() {
    if (!selectedRepo) return;
    try {
      const branchList = await getLocalBranches(repoPath);
      setBranches(branchList);
    } catch {
      // 浮层用的是已有分支快照，刷新失败静默忽略
    }
  }

  /**
   * office 工具实时预览：write_xlsx 每写完一个工作表就落盘检查点并随
   * tool.progress 通知；本函数把目标文件解析到工作区、打开右侧面板并刷新
   * 内容——用户能看着工作表逐个出现（DocumentPreviewViewer 按 dataBase64
   * 重渲染）。首个进度 open=true（切面板），后续只静默刷新内容。
   * hint（sheet/range）驱动预览跟随正在操作的工作表并高亮选区。
   */
  async function refreshAgentOfficePreview(
    toolCallId: string,
    rawPath: string,
    opts?: {
      open?: boolean;
      sheet?: string;
      range?: string;
      changes?: NonNullable<GitWorktreeFileContent["office"]>["changes"];
    }
  ) {
    const target = resolveToolFileTarget(rawPath, {
      preferredRepoRoot: agentWorkspaceRoot,
      workspaceFileCandidates: agentWorkspaceFileCandidates
    });
    // 主路径：解析到工作区后按仓库根读取；兜底：文件在工作区外（或尚未能解析）
    // 时按绝对路径直接读——自动弹出必须"改了就能看到"，不能静默失败。
    let local = target
      ? await readWorkspaceRelativeLocalPreview(target.relativePath, target.repoRoot).catch(() => null)
      : null;
    let displayPath = target?.relativePath || "";
    let absolutePath = local?.absolutePath || "";
    if (!local) {
      const candidate = rawPath.trim();
      if (candidate) {
        const preview = await readLocalAttachmentPreview(candidate).catch(() => null);
        if (preview && !isEmptyPreviewContent(preview)) {
          local = {
            repoRoot: "",
            absolutePath: candidate,
            content: attachmentPreviewToWorktreeContent(preview)
          };
          displayPath = candidate.split(/[\\/]/).filter(Boolean).pop() || candidate;
          absolutePath = candidate;
        }
      }
    }
    if (!local) return;
    const previous = agentOfficePreviewCallsRef.current.get(toolCallId);
    const hint: NonNullable<GitWorktreeFileContent["office"]> = {
      sheet: opts?.sheet || previous?.sheet,
      range: opts?.range || previous?.range,
      changes: opts?.changes || previous?.changes
    };
    agentOfficePreviewCallsRef.current.set(toolCallId, {
      path: displayPath || rawPath,
      sheet: hint.sheet,
      range: hint.range,
      changes: hint.changes
    });
    if (opts?.open) {
      openFilePreviewPane({ path: absolutePath, label: displayPath || rawPath, content: local.content });
    }
    // open 之后（含首次）每次进度都刷新内容：DocumentPreviewViewer 按 dataBase64 重渲染，
    // 用户看着工作表逐个出现。office hint（sheet/range/changes）驱动预览跟随与高亮。
    setRightFilePreviewPane((prev) => (prev?.path === absolutePath
      ? {
        ...prev,
        content: {
          ...local.content,
          office: hint.sheet || hint.range ? hint : local.content.office
        }
      }
      : prev));
  }

  /** 恢复 office 文件的上一版（版本栈交换语义），并刷新右侧预览。 */
  async function restoreOfficePreviousVersion(absolutePath: string) {
    try {
      const restored = await invoke<boolean>("office_restore_previous_version", { path: absolutePath });
      if (!restored) {
        setMessage("没有可恢复的历史版本");
        return;
      }
      const remaining = await invoke<number>("office_previous_version_count", { path: absolutePath }).catch(() => 0);
      const preview = await readLocalAttachmentPreview(absolutePath).catch(() => null);
      if (preview) {
        const base = attachmentPreviewToWorktreeContent(preview);
        // 恢复后旧标记失效：清掉变更集，保留工作表锚点。
        setRightFilePreviewPane((prev) => (prev?.path === absolutePath
          ? {
            ...prev,
            officeRestoreCount: Number(remaining) || 0,
            content: { ...base, office: prev.content.office ? { sheet: prev.content.office.sheet } : undefined }
          }
          : prev));
      }
      setMessage("已恢复上一版");
    } catch (error) {
      setError(String(error));
    }
  }

  /** 会话激活时从磁盘水合轮次快照（DSH 检查点式持久化：重启后历史轮仍全文件对比）。 */
  useEffect(() => {
    if (!activeAgentSessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const metas = await invoke<Array<{ turnSeq: number }>>("office_turn_snapshots_list", {
          sessionId: activeAgentSessionId
        });
        if (cancelled || metas.length === 0) return;
        const entries: Record<number, { changed: string[]; fileDiffs: Array<{ path: string; before: string; after: string }> }> = {};
        for (const meta of metas) {
          const snap = await invoke<{ changed: string[]; fileDiffs: Array<{ path: string; before: string; after: string }> } | null>(
            "office_turn_snapshots_read",
            { sessionId: activeAgentSessionId, turnSeq: meta.turnSeq }
          );
          if (cancelled) return;
          if (snap) entries[meta.turnSeq] = { changed: snap.changed, fileDiffs: snap.fileDiffs };
        }
        if (!cancelled && Object.keys(entries).length > 0) {
          appendAgentDebugLog(`turnSnapshots.hydrate session=${activeAgentSessionId} turns=${Object.keys(entries).length}`);
          setTurnManifestBySession((prev) => ({
            ...prev,
            [activeAgentSessionId]: { ...(prev[activeAgentSessionId] || {}), ...entries }
          }));
        }
      } catch {
        /* 水合失败静默：回落片段模式 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeAgentSessionId]);

  /** 启动自愈 GC（DSH recoverOrphaned 同款）：级联删已删会话 + TTL + 有界保留 + 预算 LRU。
   * 必须等会话列表加载完成（非空）才触发——空列表会把所有快照误判为孤儿删光。 */
  const agentSessionsLoaded = agentSessions.length > 0;
  useEffect(() => {
    if (!agentSessionsLoaded) return;
    const timer = window.setTimeout(() => {
      const validIds = agentSessions.map((session) => session.id);
      if (validIds.length === 0) return;
      void invoke<{ removedFiles: number; freedBytes: number }>("office_turn_snapshots_gc", { validSessionIds: validIds })
        .then((result) => appendAgentDebugLog(`turnSnapshots.gc removed=${result.removedFiles} freed=${result.freedBytes}`))
        .catch(() => {});
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [agentSessionsLoaded, agentSessions]);

  /** 点击回合汇总卡片头部：打开独立「回合改动」页签（不寄宿变更页签）。 */
  function openTurnDiff(files: TurnModifiedFile[], turnIndex?: number, initialPath?: string) {
    setRightTurnDiffPane({
      files,
      label: turnIndex ? `第 ${turnIndex} 轮改动` : "本轮改动",
      initialPath
    });
    openRightPane("turnDiff");
  }

  function closeTurnDiffPane() {
    setRightTurnDiffPane(null);
    setRightPaneTab((current) => (current === "turnDiff" ? "" : current));
    if (rightOptionalTabs.length === 0 && !childSessionPane && !rightFilePreviewPane) {
      setRightDrawerOpen(false);
    }
  }

  async function openToolFileInRightPane(input: {
    filePath: string;
    line?: number;
    focusText?: string;
    original?: string;
    modified?: string;
    patch?: string;
    preferDiff?: boolean;
  }) {
    const target = resolveToolFileTarget(input.filePath, {
      preferredRepoRoot: agentWorkspaceRoot,
      workspaceFileCandidates: agentWorkspaceFileCandidates
    });
    if (!target) {
      setMessage("该文件暂时无法在右侧打开。");
      return;
    }
    try {
      const canUseLocalPreview = input.original === undefined && input.modified === undefined && !input.preferDiff && !isWorktreeDiffFile(target.relativePath);
      const localPreview = canUseLocalPreview
        ? await readWorkspaceRelativeLocalPreview(target.relativePath, target.repoRoot)
        : null;
      // 本地文档走 filePreview 页签；diff/工具传入内容/不可本地预览的文件留在 changes。
      if (localPreview) {
        openFilePreviewPane({
          path: localPreview.absolutePath,
          label: target.relativePath,
          content: localPreview.content
        });
        setMessage(`已打开 ${target.relativePath}`);
        return;
      }
      openRightPane("changes");
      setSelectedWorktreeFile(target.relativePath);
      setSelectedWorktreeViewMode(input.preferDiff ? "diff" : "editor");
      const contentPromise = input.original !== undefined || input.modified !== undefined
        ? Promise.resolve<GitWorktreeFileContent>({
          original: input.original ?? "",
          modified: input.modified ?? input.original ?? "",
          previewSupported: true,
          previewReason: undefined,
          previewKind: "text",
          mime: "text/plain",
          dataBase64: undefined
        })
        : getWorkspaceFileContentWithFallback(target.repoRoot, target.relativePath);
      const patchPromise = input.patch !== undefined
        ? Promise.resolve(input.patch)
        : input.original !== undefined || input.modified !== undefined
          ? Promise.resolve("")
          : getGitWorktreeFilePatch(target.repoRoot, target.relativePath).catch(() => "");
      const [content, patch] = await Promise.all([contentPromise, patchPromise]);
      setSelectedWorktreeContent(content);
      setSelectedWorktreePatch(patch || "No staged or unstaged patch available for this file.");
      const focusLine = input.line || resolveFocusedWorktreeLine(content.modified || content.original, input.focusText, input.line);
      setSelectedWorktreeLine(focusLine);
      setMessage(`已打开 ${target.relativePath}`);
    } catch (error) {
      setError(String(error));
      setMessage("打开文件失败");
    }
  }

  function openUrlInBrowserPane(url: string) {
    const trimmed = (url || "").trim();
    if (!trimmed) return;
    setBrowserPaneUrl(trimmed);
    openRightPane("browser");
    // 内嵌浏览器由 BrowserPanel 挂载后自行 open/navigate；web 端 BrowserPanel 降级提示。
  }

  // agent 调 browser_use 导航但右侧浏览器面板尚无 tab：Rust controller 发此事件，
  // 这里复用 openUrlInBrowserPane 自动展开面板并新建 tab 导航，避免 agent fallback 系统浏览器。
  // openUrlInBrowserPane 内部仅调用稳定的 setState，闭包 stale 无副作用。
  useEffect(() => {
    if (!IS_TAURI) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    void listen<{ url: string }>("giteam://browser-agent-open", (event) => {
      if (!alive) return;
      const u = event.payload?.url;
      if (u) openUrlInBrowserPane(u);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      alive = false;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runSelectedReview() {
    if (!ensureRepoSelected() || !selectedCommit) return;
    setBusy(true);
    setOverlayBusy(true);
    setError("");
    setMessage("执行 review...");
    try {
      const record = await runReviewForCommit(selectedCommit, repoPath);
      await saveReviewRecord(record);
      await refreshReviewData();
      setMessage(`review 已完成: ${record.commitSha.slice(0, 8)}`);
    } catch (e) {
      setError(String(e));
      setMessage("review 失败");
    } finally {
      setBusy(false);
      setOverlayBusy(false);
    }
  }

  async function markFinding(reviewId: string, findingId: string, action: ReviewActionType) {
    if (!ensureRepoSelected()) return;
    try {
      await saveReviewAction({
        id: makeId(),
        repoPath,
        reviewId,
        findingId,
        action,
        createdAt: new Date().toISOString()
      });
      await refreshReviewData();
      setMessage(`已标记 ${action}`);
    } catch (e) {
      setError(String(e));
      setMessage("标记失败");
    }
  }

  function latestAction(reviewId: string, findingId: string): ReviewAction | undefined {
    return actions.find((a) => a.reviewId === reviewId && a.findingId === findingId);
  }

  useEffect(() => {
    void refreshRepositories().catch((e) => setError(String(e)));
  }, []);

  // onboarding bootstrap 可能新注册 ~/giteam 仓库；完成后补刷一次列表，
  // 让侧栏/看板看到「Giteam」条目（幂等：仅 onboarding 会话存在时刷新）。
  useEffect(() => {
    if (!onboardingSessionId) return;
    void refreshRepositories().catch(() => {});
  }, [onboardingSessionId]);

  // model_setup 是用户闸口：本地残留的 draft（比如以前用过的 provider）不算完成配置，
  // 必须由 OnboardingModelSetup 面板里明确选择模型（handleOnboardingModelSelected）才推进。
  // 这里不再有自动跳过 effect——否则清掉配置后依然会被 draft 兜底直接送进认识阶段。

  // interview 恢复兜底：bootstrap 早期 draft/catalog 未就绪时，恢复分支会被模型闸门暂缓；
  // 依赖数组里的模型/catalog 一旦就绪，这里重新触发 startOnboardingSession（内部恢复分支
  // 带 sessionId/inflight 守卫，不会重复建会话）。
  useEffect(() => {
    if (onboardingPhase !== "interview" || !onboardingSessionId) return;
    const pendingModel = normalizeModelRef(activeAgentModel || agentDraftModel || "");
    if (!onboardingModelConfigured(pendingModel)) return;
    appendAgentDebugLog(`onboarding.interview resolved → resume session=${onboardingSessionId}`);
    void startOnboardingSession();
  }, [onboardingPhase, onboardingSessionId, activeAgentModel, agentDraftModel, agentModelInfoByRef, agentConnectedProviders]);

  // 面板内完成默认模型选择 → 立即推进到认识阶段（用户路径主触发点）。
  // 先落草稿再启动会话：startOnboardingSession 闭包读 draft state 创建新会话，
  // 时序上必须保证面板选中的模型写入后才建会话，否则会沿用旧 draft（例如残留的
  // openai/gpt-5.5），这正是「设置完模型还在跑旧模型」的根因。
  const handleOnboardingModelSelected = (modelRef: string) => {
    const normalized = normalizeModelRef(modelRef);
    appendAgentDebugLog(`onboarding.model-selected ${normalized} → start interview`);
    if (normalized) selectAgentDraftModel(normalized);
    void startOnboardingSession(normalized || undefined);
  };

  useEffect(() => {
    if (!installingDep) return;
    const timer = window.setInterval(() => {
      setInstallingElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [installingDep]);

  useEffect(() => {
    if (!runtimeJobId) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void invoke<RuntimeActionJobStatus>("get_runtime_dependency_action", { jobId: runtimeJobId })
        .then((job) => {
          if (stopped) return;
          setRuntimeJob(job);
          setRuntimeInstallLog(job.log || "");
          if (job.status === "running") return;

          stopped = true;
          window.clearInterval(timer);
          setInstallingDep("");
          setInstallingElapsed(0);
          setRuntimeJobId("");

          // 先按任务结果同步该项状态，避免开关卡在旧 installed；再静默复核，避免「检查中」刷列表
          if (job.name === "git" || job.name === "entire" || job.name === "giteam") {
            const depName = job.name as RuntimeDepName;
            if (job.status === "succeeded") {
              setRuntimeStatus((prev) => ({
                ...prev,
                [depName]: {
                  ...prev[depName],
                  installed: job.action !== "uninstall",
                  ...(job.action === "uninstall" ? { version: undefined, path: undefined } : {})
                }
              }));
            }
          }

          void refreshRuntimeRequirements({ silent: true }).then((final) => {
            const coreInstalled = final.git.installed && final.entire.installed;
            setRuntimeJob(null);
            if (job.status === "succeeded") {
              setError("");
              if (job.action === "uninstall") {
                setMessage(`${job.name} 已卸载`);
              } else if (job.action === "update") {
                setMessage(`${job.name} 已更新`);
              } else if (coreInstalled) {
                setMessage("运行环境已准备完成");
                setShowEnvSetup(false);
              } else {
                setMessage(describeRuntimeJobResult(job));
              }
              return;
            }
            setRuntimeInstallLog(job.log || "");
            setMessage(describeRuntimeJobResult(job));
            if (job.status === "failed") {
              setError(runtimeJobFailureMessage(job));
            }
          });
        })
        .catch((e) => {
          if (stopped) return;
          stopped = true;
          window.clearInterval(timer);
          setInstallingDep("");
          setInstallingElapsed(0);
          setRuntimeJobId("");
          setError(String(e));
        });
    }, 700);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [runtimeJobId]);

  useEffect(() => {
    saveCachedRuntimeStatus(runtimeStatus);
  }, [runtimeStatus]);

  useEffect(() => {
    setSidebarWidth((width) => clamp(width, 292, 340));
  }, []);

  useEffect(() => {
    saveCachedWidth(SIDEBAR_WIDTH_CACHE_KEY, sidebarWidth);
  }, [sidebarWidth]);

  useEffect(() => {
    saveCachedWidth(RIGHT_PANE_WIDTH_CACHE_KEY, rightPaneWidth);
  }, [rightPaneWidth]);

  useEffect(() => {
    saveCachedWidth(GITTREE_SIDEBAR_WIDTH_CACHE_KEY, gitTreeSidebarSize);
  }, [gitTreeSidebarSize]);

  useEffect(() => {
    const collapseIfNarrow = () => {
      const paneWidth = agentRightPaneRef.current?.clientWidth || 0;
      if (window.innerWidth <= 900 || paneWidth <= 620) setShowAgentSessionRail(false);
    };
    const observer = new ResizeObserver(() => collapseIfNarrow());
    if (agentRightPaneRef.current) observer.observe(agentRightPaneRef.current);
    window.addEventListener("resize", collapseIfNarrow);
    collapseIfNarrow();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", collapseIfNarrow);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getAppVersion()
      .then((version) => {
        if (cancelled) return;
        setAppVersion(version);
        const celebration = resolveStartupUpdateCelebration(version);
        if (celebration) setUpdateCelebration(celebration);
      })
      .catch(() => {
        if (!cancelled) setAppVersion("");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!generalSettings.updatesStartup) return;
    // 刚更新完先展示 What's New，避免叠两个弹窗
    if (updateCelebration) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setAppUpdateState({ status: "checking" });
        const next = await checkAppUpdate();
        if (cancelled) return;
        setAppUpdateState(next);
        if (next.status !== "available") return;
        if (generalSettings.updatesAutoInstall) {
          if (generalSettings.notificationsAgent) {
            void showSettingsNotification(
              "Updating Giteam",
              `Downloading ${next.version}…`
            );
          }
          await installAppUpdateNow({
            currentVersion: next.currentVersion,
            version: next.version,
            notes: next.notes
          });
          return;
        }
        setUpdateAvailablePrompt({
          currentVersion: next.currentVersion,
          version: next.version,
          notes: next.notes
        });
        if (generalSettings.notificationsAgent) {
          void showSettingsNotification(
            "Update available",
            `Giteam ${next.version} is ready to install`
          );
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    generalSettings.updatesStartup,
    generalSettings.updatesAutoInstall,
    generalSettings.notificationsAgent,
    updateCelebration,
    installAppUpdateNow
  ]);

  useEffect(() => {
    let cancelled = false;
    setRuntimeJob(null);
    setRuntimeInstallLog("");
    setError("");
    setRuntimeStartupChecking(true);
    // Pi 运行时已内置，不再强制首启安装 git/entire/opencode；仅后台刷新依赖状态，
    // 缺依赖可在「设置 → 插件」里按需安装，不挡进主界面。
    void refreshRuntimeRequirements()
      .then((res) => {
        if (cancelled) return;
        markRuntimeFirstCheckCompleted(RUNTIME_FIRST_CHECK_KEY);
        if (getMissingRuntimeDeps(res).length === 0) {
          setRuntimeSetupDismissed(false);
        }
        setShowEnvSetup(false);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setRuntimeStartupChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!gitPaneArmed || !gitPaneRepo) return;
    // 文件预览走独立 filePreview 页签，与本 effect 无状态交集（历史上附件预览
    // 寄宿 changes 页签时，这里的武装重置会洗掉刚写入的预览状态——病根已除）。
    resetGitPaneStateLite();
    setError("");
    setMessage(`Git 目录: ${gitPaneRepo.name}`);
    const tasks: Array<Promise<unknown>> = [refreshGitUserIdentity(), refreshWorktreeData()];
    if (rightPaneTabRef.current === "worktree") {
      tasks.push(refreshBranchesAndCommits(), refreshReviewData());
    }
    void Promise.all(tasks).catch((e) => {
      setError(String(e));
      setMessage("目录 Git 数据加载失败");
    });
  }, [gitPaneRepo?.id, gitPaneArmed]);

  useEffect(() => {
    if (!gitPaneRepo || rightPaneTab !== "worktree") return;
    void Promise.all([refreshBranchesAndCommits(), refreshReviewData()]).catch((e) => setError(String(e)));
  }, [gitPaneRepo?.id, rightPaneTab]);

  useEffect(() => {
    if (!selectedRepo) return;
    setNewSessionTargetRepoId((prev) => prev || selectedRepo.id);
    setAgentSessionFetchLimit(getRepoSessionFetchLimit(selectedRepo.id));
  }, [selectedRepo?.id]);

  useEffect(() => {
    if (!gitPanePath || !gitPaneArmed) {
      void stopGitWorktreeWatcher().catch(() => { });
      return;
    }
    void startGitWorktreeWatcher(gitPanePath).catch((e) => setError(String(e)));
    return () => {
      if (gitAutoRefreshTimerRef.current !== null) {
        window.clearTimeout(gitAutoRefreshTimerRef.current);
        gitAutoRefreshTimerRef.current = null;
      }
    };
  }, [gitPanePath, gitPaneArmed]);

  useEffect(() => {
    const scheduleRefresh = (delay = 600) => {
      if (gitAutoRefreshTimerRef.current !== null) {
        window.clearTimeout(gitAutoRefreshTimerRef.current);
      }
      gitAutoRefreshTimerRef.current = window.setTimeout(() => {
        gitAutoRefreshTimerRef.current = null;
        if (!gitPanePathRef.current) return;
        if (!gitPaneArmedRef.current) return;
        if (document.visibilityState === "hidden") return;
        if (gitAutoRefreshBlockedRef.current) return;
        const tasks = [refreshWorktreeData(selectedWorktreeFileRef.current)];
        if (rightPaneTabRef.current === "worktree") tasks.push(refreshBranchesAndCommits());
        void Promise.all(tasks).catch((e) => setError(String(e)));
      }, delay);
    };

    const unlistenPromise = listen<{ repo_path: string }>("git-worktree-changed", (event) => {
      if (event.payload?.repo_path !== gitPanePathRef.current) return;
      scheduleRefresh();
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") scheduleRefresh(0);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (gitAutoRefreshTimerRef.current !== null) {
        window.clearTimeout(gitAutoRefreshTimerRef.current);
        gitAutoRefreshTimerRef.current = null;
      }
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => { });
      void stopGitWorktreeWatcher().catch(() => { });
    };
  }, []);

  useEffect(() => {
    if (!selectedRepo?.id) return;
    const repoId = selectedRepo.id.trim();
    if (!repoId) return;
    if (!hasLoadedSidebarRepoSessions(repoId)) return;
    expandProjectSessions(repoId);
  }, [selectedRepo?.id]);

  useEffect(() => {
    if (repos.length === 0) return;
    let cancelled = false;
    let timer: number | null = null;

    const schedule = (delay = AGENT_SIDEBAR_SESSION_POLL_MS) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void pollSidebarSessions();
      }, delay);
    };

    const pollSidebarSessions = async () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        schedule();
        return;
      }
      const expandedRepoIds = new Set(expandedProjectIds);
      const reposToRefresh = repos.filter((repo) => {
        const repoId = repo.id.trim();
        if (!repoId) return false;
        const loaded = hasLoadedSidebarRepoSessions(repoId);
        if (!loaded) return false;
        return expandedRepoIds.has(repoId) || selectedRepo?.id === repoId;
      });
      if (reposToRefresh.length === 0) {
        schedule();
        return;
      }
      const results = await Promise.allSettled(
        reposToRefresh.map((repo) => refreshSidebarRepoSessions(repo, { silent: true }))
      );
      if (cancelled) return;
      const rejected = results.find((result) => result.status === "rejected");
      if (rejected?.status === "rejected") {
        setError(String(rejected.reason));
      }
      schedule();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") schedule(0);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    schedule();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
  }, [
    repos,
    expandedProjectIds,
    selectedRepo?.id
  ]);

  useEffect(() => {
    if (!selectedCommit) return;
    void refreshCommitContext(selectedCommit);
  }, [selectedCommit]);

  useEffect(() => {
    if (!selectedCommit) return;
    // Find commit node by sha (supports new ID format commit:${branch}:${sha})
    const matched = topologyModel.nodes.find((node) => node.kind === "commit" && node.sha === selectedCommit);
    if (matched) setTopologySelectionId(matched.id);
  }, [selectedCommit, topologyModel]);

  useEffect(() => {
    if (topologyModel.nodes.length === 0) {
      setTopologySelectionId("");
      return;
    }
    if (topologySelectionId && topologyModel.nodeById[topologySelectionId]) {
      return;
    }
    setTopologySelectionId(topologyModel.primaryNodeId || topologyModel.nodes[0]?.id || "");
  }, [topologyModel, topologySelectionId]);

  useEffect(() => {
    setTopologyZoom(1);
  }, [gitPaneRepo?.id]);

  useEffect(() => {
    const viewport = topologyViewportRef.current;
    const node = topologyModel.nodeById[topologyModel.primaryNodeId];
    if (!viewport || !node) return;
    const nextLeft = Math.max(0, (node.x + node.width / 2) * topologyZoom - viewport.clientWidth / 2);
    const nextTop = Math.max(0, (node.y + node.height / 2) * topologyZoom - viewport.clientHeight / 2);
    viewport.scrollTo({ left: nextLeft, top: nextTop, behavior: "smooth" });
  }, [gitPaneRepo?.id, topologyModel.primaryNodeId]);

  useEffect(() => {
    const onMove = (evt: MouseEvent) => {
      const state = topologyDragStateRef.current;
      const viewport = topologyViewportRef.current;
      if (!state || !viewport) return;
      viewport.scrollLeft = state.left - (evt.clientX - state.x);
      viewport.scrollTop = state.top - (evt.clientY - state.y);
    };
    const stop = () => {
      topologyDragStateRef.current = null;
      topologyViewportRef.current?.classList.remove("is-dragging");
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", stop);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", stop);
    };
  }, []);

  // agentSessions 镜像同步：供 refresh 锚定排序（Step B）与 bootstrap 首选读取，避免闭包读到旧列表。
  useEffect(() => {
    agentSessionsRef.current = agentSessions;
  }, [agentSessions]);

  // React commit 归因探针：Profiler onRender 给出每次 commit 的 actualDuration，
  // 阈值 200ms 记录（render-phase 回调，禁 setState——ref 收集，500ms 定时 flush
  // 到 appendAgentDebugLog），用于定罪最贵的 commit 在渲染什么。
  const reactCommitBufferRef = useRef<string[]>([]);
  const reactCommitFlushAtRef = useRef(0);
  const onAppRootRender = (id: string, phase: "mount" | "update" | "nested-update", actualDuration: number) => {
    if (actualDuration < 200) return;
    const now = performance.now();
    reactCommitBufferRef.current.push(`react.commit ${id} ${phase} ${Math.round(actualDuration)}ms at=${Math.round(now)}`);
    if (reactCommitFlushAtRef.current) return;
    reactCommitFlushAtRef.current = now;
    window.setTimeout(() => {
      reactCommitFlushAtRef.current = 0;
      const batch = reactCommitBufferRef.current;
      reactCommitBufferRef.current = [];
      for (const line of batch) appendAgentDebugLog(line, true);
    }, 500);
  };
  // 右栏面板点名器：右栏五个重面板（child/browser/worktree/changes/terminal）
  // 各包 Profiler，单面板贵时直接看哪块贡献。editor/sideBar/panel 三分支切分
  // 探针已于定罪后撤除（2026-12-14，660ms 归因 GitChangesPanel 引用 churn）。
  const onBranchRender = (id: string, phase: "mount" | "update" | "nested-update", actualDuration: number) => {
    if (actualDuration < 150) return;
    reactCommitBufferRef.current.push(`react.branch ${id} ${phase} ${Math.round(actualDuration)}ms`);
  };

  useEffect(() => {
    activeAgentSessionIdRef.current = activeAgentSessionId;
  }, [activeAgentSessionId]);

  useEffect(() => {
    draftAgentSessionRef.current = draftAgentSession;
  }, [draftAgentSession]);

  // ── 多面板对账 ────────────────────────────────────────────────────────────
  // ref 同步：保证事件回调里读到的面板布局与渲染一致。
  useEffect(() => {
    agentPanelColumnsRef.current = agentPanelColumns;
  }, [agentPanelColumns]);

  // active → 面板：activeAgentSessionId 的一切变更入口（侧栏点击/新建/恢复/删除邻居/
  // 子会话/回滚）统一落到「聚焦面板」上，无需各调用点各自关心面板。
  useEffect(() => {
    const sid = activeAgentSessionId.trim();
    setAgentPanelColumns((prev) => {
      const base = prev.length > 0 ? prev : [[""]];
      const flat = flatAgentPanelColumns(base);
      const hit = flat.indexOf(sid);
      if (hit >= 0) {
        focusedAgentPanelIndexRef.current = hit;
        return base;
      }
      // 草稿面板（""）全局最多一个：再次进入草稿态时复用既有面板位。
      if (!sid) {
        const existingDraft = flat.indexOf("");
        if (existingDraft >= 0) {
          focusedAgentPanelIndexRef.current = existingDraft;
          return base;
        }
      }
      const idx = Math.min(Math.max(focusedAgentPanelIndexRef.current, 0), flat.length - 1);
      const slot = agentPanelSlotAtFlatIndex(base, idx);
      if (!slot) return base;
      return base.map((col, c) =>
        c === slot.col ? col.map((s, r) => (r === slot.row ? sid : s)) : col
      );
    });
  }, [activeAgentSessionId]);

  // 面板摘除只由显式删除入口（archive/remove）驱动，绝不按 agentSessions 内容反推：
  // agentSessions 是「编辑器工作集」+ 当前仓库刷新会整表替换（mapped），按内容过滤会把
  // 跨仓库/未加载/瞬空期的合法面板当已删除会话摘掉（多面板开不出来的根因）。

  // 多窗口关闭（默认）：把残留的多面板布局收敛到聚焦面板单面板。旧模式的侧栏点击
  // 走 selectAgentSession → 面板对账（替换聚焦面板内容）天然以单面板运行；这里只兜
  // 「开着多面板时关掉设置」的切换瞬间。开启时不干预。
  useEffect(() => {
    if (generalSettings.multiWindowEnabled) return;
    const flat = panelSessionsRefSynced();
    if (flat.length <= 1) return;
    const focus = flat[Math.min(Math.max(focusedAgentPanelIndexRef.current, 0), flat.length - 1)];
    commitAgentPanelColumns([[focus]], 0);
  }, [generalSettings.multiWindowEnabled]);

  // 多面板水合：面板里未驻留（catalog 直出、无消息）的会话拉取消息。聚焦/非聚焦面板
  // 统一走 agentLoadGate(fetch 锁由 loadAgentSessionMessages 内部 beginFetch/endFetch
  // 自治），effect 只负责触发与取消——曾经的手工登记/释放（agentPanelHydratingIdsRef
  // 双状态同步）是「cancelled 不释放 → 永久加载」bug 的温床（f0958272）。
  // 会话列表用 ref 读、不进 deps：load 落地会换 agentSessions 引用，进 deps = 自激循环。
  useEffect(() => {
    const active = activeAgentSessionId.trim();
    const targets = flatAgentPanelColumns(agentPanelColumns)
      .map((sid) => sid.trim())
      .filter((sid) => sid
        && sid !== active
        && !agentLoadGate.isFetching(sid))
      .map((sid) => ({ sid, session: agentSessionsRef.current.find((s) => s.id === sid) || null }))
      .filter((row) => row.session && !row.session.loaded && (row.session.messages?.length || 0) === 0);
    if (targets.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const target of targets) {
        if (cancelled) break;
        try {
          await loadAgentSessionMessages(target.sid, resolveSessionRepoPath(target.sid) || repoPath, { via: 'panel' });
        } catch (error) {
          appendAgentDebugLog(`panel.hydrate.error sid=${target.sid} ${String(error)}`);
        }
      }
    })();
    return () => {
      // 已开始的 load 各自 finally settle（gate 自治）；cancelled 只负责不再启动新 target。
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentPanelColumns, activeAgentSessionId, repoPath]);

  // 对齐 effect：后台数据通道。只派生 stale 提示信号，绝不替用户改写 active。
  // 首次选中交由 bootstrap 显式 selectAgentSession；列表瞬空时保留 active 不抖；
  // active 真失效（既不在列表也不在任何 sidebar）时置 stale 提示用户手动切换。
  useEffect(() => {
    if (draftAgentSession) { setAgentActiveSessionStale(false); return; }
    const active = activeAgentSessionId;
    if (!active) return;                                  // 首次选中已交 bootstrap 显式负责
    if (agentSessions.length === 0) { setAgentActiveSessionStale(false); return; } // 列表瞬空，保留 active
    const stillKnown = agentSessions.some((s) => s.id === active)
      || Object.values(sidebarAgentSessionsByRepo).some((repoSessions) => repoSessions.some((s) => s.id === active));
    setAgentActiveSessionStale(!stillKnown);
  }, [agentSessions, activeAgentSessionId, draftAgentSession, sidebarAgentSessionsByRepo]);

  useEffect(() => {
    const repoId = selectedRepo?.id?.trim();
    if (!repoId) return;

    if (agentBootstrapDoneForRepoRef.current && agentBootstrapDoneForRepoRef.current !== repoId) {
      resetAgentWorkspaceBootstrapState(repoId);
    }

    let cancelled = false;
    const timer = scheduleAfterInteraction(() => {
      if (cancelled) return;
      void bootstrapAgentWorkspace(repoId);
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      agentBootstrapTokenRef.current += 1;
    };
  }, [selectedRepo?.id, repos.length]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const repoId = selectedRepo?.id?.trim();
      if (!repoId) return;
      if (agentProviderCatalogLoadedRef.current && agentBootstrapDoneForRepoRef.current === repoId) return;
      void bootstrapAgentWorkspace(repoId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [selectedRepo?.id]);

  useEffect(() => {
    // 全局可见性，不依赖当前是否选中仓库；否则未开仓库时手机永远读不到桌面勾选状态。
    const availableModels = agentSyncModelRefs;
    const modelLabels: Record<string, string> = {};
    for (const full of availableModels) {
      const parsed = parseModelRef(full);
      if (!parsed) continue;
      modelLabels[full] = agentConfiguredModelNamesByProvider[parsed.provider]?.[parsed.model]
        || agentModelNamesByProvider[parsed.provider]?.[parsed.model]
        || parsed.model;
    }
    const enabledList = Array.from(agentEnabledModels);
    const payload = {
      repoId: "global",
      repoPath: repoPath || "",
      availableModels,
      modelLabels,
      // 尚未勾选时不要写空 enabledModels，避免 Host 把「未配置」当成「全关」。
      ...(enabledList.length > 0 ? { enabledModels: enabledList } : {}),
      hiddenModels: Array.from(agentHiddenModels),
      activeModel: activeAgentModel || agentConfig?.configuredModel || "",
      updatedAt: Date.now(),
    };
    // 仅经 Tauri invoke 写同进程可见性文件；手机 Composer 主路径走 /api/v1/mobile/models。
    // 不再双写 HTTP PUT（旧 CLI 外置 Host 时代遗留）。
    const timer = window.setTimeout(() => {
      void invoke("set_mobile_model_state_from_desktop", { state: payload }).catch(() => { });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    activeAgentModel,
    agentConfig?.configuredModel,
    agentConfiguredModelNamesByProvider,
    agentEnabledModels,
    agentHiddenModels,
    agentModelNamesByProvider,
    agentSyncModelRefs,
    repoPath,
  ]);

  // 手机端模型开关双向同步（pull 路径）：监听 main.rs 轮询线程 emit 的
  // mobile-model-state，内容与当前 enabled/hidden 不同时批量 apply。
  // 手机端 toggle → control server 合并写文件 → 桌面 30s 轮询 emit → 这里 apply
  // → 触发上面 push useEffect 重算 agentSyncModelRefs 回推手机（availableModels 更新）。
  // 内容比较天然防循环：apply 后内容一致，下次回声 emit 命中 refSetEquals 跳过 set。
  useEffect(() => {
    const unlistenPromise = listen<{
      enabledModels?: string[] | null;
      hiddenModels?: string[] | null;
      updatedAt?: number;
    }>("mobile-model-state-pulled", (event) => {
      const payload = event.payload;
      if (!payload) return;
      const enabled = new Set<string>(Array.isArray(payload.enabledModels) ? payload.enabledModels : []);
      const hidden = new Set<string>(Array.isArray(payload.hiddenModels) ? payload.hiddenModels : []);
      applyAgentModelVisibility(enabled, hidden);
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => { });
    };
  }, [applyAgentModelVisibility]);

  // 自动化完成/失败通知：尊重全局 notificationsAgent。
  // 失败时顺带点火一轮系统检查 agent（5 分钟节流）：任务失败的确定性推送
  // 已进首页消息流，这里让系统层 agent 再做一次全面核查并推结论。
  const lastFailureInspectRef = useRef(0);
  useEffect(() => {
    const unlistenPromise = listen<{ title?: string; body?: string }>(
      "giteam://automation-notify",
      (event) => {
        const title = String(event.payload?.title || "任务").trim() || "任务";
        const body = String(event.payload?.body || "").trim();
        if (`${title} ${body}`.includes("失败")) {
          const nowMs = Date.now();
          if (nowMs - lastFailureInspectRef.current > 5 * 60_000) {
            lastFailureInspectRef.current = nowMs;
            void runSystemInspect().catch(() => {});
          }
        }
        if (!generalSettings.notificationsAgent) return;
        void showSettingsNotification(title, body);
      }
    );
    return () => {
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [generalSettings.notificationsAgent]);

  // 手机经云端/HTTP 发 prompt 时，桌面自己的 subscribeEvents 不会挂上该 runId。
  // 全局 hook：流式事件直接写 UI；终态再拉权威快照对账。
  const applyRemoteAgentSessionSnapshotRef = useRef(applyRemoteAgentSessionSnapshot);
  applyRemoteAgentSessionSnapshotRef.current = applyRemoteAgentSessionSnapshot;
  const applyRemoteAgentLiveEventRef = useRef(applyRemoteAgentLiveEvent);
  applyRemoteAgentLiveEventRef.current = applyRemoteAgentLiveEvent;

  useEffect(() => {
    let cancelled = false;
    let terminalTimer: number | undefined;
    let bootstrapTimer: number | undefined;
    const pendingBySid = new Map<string, string>();
    const bootstrappedRuns = new Set<string>();

    const flush = (sid: string, reason: string, repoPathHint?: string) => {
      if (cancelled || !sid) return;
      const localRun = String(agentRunIdBySessionRef.current[sid] || "").trim();
      // 桌面自己发起的 prompt 由本地 finalize 负责，避免双写打架。
      if (localRun) return;
      // 暂停收口窗口：乐观 user 未 remap 前不要远程灌泡，否则同文双气泡。
      if ((agentPendingLocalUserIdsBySessionRef.current[sid] || []).length > 0) return;
      void applyRemoteAgentSessionSnapshotRef.current(sid, {
        repoPath: repoPathHint,
        reason
      });
    };

    const unlistenPromise = listen<{
      sessionId?: string;
      runId?: string;
      repoPath?: string;
      event?: {
        type?: string;
        messageId?: string;
        index?: number;
        delta?: string;
        partial?: string;
        message?: AgentMessage;
        toolCallId?: string;
        toolName?: string;
        input?: unknown;
        output?: unknown;
        isError?: boolean;
        status?: string;
        error?: string | null;
      };
    }>("giteam://agent-event", (event) => {
      const payload = event.payload;
      const sid = String(payload?.sessionId || "").trim();
      if (!sid) return;
      const runId = String(payload?.runId || "").trim();
      const localRun = String(agentRunIdBySessionRef.current[sid] || "").trim();
      // 本机 prompt 订阅是唯一事实来源。只要本地挂着 run，就不要再走远程灌泡路径
      // （双写会叠出同文气泡）。
      if (localRun) return;
      if ((agentPendingLocalUserIdsBySessionRef.current[sid] || []).length > 0) return;
      // 插队意图未落地前仍属本机收口窗口：abort 第二终态不得再走远程清队列。
      if (peekSendNowIntent(sid)) return;

      const type = String(payload?.event?.type || "");
      const repoPathHint = String(payload?.repoPath || "").trim();
      if (type === "interaction.requested" || type === "interaction.resolved") {
        void syncAgentInteractions(sid).catch(() => {});
      }

      const terminal = type === "run.completed" || type === "run.failed";

      // 远程流式：正在看该会话时直接灌 delta（不依赖落盘轮询）。
      if (sid === activeAgentSessionIdRef.current) {
        applyRemoteAgentLiveEventRef.current(payload);
        // 首包拉一次权威快照，确保用户消息/会话已进列表。
        const bootKey = `${sid}:${runId || "norun"}`;
        if (
          !bootstrappedRuns.has(bootKey) &&
          (type === "message.started" ||
            type === "message.delta" ||
            type === "session.status" ||
            type === "message.completed" ||
            type === "tool.started" ||
            type === "toolCall.started")
        ) {
          bootstrappedRuns.add(bootKey);
          pendingBySid.set(sid, repoPathHint);
          if (bootstrapTimer) window.clearTimeout(bootstrapTimer);
          bootstrapTimer = window.setTimeout(() => {
            bootstrapTimer = undefined;
            const hint = pendingBySid.get(sid) || repoPathHint;
            flush(sid, "remote-bootstrap", hint);
          }, 80);
        }
      } else if (
        type === "message.started" ||
        type === "message.delta" ||
        type === "message.completed" ||
        type === "session.status" ||
        type === "tool.started" ||
        type === "toolCall.started" ||
        type === "tool.progress" ||
        type === "tool.completed" ||
        type === "run.completed" ||
        type === "run.failed"
      ) {
        // 未打开该会话时也灌 live（含工具与终态 busy），切回时能看到过程；终态再 snapshot。
        applyRemoteAgentLiveEventRef.current(payload);
      }

      if (terminal) {
        pendingBySid.set(sid, repoPathHint);
        if (terminalTimer) window.clearTimeout(terminalTimer);
        terminalTimer = window.setTimeout(() => {
          const entries = [...pendingBySid.entries()];
          pendingBySid.clear();
          for (const [pendingSid, hint] of entries) {
            flush(pendingSid, type || "terminal", hint);
          }
        }, 200);
      }
    });
    return () => {
      cancelled = true;
      if (terminalTimer) window.clearTimeout(terminalTimer);
      if (bootstrapTimer) window.clearTimeout(bootstrapTimer);
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!(showMobileControlDialog || settingsMobileVisible || showMobilePairQr)) return;
    // Load settings after the dialog paints to avoid blocking navigation.
    window.setTimeout(() => {
      void loadControlServerSettings();
    }, 0);
  }, [showMobileControlDialog, settingsMobileVisible, showMobilePairQr]);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const rows = await listCloudMobileClients();
        if (!cancelled) setMobileClientConnected(Array.isArray(rows) && rows.length > 0);
      } catch {
        if (!cancelled) setMobileClientConnected(false);
      }
    };
    void tick();
    // macOS/桌面常驻指示灯保持原节奏；Windows/WebView2 降为 30s，仅对话框打开时 5s。
    const dialogOpen = showMobileControlDialog || settingsMobileVisible || showMobilePairQr;
    const intervalMs = isWindowsDesktop() && !dialogOpen ? 30000 : 5000;
    const timer = window.setInterval(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [showMobileControlDialog, settingsMobileVisible, showMobilePairQr, mobileClientsRefreshTick]);

  useEffect(() => {
    if (!(showMobileControlDialog || settingsMobileVisible || showMobilePairQr)) return;
    if (!controlSettingsLoaded || !controlServerSettings.enabled) return;

    const token = ++controlMobilePollTokenRef.current;
    void invoke("giteam_cli_start_mobile_service_background").catch(() => {
      // ignore
    });

    const poll = async (attempt: number) => {
      if (controlMobilePollTokenRef.current !== token) return;
      try {
        const st = await invoke<GiteamMobileServiceStatus>("giteam_cli_get_mobile_service_status");
        if (controlMobilePollTokenRef.current !== token) return;
        if (!st?.running) {
          window.setTimeout(() => void poll(attempt + 1), Math.min(800, 200 + attempt * 50));
          return;
        }
      } catch {
        window.setTimeout(() => void poll(attempt + 1), Math.min(800, 200 + attempt * 50));
        return;
      }

      await Promise.all([loadControlPairCode(), loadControlAccessInfo()]);
    };

    void poll(0);
    return () => {
      if (controlMobilePollTokenRef.current === token) controlMobilePollTokenRef.current++;
    };
  }, [
    showMobileControlDialog,
    settingsMobileVisible,
    showMobilePairQr,
    controlSettingsLoaded,
    controlServerSettings.enabled
  ]);

  useEffect(() => {
    if (!settingsMobileVisible) return;
    if (controlServerSettingsBusy || !controlSettingsLoaded || !controlSettingsDirty) return;
    const timer = window.setTimeout(() => {
      void saveControlServerSettingsIfNeeded();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    settingsMobileVisible,
    controlServerSettingsBusy,
    controlSettingsLoaded,
    controlSettingsDirty,
    controlServerSettings.enabled,
    controlServerSettings.authMode,
    controlServerSettings.port,
    controlServerSettings.publicBaseUrl,
    controlServerSettings.pairCodeTtlMode
  ]);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      try {
        const st = await invoke<GiteamMobileServiceStatus>("giteam_cli_get_mobile_service_status");
        if (stopped) return;
        // 1.5s 轮询空转防线：状态字段全等保留 prev 引用，macOS 静默期不再每 1.5s 全量重渲染。
        setMobileServiceStatus((prev) =>
          prev &&
          prev.cliInstalled === st.cliInstalled &&
          prev.enabled === st.enabled &&
          prev.port === st.port &&
          prev.listeningPort === st.listeningPort &&
          prev.running === st.running &&
          prev.portRemapped === st.portRemapped
            ? prev
            : st
        );
        setMobileServiceStatusError("");
      } catch (e) {
        if (stopped) return;
        setMobileServiceStatusError(String(e || "status error"));
      }
    };
    void poll();
    // macOS 保持原 1.5s（面板端口显示要跟手）；Windows/WebView2 降为 6s。
    const intervalMs = isWindowsDesktop() ? 6000 : 1500;
    const t = window.setInterval(() => void poll(), intervalMs);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!overlayBusy) return;
    const t = window.setTimeout(() => {
      setOverlayBusy(false);
      setBusy(false);
      setMessage("操作超时（已自动解除加载遮罩）");
    }, 15000);
    return () => window.clearTimeout(t);
  }, [overlayBusy]);

  useEffect(() => {
    if (!activeAgentModel) return;
    rememberAgentSavedModel(activeAgentModel);
  }, [activeAgentModel]);

  useEffect(() => {
    if (rightPaneTab !== "terminal") return;
    if (!selectedRepo?.path) {
      setTerminalTabs((prev) => prev.map((tab) => ({ ...tab, output: "", seq: 0, alive: false })));
      terminalSeqRef.current = Object.fromEntries(Object.keys(terminalSeqRef.current).map((id) => [id, 0]));
      return;
    }
    if (!activeTerminalTab) return;
    let stopped = false;
    const repo = selectedRepo.path;
    const tabId = activeTerminalTab.id;
    const boot = async () => {
      try {
        const snapshot = await startRepoTerminalSession(repo, tabId);
        if (stopped) return;
        terminalSeqRef.current[tabId] = snapshot.seq;
        updateTerminalTabById(tabId, {
          seq: snapshot.seq,
          alive: snapshot.alive,
          cwd: snapshot.cwd || repo,
          output: snapshot.output || ""
        });
      } catch (e) {
        if (stopped) return;
        updateTerminalTabById(tabId, { alive: false });
        setError(String(e));
      }
    };
    const poll = async () => {
      try {
        const afterSeq = terminalSeqRef.current[tabId] ?? 0;
        const snapshot = await readRepoTerminalOutput(repo, afterSeq, tabId);
        if (stopped) return;
        terminalSeqRef.current[tabId] = snapshot.seq;
        if (snapshot.output) {
          updateTerminalTabById(tabId, (prev) => ({
            ...prev,
            seq: snapshot.seq,
            alive: snapshot.alive,
            cwd: snapshot.cwd || prev.cwd,
            output: `${prev.output}${snapshot.output}`
          }));
        } else {
          updateTerminalTabById(tabId, { seq: snapshot.seq, alive: snapshot.alive, cwd: snapshot.cwd || repo });
        }
      } catch {
        if (stopped) return;
        updateTerminalTabById(tabId, { alive: false });
      }
    };
    void boot();
    const t = window.setInterval(() => void poll(), 320);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [selectedRepo?.id, activeTerminalTabId, rightPaneTab]);

  useEffect(() => {
    writeTerminalTabSnapshot(activeTerminalTabId, terminalTabCounterRef.current, terminalTabs);
  }, [terminalTabs, activeTerminalTabId]);

  useEffect(() => {
    terminalRepoResetReadyRef.current = true;
  }, [selectedRepo?.id]);

  useLayoutEffect(() => {
    resizeAgentInput();
  }, [agentPromptInput, agentImageAttachments.length]);

  useEffect(() => {
    const sid = activeAgentSessionId;
    // agentSessions 绝不能进 deps：loadAgentSessionMessages 的落地（哪怕只是入口
    // 预检查的 loaded:true）都会换 agentSessions 引用，dep 回路 = effect 重跑 →
    // 再 load → 再换引用 → 自激循环（Maximum update depth exceeded，2026-12-11 实证）。
    // 改读同步镜像：会话对象在切换时刻是否存在以 ref 为准。
    const session = agentSessionsRef.current.find((s) => s.id === sid);
    if (session && !session.loaded && selectedRepo) {
      void loadAgentSessionMessages(sid).catch((e) => setError(String(e)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAgentSessionId, selectedRepo?.id]);

  useEffect(() => {
    if (!selectedRepo || !repoPath || !activeAgentSessionId) return;
    const sessionId = activeAgentSessionId.trim();
    if (!sessionId) return;
    const seq = agentPassiveSyncSeqRef.current + 1;
    agentPassiveSyncSeqRef.current = seq;
    let stopped = false;
    let refreshTimer: number | null = null;
    const refresh = async (withListSync: boolean) => {
      if (stopped || agentPassiveSyncSeqRef.current !== seq) return;
      // 本机正在跑的 prompt：事件流是事实来源。此时拉 history 会把服务端 user id
      // 与乐观 `user-`/`assistant-` 并排合并，叠出重复气泡。
      if (String(agentRunIdBySessionRef.current[sessionId] || "").trim()) {
        return;
      }
      // 暂停后 runId 已清、但 pending 乐观 user 尚未 remap 时同样跳过。
      if ((agentPendingLocalUserIdsBySessionRef.current[sessionId] || []).length > 0) {
        return;
      }
      try {
        agentMessageCache.invalidate(repoPath, sessionId);
        // 不 force：effect 重建（每次聚焦切换）都会跑 600ms 首拉，force 会穿透短路
        // 把「每次切会话」变成一轮完整全页 IPC（2026-12-14 实测回退）。消息事实来源
        // 是 giteam://agent-event 事件流（含手机端发起），此处短路即是零成本确认。
        await loadAgentSessionMessages(sessionId, repoPath);
        // 列表整表对账只随低频兜底跑，不随聚焦切换跑（2026-12-14 开源对照定罪：
        // TanStack Query 切换缓存 query 只检查该 query，绝不失效整个缓存；DSH 切换
        // 零列表对账——此前每次切会话都发一轮 session.list IPC + 整表合并 = 多余
        // 动作）。列表新鲜度由 30s 兜底 + 事件流驱动 + 点击入口自身的 list 刷新覆盖。
        if (withListSync && !stopped && selectedRepo) {
          await refreshAgentSessions(getRepoSessionFetchLimit(selectedRepo.id));
        }
      } catch (error) {
        if (!stopped) appendAgentDebugLog("session.passiveSync.warn " + String(error));
      }
    };
    refreshTimer = window.setTimeout(() => {
      refreshTimer = null;
      void refresh(false);
    }, activeAgentSessionBusy ? 1200 : 600);
    // 空闲低频兜底：busy/idle 状态已由 giteam://agent-event 事件实时驱动（含手机端
    // 发起的会话），列表轮询只为标题/排序兜底；间隔从 5s 放宽到 30s 降低空闲 IPC。
    const interval = window.setInterval(() => void refresh(true), activeAgentSessionBusy ? 1500 : 30000);
    return () => {
      stopped = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      window.clearInterval(interval);
    };
  }, [repoPath, activeAgentSessionId, activeAgentSessionBusy, selectedRepo?.id]);

  const agentRenderedMessages = useMemo(
    () => filterAgentRenderedMessages(agentMessages, {
      streamingId: activeAgentStreamingAssistantId,
      running: activeAgentSessionBusy,
      serverMessageIdByLocalId: agentServerMessageIdByLocalId,
      livePartsByServerMessageId: agentLivePartsByServerMessageId,
      detailsByMessageId: agentDetailsByMessageId,
      detailsLoadingByMessageId: agentDetailsLoadingByMessageId
    }),
    [
      agentMessages,
      activeAgentStreamingAssistantId,
      activeAgentSessionBusy,
      agentDetailsByMessageId,
      agentDetailsLoadingByMessageId,
      agentLivePartsByServerMessageId,
      agentServerMessageIdByLocalId
    ]
  );

  const agentActiveTodos = useMemo(() => {
    const visible = agentMessages;
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      const msg = visible[i];
      if (msg.role !== "assistant") continue;
      const serverMid = (agentServerMessageIdByLocalId[msg.id] || "").trim();
      const detail = agentDetailsByMessageId[msg.id] || null;
      const fetchedParts = Array.isArray(detail?.parts) ? (detail.parts as AgentDetailedPart[]) : [];
      const liveParts = serverMid ? (agentLivePartsByServerMessageId[serverMid] || []) : [];
      const detailParts = liveParts.length > 0 ? liveParts : fetchedParts;
      for (let j = detailParts.length - 1; j >= 0; j -= 1) {
        const todos = readAgentTodosFromPart(detailParts[j]);
        if (todos.length > 0) return todos;
      }
    }
    return [] as AgentTodoItem[];
  }, [agentMessages, agentServerMessageIdByLocalId, agentDetailsByMessageId, agentLivePartsByServerMessageId]);
  // onboarding 收尾判定镜像：finalize 在事件闭包内，只能安全读 ref。
  onboardingTodosRef.current = agentActiveTodos;
  // 访谈→准备段的视图切换信号：todo 是权威信号，但 agent 收敛后、写 todo 前可能
  // 先做只读勘察（看现状/查环境），若只按「无 todo = 访谈」渲染，会把准备开始的
  // 宣言当成问题继续用大字模式展示。访谈期协议禁止调用工具，所以首个工具调用
  // 即视为准备段已开始（question 闸口只会出现在准备段，不受影响）。
  const onboardingPreparationStarted = useMemo(() => {
    if (agentActiveTodos.length > 0) return true;
    for (let i = agentMessages.length - 1; i >= 0; i -= 1) {
      const msg = agentMessages[i];
      if (msg.role !== "assistant") continue;
      const serverMid = (agentServerMessageIdByLocalId[msg.id] || "").trim();
      const detail = agentDetailsByMessageId[msg.id] || null;
      const fetchedParts = Array.isArray(detail?.parts) ? (detail.parts as AgentDetailedPart[]) : [];
      const liveParts = serverMid ? (agentLivePartsByServerMessageId[serverMid] || []) : [];
      const parts = liveParts.length > 0 ? liveParts : fetchedParts;
      for (const part of parts) {
        if (String((part as { type?: string })?.type || "") === "toolCall") return true;
      }
    }
    return false;
  }, [agentMessages, agentServerMessageIdByLocalId, agentDetailsByMessageId, agentLivePartsByServerMessageId, agentActiveTodos]);

  const agentActiveQuestions = useMemo(
    () => deriveAgentQuestionRequests(
      activeAgentSessionId.trim(),
      agentInteractions,
      agentDismissedQuestionsBySession[activeAgentSessionId] || []
    ),
    [agentInteractions, activeAgentSessionId, agentDismissedQuestionsBySession]
  );

  const agentStaleQuestions = useMemo(
    () => (agentActiveQuestions.length > 0
      ? [] as QuestionRequest[]
      : deriveAgentStaleQuestionRequests(
        activeAgentSessionId,
        agentMessages,
        agentServerMessageIdByLocalId,
        agentDetailsByMessageId,
        agentLivePartsByServerMessageId,
        agentDismissedQuestionsBySession[activeAgentSessionId] || []
      )),
    [agentActiveQuestions.length, agentMessages, agentServerMessageIdByLocalId, agentDetailsByMessageId, agentLivePartsByServerMessageId, activeAgentSessionId, agentDismissedQuestionsBySession]
  );

  const agentSideRailTodos = agentViewportTodos.length > 0 ? agentViewportTodos : agentActiveTodos;
  const agentSideRailTodoProgress = useMemo(() => {
    const total = agentSideRailTodos.length;
    const done = agentSideRailTodos.filter((todo) => todo.status === "completed").length;
    const active =
      agentSideRailTodos.find((todo) => todo.status === "in_progress") ||
      agentSideRailTodos.find((todo) => todo.status === "pending") ||
      agentSideRailTodos[agentSideRailTodos.length - 1] ||
      null;
    return { total, done, active };
  }, [agentSideRailTodos]);

  // ── onboarding 首页视图派生 ──
  // 模型配置阶段：未配置模型时首页渲染内嵌模型面板（复用设置页组件）。
  const onboardingModelSetupActive = onboardingPhase === "model_setup";
  // 当前 active 会话就是认识会话时，首页渲染访谈视图而非看板。
  const onboardingSessionActive = Boolean(
    onboardingPhase !== "done"
    && onboardingSessionId.trim()
  );
  // 访谈段问题：首个问题固定为「我该怎么称呼你？」（UI 直接展示，不等 agent 生成、
  // 也不需要模型已配置）；agent 回复后切到最后一条 assistant 文本（agent 接管提问）。
  const onboardingQuestion = useMemo(() => {
    if (!onboardingSessionActive) return "";
    for (let i = agentMessages.length - 1; i >= 0; i -= 1) {
      const msg = agentMessages[i];
      if (msg.role !== "assistant") continue;
      if (msg.error) continue;
      const text = String(msg.content || "").trim();
      if (text) return text;
    }
    return ONBOARDING_FIRST_QUESTION;
  }, [onboardingSessionActive, agentMessages]);
  const onboardingTodoProgress = agentSideRailTodoProgress;
  // done 后首页的两态：折叠态 = 「初次相识」纸张卡；展开态 = 认识内容纸（对话空间）。
  const profileStripVisible = onboardingPhase === "done" && !profileStripCollapsed;
  const firstMeetExpanded = onboardingPhase === "done" && firstMeetOpen;

  function setAgentViewportTodosFromDom(nextTodos: AgentTodoItem[]) {
    const signature = nextTodos.map((todo) => `${todo.id}:${todo.status}:${todo.content}`).join("|");
    if (signature === agentViewportTodosSigRef.current) return;
    agentViewportTodosSigRef.current = signature;
    setAgentViewportTodos(nextTodos);
  }

  function updateAgentViewportTodos() {
    const el = agentThreadRef.current;
    if (!el) return;
    const nodes = Array.from(el.querySelectorAll<HTMLElement>("[data-agent-todos]"));
    if (nodes.length === 0) {
      setAgentViewportTodosFromDom([]);
      return;
    }
    const viewportRect = el.getBoundingClientRect();
    const anchorY = viewportRect.top + Math.min(180, Math.max(96, el.clientHeight * 0.22));
    let bestScore = Number.POSITIVE_INFINITY;
    let bestTodos: AgentTodoItem[] = [];

    nodes.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.bottom < viewportRect.top + 24 || rect.top > viewportRect.bottom - 80) return;
      const raw = node.dataset.agentTodos || "";
      if (!raw) return;
      let todos: AgentTodoItem[] = [];
      try {
        todos = JSON.parse(decodeURIComponent(raw)) as AgentTodoItem[];
      } catch {
        todos = [];
      }
      if (todos.length === 0) return;
      const score = Math.abs(rect.top - anchorY);
      if (score < bestScore) {
        bestScore = score;
        bestTodos = todos;
      }
    });

    setAgentViewportTodosFromDom(bestTodos);
  }

  useEffect(() => {
    // 会话切换：清空旧 session 的交互卡片，questionLoading 重置（派生按 sessionId 过滤，新交互由 sync 拉取）。
    setAgentQuestionLoading(true);
    setAgentViewportTodosFromDom([]);
  }, [activeAgentSessionId]);

  useEffect(() => {
    // PR6：事件实时驱动，轮询仅作会话切换/重连的兜底对账（不再依赖 opencode 运行时检测）。
    if (!activeAgentSessionId || !selectedRepo) return;
    void syncAgentInteractions(activeAgentSessionId);
    if (!activeAgentSessionBusy) return;
    const timer = window.setInterval(() => {
      void syncAgentInteractions(activeAgentSessionId);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [activeAgentSessionId, activeAgentSessionBusy, selectedRepo?.id]);

  useEffect(() => {
    const dirPaths = collectWorktreeDirPaths(worktreeTree);
    setExpandedWorktreeDirs((prev) => {
      if (dirPaths.length === 0) return [];
      const next = new Set(prev.filter((path) => dirPaths.includes(path)));
      dirPaths.forEach((path) => {
        if (!prev.includes(path)) next.add(path);
      });
      return Array.from(next);
    });
  }, [worktreeTree]);

  useEffect(() => {
    // 多面板：逐面板补齐 assistant 详情 parts（无 detail 的历史 assistant 会被可见性
    // 过滤掉，背景面板若不补齐会近乎空白）。草稿面板（""）跳过。
    const panelIds = flatAgentPanelColumns(agentPanelColumns).map((sid) => sid.trim()).filter(Boolean);
    if (panelIds.length === 0) return;
    const missingBySid: Array<{ sid: string; ids: string[] }> = [];
    for (const sid of panelIds) {
      const session = agentSessions.find((s) => s.id === sid);
      if (!session) continue;
      const missing = session.messages
        .filter((msg) => msg.role === "assistant")
        .filter((msg) => agentDetailsByMessageId[msg.id] === undefined && !agentDetailsLoadingByMessageId[msg.id])
        .slice(-8);
      if (missing.length > 0) missingBySid.push({ sid, ids: missing.map((msg) => msg.id) });
    }
    if (missingBySid.length === 0) return;
    const flatIds = missingBySid.flatMap((group) => group.ids);
    setAgentDetailsLoadingByMessageId((prev) => {
      const next = { ...prev };
      for (const id of flatIds) next[id] = true;
      return next;
    });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const group of missingBySid) {
          if (cancelled) return;
          try {
            const page = await fetchAgentDetailedMessagePage(group.sid, "", AGENT_INITIAL_MESSAGE_FETCH_LIMIT);
            if (cancelled) return;
            setAgentDetailsByMessageId((prev) => {
              const next = { ...prev };
              for (const id of group.ids) {
                const serverId = (agentServerMessageIdByLocalId[id] || "").trim() || id;
                next[id] = page.detailsById[serverId] || null;
              }
              return next;
            });
          } catch (error) {
            appendAgentDebugLog(`session.details.prefetch.error sid=${group.sid} ${String(error)}`);
          }
        }
      })().finally(() => {
        if (cancelled) return;
        setAgentDetailsLoadingByMessageId((prev) => {
          const next = { ...prev };
          for (const id of flatIds) next[id] = false;
          return next;
        });
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [agentPanelColumns, agentSessions, agentDetailsByMessageId, agentDetailsLoadingByMessageId]);

  const agentHasHiddenHistory = Boolean(activeAgentSession?.hasMore);

  // virtuoso 通过 atBottomStateChange 驱动跟随/暂停：贴底时跟随流式，离开底部则暂停并显示"跳到最新"。
  // 多面板：回调带会话 id，键控镜像恒写；聚焦面板再同步旧单例（onboarding 面复用）。
  const handleAgentAtBottomChange = useCallback((atBottom: boolean, sessionIdArg?: string) => {
    const sid = (sessionIdArg ?? activeAgentSessionId).trim();
    const isFocused = !sessionIdArg || sid === activeAgentSessionId.trim();
    // 空会话/草稿态没有可滚动内容，忽略 virtuoso 卸载时的 atBottom=false，避免把旧会话的「拉到最新」带过来
    if (agentShowEmptyState || draftAgentSession || !sid) {
      if (!locateInFlightRef.current) {
        // 滚动热路径每帧都会进来：值等时必须返回 prev（引用稳定），否则 map spread 产生
        // 新引用 → React 无法 bail out → 每帧重渲染整棵 App（多面板 = 数倍子树）。
        setAgentAutoFollowLatestBySession((prev) => (prev[sid] === true ? prev : { ...prev, [sid]: true }));
        setAgentShowJumpLatestBySession((prev) => (prev[sid] === false ? prev : { ...prev, [sid]: false }));
        if (isFocused) {
          setAgentAutoFollowLatest(true);
          setAgentShowJumpLatest(false);
        }
      }
      return;
    }
    // 搜索定位中：忽略 atBottom 抖动，禁止重新打开追底。
    if (locateInFlightRef.current && isFocused) {
      setAgentAutoFollowLatest(false);
      setAgentShowJumpLatest(true);
      return;
    }
    // 同上：值等返回 prev，滚动中 atBottom 不变时零重渲染（官方 rAF 滚动每帧触发 scroll 事件）。
    setAgentAutoFollowLatestBySession((prev) => (prev[sid] === atBottom ? prev : { ...prev, [sid]: atBottom }));
    setAgentShowJumpLatestBySession((prev) => (prev[sid] === !atBottom ? prev : { ...prev, [sid]: !atBottom }));
    if (isFocused) {
      setAgentAutoFollowLatest(atBottom);
      setAgentShowJumpLatest(!atBottom);
    }
  }, [activeAgentSessionId, agentShowEmptyState, draftAgentSession]);

  // 会话切换（含切到草稿空会话）：清掉「拉到最新」；有真实会话时再滚到底。
  // pending/locate 故意不进 deps：定位结束清空 pending 时不得再滚 LAST。
  useEffect(() => {
    agentLoadingOlderRef.current.clear();
    if (!activeAgentSessionId || draftAgentSession) {
      if (!locateInFlightRef.current) {
        setAgentAutoFollowLatest(true);
        setAgentShowJumpLatest(false);
      }
      return;
    }
    // 搜索定位（含跨会话加载中）：保持不追底，绝不 scrollToIndex(LAST)。
    if (locateInFlightRef.current || pendingScrollTarget || pendingScrollMessageId.trim() || locateScrollMessageId) {
      setAgentAutoFollowLatest(false);
      setAgentShowJumpLatest(true);
      return;
    }
    setAgentAutoFollowLatest(true);
    setAgentShowJumpLatest(false);
    // 多面板纯聚焦切换（目标会话已开在某面板）不 bump 钉底：面板在原地保有滚动位置，
    // 强制拉底很突兀；换入新会话（sid 尚不在面板布局）仍拉底看最新。单面板切会话时
    // 新 sid 必不在旧布局里，行为不变。同步读 ref：对账 effect 本轮才发起 setState、
    // ref 下一轮才刷新，此刻读到的是变化前快照，恰好区分两种意图。
    const isPanelSwitch =
      activeAgentSessionId.trim() !== "" && panelSessionsRefSynced().includes(activeAgentSessionId.trim());
    const frame = window.requestAnimationFrame(() => {
      if (locateInFlightRef.current) return;
      if (isPanelSwitch) return;
      // 贴底由 AgentMessageStream stickReset / 就绪 wake 负责；这里只保证切会话意图。
      bumpAgentStickResetSignal(activeAgentSessionId);
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAgentSessionId, draftAgentSession]);

  function loadOlderAgentHistory(sessionIdArg?: string) {
    const session = sessionIdArg
      ? agentSessions.find((s) => s.id === sessionIdArg) || null
      : activeAgentSession;
    if (!session?.hasMore) return;
    // 多面板：按会话在途去重，两个面板各自上滑加载互不阻塞。
    if (agentLoadingOlderRef.current.has(session.id)) return;
    agentLoadingOlderRef.current.add(session.id);
    void loadMoreAgentSessionMessages(session.id);
  }

  function jumpAgentToLatest(sessionIdArg?: string) {
    const sid = (sessionIdArg ?? activeAgentSessionId).trim();
    const isFocused = !sessionIdArg || sid === activeAgentSessionId.trim();
    if (isFocused) locateInFlightRef.current = false;
    setAgentAutoFollowLatestBySession((prev) => ({ ...prev, [sid]: true }));
    setAgentShowJumpLatestBySession((prev) => ({ ...prev, [sid]: false }));
    bumpAgentStickResetSignal(sid);
    if (isFocused) {
      setAgentAutoFollowLatest(true);
      setAgentShowJumpLatest(false);
    }
  }

  useEffect(() => {
    requestAnimationFrame(updateAgentViewportTodos);
  }, [agentRenderedMessages.length, agentDetailsByMessageId, agentLivePartsByServerMessageId, activeAgentSessionId]);

  useEffect(() => {
    if (!repoContextMenu && !sessionContextMenu && !composerContextMenu && !commitContextMenu && !topologyContextMenu) return;
    const dismiss = () => {
      setRepoContextMenu(null);
      setSessionContextMenu(null);
      setComposerContextMenu(null);
      setCommitContextMenu(null);
      setTopologyContextMenu(null);
    };
    window.addEventListener("click", dismiss);
    return () => {
      window.removeEventListener("click", dismiss);
    };
  }, [repoContextMenu, sessionContextMenu, composerContextMenu, commitContextMenu, topologyContextMenu]);

  useEffect(() => {
    if (!agentPreviewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAgentPreviewImage(null);
        return;
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      setAgentPreviewImage((prev) => {
        if (!prev || prev.images.length <= 1) return prev;
        const delta = e.key === "ArrowRight" ? 1 : -1;
        return { ...prev, index: (prev.index + delta + prev.images.length) % prev.images.length };
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [agentPreviewImage]);

  useEffect(() => {
    if (!showTopologyCreateDialog) return;
    const sourceId = topologyCreateSourceNodeId || topologySelectionId || topologyModel.primaryNodeId;
    if (!sourceId) return;
    setTopologyCreateSourceNodeId(sourceId);
  }, [showTopologyCreateDialog, topologyCreateSourceNodeId, topologySelectionId, topologyModel.primaryNodeId]);

  useEffect(() => {
    const onNativeContextMenu = (evt: MouseEvent) => {
      const target = evt.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest(".wb-repo-ico[data-repo-id]") as HTMLElement | null;
      if (!btn) return;
      const repoId = btn.dataset.repoId;
      if (!repoId) return;
      const repo = repos.find((r) => r.id === repoId);
      if (!repo) return;

      evt.preventDefault();
      evt.stopPropagation();
      openRepoContextMenu(evt.clientX, evt.clientY, repo);
    };

    window.addEventListener("contextmenu", onNativeContextMenu, { capture: true });
    return () => window.removeEventListener("contextmenu", onNativeContextMenu, { capture: true });
  }, [repos]);

  const runtimeDepsMissing = !runtimeStatus.git.installed || !runtimeStatus.entire.installed;
  const runtimeInstallActive = Boolean(installingDep || runtimeJobId);
  // 仅用户从设置主动打开时显示；不再因缺依赖在启动时全屏拦截。
  const runtimeSetupVisible = showEnvSetup && (runtimeStartupChecking || runtimeDepsMissing || runtimeInstallActive);

  const refreshRemoteRepoGitNexusStatus = useCallback(async (repoId: string, refOrCommit: string) => {
    const statusKey = remoteRepoGraphStatusKey(repoId, refOrCommit);
    try {
      const graph = await getRemoteWorkspaceGraph(repoId, null, "repo_head", false, refOrCommit);
      setRemoteRepoGitNexusStatuses((current) => ({
        ...current,
        [statusKey]: mapGraphStatusToRemoteRepoGitNexusStatus(graph.status),
      }));
    } catch {
      setRemoteRepoGitNexusStatuses((current) => ({ ...current, [statusKey]: "unavailable" }));
    }
  }, []);

  const refreshRemoteRepoFileTreeStatus = useCallback(async (repoId: string) => {
    try {
      await listRemoteRepoFiles(repoId, ".");
      setRemoteRepoFileTreeStatuses((current) => ({ ...current, [repoId]: "ready" }));
    } catch {
      setRemoteRepoFileTreeStatuses((current) => ({ ...current, [repoId]: "unavailable" }));
    }
  }, []);

  const refreshRemoteRepoServerState = useCallback(async (repoId: string, canReadFiles: boolean) => {
    const [workspacesResult, activitiesResult] = await Promise.allSettled([
      listRemoteRepoWorkspaces(repoId),
      listRemoteRepoActivities(repoId),
    ]);
    if (workspacesResult.status === "fulfilled") {
      setRemoteRepoWorkspaces((current) => ({ ...current, [repoId]: workspacesResult.value }));
    }
    if (activitiesResult.status === "fulfilled") {
      setRemoteRepoActivities((current) => ({ ...current, [repoId]: activitiesResult.value }));
    }
    if (canReadFiles) await refreshRemoteRepoFileTreeStatus(repoId);
  }, [refreshRemoteRepoFileTreeStatus]);

  const refreshRemoteRepoBranches = useCallback(async (repo: RemoteRepo) => {
    if (repo.connectionStatus !== "connected") return;
    setRemoteRepoBranchesLoading((current) => ({ ...current, [repo.id]: true }));
    setRemoteRepoBranchErrors((current) => ({ ...current, [repo.id]: "" }));
    try {
      const rows = await listRemoteRepoBranches(repo.id);
      setRemoteRepoBranches((current) => ({ ...current, [repo.id]: rows }));
      setRemoteRepoSelectedRefs((current) => {
        const selected = current[repo.id];
        if (selected && rows.some((branch) => branch.name === selected)) return current;
        const defaultBranch = rows.find((branch) => branch.isDefault)?.name || repo.branch;
        return { ...current, [repo.id]: defaultBranch };
      });
    } catch (error) {
      setRemoteRepoBranchErrors((current) => ({ ...current, [repo.id]: String(error) }));
    } finally {
      setRemoteRepoBranchesLoading((current) => ({ ...current, [repo.id]: false }));
    }
  }, []);

  const rememberRemoteWorkspaceSession = useCallback((session: RemoteWorkspaceSession) => {
    setActiveRemoteWorkspaceSession(session);
    void refreshRemoteRepoServerState(session.repoId, true);
  }, [refreshRemoteRepoServerState]);

  const remoteReposWithServerState = useMemo(() => remoteRepos.map((repo) => ({
    ...repo,
    gitNexusStatus: remoteRepoGitNexusStatuses[remoteRepoGraphStatusKey(repo.id, remoteRepoSelectedRefs[repo.id] || repo.branch)] || repo.gitNexusStatus,
    fileTreeStatus: remoteRepoFileTreeStatuses[repo.id] || repo.fileTreeStatus,
    recentWorkspaces: (remoteRepoWorkspaces[repo.id] || []).map((workspace) => {
      const branchName = (remoteRepoBranches[repo.id] || [])
        .find((branch) => workspace.baseCommit.startsWith(branch.shortSha))?.name;
      return {
        id: workspace.workspaceId,
        name: `${workspace.sessionId} · ${workspace.baseCommit.slice(0, 7) || "—"}`,
        baseCommit: workspace.baseCommit,
        branchName,
        dirty: workspace.dirty,
        workspaceVersion: workspace.workspaceVersion,
        updatedAt: workspace.updatedAt,
        state: workspace.state,
      };
    }),
    recentActivity: (remoteRepoActivities[repo.id] || []).map((activity) => ({
      id: activity.id,
      summary: activity.summary,
      occurredAt: activity.occurredAt,
    })),
  })), [remoteRepos, remoteRepoActivities, remoteRepoBranches, remoteRepoFileTreeStatuses, remoteRepoGitNexusStatuses, remoteRepoSelectedRefs, remoteRepoWorkspaces]);

  const activityBar = (
    <GiteamFluidNav
      active={
        mainMode === "home"
          ? null
          : mainMode === "settings"
            ? "settings"
            : mainMode === "plugins"
              ? "plugins"
              : mainMode === "automation"
                ? "tasks"
                : mainMode === "memory"
                  ? "memory"
                  : mainMode === "stats"
                    ? "stats"
                    : mainMode === "library"
                      ? "library"
                      : "home"
      }
      onSelect={handleNavSelect}
      onOpenHome={openReposHome}
      profileLabel="对话"
      mobileConnected={mobileClientConnected}
      onOpenMobile={() => {
        setShowMobilePairQr(true);
        setMobileClientsRefreshTick((tick) => tick + 1);
      }}
    />
  );
  // onboarding 工作区（~/giteam）只承载认识会话，不作为用户项目展示：
  // 未导入任何真实项目时侧栏/看板都不出现「Giteam」占位；导入首个项目后自然出现。
  const visibleRepos = useMemo(
    () => repos.filter((repo) => repo.path.trim() !== onboardingHomePath.trim()),
    [repos, onboardingHomePath]
  );
  const noRepos = visibleRepos.length === 0;
  const selectedRemoteRepo = remoteReposWithServerState.find((repo) => repo.id === selectedRemoteRepoId) || null;
  const selectedRemoteRepoBranches = selectedRemoteRepo ? remoteRepoBranches[selectedRemoteRepo.id] || [] : [];
  const selectedRemoteRepoBranchError = selectedRemoteRepo ? remoteRepoBranchErrors[selectedRemoteRepo.id] || "" : "";
  const selectedRemoteRepoBranchesBusy = selectedRemoteRepo ? Boolean(remoteRepoBranchesLoading[selectedRemoteRepo.id]) : false;
  const selectedRemoteRepoRef = selectedRemoteRepo
    ? remoteRepoSelectedRefs[selectedRemoteRepo.id] || selectedRemoteRepo.branch
    : "";
  const selectedRemoteRepoWithRef = selectedRemoteRepo
    ? { ...selectedRemoteRepo, branch: selectedRemoteRepoRef || selectedRemoteRepo.branch }
    : null;
  const selectedRemoteWorkspaceSession = selectedRemoteRepo
    && activeRemoteWorkspaceSession?.repoId === selectedRemoteRepo.id
    ? activeRemoteWorkspaceSession
    : null;
  const currentProjectId = selectedRepo?.id || "";

  const refreshRemoteRepos = useCallback(async () => {
    // 远程仓库模块下线：断掉 list_repos 自动加载链路，配合侧边栏/右侧面板/设置
    // 三入口隐藏，确保启动时不触发未完成的 remote_repo 后端。模块完整后移除此守卫。
    if (!REMOTE_REPO_MODULE_ENABLED) return;
    setRemoteRepoLoading(true);
    try {
      const rows = await listRemoteRepos();
      setRemoteRepos(rows);
      setRemoteRepoLoadError("");
    } catch (error) {
      setRemoteRepoLoadError(String(error));
      setRemoteRepos([]);
    } finally {
      setRemoteRepoLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRemoteRepos();
  }, [refreshRemoteRepos]);

  useEffect(() => {
    // 远程仓库模块下线：跳过 get_service_url 自动读取，避免触发未完成的后端。
    if (!REMOTE_REPO_MODULE_ENABLED) return;
    let cancelled = false;
    void loadRemoteRepoServiceSetting()
      .then((setting) => {
        if (cancelled) return;
        setRemoteRepoServiceSetting(setting);
        setRemoteRepoServiceDraft(setting.configuredUrl);
        setRemoteRepoServiceApiKeyDraft(setting.apiKey);
      })
      .catch((error) => {
        if (!cancelled) setRemoteRepoServiceNotice(`无法读取远程服务设置：${String(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const repo = remoteRepos.find((item) => item.id === selectedRemoteRepoId);
    if (!repo) return;
    void refreshRemoteRepoServerState(repo.id, repo.connectionStatus === "connected");
    void refreshRemoteRepoBranches(repo);
  }, [remoteRepos, refreshRemoteRepoBranches, refreshRemoteRepoServerState, selectedRemoteRepoId]);

  useEffect(() => {
    if (!selectedRemoteRepo || selectedRemoteRepo.connectionStatus !== "connected" || !selectedRemoteRepoRef) return;
    void refreshRemoteRepoGitNexusStatus(selectedRemoteRepo.id, selectedRemoteRepoRef);
  }, [refreshRemoteRepoGitNexusStatus, selectedRemoteRepo?.connectionStatus, selectedRemoteRepo?.id, selectedRemoteRepoRef]);

  function openRemoteRepo(repo: RemoteRepo) {
    setSelectedRemoteRepoId(repo.id);
    setRemoteRepoSelectedRefs((current) => ({ ...current, [repo.id]: current[repo.id] || repo.branch }));
    setRemoteRepoResourceMode(null);
    setActiveRemoteWorkspaceSession(null);
    setRemoteRepoNotice("");
    openRightPane("remoteRepos");
    setRemoteRepos((current) => current.map((item) => item.id === repo.id ? { ...item, lastAccessedAt: Date.now() } : item));
    void touchRemoteRepoAccess(repo.id)
      .then(() => refreshRemoteRepos())
      .catch((error) => setRemoteRepoLoadError(String(error)));
  }

  function openRemoteRepoInspector() {
    setSelectedRemoteRepoId("");
    setRemoteRepoResourceMode(null);
    setActiveRemoteWorkspaceSession(null);
    setRemoteRepoNotice("");
    openRightPane("remoteRepos");
  }

  function handleRemoteRepoAction(action: RemoteRepoAction, workspaceId?: string) {
    setRemoteRepoNotice("");
    if (action === "browse_files") {
      setRemoteRepoResourceMode("files");
      return;
    }
    if (action === "view_branches") {
      setRemoteRepoResourceMode("branches");
      return;
    }
    if (action === "resume_workspace") {
      if (!workspaceId) {
        setRemoteRepoNotice("没有可恢复的服务端工作区。");
        return;
      }
      void (async () => {
        try {
          setRemoteRepoNotice("正在从服务端恢复工作区…");
          const session = await resumeRemoteWorkspace(workspaceId);
          setActiveRemoteWorkspaceSession(session);
          setRemoteRepoResourceMode("workspace");
          await refreshRemoteRepoServerState(session.repoId, true);
        } catch (error) {
          setRemoteRepoNotice(`无法恢复远程工作区：${String(error)}`);
        }
      })();
      return;
    }
    // Opening a workspace is deliberately a new-workspace flow. Existing
    // server workspaces are resumed only via an explicit “继续工作” action.
    setActiveRemoteWorkspaceSession(null);
    setRemoteRepoResourceMode("workspace");
  }

  async function runRemoteRepoHeadGraph(repo: RemoteRepo, refOrCommit: string, analyze: boolean) {
    const statusKey = remoteRepoGraphStatusKey(repo.id, refOrCommit);
    setRemoteRepoGitNexusBusyKey(`${statusKey}:${analyze ? "analyze" : "status"}`);
    setRemoteRepoNotice(analyze ? `正在分析 ${refOrCommit} 的仓库 HEAD…` : `正在检查 ${refOrCommit} 的仓库 HEAD 索引…`);
    try {
      const graph = await getRemoteWorkspaceGraph(repo.id, null, "repo_head", analyze, refOrCommit);
      setRemoteRepoGitNexusStatuses((current) => ({
        ...current,
        [statusKey]: mapGraphStatusToRemoteRepoGitNexusStatus(graph.status),
      }));
      setRemoteRepoNotice(`${refOrCommit}：${describeRemoteWorkspaceGraphAction(analyze ? "analyze" : "status", graph)}`);
    } catch (error) {
      setRemoteRepoGitNexusStatuses((current) => ({ ...current, [statusKey]: "unavailable" }));
      setRemoteRepoNotice(`GitNexus 操作失败：${String(error)}`);
    } finally {
      setRemoteRepoGitNexusBusyKey("");
    }
  }

  async function syncRemoteRepo(repoId: string) {
    const repo = remoteRepos.find((item) => item.id === repoId);
    if (!repo || repo.connectionStatus === "syncing" || repo.connectionStatus === "auth_required") return;
    setRemoteRepoNotice("正在刷新分支、提交与文件元数据…");
    setRemoteRepos((current) => current.map((item) => item.id === repoId ? { ...item, connectionStatus: "syncing" } : item));
    setRemoteRepoGitNexusStatuses((current) => ({
      ...current,
      [remoteRepoGraphStatusKey(repoId, remoteRepoSelectedRefs[repoId] || repo.branch)]: "unknown",
    }));
    setRemoteRepoFileTreeStatuses((current) => ({ ...current, [repoId]: "loading" }));
    try {
      await syncRemoteRepoConnection(repoId);
      await refreshRemoteRepos();
      await refreshRemoteRepoBranches({ ...repo, connectionStatus: "connected" });
      await refreshRemoteRepoServerState(repoId, true);
      setRemoteRepoNotice("同步完成：已刷新远程代码元数据，未创建工作区，也未修改远端。");
    } catch (error) {
      const message = String(error);
      setRemoteRepos((current) => current.map((item) => item.id === repoId ? { ...item, connectionStatus: "failed", errorMessage: message } : item));
      setRemoteRepoNotice(`同步失败：${message}`);
    }
  }

  async function testConfiguredRemoteRepoService() {
    setRemoteRepoServiceBusy(true);
    setRemoteRepoServiceNotice("");
    try {
      const target = remoteRepoServiceDraft.trim() || remoteRepoServiceSetting.effectiveUrl;
      const result = await testRemoteRepoServiceUrl(target, remoteRepoServiceApiKeyDraft);
      setRemoteRepoServiceNotice(`连接成功：服务可用，读取到 ${result.repoCount} 个远程仓库连接。点击“保存并使用”后，App 才会切换到 ${result.serviceUrl}。`);
    } catch (error) {
      setRemoteRepoServiceNotice(`连接失败：${String(error)}`);
    } finally {
      setRemoteRepoServiceBusy(false);
    }
  }

  async function saveConfiguredRemoteRepoService(value = remoteRepoServiceDraft, apiKey = remoteRepoServiceApiKeyDraft) {
    setRemoteRepoServiceBusy(true);
    setRemoteRepoServiceNotice("");
    try {
      const setting = await saveRemoteRepoServiceUrl(value, apiKey);
      setRemoteRepoServiceSetting(setting);
      setRemoteRepoServiceDraft(setting.configuredUrl);
      setRemoteRepoServiceApiKeyDraft(setting.apiKey);
      setRemoteRepoServiceNotice(setting.configuredUrl
        ? `已保存并切换服务：检测到 ${setting.repoCount} 个远程仓库连接。`
        : "已恢复默认服务地址。"
      );
      setSelectedRemoteRepoId("");
      setRemoteRepoResourceMode(null);
      await refreshRemoteRepos();
    } catch (error) {
      setRemoteRepoServiceNotice(`未保存：${String(error)}`);
    } finally {
      setRemoteRepoServiceBusy(false);
    }
  }

  async function reloadRemoteRepoConnections() {
    setRemoteRepoNotice("正在重新读取远程仓库服务配置…");
    try {
      await reloadRemoteRepoConfig();
      await refreshRemoteRepos();
      setRemoteRepoNotice("远程仓库配置已刷新。");
    } catch (error) {
      setRemoteRepoNotice(`刷新失败：${String(error)}`);
    }
  }

  function openRemoteRepoImport() {
    setRemoteRepoMutationError("");
    setRemoteRepoFormTarget(null);
  }

  function openRemoteRepoEdit(repo: RemoteRepo) {
    setRemoteRepoMutationError("");
    setRemoteRepoFormTarget(repo);
  }

  async function submitRemoteRepoForm(values: RemoteRepoFormValues) {
    const editing = remoteRepoFormTarget && remoteRepoFormTarget !== undefined;
    setRemoteRepoMutationBusy(true);
    setRemoteRepoMutationError("");
    try {
      if (editing) {
        await updateRemoteRepo({
          repoId: values.repoId,
          name: values.name,
          remoteUrl: values.remoteUrl.trim() || undefined,
          defaultRef: values.defaultRef,
          authMethod: values.authMethod || undefined,
        });
        setRemoteRepoNotice("连接已更新；若修改了来源或默认分支，请手动同步。未创建 workspace/session。");
      } else {
        await addRemoteRepo({
          repoId: values.repoId.trim(),
          name: values.name.trim(),
          remoteUrl: values.remoteUrl.trim(),
          defaultRef: values.defaultRef.trim(),
          authMethod: values.authMethod || undefined,
        });
        setSelectedRemoteRepoId(values.repoId.trim());
        setRemoteRepoNotice("仓库已引入，服务端正在排队镜像克隆；未创建 workspace/session。 ");
      }
      setRemoteRepoFormTarget(undefined);
      await refreshRemoteRepos();
    } catch (error) {
      setRemoteRepoMutationError(String(error));
    } finally {
      setRemoteRepoMutationBusy(false);
    }
  }

  async function confirmRemoteRepoRemoval() {
    const repo = remoteRepoPendingRemoval;
    if (!repo) return;
    setRemoteRepoMutationBusy(true);
    try {
      await removeRemoteRepo(repo.id);
      if (selectedRemoteRepoId === repo.id) {
        setSelectedRemoteRepoId("");
        setRemoteRepoResourceMode(null);
      }
      setRemoteRepoPendingRemoval(null);
      setRemoteRepoNotice("远程仓库连接已移除；远端仓库与本地缓存未被删除。");
      await refreshRemoteRepos();
    } catch (error) {
      setRemoteRepoMutationError(String(error));
      setRemoteRepoNotice(`移除失败：${String(error)}`);
    } finally {
      setRemoteRepoMutationBusy(false);
    }
  }

  async function toggleRemoteRepoPinned(repo: RemoteRepo) {
    const nextPinned = !repo.pinned;
    setRemoteRepos((current) => current.map((item) => item.id === repo.id ? { ...item, pinned: nextPinned } : item));
    try {
      await setRemoteRepoPinned(repo.id, nextPinned);
      await refreshRemoteRepos();
    } catch (error) {
      setRemoteRepos((current) => current.map((item) => item.id === repo.id ? { ...item, pinned: repo.pinned } : item));
      setRemoteRepoNotice(`更新固定状态失败：${String(error)}`);
    }
  }

  // ── 侧栏稳定动作集与数据快照 ────────────────────────────────────────────
  // 动作函数身份恒定：闭包每次渲染换新（ref 中转），DesktopSidebar/ProjectRow/
  // SessionRow 的 memo 才不会被回调引用击穿——流式期 App 全量渲染时侧栏不再陪跑。
  const sidebarActionsRef = useRef<SidebarActions | null>(null);
  sidebarActionsRef.current = {
    onImportRepository: () => openAddProjectDialog(),
    onCreateSession: () => void createAndSwitchAgentSessionForSidebar(),
    onOpenSearch: () => setSearchPanelOpen(true),
    onToggleRepoSessions: (repo) => toggleRepoSessions(repo),
    onEnsureRepoSessions: (repo) => {
      // 悬浮卡片需要任务数量：未加载且不在加载中时补拉一次会话列表。
      if (hasLoadedSidebarRepoSessions(repo.id) || isRepoSessionsLoading(repo.id)) return;
      void refreshSidebarRepoSessions(repo).catch((e) => setError(String(e)));
    },
    onOpenRepoContextMenu: (x, y, repo) => openRepoContextMenu(x, y, repo),
    onTogglePinnedRepo: (repoId) => togglePinnedRepo(repoId),
    onStartDraftSession: (repo) => startDraftSessionForRepo(repo),
    onFocusDraftSession: () => agentInputRef.current?.focus({ preventScroll: true }),
    onOpenSession: (repo, session) => openSessionFromSidebar(repo, session),
    onOpenSystemSession: (session) => openSystemAgentSession(session),
    onCreateSystemSession: () => void createSystemAgentSession(),
    onArchiveSystemSession: (sessionId) => archiveSystemAgentSession(sessionId),
    onArchiveSession: (repo, sessionId) => archiveAgentSession(repo, sessionId),
    onLoadMoreSessions: (repo) => loadMoreSidebarRepoSessions(repo),
    onOpenRightPane: (tab) => openRightPane(tab),
    onOpenRemoteRepos: () => openRemoteRepoInspector(),
  };
  const sidebarActions = useMemo<SidebarActions>(() => ({
    onImportRepository: () => sidebarActionsRef.current!.onImportRepository(),
    onCreateSession: () => sidebarActionsRef.current!.onCreateSession(),
    onOpenSearch: () => sidebarActionsRef.current!.onOpenSearch(),
    onToggleRepoSessions: (repo) => sidebarActionsRef.current!.onToggleRepoSessions(repo),
    onEnsureRepoSessions: (repo) => sidebarActionsRef.current!.onEnsureRepoSessions(repo),
    onOpenRepoContextMenu: (x, y, repo) => sidebarActionsRef.current!.onOpenRepoContextMenu(x, y, repo),
    onTogglePinnedRepo: (repoId) => sidebarActionsRef.current!.onTogglePinnedRepo(repoId),
    onStartDraftSession: (repo) => sidebarActionsRef.current!.onStartDraftSession(repo),
    onFocusDraftSession: () => sidebarActionsRef.current!.onFocusDraftSession(),
    onOpenSession: (repo, session) => sidebarActionsRef.current!.onOpenSession(repo, session),
    onOpenSystemSession: (session) => sidebarActionsRef.current!.onOpenSystemSession(session),
    onCreateSystemSession: () => sidebarActionsRef.current!.onCreateSystemSession(),
    onArchiveSystemSession: (sessionId) => sidebarActionsRef.current!.onArchiveSystemSession(sessionId),
    onArchiveSession: (repo, sessionId) => sidebarActionsRef.current!.onArchiveSession(repo, sessionId),
    onLoadMoreSessions: (repo) => sidebarActionsRef.current!.onLoadMoreSessions(repo),
    onOpenRightPane: (tab) => sidebarActionsRef.current!.onOpenRightPane(tab),
    onOpenRemoteRepos: () => sidebarActionsRef.current!.onOpenRemoteRepos(),
  }), []);
  // 数据快照：按 repo 查表且引用稳定（accessor 函数 + 逐渲染 slice 数组会双重击穿 memo）。
  const sidebarSessionMaps = useMemo<SidebarSessionMaps>(() => {
    const sessionsByRepo: Record<string, AgentChatSession[]> = {};
    const hasMoreByRepo: Record<string, boolean> = {};
    const loadingByRepo: Record<string, boolean> = {};
    const pagingByRepo: Record<string, boolean> = {};
    const loadedByRepo: Record<string, boolean> = {};
    for (const repo of visibleRepos) {
      const id = repo.id;
      const sessions = sidebarAgentSessionsByRepo[id];
      const limit = Math.max(AGENT_SESSION_PAGE_SIZE, sidebarAgentSessionFetchLimitByRepo[id] ?? AGENT_SESSION_PAGE_SIZE);
      sessionsByRepo[id] = sessions && sessions.length > limit ? sessions.slice(0, limit) : sessions || [];
      hasMoreByRepo[id] = Boolean(sidebarAgentSessionHasMoreByRepo[id]);
      loadingByRepo[id] = Boolean(sidebarAgentSessionLoadingByRepo[id]);
      pagingByRepo[id] = Boolean(sidebarAgentSessionPagingByRepo[id]);
      // loaded 只有 ref 镜像（加载完成时 sessions state 随之变化触发重算），渲染期读 ref 与旧 accessor 同语义。
      loadedByRepo[id] = Boolean(sidebarAgentSessionLoadedByRepoRef.current[id]);
    }
    return { sessionsByRepo, hasMoreByRepo, loadingByRepo, pagingByRepo, loadedByRepo };
  }, [visibleRepos, sidebarAgentSessionsByRepo, sidebarAgentSessionFetchLimitByRepo, sidebarAgentSessionHasMoreByRepo, sidebarAgentSessionLoadingByRepo, sidebarAgentSessionPagingByRepo]);
  // 分支选择器数据快照：回调经 ref 中转保持稳定，deps 只留数据。
  const branchPickerCallbacksRef = useRef<{
    checkout: (b: string) => void;
    create: (b: string) => Promise<string | null | void> | string | null | void;
    refresh: () => void;
  }>({ checkout: () => {}, create: () => {}, refresh: () => {} });
  branchPickerCallbacksRef.current = {
    checkout: (branchName) => void checkoutBranchFromTopology(branchName),
    create: (branchName) => createAndCheckoutBranch(branchName),
    refresh: () => void refreshBranchListForPicker(),
  };
  const sidebarBranchPicker = useMemo(() => selectedRepo ? {
    repoName: selectedRepo.name,
    currentBranch: worktreeOverview.branch || selectedBranch,
    branches,
    uncommittedCount: worktreeChangeStats.total,
    busy,
    onCheckoutBranch: (branchName: string) => branchPickerCallbacksRef.current.checkout(branchName),
    onCreateAndCheckout: (branchName: string) => branchPickerCallbacksRef.current.create(branchName),
    onRefreshBranches: () => branchPickerCallbacksRef.current.refresh(),
  } : null, [selectedRepo, worktreeOverview.branch, selectedBranch, branches, worktreeChangeStats.total, busy]);

  const sideBar = (
    <DesktopSidebar
      text={appText}
      noRepos={noRepos}
      onboardingActive={onboardingPhase !== "done"}
      busy={busy}
      agentInstalled={true}
      repos={visibleRepos}
      pinnedRepoIds={pinnedRepoIds}
      expandedProjectIds={expandedProjectIds}
      selectedRepoId={selectedRepo?.id || ""}
      activeSessionId={activeAgentSessionId}
      draftRepoId={draftAgentSession ? (selectedRepo?.id || "") : ""}
      sessionBusyById={agentRunBusyBySession}
      actions={sidebarActions}
      sessionMaps={sidebarSessionMaps}
      systemSessions={sidebarSystemSessions}
      rightDrawerOpen={rightDrawerOpen}
      rightPaneTab={rightPaneTab}
      rightOptionalTabs={rightOptionalTabs}
      rightModules={rightModuleVisibility}
      branchPicker={sidebarBranchPicker}
      remoteRepoActive={rightDrawerOpen && rightPaneTab === "remoteRepos"}
    />
  );

  // ── 多面板视图派生与渲染 ──────────────────────────────────────────────────
  // 每个打开面板一份视图：消息可见性/模型/思考/提问/审批/草稿/滚动意图全部按会话解析。
  // 聚焦面板的旧单例派生（agentMessages/agentRenderedMessages 等）保留不动——onboarding
  // 首页、快捷键、搜索等仍消费它们；对话页渲染改走这里的 per-panel 视图。
  // displayAgentPanelColumns 在渲染期就地合并 active（不等对账 effect 提交），切会话零帧滞后；
  // effect 只负责把同一结果落回 state 持久化。扁平面板列表是它的列优先展开，单一合并实现。
  const displayAgentPanelColumns = useMemo(() => {
    const base = agentPanelColumns.length > 0 ? agentPanelColumns : [[""]];
    const sid = activeAgentSessionId.trim();
    const flat = flatAgentPanelColumns(base);
    if (flat.includes(sid)) return base;
    const idx = Math.min(Math.max(focusedAgentPanelIndexRef.current, 0), flat.length - 1);
    const slot = agentPanelSlotAtFlatIndex(base, idx);
    if (!slot) return base;
    return base.map((col, c) =>
      c === slot.col ? col.map((s, r) => (r === slot.row ? sid : s)) : col
    );
  }, [agentPanelColumns, activeAgentSessionId]);
  const displayAgentPanels = useMemo(
    () => flatAgentPanelColumns(displayAgentPanelColumns),
    [displayAgentPanelColumns]
  );

  // Activity keepalive 已回退(2026-12-14 官方文档实证):「hidden 不渲染零成本」是误解——
  // react.dev 明确 "While hidden, children still re-render in response to new props, albeit
  // at a lower priority"。12 个常驻实例(4 槽×3 历史)在流式期随 App 每渲染持续后台重渲染,
  // WKWebView 单线程下抢占交互帧=切面板卡(误用根源)。官方适用场景是 1-2 个实例(sidebar/
  // 单 tab 组)。「切回旧会话全量重解析」的正确路线=DSH 同款渲染产物缓存(markdown 块级
  // 缓存跨实例),与 DOM keepalive 是两条路,另行立项。

  // 面板候选冻结:聚焦面板的全局工作区候选缓存到该会话名下,失焦后继续沿用同一数组引用。
  // 候选在「有↔无」间跳变会让 MarkdownLite 的路径链接化(等宽 0.94em)↔纯文本(正文 1em)
  // 重排,消息行数变化,同 scrollTop 下内容整体位移——「点别的面板,这个面板内容滑动」的根因。
  const agentPanelCandidatesBySessionRef = useRef<Record<string, { files: string[]; dirs: string[] }>>({});
  useEffect(() => {
    const sid = activeAgentSessionId.trim();
    if (!sid) return;
    const cache = agentPanelCandidatesBySessionRef.current;
    const prev = cache[sid];
    if (prev && prev.files === agentWorkspaceFileCandidates && prev.dirs === agentWorkspaceDirectoryCandidates) return;
    cache[sid] = { files: agentWorkspaceFileCandidates, dirs: agentWorkspaceDirectoryCandidates };
  }, [activeAgentSessionId, agentWorkspaceFileCandidates, agentWorkspaceDirectoryCandidates]);

  const agentPanelViewsCacheRef = useRef<Map<string, AgentSessionPanelView>>(new Map());
  const agentPanelViews = useMemo(() => {
    const views: Record<string, AgentSessionPanelView> = {};
    for (const panelSid of displayAgentPanels) {
      const sid = panelSid.trim();
      const session = sid ? agentSessions.find((s) => s.id === sid) || null : null;
      const messages = session?.messages ?? [];
      const busy = Boolean(sid && agentRunBusyBySession[sid]);
      const streamingAssistantId = sid ? (agentStreamingAssistantIdBySession[sid] || "") : "";
      const isFocused = sid === activeAgentSessionId.trim();
      const model = resolveActiveAgentModel({
        activeSessionId: sid,
        sessionModelRef: modelRefFromChatSession(session),
        draftModel: agentDraftModel,
        configuredModel: agentConfig?.configuredModel || "",
        savedModels: agentSavedModels,
        connectedProviders: agentConnectedProviders,
        modelsByProvider: agentModelsByProvider,
        providerNames: agentProviderNames,
        enabledModels: agentEnabledModels
      });
      // 已有可展示内容时不得再盖「加载会话中…」——多面板水合 id 曾泄漏导致
      // loaded 后仍转圈（大会话点开右侧面板永久加载）。
      const hasRenderable = Boolean(session?.loaded || messages.length > 0);
      const loading = sid
        ? (hasRenderable
          ? false
          : isFocused
            // 聚焦面板：常规 loading 之外，点击刚开、仍在后台水合的面板也要显示 loading，
            // 否则会先闪一帧空态再闪内容。
            ? agentSessionLoading
            : Boolean(session && !session.loaded))
        : false;
      const empty = !loading && messages.length === 0;
      const renderedMessages = filterAgentRenderedMessagesCached(messages, {
        streamingId: streamingAssistantId,
        running: busy,
        serverMessageIdByLocalId: agentServerMessageIdByLocalId,
        livePartsByServerMessageId: agentLivePartsByServerMessageId,
        detailsByMessageId: agentDetailsByMessageId,
        detailsLoadingByMessageId: agentDetailsLoadingByMessageId
      });
      const usageScan = scanAgentSessionUsage(session);
      const dismissedQuestions = agentDismissedQuestionsBySession[sid] || EMPTY_STRING_ARRAY;
      // 派生字段走引用缓存：deps 未变返回同引用，view 快照比对才可能在非聚焦面板命中。
      const activeQuestions = deriveViewField(`q:${sid || ":draft"}`, [agentInteractions, dismissedQuestions], () =>
        deriveAgentQuestionRequests(sid, agentInteractions, dismissedQuestions)
      );
      const staleQuestions = activeQuestions.length > 0
        ? EMPTY_QUESTIONS
        : deriveViewField(
          `sq:${sid || ":draft"}`,
          [messages, agentServerMessageIdByLocalId, agentDetailsByMessageId, agentLivePartsByServerMessageId, dismissedQuestions],
          () =>
            deriveAgentStaleQuestionRequests(
              sid,
              messages,
              agentServerMessageIdByLocalId,
              agentDetailsByMessageId,
              agentLivePartsByServerMessageId,
              dismissedQuestions
            )
        );
      const panelAgentRaw = sid ? (agentSessionAgent[sid] || "") : "";
      const panelAgentNormalized = panelAgentRaw.trim().toLowerCase();
      const agentName = isComposerAgentName(panelAgentNormalized)
        ? panelAgentNormalized
        : normalizeComposerAgentName(agentDraftAgent);
      const modelInfo = agentModelInfoByRef[model] || null;
      const thinkingLevel = clampThinkingLevelToModel(
        normalizeThinkingLevel(
          sid ? (agentSessionThinkingLevel[sid] || agentDraftThinkingLevel) : agentDraftThinkingLevel
        ),
        modelInfo
      );
      // workspaceRoot 恒定绑定会话归属 repo,不随焦点翻值——焦点分叉会让聚焦/失焦
      // 两态拿到不同 root,MarkdownLite 路径换算结果翻转、行高重排(scroll anchoring
      // 把贴底视口拽走,2026-12-24 探针实锤)。跨 repo 面板下聚焦面板拿激活 repo 也是
      // 语义错误:composer @ 提及与路径点击都应落在会话自己的仓库。draft 面板仍走全局。
      const panelWorkspaceRoot = sid
        ? (resolveSessionRepoPath(sid) || agentWorkspaceRoot)
        : agentWorkspaceRoot;
      const sameWorkspace = normalizeWorkspacePath(panelWorkspaceRoot) === normalizeWorkspacePath(agentWorkspaceRoot);
      const panelRepoName = sid && sidebarSystemSessions.some((s) => s.id === sid)
        ? "Giteam"
        : repos.find((repo) => normalizeWorkspacePath(repo.path) === normalizeWorkspacePath(panelWorkspaceRoot))?.name
          || selectedRepo?.name
          || "Giteam";
      const draftText = agentPromptInputBySession[panelSid] ?? "";
      const attachments = agentImageAttachmentsBySession[panelSid] ?? EMPTY_AGENT_ATTACHMENTS;
      const view: AgentSessionPanelView = {
        sid,
        session,
        isFocused,
        isDraft: !sid,
        busy,
        loading,
        empty,
        messages,
        renderedMessages,
        streamingAssistantId,
        model,
        thinkingLevel,
        thinkingOptions: deriveViewField(`th:${model}`, [modelInfo], () => thinkingLevelsForModel(modelInfo)),
        agentName,
        permissions: deriveViewField(`perm:${sid || ":draft"}`, [agentInteractions], () =>
          filterAgentPermissionInteractions(sid, agentInteractions)
        ),
        activeQuestions,
        staleQuestions,
        usage: usageScan.usage ?? undefined,
        breakdown: usageScan.breakdown ?? undefined,
        contextWindow: modelInfo?.contextWindow ?? null,
        workspaceRoot: panelWorkspaceRoot,
        // 非聚焦面板沿用聚焦期间缓存的候选(同引用):候选清空会触发 MarkdownLite
        // 路径链接化↔纯文本重排,消息高度变化,滚动位置不变时内容整体位移。
        workspaceFileCandidates: sameWorkspace
          ? agentWorkspaceFileCandidates
          : (agentPanelCandidatesBySessionRef.current[sid]?.files ?? EMPTY_STRING_ARRAY),
        workspaceDirectoryCandidates: sameWorkspace
          ? agentWorkspaceDirectoryCandidates
          : (agentPanelCandidatesBySessionRef.current[sid]?.dirs ?? EMPTY_STRING_ARRAY),
        repoName: panelRepoName,
        draftText,
        attachments,
        showJumpLatest: agentShowJumpLatestBySession[sid] ?? (isFocused ? agentShowJumpLatest : false),
        stickSignal: agentStickResetSignalBySession[sid] ?? 0
      };
      // 快照稳定：逐字段浅比较全等时复用 prev 引用——切会话时 activeAgentSessionId 在 memo
      // deps 里整体重算不可避免，但未变面板的 view 必须保持同引用，下游消息流/输入框的
      // memo 才能跳过非聚焦面板的全量重渲染。
      const prevView = agentPanelViewsCacheRef.current.get(panelSid);
      if (prevView && isSamePanelViewShallow(prevView, view)) {
        views[panelSid] = prevView;
      } else {
        views[panelSid] = view;
        agentPanelViewsCacheRef.current.set(panelSid, view);
      }
    }
    for (const key of agentPanelViewsCacheRef.current.keys()) {
      if (!views[key]) agentPanelViewsCacheRef.current.delete(key);
    }
    return views;
  }, [
    displayAgentPanels,
    agentSessions,
    agentRunBusyBySession,
    agentStreamingAssistantIdBySession,
    activeAgentSessionId,
    agentDraftModel,
    agentConfig?.configuredModel,
    agentSavedModels,
    agentConnectedProviders,
    agentModelsByProvider,
    agentProviderNames,
    agentEnabledModels,
    agentSessionLoading,
    agentServerMessageIdByLocalId,
    agentLivePartsByServerMessageId,
    agentDetailsByMessageId,
    agentDetailsLoadingByMessageId,
    agentInteractions,
    agentDismissedQuestionsBySession,
    agentSessionAgent,
    agentDraftAgent,
    agentSessionThinkingLevel,
    agentDraftThinkingLevel,
    agentModelInfoByRef,
    agentWorkspaceRoot,
    agentWorkspaceFileCandidates,
    agentWorkspaceDirectoryCandidates,
    // ↑ 候选数组变化时重算 view:聚焦面板取全局新数组,失焦面板读冻结缓存(引用稳定)。
    sidebarSystemSessions,
    repos,
    selectedRepo?.name,
    agentPromptInputBySession,
    agentImageAttachmentsBySession,
    agentShowJumpLatestBySession,
    agentShowJumpLatest,
    agentStickResetSignalBySession
  ]);

  // 每面板消息流滚动容器：viewport todos/定位等聚焦语义仍读 agentThreadRef（跟随聚焦面板写入）。
  const agentThreadRefBySessionRef = useRef<Record<string, HTMLDivElement | null>>({});
  /** 每面板隐藏附件 input：附件选择器落到发起面板（全局单 ref 在多面板下会点错面板）。 */
  const agentImageInputRefBySessionRef = useRef<Map<string, RefObject<HTMLInputElement | null>>>(new Map());
  const getAgentImageInputRef = useCallback((sid: string) => {
    const key = sid.trim() || ":draft";
    let ref = agentImageInputRefBySessionRef.current.get(key);
    if (!ref) {
      ref = { current: null };
      agentImageInputRefBySessionRef.current.set(key, ref);
    }
    return ref;
  }, []);

  function agentComposerFor(view: AgentSessionPanelView) {
    const sid = view.sid;
    const isFocused = view.isFocused;
    const slashText = view.draftText;
    const slashMatch = slashText.match(/^\/(\S*)$/);
    const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : "";
    const slashOpenForPanel = Boolean(slashMatch) && (isFocused || slashOwnerSessionRef.current === sid);
    const slashSuggestionsForPanel = slashOpenForPanel
      ? filterAgentSlashSuggestions(slashQuery, builtinAgentSlashCommands, agentSlashCommands)
      : agentSlashSuggestions;
    return (
      <AgentComposerPanel
        permissions={view.permissions}
        activeSessionStale={isFocused ? agentActiveSessionStale : false}
        contextUsage={view.usage}
        contextBreakdown={view.breakdown}
        contextWindow={view.contextWindow}
        onOpenPermissionsPanel={() => openAgentModulePanel("permissions")}
        onReplyPermission={(requestId, reply) => { void sendPermissionReply(requestId, reply); }}
        questionLoading={agentQuestionLoading}
        activeQuestions={view.activeQuestions}
        staleQuestions={view.staleQuestions}
        onReplyQuestion={(requestId, answers) => {
          void sendQuestionReply(requestId, answers).then((ok) => {
            if (!ok) return;
            setAgentDismissedQuestionsBySession((prev) => ({
              ...prev,
              [sid]: Array.from(new Set([...(prev[sid] || []), requestId])),
            }));
          });
        }}
        onDismissQuestion={(requestId) => {
          void sendQuestionReject(requestId).then((ok) => {
            if (!ok) return;
            setAgentDismissedQuestionsBySession((prev) => ({
              ...prev,
              [sid]: Array.from(new Set([...(prev[sid] || []), requestId])),
            }));
          });
        }}
        onDismissStaleQuestion={(requestId) => {
          setAgentDismissedQuestionsBySession((prev) => ({
            ...prev,
            [sid]: Array.from(new Set([...(prev[sid] || []), requestId])),
          }));
        }}
        showEmptyState={view.empty}
        selectedRepoName={view.repoName}
        showJumpLatest={false}
        onJumpLatest={() => jumpAgentToLatest(sid)}
        attachments={view.attachments}
        onRemoveAttachment={(id) => {
          setAgentImageAttachmentsBySession((prev) => ({
            ...prev,
            [sid]: (prev[sid] || []).filter((item) => item.id !== id),
          }));
          if (isFocused) {
            setAgentImageAttachments((prev) => prev.filter((item) => item.id !== id));
          }
        }}
        graphRefs={agentGraphContextRefsBySession[sid] ?? EMPTY_GRAPH_CONTEXT_REFS}
        onAddResourceRef={(ref) => {
          setAgentGraphContextRefsBySession((prev) => {
            const current = prev[sid] ?? EMPTY_GRAPH_CONTEXT_REFS;
            if (current.some((item) => item.id === ref.id)) return prev;
            const next = { ...prev, [sid]: [...current, ref] };
            if (isFocused) setAgentGraphContextRefs(next[sid]);
            return next;
          });
        }}
        onRemoveGraphRef={(id) => {
          setAgentGraphContextRefsBySession((prev) => {
            const current = prev[sid] ?? EMPTY_GRAPH_CONTEXT_REFS;
            if (!current.some((item) => item.id === id)) return prev;
            const next = { ...prev, [sid]: current.filter((item) => item.id !== id) };
            if (isFocused) setAgentGraphContextRefs(next[sid]);
            return next;
          });
        }}
        mentionSessions={mentionSessionCandidates}
        mentionCurrentSessionId={sid}
        mentionWorkspaceRoot={view.workspaceRoot}
        mentionWorkspaceFiles={view.workspaceFileCandidates}
        mentionWorkspaceDirs={view.workspaceDirectoryCandidates}
        slashOpen={slashOpenForPanel}
        slashSuggestions={slashSuggestionsForPanel}
        slashActiveIndex={agentSlashActiveIndex}
        onHoverSlashSuggestion={setAgentSlashActiveIndex}
        onActivateSlashCommand={activateAgentSlashCommand}
        onDraftChange={(text) => setAgentDraftText(text, { sessionId: sid })}
        // 引擎进向通道：键控草稿 → 注入引擎内部文本（投递预填/切会话清残留都走它）。
        draftText={view.draftText}
        attachmentMenuOpen={agentAttachmentMenuOpen}
        onToggleAttachmentMenu={() => setAgentAttachmentMenuOpen((prev) => !prev)}
        attachmentInputRef={getAgentImageInputRef(sid)}
        attachmentInputAccept={AGENT_ATTACHMENT_INPUT_ACCEPT}
        onOpenAttachmentPicker={() => {
          void openAgentAttachmentPicker(sid);
        }}
        onAttachmentInputChange={async (event) => {
          const files = Array.from(event.target.files || []);
          if (files.length === 0) return;
          const attachments = await Promise.all(files.map((file) => readFileAsAttachment(file)));
          appendAgentAttachments(attachments.filter(Boolean) as AgentAttachment[], sid);
          event.currentTarget.value = "";
        }}
        activeAgent={view.agentName}
        onApplyAgent={applyAgentAgent}
        activeThinkingLevel={view.thinkingLevel}
        thinkingLevelOptions={view.thinkingOptions}
        onApplyThinkingLevel={(level) => void applyAgentThinkingLevel(level, { sessionId: sid })}
        autoAcceptPermissions={agentAutoAcceptPermissions}
        permissionPreset={agentPermissionPreset}
        onApplyPermissionPreset={(preset) => {
          setAgentPermissionPreset(preset);
          if (sid) void ensureSessionPermissionPreset(sid, preset);
        }}
        onToggleAutoAcceptPermissions={() => {
          const next = !agentAutoAcceptPermissions;
          setAgentAutoAcceptPermissions(next);
          if (sid) void ensureSessionAutoAcceptPermissions(sid, next);
        }}
        configuredModelCandidates={agentConfiguredModelCandidates}
        activeModel={view.model}
        getModelDisplay={getAgentModelDisplay}
        onApplyModel={(modelRef) => {
          void applyAgentModel(modelRef, { sessionId: sid });
        }}
        onOpenModelSettings={() => {
          openSettingsPage("models");
          setAgentProviderPickerSearch("");
          setAgentProviderPickerProvider(agentModelProvider);
          setAgentProviderPickerModelSearch("");
        }}
        labels={{
          model: appText.model,
          configureModels: appText.configureModels,
          configureModelsAction: appText.configureModelsAction,
          emptyComposerHeadline: appText.emptyComposerHeadline
        }}
        activeSessionBusy={view.busy}
        queuedFollowUps={agentQueuedFollowUpsBySession[sid] || []}
        onRemoveQueuedFollowUp={(id) => {
          if (!sid) return;
          removeQueuedFollowUp(sid, id);
        }}
        onEditQueuedFollowUp={(id) => {
          if (!sid) return;
          const row = (agentQueuedFollowUpsBySessionRef.current[sid] || [])
            .find((item) => item.id === id);
          if (!row) return;
          removeQueuedFollowUp(sid, id);
          captureAgentPromptHistoryDraft(row.content);
          setAgentDraftText(row.content, { sessionId: sid, focus: isFocused });
        }}
        onSendQueuedFollowUpNow={(id) => {
          if (!sid) return;
          const row = (agentQueuedFollowUpsBySessionRef.current[sid] || [])
            .find((item) => item.id === id);
          if (!row) return;
          const text = row.content.trim();
          if (!text) return;
          // 先离队再发/插队，避免 UI 与意图双持同一条。
          removeQueuedFollowUp(sid, id);
          const busy = Boolean(
            agentRunBusyBySessionRef.current[sid]
            || String(agentRunIdBySessionRef.current[sid] || "").trim()
          );
          if (!busy) {
            void runAgentPrompt({ promptOverride: text, sessionOverride: sid });
            return;
          }
          // 插队：意图耐久到乐观 user 入时间线；abort 双终态不得清掉它。
          setSendNowIntent(sid, text);
          appendAgentDebugLog(`agent.prompt.sendNow.interrupt session=${sid} chars=${text.length}`);
          void stopAgentPrompt(sid);
        }}
        canSubmit={Boolean(
          (view.model || "").trim()
          && (view.draftText.trim() || view.attachments.length > 0 || agentGraphContextRefs.length > 0)
        )}
        onPrimaryAction={() => {
          // busy + 有草稿 → runAgentPrompt 内入队；busy + 空 → 停止。
          if (
            view.busy
            && !view.draftText.trim()
            && view.attachments.length === 0
          ) {
            void stopAgentPrompt(sid);
            return;
          }
          void runAgentPrompt({ sessionOverride: sid });
        }}
        onAddEngineAttachments={(attachments) => appendAgentAttachments(attachments, sid)}
        captureDraft={(text) => setAgentDraftText(text, { sessionId: sid })}
        onComposerSubmit={({ text, attachments: submittedAttachments }) => {
          if (
            view.busy
            && !text.trim()
            && submittedAttachments.length === 0
            && agentGraphContextRefs.length === 0
          ) {
            void stopAgentPrompt(sid);
            return;
          }
          // 引擎附件已在受理时进入宿主预览层；提交 payload 就是唯一真相。
          void runAgentPrompt({
            promptOverride: text,
            attachmentsOverride: submittedAttachments,
            sessionOverride: sid
          });
        }}
      />
    );
  }

  // 消息流全局动作稳定 stub：ref 中转（闭包每渲染换新、身份恒定），面板无关。
  const agentStreamActionsRef = useRef<AgentPaneStreamActions | null>(null);
  agentStreamActionsRef.current = {
    onOpenTurnDiff: (files, turnIndex, initialPath) => openTurnDiff(files, turnIndex, initialPath),
    onOpenTaskSession: (sessionId, titleHint, seedUserPrompt) => void openAgentChildSession(sessionId, titleHint, seedUserPrompt),
    onOpenToolFile: (target) => void openToolFileInRightPane(target),
    onOpenBrowserUrl: (url) => openUrlInBrowserPane(url),
    onOpenRefLink: (href) => openLibraryRefLink(href),
    onPreviewImageGroup: (images, index) => setAgentPreviewImage({ images, index }),
    onCopyAttachmentUri: (uri) => void copyText(uri),
  };
  const agentStreamActions = useMemo<AgentPaneStreamActions>(() => ({
    onOpenTurnDiff: (files, turnIndex, initialPath) => agentStreamActionsRef.current!.onOpenTurnDiff(files, turnIndex, initialPath),
    onOpenTaskSession: (sessionId, titleHint, seedUserPrompt) => agentStreamActionsRef.current!.onOpenTaskSession(sessionId, titleHint, seedUserPrompt),
    onOpenToolFile: (target) => agentStreamActionsRef.current!.onOpenToolFile(target),
    onOpenBrowserUrl: (url) => agentStreamActionsRef.current!.onOpenBrowserUrl(url),
    onOpenRefLink: (href) => openLibraryRefLink(href),
    onPreviewImageGroup: (images, index) => agentStreamActionsRef.current!.onPreviewImageGroup(images, index),
    onCopyAttachmentUri: (uri) => agentStreamActionsRef.current!.onCopyAttachmentUri(uri),
  }), []);

  // 面板离散宽度状态（sid → compact/tabs 双阈值布尔）。测量源=面板内容容器的原生
  // ResizeObserver（react-resizable-panels 的 onResize 回调实测不触发，弃用）。
  // RO 回调拖拽期高频连续，必须离散化后再进 state：双布尔都与现有值相等时返 prev
  // 同引用，跨阈值翻转才 commit——原始宽度直接入 state 会造成拖拽期每帧全量 App
  // 重渲染（17k 行 commit 成本）。
  const [panelCompactBySid, setPanelCompactBySid] = useState<Map<string, { compact: boolean; tabs: boolean }>>(new Map());
  const notePanelWidth = useCallback((sid: string, width: number) => {
    const compact = width < COMPACT_PANEL_MIN_WIDTH;
    const tabs = width < COMPACT_PANEL_TAB_WIDTH;
    setPanelCompactBySid((prev) => {
      const prior = prev.get(sid);
      if (prior && prior.compact === compact && prior.tabs === tabs) return prev;
      const draft = new Map(prev);
      draft.set(sid, { compact, tabs });
      return draft;
    });
  }, []);
  const panelWidthObserversRef = useRef<Map<string, { ro: ResizeObserver; node: HTMLElement }>>(new Map());
  const bindPanelWidthRef = useCallback((sid: string, node: HTMLElement | null) => {
    const known = panelWidthObserversRef.current.get(sid);
    if (node && known && known.node === node) return;
    if (known) {
      known.ro.disconnect();
      panelWidthObserversRef.current.delete(sid);
    }
    if (!node) {
      // detach 信号。铁律：这里绝不 setState——inline ref callback 每次渲染都先 detach
      // 再 attach，null 分支若 delete state 会与 attach 分支的 report 合成新 Map 引用，
      // 每渲染必 commit = Maximum update depth 死循环。残留 entry 无害（派生只查在册
      // 面板），面板重开时 attach 的首测会覆盖。
      return;
    }
    const report = (width: number) => {
      if (width > 0) notePanelWidth(sid, width);
    };
    report(node.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) report(entry.contentRect.width);
    });
    ro.observe(node);
    panelWidthObserversRef.current.set(sid, { ro, node });
  }, [notePanelWidth]);

  // tab 模式：所有面板都窄于可读下限时整体退化（单面板永远不需要）。未测面板（mount
  // 首帧）不进 tab 模式，等 onResize 校正——避免初始闪 tab。
  const agentTabsMode = useMemo(() => {
    if (displayAgentPanels.length < 2) return false;
    for (const sid of displayAgentPanels) {
      if (!panelCompactBySid.get(sid)?.tabs) return false;
    }
    return true;
  }, [displayAgentPanels, panelCompactBySid]);

  // tab 模式退出探测：tabs 渲染下 ResizablePanel 不存在、onResize 无来源，改监听窗口
  // resize（低频）读宿主实宽——均宽回到可读下限即重置状态，并排渲染后面板 RO 重新接管。
  const agentTabsHostRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!agentTabsMode) return;
    const onWindowResize = () => {
      const host = agentTabsHostRef.current;
      if (!host) return;
      if (host.clientWidth / displayAgentPanels.length >= COMPACT_PANEL_TAB_WIDTH) {
        setPanelCompactBySid(new Map());
      }
    };
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, [agentTabsMode, displayAgentPanels]);

  function agentPaneFor(panelSid: string, forceNormalDensity = false) {
    const view = agentPanelViews[panelSid];
    if (!view) return null;
    // 紧凑密度（宽度驱动）：正文贴边、标尺/进度轨让位（90px 保留区会把 1/3 宽面板挤成细条）。
    // tab 模式的全宽面板 forceNormalDensity：并排期残留的 compact 态不适用于全宽。
    // 未测面板（bindPanelWidthRef 首测前）沿用面板数做种子。
    const compact = forceNormalDensity
      ? false
      : (panelCompactBySid.get(panelSid)?.compact ?? (displayAgentPanels.length > 1));
    return (
      <AgentPane
        view={view}
        compact={compact}
        theme={theme}
        appText={appText}
        navigatorStyle={generalSettings.navigatorStyle}
        navigatorSide={generalSettings.navigatorSide}
        navigatorScope={generalSettings.navigatorScope}
        rightDrawerOpen={rightDrawerOpen}
        showSessionProgressBar={generalSettings.showSessionProgressBar}
        agentSideRailTodos={agentSideRailTodos}
        agentSideRailTodoProgress={agentSideRailTodoProgress}
        turnManifest={turnManifestBySession[view.sid] || EMPTY_TURN_MANIFEST}
        serverMessageIdByLocalId={agentServerMessageIdByLocalId}
        detailsByMessageId={agentDetailsByMessageId}
        livePartsByServerMessageId={agentLivePartsByServerMessageId}
        detailsLoadingByMessageId={agentDetailsLoadingByMessageId}
        detailsErrorByMessageId={agentDetailsErrorByMessageId}
        showReasoningSummaries={generalSettings.showReasoningSummaries}
        shellToolPartsExpanded={generalSettings.shellToolPartsExpanded}
        editToolPartsExpanded={generalSettings.editToolPartsExpanded}
        locateScrollMessageId={locateScrollMessageId}
        locateNonce={locateNonce}
        highlightKeyword={highlightKeyword}
        composer={agentComposerFor(view)}
        streamActions={agentStreamActions}
        openers={{
          onOpenWorkspacePath: onOpenWorkspacePathStable,
          onOpenWorkspaceDirectory: onOpenWorkspaceDirectoryStable,
          onOpenLocalDirectory: onOpenLocalDirectoryStable,
          onOpenAttachment: onOpenAttachmentStable,
        }}
        live={{
          isFocused: view.isFocused,
          agentThreadRefBySessionRef,
          agentThreadRef,
          loadOlderAgentHistory,
          handleAgentAtBottomChange,
          updateAgentViewportTodos,
          clearLocateRequest,
          jumpAgentToLatest,
          setFocusedAgentSession,
        }}
      />
    );
  }

  const centerPane = (() => {
    // 各列首面板的扁平 index（列优先前缀和），供关闭按钮定位。
    const colStarts: number[] = [];
    let flatAcc = 0;
    // 行内标题条（拖拽把手+关闭按钮）仅多面板渲染；单面板由外层标题带承担。
    const multiPane = displayAgentPanels.length > 1;
    for (const col of displayAgentPanelColumns) {
      colStarts.push(flatAcc);
      flatAcc += col.length;
    }
    return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      {/* 拖拽落点指示框：单例 fixed 元素，拖动中由 positionAgentPanelDropHint 直写
          style（零 React 渲染）；边缘带半区框=dock 四向，中央全框=交换（dockview 同款），
          位置走 transition 让指示框在相邻目标间平滑滑动（dockview anchored overlay 同款）。 */}
      <div
        ref={agentPanelDropHintRef}
        aria-hidden
        className="pointer-events-none fixed z-[3000] rounded-md border-2 border-primary/60 bg-primary/10 transition-[opacity,left,top,width,height] duration-150 ease-out"
        style={{ opacity: 0 }}
      />
      {/* 恒定元素类型：单面板与多面板共用同一棵 PanelGroup 子树。关闭面板 2→1 时
          存活面板的消息流/输入框整树原位保留，不再因三元换分支整树卸载重建
          （关闭面板卡顿主元凶：commit 阶段同步不可分片）。单面板不渲染行内
          标题条（multiPane 门控），视觉与旧单面板路径一致。 */}
      {/* tab 模式：所有面板都窄于可读下限时的整体退化（VS Code 编辑器组语义）——
          一个全宽面板 + 顶部 tab 条（active=聚焦面板，点击切聚焦、× 关面板）；
          数据层列布局不动，拖宽窗口 / 关面板到 1 个即恢复并排。 */}
      {/* 两层列布局（VS Code 编辑器组同款）：外层列左右并排，列内面板上下堆叠。
          拖拽停靠（左右=旁新列 / 上下=同列内目标面板上/下，与指示框所见一致）
          由 dockAgentPanelColumns 在列数组上完成。 */}
      {multiPane && agentTabsMode ? (
        <div ref={agentTabsHostRef} className="flex h-full min-h-0 flex-1 flex-col">
          <div className="flex h-9 min-w-0 shrink-0 items-stretch overflow-x-auto border-b border-border/60">
            {displayAgentPanels.map((tabSid, flatIdx) => {
              const tabView = agentPanelViews[tabSid];
              const tabRaw = tabView?.session?.title || (tabView?.isDraft ? appText.newSession : "会话摘要");
              const tabTitle = clipAgentSessionTitle(tabRaw) || tabRaw;
              const tabActive = tabSid === activeAgentSessionId;
              return (
                <div
                  key={tabSid || `tab-${flatIdx}`}
                  onClick={() => setFocusedAgentSession(tabSid)}
                  className={cn(
                    "group/tab flex min-w-0 max-w-[220px] flex-1 cursor-pointer select-none items-center gap-1 border-r border-border/40 pl-4 pr-1.5 text-[13px]",
                    tabActive ? "bg-muted/40 text-foreground" : "text-muted-foreground hover:bg-muted/30"
                  )}
                  title={tabTitle}
                >
                  <span className="min-w-0 flex-1 truncate leading-5">{tabTitle}</span>
                  <Button
                    className="size-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                    variant="ghost"
                    size="icon"
                    aria-label="关闭此面板"
                    title="关闭此面板"
                    onClick={(event) => {
                      event.stopPropagation();
                      closeAgentPanel(flatIdx);
                    }}
                  >
                    <CloseIcon className="size-3.5" />
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="min-h-0 flex-1">
            {agentPaneFor(
              displayAgentPanels.includes(activeAgentSessionId) ? activeAgentSessionId : displayAgentPanels[0],
              true
            )}
          </div>
        </div>
      ) : (
      <ResizablePanelGroup
          id="agent-session-columns"
          orientation="horizontal"
          className="h-full min-h-0 flex-1"
        >
          {displayAgentPanelColumns.map((col, colIdx) => (
            <Fragment key={`agent-panel-col-${colIdx}`}>
              {colIdx > 0 ? <ResizableHandle className="w-px bg-border/60" /> : null}
              <ResizablePanel
                // 尺寸约束仅在多列时有意义：单列独占时 85% 上限会把面板压小留空。
                minSize={displayAgentPanelColumns.length > 1 ? "18%" : undefined}
                maxSize={displayAgentPanelColumns.length > 1 ? "85%" : undefined}
                className="flex h-full min-h-0 min-w-0 flex-col"
              >
                <ResizablePanelGroup
                  id={`agent-session-stack-c${colIdx}`}
                  orientation="vertical"
                  className="h-full min-h-0 flex-1"
                >
                  {col.map((panelSid, rowIdx) => {
                    const index = colStarts[colIdx] + rowIdx;
                    const view = agentPanelViews[panelSid];
                    const rawTitle = view?.session?.title || (view?.isDraft ? appText.newSession : "会话摘要");
                    const title = clipAgentSessionTitle(rawTitle) || rawTitle;
                    const dragKey = panelSid || "draft";
                    return (
                      // 槽位键+槽位 id（内容=props）：切会话是「同一窗格换显示的会话」，面板子树
                      // （消息流/Lenis/输入框）必须原位复用——sid 键会把整个面板实例卸载重建
                      // （Lenis 重挂+数千行 DOM+全量 markdown 解析）=「切会话卡得很」主元凶。
                      // 拖拽/dock 不依赖 React key（快照走 data-agent-panel-slot，事件闭包持 sid）；
                      // 代价=列内关闭上方面板时下方面板换槽重挂（多面板堆叠才触发，罕见）。
                      <Fragment key={`agent-panel-slot-${colIdx}-${rowIdx}`}>
                        {rowIdx > 0 ? <ResizableHandle className="bg-border/60" /> : null}
                        <ResizablePanel
                          id={`agent-panel-slot-${colIdx}-${rowIdx}`}
                          minSize="20%"
                          maxSize="85%"
                          data-agent-panel-col={colIdx}
                          data-agent-panel-row={rowIdx}
                          data-agent-panel-slot=""
                          // overflow 由 ResizablePanel 封装 + layout.css [data-panel] 双保险收口
                          // （库外壳写死 visible，单靠 className 挡不住长会话顶窗）。
                          className="relative flex h-full min-h-0 min-w-0 flex-col"
                          onPointerDownCapture={() => setFocusedAgentSession(panelSid)}
                        >
                          {/* 拖拽重排/停靠用 Pointer Events 自实现（5px 阈值区分点击/拖动）：
                              Tauri v2 macOS 默认 dragDropEnabled 会吞掉 WKWebView 的 HTML5
                              DnD 事件，应用内重排不能走 draggable/dataTransfer。
                              外层必须是 div 而非 button：内嵌关闭按钮后（button 嵌 button 非法）
                              且 onPointerDown setPointerCapture 会把后续 click 重定向到捕获元素，
                              关闭按钮的 onClick 永远收不到（面板关不掉的根因）。 */}
                          {multiPane ? (
                          <div
                            onPointerDown={(event) => {
                              if (event.button !== 0) return;
                              // 按下点落在子交互件（关闭按钮）上时不作拖拽把手、不捕获指针，
                              // 否则该按钮的 click 被指针捕获吞掉。
                              const target = event.target instanceof Element ? event.target : null;
                              if (target && target.closest("button")) return;
                              // 阻止浏览器默认的文本选择/原生拖选启动（pointer capture 不拦默认行为）。
                              event.preventDefault();
                              agentPanelDragRef.current = {
                                sid: dragKey,
                                started: false,
                                startX: event.clientX,
                                startY: event.clientY,
                                rects: [],
                                srcSlot: null,
                                lastHit: null,
                                ghost: null,
                                escapeHandler: null,
                              };
                              event.currentTarget.setPointerCapture(event.pointerId);
                            }}
                            onPointerMove={(event) => {
                              const drag = agentPanelDragRef.current;
                              if (!drag || drag.sid !== dragKey) return;
                              if (!drag.started) {
                                if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
                                drag.started = true;
                                agentPanelDragSuppressClickRef.current = true;
                                // 真正开始拖拽才快照面板 rect（dnd-kit 的 shape 注册模式）：
                                // 此后 pointermove 只做纯数学，零 DOM 读、零 React 渲染。
                                drag.rects = snapshotAgentPanelRects();
                                drag.srcSlot = agentPanelSlotAtFlatIndex(
                                  agentPanelColumnsRef.current,
                                  flatAgentPanelColumns(agentPanelColumnsRef.current).indexOf(drag.sid)
                                );
                                setPanelDragGlobalStyles(true);
                                // 幽灵跟随指针（dockview PointerGhost 同款），提升「拖的是什么」的感知。
                                drag.ghost = startAgentPanelDragGhost(event.currentTarget, event.clientX, event.clientY);
                                // Escape 取消（pragmatic-drag-and-drop 官方手势；HTML5 DnD 浏览器自带，
                                // Pointer Events 自实现必须自己补）。
                                const onEscapeKey = (ev: KeyboardEvent) => {
                                  if (ev.key !== "Escape") return;
                                  ev.preventDefault();
                                  agentPanelDragRef.current = null;
                                  abortAgentPanelDrag(drag, agentPanelDropHintRef.current);
                                };
                                window.addEventListener("keydown", onEscapeKey);
                                drag.escapeHandler = onEscapeKey;
                              }
                              drag.ghost?.style.setProperty(
                                "transform",
                                `translate3d(${event.clientX + 14}px, ${event.clientY + 14}px, 0)`
                              );
                              const hit = agentPanelHitFromRects(drag.rects, event.clientX, event.clientY, drag.srcSlot);
                              const prev = drag.lastHit;
                              const hitChanged =
                                (hit?.slot.row !== prev?.slot.row)
                                || (hit?.slot.col !== prev?.slot.col)
                                || (hit?.zone !== prev?.zone)
                                || (!!hit !== !!prev);
                              if (hitChanged) {
                                drag.lastHit = hit;
                                positionAgentPanelDropHint(agentPanelDropHintRef.current, hit, drag.rects);
                              }
                            }}
                            onPointerUp={(event) => {
                              const drag = agentPanelDragRef.current;
                              agentPanelDragRef.current = null;
                              abortAgentPanelDrag(drag, agentPanelDropHintRef.current);
                              if (drag?.started) {
                                const hit = agentPanelHitFromRects(drag.rects, event.clientX, event.clientY, drag.srcSlot);
                                if (hit) {
                                  dockAgentPanel(drag.sid, hit.slot, hit.zone);
                                }
                              }
                            }}
                            onPointerCancel={() => {
                              const drag = agentPanelDragRef.current;
                              agentPanelDragRef.current = null;
                              abortAgentPanelDrag(drag, agentPanelDropHintRef.current);
                            }}
                            onClick={() => {
                              if (agentPanelDragSuppressClickRef.current) {
                                agentPanelDragSuppressClickRef.current = false;
                                return;
                              }
                              setFocusedAgentSession(panelSid);
                            }}
                            className={cn(
                              "flex h-9 min-w-0 shrink-0 cursor-grab select-none items-center gap-2 overflow-hidden border-b border-border/60 pl-4 pr-2 text-left active:cursor-grabbing",
                              // 聚焦面板标题行=dockview/VS Code active tab 同款双信号：底色抬升+文字提亮；非聚焦压灰。
                              panelSid === activeAgentSessionId ? "bg-muted/40" : "bg-background"
                            )}
                            style={
                              // 最左面板头左端给 fixed 开关按钮（窗口 x108~172）让位——仅侧栏
                              // 收起时按钮才压在 editor 左缘上；展开态标题保持原起点。
                              // 其余面板头不受影响。
                              headerToggleReserved && colIdx === 0 && rowIdx === 0
                                ? { paddingLeft: AGENT_HEADER_TOGGLE_RESERVED }
                                : undefined
                            }
                          >
                            {view?.busy ? (
                              /* 执行态=标题文字扫光（会话内同款语言）：浅 zinc 底+海洋青、深亮灰底+金。 */
                              <ShimmerText
                                text={title}
                                className={cn(
                                  "block! min-w-0 flex-1 truncate text-[13px] font-medium leading-5",
                                  theme === "dark"
                                    ? "[--shimmer-base:#d4d4d8] [--shimmer-highlight:#fbbf24]"
                                    : "[--shimmer-base:#3f3f46] [--shimmer-highlight:#0891b2]"
                                )}
                              />
                            ) : (
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate text-[13px] font-medium leading-5",
                                  panelSid === activeAgentSessionId ? "text-foreground" : "text-muted-foreground"
                                )}
                                title={title}
                              >
                                {title}
                              </span>
                            )}
                            <Button
                              className="size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                              variant="ghost"
                              size="icon"
                              aria-label="关闭此面板"
                              title="关闭此面板"
                              onClick={(event) => {
                                event.stopPropagation();
                                closeAgentPanel(index);
                              }}
                            >
                              <CloseIcon className="size-3.5" />
                            </Button>
                          </div>
                          ) : null}
                          <div
                            className="min-h-0 flex-1 overflow-hidden"
                            ref={(node) => bindPanelWidthRef(panelSid, node)}
                          >
                            {agentPaneFor(panelSid)}
                          </div>
                        </ResizablePanel>
                      </Fragment>
                    );
                  })}
                </ResizablePanelGroup>
              </ResizablePanel>
            </Fragment>
          ))}
        </ResizablePanelGroup>
      )}
      {showAgentDebugLog ? (
        <Card className="mx-2.5 mb-2.5 overflow-hidden rounded-lg">
          <CardHeader className="flex min-h-8 flex-row items-center justify-between gap-2 border-b border-border/60 px-2 py-1.5">
            <CardTitle className="text-xs font-medium">Giteam Debug Log</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setAgentDebugLogs([])}>Clear</Button>
          </CardHeader>
          <CardContent className="p-0">
            <pre className="max-h-44 overflow-auto bg-muted/35 p-2 font-mono text-xs leading-relaxed text-foreground">{agentDebugLogs.length === 0 ? "No logs yet." : agentDebugLogs.join("\n")}</pre>
          </CardContent>
        </Card>
      ) : null}
    </div>
    );
  })();

  const rightPane = (
    <RightSidebarPanel
      ref={agentRightPaneRef}
      variant={rightPaneTab === "changes" || rightPaneTab === "worktree" || rightPaneTab === "review" || rightPaneTab === "filePreview" || rightPaneTab === "turnDiff"
        ? "workspace"
        : rightPaneTab === "terminal"
          ? "terminal"
          : "default"}
    >
      {/* 空态选择器：右栏无激活页签时给出显式入口，不默认打开任何内容。 */}
      {rightPaneTab === "" ? (
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2.5 p-6">
          {([
            { tab: "review" as const, icon: FileDiff, title: "审查", desc: "按当前项目钉定改动审查，不随会话切换漂移" },
            { tab: "terminal" as const, icon: SquareTerminal, title: "终端", desc: "打开内置仓库终端" }
          ]).map(({ tab, icon: Icon, title, desc }) => (
            <button
              key={tab}
              type="button"
              onClick={() => openRightPane(tab)}
              className="group flex w-full max-w-[280px] flex-col items-start gap-0.5 rounded-lg border border-border bg-card px-4 py-3 text-left outline-none transition-colors hover:border-[color-mix(in_srgb,#8f8270_35%,var(--border))] hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Icon className="size-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                {title}
              </span>
              <span className="text-xs text-muted-foreground">{desc}</span>
            </button>
          ))}
        </div>
      ) : null}
      {rightPaneTab === "childSession" && agentChildSessionPanel ? (
        <Profiler id="wb-child" onRender={onBranchRender}><ChildSessionPanel
          state={agentChildSessionPanel}
          showReasoningSummaries={generalSettings.showReasoningSummaries}
          reasoningStreaming={agentChildSessionReasoningStreaming}
          onOpenToolFile={(target) => void openToolFileInRightPane(target)}
          onOpenBrowserUrl={(url) => openUrlInBrowserPane(url)}
        /></Profiler>
      ) : null}
      {visitedRightTabs.has("browser") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "browser" && "hidden")}
          aria-hidden={rightPaneTab !== "browser"}
        >
          <Profiler id="wb-browser" onRender={onBranchRender}><BrowserPanel url={browserPaneUrl} active={rightPaneTab === "browser"} /></Profiler>
        </div>
      ) : null}
      {rightPaneTab === "remoteRepos" ? (
        selectedRemoteRepo ? (
          remoteRepoResourceMode ? (
            remoteRepoResourceMode === "workspace" ? (
              <RemoteRepoWorkspacePanel
                key={`${selectedRemoteRepo.id}:${selectedRemoteRepoRef}`}
                repo={selectedRemoteRepoWithRef || selectedRemoteRepo}
                onBack={() => {
                  setRemoteRepoResourceMode(null);
                  setActiveRemoteWorkspaceSession(null);
                }}
                initialSession={selectedRemoteWorkspaceSession}
                onSessionChange={rememberRemoteWorkspaceSession}
                onSessionUnavailable={() => {
                  setActiveRemoteWorkspaceSession(null);
                  void refreshRemoteRepoServerState(selectedRemoteRepo.id, true);
                }}
              />
            ) : (
              <RemoteRepoCodeResourcePanel
                repo={selectedRemoteRepoWithRef || selectedRemoteRepo}
                mode={remoteRepoResourceMode}
                selectedRef={selectedRemoteRepoRef}
                onSelectBranch={(branchName) => {
                  setRemoteRepoSelectedRefs((current) => ({ ...current, [selectedRemoteRepo.id]: branchName }));
                  setRemoteRepoResourceMode(null);
                }}
                onBack={() => setRemoteRepoResourceMode(null)}
              />
            )
          ) : (
            <RemoteRepoOverview
              repo={selectedRemoteRepoWithRef || selectedRemoteRepo}
              branches={selectedRemoteRepoBranches}
              branchesBusy={selectedRemoteRepoBranchesBusy}
              branchError={selectedRemoteRepoBranchError}
              selectedRef={selectedRemoteRepoRef}
              gitNexusBusy={Boolean(remoteRepoGitNexusBusyKey)}
              currentProjectLinked={Boolean(currentProjectId) && selectedRemoteRepo.linkedProjectIds.includes(currentProjectId)}
              notice={remoteRepoNotice}
              onBack={() => {
                setSelectedRemoteRepoId("");
                setRemoteRepoResourceMode(null);
                setActiveRemoteWorkspaceSession(null);
                setRemoteRepoNotice("");
              }}
              onSelectBranch={(branchName) => setRemoteRepoSelectedRefs((current) => ({ ...current, [selectedRemoteRepo.id]: branchName }))}
              onRepoHeadGraphStatus={() => void runRemoteRepoHeadGraph(selectedRemoteRepo, selectedRemoteRepoRef, false)}
              onRepoHeadGraphAnalyze={() => void runRemoteRepoHeadGraph(selectedRemoteRepo, selectedRemoteRepoRef, true)}
              onAction={handleRemoteRepoAction}
              onSync={() => void syncRemoteRepo(selectedRemoteRepo.id)}
            />
          )
        ) : (
          <RemoteRepoCatalog
            repos={remoteReposWithServerState}
            currentProjectId={currentProjectId}
            loading={remoteRepoLoading}
            error={remoteRepoLoadError}
            refreshing={remoteRepoLoading}
            onBack={() => closeRightPaneTab("remoteRepos")}
            onOpenRepo={openRemoteRepo}
            onImport={openRemoteRepoImport}
            onReload={() => void reloadRemoteRepoConnections()}
            onEditRepo={openRemoteRepoEdit}
            onSyncRepo={(repo) => void syncRemoteRepo(repo.id)}
            onRemoveRepo={setRemoteRepoPendingRemoval}
            onTogglePin={(repo) => void toggleRemoteRepoPinned(repo)}
          />
        )
      ) : null}

      {visitedRightTabs.has("worktree") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "worktree" && "hidden")}
          aria-hidden={rightPaneTab !== "worktree"}
        >
        <div className="flex h-full min-h-0 w-full overflow-hidden">
          <Profiler id="wb-worktree" onRender={onBranchRender}><GitTreeTopologyPanel
            defaultSidebarSize={gitTreeSidebarSize}
            selectedRepo={selectedRepo}
            linkedWorktrees={linkedWorktrees}
            branchParentMap={branchParentMap}
            branches={branches}
            commitGraph={commitGraph}
            worktreeOverview={worktreeOverview}
            selectedBranch={selectedBranch}
            topologySelectionId={topologySelectionId}
            worktreeParentMap={worktreeParentMap}
            commits={commits}
            selectedCommit={selectedCommit}
            collapsedBranchIds={collapsedBranchIds}
            selectedExplain={selectedExplain}
            selectedWorktreePath={selectedWorktreePath}
            busy={busy}
            onRefresh={() => void refreshScm()}
            onChooseBranch={(branchName) => void chooseBranch(branchName)}
            onCheckoutBranch={(branchName) => void checkoutBranchFromTopology(branchName)}
            onSelectCommit={setSelectedCommit}
            onSelectTopology={setTopologySelectionId}
            onOpenDetailContext={() => setDetailTab("context")}
            onOpenBranchMenu={(x, y, nodeId) => setTopologyContextMenu({ x, y, nodeId })}
            onOpenCommitMenu={(x, y, commit, branch) => setCommitContextMenu({ x, y, sha: commit.sha, branch, subject: commit.subject })}
            onHoverCommit={(x, y, commit, branch) => setCommitHoverCard({ x, y, sha: commit.sha, branch, subject: commit.subject, author: commit.author, date: commit.date })}
            onMoveCommitHover={(x, y, sha) => setCommitHoverCard((prev) => prev?.sha === sha ? { ...prev, x, y } : prev)}
            onClearCommitHover={() => setCommitHoverCard(null)}
            onToggleBranchCollapse={(treeKey) => setCollapsedBranchIds((prev) => {
              const next = new Set(prev);
              if (next.has(treeKey)) next.delete(treeKey);
              else next.add(treeKey);
              return next;
            })}
            onOpenCommitWorktreeDialog={openCommitWorktreeDialog}
            onInspectCommit={(sha) => void inspectCommitFromTopology(sha)}
            onOpenTopologyCreateDialog={openTopologyCreateDialog}
            onSelectWorktree={setSelectedWorktreePath}
            onOpenWorktreeMenu={(x, y, path) => setWorktreeContextMenu({ x, y, path })}
            onActivateWorktree={(path) => void activateLinkedWorktree(path)}
            onSidebarSizeChange={setGitTreeSidebarSize}
          /></Profiler>
        </div>
        </div>
      ) : null}

      {visitedRightTabs.has("changes") || visitedRightTabs.has("review") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "changes" && rightPaneTab !== "review" && "hidden")}
          aria-hidden={rightPaneTab !== "changes" && rightPaneTab !== "review"}
        >
        <Profiler id="wb-changes" onRender={onBranchRender}><GitChangesPanel
          branchName={worktreeOverview.branch || selectedBranch || "no branch"}
          changesSidebarWidth={changesSidebarWidth}
          isResizing={draggingSplit?.kind === "changes"}
          changeStats={worktreeChangeStats}
          lineStats={{ added: worktreeOverview.addedLines, deleted: worktreeOverview.deletedLines }}
          entries={worktreePatchStreamEntries}
          patchByPath={worktreePatchByPath}
          stagedTree={stagedTree}
          unstagedTree={unstagedTree}
          expandedDirs={expandedWorktreeDirs}
          selectedFile={selectedWorktreeFile}
          selectedEntry={selectedWorktreeEntry}
          selectedContent={selectedWorktreeContent}
          viewMode={selectedWorktreeViewMode}
          committing={committing}
          pushing={pushing}
          gitOperationLabel={gitOperationLabel}
          commitMenuAvailable={commitMenuAvailable}
          syncAhead={worktreeOverview.ahead}
          syncBehind={worktreeOverview.behind}
          stagingFile={stagingFile}
          unstagingFile={unstagingFile}
          discardingFile={discardingFile}
          discardingAll={discardingAll}
          theme={theme}
          onToggleStageAll={() => void handleToggleStageAll()}
          onOpenDiscardAllConfirm={openDiscardAllConfirm}
          onCommit={() => {
            setCommitDialogAction("commit");
          }}
          onCommitAndPush={() => {
            setCommitDialogAction("commitPush");
          }}
          onCommitAndSync={() => {
            setCommitDialogAction("commitSync");
          }}
          onSync={() => void handleGitSync()}
          onPatchWindowChange={handleWorktreePatchWindowChange}
          onToggleDir={toggleWorktreeDir}
          onOpenFile={(path) => {
            setSelectedWorktreeLine(undefined);
            setSelectedWorktreeViewMode("auto");
            void refreshSelectedWorktreePatch(path);
          }}
          onStageFile={(path) => void handleStageFile(path)}
          onUnstageFile={(path) => void handleUnstageFile(path)}
          onStagePaths={(paths, label) => void handleStagePaths(paths, label)}
          onUnstagePaths={(paths, label) => void handleUnstagePaths(paths, label)}
          onDiscardFile={(path, isUntracked) => void handleDiscardChanges(path, isUntracked)}
          onDiscardEntries={(entries, label) => void handleDiscardEntries(entries, label)}
          onCopyText={(text) => void copyText(text)}
          onBeginResize={(clientX) => beginSplitDrag("changes", clientX)}
        /></Profiler>
        </div>
      ) : null}

      {/* 文件预览页签：附件卡/工作区文档/office 实时预览的独立渲染面，
          与 git 面板零状态交集（visited 懒保活同 browser/terminal 模式）。 */}
      {rightFilePreviewPane && visitedRightTabs.has("filePreview") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "filePreview" && "hidden")}
          aria-hidden={rightPaneTab !== "filePreview"}
        >
          <Profiler id="wb-file-preview" onRender={onBranchRender}><FilePreviewPanel
            previewPath={rightFilePreviewPane.path}
            displayName={rightFilePreviewPane.label}
            content={rightFilePreviewPane.content}
            canRestorePreviousVersion={rightFilePreviewPane.officeRestoreCount > 0}
            onRestorePreviousVersion={() => void restoreOfficePreviousVersion(rightFilePreviewPane.path)}
            onRequestModify={(previewPath, previewContent) => {
              const fileName = previewPath.split(/[\\/]/).filter(Boolean).pop() || previewPath;
              const base64 = (previewContent.dataBase64 || "").trim();
              const mime = previewContent.mime || "application/octet-stream";
              // 请求修改必须把文件真实绑定给模型：本地源路径优先；纯 base64 走 composer 既有发送管线。
              const attachment: AgentAttachment = {
                id: `file-${makeId()}`,
                kind: "file",
                filename: fileName,
                mime,
                dataUrl: base64 ? `data:${mime};base64,${base64}` : "",
                sourcePath: rightFilePreviewPane.path
              };
              appendAgentAttachments([attachment]);
              setAgentDraftText(`请修改附件「${fileName}」，完成后说明改动点。`, { focus: true });
            }}
            onDownload={(base64, fileName, attachmentMime) => downloadAttachmentCopy(base64, fileName, attachmentMime)}
            onOpenExternal={() => {
              void invoke("open_local_path", { path: rightFilePreviewPane.path }).catch((error) => {
                setError(String(error));
                setMessage("打开文件失败");
              });
            }}
            onCopyPath={(copiedPath) => void copyText(copiedPath)}
            onCollapse={() => setRightDrawerOpen(false)}
            className="rounded-none border-0"
          /></Profiler>
        </div>
      ) : null}

      {/* 回合改动页签：消息流回合汇总卡片的独立查看面（不再整面板寄宿变更页签）。 */}
      {rightTurnDiffPane && visitedRightTabs.has("turnDiff") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "turnDiff" && "hidden")}
          aria-hidden={rightPaneTab !== "turnDiff"}
        >
          <Profiler id="wb-turn-diff" onRender={onBranchRender}><TurnDiffViewer
            key={rightTurnDiffPane.initialPath || "__default__"}
            files={rightTurnDiffPane.files}
            title={rightTurnDiffPane.label}
            initialPath={rightTurnDiffPane.initialPath}
            onExit={closeTurnDiffPane}
          /></Profiler>
        </div>
      ) : null}

      {visitedRightTabs.has("terminal") ? (
        <div
          className={cn("h-full min-h-0", rightPaneTab !== "terminal" && "hidden")}
          aria-hidden={rightPaneTab !== "terminal"}
        >
        <Suspense fallback={null}>
        <Profiler id="wb-terminal" onRender={onBranchRender}><TerminalPanel
          tabs={terminalTabs}
          activeTabId={activeTerminalTabId}
          activeTab={activeTerminalTab}
          sidebarVisible={terminalSidebarVisible}
          theme={theme}
          onToggleSidebar={() => setTerminalSidebarVisible((visible) => !visible)}
          onCreateTab={createTerminalTab}
          onCloseTab={closeTerminalTab}
          onSelectTab={setActiveTerminalTabId}
          onClearActiveTab={async () => {
            if (!selectedRepo || !activeTerminalTab) return;
            await clearRepoTerminalSession(selectedRepo.path, activeTerminalTab.id);
            terminalSeqRef.current[activeTerminalTab.id] = 0;
            updateTerminalTabById(activeTerminalTab.id, { seq: 0, output: "" });
          }}
          onInput={sendTerminalData}
          onResize={async (tabId, cols, rows) => {
            if (!selectedRepo) return;
            try {
              await resizeRepoTerminalSession(selectedRepo.path, cols, rows, tabId);
            } catch {
              // 面板隐藏或 tty 未就绪时忽略
            }
          }}
        />
        </Profiler></Suspense>
        </div>
      ) : null}

      <RemoteRepoFormDialog
        open={remoteRepoFormTarget !== undefined}
        repo={remoteRepoFormTarget || null}
        busy={remoteRepoMutationBusy}
        error={remoteRepoMutationError}
        onOpenChange={(open) => {
          if (!open && !remoteRepoMutationBusy) {
            setRemoteRepoFormTarget(undefined);
            setRemoteRepoMutationError("");
          }
        }}
        onSubmit={(values) => void submitRemoteRepoForm(values)}
      />
      <RemoteRepoRemoveDialog
        repo={remoteRepoPendingRemoval}
        busy={remoteRepoMutationBusy}
        onOpenChange={(open) => {
          if (!open && !remoteRepoMutationBusy) setRemoteRepoPendingRemoval(null);
        }}
        onConfirm={() => void confirmRemoteRepoRemoval()}
      />
    </RightSidebarPanel>
  );

  const rightSidebarPanel = (
    <RightSidebar
      openTabs={rightOpenTabs}
      activeTab={rightPaneTab}
      tabLabels={{
        changes: appText.changes,
        worktree: appText.worktree,
        // 审查打开期间 gitPaneRepo 即钉定项目（不变式），标签直接亮出锚定的项目名。
        review: gitPaneRepo ? `审查 · ${gitPaneRepo.name}` : "审查",
        terminal: appText.terminal,
        remoteRepos: "远程仓库",
        skills: appText.skills,
        browser: "浏览器",
        assetGraph: "记忆",
        // 文件预览页签：label 用展示名（文件名/相对路径），胶囊已有 truncate。
        filePreview: rightFilePreviewPane?.label || "文件预览",
        turnDiff: rightTurnDiffPane?.label || "回合改动",
        childSession: childSessionPane?.title || "子任务",
      }}
      fileTabLabel={standaloneRightFileTab?.label}
      closeFileLabel={appText.closeFileView}
      closeTabLabel={appText.close}
      onSelectTab={selectRightPaneTab}
      onCloseTab={closeRightPaneTab}
      onCloseFileTab={closeRightFileView}
    >
      {rightPane}
    </RightSidebar>
  );

  const centerColClass = cn(
    "wb-col wb-col-center min-h-0 min-w-0 flex-1 overflow-hidden"
  );
  const editorShellClass = cn(
    "wb-editor-inner flex min-h-0 flex-1 flex-col overflow-hidden",
    conversationChrome
      ? // 对话：阅读面；会话栏 elev 由 wb-sidebar 承担
        "bg-background"
      : mainMode === "home"
        ? // 首页：底板本身，与导航空布同色，不抬起独立面板
          "bg-transparent"
        : // 设置/插件/自动化/记忆等：整页面板突出，阴影落在导航与内容侧；
          // 左圆角凹区透出侧栏延伸段（不露画布底板色）
          "relative z-[3] rounded-l-[14px] bg-background shadow-[var(--gt-elev-sidebar)]"
  );

  const controlBaseUrl = (() => {
    const custom = String(controlServerSettings.publicBaseUrl || "").trim();
    if (custom) return custom;
    const urls = controlAccessInfo?.localUrls || [];
    const lan = urls.find((u) => {
      const s = String(u || "").toLowerCase();
      return s && !s.includes("127.0.0.1") && !s.includes("localhost");
    });
    return (lan || urls[0] || "").trim();
  })();
  const controlPairCode = (controlAccessInfo?.pairCode || controlPairCodeInfo?.code || "").trim();
  const controlAuthNoAuth =
    Boolean(controlAccessInfo?.noAuth) ||
    normalizeControlAuthMode(controlServerSettings.authMode) === "none" ||
    normalizeControlPairMode(controlAccessInfo?.pairCodeTtlMode || controlServerSettings.pairCodeTtlMode) === "none";
  const controlPairPayload = controlBaseUrl
    ? JSON.stringify({
      baseUrl: controlBaseUrl,
      authMode: controlAuthNoAuth ? "none" : "pair_code",
      ...(controlAuthNoAuth ? {} : { pairCode: controlPairCode })
    })
    : "";
  const controlServiceEnabled = controlServerSettings.enabled;
  useEffect(() => {
    let cancelled = false;
    if (!controlPairPayload) {
      setControlPairQrUrl("");
      return () => {
        cancelled = true;
      };
    }
    void QRCode.toDataURL(controlPairPayload, {
      margin: 0,
      width: 240,
      errorCorrectionLevel: "M"
    }).then((dataUrl) => {
      if (!cancelled) setControlPairQrUrl(dataUrl);
    }).catch(() => {
      if (!cancelled) setControlPairQrUrl("");
    });
    return () => {
      cancelled = true;
    };
  }, [controlPairPayload]);
  const agentProviderPickerModelCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const provider of agentProviderPickerCandidates) {
      out[provider] = (agentModelsByProvider[provider] || []).length;
    }
    return out;
  }, [agentProviderPickerCandidates, agentModelsByProvider]);

  const settingsText = getSettingsText(generalSettings.language);
  const pluginDeps = [runtimeStatus.git, runtimeStatus.entire, runtimeStatus.giteam]
    .filter((dep): dep is RuntimeDependencyStatus => Boolean(dep));
  const runtimeBusy = runtimeChecking || Boolean(installingDep);
  const runtimeHeaderActionText =
    runtimeJob?.status === "running" && runtimeJob.action === "update"
      ? settingsText.updating
      : settingsText.installing;
  const pluginsScrollRef = useRef<HTMLDivElement | null>(null);
  // pluginsPage 是按 mainMode 条件挂载的：首帧 effect 时 ref 还是 null，
  // 必须把 mainMode 放进依赖，切到插件页后再真正创建 Lenis。
  useLenisWheelInertia(pluginsScrollRef, [mainMode]);

  const pluginsPage = (
    <motion.div
      key="plugins-editor"
      className={editorShellClass}
      initial={{ opacity: 0, x: 24 }}
      animate={mainMode === "plugins" ? { opacity: 1, x: [24, 0] } : { opacity: 0, x: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 36 }}
    >
      <div
        ref={pluginsScrollRef}
        className="gt-subtle-scrollbar h-full min-h-0 overflow-y-auto bg-background"
      >
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 px-[clamp(24px,3vw,32px)] py-[clamp(28px,5vh,44px)]">
          <PluginsSettingsSection
            repoPath={repoPath}
            dependenciesTitle={settingsText.dependencies}
            dependenciesDesc={settingsText.dependenciesDesc}
            installLabel={settingsText.install}
            runtimeHeaderActionText={runtimeHeaderActionText}
            pluginDeps={pluginDeps}
            runtimeBusy={runtimeBusy}
            checkingDeps={checkingDeps}
            installingDep={installingDep}
            installingElapsed={installingElapsed}
            runtimeJob={runtimeJob}
            onOpenRuntimeSetup={() => {
              setShowEnvSetup(true);
              const unchecked = [runtimeStatus.git, runtimeStatus.entire, runtimeStatus.giteam].some((d) => !d.checked);
              if (unchecked) void refreshRuntimeRequirements();
            }}
            onRunDependencyAction={(name, action) => void runDependencyAction(name, action, { showRuntimePanel: false })}
            skillsGroups={groupedAgentSkills.map((group) => ({
              name: group.name,
              description: group.description,
              items: group.items,
              removableItems: group.removableItems,
            }))}
            onSetSkillGroupEnabled={(group, enabled) => {
              const names = (group.items || [])
                .map((item) => String(item.name || "").trim())
                .filter(Boolean);
              if (names.length === 0) return;
              void Promise.all(names.map((name) => setAgentSkillEnabled(repoPath, name, enabled)))
                .then(() => refreshAgentSkills())
                .catch((cause) => setError(String(cause)));
            }}

            onRemoveSkillGroup={(group) => void removeAgentSkillGroup(group as AgentInstalledSkillGroup)}
            onBrowseMarketplace={() => {
              void invoke("open_external_url", { url: "https://skillsmp.com/zh/docs/api#authentication" });
            }}
            text={settingsText}
          />
        </div>
      </div>
    </motion.div>
  );

  const settingsPage = (
    <motion.div
      key="settings-editor"
      className={editorShellClass}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 36 }}
    >
          <SettingsDialog
            embedded
            theme={theme}
            repoPath={repoPath}
            initialSection={settingsInitialSection}
            runtimeStatus={runtimeStatus}
            onClose={() => void closeSettingsModal()}
            onToggleTheme={toggleTheme}
            onOpenRuntimeSetup={() => {
              setShowEnvSetup(true);
              const unchecked = [runtimeStatus.git, runtimeStatus.entire, runtimeStatus.giteam].some(
                (d) => !d.checked
              );
              if (unchecked) void refreshRuntimeRequirements();
            }}
            onOpenMobileControl={openMobileControlDialog}
            onOpenAgentApi={() => setShowAgentApiDialog(true)}
            onOpenModelManager={() => {
              setAgentProviderPickerProvider(
                parseModelRef(activeAgentModel || "")?.provider || agentModelProvider || ""
              );
              openSettingsPage("models");
            }}
            onOpenSkillsMarketplaceSettings={() => {
              void invoke("open_external_url", { url: "https://skillsmp.com/zh/docs/api#authentication" });
            }}
            generalSettings={generalSettings}
            onGeneralSettingsChange={(next) => {
              const nextPreset = parseAgentPermissionPreset(
                next.permissionPreset || permissionPresetFromAutoAccept(next.autoAcceptPermissions)
              );
              const normalized = {
                ...next,
                permissionPreset: nextPreset,
                autoAcceptPermissions: autoAcceptFromPermissionPreset(nextPreset),
                autoOpenChildSessionPane: next.autoOpenChildSessionPane !== false
              };
              setGeneralSettings(normalized);
              saveGeneralSettings(GENERAL_SETTINGS_KEY, AGENT_AUTO_ACCEPT_PERMISSIONS_KEY, normalized);
              if (nextPreset !== agentPermissionPreset) {
                setAgentPermissionPreset(nextPreset);
                if (activeAgentSessionId) {
                  void ensureSessionPermissionPreset(activeAgentSessionId, nextPreset);
                }
              }
            }}
            onCheckAppUpdate={() => {
              void (async () => {
                setAppUpdateState({ status: "checking" });
                const next = await checkAppUpdate();
                setAppUpdateState(next);
                if (next.status !== "available") return;
                if (generalSettings.updatesAutoInstall) {
                  await installAppUpdateNow({
                    currentVersion: next.currentVersion,
                    version: next.version,
                    notes: next.notes
                  });
                  return;
                }
                // 已在设置「关于」页时不叠弹窗，直接在页内下载安装，避免要点两次。
                if (!showSettings) {
                  setUpdateAvailablePrompt({
                    currentVersion: next.currentVersion,
                    version: next.version,
                    notes: next.notes
                  });
                  if (generalSettings.notificationsAgent) {
                    void showSettingsNotification(
                      "Update available",
                      `Giteam ${next.version} is ready to install`
                    );
                  }
                }
              })();
            }}
            onInstallAppUpdate={() => {
              void (async () => {
                const available =
                  appUpdateState.status === "available" || appUpdateState.status === "ready"
                    ? {
                        currentVersion: appUpdateState.currentVersion,
                        version: appUpdateState.version,
                        notes: appUpdateState.notes
                      }
                    : updateAvailablePrompt;
                if (!available) return;
                await installAppUpdateNow(available);
              })();
            }}
            appVersion={appVersion}
            appUpdateState={appUpdateState}
            onReopenUpdateCelebration={reopenUpdateCelebration}
            agentPort={agentServiceSettings.port}
            agentBusy={agentServiceSettingsBusy}
            onAgentPortChange={(port) => setAgentServiceSettings((prev) => ({ ...prev, port }))}
            onSaveAgentApi={() => void saveAgentServiceSettingsIfNeeded()}
            skillsmpApiKey={skillsmpApiKey}
            skillsmpApiKeyDraft={skillsmpApiKeyDraft}
            onSkillsmpApiKeyDraftChange={setSkillsmpApiKeyDraft}
            onSaveSkillsmpApiKey={() => {
              const next = skillsmpApiKeyDraft.trim();
              setSkillsmpApiKey(next);
              saveLocalString(SKILLSMP_API_KEY_STORAGE_KEY, next);
              setMessage(next ? "SkillsMP API Key saved" : "SkillsMP API Key cleared");
            }}
            onClearSkillsmpApiKey={() => {
              setSkillsmpApiKey("");
              setSkillsmpApiKeyDraft("");
              saveLocalString(SKILLSMP_API_KEY_STORAGE_KEY, "");
              setMessage("SkillsMP API Key cleared");
            }}
            uiZoom={uiZoom}
            codeFontSize={codeFontSize}
            onUiZoomChange={setUiZoom}
            onCodeFontSizeChange={setCodeFontSize}
            controlSettings={controlServerSettings}
            controlBusy={controlServerSettingsBusy}
            controlInstalled={true}
            onControlSettingsChange={(next) => setControlServerSettings((prev) => ({ ...prev, ...next }))}
            onSaveControlSettings={() => void saveControlServerSettingsIfNeeded()}
            controlConnectionUrl={controlBaseUrl}
            controlPairCode={controlPairCode}
            controlPairQrUrl={controlPairQrUrl}
            controlListeningPort={
              mobileServiceStatus?.listeningPort
              || controlAccessInfo?.port
              || 0
            }
            controlPortRemapped={Boolean(
              mobileServiceStatus?.portRemapped
              || (
                controlAccessInfo?.preferredPort
                && controlAccessInfo.port
                && controlAccessInfo.preferredPort !== controlAccessInfo.port
              )
            )}
            controlSettingsDirty={controlSettingsDirty}
            onRefreshControlPairCode={() => {
              void forceRefreshControlPairCode();
              void loadControlAccessInfo();
            }}
            onCopyControlUrl={() => {
              void navigator.clipboard.writeText(controlBaseUrl);
              setMessage("Control server URL copied");
            }}
            onMobileVisibilityChange={setSettingsMobileVisible}
            onToggleControlService={(enabled) => void toggleControlServiceEnabled(enabled)}
            remoteRepoServiceUrl={remoteRepoServiceSetting.effectiveUrl}
            remoteRepoServiceDraft={remoteRepoServiceDraft}
            remoteRepoServiceApiKeyDraft={remoteRepoServiceApiKeyDraft}
            remoteRepoServiceBusy={remoteRepoServiceBusy}
            remoteRepoServiceNotice={remoteRepoServiceNotice}
            onRemoteRepoServiceDraftChange={setRemoteRepoServiceDraft}
            onRemoteRepoServiceApiKeyDraftChange={setRemoteRepoServiceApiKeyDraft}
            onTestRemoteRepoService={() => void testConfiguredRemoteRepoService()}
            onSaveRemoteRepoService={() => void saveConfiguredRemoteRepoService()}
            onResetRemoteRepoService={() => {
              setRemoteRepoServiceDraft("");
              setRemoteRepoServiceApiKeyDraft("");
              void saveConfiguredRemoteRepoService("", "");
            }}
            runtimeChecking={runtimeChecking}
            checkingDeps={checkingDeps}
            installingDep={installingDep}
            installingElapsed={installingElapsed}
            runtimeJob={runtimeJob}
            onRunDependencyAction={(name, action) => void runDependencyAction(name, action, { showRuntimePanel: false })}
            onRefreshRuntime={() => void refreshRuntimeRequirements()}
            skillsContent={settingsSkillsContent}
            skillsCount={groupedAgentSkills.length}
            skillsLoading={agentSkillsLoading}
            onRefreshSkills={() => void refreshAgentSkills()}
            onSkillsVisible={() => {
              if (agentSkillsRepoPathRef.current !== repoPath) {
                agentSkillsRepoPathRef.current = repoPath;
                const cached = restoreCachedSkillsForRepo(repoPath);
                if (!cached) scheduleAfterInteraction(() => void refreshAgentSkills(), 220);
                return;
              }
              if (!agentSkillsLoading && !agentSkillsLoadedOnce) scheduleAfterInteraction(() => void refreshAgentSkills(), 220);
            }}
            modelsContent={renderAgentModelSettingsPanel()}
          />
    </motion.div>
  );

  /** 模型配置面板（设置页与 onboarding 首页共用）：集中维护所有 props，避免两处漂移。 */
  function renderAgentModelSettingsPanel() {
    return (
      <AgentProviderSettingsPanel
        providerSearch={agentProviderPickerSearch}
        modelSearch={agentProviderPickerModelSearch}
        providers={agentSettingsConfiguredProviders}
        selectedProvider={agentProviderPickerProvider}
        connectedProviders={agentConnectedProviders}
        providerNames={agentProviderNames}
        modelsByProvider={agentModelsByProvider}
        configuredModelsByProvider={agentConfiguredModelsByProvider}
        configuredModelNamesByProvider={agentConfiguredModelNamesByProvider}
        modelNamesByProvider={agentModelNamesByProvider}
        activeModel={activeAgentModel}
        hiddenModels={agentHiddenModels}
        enabledModels={agentEnabledModels}
        connectBusy={agentConnectBusy}
        connectProviderId={agentConnectProviderId}
        connectApiKey={agentConnectApiKey}
        connectBaseUrl={agentConnectBaseUrl}
        connectName={agentConnectCustomName}
        inlineAuthOpenFor={agentInlineAuthOpenFor}
        onProviderSearchChange={setAgentProviderPickerSearch}
        onModelSearchChange={setAgentProviderPickerModelSearch}
        onSelectProvider={(provider, connected) => {
          setAgentProviderPickerProvider(provider);
          const pretty = resolveProviderDisplayName(provider);
          setAgentConnectProviderId(provider);
          setAgentConnectProviderName(pretty);
          setAgentInlineAuthOpenFor(connected ? "" : provider);
          // agentConnectApiKey 是全局单一 state：切换查看的 provider 时必须清空，
          // 否则上一个 provider（如 zai）输入的 key 会残留并显示到当前 provider
          // （如 kimi-coding）的编辑框，点保存即把 key 错写到别的 provider。
          setAgentConnectApiKey("");
          setAgentConnectBaseUrl(
            isOpenAICompatibleProviderId(provider) && provider !== OPENAI_COMPATIBLE_PROVIDER_ID
              ? resolveProviderBaseUrlHint(provider)
              : ""
          );
          setAgentConnectCustomName(
            isOpenAICompatibleProviderId(provider) && provider !== OPENAI_COMPATIBLE_PROVIDER_ID
              ? (agentProviderNames[provider] || pretty)
              : ""
          );
        }}
        onConnectApiKeyChange={(providerId, providerName, value) => {
          setAgentConnectProviderId(providerId);
          setAgentConnectProviderName(providerName);
          setAgentConnectApiKey(value);
        }}
        onConnectBaseUrlChange={(providerId, providerName, value) => {
          setAgentConnectProviderId(providerId);
          setAgentConnectProviderName(providerName);
          setAgentConnectBaseUrl(value);
        }}
        onConnectNameChange={(providerId, providerName, value) => {
          setAgentConnectProviderId(providerId);
          setAgentConnectProviderName(providerName);
          // 名称必须落 customName（与首页 onboarding 同源）；写进 baseUrl 会让
          // 新增弹窗里自定义服务的「名称」输入覆盖端点，连接校验随之错乱。
          setAgentConnectCustomName(value);
        }}
        resolveProviderBaseUrlHint={resolveProviderBaseUrlHint}
        onToggleInlineAuth={(providerId, providerName) => {
          setAgentConnectProviderId(providerId);
          setAgentConnectProviderName(providerName);
          setAgentInlineAuthOpenFor((prev) => prev === providerId ? "" : providerId);
          // 展开/收起密钥编辑时清空输入，杜绝上一个 provider 的 key 残留串到当前 provider。
          setAgentConnectApiKey("");
          setAgentConnectBaseUrl(
            isOpenAICompatibleProviderId(providerId) ? resolveProviderBaseUrlHint(providerId) : ""
          );
          setAgentConnectCustomName(
            isOpenAICompatibleProviderId(providerId)
              ? (agentProviderNames[providerId] || providerName)
              : ""
          );
        }}
        onConnectProvider={(providerId, connected) =>
          void submitAgentProviderAuthKey(providerId, connected, {
            // 首次连接成功后收起密钥区，露出模型列表；更新密钥时同样收起。
            closeInlineAuth: true
          })
        }
        onConnectProviderOnboarding={(providerId, onError) =>
          submitOnboardingProviderAuthKey(providerId, onError)
        }
        onRefreshProviderModels={(providerId) => fetchAgentModels(providerId)}
        onBeginAdd={() => {
          // 全局单一 connect 输入：打开新增弹窗前清空，防止上一供应商的密钥串到新供应商。
          setAgentConnectProviderId("");
          setAgentConnectProviderName("");
          setAgentConnectApiKey("");
          setAgentConnectBaseUrl("");
          setAgentConnectCustomName("");
        }}
        onRemoveCustomProvider={(providerId) => {
          void removeAgentCustomProvider(providerId);
        }}
        removingProvider={agentDisconnectingProvider}
        onSelectModel={(ref) => {
          // onboarding 首页：选模型 = 阶段推进信号（model_setup → interview）。
          if (onboardingModelSetupActive) handleOnboardingModelSelected(ref);
          void applyAgentModel(ref);
        }}
        onHideModel={hideAgentModel}
        onEnableModel={enableAgentModel}
        getProviderTag={getAgentProviderTag}
        canRemoveCustomProvider={(providerId) =>
          canRemoveAgentCustomProvider(providerId, agentProviderSourceById)
        }
        getProviderDisplayName={resolveProviderDisplayName}
      />
    );
  }

  const homeSessionsByRepoId = useMemo(() => {
    const next: Record<string, ChatSessionSummary[]> = {};
    for (const repo of repos) {
      next[repo.id] = getVisibleRepoSessions(repo.id);
    }
    return next;
  }, [repos, sidebarAgentSessionsByRepo, sidebarAgentSessionFetchLimitByRepo]);
  // 首页项目行数据：只保留用户真实项目（onboarding 工作区不出现），会话随侧栏加载节奏走。
  const homeWorkspaceRepos = useMemo<HomeWorkspaceRepo[]>(() => {
    return visibleRepos.map((repo) => ({
      repo,
      sessions: (homeSessionsByRepoId[repo.id] || []).slice(0, 3),
      sessionsLoading: !hasLoadedSidebarRepoSessions(repo.id) && !noRepos
        ? true
        : isRepoSessionsLoading(repo.id),
    }));
  }, [visibleRepos, homeSessionsByRepoId, noRepos]);

  // 首页与对话双向保活：只切换显隐，不卸载。
  // 根因级优化——避免每次点导航空白都重挂 GlassFolder、重绘纹理、重跑进场动画。
  const agentEditor = (
    <motion.div
      className={cn(
        "wb-editor-inner absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-background",
        // 对话是浮在首页底板之上的阅读面，z 序高于 home；进出与侧栏同拍位移+淡化，
        // 一个整体入场；投影与其他模块浮层同源。左圆角凹区透出的是侧栏列的向右延伸段
        // （Workbench 侧栏盒宽 = 可见宽 +14px，压在内容区之下），衔接处不露画布底板色
        mainMode === "agent" ? "z-[2] shadow-[var(--gt-elev-sidebar)]" : "pointer-events-none z-0"
      )}
      initial={false}
      animate={{
        // 与几何落位联动：落位前隐藏，落位后整体浮入，杜绝入场期间被几何变化拖动。
        // 浮入用 keyframes（起点即动画起点），非激活稳态 x 归 0——恒驻 x:24 会让
        // transform 盒永久超出容器右缘（scrollable overflow），与 home-workspace 同病。
        opacity: mainMode === "agent" && sidebarLayoutSettled ? 1 : 0,
        x: mainMode === "agent" && sidebarLayoutSettled ? [24, 0] : 0,
      }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      style={{
        containerType: "inline-size",
        "--chat-content-left": chatContentLeftCss(
          generalSettings.navigatorStyle === "sailing" ? 64 : 56,
          navigatorMinLeftGap(
            generalSettings.navigatorStyle === "sailing" ? 64 : 56,
            generalSettings.navigatorSide
          )
        )
      } as CSSProperties}
      aria-hidden={mainMode !== "agent"}
      inert={mainMode !== "agent" ? true : undefined}
    >
      {/* 标题带左端给 fixed 开关按钮让位（AGENT_HEADER_TOGGLE_RESERVED，含 CardHeader
          px-6 后标题起点=editor 内 112）——仅侧栏收起时生效（展开态按钮在侧栏区域内，
          不压 editor，标题保持原起点）。单面板扫动下 padding 必须与 editor 让位
          （margin-right）同曲线同步渐变：标题起点(t)=196+180·e(t) 全程恒在按钮右缘
          （172）右侧——padding 直写 + margin 渐变会让展开帧标题起点跳到 84，与按钮
          重叠一拍（按钮压文字）。模式切换/减弱动态下几何瞬变，padding 直写同帧。 */}
      {displayAgentPanels.length <= 1 ? (
        <div
          className="relative min-w-0 shrink-0 overflow-hidden"
          style={{
            paddingLeft: headerToggleReserved ? AGENT_HEADER_TOGGLE_RESERVED - 24 : 0,
            transition: sidebarInstant || reduceMotion ? undefined : `padding-left 0.32s ${SIDEBAR_SWEEP_EASE}`,
          }}
        >
          <EditorSessionHeader
            title={activeAgentSession?.title || (draftAgentSession ? appText.newSession : "会话摘要")}
          />
          {/* 多面板入口：仅多窗口模式显示；新开「新会话」草稿面板（已有草稿面板则聚焦它）。 */}
          {generalSettings.multiWindowEnabled ? (
            <Button
              className={cn(
                "absolute right-2 top-1/2 size-7 -translate-y-1/2 rounded-md text-muted-foreground hover:text-foreground",
                mainMode !== "agent" && "pointer-events-none opacity-0"
              )}
              variant="ghost"
              size="icon"
              aria-label="新会话面板"
              title="新会话面板"
              onClick={() => openAgentDraftPanel()}
            >
              <PlusIcon className="size-4" />
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className={centerColClass}>{centerPane}</div>
      </div>
    </motion.div>
  );

  const homeEditor = (
    <motion.div
      className={cn(
        // 首页整体落在导航画布上，不抬白色面板；白色只留给内部真正浮起的卡片。
        // 首页是最底层底板（z 低于对话），切换时以透明度过渡，作为其余页面的背景存在
        "absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-transparent",
        mainMode === "home" ? "z-[1]" : "pointer-events-none z-0"
      )}
      initial={false}
      animate={{ opacity: mainMode === "home" && sidebarLayoutSettled ? 1 : 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      aria-hidden={mainMode !== "home"}
      inert={mainMode !== "home" ? true : undefined}
    >
      {onboardingModelSetupActive ? (
        // 模型配置阶段：首页专属三步流（选服务商 → 滑出参数 → 滑出模型列表）。
        // 刻意不复用设置页双栏面板——onboarding 只需要一条直线，不需要全量目录浏览。
        <OnboardingModelSetup
          connectedProviders={agentConnectedProviders}
          providerNames={agentProviderNames}
          modelsByProvider={agentModelsByProvider}
          modelNamesByProvider={agentModelNamesByProvider}
          activeModel={activeAgentModel}
          connectBusy={agentConnectBusy}
          connectApiKey={agentConnectApiKey}
          connectBaseUrl={agentConnectBaseUrl}
          connectName={agentConnectCustomName}
          onConnectApiKeyChange={(providerId, providerName, value) => {
            setAgentConnectProviderId(providerId);
            setAgentConnectProviderName(providerName);
            setAgentConnectApiKey(value);
          }}
          onConnectBaseUrlChange={(providerId, providerName, value) => {
            setAgentConnectProviderId(providerId);
            setAgentConnectProviderName(providerName);
            setAgentConnectBaseUrl(value);
          }}
          onConnectNameChange={(providerId, providerName, value) => {
            setAgentConnectProviderId(providerId);
            setAgentConnectProviderName(providerName);
            setAgentConnectCustomName(value);
          }}
          onConnectProvider={async (providerId, onError) =>
            submitOnboardingProviderAuthKey(providerId, onError)
          }
          onRefreshModels={(providerId) => fetchAgentModels(providerId)}
          onSelectModel={(ref) => {
            // 选模型 = 阶段推进信号（model_setup → interview）。
            if (onboardingModelSetupActive) handleOnboardingModelSelected(ref);
            void applyAgentModel(ref);
          }}
        />
      ) : onboardingSessionActive && !onboardingPreparationStarted ? (
        // 访谈段：问题大字 + 简化输入框，访谈期的问题应该占住整个注意力。
        // 切换信号是「todo 出现或已有工具调用」，而不是「todo 出现」——
        // agent 写 todo 前的只读勘察不应再停留在访谈大字模式。
        <OnboardingInterviewView
          question={onboardingQuestion}
          todos={agentActiveTodos}
          todoProgress={onboardingTodoProgress}
          busy={activeAgentSessionBusy}
          canSubmit={Boolean((activeAgentModel || "").trim())}
          error={onboardingRunError}
          onSubmit={(text) => {
            // 发送前清掉上一轮失败提示，避免旧错误与新回答叠加显示。
            onboardingLastPromptRef.current = text;
            setOnboardingError("");
            // 直接走 promptOverride，避免 setAgentPromptInput 的 state 时序。
            void runAgentPrompt({ promptOverride: text });
          }}
          onRetry={() => {
            const text = onboardingLastPromptRef.current.trim();
            if (!text || activeAgentSessionBusy) return;
            setOnboardingError("");
            void runAgentPrompt({ promptOverride: text });
          }}
        />
      ) : onboardingPhase === "done" ? (
        // done 后首页两态完全交给 firstMeetEditor：折叠 =「初次相识」纸张卡，展开 = 认识内容纸。
        null
      ) : (
        // 准备段：对话式空间，访谈历史气泡在场 + 进度侧栏 + 可打断输入框。
        <OnboardingHomeSpace
          messages={agentMessages}
          renderedMessages={agentRenderedMessages}
          sessionLoading={agentSessionLoading}
          activeSessionId={activeAgentSessionId}
          activeStreamingAssistantId={activeAgentStreamingAssistantId}
          activeSessionBusy={activeAgentSessionBusy}
          serverMessageIdByLocalId={agentServerMessageIdByLocalId}
          detailsByMessageId={agentDetailsByMessageId}
          livePartsByServerMessageId={agentLivePartsByServerMessageId}
          detailsLoadingByMessageId={agentDetailsLoadingByMessageId}
          detailsErrorByMessageId={agentDetailsErrorByMessageId}
          showReasoningSummaries={generalSettings.showReasoningSummaries}
          shellToolPartsExpanded={generalSettings.shellToolPartsExpanded}
          editToolPartsExpanded={generalSettings.editToolPartsExpanded}
          stickResetSignal={agentStickResetSignal}
          text={appText}
          todos={agentActiveTodos}
          todoProgress={onboardingTodoProgress}
          completed={false}
          onImportWorkspace={() => openAddProjectDialog()}
          onSend={(text) => {
            onboardingLastPromptRef.current = text;
            setOnboardingError("");
            void runAgentPrompt({ promptOverride: text });
          }}
          onStop={() => { void stopAgentPrompt(); }}
          configuredModels={agentConfiguredModelCandidates}
          activeModel={activeAgentModel}
          onApplyModel={(modelRef) => { void applyAgentModel(modelRef); }}
          activeThinkingLevel={activeAgentThinkingLevel}
          thinkingLevelOptions={activeAgentThinkingOptions}
          onApplyThinkingLevel={(level) => void applyAgentThinkingLevel(level)}
          permissionPreset={agentPermissionPreset}
          onApplyPermissionPreset={(preset) => {
            setAgentPermissionPreset(preset);
            if (activeAgentSessionId) void ensureSessionPermissionPreset(activeAgentSessionId, preset);
          }}
          permissions={agentActivePermissions}
          onReplyPermission={(requestId, reply) => { void sendPermissionReply(requestId, reply); }}
          activeQuestions={agentActiveQuestions}
          onReplyQuestion={(requestId, answers) => {
            void sendQuestionReply(requestId, answers).then((ok) => {
              if (!ok) return;
              setAgentDismissedQuestionsBySession((prev) => ({
                ...prev,
                [activeAgentSessionId]: Array.from(new Set([...(prev[activeAgentSessionId] || []), requestId])),
              }));
            });
          }}
          onDismissQuestion={(requestId) => {
            void sendQuestionReject(requestId).then((ok) => {
              if (!ok) return;
              setAgentDismissedQuestionsBySession((prev) => ({
                ...prev,
                [activeAgentSessionId]: Array.from(new Set([...(prev[activeAgentSessionId] || []), requestId])),
              }));
            });
          }}
        />
      )}
    </motion.div>
  );

  /** 「初次相识」开合：开合偏好持久化，冷启动按上次状态恢复。
   *  开合同时是会话切换意图：展开锁回认识会话（消息/权限/提问/busy 全部走既有
   *  active 链路，杜绝读串成工作区会话）；收起恢复之前的工作会话，不打断手头工作。 */
  function openFirstMeet() {
    const sid = onboardingFlow.read().sessionId.trim();
    const home = onboardingFlow.read().homePath.trim();
    if (sid && home) {
      const sessionExists = agentSessionsRef.current.some((session) => session.id === sid)
        || (sidebarAgentSessionsByRepoRef.current[normalizeWorkspacePath(home)] || []).some(
          (session) => session.id === sid
        );
      if (!sessionExists) {
        const restored = agentSessionFromSummary(
          {
            id: sid,
            title: "认识一下",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
          0
        );
        setAgentSessions((prev) => (prev.some((session) => session.id === sid) ? prev : [restored, ...prev]));
      }
      if (activeAgentSessionIdRef.current.trim() !== sid) {
        firstMeetReturnSessionRef.current = activeAgentSessionIdRef.current.trim();
        selectAgentSession(sid, "restore");
        bindAgentSessionToWorkspace(sid, home, "");
        void ensureSessionPermissionPreset(sid, "full_access");
        void refreshPendingPermissions(sid);
      }
    }
    setFirstMeetOpen(true);
    try { window.localStorage.setItem(FIRST_MEET_COLLAPSED_KEY, "0"); } catch { /* 忽略存储失败 */ }
  }
  function collapseFirstMeet() {
    setFirstMeetOpen(false);
    setOnboardingNotice("");
    const returnSid = firstMeetReturnSessionRef.current.trim();
    firstMeetReturnSessionRef.current = "";
    if (returnSid && returnSid !== activeAgentSessionIdRef.current.trim()
      && agentSessionsRef.current.some((session) => session.id === returnSid)
    ) {
      selectAgentSession(returnSid, "restore");
    }
    try { window.localStorage.setItem(FIRST_MEET_COLLAPSED_KEY, "1"); } catch { /* 忽略存储失败 */ }
    try { window.localStorage.setItem(PROFILE_STRIP_COLLAPSED_KEY, "1"); } catch { /* 忽略存储失败 */ }
    setProfileStripCollapsed(true);
  }

  /** 关掉首页认识档案行：仅折叠该行，不动会话选择。 */
  function collapseProfileStrip() {
    setProfileStripCollapsed(true);
    try { window.localStorage.setItem(PROFILE_STRIP_COLLAPSED_KEY, "1"); } catch { /* 忽略存储失败 */ }
  }

  // done 后统一首页工作台（独立保活层，不占用 agentEditor/homeEditor 原有语义）：
  // 问候 + 认识档案摘要行 + 项目列表，一行一个项目，不再做「纸张卡 ↔ 内容纸」两态。
  // firstMeetOpen 只控制展开的认识对话浮层；档案行折叠偏好走独立 key。
  const firstMeetEditor = onboardingPhase === "done" ? (
    <>
      {firstMeetExpanded ? (
        <motion.div
          key="first-meet-expanded"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0, transition: { type: "spring", stiffness: 340, damping: 32 } }}
          // exit 只淡出不位移：y:24 会在退场动画期间把 transform 盒压出容器底（溢出同病）。
          exit={{ opacity: 0, transition: { duration: 0.18, ease: "easeIn" } }}
          className={cn(
            "absolute inset-0 z-[3] flex min-h-0 flex-col overflow-hidden bg-background",
            mainMode === "home" && sidebarLayoutSettled ? "" : "pointer-events-none invisible"
          )}
          aria-hidden={mainMode !== "home"}
          inert={mainMode !== "home" ? true : undefined}
        >
          <OnboardingHomeSpace
            messages={agentMessages}
            renderedMessages={agentRenderedMessages}
            sessionLoading={agentSessionLoading}
            activeSessionId={activeAgentSessionId}
            activeStreamingAssistantId={activeAgentStreamingAssistantId}
            activeSessionBusy={activeAgentSessionBusy}
            serverMessageIdByLocalId={agentServerMessageIdByLocalId}
            detailsByMessageId={agentDetailsByMessageId}
            livePartsByServerMessageId={agentLivePartsByServerMessageId}
            detailsLoadingByMessageId={agentDetailsLoadingByMessageId}
            detailsErrorByMessageId={agentDetailsErrorByMessageId}
            showReasoningSummaries={generalSettings.showReasoningSummaries}
            shellToolPartsExpanded={generalSettings.shellToolPartsExpanded}
            editToolPartsExpanded={generalSettings.editToolPartsExpanded}
            stickResetSignal={agentStickResetSignal}
            text={appText}
            todos={agentActiveTodos}
            todoProgress={onboardingTodoProgress}
            completed
            notice={onboardingNotice}
            onImportWorkspace={() => openAddProjectDialog()}
            onContinue={collapseFirstMeet}
            onSend={(text) => {
              onboardingLastPromptRef.current = text;
              setOnboardingError("");
              void runAgentPrompt({ promptOverride: text });
            }}
            onStop={() => { void stopAgentPrompt(); }}
            configuredModels={agentConfiguredModelCandidates}
            activeModel={activeAgentModel}
            onApplyModel={(modelRef) => { void applyAgentModel(modelRef); }}
            activeThinkingLevel={activeAgentThinkingLevel}
            thinkingLevelOptions={activeAgentThinkingOptions}
            onApplyThinkingLevel={(level) => void applyAgentThinkingLevel(level)}
            permissionPreset={agentPermissionPreset}
            onApplyPermissionPreset={(preset) => {
              setAgentPermissionPreset(preset);
              if (activeAgentSessionId) void ensureSessionPermissionPreset(activeAgentSessionId, preset);
            }}
            permissions={agentActivePermissions}
            onReplyPermission={(requestId, reply) => { void sendPermissionReply(requestId, reply); }}
            activeQuestions={agentActiveQuestions}
            onReplyQuestion={(requestId, answers) => {
              void sendQuestionReply(requestId, answers).then((ok) => {
                if (!ok) return;
                setAgentDismissedQuestionsBySession((prev) => ({
                  ...prev,
                  [activeAgentSessionId]: Array.from(new Set([...(prev[activeAgentSessionId] || []), requestId])),
                }));
              });
            }}
            onDismissQuestion={(requestId) => {
              void sendQuestionReject(requestId).then((ok) => {
                if (!ok) return;
                setAgentDismissedQuestionsBySession((prev) => ({
                  ...prev,
                  [activeAgentSessionId]: Array.from(new Set([...(prev[activeAgentSessionId] || []), requestId])),
                }));
              });
            }}
          />
        </motion.div>
      ) : null}
      <motion.div
        key="home-workspace"
        initial={{ opacity: 0, y: 16 }}
        animate={{
          opacity: mainMode === "home" && sidebarLayoutSettled ? 1 : 0,
          // 浮入只在进入 home 时播（keyframes 起点即动画起点）；离开只淡出、y 归 0——
          // 恒驻 y:16 会让 transform 盒永久超出容器底 16px（计入 scrollable overflow），
          // 实测沿 wb-editor（oy=visible）冒到 .wb 撑出滚动溢出，WKWebView 聚焦
          // composer 时原生 scroll-into-view 推页滞留 =「开启会话整页上移」。
          y: mainMode === "home" && sidebarLayoutSettled ? [16, 0] : 0,
          transition: { duration: 0.2, ease: "easeOut" },
        }}
        className={cn(
          // 首页与导航画布同色，轨条不是相邻模块而是整体的一部分；与 homeEditor 同层作底板
          "absolute inset-0 z-[1] flex min-h-0 flex-col overflow-hidden bg-transparent",
          mainMode === "home" && sidebarLayoutSettled ? "" : "pointer-events-none"
        )}
        aria-hidden={mainMode !== "home"}
        inert={mainMode !== "home" ? true : undefined}
      >
        <DashboardBoard
          profile={onboardingProfile || EMPTY_PROFILE}
          repos={homeWorkspaceRepos}
          showProfileCard={profileStripVisible}
          busySessionIds={busySessionIds}
          onOpenProfile={openFirstMeet}
          onCloseProfile={collapseProfileStrip}
          onOpenRepo={openRepoFromHome}
          onOpenSession={openSessionFromHome}
          onOpenSessionByPath={openDashboardSession}
          onOpenAutomation={() => handleNavSelect("tasks")}
          onAddProject={() => openAddProjectDialog()}
        />
      </motion.div>
    </>
  ) : null;

  // 主内容统一保活：home/agent 双层始终挂载，其他页以浮层覆盖。
  // 旧实现走三元卸载，任意页切回对话都要重挂消息流/输入区/会话首页，首帧掉帧明显。
  const editor = (
    // 不设 overflow-hidden：阅读面/模块浮层的落影要能越过自身边界落到相邻画布与轨条上，
    // 越窗部分由系统裁剪，向右越界滑入的部分被 DOM 靠后的右面板自然覆盖。
    // 溢出安全由两层机制保证（不靠约定）：① .wb overflow:clip 非滚动容器，
    // 任何冒出的溢出都不会产生可被 native scroll-into-view 推动的滚动区；
    // ② 保活层动画铁律：非激活稳态 x/y 必须为 0，浮入用 keyframes [n, 0]，
    // exit 只淡出——恒驻位移会把 transform 盒压出容器底（曾致「整页上移」）。
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      {agentEditor}
      {homeEditor}
      {firstMeetEditor}
      {visitedMainModes.has("automation") && sidebarLayoutSettled ? (
        <div
          className={cn("absolute inset-0 z-[3] flex", mainMode !== "automation" && "pointer-events-none")}
          aria-hidden={mainMode !== "automation"}
          inert={mainMode !== "automation" ? true : undefined}
        >
          <motion.div
            key="automation-editor"
            className={editorShellClass}
            initial={{ opacity: 0, x: 24 }}
            animate={mainMode === "automation" ? { opacity: 1, x: [24, 0] } : { opacity: 0, x: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <AutomationView
              repos={repos}
              getRepoSessions={getVisibleRepoSessions}
              ensureRepoSessions={(repo) => {
                if (hasLoadedSidebarRepoSessions(repo.id) || isRepoSessionsLoading(repo.id)) return;
                void refreshSidebarRepoSessions(repo).catch((e) => setError(String(e)));
              }}
              onOpenImportProject={() => openAddProjectDialog()}
              modelOptions={agentConfiguredModelCandidates.map((ref) => {
                const slash = ref.indexOf("/");
                const provider = slash >= 0 ? ref.slice(0, slash) : "";
                const modelId = slash >= 0 ? ref.slice(slash + 1) : ref;
                const display = getAgentModelDisplay(ref);
                return {
                  ref,
                  label: display.label || ref,
                  provider,
                  modelId,
                };
              })}
              modelInfoByRef={agentModelInfoByRef}
            />
          </motion.div>
        </div>
      ) : null}
      {visitedMainModes.has("memory") && sidebarLayoutSettled ? (
        <div
          className={cn("absolute inset-0 z-[3] flex", mainMode !== "memory" && "pointer-events-none")}
          aria-hidden={mainMode !== "memory"}
          inert={mainMode !== "memory" ? true : undefined}
        >
          <motion.div
            key="memory-editor"
            className={editorShellClass}
            initial={{ opacity: 0, x: 24 }}
            animate={mainMode === "memory" ? { opacity: 1, x: [24, 0] } : { opacity: 0, x: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <AssetGraphPanel
              repoPath={repoPath}
              deferForContent={false}
              currentSessionId={activeAgentSessionId}
              onCiteNode={handleCiteGraphNode}
            />
          </motion.div>
        </div>
      ) : null}
      {visitedMainModes.has("stats") && sidebarLayoutSettled ? (
        <div
          className={cn("absolute inset-0 z-[3] flex", mainMode !== "stats" && "pointer-events-none")}
          aria-hidden={mainMode !== "stats"}
          inert={mainMode !== "stats" ? true : undefined}
        >
          <motion.div
            key="stats-editor"
            className={editorShellClass}
            initial={{ opacity: 0, x: 24 }}
            animate={mainMode === "stats" ? { opacity: 1, x: [24, 0] } : { opacity: 0, x: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <StatsView />
          </motion.div>
        </div>
      ) : null}
      {visitedMainModes.has("plugins") && sidebarLayoutSettled ? (
        <div
          className={cn("absolute inset-0 z-[3] flex", mainMode !== "plugins" && "pointer-events-none")}
          aria-hidden={mainMode !== "plugins"}
          inert={mainMode !== "plugins" ? true : undefined}
        >
          {pluginsPage}
        </div>
      ) : null}
      {visitedMainModes.has("library") && sidebarLayoutSettled ? (
        <div
          className={cn("absolute inset-0 z-[3] flex", mainMode !== "library" && "pointer-events-none")}
          aria-hidden={mainMode !== "library"}
          inert={mainMode !== "library" ? true : undefined}
        >
          <motion.div
            key="library-editor"
            className={editorShellClass}
            initial={{ opacity: 0, x: 24 }}
            animate={mainMode === "library" ? { opacity: 1, x: [24, 0] } : { opacity: 0, x: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <LibraryView
              focusPath={libraryFocusPath}
              onHandToAgent={(payload) => void handoffLibraryToAgent(payload)}
              handoffSessions={Object.entries(sidebarAgentSessionsByRepo)
                .flatMap(([repoPath, sessions]) =>
                  sessions
                    .filter((item) => item.sessionKind !== "subagent")
                    .map((item) => ({ id: item.id, title: item.title, repoPath }))
                )
                .slice(0, 30)}
            />
          </motion.div>
        </div>
      ) : null}
      {mainMode === "settings" && sidebarLayoutSettled ? (
        <div className="absolute inset-0 z-[3] flex">{settingsPage}</div>
      ) : null}
    </div>
  );


  async function saveAgentCustomProvider() {
    try {
      setAgentProviderConfigBusy(true);
      setAgentConfigBusy(true);
      const pid = agentProviderConfig.provider.trim();
      const mid = agentSelectedModel.trim();
      const full = `${pid}/${mid}`;
      const key = agentProviderConfig.apiKey?.trim() || "";
      const baseUrl = normalizeOpenAICompatibleBaseUrl(agentProviderConfig.baseUrl);
      // pi：自定义 provider 写入 models.json（原子写，按 model id 合并），
      // api key 只进 vault（auth.json），不落任何配置文件（迁移计划 §8.3）。
      await agentClient.saveCustomProvider({
        provider: pid,
        name: agentProviderConfig.name || pid,
        baseUrl,
        api: agentProviderConfig.api || "openai-completions",
        headers: agentProviderConfig.headers || {},
        modelId: mid,
        modelName: mid,
        apiKey: key || undefined
      });
      // 保存即选中：当前模型是客户端选择状态（draft 选择 + 记忆列表）。
      selectAgentDraftModel(full);
      // 自定义 provider 同样尽力拉实时模型列表，补全目录。
      if (key) {
        const added = (await agentClient.refreshProviderModels(pid).catch(() => [] as string[])) ?? [];
        if (added.length) {
          appendAgentDebugLog(`自定义供应商模型已更新: ${pid} +${added.length}`);
        }
      }
      setAgentModelProvider(pid);
      setAgentSelectedModel(mid);
      await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false });
      await refreshAgentConfiguredModels();
      await fetchAgentModels(pid).catch(() => [] as string[]);
      ensureProviderExists(pid);
      setShowAgentCustomProvider(false);
      setMessage(`Saved configuration: ${full}`);
    } catch (e) {
      setError(String(e));
      setMessage("Save configuration failed");
    } finally {
      setAgentConfigBusy(false);
      setAgentProviderConfigBusy(false);
    }
  }

  function resolveProviderBaseUrlHint(providerId: string): string {
    const pid = providerId.trim();
    if (!pid) return "";
    const modelId = (agentModelsByProvider[pid] || [])[0] || "";
    const info = modelId
      ? (agentModelInfoByRef[`${pid}/${modelId}`]
        || Object.values(agentModelInfoByRef).find((row) => row.provider === pid && row.modelId === modelId))
      : Object.values(agentModelInfoByRef).find((row) => row.provider === pid);
    const saved = (info?.baseUrl || "").trim();
    // 内置供应商：已保存的自定义端点可回填便于更新；OAuth 原生未配置时只提示官方地址。
    if (isOAuthNativeApiLockedProvider(pid)) {
      if (saved && !/chatgpt\.com|api\.openai\.com/i.test(saved)) return saved;
      return pid === "openai-codex" ? "https://chatgpt.com/backend-api/codex" : "";
    }
    if (saved) return saved;
    const preset = PROVIDER_PRESETS.find((row) => row.id === pid)?.defaultBaseUrl?.trim();
    if (preset) return preset;
    // 自定义 openai-compatible 实例：placeholder 不展示已保存地址（编辑时由输入框回填）。
    if (isOpenAICompatibleProviderId(pid)) return "";
    return "";
  }

  /**
   * onboarding 首页专用连接提交：与设置页共享底层写入链路，但有三点差异——
   * ① 错误通过回调导向组件内展示（不依赖设置页全局横幅）；
   * ② 未选工作区时临时指向首个仓库（refreshAgentConnectedProvidersOnly 不需要 repo，
   *    但链路内 ensureRepoSelected 的分支不能阻断首次配置）；
   * ③ 不读/不写 agentInlineAuthOpenFor，与设置页状态解耦。
   */
  /** onboarding 首页专用：把连接结果（实际实例 id）回传给面板推进状态机。 */
  async function submitOnboardingProviderAuthKey(
    providerId: string,
    onError: (message: string) => void
  ): Promise<{ providerId: string } | null> {
    const authPid = providerId.trim();
    const key = agentConnectApiKey.trim();
    const endpoint = agentConnectBaseUrl.trim();
    if (!authPid || !key) return null;
    const isOpenAICompatible = isOpenAICompatibleProviderId(authPid);
    const customName = agentConnectCustomName.trim();
    if (isOpenAICompatible && !endpoint) {
      onError("自定义服务需要填写 Base URL");
      return null;
    }
    if (isOpenAICompatible && !customName) {
      onError("请填写服务名称，便于区分多个自定义服务");
      return null;
    }
    // 首次配置时通常还没有选中工作区：临时借用列表首个仓库，
    // 保证 submitAgentProviderAuthKey 内部的 repo 校验不早退（连接后保留选中）。
    const previousRepo = selectedRepo;
    if (!previousRepo) {
      const fallbackRepo = repos.find((repo) => repo.path === onboardingFlow.read().homePath) || repos[0];
      if (fallbackRepo) setSelectedRepo(fallbackRepo);
    }
    setAgentConnectBusy(true);
    try {
      const result = await submitAgentProviderAuthKey(authPid, false, { closeInlineAuth: true });
      onError("");
      return result;
    } catch (submitError) {
      onError(String(submitError).replace(/^Error:\s*/, ""));
      return null;
    } finally {
      setAgentConnectBusy(false);
    }
  }

  /**
   * 连接/更新供应商凭据。返回实际写入的 provider 实例 id（openai-compatible
   * 重连同名端点时后端可能复用已有实例，与传入 id 不同）；取消/校验失败返回 null。
   * 返回值供 onboarding 首页在「重连旧实例」场景直接推进到模型列表——该场景下
   * 连接列表快照 diff 永远不触发（实例本来就已连接），必须显式推进。
   */
  async function submitAgentProviderAuthKey(
    providerId: string,
    connected: boolean,
    options?: { closeDialog?: boolean; closeInlineAuth?: boolean }
  ): Promise<{ providerId: string } | null> {
    const authPid = providerId.trim();
    const key = agentConnectApiKey.trim();
    const endpoint = agentConnectBaseUrl.trim();
    if (!authPid || !key) return null;
    const isOpenAICompatible = isOpenAICompatibleProviderId(authPid);
    const customName = agentConnectCustomName.trim();
    if (isOpenAICompatible && !endpoint) {
      setError("自定义端点需要填写 Base URL");
      setMessage("请填写 Base URL");
      return null;
    }
    if (isOpenAICompatible && !customName) {
      setError("请填写供应商名称，便于在已配置模型列表中区分");
      setMessage("请填写供应商名称");
      return null;
    }
    setAgentConnectBusy(true);
    setError("");
    try {
      if (isOpenAICompatible) {
        const baseUrl = normalizeOpenAICompatibleBaseUrl(endpoint) || endpoint;
        const result = await agentClient.connectOpenAICompatible({
          baseUrl,
          apiKey: key,
          name: customName,
          provider: authPid !== OPENAI_COMPATIBLE_PROVIDER_ID ? authPid : undefined
        });
        const instanceId = result.provider || authPid;
        const instanceName = result.name || customName;
        setAgentConnectedProviders((prev) => (
          prev.includes(instanceId)
            ? prev
            : [...prev, instanceId].sort((a, b) => a.localeCompare(b))
        ));
        setAgentProviderNames((prev) => ({
          ...prev,
          [instanceId]: instanceName
        }));
        ensureProviderExists(instanceId);
        setAgentConnectApiKey("");
        setAgentConnectBaseUrl("");
        setAgentConnectCustomName("");
        if (options?.closeDialog) setShowAgentAuthDialogFor("");
        if (options?.closeInlineAuth) setAgentInlineAuthOpenFor("");
        setMessage(connected
          ? `已更新 ${instanceName}（${result.added.length} 个模型）`
          : `已连接 ${instanceName}（${result.added.length} 个模型）`);
        appendAgentDebugLog(
          `openai-compatible connected provider=${instanceId} models=${result.added.length}`
        );
        await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false }).catch(() => undefined);
        await refreshAgentConnectedProvidersOnly();
        await fetchAgentModels(instanceId).catch(() => [] as string[]);
        setAgentProviderPickerProvider(instanceId);
        return { providerId: instanceId };
      }

      // 内置供应商（含 openai-codex）：原地保存 key / 更新端点，不另存为自定义供应商。
      await agentClient.saveApiKey(authPid, key);
      if (endpoint) {
        await agentClient.updateProviderEndpoint(
          authPid,
          normalizeOpenAICompatibleBaseUrl(endpoint) || endpoint
        );
      }
      // 先乐观更新「已连接」，避免后续 listProviders/refresh 慢或失败时 UI 仍停在未连接。
      setAgentConnectedProviders((prev) => (prev.includes(authPid) ? prev : [...prev, authPid].sort((a, b) => a.localeCompare(b))));
      ensureProviderExists(authPid);
      // 密钥一写入就收起编辑区/对话框并清空输入，不要等后面的模型刷新（最长约 8s）。
      setAgentConnectApiKey("");
      setAgentConnectBaseUrl("");
      setAgentConnectCustomName("");
      if (options?.closeDialog) {
        setShowAgentAuthDialogFor("");
      }
      if (options?.closeInlineAuth) {
        setAgentInlineAuthOpenFor("");
      }
      setMessage(connected ? `已更新连接: ${authPid}` : `已连接: ${authPid}`);
      // 实时模型刷新不得阻塞/回滚连接成功：部分 provider（含 kimi-coding）拉 /v1/models 可能很慢或失败。
      try {
        const addedModels = (await Promise.race([
          agentClient.refreshProviderModels(authPid).catch(() => [] as string[]),
          new Promise<string[]>((resolve) => window.setTimeout(() => resolve([]), 12000))
        ])) ?? [];
        if (addedModels.length) {
          appendAgentDebugLog(`实时模型目录已更新: ${authPid} +${addedModels.length} (${addedModels.join(", ")})`);
        } else {
          appendAgentDebugLog(`实时模型目录无新增: ${authPid}（可能已是最新，或端点暂不可用）`);
        }
        await refreshAgentServerConfig({ syncSelection: false, includeCurrentModel: false }).catch(() => undefined);
        await refreshAgentConnectedProvidersOnly();
        const confirmed = await agentClient.hasCredential(authPid).catch(() => true);
        if (!confirmed) {
          throw new Error("密钥写入后未能确认凭据，请重试或检查 Giteam auth.json 权限");
        }
        setAgentConnectedProviders((prev) => (prev.includes(authPid) ? prev : [...prev, authPid].sort((a, b) => a.localeCompare(b))));
        // 首次连接后无论静态目录是否已有条目，都强制刷新 UI 模型列表（否则会停在过期快照）。
        await fetchAgentModels(authPid).catch(() => [] as string[]);
      } catch (refreshError) {
        const detail = String(refreshError);
        appendAgentDebugLog(`连接后模型刷新异常（连接已保留）: ${detail}`);
        if (/凭据|credential|auth\.json|权限|unauthorized|401|403/i.test(detail)) {
          setError(`已连接，但凭据确认失败：${detail}`);
        } else {
          setError(`已连接，但拉取最新模型失败：${detail}`);
        }
      }
      setAgentProviderPickerProvider(authPid);
      return { providerId: authPid };
    } catch (e) {
      setError(String(e));
      setMessage(connected ? "更新连接失败" : "连接失败");
      return null;
    } finally {
      setAgentConnectBusy(false);
    }
  }

  async function saveAgentAuthKey(providerId: string) {
    await submitAgentProviderAuthKey(providerId, true, { closeDialog: true });
  }

  const panel = rightSidebarPanel;

  // 左右栏开关 fixed 挂窗口左上（左栏开关右边紧跟右栏开关，右上角不再占用）。
  // 内容滚过时被按钮层自然遮挡（z-1001 在内容之上），点击左栏开关重新弹出侧栏——
  // 胶囊/整行让位/渐变遮罩/住进布局流四轮方案均已尝试并被否，用户裁决：自然遮挡即可。
  const shellToggles = conversationChrome ? (
    <div className="pointer-events-none fixed inset-0 z-[1001]" aria-label="布局显隐控制">
      <div
        className="pointer-events-auto fixed top-2.5 z-[1001] flex items-center gap-2"
        style={{ left: TITLEBAR_LEFT_TOGGLE_X }}
      >
        <ShellPanelToggle
          side="left"
          title={leftDrawerOpen ? appText.collapseSidebar : appText.expandSidebar}
          onClick={() => setLeftDrawerOpen((open) => !open)}
        />
        <ShellPanelToggle
          side="right"
          title={rightDrawerOpen ? appText.collapseRightSidebar : appText.expandRightSidebar}
          onClick={toggleRightDrawer}
        />
      </div>
    </div>
  ) : null;

  // render body 计时收口：hook 链 + useMemo 重算 + 全量 JSX 构造的直接成本。
  const renderBodyMs = performance.now() - renderBodyT0;
  if (renderBodyMs > 120) {
    reactCommitBufferRef.current.push(`react.body ${Math.round(renderBodyMs)}ms`);
    if (!reactCommitFlushAtRef.current) {
      reactCommitFlushAtRef.current = performance.now();
      window.setTimeout(() => {
        reactCommitFlushAtRef.current = 0;
        const batch = reactCommitBufferRef.current;
        reactCommitBufferRef.current = [];
        for (const line of batch) appendAgentDebugLog(line, true);
      }, 500);
    }
  }

  return (
    <AppErrorBoundary>
      <Profiler id="app-root" onRender={onAppRootRender}>
      <IdleDroplets
        enabled={generalSettings.contentProtectEnabled !== false}
        idleMs={Math.max(1000, (generalSettings.contentProtectIdleSec || 5) * 1000)}
        effect={
          generalSettings.contentProtectEffect === "clouds"
            ? "clouds"
            : generalSettings.contentProtectEffect === "frost"
              ? "frost"
              : "droplets"
        }
      >
      <>
        {shellToggles}
        <SidebarProvider
          open={leftDrawerOpen}
          onOpenChange={setLeftDrawerOpen}
          style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
        >
          <Workbench
            activityBar={activityBar}
            sideBar={sideBar}
            editor={editor}
            panel={panel}
            sidebarWidth={sidebarWidth}
            rightPanelWidth={rightPaneWidth}
            sidebarCollapsed={sidebarLayoutCollapsed}
            sidebarVisible={conversationChrome && !sidebarLayoutCollapsed}
            sidebarInstant={sidebarInstant}
            sidebarSweepInstant={displayAgentPanels.length > 1}
            sidebarResizing={draggingSplit?.kind === "sidebar"}
            rightPanelResizing={draggingSplit?.kind === "right"}
            onSidebarWidthChange={setSidebarWidth}
            onRightPanelWidthChange={setRightPaneWidth}
            onSidebarResizeStart={() => beginSplitDrag("sidebar", 0)}
            onSidebarResizeEnd={() => setDraggingSplit(null)}
            onRightPanelResizeStart={() => beginSplitDrag("right", 0)}
            onRightPanelResizeEnd={() => setDraggingSplit(null)}
            panelPlacement={panelPlacement}
            sidebarExtend={mainMode !== "home"}
          />
        </SidebarProvider>

        <Dialog
          open={overlayBusy}
          onOpenChange={(open) => {
            if (open) return;
            setOverlayBusy(false);
            setBusy(false);
            setMessage("");
          }}
        >
          <DialogContent className="w-[min(420px,calc(100vw-32px))]">
            <Card role="status" aria-live="polite" className="shadow-none">
              <CardHeader className="text-center">
                <DialogTitle asChild>
                  <CardTitle>{message || "Loading..."}</CardTitle>
                </DialogTitle>
                <DialogDescription>
                  The current operation is still running. You can dismiss this status layer and continue.
                </DialogDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Skeleton className="h-2 w-full" aria-hidden="true" />
                <Skeleton className="mx-auto h-2 w-2/3" aria-hidden="true" />
              </CardContent>
              <CardFooter className="justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOverlayBusy(false);
                    setBusy(false);
                    setMessage("");
                  }}
                >
                  Dismiss
                </Button>
              </CardFooter>
            </Card>
          </DialogContent>
        </Dialog>
        <Dialog
          open={Boolean(commitDialogAction)}
          onOpenChange={(open) => {
            if (!open && !committing && !pushing) {
              setCommitDialogSubmitting(false);
              setCommitDialogAction(null);
              // 用户主动关闭（取消/Esc/点外）→ 放弃待切换，避免之后无关提交触发意外切换。
              // 确认提交走的是下方 setTimeout 程序化关闭，不会触发这里。
              setPendingSwitchBranch(null);
            }
          }}
        >
          <DialogContent
            className="w-[min(440px,calc(100vw-36px))] rounded-[28px] p-5"
            overlayClassName="bg-background/55 [backdrop-filter:none]"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              requestAnimationFrame(() => {
                const textarea = commitMessageInputRef.current;
                if (!textarea) return;
                textarea.focus({ preventScroll: true });
                const end = textarea.value.length;
                textarea.setSelectionRange(end, end);
              });
            }}
            onEscapeKeyDown={(event) => {
              if (commitDialogSubmitting || committing || pushing) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (commitDialogSubmitting || committing || pushing) event.preventDefault();
            }}
          >
            <motion.div
              className="relative flex flex-col gap-4"
              initial={{ opacity: 0, scale: 0.965, y: 10 }}
              animate={{
                opacity: commitDialogSubmitting ? 0.75 : 1,
                scale: commitDialogSubmitting ? 0.985 : 1,
                y: 0
              }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <DialogClose asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-0 top-0 size-7 rounded-full text-muted-foreground hover:bg-muted/70 hover:text-foreground [&_svg]:size-3.5"
                  disabled={commitDialogSubmitting || committing || pushing}
                  aria-label="关闭提交弹窗"
                >
                  <CloseIcon />
                </Button>
              </DialogClose>
              <DialogHeader className="gap-2 pr-10">
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  {commitDialogAction === "commitPush"
                    ? "PUSH"
                    : commitDialogAction === "commitSync"
                      ? "CREATE PR"
                      : "COMMIT"}
                </span>
                <DialogTitle className="text-xl font-semibold leading-tight tracking-normal">提交更改</DialogTitle>
              </DialogHeader>
              <div className="grid gap-1.5 text-[14px]">
                <div className="flex items-center justify-between gap-4">
                  <span className="font-medium text-muted-foreground">分支</span>
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {worktreeOverview.branch || selectedBranch || "main"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="font-medium text-muted-foreground">更改</span>
                  <span className="flex min-w-0 flex-wrap items-center justify-end gap-2.5 tabular-nums">
                    <span className="text-muted-foreground">{worktreeChangeStats.total} 个文件</span>
                    <span className="font-medium text-emerald-600">+{worktreeOverview.addedLines}</span>
                    <span className="font-medium text-rose-600">-{worktreeOverview.deletedLines}</span>
                  </span>
                </div>
                {pendingSwitchBranch ? (
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-medium text-muted-foreground">提交后切换</span>
                    <span className="min-w-0 truncate font-medium text-primary">{pendingSwitchBranch}</span>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-3">
                <Field className="gap-2">
                  <FieldLabel className="text-[14px]">提交消息</FieldLabel>
                  <Textarea
                    ref={commitMessageInputRef}
                    className="min-h-20 rounded-2xl border-border/70 bg-background px-3 py-2.5 text-[14px] leading-6 shadow-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring/20"
                    value={commitMessage}
                    onChange={(event) => setCommitMessage(event.target.value)}
                    placeholder="输入提交消息"
                    disabled={commitDialogSubmitting || committing || pushing}
                    autoFocus
                  />
                </Field>
              </div>
              <div className="flex justify-end gap-2 pt-0.5">
                <DialogClose asChild>
                  <Button
                    variant="ghost"
                    size="lg"
                    className="h-9 rounded-full px-4 text-[14px] font-semibold text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    disabled={commitDialogSubmitting || committing || pushing}
                  >
                    取消
                  </Button>
                </DialogClose>
                <Button
                  variant="contrast"
                  size="lg"
                  className="h-9 min-w-32 rounded-full px-5 text-[14px] font-semibold shadow-none transition-[background-color,color,transform,opacity] duration-150 active:scale-[0.98]"
                  disabled={commitDialogSubmitting || committing || pushing}
                  onClick={() => {
                    const action = commitDialogAction;
                    if (!action || commitDialogSubmitting) return;
                    setCommitDialogSubmitting(true);
                    window.setTimeout(() => {
                      setCommitDialogAction(null);
                      setCommitDialogSubmitting(false);
                      if (action === "commitPush") void handleGitCommitAndPush();
                      else if (action === "commitSync") void handleGitCommitAndSync();
                      else void handleGitCommit();
                    }, 150);
                  }}
                >
                  {commitDialogSubmitting || committing || pushing
                    ? "提交中..."
                    : pendingSwitchBranch && commitDialogAction === "commit"
                      ? "提交并切换"
                      : commitDialogAction === "commitPush"
                        ? "Commit & Push"
                        : commitDialogAction === "commitSync"
                          ? "Commit & Create PR"
                          : "Commit"}
                </Button>
              </div>
            </motion.div>
          </DialogContent>
        </Dialog>

        <Dialog
          open={showTopologyCreateDialog}
          onOpenChange={(open) => {
            if (!creatingTopologyNode && !open) setShowTopologyCreateDialog(false);
          }}
        >
          <DialogContent className="w-[min(560px,calc(100vw-32px))]">
            <Card className="shadow-none">
              <CardHeader>
                <DialogTitle asChild>
                  <CardTitle>{topologyCreateMode === "worktree" ? "基于分支创建工作空间" : "从分支拉新分支"}</CardTitle>
                </DialogTitle>
                <DialogDescription>
                  {topologyCreateMode === "worktree"
                    ? "会在来源分支或 commit 下创建一个独立 worktree 目录，不会额外创建子分支。"
                    : "从来源分支创建新分支，创建后会选中新分支。"}
                </DialogDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Card className="shadow-none">
                  <CardContent className="flex items-center justify-between gap-4 p-3">
                    <span className="text-sm font-medium text-muted-foreground">
                      {topologyCreateSourceNodeId.startsWith("commit:") ? "来源 Commit" : "来源分支"}
                    </span>
                    <Badge variant="outline" className="max-w-full truncate">
                      {topologyCreateSourceNodeId.startsWith("commit:") ? shortSha(topologyCreateSource(topologyCreateSourceNodeId).startPoint, 10) : topologyCreateSourceNode?.branch || topologyCreateSourceNode?.label || currentTopologyBaseBranch() || "-"}
                    </Badge>
                  </CardContent>
                </Card>
                <Field>
                  <FieldLabel>{topologyCreateMode === "worktree" ? "工作空间目录名" : "新分支名"}</FieldLabel>
                  <Input
                    value={topologyCreateBranchName}
                    onChange={(e) => {
                      const next = e.target.value;
                      setTopologyCreateBranchName(next);
                      if (topologyCreateMode === "worktree" && (!topologyCreateTargetPath.trim() || topologyCreateTargetPath.includes(".worktrees/"))) {
                        const base = topologyCreateSource(topologyCreateSourceNodeId).baseBranch || topologyCreateSourceNode?.branch || currentTopologyBaseBranch();
                        setTopologyCreateTargetPath(suggestedTopologyPath(base, next));
                      }
                    }}
                    placeholder={topologyCreateMode === "worktree" ? "ui-v2" : "feature/my-node"}
                    autoFocus
                  />
                </Field>
                {topologyCreateMode === "worktree" ? (
                  <Field>
                    <FieldLabel>目标目录</FieldLabel>
                    <Input
                      value={topologyCreateTargetPath}
                      onChange={(e) => setTopologyCreateTargetPath(e.target.value)}
                      placeholder="留空则自动生成"
                    />
                  </Field>
                ) : null}
              </CardContent>
              <CardFooter className="justify-end">
                <DialogClose asChild>
                  <Button variant="outline" disabled={creatingTopologyNode}>取消</Button>
                </DialogClose>
                <Button variant="default" onClick={() => void submitTopologyCreateDialog()} disabled={creatingTopologyNode || !topologyCreateBranchName.trim()}>
                  {topologyCreateMode === "worktree" ? "创建工作空间" : "创建分支"}
                </Button>
              </CardFooter>
            </Card>
          </DialogContent>
        </Dialog>

        <Dialog
          open={showTopologyInspectDialog && Boolean(topologyInspectNode)}
          onOpenChange={(open) => {
            if (!open) setShowTopologyInspectDialog(false);
          }}
        >
          {topologyInspectNode ? (
            <DialogContent className="w-[min(680px,calc(100vw-32px))]">
              <Card className="shadow-none">
                <CardHeader>
                  <DialogTitle asChild>
                    <CardTitle>{topologyInspectNode.label}</CardTitle>
                  </DialogTitle>
                  <DialogDescription>{topologyInspectNode.kind}</DialogDescription>
                </CardHeader>
                <CardContent className="flex max-h-[min(72vh,760px)] flex-col gap-4 overflow-auto">
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    <Card className="shadow-none"><CardContent className="p-3"><span className="text-xs text-muted-foreground">Branch</span><strong className="block truncate text-sm">{topologyInspectNode.branch || worktreeOverview.branch || "-"}</strong></CardContent></Card>
                    <Card className="shadow-none"><CardContent className="p-3"><span className="text-xs text-muted-foreground">Commit</span><strong className="block truncate text-sm">{topologyInspectNode.sha ? shortSha(topologyInspectNode.sha) : shortSha(selectedCommit || commits[0]?.sha || "")}</strong></CardContent></Card>
                    <Card className="shadow-none"><CardContent className="p-3"><span className="text-xs text-muted-foreground">Status</span><strong className="block truncate text-sm">{topologyInspectNode.kind === "commit" ? "history" : topologyInspectNode.dirtyCount ? `dirty ${topologyInspectNode.dirtyCount}` : worktreeOverview.clean ? "clean" : "dirty"}</strong></CardContent></Card>
                    <Card className="shadow-none"><CardContent className="p-3"><span className="text-xs text-muted-foreground">Ahead / Behind</span><strong className="block truncate text-sm">{worktreeOverview.ahead} / {worktreeOverview.behind}</strong></CardContent></Card>
                  </div>
                  <Card className="shadow-none">
                    <CardContent className="flex flex-col gap-2 p-3">
                      {topologyInspectNode.path ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Path</span><strong className="min-w-0 break-all text-right font-medium">{topologyInspectNode.path}</strong></div> : null}
                      {topologyInspectNode.author ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Author</span><strong className="min-w-0 break-words text-right font-medium">{topologyInspectNode.author}</strong></div> : null}
                      {topologyInspectNode.date ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Date</span><strong className="min-w-0 break-words text-right font-medium">{topologyInspectNode.date}</strong></div> : null}
                      {topologyInspectNode.refs?.length ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Refs</span><strong className="min-w-0 break-words text-right font-medium">{topologyInspectNode.refs.join(" · ")}</strong></div> : null}
                      {topologyInspectNode.kind === "commit" && selectedParsed?.hasCheckpoint ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Checkpoint</span><strong className="min-w-0 break-words text-right font-medium">{selectedParsed.checkpointId || "已关联"}</strong></div> : null}
                      {topologyInspectNode.kind === "commit" && selectedParsed?.sessionId ? <div className="flex items-start justify-between gap-4 text-sm"><span className="text-muted-foreground">Session</span><strong className="min-w-0 break-words text-right font-medium">{selectedParsed.sessionId}</strong></div> : null}
                    </CardContent>
                  </Card>
                  <pre className="max-h-64 overflow-auto rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground">{topologyInspectNode.kind === "commit" ? (selectedExplain || "当前 commit 未解析到 Entire agent 上下文。") : (worktreeOverview.raw || "git status -sb")}</pre>
                </CardContent>
              </Card>
            </DialogContent>
          ) : null}
        </Dialog>

        <AlertDialog
          open={showDiscardAllConfirm}
          onOpenChange={(open) => {
            if (!discardingAll && !open) setShowDiscardAllConfirm(false);
          }}
        >
          <AlertDialogContent className="w-[min(460px,calc(100vw-32px))]">
            <Card className="shadow-none">
              <CardHeader>
                <AlertDialogTitle asChild>
                  <CardTitle>撤销全部修改？</CardTitle>
                </AlertDialogTitle>
                <AlertDialogDescription>
                  将撤销 {discardAllCount} 个文件的修改。未跟踪文件会被删除，已跟踪文件会恢复到 HEAD。
                </AlertDialogDescription>
              </CardHeader>
              <CardFooter className="justify-end">
                <AlertDialogCancel asChild>
                  <Button variant="outline" disabled={discardingAll}>取消</Button>
                </AlertDialogCancel>
                <AlertDialogAction asChild>
                  <Button variant="destructive" onClick={() => void handleDiscardAllChanges()} disabled={discardingAll || discardAllCount === 0}>
                    {discardingAll ? "撤销中..." : "确认撤销"}
                  </Button>
                </AlertDialogAction>
              </CardFooter>
            </Card>
          </AlertDialogContent>
        </AlertDialog>

        {worktreeContextMenu ? (
          <FloatingContextMenu
            open={Boolean(worktreeContextMenu)}
            x={worktreeContextMenu.x}
            y={worktreeContextMenu.y}
            onOpenChange={(open) => {
              if (!open) setWorktreeContextMenu(null);
            }}
          >
            <DropdownMenuItem
              onSelect={() => {
                setWorktreeToRemove(worktreeContextMenu.path);
                setShowRemoveWorktreeConfirm(true);
                setWorktreeContextMenu(null);
              }}
            >
              {appText.removeWorktree}
            </DropdownMenuItem>
          </FloatingContextMenu>
        ) : null}

        <AlertDialog
          open={showRemoveWorktreeConfirm}
          onOpenChange={(open) => {
            if (!removingWorktreePath && !open) {
              setShowRemoveWorktreeConfirm(false);
              setWorktreeToRemove("");
            }
          }}
        >
          <AlertDialogContent className="w-[min(460px,calc(100vw-32px))]">
            <Card className="shadow-none">
              <CardHeader>
                <AlertDialogTitle asChild>
                  <CardTitle>{appText.removeWorktreeTitle}</CardTitle>
                </AlertDialogTitle>
                <AlertDialogDescription>{appText.removeWorktreeDesc}</AlertDialogDescription>
              </CardHeader>
              <CardFooter className="justify-end">
                <AlertDialogCancel asChild>
                  <Button variant="outline" disabled={!!removingWorktreePath}>{appText.cancel}</Button>
                </AlertDialogCancel>
                <AlertDialogAction asChild>
                  <Button variant="destructive" onClick={() => void handleRemoveWorktree(worktreeToRemove)} disabled={!!removingWorktreePath || !worktreeToRemove}>
                    {removingWorktreePath ? appText.removing : appText.confirmRemove}
                  </Button>
                </AlertDialogAction>
              </CardFooter>
            </Card>
          </AlertDialogContent>
        </AlertDialog>

        <SearchPanel
          open={searchPanelOpen}
          onClose={() => setSearchPanelOpen(false)}
          text={appText}
          scope={searchScope}
          onScopeChange={setSearchScope}
          agentClient={agentClient}
          listSessions={() => agentClient.listSessions()}
          currentSessionId={activeAgentSessionId}
          currentSessionTitle={activeAgentSession?.title ?? ""}
          currentSessionUpdatedAt={activeAgentSession?.updatedAt ?? 0}
          currentMessages={agentMessages}
          currentRepoPath={repoPath}
          repos={repos}
          onSelect={handleSearchLocate}
        />

        <AppUpdateWhatsNewDialog
          open={Boolean(updateCelebration) && !showUpdateWizard}
          celebration={updateCelebration}
          text={updateDialogText}
          onClose={() => setUpdateCelebration(null)}
        />
        <AppUpdateMajorWizard
          open={Boolean(updateCelebration) && showUpdateWizard}
          celebration={updateCelebration}
          text={updateDialogText}
          onClose={() => setUpdateCelebration(null)}
        />
        <AppUpdateAvailableDialog
          open={Boolean(updateAvailablePrompt) && !updateCelebration}
          currentVersion={updateAvailablePrompt?.currentVersion || appVersion}
          version={updateAvailablePrompt?.version || ""}
          notes={updateAvailablePrompt?.notes || ""}
          busy={appUpdateState.status === "downloading" || appUpdateState.status === "checking"}
          text={updateDialogText}
          onLater={() => setUpdateAvailablePrompt(null)}
          onInstall={() => {
            if (!updateAvailablePrompt) return;
            void installAppUpdateNow(updateAvailablePrompt);
          }}
        />

        {showMobileControlDialog ? (
          <MobileControlDialog
            settings={controlServerSettings}
            busy={controlServerSettingsBusy}
            serviceEnabled={controlServiceEnabled}
            authNoAuth={controlAuthNoAuth}
            pairCode={controlPairCode}
            baseUrl={controlBaseUrl}
            pairQrUrl={controlPairQrUrl}
            onClose={() => void closeMobileControlDialog()}
            onToggleService={(enabled) => void toggleControlServiceEnabled(enabled)}
            onSettingsChange={(patch) => setControlServerSettings((prev) => ({ ...prev, ...patch }))}
            onAuthModeChange={(mode) => setControlServerSettings((prev) => ({
              ...prev,
              authMode: mode,
              pairCodeTtlMode: mode === "none"
                ? "none"
                : (normalizeControlPairMode(prev.pairCodeTtlMode) === "none" ? "24h" : normalizeControlPairMode(prev.pairCodeTtlMode))
            }))}
            onPairModeChange={(mode) => setControlServerSettings((prev) => ({ ...prev, pairCodeTtlMode: normalizeControlPairMode(mode) === "none" ? prev.pairCodeTtlMode : normalizeControlPairMode(mode) }))}
            onRefreshCode={() => {
              void forceRefreshControlPairCode();
              void loadControlAccessInfo();
            }}
            onCopiedUrl={() => setMessage("Control server URL copied")}
          />
        ) : null}

        <MobilePairQrDialog
          open={showMobilePairQr}
          onOpenChange={setShowMobilePairQr}
          localQrUrl={controlPairQrUrl}
          localBaseUrl={controlBaseUrl}
          localPairCode={controlPairCode}
          localEnabled={controlServiceEnabled}
          localNoAuth={controlAuthNoAuth}
          onOpenServiceSettings={() => {
            openSettingsPage("mobile");
          }}
        />

        {showSkillsmpSettings ? (
          <Dialog open onOpenChange={(open) => {
            if (!open) setShowSkillsmpSettings(false);
          }}>
            <DialogContent className="max-w-lg">
              <div className="grid gap-4">
                <DialogHeader className="flex-row items-start justify-between gap-3">
                  <div className="grid gap-1">
                    <Badge variant="outline" className="w-fit normal-case tracking-normal">SkillsMP</Badge>
                    <DialogTitle>配置 API Key</DialogTitle>
                    <DialogDescription>关键词搜索可匿名使用；AI 语义搜索和更高额度需要 API Key。</DialogDescription>
                  </div>
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label="关闭">
                      <CloseIcon />
                    </Button>
                  </DialogClose>
                </DialogHeader>
                <label className="grid gap-1.5">
                  <span className="text-xs font-medium">API Key</span>
                  <Input
                    className="h-10 rounded-lg"
                    type="password"
                    placeholder="sk_live_skillsmp_..."
                    value={skillsmpApiKeyDraft}
                    onChange={(e) => setSkillsmpApiKeyDraft(e.target.value)}
                    autoFocus
                  />
                </label>
                <DialogFooter>
                  <Button variant="contrast" size="sm" onClick={() => {
                    const next = skillsmpApiKeyDraft.trim();
                    setSkillsmpApiKey(next);
                    saveLocalString(SKILLSMP_API_KEY_STORAGE_KEY, next);
                    setShowSkillsmpSettings(false);
                  }}>
                    保存
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => {
                    setSkillsmpApiKey("");
                    setSkillsmpApiKeyDraft("");
                    saveLocalString(SKILLSMP_API_KEY_STORAGE_KEY, "");
                  }}>
                    清除
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void invoke("open_external_url", { url: "https://skillsmp.com/zh/docs/api#authentication" })}>
                    浏览器获取 API Key
                  </Button>
                </DialogFooter>
              </div>
            </DialogContent>
          </Dialog>
        ) : null}

        {showAgentApiDialog ? (
          <AgentApiDialog
            port={agentServiceSettings.port}
            onClose={() => void closeAgentApiDialog()}
            onPortChange={(port) => setAgentServiceSettings((prev) => ({ ...prev, port }))}
          />
        ) : null}

        {showAgentProviderPicker ? (
          <AgentProviderPickerDialog
            loading={agentCatalogLoading}
            providerSearch={agentProviderPickerSearch}
            modelSearch={agentProviderPickerModelSearch}
            providers={agentProviderPickerCandidates}
            selectedProvider={agentProviderPickerProvider}
            connectedProviders={agentConnectedProviders}
            providerNames={agentProviderNames}
            modelCountsByProvider={agentProviderPickerModelCounts}
            modelsByProvider={agentModelsByProvider}
            configuredModelsByProvider={agentConfiguredModelsByProvider}
            configuredModelNamesByProvider={agentConfiguredModelNamesByProvider}
            modelNamesByProvider={agentModelNamesByProvider}
            activeModel={activeAgentModel}
            hiddenModels={agentHiddenModels}
            enabledModels={agentEnabledModels}
            connectBusy={agentConnectBusy}
            connectProviderId={agentConnectProviderId}
            connectApiKey={agentConnectApiKey}
            connectBaseUrl={agentConnectBaseUrl}
            connectName={agentConnectCustomName}
            providerActionMenuFor={agentProviderActionMenuFor}
            disconnectingProvider={agentDisconnectingProvider}
            onClose={() => setShowAgentProviderPicker(false)}
            onOpenCustomProvider={() => {
              setShowAgentProviderPicker(false);
              setShowAgentCustomProvider(true);
            }}
            onProviderSearchChange={setAgentProviderPickerSearch}
            onModelSearchChange={setAgentProviderPickerModelSearch}
            onSelectProvider={(provider, connected) => {
              setAgentProviderPickerProvider(provider);
              const pretty = resolveProviderDisplayName(provider);
              setAgentConnectProviderId(provider);
              setAgentConnectProviderName(pretty);
              setAgentConnectApiKey("");
              setAgentConnectBaseUrl(
                isOpenAICompatibleProviderId(provider) && provider !== OPENAI_COMPATIBLE_PROVIDER_ID
                  ? resolveProviderBaseUrlHint(provider)
                  : ""
              );
              setAgentConnectCustomName(
                isOpenAICompatibleProviderId(provider) && provider !== OPENAI_COMPATIBLE_PROVIDER_ID
                  ? (agentProviderNames[provider] || pretty)
                  : ""
              );
              if (connected) setShowAgentAuthDialogFor("");
            }}
            onConnectApiKeyChange={(providerId, providerName, value) => {
              setAgentConnectProviderId(providerId);
              setAgentConnectProviderName(providerName);
              setAgentConnectApiKey(value);
            }}
            onConnectBaseUrlChange={(providerId, providerName, value) => {
              setAgentConnectProviderId(providerId);
              setAgentConnectProviderName(providerName);
              setAgentConnectBaseUrl(value);
            }}
            onConnectNameChange={(providerId, providerName, value) => {
              setAgentConnectProviderId(providerId);
              setAgentConnectProviderName(providerName);
              setAgentConnectCustomName(value);
            }}
            resolveProviderBaseUrlHint={resolveProviderBaseUrlHint}
            onToggleProviderMenu={(providerId) => setAgentProviderActionMenuFor((prev) => (prev === providerId ? "" : providerId))}
            onOpenAuthDialog={(providerId, providerName) => {
              setAgentConnectProviderId(providerId);
              setAgentConnectProviderName(providerName);
              setAgentConnectApiKey("");
              setAgentConnectBaseUrl(
                isOpenAICompatibleProviderId(providerId) ? resolveProviderBaseUrlHint(providerId) : ""
              );
              setAgentConnectCustomName(
                isOpenAICompatibleProviderId(providerId)
                  ? (agentProviderNames[providerId] || providerName)
                  : ""
              );
              setShowAgentAuthDialogFor(providerId);
              setAgentProviderActionMenuFor("");
            }}
            onConnectProvider={(providerId, connected) =>
              void submitAgentProviderAuthKey(providerId, connected, { closeInlineAuth: true })
            }
            onDisconnectProvider={(providerId) => {
              setAgentProviderActionMenuFor("");
              void disconnectAgentProvider(providerId);
            }}
            onRemoveCustomProvider={(providerId) => {
              setAgentProviderActionMenuFor("");
              void removeAgentCustomProvider(providerId);
            }}
            onSelectModel={(ref) => void applyAgentModel(ref)}
            onHideModel={hideAgentModel}
            onEnableModel={enableAgentModel}
            getProviderTag={getAgentProviderTag}
            getProviderSource={getAgentProviderSource}
            canRemoveCustomProvider={(providerId) =>
              canRemoveAgentCustomProvider(providerId, agentProviderSourceById)
            }
            getProviderDisplayName={resolveProviderDisplayName}
          />
        ) : null}

        {showAgentAuthDialogFor ? (() => {
          const pid = showAgentAuthDialogFor.trim();
          const pretty = resolveProviderDisplayName(pid);
          const keyValue = agentConnectProviderId === pid ? agentConnectApiKey : "";
          return (
            <AgentAuthDialog
              providerId={agentConnectProviderId === pid ? pid : ""}
              providerName={pretty}
              providerTag={getAgentProviderTag(pid)}
              apiKey={keyValue}
              baseUrl={agentConnectProviderId === pid ? agentConnectBaseUrl : ""}
              name={agentConnectProviderId === pid ? agentConnectCustomName : ""}
              showNameField={isOpenAICompatibleProviderId(pid)}
              defaultBaseUrl={resolveProviderBaseUrlHint(pid)}
              busy={agentConnectBusy}
              onClose={() => setShowAgentAuthDialogFor("")}
              onApiKeyChange={(value) => {
                setAgentConnectProviderId(pid);
                setAgentConnectProviderName(pretty);
                setAgentConnectApiKey(value);
              }}
              onBaseUrlChange={(value) => {
                setAgentConnectProviderId(pid);
                setAgentConnectProviderName(pretty);
                setAgentConnectBaseUrl(value);
              }}
              onNameChange={(value) => {
                setAgentConnectProviderId(pid);
                setAgentConnectProviderName(pretty);
                setAgentConnectCustomName(value);
              }}
              onSave={() => void saveAgentAuthKey(pid)}
            />
          );
        })() : null}

        {showAgentCustomProvider ? (
          <AgentCustomProviderDialog
            config={agentProviderConfig}
            modelId={agentSelectedModel}
            busy={agentProviderConfigBusy || agentConfigBusy}
            onClose={() => setShowAgentCustomProvider(false)}
            onConfigChange={(patch) => setAgentProviderConfig((prev) => ({ ...prev, ...patch }))}
            onModelChange={setAgentSelectedModel}
            onSave={() => void saveAgentCustomProvider()}
          />
        ) : null}

        {/* inline connect UI lives inside provider picker right column */}

        {runtimeSetupVisible ? (
          <RuntimeSetupDialog
            runtimeStatus={runtimeStatus}
            runtimeChecking={runtimeChecking || runtimeStartupChecking}
            checkingDeps={checkingDeps}
            installingDep={installingDep}
            installingElapsed={installingElapsed}
            runtimeJob={runtimeJob}
            runtimeInstallLog={runtimeInstallLog}
            runtimeLogTail={runtimeLogTail}
            installError={error}
            autoInitAvailable={runtimeStatus.platform === "macos"}
            onClose={() => {
              setShowEnvSetup(false);
              setRuntimeSetupDismissed(true);
            }}
            onDismiss={() => {
              setShowEnvSetup(false);
              setRuntimeSetupDismissed(true);
            }}
            onRefresh={() => void refreshRuntimeRequirements()}
            onRunAutoInit={() => {
              setRuntimeJob(null);
              setRuntimeInstallLog("");
              setError("");
              setShowEnvSetup(true);
              runRuntimeSetupForMissing(runtimeStatus, { showRuntimePanel: true });
            }}
          />
        ) : null}

        <Dialog
          open={Boolean(agentPreviewImage)}
          onOpenChange={(open) => {
            if (!open) setAgentPreviewImage(null);
          }}
        >
          {agentPreviewImage ? (() => {
            const image = agentPreviewImage.images[agentPreviewImage.index] || agentPreviewImage.images[0];
            if (!image) return null;
            return (
              <DialogContent className="!border-0 !bg-transparent !p-0 !shadow-none max-w-[calc(100vw-32px)]">
                <DialogTitle className="sr-only">{image.filename || "Image preview"}</DialogTitle>
                <DialogDescription className="sr-only">
                  Preview the selected image. Click the left or right side of the image to move between attachments.
                </DialogDescription>
                <img
                  className="block max-h-[calc(100dvh-32px)] max-w-[calc(100dvw-32px)] object-contain"
                  src={image.uri}
                  alt={image.filename || "preview"}
                  onClick={(e) => {
                    if (agentPreviewImage.images.length <= 1) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const next = e.clientX >= rect.left + rect.width / 2 ? 1 : -1;
                    setAgentPreviewImage((prev) => prev ? { ...prev, index: (prev.index + next + prev.images.length) % prev.images.length } : prev);
                  }}
                />
              </DialogContent>
            );
          })() : null}
        </Dialog>

        <AgentModulePanel
          open={showAgentModulePanel}
          activeTab={agentModuleTab}
          agentSearch={agentAgentSearch}
          agentsLoading={agentDefinitionsLoading}
          agentsError={agentDefinitionsError}
          visibleAgents={visibleAgentDefinitions}
          activeAgent={activeAgentAgent}
          autoAcceptPermissions={agentAutoAcceptPermissions}
          permissionLoading={agentPermissionLoading}
          activePermissions={agentActivePermissions}
          skillsLoading={agentSkillsLoading}
          skillsError={agentSkillsError}
          skills={agentSkills}
          filteredSkills={filteredAgentSkills}
          groupedSkills={groupedAgentSkills}
          skillSearchResults={agentSkillSearchResults}
          skillInstallScope={agentSkillInstallScope}
          skillBusy={agentSkillBusy}
          skillInstallingSpec={agentSkillInstallingSpec}
          skillInstallLog={agentSkillInstallLog}
          skillInstallSpec={agentSkillInstallSpec}
          skillSearchQuery={agentSkillSearchQuery}
          skillSourceKind={agentSkillSourceKind}
          skillSourceInput={agentSkillSourceInput}
          skillListFilter={agentSkillListFilter}
          skillListQuery={agentSkillListQuery}
          skillRemovingKey={agentSkillRemovingKey}
          onClose={() => setShowAgentModulePanel(false)}
          onTabChange={setAgentModuleTab}
          onAgentSearchChange={setAgentAgentSearch}
          onRefreshAgents={() => void refreshAgentDefinitions()}
          onApplyAgent={applyAgentAgent}
          permissionPreset={agentPermissionPreset}
          onApplyPermissionPreset={(preset) => {
            setAgentPermissionPreset(preset);
            if (activeAgentSessionId) void ensureSessionPermissionPreset(activeAgentSessionId, preset);
          }}
          onToggleAutoAccept={() => {
            const next = !agentAutoAcceptPermissions;
            setAgentAutoAcceptPermissions(next);
            if (activeAgentSessionId) void ensureSessionAutoAcceptPermissions(activeAgentSessionId, next);
          }}
          onRefreshPermissions={() => void refreshPendingPermissions()}
          onSendPermissionReply={(requestId, reply) => void sendPermissionReply(requestId, reply)}
          onRefreshSkills={() => void refreshAgentSkills()}
          onSkillInstallScopeChange={setAgentSkillInstallScope}
          onSkillInstallSpecChange={setAgentSkillInstallSpec}
          onSkillSearchQueryChange={setAgentSkillSearchQuery}
          onSearchSkillRegistry={() => void searchAgentSkillRegistry()}
          onInstallSkill={(spec, scope) => void installAgentSkillFromRegistry(spec, scope)}
          onSkillSourceKindChange={setAgentSkillSourceKind}
          onSkillSourceInputChange={setAgentSkillSourceInput}
          onAddSkillSource={() => void addAgentSkillSource()}
          onSkillListFilterChange={setAgentSkillListFilter}
          onSkillListQueryChange={setAgentSkillListQuery}
          onReferenceSkill={referenceAgentSkill}
          onRemoveSkill={(skill) => void removeAgentSkill(skill)}
          onRemoveSkillGroup={(group) => void removeAgentSkillGroup(group)}
        />

        {repoContextMenu ? (
          <FloatingContextMenu
            open={Boolean(repoContextMenu)}
            x={repoContextMenu.x}
            y={repoContextMenu.y}
            onOpenChange={(open) => {
              if (!open) setRepoContextMenu(null);
            }}
          >
            <DropdownMenuItem
              onSelect={() => togglePinnedRepo(repoContextMenu.repo.id)}
              disabled={busy}
            >
              {pinnedRepoIds.includes(repoContextMenu.repo.id) ? appText.unpinProject : appText.pinProject}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void shareRepository(repoContextMenu.repo)}
              disabled={busy || shareBusyRepoId === repoContextMenu.repo.id}
            >
              {shareBusyRepoId === repoContextMenu.repo.id ? "分享中…" : "分享项目…"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void closeRepository(repoContextMenu.repo)}
              disabled={busy}
            >
              {appText.closeProject}
            </DropdownMenuItem>
          </FloatingContextMenu>
        ) : null}

        <Dialog
          open={Boolean(shareResult)}
          onOpenChange={(open) => {
            if (!open) setShareResult(null);
          }}
        >
          <DialogContent className="w-[min(520px,calc(100vw-32px))]">
            <DialogHeader>
              <DialogTitle>分享已创建 — {shareResult?.repoName}</DialogTitle>
              <DialogDescription>
                把地址发给协作者，对方打开后即可完成项目初始化（含代码、AI 会话与记忆）。
              </DialogDescription>
            </DialogHeader>
            {shareResult ? (
              <div className="flex flex-col gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-border px-3 py-2 text-xs">
                    {shareResult.result.shareUrl}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void navigator.clipboard.writeText(shareResult.result.shareUrl)}
                  >
                    复制
                  </Button>
                </div>
                <div className="text-xs text-muted-foreground">
                  {shareResult.result.sessions} 个会话 · {shareResult.result.memory ? "含记忆库" : "无记忆库"} ·{" "}
                  {shareResult.result.reviews} 条 review · 脱敏 {shareResult.result.redactions} 处 ·{" "}
                  代码 {(shareResult.result.repoSizeBytes / 1048576).toFixed(1)} MiB + 上下文{" "}
                  {(shareResult.result.contextSizeBytes / 1048576).toFixed(1)} MiB
                </div>
                {shareResult.result.warnings.length > 0 ? (
                  <div className="flex flex-col gap-1 text-xs text-amber-500">
                    {shareResult.result.warnings.map((warning) => (
                      <div key={warning}>⚠ {warning}</div>
                    ))}
                  </div>
                ) : null}
                <div className="text-xs text-muted-foreground">
                  接收方也可在终端执行：giteam init --from {shareResult.result.shareUrl}
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>

        <Dialog
          open={Boolean(shareError)}
          onOpenChange={(open) => {
            if (!open) setShareError("");
          }}
        >
          <DialogContent className="w-[min(440px,calc(100vw-32px))]">
            <DialogHeader>
              <DialogTitle>分享失败</DialogTitle>
              <DialogDescription className="break-all">{shareError}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline" size="sm">
                  关闭
                </Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AddProjectDialog
          open={addProjectOpen}
          step={addProjectStep}
          source={addProjectSource}
          projectName={addProjectName}
          localPath={addProjectLocalPath}
          targetPath={addProjectTargetPath}
          shareUrl={addProjectShareUrl}
          busy={shareImportBusy || addProjectBusy}
          importProgress={shareImportBusy ? shareImportProgress : null}
          error={shareImportError}
          onOpenChange={(open) => {
            if (!open && shareImportBusy) {
              void cancelShareImport();
              return;
            }
            if (!open && addProjectBusy) return;
            setAddProjectOpen(open);
            if (!open) resetAddProjectDialog();
          }}
          onSourceChange={setAddProjectSource}
          onProjectNameChange={setAddProjectName}
          onShareUrlChange={(url) => {
            setAddProjectShareUrl(url);
            if (shareImportError) setShareImportError("");
          }}
          onBackToType={() => {
            setAddProjectStep("type");
            setShareImportError("");
          }}
          onContinue={continueAddProjectStep}
          onPickLocalPath={() => pickAddProjectLocalPath()}
          onPickTargetPath={() => pickAddProjectTargetPath()}
          onConfirmLocal={() => confirmAddProjectLocal()}
          onConfirmRemote={() => confirmShareImport()}
          onCancelRemote={() => cancelShareImport()}
        />

        <Dialog
          open={Boolean(shareImportResult)}
          onOpenChange={(open) => {
            if (!open) setShareImportResult(null);
          }}
        >
          <DialogContent className="w-[min(520px,calc(100vw-32px))]">
            <DialogHeader>
              <DialogTitle>导入完成 — {shareImportResult?.repoName}</DialogTitle>
              <DialogDescription className="break-all">{shareImportResult?.targetDir}</DialogDescription>
            </DialogHeader>
            {shareImportResult ? (
              <div className="flex flex-col gap-2 text-sm">
                <div className="text-xs text-muted-foreground">
                  恢复 {shareImportResult.sessionsImported} 个会话 ·{" "}
                  {shareImportResult.memoryImported ? "含记忆库" : "无记忆库"} · 附件{" "}
                  {shareImportResult.attachmentsImported} 个 · review {shareImportResult.reviewsImported} 条
                </div>
                {shareImportResult.warnings.length > 0 ? (
                  <div className="flex flex-col gap-1 text-xs text-amber-500">
                    {shareImportResult.warnings.map((warning) => (
                      <div key={warning}>⚠ {warning}</div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </DialogContent>
        </Dialog>

        {sessionContextMenu ? (
          <FloatingContextMenu
            open={Boolean(sessionContextMenu)}
            x={sessionContextMenu.x}
            y={sessionContextMenu.y}
            onOpenChange={(open) => {
              if (!open) setSessionContextMenu(null);
            }}
          >
            <DropdownMenuItem
              onSelect={() => {
                const menu = sessionContextMenu;
                setSessionContextMenu(null);
                void archiveAgentSession(menu.repo, menu.session.id);
              }}
              disabled={busy}
            >
              {appText.archiveSession}
            </DropdownMenuItem>
          </FloatingContextMenu>
        ) : null}

        {composerContextMenu ? (
          <FloatingContextMenu
            open={Boolean(composerContextMenu)}
            x={composerContextMenu.x}
            y={composerContextMenu.y}
            onOpenChange={(open) => {
              if (!open) setComposerContextMenu(null);
            }}
          >
            <DropdownMenuItem onSelect={(event) => {
              event.preventDefault();
              void pasteIntoAgentPromptFromContextMenu();
            }}>
              粘贴
            </DropdownMenuItem>
          </FloatingContextMenu>
        ) : null}

        {commitContextMenu ? (
          <FloatingContextMenu
            open={Boolean(commitContextMenu)}
            x={commitContextMenu.x}
            y={commitContextMenu.y}
            onOpenChange={(open) => {
              if (!open) setCommitContextMenu(null);
            }}
          >
            <DropdownMenuItem
              onSelect={() => openCommitWorktreeDialog({
                sha: commitContextMenu.sha,
                subject: commitContextMenu.subject || "",
                author: "",
                date: ""
              }, commitContextMenu.branch)}
            >
              {appText.createWorktreeFromCommit}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setCommitContextMenu(null);
                openTopologyCreateDialog("branch", `commit:${commitContextMenu.branch || currentTopologyBaseBranch()}:${commitContextMenu.sha}`);
              }}
            >
              {appText.createBranchFromCommit}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setCommitContextMenu(null);
                void inspectCommitFromTopology(commitContextMenu.sha);
              }}
            >
              {appText.explainInspectCommit}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void applyCommitFromContextMenu("cherryPick")} disabled={busy}>
              {appText.cherryPickCurrentBranch}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void applyCommitFromContextMenu("revert")} disabled={busy}>
              {appText.revertCurrentBranch}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void copyCommitId(commitContextMenu.sha)}>
              {appText.copyCommitId}
            </DropdownMenuItem>
          </FloatingContextMenu>
        ) : null}

        {commitHoverCard && !commitContextMenu ? (
          <Card
            className="pointer-events-none fixed z-[2200] w-[min(300px,calc(100vw-32px))] shadow-lg"
            style={{ left: Math.min(commitHoverCard.x + 14, window.innerWidth - 320), top: Math.min(commitHoverCard.y + 14, window.innerHeight - 150) }}
          >
            <CardContent className="flex flex-col gap-1 p-3">
              <strong className="truncate text-sm font-semibold">{commitHoverCard.subject || "(no subject)"}</strong>
              <span className="truncate text-xs text-muted-foreground">{shortSha(commitHoverCard.sha, 12)}{commitHoverCard.branch ? ` · ${commitHoverCard.branch}` : ""}</span>
              <small className="truncate text-xs text-muted-foreground">{commitHoverCard.author || "unknown"} · {commitHoverCard.date || "unknown date"}</small>
            </CardContent>
          </Card>
        ) : null}

        {topologyContextMenu ? (() => {
          // 优先从 topologyModel 查找节点，否则解析 nodeId
          let node = topologyModel.nodeById[topologyContextMenu.nodeId];
          let branchName = "";
          let worktreePath = "";
          let isBranch = false;
          let isWorktree = false;

          if (node) {
            // 旧版拓扑模型节点
            isBranch = node.kind === "branch";
            isWorktree = node.kind === "worktree";
            branchName = node.branch || "";
            worktreePath = node.path || "";
          } else if (topologyContextMenu.nodeId.startsWith("branch:")) {
            // 新版 Canvas 分支节点
            isBranch = true;
            branchName = topologyContextMenu.nodeId.slice(7);
          } else if (topologyContextMenu.nodeId.startsWith("worktree:")) {
            // 新版 Canvas 工作空间节点
            isWorktree = true;
            worktreePath = topologyContextMenu.nodeId.slice(9);
            const wt = linkedWorktrees.find((w) => w.path === worktreePath || w.path.includes(worktreePath));
            branchName = wt?.branch || "";
          } else if (topologyContextMenu.nodeId.startsWith("commit:")) {
            // Commit 节点 - 不提供右键菜单
            return null;
          }

          if (!isBranch && !isWorktree) return null;

          const branchInfo = isBranch ? branches.find((b) => b.name === branchName) : null;
          const isRemoteBranch = !!branchInfo?.isRemote;
          const hasWorktree = isBranch && linkedWorktrees.some((w) => w.branch === branchName);
          const nodeWorkspacePath = isWorktree ? normalizeWorkspacePath(worktreePath) : "";
          const nodeAgentBinding = nodeWorkspacePath ? workspaceAgentBindings[nodeWorkspacePath] || null : null;
          const isCurrentBranch = isBranch && (worktreeOverview.branch === branchName || !!branchInfo?.isCurrent);

          return (
            <FloatingContextMenu
              contentClassName="min-w-48"
              open={Boolean(topologyContextMenu)}
              x={topologyContextMenu.x}
              y={topologyContextMenu.y}
              onOpenChange={(open) => {
                if (!open) setTopologyContextMenu(null);
              }}
            >
              {isBranch ? (
                <>
                  <DropdownMenuLabel>{branchName}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => openTopologyCreateDialog("branch", topologyContextMenu.nodeId)}>
                    {appText.createBranch}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openTopologyCreateDialog("worktree", topologyContextMenu.nodeId)}>
                    {appText.createWorktree}
                  </DropdownMenuItem>
                  {isRemoteBranch ? (
                    <DropdownMenuItem onSelect={() => void checkoutRemoteBranchFromTopology(branchName)}>
                      {appText.checkoutNewLocalBranch}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => void checkoutBranchFromTopology(branchName)}>
                      {appText.checkout}
                    </DropdownMenuItem>
                  )}
                  {!isRemoteBranch && branchName !== "main" && branchName !== "master" && !hasWorktree ? (
                    <DropdownMenuItem className="text-destructive data-[highlighted]:text-destructive" onSelect={() => void deleteBranchFromTopology(branchName)}>
                      {appText.deleteBranch}
                    </DropdownMenuItem>
                  ) : null}
                </>
              ) : null}
              {isWorktree ? (
                <>
                  <DropdownMenuLabel>{worktreePath.split(/[\\/]/).pop() || worktreePath}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => openTopologyCreateDialog("branch", topologyContextMenu.nodeId)}>
                    {appText.createBranchFromWorktree}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void activateLinkedWorktree(worktreePath)}>
                    {appText.openWorktree}
                  </DropdownMenuItem>
                  {nodeAgentBinding ? (
                    <DropdownMenuItem onSelect={() => unbindAgentFromWorkspacePath(nodeWorkspacePath)}>
                      {appText.unbindAgent}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => void bindAgentToWorkspacePath(nodeWorkspacePath, branchName)}>
                      {appText.bindAgent}
                    </DropdownMenuItem>
                  )}
                  {!isCurrentBranch ? (
                    <DropdownMenuItem className="text-destructive data-[highlighted]:text-destructive" onSelect={() => void removeTopologyWorktree(worktreePath)}>
                      {appText.removeWorktree}
                    </DropdownMenuItem>
                  ) : null}
                </>
              ) : null}
            </FloatingContextMenu>
          );
        })() : null}

      </>
      </IdleDroplets>
      </Profiler>
    </AppErrorBoundary>
  );
}
