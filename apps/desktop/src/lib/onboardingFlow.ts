/**
 * 首次使用流程的共享状态仓。
 *
 * 背景：流程事件链（bootstrap、会话启动/恢复、prompt 收尾、模型闸门）
 * 分散在多个事件闭包里，闭包捕获的 state 可能早于 setState 生效——这是
 * home 竞态与恢复分支失效两类 bug 的共同根因。这里把 phase / sessionId /
 * homePath 三件套收敛为单一状态源，并提供 ref 镜像供事件闭包同步读取。
 */

import { useCallback, useRef, useState } from "react";
import {
  onboardingBootstrapHome,
  onboardingSetState,
  parseOnboardingPhase,
  type OnboardingPhase
} from "./onboarding";

export type OnboardingFlowState = {
  /** onboarding 工作区（默认 ~/giteam）；会话挂载与仓库兜底都用它。 */
  homePath: string;
  phase: OnboardingPhase;
  sessionId: string;
};

export type OnboardingFlowPatch = {
  phase?: OnboardingPhase;
  sessionId?: string;
  homePath?: string;
};

const EMPTY: OnboardingFlowState = {
  homePath: "",
  phase: "not_started",
  sessionId: ""
};

export type OnboardingFlow = {
  /** React 渲染用快照；事件闭包一律走 read()。 */
  state: OnboardingFlowState;
  /** 事件闭包读取入口：永远返回最新值（ref 同帧写入）。 */
  read: () => OnboardingFlowState;
  /** 局部更新：只动传入字段，其余保留；ref 与 state 同帧。 */
  patch: (patch: OnboardingFlowPatch) => void;
  /** 磁盘持久化（fire-and-forget；与本地更新解耦，避免每帧写盘）。 */
  persist: (patch: OnboardingFlowPatch) => void;
  /** 挂载引导：读 home 目录 + 磁盘 state（只应调用一次）。 */
  bootstrap: (onDone?: (state: OnboardingFlowState) => void) => void;
};

export function useOnboardingFlow(): OnboardingFlow {
  const [state, setState] = useState<OnboardingFlowState>(EMPTY);
  // ref 与 state 同帧写入：事件闭包读 ref 永远拿到最新值。
  const ref = useRef<OnboardingFlowState>(EMPTY);

  const patch = useCallback((patch: OnboardingFlowPatch) => {
    const prev = ref.current;
    const next: OnboardingFlowState = {
      homePath: patch.homePath !== undefined ? patch.homePath : prev.homePath,
      phase: patch.phase !== undefined ? patch.phase : prev.phase,
      sessionId: patch.sessionId !== undefined ? patch.sessionId : prev.sessionId
    };
    if (
      next.homePath === prev.homePath
      && next.phase === prev.phase
      && next.sessionId === prev.sessionId
    ) return;
    ref.current = next;
    setState(next);
  }, []);

  const persist = useCallback((patch: OnboardingFlowPatch) => {
    void onboardingSetState({ phase: patch.phase, sessionId: patch.sessionId }).catch(() => {});
  }, []);

  const bootstrap = useCallback((onDone?: (state: OnboardingFlowState) => void) => {
    void (async () => {
      try {
        const result = await onboardingBootstrapHome();
        const next: OnboardingFlowState = {
          homePath: result.home,
          phase: parseOnboardingPhase(result.state.phase),
          sessionId: result.state.sessionId
        };
        ref.current = next;
        setState(next);
        onDone?.(next);
      } catch {
        // home 目录不可写等：保持 EMPTY，调用方据 phase 走降级路径。
        onDone?.(ref.current);
      }
    })();
  }, []);

  return {
    state,
    read: () => ref.current,
    patch,
    persist,
    bootstrap
  };
}
