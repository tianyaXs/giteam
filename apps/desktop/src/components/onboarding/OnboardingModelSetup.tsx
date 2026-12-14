import {
  Check,
  ChevronDown,
  ChevronLeft,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  isOpenAICompatibleProviderId,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "../../lib/agentProviderCatalog";
import { PROVIDER_PRESETS } from "../../lib/agentProviders";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { OnboardingCarousel } from "./OnboardingCarousel";
import { ProviderMark } from "./ProviderMark";

/** 首页 onboarding 精选的服务商：覆盖主流官方 API + 一个聚合入口，其余走自定义。 */
const FEATURED_PROVIDERS: {
  id: string;
  name: string;
  tagline: string;
  rows: string;
}[] = [
    { id: "openai", name: "OpenAI", tagline: "GPT · 官方直连", rows: "GPT-6.2" },
    { id: "anthropic", name: "Anthropic", tagline: "Claude · 官方直连", rows: "Opus 5.5" },
    { id: "zai", name: "智谱 GLM", tagline: "GLM · 国内友好", rows: "GLM-5.4" },
    { id: "deepseek", name: "DeepSeek", tagline: "官方 API", rows: "V4 Pro" },
    { id: "moonshotai", name: "Kimi", tagline: "月之暗面官方", rows: "K3.1" },
    { id: "openrouter", name: "OpenRouter", tagline: "一个 Key 聚合多家", rows: "360+ 模型" },
    { id: "google", name: "Google Gemini", tagline: "Gemini · 官方直连", rows: "Gemini 4" },
  ];

type Step = 0 | 1 | 2 | 3;

export type OnboardingModelSetupProps = {
  connectedProviders: string[];
  providerNames: Record<string, string>;
  modelsByProvider: Record<string, string[]>;
  modelNamesByProvider: Record<string, Record<string, string>>;
  activeModel: string;
  connectBusy: boolean;
  connectApiKey: string;
  connectBaseUrl: string;
  connectName: string;
  onConnectApiKeyChange: (
    providerId: string,
    providerName: string,
    value: string,
  ) => void;
  onConnectBaseUrlChange: (
    providerId: string,
    providerName: string,
    value: string,
  ) => void;
  onConnectNameChange: (
    providerId: string,
    providerName: string,
    value: string,
  ) => void;
  /**
   * 连接供应商；onError 用于把设置页里的全局报错翻译到当前步骤内展示。
   * 返回实际写入的 provider 实例 id（openai-compatible 重连同 baseUrl 时后端
   * 复用已有实例，可能与传入 id 不同）；null = 取消或连接失败（错误已展示）。
   * 「重连旧实例」场景 connectedProviders 快照不变，快照 diff 永远不触发，
   * 面板必须依赖这个返回值显式推进模型列表。
   */
  onConnectProvider: (
    providerId: string,
    onError: (message: string) => void,
  ) => Promise<{ providerId: string } | null>;
  onRefreshModels: (providerId: string) => Promise<unknown>;
  /** 选中的模型会成为默认模型，并触发进入认识阶段。 */
  onSelectModel: (modelRef: string) => void;
  /**
   * onboarding=首页整页流程（默认，含欢迎页）；
   * settings=设置弹窗嵌入：跳过欢迎页直接进服务商选择，文案与返回入口随场景适配。
   */
  mode?: "onboarding" | "settings";
};

/**
 * 首页模型配置：启动页 → 选服务商 → 滑出凭据卡 → 滑出模型列表。
 * 与设置页双栏面板刻意分离：这里只服务「第一次配置」这一条路径。
 * 全程 AnimatePresence + spring 过渡（带惯性），每步都是居中单焦点布局。
 */
export function OnboardingModelSetup({
  connectedProviders,
  providerNames,
  modelsByProvider,
  modelNamesByProvider,
  activeModel,
  connectBusy,
  connectApiKey,
  connectBaseUrl,
  connectName,
  onConnectApiKeyChange,
  onConnectBaseUrlChange,
  onConnectNameChange,
  onConnectProvider,
  onRefreshModels,
  onSelectModel,
  mode = "onboarding",
}: OnboardingModelSetupProps) {
  const isSettings = mode === "settings";
  const [step, setStep] = useState<Step>(isSettings ? 1 : 0);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [selected, setSelected] = useState("");
  const [activeProvider, setActiveProvider] = useState("");
  const [error, setError] = useState("");
  const [keyVisible, setKeyVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // 轮播当前项；「更多服务商」区展开状态与目录搜索词。
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  // 选中供应商那一刻的已连接快照：连接成功检测只认「新出现」的连接，防止旧实例误触跳步。
  const connectedAtSelectRef = useRef<string[]>([]);
  const refreshAttemptedRef = useRef<Set<string>>(new Set());

  const displayName = (providerId: string) =>
    providerNames[providerId] ||
    FEATURED_PROVIDERS.find((row) => row.id === providerId)?.name ||
    (isOpenAICompatibleProviderId(providerId) ? providerId : providerId);

  const featured = FEATURED_PROVIDERS.find((row) => row.id === selected);
  const activeFeatured = FEATURED_PROVIDERS.find(
    (row) => row.id === activeProvider,
  );
  const isCustom = Boolean(selected) && isOpenAICompatibleProviderId(selected);
  const activeIsCustom =
    Boolean(activeProvider) && isOpenAICompatibleProviderId(activeProvider);
  const canSubmitConnect =
    connectApiKey.trim().length > 0 &&
    (!isCustom ||
      (connectBaseUrl.trim().length > 0 && connectName.trim().length > 0));

  /** 选中项对应的实际已连接实例（openai-compatible 会落成 openai-compatible.<slug>）。 */
  const connectedCandidate = useMemo(() => {
    if (!selected) return "";
    const exact = connectedProviders.find((id) => id === selected);
    if (exact) return exact;
    if (isOpenAICompatibleProviderId(selected)) {
      return (
        connectedProviders.find((id) =>
          id.startsWith(`${OPENAI_COMPATIBLE_PROVIDER_ID}.`),
        ) || ""
      );
    }
    return "";
  }, [connectedProviders, selected]);

  // 步骤2 → 步骤3：连接成功（出现了快照之外的连接）即滑出模型列表。
  useEffect(() => {
    if (step !== 2 || !connectedCandidate) return;
    if (connectedAtSelectRef.current.includes(connectedCandidate)) return;
    setActiveProvider(connectedCandidate);
    setError("");
    setDirection("forward");
    setStep(3);
  }, [step, connectedCandidate]);

  // 步骤3 进入时列表为空则自动补拉一次（幂等：同一实例只尝试一轮）。
  useEffect(() => {
    if (step !== 3 || !activeProvider) return;
    if ((modelsByProvider[activeProvider] || []).length > 0) return;
    if (refreshAttemptedRef.current.has(activeProvider)) return;
    refreshAttemptedRef.current.add(activeProvider);
    setRefreshing(true);
    void Promise.resolve(onRefreshModels(activeProvider))
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [step, activeProvider, modelsByProvider, onRefreshModels]);

  const selectProvider = (providerId: string, connected: boolean) => {
    if (step !== 1 && providerId === selected) return;
    connectedAtSelectRef.current = [...connectedProviders];
    setSelected(providerId);
    setError("");
    setKeyVisible(false);
    setDirection("forward");
    if (connected) {
      // 已连接的服务商直接跳到模型列表（免重复填 Key）。
      setActiveProvider(providerId);
      setStep(3);
    } else {
      setActiveProvider("");
      setStep(2);
    }
  };

  const backToProviders = () => {
    setDirection("back");
    setError("");
    setStep(1);
  };

  // 连接提交：等待 App 层连接完成，用返回的实际实例 id 显式推进。不用快照 diff
  // 判定「连接成功」——重连已连接的旧实例时列表不变，diff 永远不触发，用户会
  // 卡在凭据卡这一步（拿已保存记录重存拉不到模型列表的根因）。
  const submitConnect = () => {
    if (!selected || connectBusy) return;
    setError("");
    void Promise.resolve(onConnectProvider(selected, setError))
      .then((result) => {
        const instanceId = result?.providerId?.trim() || "";
        if (!instanceId) return;
        setActiveProvider(instanceId);
        setDirection("forward");
        setStep(3);
      })
      .catch(() => undefined);
  };

  /** 轮播索引：自定义服务占一格，总长 = 精选 + 1。 */
  const carouselCount = FEATURED_PROVIDERS.length + 1;

  const clampCarouselIndex = (value: number) =>
    Math.max(0, Math.min(carouselCount - 1, value));

  const moveCarousel = (delta: number) =>
    setCarouselIndex((prev) => clampCarouselIndex(prev + delta));

  /** 触控板横向滚动 → 轮播换页（无拖拽时也保证可滑动）。 */
  function handleCarouselWheel(event: React.WheelEvent) {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    // wheel 在 React 里是 passive 监听，这里只消费信号、不阻断默认行为。
    moveCarousel(event.deltaX > 0 ? 1 : -1);
  }

  const models = activeProvider ? modelsByProvider[activeProvider] || [] : [];

  /**
   * 全量服务商目录：预设 + 服务端目录，按名称排序。
   * 精选供应商同样收录（搜索必须能覆盖轮播里出现过的厂商）；
   * 只排除虚拟的 OpenAI Completions 模板本身，自定义实例保留。
   */
  const catalogProviders = useMemo(() => {
    const ids = new Set<string>();
    for (const preset of PROVIDER_PRESETS) {
      if (preset.id) ids.add(preset.id);
    }
    for (const id of Object.keys(providerNames)) {
      if (id) ids.add(id);
    }
    ids.delete(OPENAI_COMPATIBLE_PROVIDER_ID);
    const query = catalogSearch.trim().toLowerCase();
    return Array.from(ids)
      .filter((id) => {
        if (!query) return true;
        const name = (providerNames[id] || id).toLowerCase();
        return name.includes(query) || id.toLowerCase().includes(query);
      })
      .sort(
        (a, b) =>
          (providerNames[a] || a).localeCompare(providerNames[b] || b, "zh") ||
          a.localeCompare(b),
      );
  }, [providerNames, catalogSearch]);

  // 全局统一惯性曲线：像「卡片被轻弹一下」的过冲感，而不是生硬的匀速平移。
  const spring = {
    type: "spring" as const,
    stiffness: 340,
    damping: 34,
    mass: 0.9,
  };
  const slide = {
    initial: {
      opacity: 0,
      x: direction === "forward" ? 36 : -36,
      scale: 0.984,
    },
    animate: { opacity: 1, x: 0, scale: 1 },
    exit: { opacity: 0, x: direction === "forward" ? -36 : 36, scale: 0.984 },
  };
  const pop = {
    initial: { opacity: 0, y: 14, scale: 0.97 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -10, scale: 0.98 },
  };

  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 flex-col items-center overflow-hidden px-6",
        isSettings ? "py-6" : "py-10",
      )}
    >
      {/* 柔和光斑：仅首页整页模式；弹窗内白雾会压住内容清晰度，不渲染。 */}
      {!isSettings ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div className="absolute left-1/2 top-[-18%] size-[480px] -translate-x-1/2 rounded-full bg-foreground/[0.035] blur-3xl" />
          <div className="absolute bottom-[-24%] right-[8%] size-[360px] rounded-full bg-foreground/[0.02] blur-3xl" />
        </div>
      ) : null}

      <div className="relative z-[1] flex w-full max-w-5xl flex-1 flex-col">
        <AnimatePresence mode="wait" initial={false}>
          {step === 0 ? (
            <motion.div
              key="step-welcome"
              {...pop}
              transition={spring}
              className="flex min-h-0 flex-1 flex-col items-center justify-center text-center"
            >
              <h1 className="text-3xl font-semibold leading-snug text-foreground sm:text-4xl">
                完成模型配置
              </h1>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                点击开始配置完成模型服务商连接和模型选择
              </p>
              <Button
                type="button"
                variant="contrast"
                className="mt-8 h-11 rounded-full px-8 text-sm"
                onClick={() => {
                  setDirection("forward");
                  setStep(1);
                }}
              >
                开始配置
              </Button>
            </motion.div>
          ) : null}

          {step === 1 ? (
            <motion.div
              key="step-providers"
              {...slide}
              transition={spring}
              className="flex min-h-0 flex-1 flex-col items-center justify-center"
            >
              <div className="w-full max-w-5xl text-center">
                <h1 className="text-2xl font-semibold leading-snug text-foreground sm:text-3xl">
                  选择模型服务商
                </h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  选择一个服务；连接后获取可用模型。
                </p>
                <div className="mt-8">
                  <OnboardingCarousel
                    items={[
                      ...FEATURED_PROVIDERS.map((provider) => provider.id),
                      OPENAI_COMPATIBLE_PROVIDER_ID,
                    ]}
                    itemWidth={216}
                    itemHeight={224}
                    gap={20}
                    fadeSize={48}
                    index={carouselIndex}
                    onIndexChange={setCarouselIndex}
                    footerLeft={
                      isSettings ? undefined : (
                        <button
                          type="button"
                          onClick={() => {
                            setDirection("back");
                            setStep(0);
                          }}
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <ChevronLeft className="size-3.5" />
                          返回
                        </button>
                      )
                    }
                    footerRight={
                      <button
                        type="button"
                        onClick={() => setShowCatalog((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        更多服务商
                        {catalogProviders.length > 0 ? (
                          <span className="opacity-60">{catalogProviders.length}</span>
                        ) : null}
                        <ChevronDown
                          className={cn(
                            "size-3.5 transition-transform",
                            showCatalog ? "rotate-180" : "",
                          )}
                        />
                      </button>
                    }
                    renderItem={(providerId) => {
                      if (isOpenAICompatibleProviderId(providerId)) {
                        return (
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.975 }}
                            onClick={() => selectProvider(OPENAI_COMPATIBLE_PROVIDER_ID, false)}
                            className="flex h-full w-full flex-col items-center rounded-[22px] border border-dashed border-border/80 bg-transparent px-5 pb-5 pt-6 text-center transition-colors hover:border-foreground/35"
                          >
                            <span className="flex size-[52px] items-center justify-center rounded-2xl border border-border/70 bg-background/50 text-muted-foreground">
                              <Plus className="size-5" />
                            </span>
                            <p className="mt-3 text-[15px] font-semibold text-foreground">自定义服务</p>
                            <p className="mt-2 line-clamp-1 text-xs text-muted-foreground">OpenAI 兼容端点 / 中转</p>
                            <p className="mt-2 truncate text-[11px] text-muted-foreground/70">自带 Base URL</p>
                          </motion.button>
                        );
                      }
                      const meta = FEATURED_PROVIDERS.find((row) => row.id === providerId);
                      const connected = connectedProviders.includes(providerId);
                      return (
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.975 }}
                          onClick={() => selectProvider(providerId, connected)}
                          className="flex h-full w-full flex-col items-center rounded-[22px] border border-border/60 bg-card px-5 pb-5 pt-6 text-center transition-colors hover:border-foreground/25 hover:shadow-md"
                        >
                          <div className="relative flex h-[52px] w-full items-center justify-center">
                            <ProviderMark
                              providerId={providerId}
                              size={52}
                              radius="rounded-2xl"
                              connected={connected}
                            />
                            {connected ? (
                              <span className="absolute right-0 top-0 flex size-5 items-center justify-center rounded-full bg-emerald-500 text-white">
                                <Check className="size-3" />
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-3 truncate text-[15px] font-semibold text-foreground">
                            {providerNames[providerId] || meta?.name || providerId}
                          </p>
                          <p className="mt-2 line-clamp-1 text-xs text-muted-foreground">{meta?.tagline}</p>
                          <p className="mt-2 truncate text-[11px] text-muted-foreground/70">{meta?.rows}</p>
                        </motion.button>
                      );
                    }}
                  />
                </div>

                {/* 更多服务商：全量目录（预设 + 服务端）。开关在轮播右下角，展开后网格 + 搜索。 */}
                <AnimatePresence initial={false}>
                  {showCatalog ? (
                    <motion.div
                      key="catalog"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ type: "spring", stiffness: 340, damping: 34, mass: 0.9 }}
                      className="overflow-hidden"
                    >
                      <div className="relative mt-4">
                        <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={catalogSearch}
                          onChange={(event) => setCatalogSearch(event.target.value)}
                          placeholder="搜索服务商…"
                          className="h-9 pl-9 text-sm"
                          autoComplete="off"
                        />
                      </div>
                      <div className="scrollbar-none mt-3 max-h-64 overflow-y-auto" onWheel={(event) => event.stopPropagation()}>
                        <div className="grid grid-cols-5 gap-2 pb-2">
                          {catalogProviders.map((providerId) => {
                            const connected = connectedProviders.includes(providerId);
                            return (
                              <button
                                key={providerId}
                                type="button"
                                onClick={() => selectProvider(providerId, connected)}
                                title={providerNames[providerId] || providerId}
                                className="group relative flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card px-2.5 py-3 transition-all hover:-translate-y-0.5 hover:border-foreground/30 hover:shadow-md"
                              >
                                <ProviderMark
                                  providerId={providerId}
                                  size={36}
                                  radius="rounded-xl"
                                  connected={connected}
                                />
                                <span className="w-full truncate text-center text-[12px] font-medium leading-4 text-foreground">
                                  {providerNames[providerId] || providerId}
                                </span>
                                {connected ? (
                                  <span className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                                    <Check className="size-2.5" />
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                        {catalogProviders.length === 0 ? (
                          <p className="py-8 text-center text-xs text-muted-foreground">
                            没有匹配的服务商
                          </p>
                        ) : null}
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            </motion.div>
          ) : null}

          {step === 2 ? (
            <motion.div
              key="step-credentials"
              {...slide}
              transition={spring}
              className="flex min-h-0 flex-1 flex-col items-center justify-center"
            >
              <div className="w-full max-w-md">
                {/* 供应商卡片：官方精选带品牌标识 + 渐变描边；自定义走更干净的纯白/纯黑样式。 */}
                <div
                  className={cn(
                    isCustom ? "" : "rounded-[26px] p-[1.5px]",
                    isCustom
                      ? ""
                      : "bg-gradient-to-b from-foreground/18 via-foreground/6 to-transparent",
                  )}
                >
                  <div
                    className={cn(
                      "rounded-[24px] p-6 shadow-xl shadow-black/10 dark:shadow-black/40",
                      isCustom
                        ? "border border-border/70 bg-card"
                        : "bg-background/95 backdrop-blur",
                    )}
                  >
                    <div className="flex items-center gap-3.5">
                      {isCustom ? (
                        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background/70 text-muted-foreground">
                          <Plus className="size-[18px]" />
                        </span>
                      ) : (
                        <ProviderMark
                          providerId={selected}
                          size={44}
                          radius="rounded-[14px]"
                          connected={false}
                        />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[17px] font-semibold leading-6 text-foreground">
                          {displayName(selected)}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {isCustom
                            ? "OpenAI 兼容端点 / 中转"
                            : featured?.tagline || ""}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 space-y-3.5">
                      {isCustom ? (
                        <>
                          <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-muted-foreground">
                              名称
                            </span>
                            <Input
                              value={connectName}
                              onChange={(event) =>
                                onConnectNameChange(
                                  selected,
                                  displayName(selected),
                                  event.target.value,
                                )
                              }
                              placeholder="服务名称"
                              disabled={connectBusy}
                              autoComplete="off"
                            />
                          </label>
                          <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-muted-foreground">
                              Base URL
                            </span>
                            <Input
                              value={connectBaseUrl}
                              onChange={(event) =>
                                onConnectBaseUrlChange(
                                  selected,
                                  displayName(selected),
                                  event.target.value,
                                )
                              }
                              placeholder="https://api.example.com/v1"
                              disabled={connectBusy}
                              autoComplete="off"
                              spellCheck={false}
                            />
                          </label>
                        </>
                      ) : null}
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-muted-foreground">
                          API Key
                        </span>
                        <div className="relative">
                          <Input
                            type={keyVisible ? "text" : "password"}
                            value={connectApiKey}
                            onChange={(event) =>
                              onConnectApiKeyChange(
                                selected,
                                displayName(selected),
                                event.target.value,
                              )
                            }
                            placeholder="sk-..."
                            disabled={connectBusy}
                            autoComplete="off"
                            spellCheck={false}
                            className="pr-10"
                          />
                          <button
                            type="button"
                            onClick={() => setKeyVisible((prev) => !prev)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                            aria-label={keyVisible ? "隐藏密钥" : "显示密钥"}
                          >
                            {keyVisible ? (
                              <EyeOff className="size-4" />
                            ) : (
                              <Eye className="size-4" />
                            )}
                          </button>
                        </div>
                      </label>
                      {!isCustom ? (
                        <details className="group rounded-xl border border-border/60 bg-card/60">
                          <summary className="cursor-pointer list-none px-3.5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
                            高级 · 自定义端点（可选）
                          </summary>
                          <div className="px-3.5 pb-3.5">
                            <Input
                              value={connectBaseUrl}
                              onChange={(event) =>
                                onConnectBaseUrlChange(
                                  selected,
                                  displayName(selected),
                                  event.target.value,
                                )
                              }
                              placeholder="留空使用官方默认地址"
                              disabled={connectBusy}
                              autoComplete="off"
                              spellCheck={false}
                            />
                          </div>
                        </details>
                      ) : null}
                      {error ? (
                        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
                          <p className="font-medium">连接没有成功</p>
                          <p className="mt-1 break-words text-xs opacity-90">
                            {error}
                          </p>
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        variant="contrast"
                        className="h-10 w-full rounded-full"
                        disabled={!canSubmitConnect || connectBusy}
                        onClick={submitConnect}
                      >
                        {connectBusy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : null}
                        {connectBusy ? "正在连接…" : "连接并获取模型"}
                      </Button>
                      <button
                        type="button"
                        onClick={backToProviders}
                        className="mx-auto flex items-center gap-1 pt-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <ChevronLeft className="size-3.5" />
                        返回选择
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          ) : null}

          {step === 3 ? (
            <motion.div
              key="step-models"
              {...slide}
              transition={spring}
              className="flex min-h-0 flex-1 flex-col items-center justify-center"
            >
              <div className="w-full max-w-lg text-center">
                <h1 className="text-2xl font-semibold leading-snug text-foreground sm:text-3xl">
                  选择默认模型
                </h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  {isSettings
                    ? "选定后立即设为默认模型，弹窗自动关闭。"
                    : "选定后立即进入认识阶段；之后随时可以在设置里更换。"}
                </p>
                <div className="scrollbar-none mt-5 min-h-0 max-h-[46vh] overflow-y-auto rounded-2xl border border-border/60 bg-card/70 text-left shadow-sm">
                  <div className="sticky top-0 z-[1] flex items-center gap-2.5 border-b border-border/50 bg-card/95 px-3.5 py-2.5 backdrop-blur">
                    {activeIsCustom ? (
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-card">
                        <Plus className="size-3" />
                      </span>
                    ) : (
                      <ProviderMark
                        providerId={activeProvider}
                        size={24}
                        radius="rounded-md"
                        connected={false}
                      />
                    )}
                    <span className="min-w-0 truncate text-xs font-medium text-foreground">
                      {displayName(activeProvider)}
                    </span>
                  </div>
                  <div className="p-1.5">
                    {models.length > 0 ? (
                      <ul className="space-y-0.5">
                        {models.map((modelId) => {
                          const ref = `${activeProvider}/${modelId}`;
                          const name =
                            modelNamesByProvider[activeProvider]?.[modelId] ||
                            modelId;
                          const isActive = activeModel === ref;
                          return (
                            <li key={modelId}>
                              <button
                                type="button"
                                onClick={() => onSelectModel(ref)}
                                className={cn(
                                  "flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors",
                                  isActive
                                    ? "bg-foreground/[0.06]"
                                    : "hover:bg-foreground/[0.04]",
                                )}
                              >
                                <span className="min-w-0">
                                  <span className="block truncate text-sm font-medium text-foreground">
                                    {name}
                                  </span>
                                  {name !== modelId ? (
                                    <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground/80">
                                      {modelId}
                                    </span>
                                  ) : null}
                                </span>
                                {isActive ? (
                                  <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-foreground/80">
                                    <Check className="size-3.5" />
                                    当前默认
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
                        {refreshing || connectBusy ? (
                          <>
                            <Loader2 className="size-5 animate-spin text-muted-foreground" />
                            <p className="text-sm text-muted-foreground">
                              正在获取模型列表…
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="text-sm text-muted-foreground">
                              还没有获取到模型列表
                            </p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                if (!activeProvider || refreshing) return;
                                refreshAttemptedRef.current.add(activeProvider);
                                setRefreshing(true);
                                void Promise.resolve(
                                  onRefreshModels(activeProvider),
                                )
                                  .catch(() => undefined)
                                  .finally(() => setRefreshing(false));
                              }}
                            >
                              <RefreshCw className="size-3.5" />
                              重新获取
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {error ? (
                  <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
                    <p className="break-words text-xs opacity-90">{error}</p>
                  </div>
                ) : null}
                <p className="mt-3 text-xs text-muted-foreground">
                  列表为空？部分服务需要开通模型权限后才会返回模型。
                </p>
                <button
                  type="button"
                  onClick={backToProviders}
                  className="mt-4 inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronLeft className="size-3.5" />
                  更换服务商
                </button>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
