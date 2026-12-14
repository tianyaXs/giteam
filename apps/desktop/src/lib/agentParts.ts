import type { AgentChatMessage, AgentDetailedPart, AgentTodoItem } from "./agentSessions";
import type { AgentMessage } from "./agent/client";

export type AgentAssistantRenderGroup =
  | { kind: "context"; key: string; parts: AgentDetailedPart[] }
  | { kind: "reasoning"; key: string; parts: AgentDetailedPart[] }
  /** 隐藏思考时仍保留的不可见分隔，避免跨回合 shell/explore 被收成一个大数。 */
  | { kind: "boundary"; key: string }
  | { kind: "part"; key: string; part: AgentDetailedPart };

const GITEAM_DIAGNOSTIC_SEGMENT_RE = /\[giteam\]\s+(?:exec|done)\b.*?(?=(?:\[giteam\]\s+(?:exec|done)\b)|(?:retry failed: )|(?:curl failed with code )|\n|$)/gis;

function stripGiteamDiagnosticNoise(input: string): string {
  return input
    .replace(/\r\n/g, "\n")
    .replace(GITEAM_DIAGNOSTIC_SEGMENT_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function toDisplayJson(input: unknown, maxLen = 2400): string {
  try {
    const raw = typeof input === "string" ? input : JSON.stringify(input, null, 2);
    if (!raw) return "";
    return raw.length > maxLen ? `${raw.slice(0, maxLen)}\n…(truncated)` : raw;
  } catch {
    return String(input ?? "");
  }
}

export function buildAgentMainLineMarkdownFromParts(parts: AgentDetailedPart[] | undefined | null): string {
  const rows = Array.isArray(parts) ? parts : [];
  const chunks: string[] = [];
  for (const p of rows) {
    if (!p) continue;
    const t = String((p as any)?.type || "");
    if (t !== "text") continue;
    if ((p as any)?.metadata?.giteamHiddenAttachmentPath) continue;
    const text = String((p as any)?.text ?? (p as any)?.part?.text ?? "").trim();
    if (text) chunks.push(text);
  }
  return stripGiteamDiagnosticNoise(chunks.join("\n\n"));
}

export function buildAgentImageAttachmentsFromParts(parts: AgentDetailedPart[] | undefined | null) {
  const rows = Array.isArray(parts) ? parts : [];
  const out: Array<{ id: string; kind: "image" | "file"; uri: string; mime?: string; filename?: string }> = [];
  const pushUnique = (item: { id: string; kind: "image" | "file"; uri: string; mime?: string; filename?: string }) => {
    if (out.some((entry) => entry.uri === item.uri && entry.filename === item.filename && entry.kind === item.kind)) return;
    out.push(item);
  };
  rows.forEach((p, index) => {
    const part: any = p || {};
    const type = String(part.type || "");
    if (type === "file") {
      const mime = String(part.mime || "").trim();
      const url = String(part.url || part.source || "").trim();
      const filename = String(part.filename || "").trim();
      if (!url || url.startsWith("file://")) return;
      const image = mime.startsWith("image/") || url.startsWith("data:image/") || /\.(png|jpe?g|webp|gif|heic)$/i.test(filename);
      pushUnique({
        id: String(part.id || `image:${index}`),
        kind: image ? "image" : "file",
        uri: url,
        mime: mime || undefined,
        filename: filename || undefined,
      });
      return;
    }
    if (type === "text" && part?.metadata?.giteamHiddenAttachmentPath) {
      const filename = String(part.metadata?.filename || "").trim();
      const sourcePath = String(part.metadata?.sourcePath || "").trim();
      if (!filename) return;
      pushUnique({
        id: String(part.id || `file:${index}`),
        kind: "file",
        uri: sourcePath ? `file://${sourcePath.split("/").map(encodeURIComponent).join("/")}` : "",
        mime: "text/plain",
        filename,
      });
    }
  });
  return out;
}

export function mergeAgentMessageAttachments(prev: AgentChatMessage[] | undefined, next: AgentChatMessage[]) {
  const prevById = new Map<string, NonNullable<AgentChatMessage["attachments"]>>();
  const prevByContent = new Map<string, NonNullable<AgentChatMessage["attachments"]>>();
  const prevByTurnId = new Map<string, NonNullable<AgentChatMessage["attachments"]>>();
  // 仅附件、无正文的用户消息：按出现顺序回填，避免 history 换 id 后丢 chip。
  const prevEmptyContentQueue: Array<NonNullable<AgentChatMessage["attachments"]>> = [];
  (Array.isArray(prev) ? prev : []).forEach((msg) => {
    if (msg.role !== "user" || !msg.attachments?.length) return;
    if (msg.id) prevById.set(msg.id, msg.attachments);
    const text = msg.content.trim();
    if (text) prevByContent.set(text, msg.attachments);
    else prevEmptyContentQueue.push(msg.attachments);
    const turnId = String(msg.turnId || "").trim();
    if (turnId) prevByTurnId.set(turnId, msg.attachments);
  });
  return next.map((msg) => {
    if (msg.role !== "user" || msg.attachments?.length) return msg;
    const text = msg.content.trim();
    const turnId = String(msg.turnId || "").trim();
    let attachments =
      prevById.get(msg.id)
      || (text ? prevByContent.get(text) : undefined)
      || (turnId ? prevByTurnId.get(turnId) : undefined);
    if (!attachments?.length && !text && prevEmptyContentQueue.length > 0) {
      attachments = prevEmptyContentQueue.shift();
    }
    return attachments?.length ? { ...msg, attachments } : msg;
  });
}

/** 保留本地刚发生但服务端历史尚未记录的运行失败消息。 */
export function mergeAgentMessageErrors(prev: AgentChatMessage[] | undefined, next: AgentChatMessage[]) {
  const previousErrors = (Array.isArray(prev) ? prev : [])
    .filter((message) => message.role === "assistant" && Boolean(message.error?.trim()))
    .map((message) => ({ ...message, content: "" }));
  if (previousErrors.length === 0) return next;
  const nextById = new Set(next.map((message) => message.id));
  const merged = next.map((message) => {
    const previous = previousErrors.find((item) => item.id === message.id);
    return previous ? { ...message, error: previous.error, content: "" } : message;
  });
  for (const previous of previousErrors) {
    if (nextById.has(previous.id)) continue;
    const previousIndex = (Array.isArray(prev) ? prev : []).findIndex((item) => item.id === previous.id);
    let insertAt = 0;
    for (let index = previousIndex - 1; index >= 0; index -= 1) {
      const anchor = prev?.[index];
      if (!anchor) continue;
      const anchorIndex = merged.findIndex((item) => item.id === anchor.id);
      if (anchorIndex >= 0) {
        insertAt = anchorIndex + 1;
        break;
      }
    }
    merged.splice(insertAt, 0, previous);
  }
  return merged;
}

export function dedupeAgentToolParts(parts: AgentDetailedPart[] | undefined | null): AgentDetailedPart[] {
  const rows = Array.isArray(parts) ? parts : [];
  const seen = new Set<string>();
  const out: AgentDetailedPart[] = [];
  for (const part of rows) {
    if (!part) continue;
    const type = String((part as { type?: string }).type || "");
    if (type === "toolCall") {
      const id = String(
        (part as { id?: string }).id || (part as { toolCallId?: string }).toolCallId || ""
      ).trim();
      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
    }
    out.push(part);
  }
  return out;
}

export function isAgentRenderablePart(p: AgentDetailedPart | undefined | null): boolean {
  if (!p) return false;
  const t = String((p as any)?.type || "");
  if (t === "text") return !!String((p as any)?.text ?? "").trim();
  if (t === "reasoning") return !!String((p as any)?.text ?? "").trim();
  // 跨 assistant 回合分隔：不可见，但阻止 shell/explore 批组跨回合合并。
  if (t === "turn-boundary") return true;
  if (t === "runtime.retry" || t === "runtime.failure") return true;
  if (t === "step-start" || t === "step-finish" || t === "patch") return false;
  if (t === "toolCall") {
    // toolName 尚未到达（toolCall.started 常先于 tool.started、初始为空）时不渲染：空 toolName 的
    // 工具会被分到 part 组、toolName 填充后切到 context/tool-batch 组并触发相邻合并，组 key 变化
    // 导致卸载/挂载，表现为标签「显示→隐藏」的显隐闪动（多次工具调用尤为明显）。等 toolName 到达
    // 再渲染即可——工具首次以真实类型出现（从无到有），不再发生组类型切换。
    const name = String((p as any)?.toolName || "");
    return name !== "" && name !== "todowrite";
  }
  return false;
}

export function parseAgentTodoItems(input: unknown): AgentTodoItem[] {
  if (!Array.isArray(input)) return [];
  const items: AgentTodoItem[] = [];
  input.forEach((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!row) return;
    const content = String(row.content ?? "").trim();
    const rawStatus = String(row.status ?? "pending").trim().toLowerCase();
    if (!content) return;
    const status: AgentTodoItem["status"] =
      rawStatus === "completed" || rawStatus === "cancelled" || rawStatus === "in_progress"
        ? rawStatus
        : "pending";
    items.push({
      id: String(row.id ?? `todo-${index + 1}`).trim() || `todo-${index + 1}`,
      content,
      status,
      priority: String(row.priority ?? "").trim() || undefined
    });
  });
  return items;
}

export function readAgentTodosFromPart(part: AgentDetailedPart | undefined | null): AgentTodoItem[] {
  if (!part || String((part as any)?.type || "") !== "toolCall") return [];
  if (String((part as any)?.toolName || "") !== "todowrite") return [];
  const details = ((part as any)?.details || {}) as Record<string, unknown>;
  const input = ((part as any)?.input || {}) as Record<string, unknown>;
  const metaTodos = parseAgentTodoItems(details.todos);
  if (metaTodos.length > 0) return metaTodos;
  return parseAgentTodoItems(input.todos);
}

/**
 * 从权威历史消息（getMessages 返回）解析最近一次 todowrite。
 * live parts 与 details 镜像在 run 收口阶段会换键/清空，onboarding 收尾判定
 * 不能依赖它们；这里的输入是持久化后的 AgentMessage，toolCall.input 与
 * toolResult.details 两条路径都能还原 todo 状态。
 */
export function readAgentTodosFromMessages(
  messages: Array<Pick<AgentMessage, "role" | "parts">> | undefined | null
): AgentTodoItem[] {
  const rows = Array.isArray(messages) ? messages : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const msg = rows[i];
    if (!msg || msg.role !== "assistant") continue;
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    for (let j = parts.length - 1; j >= 0; j -= 1) {
      const todos = readAgentTodosFromPart(parts[j] as AgentDetailedPart);
      if (todos.length > 0) return todos;
    }
  }
  return [];
}

