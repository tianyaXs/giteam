/**
 * 子会话轻量阅读区：填充右栏 childSession 页签，不覆盖主会话。
 * - 子会话只读，不提供输入与主列表切换
 * - 事件渲染复用主会话 AssistantTimeline 分组管线
 * - 头部仅保留状态标识；页签本身承担打开/关闭
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Lenis from "lenis";

import { Bot } from "lucide-react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import { Skeleton } from "../ui/skeleton";
import { MarkdownLite } from "../common/MarkdownLite";
import { AssistantTimeline } from "./AgentMessageStream";
import type { AgentToolFileTarget } from "./AgentExecutionPartView";
import type { AgentAssistantRenderGroup } from "../../lib/agentParts";
import { buildAgentAssistantRenderGroups } from "../../lib/agentParts";
import type { AgentChatMessage, AgentDetailedMessage, AgentDetailedPart } from "../../lib/agentSessions";

export type ChildSessionPanelState = {
  sessionId: string;
  title: string;
  messages: AgentChatMessage[];
  detailsById: Record<string, AgentDetailedMessage>;
  livePartsByMessageId: Record<string, AgentDetailedPart[]>;
  /**
   * 运行中种子提问：pi 内核 run 结束才把 user 消息落 history，运行中拿不到。
   * 由 subagent.started 从父 task 的 prompt 种入，真实 user 消息加载到后丢弃。
   */
  seedUserPrompt?: string;
  loaded: boolean;
  loading: boolean;
  error: string;
};

type ChildSessionPanelProps = {
  state: ChildSessionPanelState;
  onOpenToolFile?: (target: AgentToolFileTarget) => void;
  onOpenBrowserUrl?: (url: string) => void;
  showReasoningSummaries?: boolean;
  /** 思考流式进行中（reasoning.delta 未收口）：驱动外层段卡思考动效；思考行自身不画图标。 */
  reasoningStreaming?: boolean;
};

/** 段卡 orb 状态映射：与主会话 SEGMENT_ORB_STATES 同源（子面板头部随主导工具实时切换）。 */
const CHILD_PANEL_ORB_STATES: Record<string, OrbState> = {
  "思考": "solving",
  "探索": "searching",
  "查询": "searching",
  "浏览": "searching",
  "回忆": "searching",
  "运行": "working",
  "编辑": "shaping",
  "执行子任务": "shaping",
  "记录": "composing",
  "重试": "solving",
  "执行": "working"
};

function latestToolName(parts: AgentDetailedPart[]): string {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (String(part.type || "") !== "toolCall") continue;
    const name = String((part as { toolName?: string }).toolName || "").trim();
    if (name) return name;
  }
  return "";
}

function partIsRunning(part: AgentDetailedPart): boolean {
  const status = String((part as { status?: string }).status || "").toLowerCase();
  return status === "running" || status === "pending" || status === "deciding";
}

function partText(part: AgentDetailedPart): string {
  const direct = String((part as { text?: string }).text || "");
  return direct
    || String((part as { content?: string }).content || "")
    || String((part as { output?: string }).output || "");
}

