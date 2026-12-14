/** 首次使用「认识你」流程的前端桥接层（Rust 命令在 commands/onboarding.rs）。 */

import { invoke } from "./platform";

/**
 * onboarding 四阶段：
 * - not_started：初始状态（app 刚装好 / 全新资产目录）
 * - model_setup：模型配置阶段（首页内嵌模型面板，选好默认模型后自动进入下一阶段）
 * - interview：认识会话（agent 访谈 → 准备）
 * - done：进入看板
 */
export type OnboardingPhase = "not_started" | "model_setup" | "interview" | "prepare" | "done";

export type OnboardingState = {
  phase: string;
  updatedAt: number;
  sessionId: string;
};

export type OnboardingBootstrapResult = {
  home: string;
  repo: { id: string; path: string; name: string; addedAt: string };
  state: OnboardingState;
};

export function parseOnboardingPhase(input: unknown): OnboardingPhase {
  const normalized = String(input || "").trim().toLowerCase();
  if (
    normalized === "model_setup"
    || normalized === "interview"
    || normalized === "prepare"
    || normalized === "done"
  ) {
    return normalized;
  }
  return "not_started";
}

export async function onboardingBootstrapHome(): Promise<OnboardingBootstrapResult> {
  return invoke<OnboardingBootstrapResult>("onboarding_bootstrap_home");
}

export async function onboardingGetState(): Promise<OnboardingState> {
  return invoke<OnboardingState>("onboarding_get_state");
}

export async function onboardingSetState(patch: {
  phase?: OnboardingPhase | string;
  sessionId?: string;
}): Promise<OnboardingState> {
  return invoke<OnboardingState>("onboarding_set_state", {
    phase: patch.phase ?? null,
    sessionId: patch.sessionId ?? null,
  });
}

export async function onboardingHomeDir(): Promise<string> {
  return invoke<string>("onboarding_home_dir");
}

/** 「初次相识」纸张卡的用户画像（profile.json 的前端镜像，字段缺失时全部为空）。 */
export type OnboardingProfile = {
  name: string;
  occupations: string[];
  teamSize: string;
  tools: string[];
  preferences: { language: string; detailLevel: string };
  painPoints: string[];
};

/** 纸张卡空态骨架：profile.json 缺失/损坏时的回退值。 */
export const EMPTY_PROFILE: OnboardingProfile = {
  name: "",
  occupations: [],
  teamSize: "",
  tools: [],
  preferences: { language: "", detailLevel: "" },
  painPoints: [],
};

export async function onboardingGetProfile(): Promise<OnboardingProfile> {
  try {
    const raw = await invoke<Partial<OnboardingProfile>>("onboarding_get_profile");
    return {
      ...EMPTY_PROFILE,
      ...raw,
      preferences: { ...EMPTY_PROFILE.preferences, ...(raw.preferences || {}) },
    };
  } catch {
    return EMPTY_PROFILE;
  }
}