export function isAgentContextTool(tool: string): boolean {
  // ls/find 是内置的列出/搜索工具名。
  return tool === "read" || tool === "glob" || tool === "grep" || tool === "search" || tool === "list" || tool === "ls" || tool === "find";
}

export function summarizeAgentContextToolCounts(parts: AgentDetailedPart[] | undefined | null): {
  read: number;
  search: number;
  list: number;
} {
  const rows = Array.isArray(parts) ? parts : [];
  let read = 0;
  let search = 0;
  let list = 0;
  for (const p of rows) {
    if (String((p as any)?.type || "") !== "toolCall") continue;
    const tool = String((p as any)?.toolName || "");
    if (tool === "read") read += 1;
    else if (tool === "glob" || tool === "grep" || tool === "search" || tool === "find") search += 1;
    else if (tool === "list" || tool === "ls") list += 1;
  }
  return { read, search, list };
}

export function summarizeAgentContextProgress(parts: AgentDetailedPart[] | undefined | null): {
  active: boolean;
  mode: string;
  detail: string;
} {
  const normalizeToolText = (value: unknown) => String(value || "").trim();
  const readableSearchText = (value: unknown) =>
    normalizeToolText(value)
      .replace(/\\\./g, ".")
      .replace(/\\\//g, "/")
      .replace(/\\-/g, "-");
  const wildcardOnly = (value: string) => {
    const text = normalizeToolText(value).replace(/\s+/g, "");
    return text === "*" || text === "**/*" || text === "./*" || text === ".";
  };
  const meaningfulSearchText = (value: unknown) => {
    const text = readableSearchText(value);
    return text && !wildcardOnly(text) ? text : "";
  };
  const searchDetail = (input: any, title: string) => {
    const candidates = [
      input?.description,
      input?.query,
      input?.search,
      input?.keyword,
      input?.text,
      input?.regex,
      input?.regexp,
      input?.pattern,
      input?.include,
      input?.glob,
      input?.filePattern,
      input?.filePath,
      input?.path,
      title
    ]
      .map((item) => meaningfulSearchText(item))
      .filter(Boolean);
    return candidates[0] || "";
  };
  const rows = Array.isArray(parts) ? parts : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const p = rows[i] as any;
    if (!p || String(p?.type || "") !== "toolCall") continue;
    const st = String(p?.status || "").trim().toLowerCase();
    if (st !== "running" && st !== "pending" && st !== "deciding") continue;
    const tool = String(p?.toolName || "").trim();
    const input = (p?.input || {}) as Record<string, unknown>;
    const searchTool = tool === "grep" || tool === "find" || tool === "glob" || tool === "search";
    const subtitle = searchTool
      ? searchDetail(input, "")
      : String(input?.description || input?.pattern || input?.path || input?.command || "").trim();
    const detail = searchTool && !subtitle ? "" : [tool, subtitle].filter(Boolean).join(" · ");
    const mode =
      tool === "read" || tool === "ls" || tool === "list" || tool === "grep" || tool === "find" || tool === "glob" || tool === "search"
        ? "读取"
        : tool === "write" || tool === "edit" || tool === "hashline_edit" || tool === "apply_patch"
          ? "写入"
          : "处理中";
    return { active: true, mode, detail };
  }
  return { active: false, mode: "", detail: "" };
}

