import { useEffect, useRef, useState } from "react";
import type { AgentTodoItem } from "../../lib/agentSessions";
import { cn } from "../../lib/utils";
import { AgentTodoProgressCard } from "../agent/AgentTodoProgressCard";
import { SendHorizonalIcon } from "lucide-react";
import { ONBOARDING_FIRST_QUESTION } from "./prompt";

type OnboardingInterviewViewProps = {
  /** 最新一条 assistant 文本 = agent 主动提出的问题（首条为「我该怎么称呼你？」）。 */
  question: string;
  /** agent 已进入准备阶段的 todo 计划（非空即切 prepare 视觉）。 */
  todos: AgentTodoItem[];
  todoProgress: { total: number; active: AgentTodoItem | null; done: number };
  busy: boolean;
  canSubmit: boolean;
  onSubmit: (text: string) => void;
  /** 本轮 run 失败原因（访谈视图必须把失败显示出来，否则用户面对静默无响应）。 */
  error?: string;
  /** 重新发送上一条回答（失败恢复入口）。 */
  onRetry?: () => void;
};

/**
 * 认识会话的访谈视图：大字问题 + 简化输入框。
 * agent 一旦写 todo（todowrite）即切换到准备进度视图；历史问答仍留在会话消息流，
 * 用户切回标准对话视图后可完整回看。
 */
export function OnboardingInterviewView({
  question,
  todos,
  todoProgress,
  busy,
  canSubmit,
  onSubmit,
  error,
  onRetry,
}: OnboardingInterviewViewProps) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const preparing = todos.length > 0;

  useEffect(() => {
    if (!preparing) inputRef.current?.focus();
  }, [preparing, question]);

  const submit = () => {
    const text = draft.trim();
    if (!text || busy) return;
    onSubmit(text);
    setDraft("");
  };

  const doneCount = todoProgress.done;
  const totalCount = todoProgress.total;
  const hasError = Boolean((error || "").trim());

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center px-6 pb-16">
      {preparing ? (
        // 准备阶段：问题淡出，todo 进度卡占主视觉（复用 AgentTodoProgressCard，与对话视图一致）。
        <div className="w-full max-w-xl space-y-4">
          <div className="text-center">
            <p className="text-sm text-muted-foreground">
              认识完成，正在为你准备环境…
            </p>
            {totalCount > 0 ? (
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {doneCount}/{totalCount} 已完成
              </p>
            ) : null}
          </div>
          <AgentTodoProgressCard
            todos={todos}
            progress={todoProgress}
            activeSessionBusy={busy}
          />
        </div>
      ) : (
        <div className="w-full max-w-2xl space-y-8">
          <div className="text-center">
            <p
              key={question}
              className="cn-onboarding-question animate-in fade-in slide-in-from-bottom-2 duration-500 text-2xl font-medium leading-relaxed text-foreground sm:text-3xl"
            >
              {question || ONBOARDING_FIRST_QUESTION}
            </p>
          </div>
          <div
            className={cn(
              "flex items-center gap-2 rounded-full border border-border/70 bg-card px-4 py-2.5 shadow-sm transition-colors",
              "focus-within:border-foreground/40"
            )}
          >
            <input
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submit();
                }
              }}
              placeholder={question === ONBOARDING_FIRST_QUESTION ? "输入你的称呼…" : "输入你的回答…"}
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-50"
            />
            <button
              type="button"
              onClick={submit}
              disabled={busy || !draft.trim() || !canSubmit}
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
                busy || !draft.trim() || !canSubmit
                  ? "bg-muted text-muted-foreground"
                  : "bg-foreground text-background hover:opacity-90"
              )}
              aria-label="发送回答"
            >
              <SendHorizonalIcon className="size-4" />
            </button>
          </div>
          {hasError ? (
            // 失败必须可见：访谈视图没有对话视图的错误横幅，静默失败等于「没反应」。
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <p className="font-medium">回答没有送达</p>
              <p className="mt-1 break-words text-xs opacity-90">{error}</p>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-2 rounded-md bg-destructive/15 px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/25"
                >
                  重试
                </button>
              ) : null}
            </div>
          ) : null}
          <p className="text-center text-xs text-muted-foreground">
            回答即可继续；想跳过可以说「就这样，开始吧」。
          </p>
        </div>
      )}
    </div>
  );
}
