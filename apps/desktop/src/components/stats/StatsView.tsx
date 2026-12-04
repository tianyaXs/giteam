import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
import {
  Activity,
  Coins,
  Database,
  Gauge,
  Layers,
  LoaderCircle,
  MessageSquare,
  RefreshCw,
  Server,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import Lenis from "lenis";
import { cn } from "../../lib/utils";
import { agentClient } from "../../lib/agent/client";
import type {
  UsageDailyPoint,
  UsageModelStats,
  UsageRepoStats,
  UsageSessionStats,
  UsageStatsReport,
} from "../../lib/agent/client";

type RangeKey = "7d" | "30d" | "all";

const RANGE_OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: "7d", label: "7 天" },
  { key: "30d", label: "30 天" },
  { key: "all", label: "全部" },
];

/**
 * 图表配色走主题变量：深色下用高亮度暖金（输入）+ 天青（输出），避免
 * --accent 的深蓝在深底上发闷；浅色自动落回品牌蓝。缓存用中性灰不抢主色。
 */
const CHART_COLORS = {
  input: "var(--stats-chart-input)",
  output: "var(--stats-chart-output)",
  cache: "var(--stats-chart-cache)",
};

/** 弹簧数字滚动：值变化时平滑过渡（无跳变）。 */
function AnimatedNumber({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const motionValue = useMotionValue(0);
  const spring = useSpring(motionValue, { stiffness: 90, damping: 24 });
  const text = useTransform(spring, (latest) => {
    if (latest >= 1_000_000) return `${(latest / 1_000_000).toFixed(decimals || 1)}M`;
    if (latest >= 10_000) return `${(latest / 1000).toFixed(1)}K`;
    return latest.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  });
  useEffect(() => {
    motionValue.set(value);
  }, [motionValue, value]);
  return <motion.span>{text}</motion.span>;
}

function formatTokens(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString("en-US");
}

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(ms).toLocaleDateString("zh-CN");
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sub,
  decimals = 0,
  delay = 0,
}: {
  icon: typeof Activity;
  label: string;
  value: number;
  sub?: string;
  decimals?: number;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 340, damping: 30, delay }}
      whileHover={{ y: -2 }}
      className="group relative overflow-hidden rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--gt-elev-card)]"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[var(--nav-icon)] opacity-0 transition-opacity duration-200 group-hover:opacity-40"
      />
      <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--muted-foreground)]">
        <Icon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
        {label}
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="text-[24px] font-semibold tracking-tight text-[var(--text)] tabular-nums">
          <AnimatedNumber value={value} decimals={decimals} />
        </span>
        {sub ? (
          <span className="text-[11px] text-[var(--muted-foreground)]">{sub}</span>
        ) : null}
      </div>
    </motion.div>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const names: Record<string, string> = {
    input: "输入",
    output: "输出",
    cacheRead: "缓存读",
    cacheWrite: "缓存写",
    total: "总计",
  };
  return (
    <div className="rounded-[8px] border border-[var(--line)] bg-[var(--popover)] px-3 py-2 text-[11px] shadow-[var(--gt-elev-card)]">
      <div className="mb-1 font-medium text-[var(--text)]">{label}</div>
      {payload.map((entry, index) => (
        <div key={index} className="flex items-center gap-2 text-[var(--muted-foreground)]">
          <span
            aria-hidden
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ background: entry.color }}
          />
          {names[String(entry.name)] ?? String(entry.name)}
          <span className="ml-auto font-medium tabular-nums text-[var(--text)]">
            {formatTokens(Number(entry.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  );
}

function rangeStartMs(range: RangeKey): number | null {
  if (range === "all") return null;
  const days = range === "7d" ? 7 : 30;
  const dayMs = 24 * 60 * 60 * 1000;
  return Date.now() - days * dayMs;
}

export function StatsView({ className }: { className?: string }) {
  const [report, setReport] = useState<UsageStatsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>("30d");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = async (isRefresh: boolean) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await agentClient.usageStats();
      if (mountedRef.current) setReport(data);
    } catch (loadError) {
      if (mountedRef.current) setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  // 主滚动容器 + 会话列表容器挂惯性（wheel 动量插值）。
  // 依赖 loading：骨架屏阶段容器未挂载，加载完成后才绑定。
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const sessionListRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (loading) return;
    const disposers = [mainScrollRef.current, sessionListRef.current]
      .filter((el): el is HTMLDivElement => el !== null)
      .map((el) => attachScrollInertia(el));
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, [loading]);

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const daily = useMemo(() => {
    const source = report?.daily ?? [];
    if (!source.length) return [];
    const start = rangeStartMs(range);
    if (start === null) return source;
    const minDate = new Date(start).toISOString().slice(0, 10);
    return source.filter((point) => point.date >= minDate);
  }, [report, range]);

  const sessions = useMemo(() => {
    const source = report?.sessions ?? [];
    const start = rangeStartMs(range);
    if (start === null) return source;
    return source.filter((session) => session.updatedAtMs >= start);
  }, [report, range]);

  const models = useMemo(() => {
    const source = report?.models ?? [];
    const byKey = new Map<string, UsageModelStats>();
    const start = rangeStartMs(range);
    if (start === null) return source;
    const rangeSessionIds = new Set(sessions.map((session) => session.sessionId));
    for (const model of source) {
      byKey.set(`${model.provider}/${model.model}`, {
        provider: model.provider,
        model: model.model,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
        sessions: 0,
        messages: 0,
      });
    }
    // 按会话回填范围内数值
    for (const session of sessions) {
      const key = `${session.provider}/${session.model}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.input += session.input;
        existing.output += session.output;
        existing.cacheRead += session.cacheRead;
        existing.cacheWrite += session.cacheWrite;
        existing.total += session.total;
        existing.sessions += 1;
        existing.messages += session.messages;
      }
    }
    return Array.from(byKey.values())
      .filter((model) => model.total > 0)
      .sort((a, b) => b.total - a.total);
  }, [report, sessions, range]);

  const repos = useMemo(() => {
    const source = report?.repos ?? [];
    if (range === "all") return source;
    const byKey = new Map<string, UsageRepoStats>();
    for (const session of sessions) {
      const existing = byKey.get(session.repoName);
      if (existing) {
        existing.input += session.input;
        existing.output += session.output;
        existing.total += session.total;
        existing.sessions += 1;
      } else {
        byKey.set(session.repoName, {
          name: session.repoName,
          input: session.input,
          output: session.output,
          total: session.total,
          sessions: 1,
        });
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.total - a.total);
  }, [sessions, range]);

  const rangeSessions = sessions.length;
  const rangeTotals = useMemo(() => {
    if (range === "all") return report?.totals ?? null;
    const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    for (const session of sessions) {
      totals.input += session.input;
      totals.output += session.output;
      totals.cacheRead += session.cacheRead;
      totals.cacheWrite += session.cacheWrite;
      totals.total += session.total;
    }
    return totals;
  }, [report, sessions, range]);

  const cacheHitRate = useMemo(() => {
    if (!rangeTotals) return 0;
    const denominator = rangeTotals.input + rangeTotals.cacheRead;
    if (denominator <= 0) return 0;
    return (rangeTotals.cacheRead / denominator) * 100;
  }, [rangeTotals]);

  const activeDaysInRange = useMemo(() => {
    if (range === "all") return report?.activeDays ?? 0;
    const start = rangeStartMs(range);
    if (start === null) return 0;
    const minDate = new Date(start).toISOString().slice(0, 10);
    return (report?.daily ?? []).filter((point) => point.date >= minDate && point.total > 0).length;
  }, [report, range]);

  const maxModelTotal = useMemo(
    () => Math.max(1, ...models.map((model) => model.total)),
    [models]
  );

  if (loading) {
    return (
      <div className={cn("flex h-full min-h-0 flex-col overflow-hidden", className)}>
        <div className="flex items-center gap-2 px-6 pt-5 pb-1">
          <Gauge className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden />
          <span className="text-[13px] font-semibold text-[var(--text)]">统计</span>
        </div>
        <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto px-6 pb-6 pt-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div
              key={index}
              className="h-[76px] animate-pulse rounded-[12px] border border-[var(--line)] bg-[var(--card)] opacity-60"
              style={{ animationDelay: `${index * 60}ms` }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className={cn("flex h-full min-h-0 flex-col items-center justify-center gap-3 p-8", className)}>
        <div className="text-[13px] text-[var(--muted-foreground)]">
          统计加载失败：{error ?? "未知错误"}
        </div>
        <button
          type="button"
          onClick={() => void load(false)}
          className="rounded-[8px] border border-[var(--line)] bg-[var(--card)] px-3 py-1.5 text-[12px] text-[var(--text)] transition hover:bg-[var(--stats-accent)]/10"
        >
          重试
        </button>
      </div>
    );
  }

  const dailyChart = daily.map((point: UsageDailyPoint) => ({
    date: point.date.slice(5),
    input: point.input,
    output: point.output,
    cacheRead: point.cacheRead,
  }));

  return (
    <div className={cn("flex h-full min-h-0 flex-col overflow-hidden", className)}>
      <div className="flex items-center gap-2 px-6 pt-5 pb-1">
        <Gauge className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden />
        <span className="text-[13px] font-semibold text-[var(--text)]">统计</span>
        <span className="text-[11px] text-[var(--muted-foreground)]">
          {report.scannedSessions} 个会话已扫描
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-transparent text-[var(--muted-foreground)] transition hover:border-[var(--line)] hover:bg-[var(--card)] hover:text-[var(--text)] disabled:opacity-50"
            title="刷新统计"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 px-6 pt-2 pb-3">
        <div className="flex rounded-[9px] border border-[var(--line)] bg-[var(--card)] p-0.5">
          {RANGE_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setRange(option.key)}
              className="relative rounded-[7px] px-3 py-1 text-[12px] font-medium transition-colors"
            >
              {range === option.key ? (
                <motion.span
                  layoutId="stats-range-pill"
                  className="absolute inset-0 rounded-[7px] bg-[var(--stats-accent)]"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              ) : null}
              <span
                className={cn(
                  "relative z-10",
                  range === option.key ? "text-[var(--stats-accent-contrast)]" : "text-[var(--muted-foreground)]"
                )}
              >
                {option.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div
        ref={mainScrollRef}
        className="stats-scroll gt-subtle-scrollbar grid flex-1 grid-cols-1 content-start gap-4 overflow-y-auto px-6 pb-8"
      >
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <KpiCard
            icon={Coins}
            label="总 Tokens"
            value={rangeTotals?.total ?? 0}
            sub="全部模型"
            delay={0}
          />
          <KpiCard icon={Layers} label="会话数" value={rangeSessions} delay={0.04} />
          <KpiCard
            icon={MessageSquare}
            label="助手消息"
            value={sessions.reduce((sum, session) => sum + session.messages, 0)}
            delay={0.08}
          />
          <KpiCard
            icon={Activity}
            label="缓存命中率"
            value={cacheHitRate}
            decimals={1}
            sub="%"
            delay={0.12}
          />
        </div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 340, damping: 30, delay: 0.08 }}
          className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--gt-elev-card)]"
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[12px] font-semibold text-[var(--text)]">每日 Token 消耗</h3>
            <div className="flex items-center gap-3 text-[10px] text-[var(--muted-foreground)]">
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: CHART_COLORS.input }} aria-hidden />
                输入
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: CHART_COLORS.output }} aria-hidden />
                输出
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: CHART_COLORS.cache }} aria-hidden />
                缓存
              </span>
            </div>
          </div>
          <div className="h-[220px]">
            {dailyChart.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[var(--muted-foreground)]">
                该范围内暂无数据
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyChart} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="usage-input" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_COLORS.input} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={CHART_COLORS.input} stopOpacity={0.04} />
                  </linearGradient>
                  <linearGradient id="usage-output" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_COLORS.output} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={CHART_COLORS.output} stopOpacity={0.03} />
                  </linearGradient>
                  <linearGradient id="usage-cache" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_COLORS.cache} stopOpacity={0.18} />
                    <stop offset="100%" stopColor={CHART_COLORS.cache} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  tickFormatter={(value: number) => formatTokens(value)}
                />
                <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--line)" }} />
                <Area
                  type="monotone"
                  dataKey="cacheRead"
                  stackId="1"
                  stroke={CHART_COLORS.cache}
                  strokeWidth={1.5}
                  fill="url(#usage-cache)"
                />
                <Area
                  type="monotone"
                  dataKey="input"
                  stackId="1"
                  stroke={CHART_COLORS.input}
                  strokeWidth={1.5}
                  fill="url(#usage-input)"
                />
                <Area
                  type="monotone"
                  dataKey="output"
                  stackId="1"
                  stroke={CHART_COLORS.output}
                  strokeWidth={1.5}
                  fill="url(#usage-output)"
                />
                  </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </motion.section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 340, damping: 30, delay: 0.12 }}
            className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--gt-elev-card)]"
          >
            <h3 className="mb-3 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
              <Server className="h-3.5 w-3.5 text-[var(--muted-foreground)]" strokeWidth={1.8} aria-hidden />
              模型分布
            </h3>
            {models.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-[var(--muted-foreground)]">该范围内暂无数据</div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {models.slice(0, 6).map((model, index) => {
                  const percent = (model.total / Math.max(1, rangeTotals?.total ?? model.total)) * 100;
                  return (
                    <div key={`${model.provider}/${model.model}`} className="group">
                      <div className="mb-1 flex items-baseline gap-2">
                        <span className="truncate text-[12px] font-medium text-[var(--text)]">
                          {model.model}
                        </span>
                        <span className="truncate text-[10px] text-[var(--muted-foreground)]">
                          {model.provider}
                        </span>
                        <span className="ml-auto text-[11px] font-medium tabular-nums text-[var(--text)]">
                          {formatTokens(model.total)}
                        </span>
                        <span className="w-9 text-right text-[10px] tabular-nums text-[var(--muted-foreground)]">
                          {percent.toFixed(0)}%
                        </span>
                      </div>
                      <div className="h-[5px] overflow-hidden rounded-full bg-[var(--line)]/60">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.max(2, (model.total / maxModelTotal) * 100)}%` }}
                          transition={{ type: "spring", stiffness: 120, damping: 26, delay: 0.05 + index * 0.05 }}
                          className="h-full rounded-full"
                          style={{
                            background: index === 0 ? CHART_COLORS.input : CHART_COLORS.output,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 340, damping: 30, delay: 0.16 }}
            className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--gt-elev-card)]"
          >
            <h3 className="mb-3 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
              <Database className="h-3.5 w-3.5 text-[var(--muted-foreground)]" strokeWidth={1.8} aria-hidden />
              仓库分布
            </h3>
            {repos.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-[var(--muted-foreground)]">该范围内暂无数据</div>
            ) : (
              <div className="flex flex-col gap-2">
                {repos.slice(0, 6).map((repo) => {
                  const percent = (repo.total / Math.max(1, rangeTotals?.total ?? repo.total)) * 100;
                  return (
                    <div
                      key={repo.name}
                      className="flex items-center gap-3 rounded-[8px] px-2 py-1.5 transition-colors hover:bg-[var(--stats-accent)]/8"
                    >
                      <span className="truncate text-[12px] font-medium text-[var(--text)]">{repo.name}</span>
                      <span className="ml-auto text-[11px] tabular-nums text-[var(--muted-foreground)]">
                        {repo.sessions} 会话
                      </span>
                      <span className="w-20 text-right text-[11px] font-medium tabular-nums text-[var(--text)]">
                        {formatTokens(repo.total)}
                      </span>
                      <span className="w-9 text-right text-[10px] tabular-nums text-[var(--muted-foreground)]">
                        {percent.toFixed(0)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>
        </div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 340, damping: 30, delay: 0.2 }}
          className="rounded-[12px] border border-[var(--line)] bg-[var(--card)] shadow-[var(--gt-elev-card)]"
        >
          <div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-3">
            <TrendingUp className="h-3.5 w-3.5 text-[var(--muted-foreground)]" strokeWidth={1.8} aria-hidden />
            <h3 className="text-[12px] font-semibold text-[var(--text)]">最近会话</h3>
            <span className="text-[11px] text-[var(--muted-foreground)]">{rangeSessions} 个</span>
            <span className="ml-auto text-[11px] text-[var(--muted-foreground)]">
              活跃 {activeDaysInRange} 天
            </span>
          </div>
          <div ref={sessionListRef} className="stats-scroll gt-subtle-scrollbar max-h-[320px] overflow-y-auto">
            {sessions.length === 0 ? (
              <div className="py-10 text-center text-[12px] text-[var(--muted-foreground)]">该范围内暂无会话</div>
            ) : (
              sessions.slice(0, 50).map((session: UsageSessionStats) => (
                <div
                  key={session.sessionId}
                  className="flex items-center gap-3 border-b border-[var(--line)]/50 px-4 py-2 last:border-b-0 transition-colors hover:bg-[var(--stats-accent)]/6"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium text-[var(--text)]">
                      {session.title || "未命名会话"}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--muted-foreground)]">
                      <span className="truncate">{session.repoName}</span>
                      <span aria-hidden>·</span>
                      <span className="truncate">{session.model}</span>
                      {session.sessionKind === "subagent" ? (
                        <span className="rounded bg-[var(--stats-accent)]/12 px-1 py-px text-[9px] text-[var(--text)]">
                          子 agent
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-medium tabular-nums text-[var(--text)]">
                      {formatTokens(session.total)}
                    </div>
                    <div className="text-[10px] text-[var(--muted-foreground)]">
                      {relativeTime(session.updatedAtMs)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </motion.section>
      </div>
    </div>
  );
}

/**
 * 惯性滚动：用 lenis（成熟平滑滚动库，WheelEvent 处理 + rAF lerp）驱动统计页
 * 主容器与会话列表。触控板/滚轮统一获得一致的惯性手感，比手写 rAF 更稳。
 * 仅实例化在统计页容器上，不污染 window 全局滚动。
 */
function attachScrollInertia(element: HTMLElement): () => void {
  const lenis = new Lenis({
    wrapper: element,
    // wrapper==content 时 Lenis 只读写 element.scrollTop（原生滚动位），
    // 不做 transform，主容器 grid 布局不受影响。
    content: element,
    eventsTarget: element,
    smoothWheel: true,
    syncTouch: false,
    // lerp 而非 duration：连续快速 wheel 是改目标而非重启动画，快滑才能一泻到底。
    lerp: 0.09,
    wheelMultiplier: 1.35,
    touchMultiplier: 1.4,
    orientation: "vertical",
    gestureOrientation: "vertical",
    // 会话列表作为内层嵌套滚动容器，悬停其上时外层实例让位（与 AgentMessageStream 一致）。
    allowNestedScroll: true,
    overscroll: false,
    autoRaf: true,
  });
  return () => lenis.destroy();
}