export function mergeAgentStreamText(existingRaw: unknown, incomingRaw: unknown): string {
  const existing = String(existingRaw || "");
  const incoming = String(incomingRaw || "");
  if (!existing) return incoming;
  if (!incoming) return existing;
  if (incoming === existing) return existing;
  if (incoming.startsWith(existing)) return incoming;
  if (existing.startsWith(incoming)) return existing;
  if (existing.endsWith(incoming)) return existing;
  if (incoming.includes(existing)) return incoming;
  // snapshot/partial 与累加 delta 偶发「近似全文但非前缀」时，旧逻辑会 existing+incoming
  // 拼成双份正文；完成态再「保更长」会把重复锁死在 UI（会话 jsonl 仍是单份）。
  const existingNorm = existing.trim();
  const incomingNorm = incoming.trim();
  if (existingNorm && incomingNorm) {
    if (existingNorm === incomingNorm) return existing.length >= incoming.length ? existing : incoming;
    if (
      existingNorm.length >= incomingNorm.length
      && (existingNorm.startsWith(incomingNorm) || existingNorm.endsWith(incomingNorm))
    ) {
      return existing;
    }
    if (
      incomingNorm.length >= existingNorm.length
      && (incomingNorm.startsWith(existingNorm) || incomingNorm.endsWith(existingNorm))
    ) {
      return incoming;
    }
  }
  return existing + incoming;
}

