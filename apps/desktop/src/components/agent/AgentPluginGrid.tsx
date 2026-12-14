/**
 * 统一插件卡片网格（搜索结果/技能列表用）：分页渲染，避免一次挂载几百张卡片。
 * 图标加载统一走并发受限的共享队列（prefetchPluginIcons 预热 + 卡片懒加载共用），
 * 默认视图的精选分类浏览见 PluginMarketplaceBrowser。
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRightLeft,
  Banknote,
  ChevronLeft,
  ChevronRight,
  Code,
  Database,
  FlaskConical,
  GraduationCap,
  LayoutGrid,
  Loader2,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Package,
  Palette,
  Plus,
  Rocket,
  Shield,
  Sigma,
  Sparkles,
  Trash2,
  X,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  pluginIconFallbackLabel,
  resolvePluginIcon,
  type PluginCatalogEntry,
  type PluginMarketplaceGroup,
} from "../../lib/agentPluginData";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Dialog, DialogClose, DialogContent } from "../ui/dialog";
import { Switch } from "../ui/switch";
import { cn } from "../../lib/utils";

export type AgentPluginGridProps = {
  repoPath: string;
  groups: PluginMarketplaceGroup[];
  loading: boolean;
  error: string;
  searchQuery: string;
  busyKeys: Set<string>;
  onRefresh: () => void;
  onSetEnabled: (pluginId: string, enabled: boolean) => void;
  onRemove: (pluginId: string) => void;
  /** 未安装市场插件的一键安装回调（未传则不显示安装按钮）。 */
  onInstall?: (pluginId: string) => void;
  /** MCP 服务与 skills 的统一卡片（由父组件拼装，参与搜索过滤）。 */
  extraCards?: UnifiedPluginCard[];
  /** 空态文案（默认插件；技能面板传技能文案）。 */
  emptyTitle?: string;
  emptyDescription?: string;
};

/** 与插件卡片同形态的额外行（MCP 服务 / 已安装 skills）。 */
export type UnifiedPluginCard = {
  key: string;
  /** 当前操作进行中（禁用开关）。 */
  busy?: boolean;
  /** 类别提示（仅日志/调试用，不参与分组渲染）。 */
  groupId?: string;
  title: string;
  description: string;
  iconDataUrl?: string;
  iconLabel?: string;
  iconAccent?: string;
  enabled: boolean;
  switchLabel: string;
  onToggle: (next: boolean) => void;
  menuItems?: Array<{ label: string; onSelect: () => void; danger?: boolean }>;
  onOpen?: () => void;
};

/**
 * 稳定卡片 key：安装前后 id 会从 `name@marketplace` 归一为 giteam 裸名，
 * 同名唯一时直接用裸名做 key，保证安装瞬间卡片原地更新（不重挂载/闪跳）。
 */
function useStableCardKey(groups: PluginMarketplaceGroup[]) {
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of groups.flatMap((group) => group.plugins)) {
      counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
    }
    return (entry: PluginCatalogEntry) =>
      counts.get(entry.name) === 1 ? entry.name : `${entry.kind}:${entry.id}`;
  }, [groups]);
}

/** 图标 data URL 缓存（跨组件实例共享，进程生命周期内有效），容量上限防止内存膨胀。 */
const iconCache = new Map<string, string>();
const ICON_CACHE_LIMIT = 300;

/** 卸载插件后清掉其全部图标缓存（左侧/详情/网格共用同一份数据）。 */
export function clearPluginIconCache(prefix: string) {
  for (const key of [...iconCache.keys()]) {
    if (key === prefix || key.startsWith(`${prefix}`) || key.includes(`:${prefix}`) || key.includes(`:${prefix}@`)) {
      iconCache.delete(key);
    }
  }
}

/** 图标并发上限：一次最多 3 个后端调用，避免几十个图标请求同时打满主线程/IPC。 */
const ICON_CONCURRENCY = 3;
let iconActiveCount = 0;
const iconWaiters: Array<() => void> = [];
const iconInflight = new Map<string, Promise<string>>();

