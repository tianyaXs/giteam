// 设置 · 主动：系统检查 agent 的自主工作开关与数据源授权。
// 独立 section 组件（照 PetSettingsSection 模式）：内部三语 + 即时保存
// （fetchProactiveSettings/saveProactiveSettings 落盘 ~/.giteam，
// Rust 侧 system_inspect 组装简报时读同一份——未授权的数据段不进简报）。
// 调度 = ProactiveScheduleCard 一体化频率卡（档位分段 + 锚点区同卡内聚）。

import { useEffect, useState, type ReactNode } from "react";
import type { GeneralSettingsDraft } from "./SettingsDialog";
import { ProactiveScheduleCard } from "./ProactiveSchedule";
import {
  fetchProactiveSettings,
  saveProactiveSettings,
  type ProactiveSettings,
  type ProactiveSources,
} from "../../lib/homeMessages";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "../ui/item";
import { Switch } from "../ui/switch";

type ProactiveLocale = "zh-CN" | "zh-TW" | "en-US";

const COPY = {
  "zh-CN": {
    title: "主动",
    kicker: "系统",
    description: "允许系统 agent 在你没主动操作时检查应用数据，并把值得注意的事推到首页。每类数据都需要你单独开启，开启后系统 agent 才允许读取并据此发消息。",
    enable: "允许主动工作",
    enableDesc: "开启后系统 agent 会在后台按间隔自主检查并推送消息；关闭则完全静默。",
    sources: "允许读取的数据",
    sessions: "会话",
    sessionsDesc: "最近会话的标题与时间（不含对话内容）。",
    memory: "记忆",
    memoryDesc: "各项目未完成的事项与近期意图。",
    activity: "操作记录",
    activityDesc: "任务的运行历史，包括失败原因。",
    tasks: "创办的任务",
    tasksDesc: "自动化任务清单与状态。",
  },
  "zh-TW": {
    title: "主動",
    kicker: "系統",
    description: "允許系統 agent 在你沒主動操作時檢查應用資料，並把值得注意的事推到首頁。每類資料都需要你單獨開啟，開啟後系統 agent 才允許讀取並據此發訊息。",
    enable: "允許主動工作",
    enableDesc: "開啟後系統 agent 會在背景按間隔自主檢查並推送訊息；關閉則完全靜默。",
    sources: "允許讀取的資料",
    sessions: "會話",
    sessionsDesc: "最近會話的標題與時間（不含對話內容）。",
    memory: "記憶",
    memoryDesc: "各專案未完成的事項與近期意圖。",
    activity: "操作記錄",
    activityDesc: "任務的執行歷史，包括失敗原因。",
    tasks: "創辦的任務",
    tasksDesc: "自動化任務清單與狀態。",
  },
  "en-US": {
    title: "Proactive",
    kicker: "System",
    description: "Let the system agent review app data on its own and push noteworthy items to the home screen. Each data category must be enabled individually — the agent may only read what you allow.",
    enable: "Allow proactive work",
    enableDesc: "When on, the system agent checks in the background on a schedule and pushes messages; when off it stays fully silent.",
    sources: "Data it may read",
    sessions: "Sessions",
    sessionsDesc: "Titles and times of recent sessions (no conversation content).",
    memory: "Memory",
    memoryDesc: "Open loops and recent intents across your projects.",
    activity: "Activity log",
    activityDesc: "Task run history, including failure reasons.",
    tasks: "Created tasks",
    tasksDesc: "Automation task list and status.",
  },
} as const;

function resolveProactiveLocale(language: GeneralSettingsDraft["language"]): ProactiveLocale {
  if (language === "en-US" || language === "zh-TW" || language === "zh-CN") return language;
  const normalized = (navigator.language || "zh-CN").toLowerCase();
  if (normalized.startsWith("zh-tw") || normalized.startsWith("zh-hk")) return "zh-TW";
  if (normalized.startsWith("zh")) return "zh-CN";
  return "en-US";
}

/** 设置导航的 section 元信息（标题 / kicker / 描述，随界面语言）。 */
export function proactiveSectionMeta(language: GeneralSettingsDraft["language"]) {
  const copy = COPY[resolveProactiveLocale(language)];
  return { title: copy.title, kicker: copy.kicker, description: copy.description };
}

export function ProactiveSettingsSection({ language }: { language: GeneralSettingsDraft["language"] }) {
  const [settings, setSettings] = useState<ProactiveSettings | null>(null);
  const locale = resolveProactiveLocale(language);
  const copy = COPY[locale];

  useEffect(() => {
    let cancelled = false;
    fetchProactiveSettings()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch(() => {
        /* 读不到（数据目录不可用）：保持 null，渲染空态 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = (patch: Partial<ProactiveSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    void saveProactiveSettings(next).catch(() => {
      /* 保存失败静默：下次打开设置回读真实值 */
    });
  };

  const updateSource = (key: keyof ProactiveSources, value: boolean) => {
    if (!settings) return;
    update({ sources: { ...settings.sources, [key]: value } });
  };

  if (!settings) return null;
  return (
    <div className="flex flex-col gap-5">
      <ItemGroup className="gap-2.5">
        <Row title={copy.enable} description={copy.enableDesc}>
          <Switch
            checked={settings.enabled}
            onCheckedChange={(checked) => update({ enabled: checked })}
            aria-label={copy.enable}
          />
        </Row>
        <ProactiveScheduleCard
          intervalMin={settings.intervalMin}
          anchor={settings.anchor ?? null}
          onChange={({ intervalMin, anchor }) => update({ intervalMin, anchor })}
          language={locale}
        />
      </ItemGroup>
      <ItemGroup className="gap-2.5">
        <div className="px-1 text-sm font-medium text-muted-foreground">{copy.sources}</div>
        <Row title={copy.sessions} description={copy.sessionsDesc}>
          <Switch checked={settings.sources.sessions} onCheckedChange={(checked) => updateSource("sessions", checked)} aria-label={copy.sessions} />
        </Row>
        <Row title={copy.memory} description={copy.memoryDesc}>
          <Switch checked={settings.sources.memory} onCheckedChange={(checked) => updateSource("memory", checked)} aria-label={copy.memory} />
        </Row>
        <Row title={copy.activity} description={copy.activityDesc}>
          <Switch checked={settings.sources.activity} onCheckedChange={(checked) => updateSource("activity", checked)} aria-label={copy.activity} />
        </Row>
        <Row title={copy.tasks} description={copy.tasksDesc}>
          <Switch checked={settings.sources.tasks} onCheckedChange={(checked) => updateSource("tasks", checked)} aria-label={copy.tasks} />
        </Row>
      </ItemGroup>
    </div>
  );
}

function Row(props: { title: string; description: string; children: ReactNode }) {
  return (
    <Item
      variant="outline"
      className="gap-6 rounded-lg border border-black/[0.08] bg-card px-4 py-3 shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none"
    >
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="font-semibold leading-6">{props.title}</ItemTitle>
        <ItemDescription className="text-[13px] leading-5">{props.description}</ItemDescription>
      </ItemContent>
      <ItemActions className="shrink-0 justify-end">{props.children}</ItemActions>
    </Item>
  );
}
