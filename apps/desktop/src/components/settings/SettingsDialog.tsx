import { useEffect, useMemo, useRef, useState, cloneElement, isValidElement, type CSSProperties, type ReactElement, type ReactNode, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { Cat, Package, Plus, Search } from "lucide-react";
import type { RuntimeActionJobStatus, RuntimeDepName, RuntimeDependencyStatus, RuntimeRequirementsStatus } from "../../lib/appCache";
import { cn } from "../../lib/utils";
import { REMOTE_REPO_MODULE_ENABLED, MCP_MODULE_ENABLED } from "../../lib/featureFlags";
import { UI_ZOOM_RANGE, CODE_FONT_RANGE } from "../../lib/useAppearanceFontSize";
import { AboutIcon, BellIcon, ImageIcon, LinkIcon, PackageIcon, PanelLeftIcon, RefreshIcon, SettingsIcon, SoundIcon, SyncIcon } from "../icons";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ButtonGroup } from "../ui/button-group";
import { Card, CardContent } from "../ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "../ui/item";
import { Slider } from "../ui/slider";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SegmentedControl } from "../ui/segmented";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Tabs, TabsContent } from "../ui/tabs";
import { AgentMcpSection } from "../agent/AgentMcpPanel";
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
};

type SettingsLocale = Exclude<GeneralSettingsDraft["language"], "system">;