/** 若正文是精确双份拼接（含 \n\n / \n 分隔），折叠为单份；用于「保更长」时拒绝重复体。 */
export function collapseDuplicatedAgentContent(textRaw: string): string {
  const trimmed = String(textRaw || "").trim();
  if (trimmed.length < 32) return trimmed;
  for (const sep of ["\n\n", "\n"] as const) {
    let idx = trimmed.indexOf(sep);
    while (idx >= 0) {
      const left = trimmed.slice(0, idx).trim();
      const right = trimmed.slice(idx + sep.length).trim();
      // 正文自身常含 \n\n：不能只按「切成恰好 2 段」判断，要扫每个分隔点。
      // 阈值不宜过高：短答复（如一行天气）双份拼接也可能只有 ~40 字。
      if (left.length >= 12 && left === right) return left;
      idx = trimmed.indexOf(sep, idx + sep.length);
    }
  }
  if (trimmed.length % 2 === 0) {
    const half = trimmed.length / 2;
    const a = trimmed.slice(0, half);
    const b = trimmed.slice(half);
    if (a === b && a.trim().length >= 12) return a.trim();
  }
  return trimmed;
}

/** 在候选中选更长正文，但先折叠「双份拼接」假更长。 */
export function pickPreferredAgentContent(...candidates: Array<string | undefined>): string {
  let best = "";
  for (const raw of candidates) {
    const text = collapseDuplicatedAgentContent(String(raw || ""));
    if (text.length > best.length) best = text;
  }
  return best;
}

/**
 * 去掉重复正文 text part（同文或互为前缀超集只留一份），保留工具/思考顺序。
 * soft-append 与未冲刷 delta 竞态时易出现 text:0 + text:soft:0 双份。
 */
/** finalized 后只补 live 正文：不整段重建 timeline，避免列表 remount / 闪动。 */
export function livePartsHaveTextPart(parts: AgentDetailedPart[] | undefined | null): boolean {
  if (!Array.isArray(parts)) return false;
  return parts.some((part) => {
    const type = String((part as { type?: string }).type || "");
    const id = String((part as { id?: string }).id || "");
    if (type !== "text" && !id.startsWith("text:")) return false;
    return Boolean(pickPreferredAgentContent(String((part as { text?: string }).text || "")));
  });
}

/** 已收口的失败/中止重试（进行中的 phase=started 不算）。 */
export function isSettledRetryPart(part: AgentDetailedPart): boolean {
  const type = String((part as { type?: string }).type || "");
  if (type !== "runtime.retry") return false;
  const phase = String((part as { phase?: string }).phase || "").trim();
  const status = String((part as { status?: string }).status || "").trim().toLowerCase();
  const success = (part as { success?: boolean | null }).success;
  if (phase === "started" || status === "running") return false;
  if (phase === "completed" && success === true) return false;
  return true;
}

/**
 * DSH 回合相位：一回合一助手气泡的开放/进行中/已收口。
 * remap / 插 user / 对账保留 / UI 合并都只问这一处，禁止再叠两套「retry 算不算实质」。
 *
 * - open：可 remap 占位、可把新 user 插到前面
 * - active：同 turn 仍可 remap（含进行中 runtime.retry）；新 user 必须 append
 * - settled：禁 remap、禁 insert-before、对账必须保留
 */
export type AssistantTurnPhase = "open" | "active" | "settled";

export type AssistantTurnPhaseMessage = {
  id?: string;
  content?: string;
  error?: string;
};

function partTurnContribution(
  part: AgentDetailedPart
): AssistantTurnPhase | null {
  const type = String((part as { type?: string }).type || "");
  if (type === "text" || type === "reasoning") {
    return String((part as { text?: string }).text || "").trim() ? "settled" : null;
  }
  if (type === "toolCall") return "settled";
  if (type === "runtime.failure") return "settled";
  if (type === "runtime.retry") {
    return isSettledRetryPart(part) ? "settled" : "active";
  }
  return null;
}

export function assistantTurnPhase(
  msg: AssistantTurnPhaseMessage | undefined | null,
  parts: AgentDetailedPart[] | undefined | null
): AssistantTurnPhase {
  if (String(msg?.error || "").trim()) return "settled";
  if (String(msg?.content || "").trim()) return "settled";
  let sawActive = false;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      const hit = partTurnContribution(part);
      if (hit === "settled") return "settled";
      if (hit === "active") sawActive = true;
    }
  }
  return sawActive ? "active" : "open";
}

