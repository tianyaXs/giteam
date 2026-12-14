import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Sparkles, X } from "lucide-react";
import Lenis from "lenis";
import { listen } from "@tauri-apps/api/event";
import { cn } from "../../lib/utils";
import { fetchDashboardSnapshot, type DashboardSnapshot } from "../../lib/dashboard";
import {
  fetchLatestCuration,
  type CurateResult,
} from "../../lib/curator";
import type { OnboardingProfile } from "../../lib/onboarding";
import {
  fetchHomeMessages,
  fetchLastInspectAt,
  fetchProactiveSettings,
  HOME_MESSAGES_EVENT,
  runSystemInspect,
  type HomeMessage,
  type HomeMessageRef,
  type ScheduleAnchor,
} from "../../lib/homeMessages";
import { GlassStage, type Curation } from "./GlassStage";
import { ImportProjectCta } from "./ImportProjectCta";
import { ReportReaderDialog } from "./ReportReaderDialog";
import type { DashboardCardProps, HomeWorkspaceRepo } from "./types";
import type { RepositoryEntry } from "../../lib/types";
import type { ChatSessionSummary } from "../../lib/agentSessions";

/** 与全局动效同源的 spring（340/34/0.9）。 */
const spring = { type: "spring" as const, stiffness: 340, damping: 34, mass: 0.9 };

/** 快照兜底轮询间隔：时间衰减相关度与任务倒计时都需要周期性刷新。 */
const SNAPSHOT_POLL_MS = 60_000;

/**
 * 首页滚动容器挂 lenis 惯性（照 StatsView 同款参数）：仅实例化在容器上，
 * 不碰 window 全局滚动；lerp 插值让连续滚轮是改目标而非重启动画。
 */
function attachHomeScrollInertia(element: HTMLElement): () => void {
  const lenis = new Lenis({
    wrapper: element,
    // wrapper==content：只读写 element.scrollTop（原生滚动位），不做 transform。
    content: element,
    eventsTarget: element,
    smoothWheel: true,
    syncTouch: false,
    lerp: 0.09,
    wheelMultiplier: 1.35,
    touchMultiplier: 1.4,
    orientation: "vertical",
    gestureOrientation: "vertical",
    allowNestedScroll: true,
    overscroll: false,
    autoRaf: true,
  });
  return () => lenis.destroy();
}

type DashboardBoardProps = {
  /** profile.json 快照：认识档案摘要行。 */
  profile: OnboardingProfile;
  repos: HomeWorkspaceRepo[];
  /** 是否显示认识档案行（false 时折叠过档案行，不再打扰）。 */
  showProfileCard: boolean;
  /** 正在执行中的会话 id 集合：执行中会话卡以流光描边提示（支持并发多个）。 */
  busySessionIds: string[];
  onOpenProfile: () => void;
  onCloseProfile: () => void;
  onOpenRepo: (repo: RepositoryEntry) => void;
  onOpenSession: (repo: RepositoryEntry, session: ChatSessionSummary) => void;
  onOpenSessionByPath: (repoPath: string, session: DashboardSnapshot["sessions"][number]) => void;
  onOpenAutomation: () => void;
  onAddProject: () => void;
};

/** 问候语按当前小时分档；首页常驻不重渲染，进页取一次即可。 */
function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "夜深了";
  if (hour < 12) return "早上好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

/** 认识档案一行摘要：职业 + 语言偏好优先，全空给引导文案。 */
function profileLine(profile: OnboardingProfile): string {
  const occupation = profile.occupations[0]?.trim() || "";
  const language = profile.preferences.language?.trim() || "";
  if (occupation && language) return `${occupation} · ${language}`;
  if (occupation) return occupation;
  if (language && profile.name) return `${profile.name} · ${language}`;
  if (language) return language;
  if (profile.name) return profile.name;
  return "认识档案尚未完成，继续补充后 AI 会更了解你。";
}

function profileChips(profile: OnboardingProfile): string[] {
  const chips = [...profile.painPoints.slice(0, 3), ...profile.tools.slice(0, 2)];
  return chips.filter((chip) => chip.trim().length > 0).slice(0, 4);
}

