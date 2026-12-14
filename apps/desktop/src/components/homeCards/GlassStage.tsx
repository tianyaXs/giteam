import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { BookOpen, CalendarClock, Clock, Folder, Plus, RefreshCw } from "lucide-react";
import { ThinkingOrb } from "thinking-orbs";
import { getProviderLogo } from "../onboarding/ProviderMark";
import { formatScheduleLabel } from "../../lib/automationCalendar";
import { cn } from "../../lib/utils";
import { formatRelativeTime } from "../../lib/textFormatting";
import { ShimmerText } from "../transitions/ShimmerText";
import { ScrollingText } from "../common/ScrollingText";
import type { RepositoryEntry } from "../../lib/types";
import type { CurateSuggestion } from "../../lib/curator";
import type { HomeMessage, HomeMessageRef } from "../../lib/homeMessages";
import type { DashboardCardProps } from "./types";
import type { DashboardSnapshot } from "../../lib/dashboard";

/** 与 DashboardBoard 问候区同源的 spring。 */
const spring = { type: "spring" as const, stiffness: 340, damping: 34, mass: 0.9 };

/** 行式条目统一外观：不装盒，hover 才有淡底；所有行统一让出左侧状态槽（gutter），
 *  执行态球悬挂在槽里——标题全行对齐，执行态来去零 layout shift。 */
const ROW_CLASS =
  "group relative flex w-full items-center gap-3 rounded-lg py-2 pl-2 pr-2 text-left transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** 叠加折叠徽章（任务行 / 消息行共用）：与会话行 pill 同形态（含描边分隔）；
 *  负 margin 折叠靠 hover 展开。nowrap+overflow-hidden：展开总宽超容器时
 *  收缩裁剪（min-w-0 的 pill）而非换行崩布局。 */
const STACKED_PILL_CLASS =
  "flex h-5 items-center overflow-hidden whitespace-nowrap rounded-full bg-muted px-2 text-[11px] text-muted-foreground shadow-[0_0_0_2px_var(--activity-bg)]";
const FOLD_CLASS = "transition-[margin] duration-300 ease-out group-hover:mr-0";

/** CSS 的暗色分支是 :root:not([data-theme="light"])——缺省即暗，data-theme 是事实源。 */
function isDarkRoot(): boolean {
  return document.documentElement.dataset.theme !== "light";
}

