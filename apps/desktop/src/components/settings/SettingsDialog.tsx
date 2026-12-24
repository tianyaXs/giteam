import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject, type SVGProps } from "react";
import { createPortal } from "react-dom";
import Lenis from "lenis";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { invoke } from "@tauri-apps/api/core";
import {
  Boxes,
  Cat,
  ExternalLink,
  GitBranch,
  HardDrive,
  Loader2,
  Package,
  Plug,
  Plus,
  Puzzle,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { RuntimeActionJobStatus, RuntimeDepName, RuntimeDependencyStatus, RuntimeRequirementsStatus } from "../../lib/appCache";
import { cn } from "../../lib/utils";
import {
  connectMcpService,
  disconnectMcpService,
  listMcpServices,
  removeMcpService,
  type McpServiceStatus,
} from "../../lib/agentMcpData";
import { REMOTE_REPO_MODULE_ENABLED, MCP_MODULE_ENABLED } from "../../lib/featureFlags";
import { UI_ZOOM_RANGE, CODE_FONT_RANGE } from "../../lib/useAppearanceFontSize";
import { AboutIcon, AutomationIcon, BellIcon, ImageIcon, LinkIcon, PackageIcon, PanelLeftIcon, RefreshIcon, SettingsIcon, SoundIcon, SyncIcon } from "../icons";
import { ProactiveSettingsSection, proactiveSectionMeta } from "./ProactiveSettingsSection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ButtonGroup } from "../ui/button-group";
import { Card, CardContent } from "../ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "../ui/item";
import { Slider } from "../ui/slider";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SegmentedControl } from "../ui/segmented";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { AgentMcpSection } from "../agent/AgentMcpPanel";
import {
  PluginMarketplaceBrowser,
  PluginSearchResults,
  clearPluginIconCache,
  loadPluginIcon,
  prefetchPluginIcons,
  type UnifiedPluginCard,
} from "../agent/AgentPluginGrid";
/** 展示用纯文本：剥掉轻量 markdown 强调/代码记号，避免描述透出原始记号。 */
function pluginPlainText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_/g, "$1$2")
    .trim();
}

import {
  fetchPluginDetail,
  installPluginFromGit,
  listPluginMarketplaceGroups,
  pluginIconFallbackLabel,
  resolvePluginIcon,
  removePlugin,
  setAgentSkillEnabled,
  installMarketplacePlugin,
  setPluginEnabled,
  setPluginHooksTrusted,
  type PluginCatalogEntry,
  type PluginDetail,
  type PluginMarketplaceGroup,
} from "../../lib/agentPluginData";
import { mergeInstalledIntoMarketplace } from "../../lib/agentPluginMarketplaceMerge";
import { FullAccessRiskDialog } from "../agent/FullAccessRiskDialog";
import { NavigatorPreview } from "./NavigatorPreview";
import { ServiceSettingsPanel } from "./ServiceSettingsPanel";
import { PetSettingsSection, petSectionMeta } from "./PetSettingsSection";
import { SettingsNavRail } from "./SettingsNavRail";

type ControlServerSettingsDraft = {
  enabled: boolean;
  port: number;
  publicBaseUrl: string;
  authMode: "none" | "pair_code";
  pairCodeTtlMode: "none" | "24h" | "7d" | "forever";
};

export type GeneralSettingsDraft = {
  language: "system" | "zh-CN" | "zh-TW" | "en-US";
  autoAcceptPermissions: boolean;
  /** 对齐 dsh：default / auto_review / full_access；与 autoAcceptPermissions 同步。 */
  permissionPreset: "default" | "auto_review" | "full_access";
  showReasoningSummaries: boolean;
  shellToolPartsExpanded: boolean;
  editToolPartsExpanded: boolean;
  showSessionProgressBar: boolean;
  /** 子任务出现时自动弹出右栏轻量阅读页签。 */
  autoOpenChildSessionPane: boolean;
  notificationsAgent: boolean;
  notificationsPermissions: boolean;
  notificationsErrors: boolean;
  soundsAgent: boolean;
  soundsPermissions: boolean;
  soundsErrors: boolean;
  updatesStartup: boolean;
  /** 发现新版本后自动下载安装并重启（默认关，需用户显式开启）。 */
  updatesAutoInstall: boolean;
  /** 单次任务最大工具调用轮数；0 = 不限制（默认），仅对新建会话生效。 */
  maxToolIterations: number;
  /** 关闭按钮行为：tray=最小化到系统托盘（默认，后台运行）；quit=直接退出；ask=每次询问。 */
  closeBehavior: "tray" | "quit" | "ask";
  /** 概览标尺位置：right=内容列右缘（默认）；left=内容列左缘。 */
  navigatorSide: "left" | "right";
  /** 概览标尺范围：all=全部消息（默认）；sent=仅「我发送」的消息。 */
  navigatorScope: "sent" | "all";
  /** 概览标尺样式：rail=经典尺标（默认）；sailing=帆船航线。 */
  navigatorStyle: "rail" | "sailing";
  /** 空闲内容保护（雾面水滴/云雾/冰霜屏保）：默认开启。 */
  contentProtectEnabled: boolean;
  /** 无操作多久后进入内容保护（秒）。 */
  contentProtectIdleSec: number;
  /** 内容保护视觉效果：水滴 / 云雾 / 冰霜。 */
  contentProtectEffect: "droplets" | "clouds" | "frost";
  /** 多窗口：开启后可在同一界面并排打开多个会话面板；关闭（默认）= 单窗口模式，
   *  点击会话在当前窗口打开。 */
  multiWindowEnabled: boolean;
};

type SettingsLocale = Exclude<GeneralSettingsDraft["language"], "system">;

const SETTINGS_TEXT = {
  "zh-CN": {
    followSystem: "跟随系统", back: "← 设置", sidebarIntro: "按使用场景管理界面、会话、通知和运行环境。",
    general: "通用", generalKicker: "基础", generalDesc: "调整界面显示、授权行为和会话中的消息展示方式。", basics: "基础", sessionDisplay: "会话显示",
    workspace: "工作区", workspaceKicker: "布局", workspaceDesc: "控制左侧导航中工作区模块是否显示。",
    models: "模型", modelsKicker: "模型", modelsDesc: "管理服务商、默认模型和模型显示状态。", modelsEmpty: "暂无模型信息。",
    dependencies: "插件", dependenciesKicker: "扩展", dependenciesDesc: "管理插件、技能和 MCP。",
    environment: "存储", environmentKicker: "基础", environmentDesc: "查看应用数据与资料库的占用空间。",
    api: "服务", apiKicker: "服务", apiDesc: "管理局域网 Host、云端与私有部署连接。",
    skills: "技能", skillsKicker: "扩展", skillsDesc: "管理已安装技能，并配置技能市场的搜索能力。",
    updates: "关于", updatesKicker: "应用", updatesDesc: "查看当前版本，并检查、安装桌面端更新。",
    notifications: "通知", notificationsKicker: "提醒", notificationsDesc: "控制哪些事件会发送系统通知。",
    sounds: "声音", soundsKicker: "提醒", soundsDesc: "控制 Agent、授权和错误事件的提示音。",
    language: "界面语言", languageDesc: "选择界面语言；系统会跟随当前环境。", autoAccept: "权限模式", autoAcceptDesc: "选择新会话默认权限档，并与输入框当前档同步：请求批准 / 替我审批 / 完全访问。",
    permissionDefault: "请求批准", permissionAuto: "替我审批", permissionFull: "完全访问",
    permissionFullConfirmTitle: "确认启用完全访问？", permissionFullConfirmDesc: "启用后将放开工作区围栏，并自动通过工具授权。仅在你信任后续任务时使用。",
    permissionFullAck: "我已了解风险，并愿意继续", permissionFullCancel: "取消", permissionFullEnable: "启用完全访问",
    reasoning: "推理摘要", reasoningDesc: "在对话中显示模型推理摘要。", shellParts: "Shell 工具详情", shellPartsDesc: "默认展开 Shell 工具调用详情。", editParts: "编辑工具详情", editPartsDesc: "默认展开编辑工具调用详情。", progressBar: "会话进度条", progressBarDesc: "在会话工作中显示进度条。", childAutoOpen: "子任务自动查看", childAutoOpenDesc: "子任务出现时自动在右侧栏打开实时阅读页签。", maxToolIterations: "单次任务最大工具调用次数", maxToolIterationsDesc: "限制单次任务的工具调用轮数；0 为不限制，对新建会话生效。", closeBehavior: "关闭按钮行为", closeBehaviorDesc: "点击窗口关闭按钮时的动作：最小化到系统托盘后台运行、直接退出，或每次询问。", closeBehaviorTray: "最小化到托盘", closeBehaviorQuit: "直接退出", closeBehaviorAsk: "每次询问", navigator: "概览标尺", navigatorDesc: "会话侧边的可拖动快速滚动标尺：点击跳转、长按拖动。", navigatorPreviewCaption: "实时预览", navigatorPosition: "标尺位置", navigatorPositionDesc: "贴内容列左缘或右缘。", navigatorPosLeft: "左", navigatorPosRight: "右", navigatorScope: "标尺范围", navigatorScopeDesc: "仅「我发送」的消息，或全部消息。", navigatorScopeSent: "仅我发送", navigatorScopeAll: "全部消息", navigatorStyle: "标尺样式", navigatorStyleDesc: "经典尺标或帆船航线跟随。", navigatorStyleRail: "尺标", navigatorStyleSailing: "帆船",
    contentProtect: "内容保护", contentProtectDesc: "空闲一段时间后遮盖界面，防止旁窥；关闭后不再自动进入。", contentProtectEffect: "保护效果", contentProtectEffectDesc: "选择空闲时的视觉保护样式。", contentProtectEffectDroplets: "雾面水滴", contentProtectEffectClouds: "云雾", contentProtectEffectFrost: "冰霜", contentProtectIdle: "保护等待时间", contentProtectIdleDesc: "无操作多久后进入内容保护。", multiWindow: "多窗口", multiWindowDesc: "开启后可在同一界面并排打开多个会话窗口；关闭时点击会话在当前窗口打开。", contentProtectIdle5s: "5 秒", contentProtectIdle10s: "10 秒", contentProtectIdle30s: "30 秒", contentProtectIdle60s: "1 分钟", contentProtectIdle120s: "2 分钟", contentProtectIdle300s: "5 分钟",
    theme: "主题", themeDesc: "在浅色和深色主题之间切换。", light: "浅色", dark: "深色", uiFont: "界面缩放", uiFontDesc: "等比缩放整个界面，含字号、间距与图标。", codeFont: "代码字号", codeFontDesc: "调整代码、终端和等宽文本大小。", fontSizeSection: "显示大小", fontSizeSectionDesc: "调整界面缩放与代码字号，拖动即时预览。", presetCompact: "紧凑", presetStandard: "标准", presetRoomy: "宽松", resetDefault: "重置",
    changes: "审查", changesDesc: "显示当前仓库变更列表。", worktree: "分支", worktreeDesc: "显示当前分支与分支切换入口。", terminal: "终端", terminalDesc: "显示内置终端入口。", skillsModuleDesc: "显示技能市场。",
    mobileControl: "本机 Host 服务", mobileControlReady: "由桌面进程内嵌提供与 CLI 相同的手机服务；配置偏好端口、授权与扫码连接。", mobileControlMissing: "本机 Host 由桌面内嵌，无需安装 giteam CLI。", service: "服务开关", serviceDesc: "是否在桌面进程内启动 Host（Control）服务。", port: "偏好端口", portDesc: "优先绑定的端口；若被占用会自动顺延，二维码使用实际监听端口。", listeningPort: "实际监听", listeningPortDesc: "当前 Host 正在监听的端口；与偏好端口不同时说明已自动顺延。", listeningPortRemapped: "偏好端口被占用，已顺延到此端口（扫码与连接地址使用此端口）。", publicUrl: "公开地址", publicUrlDesc: "可选，公网或局域网可访问地址；留空时自动取本机可用地址。", authMode: "授权模式", authModeDesc: "选择免认证访问，或要求输入配对码进行授权。", pairCodeAuth: "配对码授权", validPeriod: "有效期", validPeriodDesc: "仅在“配对码授权”下生效，用来控制当前配对码的过期时间。", currentPairCode: "当前配对码", currentPairCodeDesc: "二维码与手机端手动输入都会使用这里展示的配对码。", connectionAddress: "连接地址", authCode: "授权码", qrConnect: "二维码连接", qrConnectDesc: "手机端可直接扫码带入服务地址和当前授权方式。", noAuth: "无需认证", hours24: "24 小时", days7: "7 天", forever: "长期有效", refreshCode: "刷新配对码", copyUrl: "复制地址", qrDisabled: "开启服务后即可生成二维码", qrWaiting: "等待生成可访问地址…", agentApi: "Host 接口", agentApiBusy: "正在保存并重启本机 Host 服务。", agentApiDesc: "配置本机 Host 偏好端口。",
    apiKey: "API 密钥", apiKeyConfigured: "已配置；清空输入框并保存即可移除。", apiKeyDesc: "可选项；未配置时 AI 搜索会自动回退关键词搜索。",
    agentNotifications: "Agent 通知", agentNotificationsDesc: "Agent 完成或需要关注时发送通知。", permissionNotifications: "授权通知", permissionNotificationsDesc: "出现授权请求时发送通知。", errorNotifications: "错误通知", errorNotificationsDesc: "发生错误时发送通知。",
    agentSound: "Agent 提示音", agentSoundDesc: "Agent 完成或状态变化时播放提示音。", permissionSound: "授权提示音", permissionSoundDesc: "出现授权请求时播放提示音。", errorSound: "错误提示音", errorSoundDesc: "发生错误时播放提示音。",
    startupCheck: "启动时检查更新", startupCheckDesc: "应用启动后自动检查是否有新版本。",
    autoInstall: "自动更新", autoInstallDesc: "发现新版本后自动下载安装并重启，无需再点确认。",
    checkNow: "检查更新", checkNowDesc: "立即向 GitHub Releases 查询新版本。",
    currentVersion: "当前版本", currentVersionDesc: "本机正在运行的应用版本。",
    updateAvailable: "发现新版本", updateAvailableDesc: "下载并安装后需要重启应用。",
    installUpdate: "下载并安装", upToDate: "已是最新版本", downloading: "下载中", restartToUpdate: "重启以完成更新",
    updateUnsupported: "当前环境不支持在线更新", updateUnsupportedDesc: "请使用桌面端安装包运行以启用自动更新。",
    updateNotes: "更新内容", updateNotesEmpty: "此版本未提供更新说明。", updateFromTo: "版本", reviewWhatsNew: "查看更新内容", reviewWhatsNewDesc: "重新查看本次更新的说明", review: "查看", whatsNewLoadingLabel: "加载中…",
    save: "保存", saving: "保存中...", installFirst: "先安装", install: "安装", update: "更新", uninstall: "卸载", installing: "安装中", updating: "更新中", uninstalling: "卸载中", checking: "检查中...", check: "检查", refresh: "刷新", installed: "已安装", missing: "缺失", saveMobileTitle: "保存本机 Host 配置", installDependencyTitle: "安装 giteam CLI（可选）", saveToApply: "保存后生效"
  },
  "zh-TW": {}, "en-US": {}
} as const;

type SettingsTextKey = keyof typeof SETTINGS_TEXT["zh-CN"];