const SETTINGS_TEXT = {
  "zh-CN": {
    followSystem: "跟随系统", back: "← 设置", sidebarIntro: "按使用场景管理界面、会话、通知和运行环境。",
    general: "通用", generalKicker: "基础", generalDesc: "调整界面显示、授权行为和会话中的消息展示方式。", basics: "基础", sessionDisplay: "会话显示",
    workspace: "工作区", workspaceKicker: "布局", workspaceDesc: "控制左侧导航中工作区模块是否显示。",
    models: "模型", modelsKicker: "模型", modelsDesc: "管理服务商、默认模型和模型显示状态。", modelsEmpty: "暂无模型信息。",
    dependencies: "插件", dependenciesKicker: "扩展", dependenciesDesc: "管理插件、技能和 MCP。",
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
    contentProtect: "内容保护", contentProtectDesc: "空闲一段时间后遮盖界面，防止旁窥；关闭后不再自动进入。", contentProtectEffect: "保护效果", contentProtectEffectDesc: "选择空闲时的视觉保护样式。", contentProtectEffectDroplets: "雾面水滴", contentProtectEffectClouds: "云雾", contentProtectEffectFrost: "冰霜", contentProtectIdle: "保护等待时间", contentProtectIdleDesc: "无操作多久后进入内容保护。", contentProtectIdle5s: "5 秒", contentProtectIdle10s: "10 秒", contentProtectIdle30s: "30 秒", contentProtectIdle60s: "1 分钟", contentProtectIdle120s: "2 分钟", contentProtectIdle300s: "5 分钟",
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
    contentProtect: "內容保護", contentProtectDesc: "閒置一段時間後遮蓋介面，防止旁窺；關閉後不再自動進入。", contentProtectEffect: "保護效果", contentProtectEffectDesc: "選擇閒置時的視覺保護樣式。", contentProtectEffectDroplets: "霧面水滴", contentProtectEffectClouds: "雲霧", contentProtectEffectFrost: "冰霜", contentProtectIdle: "保護等待時間", contentProtectIdleDesc: "無操作多久後進入內容保護。", contentProtectIdle5s: "5 秒", contentProtectIdle10s: "10 秒", contentProtectIdle30s: "30 秒", contentProtectIdle60s: "1 分鐘", contentProtectIdle120s: "2 分鐘", contentProtectIdle300s: "5 分鐘",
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
    followSystem: "Follow System", back: "← Settings", sidebarIntro: "Manage interface, sessions, notifications, and runtime by workflow.", general: "General", generalKicker: "Basics", generalDesc: "Adjust display, permissions, and session message behavior.", basics: "Basics", sessionDisplay: "Session Display", workspace: "Workspace", workspaceKicker: "Layout", workspaceDesc: "Choose which right-side workspace modules are visible.", models: "Models", modelsKicker: "Models", modelsDesc: "Manage providers, default models, and model visibility.", modelsEmpty: "No model information yet.", dependencies: "Plugins", dependenciesKicker: "Extensions", dependenciesDesc: "Manage plugins, skills, and MCP.", api: "Service", apiKicker: "Service", apiDesc: "Manage LAN control, cloud, and private gateway connections.", skills: "Skills", skillsKicker: "Extensions", skillsDesc: "Manage installed skills and Skills marketplace search.", updates: "About", updatesKicker: "App", updatesDesc: "View the current version and check or install desktop updates.", notifications: "Notifications", notificationsKicker: "Alerts", notificationsDesc: "Choose which events send system notifications.", sounds: "Sounds", soundsKicker: "Alerts", soundsDesc: "Control sounds for agent, permission, and error events.", language: "Language", languageDesc: "Choose the interface language; system follows your environment.", autoAccept: "Permission Mode", autoAcceptDesc: "Default permission tier for new sessions; syncs with the composer chip: Ask / Auto / Full access.",
    permissionDefault: "Ask", permissionAuto: "Auto approve", permissionFull: "Full access",
    permissionFullConfirmTitle: "Enable Full access?", permissionFullConfirmDesc: "Full access lifts workspace path confinement and auto-approves tool permissions. Only use it when you trust subsequent tasks.",
    permissionFullAck: "I understand the risks and want to continue", permissionFullCancel: "Cancel", permissionFullEnable: "Enable Full access", reasoning: "Reasoning Summaries", reasoningDesc: "Show model reasoning summaries in conversations.", shellParts: "Shell Tool Details", shellPartsDesc: "Expand Shell tool call details by default.", editParts: "Edit Tool Details", editPartsDesc: "Expand edit tool call details by default.", progressBar: "Session Progress Bar", progressBarDesc: "Show a progress bar while a session is working.", childAutoOpen: "Auto-open Subtasks", childAutoOpenDesc: "Automatically open a live subtask reading tab in the right panel.", maxToolIterations: "Max Tool Iterations", maxToolIterationsDesc: "Limit tool-calling rounds per task; 0 means unlimited. Applies to newly created sessions.", closeBehavior: "Close Button", closeBehaviorDesc: "What the window close button does: minimize to system tray, quit, or ask each time.", closeBehaviorTray: "Minimize to Tray", closeBehaviorQuit: "Quit", closeBehaviorAsk: "Ask Each Time", navigator: "Overview Rail", navigatorDesc: "A draggable fast-scroll rail on the side of the conversation — click to jump, drag to scrub.", navigatorPreviewCaption: "Live preview", navigatorPosition: "Rail Position", navigatorPositionDesc: "Place the rail on the left or right edge of the content column.", navigatorPosLeft: "Left", navigatorPosRight: "Right", navigatorScope: "Rail Scope", navigatorScopeDesc: "Show only messages you sent, or all messages.", navigatorScopeSent: "Only Mine", navigatorScopeAll: "All Messages", navigatorStyle: "Rail Style", navigatorStyleDesc: "Classic ruler or a sailing ship along a dashed route.", navigatorStyleRail: "Ruler", navigatorStyleSailing: "Sailing", contentProtect: "Content Protect", contentProtectDesc: "After idle time, cover the UI to prevent shoulder surfing. Turn off to disable.", contentProtectEffect: "Protect Effect", contentProtectEffectDesc: "Choose the idle visual protect style.", contentProtectEffectDroplets: "Rain droplets", contentProtectEffectClouds: "Clouds", contentProtectEffectFrost: "Frost", contentProtectIdle: "Protect After", contentProtectIdleDesc: "How long without input before content protect starts.", contentProtectIdle5s: "5 seconds", contentProtectIdle10s: "10 seconds", contentProtectIdle30s: "30 seconds", contentProtectIdle60s: "1 minute", contentProtectIdle120s: "2 minutes", contentProtectIdle300s: "5 minutes", theme: "Theme", themeDesc: "Switch between light and dark themes.", light: "Light", dark: "Dark", uiFont: "Interface Zoom", uiFontDesc: "Scale the entire interface, including text, spacing, and icons.", codeFont: "Code Font Size", codeFontDesc: "Adjust code, terminal, and monospace text size.", fontSizeSection: "Display Size", fontSizeSectionDesc: "Adjust interface zoom and code font size with live preview.", presetCompact: "Compact", presetStandard: "Standard", presetRoomy: "Roomy", resetDefault: "Reset", changes: "Changes", changesDesc: "Show current repository changes.", worktree: "Branch", worktreeDesc: "Show the current branch and branch switcher.", terminal: "Terminal", terminalDesc: "Show the built-in terminal entry.", skillsModuleDesc: "Show the Skills marketplace.", mobileControl: "Local Host", mobileControlReady: "Desktop embeds the same mobile Host as the CLI; configure preferred port, auth, and QR pairing.", mobileControlMissing: "Local Host is embedded in desktop; giteam CLI is optional.", service: "Service", serviceDesc: "Start the Host (Control) service inside the desktop process.", port: "Preferred Port", portDesc: "Preferred bind port; if busy, Host remaps automatically and QR uses the listening port.", listeningPort: "Listening Port", listeningPortDesc: "Port the Host is actually listening on; differs from preferred when remapped.", listeningPortRemapped: "Preferred port was busy; remapped here (QR and connection URL use this port).", publicUrl: "Public URL", publicUrlDesc: "Optional public or LAN-accessible URL. Leave blank to auto-pick a reachable local address.", authMode: "Auth Mode", authModeDesc: "Choose between direct access and pair-code-based authorization.", pairCodeAuth: "Pair Code", validPeriod: "Validity", validPeriodDesc: "Only applies in pair-code mode and controls when the current pair code expires.", currentPairCode: "Current Pair Code", currentPairCodeDesc: "The QR code and manual mobile input both use the current pair code shown here.", connectionAddress: "Connection URL", authCode: "Auth Code", qrConnect: "QR Connection", qrConnectDesc: "Mobile can scan this QR code to fill the service URL and current auth mode.", noAuth: "No Auth", hours24: "24 hours", days7: "7 days", forever: "Never expires", refreshCode: "Refresh Pair Code", copyUrl: "Copy URL", qrDisabled: "Enable the service to generate a QR code", qrWaiting: "Waiting for a reachable address…", agentApi: "Giteam API", agentApiBusy: "Saving and restarting the Giteam service.", agentApiDesc: "Configure the Giteam service port.", apiKey: "API Key", apiKeyConfigured: "Configured; clear the input and save to remove it.", apiKeyDesc: "Optional; AI search falls back to keyword search when unset.", agentNotifications: "Agent Notifications", agentNotificationsDesc: "Notify when the agent finishes or needs attention.", permissionNotifications: "Permission Notifications", permissionNotificationsDesc: "Notify when a permission request appears.", errorNotifications: "Error Notifications", errorNotificationsDesc: "Notify when an error occurs.", agentSound: "Agent Sound", agentSoundDesc: "Play a sound when the agent finishes or changes state.", permissionSound: "Permission Sound", permissionSoundDesc: "Play a sound when permission is requested.", errorSound: "Error Sound", errorSoundDesc: "Play a sound when an error occurs.", startupCheck: "Check for Updates on Startup", startupCheckDesc: "Automatically check for a new app version after launch.", autoInstall: "Automatic Updates", autoInstallDesc: "When a new version is found, download, install, and restart without asking.", checkNow: "Check for Updates", checkNowDesc: "Query GitHub Releases for a newer version now.", currentVersion: "Current Version", currentVersionDesc: "The app version running on this machine.", updateAvailable: "Update Available", updateAvailableDesc: "Download and install, then restart the app.", installUpdate: "Download & Install", upToDate: "You are up to date", downloading: "Downloading", restartToUpdate: "Restart to finish update", updateUnsupported: "In-app updates are unavailable here", updateUnsupportedDesc: "Use the desktop installer build to enable automatic updates.", updateNotes: "What's New", updateNotesEmpty: "No release notes were provided for this version.", updateFromTo: "Version", reviewWhatsNew: "Review What's New", reviewWhatsNewDesc: "Reopen the release notes for the current version", review: "View", whatsNewLoadingLabel: "Loading…", save: "Save", saving: "Saving...", installFirst: "Install first", install: "Install", update: "Update", uninstall: "Uninstall", installing: "Installing", updating: "Updating", uninstalling: "Uninstalling", checking: "Checking...", check: "Check", refresh: "Refresh", installed: "Installed", missing: "Missing", saveMobileTitle: "Save mobile control settings", installDependencyTitle: "Install giteam dependency first", saveToApply: "Save to apply"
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

type SettingsSectionId = "general" | "pet" | "notifications" | "sounds" | "updates" | "appearance" | "models" | "mobile" | "remoteRepos";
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
  remoteRepos: SyncIcon,
  updates: AboutIcon,
  notifications: BellIcon,
  sounds: SoundIcon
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

export type PluginsTabId = "runtime" | "skills" | "mcp";

export type PluginsSettingsSectionProps = {
  repoPath: string;
  initialTab?: PluginsTabId;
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
  skillsContent?: ReactNode;
  skillsCount?: number;
  onSkillsVisible?: () => void;
  onBrowseMarketplace?: () => void;
  onTabChange?: (tab: PluginsTabId) => void;
  text: Pick<
    Record<SettingsTextKey, string>,
    "dependencies" | "install" | "update" | "installing" | "updating" | "installed" | "missing"
  >;
};

function RuntimePluginsCard(props: PluginsSettingsSectionProps & { searchQuery: string }) {
  const filtered = useMemo(() => {
    const q = props.searchQuery.trim().toLowerCase();
    if (!q) return props.pluginDeps;
    return props.pluginDeps.filter((dep) => {
      const hay = [dep.name, dep.version || "", dep.installHint || "", dep.path || ""].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [props.pluginDeps, props.searchQuery]);

  if (filtered.length === 0) {
    return (
      <Empty className="min-h-24">
        <EmptyHeader>
          <EmptyTitle className="text-sm">{props.pluginDeps.length === 0 ? "暂无插件" : "无匹配插件"}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-black/[0.08] bg-card shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none">
      {filtered.map((dep) => {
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
          <li key={dep.name} className="flex items-center gap-3 px-4 py-3.5">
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

export function PluginsSettingsSection(props: PluginsSettingsSectionProps) {
  const initialTab = props.initialTab ?? "runtime";
  const [tab, setTab] = useState<PluginsTabId>(initialTab);
  /** 各 tab 独立搜索，切换时不清空，避免列表闪一下 */
  const [searchByTab, setSearchByTab] = useState<Record<PluginsTabId, string>>({
    runtime: "",
    skills: "",
    mcp: ""
  });
  const [mcpAddOpen, setMcpAddOpen] = useState(false);
  const [mcpCount, setMcpCount] = useState(0);
  /** 访问过的面板 forceMount 保活，Radix 默认会卸载 inactive Content 导致列表重建抖动 */
  const [mountedTabs, setMountedTabs] = useState<Record<PluginsTabId, boolean>>(() => ({
    runtime: initialTab === "runtime",
    skills: initialTab === "skills",
    mcp: initialTab === "mcp"
  }));

  useEffect(() => {
    if (!props.initialTab) return;
    setTab(props.initialTab);
    setMountedTabs((prev) =>
      prev[props.initialTab!] ? prev : { ...prev, [props.initialTab!]: true }
    );
  }, [props.initialTab]);

  useEffect(() => {
    props.onTabChange?.(tab);
  }, [props.onTabChange, tab]);

  useEffect(() => {
    if (tab === "skills") props.onSkillsVisible?.();
  }, [props.onSkillsVisible, tab]);

  useEffect(() => {
    if (mcpAddOpen) {
      setTab("mcp");
      setMountedTabs((prev) => (prev.mcp ? prev : { ...prev, mcp: true }));
    }
  }, [mcpAddOpen]);

  // 进入插件页即拉一次 MCP 数量，供标签计数（不必等切到 MCP）
  useEffect(() => {
    if (!MCP_MODULE_ENABLED || !props.repoPath.trim()) return;
    let cancelled = false;
    void import("../../lib/agentMcpData").then(({ listMcpServices }) =>
      listMcpServices(props.repoPath)
        .then((rows) => {
          if (!cancelled) setMcpCount(rows.length);
        })
        .catch(() => {
          /* 计数失败静默 */
        })
    );
    return () => {
      cancelled = true;
    };
  }, [props.repoPath]);

  const handleTabChange = (value: string) => {
    const next = value as PluginsTabId;
    setTab(next);
    setMountedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
  };

  const searchQuery = searchByTab[tab] ?? "";
  const setSearchQuery = (value: string) => {
    setSearchByTab((prev) => ({ ...prev, [tab]: value }));
  };

  const skillsCount = props.skillsCount ?? 0;
  const pluginCount = props.pluginDeps.length;
  const searchPlaceholder =
    tab === "mcp" ? "搜索 MCP 服务器" : tab === "skills" ? "搜索技能" : "搜索插件";

  const openAddMcp = () => {
    setTab("mcp");
    setMountedTabs((prev) => (prev.mcp ? prev : { ...prev, mcp: true }));
    setMcpAddOpen(true);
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
          {/* 安装插件 / 添加技能暂未开放；目前仅支持添加 MCP */}
          {MCP_MODULE_ENABLED ? (
            <Button
              type="button"
              variant="contrast"
              size="sm"
              className="h-8 rounded-full px-3.5 text-[13px]"
              disabled={!props.repoPath}
              onClick={openAddMcp}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              添加
            </Button>
          ) : null}
        </div>
      </header>

      <Tabs value={tab} onValueChange={handleTabChange} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* 选中态只加浅底 + 略小圆角，避免厚重胶囊 */}
          <div className="flex flex-wrap items-center gap-0.5" role="tablist" aria-label="插件分区">
            {(
              [
                { id: "runtime" as const, label: "插件", count: pluginCount },
                { id: "skills" as const, label: "技能", count: skillsCount },
                ...(MCP_MODULE_ENABLED
                  ? [{ id: "mcp" as const, label: "MCP", count: mcpCount }]
                  : [])
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cn(
                    "h-7 rounded-md px-2.5 text-[13px] transition-colors",
                    active
                      ? "bg-muted/60 font-medium text-foreground"
                      : "font-normal text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => handleTabChange(item.id)}
                >
                  {item.label}{" "}
                  <span className="font-normal text-muted-foreground/70">{item.count}</span>
                </button>
              );
            })}
          </div>
          <div className="relative ml-auto min-w-[200px] flex-1 sm:max-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={searchPlaceholder}
              className="h-8 rounded-full border-border/70 bg-transparent pl-9 text-[13px] shadow-none"
              aria-label={searchPlaceholder}
            />
          </div>
        </div>

        {/*
          Radix TabsContent 默认在 inactive 时卸载（Presence）。
          访问过的面板用 forceMount 保活，仅用 hidden 切显隐，避免列表重建抖动。
        */}
        <TabsContent
          value="runtime"
          forceMount={mountedTabs.runtime || undefined}
          className="mt-0 data-[state=inactive]:hidden"
        >
          {mountedTabs.runtime ? (
            <RuntimePluginsCard {...props} searchQuery={searchByTab.runtime} />
          ) : null}
        </TabsContent>
        <TabsContent
          value="skills"
          forceMount={mountedTabs.skills || undefined}
          className="mt-0 data-[state=inactive]:hidden"
        >
          {mountedTabs.skills ? (
            <div className="flex flex-col gap-6">
              {props.skillsContent ? (
                <PluginsSkillsSearchBridge searchQuery={searchByTab.skills}>
                  {props.skillsContent}
                </PluginsSkillsSearchBridge>
              ) : null}
            </div>
          ) : null}
        </TabsContent>
        {MCP_MODULE_ENABLED ? (
          <TabsContent
            value="mcp"
            forceMount={mountedTabs.mcp || undefined}
            className="mt-0 data-[state=inactive]:hidden"
          >
            {mountedTabs.mcp ? (
              <AgentMcpSection
                repoPath={props.repoPath}
                searchQuery={searchByTab.mcp}
                addOpen={mcpAddOpen}
                onAddOpenChange={setMcpAddOpen}
                onServiceCountChange={setMcpCount}
              />
            ) : null}
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}

/** 把 searchQuery 注入 AgentSettingsSkillsGrid（若为该组件元素）。 */
function PluginsSkillsSearchBridge({
  searchQuery,
  children
}: {
  searchQuery: string;
  children: ReactNode;
}) {
  if (isValidElement(children)) {
    return cloneElement(children as ReactElement<{ searchQuery?: string }>, { searchQuery });
  }
  return <>{children}</>;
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
      }
    ] satisfies SettingsSection[];
  }, [props]);

  const active = sections.find((section) => section.id === activeSection) || sections[0];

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

      <section className="gt-subtle-scrollbar min-h-0 overflow-y-auto bg-background">
        <div
          className={cn(
            "mx-auto flex w-full flex-col gap-6 px-[clamp(24px,3vw,32px)] py-[clamp(28px,5vh,44px)]",
            active.id === "models" || active.id === "mobile"
              ? "max-w-[1120px]"
              : "max-w-[680px]"
          )}
        >
          {active.title ? (
            <header className="flex items-center justify-between gap-4">
              <div>
                <h2 id="settings-title" className="text-xl font-semibold tracking-[-0.02em] text-foreground">{active.title}</h2>
                {active.description ? <p className="mt-3 text-sm leading-6 text-muted-foreground">{active.description}</p> : null}
              </div>
            </header>
          ) : null}
          <div className="flex flex-col gap-6">
            {active.content ? active.content : null}
            {active.entries?.length ? <SettingsRows entries={active.entries} /> : null}
          </div>
        </div>
      </section>
    </div>
  );

  if (props.embedded) return root;
  return createPortal(root, document.body);
}