/** 日期行（问候区右侧）：12月9日 周二。 */
function dateLine(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 周${"日一二三四五六"[now.getDay()]}`;
}

/** 排序产物轮询间隔（被动读统一出口，不起 LLM）。 */
const CURATION_POLL_MS = 60_000;

/** 把巡检排序产物转成 GlassStage 的 Curation（sessionId → 建议）。 */
function toCuration(result: CurateResult): Curation {
  const byId: Curation["byId"] = {};
  for (const suggestion of result.suggestions) {
    byId[suggestion.sessionId] = suggestion;
  }
  return {
    usedAgent: result.usedAgent,
    label: result.usedAgent ? "AI 刚按你的最近动作整理了顺序" : "按最近活动排序",
    byId,
  };
}

/**
 * 首页消息流数据源：系统检查 agent / home_notify / 任务失败的统一出口。
 * 挂载拉一次；后端追加消息事件即时重拉，60s 轮询兜底（CLI/无事件场景）。
 */
function useHomeMessages(): HomeMessage[] {
  const [messages, setMessages] = useState<HomeMessage[]>([]);

  useEffect(() => {
    let cancelled = false;
    const reload = () =>
      void fetchHomeMessages()
        .then((items) => {
          if (!cancelled) setMessages(Array.isArray(items) ? items : []);
        })
        .catch(() => {
          /* 数据目录不可用：消息区不显示 */
        });
    reload();
    const timer = window.setInterval(reload, 60_000);
    const unlistenPromise = listen(HOME_MESSAGES_EVENT, reload);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  return messages;
}

/** 已读消息 id 集合的本地持久化：消费即已读（打开报告/点引用跳转），
 *  悬停不算。LRU 截断防膨胀；消息为本机系统 agent 推送，无需跨设备同步。 */
const READ_IDS_STORAGE_KEY = "home.messages.readIds.v1";
const READ_IDS_CAPACITY = 300;

function loadReadMessageIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(READ_IDS_STORAGE_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? new Set(list.filter((id): id is string => typeof id === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function persistReadMessageIds(ids: Set<string>) {
  try {
    // LRU：插入序即访问序，超出容量丢弃最旧的已读记录。
    const list = Array.from(ids);
    window.localStorage.setItem(READ_IDS_STORAGE_KEY, JSON.stringify(list.slice(-READ_IDS_CAPACITY)));
  } catch {
    /* 存储失败只影响下次启动的已读记忆，不阻断交互 */
  }
}

/**
 * 锚点调度：返回「最近一个已过锚点」时刻（毫秒），与后端 last-inspect
 * 时间戳比较即可判断该锚点是否已跑过（错过自动补跑：上次跑时间早于
 * 最近锚点 = 还没跑）。
 * - daily：今天 HH:MM 已过取今天，未到取昨天；
 * - weekly：从今天往回找到最近一个「周几 + HH:MM」已过时刻（weekday
 *   1=周一…7=周日；JS getDay 0=周日…6=周六，映射：iso = day===0 ? 7 : day）。
 */
function lastAnchorMs(anchor: ScheduleAnchor, now: number): number {
  const [hour, minute] = anchor.time.split(":").map(Number);
  const local = new Date(now);
  const atTime = (base: Date): number =>
    new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour || 0, minute || 0, 0, 0).getTime();

  if (anchor.kind === "daily") {
    const today = atTime(local);
    return today <= now ? today : today - 86_400_000;
  }
  const isoWeekday = (day: number): number => (day === 0 ? 7 : day);
  for (let back = 0; back < 8; back += 1) {
    const day = new Date(local.getFullYear(), local.getMonth(), local.getDate() - back);
    if (isoWeekday(day.getDay()) !== anchor.weekday) continue;
    const moment = atTime(day);
    if (moment <= now) return moment;
  }
  // 8 天内该周几必出现一次且其时刻必已过（循环必然 return）——防御性兜底。
  return now;
}

/**
 * 系统 agent 调度（设置页「主动」控制，唯一时钟）：每分钟回读设置，
 * enabled 后按档位语义判断——
 * - 锚点档（每天/每周，anchor 有效）：最近锚点之后还没跑过就点火（持久
 *   依据是后端 last-inspect 时间戳，跨重启）；
 * - 间隔档：距上次跑满 intervalMin（内存计时，短间隔档重启即跑一轮）。
 * 设置变更即时生效。另一触发通道是普通会话 agent 的 system_check 自主
 * 判断（不经前端）。巡检带原子防并发 + 主动开关门控，双重保险。
 */
function useProactiveInspect(): void {
  const lastRunRef = useRef(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      void fetchProactiveSettings()
        .then(async (settings) => {
          if (!settings.enabled) return;
          const now = Date.now();
          if (settings.intervalMin >= 1440 && settings.anchor) {
            const last = await fetchLastInspectAt().catch(() => 0);
            if (last >= lastAnchorMs(settings.anchor, now)) return;
          } else {
            const interval = Math.max(5, settings.intervalMin) * 60_000;
            if (now - lastRunRef.current < interval) return;
            lastRunRef.current = now;
          }
          void runSystemInspect().catch(() => {});
        })
        .catch(() => {
          /* 设置读不到：本轮跳过 */
        });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
}

/**
 * 首页排序数据源：被动轮询巡检落盘的统一出口（latest-curation.json），
 * 不在前端起任何 LLM——排序是系统 agent 巡检的产物维度之一。
 */
function useCuration(): Curation | undefined {
  const [curation, setCuration] = useState<Curation | undefined>(undefined);

  useEffect(() => {
    // 被动：只读巡检落盘的排序产物（统一出口），前端不起任何 LLM。
    const poll = () =>
      void fetchLatestCuration()
        .then((result) => {
          if (result) setCuration(toCuration(result));
        })
        .catch(() => {
          /* 无结果或读取失败：维持现状 */
        });
    poll();
    const timer = window.setInterval(poll, CURATION_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  return curation;
}

/**
 * 看板快照数据源：挂载拉一次；interaction 事件（审批出现/裁决）即时重拉，
 * automation 通知与 60s 兜底轮询覆盖任务与时间衰减刷新。失败静默保留旧快照。
 */
function useDashboardSnapshot(): DashboardSnapshot | null {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);

  const reload = useCallback(() => {
    void fetchDashboardSnapshot()
      .then(setSnapshot)
      .catch(() => {
        /* 快照失败保留旧值；下一轮事件/轮询会重试 */
      });
  }, []);

  useEffect(() => {
    reload();
    const unlisteners: Array<() => void> = [];
    void listen<{ event?: { type?: string } }>("giteam://agent-event", (event) => {
      const type = event.payload?.event?.type || "";
      if (type.startsWith("interaction.")) reload();
    }).then((unlisten) => unlisteners.push(unlisten));
    void listen("giteam://automation-notify", () => reload()).then((unlisten) =>
      unlisteners.push(unlisten),
    );
    // 任务增删改/启停即推（automation-notify 只在运行通知时发，不能覆盖数据变更）。
    void listen("giteam://automation-changed", () => reload()).then((unlisten) =>
      unlisteners.push(unlisten),
    );
    const timer = window.setInterval(reload, SNAPSHOT_POLL_MS);
    return () => {
      window.clearInterval(timer);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [reload]);

  return snapshot;
}

/**
 * 首页工作台：问候两栏头部 + 内容区（GlassStage：统计排 + 审批醒目 Action +
 * 最近会话/今日任务行式列表 + 项目行；审批以唯一 hero 出现，不再顶部重复）。
 */
export function DashboardBoard({
  profile,
  repos,
  showProfileCard,
  busySessionIds,
  onOpenProfile,
  onCloseProfile,
  onOpenRepo,
  onOpenSession,
  onOpenSessionByPath,
  onOpenAutomation,
  onAddProject,
}: DashboardBoardProps) {
  const snapshot = useDashboardSnapshot();
  // 滚动容器：隐藏滚动条 + lenis 惯性（挂载绑定，卸载销毁）。
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    return attachHomeScrollInertia(element);
  }, []);
  // 消息流：系统层 agent 的数据推送（系统检查 / home_notify / 任务失败）。
  const messages = useHomeMessages();
  // 已读集合：未读消息以突出色渲染（warn 琥珀 / info 前景加重），消费后回落普通色。
  const [readMessageIds, setReadMessageIds] = useState<Set<string>>(() => loadReadMessageIds());
  const markMessageRead = useCallback((message: HomeMessage) => {
    setReadMessageIds((prev) => {
      if (prev.has(message.id)) return prev;
      // 尾插保持插入序 = 最近消费序（persist 侧 LRU 依赖此序）。
      const next = new Set(prev);
      next.add(message.id);
      persistReadMessageIds(next);
      return next;
    });
  }, []);
  // 主动调度：设置开启后系统 agent 按间隔自主检查并推送。
  useProactiveInspect();

  // 消息引用点击跳转：session → 快照里找到会话后直达；task → 任务页。
  const handleOpenMessageRef = useCallback(
    (ref: HomeMessageRef) => {
      if (ref.kind === "task") {
        onOpenAutomation();
        return;
      }
      if (ref.kind === "session") {
        const session = snapshot?.sessions.find((item) => item.sessionId === ref.id);
        if (session) onOpenSessionByPath(session.repoPath, session);
      }
    },
    [snapshot, onOpenAutomation, onOpenSessionByPath],
  );
  // 报告阅读面板：打开中的报告类消息（body markdown）。
  const [readingMessage, setReadingMessage] = useState<HomeMessage | null>(null);
  // 报告文内引用路由（giteam://<kind>/<id>）：会话/任务同消息 chips，
  // message → 切到那份历史报告（须有正文）；跳走时收起当前面板。
  const handleOpenRefLink = useCallback(
    (href: string) => {
      const match = href.match(/^giteam:\/\/(\w+)\/(.+)$/);
      if (!match) return;
      const [, kind, id] = match;
      if (kind === "message") {
        const target = messages.find((message) => message.id === id);
        if (target?.body?.trim()) {
          markMessageRead(target);
          setReadingMessage(target);
        }
        return;
      }
      handleOpenMessageRef({ kind, id, label: "" });
      setReadingMessage(null);
    },
    [messages, handleOpenMessageRef, markMessageRead],
  );
  // 策展设置从 localStorage 读，改动入口在设置页（不在首页）。
  const curation = useCuration();
  const chips = profileChips(profile);

  const cardProps: DashboardCardProps = {
    snapshot,
    repos,
    busySessionIds,
    onOpenRepo,
    onOpenSession,
    onOpenSessionByPath,
    onOpenAutomation,
    onAddProject,
  };

  return (
    // 首页整页拖拽区：点击任意空白（留白/行间空隙/分区标题）拖窗。
    // 交互元素（按钮、role=button 的行、输入框等）由 App.tsx 的
    // DRAG_REGION_INTERACTIVE_SELECTOR 统一排除；滚动条宽 0 不绘制，
    // 无劫持冲突。target 落在滚动容器/版心上时 closest 向上命中本层。
    <div
      className="relative h-full min-h-0 overflow-hidden bg-(--activity-bg)"
      data-tauri-drag-region
    >
      <motion.div
        ref={scrollRef}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0, transition: spring }}
        className="gt-hidden-scrollbar relative z-[2] h-full min-h-0 overflow-y-auto"
        aria-label="首页工作台"
      >
        {/* @container 供 GlassStage 做容器查询分栏；max-width 跟视口分档并封顶，
            极宽窗口版心居中（GitHub/Notion dashboard 模式），窄窗口/侧栏占用时保持 860 单列 */}
        <div className="@container relative mx-auto flex min-h-full w-full max-w-[860px] flex-col px-10 pb-8 pt-[7vh] xl:max-w-[1080px] 2xl:max-w-[1440px]">
          {/* 问候：左标题 / 右日期；运行状态由内容区行表达，不设文字提示 */}
          <header className="flex items-start justify-between">
            <div>
              <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
                {greeting()}
                {profile.name ? `，${profile.name}` : ""}
              </h1>
            </div>
            <div className="pt-1.5 text-right">
              <p className="text-sm font-medium tabular-nums text-foreground">{dateLine(new Date())}</p>
            </div>
          </header>

          {showProfileCard ? (
            <motion.div
              key="profile-strip"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { ...spring, delay: 0.05 } }}
              className="mt-6"
            >
              <div
                role="button"
                tabIndex={0}
                onClick={onOpenProfile}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpenProfile();
                  }
                }}
                className={cn(
                  "group flex cursor-pointer items-center gap-3 rounded-xl border border-border/60 bg-muted/30 px-4 py-3",
                  "transition-colors hover:border-foreground/25 hover:bg-muted/50",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                )}
                aria-label="查看初次相识档案"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <Sparkles className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-foreground">初次相识</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{profileLine(profile)}</p>
                  {chips.length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {chips.map((chip) => (
                        <span
                          key={chip}
                          className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  aria-label="隐藏初次相识档案"
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseProfile();
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/40 transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            </motion.div>
          ) : null}

          <div className="mt-6 flex flex-col gap-4">
            <GlassStage
              {...cardProps}
              curation={curation}
              messages={messages}
              readMessageIds={readMessageIds}
              onMarkMessageRead={markMessageRead}
              onOpenMessageRef={handleOpenMessageRef}
              onOpenReport={setReadingMessage}
            />
            {repos.length === 0 ? (
              <div className="mt-2">
                <ImportProjectCta onAddProject={onAddProject} />
              </div>
            ) : null}
          </div>
        </div>
      </motion.div>
      <ReportReaderDialog
        message={readingMessage}
        onClose={() => setReadingMessage(null)}
        onOpenRefLink={handleOpenRefLink}
      />
    </div>
  );
}
