import type { ComponentType } from "react";
import { isOpenAICompatibleProviderId } from "./agentProviderCatalog";
import AnthropicIcon from "@lobehub/icons/es/Anthropic";
import AzureIcon from "@lobehub/icons/es/Azure";
import BedrockIcon from "@lobehub/icons/es/Bedrock";
import DeepSeekIcon from "@lobehub/icons/es/DeepSeek";
import GithubCopilotIcon from "@lobehub/icons/es/GithubCopilot";
import GoogleIcon from "@lobehub/icons/es/Google";
import GroqIcon from "@lobehub/icons/es/Groq";
import KimiIcon from "@lobehub/icons/es/Kimi";
import MinimaxIcon from "@lobehub/icons/es/Minimax";
import MistralIcon from "@lobehub/icons/es/Mistral";
import MoonshotIcon from "@lobehub/icons/es/Moonshot";
import OllamaIcon from "@lobehub/icons/es/Ollama";
import OpenAIIcon from "@lobehub/icons/es/OpenAI";
import OpenRouterIcon from "@lobehub/icons/es/OpenRouter";
import PerplexityIcon from "@lobehub/icons/es/Perplexity";
import QwenIcon from "@lobehub/icons/es/Qwen";
import XAIIcon from "@lobehub/icons/es/XAI";
import ZAIIcon from "@lobehub/icons/es/ZAI";
import ZhipuIcon from "@lobehub/icons/es/Zhipu";

/** Provider id → 品牌图标（@lobehub/icons 按需子路径 default 导出，主入口聚合会 OOM）。 */
export type ProviderBrandIcon = ComponentType<{ size?: number; className?: string }>;

export const PROVIDER_BRAND_ICONS: Record<string, ProviderBrandIcon> = {
  openai: OpenAIIcon,
  anthropic: AnthropicIcon,
  google: GoogleIcon,
  "google-vertex": GoogleIcon,
  "google-vertex-anthropic": AnthropicIcon,
  "amazon-bedrock": BedrockIcon,
  openrouter: OpenRouterIcon,
  xai: XAIIcon,
  mistral: MistralIcon,
  groq: GroqIcon,
  azure: AzureIcon,
  "azure-cognitive-services": AzureIcon,
  perplexity: PerplexityIcon,
  "github-copilot": GithubCopilotIcon,
  deepseek: DeepSeekIcon,
  moonshot: MoonshotIcon,
  kimi: KimiIcon,
  "kimi-coding": KimiIcon,
  zhipu: ZhipuIcon,
  glm: ZhipuIcon,
  bigmodel: ZhipuIcon,
  qwen: QwenIcon,
  alibaba: QwenIcon,
  dashscope: QwenIcon,
  minimax: MinimaxIcon,
  ollama: OllamaIcon,
  "z-ai": ZAIIcon,
  zai: ZAIIcon,
  "z.ai": ZAIIcon
};

/**
 * 按 provider id 直查品牌图标（别名归一小写）。
 * 未收录的 openai-compatible.* 自定义供应商按 OpenAI 协议落 OpenAI 图标
 * （它们是 OpenAI 兼容端点，身份归属协议）；其余返回 undefined。
 */
export function resolveProviderBrandIcon(providerId: string): ProviderBrandIcon | undefined {
  const id = providerId.trim().toLowerCase();
  if (!id) return undefined;
  return PROVIDER_BRAND_ICONS[id] ?? (isOpenAICompatibleProviderId(id) ? PROVIDER_BRAND_ICONS.openai : undefined);
}

/**
 * 从 provider/model ref 解析供应商徽章素材：provider 段命中品牌表→图标；
 * 未收录的自定义供应商（openai-compatible.* 等）→ provider id 首字符占位。
 */
export function resolveProviderBadgeFromModelRef(modelRef: string): { icon?: ProviderBrandIcon; label?: string } {
  const raw = modelRef.trim();
  const slash = raw.indexOf("/");
  const providerId = slash > 0 ? raw.slice(0, slash).trim() : "";
  if (!providerId) return {};
  const icon = resolveProviderBrandIcon(providerId);
  if (icon) return { icon };
  return { label: providerId.charAt(0).toUpperCase() || undefined };
}
