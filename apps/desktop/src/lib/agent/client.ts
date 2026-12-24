import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * Giteam Agent API 的稳定客户端。
 *
 * 这里故意只暴露 Giteam 自己的领域协议。React 不应依赖 Pi SDK 的内部
 * 类型，也不应再拼接 provider runtime 的 URL。桌面端使用 Tauri command，
 * Web/移动端使用 Control Server 的同一组 /api/v1/agent 路由。
 */

export type AgentSessionStatus = "idle" | "running" | "waitingForInput" | "aborted" | "failed";

export type AgentRuntimeInfo = {
  backend: "pi";
  transport: "inProcess";
  sdkRevision: string;
  capabilities: {
    sessions: boolean;
    streaming: boolean;
    abort: boolean;
    tools: boolean;
    reasoning: boolean;
    approvals: boolean;
    questions: boolean;
    skills: boolean;
    extensions: boolean;
    mcp: boolean;
  };
};

export type AgentSessionSummary = {
  sessionId: string;
  repoPath: string;
  provider: string;
  model: string;
  /** null = 会话未驻留（懒恢复只返回 catalog 元数据），非空才表示真实消息数。 */
  messageCount: number | null;
  updatedAtMs: number;
  /** 首条用户消息派生的标题；空会话缺省。 */
  title?: string;
  /** `"primary"` | `"subagent"`。 */
  sessionKind?: string;
  parentSessionId?: string;
  /** 子 agent 对应的父 task toolCallId。 */
  parentToolCallId?: string;
};

export type AgentModelCost = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export type AgentModelInfo = {
  provider: string;
  modelId: string;
  name: string;
  api: string;
  baseUrl: string;
  reasoning: boolean;
  /** 是否支持 xhigh 推理档。 */
  supportsXhigh?: boolean;
  imageInput: boolean;
  contextWindow: number;
  maxTokens: number;
  cost?: AgentModelCost;
  /** 是否已配置凭据（不暴露凭据本身）。 */
  hasCredential: boolean;
};

export type AgentProviderInfo = {
  provider: string;
  /** 显示名（自定义供应商来自 models.json name）。 */
  name?: string;
  modelCount: number;
  hasCredential: boolean;
  /** 是否可从 models.json 整项删除（自定义实例）。 */
  removable?: boolean;
  models: AgentModelInfo[];
};

export type CustomProviderInput = {
  provider: string;
  name: string;
  baseUrl: string;
  /** Pi api 适配器 id，缺省 openai-completions。 */
  api?: string;
  modelId: string;
  modelName?: string;
  headers?: Record<string, string>;
  /** 只写 vault，不落 models.json。 */
  apiKey?: string;
};

export type AgentQuestionOption = {
  label: string;
  description?: string;
};

export type AgentQuestion = {
  question: string;
  header?: string;
  options: AgentQuestionOption[];
  multiple?: boolean;
  custom?: boolean;
};

/** 等待用户裁决的交互请求（permission/question）。input 已脱敏。 */
export type AgentInteraction =
  | {
      kind: "permission";
      id: string;
      sessionId: string;
      runId: string;
      toolCallId: string;
      tool: string;
      risk: string;
      input: unknown;
      createdAtMs: number;
      /** 子会话审批投影到父会话时的归属标记（仅前端 listInteractions 投影，wire 不带；sessionId 保留子会话 id）。 */
      parentSessionId?: string;
    }
  | {
      kind: "question";
      id: string;
      sessionId: string;
      runId: string;
      toolCallId: string;
      questions: AgentQuestion[];
      createdAtMs: number;
      parentSessionId?: string;
    };

/** 客户端对交互的回复。once/always/reject 仅 permission；answers/cancel 仅 question。 */
export type AgentInteractionReply =
  | { decision: "once" }
  | { decision: "always" }
  | { decision: "reject" }
  | { decision: "answers"; answers: string[][] }
  | { decision: "cancel" };

export type AgentPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "redactedReasoning" }
  | { type: "image"; mimeType: string; data: string }
  | { type: "toolCall"; toolCallId: string; toolName: string; input: unknown }
  | { type: "toolResult"; toolCallId: string; toolName: string; output: unknown; isError: boolean }
  | { type: "custom"; customType: string; content: string; details: unknown };

export type AgentTokenUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export type ContextCategoryId =
  | "system"
  | "rules"
  | "skills"
  | "workspace"
  | "tools"
  | "mcp"
  | "runtime"
  | "summary"
  | "conversation";