const SETTINGS_TEXT_OVERRIDES: Record<Exclude<SettingsLocale, "zh-CN">, Record<SettingsTextKey, string>> = {
  "zh-TW": {
    followSystem: "跟隨系統", back: "← 設定", sidebarIntro: "依使用情境管理介面、會話、通知與執行環境。",
    general: "一般", generalKicker: "基礎", generalDesc: "調整介面顯示、授權行為和會話中的訊息顯示方式。", basics: "基礎", sessionDisplay: "會話顯示",
    workspace: "工作區", workspaceKicker: "版面", workspaceDesc: "控制右側模組按鈕是否顯示，保留常用工作區。",
    models: "模型", modelsKicker: "模型", modelsDesc: "管理服務商、預設模型和模型顯示狀態。", modelsEmpty: "暫無模型資訊。",
    dependencies: "外掛", dependenciesKicker: "擴充", dependenciesDesc: "管理外掛、技能與 MCP。",
    environment: "儲存", environmentKicker: "基礎", environmentDesc: "查看應用資料與資料庫的佔用空間。",
    api: "服務", apiKicker: "服務", apiDesc: "管理區域網路控制、雲端與私有部署連線。",
    skills: "技能", skillsKicker: "擴充", skillsDesc: "管理已安裝技能，並設定技能市場搜尋能力。",
    updates: "關於", updatesKicker: "應用", updatesDesc: "查看目前版本，並檢查、安裝桌面端更新。",
    notifications: "通知", notificationsKicker: "提醒", notificationsDesc: "控制哪些事件會傳送系統通知。",
    sounds: "聲音", soundsKicker: "提醒", soundsDesc: "控制 Agent、授權和錯誤事件的提示音。",
    language: "介面語言", languageDesc: "選擇介面語言；系統會跟隨目前環境。", autoAccept: "權限模式", autoAcceptDesc: "選擇新會話預設權限檔，並與輸入框目前檔同步：請求批准 / 替我審批 / 完全訪問。",
    permissionDefault: "請求批准", permissionAuto: "替我審批", permissionFull: "完全訪問",
    permissionFullConfirmTitle: "確認啟用完全訪問？", permissionFullConfirmDesc: "啟用後將放開工作區圍欄，並自動通過工具授權。僅在你信任後續任務時使用。",
    permissionFullAck: "我已了解風險，並願意繼續", permissionFullCancel: "取消", permissionFullEnable: "啟用完全訪問",
    reasoning: "推理摘要", reasoningDesc: "在對話中顯示模型推理摘要。", shellParts: "Shell 工具詳情", shellPartsDesc: "預設展開 Shell 工具呼叫詳情。", editParts: "編輯工具詳情", editPartsDesc: "預設展開編輯工具呼叫詳情。", progressBar: "會話進度列", progressBarDesc: "在會話工作中顯示進度列。", childAutoOpen: "子任務自動查看", childAutoOpenDesc: "子任務出現時自動在右側欄開啟實時閱讀頁籤。", maxToolIterations: "單次任務最大工具呼叫次數", maxToolIterationsDesc: "限制單次任務的工具呼叫輪數；0 為不限制，對新建會話生效。", closeBehavior: "關閉按鈕行為", closeBehaviorDesc: "點擊視窗關閉按鈕時的動作：最小化到系統托盤背景執行、直接結束，或每次詢問。", closeBehaviorTray: "最小化到托盤", closeBehaviorQuit: "直接結束", closeBehaviorAsk: "每次詢問", navigator: "概覽標尺", navigatorDesc: "會話側邊的可拖動快速滾動標尺：點擊跳轉、長按拖動。", navigatorPreviewCaption: "即時預覽", navigatorPosition: "標尺位置", navigatorPositionDesc: "貼內容列左緣或右緣。", navigatorPosLeft: "左", navigatorPosRight: "右", navigatorScope: "標尺範圍", navigatorScopeDesc: "僅「我傳送」的訊息，或全部訊息。", navigatorScopeSent: "僅我傳送", navigatorScopeAll: "全部訊息", navigatorStyle: "標尺樣式", navigatorStyleDesc: "經典尺標或帆船航線跟隨。", navigatorStyleRail: "尺標", navigatorStyleSailing: "帆船",
    contentProtect: "內容保護", contentProtectDesc: "閒置一段時間後遮蓋介面，防止旁窺；關閉後不再自動進入。", contentProtectEffect: "保護效果", contentProtectEffectDesc: "選擇閒置時的視覺保護樣式。", contentProtectEffectDroplets: "霧面水滴", contentProtectEffectClouds: "雲霧", contentProtectEffectFrost: "冰霜", contentProtectIdle: "保護等待時間", contentProtectIdleDesc: "無操作多久後進入內容保護。", multiWindow: "多視窗", multiWindowDesc: "開啟後可在同一介面並排開啟多個會話視窗；關閉時點擊會話在當前視窗開啟。", contentProtectIdle5s: "5 秒", contentProtectIdle10s: "10 秒", contentProtectIdle30s: "30 秒", contentProtectIdle60s: "1 分鐘", contentProtectIdle120s: "2 分鐘", contentProtectIdle300s: "5 分鐘",
    theme: "主題", themeDesc: "在淺色和深色主題之間切換。", light: "淺色", dark: "深色", uiFont: "介面縮放", uiFontDesc: "等比縮放整個介面，含字號、間距與圖示。", codeFont: "程式碼字號", codeFontDesc: "調整程式碼、終端機和等寬文字大小。", fontSizeSection: "顯示大小", fontSizeSectionDesc: "調整介面縮放與程式碼字號，拖動即時預覽。", presetCompact: "緊湊", presetStandard: "標準", presetRoomy: "寬鬆", resetDefault: "重設",
    changes: "審查", changesDesc: "顯示目前倉庫變更列表。", worktree: "分支", worktreeDesc: "顯示目前分支與分支切換入口。", terminal: "終端機", terminalDesc: "顯示內建終端機入口。", skillsModuleDesc: "顯示技能市場。",
    mobileControl: "行動端控制", mobileControlReady: "設定行動端連線服務、連接埠、授權方式與掃碼連線。", mobileControlMissing: "需要先安裝 giteam 依賴，才可以啟用行動端控制服務。", service: "服務開關", serviceDesc: "控制行動端控制服務是否啟用。", port: "偏好連接埠", portDesc: "優先綁定的連接埠；若被占用會自動順延，QR Code 使用實際監聽連接埠。", listeningPort: "實際監聽", listeningPortDesc: "目前 Host 正在監聽的連接埠；與偏好連接埠不同時表示已自動順延。", listeningPortRemapped: "偏好連接埠被占用，已順延到此連接埠（掃碼與連線地址使用此連接埠）。", publicUrl: "公開地址", publicUrlDesc: "可選，公網或區域網路可存取地址；留空時自動取本機可用地址。", authMode: "授權模式", authModeDesc: "選擇免認證存取，或要求輸入配對碼進行授權。", pairCodeAuth: "配對碼授權", validPeriod: "有效期", validPeriodDesc: "僅在「配對碼授權」下生效，用來控制目前配對碼的過期時間。", currentPairCode: "目前配對碼", currentPairCodeDesc: "QR Code 與手機端手動輸入都會使用這裡顯示的配對碼。", connectionAddress: "連線地址", authCode: "授權碼", qrConnect: "QR Code 連線", qrConnectDesc: "手機端可直接掃碼帶入服務地址和目前授權方式。", noAuth: "無需認證", hours24: "24 小時", days7: "7 天", forever: "長期有效", refreshCode: "重新整理配對碼", copyUrl: "複製地址", qrDisabled: "啟用服務後即可產生 QR Code", qrWaiting: "等待產生可存取地址…", agentApi: "Giteam 介面", agentApiBusy: "正在儲存並重新啟動 Giteam 服務。", agentApiDesc: "設定 Giteam 服務連接埠。",
    apiKey: "API 金鑰", apiKeyConfigured: "已設定；清空輸入框並儲存即可移除。", apiKeyDesc: "可選項；未設定時 AI 搜尋會自動回退關鍵字搜尋。",
    agentNotifications: "Agent 通知", agentNotificationsDesc: "Agent 完成或需要關注時傳送通知。", permissionNotifications: "授權通知", permissionNotificationsDesc: "出現授權請求時傳送通知。", errorNotifications: "錯誤通知", errorNotificationsDesc: "發生錯誤時傳送通知。",
    agentSound: "Agent 提示音", agentSoundDesc: "Agent 完成或狀態變化時播放提示音。", permissionSound: "授權提示音", permissionSoundDesc: "出現授權請求時播放提示音。", errorSound: "錯誤提示音", errorSoundDesc: "發生錯誤時播放提示音。",
    startupCheck: "啟動時檢查更新", startupCheckDesc: "應用啟動後自動檢查是否有新版本。",
    autoInstall: "自動更新", autoInstallDesc: "發現新版本後自動下載安裝並重新啟動，無需再點確認。",
    checkNow: "檢查更新", checkNowDesc: "立即向 GitHub Releases 查詢新版本。",
    currentVersion: "目前版本", currentVersionDesc: "本機正在執行的應用版本。",
    updateAvailable: "發現新版本", updateAvailableDesc: "下載並安裝後需要重新啟動應用。",
    installUpdate: "下載並安裝", upToDate: "已是最新版本", downloading: "下載中", restartToUpdate: "重新啟動以完成更新",
    updateUnsupported: "目前環境不支援線上更新", updateUnsupportedDesc: "請使用桌面端安裝包執行以啟用自動更新。",
    updateNotes: "更新內容", updateNotesEmpty: "此版本未提供更新說明。", updateFromTo: "版本", reviewWhatsNew: "查看更新內容", reviewWhatsNewDesc: "重新查看本次更新的說明", review: "查看", whatsNewLoadingLabel: "載入中…",
    save: "儲存", saving: "儲存中...", installFirst: "先安裝", install: "安裝", update: "更新", uninstall: "解除安裝", installing: "安裝中", updating: "更新中", uninstalling: "解除安裝中", checking: "檢查中...", check: "檢查", refresh: "重新整理", installed: "已安裝", missing: "缺少", saveMobileTitle: "儲存行動端控制設定", installDependencyTitle: "先安裝 giteam 依賴", saveToApply: "儲存後生效"
  },
  "en-US": {
    followSystem: "Follow System", back: "← Settings", sidebarIntro: "Manage interface, sessions, notifications, and runtime by workflow.", general: "General", generalKicker: "Basics", generalDesc: "Adjust display, permissions, and session message behavior.", basics: "Basics", sessionDisplay: "Session Display", workspace: "Workspace", workspaceKicker: "Layout", workspaceDesc: "Choose which right-side workspace modules are visible.", models: "Models", modelsKicker: "Models", modelsDesc: "Manage providers, default models, and model visibility.", modelsEmpty: "No model information yet.", dependencies: "Plugins", dependenciesKicker: "Extensions", dependenciesDesc: "Manage plugins, skills, and MCP.", environment: "Storage", environmentKicker: "Basics", environmentDesc: "See how much space app data and the library use.", api: "Service", apiKicker: "Service", apiDesc: "Manage LAN control, cloud, and private gateway connections.", skills: "Skills", skillsKicker: "Extensions", skillsDesc: "Manage installed skills and Skills marketplace search.", updates: "About", updatesKicker: "App", updatesDesc: "View the current version and check or install desktop updates.", notifications: "Notifications", notificationsKicker: "Alerts", notificationsDesc: "Choose which events send system notifications.", sounds: "Sounds", soundsKicker: "Alerts", soundsDesc: "Control sounds for agent, permission, and error events.", language: "Language", languageDesc: "Choose the interface language; system follows your environment.", autoAccept: "Permission Mode", autoAcceptDesc: "Default permission tier for new sessions; syncs with the composer chip: Ask / Auto / Full access.",
    permissionDefault: "Ask", permissionAuto: "Auto approve", permissionFull: "Full access",
    permissionFullConfirmTitle: "Enable Full access?", permissionFullConfirmDesc: "Full access lifts workspace path confinement and auto-approves tool permissions. Only use it when you trust subsequent tasks.",
    permissionFullAck: "I understand the risks and want to continue", permissionFullCancel: "Cancel", permissionFullEnable: "Enable Full access", reasoning: "Reasoning Summaries", reasoningDesc: "Show model reasoning summaries in conversations.", shellParts: "Shell Tool Details", shellPartsDesc: "Expand Shell tool call details by default.", editParts: "Edit Tool Details", editPartsDesc: "Expand edit tool call details by default.", progressBar: "Session Progress Bar", progressBarDesc: "Show a progress bar while a session is working.", childAutoOpen: "Auto-open Subtasks", childAutoOpenDesc: "Automatically open a live subtask reading tab in the right panel.", maxToolIterations: "Max Tool Iterations", maxToolIterationsDesc: "Limit tool-calling rounds per task; 0 means unlimited. Applies to newly created sessions.", closeBehavior: "Close Button", closeBehaviorDesc: "What the window close button does: minimize to system tray, quit, or ask each time.", closeBehaviorTray: "Minimize to Tray", closeBehaviorQuit: "Quit", closeBehaviorAsk: "Ask Each Time", navigator: "Overview Rail", navigatorDesc: "A draggable fast-scroll rail on the side of the conversation — click to jump, drag to scrub.", navigatorPreviewCaption: "Live preview", navigatorPosition: "Rail Position", navigatorPositionDesc: "Place the rail on the left or right edge of the content column.", navigatorPosLeft: "Left", navigatorPosRight: "Right", navigatorScope: "Rail Scope", navigatorScopeDesc: "Show only messages you sent, or all messages.", navigatorScopeSent: "Only Mine", navigatorScopeAll: "All Messages", navigatorStyle: "Rail Style", navigatorStyleDesc: "Classic ruler or a sailing ship along a dashed route.", navigatorStyleRail: "Ruler", navigatorStyleSailing: "Sailing", contentProtect: "Content Protect", contentProtectDesc: "After idle time, cover the UI to prevent shoulder surfing. Turn off to disable.", contentProtectEffect: "Protect Effect", contentProtectEffectDesc: "Choose the idle visual protect style.", contentProtectEffectDroplets: "Rain droplets", contentProtectEffectClouds: "Clouds", contentProtectEffectFrost: "Frost", contentProtectIdle: "Protect After", contentProtectIdleDesc: "How long without input before content protect starts.", multiWindow: "Multi-window", multiWindowDesc: "Open multiple session panels side by side; off keeps single-panel behavior.", contentProtectIdle5s: "5 seconds", contentProtectIdle10s: "10 seconds", contentProtectIdle30s: "30 seconds", contentProtectIdle60s: "1 minute", contentProtectIdle120s: "2 minutes", contentProtectIdle300s: "5 minutes", theme: "Theme", themeDesc: "Switch between light and dark themes.", light: "Light", dark: "Dark", uiFont: "Interface Zoom", uiFontDesc: "Scale the entire interface, including text, spacing, and icons.", codeFont: "Code Font Size", codeFontDesc: "Adjust code, terminal, and monospace text size.", fontSizeSection: "Display Size", fontSizeSectionDesc: "Adjust interface zoom and code font size with live preview.", presetCompact: "Compact", presetStandard: "Standard", presetRoomy: "Roomy", resetDefault: "Reset", changes: "Changes", changesDesc: "Show current repository changes.", worktree: "Branch", worktreeDesc: "Show the current branch and branch switcher.", terminal: "Terminal", terminalDesc: "Show the built-in terminal entry.", skillsModuleDesc: "Show the Skills marketplace.", mobileControl: "Local Host", mobileControlReady: "Desktop embeds the same mobile Host as the CLI; configure preferred port, auth, and QR pairing.", mobileControlMissing: "Local Host is embedded in desktop; giteam CLI is optional.", service: "Service", serviceDesc: "Start the Host (Control) service inside the desktop process.", port: "Preferred Port", portDesc: "Preferred bind port; if busy, Host remaps automatically and QR uses the listening port.", listeningPort: "Listening Port", listeningPortDesc: "Port the Host is actually listening on; differs from preferred when remapped.", listeningPortRemapped: "Preferred port was busy; remapped here (QR and connection URL use this port).", publicUrl: "Public URL", publicUrlDesc: "Optional public or LAN-accessible URL. Leave blank to auto-pick a reachable local address.", authMode: "Auth Mode", authModeDesc: "Choose between direct access and pair-code-based authorization.", pairCodeAuth: "Pair Code", validPeriod: "Validity", validPeriodDesc: "Only applies in pair-code mode and controls when the current pair code expires.", currentPairCode: "Current Pair Code", currentPairCodeDesc: "The QR code and manual mobile input both use the current pair code shown here.", connectionAddress: "Connection URL", authCode: "Auth Code", qrConnect: "QR Connection", qrConnectDesc: "Mobile can scan this QR code to fill the service URL and current auth mode.", noAuth: "No Auth", hours24: "24 hours", days7: "7 days", forever: "Never expires", refreshCode: "Refresh Pair Code", copyUrl: "Copy URL", qrDisabled: "Enable the service to generate a QR code", qrWaiting: "Waiting for a reachable address…", agentApi: "Giteam API", agentApiBusy: "Saving and restarting the Giteam service.", agentApiDesc: "Configure the Giteam service port.", apiKey: "API Key", apiKeyConfigured: "Configured; clear the input and save to remove it.", apiKeyDesc: "Optional; AI search falls back to keyword search when unset.", agentNotifications: "Agent Notifications", agentNotificationsDesc: "Notify when the agent finishes or needs attention.", permissionNotifications: "Permission Notifications", permissionNotificationsDesc: "Notify when a permission request appears.", errorNotifications: "Error Notifications", errorNotificationsDesc: "Notify when an error occurs.", agentSound: "Agent Sound", agentSoundDesc: "Play a sound when the agent finishes or changes state.", permissionSound: "Permission Sound", permissionSoundDesc: "Play a sound when permission is requested.", errorSound: "Error Sound", errorSoundDesc: "Play a sound when an error occurs.", startupCheck: "Check for Updates on Startup", startupCheckDesc: "Automatically check for a new app version after launch.", autoInstall: "Automatic Updates", autoInstallDesc: "When a new version is found, download, install, and restart without asking.", checkNow: "Check for Updates", checkNowDesc: "Query GitHub Releases for a newer version now.", currentVersion: "Current Version", currentVersionDesc: "The app version running on this machine.", updateAvailable: "Update Available", updateAvailableDesc: "Download and install, then restart the app.", installUpdate: "Download & Install", upToDate: "You are up to date", downloading: "Downloading", restartToUpdate: "Restart to finish update", updateUnsupported: "In-app updates are unavailable here", updateUnsupportedDesc: "Use the desktop installer build to enable automatic updates.", updateNotes: "What's New", updateNotesEmpty: "No release notes were provided for this version.", updateFromTo: "Version", reviewWhatsNew: "Review What's New", reviewWhatsNewDesc: "Reopen the release notes for the current version", review: "View", whatsNewLoadingLabel: "Loading…", save: "Save", saving: "Saving...", installFirst: "Install first", install: "Install", update: "Update", uninstall: "Uninstall", installing: "Installing", updating: "Updating", uninstalling: "Uninstalling", checking: "Checking...", check: "Check", refresh: "Refresh", installed: "Installed", missing: "Missing", saveMobileTitle: "Save mobile control settings", installDependencyTitle: "Install giteam dependency first", saveToApply: "Save to apply"
  }
};

