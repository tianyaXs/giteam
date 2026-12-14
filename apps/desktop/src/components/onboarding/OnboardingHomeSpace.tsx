import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FolderOpen, ShieldQuestion } from "lucide-react";
import { Button } from "../ui/button";
import { AgentMessageStream } from "../agent/AgentMessageStream";
import type { AgentChatMessage, AgentDetailedMessage, AgentDetailedPart, AgentTodoItem } from "../../lib/agentSessions";
import type { AgentThinkingLevel } from "../../lib/agentComposerSettings";
import { DeepAgentComposer } from "../deep-agent-composer/DeepAgentComposer";
import {
  fromDeepAgentPermissionPreset,
  fromDeepAgentThinking,
  readHostThemeTokens,
  toDeepAgentPermission,
  toDeepAgentThinking
} from "../deep-agent-composer/bridge";
import { FullAccessRiskDialog } from "../agent/FullAccessRiskDialog";
import { chatContentLeftCss, NAVIGATOR_WIDTH_RAIL } from "../agent/AgentChatFrame";
import type { DeepAgentComposerOptions } from "../deep-agent-composer/DeepAgentComposerEngine";
import { describePermissionInteraction, type AgentPermissionReply, type PermissionInteraction } from "../../lib/agentPermissions";
import type { QuestionAnswer, QuestionRequest } from "../../lib/types";
import type { AppText } from "../../lib/generalSettings";
import { AgentTodoProgressCard } from "../agent/AgentTodoProgressCard";
import { QuestionDock } from "../QuestionDock";
import { cn } from "../../lib/utils";
import type { AgentPermissionPreset } from "../../lib/agentPermissionPresets";
import type { CSSProperties } from "react";

type OnboardingHomeSpaceProps = {
  /** 认识会话完整消息流（user 提问 + assistant 回答按时间序呈现）。 */
  messages: AgentChatMessage[];
  /** 与对话视图同一套渲染裁剪（空正文/错误行过滤）。 */
  renderedMessages: AgentChatMessage[];
  sessionLoading: boolean;
  activeSessionId: string;
  activeStreamingAssistantId: string;
  activeSessionBusy: boolean;
  serverMessageIdByLocalId: Record<string, string>;
  detailsByMessageId: Record<string, AgentDetailedMessage | null>;
  livePartsByServerMessageId: Record<string, AgentDetailedPart[]>;
  detailsLoadingByMessageId: Record<string, boolean>;
  detailsErrorByMessageId: Record<string, string>;
  showReasoningSummaries: boolean;
  shellToolPartsExpanded: boolean;
  editToolPartsExpanded: boolean;
  /** 外部强制贴底（发送时递增）；与对话视图共用同一信号。 */
  stickResetSignal?: number;
  text: AppText;
  /** 准备阶段 todo 计划（空且未 done = 访谈收束的空档）。 */
  todos: AgentTodoItem[];
  todoProgress: { total: number; active: AgentTodoItem | null; done: number };
  /** 认识会话已收束：历史保留，稍候补一个「导入工作空间」入口。 */
  completed: boolean;
  /** 完成卡的一次性反馈（如导入完成提示）；空 = 不显示。 */
  notice?: string;
  /** 准备完成后收起对话空间、回首页（首页会出现「初次相识」纸张卡）；准备段不需要。 */
  onContinue?: () => void;
  onImportWorkspace: () => void;
  /** 未收束时输入框可用：准备阶段也保持对话，可以插话或追问。 */
  onSend: (text: string) => void;
  /** busy 时发送按钮转为停止当前回合；与正常会话同一语义。 */
  onStop: () => void;
  /** agent 通过 question 工具发起的结构化提问（环境预装确认、开始工作确认等）。 */
  activeQuestions: QuestionRequest[];
  onReplyQuestion: (requestId: string, answers: QuestionAnswer[]) => void;
  onDismissQuestion: (requestId: string) => void;
  /** 待审批的命令授权：准备阶段安装环境时必须可见，否则会静默卡住。 */
  permissions: PermissionInteraction[];
  onReplyPermission: (requestId: string, reply: AgentPermissionReply) => void;
  /** 与对话模块输入框同源：模型/思考档/权限三项跟随同一套宿主状态。 */
  configuredModels: string[];
  activeModel: string;
  onApplyModel: (modelRef: string) => void;
  activeThinkingLevel: AgentThinkingLevel;
  thinkingLevelOptions: AgentThinkingLevel[];
  onApplyThinkingLevel: (level: AgentThinkingLevel) => void;
  permissionPreset: AgentPermissionPreset;
  onApplyPermissionPreset: (preset: AgentPermissionPreset) => void;
};

