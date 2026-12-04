/**
 * 子 agent 行：对齐移动端 Task 逻辑。
 * - 标签层：「任务 描述 · 当前工具」（运行中标签脉冲）
 * - 展开区：最近 3 步窗口 + 更早一步淡出不可点；无「更早 N 步」文案
 * - 内部步骤默认收起；定高窗口避免新增步骤顶抖外层标签
 */
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentDetailedPart, AgentTodoItem } from "../../lib/agentSessions";
import { readAgentTodosFromPart } from "../../lib/agentParts";
import { resolveTaskCardTitle } from "../../lib/subagentRun";
import { toolDisplayName } from "../../lib/agent/toolPresentation";
import { cn } from "../../lib/utils";
import { MarkdownLite } from "../common/MarkdownLite";
import { AnimatedCollapsibleContent } from "../ui/animated-collapsible-content";
import {
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "../ui/trace";
import { Badge } from "../ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { AgentExecutionPartView, type AgentToolFileTarget } from "./AgentExecutionPartView";

export type SubagentRunCardProps = {
  part: AgentDetailedPart;
  listItem?: boolean;
  /** 同批其它 task part，用于批并行子卡从父 tasks[] 回填标题 */
  siblingParts?: AgentDetailedPart[];
  /** 父回合已结束：纠正仍停在 running 的脏状态 */
  settled?: boolean;
  onOpenTaskSession: (sessionId: string, titleHint?: string, seedUserPrompt?: string) => void;
  onOpenToolFile?: (target: AgentToolFileTarget) => void;
  onOpenBrowserUrl?: (url: string) => void;
};

const TASK_STEP_WINDOW = 3;

/** 当前工具是否命中指定工具名家族（前缀或子串匹配，兼容 pi/MCP 变体命名）。 */
function matchesToolFamily(tool: string, family: string[]): boolean {
  return family.some((name) => tool === name || tool.includes(name));
}

function normalizeText(value: unknown): string {
  return String(value ?? "").trim();
}

function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const rest = totalSeconds % 60;
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}

function ActivityDot({ active, error }: { active: boolean; error: boolean }) {
  return (
    <span
      className={cn(
        "mt-[5px] size-1.5 shrink-0 rounded-full",
        error && "bg-destructive",
        !error && active && "bg-foreground/70 animate-pulse",
        !error && !active && "bg-muted-foreground/40"
      )}
      aria-hidden
    />
  );
}

function summarizeTimeline(timeline: AgentDetailedPart[]): string {
  let reads = 0;
  let searches = 0;
  let tools = 0;
  for (const step of timeline) {
    if (normalizeText((step as { type?: string }).type) !== "toolCall") continue;
    tools += 1;
    const name = normalizeText((step as { toolName?: string }).toolName);
    if (name === "read") reads += 1;
    else if (name === "grep" || name === "find" || name === "ls" || name === "web_search" || name === "web_fetch") {
      searches += 1;
    }
  }
  const bits = [
    reads > 0 ? `${reads} 次读取` : "",
    searches > 0 ? `${searches} 次搜索` : "",
    tools > 0 && reads === 0 && searches === 0 ? `${tools} 个工具` : ""
  ].filter(Boolean);
  return bits.join("，");
}

function TaskStepWindowRow(props: {
  step: AgentDetailedPart;
  faded?: boolean;
  onOpenToolFile?: (target: AgentToolFileTarget) => void;
  onOpenBrowserUrl?: (url: string) => void;
  onOpenTaskSession: (sessionId: string, titleHint?: string, seedUserPrompt?: string) => void;
}) {
  const { faded = false, onOpenBrowserUrl, onOpenTaskSession, onOpenToolFile, step } = props;
  return (
    <div
      className={cn("min-w-0", faded && "pointer-events-none opacity-[0.28]")}
      aria-hidden={faded || undefined}
    >
      <AgentExecutionPartView
        part={step}
        shellToolPartsExpanded={false}
        editToolPartsExpanded={false}
        listItem
        onOpenToolFile={onOpenToolFile || (() => undefined)}
        onOpenBrowserUrl={onOpenBrowserUrl}
        onOpenTaskSession={onOpenTaskSession}
      />
    </div>
  );
}