/** 当前是否暗色主题：useDesktopTheme 挂在 documentElement 的 data-theme 上，监听其变化。 */
export function useIsDarkTheme(): boolean {
  const [dark, setDark] = useState(isDarkRoot);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDarkRoot()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** 策展排序：boost × relevance，无建议的会话按 0.5 兜底权重。 */
function byCuration<T extends { sessionId: string; relevance: number }>(
  sessions: T[],
  curation?: Curation,
): T[] {
  const suggestions = curation?.byId;
  if (!suggestions || Object.keys(suggestions).length === 0) {
    return [...sessions].sort((a, b) => b.relevance - a.relevance);
  }
  const score = (s: T) => (suggestions[s.sessionId]?.boost ?? 0.5) * s.relevance;
  return [...sessions].sort((a, b) => score(b) - score(a));
}

/** 策展状态：排序 + 是否走了 LLM + 提示文案。 */
export type Curation = {
  usedAgent: boolean;
  label: string;
  byId: Record<string, CurateSuggestion>;
};

export type GlassStageProps = DashboardCardProps & {
  curation?: Curation;
  /** 消息流：系统层 agent 的数据推送（系统检查 / home_notify / 任务失败）。 */
  messages?: HomeMessage[];
  /** 已读消息 id 集合：未读以突出色渲染（warn 琥珀 / info 前景加重），已读回落普通色。 */
  readMessageIds?: Set<string>;
  /** 消费即已读（打开报告 / 点击引用跳转）时回调，落盘持久化由调用方负责。 */
  onMarkMessageRead?: (message: HomeMessage) => void;
  /** 消息引用点击跳转（session → 会话，task → 任务页；未提供则仅展示）。 */
  onOpenMessageRef?: (ref: HomeMessageRef) => void;
  /** 打开报告类消息（body 为 markdown）的阅读面板；未提供时仅展示。 */
  onOpenReport?: (message: HomeMessage) => void;
};

/**
 * 首页行式收件箱：无边框行按时间轴分区（最近 → 消息 → 计划 → 项目）。
 * 行不装盒，分隔靠留白与 hover 高亮；执行中不单独成组——会话在「最近」列表
 * 就地渲染执行态（事件状态球 + 标题扫光，浅色海洋青 / 深色金）。
 * 空分区整体不渲染（不留空态占位）；审批不经首页（交互在对话页）。
 */
export function GlassStage(props: GlassStageProps) {
  const { snapshot, curation, messages } = props;
  const isDark = useIsDarkTheme();
  const ordered = snapshot ? byCuration(snapshot.sessions, curation) : [];
  const recentSessions = ordered.slice(0, 8);
  const tasks = (snapshot?.tasks ?? []).filter((t) => t.enabled).slice(0, 4);
  const feedMessages = (messages ?? []).slice(0, 4);

  const empty =
    !snapshot &&
    recentSessions.length === 0 &&
    feedMessages.length === 0 &&
    tasks.length === 0 &&
    props.repos.length === 0;
  if (empty) return null;

  let index = 0;
  const rightColHasContent = feedMessages.length > 0 || tasks.length > 0;
  // 双栏只在「最近」与右栏内容齐备时启用，避免缺列错位或柱底空洞。
  const useColumns = recentSessions.length > 0 && rightColHasContent;
  return (
    <div className="mt-1">
      {/* 宽版心（容器 ≥1160px）双栏：左「最近」，右「消息 + 计划」堆叠——
          8 行会话 ≈ 4 行消息 + 4 行计划，两栏高度平衡不留柱底空洞；
          窄容器或右栏无内容时退化为原单列堆叠。项目 pills 天然横向，
          始终全宽收尾（GitHub/Linear dashboard 的版心封顶 + 高度平衡模式）。 */}
      <div
        className={cn(
          useColumns &&
            "@min-[1160px]:grid @min-[1160px]:grid-cols-2 @min-[1160px]:items-start @min-[1160px]:gap-x-12",
        )}
      >
        {recentSessions.length > 0 ? (
          <Section label="最近" first>
            {recentSessions.map((session) => (
              <SessionRow
                key={session.sessionId}
                session={session}
                busy={props.busySessionIds.includes(session.sessionId)}
                isDark={isDark}
                index={index++}
                onOpen={props.onOpenSessionByPath}
              />
            ))}
          </Section>
        ) : null}
        {rightColHasContent ? (
          <div>
            {feedMessages.length > 0 ? (
              // 双栏中消息与最近同排，压平堆叠态的大间距
              <Section label="消息" first={recentSessions.length === 0} className="@min-[1160px]:mt-4">
                {feedMessages.map((message) => (
                  <MessageRow
                    key={message.id}
                    message={message}
                    index={index++}
                    read={props.readMessageIds?.has(message.id) ?? false}
                    onMarkRead={props.onMarkMessageRead}
                    onOpenRef={props.onOpenMessageRef}
                    onOpenReport={props.onOpenReport}
                  />
                ))}
              </Section>
            ) : null}
            {tasks.length > 0 ? (
              <Section label="计划">
                {tasks.map((task) => (
                  <TaskRow key={task.id} task={task} index={index++} onOpen={props.onOpenAutomation} />
                ))}
              </Section>
            ) : null}
          </div>
        ) : null}
      </div>
      {props.repos.length > 0 ? (
        <Section label="项目">
          <RepoPills repos={props.repos} onOpen={props.onOpenRepo} onAdd={props.onAddProject} />
        </Section>
      ) : null}
    </div>
  );
}

// ── 分区：小标签 + 行容器（空区不渲染，标题是结构标识非状态播报）──

function Section({
  label,
  first,
  className,
  children,
}: {
  label: string;
  first?: boolean;
  /** 追加类（如容器查询下覆盖堆叠间距）；variant 版在产出 CSS 中晚于裸 mt-*，可直接覆盖。 */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn(first ? "mt-4" : "mt-7", className)}>
      <h2 className="px-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/55">
        {label}
      </h2>
      <div className="mt-1 flex flex-col">{children}</div>
    </section>
  );
}

/** 行基座：入场 stagger，仅此而已——行不装盒，任何盒装饰都不加。 */
function RowShell({ index, children }: { index: number; children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { ...spring, delay: Math.min(index, 12) * 0.02 } }}
      className="min-w-0"
    >
      {children}
    </motion.div>
  );
}