function cacheIcon(key: string, url: string) {
  if (iconCache.has(key)) iconCache.delete(key);
  iconCache.set(key, url);
  if (iconCache.size > ICON_CACHE_LIMIT) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
}

async function runIconLimited(key: string, load: () => Promise<string>): Promise<string> {
  if (iconActiveCount >= ICON_CONCURRENCY) {
    await new Promise<void>((resolve) => iconWaiters.push(resolve));
  }
  iconActiveCount += 1;
  try {
    const url = await load();
    cacheIcon(key, url);
    return url;
  } finally {
    iconActiveCount -= 1;
    iconWaiters.shift()?.();
  }
}

/**
 * 统一图标加载入口：缓存命中直接返回；未命中进入并发受限队列，
 * 相同 key 的并发调用共享同一请求。
 */
export function loadPluginIcon(cacheKey: string, load: () => Promise<string>): Promise<string> {
  const cached = iconCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);
  const pending = iconInflight.get(cacheKey);
  if (pending) return pending;
  const promise = runIconLimited(cacheKey, load);
  iconInflight.set(cacheKey, promise);
  void promise.catch(() => {}).finally(() => {
    if (iconInflight.get(cacheKey) === promise) iconInflight.delete(cacheKey);
  });
  return promise;
}

export type PluginIconSource = {
  key: string;
  path?: string | null;
  sourceRepo?: string | null;
};

/** 按列表顺序预热一批图标（默认视图挂载/分类切换时调用），卡片渲染时直接命中缓存。 */
export function prefetchPluginIcons(items: PluginIconSource[]) {
  for (const item of items) {
    // 缓存键用插件 id（确定性），避免不同 sourceRepo 的插件因 iconPath 相同串图。
    const cacheKey = item.key;
    if (iconCache.has(cacheKey)) continue;
    if (!item.path && !item.sourceRepo) continue;
    const load = () =>
      resolvePluginIcon(item.path, item.sourceRepo);
    void loadPluginIcon(cacheKey, load).catch(() => {});
  }
}

/** 搜索/翻页列表的分页大小。 */
const PLUGIN_PAGE_SIZE = 24;

