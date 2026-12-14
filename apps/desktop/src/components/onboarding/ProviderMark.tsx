import { Plus } from "lucide-react";
import { isOpenAICompatibleProviderId } from "../../lib/agentProviderCatalog";
import { cn } from "../../lib/utils";

/** models.dev 官方 logo 库：构建期内联为字符串，渲染时统一走 currentColor 适配明暗主题。 */
const LOGO_MODULES = import.meta.glob("./logos/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const LOGOS: Record<string, string> = {};
for (const [path, svg] of Object.entries(LOGO_MODULES)) {
  const id = path.match(/\/([^/]+)\.svg$/)?.[1];
  if (id) LOGOS[id] = svg;
}

/** 供应商官方 logo 的 SVG 字符串（currentColor 矢量）；无官方 logo 的供应商返回 undefined。 */
export function getProviderLogo(providerId: string): string | undefined {
  return LOGOS[providerId];
}

type ProviderMarkProps = {
  providerId: string;
  size?: number;
  radius?: string;
  connected?: boolean;
};

/**
 * 供应商品牌标识：优先渲染 models.dev 提供的官方矢量 logo；
 * 自定义入口保留虚线占位，便于与官方厂商区分。
 */
export function ProviderMark({
  providerId,
  size = 36,
  radius = "rounded-xl",
  connected = false,
}: ProviderMarkProps) {
  const custom = isOpenAICompatibleProviderId(providerId);
  const svg = LOGOS[providerId];

  const mark = svg
    ? (
      <span
        className="flex size-full items-center justify-center [&_svg]:size-[62%] [&_svg]:fill-current"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    )
    : (
      <span className="flex size-full items-center justify-center text-muted-foreground">
        <Plus className="size-[46%]" />
      </span>
    );

  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center border",
        radius,
        custom
          ? "border-dashed border-border/80 bg-transparent text-muted-foreground"
          : "border-border/50 bg-background/70 text-foreground/85",
        connected &&
          "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      )}
      style={{ width: size, height: size }}
      aria-hidden
    >
      {mark}
    </span>
  );
}