// ── 会话行：执行中行首 = 会话内事件状态球（ActivityDot 同款）+ 标题扫光；右侧堆叠折叠标签 ──

function SessionRow({
  session,
  busy,
  isDark,
  index,
  onOpen,
}: {
  session: DashboardSnapshot["sessions"][number];
  busy?: boolean;
  isDark: boolean;
  index: number;
  onOpen: GlassStageProps["onOpenSessionByPath"];
}) {
  return (
    <RowShell index={index}>
      <button type="button" onClick={() => onOpen(session.repoPath, session)} className={ROW_CLASS}>
        {busy ? (
          /* 会话内推理组的实时状态球，直接渲染在行首（与任务行图标同列）——
             行内容与分区标题左对齐，执行球出现时占行首位，标题顺延。 */
          <ThinkingOrb state="solving" size={20} theme="auto" className="size-4 shrink-0" />
        ) : null}
        <span className="min-w-0 flex-1">
          {busy ? (
            /* 执行中：与会话内执行态同一特效（transitions.dev t-shimmer，2s linear 循环）。
               配色按主题定制：底字贴可读正文色，高光带走品牌色——
               浅色 zinc 底 + 海洋青 #0891b2；深色亮灰底 + 金 #fbbf24。 */
            <ShimmerText
              text={session.title || "未命名会话"}
              className={cn(
                /* block!：t-shimmer 自带 inline-block（无 layer CSS 压过 utilities），
                   inline-block 的基线空隙会把行撑高 5px、文字中心偏上——强制 block 对齐。 */
                "block! max-w-none truncate text-[13px] font-medium leading-5",
                isDark
                  ? "[--shimmer-base:#d4d4d8] [--shimmer-highlight:#fbbf24]"
                  : "[--shimmer-base:#3f3f46] [--shimmer-highlight:#0891b2]",
              )}
            />
          ) : (
            <span className="block truncate text-[13px] font-medium leading-5 text-foreground">
              {session.title || "未命名会话"}
            </span>
          )}
        </span>
        <StackedTags
          repo={shortRepo(session.repoPath)}
          model={session.model}
          provider={session.provider}
          time={formatRelativeTime(session.updatedAtMs)}
        />
      </button>
    </RowShell>
  );
}

/** 右侧堆叠折叠标签（参考 Stacked Metadata Tags）：仓库 / 时间 / 模型三枚 pill，
 *  折叠时前两枚沉在后一枚底下只露左边缘，hover 行展开成并排；
 *  负 margin 折叠 + 容器恒宽（标题零重排）。
 *  pill 宽度随内容自适应，重叠量取保守值——必须小于右侧 pill 的最小宽度
 *  （time min-w 44 > 32、model min-w 56 > 24），否则左 pill 右缘会从最右侧探出；
 *  无官方 logo 的供应商不渲染图标也不留占位（占位空白会把露出段变丑）。 */
function StackedTags({
  repo,
  model,
  provider,
  time,
}: {
  repo: string;
  model: string;
  provider: string;
  time: string;
}) {
  const logo = getProviderLogo(provider);
  const pill =
    "flex h-5 items-center gap-1 rounded-full bg-muted px-2 text-[11px] font-mono tabular-nums text-muted-foreground shadow-[0_0_0_2px_var(--activity-bg)]";
  const fold = "transition-[margin] duration-300 ease-out group-hover:mr-0";
  return (
    <span className="flex h-5 w-[224px] shrink-0 items-center justify-end">
      {/* 露出 = 自身宽 - 32，「giteam」≈40px（folder 图标 + 文字前段）。 */}
      <span className={cn(pill, "-mr-[32px]", fold)} title={repo}>
        <Folder className="size-3 shrink-0" aria-hidden />
        <span className="max-w-[52px] truncate">{repo}</span>
      </span>
      {/* time 第二位：min-w 44（盖住 repo 的 32）居中，折叠露出 20px 可读段。 */}
      <span className={cn(pill, "min-w-[44px] justify-center -mr-[24px]", fold)}>{time}</span>
      {/* model 第三位锚点最右、恒完整：min-w 56 盖住 time 的 24；有官方 logo 的
          供应商带图标渲染，自定义/无 logo 的只出模型名。 */}
      <span className={cn(pill, "min-w-[56px]")} title={`${provider} · ${model}`}>
        {logo ? (
          <span
            aria-hidden
            className="[&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:fill-current"
            dangerouslySetInnerHTML={{ __html: logo }}
          />
        ) : null}
        <span className="max-w-[72px] truncate">{model}</span>
      </span>
    </span>
  );
}

