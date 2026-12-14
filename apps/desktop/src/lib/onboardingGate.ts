/**
 * 首次使用流程的模型闸门判定。
 *
 * 单一事实来源：「用户已完成模型配置」当且仅当默认模型指向的供应商
 * 在 pi 统一目录（内置 + 自定义）中真实存在且可用（有凭据或有模型）。
 * UI 层的 localStorage 草稿只是预选意图，不构成配置事实——这是历史
 * 「模型为空却跳过配置」问题的根源，判定必须落在这里统一收敛。
 */

import { normalizeModelRef, parseModelRef } from "./agentModels";

/** pi 目录行的最小形状（避免 gate 层依赖完整客户端类型）。 */
export type GateCatalogProvider = {
  provider: string;
  hasCredential: boolean;
  models: { modelId: string }[];
};

/**
 * 判定默认模型是否可用。
 *
 * 只有「供应商已带凭据」构成配置事实。内置目录条目天然自带 models 列表，
 * 把「有模型」也视为已配置会把未填 key 的内置供应商直接放行进访谈，
 * 这是历史「未配置却跳过配置」问题的最后一环，必须排除。
 *
 * @param modelRef 服务端会话模型或本地草稿（"provider/model"）
 * @param catalog  pi 统一供应商目录快照
 */
export function isDefaultModelConfigured(
  modelRef: string,
  catalog: GateCatalogProvider[],
): boolean {
  const ref = normalizeModelRef(modelRef || "");
  const providerId = parseModelRef(ref)?.provider?.trim().toLowerCase() || "";
  if (!providerId) return false;
  return catalog.some(
    (row) => row.provider.toLowerCase() === providerId && row.hasCredential,
  );
}