export type ContextCategoryUsage = {
  id: ContextCategoryId;
  label: string;
  estimatedTokens: number;
};

export type ContextBreakdown = {
  estimatedTotal: number;
  billedPrompt: number;
  categories: ContextCategoryUsage[];
  estimator: string;
};

export type AgentMessage = {
  id: string;
  role: "user" | "assistant" | "system" | "tool" | "custom";
  createdAtMs: number;
  parts: AgentPart[];
  usage?: AgentTokenUsage;
  /** 截至此 assistant 消息的完整持久会话累计用量。 */
  sessionUsage?: AgentTokenUsage;
  /** 上下文窗口分类占用（chars÷4 估计）。 */
  contextBreakdown?: ContextBreakdown;
};

/** 真分页（DSH 控基数语义）：messages 旧→新的一页；nextCursor=本页最旧一条的
 *  id（作为下一页 before 游标）；hasMore=false 时游标收口，停止上翻。 */
export type AgentMessagePage = {
  messages: AgentMessage[];
  nextCursor?: string;
  hasMore: boolean;
};

export type AgentEvent = {
  schemaVersion: number;
  eventId: string;
  sequence: number;
  repoPath: string;
  sessionId: string;
  runId: string | null;
  timestampMs: number;
  /** 子 agent 镜像事件标记：事件由父会话 stream 下发，但 interaction 属子会话。 */
  fromChildSession?: boolean;
  event: {
    type: string;
    messageId?: string;
    delta?: string;
    /** 块级 partial 快照（replace 语义，优先于 delta 拼接）。 */
    partial?: string;
    /** message.completed 为 AgentMessage；runtime.warning/runtime.notice 为 string。 */
    message?: AgentMessage | string;
    /** runtime.notice 的稳定通知类别（如 image-unsupported / image-degraded）。 */
    kind?: string;
    toolCallId?: string;
    toolName?: string;
    input?: unknown;
    output?: unknown;
    isError?: boolean;
    status?: AgentSessionStatus;
    error?: string | null;
    index?: number;
    phase?: string;
    attempt?: number;
    maxAttempts?: number;
    delayMs?: number;
    success?: boolean | null;
    /** interaction.requested 为 AgentInteraction。 */
    interaction?: AgentInteraction;
    /** interaction.resolved 携带 id/分辨率/是否自动。 */
    id?: string;
    resolution?: string;
    automatic?: boolean;
    /** subagent.* */
    parentToolCallId?: string;
    childSessionId?: string;
    childRunId?: string;
    subagentType?: string;
    description?: string;
    toolCount?: number;
    currentToolName?: string;
    elapsedMs?: number;
    summary?: string;
    /** subagent.childEvent 内嵌的子事件。 */
    event?: AgentEvent["event"];
    /** memory.extraction.* */
    extractionId?: string;
    entityCount?: number;
    relationCount?: number;
    intent?: string;
    entities?: Array<{ type?: string; title?: string }>;
    quality?: string;
    priority?: string;
  };
};

export type CreateAgentSessionInput = {
  repoPath: string;
  sessionDir?: string;
  sessionPath?: string;
  provider?: string;
  model?: string;
  apiKey?: string;
  systemPrompt?: string;
  appendSystemPrompt?: string;
  enabledTools?: string[];
  extensionPaths?: string[];
  noSession?: boolean;
  /** Thinking level：off/minimal/low/medium/high/xhigh。 */
  thinking?: string;
  /** 单次任务最大工具调用轮数；省略/undefined = 不限制。 */
  maxToolIterations?: number;
  /** 固定显示名（如「交给 Agent」投递的目标名）；省略 = 由首条消息派生。 */
  displayTitle?: string;
};

export type AgentPromptImage = {
  mimeType: string;
  /** 纯 base64；大图请改用 path。 */
  data?: string;
  /** 本地图片路径（推荐）。 */
  path?: string;
};

export type PromptAgentInput = {
  sessionId: string;
  runId?: string;
  prompt: string;
  images?: AgentPromptImage[];
};

export type AgentPromptResult = {
  runId: string;
  message: AgentMessage;
  events: AgentEvent[];
};

/** steer 结果：queued=已排队（当前 turn 完成后自动续跑）；idle=无活跃 run。 */
export type AgentSteerOutcome =
  | { status: "queued"; runId: string }
  | { status: "idle" };

