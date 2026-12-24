import { normalizeModelRef, resolveProviderAliasWithNames } from "../../lib/agentModels";
import { isOpenAICompatibleProviderId } from "../../lib/agentProviderCatalog";
import { resolveProviderBrandIcon } from "../../lib/providerBrandIcons";
import { PlusIcon } from "../icons";
import { AgentProviderModelList } from "./AgentProviderModelList";
import { AddProviderDialog } from "../settings/AddProviderDialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from "../ui/context-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { cn } from "@/lib/utils";
import { useEffect, useMemo, useState } from "react";

/**
 * 供应商品牌标：命中品牌表→logo；未收录的自定义供应商→首字符圆角块
 * （与 composer 收缩态徽章同一回退语义）。列表行与详情标题行共用。
 * translate-y 视觉补偿：品牌 SVG 画布留白偏下（鲸鱼/K 字形不占满 viewBox），
 * 与文字行盒基线效应叠加后 logo 视觉重心偏上，统一下移约 6% 归位行内视觉中心。
 */
function ProviderBrandMark({ providerId, size = 16 }: { providerId: string; size?: number }) {
  const Icon = resolveProviderBrandIcon(providerId);
  if (Icon) return <Icon size={size} className="shrink-0 translate-y-[6%]" />;
  const label = providerId.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-[25%] bg-muted font-semibold text-muted-foreground"
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.55) }}
    >
      {label}
    </span>
  );
}

type AgentProviderSettingsPanelProps = {
  providerSearch: string;
  modelSearch: string;
  /** 外层列表：仅已配置（已连接）的供应商 */
  providers: string[];
  selectedProvider: string;
  connectedProviders: string[];
  providerNames: Record<string, string>;
  modelsByProvider: Record<string, string[]>;
  configuredModelsByProvider: Record<string, string[]>;
  configuredModelNamesByProvider: Record<string, Record<string, string>>;
  modelNamesByProvider: Record<string, Record<string, string>>;
  activeModel: string;
  hiddenModels: Set<string>;
  enabledModels: Set<string>;
  connectBusy: boolean;
  connectProviderId: string;
  connectApiKey: string;
  connectBaseUrl: string;
  connectName: string;
  inlineAuthOpenFor: string;
  onProviderSearchChange: (value: string) => void;
  onModelSearchChange: (value: string) => void;
  onSelectProvider: (provider: string, connected: boolean) => void;
  onConnectApiKeyChange: (providerId: string, providerName: string, value: string) => void;
  onConnectBaseUrlChange: (providerId: string, providerName: string, value: string) => void;
  onConnectNameChange: (providerId: string, providerName: string, value: string) => void;
  resolveProviderBaseUrlHint: (providerId: string) => string;
  onToggleInlineAuth: (providerId: string, providerName: string) => void;
  onConnectProvider: (providerId: string, connected: boolean) => void;
  /** 新增弹窗专用：连接供应商并把实际写入的实例 id 回传给弹窗流程推进（错误经 onError 在弹窗内展示）。 */
  onConnectProviderOnboarding: (
    providerId: string,
    onError: (message: string) => void,
  ) => Promise<{ providerId: string } | null>;
  /** 新增弹窗专用：模型列表为空时补拉（幂等由弹窗内部保证）。 */
  onRefreshProviderModels: (providerId: string) => Promise<unknown>;
  /** 打开新增弹窗前由外层清空全局 connect 输入，避免上一个供应商的密钥残留串写。 */
  onBeginAdd: () => void;
  onRemoveCustomProvider: (providerId: string) => void;
  removingProvider: string;
  onSelectModel: (modelRef: string) => void;
  onHideModel: (modelRef: string) => void;
  onEnableModel: (modelRef: string) => void;
  getProviderTag: (providerId: string) => string;
  canRemoveCustomProvider: (providerId: string) => boolean;
  getProviderDisplayName: (providerId: string) => string;
};

