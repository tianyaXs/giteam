// 首页系统巡检的排序产物读取（写侧 = 系统 agent 巡检，Rust 侧落盘
// latest-curation.json 统一出口）。前端只被动读取，不起独立 LLM。

import { invoke } from "@tauri-apps/api/core";

/** 排序建议：把某个会话提到前面，并给一句为何此刻值得看。 */
export type CurateSuggestion = {
  sessionId: string;
  reason: string;
  /** 1.0 中性，越大越靠前（与后端 relevance 相乘）。 */
  boost: number;
};

export type CurateResult = {
  suggestions: CurateSuggestion[];
  usedAgent: boolean;
  /** 产出时间（毫秒）；过期结果不覆盖现有排序。 */
  generatedAtMs: number;
};

/**
 * 读最近一次巡检的排序产物（统一出口）：无结果返回 null。
 */
export function fetchLatestCuration(): Promise<CurateResult | null> {
  return invoke<CurateResult | null>("home_latest_curation");
}