function normalizeSettingsLocale(value: string): SettingsLocale {
  const normalized = value.toLowerCase();
  if (normalized.startsWith("zh-tw") || normalized.startsWith("zh-hk")) return "zh-TW";
  if (normalized.startsWith("zh")) return "zh-CN";
  return "en-US";
}

export function getSettingsText(language: GeneralSettingsDraft["language"]): Record<SettingsTextKey, string> {
  const locale = language === "system" ? normalizeSettingsLocale(navigator.language || "zh-CN") : language;
  return locale === "zh-CN" ? { ...SETTINGS_TEXT["zh-CN"] } : { ...SETTINGS_TEXT["zh-CN"], ...SETTINGS_TEXT_OVERRIDES[locale] };
}

const LANGUAGE_OPTIONS: Array<{ value: GeneralSettingsDraft["language"]; label: string; system?: boolean }> = [
  { value: "system", label: "跟随系统", system: true },
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-TW", label: "繁體中文" },
  { value: "en-US", label: "English" }
];

function remoteRepoText(language: GeneralSettingsDraft["language"]) {
  if (language === "en-US") {
    return {
      title: "Remote Repositories", kicker: "Connection", description: "Choose the Remote Repo Service used by this Giteam client.",
      serviceUrl: "Service URL", serviceUrlDesc: "Use an http(s) address or a same-origin proxy path. The address is stored only on this client.",
      serviceApiKey: "API Key", serviceApiKeyDesc: "Optional key sent as X-API-Key when the service requires authentication.",
      test: "Test connection", save: "Save & use", reset: "Use default", effective: "Active endpoint",
    };
  }
  if (language === "zh-TW") {
    return {
      title: "遠端倉庫", kicker: "連線", description: "選擇這個 Giteam 用戶端要使用的遠端倉庫服務。",
      serviceUrl: "服務地址", serviceUrlDesc: "輸入 http(s) 位址或同源代理路徑。此地址只保存在目前用戶端。",
      serviceApiKey: "API Key", serviceApiKeyDesc: "選填；服務要求認證時會以 X-API-Key 傳送。",
      test: "測試連線", save: "儲存並使用", reset: "使用預設值", effective: "目前端點",
    };
  }
  return {
    title: "远程仓库", kicker: "连接", description: "选择此 Giteam 客户端要使用的远程仓库服务。",
    serviceUrl: "服务地址", serviceUrlDesc: "输入 http(s) 地址或同源代理路径。该地址只保存在当前客户端。",
    serviceApiKey: "API Key", serviceApiKeyDesc: "可选；服务要求认证时会通过 X-API-Key 发送。",
    test: "测试连接", save: "保存并使用", reset: "使用默认值", effective: "当前端点",
  };
}

type SettingsDialogProps = {
  theme: "dark" | "light";
  /** 嵌入工作区主区时不使用全屏 portal，也不显示「返回应用」。 */
  embedded?: boolean;
  /** 当前仓库路径（插件分区 MCP 标签页的仓库级配置作用域）。 */
  repoPath: string;
  runtimeStatus: RuntimeRequirementsStatus;
  onClose: () => void;
  onToggleTheme: () => void;
  onOpenRuntimeSetup: () => void;
  onOpenMobileControl: () => void;
  onOpenAgentApi: () => void;
  onOpenModelManager: () => void;
  onOpenSkillsMarketplaceSettings: () => void;
  generalSettings: GeneralSettingsDraft;
  onGeneralSettingsChange: (settings: GeneralSettingsDraft) => void;
  appVersion: string;
  appUpdateState: import("../../lib/appUpdater").AppUpdateState;
  onCheckAppUpdate: () => void;
  onInstallAppUpdate: () => void;
  onReopenUpdateCelebration: () => void | Promise<void>;
  agentPort: number;
  agentBusy: boolean;
  onAgentPortChange: (port: number) => void;
  onSaveAgentApi: () => void;
  skillsmpApiKey: string;
  skillsmpApiKeyDraft: string;
  onSkillsmpApiKeyDraftChange: (value: string) => void;
  onSaveSkillsmpApiKey: () => void;
  onClearSkillsmpApiKey: () => void;
  uiZoom: number;
  codeFontSize: number;
  onUiZoomChange: (value: number) => void;
  onCodeFontSizeChange: (value: number) => void;
  controlSettings: ControlServerSettingsDraft;
  controlBusy: boolean;
  controlInstalled: boolean;
  onControlSettingsChange: (settings: ControlServerSettingsDraft) => void;
  onSaveControlSettings: () => void;
  controlConnectionUrl: string;
  controlPairCode: string;
  controlPairQrUrl: string;
  /** 实际监听端口；与偏好端口不同时表示发生了顺延。 */
  controlListeningPort?: number;
  controlPortRemapped?: boolean;
  controlSettingsDirty: boolean;
  onRefreshControlPairCode: () => void;
  onCopyControlUrl: () => void;
  onMobileVisibilityChange?: (visible: boolean) => void;
  runtimeChecking: boolean;
  checkingDeps: Record<RuntimeDepName, boolean>;
  installingDep: string;
  installingElapsed: number;
  runtimeJob: RuntimeActionJobStatus | null;
  onRunDependencyAction: (name: RuntimeDepName, action: "install" | "update") => void;
  onRefreshRuntime: () => void;
  modelsContent?: ReactNode;
  initialSection?: InitialSettingsSectionId;
  skillsContent?: ReactNode;
  skillsCount?: number;
  skillsLoading?: boolean;
  onRefreshSkills?: () => void;
  onSkillsVisible?: () => void;
  onToggleControlService: (enabled: boolean) => void;
  remoteRepoServiceUrl: string;
  remoteRepoServiceDraft: string;
  remoteRepoServiceApiKeyDraft: string;
  remoteRepoServiceBusy: boolean;
  remoteRepoServiceNotice: string;
  onRemoteRepoServiceDraftChange: (value: string) => void;
  onRemoteRepoServiceApiKeyDraftChange: (value: string) => void;
  onTestRemoteRepoService: () => void;
  onSaveRemoteRepoService: () => void;
  onResetRemoteRepoService: () => void;
};

type SettingsSectionId = "general" | "pet" | "notifications" | "sounds" | "updates" | "appearance" | "models" | "mobile" | "environment" | "remoteRepos" | "proactive";
type InitialSettingsSectionId = SettingsSectionId | "modules" | "skillsmp" | "plugins" | "appearance";

type SettingsEntry = {
  title: string;
  description: string;
  action: ReactNode;
};

type SettingsSection = {
  id: SettingsSectionId;
  kicker: string;
  title: string;
  description: string;
  /** 内容区自带页头（如 Codex 式插件页），外层不再渲染 title/description */
  embedHeader?: boolean;
  entries?: Array<SettingsEntry>;
  content?: ReactNode;
};

type SettingsNavIcon = (props: SVGProps<SVGSVGElement>) => ReactNode;

const SETTINGS_SECTION_ICONS: Record<SettingsSectionId, SettingsNavIcon> = {
  general: SettingsIcon,
  pet: Cat,
  appearance: ImageIcon,
  models: PackageIcon,
  mobile: LinkIcon,
  environment: HardDrive,
  remoteRepos: SyncIcon,
  updates: AboutIcon,
  notifications: BellIcon,
  sounds: SoundIcon,
  proactive: AutomationIcon
};

function SwitchControl(props: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Switch
      checked={props.checked}
      disabled={props.disabled}
      onCheckedChange={props.onChange}
      aria-label={props.checked ? "已开启" : "已关闭"}
    />
  );
}