export type AgentEventSubscription = {
  close: () => void;
};


/** 「统计」模块：token 消耗与会话聚合（agent_usage_stats 返回结构）。 */
export type UsageTotals = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  /** pi 仅对带定价的模型上报 cost；本地目录普遍未定价，前端不再展示费用。 */
  costUsd?: number;
};

export type UsageDailyPoint = UsageTotals & { date: string; sessions: number };

export type UsageModelStats = {
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  sessions: number;
  messages: number;
};

export type UsageRepoStats = {
  name: string;
  input: number;
  output: number;
  total: number;
  sessions: number;
};

export type UsageSessionStats = UsageTotals & {
  sessionId: string;
  title: string | null;
  repoName: string;
  provider: string;
  model: string;
  sessionKind: string;
  updatedAtMs: number;
  messages: number;
};

export type UsageStatsReport = {
  totals: UsageTotals;
  sessionCount: number;
  assistantMessages: number;
  activeDays: number;
  daily: UsageDailyPoint[];
  models: UsageModelStats[];
  repos: UsageRepoStats[];
  sessions: UsageSessionStats[];
  scannedSessions: number;
  skippedFiles: number;
};

export type AgentClient = {
  runtimeInfo(): Promise<AgentRuntimeInfo>;
  createSession(input: CreateAgentSessionInput): Promise<AgentSessionSummary>;
  listSessions(): Promise<AgentSessionSummary[]>;
  /** 某主会话下的子 agent（含 parentToolCallId），冷启动回填 task 卡用。 */
  listChildSessions(parentSessionId: string): Promise<AgentSessionSummary[]>;
  getSession(sessionId: string): Promise<AgentSessionSummary>;
  getMessages(sessionId: string): Promise<AgentMessage[]>;
  /** 真分页读取：before=已载最旧一条的 id（""=取尾页）。 */
  getSessionMessagePage(sessionId: string, before: string, limit: number): Promise<AgentMessagePage>;
  prompt(input: PromptAgentInput): Promise<AgentPromptResult>;
  /** run 进行中排队转向（当前 turn 完成后自动续跑）；idle 表示无活跃 run。 */
  steer(sessionId: string, message: string): Promise<AgentSteerOutcome>;
  abort(runId: string): Promise<boolean>;
  /** 无 runId 时按 session 中止活跃 run。 */
  abortSession(sessionId: string): Promise<boolean>;
  deleteSession(sessionId: string): Promise<boolean>;
  usageStats(): Promise<UsageStatsReport>;
  listProviders(): Promise<AgentProviderInfo[]>;
  listModels(): Promise<AgentModelInfo[]>;
  findModel(provider: string, modelId: string): Promise<AgentModelInfo | null>;
  /** 保存 provider api key 到统一 vault；key 只经过本调用内存，不进日志。 */
  saveApiKey(provider: string, key: string): Promise<void>;
  removeApiKey(provider: string): Promise<boolean>;
  hasCredential(provider: string): Promise<boolean>;
  saveCustomProvider(input: CustomProviderInput): Promise<void>;
  /** 删除自定义供应商（models.json 整项 + vault）。 */
  removeCustomProvider(provider: string): Promise<boolean>;
  /** 连接 OpenAI Completions 兼容端点：拉 /models 并写入独立实例。 */
  connectOpenAICompatible(input: {
    baseUrl: string;
    apiKey: string;
    name: string;
    /** 已有实例 id；缺省或模板 id 时新建。 */
    provider?: string;
  }): Promise<{ provider: string; name: string; added: string[] }>;
  /** 更新已有 provider 的 baseUrl（可选 api），用于内置供应商自定义端点。 */
  updateProviderEndpoint(provider: string, baseUrl: string, api?: string): Promise<void>;
  /** 用 provider 实时 /v1/models 刷新目录，返回新增模型 id（对抗内置快照过期）。 */
  refreshProviderModels(provider: string): Promise<string[]>;
  setModel(sessionId: string, provider: string, modelId: string): Promise<AgentSessionSummary>;
  setThinking(sessionId: string, level: string): Promise<void>;
  /** 当前待裁决的审批/提问列表（可按 session 过滤）。 */
  listInteractions(sessionId?: string): Promise<AgentInteraction[]>;
  /** 回复审批（once/always/reject）或提问（answers/cancel）。首个有效回复胜出。 */
  replyInteraction(interactionId: string, reply: AgentInteractionReply): Promise<void>;
  /** 显式开启/关闭 session 级自动接受（默认关；审计事件照常发布）。 */
  setAutoApprove(sessionId: string, enabled: boolean): Promise<void>;
  /** 对齐 dsh：一次设置 sandbox + auto_approve（default / auto_review / full_access）。 */
  setPermissionPreset(sessionId: string, preset: string): Promise<string>;
  /**
   * 热切换已存在 session 的工具白名单与系统提示追加段（Build/Plan 模式切换）。
   * 后端重建 session handle：保留 sessionId 与对话历史，仅更换工具集 + 系统提示。
   */
  setSessionOptions(
    sessionId: string,
    input: { enabledTools?: string[]; appendSystemPrompt?: string }
  ): Promise<AgentSessionSummary>;
  subscribeEvents(sessionId: string, runId: string, onEvent: (event: AgentEvent) => void): Promise<AgentEventSubscription>;
};