/** 本地 assistant-* 占位是否仍可 remap 到 server id（open|active；settled 禁止）。 */
export function canRemapAssistantPlaceholder(
  msg: AssistantTurnPhaseMessage | undefined | null,
  parts: AgentDetailedPart[] | undefined | null,
  options?: { frozen?: boolean }
): boolean {
  const id = String(msg?.id || "").trim();
  if (!id.startsWith("assistant-")) return false;
  if (options?.frozen) return false;
  return assistantTurnPhase(msg, parts) !== "settled";
}

/**
 * 段头「已运行 N 个步骤」计数：只数展开列表真实渲染的工具调用。
 * reasoning（模型内部思考）不渲染成步骤行，若计入会出现
 * 「显示 N 步实际只有 1 步」（2026-12-03 实证：重启后历史
 * thinking+thinking+find 合并进一段，段头 3 步展开只有 1 个 find）。
 * 纯思考段（流式中还没出现工具）没有可数调用，回退 1 保证不显示 0 步。
 */
export function agentSegmentStepCount<TGroup extends { kind: string }>(
  steps: readonly TGroup[]
): number {
  // 思考不算步骤：纯思考段返回 0，由调用方隐藏「N 个步骤」描述，
  // 不再兜底 1（那会把“只思考了一小段”伪装成 1 个步骤）。
  return steps.reduce((sum, step) => {
    if (step.kind === "reasoning") return sum;
    if (step.kind === "context" || step.kind === "tool-batch") {
      const parts = ((step as { parts?: unknown }).parts || []) as Array<{ type?: string }>;
      const calls = parts.filter(
        (part) => String(part?.type || "") !== "reasoning"
      ).length;
      return sum + calls;
    }
    return sum + 1;
  }, 0);
}

/** 新 user 是否可插到该助手前面（仅 open）。 */
export function canInsertUserBeforeAssistant(
  msg: AssistantTurnPhaseMessage | undefined | null,
  parts: AgentDetailedPart[] | undefined | null
): boolean {
  return assistantTurnPhase(msg, parts) === "open";
}

/** 对账是否保留该 live 助手行（非 open）。 */
export function shouldKeepLiveAssistant(
  msg: AssistantTurnPhaseMessage | undefined | null,
  parts: AgentDetailedPart[] | undefined | null
): boolean {
  return assistantTurnPhase(msg, parts) !== "open";
}

/** UI：相邻助手是否可合并——有 turnId 时只认同同一 turn，跨 turn 一律不并。 */
/**
 * 历史 JSONL 没写 turnId，重启后相邻 assistant 行均为空：此时允许合并，
 * 依赖调用方「只看相邻 assistant，user 行会打断合并」保证不跨回合误并。
 */
export function mayMergeAdjacentAssistants(
  turnIdA: string | undefined | null,
  turnIdB: string | undefined | null
): boolean {
  const a = String(turnIdA || "").trim();
  const b = String(turnIdB || "").trim();
  if (!a && !b) return true;
  return Boolean(a && b && a === b);
}

/** 这条助手只有重试/失败标签，没有正文、思考或工具。 */
function isRetryOnlyAssistant(
  msg: AssistantTurnPhaseMessage | undefined | null,
  parts: AgentDetailedPart[] | undefined | null
): boolean {
  if (String(msg?.content || "").trim()) return false;
  if (!Array.isArray(parts) || parts.length === 0) return false;
  return parts.every((part) => {
    const type = String((part as { type?: string }).type || "");
    return type === "runtime.retry" || type === "runtime.failure";
  });
}

/**
 * 同一次 run 里，只有「还没写出正文/工具」或「只剩重试标签」的尾气泡可以复用。
 * 已经出现过的工具、思考、正文必须留在原气泡：再 remap 会把它们收成下一条 message id，
 * message.completed 按单条重建 live 时过程内容就没了。
 * 跨 turn 仍只允许 open|active 的 assistant-* 占位。
 */
export function canRemapAssistantForTurn(
  last: (AssistantTurnPhaseMessage & { role?: string; turnId?: string }) | undefined | null,
  turnId: string | undefined | null,
  parts: AgentDetailedPart[] | undefined | null,
  options?: { frozen?: boolean; pendingTools?: boolean }
): boolean {
  if (!last || last.role !== "assistant") return false;
  const currentTurn = String(turnId || "").trim();
  const rowTurn = String(last.turnId || "").trim();
  const sameTurn = Boolean(currentTurn && rowTurn && currentTurn === rowTurn);
  if (sameTurn) {
    const phase = assistantTurnPhase(last, parts);
    if (phase !== "settled") return true;
    return isRetryOnlyAssistant(last, parts);
  }
  if (options?.frozen || options?.pendingTools) return false;
  return canRemapAssistantPlaceholder(last, parts);
}

/**
 * live parts 是否含用户可见内容（= phase !== open）。
 * history 对账保留 live 行、commitUser 开放占位等读路径复用。
 */