export function SubagentRunCard({
  part,
  listItem = false,
  siblingParts = [],
  settled = false,
  onOpenTaskSession,
  onOpenToolFile,
  onOpenBrowserUrl
}: SubagentRunCardProps) {
  const input = ((part as { input?: Record<string, unknown> }).input || {}) as Record<string, unknown>;
  const details = ((part as { details?: Record<string, unknown> }).details || {}) as Record<string, unknown>;
  const batchTasks = Array.isArray(input.tasks)
    ? input.tasks
    : Array.isArray(details.tasks)
      ? details.tasks
      : null;
  // 真批并行（>1）父壳：有分卡则不渲染；无分卡时只留一行摘要。
  // 单元素 tasks[] 不当父壳，走下方正常子任务卡。
  const hasIndexedChildren = siblingParts.some((candidate) => {
    const id =
      normalizeText((candidate as { toolCallId?: string }).toolCallId)
      || normalizeText((candidate as { id?: string }).id);
    const parentId =
      normalizeText((part as { toolCallId?: string }).toolCallId)
      || normalizeText((part as { id?: string }).id);
    return Boolean(parentId && id.startsWith(`${parentId}:`));
  });
  if (batchTasks && batchTasks.length > 1) {
    if (hasIndexedChildren) return null;
    const status = normalizeText((part as { status?: string }).status).toLowerCase();
    const running = status === "running" || status === "pending";
    const isError = Boolean((part as { isError?: boolean }).isError) || status === "error";
    return (
      <div
        className={cn(
          "flex min-w-0 items-center gap-2 overflow-hidden py-0.5 text-xs text-muted-foreground",
          listItem && "pl-0"
        )}
      >
        <ActivityDot active={running && !settled} error={isError || (settled && running)} />
        <span className="min-w-0 flex-1 truncate">
          批并行 {batchTasks.length} 个子任务
          {isError || (settled && running) ? " · 有失败" : settled || status === "completed" ? " · 已汇总" : ""}
        </span>
      </div>
    );
  }
  const status = normalizeText((part as { status?: string }).status).toLowerCase();
  const subagentStatus = normalizeText((part as { subagentStatus?: string }).subagentStatus).toLowerCase()
    || status;
  const rawRunning =
    subagentStatus === "running"
    || subagentStatus === "pending"
    || status === "running"
    || status === "pending";
  const isError =
    Boolean((part as { isError?: boolean }).isError)
    || subagentStatus === "failed"
    || subagentStatus === "aborted"
    || subagentStatus === "error"
    || status === "error";
  // 父回合结束后若仍标 running，按失败/中断展示，避免「已完成」组里挂着「进行中」。
  // 但 status 已是 completed 时（tool.completed / settle 已落盘），不要再因过期的
  // subagentStatus=running 误标「中断/任务失败」。
  const running = rawRunning && !settled && status !== "completed";
  const interrupted = rawRunning && settled && !isError && status !== "completed";
  const completed = !running && !isError && !interrupted
    && (subagentStatus === "completed" || status === "completed" || settled);

  const description = resolveTaskCardTitle(part, siblingParts) || "子任务";
  const subagentType =
    normalizeText((part as { subagentType?: string }).subagentType)
    || normalizeText(input.subagent_type)
    || "plan";
  const prompt =
    normalizeText((part as { subagentPrompt?: string }).subagentPrompt)
    || normalizeText(input.prompt)
    || "";
  const childSessionId =
    normalizeText((part as { childSessionId?: string }).childSessionId)
    || normalizeText(details.childSessionId);
  const summary =
    normalizeText((part as { summary?: string }).summary)
    || ((completed || isError || interrupted)
      ? normalizeText((part as { output?: string }).output)
      : "");
  const toolCount = Number(
    (part as { toolCount?: number }).toolCount
      ?? details.toolCount
      ?? 0
  ) || 0;
  const reportedElapsedMs = Number(
    (part as { elapsedMs?: number }).elapsedMs
      ?? details.elapsedMs
      ?? 0
  ) || 0;
  const startedAtMs = Number(
    (part as { startedAtMs?: number }).startedAtMs
      ?? details.startedAtMs
      ?? 0
  ) || 0;
  const currentToolName = normalizeText((part as { currentToolName?: string }).currentToolName);
  const childPhase = normalizeText((part as { childPhase?: string }).childPhase);
  const timeline = Array.isArray((part as { timeline?: AgentDetailedPart[] }).timeline)
    ? ((part as { timeline: AgentDetailedPart[] }).timeline)
    : [];
  const toolSteps = timeline.filter((step) => normalizeText((step as { type?: string }).type) === "toolCall");
  const childTodos = useMemo(() => {
    for (let i = toolSteps.length - 1; i >= 0; i -= 1) {
      const todos = readAgentTodosFromPart(toolSteps[i]);
      if (todos.length > 0) return todos;
    }
    return [] as AgentTodoItem[];
  }, [toolSteps]);

  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fallbackStartedAtRef = useRef(0);

  // 运行中每秒刷新耗时（progress 只在工具切换时推 elapsed，中间会卡住）。
  useEffect(() => {
    if (!running) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (running && startedAtMs <= 0 && fallbackStartedAtRef.current <= 0) {
    fallbackStartedAtRef.current = Date.now() - Math.max(0, reportedElapsedMs);
  }
  const effectiveStartedAt = startedAtMs > 0 ? startedAtMs : fallbackStartedAtRef.current;
  const elapsedMs = running
    ? Math.max(reportedElapsedMs, effectiveStartedAt > 0 ? nowMs - effectiveStartedAt : 0)
    : reportedElapsedMs;

  // 窗口：最新 3 条可交互；再早 1 条淡出占位，不写「更早 N 步」
  const windowSteps = toolSteps.slice(-TASK_STEP_WINDOW);
  const fadedStep =
    toolSteps.length > TASK_STEP_WINDOW
      ? toolSteps[toolSteps.length - TASK_STEP_WINDOW - 1]
      : null;

  const statusLabel = isError
    ? "失败"
    : interrupted
      ? "中断"
      : running
        ? "进行中"
        : "完成";
  // 标签层：描述 · 当前工具（中文映射，对齐移动端）；展开区不再单独写「正在执行」。
  // 无任何子事件时的运行态 = 等模型首响应（TTFT 阶段），持续可见而非空标题。
  const waitingFirstResponse = running && toolSteps.length === 0 && !currentToolName;
  // 图标随当前事件类型切换（对照主流 SEGMENT_ORB_STATES 的段头映射粒度）：
  // 检索/读取 → searching；命令执行 → working；写文件 → shaping；
  // 模型响应（思考/推理）→ solving；TTFT 等首响应 → connecting；兜底 working。
  const orbState: OrbState = useMemo(() => {
    if (!running) return "working";
    if (waitingFirstResponse) return "connecting";
    if (childPhase === "responding" && !currentToolName) return "solving";
    const tool = currentToolName.toLowerCase();
    if (!tool) return "working";
    if (matchesToolFamily(tool, ["read", "grep", "find", "ls", "glob", "web_fetch", "web_search", "asset_search", "asset_context", "asset_trace", "xdev", "lsp"])) {
      return "searching";
    }
    if (matchesToolFamily(tool, ["edit", "write", "hashline_edit", "patch", "apply"])) {
      return "shaping";
    }
    if (matchesToolFamily(tool, ["todowrite", "todo", "notebook", "memory"])) {
      return "composing";
    }
    return "working";
  }, [childPhase, currentToolName, running, waitingFirstResponse]);
  const titlePreview = useMemo(() => {
    const rawLive = running
      ? (currentToolName || (childPhase === "responding" ? "模型响应中" : ""))
      : "";
    const liveTool =
      rawLive && rawLive !== "模型响应中" ? toolDisplayName(rawLive) : rawLive;
    const phaseLabel = waitingFirstResponse ? "等待模型响应" : liveTool;
    if (phaseLabel && description && description !== phaseLabel) {
      return `${description} · ${phaseLabel}`;
    }
    if (phaseLabel) return phaseLabel;
    return description;
  }, [childPhase, currentToolName, description, running, waitingFirstResponse]);

  const metaLine = useMemo(() => {
    const explored = summarizeTimeline(timeline);
    const bits = [
      subagentType,
      explored || (toolCount > 0 ? `${toolCount} 个工具` : ""),
      formatElapsed(elapsedMs)
    ].filter(Boolean);
    // TTFT 阶段不再追加「无响应 Xs」：base 已含总耗时，二次计时只会重复同一数字。
    return bits.join(" · ");
  }, [subagentType, timeline, toolCount, elapsedMs]);

  const taskLabel = isError || interrupted ? "任务失败" : "任务";

  return (
    <TraceCollapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        "min-w-0 max-w-full",
        listItem ? "py-0.5" : "py-1"
      )}
    >
      <TraceCollapsibleTrigger
        className={cn(
          "min-w-0 max-w-full",
          listItem ? "py-1" : "py-1.5"
        )}
      >
        {/* 官方 Subagent 形状:图标=状态(转圈/绿勾/红叹号),running 时标题 shimmer。 */}
        <TraceLine status={isError || interrupted ? "error" : running ? "running" : undefined}>
          <TraceIcon>
            {isError || interrupted ? (
              <CircleAlertIcon />
            ) : running ? (
              <ThinkingOrb state={orbState} size={20} theme="auto" className="size-4" />
            ) : (
              <CircleCheckIcon />
            )}
          </TraceIcon>
          <TraceTitle>{titlePreview}</TraceTitle>
          {statusLabel || metaLine ? (
            <TraceDescription className="shrink-0 text-[11px]">
              {[statusLabel, metaLine].filter(Boolean).join(" · ")}
            </TraceDescription>
          ) : null}
          {/* 入口前置：标题行右侧直达「查看」子会话（不必展开 + 翻底）。
              点击 stopPropagation 隔离，不干扰折叠触发。 */}
          {childSessionId ? (
            <button
              type="button"
              className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={(event) => {
                event.stopPropagation();
                // 把卡片里已知的完整 prompt 一起带入抽屉：运行中 pi 尚未落盘 user 消息，
                // 抽屉用种子气泡先展示提问，结束后由历史对账替换。
                onOpenTaskSession(childSessionId, description, prompt);
              }}
              title="在纸张视图中查看子会话"
            >
              查看
            </button>
          ) : null}
        </TraceLine>
      </TraceCollapsibleTrigger>

      <AnimatedCollapsibleContent open={open}>
        <CollapsibleContent forceMount>
          {/* 与标题文字列对齐，无边框/底色/滚动；步骤区定高避免顶抖 */}
          <div className="flex min-w-0 max-w-md gap-2 pb-1">
            <span className="w-[28px] shrink-0" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
              {/* 官方 Details:任务描述置顶,类型用 Badge。 */}
              {prompt ? (
                <div className="flex flex-wrap items-start gap-1.5">
                  <Badge
                    variant="secondary"
                    className="mt-0.5 shrink-0 rounded-full px-2 py-0 text-[10px] font-medium normal-case tracking-normal"
                  >
                    {subagentType}
                  </Badge>
                  <span
                    className="min-w-0 flex-1 overflow-hidden whitespace-pre-wrap break-words text-[11px] leading-4 text-muted-foreground/90 [-webkit-box-orient:vertical] [-webkit-line-clamp:2] [display:-webkit-box]"
                    title={prompt}
                  >
                    {prompt}
                  </span>
                </div>
              ) : null}
              {summary && summary !== description ? (
                // 失败/中断时错误原因直接醒目展示（看门狗超时文案、abort 原因），
                // 不与正常完成摘要混用同一弱化样式。
                <div
                  className={cn(
                    "text-[12.5px] leading-5",
                    (isError || interrupted)
                      ? "rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-destructive"
                      : "text-muted-foreground"
                  )}
                >
                  <MarkdownLite source={summary} />
                </div>
              ) : null}

              {childTodos.length > 0 ? (
                <div className="flex flex-col gap-0.5 text-[11px] leading-4 text-muted-foreground">
                  {childTodos.map((todo) => (
                    <div key={todo.id} className="flex min-w-0 items-start gap-1.5">
                      <span className="mt-0.5 shrink-0">
                        {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "●" : "○"}
                      </span>
                      <span className={cn("min-w-0 truncate", todo.status === "completed" && "line-through opacity-70")}>
                        {todo.content}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="flex h-[88px] min-w-0 flex-col justify-end gap-0.5 overflow-hidden">
                {fadedStep ? (
                  <TaskStepWindowRow
                    key={`fade:${normalizeText((fadedStep as { id?: string }).id) || "step"}`}
                    step={fadedStep}
                    faded
                    onOpenToolFile={onOpenToolFile}
                    onOpenBrowserUrl={onOpenBrowserUrl}
                    onOpenTaskSession={onOpenTaskSession}
                  />
                ) : null}
                {windowSteps.map((step, index) => {
                  const key = normalizeText((step as { id?: string }).id) || `step-${index}`;
                  return (
                    <TaskStepWindowRow
                      key={key}
                      step={step}
                      onOpenToolFile={onOpenToolFile}
                      onOpenBrowserUrl={onOpenBrowserUrl}
                      onOpenTaskSession={onOpenTaskSession}
                    />
                  );
                })}
                {windowSteps.length === 0 && !summary && childTodos.length === 0 ? (
                  <div className="py-0.5 text-[11px] text-muted-foreground/70">
                    {running ? "等待子任务步骤…" : "暂无执行步骤"}
                  </div>
                ) : null}
                {waitingFirstResponse ? (
                  <div className="flex items-center gap-1.5 pb-0.5 text-[11px] text-muted-foreground/70">
                    <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-foreground/50" aria-hidden />
                    <span>正在等待模型首个响应</span>
                  </div>
                ) : null}
              </div>

            </div>
          </div>
        </CollapsibleContent>
      </AnimatedCollapsibleContent>
    </TraceCollapsible>
  );
}