const AGENT_EVENT_NAME = "giteam://agent-event";

function newRunId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function withRunId(input: PromptAgentInput): PromptAgentInput & { runId: string } {
  return { ...input, runId: input.runId?.trim() || newRunId() };
}

function normalizeApiError(value: unknown, fallback: string): Error {
  if (value && typeof value === "object" && "error" in value) {
    const message = (value as { error?: unknown }).error;
    if (typeof message === "string" && message.trim()) return new Error(message);
  }
  return new Error(fallback);
}

function createTauriAgentClient(): AgentClient {
  return {
    runtimeInfo: () => invoke<AgentRuntimeInfo>("agent_runtime_info"),
    createSession: (input) => invoke<AgentSessionSummary>("agent_create_session", { request: input }),
    listSessions: () => invoke<AgentSessionSummary[]>("agent_list_sessions"),
    listChildSessions: (parentSessionId) =>
      invoke<AgentSessionSummary[]>("agent_list_child_sessions", { parentSessionId }),
    getSession: (sessionId) => invoke<AgentSessionSummary>("agent_get_session", { sessionId }),
    getMessages: (sessionId) => invoke<AgentMessage[]>("agent_get_session_messages", { sessionId }),
    getSessionMessagePage: (sessionId, before, limit) =>
      invoke<AgentMessagePage>("agent_get_session_message_page", { sessionId, before, limit }),
    prompt: (input) => invoke<AgentPromptResult>("agent_prompt", { request: withRunId(input) }),
    steer: (sessionId, message) => invoke<AgentSteerOutcome>("agent_steer", { sessionId, message }),
    abort: (runId) => invoke<boolean>("agent_abort", { runId }),
    abortSession: (sessionId) => invoke<boolean>("agent_abort_session", { sessionId }),
    deleteSession: (sessionId) => invoke<boolean>("agent_delete_session", { sessionId }),
    usageStats: () => invoke<UsageStatsReport>("agent_usage_stats"),
    listProviders: () => invoke<AgentProviderInfo[]>("agent_list_providers"),
    listModels: () => invoke<AgentModelInfo[]>("agent_list_models"),
    findModel: (provider, modelId) =>
      invoke<AgentModelInfo | null>("agent_find_model", { provider, modelId }),
    saveApiKey: (provider, key) => invoke<void>("agent_save_api_key", { provider, key }),
    removeApiKey: (provider) => invoke<boolean>("agent_remove_api_key", { provider }),
    hasCredential: (provider) => invoke<boolean>("agent_has_credential", { provider }),
    saveCustomProvider: (input) => invoke<void>("agent_save_custom_provider", { request: input }),
    removeCustomProvider: (provider) => invoke<boolean>("agent_remove_custom_provider", { provider }),
    connectOpenAICompatible: async (input) => {
      const result = await invoke<{ provider?: string; name?: string; added?: string[] }>(
        "agent_connect_openai_compatible",
        {
          baseUrl: input.baseUrl,
          apiKey: input.apiKey,
          name: input.name,
          provider: input.provider ?? null,
        }
      );
      return {
        provider: (result?.provider || "").trim(),
        name: (result?.name || input.name).trim(),
        added: Array.isArray(result?.added) ? result.added : [],
      };
    },
    updateProviderEndpoint: (provider, baseUrl, api) =>
      invoke<void>("agent_update_provider_endpoint", { provider, baseUrl, api: api ?? null }),
    refreshProviderModels: async (provider) => {
      // Tauri 命令直接返回 Vec<string>；HTTP 控制面返回 { added }。两侧都兼容。
      const result = await invoke<string[] | { added?: string[] }>("agent_refresh_provider_models", {
        provider,
      });
      if (Array.isArray(result)) return result;
      return Array.isArray(result?.added) ? result.added : [];
    },
    setModel: (sessionId, provider, modelId) =>
      invoke<AgentSessionSummary>("agent_set_model", { sessionId, provider, modelId }),
    setThinking: (sessionId, level) => invoke<void>("agent_set_thinking", { sessionId, level }),
    listInteractions: (sessionId) =>
      invoke<AgentInteraction[]>("agent_list_interactions", { sessionId: sessionId ?? null }),
    replyInteraction: (interactionId, reply) =>
      invoke<void>("agent_reply_interaction", { interactionId, reply }),
    setAutoApprove: (sessionId, enabled) =>
      invoke<void>("agent_set_auto_approve", { sessionId, enabled }),
    setPermissionPreset: (sessionId, preset) =>
      invoke<string>("agent_set_permission_preset", { sessionId, preset }),
    setSessionOptions: (sessionId, input) =>
      invoke<AgentSessionSummary>("agent_set_session_options", {
        request: { sessionId, ...input }
      }),
    async subscribeEvents(sessionId, runId, onEvent) {
      const unlisten: UnlistenFn = await listen<AgentEvent>(AGENT_EVENT_NAME, (event) => {
        if (event.payload.sessionId !== sessionId || event.payload.runId !== runId) return;
        onEvent(event.payload);
      });
      return { close: unlisten };
    },
  };
}