function PluginIcon({
  path,
  sourceRepo,
  entryId,
  label,
  accent,
}: {
  path?: string | null;
  sourceRepo?: string | null;
  entryId: string;
  label: string;
  accent?: string;
}) {
  // 缓存键用插件 id（确定性），避免 iconPath 缺失时不同插件共享 key 串图。
  const cacheKey = entryId;
  const [dataUrl, setDataUrl] = useState<string | null>(() => (cacheKey ? iconCache.get(cacheKey) ?? null : null));

  useEffect(() => {
    if (!cacheKey) {
      setDataUrl(null);
      return;
    }
    const cached = iconCache.get(cacheKey);
    if (cached) {
      setDataUrl(cached);
      return;
    }
    if (!path && !sourceRepo) {
      setDataUrl(null);
      return;
    }
    let cancelled = false;
    loadPluginIcon(cacheKey, () => resolvePluginIcon(path, sourceRepo))
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, path, sourceRepo]);

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt=""
        aria-hidden
        className="size-10 shrink-0 rounded-[10px] bg-background object-cover ring-1 ring-black/5 dark:ring-white/10"
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[13px] font-semibold",
        accent ?? "text-muted-foreground"
      )}
    >
      {label.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function AgentPluginGrid(props: AgentPluginGridProps) {
  const q = props.searchQuery.trim().toLowerCase();
  const emptyTitle = props.emptyTitle ?? "插件";
  const emptyDescription = props.emptyDescription ?? "从 Git 安装，或连接 MCP 服务。";

  // 所有来源 + MCP/skills 卡片合并为一个平铺列表，仅按显示名排序，不再按来源分组。
  const filteredEntries = useMemo(() => {
    const match = (hay: string) => !q || hay.toLowerCase().includes(q);
    const sorted = props.groups
      .flatMap((group) => group.plugins)
      .filter((p) =>
        match([p.displayName, p.name, p.description, p.version ?? "", p.installPath].join(" "))
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-Hans-CN"));
    return sorted;
  }, [props.groups, q]);

  const keyOf = useStableCardKey(props.groups);
  // 渐进分页：先渲染一页，剩余通过“查看更多”逐步展开，避免一次渲染几百张卡片。
  const [visibleCount, setVisibleCount] = useState(PLUGIN_PAGE_SIZE);
  useEffect(() => {
    setVisibleCount(PLUGIN_PAGE_SIZE);
  }, [q]);
  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );
  const remainingCount = filteredEntries.length - visibleEntries.length;

  const filteredExtraCards = useMemo(
    () =>
      (props.extraCards ?? []).filter((card) =>
        matchCard(card, q)
      ),
    [props.extraCards, q]
  );

  if (props.error) {
    return (
      <Empty className="min-h-24 flex-none border border-dashed border-destructive/40 bg-destructive/10 p-3">
        <EmptyHeader>
          <EmptyTitle className="text-sm">插件扫描失败</EmptyTitle>
          <EmptyDescription>{props.error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (props.loading && props.groups.length === 0) {
    return (
      <div className="flex min-h-24 items-center justify-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在扫描插件…
      </div>
    );
  }

  if (filteredEntries.length === 0 && filteredExtraCards.length === 0) {
    return (
      <Empty className="min-h-24">
        <EmptyHeader>
          <EmptyTitle className="text-sm">{q ? `无匹配${emptyTitle}` : `暂无${emptyTitle}`}</EmptyTitle>
          <EmptyDescription>{q ? "试试其他关键词。" : emptyDescription}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {visibleEntries.map((entry) => (
        <PluginCard
          key={keyOf(entry)}
          entry={entry}
          repoPath={props.repoPath}
          busy={props.busyKeys.has(`plugin:${entry.id}`)}
          onSetEnabled={props.onSetEnabled}
          onRemove={props.onRemove}
          onInstall={props.onInstall}
        />
      ))}
      {filteredExtraCards.map((card) => (
        <ExtraCard key={card.key} card={card} />
      ))}
      {remainingCount > 0 ? (
        <div className="col-span-full flex justify-center py-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 rounded-full px-3 text-[12px] font-normal text-muted-foreground hover:text-foreground"
            onClick={() => setVisibleCount((count) => count + PLUGIN_PAGE_SIZE)}
          >
            查看更多插件
            <span className="text-muted-foreground/70">剩余 {remainingCount} 个</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function matchCard(card: UnifiedPluginCard, q: string) {
  return !q || `${card.title} ${card.description}`.toLowerCase().includes(q);
}

/** 归一化分类名：兼容 claude 官方（小写-kebab）与 OpenAI 库（Title Case 空格）两套命名。 */
function normalizeCategory(raw?: string | null): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  const lowered = value.toLowerCase();
  if (CATEGORY_ALIASES[lowered]) return CATEGORY_ALIASES[lowered];
  return lowered.replace(/\s+/g, "-");
}

/** 通用分类定义：图标 + 中文名。核心分类展示在精选区，其余归入"更多"。 */
type CategoryDef = { key: string; label: string; icon: LucideIcon };

const CATEGORY_ALIASES: Record<string, string> = {
  "developer-tools": "development",
  "education-research": "learning",
  "data-analytics": "database",
  "business-operations": "productivity",
  "scientific-research": "learning",
};

const CORE_CATEGORIES: CategoryDef[] = [
  { key: "development", label: "开发工具", icon: Code },
  { key: "productivity", label: "效率", icon: Zap },
  { key: "database", label: "数据", icon: Database },
  { key: "monitoring", label: "监控", icon: Activity },
  { key: "security", label: "安全", icon: Shield },
  { key: "design", label: "设计", icon: Palette },
  { key: "deployment", label: "部署", icon: Rocket },
  { key: "communication", label: "通信", icon: MessageSquare },
];

const EXTRA_CATEGORIES: CategoryDef[] = [
  { key: "automation", label: "自动化", icon: Workflow },
  { key: "creativity", label: "创意", icon: Sparkles },
  { key: "learning", label: "学习", icon: GraduationCap },
  { key: "finance", label: "金融", icon: Banknote },
  { key: "location", label: "位置", icon: MapPin },
  { key: "testing", label: "测试", icon: FlaskConical },
  { key: "math", label: "数学", icon: Sigma },
  { key: "migration", label: "迁移", icon: ArrowRightLeft },
];

const ALL_CATEGORIES: CategoryDef[] = [...CORE_CATEGORIES, ...EXTRA_CATEGORIES];

/** 精选分类渲染数量上限（超出的核心分类也会进入"更多"）。 */
const FEATURED_CATEGORY_LIMIT = 8;
/** 每个精选分类卡片数量上限：一屏即可概览。 */
const CATEGORY_CARD_LIMIT = 6;

/**
 * 默认视图：按分类精选浏览（Codex 的成熟形态）——
 * 已安装条目优先、每类取前 N 个、每类可展开；其余内容通过搜索发现。
 */
export function PluginMarketplaceBrowser({
  repoPath,
  groups,
  loading,
  error,
  busyKeys,
  onSetEnabled,
  onRemove,
  onInstall,
  onOpenEntry,
}: Pick<
  AgentPluginGridProps,
  "repoPath" | "groups" | "loading" | "error" | "busyKeys" | "onSetEnabled" | "onRemove" | "onInstall"
> & { onOpenEntry?: (pluginId: string) => void }) {
  const reduceMotion = useReducedMotion();
  // 排序：纯字母稳定序；安装状态只影响卡片视觉（开关/按钮），不改变位置。
  const sortedEntries = useMemo(
    () =>
      [...groups.flatMap((group) => group.plugins)].sort((a, b) =>
        a.displayName.localeCompare(b.displayName, "zh-Hans-CN")
      ),
    [groups]
  );
  const keyOf = useStableCardKey(groups);
  // 每个分类桶一次算好：featured 按出现顺序取核心分类，其余全部归入 more。
  const { featured, more, moreCount } = useMemo(() => {
    const buckets = new Map<string, PluginCatalogEntry[]>();
    for (const entry of sortedEntries) {
      const category = normalizeCategory(entry.category);
      if (!category) continue;
      const list = buckets.get(category);
      if (list) list.push(entry);
      else buckets.set(category, [entry]);
    }
    const defs: Array<{ def: CategoryDef; entries: PluginCatalogEntry[] }> = [];
    const leftovers: PluginCatalogEntry[] = [];
    const usedDefs = new Set<string>();
    for (const def of ALL_CATEGORIES) {
      const entries = buckets.get(def.key);
      if (entries && entries.length > 0) {
        defs.push({ def, entries: entries.slice(0, CATEGORY_CARD_LIMIT) });
        usedDefs.add(def.key);
      }
    }
    for (const [key, entries] of buckets) {
      if (!usedDefs.has(key)) leftovers.push(...entries);
    }
    const featured = defs.slice(0, FEATURED_CATEGORY_LIMIT);
    const rest = defs.slice(FEATURED_CATEGORY_LIMIT);
    return {
      featured,
      // "更多分类"对话框的分组内容：保留全量条目（面板内按需展示，不预截断）。
      // 空桶不进 more，保证入口只在确有内容时出现。
      more: [
        ...rest,
        ...(leftovers.length > 0 ? [{ def: UNCATEGORIZED_DEF, entries: leftovers }] : []),
      ],
      // 入口卡计数：rest 分类 + 未分类的实际条目总数。
      moreCount: rest.reduce((n, item) => n + item.entries.length, 0) + leftovers.length,
    };
  }, [sortedEntries]);

  const [moreOpen, setMoreOpen] = useState(false);
  // "更多分类"对话框当前选中的分组 key，默认"全部"；分组列表变化时回落。
  const [activeMoreKey, setActiveMoreKey] = useState<string>(MORE_ALL_KEY);
  const allMoreEntries = useMemo(() => more.flatMap((section) => section.entries), [more]);
  const activeMore =
    activeMoreKey === MORE_ALL_KEY
      ? null
      : more.find((section) => section.def.key === activeMoreKey) ?? more[0] ?? null;
  const activeEntries = activeMoreKey === MORE_ALL_KEY ? allMoreEntries : activeMore?.entries ?? [];

  // 预热当前视图图标：默认视图各分类卡片 + 对话框内当前分组的卡片。
  useEffect(() => {
    prefetchPluginIcons(featured.flatMap((section) => section.entries.map((entry) => ({ key: entry.id, path: entry.iconPath, sourceRepo: entry.sourceRepo }))));
  }, [featured]);
  useEffect(() => {
    if (!moreOpen) return;
    prefetchPluginIcons(
      activeEntries.map((entry) => ({ key: entry.id, path: entry.iconPath, sourceRepo: entry.sourceRepo }))
    );
  }, [moreOpen, activeEntries]);

  if (error) {
    return (
      <Empty className="min-h-24 flex-none border border-dashed border-destructive/40 bg-destructive/10 p-3">
        <EmptyHeader>
          <EmptyTitle className="text-sm">插件扫描失败</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (loading && groups.length === 0) {
    return (
      <div className="flex min-h-24 items-center justify-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在扫描插件…
      </div>
    );
  }

  if (sortedEntries.length === 0) {
    return (
      <Empty className="min-h-24">
        <EmptyHeader>
          <EmptyTitle className="text-sm">暂无插件</EmptyTitle>
          <EmptyDescription>从 Git 安装，或连接 MCP 服务。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-7">
      {/* 分类 key 集合不变时按原样渲染；进入/退出详情时整棵树保持挂载，
          避免点击插件详情返回时整页重载闪跳。 */}
      <AnimatePresence initial={false}>
        <motion.div
          key={featured.map((section) => section.def.key).join("|")}
          initial={reduceMotion ? false : { opacity: 0.92 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0.92 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className="flex flex-col gap-7"
        >
          {featured.map((section, index) => (
            <CategorySection
              key={section.def.key}
              def={section.def}
              entries={section.entries}
              keyOf={keyOf}
              headerExtra={
                index === 0 && moreCount > 0 ? (
                  // "更多分类"入口：与首个分类标题同行右对齐，第一屏可见不占整行。
                  <button
                    type="button"
                    onClick={() => setMoreOpen(true)}
                    className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    aria-label={`更多分类，共 ${moreCount} 个插件`}
                  >
                    <LayoutGrid className="size-3.5" aria-hidden />
                    更多分类
                    <span className="tabular-nums">{moreCount}</span>
                    <ChevronRight className="size-3" aria-hidden />
                  </button>
                ) : undefined
              }
              repoPath={repoPath}
              busyKeys={busyKeys}
              onSetEnabled={onSetEnabled}
              onRemove={onRemove}
              onInstall={onInstall}
              onOpenEntry={onOpenEntry}
            />
          ))}
        </motion.div>
      </AnimatePresence>
      {/* "更多分类"对话框：左栏分组导航（含"全部"），右侧卡片网格。 */}
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent className="flex h-[min(640px,80vh)] w-[960px] max-w-[92vw] gap-0 overflow-hidden p-0">
          {/* 无竖线分区：仅靠左栏底色区分，浅色主题下更柔和。 */}
          <nav className="w-44 shrink-0 space-y-0.5 overflow-y-auto bg-muted/30 p-2">
            <button
              type="button"
              onClick={() => setActiveMoreKey(MORE_ALL_KEY)}
              className={cn(
                "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors",
                activeMoreKey === MORE_ALL_KEY
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              )}
              aria-current={activeMoreKey === MORE_ALL_KEY ? "true" : undefined}
            >
              <LayoutGrid className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-left">全部</span>
              <span className="text-[11px] tabular-nums text-muted-foreground/70">{moreCount}</span>
            </button>
            {more.map((section) => {
              const active = activeMore?.def.key === section.def.key;
              const NavIcon = section.def.icon;
              return (
                <button
                  key={section.def.key}
                  type="button"
                  onClick={() => setActiveMoreKey(section.def.key)}
                  className={cn(
                    "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors",
                    active
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                  )}
                  aria-current={active ? "true" : undefined}
                >
                  <NavIcon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-left">{section.def.label}</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground/70">{section.entries.length}</span>
                </button>
              );
            })}
          </nav>
          <div className="relative flex min-w-0 flex-1 flex-col">
            <DialogClose className="absolute right-4 top-3.5 z-10 rounded-sm p-1 text-muted-foreground opacity-70 transition-opacity hover:opacity-100">
              <X className="size-4" aria-hidden />
              <span className="sr-only">关闭</span>
            </DialogClose>
            {/* 分组切换：旧内容淡出 → 新内容淡入（串行），纯 opacity、无位移；reduceMotion 直接呈现。 */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeMoreKey}
                initial={reduceMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, transition: { duration: 0.1, ease: "easeIn" } }}
                transition={{ duration: 0.26, ease: "easeOut" }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex items-baseline gap-2 px-5 pb-1 pt-4">
                  <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">
                    {activeMoreKey === MORE_ALL_KEY ? "全部" : activeMore?.def.label}
                  </h3>
                  <span className="text-[12px] text-muted-foreground/70">{activeEntries.length} 个插件</span>
                </div>
                <div className="grid grid-cols-2 content-start gap-2.5 overflow-y-auto px-5 pb-5 pt-2">
                  {activeEntries.map((entry) => (
                    <PluginCard
                      key={keyOf(entry)}
                      entry={entry}
                      repoPath={repoPath}
                      busy={busyKeys.has(`plugin:${entry.id}`)}
                      onSetEnabled={onSetEnabled}
                      onRemove={onRemove}
                      onInstall={onInstall}
                      onOpen={entry.installed && onOpenEntry ? () => onOpenEntry(entry.id) : undefined}
                    />
                  ))}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CategorySection({
  def,
  entries,
  keyOf,
  repoPath,
  busyKeys,
  onSetEnabled,
  onRemove,
  onInstall,
  onOpenEntry,
  headerExtra,
}: {
  def: CategoryDef;
  entries: PluginCatalogEntry[];
  keyOf: (entry: PluginCatalogEntry) => string;
  repoPath: string;
  busyKeys: Set<string>;
  onSetEnabled: (pluginId: string, enabled: boolean) => void;
  onRemove: (pluginId: string) => void;
  onInstall?: (pluginId: string) => void;
  onOpenEntry?: (pluginId: string) => void;
  /** 标题行右侧插槽（如"更多分类"入口）。 */
  headerExtra?: ReactNode;
}) {
  const Icon = def.icon;
  return (
    <section>
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">{def.label}</h3>
          <span className="text-[12px] text-muted-foreground/70">{entries.length}</span>
        </div>
        {headerExtra}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {entries.map((entry) => (
          <PluginCard
            key={keyOf(entry)}
            entry={entry}
            repoPath={repoPath}
            busy={busyKeys.has(`plugin:${entry.id}`)}
            onSetEnabled={onSetEnabled}
            onRemove={onRemove}
            onInstall={onInstall}
            onOpen={entry.installed && onOpenEntry ? () => onOpenEntry(entry.id) : undefined}
          />
        ))}
      </div>
    </section>
  );
}

const UNCATEGORIZED_DEF: CategoryDef = { key: "uncategorized", label: "其他插件", icon: Package };
/** "更多分类"对话框中"全部"虚拟分组的 key。 */
const MORE_ALL_KEY = "__all__";

/** 搜索结果分页视图：与技能/MCP 卡片同形态，翻页式加载。 */
export function PluginSearchResults({
  repoPath,
  groups,
  searchQuery,
  loading,
  error,
  busyKeys,
  onSetEnabled,
  onRemove,
  onInstall,
  extraCards,
  emptyTitle = "插件",
  emptyDescription = "从 Git 安装，或连接 MCP 服务。",
}: Pick<
  AgentPluginGridProps,
  | "repoPath"
  | "groups"
  | "searchQuery"
  | "loading"
  | "error"
  | "busyKeys"
  | "onSetEnabled"
  | "onRemove"
  | "onInstall"
  | "extraCards"
  | "emptyTitle"
  | "emptyDescription"
>) {
  const q = searchQuery.trim().toLowerCase();
  const emptyTitleFinal = emptyTitle;
  const emptyDescriptionFinal = emptyDescription;

  const filteredEntries = useMemo(() => {
    const match = (hay: string) => !q || hay.includes(q);
    const sorted = groups
      .flatMap((group) => group.plugins)
      .filter((p) => match([p.displayName, p.name, p.description, p.version ?? "", p.installPath].join(" ").toLowerCase()))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-Hans-CN"));
    return sorted;
  }, [groups, q]);

  const keyOf = useStableCardKey(groups);
  const filteredExtraCards = useMemo(() => (extraCards ?? []).filter((card) => matchCard(card, q)), [extraCards, q]);
  const totalCount = filteredEntries.length + filteredExtraCards.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PLUGIN_PAGE_SIZE));
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [q]);

  const pageEntries = useMemo(
    () => filteredEntries.slice((page - 1) * PLUGIN_PAGE_SIZE, page * PLUGIN_PAGE_SIZE),
    [filteredEntries, page]
  );
  const extraStart = (page - 1) * PLUGIN_PAGE_SIZE - filteredEntries.length;
  const pageExtraCards =
    extraStart + PLUGIN_PAGE_SIZE > 0
      ? filteredExtraCards.slice(Math.max(0, extraStart), Math.max(0, extraStart + PLUGIN_PAGE_SIZE))
      : [];

  // 翻页后预热新页图标（图标组件自身也有缓存兜底）。
  useEffect(() => {
    prefetchPluginIcons(pageEntries.map((entry) => ({ key: entry.id, path: entry.iconPath, sourceRepo: entry.sourceRepo })));
  }, [pageEntries]);

  if (error) {
    return (
      <Empty className="min-h-24 flex-none border border-dashed border-destructive/40 bg-destructive/10 p-3">
        <EmptyHeader>
          <EmptyTitle className="text-sm">插件扫描失败</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (loading && groups.length === 0) {
    return (
      <div className="flex min-h-24 items-center justify-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        正在扫描插件…
      </div>
    );
  }

  if (totalCount === 0) {
    return (
      <Empty className="min-h-24">
        <EmptyHeader>
          <EmptyTitle className="text-sm">{q ? `无匹配${emptyTitleFinal}` : `暂无${emptyTitleFinal}`}</EmptyTitle>
          <EmptyDescription>{q ? "试试其他关键词。" : emptyDescriptionFinal}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2.5 sm:grid-cols-2">
        {pageEntries.map((entry) => (
          <PluginCard
            key={keyOf(entry)}
            entry={entry}
            repoPath={repoPath}
            busy={busyKeys.has(`plugin:${entry.id}`)}
            onSetEnabled={onSetEnabled}
            onRemove={onRemove}
            onInstall={onInstall}
          />
        ))}
        {pageExtraCards.map((card) => (
          <ExtraCard key={card.key} card={card} />
        ))}
      </div>
      {totalPages > 1 ? (
        <div className="flex items-center justify-center gap-1.5 pt-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-7 rounded-full"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            aria-label="上一页"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          {Array.from({ length: totalPages }, (_, index) => index + 1).map((number) => (
            <Button
              key={number}
              type="button"
              variant={number === page ? "secondary" : "ghost"}
              size="icon"
              className={cn(
                "size-7 rounded-full text-[12px] font-normal",
                number !== page && "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => setPage(number)}
              aria-label={`第 ${number} 页`}
              aria-current={number === page ? "page" : undefined}
            >
              {number}
            </Button>
          ))}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-7 rounded-full"
            disabled={page >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            aria-label="下一页"
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      ) : null}
    </div>
  );
}


function PluginCard({
  entry,
  busy,
  onSetEnabled,
  onRemove,
  onInstall,
  onOpen,
}: {
  entry: PluginCatalogEntry;
  repoPath: string;
  busy: boolean;
  onSetEnabled: (pluginId: string, enabled: boolean) => void;
  onRemove: (pluginId: string) => void;
  onInstall?: (pluginId: string) => void;
  /** 已安装插件点击主体打开详情/管理（开关/菜单/安装按钮内部 stopPropagation）。 */
  onOpen?: () => void;
}) {
  // 三种来源（giteam/codex/claude 缓存）都支持卸载：后端 remove 按落盘位置分发。
  const removable = entry.installed;
  const installable = !entry.installed && Boolean(onInstall);
  const meta = [entry.version, entry.category].filter(Boolean).join(" · ");
  const subtitle = entry.description || meta || entry.installPath;
  return (
    <div
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (onOpen && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onOpen();
        }
      }}
      data-plugin-card-id={entry.id}
      className={cn(
        "group flex items-start gap-3 rounded-2xl border border-black/[0.08] bg-card p-3.5 shadow-[var(--gt-elev-card)] transition-colors hover:border-border dark:border-border/80 dark:shadow-none",
        onOpen && "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      )}
      title={`${entry.displayName}\n${entry.installPath}`}
    >
      <PluginIcon
        path={entry.iconPath}
        sourceRepo={entry.sourceRepo}
        entryId={entry.id}
        label={pluginIconFallbackLabel(entry.displayName || entry.name)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <strong className="truncate text-sm font-semibold text-foreground">{entry.displayName}</strong>
          {meta ? <span className="shrink-0 text-[11px] text-muted-foreground">{meta}</span> : null}
        </div>
        <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground" title={subtitle}>
          {subtitle}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground/80">
          {entry.skillsCount > 0 ? <span>{entry.skillsCount} 个技能</span> : null}
          {entry.hasMcpServers ? <span>MCP</span> : null}
          {entry.hasLspServers ? <span>LSP</span> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {removable ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                disabled={busy}
                onClick={(event) => event.stopPropagation()}
                aria-label={`${entry.displayName} 更多操作`}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[8.75rem] rounded-lg p-1">
              <DropdownMenuItem
                className="gap-2 rounded-md px-2 py-1.5 text-[13px] text-destructive focus:text-destructive data-[highlighted]:text-destructive [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:stroke-[1.5]"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(entry.id);
                }}
              >
                <Trash2 />
                删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {installable ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1 rounded-full px-3 text-[12px] font-normal"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onInstall?.(entry.id);
            }}
            aria-label={`安装 ${entry.displayName}`}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            安装
          </Button>
        ) : (
          <span onClick={(event) => event.stopPropagation()}>
            <Switch
              checked={entry.enabled}
              disabled={busy}
              onCheckedChange={(checked) => onSetEnabled(entry.id, checked)}
              aria-label={entry.enabled ? `停用 ${entry.displayName}` : `启用 ${entry.displayName}`}
            />
          </span>
        )}
      </div>
    </div>
  );
}

function ExtraCard({ card }: { card: UnifiedPluginCard }) {
  return (
    <div
      className="flex items-start gap-3 rounded-2xl border border-black/[0.08] bg-card p-3.5 shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none"
      title={`${card.title}\n${card.description}`}
    >
      {card.iconDataUrl ? (
        <img src={card.iconDataUrl} alt="" aria-hidden className="size-10 shrink-0 rounded-[10px] object-cover ring-1 ring-black/5 dark:ring-white/10" />
      ) : (
        <span
          aria-hidden
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[13px] font-semibold",
            card.iconAccent ?? "text-muted-foreground"
          )}
        >
          {(card.iconLabel ?? pluginIconFallbackLabel(card.title)).slice(0, 2).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <strong className="block truncate text-sm font-semibold text-foreground">{card.title}</strong>
        <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground" title={card.description}>
          {card.description}
        </p>
      </div>
      {card.menuItems && card.menuItems.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-foreground" aria-label={`${card.title} 更多操作`}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[8.75rem] rounded-lg p-1">
            {card.menuItems.map((item) => (
              <DropdownMenuItem
                key={item.label}
                className={cn(
                  "gap-2 rounded-md px-2 py-1.5 text-[13px] [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:stroke-[1.5]",
                  item.danger && "text-destructive focus:text-destructive data-[highlighted]:text-destructive"
                )}
                onClick={item.onSelect}
              >
                {item.danger ? <Trash2 /> : null}
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Switch
        checked={card.enabled}
        onCheckedChange={card.onToggle}
        aria-label={card.switchLabel}
      />
    </div>
  );
}