export function ChildSessionPanel({
  state,
  onOpenBrowserUrl,
  onOpenToolFile,
  showReasoningSummaries = false,
  reasoningStreaming = false
}: ChildSessionPanelProps) {
  // 面板头部状态：子会话里还有 running/pending 工具即视为执行中（随事件实时切换）。
  // orb 状态取最后一个工具的语义（读写/搜索/编辑/子任务…），无工具时退 working。
  // 思考流式没有 running 工具，由 reasoningStreaming 补位，保证段卡思考动效照常转。
  const panelBusy = useMemo(() => {
    let busy = reasoningStreaming;
    let latestTool = "";
    for (const message of state.messages) {
      const detail = state.detailsById[message.id];
      const parts = Array.isArray(detail?.parts) ? (detail.parts as AgentDetailedPart[]) : [];
      for (const part of parts) {
        if (partIsRunning(part)) busy = true;
        if (String(part.type || "") === "toolCall") {
          const name = String((part as { toolName?: string }).toolName || "").trim();
          if (name) latestTool = name;
        }
      }
    }
    // 思考进行中且无工具事件时，段头动效统一走 solving（思考态）。
    return { busy, orbState: (busy && CHILD_PANEL_ORB_STATES[latestTool]) || (busy ? "solving" : "working") as OrbState };
  }, [state.messages, state.detailsById, reasoningStreaming]);

  // 助手 parts 汇总（保持消息时序）：供 AssistantTimeline 分组渲染。
  const assistantPartsByMessage: Array<{ messageId: string; parts: AgentDetailedPart[] }> = [];
  for (const message of state.messages) {
    if (message.role !== "assistant") continue;
    const detail = state.detailsById[message.id];
    const parts = Array.isArray(detail?.parts) ? (detail.parts as AgentDetailedPart[]) : [];
    if (parts.length === 0) {
      const content = (message.content || "").trim();
      if (content) {
        assistantPartsByMessage.push({
          messageId: message.id,
          parts: [{ id: `assistant-text:${message.id}`, type: "text", text: message.content }]
        });
      }
      continue;
    }
    assistantPartsByMessage.push({ messageId: message.id, parts });
  }

  const hasContent = state.loading
    || Boolean(state.error)
    || assistantPartsByMessage.length > 0;

  // 段卡折叠状态必须用 state：ref 变更不触发重渲染，点击展开/收起会视觉无效。
  // stableKey 稳定，流式重渲染不会丢用户手动展开/收起的意图。
  const [timelineOpenState, setTimelineOpenState] = useState<Record<string, boolean>>({});

  // 主会话同款惯性滚动：wrapper+content 就绪后挂 Lenis；内容为空时先卸载，
  // 避免对旧 limit 做动画；prefers-reduced-motion 不启用。
  const scrollerElRef = useRef<HTMLDivElement | null>(null);
  const contentElRef = useRef<HTMLDivElement | null>(null);
  const lenisRef = useRef<Lenis | null>(null);

  // 贴底意图账本：主会话同款思路——程序化写滚动记账 observedTop，
  // 与当前 scrollTop 有偏差才认定是读者上滚，取消追底；拉回底部自动恢复。
  const stickToBottomRef = useRef(true);
  const observedTopRef = useRef(0);
  const writingScrollRef = useRef(false);
  const panelBusyRef = useRef(false);
  panelBusyRef.current = panelBusy.busy;

  const pinToBottomImpl = (immediate = true) => {
    const sc = scrollerElRef.current;
    if (!sc) return;
    writingScrollRef.current = true;
    try {
      const lenis = lenisRef.current;
      if (lenis) {
        lenis.resize();
        lenis.scrollTo(sc.scrollHeight, { immediate });
        observedTopRef.current = lenis.actualScroll;
      } else {
        sc.scrollTop = sc.scrollHeight;
        observedTopRef.current = sc.scrollTop;
      }
      stickToBottomRef.current = true;
    } finally {
      writingScrollRef.current = false;
    }
  };
  useLayoutEffect(() => {
    if (!hasContent) return;
    const wrapper = scrollerElRef.current;
    const content = contentElRef.current;
    if (!wrapper || !content) return;

    const reduceMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let lenis: Lenis | null = null;

    const setupLenis = () => {
      lenis?.destroy();
      lenis = null;
      lenisRef.current = null;
      if (reduceMotionQuery?.matches) return;
      lenis = new Lenis({
        wrapper,
        content,
        eventsTarget: wrapper,
        smoothWheel: true,
        syncTouch: false,
        lerp: 0.075,
        wheelMultiplier: 1.35,
        orientation: "vertical",
        gestureOrientation: "vertical",
        allowNestedScroll: true,
        autoRaf: true,
        overscroll: false
      });
      lenisRef.current = lenis;
      lenis.resize();
    };

    setupLenis();

    // 读者意图识别：程序化贴底写入不记账为上滚；用户滚离底部(>24px)暂停追底，
    // 滚回底部自动恢复——流式期间随时可以回看历史，不打架。
    const onScroll = () => {
      const sc = scrollerElRef.current;
      if (!sc) return;
      const floor = Math.max(0, sc.scrollHeight - sc.clientHeight);
      if (writingScrollRef.current) {
        observedTopRef.current = sc.scrollTop;
        return;
      }
      const movedByReader = Math.abs(sc.scrollTop - Math.min(observedTopRef.current, floor)) > 0.5;
      if (!movedByReader) return;
      stickToBottomRef.current = floor - sc.scrollTop <= 24;
    };
    wrapper.addEventListener("scroll", onScroll, { passive: true });

    // 内容增高（新步骤/正文流式增长）时追底；仅在 busy + 未被读者取消时钉。
    const onResize = () => {
      lenisRef.current?.resize();
      if (panelBusyRef.current && stickToBottomRef.current) pinToBottomImpl(true);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    ro?.observe(content);

    return () => {
      reduceMotionQuery?.removeEventListener?.("change", setupLenis);
      wrapper.removeEventListener("scroll", onScroll);
      ro?.disconnect();
      lenis?.destroy();
      if (lenisRef.current === lenis) lenisRef.current = null;
    };
  }, [hasContent, state.sessionId]);

  // 子会话切换/内容装载后重新读取滚动 limit，避免 Lenis 持有旧容器尺寸。
  useEffect(() => {
    const id = window.requestAnimationFrame(() => lenisRef.current?.resize());
    return () => window.cancelAnimationFrame(id);
  }, [state.sessionId, state.messages.length, state.loading, state.error]);

  // 销毁子面板时停止 Lenis 的 raf 循环。
  useEffect(() => () => lenisRef.current?.destroy(), []);

  // 运行中内容增长追底：React 提交后把视口钉到底部（ResizeObserver 兜高度竞态）。
  const firstContentKeyRef = useRef("");
  useLayoutEffect(() => {
    const key = `${state.sessionId}:${assistantPartsByMessage.length}:${rows.length}`;
    const isNewSession = firstContentKeyRef.current.split(":")[0] !== state.sessionId;
    firstContentKeyRef.current = key;
    if (isNewSession || (panelBusy.busy && stickToBottomRef.current)) {
      pinToBottomImpl(true);
    }
  });

  // busy→idle：段卡自动收起高度回缩，追底意图保留时钉一次终态位置（多帧收敛）。
  const prevBusyRef = useRef(false);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = panelBusy.busy;
    if (!wasBusy || panelBusy.busy || !stickToBottomRef.current) return;
    const timers = [0, 80, 200].map((ms) => window.setTimeout(() => {
      if (stickToBottomRef.current) pinToBottomImpl(true);
    }, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [panelBusy.busy]);

  // 分组渲染：复用主会话同款 AssistantTimeline 段卡管线（思考/探索/运行/编辑合并语义一致）。
  const assistantGroups: AgentAssistantRenderGroup[] = assistantPartsByMessage.flatMap(
    ({ parts }) => buildAgentAssistantRenderGroups(parts, { liftProcessParts: false })
  );

  const rows: Array<{ key: string; part: AgentDetailedPart }> = [];
  // 运行中种子提问：仅当历史快照尚无真实 user 消息时渲染（加载到真实提问后自动消失）。
  const seedPrompt = state.seedUserPrompt?.trim() || "";
  const hasRealUserMessage = state.messages.some((message) => message.role === "user");
  if (seedPrompt && !hasRealUserMessage) {
    rows.push({
      key: "user:seed-prompt",
      part: {
        id: "user:seed-prompt",
        type: "text",
        text: seedPrompt
      } as AgentDetailedPart
    });
  }
  for (const message of state.messages) {
    if (message.role === "user") {
      rows.push({
        key: `user:${message.id}`,
        part: {
          id: `user:${message.id}`,
          type: "text",
          text: message.content || ""
        } as AgentDetailedPart
      });
      continue;
    }
  }


  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 pb-2">
        <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-foreground">{state.title}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {panelBusy.busy ? "子任务执行中 · 事件实时同步" : "子任务会话"}
          </p>
        </div>
      </header>
      <div
        ref={scrollerElRef}
        className="gt-hidden-scrollbar min-h-0 flex-1 overflow-y-auto"
      >
        <div ref={contentElRef} className="min-w-0">
          {state.loading ? (
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ) : state.error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              子会话加载失败：{state.error}
            </div>
          ) : rows.length === 0 && assistantPartsByMessage.length === 0 ? (
            <div className="text-sm text-muted-foreground">子会话暂无可展示的事件。</div>
          ) : (
            <div className="flex min-w-0 flex-col gap-3">
              {/* 用户消息气泡：主会话同款形态，且不进段卡分组 */}
              {rows.filter((row) => row.key.startsWith("user:")).map((row) => (
                <div
                  key={row.key}
                  className="ml-auto max-w-[80%] rounded-xl bg-muted px-3 py-2 text-sm text-foreground"
                >
                  <MarkdownLite source={partText(row.part)} />
                </div>
              ))}
              {assistantGroups.length > 0 ? (
                <AssistantTimeline
                  stableKey={`child-panel:${state.sessionId}`}
                  isStreaming={panelBusy.busy}
                  timelineGroups={assistantGroups}
                  timelineOpenState={timelineOpenState}
                  setTimelineOpenState={setTimelineOpenState}
                  showReasoningSummaries={showReasoningSummaries}
                  // 子会话思考行只要文字内容：图标交给面板头部与外层段卡动效表达。
                  reasoningShowIcon={false}
                  shellToolPartsExpanded={false}
                  editToolPartsExpanded={false}
                  onOpenTaskSession={() => undefined}
                  onOpenToolFile={onOpenToolFile || (() => undefined)}
                  onOpenBrowserUrl={onOpenBrowserUrl}
                  renderMarkdown={(source, streaming) => (
                    <MarkdownLite source={source} streaming={streaming} />
                  )}
                />
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