function PermissionPresetPicker(props: {
  value: GeneralSettingsDraft["permissionPreset"];
  labels: {
    default: string;
    auto: string;
    full: string;
    confirmTitle: string;
    confirmDesc: string;
    ack: string;
    cancel: string;
    enable: string;
  };
  onChange: (value: GeneralSettingsDraft["permissionPreset"]) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const current = props.value || "default";
  return (
    <>
      <Select
        value={current}
        onValueChange={(value) => {
          if (value === "full_access") {
            setConfirmOpen(true);
            return;
          }
          if (value === "default" || value === "auto_review") props.onChange(value);
        }}
      >
        <SelectTrigger className="h-8 w-52 rounded-md bg-muted/30 text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="default">{props.labels.default}</SelectItem>
            <SelectItem value="auto_review">{props.labels.auto}</SelectItem>
            <SelectItem value="full_access">{props.labels.full}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <FullAccessRiskDialog
        open={confirmOpen}
        title={props.labels.confirmTitle}
        description={props.labels.confirmDesc}
        acknowledgeLabel={props.labels.ack}
        cancelLabel={props.labels.cancel}
        confirmLabel={props.labels.enable}
        onOpenChange={setConfirmOpen}
        onConfirm={() => {
          setConfirmOpen(false);
          props.onChange("full_access");
        }}
      />
    </>
  );
}

function LanguagePicker(props: { value: GeneralSettingsDraft["language"]; systemLabel: string; onChange: (value: GeneralSettingsDraft["language"]) => void }) {
  const selected = LANGUAGE_OPTIONS.find((option) => option.value === props.value) || LANGUAGE_OPTIONS[0];
  const labelFor = (option: { label: string; system?: boolean }) => option.system ? props.systemLabel : option.label;
  return (
    <Select value={selected.value} onValueChange={(value) => props.onChange(value as GeneralSettingsDraft["language"])}>
      <SelectTrigger className="h-8 w-52 rounded-md bg-muted/30 text-sm">
        <SelectValue placeholder={labelFor(selected)} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {LANGUAGE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {labelFor(option)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

// 主题缩略图专用配色：硬编码而非 CSS 变量，确保两个预览始终各自固定外观，
// 不随当前应用主题变化。
const THEME_PRESETS = {
  light: {
    bg: "#ffffff",
    sidebar: "#eef1f5",
    panel: "#e2e6ec",
    text: "#2b2b2b",
    muted: "#c7ccd4",
    divider: "#e3e6eb",
    accent: "#0066b8",
    accentSoft: "#bcd8f0"
  },
  dark: {
    bg: "#1e1e1e",
    sidebar: "#25262a",
    panel: "#2d2d2d",
    text: "#d4d4d4",
    muted: "#4a4d52",
    divider: "#33353a",
    accent: "#0e639c",
    accentSoft: "#1f4d6e"
  }
} as const;

function ThemePreview(props: { variant: "light" | "dark" }) {
  const c = THEME_PRESETS[props.variant];
  return (
    <div className="flex h-11 w-full overflow-hidden rounded-[5px]" style={{ background: c.bg }}>
      <div
        className="flex w-[34%] flex-col gap-[3px] px-[5px] pt-[6px]"
        style={{ background: c.sidebar, borderRight: `1px solid ${c.divider}` }}
      >
        <span className="h-[3px] w-full rounded-full" style={{ background: c.muted }} />
        <span className="h-[3px] w-[85%] rounded-full" style={{ background: c.accentSoft }} />
        <span className="h-[3px] w-[64%] rounded-full" style={{ background: c.muted }} />
      </div>
      <div className="flex flex-1 flex-col gap-[4px] px-[6px] pt-[6px]">
        <span className="h-[4px] w-[52%] rounded-full" style={{ background: c.panel }} />
        <span className="mt-[3px] h-[3px] w-[84%] rounded-full" style={{ background: c.text, opacity: 0.9 }} />
        <span className="h-[3px] w-[58%] rounded-full" style={{ background: c.text, opacity: 0.4 }} />
        <span className="mt-[3px] h-[6px] w-[36%] rounded-full" style={{ background: c.accent }} />
      </div>
    </div>
  );
}

function ThemePicker(props: {
  value: "dark" | "light";
  lightLabel: string;
  darkLabel: string;
  onSelect: (value: "light" | "dark") => void;
}) {
  const options: Array<{ value: "light" | "dark"; label: string }> = [
    { value: "light", label: props.lightLabel },
    { value: "dark", label: props.darkLabel }
  ];
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      onValueChange={(value) => {
        if (value === "light" || value === "dark") props.onSelect(value);
      }}
      variant="outline"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.label}
          title={option.label}
          className="h-auto w-[88px] flex-col gap-1 p-1"
        >
          <ThemePreview variant={option.value} />
          <span className="text-[11px] leading-[14px]">{option.label}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function FontSlider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  presets: Array<{ label: string; value: number }>;
  format: (value: number) => string;
  resetLabel: string;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
  onReset: () => void;
  preview: ReactNode;
}) {
  // Official Slider: drag only updates the local draft preview; onValueCommit
  // (pointer release / keyboard release) applies to the app, keeping the drag
  // smooth without re-rendering the whole sections tree.
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-black/[0.08] bg-card p-3 shadow-[var(--gt-elev-card)] dark:border-border/70 dark:bg-card/40 dark:shadow-none">
      <div className="flex items-center justify-between gap-3">
        <strong className="text-sm font-semibold text-foreground">{props.label}</strong>
        <ButtonGroup className="bg-muted/40 p-0.5 shadow-none">
          {props.presets.map((preset) => {
            const active = props.value === preset.value;
            return (
              <Button
                key={preset.value}
                type="button"
                variant="ghost"
                onClick={() => { props.onChange(preset.value); props.onCommit(preset.value); }}
                className={cn(
                  "h-5 rounded px-2 py-0 text-[11px] font-medium",
                  active ? "bg-background text-foreground shadow-sm hover:bg-background hover:text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {preset.label}
              </Button>
            );
          })}
        </ButtonGroup>
      </div>
      <div className="flex items-center gap-3">
        <Slider
          className="flex-1"
          min={props.min}
          max={props.max}
          step={props.step}
          value={[props.value]}
          onValueChange={(values) => props.onChange(values[0])}
          onValueCommit={(values) => props.onCommit(values[0])}
          aria-label={props.label}
        />
        <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-muted-foreground">
          {props.format(props.value)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={props.onReset}
          title={props.resetLabel}
          aria-label={props.resetLabel}
          className="size-5 rounded-md text-muted-foreground hover:bg-muted/60 hover:text-foreground [&_svg]:size-3.5"
        >
          <RefreshIcon />
        </Button>
      </div>
      {props.preview}
    </div>
  );
}

function ZoomPreview(props: { zoom: number }) {
  // 用 CSS zoom 包裹样例，等比缩放即时反映界面缩放效果；origin 顶部对齐避免居中跳动。
  return (
    <div className="overflow-hidden rounded-md border border-border/60 bg-background">
      <div style={{ zoom: `${props.zoom}%` } as CSSProperties} className="origin-top-left">
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="size-2 rounded-full" style={{ background: "var(--accent)" }} />
          <span className="text-[12px] font-semibold text-foreground">Giteam</span>
          <span className="text-[11px] text-muted-foreground">· 设置 · 通用</span>
        </div>
        <div className="flex items-center gap-2 px-3 pb-2.5">
          <span className="h-[3px] w-10 rounded-full bg-foreground/80" />
          <span className="h-[3px] w-16 rounded-full bg-muted-foreground/60" />
        </div>
      </div>
    </div>
  );
}

function CodePreview(props: { fontSize: number }) {
  return (
    <div className="overflow-hidden rounded-md border border-border/60 bg-background px-3 py-2">
      <pre className="m-0 overflow-hidden font-mono text-foreground" style={{ fontSize: props.fontSize, lineHeight: 1.55 }}>
        <code>{'const greet = (name: string) => {\n  return `Hello, ${name}!`;\n};'}</code>
      </pre>
    </div>
  );
}

function WhatsNewReviewButton(props: {
  label: string;
  loadingLabel: string;
  onReopen: () => void | Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={loading}
      onClick={async () => {
        setLoading(true);
        try {
          await props.onReopen();
        } finally {
          setLoading(false);
        }
      }}
    >
      {loading ? props.loadingLabel : props.label}
    </Button>
  );
}

function FontSizeSection(props: {
  text: Record<SettingsTextKey, string>;
  uiZoom: number;
  codeFontSize: number;
  onUiZoomChange: (value: number) => void;
  onCodeFontSizeChange: (value: number) => void;
}) {
  // 拖动中的预览草稿保持在局部：滑动时只更新 draft 驱动预览，
  // 不上抛到 SettingsDialog 顶层（避免整棵 sections 树重算与全局 zoom/字号重排）；
  // 松手（onCommit）时才回调 hook 真正应用，拖动因此丝滑。
  const [zoomDraft, setZoomDraft] = useState(props.uiZoom);
  const [codeDraft, setCodeDraft] = useState(props.codeFontSize);

  useEffect(() => { setZoomDraft(props.uiZoom); }, [props.uiZoom]);
  useEffect(() => { setCodeDraft(props.codeFontSize); }, [props.codeFontSize]);

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <div className="text-sm font-medium text-muted-foreground">{props.text.fontSizeSection}</div>
        <div className="text-[11px] text-muted-foreground/70">{props.text.fontSizeSectionDesc}</div>
      </div>
      <FontSlider
        label={props.text.uiFont}
        value={zoomDraft}
        min={UI_ZOOM_RANGE.min}
        max={UI_ZOOM_RANGE.max}
        step={1}
        presets={[
          { label: props.text.presetCompact, value: 90 },
          { label: props.text.presetStandard, value: 100 },
          { label: props.text.presetRoomy, value: 110 }
        ]}
        format={(value) => `${value}%`}
        resetLabel={props.text.resetDefault}
        onChange={setZoomDraft}
        onCommit={props.onUiZoomChange}
        onReset={() => {
          setZoomDraft(UI_ZOOM_RANGE.default);
          props.onUiZoomChange(UI_ZOOM_RANGE.default);
        }}
        preview={<ZoomPreview zoom={zoomDraft} />}
      />
      <FontSlider
        label={props.text.codeFont}
        value={codeDraft}
        min={CODE_FONT_RANGE.min}
        max={CODE_FONT_RANGE.max}
        step={1}
        presets={[
          { label: props.text.presetCompact, value: 11 },
          { label: props.text.presetStandard, value: 12 },
          { label: props.text.presetRoomy, value: 14 }
        ]}
        format={(value) => `${value}px`}
        resetLabel={props.text.resetDefault}
        onChange={setCodeDraft}
        onCommit={props.onCodeFontSizeChange}
        onReset={() => {
          setCodeDraft(CODE_FONT_RANGE.default);
          props.onCodeFontSizeChange(CODE_FONT_RANGE.default);
        }}
        preview={<CodePreview fontSize={codeDraft} />}
      />
    </section>
  );
}

function SettingsRows(props: { entries: Array<SettingsEntry> }) {
  // Official Item composition: title/description/actions with focus-visible
  // and hover states owned by the component (no per-row grid overrides).
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
      {props.entries.map((entry, index) => (
        <Item
          key={entry.title}
          variant="outline"
          className={cn(
            "gap-6 rounded-none border-0 border-b px-4 py-3 last:border-b-0",
            index > 0 && "border-t-0"
          )}
        >
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle className="leading-6 font-semibold">{entry.title}</ItemTitle>
            <ItemDescription className="text-[13px] leading-5">{entry.description}</ItemDescription>
          </ItemContent>
          <ItemActions className="min-w-40 justify-end">{entry.action}</ItemActions>
        </Item>
      ))}
    </div>
  );
}

function SettingsGroup(props: { title: string; entries: Array<SettingsEntry>; wide?: boolean }) {
  return (
    <ItemGroup className={cn("gap-2.5", props.wide ? "w-full" : undefined)}>
      <div className="px-1 text-sm font-medium text-muted-foreground">{props.title}</div>
      <SettingsRows entries={props.entries} />
    </ItemGroup>
  );
}

export type PluginsSettingsSectionProps = {
  repoPath: string;
  dependenciesTitle: string;
  dependenciesDesc: string;
  installLabel: string;
  runtimeHeaderActionText: string;
  pluginDeps: RuntimeDependencyStatus[];
  runtimeBusy: boolean;
  checkingDeps: Record<RuntimeDepName, boolean>;
  installingDep: string;
  installingElapsed: number;
  runtimeJob: RuntimeActionJobStatus | null;
  onOpenRuntimeSetup: () => void;
  onRunDependencyAction: (name: RuntimeDepName, action: "install" | "update") => void;
  /** 已安装 pi skills 分组（由 useAgentInstalledSkills 提供，随插件卡片展示）。 */
  skillsGroups?: Array<{
    name: string;
    description?: string;
    items: Array<{ name?: string; path?: string; description?: string; agents?: string[]; enabled?: boolean }>;
    removableItems: Array<{ path?: string; description?: string; agents?: string[] }>;
  }>;
  onRemoveSkillGroup?: (group: { name: string; removableItems: Array<{ path?: string }> }) => void;
  onSetSkillGroupEnabled?: (group: { name: string; items?: Array<{ name?: string }> }, enabled: boolean) => void;
  onBrowseMarketplace?: () => void;
  text: Pick<
    Record<SettingsTextKey, string>,
    "dependencies" | "install" | "update" | "installing" | "updating" | "installed" | "missing"
  >;
};

/** 存储总览行（设置「存储」模块，数据来自 library_storage_overview；参考图同款行式布局）。 */
type StorageRow = { title: string; subtitle: string; value?: string; action?: React.ReactNode };

function StorageSection() {
  const [overview, setOverview] = useState<{
    libraryRoot: string; activeCount: number; activeBytes: number;
    trashCount: number; trashBytes: number; appDataRoot: string; appDataBytes: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [purging, setPurging] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await invoke<{
        library_root: string; active_count: number; active_bytes: number;
        trash_count: number; trash_bytes: number; app_data_root: string; app_data_bytes: number;
      }>("library_storage_overview");
      setOverview({
        libraryRoot: result.library_root, activeCount: result.active_count, activeBytes: result.active_bytes,
        trashCount: result.trash_count, trashBytes: result.trash_bytes, appDataRoot: result.app_data_root, appDataBytes: result.app_data_bytes,
      });
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  };
  const pathTail = (p: string) => p.split("/").filter(Boolean).slice(-2).join("/");

  const purgeTrash = async () => {
    if (!overview?.trashCount || purging) return;
    if (!window.confirm(`彻底删除回收站里的 ${overview.trashCount} 项？此操作不可撤销。`)) return;
    setPurging(true);
    try {
      await invoke("library_trash_empty");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setPurging(false);
    }
  };
  const showInFinder = (p: string) => {
    void invoke("open_local_path", { path: p }).catch((e) => setError(String(e)));
  };

  const rows: StorageRow[] = overview ? [
    {
      title: "应用数据",
      subtitle: `${pathTail(overview.appDataRoot)} · 会话、记忆、索引等运行数据`,
      value: formatBytes(overview.appDataBytes),
      action: (
        <button type="button" onClick={() => showInFinder(overview.appDataRoot)} className="shrink-0 rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
          打开目录
        </button>
      ),
    },
    {
      title: "资料库",
      subtitle: `${pathTail(overview.libraryRoot)} · ${overview.activeCount} 个文件`,
      value: formatBytes(overview.activeBytes),
      action: (
        <button type="button" onClick={() => showInFinder(overview.libraryRoot)} className="shrink-0 rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
          打开目录
        </button>
      ),
    },
    {
      title: "资料库回收站",
      subtitle: `${overview.trashCount} 项 · ${formatBytes(overview.trashBytes)}；放回回收站 30 天后自动彻底删除`,
      action: overview.trashCount > 0 ? (
        <button
          type="button"
          disabled={purging}
          onClick={() => void purgeTrash()}
          className="shrink-0 rounded-md border border-border/70 px-2.5 py-1 text-[12px] text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
        >
          {purging ? "清空中…" : "清空回收站"}
        </button>
      ) : undefined,
    },
  ] : [];

  if (error && !overview) {
    return <div className="rounded-lg border border-destructive px-3 py-2 text-[12px] text-destructive">{error}</div>;
  }
  if (!overview) {
    return <div className="py-6 text-center text-[12px] text-muted-foreground">正在统计存储占用…</div>;
  }
  return (
    <div className="space-y-3">
      {error ? <div className="rounded-lg border border-destructive px-3 py-2 text-[12px] text-destructive">{error}</div> : null}
      <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
        {rows.map((row) => (
          <li key={row.title} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-foreground">{row.title}</div>
              <div className="mt-0.5 truncate text-[12px] text-muted-foreground">{row.subtitle}</div>
            </div>
            {row.action}
            {row.value ? <span className="shrink-0 text-sm tabular-nums text-foreground">{row.value}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuntimePluginsCard(props: PluginsSettingsSectionProps) {
  const deps = props.pluginDeps;
  if (deps.length === 0) {
    return (
      <Empty className="min-h-16 flex-none">
        <EmptyHeader>
          <EmptyTitle className="text-sm">运行环境就绪</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
      {deps.map((dep) => {
        const depName = dep.name as RuntimeDepName;
        const depJob = props.runtimeJob?.name === dep.name ? props.runtimeJob : null;
        const depJobRunning = depJob?.status === "running";
        const installingThis = props.installingDep === dep.name;
        const busy =
          depJobRunning
          || installingThis
          || (Boolean(props.installingDep) && props.installingDep !== dep.name)
          || props.runtimeBusy;
        const installed = dep.installed;
        const action: "install" | "update" = installed ? "update" : "install";
        const runningAction = depJobRunning ? depJob?.action : installingThis ? action : null;
        const buttonLabel = runningAction === "update"
          ? props.text.updating
          : runningAction === "install"
            ? props.text.installing
            : installed
              ? props.text.update
              : props.text.install;
        const subtitle = installed
          ? [dep.version, dep.path].filter(Boolean).join(" · ") || props.text.installed
          : dep.installHint || props.text.missing;
        return (
          <li key={dep.name} className="flex items-center gap-3 px-4 py-3">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
              aria-hidden
            >
              <Package className="size-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <strong className="truncate text-sm font-semibold text-foreground">{dep.name}</strong>
                <Badge
                  variant={installed ? "secondary" : "outline"}
                  className="shrink-0 normal-case tracking-normal"
                >
                  {installed ? props.text.installed : props.text.missing}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-[13px] text-muted-foreground" title={subtitle}>
                {subtitle}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant={installed ? "outline" : "secondary"}
              className="h-8 shrink-0 rounded-lg px-3 text-[13px]"
              disabled={busy}
              onClick={() => props.onRunDependencyAction(depName, action)}
            >
              {buttonLabel}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** 统一插件页：左侧导航（插件 / 技能 / MCP），右侧对应内容；已安装列表平铺不分组。 */
export function PluginsSettingsSection(props: PluginsSettingsSectionProps) {
  const [searchQuery, setSearchQuery] = useState("");
  // 插件目录数据在父级获取一次，左栏已安装列表与右侧网格共用同一份，
  // 保证图标/安装态完全一致且任何变更只触发一次扫描。
  const [catalogGroups, setCatalogGroups] = useState<PluginMarketplaceGroup[]>([]);
  const refreshCatalog = useCallback(async (repoPathValue: string) => {
    if (!repoPathValue) return;
    try {
      const next = await listPluginMarketplaceGroups(repoPathValue);
      setCatalogGroups(mergeInstalledIntoMarketplace(next));
    } catch {
      /* 目录扫描失败时保留旧数据，主内容区会展示具体错误 */
    }
  }, []);
  useEffect(() => {
    void refreshCatalog(props.repoPath);
  }, [refreshCatalog, props.repoPath]);
  const [activeNav, setActiveNav] = useState<PluginsNavKey>("plugins");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [mcpAddOpen, setMcpAddOpen] = useState(false);
  const [gitAddOpen, setGitAddOpen] = useState(false);
  /** Git 安装完成后递增，触发插件网格静默刷新。 */
  const [gitRefreshSignal, setGitRefreshSignal] = useState(0);
  /** 安装飞行特效：点击时捕获起点矩形，安装+刷新完成后飞入左侧已安装条目。 */
  const [installFlight, setInstallFlight] = useState<InstallFlightState>(null);
  /** 飞行落地后左侧条目高亮 id（短暂闪烁）。 */
  const [installedHighlightId, setInstalledHighlightId] = useState("");
  const flightPluginRef = useRef("");
  const highlightTimerRef = useRef<number | null>(null);

  /** 点击安装瞬间捕获市场卡片图标位置（此时卡片尚未被刷新移除）。 */
  const captureInstallRect = useCallback((pluginId: string) => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const card = document.querySelector(`[data-plugin-card-id="${pluginId}"]`);
    const rect = (card?.querySelector("img") ?? card)?.getBoundingClientRect() ?? null;
    // 市场卡片 id 形如 `name@marketplace`；安装后落地的 giteam 条目与左栏
    // `data-installed-target-id` 都使用裸名，这里提前归一，飞行探测/高亮共用。
    const bareId = pluginId.split("@")[0];
    flightPluginRef.current = bareId;
    setInstallFlight({ pluginId: bareId, fromRect: rect, nonce: Date.now() });
  }, []);

  /** 飞行完成 → 移除特效并让左侧条目高亮约 1.2s。 */
  const handleFlightDone = useCallback(() => {
    setInstallFlight(null);
    const pluginId = flightPluginRef.current;
    if (!pluginId) return;
    setInstalledHighlightId(pluginId);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setInstalledHighlightId("");
      highlightTimerRef.current = null;
    }, 1200);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);
  /** 已安装插件的详情/管理视图（非空时右栏切换为详情页）。 */
  const [detailId, setDetailId] = useState("");
  // 详情缓存放在本层（而非 PluginDetailView 内部）：返回列表不再随详情组件
  // 卸载而销毁，重开同一插件直接命中缓存秒开（后台静默刷新保新鲜）。
  const detailCacheRef = useRef(new Map<string, PluginDetail>());
  const openDetail = useCallback((pluginId: string) => setDetailId(pluginId), []);
  const closeDetail = useCallback(() => setDetailId(""), []);
  // 类型导航是纯视图切换：点击「插件/技能/MCP」只渲染对应列表，与任何具体插件无关。
  const switchNav = useCallback((key: PluginsNavKey) => {
    setDetailId("");
    setActiveNav(key);
  }, []);

  const openAddMcp = () => {
    setAddMenuOpen(false);
    setMcpAddOpen(true);
  };
  const openAddGit = () => {
    setAddMenuOpen(false);
    setGitAddOpen(true);
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="settings-title" className="text-xl font-semibold tracking-[-0.02em] text-foreground">
            {props.dependenciesTitle}
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{props.dependenciesDesc}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {props.onBrowseMarketplace ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-full border-border/80 bg-transparent px-3 text-[13px] font-normal text-foreground shadow-none hover:bg-muted/50"
              onClick={props.onBrowseMarketplace}
            >
              浏览目录
            </Button>
          ) : null}
          <DropdownMenu open={addMenuOpen} onOpenChange={setAddMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="contrast"
                size="sm"
                className="h-8 rounded-full px-3.5 text-[13px]"
                disabled={!props.repoPath}
              >
                <Plus data-icon="inline-start" aria-hidden="true" />
                添加
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[10rem] rounded-lg p-1">
              <DropdownMenuItem
                className="gap-2 rounded-md px-2 py-1.5 text-[13px] [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:stroke-[1.5] [&_svg]:text-muted-foreground"
                onClick={openAddMcp}
              >
                <Plug />
                连接 MCP
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 rounded-md px-2 py-1.5 text-[13px] [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:stroke-[1.5] [&_svg]:text-muted-foreground"
                onClick={openAddGit}
              >
                <GitBranch />
                从 Git 安装插件
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-10">
        {/* 左栏：类型导航 + 已安装平铺列表（图标 + 名称，不区分来源）。 */}
        <aside className="flex w-full shrink-0 flex-col lg:sticky lg:top-8 lg:w-64 lg:max-h-[calc(100vh-12rem)] lg:self-start">
          <SmoothPluginsAside>
              <nav className="flex flex-col gap-1" aria-label="插件分类导航">
                {PLUGINS_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => switchNav(item.key)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors",
                        active
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      )}
                      aria-current={active ? "page" : undefined}
                    >
                      <Icon className={cn("size-4 shrink-0", active ? "text-foreground" : "text-muted-foreground")} strokeWidth={1.75} />
                      {item.label}
                    </button>
                  );
                })}
              </nav>

            <div className="mt-5">
              <div className="px-1 pb-1.5 text-[12px] font-medium tracking-wide text-muted-foreground">已安装</div>
              <InstalledPluginsList
                repoPath={props.repoPath}
                mergedGroups={catalogGroups}
                highlightId={installedHighlightId}
                listFilter={activeNav}
                selectedId={activeNav === "plugins" ? detailId : ""}
                skillsGroups={props.skillsGroups}
                onSkillSelect={() => switchNav("skills")}
                onSelectMissing={closeDetail}
                onSelectEntry={(entry) => {
                  // 左选右显：点击已选中条目收起详情回到列表，再次点击重新打开。
                  if (activeNav === "plugins" && detailId === entry.id) {
                    closeDetail();
                    return;
                  }
                  setActiveNav("plugins");
                  openDetail(entry.id);
                }}
              />
            </div>
          </SmoothPluginsAside>
        </aside>

        {/* 右栏：详情/管理视图，或当前导航对应内容。两态都常驻挂载，只在数据层切换，
            避免点进详情/返回时整页重载闪跳。 */}
        <section className="relative min-w-0 flex-1">
          <div
            className={cn(
              "transition-opacity duration-150 ease-out",
              activeNav === "plugins" && detailId
                ? "opacity-100"
                : "pointer-events-none invisible absolute inset-0 opacity-0"
            )}
            aria-hidden={!(activeNav === "plugins" && detailId)}
          >
            {activeNav === "plugins" && detailId ? (
              <PluginDetailView
                repoPath={props.repoPath}
                pluginId={detailId}
                detailCacheRef={detailCacheRef}
                onBack={closeDetail}
                onRemoved={() => setGitRefreshSignal((value) => value + 1)}
              />
            ) : null}
          </div>

          <div
            className={cn(
              "transition-opacity duration-150 ease-out",
              activeNav === "plugins" && !detailId
                ? "opacity-100"
                : "pointer-events-none invisible absolute inset-0 opacity-0"
            )}
            aria-hidden={!(activeNav === "plugins" && !detailId)}
          >
            <AgentPluginGridHost
              repoPath={props.repoPath}
              searchQuery={searchQuery}
              mcpAddOpen={mcpAddOpen}
              refreshSignal={gitRefreshSignal}
              catalogGroups={catalogGroups}
              onCatalogChanged={() => void refreshCatalog(props.repoPath)}
              skillsGroups={props.skillsGroups}
              onRemoveSkillGroup={props.onRemoveSkillGroup}
              onSetSkillGroupEnabled={props.onSetSkillGroupEnabled}
              onOpenEntry={openDetail}
              onInstallStart={captureInstallRect}
              onDataChanged={() => setGitRefreshSignal((value) => value + 1)}
              headerSlot={
                <div className="relative mb-3">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="搜索插件、技能或 MCP"
                    className="h-9 rounded-full bg-muted/40 pl-9 text-[13px]"
                    aria-label="搜索插件"
                  />
                </div>
              }
            />
          </div>

          {/* 技能/MCP 与插件层一致：常驻挂载、visibility 切换——切走不卸载，
              切回不重新挂载/拉数据，消除"每次切换都在重新加载"的感觉。 */}
          <div
            className={cn(
              "transition-opacity duration-150 ease-out",
              activeNav === "skills"
                ? "opacity-100"
                : "pointer-events-none invisible absolute inset-0 opacity-0"
            )}
            aria-hidden={activeNav !== "skills"}
          >
            <AgentSkillsGridHost
              repoPath={props.repoPath}
              skillsGroups={props.skillsGroups}
              onRemoveSkillGroup={props.onRemoveSkillGroup}
              onSetSkillGroupEnabled={props.onSetSkillGroupEnabled}
            />
          </div>

          <div
            className={cn(
              "transition-opacity duration-150 ease-out",
              activeNav === "mcp"
                ? "opacity-100"
                : "pointer-events-none invisible absolute inset-0 opacity-0"
            )}
            aria-hidden={activeNav !== "mcp"}
          >
            <AgentMcpPane repoPath={props.repoPath} searchQuery={searchQuery} />
          </div>
        </section>
      </div>

      {installFlight ? (
        <InstallFlightEffect
          pluginId={installFlight.pluginId}
          fromRect={installFlight.fromRect}
          nonce={installFlight.nonce}
          onDone={handleFlightDone}
        />
      ) : null}

      <AgentMcpSection
        repoPath={props.repoPath}
        embeddedUnified
        searchQuery={searchQuery}
        addOpen={mcpAddOpen}
        onAddOpenChange={setMcpAddOpen}
      />
      <GitInstallDialog
        repoPath={props.repoPath}
        open={gitAddOpen}
        onOpenChange={setGitAddOpen}
        onInstalled={() => setGitRefreshSignal((value) => value + 1)}
      />

    </div>
  );
}

/**
 * 惯性滚动容器：Lenis 接管滚轮（与 AgentMessageStream/StatsView 一致的 lerp 手感），
 * 触控板/拖动/滚动条走原生。wrapper==content 时只读写 scrollTop，不改布局。
 */
export function useLenisWheelInertia(
  elementRef: React.RefObject<HTMLElement | null>,
  deps: ReadonlyArray<unknown> = []
) {
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    const reduceMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let lenis: Lenis | null = null;

    const setup = () => {
      lenis?.destroy();
      lenis = null;
      if (reduceMotionQuery?.matches) return;
      // wrapper==content：Lenis 只插值 scrollTop（原生滚动位），外层 grid/flex 布局不受影响。
      lenis = new Lenis({
        wrapper: element,
        content: element,
        eventsTarget: element,
        smoothWheel: true,
        syncTouch: false,
        // lerp（不用 duration）：连续/快速 wheel 是改目标而非重启动画，快滑才能一泻到底。
        lerp: 0.075,
        wheelMultiplier: 1.35,
        orientation: "vertical",
        gestureOrientation: "vertical",
        // 内层嵌套滚动容器（如列表）悬停时本实例让位。
        allowNestedScroll: true,
        overscroll: false,
        autoRaf: true,
      });
    };

    setup();
    reduceMotionQuery?.addEventListener?.("change", setup);
    return () => {
      reduceMotionQuery?.removeEventListener?.("change", setup);
      lenis?.destroy();
      lenis = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** 左栏惯性滚动：导航 + 已安装列表共用一个滚动容器（复用上面的统一挂载逻辑）。 */
function SmoothPluginsAside({ children }: { children: ReactNode }) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  useLenisWheelInertia(wrapperRef);

  return (
    <div
      ref={wrapperRef}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {children}
    </div>
  );
}

type PluginsNavKey = "plugins" | "skills" | "mcp";

const PLUGINS_NAV_ITEMS: Array<{ key: PluginsNavKey; label: string; icon: typeof Puzzle }> = [
  { key: "plugins", label: "插件", icon: Puzzle },
  { key: "skills", label: "技能", icon: Boxes },
  { key: "mcp", label: "MCP", icon: Plug },
];

/** MCP 导航面板：直接复用 MCP 完整面板（含添加入口由顶部“添加”承担）。 */
function AgentMcpPane({ repoPath, searchQuery }: { repoPath: string; searchQuery: string }) {
  return <AgentMcpSection repoPath={repoPath} searchQuery={searchQuery} embeddedUnified={false} />;
}

/** 插件扫描 + skills 卡片拼装（数据拉取与过滤统一在此托管）。 */
function AgentPluginGridHost({
  repoPath,
  searchQuery,
  mcpAddOpen,
  refreshSignal,
  catalogGroups,
  onCatalogChanged,
  skillsGroups,
  onRemoveSkillGroup,
  onSetSkillGroupEnabled,
  onOpenEntry,
  onInstallStart,
  onDataChanged,
  headerSlot,
}: {
  repoPath: string;
  searchQuery: string;
  mcpAddOpen: boolean;
  refreshSignal: number;
  /** 父级提供的已合并插件目录数据（与左栏共用）。 */
  catalogGroups: PluginMarketplaceGroup[];
  /** 网格内安装/移除后通知父级重新扫描目录。 */
  onCatalogChanged: () => void;
  skillsGroups?: PluginsSettingsSectionProps["skillsGroups"];
  onRemoveSkillGroup?: PluginsSettingsSectionProps["onRemoveSkillGroup"];
  onSetSkillGroupEnabled?: PluginsSettingsSectionProps["onSetSkillGroupEnabled"];
  onOpenEntry?: (pluginId: string) => void;
  /** 市场安装点击瞬间回调（捕获卡片图标位置，供飞行特效使用）。 */
  onInstallStart?: (pluginId: string) => void;
  /** 网格内数据变更（安装/移除）已落库，父级据此刷新左栏已安装列表。 */
  onDataChanged?: () => void;
  headerSlot?: ReactNode;
}) {
  const groups = catalogGroups;
  const loading = false;
  const [error, setError] = useState("");
  // 并发动作（连续点多个安装/开关/移除）各自独立持有 busy 态，互不覆盖。
  const [busyKeys, setBusyKeys] = useState<Set<string>>(new Set());
  const [mcpServices, setMcpServices] = useState<McpServiceStatus[]>([]);
  /** 待确认删除的插件 id（Tauri 无原生 confirm，改用 AlertDialog）。 */
  const [removeConfirmId, setRemoveConfirmId] = useState("");

  const refreshMcp = useCallback(async () => {
    if (!repoPath) return;
    try {
      setMcpServices(await listMcpServices(repoPath));
    } catch {
      /* MCP 列表失败不影响插件卡片；具体错误在 MCP 添加流程里展示 */
    }
  }, [repoPath]);

  useEffect(() => {
    void refreshMcp();
  }, [refreshMcp]);

  // MCP 添加对话框关闭后刷新服务列表（新增/移除都会触发关闭）
  const prevMcpAddOpen = useRef(mcpAddOpen);
  useEffect(() => {
    if (prevMcpAddOpen.current && !mcpAddOpen) void refreshMcp();
    prevMcpAddOpen.current = mcpAddOpen;
  }, [mcpAddOpen, refreshMcp]);

  // Git 安装完成 → 父级重新扫描目录
  const prevRefreshSignal = useRef(refreshSignal);
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignal.current) {
      prevRefreshSignal.current = refreshSignal;
      onCatalogChanged();
    }
  }, [refreshSignal, onCatalogChanged]);

  const runAction = useCallback(async (key: string, action: () => Promise<unknown>) => {
    setBusyKeys((prev) => new Set(prev).add(key));
    try {
      await action();
      onCatalogChanged();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }, [onCatalogChanged]);

  const extraCards: UnifiedPluginCard[] = useMemo(() => {
    const cards: UnifiedPluginCard[] = [];
    for (const service of mcpServices) {
      const running = service.phase === "running";
      const subtitle = service.failure
        || (service.toolCount > 0 ? `${service.toolCount} 个工具 · ${service.transport}` : service.url || service.command || service.transport);
      cards.push({
        key: `mcp:${service.name}`,
        busy: busyKeys.has(`mcp:${service.name}`),
        groupId: "MCP 服务",
        title: service.name,
        description: subtitle,
        enabled: running,
        switchLabel: running ? `断开 ${service.name}` : `连接 ${service.name}`,
        onToggle: (next) => {
          const key = `mcp:${service.name}`;
          setBusyKeys((prev) => new Set(prev).add(key));
          (next ? connectMcpService(repoPath, service.name) : disconnectMcpService(repoPath, service.name))
            .then(() => refreshMcp())
            .catch((cause) => setError(String(cause)))
            .finally(() => setBusyKeys((prev) => { const nextSet = new Set(prev); nextSet.delete(key); return nextSet; }));
        },
        menuItems: [
          {
            label: running ? "重连" : "连接",
            onSelect: () => {
              const key = `mcp:${service.name}`;
              setBusyKeys((prev) => new Set(prev).add(key));
              connectMcpService(repoPath, service.name)
                .then(() => refreshMcp())
                .catch((cause) => setError(String(cause)))
                .finally(() => setBusyKeys((prev) => { const nextSet = new Set(prev); nextSet.delete(key); return nextSet; }));
            },
          },
          {
            label: "移除",
            danger: true,
            onSelect: () => {
              const key = `mcp:${service.name}`;
              setBusyKeys((prev) => new Set(prev).add(key));
              removeMcpService(repoPath, service.name)
                .then(() => refreshMcp())
                .catch((cause) => setError(String(cause)))
                .finally(() => setBusyKeys((prev) => { const nextSet = new Set(prev); nextSet.delete(key); return nextSet; }));
            },
          },
        ],
      });
    }
    // skills 不再混入插件网格：技能统一在“技能”导航面板展示。
    return cards;
  }, [busyKeys, mcpServices, repoPath, refreshMcp]);

  const sharedProps = {
    repoPath,
    groups,
    loading,
    error,
    busyKeys,
    onSetEnabled: (pluginId: string, enabled: boolean) =>
      void runAction(`plugin:${pluginId}`, () => setPluginEnabled(repoPath, pluginId, enabled)),
    onRemove: (pluginId: string) => setRemoveConfirmId(pluginId),
    onInstall: (pluginId: string) => {
      onInstallStart?.(pluginId);
      // runAction 内部已捕获错误不抛出， settles 后精确刷新左栏（不影响开关等操作）。
      void runAction(`plugin:${pluginId}`, () => installMarketplacePlugin(repoPath, pluginId))
        .then(() => onDataChanged?.());
    },
    onOpenEntry,
  };

  // 确认即同步关对话框，删除在后台执行：任何环节（后端 IPC/文件 IO/后续刷新）
  // 卡住都不会再锁住整个窗口；卡片上的 busy 态由 busyKeys 精确表达。
  const confirmRemove = () => {
    const pluginId = removeConfirmId;
    if (!pluginId) return;
    const key = `plugin:${pluginId}`;
    setRemoveConfirmId("");
    setBusyKeys((prev) => new Set(prev).add(key));
    clearPluginIconCache(pluginId);
    removePlugin(repoPath, pluginId)
      .then(() => {
        onCatalogChanged();
        onDataChanged?.();
      })
      .catch((cause) => setError(String(cause)))
      .finally(() => setBusyKeys((prev) => { const next = new Set(prev); next.delete(key); return next; }));
  };

  return (
    <div className="min-w-0">
      {headerSlot}
      {searchQuery.trim() ? (
        // 搜索视图：分页加载（24/页），不再渐进堆叠。
        <PluginSearchResults {...sharedProps} searchQuery={searchQuery} extraCards={extraCards} />
      ) : (
        // 默认视图：按分类精选浏览（已安装优先、每类前 6 个、其余走搜索）。
        <PluginMarketplaceBrowser {...sharedProps} />
      )}

      {/* 删除确认：Tauri WebView 里 window.confirm 不可用，改用 AlertDialog。 */}
      <AlertDialog
        open={removeConfirmId !== ""}
        onOpenChange={(open) => {
          if (!open) setRemoveConfirmId("");
        }}
      >
        <AlertDialogContent className="w-[min(420px,calc(100vw-32px))]">
          <AlertDialogTitle>删除插件？</AlertDialogTitle>
          <AlertDialogDescription>
            将移除 {removeConfirmId} 的本地文件与启用记录，该操作不可撤销。
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button type="button" variant="destructive" onClick={confirmRemove}>
                确认删除
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * 已安装插件详情/管理：头部信息 + MCP 服务器 + 技能逐项开关 + 钩子授权 + 信息区。
 * 技能开关沿用全局 `skill:<name>` 过滤；钩子授权是本地信任记录。
 */
function PluginDetailView({
  repoPath,
  pluginId,
  detailCacheRef,
  onBack,
  onRemoved,
}: {
  repoPath: string;
  pluginId: string;
  /** 详情缓存（父级持有）：跨详情开合存续，返回列表再进同一插件直接命中。 */
  detailCacheRef: RefObject<Map<string, PluginDetail>>;
  onBack: () => void;
  /** 卸载成功后通知父级刷新（左栏已安装列表 + 右栏网格）。 */
  onRemoved: () => void;
}) {
  const [detail, setDetail] = useState<PluginDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busySkill, setBusySkill] = useState("");
  const [busyTrust, setBusyTrust] = useState(false);
  const reduceMotion = useReducedMotion();
  // id 归一期间保留原始 id 作为过渡 key，避免 AnimatePresence 闪跳。
  const [requestedId, setRequestedId] = useState(pluginId);

  // 请求序号：快速切换详情时丢弃过期响应，避免旧插件数据/错误覆盖当前视图。
  const loadSeqRef = useRef(0);
  const load = useCallback(async (silent = false) => {
    if (!repoPath) return;
    const seq = ++loadSeqRef.current;
    // id 形态（裸名 / name@marketplace）后端详情接口都能命中；
    // 归一化由父级在列表数据里完成，这里不再做字符串启发式改写，
    // 避免"点击详情→父级改 id→守卫误判不存在→页面收起"的竞态。
    if (!silent) setLoading(true);
    setError("");
    try {
      const next = await fetchPluginDetail(repoPath, pluginId);
      if (seq !== loadSeqRef.current) return; // 已切换到其他插件，丢弃过期响应
      detailCacheRef.current.set(pluginId, next);
      setDetail(next);
    } catch (cause) {
      if (seq !== loadSeqRef.current) return; // 同上
      setError(String(cause));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [repoPath, pluginId]);

  useEffect(() => {
    const cached = detailCacheRef.current.get(pluginId);
    if (cached) {
      // 命中缓存立即渲染，后台静默刷新保证数据新鲜。
      setDetail(cached);
      setLoading(false);
      void load(true);
    } else {
      setDetail(null);
      void load();
    }
  }, [load, pluginId]);

  const toggleSkill = (name: string, next: boolean) => {
    setBusySkill(name);
    setDetail((prev) =>
      prev
        ? { ...prev, skills: prev.skills.map((s) => (s.name === name ? { ...s, enabled: next } : s)) }
        : prev
    );
    setAgentSkillEnabled(repoPath, name, next)
      .catch((cause) => setError(String(cause)))
      .finally(() => setBusySkill(""));
  };

  const toggleHooksTrust = (trusted: boolean) => {
    setBusyTrust(true);
    setDetail((prev) => (prev ? { ...prev, hooksTrusted: trusted, entry: { ...prev.entry, hooksTrusted: trusted } } : prev));
    setPluginHooksTrusted(repoPath, pluginId, trusted)
      .catch((cause) => setError(String(cause)))
      .finally(() => setBusyTrust(false));
  };

  const toggleReference = (enabled: boolean) => {
    setDetail((prev) => (prev ? { ...prev, entry: { ...prev.entry, enabled } } : prev));
    setPluginEnabled(repoPath, pluginId, enabled).catch((cause) => setError(String(cause)));
  };

  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  // 确认即同步关对话框 + 立刻退出详情回列表：删除与后续目录刷新在后台执行。
  // 这样无论 IPC/文件删除/刷新哪个环节变慢或卡住，模态遮罩都不会锁死整个窗口，
  // 列表条目按数据自然消失（detailGone 守卫收尾），无需手动刷新。
  const uninstall = () => {
    setRemoveConfirmOpen(false);
    detailCacheRef.current.delete(pluginId);
    clearPluginIconCache(pluginId);
    onBack();
    removePlugin(repoPath, pluginId)
      .then(() => {
        onRemoved();
      })
      .catch((cause) => {
        setError(String(cause));
        onRemoved();
      });
  };

  if (loading && !detail) {
    return (
      <div className="flex min-h-24 items-center justify-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在加载插件详情…
      </div>
    );
  }
  if (error && !detail) {
    return (
      <Empty className="min-h-24 flex-none border border-dashed border-destructive/40 bg-destructive/10 p-3">
        <EmptyHeader>
          <EmptyTitle className="text-sm">加载失败</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  if (!detail) return null;

  const entry = detail.entry;
  const untrustedHooks = !detail.hooksTrusted ? detail.hooks.length : 0;
  return (
    <AnimatePresence initial={false} mode="wait">
    <motion.div
      key={requestedId}
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
      transition={{ type: "spring", stiffness: 340, damping: 32, mass: 0.9 }}
      className="flex min-w-0 flex-col gap-5"
    >
      {/* 头部：图标 + 名称 + 描述 + 操作。跟随左栏选中，不再用面包屑/返回的父子级导航。 */}
      <div className="flex items-start gap-4">
        <PluginListItemIcon
          iconPath={entry.iconPath}
          sourceRepo={entry.sourceRepo}
          entryId={entry.id}
          label={entry.displayName || entry.name}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold tracking-[-0.01em] text-foreground">{entry.displayName}</h3>
            {entry.version ? <span className="text-[12px] text-muted-foreground">{entry.version}</span> : null}
            {entry.category ? (
              <Badge variant="secondary" className="rounded-full px-2 py-0 text-[11px] font-normal">
                {entry.category}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-3 text-[13px] leading-5 text-muted-foreground">
            {pluginPlainText(entry.description) || entry.installPath}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Switch
              checked={entry.enabled}
              onCheckedChange={toggleReference}
              aria-label={entry.enabled ? `停用 ${entry.displayName}` : `启用 ${entry.displayName}`}
            />
            <span className="text-[12px] text-muted-foreground">
              {entry.enabled ? "引用已开启" : "引用已关闭"}
            </span>
            {entry.installed ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-2 h-8 rounded-full px-3 text-[12px] font-normal text-destructive hover:text-destructive"
                onClick={() => setRemoveConfirmOpen(true)}
              >
                卸载
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {error ? <p className="text-[12px] text-destructive">{error}</p> : null}

      {/* MCP 服务器 */}
      {detail.mcpServers.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-[13px] font-semibold text-foreground">MCP 服务器</h4>
          <div className="rounded-xl border border-black/[0.08] bg-card p-3 dark:border-border/80">
            <ul className="flex flex-col gap-1.5">
              {detail.mcpServers.map((server) => (
                <li key={server.name} className="flex items-center gap-2 text-[13px] text-foreground">
                  <Plug className="size-3.5 text-muted-foreground" aria-hidden />
                  {server.name}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* 技能逐项开关 */}
      {detail.skills.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold text-foreground">技能（{detail.skills.length}）</h4>
            <span className="text-[12px] text-muted-foreground">关闭后不再注入提示词</span>
          </div>
          <div className="rounded-xl border border-black/[0.08] bg-card p-1.5 dark:border-border/80">
            <ul className="flex flex-col">
              {detail.skills.map((skill) => (
                <li
                  key={skill.name}
                  className="flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-muted/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-foreground">{skill.name}</div>
                    {pluginPlainText(skill.description) ? (
                      <p className="mt-0.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground">
                        {pluginPlainText(skill.description)}
                      </p>
                    ) : null}
                  </div>
                  {busySkill === skill.name ? (
                    <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
                  ) : null}
                  <Switch
                    checked={skill.enabled}
                    onCheckedChange={(checked) => toggleSkill(skill.name, checked)}
                    aria-label={skill.enabled ? `关闭技能 ${skill.name}` : `开启技能 ${skill.name}`}
                  />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* 钩子授权 */}
      {detail.hooks.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold text-foreground">钩子（{detail.hooks.length}）</h4>
            <div className="flex items-center gap-1.5">
              {busyTrust ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden /> : null}
              <Button
                type="button"
                variant={detail.hooksTrusted ? "outline" : "contrast"}
                size="sm"
                className="h-7 rounded-full px-2.5 text-[12px] font-normal"
                disabled={busyTrust}
                onClick={() => toggleHooksTrust(!detail.hooksTrusted)}
              >
                {detail.hooksTrusted ? (
                  <>
                    <ShieldCheck className="size-3.5" aria-hidden />
                    已信任，点击撤销
                  </>
                ) : (
                  <>
                    <ShieldCheck className="size-3.5" aria-hidden />
                    全部信任
                  </>
                )}
              </Button>
            </div>
          </div>
          {untrustedHooks > 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
              <ShieldAlert className="size-4 shrink-0" aria-hidden />
              {untrustedHooks} 个钩子需要审核信任后才能运行
            </div>
          ) : null}
          <div className="rounded-xl border border-black/[0.08] bg-card p-1.5 dark:border-border/80">
            <ul className="flex flex-col">
              {detail.hooks.map((hook, index) => (
                <li key={`${hook.event}:${index}`} className="flex items-center gap-3 rounded-lg px-2.5 py-2">
                  <Badge variant="secondary" className="shrink-0 rounded-full px-2 py-0 text-[11px] font-normal">
                    {hook.event}
                  </Badge>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted/50 px-1.5 py-0.5 text-[12px] text-muted-foreground" title={hook.command}>
                    {hook.command}
                  </code>
                  {hook.timeout ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground/70">{hook.timeout}s</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* 信息区 */}
      <section className="flex flex-col gap-1.5 rounded-xl border border-black/[0.08] bg-card p-3 text-[13px] dark:border-border/80">
        {entry.category ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">类别</span>
            <span className="text-foreground">{entry.category}</span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">版本</span>
          <span className="text-foreground">{entry.version || "—"}</span>
        </div>
        {entry.homepage ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">网站</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[13px] text-foreground underline-offset-2 hover:underline"
              onClick={() => void invoke("open_external_url", { url: entry.homepage }).catch(() => {})}
            >
              {entry.homepage}
              <ExternalLink className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : null}
      </section>

      {/* 卸载确认：Tauri WebView 里 window.confirm 不可用，改用 AlertDialog。 */}
      <AlertDialog
        open={removeConfirmOpen}
        onOpenChange={(open) => {
          if (!open) setRemoveConfirmOpen(false);
        }}
      >
        <AlertDialogContent className="w-[min(420px,calc(100vw-32px))]">
          <AlertDialogTitle>卸载插件？</AlertDialogTitle>
          <AlertDialogDescription>
            将移除 {entry.displayName}（{pluginId}）的本地文件与启用记录，该操作不可撤销。
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button type="button" variant="destructive" onClick={uninstall}>
                确认卸载
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
    </AnimatePresence>
  );
}

/** 技能导航面板宿主：技能统一卡片网格（与插件/MCP 同形态）。 */
function AgentSkillsGridHost({
  repoPath,
  skillsGroups,
  onRemoveSkillGroup,
  onSetSkillGroupEnabled,
}: {
  repoPath: string;
  skillsGroups?: PluginsSettingsSectionProps["skillsGroups"];
  onRemoveSkillGroup?: PluginsSettingsSectionProps["onRemoveSkillGroup"];
  onSetSkillGroupEnabled?: PluginsSettingsSectionProps["onSetSkillGroupEnabled"];
}) {
  const [skillSearch, setSkillSearch] = useState("");

  const skillCards: UnifiedPluginCard[] = useMemo(() => {
    const cards: UnifiedPluginCard[] = [];
    for (const group of skillsGroups ?? []) {
      const first = group.items[0];
      const description = first?.description || `${group.items.length} 个技能文件`;
      const groupEnabled = group.items.some((item) => item.enabled !== false);
      const card: UnifiedPluginCard = {
        key: `skill:${group.name}`,
        groupId: "技能",
        title: group.name,
        description,
        enabled: groupEnabled,
        switchLabel: `技能 ${group.name} ${groupEnabled ? "已启用" : "已关闭"}`,
        onToggle: (next) => onSetSkillGroupEnabled?.(
          { name: group.name, items: group.items.map((item) => ({ name: String(item.name || "") })) },
          next
        ),
      };
      if (group.removableItems.length > 0 && onRemoveSkillGroup) {
        card.menuItems = [{
          label: "卸载",
          danger: true,
          onSelect: () => onRemoveSkillGroup?.(group),
        }];
      }
      cards.push(card);
    }
    return cards;
  }, [skillsGroups, onRemoveSkillGroup, onSetSkillGroupEnabled]);

  return (
    <div className="min-w-0">
      <div className="relative mb-3">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={skillSearch}
          onChange={(event) => setSkillSearch(event.target.value)}
          placeholder="搜索技能"
          className="h-9 rounded-full bg-muted/40 pl-9 text-[13px]"
          aria-label="搜索技能"
        />
      </div>
      <PluginSearchResults
        repoPath={repoPath}
        groups={[]}
        loading={false}
        error=""
        searchQuery={skillSearch}
        busyKeys={new Set<string>()}
        onSetEnabled={() => {}}
        onRemove={() => {}}
        extraCards={skillCards}
        emptyTitle="技能"
        emptyDescription="通过“添加 → 从 Git 安装插件”可带来新的技能。"
      />
    </div>
  );
}

/** 左栏“已安装”列表：插件 + 技能图标名称平铺，点击跳到对应导航。 */
function InstalledPluginsList({
  repoPath,
  mergedGroups,
  highlightId,
  listFilter,
  selectedId,
  skillsGroups,
  onSelectEntry,
  onSkillSelect,
  onSelectMissing,
}: {
  repoPath: string;
  /** 父级已合并的插件目录数据（与右侧网格同源），左栏不再独立扫描。 */
  mergedGroups: PluginMarketplaceGroup[];
  /** 飞行落地后需要高亮的插件 id（短暂闪烁提示）。 */
  highlightId?: string;
  /** 类型过滤：plugins=只显示插件；skills=只显示技能；mcp=两者都隐藏。 */
  listFilter: "plugins" | "skills" | "mcp";
  /** 当前右侧详情对应的插件 id，左栏条目随之高亮（左选右显，无父子导航）。 */
  selectedId?: string;
  skillsGroups?: PluginsSettingsSectionProps["skillsGroups"];
  /** 点击已安装插件条目：切到插件导航并打开详情/管理。 */
  onSelectEntry: (entry: PluginCatalogEntry) => void;
  onSkillSelect: () => void;
  /** 当前选中的插件已不在已安装列表中（如已被卸载）时回调，父级收起详情。 */
  onSelectMissing?: () => void;
}) {
  const groups = mergedGroups;
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  useLenisWheelInertia(listScrollRef);
  const reduceMotion = useReducedMotion();

  const installedEntries = useMemo(() => {
    // 左栏按裸名去重：giteam 安装 + 缓存来源可能同时扫到同一插件，
    // giteam 条目（真正落盘、可卸载）优先。
    const rank = (kind: string) => (kind === "giteam" ? 0 : 1);
    const byBare = new Map<string, PluginCatalogEntry>();
    for (const entry of groups.flatMap((group) => group.plugins)) {
      if (!entry.installed) continue;
      const key = entry.id.split("@")[0];
      const current = byBare.get(key);
      if (!current || rank(entry.kind) < rank(current.kind)) byBare.set(key, entry);
    }
    return [...byBare.values()].sort((a, b) =>
      a.displayName.localeCompare(b.displayName, "zh-Hans-CN")
    );
  }, [groups]);
  const entries = useMemo(
    () => (listFilter === "plugins" ? installedEntries : []),
    [installedEntries, listFilter]
  );

  // 详情指向的插件被卸载后，左栏列表已不再包含它；此时立即收起详情回到列表，
  // 避免右栏渲染「未找到插件」这类针对已卸载插件的过期错误。
  const detailGone =
    !!selectedId &&
    listFilter === "plugins" &&
    !installedEntries.some((entry) => entry.id === selectedId);
  useEffect(() => {
    if (detailGone) onSelectMissing?.();
  }, [detailGone, onSelectMissing]);

  const skillEntries = useMemo(
    () =>
      listFilter === "skills"
        ? [...(skillsGroups ?? [])].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"))
        : [],
    [skillsGroups, listFilter]
  );

  // 左栏只承载已安装条目（数量有限），直接全量渲染保证滚动连续；
  // 图标走共享并发队列预热，不在滚动过程中触发额外加载。
  const totalItems = entries.length + skillEntries.length;
  const visibleEntries = entries;
  const visibleSkillEntries = skillEntries;
  useEffect(() => {
    prefetchPluginIcons(
      entries.map((entry) => ({
        key: `sidebar:${entry.kind}:${entry.id}`,
        path: entry.iconPath,
        sourceRepo: entry.sourceRepo,
      }))
    );
  }, [entries]);

  if (entries.length === 0 && skillEntries.length === 0) {
    return <div className="px-1 py-2 text-[12px] text-muted-foreground">暂无已安装插件</div>;
  }
  // 增量滑动：新条目高度展开淡入、已有条目 FLIP 平滑推移（layout）、卸载平滑收起。
  const listItemMotion = reduceMotion
    ? {}
    : {
        layout: true as const,
        initial: { opacity: 0, height: 0 },
        animate: { opacity: 1, height: "auto" as const },
        exit: { opacity: 0, height: 0 },
        transition: { duration: 0.25, ease: "easeOut" as const },
      };
  const MotionListItem = reduceMotion ? "li" as const : motion.li;
  return (
    <div ref={listScrollRef} className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <ul className="flex flex-col gap-0.5">
      <AnimatePresence initial={false}>
      {visibleEntries.map((entry) => {
        const highlighted = highlightId === entry.id;
        const selected = selectedId === entry.id;
        return (
          <MotionListItem key={`${entry.kind}:${entry.id}`} {...listItemMotion}>
            <motion.button
              type="button"
              onClick={() => onSelectEntry(entry)}
              data-nav="plugins"
              data-installed-target-id={entry.id}
              aria-current={selected ? "true" : undefined}
              initial={highlighted ? { opacity: 0.2, x: 24 } : false}
              // animate 目标必须常驻：高亮结束后仍收敛到不透明终态。
              // 回归：animate 条件变 undefined 后 framer 保留当前值，若动画
              // 中途被 rAF 冻结打断（如安装后切走窗口），条目会永久停在
              // 半透明中间态（灰字、淡图标、残留高亮底色）。
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-foreground/90 transition-colors hover:bg-muted/60",
                selected && "bg-muted text-foreground",
                highlighted && !selected && "bg-primary/10 ring-1 ring-primary/30",
                highlighted && selected && "ring-1 ring-primary/30"
              )}
              title={entry.displayName}
            >
              <PluginListItemIcon
                iconPath={entry.iconPath}
                sourceRepo={entry.sourceRepo}
                entryId={entry.id}
                label={entry.displayName || entry.name}
              />
              <span className="min-w-0 flex-1 truncate text-[13px]">{entry.displayName}</span>
            </motion.button>
          </MotionListItem>
        );
      })}
      {visibleSkillEntries.map((group) => {
        return (
          <MotionListItem key={`skill:${group.name}`} {...listItemMotion}>
            <button
              type="button"
              onClick={onSkillSelect}
              data-nav="skills"
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-foreground/90 transition-colors hover:bg-muted/60"
              title={group.description || group.name}
            >
              <span
                aria-hidden
                className="flex size-4.5 shrink-0 items-center justify-center rounded-[6px] bg-muted text-[9px] font-semibold text-muted-foreground"
              >
                {group.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{group.name}</span>
            </button>
          </MotionListItem>
        );
      })}
      </AnimatePresence>
      </ul>
    </div>
  );
}

/**
 * 左栏/详情头部小图标：本地图标 → 缓存 → 远程一次性拉取 → 占位。
 * 缓存键为 `sidebar:<kind>:<id>`（左栏）或插件 id（右侧网格/详情），命中同一份并发队列。
 */
function PluginListItemIcon({
  iconPath,
  sourceRepo,
  entryId,
  label,
}: {
  iconPath: string | null;
  sourceRepo: string | null;
  entryId: string;
  label: string;
}) {
  // 与 prefetchPluginIcons 的键保持一致：`sidebar:<kind>:<id>`，否则左栏图标永远缓存 miss。
  const cacheKey = `sidebar:${entryId}`;
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!iconPath && !sourceRepo) {
      setDataUrl(null);
      return;
    }
    loadPluginIcon(cacheKey, () => resolvePluginIcon(iconPath, sourceRepo))
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, iconPath, sourceRepo]);

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt=""
        aria-hidden
        className="size-4.5 shrink-0 rounded-[6px] object-cover ring-1 ring-black/5 dark:ring-white/10"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-4.5 shrink-0 items-center justify-center rounded-[6px] bg-muted text-[9px] font-semibold text-muted-foreground"
    >
      {pluginIconFallbackLabel(label).slice(0, 2).toUpperCase()}
    </span>
  );
}

/**
 * 安装飞行状态：点击安装时捕获市场卡片图标的起点矩形，
 * 安装 + 刷新完成后飞入左侧已安装列表。
 */
type InstallFlightState = { pluginId: string; fromRect: DOMRect | null; nonce: number } | null;

/**
 * 安装完成飞行特效（FLIP）：起点在点击时已捕获（`fromRect`，此时市场卡片
 * 可能已因去重被移除），终点是左栏 `data-installed-target-id` 条目图标，
 * 需等待刷新渲染稳定后出现（逐帧探测，最多约 2.4s）。用 fixed 定位的
 * motion.div 做缩放 + 减速缓动飞行，完成后回调移除；
 * prefers-reduced-motion 时直接跳过。
 */
function InstallFlightEffect({
  pluginId,
  fromRect,
  nonce,
  onDone,
}: {
  pluginId: string;
  fromRect: DOMRect | null;
  nonce: number;
  onDone: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [toRect, setToRect] = useState<DOMRect | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (reduceMotion || !fromRect) {
      doneRef.current();
      return;
    }
    // 逐帧等待左栏新条目出现（刷新是异步的，条目渲染晚于本组件 mount）。
    let frames = 0;
    let raf = 0;
    const probe = () => {
      const target = document.querySelector(`[data-installed-target-id="${pluginId}"]`);
      const rect = (target?.querySelector("img") ?? target)?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        setToRect(rect);
        return;
      }
      frames += 1;
      if (frames > 144) {
        doneRef.current();
        return;
      }
      raf = requestAnimationFrame(probe);
    };
    raf = requestAnimationFrame(probe);
    return () => cancelAnimationFrame(raf);
  }, [pluginId, fromRect, nonce, reduceMotion]);

  if (!fromRect || !toRect) return null;
  const size = 40;
  return createPortal(
    <motion.div
      aria-hidden
      initial={{
        position: "fixed",
        left: fromRect.left + fromRect.width / 2 - size / 2,
        top: fromRect.top + fromRect.height / 2 - size / 2,
        width: size,
        height: size,
        scale: 1,
        opacity: 1,
        borderRadius: 12,
        zIndex: 90,
        pointerEvents: "none",
      }}
      animate={{
        left: toRect.left + toRect.width / 2 - size / 2,
        top: toRect.top + toRect.height / 2 - size / 2,
        scale: Math.max(0.3, toRect.width / size),
        opacity: 0.9,
      }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      onAnimationComplete={() => doneRef.current()}
      className="flex items-center justify-center bg-card shadow-[var(--gt-elev-card)] ring-1 ring-black/10 dark:ring-white/10"
    />,
    document.body
  );
}

/** 从 Git 地址安装插件到 ~/.giteam/plugins/。 */
function GitInstallDialog({
  repoPath,
  open,
  onOpenChange,
  onInstalled,
}: {
  repoPath: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInstalled?: () => void;
}) {
  const [gitUrl, setGitUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) {
      setGitUrl("");
      setName("");
      setError("");
    }
  }, [open]);

  const submit = async () => {
    if (!gitUrl.trim()) {
      setError("请填写 Git 仓库地址");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await installPluginFromGit(repoPath, gitUrl.trim(), name.trim() || undefined);
      onInstalled?.();
      onOpenChange(false);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="z-[2701] w-[min(92vw,480px)] rounded-2xl border-border/60 bg-background p-6 sm:max-w-none">
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="text-[17px] font-semibold tracking-tight text-foreground">从 Git 安装插件</DialogTitle>
          <DialogDescription className="text-[13px] text-muted-foreground/90">
            仓库需包含 plugin.json 清单；安装到 ~/.giteam/plugins/
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3.5">
          <div>
            <label htmlFor="plugin-git-url" className="mb-1.5 block text-[13px] text-muted-foreground">Git 地址</label>
            <Input
              id="plugin-git-url"
              value={gitUrl}
              placeholder="https://github.com/owner/giteam-plugin.git"
              onChange={(event) => setGitUrl(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="plugin-git-name" className="mb-1.5 block text-[13px] text-muted-foreground">名称（可选）</label>
            <Input
              id="plugin-git-name"
              value={name}
              placeholder="留空则取仓库名"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {error ? <p className="text-[13px] text-destructive">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" className="h-8 rounded-lg border-border/70 px-3.5 text-[13px] font-normal" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="secondary" size="sm" className="h-8 rounded-lg px-4 text-[13px]" onClick={() => void submit()} disabled={busy || !gitUrl.trim()}>
            安装
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function SettingsDialog(props: SettingsDialogProps) {
  const text = useMemo(() => getSettingsText(props.generalSettings.language), [props.generalSettings.language]);
  const remoteText = useMemo(() => remoteRepoText(props.generalSettings.language), [props.generalSettings.language]);
  const lastPairCodeTtlModeRef = useRef<Exclude<ControlServerSettingsDraft["pairCodeTtlMode"], "none">>("24h");
  const normalizeSection = (section?: InitialSettingsSectionId): SettingsSectionId => {
    if (section === "modules" || section === "appearance" || section === "skillsmp" || section === "plugins") {
      return "general";
    }
    return section || "general";
  };
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(normalizeSection(props.initialSection));

  useEffect(() => {
    if (props.initialSection) {
      setActiveSection(normalizeSection(props.initialSection));
    }
  }, [props.initialSection]);

  useEffect(() => {
    if (props.controlSettings.pairCodeTtlMode !== "none") {
      lastPairCodeTtlModeRef.current = props.controlSettings.pairCodeTtlMode;
    }
  }, [props.controlSettings.pairCodeTtlMode]);

  useEffect(() => {
    props.onMobileVisibilityChange?.(activeSection === "mobile");
  }, [activeSection]);

  useEffect(() => {
    if (props.embedded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void props.onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [props.embedded, props.onClose]);

  const sections = useMemo(() => {
    const updateGeneral = (patch: Partial<GeneralSettingsDraft>) => props.onGeneralSettingsChange({ ...props.generalSettings, ...patch });
    const entriesBySection: Record<SettingsSectionId, Array<SettingsEntry>> = {
      general: [
        {
          title: text.language,
          description: text.languageDesc,
          action: <LanguagePicker value={props.generalSettings.language} systemLabel={text.followSystem} onChange={(language) => updateGeneral({ language })} />
        },
        {
          title: text.autoAccept,
          description: text.autoAcceptDesc,
          action: (
            <PermissionPresetPicker
              value={props.generalSettings.permissionPreset || (props.generalSettings.autoAcceptPermissions ? "auto_review" : "default")}
              labels={{
                default: text.permissionDefault,
                auto: text.permissionAuto,
                full: text.permissionFull,
                confirmTitle: text.permissionFullConfirmTitle,
                confirmDesc: text.permissionFullConfirmDesc,
                ack: text.permissionFullAck,
                cancel: text.permissionFullCancel,
                enable: text.permissionFullEnable
              }}
              onChange={(permissionPreset) => updateGeneral({
                permissionPreset,
                autoAcceptPermissions: permissionPreset !== "default"
              })}
            />
          )
        },
        {
          title: text.reasoning,
          description: text.reasoningDesc,
          action: <SwitchControl checked={props.generalSettings.showReasoningSummaries} onChange={(checked) => updateGeneral({ showReasoningSummaries: checked })} />
        },
        {
          title: text.shellParts,
          description: text.shellPartsDesc,
          action: <SwitchControl checked={props.generalSettings.shellToolPartsExpanded} onChange={(checked) => updateGeneral({ shellToolPartsExpanded: checked })} />
        },
        {
          title: text.editParts,
          description: text.editPartsDesc,
          action: <SwitchControl checked={props.generalSettings.editToolPartsExpanded} onChange={(checked) => updateGeneral({ editToolPartsExpanded: checked })} />
        },
        {
          title: text.progressBar,
          description: text.progressBarDesc,
          action: <SwitchControl checked={props.generalSettings.showSessionProgressBar} onChange={(checked) => updateGeneral({ showSessionProgressBar: checked })} />
        },
        {
          title: text.childAutoOpen,
          description: text.childAutoOpenDesc,
          action: <SwitchControl checked={props.generalSettings.autoOpenChildSessionPane !== false} onChange={(checked) => updateGeneral({ autoOpenChildSessionPane: checked })} />
        },
        {
          title: text.multiWindow,
          description: text.multiWindowDesc,
          action: <SwitchControl checked={props.generalSettings.multiWindowEnabled} onChange={(checked) => updateGeneral({ multiWindowEnabled: checked })} />
        },
        {
          title: text.maxToolIterations,
          description: text.maxToolIterationsDesc,
          action: (
            <Input
              className="h-8 w-24 rounded-md bg-muted/30 text-sm"
              type="number"
              min={0}
              value={String(props.generalSettings.maxToolIterations)}
              onChange={(e) => {
                const next = Math.max(0, Math.floor(Number(e.target.value || "0")) || 0);
                updateGeneral({ maxToolIterations: next });
              }}
            />
          )
        },
        {
          title: text.closeBehavior,
          description: text.closeBehaviorDesc,
          action: (
            <Select
              value={props.generalSettings.closeBehavior}
              onValueChange={(value) => {
                if (value === "tray" || value === "quit" || value === "ask") {
                  updateGeneral({ closeBehavior: value });
                }
              }}
            >
              <SelectTrigger className="h-8 w-52 rounded-md bg-muted/30 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="tray">{text.closeBehaviorTray}</SelectItem>
                  <SelectItem value="quit">{text.closeBehaviorQuit}</SelectItem>
                  <SelectItem value="ask">{text.closeBehaviorAsk}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          )
        },
        {
          title: text.contentProtect,
          description: text.contentProtectDesc,
          action: (
            <SwitchControl
              checked={props.generalSettings.contentProtectEnabled}
              onChange={(checked) => updateGeneral({ contentProtectEnabled: checked })}
            />
          )
        },
        ...(props.generalSettings.contentProtectEnabled
          ? [
              {
                title: text.contentProtectEffect,
                description: text.contentProtectEffectDesc,
                action: (
                  <Select
                    value={props.generalSettings.contentProtectEffect || "droplets"}
                    onValueChange={(value) => {
                      if (value === "droplets" || value === "clouds" || value === "frost") {
                        updateGeneral({ contentProtectEffect: value });
                      }
                    }}
                  >
                    <SelectTrigger className="h-8 w-36 rounded-md bg-muted/30 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="droplets">{text.contentProtectEffectDroplets}</SelectItem>
                        <SelectItem value="clouds">{text.contentProtectEffectClouds}</SelectItem>
                        <SelectItem value="frost">{text.contentProtectEffectFrost}</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )
              },
              {
                title: text.contentProtectIdle,
                description: text.contentProtectIdleDesc,
                action: (
                  <Select
                    value={String(props.generalSettings.contentProtectIdleSec)}
                    onValueChange={(value) => {
                      const sec = Number(value);
                      if ([5, 10, 30, 60, 120, 300].includes(sec)) {
                        updateGeneral({ contentProtectIdleSec: sec });
                      }
                    }}
                  >
                    <SelectTrigger className="h-8 w-36 rounded-md bg-muted/30 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="5">{text.contentProtectIdle5s}</SelectItem>
                        <SelectItem value="10">{text.contentProtectIdle10s}</SelectItem>
                        <SelectItem value="30">{text.contentProtectIdle30s}</SelectItem>
                        <SelectItem value="60">{text.contentProtectIdle60s}</SelectItem>
                        <SelectItem value="120">{text.contentProtectIdle120s}</SelectItem>
                        <SelectItem value="300">{text.contentProtectIdle300s}</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )
              }
            ]
          : [])
      ],
      appearance: [
        {
          title: text.theme,
          description: text.themeDesc,
          action: (
            <ThemePicker
              value={props.theme}
              lightLabel={text.light}
              darkLabel={text.dark}
              onSelect={(value) => {
                if (value !== props.theme) props.onToggleTheme();
              }}
            />
          )
        }
      ],
      pet: [],
      proactive: [],
      notifications: [],
      sounds: [],
      updates: [],
      mobile: [
        {
          title: text.service,
          description: text.serviceDesc,
          action: (
            <SwitchControl
              checked={props.controlSettings.enabled}
              disabled={!props.controlInstalled || props.controlBusy}
              onChange={props.onToggleControlService}
            />
          )
        },
        {
          title: text.port,
          description: text.portDesc,
          action: (
            <Input
              className="h-8 w-24 rounded-md bg-muted/30 text-sm"
              type="number"
              min={1}
              max={65535}
              value={String(props.controlSettings.port)}
              disabled={!props.controlInstalled}
              onChange={(e) => props.onControlSettingsChange({ ...props.controlSettings, port: Number(e.target.value || "0") })}
            />
          )
        },
        ...(props.controlListeningPort && props.controlListeningPort > 0
          ? [{
              title: text.listeningPort,
              description: props.controlPortRemapped
                ? text.listeningPortRemapped
                : text.listeningPortDesc,
              action: (
                <Input
                  className="h-8 w-24 rounded-md bg-muted/30 text-sm"
                  type="number"
                  value={String(props.controlListeningPort)}
                  disabled
                  readOnly
                />
              )
            } satisfies SettingsEntry]
          : []),
        {
          title: text.publicUrl,
          description: text.publicUrlDesc,
          action: (
            <Input
              className="h-8 w-72 rounded-md bg-muted/30 text-sm"
              placeholder="http://192.168.1.23:4100"
              value={props.controlSettings.publicBaseUrl}
              disabled={!props.controlInstalled}
              onChange={(e) => props.onControlSettingsChange({ ...props.controlSettings, publicBaseUrl: e.target.value })}
            />
          )
        },
        {
          title: text.authMode,
          description: text.authModeDesc,
          action: (
            <Select
              value={props.controlSettings.authMode}
              disabled={!props.controlInstalled}
              onValueChange={(value) => {
                const authMode = value as ControlServerSettingsDraft["authMode"];
                props.onControlSettingsChange({
                  ...props.controlSettings,
                  authMode,
                  pairCodeTtlMode: authMode === "none"
                    ? "none"
                    : (props.controlSettings.pairCodeTtlMode === "none"
                      ? lastPairCodeTtlModeRef.current
                      : props.controlSettings.pairCodeTtlMode)
                });
              }}
            >
              <SelectTrigger className="h-8 w-56 rounded-md bg-muted/30 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="none">{text.noAuth}</SelectItem>
                  <SelectItem value="pair_code">{text.pairCodeAuth}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          )
        },
        {
          title: text.validPeriod,
          description: text.validPeriodDesc,
          action: (
            <Select
              value={props.controlSettings.pairCodeTtlMode === "none" ? lastPairCodeTtlModeRef.current : props.controlSettings.pairCodeTtlMode}
              disabled={!props.controlInstalled || props.controlSettings.authMode === "none"}
              onValueChange={(value) => props.onControlSettingsChange({ ...props.controlSettings, pairCodeTtlMode: value as ControlServerSettingsDraft["pairCodeTtlMode"] })}
            >
              <SelectTrigger className="h-8 w-56 rounded-md bg-muted/30 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="24h">{text.hours24}</SelectItem>
                  <SelectItem value="7d">{text.days7}</SelectItem>
                  <SelectItem value="forever">{text.forever}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          )
        },
        {
          title: text.agentApi,
          description: "Agent 已在桌面进程内运行（pi SDK），无需单独服务端口。",
          action: (
            <Input
              className="h-8 w-24 rounded-md bg-muted/30 text-sm"
              type="number"
              min={1}
              max={65535}
              value={String(props.agentPort)}
              disabled
              title="pi 嵌入式运行时无需端口"
              onChange={(e) => props.onAgentPortChange(Number(e.target.value || "0"))}
              onBlur={props.onSaveAgentApi}
            />
          )
        }
      ],
      environment: [],
      remoteRepos: [],
      models: []
    };
    const notificationEntries: Array<SettingsEntry> = [
      { title: text.agentNotifications, description: text.agentNotificationsDesc, action: <SwitchControl checked={props.generalSettings.notificationsAgent} onChange={(checked) => updateGeneral({ notificationsAgent: checked })} /> },
      { title: text.permissionNotifications, description: text.permissionNotificationsDesc, action: <SwitchControl checked={props.generalSettings.notificationsPermissions} onChange={(checked) => updateGeneral({ notificationsPermissions: checked })} /> },
      { title: text.errorNotifications, description: text.errorNotificationsDesc, action: <SwitchControl checked={props.generalSettings.notificationsErrors} onChange={(checked) => updateGeneral({ notificationsErrors: checked })} /> }
    ];
    const soundEntries: Array<SettingsEntry> = [
      { title: text.agentSound, description: text.agentSoundDesc, action: <SwitchControl checked={props.generalSettings.soundsAgent} onChange={(checked) => updateGeneral({ soundsAgent: checked })} /> },
      { title: text.permissionSound, description: text.permissionSoundDesc, action: <SwitchControl checked={props.generalSettings.soundsPermissions} onChange={(checked) => updateGeneral({ soundsPermissions: checked })} /> },
      { title: text.errorSound, description: text.errorSoundDesc, action: <SwitchControl checked={props.generalSettings.soundsErrors} onChange={(checked) => updateGeneral({ soundsErrors: checked })} /> }
    ];
    const updateBusy =
      props.appUpdateState.status === "checking" ||
      props.appUpdateState.status === "downloading";
    const updateNotes =
      props.appUpdateState.status === "available" ||
      props.appUpdateState.status === "downloading" ||
      props.appUpdateState.status === "ready"
        ? props.appUpdateState.notes
        : "";
    const updateTargetVersion =
      props.appUpdateState.status === "available" ||
      props.appUpdateState.status === "downloading" ||
      props.appUpdateState.status === "ready"
        ? props.appUpdateState.version
        : "";
    const updateStatusLabel = (() => {
      const state = props.appUpdateState;
      switch (state.status) {
        case "checking":
          return text.checking;
        case "upToDate":
          return text.upToDate;
        case "available":
          return `${text.updateAvailable} ${state.version}`;
        case "downloading":
          return `${text.downloading} ${state.progress}%`;
        case "ready":
          return text.restartToUpdate;
        case "unsupported":
          return text.updateUnsupported;
        case "error":
          return state.message;
        default:
          return "";
      }
    })();
    const updateEntries: Array<SettingsEntry> = [
      {
        title: text.currentVersion,
        description: text.currentVersionDesc,
        action: <span className="font-mono text-[13px] text-muted-foreground">{props.appVersion || "—"}</span>
      },
      {
        title: text.startupCheck,
        description: text.startupCheckDesc,
        action: (
          <SwitchControl
            checked={props.generalSettings.updatesStartup}
            onChange={(checked) => updateGeneral({ updatesStartup: checked })}
          />
        )
      },
      {
        title: text.autoInstall,
        description: text.autoInstallDesc,
        action: (
          <SwitchControl
            checked={props.generalSettings.updatesAutoInstall}
            onChange={(checked) => updateGeneral({ updatesAutoInstall: checked })}
          />
        )
      },
      {
        title: text.checkNow,
        description: updateStatusLabel || text.checkNowDesc,
        action: (
          <div className="flex items-center gap-2">
            {props.appUpdateState.status === "available" || props.appUpdateState.status === "ready" ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={updateBusy}
                onClick={props.onInstallAppUpdate}
              >
                {props.appUpdateState.status === "ready" ? text.restartToUpdate : text.installUpdate}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              disabled={updateBusy || props.appUpdateState.status === "unsupported"}
              onClick={props.onCheckAppUpdate}
            >
              {props.appUpdateState.status === "checking" ? text.checking : text.check}
            </Button>
          </div>
        )
      },
      ...(props.appVersion && props.appVersion !== "web"
        ? [{
            title: text.reviewWhatsNew,
            description: text.reviewWhatsNewDesc,
            action: (
              <WhatsNewReviewButton
                label={text.review}
                loadingLabel={text.whatsNewLoadingLabel}
                onReopen={props.onReopenUpdateCelebration}
              />
            )
          }]
        : [])
    ];
    const updatesContent = (
      <div className="flex flex-col gap-6">
        <SettingsGroup title={text.updates} entries={updateEntries} />
        {updateTargetVersion ? (
          <div
            className="overflow-hidden rounded-xl border border-[color-mix(in_srgb,#8f8270_16%,var(--border))]"
            style={{
              background: "linear-gradient(180deg, color-mix(in srgb, #8f8270 8%, var(--bg)) 0%, var(--bg) 100%)"
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color-mix(in_srgb,#8f8270_12%,var(--border))] px-4 py-3">
              <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[color-mix(in_srgb,#8f8270_78%,var(--muted-foreground))]">
                {text.updateNotes}
              </div>
              <div className="font-mono text-[12px] tracking-tight text-muted-foreground">
                <span className="text-foreground/65">{props.appVersion || "—"}</span>
                <span className="mx-1.5 text-[color-mix(in_srgb,#8f8270_55%,transparent)]">→</span>
                <span className="font-medium text-foreground">{updateTargetVersion}</span>
              </div>
            </div>
            <div className="max-h-[220px] overflow-auto whitespace-pre-wrap px-4 py-3 text-[13.5px] leading-7 text-foreground/88">
              {updateNotes.trim() || text.updateNotesEmpty}
            </div>
          </div>
        ) : null}
      </div>
    );
    const desktopEntries = [...entriesBySection.general.slice(0, 2), ...entriesBySection.appearance];
    const openCodeEntries = entriesBySection.general.slice(2);

    return [
      {
        id: "general" as const,
        kicker: text.generalKicker,
        title: text.general,
        description: text.generalDesc,
        content: (
          <div className="flex flex-col gap-6">
            <SettingsGroup title={text.basics} entries={desktopEntries} />
            <section className="flex flex-col gap-2.5">
              <div className="px-1 text-sm font-medium text-muted-foreground">{text.navigator}</div>
              <Card className="overflow-hidden rounded-lg border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
                <CardContent className="flex flex-col gap-4 p-4">
                  <NavigatorPreview
                    side={props.generalSettings.navigatorSide}
                    scope={props.generalSettings.navigatorScope}
                    style={props.generalSettings.navigatorStyle === "sailing" ? "sailing" : "rail"}
                    caption={text.navigatorPreviewCaption}
                  />
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="block text-sm font-semibold leading-6 text-foreground">{text.navigatorStyle}</strong>
                      <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{text.navigatorStyleDesc}</p>
                    </div>
                    <SegmentedControl
                      group="nav-style"
                      value={props.generalSettings.navigatorStyle === "sailing" ? "sailing" : "rail"}
                      onChange={(v) => updateGeneral({ navigatorStyle: v })}
                      options={[
                        { value: "rail", label: text.navigatorStyleRail },
                        { value: "sailing", label: text.navigatorStyleSailing }
                      ]}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="block text-sm font-semibold leading-6 text-foreground">{text.navigatorPosition}</strong>
                      <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{text.navigatorPositionDesc}</p>
                    </div>
                    <SegmentedControl
                      group="nav-side"
                      value={props.generalSettings.navigatorSide}
                      onChange={(v) => updateGeneral({ navigatorSide: v })}
                      options={[
                        { value: "left", label: text.navigatorPosLeft, icon: <PanelLeftIcon className="size-3.5" /> },
                        { value: "right", label: text.navigatorPosRight, icon: <PanelLeftIcon className="size-3.5" style={{ transform: "scaleX(-1)" }} /> }
                      ]}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="block text-sm font-semibold leading-6 text-foreground">{text.navigatorScope}</strong>
                      <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{text.navigatorScopeDesc}</p>
                    </div>
                    <SegmentedControl
                      group="nav-scope"
                      value={props.generalSettings.navigatorScope}
                      onChange={(v) => updateGeneral({ navigatorScope: v })}
                      options={[
                        { value: "sent", label: text.navigatorScopeSent },
                        { value: "all", label: text.navigatorScopeAll }
                      ]}
                    />
                  </div>
                </CardContent>
              </Card>
            </section>
            <FontSizeSection
              text={text}
              uiZoom={props.uiZoom}
              codeFontSize={props.codeFontSize}
              onUiZoomChange={props.onUiZoomChange}
              onCodeFontSizeChange={props.onCodeFontSizeChange}
            />
            <SettingsGroup title={text.sessionDisplay} entries={openCodeEntries} />
          </div>
        )
      },
      {
        id: "pet" as const,
        ...petSectionMeta(props.generalSettings.language),
        content: <PetSettingsSection language={props.generalSettings.language} />
      },
      {
        id: "models" as const,
        kicker: text.modelsKicker,
        title: text.models,
        description: text.modelsDesc,
        content: props.modelsContent || (
          <Empty className="min-h-64 border bg-card">
            <EmptyHeader>
              <EmptyTitle>{text.models}</EmptyTitle>
              <EmptyDescription>{text.modelsEmpty}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      },
      {
        id: "mobile" as const,
        kicker: text.apiKicker,
        title: text.api,
        description: text.apiDesc,
        content: (
          <ServiceSettingsPanel
            controlSettings={props.controlSettings}
            controlBusy={props.controlBusy}
            controlConnectionUrl={props.controlConnectionUrl}
            controlPairCode={props.controlPairCode}
            controlPairQrUrl={props.controlPairQrUrl}
            onCopyControlUrl={props.onCopyControlUrl}
            onRefreshControlPairCode={props.onRefreshControlPairCode}
            connectionAddress={text.connectionAddress}
            authCode={text.authCode}
            copyUrl={text.copyUrl}
            refreshCode={text.refreshCode}
            noAuth={text.noAuth}
            qrWaiting={text.qrWaiting}
            qrDisabled={text.qrDisabled}
            mobileControlEntries={
              !props.controlInstalled ? (
                <SettingsGroup
                  title={text.mobileControl}
                  entries={[{
                    title: text.mobileControl,
                    description: text.mobileControlMissing,
                    action: (
                      <Button
                        variant="secondary"
                        size="sm"
                        title={text.installDependencyTitle}
                        onClick={props.onOpenRuntimeSetup}
                      >
                        {text.installFirst}
                      </Button>
                    )
                  }]}
                  wide
                />
              ) : (
                <SettingsGroup title={text.mobileControl} entries={entriesBySection.mobile} wide />
              )
            }
          />
        )
      },
      ...(REMOTE_REPO_MODULE_ENABLED
        ? [{
          id: "remoteRepos" as const,
          kicker: remoteText.kicker,
        title: remoteText.title,
        description: remoteText.description,
        content: (
          <Card className="overflow-hidden rounded-lg border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
            <CardContent className="p-0">
              <div className="border-b border-border/70 bg-[color-mix(in_srgb,var(--accent)_6%,transparent)] px-4 py-3">
                <strong className="text-sm font-semibold text-foreground">{remoteText.serviceUrl}</strong>
                <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{remoteText.serviceUrlDesc}</p>
              </div>
              <div className="space-y-3 p-4">
                <Input
                  className="h-10 w-full rounded-md bg-muted/30 font-mono text-[13px]"
                  aria-label={remoteText.serviceUrl}
                  placeholder="https://giteam.example.com/remote-repo-service"
                  value={props.remoteRepoServiceDraft}
                  disabled={props.remoteRepoServiceBusy}
                  onChange={(event) => props.onRemoteRepoServiceDraftChange(event.target.value)}
                />
                <div className="space-y-1.5">
                  <div>
                    <strong className="text-sm font-semibold text-foreground">{remoteText.serviceApiKey}</strong>
                    <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{remoteText.serviceApiKeyDesc}</p>
                  </div>
                  <Input
                    className="h-10 w-full rounded-md bg-muted/30 font-mono text-[13px]"
                    aria-label={remoteText.serviceApiKey}
                    placeholder="gteam-server-api-key"
                    type="password"
                    value={props.remoteRepoServiceApiKeyDraft}
                    disabled={props.remoteRepoServiceBusy}
                    onChange={(event) => props.onRemoteRepoServiceApiKeyDraftChange(event.target.value)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" disabled={props.remoteRepoServiceBusy} onClick={props.onTestRemoteRepoService}>
                    {props.remoteRepoServiceBusy ? text.checking : remoteText.test}
                  </Button>
                  <Button variant="secondary" size="sm" disabled={props.remoteRepoServiceBusy} onClick={props.onSaveRemoteRepoService}>
                    {props.remoteRepoServiceBusy ? text.saving : remoteText.save}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={props.remoteRepoServiceBusy || !props.remoteRepoServiceDraft} onClick={props.onResetRemoteRepoService}>
                    {remoteText.reset}
                  </Button>
                </div>
                <div className="rounded-md border border-border/70 bg-muted/25 px-3 py-2.5">
                  <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{remoteText.effective}</p>
                  <p className="mt-1 truncate font-mono text-[12px] text-foreground" title={props.remoteRepoServiceUrl}>{props.remoteRepoServiceUrl || "—"}</p>
                </div>
                {props.remoteRepoServiceNotice ? <p className="text-[13px] leading-5 text-muted-foreground">{props.remoteRepoServiceNotice}</p> : null}
              </div>
            </CardContent>
          </Card>
        )
          }]
        : []),
      {
        id: "updates" as const,
        kicker: text.updatesKicker,
        title: text.updates,
        description: text.updatesDesc,
        content: updatesContent
      },
      {
        id: "proactive" as const,
        ...proactiveSectionMeta(props.generalSettings.language),
        content: <ProactiveSettingsSection language={props.generalSettings.language} />
      },
      {
        id: "notifications" as const,
        kicker: text.notificationsKicker,
        title: text.notifications,
        description: text.notificationsDesc,
        entries: notificationEntries
      },
      {
        id: "sounds" as const,
        kicker: text.soundsKicker,
        title: text.sounds,
        description: text.soundsDesc,
        entries: soundEntries
      },
      {
        id: "environment" as const,
        kicker: text.environmentKicker,
        title: text.environment,
        description: text.environmentDesc,
        content: <StorageSection />
      }
    ] satisfies SettingsSection[];
  }, [props]);

  const active = sections.find((section) => section.id === activeSection) || sections[0];
  // 懒保活：section 首次访问后常驻挂载，切走仅隐藏（display:none），保住表单输入、
  // 展开/收起等局部 UI 状态，切回零重挂。
  const [visitedSections, setVisitedSections] = useState<Set<string>>(() => new Set([active.id]));
  useEffect(() => {
    setVisitedSections((prev) => (prev.has(active.id) ? prev : new Set(prev).add(active.id)));
  }, [active.id]);
  const contentScrollRef = useRef<HTMLElement | null>(null);
  useLenisWheelInertia(contentScrollRef);

  const root = (
    <div
      aria-modal={props.embedded ? undefined : true}
      aria-labelledby="settings-title"
      className={cn(
        // 画布底让设置导航圆角露出轨条色；内容区自行铺阅读面
        "grid min-h-0 grid-cols-[clamp(236px,19vw,280px)_minmax(0,1fr)] overflow-hidden bg-[var(--activity-bg)] text-foreground",
        props.embedded ? "h-full w-full" : "fixed inset-0 z-[2600] h-svh"
      )}
      role={props.embedded ? undefined : "dialog"}
    >
      {props.embedded ? null : (
        <div className="fixed inset-x-0 top-0 z-[2601] h-8" data-tauri-drag-region aria-hidden="true" />
      )}
      <SettingsNavRail
        embedded={props.embedded}
        activeId={activeSection}
        items={sections.map((section) => ({
          id: section.id,
          title: section.title,
          icon: SETTINGS_SECTION_ICONS[section.id],
        }))}
        onSelect={(id) => setActiveSection(id as SettingsSectionId)}
        onBack={() => void props.onClose()}
      />

      <section
        ref={contentScrollRef}
        className="gt-subtle-scrollbar min-h-0 overflow-y-auto bg-background"
      >
        <div
          className={cn(
            "mx-auto flex w-full flex-col gap-6 px-[clamp(24px,3vw,32px)] py-[clamp(28px,5vh,44px)]",
            active.id === "models" || active.id === "mobile"
              ? "max-w-[1120px]"
              : "max-w-[680px]"
          )}
        >
          {sections
            .filter((section) => visitedSections.has(section.id))
            .map((section) => {
              const sectionActive = section.id === active.id;
              return (
                <div
                  key={section.id}
                  className={cn("flex w-full flex-col gap-6", !sectionActive && "hidden")}
                  aria-hidden={!sectionActive}
                >
                  {section.title ? (
                    <header className="flex items-center justify-between gap-4">
                      <div>
                        {/* id 仅激活 section 持有：aria-labelledby 恒指向唯一标题 */}
                        <h2 id={sectionActive ? "settings-title" : undefined} className="text-xl font-semibold tracking-[-0.02em] text-foreground">{section.title}</h2>
                        {section.description ? <p className="mt-3 text-sm leading-6 text-muted-foreground">{section.description}</p> : null}
                      </div>
                    </header>
                  ) : null}
                  <div className="flex flex-col gap-6">
                    {section.content ? section.content : null}
                    {section.entries?.length ? <SettingsRows entries={section.entries} /> : null}
                  </div>
                </div>
              );
            })}
        </div>
      </section>
    </div>
  );

  if (props.embedded) return root;
  return createPortal(root, document.body);
}