// ── 消息行：系统层 agent 推送；可带引用 chips（点击跳转）；
//    body（markdown 报告）非空时整行可点击，打开阅读面板。
//    颜色状态机（消费即已读，悬停不算）：
//    未读 warn = 琥珀警示（浅 amber-700 5.0:1、深 amber-400/80 7.4:1——
//    小字正文须 ≥4.5:1，原 amber-600/90 浅色仅 2.8:1 不达标已弃）；
//    未读 info = 前景色 + medium（与会话行标题同待遇，不另起色相——
//    海洋青/金已属执行态扫光，避免语义混叠）；
//    已读（不分级别）= 回落 text-muted-foreground。 ──

function MessageRow({
  message,
  index,
  read = false,
  onMarkRead,
  onOpenRef,
  onOpenReport,
}: {
  message: HomeMessage;
  index: number;
  read?: boolean;
  onMarkRead?: (message: HomeMessage) => void;
  onOpenRef?: (ref: HomeMessageRef) => void;
  onOpenReport?: (message: HomeMessage) => void;
}) {
  const refs = (message.refs ?? []).slice(0, 3);
  const tags = (message.tags ?? []).slice(0, 2);
  const canOpen = Boolean(message.body?.trim()) && Boolean(onOpenReport);
  return (
    <RowShell index={index}>
      <div
        role={canOpen ? "button" : undefined}
        tabIndex={canOpen ? 0 : undefined}
        onClick={
          canOpen
            ? () => {
                onMarkRead?.(message);
                onOpenReport?.(message);
              }
            : undefined
        }
        onKeyDown={
          canOpen
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onMarkRead?.(message);
                  onOpenReport?.(message);
                }
              }
            : undefined
        }
        className={cn(
          // group：右侧折叠徽章 / 阅读暗示的 group-hover 生效点（会话/任务行
          // 自带 group，此行走裸 div 需自备）。
          "group relative flex w-full items-center gap-3 py-2 pl-2 pr-2",
          canOpen && "cursor-pointer",
        )}
      >
        <span className="min-w-0 flex-1">
          {/* 单行悬浮轮播（会话行标题同款）：正文溢出时 hover 横向循环滚动，
              不换行——行高恒定，消息列表密度稳定。 */}
          <ScrollingText
            text={message.text}
            className={cn(
              "text-[12.5px] leading-5",
              read
                ? "text-muted-foreground"
                : message.level === "warn"
                  ? "text-amber-700 dark:text-amber-400/80"
                  : "font-medium text-foreground",
            )}
            title={`${message.source} · ${new Date(message.createdAtMs).toLocaleString()}`}
          />
          {refs.length > 0 ? (
            <span className="mt-1 flex items-center gap-1">
              {refs.map((ref) => (
                <button
                  key={`${ref.kind}:${ref.id}`}
                  type="button"
                  onClick={(event) => {
                    // 引用 chips 在可打开行内：跳转优先，不触发行点击（冒泡）。
                    event.stopPropagation();
                    onMarkRead?.(message);
                    onOpenRef?.(ref);
                  }}
                  title={ref.label}
                  className="flex h-5 max-w-[180px] items-center truncate rounded-full bg-muted px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="truncate">{ref.label}</span>
                </button>
              ))}
            </span>
          ) : null}
        </span>
        {/* 右侧：叠加徽章 + 时间 + 阅读暗示（会话行 StackedTags 同款折叠交互）。
            几何铁律：负 margin 重叠量 < 右侧元素最小宽度——tag 重叠 24 < tag/time
            最小宽 28/44；阅读图标不是 pill（无恒宽），必须锚在链外末尾，
            插进链中间会叠进 tag 文字（tag 右缘还会从图标右侧探出）。 */}
        <span className="flex h-5 shrink-0 items-center justify-end">
          {tags.length > 0 ? (
            <span
              className={cn(
                STACKED_PILL_CLASS,
                "min-w-[28px] justify-center overflow-hidden whitespace-nowrap -mr-[24px]",
                FOLD_CLASS,
              )}
            >
              {tags[0]}
            </span>
          ) : null}
          {tags.length > 1 ? (
            <span
              className={cn(
                STACKED_PILL_CLASS,
                "min-w-[28px] justify-center overflow-hidden whitespace-nowrap -mr-[24px]",
                FOLD_CLASS,
              )}
            >
              {tags[1]}
            </span>
          ) : null}
          <span className={cn(STACKED_PILL_CLASS, "min-w-[44px] justify-center tabular-nums")}>
            {formatRelativeTime(message.createdAtMs)}
          </span>
          {canOpen ? (
            <span
              className="ml-1 flex h-5 items-center rounded-full px-1 text-cyan-700 opacity-70 transition-all group-hover:bg-cyan-500/10 group-hover:opacity-100 dark:text-cyan-300"
              title="点击阅读报告"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
            </span>
          ) : null}
        </span>
      </div>
    </RowShell>
  );
}