export function livePartsHaveVisibleContent(
  parts: AgentDetailedPart[] | undefined | null
): boolean {
  return assistantTurnPhase(null, parts) !== "open";
}

export function appendMissingTextPartsToLive(
  parts: AgentDetailedPart[] | undefined | null,
  textBlocks: string[]
): { parts: AgentDetailedPart[]; changed: boolean } {
  const current = Array.isArray(parts) ? [...parts] : [];
  if (textBlocks.length === 0) {
    return { parts: current, changed: false };
  }
  let changed = false;
  let ordinal = 0;
  for (const raw of textBlocks) {
    const blockText = pickPreferredAgentContent(raw);
    if (!blockText) continue;
    ordinal += 1;
    const already = current.some((part) => {
      const type = String((part as { type?: string }).type || "");
      const id = String((part as { id?: string }).id || "");
      if (type !== "text" && !id.startsWith("text:")) return false;
      const prev = pickPreferredAgentContent(String((part as { text?: string }).text || ""));
      if (!prev) return false;
      return prev === blockText || prev.startsWith(blockText) || blockText.startsWith(prev);
    });
    if (already) continue;
    changed = true;
    current.push({
      id: `text:soft:${ordinal - 1}`,
      type: "text",
      text: blockText
    } as AgentDetailedPart);
  }
  if (!changed) {
    return { parts: Array.isArray(parts) ? parts : [], changed: false };
  }
  return { parts: dedupeAgentDuplicateTextParts(current), changed: true };
}

export function dedupeAgentDuplicateTextParts(
  parts: AgentDetailedPart[] | undefined | null
): AgentDetailedPart[] {
  const rows = Array.isArray(parts) ? parts : [];
  const out: AgentDetailedPart[] = [];
  for (const part of rows) {
    if (!part) continue;
    const type = String((part as { type?: string }).type || "");
    if (type !== "text") {
      out.push(part);
      continue;
    }
    const text = pickPreferredAgentContent(String((part as { text?: string }).text || ""));
    if (!text) continue;
    const hit = out.findIndex((item) => {
      if (String((item as { type?: string }).type || "") !== "text") return false;
      const prev = pickPreferredAgentContent(String((item as { text?: string }).text || ""));
      if (!prev) return false;
      return prev === text || prev.startsWith(text) || text.startsWith(prev);
    });
    if (hit < 0) {
      out.push({ ...(part as object), type: "text", text } as AgentDetailedPart);
      continue;
    }
    const prev = String((out[hit] as { text?: string }).text || "").trim();
    if (text.length > prev.length) {
      out[hit] = { ...(out[hit] as object), type: "text", text } as AgentDetailedPart;
    }
  }
  return out;
}

/**
 * 流式瞬态保护：只把「有序流式正文块（text:0/text:1…）之前」迟到的工具/思考提到
 * 正文前——这些工具若留在末尾会渲染成「正文下面挂工具卡」。首块正文之后到达的
 * 操作保持原生 JSONL 时序（跟随正文穿插），段卡合并由 buildAgentActivityRows 处理。
 * 完成/history 的时序本身就是权威的，不应整体重排。
 */
export function liftAgentProcessPartsBeforeText(
  parts: AgentDetailedPart[] | undefined | null
): AgentDetailedPart[] {
  const rows = Array.isArray(parts) ? parts : [];
  const lifted: AgentDetailedPart[] = [];
  const tail: AgentDetailedPart[] = [];
  let seenOrderedText = false;
  let changed = false;
  for (const part of rows) {
    if (!part) continue;
    const type = String((part as { type?: string }).type || "");
    const isText = type === "text" && Boolean(String((part as { text?: string }).text || "").trim());
    if (isText) {
      seenOrderedText = true;
      tail.push(part);
      continue;
    }
    if (
      type === "toolCall"
      || type === "reasoning"
      || type === "runtime.failure"
      || type === "runtime.retry"
    ) {
      if (!seenOrderedText) {
        lifted.push(part);
        changed = true;
      } else {
        tail.push(part);
      }
      continue;
    }
    (seenOrderedText ? tail : lifted).push(part);
    if (!seenOrderedText) changed = true;
  }
  if (!changed) return rows;
  return [...lifted, ...tail];
}

export function buildAgentReplyMarkdownFromParts(parts: AgentDetailedPart[] | undefined | null): string {
  const rows = Array.isArray(parts) ? parts : [];
  const out: string[] = [];
  for (const p of rows) {
    if (!p) continue;
    if (String((p as any)?.type || "") !== "text") continue;
    const text = String((p as any)?.text ?? "").trim();
    if (text) out.push(text);
  }
  return collapseDuplicatedAgentContent(stripGiteamDiagnosticNoise(out.join("\n\n")));
}

/**
 * 可见时间线判定：boundary 是「隐藏推理摘要」时插入的不可见分隔（渲染为 null）。
 * 「有组但全不可见」不得挤掉「思考中」占位——否则占位消失、行塌到 0、正文到达再弹回
 * （发送后几秒标签消失 → 列表下移的根因）。
 */