export function AgentProviderSettingsPanel({
  providerSearch,
  modelSearch,
  providers,
  selectedProvider,
  connectedProviders,
  providerNames,
  modelsByProvider,
  configuredModelsByProvider,
  configuredModelNamesByProvider,
  modelNamesByProvider,
  activeModel,
  hiddenModels,
  enabledModels,
  connectBusy,
  connectProviderId,
  connectApiKey,
  connectBaseUrl,
  connectName,
  inlineAuthOpenFor,
  onProviderSearchChange,
  onModelSearchChange,
  onSelectProvider,
  onConnectApiKeyChange,
  onConnectBaseUrlChange,
  onConnectNameChange,
  resolveProviderBaseUrlHint,
  onToggleInlineAuth,
  onConnectProvider,
  onConnectProviderOnboarding,
  onRefreshProviderModels,
  onBeginAdd,
  onRemoveCustomProvider,
  removingProvider,
  onSelectModel,
  onHideModel,
  onEnableModel,
  getProviderTag,
  canRemoveCustomProvider,
  getProviderDisplayName,
}: AgentProviderSettingsPanelProps) {
  const [confirmRemoveFor, setConfirmRemoveFor] = useState("");
  /** 右键删除的待确认实例 id（AlertDialog 确认；与详情头两步确认互不干扰）。 */
  const [contextRemoveId, setContextRemoveId] = useState("");
  // 「新增供应商」改为弹窗承载：内嵌认识阶段前的配置流程，不再占用右栏区域。
  const [addDialogOpen, setAddDialogOpen] = useState(false);

  const panelHeight = "h-[clamp(380px,calc(100svh-210px),760px)]";

  const configuredQuery = providerSearch.trim().toLowerCase();
  const configuredList = useMemo(() => {
    if (!configuredQuery) return providers;
    return providers.filter((id) => {
      const name = getProviderDisplayName(id).toLowerCase();
      return id.toLowerCase().includes(configuredQuery) || name.includes(configuredQuery);
    });
  }, [configuredQuery, getProviderDisplayName, providers]);

  const resolved = resolveProviderAliasWithNames(selectedProvider, modelsByProvider, providerNames);
  const cfgResolved = resolveProviderAliasWithNames(selectedProvider, configuredModelsByProvider, providerNames);
  const providerId = (resolved || selectedProvider.trim()) || "";
  const configuredProviderId = (cfgResolved || providerId) || "";
  const pool = (providerId ? (modelsByProvider[providerId] ?? []) : []).slice().sort((a, b) => a.localeCompare(b));
  const modelQuery = modelSearch.trim().toLowerCase();
  const filteredModels = modelQuery ? pool.filter((model) => model.toLowerCase().includes(modelQuery)) : pool;
  const connected = connectedProviders.includes(providerId);
  const providerName = getProviderDisplayName(providerId);
  const keyValue = connectProviderId === providerId ? connectApiKey : "";
  const authOpen = !connected || inlineAuthOpenFor === providerId;
  const confirmRemove = confirmRemoveFor === providerId;

  const activeNorm = normalizeModelRef(activeModel);
  const defaultModelLabel = useMemo(() => {
    if (!providerId || !activeNorm) return "";
    if (!activeNorm.startsWith(`${providerId}/`)) return "";
    const modelId = activeNorm.slice(providerId.length + 1);
    return (
      modelNamesByProvider[providerId]?.[modelId]
      || configuredModelNamesByProvider[configuredProviderId]?.[modelId]
      || configuredModelNamesByProvider[providerId]?.[modelId]
      || modelId
    );
  }, [
    activeNorm,
    configuredModelNamesByProvider,
    configuredProviderId,
    modelNamesByProvider,
    providerId,
  ]);

  const enabledCount = useMemo(() => {
    if (!providerId) return 0;
    let count = 0;
    for (const modelId of pool) {
      const ref = normalizeModelRef(`${providerId}/${modelId}`);
      if (ref && enabledModels.has(ref) && !hiddenModels.has(ref)) count += 1;
    }
    return count;
  }, [enabledModels, hiddenModels, pool, providerId]);

  useEffect(() => {
    setConfirmRemoveFor("");
  }, [providerId]);

  // 进入设置时若未选中已配置项，自动选第一个
  useEffect(() => {
    if (providers.length === 0) return;
    if (selectedProvider && providers.includes(selectedProvider)) return;
    onSelectProvider(providers[0], true);
    // onSelectProvider 来自 App 内联闭包，不列入 deps，避免无意义重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers, selectedProvider]);

  /** 打开新增弹窗；外层先清空全局 connect 输入，防止上一供应商的密钥残留串写。 */
  function openAddDialog() {
    setConfirmRemoveFor("");
    onBeginAdd();
    setAddDialogOpen(true);
  }

  const isCompat = isOpenAICompatibleProviderId(providerId);
  const canSave =
    !connectBusy
    && connectProviderId === providerId
    && !!connectApiKey.trim()
    && (!isCompat || (!!connectBaseUrl.trim() && !!connectName.trim()));

  return (
    <div className={`grid min-h-0 gap-5 xl:grid-cols-[minmax(280px,320px)_minmax(0,1fr)] ${panelHeight}`}>
      {/* 左：已配置供应商 */}
      <section className="flex min-h-0 flex-col rounded-xl border border-black/[0.06] bg-card p-3 shadow-[var(--gt-elev-card)] dark:border-transparent dark:bg-secondary/25 dark:shadow-none">
        <div className="mb-3 flex items-center gap-2">
          <Input
            className="h-9 border-transparent bg-background/80 px-3 text-[13px] shadow-none focus-visible:border-border"
            placeholder="搜索已配置…"
            value={providerSearch}
            onChange={(event) => onProviderSearchChange(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            className="h-9 shrink-0 gap-1.5 px-3 text-[13px]"
            onClick={() => openAddDialog()}
          >
            <PlusIcon className="size-3.5" />
            新增
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-0.5 pr-1">
            {configuredList.length === 0 ? (
              <Empty className="min-h-48 border-0 p-4">
                <EmptyHeader>
                  <EmptyTitle>尚未配置供应商</EmptyTitle>
                  <EmptyDescription>点击「新增供应商」，在弹窗中选择服务商并填写参数。</EmptyDescription>
                </EmptyHeader>
                <Button className="mt-3 h-9 gap-1.5 px-3 text-[13px]" variant="contrast" onClick={() => openAddDialog()}>
                  <PlusIcon className="size-3.5" />
                  新增供应商
                </Button>
              </Empty>
            ) : (
              configuredList.map((id) => {
                const selected = selectedProvider === id;
                const removable = canRemoveCustomProvider(id);
                const row = (
                  <button
                    type="button"
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors",
                      selected
                        ? "bg-muted text-foreground ring-1 ring-black/8 dark:bg-background dark:ring-white/10"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    )}
                    onClick={() => onSelectProvider(id, connectedProviders.includes(id))}
                  >
                    <ProviderBrandMark providerId={id} size={16} />
                    <span className="truncate text-[13px] font-semibold leading-5 text-foreground">
                      {getProviderDisplayName(id)}
                    </span>
                  </button>
                );
                // 内置供应商不可删,不挂右键菜单;自定义实例右键→删除确认弹窗。
                if (!removable) return <div key={`configured-${id}`}>{row}</div>;
                return (
                  <ContextMenu key={`configured-${id}`}>
                    <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem
                        className="text-destructive focus:text-destructive"
                        disabled={removingProvider === id}
                        onSelect={() => setContextRemoveId(id)}
                      >
                        删除供应商
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                );
              })
            )}
          </div>
        </ScrollArea>
      </section>

      {/* 右：选中供应商详情 */}
      <section className="flex min-h-0 flex-col">
        {!providerId ? (
          <Empty className="min-h-0 flex-1 border-0 p-0">
            <EmptyHeader>
              <EmptyTitle>选择或新增供应商</EmptyTitle>
              <EmptyDescription>左侧选择已配置项，或点击「新增」在弹窗中配置。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="rounded-xl border border-black/[0.08] bg-card p-4 shadow-[var(--gt-elev-card)] dark:border-border/70 dark:shadow-none">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="m-0 flex min-w-0 items-center gap-2 text-[17px] font-semibold leading-7 text-foreground">
                      <ProviderBrandMark providerId={providerId} size={20} />
                      <span className="truncate">{providerName}</span>
                    </h3>
                    <Badge variant="success">已连接</Badge>
                    <span className="text-[11px] text-muted-foreground">{getProviderTag(providerId)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-md bg-muted/70 px-2 py-1 text-[12px] text-foreground">
                      {defaultModelLabel ? (
                        <>默认模型 · <strong className="ml-1 font-semibold">{defaultModelLabel}</strong></>
                      ) : (
                        "未设置默认模型"
                      )}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {pool.length} 个模型 · 显示 {enabledCount}
                    </span>
                  </div>
                  {!defaultModelLabel ? (
                    <p className="m-0 mt-2 text-[12px] leading-5 text-muted-foreground">
                      在下方列表点击模型行，即可设为默认。
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canRemoveCustomProvider(providerId) ? (
                    confirmRemove ? (
                      <>
                        <Button className="h-8 px-3 text-[13px]" variant="outline" disabled={removingProvider === providerId} onClick={() => setConfirmRemoveFor("")}>
                          取消
                        </Button>
                        <Button className="h-8 px-3 text-[13px]" variant="destructive" disabled={removingProvider === providerId} onClick={() => onRemoveCustomProvider(providerId)}>
                          {removingProvider === providerId ? "删除中…" : "确认删除"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        className="h-8 px-3 text-[13px] text-destructive hover:text-destructive"
                        variant="outline"
                        disabled={removingProvider === providerId}
                        onClick={() => setConfirmRemoveFor(providerId)}
                      >
                        删除
                      </Button>
                    )
                  ) : null}
                  <Button className="h-8 shrink-0 px-3 text-[13px]" variant="outline" onClick={() => onToggleInlineAuth(providerId, providerName)}>
                    {authOpen ? "收起" : "更新密钥"}
                  </Button>
                </div>
              </div>

              {authOpen ? (
                <div className="mt-3 flex flex-col gap-2.5 rounded-lg bg-muted/40 p-3">
                  {isCompat ? (
                    <Input
                      className="h-9 border-transparent bg-background px-3 text-[13px] shadow-none focus-visible:border-border"
                      placeholder="供应商名称"
                      value={connectProviderId === providerId ? connectName : ""}
                      onChange={(event) => onConnectNameChange(providerId, providerName, event.target.value)}
                    />
                  ) : null}
                  <Input
                    className="h-9 border-transparent bg-background px-3 text-[13px] shadow-none focus-visible:border-border"
                    placeholder="输入新的 API 密钥"
                    value={keyValue}
                    onChange={(event) => onConnectApiKeyChange(providerId, providerName, event.target.value)}
                  />
                  <Input
                    className="h-9 border-transparent bg-background px-3 text-[13px] shadow-none focus-visible:border-border"
                    placeholder={
                      isCompat
                        ? "Base URL（必填）"
                        : `Base URL（可选，默认 ${resolveProviderBaseUrlHint(providerId) || "供应商预设"}）`
                    }
                    value={connectProviderId === providerId ? connectBaseUrl : ""}
                    onChange={(event) => onConnectBaseUrlChange(providerId, providerName, event.target.value)}
                  />
                  <div className="flex justify-start">
                    <Button
                      className="h-8 px-3 text-[13px]"
                      variant="contrast"
                      disabled={!canSave}
                      onClick={() => onConnectProvider(providerId, true)}
                    >
                      {connectBusy ? "保存中…" : "保存连接"}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 px-0.5">
                <span className="text-[12px] font-medium text-foreground">模型列表</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <Input
                    className="h-8 w-[min(200px,36vw)] border-transparent bg-muted/50 px-2.5 text-[12px] shadow-none focus-visible:border-border"
                    placeholder="搜索模型…"
                    value={modelSearch}
                    onChange={(event) => onModelSearchChange(event.target.value)}
                  />
                </div>
              </div>

              <ScrollArea className="min-h-0 flex-1">
                <div className="pb-2 pr-1">
                  <AgentProviderModelList
                    models={filteredModels}
                    providerId={providerId}
                    configuredProviderId={configuredProviderId}
                    activeModel={activeModel}
                    configuredModelsByProvider={configuredModelsByProvider}
                    configuredModelNamesByProvider={configuredModelNamesByProvider}
                    modelNamesByProvider={modelNamesByProvider}
                    hiddenModels={hiddenModels}
                    enabledModels={enabledModels}
                    onSelectModel={onSelectModel}
                    onHideModel={onHideModel}
                    onEnableModel={onEnableModel}
                  />
                </div>
              </ScrollArea>
            </div>
          </div>
        )}
      </section>

      {/* 右键删除确认：Tauri WebView 无原生 confirm，AlertDialog 与设置页插件删除同款。 */}
      <AlertDialog
        open={contextRemoveId !== ""}
        onOpenChange={(open) => {
          if (!open) setContextRemoveId("");
        }}
      >
        <AlertDialogContent className="w-[min(420px,calc(100vw-32px))]">
          <AlertDialogTitle>删除供应商？</AlertDialogTitle>
          <AlertDialogDescription>
            将移除 {getProviderDisplayName(contextRemoveId)} 的配置与模型启用记录，该操作不可撤销。
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                type="button"
                variant="destructive"
                disabled={removingProvider === contextRemoveId}
                onClick={() => {
                  onRemoveCustomProvider(contextRemoveId);
                  setContextRemoveId("");
                }}
              >
                确认删除
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* 新增供应商弹窗：内嵌认识阶段前的配置流程（选服务商 → 凭据 → 选默认模型）。 */}
      <AddProviderDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        connectedProviders={connectedProviders}
        providerNames={providerNames}
        modelsByProvider={modelsByProvider}
        modelNamesByProvider={modelNamesByProvider}
        activeModel={activeModel}
        connectBusy={connectBusy}
        connectApiKey={connectApiKey}
        connectBaseUrl={connectBaseUrl}
        connectName={connectName}
        onConnectApiKeyChange={onConnectApiKeyChange}
        onConnectBaseUrlChange={onConnectBaseUrlChange}
        onConnectNameChange={onConnectNameChange}
        onConnectProvider={onConnectProviderOnboarding}
        onRefreshModels={onRefreshProviderModels}
        onSelectModel={(ref) => {
          onSelectModel(ref);
          setAddDialogOpen(false);
        }}
      />
    </div>
  );
}