/** 全局 spring 曲线，与首页其它动效一致。 */
const spaceSpring = { type: "spring" as const, stiffness: 340, damping: 34, mass: 0.9 };

/** 「准备完成 → 导入入口」的呼吸间隔：等总结流完、读得过来，再收起。 */
const COMPLETION_CALM_MS = 2600;

/** 首页认识/准备段与对话视图同源：消息流用 AgentMessageStream，输入框用 DeepAgentComposer。 */

/**
 * 认识完成后的首页形态：对话式空间，而不是画廊。
 * - preparing：访谈历史 + 右侧 todo 进度侧栏（与正常会话 sideRail 同位）；
 * - done：访谈历史 + 「导入工作空间」入口（环境就绪后的第一个动作）。
 * 历史问答始终在场：这是「AI 认识你」的记录，也是后续工作的上下文起点。
 */
export function OnboardingHomeSpace({
  messages,
  renderedMessages,
  sessionLoading,
  activeSessionId,
  activeStreamingAssistantId,
  activeSessionBusy,
  serverMessageIdByLocalId,
  detailsByMessageId,
  livePartsByServerMessageId,
  detailsLoadingByMessageId,
  detailsErrorByMessageId,
  showReasoningSummaries,
  shellToolPartsExpanded,
  editToolPartsExpanded,
  stickResetSignal,
  text,
  todos,
  todoProgress,
  completed,
  notice,
  onContinue,
  onImportWorkspace,
  onSend,
  onStop,
  activeQuestions,
  onReplyQuestion,
  onDismissQuestion,
  permissions,
  onReplyPermission,
  configuredModels,
  activeModel,
  onApplyModel,
  activeThinkingLevel,
  onApplyThinkingLevel,
  thinkingLevelOptions,
  permissionPreset,
  onApplyPermissionPreset
}: OnboardingHomeSpaceProps) {
  const preparing = todos.length > 0;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // 完成后的动态收起：done 落地不立刻收，等总结读完（COMPLETION_CALM_MS）再收起进度卡、
  // 浮现导入入口。unmount 清理避免陈旧 timer 误触发。
  const [importReady, setImportReady] = useState(false);
  useEffect(() => {
    if (!completed) {
      setImportReady(false);
      return;
    }
    const timer = window.setTimeout(() => setImportReady(true), COMPLETION_CALM_MS);
    return () => window.clearTimeout(timer);
  }, [completed]);

  const visibleMessages = useMemo(
    () => renderedMessages.filter((message) => message.content.trim().length > 0),
    [renderedMessages]
  );

  // 与对话模块同一套主题 token 同步：引擎渲染在 Shadow DOM，依赖宿主注入。
  const [themeTokens, setThemeTokens] = useState<Record<string, string>>(() => readHostThemeTokens());
  useEffect(() => {
    const syncTheme = () => setThemeTokens(readHostThemeTokens());
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"]
    });
    return () => observer.disconnect();
  }, []);

  // 完全访问确认复用对话模块同一张 Dialog，避免 onboarding 再做一套确认交互。
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false);
  const fullAccessResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const settleFullAccessConfirm = (ok: boolean) => {
    setFullAccessConfirmOpen(false);
    const resolve = fullAccessResolverRef.current;
    fullAccessResolverRef.current = null;
    resolve?.(ok);
  };
  const requestFullAccessConfirm = () =>
    new Promise<boolean>((resolve) => {
      fullAccessResolverRef.current?.(false);
      fullAccessResolverRef.current = resolve;
      setFullAccessConfirmOpen(true);
    });

  const models = configuredModels.length > 0 ? configuredModels : activeModel ? [activeModel] : [];
  const empty = visibleMessages.length === 0 && !completed;

  // AgentMessageStream 的 scrollerRef 接的是滚动容器本身；滚动结构与对话视图同源
  // （Lenis 惯性），unmount/分支切换时置空，避免残留已卸载节点。
  const bindStreamScroller = (node: HTMLElement | Window | null) => {
    scrollerRef.current = node instanceof HTMLDivElement ? node : null;
    return () => { scrollerRef.current = null; };
  };

  const stream = (
    <AgentMessageStream
      sessionLoading={sessionLoading}
      activeSessionId={activeSessionId}
      messages={messages}
      renderedMessages={renderedMessages}
      activeStreamingAssistantId={activeStreamingAssistantId}
      turnManifest={{}}
      activeSessionBusy={activeSessionBusy}
      serverMessageIdByLocalId={serverMessageIdByLocalId}
      detailsByMessageId={detailsByMessageId}
      livePartsByServerMessageId={livePartsByServerMessageId}
      detailsLoadingByMessageId={detailsLoadingByMessageId}
      detailsErrorByMessageId={detailsErrorByMessageId}
      showReasoningSummaries={showReasoningSummaries}
      shellToolPartsExpanded={shellToolPartsExpanded}
      editToolPartsExpanded={editToolPartsExpanded}
      scrollerRef={bindStreamScroller}
      onStartReached={() => {}}
      onAtBottomChange={() => {}}
      onRangeChanged={() => {}}
      stickResetSignal={stickResetSignal}
      text={text}
      onOpenTaskSession={() => {}}
      onOpenWorkspacePath={() => {}}
      onOpenToolFile={() => {}}
      onPreviewImageGroup={() => {}}
      onCopyAttachmentUri={() => {}}
      onOpenAttachment={() => {}}
    />
  );

  const composerOptions = useMemo<DeepAgentComposerOptions>(() => ({
    models,
    selectedModel: activeModel || models[0],
    value: toDeepAgentThinking(activeThinkingLevel),
    busy: activeSessionBusy,
    stopping: false,
    disabled: !activeModel && models.length === 0,
    placeholder: "继续沟通",
    themeTokens,
    permission: toDeepAgentPermission(permissionPreset),
    onModelChange: (model) => {
      if (model) onApplyModel(model);
    },
    onValueChange: (value) => {
      onApplyThinkingLevel(fromDeepAgentThinking(value, thinkingLevelOptions));
    },
    onPermissionChange: (permission) => {
      const nextPreset = fromDeepAgentPermissionPreset(permission);
      if (nextPreset === permissionPreset) return;
      onApplyPermissionPreset(nextPreset);
    },
    requestFullAccessConfirm,
    onStop: () => onStop(),
    onSubmit: (message) => {
      const text = String(message.text || "").trim();
      if (message.model && message.model !== activeModel) onApplyModel(message.model);
      if (message.thinking) {
        onApplyThinkingLevel(fromDeepAgentThinking(message.thinking, thinkingLevelOptions));
      }
      const nextPreset = fromDeepAgentPermissionPreset(message.permission);
      if (nextPreset !== permissionPreset) onApplyPermissionPreset(nextPreset);
      if (!text) return;
      onSend(text);
    }
  }), [
    activeModel,
    activeSessionBusy,
    activeThinkingLevel,
    models,
    onApplyModel,
    onApplyThinkingLevel,
    onApplyPermissionPreset,
    onStop,
    onSend,
    permissionPreset,
    themeTokens,
    thinkingLevelOptions
  ]);

  const composer = (
    // 与正常会话 footer 同构：左缘消费 --chat-content-left，输入框列随消息流同漂。
    // 输入控件本体就是对话模块的 DeepAgentComposer，样式、模型/思考/权限切换与 busy 停止全部同源。
    <div className="min-w-0 flex-1">
      <div className="ml-[var(--chat-content-left)] w-[860px] max-w-full px-10 pb-6 pt-3">
        <FullAccessRiskDialog
          open={fullAccessConfirmOpen}
          onOpenChange={(open) => {
            if (!open) settleFullAccessConfirm(false);
            else setFullAccessConfirmOpen(true);
          }}
          onConfirm={() => settleFullAccessConfirm(true)}
        />
        <DeepAgentComposer options={composerOptions} className="w-full min-w-0" />
      </div>
    </div>
  );

  // 与 AgentChatFrame 同源：根容器挂 container-type + --chat-content-left，
  // 消息流 / 输入框 / 提示卡 / CTA 的左漂基准完全一致（宽屏居中、窄屏连续收窄）。
  const contentStyle = {
    containerType: "inline-size",
    "--chat-content-left": chatContentLeftCss(NAVIGATOR_WIDTH_RAIL)
  } as CSSProperties;

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden" style={contentStyle}>
      {/* 准备进度与正常会话同一位置：右侧 sideRail，而不是挤在输入框上方。 */}
      <AnimatePresence>
        {preparing && !completed ? (
          <motion.aside
            key="onboarding-todo-rail"
            initial={{ opacity: 0, x: 16, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1, transition: spaceSpring }}
            exit={{ opacity: 0, x: 16, scale: 0.96, transition: { duration: 0.18, ease: "easeOut" } }}
            className="absolute right-6 top-4 z-10 w-[276px] min-w-0"
            aria-label="准备进度"
          >
            <AgentTodoProgressCard todos={todos} progress={todoProgress} activeSessionBusy={activeSessionBusy} />
          </motion.aside>
        ) : null}
      </AnimatePresence>

      {/* 与 AgentChatFrame 同构：直接挂流，滚动结构与 860 居中列都由流内部提供，不再二次嵌套。 */}
      <div className="relative min-h-0 w-full flex-1">
        {empty && preparing ? (
          // 访谈收束后的空档：todo 还没下发，先给一张居中的等待卡。
          <div className="flex h-full items-center justify-center px-10">
            <AgentTodoProgressCard todos={todos} progress={todoProgress} activeSessionBusy={activeSessionBusy} />
          </div>
        ) : (
          stream
        )}
      </div>
      {permissions.length > 0 ? (
        <div className="w-full min-w-0 shrink-0 px-0 pb-3">
          <div className="ml-[var(--chat-content-left)] w-[860px] max-w-full px-10">
          <div className="grid gap-1.5" role="status" aria-live="polite">
            {permissions.slice(0, 2).map((request) => {
              const view = describePermissionInteraction(request);
              return (
                <div
                  key={request.id}
                  className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-card px-3 py-2 shadow-sm"
                  title={view.target || undefined}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <ShieldQuestion className="size-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate text-[13px] font-semibold leading-5 text-foreground">{view.tool}</strong>
                    {view.target ? (
                      <span className="block truncate text-xs text-muted-foreground">{view.target}</span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => onReplyPermission(request.id, "reject")}
                    >
                      拒绝
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onReplyPermission(request.id, "once")}
                    >
                      本次允许
                    </Button>
                    <Button
                      type="button"
                      variant="contrast"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onReplyPermission(request.id, "always")}
                    >
                      总是允许
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      ) : null}
      {activeQuestions.length > 0 ? (
        <div className="w-full min-w-0 shrink-0 px-0 pb-3">
          <div className="ml-[var(--chat-content-left)] w-[860px] max-w-full px-10">
          <div className="grid gap-2">
            {activeQuestions.map((request) => (
              <QuestionDock
                key={request.id}
                request={request}
                onReply={onReplyQuestion}
                onDismiss={onDismissQuestion}
              />
            ))}
          </div>
          </div>
        </div>
      ) : null}
      <AnimatePresence>
        {importReady ? (
          <motion.div
            key="completion-cta"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0, transition: spaceSpring }}
            exit={{ opacity: 0, y: 24, transition: { duration: 0.18, ease: "easeIn" } }}
            className="w-full min-w-0 shrink-0 px-0 pb-4"
          >
            <div className="ml-[var(--chat-content-left)] w-[860px] max-w-full px-10">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/40 px-4 py-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {notice ? notice : "准备完成"}
                </p>
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="xs" onClick={onImportWorkspace}>
                    <FolderOpen className="size-3.5" />
                    导入工作空间
                  </Button>
                  <Button variant="contrast" size="xs" onClick={onContinue}>
                    回到首页
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div className="relative z-40 flex w-full shrink-0">
        {composer}
        {/* 零宽滚动槽：与消息流 gutter 对齐，footer 不随滚动条出现而横移（正常会话同构）。 */}
        <div
          aria-hidden="true"
          className="pointer-events-none w-0 shrink-0 overflow-y-scroll [scrollbar-gutter:stable]"
        />
      </div>
    </div>
  );
}