/** 暂停/中止类错误标记（App 与消息流共用判定）。 */
export function isPauseFailureText(text: string): boolean {
  return /^(已暂停|已中止|aborted)$/i.test(String(text || "").trim());
}

/** @deprecated 用 assistantTurnPhase !== "open" && !== 仅 active；保留薄包装兼容旧调用。 */
export function livePartsBlockAssistantRemap(
  parts: AgentDetailedPart[] | undefined | null
): boolean {
  return assistantTurnPhase(null, parts) === "settled";
}

export function hasVisibleTimelineGroups(groups: AgentAssistantRenderGroup[]): boolean {
  return groups.some((group) => group.kind !== "boundary");
}

/**
 * 活动段（Activity Segment）划分——对齐官方 aria Task 语义：
 * 一段连续的 agent 工作（思考/探索/命令/编辑…）收进一个可折叠卡片；
 * 每个可见正文（text）都是段落锚：正文前的连续工作切段，正文成为正文行，
 * 正文之后的新工作再开新段。
 * 流式与完成态使用同一套划分——过程中穿插的段卡就在真实时序位置，
 * 结束时不发生「堆顶 → 重排」跳变；steps 里的 tool-batch 合并、
 * anchor 稳定 key 由调用方先行处理。
 */
export type AgentActivityRow<TGroup> =
  | { kind: "segment"; key: string; steps: TGroup[] }
  | { kind: "text"; key: string; text: string };

export function buildAgentActivityRows<TGroup extends { kind: string }>(
  groups: TGroup[],
  options: {
    keyOf: (group: TGroup) => string;
    textOf: (group: TGroup) => string;
  }
): AgentActivityRow<TGroup>[] {
  const rows: AgentActivityRow<TGroup>[] = [];
  let steps: TGroup[] = [];
  let firstKey = "";
  const flush = () => {
    if (steps.length > 0) {
      rows.push({ kind: "segment", key: firstKey, steps });
    }
    steps = [];
    firstKey = "";
  };
  const isTextLike = (group: TGroup): string => {
    if (group.kind !== "part") return "";
    return options.textOf(group);
  };
  for (const group of groups) {
    // 隐藏思考产生的不可见 boundary 不再切开段落（它是旧分组间距混乱的来源之一）。
    if (group.kind === "boundary") continue;
    const text = isTextLike(group);
    if (text) {
      // 正文 = 段落锚。流式中增长中的末尾正文同样作为正文行渲染在真实时序位置，
      // 后续工具会在它下面开新段——与完成态逐帧同构，结束时不重排。
      flush();
      rows.push({ kind: "text", key: options.keyOf(group), text });
      continue;
    }
    if (steps.length === 0) firstKey = options.keyOf(group);
    steps.push(group);
  }
  flush();
  return rows;
}

export function buildAgentAssistantRenderGroups(
  parts: AgentDetailedPart[] | undefined | null,
  options: { liftProcessParts?: boolean } = {}
): AgentAssistantRenderGroup[] {
  // streaming 只修「正文块之前迟到工具」这一种瞬态乱序；正文块之后的操作保持
  // 原生时序，跟着正文穿插。完成态/history 不做任何重排——“工具 → 正文 → 工具
  // → 正文”必须原样保留，段卡按穿插时序切开。
  const rows = options.liftProcessParts
    ? liftAgentProcessPartsBeforeText(parts)
    : Array.isArray(parts)
      ? parts
      : [];
  const out: AgentAssistantRenderGroup[] = [];
  let i = 0;
  while (i < rows.length) {
    const cur = rows[i];
    const t = String((cur as any)?.type || "");
    const tool = String((cur as any)?.toolName || "");
    if (t === "toolCall" && isAgentContextTool(tool)) {
      const batch: AgentDetailedPart[] = [cur];
      i += 1;
      while (i < rows.length) {
        const nxt = rows[i];
        const nt = String((nxt as any)?.type || "");
        const ntool = String((nxt as any)?.toolName || "");
        if (nt === "toolCall" && isAgentContextTool(ntool)) {
          batch.push(nxt);
          i += 1;
          continue;
        }
        break;
      }
      // key 只用首条 part id：流式中组不断追加 part，lastId 会逐帧漂移 → React 把组当作
      // 新元素卸载重挂载，重挂载的中间帧可能让末尾 reasoning 临时成为 lastGroupIndex 而闪烁。
      const firstId = String((batch[0] as any)?.id || "");
      out.push({ kind: "context", key: `context:${firstId || i}`, parts: batch });
      continue;
    }
    if (t === "reasoning") {
      const batch: AgentDetailedPart[] = [cur];
      i += 1;
      while (i < rows.length) {
        const nxt = rows[i];
        const nt = String((nxt as any)?.type || "");
        if (nt === "reasoning") {
          batch.push(nxt);
          i += 1;
          continue;
        }
        break;
      }
      const firstId = String((batch[0] as any)?.id || "");
      out.push({ kind: "reasoning", key: `reasoning:${firstId || i}`, parts: batch });
      continue;
    }
    if (t === "turn-boundary") {
      const pid = String((cur as any)?.id || "");
      out.push({ kind: "boundary", key: `boundary:${pid || i}` });
      i += 1;
      continue;
    }
    const pid = String((cur as any)?.id || "");
    out.push({ kind: "part", key: `part:${pid || i}`, part: cur });
    i += 1;
  }
  return out;
}