// ── 任务行：上次状态点（绿/红/虚灰）+ 标题 + 周期表达式 + 下次运行 ──

function TaskRow({
  task,
  index,
  onOpen,
}: {
  task: DashboardSnapshot["tasks"][number];
  index: number;
  onOpen: GlassStageProps["onOpenAutomation"];
}) {
  // 类型图标：cron 定时 / interval 循环 / once_at 单次；颜色保留上次成败语义（红/绿/未跑灰）。
  const KindIcon =
    task.scheduleKind === "cron"
      ? Clock
      : task.scheduleKind === "interval"
        ? RefreshCw
        : CalendarClock;
  return (
    <RowShell index={index}>
      <button type="button" onClick={onOpen} className={ROW_CLASS}>
        <KindIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0",
            task.lastStatus === "failed"
              ? "text-red-500"
              : task.lastStatus === "success"
                ? "text-emerald-500/60"
                : "text-muted-foreground/40",
          )}
        />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-5 text-foreground">
          {task.title}
        </span>
        {/* 元数据滑动标签（与会话行同款折叠交互）：周期 / 下次运行 / 创建时间，
            折叠时前两枚沉在后一枚底下露左边缘，hover 展开。重叠量 < 右侧 pill 最小宽度
            （36 < nextRun min-w 56、32 < created min-w 56），右缘不会探出。
            容器 256 > 会话行 224：任务文案更长（单次 · 今天 16:00 ≈110px），
            三枚全展开约 250px；极端超宽时最左周期徽章 min-w-0 被裁而非换行。 */}
        <span className="flex h-5 w-[256px] shrink-0 items-center justify-end">
          <span className={cn(STACKED_PILL_CLASS, "min-w-0 -mr-[36px]", FOLD_CLASS)}>
            {formatScheduleLabel(task)}
          </span>
          <span
            className={cn(STACKED_PILL_CLASS, "min-w-[56px] justify-center -mr-[32px] tabular-nums", FOLD_CLASS)}
          >
            {/* 「下次 2m 后」：值紧跟前缀，折叠露出段（46px）恰好含时间值。 */}
            {task.enabled && task.nextRunAtMs ? `下次 ${formatRelativeTime(task.nextRunAtMs)}` : "待定"}
          </span>
          <span
            className={cn(STACKED_PILL_CLASS, "min-w-[56px] justify-center tabular-nums")}
            title={`创建于 ${new Date(task.createdAtMs).toLocaleString()}`}
          >
            {/* 「1d 前创建」：值在前，折叠露出段先见时间值。 */}
            {(() => {
              const age = formatRelativeTime(task.createdAtMs);
              return age === "now" ? "刚刚创建" : `${age} 前创建`;
            })()}
          </span>
        </span>
      </button>
    </RowShell>
  );
}

// ── 项目行：名称 pills 流式排布 + 常驻「导入项目」──

function RepoPills({
  repos,
  onOpen,
  onAdd,
}: {
  repos: GlassStageProps["repos"];
  onOpen: GlassStageProps["onOpenRepo"];
  onAdd: GlassStageProps["onAddProject"];
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 py-1.5 pl-2 pr-2">
      {repos.map(({ repo }) => (
        <button
          key={repo.id}
          type="button"
          onClick={() => onOpen(repo)}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Folder className="size-3.5 shrink-0" aria-hidden />
          {repo.name}
        </button>
      ))}
      <button
        type="button"
        onClick={onAdd}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus className="size-3.5 shrink-0" aria-hidden />
        导入项目
      </button>
    </div>
  );
}

// ── 工具 ──

function shortRepo(repoPath: string): string {
  const parts = repoPath.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? repoPath;
}