function createHttpAgentClient(baseUrl: string, token?: string): AgentClient {
  const root = baseUrl.replace(/\/+$/, "");
  const headers = () => ({
    Accept: "application/json",
    ...(token?.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
  });
  const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await fetch(`${root}${path}`, {
      ...init,
      headers: { ...headers(), ...(init.headers || {}) },
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) throw normalizeApiError(value, `Agent API request failed (${response.status})`);
    return value as T;
  };

  return {
    runtimeInfo: () => request<AgentRuntimeInfo>("/api/v1/agent/runtime"),
    createSession: (input) => request<AgentSessionSummary>("/api/v1/agent/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
    listSessions: () => request<AgentSessionSummary[]>("/api/v1/agent/session"),
    listChildSessions: (parentSessionId) =>
      request<AgentSessionSummary[]>(
        `/api/v1/agent/child-sessions?parentSessionId=${encodeURIComponent(parentSessionId)}`
      ),
    getSession: (sessionId) => request<AgentSessionSummary>(`/api/v1/agent/session?sessionId=${encodeURIComponent(sessionId)}`),
    getMessages: (sessionId) => request<AgentMessage[]>(`/api/v1/agent/messages?sessionId=${encodeURIComponent(sessionId)}`),
    getSessionMessagePage: (sessionId, before, limit) =>
      request<AgentMessagePage>(
        `/api/v1/agent/messages?sessionId=${encodeURIComponent(sessionId)}&before=${encodeURIComponent(before)}&limit=${limit}`
      ),
    prompt: (input) => request<AgentPromptResult>("/api/v1/agent/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withRunId(input)),
    }),
    steer: (sessionId, message) => request<AgentSteerOutcome>("/api/v1/agent/steer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, message }),
    }),
    abort: async (runId) => (await request<{ ok: boolean }>("/api/v1/agent/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId }),
    })).ok,
    abortSession: async (sessionId) => (await request<{ ok: boolean }>("/api/v1/agent/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    })).ok,
    deleteSession: async (sessionId) => (await request<{ deleted: boolean }>(`/api/v1/agent/session?sessionId=${encodeURIComponent(sessionId)}`, { method: "DELETE" })).deleted,
    usageStats: async () =>
      (await request<{ usage?: UsageStatsReport }>(
        "/api/v1/agent/usage-stats"
      ))?.usage ?? {
        totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, costUsd: 0 },
        sessionCount: 0,
        assistantMessages: 0,
        activeDays: 0,
        daily: [],
        models: [],
        repos: [],
        sessions: [],
        scannedSessions: 0,
        skippedFiles: 0,
      },
    listProviders: () => request<AgentProviderInfo[]>("/api/v1/agent/providers"),
    listModels: () => request<AgentModelInfo[]>("/api/v1/agent/models"),
    async findModel(provider, modelId) {
      const models = await request<AgentModelInfo[]>("/api/v1/agent/models");
      return models.find((model) => model.provider === provider && model.modelId === modelId) ?? null;
    },
    saveApiKey: (provider, key) => request<void>("/api/v1/agent/credential", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, apiKey: key }),
    }),
    removeApiKey: async (provider) => (await request<{ removed: boolean }>(`/api/v1/agent/credential?provider=${encodeURIComponent(provider)}`, { method: "DELETE" })).removed,
    hasCredential: async (provider) => (await request<{ hasCredential: boolean }>(`/api/v1/agent/credential?provider=${encodeURIComponent(provider)}`)).hasCredential,
    saveCustomProvider: (input) => request<void>("/api/v1/agent/provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
    removeCustomProvider: async (provider) =>
      (await request<{ removed: boolean }>(`/api/v1/agent/provider?provider=${encodeURIComponent(provider)}`, {
        method: "DELETE",
      })).removed,
    connectOpenAICompatible: async (input) => {
      const result = await request<{ provider?: string; name?: string; added?: string[] }>(
        "/api/v1/agent/provider/openai-compatible",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      );
      return {
        provider: (result?.provider || "").trim(),
        name: (result?.name || input.name).trim(),
        added: Array.isArray(result?.added) ? result.added : [],
      };
    },
    updateProviderEndpoint: (provider, baseUrl, api) => request<void>("/api/v1/agent/provider/endpoint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, baseUrl, ...(api ? { api } : {}) }),
    }),
    refreshProviderModels: async (provider) => (await request<{ added: string[] }>("/api/v1/agent/provider/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
    })).added,
    setModel: (sessionId, provider, modelId) => request<AgentSessionSummary>("/api/v1/agent/model", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, provider, modelId }),
    }),
    setThinking: (sessionId, level) => request<void>("/api/v1/agent/thinking", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, level }),
    }),
    listInteractions: async (sessionId) => {
      const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
      return request<AgentInteraction[]>(`/api/v1/agent/interactions${query}`);
    },
    replyInteraction: (interactionId, reply) => request<void>("/api/v1/agent/interaction/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interactionId, reply }),
    }),
    setAutoApprove: (sessionId, enabled) => request<void>("/api/v1/agent/auto-approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, enabled }),
    }),
    setPermissionPreset: async (sessionId, preset) => {
      const result = await request<{ ok?: boolean; preset?: string }>("/api/v1/agent/permission-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, preset }),
      });
      return String(result?.preset || preset);
    },
    setSessionOptions: (sessionId, input) => request<AgentSessionSummary>("/api/v1/agent/session-options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, ...input }),
    }),
    async subscribeEvents(sessionId, runId, onEvent) {
      const controller = new AbortController();
      let buffer = "";
      const consume = async () => {
        const response = await fetch(`${root}/api/v1/agent/stream?sessionId=${encodeURIComponent(sessionId)}&runId=${encodeURIComponent(runId)}`, {
          headers: { ...headers(), Accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`Agent event stream failed (${response.status})`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        while (!controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() || "";
          for (const frame of frames) {
            const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
            if (!data) continue;
            try {
              const payload = JSON.parse(data) as AgentEvent;
              if (payload.sessionId === sessionId && payload.runId === runId && payload.event?.type) onEvent(payload);
            } catch {
              // 忽略不属于稳定 Agent 协议的 SSE 帧，连接仍保持可用。
            }
          }
        }
      };
      void consume().catch((error: unknown) => {
        if (!controller.signal.aborted) console.error("Agent event stream stopped", error);
      });
      return { close: () => controller.abort() };
    },
  };
}

/** 桌面 Tauri 主链路使用的客户端。Web/移动端显式传入 Control Server URL。 */
export function createAgentClient(options?: { controlBaseUrl?: string; token?: string }): AgentClient {
  return options?.controlBaseUrl ? createHttpAgentClient(options.controlBaseUrl, options.token) : createTauriAgentClient();
}

/** 桌面「统计」模块等非 hook 场景复用的默认客户端（Tauri / HTTP 按环境自动选择）。 */
export const agentClient = createAgentClient();