/**
 * 同一轮多次 runtime.retry 只留最后一条；failure 最多一条。
 * 成功的重试不保留——否则会一直挂在最新正文下面。
 */
/**
 * 回合结束后 live parts 与全量 history details 的合并。
 * live 只有流式期收到的部分工具（断线/漏事件常见），history 是 JSONL 权威快照；
 * 二者并集合并：缺失的 history 工具/正文补进来，重复的按内容取更长的一份。
 * 身份规则：toolCall 按 toolCallId（跨来源稳定）；text/reasoning 的 live id
 * （`reasoning:{index}`/`text:{index}`）与 history id（`{mid}-reasoning-{n}`）不同源，
 * 必须按内容互相包含判重，否则同一段思考会渲染两遍。
 */
export function unionAgentParts(
  liveParts: AgentDetailedPart[] | undefined | null,
  historyParts: AgentDetailedPart[] | undefined | null
): AgentDetailedPart[] {
  const live = Array.isArray(liveParts) ? liveParts.filter(Boolean) : [];
  const history = Array.isArray(historyParts) ? historyParts.filter(Boolean) : [];
  if (live.length === 0) return history;
  if (history.length === 0) return live;
  const keyOf = (part: AgentDetailedPart): string => {
    const row = part as { id?: string; toolCallId?: string; type?: string };
    if (String(row.type || "") === "toolCall") {
      return `tool:${String(row.toolCallId || row.id || "").trim()}`;
    }
    return "";
  };
  // text/reasoning 按内容身份索引：同一 type 内互相包含视为同一段内容。
  const liveKeys = new Set<string>();
  const contentIndex = new Map<string, number[]>();
  const contentOf = (part: AgentDetailedPart): string =>
    String((part as { text?: string }).text || "").trim();
  const typeOf = (part: AgentDetailedPart): string => String((part as { type?: string }).type || "");
  live.forEach((part, index) => {
    const key = keyOf(part);
    if (key) liveKeys.add(key);
    const text = contentOf(part);
    if (!text) return;
    const type = typeOf(part);
    if (type !== "text" && type !== "reasoning") return;
    const bucket = contentIndex.get(type) || [];
    bucket.push(index);
    contentIndex.set(type, bucket);
  });
  const out = [...live];
  const contents = live.map(contentOf);
  const absorbDuplicate = (type: string, text: string): boolean => {
    const bucket = contentIndex.get(type);
    if (!bucket) return false;
    for (const index of bucket) {
      const existing = contents[index];
      if (!existing) continue;
      if (existing !== text && !existing.startsWith(text) && !text.startsWith(existing)) continue;
      if (text.length > existing.length) {
        contents[index] = text;
        out[index] = { ...(out[index] as object), type, text } as AgentDetailedPart;
      }
      return true;
    }
    return false;
  };
  for (const part of history) {
    const key = keyOf(part);
    if (key && liveKeys.has(key)) continue;
    const type = typeOf(part);
    if (type === "text" || type === "reasoning") {
      const text = contentOf(part);
      if (!text) continue;
      if (absorbDuplicate(type, text)) continue;
    }
    out.push(part);
    contents.push(contentOf(part));
  }
  return out;
}

export function coalesceRuntimeParts(parts: AgentDetailedPart[]): AgentDetailedPart[] {
  let latestRetry: AgentDetailedPart | null = null;
  let failure: AgentDetailedPart | null = null;
  const rest: AgentDetailedPart[] = [];
  for (const part of parts) {
    const type = String((part as { type?: string }).type || "");
    if (type === "runtime.retry") {
      const phase = String((part as { phase?: string }).phase || "").trim();
      const success = (part as { success?: boolean | null }).success;
      // 成功重试对用户已无信息量，丢弃以免黏在正文下方。
      if (phase === "completed" && success === true) continue;
      // 相邻 assistant 合并时可能叠到多条 retry：取 attempt 更大的，避免
      // 「重试中 3/10」收口后被旧的 2/10 盖掉。
      if (!latestRetry) {
        latestRetry = part;
      } else {
        const prevAttempt = Number((latestRetry as { attempt?: number }).attempt) || 0;
        const nextAttempt = Number((part as { attempt?: number }).attempt) || 0;
        if (nextAttempt >= prevAttempt) latestRetry = part;
      }
      continue;
    }
    if (type === "runtime.failure") {
      failure = part;
      continue;
    }
    rest.push(part);
  }
  if (latestRetry) rest.push(latestRetry);
  if (failure) rest.push(failure);
  return rest;
}
