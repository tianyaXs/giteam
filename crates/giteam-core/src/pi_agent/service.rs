use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::OnceLock;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use futures::lock::Mutex as AsyncMutex;
use pi::sdk::{create_agent_session, AbortHandle, AgentSessionHandle, SessionOptions, ToolFactory};
use thiserror::Error;

use super::context_breakdown::{
    billed_prompt_tokens, build_context_breakdown, estimate_tool_schema_tokens,
    ContextBreakdownInput,
};
use super::interactions::{InteractionHub, InteractionRunContext, InteractionStore};
use super::messages::{
    assign_stable_message_ids, attach_session_usage, project_session_usage, AgentUsageProjection,
};
use super::provider_sanitizer::{
    ensure_tool_call_id_sanitizer, shorten_tool_call_id, OPENAI_TOOL_CALL_ID_MAX_LEN,
};
use super::subagents::{SubagentHost, SubagentSpawnRequest, SubagentSpawnResult};
use super::tools::{collect_tool_schema_blobs, GiteamToolFactory};
use super::{
    ensure_pi_agent_dir_env, AgentEvent, AgentEventEnvelope, AgentInteraction,
    AgentInteractionReply, AgentMessage, AgentModelInfo, AgentPart, AgentProviderInfo, AgentRole,
    AgentSessionStatus, CustomProviderInput, PiEventTranslator, PiRuntimeInfo, ProviderCatalog,
    SecretStore,
};

pub type AgentEventSink = Arc<dyn Fn(AgentEventEnvelope) + Send + Sync>;
pub type AgentEventReceiver = Receiver<AgentEventEnvelope>;

#[derive(Clone)]
pub struct PiSessionConfig {
    pub repo_path: PathBuf,
    pub session_dir: PathBuf,
    pub session_path: Option<PathBuf>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
    pub system_prompt: Option<String>,
    pub append_system_prompt: Option<String>,
    pub enabled_tools: Option<Vec<String>>,
    pub extension_paths: Vec<PathBuf>,
    pub no_session: bool,
    /// Thinking level（"off"/"minimal"/"low"/"medium"/"high"/"xhigh"）。
    pub thinking: Option<String>,
    /// 单次 run 的最大工具迭代次数。`None` = 不限制（映射为 `usize::MAX`，
    /// pi 侧 never-warn/never-stop）；`Some(n)` 透传 pi 的迭代预算与 80% 移交警告。
    pub max_tool_iterations: Option<usize>,
    /// 内置浏览器控制器（desktop 注入实现；CLI/control 为 None）。
    pub browser_controller: super::browser_controller::SharedBrowserController,
    /// OS 控制器（computer_use 执行层；desktop 注入实现，CLI/control 为 None）。
    pub os_controller: super::os_controller::SharedOsController,
    /// 父会话 id（子 agent session 填写）。
    pub parent_session_id: Option<String>,
    /// 触发 spawn 的父 tool_call_id。
    pub parent_tool_call_id: Option<String>,
    /// `"primary"` | `"subagent"`；默认 primary。
    pub session_kind: String,
    /// 子会话专用：父 run 事件投影 sink。审批门禁用它把子会话的
    /// requested/resolved 事件镜像到父 stream，桌面端才能看到子 agent 权限卡。
    pub parent_event_sink: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
    /// 固定显示名（如「系统检查」「首页策展」）。系统 agent 会话的首条
    /// 用户消息是机器简报，不适合做标题；指定后跳过标题派生。
    /// `None` = 维持首条用户消息摘要的默认派生。
    pub display_title: Option<String>,
}

impl std::fmt::Debug for PiSessionConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("PiSessionConfig")
            .field("repo_path", &self.repo_path)
            .field("session_dir", &self.session_dir)
            .field("session_path", &self.session_path)
            .field("provider", &self.provider)
            .field("model", &self.model)
            .field("api_key", &self.api_key.as_ref().map(|_| "[redacted]"))
            .field("system_prompt", &self.system_prompt)
            .field("append_system_prompt", &self.append_system_prompt)
            .field("enabled_tools", &self.enabled_tools)
            .field("extension_paths", &self.extension_paths)
            .field("no_session", &self.no_session)
            .field("thinking", &self.thinking)
            .field("max_tool_iterations", &self.max_tool_iterations)
            .field("parent_session_id", &self.parent_session_id)
            .field("parent_tool_call_id", &self.parent_tool_call_id)
            .field("session_kind", &self.session_kind)
            .field("display_title", &self.display_title)
            .field(
                "parent_event_sink",
                &self.parent_event_sink.as_ref().map(|_| "[sink]"),
            )
            .finish()
    }
}

impl PiSessionConfig {
    #[must_use]
    pub fn persistent(repo_path: impl Into<PathBuf>, session_dir: impl Into<PathBuf>) -> Self {
        Self {
            repo_path: repo_path.into(),
            session_dir: session_dir.into(),
            session_path: None,
            provider: None,
            model: None,
            api_key: None,
            system_prompt: None,
            append_system_prompt: None,
            enabled_tools: None,
            extension_paths: Vec::new(),
            no_session: false,
            thinking: None,
            max_tool_iterations: None,
            browser_controller: None,
            os_controller: None,
            parent_session_id: None,
            parent_tool_call_id: None,
            session_kind: "primary".to_string(),
            parent_event_sink: None,
            display_title: None,
        }
    }

    fn into_sdk_options(self) -> SessionOptions {
        // 未显式指定系统提示词时注入 Giteam 品牌的默认提示词；
        // 否则 pi 会用它自己的默认提示词（自我定位为 pi 并附带 pi 文档指引）。
        let base_prompt = self
            .system_prompt
            .or_else(|| Some(super::default_system_prompt(self.enabled_tools.as_deref())));
        // 模型纪律门控拼在品牌提示词尾部（append 段之前）：字节稳定、缓存友好。
        let system_prompt = match super::prompt::model_discipline_prompt(
            self.provider.as_deref(),
            self.model.as_deref(),
        ) {
            Some(discipline) => base_prompt.map(|base| format!("{base}\n\n{discipline}")),
            None => base_prompt,
        };
        // system append 只保留稳定段：项目记忆 → 工作区快照。
        // skills 走官方 `SessionOptions.skills_prompt` 槽位（见 docs/sdk.md），
        // 不再塞进 append，避免与 memory/workspace 混槽。
        // digest 与调用方 extra 在 prompt 发送时组成 runtime user snapshot，
        // 避免 pi 后续追加 Project Context/date/cwd 把动态段重新挤到中间。
        // AGENTS.md/CLAUDE.md 不在此注入——pi 的 # Project Context 通道会收集
        // （含祖先目录），此处再注入会导致双重注入。
        // 子 agent（Hermes skip_context_files）：保留记忆与工作区快照，不注入
        // 全局 skills 目录，避免 ephemeral 任务提示被 skill 清单淹没、拖慢首轮。
        // 快照的执行类信息（放行清单）只注入有 bash/edit/write 能力的会话：
        // 只读子代理收到 `Pre-approved: bash:...` 只是指向不存在工具的诱导。
        let is_subagent = self.session_kind == "subagent";
        let can_execute = match self.enabled_tools.as_deref() {
            // None = 全量工具（含 bash/edit/write）。
            None => true,
            Some(tools) => tools
                .iter()
                .any(|tool| tool == "bash" || tool == "edit" || tool == "write"),
        };
        let mut append_parts: Vec<String> = Vec::new();
        if let Some(memory) = wrap_project_memory(&self.repo_path) {
            append_parts.push(memory);
        }
        append_parts.push(super::environment::build_workspace_context(
            &self.repo_path,
            can_execute,
        ));
        let append_system_prompt = (!append_parts.is_empty()).then(|| append_parts.join("\n\n"));
        let skills_prompt = if matches!(self.session_kind.as_str(), "subagent" | "system") {
            // 子 agent：ephemeral 任务不被 skill 清单淹没；系统巡检：无工具、
            // 简报自带全部输入，技能清单纯浪费 token。
            None
        } else {
            super::skills::build_skills_prompt(&self.repo_path)
        };
        // 不把 RetryPolicy 交给 SessionOptions：pi 把所有 HTTP 429 当可重试，
        // 无法区分瞬时限流与「余额不足 / 无资源包」。后者在 SDK 内连重试 10 次
        // 只会让 UI 卡在空的「运行中 1 个步骤」。瞬时重试改由 prompt 外层
        // 在 `is_quota_error` 门禁后处理（settings.json 的 maxRetries 仍生效）。
        let retry = None;
        // 对齐 DSH compaction-basic 的「压力优先」策略（threshold 0.8 /
        // 保留尾部 16%）：pi 的默认 trigger 是窗口减 reserve，等价于 ~87%
        // 才动手。子 agent 跑长探索时上下文贴着窗口增长（实测 145K+），
        // 太晚压缩会撞 provider 硬限或让 LLM 在超大 prompt 上长时间静默——
        // 这正是 stall 误判的主要来源。这里用显式 threshold_percent=80%
        // 提前触发，配合 mode=ShakeFirst（先免费 shake 裁工具输出，
        // 不够再 LLM summary），与 dsh「先 prune 后 summary」完全同构。
        // 主会话保持默认策略，用户显式配置 settings.json 时 pi 自己优先。
        let compaction_settings = if is_subagent {
            Some(pi::sdk::ResolvedCompactionSettings {
                enabled: true,
                context_window_tokens: pi::sdk::ResolvedCompactionSettings::default()
                    .context_window_tokens,
                reserve_tokens: pi::sdk::ResolvedCompactionSettings::default().reserve_tokens,
                keep_recent_tokens: pi::sdk::ResolvedCompactionSettings::default()
                    .keep_recent_tokens,
                threshold_percent: Some(80.0),
                threshold_tokens: None,
                method_order: None,
                mode: pi::compaction::AutoCompactionMode::ShakeFirst,
                render_mode: Default::default(),
            })
        } else {
            None
        };
        SessionOptions {
            compaction_settings,
            provider: self.provider,
            model: self.model,
            api_key: self.api_key,
            thinking: self
                .thinking
                .as_deref()
                .and_then(|level| level.parse().ok()),
            system_prompt,
            append_system_prompt,
            skills_prompt,
            retry,
            enabled_tools: self.enabled_tools,
            working_directory: Some(self.repo_path),
            no_session: self.no_session,
            session_path: self.session_path,
            session_dir: Some(self.session_dir),
            extension_paths: self.extension_paths,
            // 默认 200 硬顶，防止失控循环；调用方可显式传入更大值。
            max_tool_iterations: self.max_tool_iterations.unwrap_or(200),
            ..SessionOptions::default()
        }
    }
}

/// 资产图谱近期变更摘要（跨会话感知的被动注入层）。
/// 图谱未挂载或图为空时返回 None（零成本跳过）。
fn wrap_asset_graph_digest(
    repo_path: &std::path::Path,
    exclude_session_id: Option<&str>,
    relevance_query: Option<&str>,
) -> Option<String> {
    let graph = crate::asset_graph::attached(repo_path)?;
    let graph = graph.lock().ok()?;
    let digest =
        graph
            .query()
            .recent_changes_digest_filtered(8, exclude_session_id, relevance_query);
    (!digest.is_empty()).then_some(digest)
}

/// 追加一条 runtime 快照 Custom。append-only：已落盘的会话条目不可变，
/// pi 会在下次 autosave 校验内存/磁盘指纹，回改旧条目必然造成持久化冲突。
async fn write_runtime_context_snapshot(
    handle: &AgentSessionHandle,
    content: String,
) -> Result<(), String> {
    let cx = pi::sdk::AgentCx::for_request();
    let mut session = handle
        .session()
        .session
        .lock(cx.cx())
        .await
        .map_err(|error| error.to_string())?;
    let timestamp = i64::try_from(now_ms()).unwrap_or(0);
    session.append_model_message(super::runtime_context::runtime_context_message(
        content, timestamp,
    ));
    Ok(())
}

async fn load_session_usage_projection(
    handle: &AgentSessionHandle,
) -> Result<AgentUsageProjection, String> {
    let cx = pi::sdk::AgentCx::for_request();
    let session = handle
        .session()
        .session
        .lock(cx.cx())
        .await
        .map_err(|error| error.to_string())?;
    Ok(project_session_usage(&session.entries_for_current_path()))
}

/// 读取项目记忆（仅 GITEAM.md）并用「项目记忆」小节包裹，供 append 段拼接。
/// AGENTS.md/CLAUDE.md 由 pi 的 # Project Context 通道注入（含祖先目录收集），
/// 此处不再回退读取，避免同一文件被双重注入。
fn wrap_project_memory(repo_path: &std::path::Path) -> Option<String> {
    super::project_memory::read_project_memory(repo_path)
        .map(|memory| format!("# 项目记忆 (GITEAM.md)\n{memory}"))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiSessionSummary {
    pub session_id: String,
    pub repo_path: PathBuf,
    pub provider: String,
    pub model: String,
    pub message_count: Option<usize>,
    /// 最近一次活动（创建/prompt/模型切换）的毫秒时间戳，供侧栏排序展示。
    pub updated_at_ms: u64,
    /// 会话标题（首条用户消息摘要）；pi SessionHeader 无标题字段，
    /// 由本服务派生并缓存在 record 中。空会话为 None。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// `"primary"` | `"subagent"`。
    #[serde(default = "default_session_kind")]
    pub session_kind: String,
    /// 子 agent 的父会话；主会话为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
    /// 触发该子 session 的父 task toolCallId；主会话为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_tool_call_id: Option<String>,
}

fn default_session_kind() -> String {
    "primary".to_string()
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedSessionRecord {
    schema_version: u32,
    session_id: String,
    repo_path: PathBuf,
    session_dir: PathBuf,
    session_path: PathBuf,
    provider: String,
    model: String,
    no_session: bool,
    updated_at_ms: u64,
    /// 派生标题缓存；旧 catalog 无此字段，靠 default 兼容。
    #[serde(default)]
    title: Option<String>,
    /// 工具白名单（Plan 模式限定只读 6 工具）；未限定时 None。持久化以便
    /// set_session_options 重建 handle 与冷启动恢复时回填，旧 catalog 靠 default 兼容。
    #[serde(default)]
    enabled_tools: Option<Vec<String>>,
    /// 用户层系统提示追加段（Build/Plan 模式提示）；恢复与重建时回填。
    #[serde(default)]
    append_system_prompt: Option<String>,
    /// 推理强度（off/minimal/low/medium/high/xhigh）；持久化以便恢复时回填，旧 catalog 靠 default 兼容。
    #[serde(default)]
    thinking: Option<String>,
    /// 单次 prompt 工具调用上限；持久化以便恢复时回填，旧 catalog 靠 default 兼容。
    #[serde(default)]
    max_tool_iterations: Option<usize>,
    /// 权限预设（default / auto_review / full_access）；旧 catalog 缺省按 default。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    permission_preset: Option<String>,
    /// `"primary"` | `"subagent"`；旧 catalog 缺省按 primary。
    #[serde(default = "default_session_kind")]
    session_kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent_tool_call_id: Option<String>,
}

#[derive(Debug, Error)]
pub enum PiAgentError {
    #[error("Pi SDK error: {0}")]
    Sdk(String),
    #[error("agent session not found: {0}")]
    SessionNotFound(String),
    #[error("agent session already exists: {0}")]
    SessionAlreadyExists(String),
    #[error("agent run already exists: {0}")]
    RunAlreadyExists(String),
    #[error("agent session is already running: {0}")]
    SessionBusy(String),
    #[error("agent service state lock is unavailable: {0}")]
    State(String),
    #[error("agent session persistence failed: {0}")]
    Persistence(String),
    #[error("agent secret store failed: {0}")]
    Secret(String),
    #[error("agent provider catalog failed: {0}")]
    Provider(String),
    #[error("agent interaction failed: {0}")]
    Interaction(String),
}

/// 把 giteam 侧的图片能力判定同步进 pi 内核。pi 的 `model_accepts_images` 初始值
/// 来自 models.json 目录条目的 `input` 字段，自定义/未收录模型缺省为 `false`，会把
/// 出站 image block 替换成“不支持图片”占位符。giteam 对第三方端点采用乐观判定，
/// 两者不一致时以 giteam 为准（端点真不支持时仍由图片降级重试兜底）。
pub(crate) fn sync_model_image_support(agent: &mut pi::sdk::Agent, supports_images: bool) {
    agent.set_model_accepts_images(supports_images);
}

struct ManagedSession {
    repo_path: PathBuf,
    handle: AsyncMutex<AgentSessionHandle>,
    /// 审批/提问交互枢纽（PR6）：随 session 创建，run 上下文在 prompt 时绑定。
    hub: Arc<InteractionHub>,
    /// 已安装的 tool call id 清洗包装（见 provider_sanitizer）。pi 切换模型会
    /// 重建 provider 丢弃包装，prompt 前按指针比对重装。
    sanitized_provider: Mutex<Option<Arc<dyn pi::sdk::Provider>>>,
    /// prompt 会长时间占用 `handle` 锁；桌面/手机并发 `messages()` 时用此快照避免转圈卡住。
    message_snapshot: Arc<Mutex<Vec<AgentMessage>>>,
    /// 完整当前分支的 usage；实时完成事件按消息 id 替换，历史从原始 entries 重建。
    usage_projection: Arc<Mutex<AgentUsageProjection>>,
    /// 原 append_system_prompt 的调用方扩展；现改为每次 prompt 的 runtime snapshot。
    runtime_prompt: Option<String>,
    /// runtime Custom 的去重投影（内容变化才追加；不回改历史条目）。
    runtime_context: Mutex<super::runtime_context::RuntimeContextProjection>,
    /// 官方 turn control 安装前的 follow-up 缓冲（register_run → prompt_controlled
    /// 之间的窗口）。control 就绪后一次性 flush 进 `SessionControlHandle::follow_up`。
    pending_follow_ups: Mutex<Vec<String>>,
    /// 当前 controlled turn 的控制柄；`steer`/`abort` 跨线程使用。turn 结束即清空。
    live_turn_control: Mutex<Option<pi::session_control::SessionControlHandle>>,
    /// 内存侧会话类型；list 过滤优先读这里，避免 catalog 写入竞态把子会话漏进主列表。
    session_kind: String,
    parent_session_id: Option<String>,
    parent_tool_call_id: Option<String>,
    /// 工具白名单（与 catalog 同步），供上下文分类占用估计。
    enabled_tools: Mutex<Option<Vec<String>>>,
    /// 工具 schema 估计缓存（enabled_tools 变化时清空）。
    tool_schema_tokens: Mutex<Option<(u64, u64)>>,
    /// 本轮 prompt 固定桶采样；assistant 完成 / 事件路径写入 contextBreakdown。
    pending_context_breakdown: Arc<Mutex<Option<PendingContextBreakdown>>>,
    /// 插件变更 sticky 通知（内存侧）：变更时更新、保持到下次变更，随 runtime
    /// snapshot 注入。冷恢复丢失后由 baseline diff 重新驱动，见 plugins.rs
    /// refresh_plugin_change_notice。
    plugin_change_notice: Mutex<Option<String>>,
}

/// 本轮 prompt 采样上下文分类占用所需的慢变输入（完成时再拼 billed 残差）。
#[derive(Debug, Clone)]
struct PendingContextBreakdown {
    enabled_tools: Option<Vec<String>>,
    provider: Option<String>,
    model: Option<String>,
    sandbox_text: Option<String>,
    digest: Option<String>,
    runtime_extra: Option<String>,
    summary: Option<String>,
    tool_schema_tokens: (u64, u64),
}

struct ActiveRun {
    session_id: String,
    abort_handle: AbortHandle,
}

/// steer 结果：排队成功 / 会话空闲（调用方应转普通 prompt）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SteerOutcome {
    /// 已入队；`run_id` 是承载投递的活跃 run。经官方 `SessionControlHandle::follow_up`
    /// 在当前回合结束后注入同一 run；前端以 message.completed(user) 为投递信号。
    Queued { run_id: String },
    /// 无活跃 run——steer 无处投递，调用方应走 `prompt` 正常发送。
    Idle,
}

type EventSubscriberKey = (String, String);

/// 冷启动恢复失败缓存：避免 list_sessions 轮询时反复尝试重建并刷屏日志。
struct RestoreFailure {
    message: String,
    at: Instant,
}

/// 同一错误在此窗口内不再重试 restore / 不再打日志。
const RESTORE_FAILURE_COOLDOWN: Duration = Duration::from_secs(300);

/// 手动停止后留给 pi 收尾（感知 abort → persist_new_messages 落盘）的窗口秒数。
/// 流式/LLM 请求阶段 pi 毫秒级退出并落盘；工具执行阶段等当前工具完成。超时才
/// drop prompt future 兜底（此时该轮产物仍会丢，但之前轮次已被窗口内的收尾写入）。
const ABORT_DRAIN_SECS: u64 = 15;

pub struct PiAgentService {
    sessions: Mutex<HashMap<String, Arc<ManagedSession>>>,
    records: Mutex<HashMap<String, PersistedSessionRecord>>,
    catalog_path: Option<PathBuf>,
    active_runs: Mutex<HashMap<String, ActiveRun>>,
    subscribers: Arc<Mutex<HashMap<EventSubscriberKey, Vec<Sender<AgentEventEnvelope>>>>>,
    /// 每 run 事件环，供 SSE 重连按 sequence 补洞。
    event_buffers: super::events::EventBufferBus,
    /// 审批/提问 pending 注册表（PR6），跨 session 共享，按 id 裁决。
    interactions: Arc<InteractionStore>,
    /// 统一 secret vault。`None` 仅用于隔离测试（不触碰真实 vault 与环境变量）。
    secrets: Option<SecretStore>,
    /// 内置浏览器 controller（desktop 注入）。不可持久化，故由 service 全局持有——
    /// 冷启动恢复 / set_session_options 重建 handle 时复用此引用，避免 controller 随
    /// 重建丢失导致 browser_use 在热切/恢复后失效（实测缺陷：旧 session 调
    /// browser_use 报「内置浏览器仅在桌面端可用」）。
    browser_controller: Mutex<super::browser_controller::SharedBrowserController>,
    /// OS 控制器（computer_use）。同上：desktop 注入，全局槽跨重建复用。
    os_controller: Mutex<super::os_controller::SharedOsController>,
    /// `global()` / `bind_arc` 写入，供 TaskTool 的 SubagentHost 升级回 Arc。
    self_weak: Mutex<Option<Weak<PiAgentService>>>,
    /// session_id → 最近一次 restore 失败（模型缺失 / API Key 等）。
    restore_failures: Mutex<HashMap<String, RestoreFailure>>,
}

impl Default for PiAgentService {
    fn default() -> Self {
        Self::new()
    }
}

impl PiAgentService {
    #[must_use]
    pub fn global() -> &'static Arc<Self> {
        static SERVICE: OnceLock<Arc<PiAgentService>> = OnceLock::new();
        SERVICE.get_or_init(|| {
            let arc = Arc::new(Self::new_with_catalog(true));
            arc.bind_arc();
            arc
        })
    }

    /// 把 `Arc<Self>` 绑到 `self_weak`，使 TaskTool 能通过 SubagentHost 回调本实例。
    pub fn bind_arc(self: &Arc<Self>) {
        if let Ok(mut slot) = self.self_weak.lock() {
            *slot = Some(Arc::downgrade(self));
        }
    }

    #[must_use]
    pub fn new() -> Self {
        Self::new_with_catalog(false)
    }

    fn new_with_catalog(load_catalog: bool) -> Self {
        let catalog_path = global_catalog_path();
        let mut records = if load_catalog {
            load_catalog_records(catalog_path.as_ref())
        } else {
            HashMap::new()
        };
        let catalog_dirty = if load_catalog {
            migrate_repo_session_paths(&mut records)
        } else {
            false
        };
        // 生产模式（global）：先把 PI_CODING_AGENT_DIR 指到 Giteam 管理的目录，
        // 使 Pi 内部 AuthStorage/ModelRegistry 与本 service 的 vault 读写同一文件；
        // 然后 vault 与该目录下的 auth.json 对齐。必须在任何 Pi session 创建前完成。
        let secrets = if load_catalog {
            ensure_pi_agent_dir_env();
            // 须在首次 grep/find 前注入；pi 对 rg/fd 探测结果 OnceLock 缓存。
            let _ = crate::pi_agent::ensure_agent_bins();
            // Pi 云端默认 HTTP 整请求超时 60s；子 agent 调研/长流式很容易踩中。
            // 桌面端强制抬到 30 分钟（除非用户显式设置了 PI_HTTP_REQUEST_TIMEOUT_SECS）。
            // 0 = 不限时。见 pi::http::client::DEFAULT_REMOTE_REQUEST_TIMEOUT_SECS。
            ensure_agent_http_timeout();
            SecretStore::default_path().map(SecretStore::new)
        } else {
            None
        };
        let service = Self {
            sessions: Mutex::new(HashMap::new()),
            records: Mutex::new(records),
            catalog_path: if load_catalog { catalog_path } else { None },
            active_runs: Mutex::new(HashMap::new()),
            subscribers: Arc::new(Mutex::new(HashMap::new())),
            event_buffers: Arc::new(Mutex::new(HashMap::new())),
            interactions: Arc::new(InteractionStore::new()),
            secrets,
            browser_controller: Mutex::new(None),
            os_controller: Mutex::new(None),
            self_weak: Mutex::new(None),
            restore_failures: Mutex::new(HashMap::new()),
        };
        if catalog_dirty {
            let _ = service.persist_catalog();
        }
        // 待审批中断记录落盘（看板「上次会话中断」提示用）；无数据目录（单测等）静默跳过。
        if let Some(dir) = super::secrets::default_data_dir() {
            service
                .interactions
                .configure_persist(dir.join("interactions-pending.json"));
        }
        service
    }

    /// 注入隔离的 secret vault（测试或自定义数据目录场景）。
    #[must_use]
    pub fn with_secrets(mut self, secrets: SecretStore) -> Self {
        self.secrets = Some(secrets);
        self
    }

    /// 注入内置浏览器 controller（desktop 启动时调用，全局共享）。`create_session`
    /// 注入时也会缓存到此。冷启动恢复旧 session / `set_session_options` 重建 handle
    /// 时复用，避免 controller 不可持久化导致 browser_use 在热切/恢复后失效。
    pub fn set_browser_controller(
        &self,
        controller: super::browser_controller::SharedBrowserController,
    ) {
        if let Ok(mut slot) = self.browser_controller.lock() {
            *slot = controller;
        }
    }

    /// 注入 OS 控制器（desktop 启动时调用，全局共享）。语义同
    /// `set_browser_controller`：跨热切/重建复用。
    pub fn set_os_controller(&self, controller: super::os_controller::SharedOsController) {
        if let Ok(mut slot) = self.os_controller.lock() {
            *slot = controller;
        }
    }

    /// 取当前缓存的 controller（会话恢复/热切重建路径回填 config 用）。
    fn current_browser_controller(&self) -> super::browser_controller::SharedBrowserController {
        self.browser_controller
            .lock()
            .map_or(None, |slot| slot.clone())
    }

    /// 取当前缓存的 OS 控制器（会话恢复/热切重建路径回填 config 用）。
    fn current_os_controller(&self) -> super::os_controller::SharedOsController {
        self.os_controller.lock().map_or(None, |slot| slot.clone())
    }

    #[must_use]
    pub fn runtime_info(&self) -> PiRuntimeInfo {
        PiRuntimeInfo::current()
    }

    #[must_use]
    pub fn session_count(&self) -> usize {
        self.sessions.lock().map_or(0, |sessions| sessions.len())
    }

    #[must_use]
    pub fn active_run_count(&self) -> usize {
        self.active_runs.lock().map_or(0, |runs| runs.len())
    }

    /// 指定会话是否有进行中的 run（自动化 runner 用于 busy → skipped）。
    #[must_use]
    pub fn has_active_run_for_session(&self, session_id: &str) -> bool {
        self.active_runs
            .lock()
            .map(|runs| runs.values().any(|run| run.session_id == session_id))
            .unwrap_or(false)
    }

    /// Stop accepting work owned by this service and release all in-process
    /// session handles. Pi's abort handle is synchronous, so shutdown can be
    /// called from Tauri/CLI exit callbacks without blocking the runtime.
    pub fn shutdown(&self) {
        if let Ok(mut runs) = self.active_runs.lock() {
            for run in runs.values() {
                run.abort_handle.abort();
            }
            runs.clear();
        }
        // 拒绝全部 pending 交互，释放等待中的工具 future。
        self.interactions.reject_all("aborted");
        if let Ok(mut subscribers) = self.subscribers.lock() {
            subscribers.clear();
        }
        if let Ok(mut buffers) = self.event_buffers.lock() {
            buffers.clear();
        }
        let _ = self.persist_catalog();
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.clear();
        }
        if let Ok(mut records) = self.records.lock() {
            records.clear();
        }
    }

    /// 订阅 live 事件（after_seq=0，无重放）。
    #[must_use]
    pub fn subscribe_events(&self, session_id: &str, run_id: &str) -> AgentEventReceiver {
        self.subscribe_events_after(session_id, run_id, 0).1
    }

    /// 返回 `(replay, live_receiver)`：先挂 live，再快照 ring，避免中间丢帧；
    /// 与 replay 重叠的 live 事件由客户端按 sequence 去重。
    #[must_use]
    pub fn subscribe_events_after(
        &self,
        session_id: &str,
        run_id: &str,
        after_seq: u64,
    ) -> (Vec<AgentEventEnvelope>, AgentEventReceiver) {
        let (sender, receiver) = mpsc::channel();
        if let Ok(mut subscribers) = self.subscribers.lock() {
            subscribers
                .entry((session_id.to_string(), run_id.to_string()))
                .or_default()
                .push(sender);
        }
        let replay =
            super::events::replay_events_after(&self.event_buffers, session_id, run_id, after_seq);
        (replay, receiver)
    }

    /// run 是否仍在 `active_runs`；用于 SSE 对账，避免把 interaction-idle 误判成已结束。
    #[must_use]
    pub fn run_active_session(&self, run_id: &str) -> Option<String> {
        self.active_runs
            .lock()
            .ok()?
            .get(run_id)
            .map(|run| run.session_id.clone())
    }

    /// 向 (session_id, run_id) 的 SSE 订阅者广播 run.failed 终态。
    /// control server 的 prompt 已后台化（HTTP 立即返回），早期失败（session 不存在、
    /// 图片读盘失败等）发生在任何 pi 事件之前，若不补发终态，手机端 SSE 会悬等心跳。
    pub fn publish_run_failed(&self, session_id: &str, run_id: &str, error: &str) {
        let sequence = next_event_sequence(&self.event_buffers, session_id, run_id);
        let event = AgentEventEnvelope {
            schema_version: super::events::AGENT_EVENT_SCHEMA_VERSION,
            event_id: format!("failed-{run_id}-{}", uuid::Uuid::new_v4()),
            sequence,
            repo_path: String::new(),
            session_id: session_id.to_string(),
            run_id: Some(run_id.to_string()),
            timestamp_ms: u64::try_from(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|duration| duration.as_millis())
                    .unwrap_or_default(),
            )
            .unwrap_or_default(),
            from_child_session: false,
            event: super::AgentEvent::RunFailed {
                error: error.to_string(),
            },
        };
        publish_event(&self.subscribers, &self.event_buffers, &event);
        self.schedule_clear_event_buffer(session_id, run_id);
    }

    pub async fn create_session(
        &self,
        config: PiSessionConfig,
    ) -> Result<PiSessionSummary, PiAgentError> {
        let mut config = self.with_secret_fallback(config)?;
        // 缓存 controller 到 service 全局槽：冷启动恢复 / set_session_options 重建
        // handle 时复用，避免 controller 随重建丢失（browser_use 在热切/恢复后失效）。
        if config.browser_controller.is_some() {
            if let Ok(mut slot) = self.browser_controller.lock() {
                *slot = config.browser_controller.clone();
            }
        }
        if config.os_controller.is_some() {
            if let Ok(mut slot) = self.os_controller.lock() {
                *slot = config.os_controller.clone();
            }
        }
        if !config.no_session {
            fs::create_dir_all(&config.session_dir)
                .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
            // 用户目录会话仓写入 repo.json，便于人工对照仓库路径。
            super::secrets::write_repo_sessions_meta(&config.session_dir, &config.repo_path);
            if config.session_path.is_none() {
                config.session_path = Some(next_session_path(&config.session_dir));
            }
            // Pi 的 Session::open 要求 session_path 指向一个已存在的 JSONL 文件，
            // 否则报 SessionNotFound。新会话先写入一行合法 header（与 pi 自身测试
            // 手写 header 的做法一致），保持 Giteam 侧确定性的文件命名与 record 记账。
            if let Some(path) = &config.session_path {
                if !path.exists() {
                    let mut header = pi::session::SessionHeader::new();
                    header.cwd = config.repo_path.display().to_string();
                    let line = serde_json::to_string(&header)
                        .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
                    fs::write(path, format!("{line}\n"))
                        .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
                }
            }
        }
        let repo_path = config.repo_path.clone();
        let session_dir = config.session_dir.clone();
        let session_path = config.session_path.clone();
        // config 随 sdk_options_with_factory 按值消费；先把模式相关字段 clone 出来，
        // 供 record 持久化（set_session_options 重建与冷启动恢复都依赖此回填）。
        let enabled_tools = config.enabled_tools.clone();
        let append_system_prompt = config.append_system_prompt.clone();
        let thinking = config.thinking.clone();
        let max_tool_iterations = config.max_tool_iterations;
        let parent_session_id = config.parent_session_id.clone();
        let parent_tool_call_id = config.parent_tool_call_id.clone();
        // 固定显示名（系统 agent 会话）：config 随 sdk_options 按值消费，先 clone。
        let display_title = config.display_title.clone();
        let session_kind = if config.session_kind.trim().is_empty() {
            "primary".to_string()
        } else {
            config.session_kind.clone()
        };
        let hub = Arc::new(InteractionHub::new(Arc::clone(&self.interactions)));
        // 绑定仓库并加载项目级权限规则（.giteam/permissions.json），使持久化规则随会话生效。
        hub.set_repo_path(repo_path.clone());
        // 仓库资产图谱：会话创建即挂载（打开 + 增量回放存量会话）。
        // 等待挂载完成再建会话，保证首个 turn 的事件不丢；
        // 失败只记日志——图谱是旁路能力，绝不阻塞会话创建。
        if crate::asset_graph::attached(&repo_path).is_none() {
            let graph_repo = repo_path.clone();
            let attach = move || {
                let result = crate::asset_graph::attach_repo(&graph_repo);
                match result {
                    Ok((indexed, skipped)) => {
                        eprintln!(
                            "[asset-graph] attached {}: replayed {indexed}, unchanged {skipped}",
                            graph_repo.display()
                        );
                    }
                    Err(error) => eprintln!(
                        "[asset-graph] attach {} failed: {error}",
                        graph_repo.display()
                    ),
                }
            };
            // spawn_blocking 需要 tokio reactor；测试用 futures::executor::block_on
            // 驱动 create_session 时没有运行时，图谱是旁路能力，退化为内联执行。
            match tokio::runtime::Handle::try_current() {
                Ok(handle) => {
                    let _ = handle.spawn_blocking(attach).await;
                }
                Err(_) => attach(),
            }
        }
        // MCP 运行时（mcpstore）：会话创建的异步边界内加载并生成工具快照；
        // 失败只记日志——MCP 是旁路能力，绝不阻塞会话创建（与 asset-graph 同策略）。
        // 配置变化只对新会话生效，不做热插拔（见 docs mcpstore 集成设计）。
        let mcp_runtime = match super::mcp::load_for_repo(&repo_path).await {
            Ok(runtime) => Some(runtime),
            Err(error) => {
                eprintln!("[mcp] load for {} failed: {error}", repo_path.display());
                None
            }
        };
        // pi 内核调用（open JSONL / provider 探测）经 pi_runtime 桥接（默认 asupersync），不在宿主
        // runtime 上 poll——见 pi_runtime 模块文档（fallback 热忙等隔离）。
        let (options, title_slot) = sdk_options_with_factory(
            config,
            &hub,
            self.subagent_host_for(&session_kind),
            mcp_runtime,
        );
        let (mut handle, state) = super::pi_runtime::run(async move {
            let handle = create_agent_session(options)
                .await
                .map_err(|error| error.to_string())?;
            let state = handle.state().await.map_err(|error| error.to_string())?;
            Ok::<_, String>((handle, state))
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        let session_id = state
            .session_id
            .ok_or_else(|| PiAgentError::Sdk("Pi session did not return an id".to_string()))?;
        // session_title 回填：id 已生成，工具执行（prompt 阶段）远晚于此刻。
        if let Ok(mut slot) = title_slot.lock() {
            *slot = Some(session_id.clone());
        }
        let summary = PiSessionSummary {
            session_id: session_id.clone(),
            repo_path: repo_path.clone(),
            provider: state.provider,
            model: state.model_id,
            message_count: Some(state.message_count),
            updated_at_ms: now_ms(),
            title: display_title.clone(),
            session_kind: session_kind.clone(),
            parent_session_id: parent_session_id.clone(),
            parent_tool_call_id: parent_tool_call_id.clone(),
        };
        // 已启用插件基线：会话创建时记录当前集合，prompt 每轮 diff 以感知
        // 会话中途新装/卸载的插件（系统提示词里的插件概览创建时定死）。
        // 子/系统会话不注入插件概览，同步跳过。
        if !matches!(session_kind.as_str(), "subagent" | "system") {
            super::plugins::write_plugin_baseline(
                &session_dir.join(super::plugins::PLUGIN_BASELINE_FILE),
            );
        }
        let managed = Arc::new(ManagedSession {
            repo_path,
            handle: AsyncMutex::new(handle),
            hub,
            sanitized_provider: Mutex::new(None),
            message_snapshot: Arc::new(Mutex::new(Vec::new())),
            usage_projection: Arc::new(Mutex::new(AgentUsageProjection::default())),
            runtime_prompt: append_system_prompt.clone(),
            runtime_context: Mutex::new(super::runtime_context::RuntimeContextProjection::default()),
            pending_follow_ups: Mutex::new(Vec::new()),
            live_turn_control: Mutex::new(None),
            session_kind: session_kind.clone(),
            parent_session_id: parent_session_id.clone(),
            parent_tool_call_id: parent_tool_call_id.clone(),
            enabled_tools: Mutex::new(enabled_tools.clone()),
            tool_schema_tokens: Mutex::new(None),
            pending_context_breakdown: Arc::new(Mutex::new(None)),
            plugin_change_notice: Mutex::new(None),
        });
        // 先写 catalog，再进 sessions map：list_sessions 轮询若夹在中间，
        // 会因无 record 默认 primary，把刚创建的子会话短暂漏进侧栏。
        if let Some(session_path) = session_path {
            let record = PersistedSessionRecord {
                schema_version: 1,
                session_id: summary.session_id.clone(),
                repo_path: summary.repo_path.clone(),
                session_dir,
                session_path,
                provider: summary.provider.clone(),
                model: summary.model.clone(),
                no_session: false,
                updated_at_ms: now_ms(),
                title: display_title.clone(),
                enabled_tools,
                append_system_prompt,
                thinking,
                max_tool_iterations,
                permission_preset: Some(
                    super::permission_presets::PermissionPreset::Default
                        .as_str()
                        .to_string(),
                ),
                session_kind,
                parent_session_id,
                parent_tool_call_id,
            };
            self.records
                .lock()
                .map_err(|error| PiAgentError::State(error.to_string()))?
                .insert(summary.session_id.clone(), record);
            self.persist_catalog()?;
        }
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        if sessions.contains_key(&session_id) {
            return Err(PiAgentError::SessionAlreadyExists(session_id));
        }
        sessions.insert(session_id, managed);
        Ok(summary)
    }

    pub async fn session_summary(
        &self,
        session_id: &str,
    ) -> Result<PiSessionSummary, PiAgentError> {
        let session = self.get_session(session_id).await?;
        // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
        let session_for_state = Arc::clone(&session);
        let state = super::pi_runtime::run(async move {
            let handle = session_for_state.handle.lock().await;
            handle.state().await.map_err(|error| error.to_string())
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        Ok(PiSessionSummary {
            session_id: state
                .session_id
                .ok_or_else(|| PiAgentError::Sdk("Pi session did not return an id".to_string()))?,
            repo_path: session.repo_path.clone(),
            provider: state.provider,
            model: state.model_id,
            message_count: Some(state.message_count),
            updated_at_ms: self.record_updated_at_ms(session_id),
            title: self.record_title(session_id),
            session_kind: self.record_session_kind(session_id),
            parent_session_id: self.record_parent_session_id(session_id),
            parent_tool_call_id: self.record_parent_tool_call_id(session_id),
        })
    }

    pub async fn list_sessions(&self) -> Result<Vec<PiSessionSummary>, PiAgentError> {
        let record_ids: Vec<String> = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .keys()
            .cloned()
            .collect();
        // 列表 = 索引，详情 = 按需恢复（索引/详情分离的成熟模式）：已驻留会话走
        // get_session 拿新鲜数据并分类恢复失败；未驻留会话不再为列表做完整 restore
        // （MCP runtime 重建 + pi SDK open 是冷启动列表的最大成本），直接以 catalog
        // 元数据入列，仅做轻量的 session 文件存在性检查来清理陈旧记录。
        let mut catalog_dirty = false;
        let mut catalog_only_session_ids: Vec<String> = Vec::new();
        for session_id in record_ids {
            // 冷却期内跳过 restore：仍以 catalog 元数据入列，避免反复打 Pi SDK / 刷日志。
            if self.has_restore_failure_cooldown(&session_id) {
                catalog_only_session_ids.push(session_id);
                continue;
            }
            let resident = self
                .sessions
                .lock()
                .map(|sessions| sessions.contains_key(&session_id))
                .unwrap_or(false);
            if !resident {
                // 未驻留：session 文件已被外部删除的记录直接清出 catalog（原逻辑
                // 寄生在 restore 报错上，懒恢复后改由存在性检查承担）。
                let session_path = self.records.lock().ok().and_then(|records| {
                    records
                        .get(&session_id)
                        .map(|record| record.session_path.clone())
                });
                let missing = match session_path {
                    Some(path) => !path.is_file(),
                    None => false,
                };
                if missing {
                    if let Ok(mut records) = self.records.lock() {
                        if records.remove(&session_id).is_some() {
                            catalog_dirty = true;
                            eprintln!(
                                "[pi-agent] pruned stale catalog record (session file missing): {session_id}"
                            );
                        }
                    }
                    self.clear_restore_failure(&session_id);
                    continue;
                }
                catalog_only_session_ids.push(session_id);
                continue;
            }
            match self.get_session(&session_id).await {
                Ok(_) => {
                    self.clear_restore_failure(&session_id);
                }
                Err(error) => {
                    let message = error.to_string();
                    if message.contains("Session not found") {
                        if let Ok(mut records) = self.records.lock() {
                            if records.remove(&session_id).is_some() {
                                catalog_dirty = true;
                                eprintln!(
                                    "[pi-agent] pruned stale catalog record (session file missing): {session_id}"
                                );
                            }
                        }
                        self.clear_restore_failure(&session_id);
                    } else {
                        if self.note_restore_failure(&session_id, &message) {
                            eprintln!(
                                "[pi-agent] list_sessions restore degraded for {session_id}: {message}"
                            );
                        }
                        catalog_only_session_ids.push(session_id);
                    }
                }
            }
        }
        if catalog_dirty {
            let _ = self.persist_catalog();
        }
        // 保留 map 键：busy 时拿不到 handle.state()，只能靠 session_id + catalog/snapshot。
        let sessions: Vec<(String, Arc<ManagedSession>)> = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .iter()
            .map(|(id, session)| (id.clone(), Arc::clone(session)))
            .collect();
        let mut summaries = Vec::with_capacity(sessions.len());
        let mut titles_to_cache: Vec<(String, String)> = Vec::new();
        for (session_id, session) in sessions {
            // 子 agent：优先读内存元数据（创建即有），catalog 仅作冷启动/恢复兜底。
            // 旧逻辑只靠 record 且缺省 primary，会在 catalog 写入前把子会话漏进侧栏。
            if session_hidden_from_primary_list(
                &session.session_kind,
                session.parent_session_id.as_deref(),
                &session_id,
                self.record_session_kind(&session_id).as_str(),
                self.record_parent_session_id(&session_id).as_deref(),
            ) {
                continue;
            }

            // 成熟产品形态：列表读 catalog / 非阻塞快照，绝不因某会话 prompt 持锁而挂起整表。
            // pi 读取（state + 按需 messages）经 pi_runtime 桥接一次完成；busy 时走
            // catalog/快照兜底。驻留会话 live_id 与 catalog id 一致（get_session 已
            // 校验），故可提前用 session_id 判断是否需要读盘派生标题。
            let need_messages = self.record_title(&session_id).is_none();
            let session_for_list = Arc::clone(&session);
            let fetched = super::pi_runtime::run(async move {
                let Some(handle) = session_for_list.handle.try_lock() else {
                    return Ok(None);
                };
                let state = handle.state().await.map_err(|error| error.to_string())?;
                let messages = if need_messages {
                    handle.messages().await.ok()
                } else {
                    None
                };
                Ok::<_, String>(Some((state, messages)))
            })
            .await
            .map_err(PiAgentError::Sdk)?;
            let Some((state, live_messages)) = fetched else {
                summaries.push(self.summary_from_catalog_or_snapshot(&session_id, &session));
                continue;
            };
            let live_id = state.session_id.unwrap_or_else(|| session_id.clone());
            // 标题派生：pi SessionHeader 无标题字段，取首条用户消息摘要。
            // 派生结果缓存进 record（标题不会变），避免每次列表都全量解析消息。
            // 修复前派生的缓存可能带着附件 hint 文案：命中标记时作废并重派生。
            let cached_title = self.record_title(&live_id).filter(|title| {
                !title.contains(super::runtime_context::ATTACHMENT_HINT_TITLE_MARKER)
            });
            let (title, live_messages) = match cached_title {
                Some(title) => (Some(title), None),
                None => {
                    let derived = live_messages
                        .as_ref()
                        .and_then(|messages| derive_session_title(messages));
                    if let Some(title) = &derived {
                        titles_to_cache.push((live_id.clone(), title.clone()));
                    }
                    (derived, live_messages)
                }
            };
            // 无标题时刚读过 messages：顺带刷新快照，供下次 busy 列表兜底。
            if let Some(messages) = live_messages {
                let agent_messages = assign_stable_message_ids(
                    messages.into_iter().map(AgentMessage::from_pi).collect(),
                );
                if let Ok(mut snap) = session.message_snapshot.lock() {
                    *snap = agent_messages;
                }
            }
            let session_kind = if !session.session_kind.trim().is_empty() {
                session.session_kind.clone()
            } else {
                self.record_session_kind(&session_id)
            };
            let parent_session_id = session
                .parent_session_id
                .clone()
                .or_else(|| self.record_parent_session_id(&session_id));
            let parent_tool_call_id = session
                .parent_tool_call_id
                .clone()
                .or_else(|| self.record_parent_tool_call_id(&session_id));
            summaries.push(PiSessionSummary {
                session_id: live_id,
                repo_path: session.repo_path.clone(),
                provider: state.provider,
                model: state.model_id,
                message_count: Some(state.message_count),
                updated_at_ms: self.record_updated_at_ms(&session_id),
                title,
                session_kind,
                parent_session_id,
                parent_tool_call_id,
            });
        }
        if !titles_to_cache.is_empty() {
            if let Ok(mut records) = self.records.lock() {
                for (session_id, title) in titles_to_cache {
                    if let Some(record) = records.get_mut(&session_id) {
                        record.title = Some(title);
                    }
                }
            }
            let _ = self.persist_catalog();
        }
        // 最近活跃优先（updatedAtMs 降序，同刻按 id 保持确定性）。消费方
        // （桌面/移动/Web）都是「取前 N 条」分页：按 id 字典序返回会让
        // 字母序靠后的最新会话永远进不了第一页（表现为「重启后看不到
        // 刚聊过的会话」）。
        // catalog 元数据行入列（kind/parent 过滤照常），记录保留。两个来源：
        // restore 失败（provider/model 失效，修复后 get_session 恢复完整能力）；
        // 懒恢复的未驻留会话（列表只需元数据，点开时才完整恢复）。
        for session_id in &catalog_only_session_ids {
            let Some(record) = self
                .records
                .lock()
                .ok()
                .and_then(|records| records.get(session_id).cloned())
            else {
                continue;
            };
            if matches!(record.session_kind.as_str(), "subagent" | "system")
                || record.parent_session_id.is_some()
            {
                continue;
            }
            summaries.push(PiSessionSummary {
                session_id: record.session_id.clone(),
                repo_path: record.repo_path.clone(),
                provider: record.provider.clone(),
                model: record.model.clone(),
                message_count: None,
                updated_at_ms: record.updated_at_ms,
                title: record.title.clone().filter(|t| !t.trim().is_empty()),
                session_kind: record.session_kind.clone(),
                parent_session_id: record.parent_session_id.clone(),
                parent_tool_call_id: record.parent_tool_call_id.clone(),
            });
        }
        summaries.sort_by(|left, right| {
            right
                .updated_at_ms
                .cmp(&left.updated_at_ms)
                .then_with(|| left.session_id.cmp(&right.session_id))
        });
        Ok(summaries)
    }

    /// prompt 持锁时的列表兜底：catalog 元数据 + message_snapshot，不 await handle。
    fn summary_from_catalog_or_snapshot(
        &self,
        session_id: &str,
        session: &ManagedSession,
    ) -> PiSessionSummary {
        let snap = session
            .message_snapshot
            .lock()
            .ok()
            .map(|guard| guard.clone())
            .unwrap_or_default();
        let snap_title = derive_agent_session_title(&snap);
        let cached_title = self.record_title(session_id);
        let title = cached_title.or(snap_title);
        if let (Some(title), Ok(mut records)) = (title.clone(), self.records.lock()) {
            if let Some(record) = records.get_mut(session_id) {
                if record
                    .title
                    .as_ref()
                    .map(|t| t.trim().is_empty())
                    .unwrap_or(true)
                {
                    record.title = Some(title.clone());
                }
            }
        }
        let (provider, model, repo_path) = self
            .records
            .lock()
            .ok()
            .and_then(|records| {
                records.get(session_id).map(|record| {
                    (
                        record.provider.clone(),
                        record.model.clone(),
                        record.repo_path.clone(),
                    )
                })
            })
            .unwrap_or_else(|| (String::new(), String::new(), session.repo_path.clone()));
        PiSessionSummary {
            session_id: session_id.to_string(),
            repo_path,
            provider,
            model,
            message_count: Some(snap.len()),
            updated_at_ms: self.record_updated_at_ms(session_id),
            title,
            session_kind: self.record_session_kind(session_id),
            parent_session_id: self.record_parent_session_id(session_id),
            parent_tool_call_id: self.record_parent_tool_call_id(session_id),
        }
    }

    pub async fn messages(&self, session_id: &str) -> Result<Vec<AgentMessage>, PiAgentError> {
        let session = self.get_session(session_id).await?;
        // prompt 持锁期间不能阻塞读；否则桌面展开会话列表会一直转圈到整轮回复结束。
        // pi 读历史经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）；busy（try_lock
        // 失败）返回 None 走快照兜底，读取失败则照原语义报错。
        let session_for_read = Arc::clone(&session);
        let locked: Option<(Vec<AgentMessage>, AgentUsageProjection)> =
            super::pi_runtime::run(async move {
                let Some(handle) = session_for_read.handle.try_lock() else {
                    return Ok(None);
                };
                // 先读原始 entries：model messages 会被 compaction 裁剪，不能用于总量。
                let projection = load_session_usage_projection(&handle).await?;
                let messages = handle.messages().await.map_err(|error| error.to_string())?;
                let mut messages = assign_stable_message_ids(
                    messages.into_iter().map(AgentMessage::from_pi).collect(),
                );
                attach_session_usage(&mut messages, projection.total());
                Ok(Some((messages, projection)))
            })
            .await
            .map_err(PiAgentError::Sdk)?;
        if let Some((messages, projection)) = locked {
            if let Ok(mut current) = session.usage_projection.lock() {
                *current = projection;
            }
            if let Ok(mut snap) = session.message_snapshot.lock() {
                *snap = messages.clone();
            }
            Ok(messages)
        } else {
            let snap = session
                .message_snapshot
                .lock()
                .map_err(|error| PiAgentError::State(error.to_string()))?;
            Ok(snap.clone())
        }
    }

    /// run 进行中排队用户补充指令（对外 API 名 `steer`，投递走官方 follow_up）。
    ///
    /// 优先 `SessionControlHandle::follow_up`（不 skip 工具）；control 尚未安装时
    /// 写入会话缓冲，turn 开始时 flush。桌面 busy 主路径用本地跟进队列、结束后
    /// 新开 prompt，通常不调用本方法。
    pub fn steer(&self, session_id: &str, message: &str) -> Result<SteerOutcome, PiAgentError> {
        let message = message.trim();
        if message.is_empty() {
            return Err(PiAgentError::Sdk("steer message is empty".to_string()));
        }
        let session = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .get(session_id)
            .cloned()
            .ok_or_else(|| PiAgentError::SessionNotFound(session_id.to_string()))?;

        let active_run_id = self.active_runs.lock().ok().and_then(|runs| {
            runs.iter()
                .find(|(_, run)| run.session_id == session_id)
                .map(|(run_id, _)| run_id.clone())
        });
        let Some(run_id) = active_run_id else {
            return Ok(SteerOutcome::Idle);
        };

        let position = {
            let Ok(control_slot) = session.live_turn_control.lock() else {
                return Err(PiAgentError::State("turn control poisoned".to_string()));
            };
            if let Some(control) = control_slot.as_ref() {
                control
                    .follow_up(message)
                    .map_err(|error| PiAgentError::Sdk(error.to_string()))?;
                u32::try_from(control.snapshot().pending_follow_up.max(1)).unwrap_or(u32::MAX)
            } else {
                drop(control_slot);
                let Ok(mut queue) = session.pending_follow_ups.lock() else {
                    return Err(PiAgentError::State("follow-up buffer poisoned".to_string()));
                };
                push_pending_follow_up(&mut queue, message)
            }
        };

        let sequence = next_event_sequence(&self.event_buffers, session_id, &run_id);
        let envelope = AgentEventEnvelope {
            schema_version: super::events::AGENT_EVENT_SCHEMA_VERSION,
            event_id: format!("steer-{run_id}-{}", uuid::Uuid::new_v4()),
            sequence,
            repo_path: String::new(),
            session_id: session_id.to_string(),
            run_id: Some(run_id.clone()),
            timestamp_ms: now_ms(),
            from_child_session: false,
            event: super::AgentEvent::SteerQueued {
                message: message.to_string(),
                position,
            },
        };
        publish_event(&self.subscribers, &self.event_buffers, &envelope);
        Ok(SteerOutcome::Queued { run_id })
    }

    pub async fn prompt(
        &self,
        session_id: &str,
        run_id: &str,
        prompt: impl Into<String>,
        images: Vec<super::AgentPromptImage>,
        sink: AgentEventSink,
    ) -> Result<AgentMessage, PiAgentError> {
        let session = self.get_session(session_id).await?;
        let (abort_handle, abort_signal) = AgentSessionHandle::new_abort_handle();
        self.register_run(run_id, session_id, abort_handle)?;
        let abort_signal_for_prompt = abort_signal.clone();
        let prompt = prompt.into();
        // 动态段不再拼进用户正文：以 append-only Custom 注入，保护历史与 UI/抽取语义。
        // 被动 digest **不**按本轮 prompt 做相关性裁剪——相关性每轮都变会触发
        // 新快照追加，制造大量冗余条目；按需检索仍走 asset_context 工具。
        let is_plugin_aware = !matches!(session.session_kind.as_str(), "subagent" | "system");
        let digest = is_plugin_aware
            .then(|| wrap_asset_graph_digest(&session.repo_path, Some(session_id), None))
            .flatten();
        // 插件变更感知：基线在会话创建时记录（session_dir/plugins-baseline.json），
        // 每轮 diff；会话中途新装/卸载的插件经 sticky 通知注入 runtime snapshot
        // （通知保持稳定，runtime_context 投影按指纹去重、每次变更只追加一条）。
        // 旧会话无基线时首轮静默建档不误报；no_session（无持久目录）与
        // 子/系统会话跳过（后者本就不注入插件概览）。
        let plugin_change = if is_plugin_aware {
            self.records
                .lock()
                .ok()
                .and_then(|records| {
                    records
                        .get(session_id)
                        .map(|record| record.session_dir.clone())
                })
                .and_then(|session_dir| {
                    let baseline_path = session_dir.join(super::plugins::PLUGIN_BASELINE_FILE);
                    match session.plugin_change_notice.lock() {
                        Ok(mut slot) => super::plugins::refresh_plugin_change_notice(
                            &baseline_path,
                            &mut slot,
                        ),
                        Err(_) => None,
                    }
                })
        } else {
            None
        };
        // sandbox 策略文案随 permission preset 热切换：放 runtime 最前，跨轮 project 跳过重复写入。
        let sandbox_text = Some(
            super::sandbox_policy::resolve_with_mode(
                &session.repo_path,
                session.hub.sandbox_mode(),
            )
            .model_facing_text(),
        );
        let runtime_snapshot = super::runtime_context::build_runtime_snapshot(
            sandbox_text.clone(),
            digest.clone(),
            plugin_change.as_deref(),
            session.runtime_prompt.as_deref(),
        );
        // 采样本轮固定桶（工具 schema + 装配段），完成时再用 billed prompt 残差合成分类。
        let tool_schema_tokens = self.tool_schema_tokens_for(&session).await;
        let (provider, model) = self
            .records
            .lock()
            .ok()
            .and_then(|records| {
                records
                    .get(session_id)
                    .map(|record| (Some(record.provider.clone()), Some(record.model.clone())))
            })
            .unwrap_or((None, None));
        let enabled_tools = session
            .enabled_tools
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        if let Ok(mut pending) = session.pending_context_breakdown.lock() {
            *pending = Some(PendingContextBreakdown {
                enabled_tools,
                provider,
                model,
                sandbox_text,
                digest,
                runtime_extra: session.runtime_prompt.clone(),
                summary: None,
                tool_schema_tokens,
            });
        }

        let translator = Arc::new(PiEventTranslator::new(
            session.repo_path.to_string_lossy(),
            session_id,
            run_id,
        ));
        // 绑定 run 上下文：审批/提问事件与 pi 事件共用 sequence，双通道下发。
        session.hub.start_run(InteractionRunContext {
            session_id: session_id.to_string(),
            run_id: run_id.to_string(),
            translator: Arc::clone(&translator),
            sink: Arc::clone(&sink),
            subscribers: Arc::clone(&self.subscribers),
            event_buffers: Arc::clone(&self.event_buffers),
        });
        let event_translator = Arc::clone(&translator);
        let event_sink = Arc::clone(&sink);
        // 通知降级重试路径（async 块内 publish）也要用，提前多克隆一份。
        let subscribers = Arc::clone(&self.subscribers);
        let event_buffers = Arc::clone(&self.event_buffers);
        let degraded_subscribers = Arc::clone(&self.subscribers);
        let degraded_event_buffers = Arc::clone(&self.event_buffers);
        let degraded_translator = Arc::clone(&translator);
        let message_snapshot = Arc::clone(&session.message_snapshot);
        let usage_projection = Arc::clone(&session.usage_projection);
        let pending_context_breakdown = Arc::clone(&session.pending_context_breakdown);
        let breakdown_repo_path = session.repo_path.clone();
        let breakdown_session_kind = session.session_kind.clone();
        // 穿插正文上浮窗/光标药丸：assistant 的 text 块完成即推 OsController::notify，
        // 与动作前的进展句共用同一通道（浮窗与光标 label 同步跟进会话正文）。
        let os_controller_for_events = self.current_os_controller();
        // 重试期间抑制 AgentEnd 映射出的 run.completed/failed，避免前端提前 finalize；
        // 循环结束后再发最终终态事件。
        let accept_terminal = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let accept_terminal_for_events = Arc::clone(&accept_terminal);
        let on_event = Arc::new(move |event: pi::sdk::AgentEvent| {
            if let Some(mut event) = event_translator.translate(event) {
                if !accept_terminal_for_events.load(Ordering::Relaxed) {
                    match &event.event {
                        AgentEvent::RunCompleted | AgentEvent::RunFailed { .. } => return,
                        AgentEvent::SessionStatusChanged {
                            status:
                                AgentSessionStatus::Idle
                                | AgentSessionStatus::Failed
                                | AgentSessionStatus::Aborted,
                            ..
                        } => return,
                        _ => {}
                    }
                }
                // 同步快照：并发 messages() 在 handle 被占用时可读到用户消息与进行中的 assistant。
                if let AgentEvent::MessageCompleted { message } = &mut event.event {
                    if message.role == AgentRole::Assistant {
                        if let Some(usage) = message.usage.clone() {
                            if let Ok(mut projection) = usage_projection.lock() {
                                // 与历史 assign_stable_message_ids 一样按 base id 去重分配，
                                // 避免同毫秒多步互相替换导致会话累计偏低。
                                projection.insert_new(message.id.clone(), usage.clone());
                                message.session_usage = Some(projection.total());
                            }
                            if let Ok(pending_guard) = pending_context_breakdown.lock() {
                                if let Some(pending) = pending_guard.as_ref() {
                                    message.context_breakdown =
                                        Some(build_context_breakdown(ContextBreakdownInput {
                                            repo_path: &breakdown_repo_path,
                                            enabled_tools: pending.enabled_tools.as_deref(),
                                            provider: pending.provider.as_deref(),
                                            model: pending.model.as_deref(),
                                            session_kind: breakdown_session_kind.as_str(),
                                            runtime_extra: pending.runtime_extra.as_deref(),
                                            sandbox_text: pending.sandbox_text.as_deref(),
                                            digest: pending.digest.as_deref(),
                                            summary: pending.summary.as_deref(),
                                            tool_schema_tokens: pending.tool_schema_tokens,
                                            billed_prompt: billed_prompt_tokens(&usage),
                                        }));
                                }
                            }
                        }
                    }
                    if let Ok(mut snap) = message_snapshot.lock() {
                        if let Some(pos) = snap.iter().position(|item| item.id == message.id) {
                            snap[pos] = message.clone();
                        } else {
                            snap.push(message.clone());
                        }
                    }
                    // 穿插正文（assistant text 块）实时跟进展示层；截 60 字符防
                    // 药丸/浮窗溢出。thinking/toolResult 不上。spawn 出去不阻塞
                    // 事件流（notify 内部 CLI 子进程 ~几十 ms）。
                    if message.role == AgentRole::Assistant {
                        let text = message
                            .parts
                            .iter()
                            .filter_map(|part| match part {
                                AgentPart::Text { text } => Some(text.as_str()),
                                _ => None,
                            })
                            .collect::<Vec<_>>()
                            .join(" ");
                        if !text.is_empty() {
                            let mut brief: String = text.chars().take(60).collect();
                            if text.chars().count() > 60 {
                                brief.push('…');
                            }
                            if let Some(controller) = &os_controller_for_events {
                                let controller = Arc::clone(controller);
                                tokio::spawn(async move {
                                    controller.notify(&brief).await;
                                });
                            }
                        }
                    }
                }
                publish_event(&subscribers, &event_buffers, &event);
                event_sink(event);
            }
        });
        // 与 Pi RPC prompt(images) 对齐：有图时走 multimodal content blocks。
        // 图片优先从 path 读盘，避免前端把大 base64 塞进 IPC。
        let resolved_images = match resolve_prompt_images(&images) {
            Ok(items) => items,
            Err(error) => {
                self.remove_run(run_id);
                session.hub.end_run(run_id);
                return Err(error);
            }
        };
        // 模型能力分流（直传图片、不做文本降级）。
        // - 支持图片（input 含 Image）→ multimodal 直传 ContentBlock::Image；
        // - 纯文本模型（如 glm-5.2/deepseek）→ 不发 image block（否则 provider HTTP 400），
        //   让模型基于用户文字正常回复。绝不把图片降级成文本，也绝不向前端抛错。
        let supports_images = self.session_supports_images(session_id).unwrap_or(true);
        let resolved_image_count = resolved_images.len();
        let prompt_images: Vec<_> = if supports_images {
            resolved_images
        } else {
            Vec::new()
        };
        let dropped_image_count = resolved_image_count.saturating_sub(prompt_images.len());
        let content_blocks = if prompt_images.is_empty() {
            None
        } else {
            let mut blocks = Vec::new();
            if !prompt.trim().is_empty() {
                blocks.push(pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
                    prompt.clone(),
                )));
            }
            for image in prompt_images {
                blocks.push(pi::sdk::ContentBlock::Image(image));
            }
            Some(blocks)
        };
        // 纯文本模型收不到图片（text-only API 在请求层拒收 image，是不可绕过的硬限制）。
        // DSH 语义：能力拒绝是结构化通知，不是 prompt 注入——绝不把说明拼进用户
        // 正文/历史，标题派生、上下文抽取、模型回复都不会被运行期文案污染。
        // 用户可见反馈只经 runtime.notice 事件下发，模型侧拿到的是干净的原文。
        if dropped_image_count > 0 {
            let notice = AgentEvent::RuntimeNotice {
                kind: "image-unsupported".to_string(),
                message: format!(
                    "当前模型不支持图像输入，本次发送的 {dropped_image_count} 张图片已被忽略；请切换到支持视觉的模型后重试。"
                ),
            };
            publish_event(
                &self.subscribers,
                &self.event_buffers,
                &translator.envelope(notice),
            );
        }
        // 图片降级重试用纯文本原文重发（不带任何运行期注入文案）：乐观直传后
        // provider 拒收 image 时去图重试一次；拒收通知同样走 runtime.notice 事件。
        let degraded_image_prompt = prompt.clone();

        // 瞬时失败外层重试（配额/鉴权错误立即失败）。产品特例：图片降级、
        // tool-call-id 溢出后再清洗一试。settings.json retry.enabled=false 时
        // 仅保留产品特例各一次。
        let (max_transient_retries, retry_base_delay_ms, retry_max_delay_ms) =
            match pi::config::Config::load() {
                Ok(config) if config.retry_enabled() => (
                    config.retry_max_retries().max(1),
                    u64::from(config.retry_base_delay_ms().max(1)),
                    u64::from(config.retry_max_delay_ms().max(1)),
                ),
                Ok(_) => (0, 500, 500),
                Err(_) => (10, 1_000, 30_000),
            };

        // pi 内核调用（历史快照 + provider 流式 + 产品特例重试）整体经 pi_runtime 桥接（默认 asupersync）
        // 执行：prompt 的 HTTP 流式正是 asupersync fallback 热忙等的高发区，直接
        // 在宿主 runtime 上 poll 会与其它任务互相挤饿挂死（见 pi_runtime 模块
        // 文档）。桥接安全：handle 锁是 futures Mutex（runtime 无关），事件经
        // on_event 同步回调回到本侧，abort 信号跨 runtime 共享同一 AbortHandle。
        let session_for_run = Arc::clone(&session);
        let on_event_for_run = Arc::clone(&on_event);
        let abort_signal_in_run = abort_signal.clone();
        let runtime_snapshot_for_run = runtime_snapshot;
        let (result, retry_count, final_error) = super::pi_runtime::run(async move {
            let mut retry_count: u32 = 0;
            // 图片降级重试标记：provider 拒收图片时去图重试一次，不报错中断（配套"默认允许图片"）。
            let mut image_degraded_retry = false;
            let mut handle = session_for_run.handle.lock().await;
            // 动态 runtime：仅内容变化时追加 Custom；历史落盘条目不可变。
            // 先在锁外算出是否需要写入，避免 std::MutexGuard 跨 await。
            let runtime_to_write = session_for_run
                .runtime_context
                .lock()
                .ok()
                .and_then(|mut projection| projection.project(&runtime_snapshot_for_run));
            if let Some(content) = runtime_to_write {
                if let Err(error) = write_runtime_context_snapshot(&handle, content).await {
                    eprintln!("[pi-agent] sync runtime context failed: {error}");
                }
            }
            // 冷恢复/热切后先从原始日志重建，再接受本 run 的实时替换样本。
            let restored_total = match load_session_usage_projection(&handle).await {
                Ok(projection) => {
                    let total = projection.total();
                    if let Ok(mut current) = session_for_run.usage_projection.lock() {
                        *current = projection;
                    }
                    Some(total)
                }
                Err(error) => {
                    eprintln!("[pi-agent] restore session usage failed: {error}");
                    None
                }
            };
            // 持锁前先把当前历史写入快照，避免并发 messages() 读到空列表。
            if let Ok(current) = handle.messages().await {
                let mut current = assign_stable_message_ids(
                    current.into_iter().map(AgentMessage::from_pi).collect(),
                );
                if let Some(total) = restored_total {
                    attach_session_usage(&mut current, total);
                }
                if let Ok(mut snap) = session_for_run.message_snapshot.lock() {
                    *snap = current;
                }
            }
            // 根修：给 provider 套上流事件清洗包装（见 provider_sanitizer 模块文档）。
            // indemind 等兼容网关逐 chunk 重复下发完整 tool_calls[].id，pi 端 push_str
            // 累加出超长 id（实测 1479）污染消息历史，下一轮回放 HTTP 400（call_id ≤ 64）。
            // 在事件层收敛 id，污染根本进不了历史，同一次 run 内不再 400。
            ensure_tool_call_id_sanitizer(
                &mut handle.session_mut().agent,
                &session_for_run.sanitized_provider,
            );
            // 根修：pi 内核的 model_accepts_images 来自 models.json 目录条目的
            // input 字段（自定义 provider 缺省 input=[Text]），而 giteam 的
            // session_supports_images 对第三方端点采用乐观判定。二者不一致时，
            // pi 会在出站消息里把 image block 替换成“不支持图片”占位符，模型
            // 实际收到了图却被告知看不到。这里把 giteam 的判定同步进内核；
            // 端点真不支持时仍走下方图片降级重试兜底。
            sync_model_image_support(&mut handle.session_mut().agent, supports_images);
            // 根修：出站连续 user 合并（strict role-alternation 中转兼容）。
            // 新会话第一轮出站形态是 [system, user(runtime_context Custom), user(正文)]，
            // 中转合并连续 user 时只保留第一条 → 真正的问题丢失。这里在
            // before_provider_request hook 层把 runtime_context 文本并入下一条
            // user 前缀（<runtime_context> 围栏），落盘历史仍是持久 Custom。
            // 每次 prompt 重装：pi 切换模型 / StreamOptions 每轮新建都会丢弃。
            super::wire_normalizer::ensure_wire_normalizer(&mut handle.session_mut().agent);
            // 发送前清洗历史里的“空文本块”：pi 的 anthropic-messages convert 不过滤空 text
            // （pi src/providers/anthropic.rs convert_content_block_to_anthropic），流式占位/截断
            // 会留下 TextContent{text:""} 并落地进历史，下一轮原样发给 provider。
            // kimi-coding 等严格端点据此返回 HTTP 400 “text content is empty”。
            // pi 仓库只读无法改其 convert，这里用 pi 公开的 messages/replace_messages 在发送前剔除。
            // 中轮插话走 prompt_controlled + SessionControlHandle::follow_up（官方 control 车道）。
            // run 期间周期性 flush：embedding 无 RPC 周期器，write-behind 仅在 turn
            // 结束统一落盘；强杀会丢 toolResult 之后的 assistant（十八轮实证）。
            // 官方尚未给 in-process 暴露 periodic flush hook，故仍用 session Arc +
            // AgentCx（sdk 稳定面）+ flush_autosave(Periodic)（session 模块，hidden）。
            // 与 prompt 对 handle 的独占借用解耦；run 结束 abort 本任务。
            let session_arc = handle.session_mut().session.clone();
            let flush_task = tokio::spawn(periodic_session_flush_loop(session_arc));

            // deferred-init：所有读取路径都先经 abort/match 分支赋值，无需占位初值。
            let mut final_error: Option<String>;
            let attempt_outcome = loop {
                // 每次尝试前都清洗：同一次 prompt 的 tool loop 里，兼容网关可能在每个
                // stream chunk 重复下发完整 tool_calls[].id，pi openai 适配器用 push_str
                // 累加后 id 可达数百/上千字符；下一轮回放会 HTTP 400（call_id ≤ 64）。
                // 仅在进入 prompt 前清洗一次拦不住「本轮流式刚写出的超长 id」。
                strip_empty_text_blocks(&mut handle.session_mut().agent);
                sanitize_oversized_tool_call_ids(&mut handle.session_mut().agent);

                let on_event_cb = {
                    let cb = Arc::clone(&on_event_for_run);
                    move |event| cb(event)
                };
                // abort 双阶段收口：pi 的 prompt future 在 run 结束时才把
                // assistant/toolResult 统一 append + flush 落盘（persist_new_messages，
                // 「even if it stopped due to an error」）；此前 abort 直接 drop future，
                // 收尾代码永不执行——停止后整个 turn 的产物不落盘、重开会话只剩 user
                // （2026-11-12 实证）。现在 abort 信号先触发，再给 pi 一个收尾窗口：
                // pi 内部监听同一 abort signal，流式阶段毫秒级完成落盘；窗口超时才
                // drop（兜底打断真卡死的阶段）。
                let do_image_degraded = image_degraded_retry;
                if do_image_degraded {
                    image_degraded_retry = false;
                }
                // pinned future 的借用限制在本作用域内，块结束后 handle 才能继续
                // 用于 revert / persist 收尾。
                let attempt_result = {
                    let attempt_future = async {
                        let result = if do_image_degraded {
                            // 图片降级重试：provider 拒收图片，去图用纯文本重发。
                            let turn = handle
                                .prompt_controlled(degraded_image_prompt.clone(), on_event_cb);
                            await_controlled_turn(&session_for_run, turn).await
                        } else if retry_count == 0 {
                            match &content_blocks {
                                None => {
                                    let turn =
                                        handle.prompt_controlled(prompt.clone(), on_event_cb);
                                    await_controlled_turn(&session_for_run, turn).await
                                }
                                Some(blocks) => {
                                    let turn = handle.prompt_controlled_with_content(
                                        blocks.clone(),
                                        on_event_cb,
                                    );
                                    await_controlled_turn(&session_for_run, turn).await
                                }
                            }
                        } else {
                            // 产品特例续跑：无 control 车道（极少路径）；插话窗口已关闭。
                            clear_live_turn_control(&session_for_run);
                            handle
                                .continue_turn_with_abort(
                                    abort_signal_for_prompt.clone(),
                                    on_event_cb,
                                )
                                .await
                        };
                        result
                    };
                    tokio::pin!(attempt_future);
                    tokio::select! {
                        biased;
                        _ = abort_signal_for_prompt.wait() => {
                            // AbortHandle 唤醒后，再确保 controlled turn 收到 abort。
                            abort_live_turn_control(&session_for_run);
                            // 收尾窗口：等待 pi 感知 abort 并完成 persist；结果仍按 abort 处理。
                            let _ = tokio::time::timeout(
                                std::time::Duration::from_secs(ABORT_DRAIN_SECS),
                                &mut attempt_future,
                            )
                            .await;
                            Err(pi::error::Error::session("aborted".to_string()))
                        }
                        result = &mut attempt_future => result,
                    }
                };

                if abort_signal_in_run.is_aborted() {
                    let _ = handle.session_mut().revert_incomplete_response().await;
                    // revert 的导航状态（leaf→header）也是 autosave 队列里的待写项，
                    // 不 flush 则回滚只在内存生效、重开会话仍见 aborted 残段。
                    let _ = handle.session_mut().persist_session().await;
                    final_error = Some(
                        attempt_result
                            .as_ref()
                            .err()
                            .map(ToString::to_string)
                            .unwrap_or_else(|| "Retry aborted".to_string()),
                    );
                    break Err(attempt_result
                        .err()
                        .unwrap_or_else(|| pi::error::Error::session("aborted".to_string())));
                }

                // 外层：配额/鉴权立即失败；图片降级与 tool-id 溢出各试一次；
                // 其余瞬时错误按 settings maxRetries 退避重试。
                let should_retry = match &attempt_result {
                    Ok(message) if matches!(message.stop_reason, pi::sdk::StopReason::Error) => {
                        let err_msg = message
                            .error_message
                            .clone()
                            .unwrap_or_else(|| "Request error".to_string());
                        let image_unsup =
                            content_blocks.is_some() && is_image_unsupported_error(&err_msg);
                        if image_unsup {
                            image_degraded_retry = true;
                            let notice = AgentEvent::RuntimeNotice {
                                kind: "image-degraded".to_string(),
                                message: "当前端点拒绝了图片输入，已去除图片后自动重试。"
                                    .to_string(),
                            };
                            publish_event(
                                &degraded_subscribers,
                                &degraded_event_buffers,
                                &degraded_translator.envelope(notice),
                            );
                        }
                        let tool_overflow = is_tool_call_id_overflow_error(&err_msg);
                        let product_special = image_unsup || tool_overflow;
                        let transient = !is_quota_error(&err_msg)
                            && pi::failover::error_result_is_retryable(message, None);
                        final_error = Some(err_msg.clone());
                        if is_quota_error(&err_msg) {
                            false
                        } else if product_special {
                            retry_count == 0
                        } else {
                            max_transient_retries > 0
                                && retry_count < max_transient_retries
                                && transient
                        }
                    }
                    Ok(message) if matches!(message.stop_reason, pi::sdk::StopReason::Aborted) => {
                        final_error = message
                            .error_message
                            .clone()
                            .or_else(|| Some("Aborted".to_string()));
                        false
                    }
                    Ok(_) => {
                        final_error = None;
                        false
                    }
                    Err(err) => {
                        let err_str = err.to_string();
                        let image_unsup =
                            content_blocks.is_some() && is_image_unsupported_error(&err_str);
                        if image_unsup {
                            image_degraded_retry = true;
                            let notice = AgentEvent::RuntimeNotice {
                                kind: "image-degraded".to_string(),
                                message: "当前端点拒绝了图片输入，已去除图片后自动重试。"
                                    .to_string(),
                            };
                            publish_event(
                                &degraded_subscribers,
                                &degraded_event_buffers,
                                &degraded_translator.envelope(notice),
                            );
                        }
                        let tool_overflow = is_tool_call_id_overflow_error(&err_str);
                        let product_special = image_unsup || tool_overflow;
                        let transient =
                            !is_quota_error(&err_str) && pi::failover::call_error_is_retryable(err);
                        final_error = Some(err_str.clone());
                        if is_quota_error(&err_str) {
                            false
                        } else if product_special {
                            retry_count == 0
                        } else {
                            max_transient_retries > 0
                                && retry_count < max_transient_retries
                                && transient
                        }
                    }
                };

                match attempt_result {
                    Ok(message) if !should_retry => {
                        if matches!(
                            message.stop_reason,
                            pi::sdk::StopReason::Error | pi::sdk::StopReason::Aborted
                        ) {
                            break Err(pi::error::Error::session(
                                final_error
                                    .clone()
                                    .unwrap_or_else(|| "Request error".to_string()),
                            ));
                        }
                        break Ok(message);
                    }
                    Err(err) if !should_retry => break Err(err),
                    Ok(_) | Err(_) => {}
                }

                retry_count += 1;
                let delay_ms =
                    product_retry_delay_ms(retry_base_delay_ms, retry_max_delay_ms, retry_count);
                let error_message = final_error
                    .clone()
                    .unwrap_or_else(|| "Request error".to_string());
                let max_attempts = max_transient_retries.max(1);
                on_event_for_run(pi::sdk::AgentEvent::AutoRetryStart {
                    attempt: retry_count,
                    max_attempts,
                    delay_ms,
                    error_message,
                });

                // 重试等待与 abort 竞速，避免长 sleep / 阻塞线程导致停止迟钝。
                let cancelled = tokio::select! {
                    biased;
                    _ = abort_signal_for_prompt.wait() => true,
                    _ = tokio::time::sleep(std::time::Duration::from_millis(delay_ms)) => false,
                };
                if cancelled {
                    on_event_for_run(pi::sdk::AgentEvent::AutoRetryEnd {
                        success: false,
                        attempt: retry_count,
                        final_error: Some("Retry aborted".to_string()),
                    });
                    break Err(pi::error::Error::session("Retry aborted".to_string()));
                }

                let _ = handle.session_mut().revert_incomplete_response().await;
            };

            // follow-up 由 SessionControlHandle 在 turn 内投递；此处清空残留 control。
            clear_live_turn_control(&session_for_run);
            // run 主体结束：停掉周期 flush（此后 pi 统一落盘，双方不竞争）。
            flush_task.abort();
            // abort/retry 可能回滚 incomplete assistant；以最终原始分支校正总量。
            if let Ok(projection) = load_session_usage_projection(&handle).await {
                if let Ok(mut current) = session_for_run.usage_projection.lock() {
                    *current = projection;
                }
            }
            (attempt_outcome, retry_count, final_error)
        })
        .await;

        if retry_count > 0 {
            let success = result.is_ok();
            on_event(pi::sdk::AgentEvent::AutoRetryEnd {
                success,
                attempt: retry_count,
                final_error: if success { None } else { final_error.clone() },
            });
        }

        accept_terminal.store(true, Ordering::Relaxed);
        let status = match &result {
            Ok(_) => AgentSessionStatus::Idle,
            Err(_) if abort_signal.is_aborted() => AgentSessionStatus::Aborted,
            Err(_) => AgentSessionStatus::Failed,
        };
        let error = result.as_ref().err().map(ToString::to_string);
        // 发出最终终态（重试期间被抑制的 AgentEnd 替代品）。
        let terminal = match status {
            AgentSessionStatus::Idle => translator.translate(pi::sdk::AgentEvent::AgentEnd {
                session_id: session_id.into(),
                messages: Vec::new(),
                error: None,
            }),
            AgentSessionStatus::Failed | AgentSessionStatus::Aborted => {
                translator.translate(pi::sdk::AgentEvent::AgentEnd {
                    session_id: session_id.into(),
                    messages: Vec::new(),
                    error: error.clone(),
                })
            }
            _ => None,
        };
        if let Some(event) = terminal {
            publish_event(&self.subscribers, &self.event_buffers, &event);
            (sink)(event);
        }
        self.remove_run(run_id);
        session.hub.end_run(run_id);
        // run 终态清理覆盖层：进展浮窗消失、关光标可视化、结束执行层会话
        // （成功/失败/中止统一走这里，浮窗不会在任务完成后挂着）。
        if let Some(controller) = self.current_os_controller() {
            controller.notify_clear().await;
        }
        // run 结束（无论成败）释放残留 pending，工具 future 不得悬挂。
        self.interactions.reject_run(session_id, run_id, "aborted");
        if let Some(mut event) = translator.translate(pi::sdk::AgentEvent::AgentStart {
            session_id: session_id.into(),
        }) {
            event.event = AgentEvent::SessionStatusChanged { status, error };
            publish_event(&self.subscribers, &self.event_buffers, &event);
            (sink)(event);
        }

        // 终态已入环，短暂保留供 SSE 重连补洞；延迟清理避免无限堆积。
        self.schedule_clear_event_buffer(session_id, run_id);

        // run 收尾刷新会话活跃时间：列表「最近活跃优先」排序的数据源，
        // 否则 updated_at 停在创建时刻，重聊旧会话不会浮到列表顶部。
        let touched = now_ms();
        let activity_dirty = self
            .records
            .lock()
            .map(|mut records| {
                records
                    .get_mut(session_id)
                    .map(|record| {
                        if record.updated_at_ms < touched {
                            record.updated_at_ms = touched;
                            true
                        } else {
                            false
                        }
                    })
                    .unwrap_or(false)
            })
            .unwrap_or(false);
        if activity_dirty {
            let _ = self.persist_catalog();
        }

        result
            .map(|message| {
                let mut message =
                    AgentMessage::from_pi_assistant(message, Some(run_id.to_string()));
                message.session_usage = session
                    .usage_projection
                    .lock()
                    .ok()
                    .map(|projection| projection.total());
                self.finalize_context_breakdown(&session, &mut message);
                if let Ok(mut snap) = session.message_snapshot.lock() {
                    if let Some(pos) = snap.iter().position(|item| item.id == message.id) {
                        snap[pos].context_breakdown = message.context_breakdown.clone();
                    } else if message.context_breakdown.is_some() {
                        snap.push(message.clone());
                    }
                }
                message
            })
            .map_err(|error| PiAgentError::Sdk(error.to_string()))
    }

    #[must_use]
    pub fn abort(&self, run_id: &str) -> bool {
        let Ok(runs) = self.active_runs.lock() else {
            return false;
        };
        let Some(run) = runs.get(run_id) else {
            return false;
        };
        // 唤醒外层 select（AbortHandle）+ 取消 controlled turn（SessionControlHandle）。
        run.abort_handle.abort();
        let session_id = run.session_id.clone();
        let candidates: Vec<(String, String)> = runs
            .iter()
            .filter(|(id, _)| *id != run_id)
            .map(|(id, child)| (id.clone(), child.session_id.clone()))
            .collect();
        drop(runs);

        abort_session_turn_control(self, &session_id);

        // 父 run 暂停时一并中止其子 agent，避免子 session 继续烧配额、回写迟到事件。
        let mut child_targets: Vec<(String, String)> = Vec::new();
        for (child_run_id, child_session_id) in candidates {
            let Some(parent) = self.record_parent_session_id(&child_session_id) else {
                continue;
            };
            if parent == session_id {
                child_targets.push((child_run_id, child_session_id));
            }
        }
        if let Ok(runs) = self.active_runs.lock() {
            for (child_run_id, _) in &child_targets {
                if let Some(child) = runs.get(child_run_id) {
                    child.abort_handle.abort();
                }
            }
        }
        for (_, child_session_id) in &child_targets {
            abort_session_turn_control(self, child_session_id);
        }

        // abort 立即释放该 run 的 pending 交互，等待中的工具按拒绝收尾。
        self.interactions.reject_run(&session_id, run_id, "aborted");
        for (child_run_id, child_session_id) in child_targets {
            self.interactions
                .reject_run(&child_session_id, &child_run_id, "aborted");
        }
        true
    }

    /// 按 session 中止当前活跃 run（无 runId 时的前端兜底）。
    #[must_use]
    pub fn abort_session(&self, session_id: &str) -> bool {
        let session_id = session_id.trim();
        if session_id.is_empty() {
            return false;
        }
        let Ok(runs) = self.active_runs.lock() else {
            return false;
        };
        let targets: Vec<String> = runs
            .iter()
            .filter(|(_, run)| run.session_id == session_id)
            .map(|(run_id, _)| run_id.clone())
            .collect();
        drop(runs);
        if targets.is_empty() {
            return false;
        }
        let mut any = false;
        for run_id in targets {
            any |= self.abort(&run_id);
        }
        any
    }

    pub fn delete_session(&self, session_id: &str) -> Result<bool, PiAgentError> {
        let runs = self
            .active_runs
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        if runs.values().any(|run| run.session_id == session_id) {
            return Err(PiAgentError::SessionBusy(session_id.to_string()));
        }
        drop(runs);
        let record = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .remove(session_id);
        let removed = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .remove(session_id)
            .is_some()
            || record.is_some();
        if let Some(record) = record {
            remove_session_files(&record.session_path);
            self.persist_catalog()?;
        }
        self.interactions.reject_session(session_id, "aborted");
        Ok(removed)
    }

    /// 当前待裁决的交互列表（可按 session 过滤）。
    ///
    /// 传父会话 id 时，子会话 pending 审批会被投影到父会话列表（带 parent 标记），
    /// 作为实时镜像事件之外的兜底弹卡通道。
    #[must_use]
    pub fn list_interactions(&self, session_id: Option<&str>) -> Vec<AgentInteraction> {
        let child_parent = |child_session_id: &str| self.record_parent_session_id(child_session_id);
        self.interactions.list_pending(session_id, child_parent)
    }

    /// 上次进程退出的未决审批（中断记录，不可回复），供看板提示。
    #[must_use]
    pub fn list_stale_interactions(&self) -> Vec<AgentInteraction> {
        self.interactions.list_stale()
    }

    /// 清除全部中断记录。
    pub fn clear_stale_interactions(&self) {
        self.interactions.clear_stale();
    }

    /// 回复交互：permission 用 once/always/reject，question 用 answers/cancel。
    /// 首个有效回复胜出；重复/过期回复与种类不匹配均报错。
    pub fn reply_interaction(
        &self,
        interaction_id: &str,
        reply: AgentInteractionReply,
    ) -> Result<(), PiAgentError> {
        self.interactions
            .reply(interaction_id, reply)
            .map_err(PiAgentError::Interaction)
    }

    /// 显式开启/关闭 session 级自动接受（默认关；审计事件照常发布）。
    /// 仅在 Default↔AutoReview 间切换，不会升到 FullAccess。
    pub async fn set_auto_approve(
        &self,
        session_id: &str,
        enabled: bool,
    ) -> Result<(), PiAgentError> {
        let session = self.get_session(session_id).await?;
        session.hub.set_auto_approve(enabled);
        self.persist_session_permission_preset(session_id, session.hub.permission_preset())?;
        Ok(())
    }

    /// 对齐 dsh：一次设置 sandbox + auto_approve。
    pub async fn set_permission_preset(
        &self,
        session_id: &str,
        preset: &str,
    ) -> Result<String, PiAgentError> {
        let parsed =
            super::permission_presets::PermissionPreset::parse(preset).ok_or_else(|| {
                PiAgentError::Interaction(format!("unknown permission preset: {preset}"))
            })?;
        let session = self.get_session(session_id).await?;
        session.hub.set_permission_preset(parsed);
        self.persist_session_permission_preset(session_id, parsed)?;
        Ok(parsed.as_str().to_string())
    }

    fn persist_session_permission_preset(
        &self,
        session_id: &str,
        preset: super::permission_presets::PermissionPreset,
    ) -> Result<(), PiAgentError> {
        let mut records = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        if let Some(record) = records.get_mut(session_id) {
            record.permission_preset = Some(preset.as_str().to_string());
            record.updated_at_ms = now_ms();
        }
        drop(records);
        self.persist_catalog()?;
        Ok(())
    }

    /// provider/model catalog 查询（每次从 vault 重建，凭据变更即时生效）。
    pub fn provider_catalog(&self) -> Result<ProviderCatalog, PiAgentError> {
        Ok(ProviderCatalog::new(self.secret_store()?))
    }

    pub fn list_providers(&self) -> Result<Vec<AgentProviderInfo>, PiAgentError> {
        self.provider_catalog()?.list_providers()
    }

    pub fn list_models(&self) -> Result<Vec<AgentModelInfo>, PiAgentError> {
        self.provider_catalog()?.list_models()
    }

    pub fn find_model(
        &self,
        provider: &str,
        model_id: &str,
    ) -> Result<Option<AgentModelInfo>, PiAgentError> {
        self.provider_catalog()?.find_model(provider, model_id)
    }

    /// 当前 session 绑定模型是否支持图片输入。
    ///
    /// 判定全部收敛到 providers::model_supports_images 单一事实源：catalog 映射
    /// （to_model_info）和这里的保险层用同一套「声明 → 路由缺省 → 乐观推断」
    /// 规则。0.3.5 之前两处各自内联规则且漂移，是 kimi 发图误判 + 标题泄露
    /// 根因链的一环。
    ///
    /// 供 prompt 按能力分流：查不到（自定义/未持久化模型）时返回 None，保守按
    /// "支持"处理，与历史行为一致，避免误拦截视觉模型。
    fn session_supports_images(&self, session_id: &str) -> Option<bool> {
        let (provider, model) = {
            let records = self.records.lock().ok()?;
            let record = records.get(session_id)?;
            (record.provider.clone(), record.model.clone())
        };
        let info = self.find_model(&provider, &model).ok()??;
        if info.image_input {
            return Some(true);
        }
        // 保险层：catalog 判 false 时（旧数据行缺 input、或显式声明 [text]），
        // 用同一事实源按路由缺省 + 乐观轨再判一次。kimi-for-coding 旧行由
        // 路由缺省轨命中；第三方中转由乐观轨命中。判定真 false 才丢弃图片。
        super::providers::model_supports_images(None, info.provider.trim(), info.base_url.trim())
            .then_some(true)
            .or(Some(false))
    }

    /// 保存 provider 的 api key 到统一 vault（0600，原子写）。
    pub fn save_api_key(&self, provider: &str, key: &str) -> Result<(), PiAgentError> {
        self.secret_store()?.set_api_key(provider, key)?;
        // 凭据变更后允许重新 restore 曾因 missing key / model 降级的会话。
        self.clear_all_restore_failures();
        Ok(())
    }

    /// 保存/更新自定义 provider（models.json），api key 只进 vault。
    pub fn save_custom_provider(&self, input: &CustomProviderInput) -> Result<(), PiAgentError> {
        self.provider_catalog()?.save_custom_provider(input)?;
        self.clear_all_restore_failures();
        Ok(())
    }

    /// 删除自定义供应商（models.json 整项 + vault 凭据）。
    pub fn remove_custom_provider(&self, provider: &str) -> Result<bool, PiAgentError> {
        let removed = self.provider_catalog()?.remove_custom_provider(provider)?;
        if removed {
            self.clear_all_restore_failures();
        }
        Ok(removed)
    }

    /// 连接 OpenAI Completions 兼容自定义端点（拉模型 + 写 models.json + vault）。
    /// 返回 `(provider_id, model_ids)`。
    pub fn connect_openai_compatible(
        &self,
        base_url: &str,
        api_key: &str,
        name: &str,
        provider: Option<&str>,
    ) -> Result<(String, Vec<String>), PiAgentError> {
        let outcome = self
            .provider_catalog()?
            .connect_openai_compatible(base_url, api_key, name, provider)?;
        self.clear_all_restore_failures();
        Ok(outcome)
    }

    /// 更新已有 provider 的 baseUrl（及可选 api），保留 models 列表。
    pub fn update_provider_endpoint(
        &self,
        provider: &str,
        base_url: &str,
        api: Option<&str>,
    ) -> Result<(), PiAgentError> {
        self.provider_catalog()?
            .update_provider_endpoint(provider, base_url, api)
    }

    /// 用 provider 实时 `/v1/models` 刷新目录，返回新合并进目录的模型 id。
    pub fn refresh_provider_models(&self, provider: &str) -> Result<Vec<String>, PiAgentError> {
        self.provider_catalog()?.refresh_live_models(provider)
    }

    pub fn remove_api_key(&self, provider: &str) -> Result<bool, PiAgentError> {
        self.secret_store()?.remove(provider)
    }

    /// 是否已配置凭据（任意来源），不暴露凭据内容。
    pub fn has_credential(&self, provider: &str) -> bool {
        self.provider_catalog()
            .map(|catalog| catalog.has_credential(provider))
            .unwrap_or(false)
    }

    /// 切换 session 的 provider/model。运行中的 session 拒绝切换。
    /// 成功后同步更新持久化 catalog 中的 provider/model 记录。
    ///
    /// 跨 provider 切换时，若该 session 有持久化 record，会丢弃内存 live handle
    /// 并重建：旧 handle 若曾被注入 session 级 `api_key_override`，会把上一把
    /// key 带到新 provider 上导致 401；重建后由 AuthStorage 按目标 provider
    /// 重新解析。
    pub async fn set_model(
        &self,
        session_id: &str,
        provider: &str,
        model_id: &str,
    ) -> Result<PiSessionSummary, PiAgentError> {
        self.ensure_not_running(session_id)?;
        let session = self.get_session(session_id).await?;
        // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
        let session_for_state = Arc::clone(&session);
        let current_provider = super::pi_runtime::run(async move {
            let handle = session_for_state.handle.lock().await;
            handle
                .state()
                .await
                .map(|state| state.provider)
                .map_err(|error| error.to_string())
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        let provider_changed = !current_provider.eq_ignore_ascii_case(provider);
        let has_persisted_record = self
            .records
            .lock()
            .ok()
            .is_some_and(|records| records.contains_key(session_id));

        let session = if provider_changed && has_persisted_record {
            drop(session);
            if let Ok(mut records) = self.records.lock() {
                if let Some(record) = records.get_mut(session_id) {
                    record.provider = provider.to_string();
                    record.model = model_id.to_string();
                    record.updated_at_ms = now_ms();
                }
            }
            let _ = self.persist_catalog();
            if let Ok(mut sessions) = self.sessions.lock() {
                sessions.remove(session_id);
            }
            self.get_session(session_id).await?
        } else {
            session
        };

        let provider_for_set = provider.to_string();
        let model_for_set = model_id.to_string();
        let session_for_set = Arc::clone(&session);
        let state = super::pi_runtime::run(async move {
            let mut handle = session_for_set.handle.lock().await;
            handle
                .set_model(&provider_for_set, &model_for_set)
                .await
                .map_err(|error| error.to_string())?;
            // pi 已按新模型重建 provider，清洗包装失效，下次 prompt 重装。
            if let Ok(mut slot) = session_for_set.sanitized_provider.lock() {
                *slot = None;
            }
            handle.state().await.map_err(|error| error.to_string())
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        if let Ok(mut records) = self.records.lock() {
            if let Some(record) = records.get_mut(session_id) {
                record.provider = state.provider.clone();
                record.model = state.model_id.clone();
                record.updated_at_ms = now_ms();
            }
        }
        let _ = self.persist_catalog();
        Ok(PiSessionSummary {
            session_id: state.session_id.unwrap_or_else(|| session_id.to_string()),
            repo_path: session.repo_path.clone(),
            provider: state.provider,
            model: state.model_id,
            message_count: Some(state.message_count),
            updated_at_ms: self.record_updated_at_ms(session_id),
            title: self.record_title(session_id),
            session_kind: self.record_session_kind(session_id),
            parent_session_id: self.record_parent_session_id(session_id),
            parent_tool_call_id: self.record_parent_tool_call_id(session_id),
        })
    }

    /// 设置 session 的 thinking level（off/minimal/low/medium/high/xhigh）。
    pub async fn set_thinking_level(
        &self,
        session_id: &str,
        level: &str,
    ) -> Result<(), PiAgentError> {
        self.ensure_not_running(session_id)?;
        let level: pi::sdk::ThinkingLevel = level.parse().map_err(PiAgentError::Sdk)?;
        let session = self.get_session(session_id).await?;
        // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
        let session_for_level = Arc::clone(&session);
        super::pi_runtime::run(async move {
            let mut handle = session_for_level.handle.lock().await;
            handle
                .set_thinking_level(level)
                .await
                .map_err(|error| error.to_string())
        })
        .await
        .map_err(PiAgentError::Sdk)
    }

    /// 热切换已存在 session 的工具白名单与系统提示追加段（Build/Plan 模式切换）。
    ///
    /// pi 的 ToolRegistry 创建后不可变（无 remove/replace），无法直接改工具集；
    /// 这里复用 set_model 的「更新 record → 丢弃内存 handle → get_session 重建」模式：
    /// 重建会按新 enabled_tools/append_system_prompt 重装配工具与系统提示，同时从
    /// session_path 指向的 jsonl 重载全部对话历史，session_id 不变（对用户透明）。
    pub async fn set_session_options(
        &self,
        session_id: &str,
        enabled_tools: Option<Vec<String>>,
        append_system_prompt: Option<String>,
    ) -> Result<PiSessionSummary, PiAgentError> {
        self.ensure_not_running(session_id)?;
        // 选项未变时直接返回：避免「空 patch / 重复调用」仍丢弃 handle 并重载整段 jsonl。
        // 手机端经云端中继时，这种无意义重建会被放大成数秒～十余秒的发送阻塞。
        let unchanged = self
            .records
            .lock()
            .ok()
            .and_then(|records| {
                records.get(session_id).map(|record| {
                    record.enabled_tools == enabled_tools
                        && record.append_system_prompt == append_system_prompt
                })
            })
            .unwrap_or(false);
        if unchanged {
            let session = self.get_session(session_id).await?;
            // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
            let session_for_state = Arc::clone(&session);
            let state = super::pi_runtime::run(async move {
                let handle = session_for_state.handle.lock().await;
                handle.state().await.map_err(|error| error.to_string())
            })
            .await
            .map_err(PiAgentError::Sdk)?;
            return Ok(PiSessionSummary {
                session_id: state.session_id.unwrap_or_else(|| session_id.to_string()),
                repo_path: session.repo_path.clone(),
                provider: state.provider,
                model: state.model_id,
                message_count: Some(state.message_count),
                updated_at_ms: self.record_updated_at_ms(session_id),
                title: self.record_title(session_id),
                session_kind: self.record_session_kind(session_id),
                parent_session_id: self.record_parent_session_id(session_id),
                parent_tool_call_id: self.record_parent_tool_call_id(session_id),
            });
        }
        // 1. 更新持久化 record（锁内短改即释）。
        if let Ok(mut records) = self.records.lock() {
            if let Some(record) = records.get_mut(session_id) {
                record.enabled_tools = enabled_tools.clone();
                record.append_system_prompt = append_system_prompt.clone();
                // 同步内存会话侧缓存键（工具 schema 估计）——下面重建 handle 后仍需。
                record.updated_at_ms = now_ms();
            }
        }
        let _ = self.persist_catalog();
        // 2. 丢弃内存 handle，迫使 get_session 用新 record 重建。
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.remove(session_id);
        }
        // 3. 重建：重载 jsonl 历史 + 新工具集/系统提示；session_id 不变。
        let session = self.get_session(session_id).await?;
        // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
        let session_for_state = Arc::clone(&session);
        let state = super::pi_runtime::run(async move {
            let handle = session_for_state.handle.lock().await;
            handle.state().await.map_err(|error| error.to_string())
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        if let Ok(mut records) = self.records.lock() {
            if let Some(record) = records.get_mut(session_id) {
                record.provider = state.provider.clone();
                record.model = state.model_id.clone();
                record.updated_at_ms = now_ms();
            }
        }
        let _ = self.persist_catalog();
        Ok(PiSessionSummary {
            session_id: state.session_id.unwrap_or_else(|| session_id.to_string()),
            repo_path: session.repo_path.clone(),
            provider: state.provider,
            model: state.model_id,
            message_count: Some(state.message_count),
            updated_at_ms: self.record_updated_at_ms(session_id),
            title: self.record_title(session_id),
            session_kind: self.record_session_kind(session_id),
            parent_session_id: self.record_parent_session_id(session_id),
            parent_tool_call_id: self.record_parent_tool_call_id(session_id),
        })
    }

    /// 规范化 session 凭据注入策略。
    ///
    /// **绝不能**把 vault 里某个 provider 的 key 写进 `SessionOptions.api_key`：
    /// Pi 会把它设成 session 级 `api_key_override`，之后切到任何其它
    /// provider/model 时仍优先用这把 key（见 pi `resolve_stream_api_key_for_model`），
    /// 表现为「只剩第一个配置的模型能用，其它全部 401」。
    ///
    /// 正确做法：`api_key` 保持 None，让 Pi 通过 `AuthStorage`（与 vault 同文件
    /// 的 auth.json）按 **当前** provider 解析。调用方显式传入的 `api_key`
    /// （测试/一次性覆盖）仍原样保留。
    fn with_secret_fallback(
        &self,
        config: PiSessionConfig,
    ) -> Result<PiSessionConfig, PiAgentError> {
        Ok(config)
    }

    fn ensure_not_running(&self, session_id: &str) -> Result<(), PiAgentError> {
        let running = self
            .active_runs
            .lock()
            .map(|runs| runs.values().any(|run| run.session_id == session_id))
            .unwrap_or(false);
        if running {
            return Err(PiAgentError::SessionBusy(session_id.to_string()));
        }
        Ok(())
    }

    fn secret_store(&self) -> Result<SecretStore, PiAgentError> {
        self.secrets
            .clone()
            .or_else(|| SecretStore::default_path().map(SecretStore::new))
            .ok_or_else(|| PiAgentError::Secret("secret vault path is unavailable".to_string()))
    }

    /// 持久化 record 中的最近活动时间；无 record（临时 session）时回退当前时间。
    fn record_updated_at_ms(&self, session_id: &str) -> u64 {
        self.records
            .lock()
            .ok()
            .and_then(|records| records.get(session_id).map(|record| record.updated_at_ms))
            .unwrap_or_else(now_ms)
    }

    fn record_title(&self, session_id: &str) -> Option<String> {
        self.records.lock().ok().and_then(|records| {
            records
                .get(session_id)
                .and_then(|record| record.title.clone())
                .filter(|title| !title.trim().is_empty())
        })
    }

    fn record_session_kind(&self, session_id: &str) -> String {
        self.records
            .lock()
            .ok()
            .and_then(|records| {
                records
                    .get(session_id)
                    .map(|record| record.session_kind.clone())
            })
            .filter(|kind| !kind.trim().is_empty())
            .unwrap_or_else(|| "primary".to_string())
    }

    fn record_parent_session_id(&self, session_id: &str) -> Option<String> {
        self.records.lock().ok().and_then(|records| {
            records
                .get(session_id)
                .and_then(|record| record.parent_session_id.clone())
        })
    }

    fn record_parent_tool_call_id(&self, session_id: &str) -> Option<String> {
        self.records.lock().ok().and_then(|records| {
            records
                .get(session_id)
                .and_then(|record| record.parent_tool_call_id.clone())
        })
    }

    fn set_record_title_if_empty(&self, session_id: &str, title: String) {
        if title.trim().is_empty() {
            return;
        }
        // persist_catalog 自身会再锁 records，必须等锁释放后再持久化，
        // 否则非重入 Mutex 会在这里死锁（对齐 list_sessions 的锁外落盘模式）。
        let needs_persist = if let Ok(mut records) = self.records.lock() {
            if let Some(record) = records.get_mut(session_id) {
                let needs_write = record
                    .title
                    .as_ref()
                    .map(|t| t.trim().is_empty())
                    .unwrap_or(true);
                if needs_write {
                    record.title = Some(title);
                    true
                } else {
                    false
                }
            } else {
                false
            }
        } else {
            false
        };
        if needs_persist {
            let _ = self.persist_catalog();
        }
    }

    /// 覆盖会话标题（系统 agent 巡检的主题总结用）：无条件写（与
    /// `set_record_title_if_empty` 的「只补空」不同）。返回是否实际写入。
    pub fn set_session_title(&self, session_id: &str, title: &str) -> bool {
        let title = title.trim().to_string();
        if title.is_empty() {
            return false;
        }
        // persist_catalog 自身会再锁 records，等锁释放后再持久化（防死锁，
        // 同 set_record_title_if_empty 的锁外落盘模式）。
        let needs_persist = if let Ok(mut records) = self.records.lock() {
            if let Some(record) = records.get_mut(session_id) {
                if record.title.as_deref() == Some(title.as_str()) {
                    false
                } else {
                    record.title = Some(title);
                    true
                }
            } else {
                false
            }
        } else {
            false
        };
        if needs_persist {
            let _ = self.persist_catalog();
        }
        needs_persist
    }

    /// 列出某主会话下的子 agent 记录（含 parentToolCallId），供冷启动回填 task 卡。
    /// 只读 catalog，不必打开子 handle。
    pub fn list_child_sessions(&self, parent_session_id: &str) -> Vec<PiSessionSummary> {
        let parent = parent_session_id.trim();
        if parent.is_empty() {
            return Vec::new();
        }
        let Ok(records) = self.records.lock() else {
            return Vec::new();
        };
        let mut summaries: Vec<PiSessionSummary> = records
            .values()
            .filter(|record| {
                record.session_kind == "subagent"
                    && record
                        .parent_session_id
                        .as_deref()
                        .map(|id| id == parent)
                        .unwrap_or(false)
            })
            .map(|record| PiSessionSummary {
                session_id: record.session_id.clone(),
                repo_path: record.repo_path.clone(),
                provider: record.provider.clone(),
                model: record.model.clone(),
                message_count: None,
                updated_at_ms: record.updated_at_ms,
                title: record.title.clone(),
                session_kind: record.session_kind.clone(),
                parent_session_id: record.parent_session_id.clone(),
                parent_tool_call_id: record.parent_tool_call_id.clone(),
            })
            .collect();
        // 与 list_sessions 一致：最近活跃优先，分页消费方才能取到最新会话。
        summaries.sort_by(|left, right| {
            right
                .updated_at_ms
                .cmp(&left.updated_at_ms)
                .then_with(|| left.session_id.cmp(&right.session_id))
        });
        summaries
    }

    /// 主会话注入 SubagentHost；子 agent（subagent）与系统巡检（system）不注入，禁止再委派。
    fn subagent_host_for(&self, session_kind: &str) -> Option<Arc<dyn SubagentHost>> {
        if matches!(session_kind, "subagent" | "system") {
            return None;
        }
        let weak = self.self_weak.lock().ok().and_then(|slot| slot.clone())?;
        Some(Arc::new(ServiceSubagentHost { weak }))
    }

    /// 同步 spawn 子 agent：create_session + prompt，投影 subagent.* 到父 run stream。
    ///
    /// 不占用 BackgroundTaskRegistry；父 handle 在 tool 执行期间可能仍被 prompt 持锁，
    /// 本方法只读 parent record / hub.run_context，不锁父 handle。
    pub async fn run_subagent(
        &self,
        request: SubagentSpawnRequest,
    ) -> Result<SubagentSpawnResult, PiAgentError> {
        let started = Instant::now();
        ensure_agent_http_timeout();
        let definition =
            super::subagents::resolve(&request.subagent_type).map_err(PiAgentError::Sdk)?;

        let parent_meta = {
            let records = self
                .records
                .lock()
                .map_err(|error| PiAgentError::State(error.to_string()))?;
            let record = records
                .get(&request.parent_session_id)
                .ok_or_else(|| PiAgentError::SessionNotFound(request.parent_session_id.clone()))?;
            (
                record.repo_path.clone(),
                record.session_dir.clone(),
                (!record.provider.is_empty()).then_some(record.provider.clone()),
                (!record.model.is_empty()).then_some(record.model.clone()),
                record.thinking.clone(),
                record.permission_preset.clone(),
            )
        };
        let (repo_path, session_dir, provider, model, thinking, parent_preset) = parent_meta;

        let parent_session = self.get_session(&request.parent_session_id).await?;
        let parent_run = parent_session.hub.run_context().ok_or_else(|| {
            PiAgentError::Sdk("parent run context unavailable for subagent".to_string())
        })?;

        let mut config = PiSessionConfig::persistent(repo_path.clone(), session_dir);
        config.provider = provider;
        config.model = model;
        config.thinking = thinking;
        config.enabled_tools = Some(definition.enabled_tools.clone());
        // Hermes：子 agent 用 ephemeral 系统提示，不继承主会话 default_system_prompt。
        let goal = if request.prompt.trim().is_empty() {
            request.description.clone()
        } else {
            request.prompt.clone()
        };
        let context = request.context.trim();
        config.system_prompt = Some(super::subagents::build_child_system_prompt(
            &definition,
            &goal,
            (!context.is_empty()).then_some(context),
            Some(repo_path.to_string_lossy().as_ref()),
        ));
        config.append_system_prompt = None;
        config.parent_session_id = Some(request.parent_session_id.clone());
        config.parent_tool_call_id = Some(request.parent_tool_call_id.clone());
        config.session_kind = "subagent".to_string();
        config.browser_controller = self.current_browser_controller();
        config.os_controller = self.current_os_controller();
        // 审批门禁镜像：子会话工具要审批时，requested/resolved 事件同时投父 run
        // stream，桌面端按普通权限卡渲染（用户可见、可裁决），不再静默挂满超时。
        {
            let parent_run = parent_run.clone();
            config.parent_event_sink = Some(Arc::new(move |event: AgentEvent| {
                // 标记为子会话镜像事件：envelope 带 fromChildSession（session_id
                // 仍是子会话 id），前端据此把权限卡挂到父会话裁决列表。
                parent_run.publish_forwarded(event);
            }));
        }

        let child = self.create_session(config).await?;
        let child_session_id = child.session_id.clone();
        // 子会话标题种子：goal（description/prompt 首行摘要）在创建时即写 catalog，
        // 子会话查看面板 / 侧栏恢复 / 冷启动列表都不再回退到 id 前缀。
        // 前缀用中文「子任务」（对应 SubagentRunCard 的 task 语义），比 "Task"/"Session" 一致。
        self.set_record_title_if_empty(
            &child_session_id,
            format!("子任务 · {}", clip_session_title_text(&goal)),
        );
        // 权限继承（对齐 DSH delegation 快照语义）：父会话是全授权/自动放行时，
        // 子会话沿用同一预设，不再用默认档卡住审批——全授权父会话下的子任务
        // 绝不允许静默等待一个用户永远看不到的审批卡。
        if let Some(preset_raw) = parent_preset.as_deref() {
            if let Some(preset) = super::permission_presets::PermissionPreset::parse(preset_raw) {
                let child_session = self.get_session(&child_session_id).await?;
                child_session.hub.set_permission_preset(preset);
            }
        }
        let child_run_id = format!(
            "sub-{}-{}",
            sanitize_run_id_fragment(&request.parent_tool_call_id),
            now_ms()
        );

        parent_run.publish(AgentEvent::SubagentStarted {
            parent_tool_call_id: request.parent_tool_call_id.clone(),
            child_session_id: child_session_id.clone(),
            child_run_id: child_run_id.clone(),
            subagent_type: definition.subagent_type.as_str().to_string(),
            description: request.description.clone(),
        });

        let tool_count = Arc::new(AtomicU32::new(0));
        let last_progress = Arc::new(Mutex::new(Instant::now()));
        let first_progress_at = Arc::new(Mutex::new(Option::<Instant>::None));
        let project_sink: AgentEventSink = {
            let parent_run = parent_run.clone();
            let parent_tool_call_id = request.parent_tool_call_id.clone();
            let child_session_id = child_session_id.clone();
            let tool_count = Arc::clone(&tool_count);
            let last_progress = Arc::clone(&last_progress);
            let first_progress_at = Arc::clone(&first_progress_at);
            Arc::new(move |envelope: AgentEventEnvelope| {
                if marks_subagent_progress(&envelope.event) {
                    if let Ok(mut guard) = last_progress.lock() {
                        *guard = Instant::now();
                    }
                    if let Ok(mut guard) = first_progress_at.lock() {
                        if guard.is_none() {
                            *guard = Some(Instant::now());
                        }
                    }
                }
                if let AgentEvent::ToolStarted { tool_name, .. } = &envelope.event {
                    let count = tool_count.fetch_add(1, Ordering::Relaxed) + 1;
                    parent_run.publish(AgentEvent::SubagentProgress {
                        parent_tool_call_id: parent_tool_call_id.clone(),
                        tool_count: count,
                        current_tool_name: tool_name.clone(),
                        elapsed_ms: started.elapsed().as_millis().try_into().unwrap_or(u64::MAX),
                    });
                }
                parent_run.publish(AgentEvent::SubagentChildEvent {
                    parent_tool_call_id: parent_tool_call_id.clone(),
                    child_session_id: child_session_id.clone(),
                    event: Box::new(envelope.event),
                });
            })
        };

        let prompt_future = self.prompt(
            &child_session_id,
            &child_run_id,
            goal,
            Vec::new(),
            project_sink,
        );
        let wall = super::subagents::child_timeout_secs();
        let stall = super::subagents::child_stall_secs();
        let first_response_grace = super::subagents::child_first_response_grace_secs();
        let wind_down = super::subagents::child_wind_down_secs();
        let mut wind_down_sent = false;
        const WIND_DOWN_PROMPT: &str = "TIME BUDGET ALMOST EXHAUSTED. \
            Stop further exploration and tool calls now. Immediately write your \
            final summary from the evidence you already collected (key files, \
            symbols, findings, open risks). An incomplete but concrete summary \
            is much more valuable than a timeout error.";
        let result = {
            tokio::pin!(prompt_future);
            loop {
                tokio::select! {
                    inner = &mut prompt_future => break inner,
                    _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {
                        let first_progress_at_guard = first_progress_at.lock().ok();
                        let first_event_seen = first_progress_at_guard
                            .as_ref()
                            .is_some_and(|guard| guard.is_some());
                        // 首事件前（TTFT 阶段）不套 stall：慢端点首响应可达 240s+，
                        // 真挂死靠墙钟兜底；收到首个事件后才进入进程内 stall 判定。
                        let stalled = first_event_seen
                            && stall.is_some_and(|limit| {
                                last_progress
                                    .lock()
                                    .map(|guard| guard.elapsed() >= limit)
                                    .unwrap_or(false)
                            });
                        let elapsed = started.elapsed();
                        // 到期收尾预告：提前注入 steer（官方 follow_up，不 skip 工具），
                        // 让子 agent 基于已收集证据收口而非被硬杀丢光全部探索结果。
                        // 只发一次；距离到期不足预告窗时触发。
                        if let (Some(wall), Some(window)) = (wall, wind_down) {
                            if !wind_down_sent && !stalled && elapsed >= wall.saturating_sub(window) {
                                wind_down_sent = true;
                                let _ = self.steer(&child_session_id, WIND_DOWN_PROMPT);
                            }
                        }
                        let wall_hit = wall.is_some_and(|limit| elapsed >= limit);
                        if !stalled && !wall_hit {
                            continue;
                        }
                        let _ = self.abort(&child_run_id);
                        let count = tool_count.load(Ordering::Relaxed);
                        let message = if stalled {
                            let secs = stall.map(|d| d.as_secs()).unwrap_or(0);
                            format!(
                                "Subagent stalled for {secs}s with no tool/stream progress \
                                 after {count} tool call(s). Context may be too large; \
                                 narrow the task or raise GITEAM_SUBAGENT_STALL_SECS."
                            )
                        } else {
                            let secs = wall.map(|d| d.as_secs()).unwrap_or(0);
                            if count == 0 {
                                if first_event_seen {
                                    format!(
                                        "Subagent timed out after {secs}s without making progress \
                                         (no tool calls). Check provider connectivity or raise \
                                         GITEAM_SUBAGENT_TIMEOUT_SECS."
                                    )
                                } else {
                                    let grace = first_response_grace
                                        .map(|d| d.as_secs())
                                        .unwrap_or_default();
                                    format!(
                                        "Subagent timed out after {secs}s waiting for the first \
                                         response (first-response grace {grace}s). Check provider \
                                         connectivity or raise GITEAM_SUBAGENT_TIMEOUT_SECS."
                                    )
                                }
                            } else {
                                let wind_down_note = if wind_down_sent {
                                    " A wind-down steer was injected before the deadline but the \
                                     child still did not finish; raise \
                                     GITEAM_SUBAGENT_TIMEOUT_SECS or narrow the task."
                                } else {
                                    ". Raise GITEAM_SUBAGENT_TIMEOUT_SECS or narrow the task."
                                };
                                format!(
                                    "Subagent timed out after {secs}s after {count} tool call(s){wind_down_note}"
                                )
                            }
                        };
                        parent_run.publish(AgentEvent::SubagentFailed {
                            parent_tool_call_id: request.parent_tool_call_id.clone(),
                            child_session_id: child_session_id.clone(),
                            error: message.clone(),
                        });
                        return Err(PiAgentError::Sdk(message));
                    }
                }
            }
        };

        let elapsed_ms = started.elapsed().as_millis().try_into().unwrap_or(u64::MAX);
        let count = tool_count.load(Ordering::Relaxed);

        match result {
            Ok(message) => {
                let summary = assistant_text_summary(&message);
                parent_run.publish(AgentEvent::SubagentCompleted {
                    parent_tool_call_id: request.parent_tool_call_id.clone(),
                    child_session_id: child_session_id.clone(),
                    summary: summary.clone(),
                    tool_count: count,
                    elapsed_ms,
                });
                Ok(SubagentSpawnResult {
                    child_session_id,
                    child_run_id,
                    summary,
                    tool_count: count,
                    elapsed_ms,
                })
            }
            Err(error) => {
                let message = error.to_string();
                let aborted = message.to_ascii_lowercase().contains("abort");
                if aborted {
                    parent_run.publish(AgentEvent::SubagentAborted {
                        parent_tool_call_id: request.parent_tool_call_id.clone(),
                        child_session_id: child_session_id.clone(),
                    });
                } else {
                    parent_run.publish(AgentEvent::SubagentFailed {
                        parent_tool_call_id: request.parent_tool_call_id.clone(),
                        child_session_id: child_session_id.clone(),
                        error: message.clone(),
                    });
                }
                Err(error)
            }
        }
    }

    async fn get_session(&self, session_id: &str) -> Result<Arc<ManagedSession>, PiAgentError> {
        if let Some(session) = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .get(session_id)
            .cloned()
        {
            return Ok(session);
        }

        let record = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?
            .get(session_id)
            .cloned()
            .ok_or_else(|| PiAgentError::SessionNotFound(session_id.to_string()))?;
        if record.schema_version != 1 {
            return Err(PiAgentError::Sdk(format!(
                "unsupported persisted session schema: {}",
                record.schema_version
            )));
        }
        let config = PiSessionConfig {
            repo_path: record.repo_path.clone(),
            session_dir: record.session_dir.clone(),
            session_path: Some(record.session_path.clone()),
            provider: (!record.provider.is_empty()).then_some(record.provider.clone()),
            model: (!record.model.is_empty()).then_some(record.model.clone()),
            api_key: None,
            // system_prompt 保持 None：品牌默认提示由 into_sdk_options 的
            // default_system_prompt(enabled_tools) 按当前 mode 重算。
            system_prompt: None,
            // 回填用户层模式覆盖：冷启动恢复与 set_session_options 重建共用此路径。
            append_system_prompt: record.append_system_prompt.clone(),
            enabled_tools: record.enabled_tools.clone(),
            extension_paths: Vec::new(),
            no_session: record.no_session,
            thinking: record.thinking.clone(),
            max_tool_iterations: record.max_tool_iterations,
            // controller 不可持久化：从 service 全局缓存取（desktop 启动注入 +
            // create_session 缓存），冷启动恢复 / 热切重建 handle 均复用，不再丢 controller。
            browser_controller: self.current_browser_controller(),
            os_controller: self.current_os_controller(),
            parent_session_id: record.parent_session_id.clone(),
            parent_tool_call_id: record.parent_tool_call_id.clone(),
            session_kind: record.session_kind.clone(),
            // 子会话冷启动恢复时父 run 已不在；审批回退走原路径（hub 直发）。
            parent_event_sink: None,
            display_title: None,
        };
        // 恢复 session 时凭据不落盘到 record，统一从 vault 现取注入。
        let config = self.with_secret_fallback(config)?;
        let hub = Arc::new(InteractionHub::new(Arc::clone(&self.interactions)));
        // 绑定仓库并加载项目级权限规则（.giteam/permissions.json），使持久化规则随会话生效。
        hub.set_repo_path(record.repo_path.clone());
        if let Some(preset) = record
            .permission_preset
            .as_deref()
            .and_then(super::permission_presets::PermissionPreset::parse)
        {
            hub.set_permission_preset(preset);
        }
        // 冷启动恢复同样在异步边界重建 MCP 运行时（只读快照，无副作用）。
        let mcp_runtime = match super::mcp::load_for_repo(&record.repo_path).await {
            Ok(runtime) => Some(runtime),
            Err(error) => {
                eprintln!(
                    "[mcp] restore load for {} failed: {error}",
                    record.repo_path.display()
                );
                None
            }
        };
        // pi 内核调用经 pi_runtime 桥接（默认 asupersync）（见 pi_runtime 模块文档）。
        // 冷启动恢复：会话记录的 provider/model 可能已从目录消失（重置模型配置、
        // 删除自定义 provider），pi 校验不过会让 messages/审批等只读路径整链失败，
        // 历史会话全部打不开。模型/供应商缺失时降级用当前默认配置重建：session_path
        // 不变历史完整可读，发消息走默认模型——配置抓不到就用当前可用默认配置。
        let hub_for_degrade = Arc::clone(&hub);
        let subagent_host_for_degrade = self.subagent_host_for(&record.session_kind);
        let mcp_for_degrade = mcp_runtime.clone();
        let mut degrade_config = config.clone();
        degrade_config.provider = None;
        degrade_config.model = None;
        let (options, title_slot) = sdk_options_with_factory(
            config,
            &hub,
            self.subagent_host_for(&record.session_kind),
            mcp_runtime,
        );
        let (mut handle, state, title_slot) = super::pi_runtime::run(async move {
            let (options, title_slot) = match create_agent_session(options).await {
                Ok(handle) => {
                    let state = handle.state().await.map_err(|error| error.to_string())?;
                    return Ok::<_, String>((handle, state, title_slot));
                }
                Err(error) => {
                    let text = error.to_string();
                    if !is_session_restore_degradable_error(&text) {
                        return Err(text);
                    }
                    eprintln!(
                        "[pi] session restore degrade: recorded model unavailable, rebuilding with default model ({text})"
                    );
                    let (options, degraded_slot) = sdk_options_with_factory(
                        degrade_config,
                        &hub_for_degrade,
                        subagent_host_for_degrade,
                        mcp_for_degrade,
                    );
                    (options, degraded_slot)
                }
            };
            let handle = create_agent_session(options)
                .await
                .map_err(|error| error.to_string())?;
            let state = handle.state().await.map_err(|error| error.to_string())?;
            Ok((handle, state, title_slot))
        })
        .await
        .map_err(PiAgentError::Sdk)?;
        let actual_id = state
            .session_id
            .ok_or_else(|| PiAgentError::Sdk("Pi session did not return an id".to_string()))?;
        // session_title 回填（恢复路径）：与 create_session 同款。
        if let Ok(mut slot) = title_slot.lock() {
            *slot = Some(actual_id.clone());
        }
        if actual_id != session_id {
            return Err(PiAgentError::Sdk(format!(
                "persisted session id mismatch: expected {session_id}, got {actual_id}"
            )));
        }
        let managed = Arc::new(ManagedSession {
            repo_path: record.repo_path,
            handle: AsyncMutex::new(handle),
            hub,
            sanitized_provider: Mutex::new(None),
            message_snapshot: Arc::new(Mutex::new(Vec::new())),
            usage_projection: Arc::new(Mutex::new(AgentUsageProjection::default())),
            runtime_prompt: record.append_system_prompt.clone(),
            runtime_context: Mutex::new(super::runtime_context::RuntimeContextProjection::default()),
            pending_follow_ups: Mutex::new(Vec::new()),
            live_turn_control: Mutex::new(None),
            session_kind: record.session_kind.clone(),
            parent_session_id: record.parent_session_id.clone(),
            parent_tool_call_id: record.parent_tool_call_id.clone(),
            enabled_tools: Mutex::new(record.enabled_tools.clone()),
            tool_schema_tokens: Mutex::new(None),
            pending_context_breakdown: Arc::new(Mutex::new(None)),
            plugin_change_notice: Mutex::new(None),
        });
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        self.clear_restore_failure(session_id);
        Ok(sessions
            .entry(session_id.to_string())
            .or_insert_with(|| Arc::clone(&managed))
            .clone())
    }

    /// 冷却期内是否已有 restore 失败记录（同错不重试）。
    fn has_restore_failure_cooldown(&self, session_id: &str) -> bool {
        let Ok(mut map) = self.restore_failures.lock() else {
            return false;
        };
        let Some(entry) = map.get(session_id) else {
            return false;
        };
        if entry.at.elapsed() < RESTORE_FAILURE_COOLDOWN {
            return true;
        }
        map.remove(session_id);
        false
    }

    /// 记录 restore 失败。返回 `true` 表示应打印日志（首次或错误文案变化）。
    fn note_restore_failure(&self, session_id: &str, message: &str) -> bool {
        let Ok(mut map) = self.restore_failures.lock() else {
            return true;
        };
        match map.get(session_id) {
            Some(prev) if prev.message == message => false,
            _ => {
                map.insert(
                    session_id.to_string(),
                    RestoreFailure {
                        message: message.to_string(),
                        at: Instant::now(),
                    },
                );
                true
            }
        }
    }

    fn clear_restore_failure(&self, session_id: &str) {
        if let Ok(mut map) = self.restore_failures.lock() {
            map.remove(session_id);
        }
    }

    fn clear_all_restore_failures(&self) {
        if let Ok(mut map) = self.restore_failures.lock() {
            map.clear();
        }
    }

    fn persist_catalog(&self) -> Result<(), PiAgentError> {
        let Some(path) = self.catalog_path.as_ref() else {
            return Ok(());
        };
        let records = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        let mut values: Vec<_> = records.values().cloned().collect();
        values.sort_by(|left, right| left.session_id.cmp(&right.session_id));
        let payload = serde_json::to_vec_pretty(&values)
            .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
        let parent = path.parent().ok_or_else(|| {
            PiAgentError::Persistence("session catalog has no parent directory".to_string())
        })?;
        fs::create_dir_all(parent).map_err(|error| PiAgentError::Persistence(error.to_string()))?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, payload).map_err(|error| PiAgentError::Persistence(error.to_string()))?;
        fs::rename(&tmp, path).map_err(|error| PiAgentError::Persistence(error.to_string()))?;
        Ok(())
    }

    /// 扫描磁盘会话 JSONL 聚合 token/会话统计（统计模块后端入口）。
    /// 纯文件读取、无锁竞争，前端按需调用。
    pub fn usage_stats(&self) -> Result<super::usage_stats::UsageStatsReport, PiAgentError> {
        let data_dir = self
            .catalog_path
            .as_ref()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .map(|p| p.to_path_buf());
        Ok(super::usage_stats::scan_usage_stats(data_dir.as_deref()))
    }

    /// 外部进程（CLI 控制服务）可能并发新建/更新会话。这里做原子读取并
    /// 合并到内存，保证 desktop/手机端运行中也能看到新会话。
    pub fn refresh_sessions_from_catalog(&self) -> Result<bool, PiAgentError> {
        let Some(path) = self.catalog_path.as_ref() else {
            return Ok(false);
        };
        let disk_records = load_catalog_records(Some(path));
        let mut records = self
            .records
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        let mut dirty = false;
        for (session_id, disk) in disk_records {
            match records.get_mut(&session_id) {
                Some(existing) => {
                    if existing.updated_at_ms < disk.updated_at_ms {
                        *existing = disk;
                        dirty = true;
                    }
                }
                None => {
                    records.insert(session_id, disk);
                    dirty = true;
                }
            }
        }
        if dirty {
            let mut values: Vec<_> = records.values().cloned().collect();
            values.sort_by(|left, right| left.session_id.cmp(&right.session_id));
            let payload = serde_json::to_vec_pretty(&values)
                .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
            let tmp = path.with_extension("json.tmp");
            fs::write(&tmp, payload)
                .map_err(|error| PiAgentError::Persistence(error.to_string()))?;
            fs::rename(&tmp, path).map_err(|error| PiAgentError::Persistence(error.to_string()))?;
        }
        Ok(dirty)
    }

    fn register_run(
        &self,
        run_id: &str,
        session_id: &str,
        abort_handle: AbortHandle,
    ) -> Result<(), PiAgentError> {
        let mut runs = self
            .active_runs
            .lock()
            .map_err(|error| PiAgentError::State(error.to_string()))?;
        if runs.contains_key(run_id) {
            return Err(PiAgentError::RunAlreadyExists(run_id.to_string()));
        }
        if runs.values().any(|run| run.session_id == session_id) {
            return Err(PiAgentError::SessionBusy(session_id.to_string()));
        }
        runs.insert(
            run_id.to_string(),
            ActiveRun {
                session_id: session_id.to_string(),
                abort_handle,
            },
        );
        Ok(())
    }

    fn remove_run(&self, run_id: &str) {
        if let Ok(mut runs) = self.active_runs.lock() {
            runs.remove(run_id);
        }
    }

    /// 给 SSE 重连留窗口后再清环形缓冲（runId 为 UUID，不会与新 run 冲突）。
    fn schedule_clear_event_buffer(&self, session_id: &str, run_id: &str) {
        let buffers = Arc::clone(&self.event_buffers);
        let session_id = session_id.to_string();
        let run_id = run_id.to_string();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(EVENT_BUFFER_RETAIN_SECS));
            super::events::clear_event_buffer(&buffers, &session_id, &run_id);
        });
    }
}

/// SSE 终态后保留 ring 的秒数，覆盖 soft-reconnect / 弱网补洞窗口。
const EVENT_BUFFER_RETAIN_SECS: u64 = 120;

fn next_event_sequence(
    buffers: &super::events::EventBufferBus,
    session_id: &str,
    run_id: &str,
) -> u64 {
    let key = (session_id.to_string(), run_id.to_string());
    buffers
        .lock()
        .ok()
        .and_then(|buffers| buffers.get(&key).and_then(|buf| buf.last_sequence()))
        .map(|seq| seq.saturating_add(1))
        .unwrap_or(1)
}

fn publish_event(
    subscribers: &Arc<Mutex<HashMap<EventSubscriberKey, Vec<Sender<AgentEventEnvelope>>>>>,
    buffers: &super::events::EventBufferBus,
    event: &AgentEventEnvelope,
) {
    super::events::publish_event(subscribers, buffers, event);
}

/// run 进行中的 write-behind 周期刷盘。
///
/// `AgentCx` 来自 `pi::sdk`（稳定面）；`flush_autosave(Periodic)` 仍在
/// `pi::session`（doc hidden）——上游给 embedding 官方 hook 前保留此旁路。
async fn periodic_session_flush_loop(
    session_arc: Arc<asupersync::sync::Mutex<pi::session::Session>>,
) {
    let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        interval.tick().await;
        let cx = pi::sdk::AgentCx::for_request();
        let Ok(guard) = asupersync::sync::OwnedMutexGuard::lock(session_arc.clone(), cx.cx()).await
        else {
            continue;
        };
        let mut guard = guard;
        let _ = guard
            .flush_autosave(pi::session::AutosaveFlushTrigger::Periodic)
            .await;
        drop(guard);
    }
}

/// control 安装前的 follow-up 缓冲（FIFO）。上限对齐 pi control 车道（100）。
fn push_pending_follow_up(queue: &mut Vec<String>, message: &str) -> u32 {
    const MAX_PENDING_FOLLOW_UPS: usize = 100;
    if queue.len() >= MAX_PENDING_FOLLOW_UPS {
        queue.remove(0);
    }
    queue.push(message.to_string());
    u32::try_from(queue.len()).unwrap_or(u32::MAX)
}

fn abort_session_turn_control(service: &PiAgentService, session_id: &str) {
    let Some(session) = service
        .sessions
        .lock()
        .ok()
        .and_then(|sessions| sessions.get(session_id).cloned())
    else {
        return;
    };
    abort_live_turn_control(&session);
}

fn abort_live_turn_control(session: &ManagedSession) {
    if let Ok(slot) = session.live_turn_control.lock() {
        if let Some(control) = slot.as_ref() {
            let _ = control.abort();
        }
    }
}

fn clear_live_turn_control(session: &ManagedSession) {
    if let Ok(mut slot) = session.live_turn_control.lock() {
        *slot = None;
    }
    if let Ok(mut queue) = session.pending_follow_ups.lock() {
        queue.clear();
    }
}

fn install_live_turn_control(
    session: &ManagedSession,
    control: pi::session_control::SessionControlHandle,
) {
    let pending = session
        .pending_follow_ups
        .lock()
        .ok()
        .map(|mut queue| std::mem::take(&mut *queue))
        .unwrap_or_default();
    for message in pending {
        if let Err(error) = control.follow_up(&message) {
            eprintln!("[pi-agent] flush buffered follow-up failed: {error}");
        }
    }
    if let Ok(mut slot) = session.live_turn_control.lock() {
        *slot = Some(control);
    }
}

async fn await_controlled_turn<F>(
    session: &ManagedSession,
    turn: pi::session_control::ControlledTurn<F>,
) -> pi::sdk::Result<pi::sdk::AssistantMessage>
where
    F: std::future::Future<Output = pi::sdk::Result<pi::sdk::AssistantMessage>>,
{
    let control = turn.control();
    install_live_turn_control(session, control.clone());
    let result = turn.await;
    if let Ok(mut slot) = session.live_turn_control.lock() {
        *slot = None;
    }
    // 未投递的 follow-up 由宿主回收，避免静默丢进下一轮。
    let unclaimed = control.take_pending();
    if !unclaimed.is_empty() {
        eprintln!(
            "[pi-agent] reclaiming {} unclaimed follow-up(s) after turn",
            unclaimed.len()
        );
    }
    result
}

fn resolve_prompt_images(
    images: &[super::AgentPromptImage],
) -> Result<Vec<pi::sdk::ImageContent>, PiAgentError> {
    use base64::Engine;

    let mut out = Vec::with_capacity(images.len());
    for image in images {
        let mut mime = image.mime_type.trim().to_string();
        let inline = image.data.trim();
        if !inline.is_empty() {
            if mime.is_empty() {
                mime = "image/png".to_string();
            }
            out.push(pi::sdk::ImageContent {
                data: inline.to_string(),
                mime_type: mime,
            });
            continue;
        }
        let path = image.path.trim();
        if path.is_empty() {
            continue;
        }
        let bytes = fs::read(path).map_err(|error| {
            PiAgentError::Sdk(format!("failed to read prompt image {path}: {error}"))
        })?;
        if bytes.is_empty() {
            return Err(PiAgentError::Sdk(format!("prompt image is empty: {path}")));
        }
        if mime.is_empty() {
            mime = mime_from_image_path(path);
        }
        out.push(pi::sdk::ImageContent {
            data: base64::engine::general_purpose::STANDARD.encode(bytes),
            mime_type: mime,
        });
    }
    Ok(out)
}

fn mime_from_image_path(path: &str) -> String {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    }
    .to_string()
}

impl PiAgentService {
    /// 估计当前会话工具 schema 占用（内置 vs MCP），结果缓存在 ManagedSession。
    async fn tool_schema_tokens_for(&self, session: &ManagedSession) -> (u64, u64) {
        if let Ok(guard) = session.tool_schema_tokens.lock() {
            if let Some(cached) = *guard {
                return cached;
            }
        }
        let enabled = session
            .enabled_tools
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        let mcp_runtime = match super::mcp::load_for_repo(&session.repo_path).await {
            Ok(runtime) => Some(runtime),
            Err(_) => None,
        };
        let factory = GiteamToolFactory::new(
            Arc::clone(&session.hub),
            enabled.as_deref(),
            None,
            None,
            None,
            None,
            super::tools::ToolBudgetConfig::for_primary(None),
            mcp_runtime,
        );
        let default_tools: Vec<&str> = super::prompt::ALL_BUILTIN_TOOLS.to_vec();
        let enabled_owned: Option<Vec<&str>> = enabled
            .as_ref()
            .map(|tools| tools.iter().map(String::as_str).collect());
        let enabled_slice: &[&str] = enabled_owned.as_deref().unwrap_or(&default_tools);
        let registry = factory.create_tool_registry(
            enabled_slice,
            &session.repo_path,
            &pi::sdk::Config::default(),
        );
        let blobs = collect_tool_schema_blobs(&registry);
        let tokens = estimate_tool_schema_tokens(&blobs);
        if let Ok(mut guard) = session.tool_schema_tokens.lock() {
            *guard = Some(tokens);
        }
        tokens
    }

    fn finalize_context_breakdown(&self, session: &ManagedSession, message: &mut AgentMessage) {
        let Some(usage) = message.usage.clone() else {
            return;
        };
        let billed = billed_prompt_tokens(&usage);
        let pending = session
            .pending_context_breakdown
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        let Some(pending) = pending else {
            return;
        };
        let breakdown = build_context_breakdown(ContextBreakdownInput {
            repo_path: &session.repo_path,
            enabled_tools: pending.enabled_tools.as_deref(),
            provider: pending.provider.as_deref(),
            model: pending.model.as_deref(),
            session_kind: session.session_kind.as_str(),
            runtime_extra: pending.runtime_extra.as_deref(),
            sandbox_text: pending.sandbox_text.as_deref(),
            digest: pending.digest.as_deref(),
            summary: pending.summary.as_deref(),
            tool_schema_tokens: pending.tool_schema_tokens,
            billed_prompt: billed,
        });
        message.context_breakdown = Some(breakdown);
    }
}

/// 装配带审批门禁的 SessionOptions：GiteamToolFactory 包装写/执行类工具，
/// 并按 enabled_tools 决定是否追加 question/task 等工具。
/// 后台任务日志落在会话目录 background-tasks/ 下；no_session 模式传 None
/// （registry 回落到临时目录），避免向磁盘写会话侧产物。
/// 组装 SDK 会话选项并返回（选项，session_title 回填槽）。工厂在 pi 内核
/// 建会话前构造，此时 id 未生成；调用方拿到 id 后向 slot 回填（工具执行
/// 只发生在 prompt 阶段，远晚于回填）。
fn sdk_options_with_factory(
    mut config: PiSessionConfig,
    hub: &Arc<InteractionHub>,
    subagent_host: Option<Arc<dyn SubagentHost>>,
    mcp_runtime: Option<Arc<super::mcp::McpRuntime>>,
) -> (pi::sdk::SessionOptions, super::tools::SessionIdSlot) {
    let background_log_dir = (!config.no_session).then(|| config.session_dir.clone());
    let browser_controller = config.browser_controller.clone();
    let os_controller = config.os_controller.clone();
    let spill_dir = (!config.no_session).then(|| config.session_dir.join("tool-outputs"));
    let tool_budget = if config.session_kind == "subagent" {
        super::tools::ToolBudgetConfig::for_subagent(spill_dir)
    } else {
        super::tools::ToolBudgetConfig::for_primary(spill_dir)
    };
    let parent_event_sink = config.parent_event_sink.take();
    let factory = GiteamToolFactory::with_parent_sink(
        Arc::clone(hub),
        config.enabled_tools.as_deref(),
        background_log_dir,
        browser_controller,
        os_controller,
        subagent_host,
        tool_budget,
        mcp_runtime,
        parent_event_sink,
    );
    let session_slot = factory.session_slot();
    let mut options = config.into_sdk_options();
    options.tool_factory = Some(Arc::new(factory));
    (options, session_slot)
}

struct ServiceSubagentHost {
    weak: Weak<PiAgentService>,
}

#[async_trait]
impl SubagentHost for ServiceSubagentHost {
    async fn run_subagent(
        &self,
        request: SubagentSpawnRequest,
    ) -> Result<SubagentSpawnResult, String> {
        let service = self
            .weak
            .upgrade()
            .ok_or_else(|| "agent service dropped".to_string())?;
        service
            .run_subagent(request)
            .await
            .map_err(|error| error.to_string())
    }
}

fn assistant_text_summary(message: &AgentMessage) -> String {
    let text = message
        .parts
        .iter()
        .filter_map(|part| match part {
            AgentPart::Text { text } => Some(text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();
    if text.is_empty() {
        "(subagent finished with no text summary)".to_string()
    } else {
        text
    }
}

/// 子 agent stall 监视：工具执行或流式输出都算有进展；纯静默（常见于大上下文 LLM 挂起）不算。
fn marks_subagent_progress(event: &AgentEvent) -> bool {
    matches!(
        event,
        AgentEvent::ToolStarted { .. }
            | AgentEvent::ToolCompleted { .. }
            | AgentEvent::ToolProgress { .. }
            | AgentEvent::ToolCallStarted { .. }
            | AgentEvent::ToolCallDelta { .. }
            | AgentEvent::MessageStarted { .. }
            | AgentEvent::MessageDelta { .. }
            | AgentEvent::MessageCompleted { .. }
            | AgentEvent::ReasoningDelta { .. }
            | AgentEvent::TurnStarted { .. }
            | AgentEvent::TurnCompleted { .. }
            | AgentEvent::Compaction { .. }
            | AgentEvent::Retry { .. }
            | AgentEvent::InteractionRequested { .. }
            | AgentEvent::InteractionResolved { .. }
    )
}

/// Pi 云端默认整请求超时 60s，对慢端点长流式不够；曾抬到 1800s 掩盖了
/// fallback 热忙等挂死（pi_runtime 治本后复评）。300s 足够覆盖实测单请求
/// 时长（带图流式 ~2.5min），真异常时 5 分钟内报错而非静默挂 30 分钟。
/// 需要更宽窗口时用环境变量显式配置。
fn ensure_agent_http_timeout() {
    if std::env::var_os(pi::http::client::REQUEST_TIMEOUT_ENV).is_none() {
        pi::http::client::set_request_timeout_override(300);
    }
}

fn sanitize_run_id_fragment(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "call".to_string()
    } else {
        cleaned.chars().take(48).collect()
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| {
            duration.as_millis().try_into().unwrap_or(u64::MAX)
        })
}

fn next_session_path(session_dir: &PathBuf) -> PathBuf {
    static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);
    let sequence = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
    session_dir.join(format!("session-{}-{sequence}.jsonl", now_ms()))
}

/// 判断一个 content block 是否是“空文本块”（text 去除首尾空白后为空）。
fn is_empty_text_block(block: &pi::sdk::ContentBlock) -> bool {
    matches!(
        block,
        pi::sdk::ContentBlock::Text(text) if text.text.trim().is_empty()
    )
}

/// 发送请求前剔除会话历史里 assistant / toolResult 消息中的“空文本块”。
///
/// # 背景
/// pi 的 anthropic-messages convert（`pi src/providers/anthropic.rs` 的
/// `convert_content_block_to_anthropic`）对 `ContentBlock::Text` **不过滤空串**，
/// 空文本块会被原样序列化成 `{"type":"text","text":""}` 发给 provider。而 pi 在流式
/// 响应里会先种入空 `TextContent` 占位（`pi src/agent.rs` TextStart 处理 + `anthropic.rs`
/// content_block_start），一旦后续 TextDelta 未到达（max_tokens 截断 / 网络断流 / abort），
/// 这个空文本块就会随 assistant 消息落地进历史。下一轮 `build_context` 原样借用，
/// kimi-coding 等严格端点直接返回 `HTTP 400 “text content is empty”`。
///
/// pi 的 openai-completions convert 对空 text 有兜底（`openai.rs` 里 `if text.is_empty()`），
/// 但 anthropic 路径没有；pi 仓库只读，无法在其 convert 层补过滤。
///
/// # 做法
/// 用 pi 公开的 `Agent::messages` / `Agent::replace_messages`（`pi src/agent.rs`）在每次发送前
/// 清洗内存历史。对所有 anthropic-messages provider（kimi-coding / minimax 等）统一生效，
/// 判定恢复失败是否由「会话原模型配置不可用」引起，可安全降级为默认配置重建
/// （pi SDK 校验错误，只读历史不需要原模型）。两类样本：
/// - 模型/供应商不在目录：`Validation error: Model openai-compatible.1/qwen4-35b-a3b not found. ...`
/// - 供应商在但无凭据：`Validation error: No API key found for provider openai-compatible.1. ...`
/// 其余错误（session 文件缺失、schema 不匹配等）不得误判，否则会掩盖真实故障。
fn is_session_restore_degradable_error(text: &str) -> bool {
    text.contains("No API key found")
        || (text.contains("not found") && (text.contains("Model ") || text.contains("Provider ")))
}

/// 不碰 tool_use / tool_result 配对，也不合并连续 user 消息（仅删空文本块，最小侵入）。
/// 快速路径：历史无空块时直接返回，避免无谓 clone + replace。
/// 消息是否含空文本块（仅 assistant / toolResult 的 content 会进入 anthropic 请求体）。
fn message_has_empty_text_block(message: &pi::sdk::Message) -> bool {
    match message {
        pi::sdk::Message::Assistant(assistant) => assistant.content.iter().any(is_empty_text_block),
        pi::sdk::Message::ToolResult(result) => result.content.iter().any(is_empty_text_block),
        _ => false,
    }
}

/// 原地剔除消息列表里 assistant / toolResult 的空文本块，返回是否有改动。
/// 抽成独立纯函数便于单测（`strip_empty_text_blocks` 作用于 `Agent`，构造代价高）。
fn strip_empty_text_blocks_in_place(messages: &mut [pi::sdk::Message]) -> bool {
    let mut changed = false;
    for message in messages.iter_mut() {
        if !message_has_empty_text_block(message) {
            continue;
        }
        changed = true;
        match message {
            pi::sdk::Message::Assistant(arc) => {
                let mut assistant = (**arc).clone();
                assistant
                    .content
                    .retain(|block| !is_empty_text_block(block));
                *message = pi::sdk::Message::Assistant(Arc::new(assistant));
            }
            pi::sdk::Message::ToolResult(arc) => {
                let mut result = (**arc).clone();
                result.content.retain(|block| !is_empty_text_block(block));
                *message = pi::sdk::Message::ToolResult(Arc::new(result));
            }
            _ => {}
        }
    }
    changed
}

/// 发送请求前剔除会话历史里 assistant / toolResult 消息中的“空文本块”。
///
/// # 背景
/// pi 的 anthropic-messages convert（`pi src/providers/anthropic.rs` 的
/// `convert_content_block_to_anthropic`）对 `ContentBlock::Text` **不过滤空串**，
/// 空文本块会被原样序列化成 `{"type":"text","text":""}` 发给 provider。而 pi 在流式
/// 响应里会先种入空 `TextContent` 占位（`pi src/agent.rs` TextStart 处理 + `anthropic.rs`
/// content_block_start），一旦后续 TextDelta 未到达（max_tokens 截断 / 网络断流 / abort），
/// 这个空文本块就会随 assistant 消息落地进历史。下一轮 `build_context` 原样借用，
/// kimi-coding 等严格端点直接返回 `HTTP 400 “text content is empty”`。
///
/// pi 的 openai-completions convert 对空 text 有兜底（`openai.rs` 里 `if text.is_empty()`），
/// 但 anthropic 路径没有；pi 仓库只读，无法在其 convert 层补过滤。
///
/// # 做法
/// 用 pi 公开的 `Agent::messages` / `Agent::replace_messages`（`pi src/agent.rs`）在每次发送前
/// 清洗内存历史。对所有 anthropic-messages provider（kimi-coding / minimax 等）统一生效，
/// 不碰 tool_use / tool_result 配对，也不合并连续 user 消息（仅删空文本块，最小侵入）。
/// 快速路径：历史无空块时直接返回，避免无谓 clone + replace。
fn strip_empty_text_blocks(agent: &mut pi::sdk::Agent) {
    // 快速路径：无空块时直接返回，避免 clone + replace。
    if !agent.messages().iter().any(message_has_empty_text_block) {
        return;
    }
    let mut messages: Vec<pi::sdk::Message> = agent.messages().to_vec();
    strip_empty_text_blocks_in_place(&mut messages);
    agent.replace_messages(messages);
}

/// 产品外层重试退避：attempt 为 1-based，按 base×2^(n-1) 封顶 max。
fn product_retry_delay_ms(base_ms: u64, max_ms: u64, attempt: u32) -> u64 {
    let base = base_ms.max(1);
    let max = max_ms.max(base);
    let shift = attempt.saturating_sub(1).min(16);
    base.saturating_mul(1u64 << shift).min(max)
}

/// 限额/计费类错误判定（对照 Codex `usage_limit_reached` 不重试的取向）。
///
/// pi 的 `is_retryable_error` 把 `429`/`rate limit` 一律判可重试；但限额类
/// （余额不足、配额用尽、免费额度耗尽）重试 10 次毫无意义——充值前不会
/// 自愈。此处在 giteam 重试判定前短路：命中付费语义即终止并把 provider
/// 原文案透出给用户。模式只收明确付费语义（balance/欠费/usage limit/
/// exceeded your quota/额度不足等），纯 "rate limit"（瞬时限流）不在此列
/// ——那类应当继续退避重试。
fn is_quota_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    // "quota exceeded" 文案有歧义：无 retry 提示的是硬限额（OpenRouter 等）；
    // 带 retry/later 字样的是瞬时限流（阿里云 RPM 类），应继续走重试。
    if lower.contains("quota exceeded") || lower.contains("quota_exceeded") {
        return !lower.contains("retry") && !lower.contains("later");
    }
    // 付费语义锚点（中英文常见措辞，含连写形态如阿里云 AccountNoEnoughBalance）。
    const QUOTA_PATTERNS: &[&str] = &[
        "insufficient balance",
        "balance is not enough",
        "no enough balance",
        "accountnoenoughbalance",
        "no resource package",
        "resource package",
        "please recharge",
        "余额不足",
        "账户余额",
        "欠费",
        "usage limit",
        "usage_limit",
        "exceeded your current quota",
        "exceeded your quota",
        "quota has been exhausted",
        "免费额度",
        "额度不足",
        "额度已用",
        "额度耗尽",
        "arrearage",
        "payment required",
        "402 payment",
        "please upgrade your plan",
        "billing hard limit",
        "spend limit reached",
    ];
    QUOTA_PATTERNS.iter().any(|pattern| lower.contains(pattern))
}

/// indemind 等兼容网关在每个 stream chunk 重复下发完整 `tool_calls[].id`，
/// pi `openai.rs` 用 `push_str` 累加后会变成 `call_XXXcall_XXX...`（可达上千字符），
/// 下一轮回放触发 `Invalid 'input[n].call_id': string too long`。
fn is_tool_call_id_overflow_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    let mentions_call_id = lower.contains("call_id") || lower.contains("tool_call_id");
    if !mentions_call_id {
        return false;
    }
    lower.contains("string_above_max_length")
        || lower.contains("string too long")
        || lower.contains("maximum length 64")
        || lower.contains("max length 64")
        || lower.contains("above_max_length")
}

/// provider 拒收图片的常见错误措辞（OpenAI/Anthropic/各兼容网关）。
/// 仅用于乐观直传图片失败后的降级判断——去图用纯文本重试，避免报错中断 agent。
/// 关键词宽松（含 image/multimodal/vision/modality + 不支持/无效等）：误判仅多一次无图重试，
/// 去图后若仍失败则按原错误正常上报，无害。
fn is_image_unsupported_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    let mentions_image = lower.contains("image")
        || lower.contains("multimodal")
        || lower.contains("vision")
        || lower.contains("modality");
    if !mentions_image {
        return false;
    }
    lower.contains("unsupported")
        || lower.contains("not support")
        || lower.contains("does not support")
        || lower.contains("not allowed")
        || lower.contains("invalid")
        || lower.contains("unable")
        || lower.contains("not enabled")
}

fn message_has_oversized_tool_call_id(message: &pi::sdk::Message) -> bool {
    match message {
        pi::sdk::Message::Assistant(assistant) => assistant.content.iter().any(|block| {
            matches!(
                block,
                pi::sdk::ContentBlock::ToolCall(call) if call.id.trim().len() > OPENAI_TOOL_CALL_ID_MAX_LEN
            )
        }),
        pi::sdk::Message::ToolResult(result) => {
            result.tool_call_id.trim().len() > OPENAI_TOOL_CALL_ID_MAX_LEN
        }
        _ => false,
    }
}

/// 原地缩短过长 tool call id，并保持 ToolCall ↔ ToolResult 配对一致。
fn sanitize_oversized_tool_call_ids_in_place(messages: &mut [pi::sdk::Message]) -> bool {
    use std::collections::HashMap;
    let mut remap: HashMap<String, String> = HashMap::new();
    for message in messages.iter() {
        match message {
            pi::sdk::Message::Assistant(assistant) => {
                for block in &assistant.content {
                    if let pi::sdk::ContentBlock::ToolCall(call) = block {
                        if call.id.trim().len() > OPENAI_TOOL_CALL_ID_MAX_LEN {
                            remap
                                .entry(call.id.clone())
                                .or_insert_with(|| shorten_tool_call_id(&call.id));
                        }
                    }
                }
            }
            pi::sdk::Message::ToolResult(result) => {
                if result.tool_call_id.trim().len() > OPENAI_TOOL_CALL_ID_MAX_LEN {
                    remap
                        .entry(result.tool_call_id.clone())
                        .or_insert_with(|| shorten_tool_call_id(&result.tool_call_id));
                }
            }
            _ => {}
        }
    }
    if remap.is_empty() {
        return false;
    }
    for message in messages.iter_mut() {
        match message {
            pi::sdk::Message::Assistant(arc) => {
                let needs = arc.content.iter().any(|block| {
                    matches!(
                        block,
                        pi::sdk::ContentBlock::ToolCall(call) if remap.contains_key(&call.id)
                    )
                });
                if !needs {
                    continue;
                }
                let mut assistant = (**arc).clone();
                for block in &mut assistant.content {
                    if let pi::sdk::ContentBlock::ToolCall(call) = block {
                        if let Some(next) = remap.get(&call.id) {
                            call.id = next.clone();
                        }
                    }
                }
                *message = pi::sdk::Message::Assistant(Arc::new(assistant));
            }
            pi::sdk::Message::ToolResult(arc) => {
                if let Some(next) = remap.get(&arc.tool_call_id) {
                    let mut result = (**arc).clone();
                    result.tool_call_id = next.clone();
                    *message = pi::sdk::Message::ToolResult(Arc::new(result));
                }
            }
            _ => {}
        }
    }
    true
}

fn sanitize_oversized_tool_call_ids(agent: &mut pi::sdk::Agent) {
    if !agent
        .messages()
        .iter()
        .any(message_has_oversized_tool_call_id)
    {
        return;
    }
    let mut messages: Vec<pi::sdk::Message> = agent.messages().to_vec();
    sanitize_oversized_tool_call_ids_in_place(&mut messages);
    agent.replace_messages(messages);
}

/// 从 pi 原生消息列表派生会话标题：首条用户消息的首段文本，
/// 压缩空白后截断。pi 本身不存标题，这是列表展示的唯一来源。
/// 会话标题截断：压缩空白后取前 60 字符。子任务标题种子与 pi 消息派生共用同一上限。
fn clip_session_title_text(raw: &str) -> String {
    const TITLE_MAX_CHARS: usize = 60;
    let collapsed: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    let truncated: String = collapsed.chars().take(TITLE_MAX_CHARS).collect();
    if collapsed.chars().count() > TITLE_MAX_CHARS {
        format!("{truncated}…")
    } else {
        truncated
    }
}

fn derive_session_title(messages: &[pi::sdk::Message]) -> Option<String> {
    const TITLE_MAX_CHARS: usize = 60;
    for message in messages {
        let pi::sdk::Message::User(user) = message else {
            continue;
        };
        let text = match &user.content {
            pi::sdk::UserContent::Text(text) => text.clone(),
            pi::sdk::UserContent::Blocks(blocks) => blocks
                .iter()
                .find_map(|block| match block {
                    pi::sdk::ContentBlock::Text(text) => Some(text.text.clone()),
                    _ => None,
                })
                .unwrap_or_default(),
        };
        let cleaned = super::runtime_context::strip_runtime_context_for_title(&text);
        let collapsed: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.is_empty() {
            continue;
        }
        let truncated: String = collapsed.chars().take(TITLE_MAX_CHARS).collect();
        return Some(if collapsed.chars().count() > TITLE_MAX_CHARS {
            format!("{truncated}…")
        } else {
            truncated
        });
    }
    None
}

/// 从 AgentMessage 快照派生标题（busy 列表兜底，不碰 handle）。
fn derive_agent_session_title(messages: &[AgentMessage]) -> Option<String> {
    const TITLE_MAX_CHARS: usize = 60;
    for message in messages {
        if message.role != AgentRole::User {
            continue;
        }
        let text = message
            .parts
            .iter()
            .find_map(|part| match part {
                AgentPart::Text { text } => Some(text.as_str()),
                _ => None,
            })
            .unwrap_or("");
        let cleaned = super::runtime_context::strip_runtime_context_for_title(text);
        let collapsed: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.is_empty() {
            continue;
        }
        let truncated: String = collapsed.chars().take(TITLE_MAX_CHARS).collect();
        return Some(if collapsed.chars().count() > TITLE_MAX_CHARS {
            format!("{truncated}…")
        } else {
            truncated
        });
    }
    None
}

#[cfg(test)]
mod runtime_prompt_tests {
    use super::PiSessionConfig;
    use crate::pi_agent::runtime_context::{build_runtime_snapshot, strip_runtime_context};

    #[test]
    fn dynamic_sections_are_runtime_snapshot_not_user_prompt() {
        let snapshot = build_runtime_snapshot(
            Some("SANDBOX".to_string()),
            Some("ASSET_DIGEST".to_string()),
            None,
            Some("MODE_POLICY"),
        );
        let sandbox = snapshot.find("SANDBOX").expect("sandbox");
        let digest = snapshot.find("ASSET_DIGEST").expect("asset digest");
        let policy = snapshot.find("MODE_POLICY").expect("mode policy");
        assert!(sandbox < digest);
        assert!(digest < policy);
        assert!(snapshot.ends_with("MODE_POLICY"));
        assert_eq!(
            strip_runtime_context(&format!("USER\n\n{snapshot}")),
            "USER"
        );
    }

    #[test]
    fn runtime_extra_stays_out_of_stable_system_append() {
        let temp = tempfile::tempdir().expect("tempdir");
        let mut config = PiSessionConfig::persistent(temp.path(), temp.path());
        config.append_system_prompt = Some("MODE_POLICY".to_string());

        let options = config.into_sdk_options();
        assert!(!options
            .append_system_prompt
            .unwrap_or_default()
            .contains("MODE_POLICY"));
    }

    #[test]
    fn empty_dynamic_sections_yield_empty_snapshot() {
        assert_eq!(build_runtime_snapshot(None, None, None, None), "");
    }
}

#[cfg(test)]
mod title_tests {
    use super::{derive_agent_session_title, derive_session_title};
    use crate::pi_agent::{AgentMessage, AgentPart, AgentRole};

    #[test]
    fn title_comes_from_first_user_text() {
        let messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text("  帮我\n审查一下   最近的改动 ".to_string()),
            timestamp: 1,
        })];
        assert_eq!(
            derive_session_title(&messages).as_deref(),
            Some("帮我 审查一下 最近的改动")
        );
    }

    #[test]
    fn agent_snapshot_title_matches_pi_title() {
        let messages = vec![AgentMessage {
            id: "u1".to_string(),
            role: AgentRole::User,
            created_at_ms: 1,
            parts: vec![AgentPart::Text {
                text: "  帮我\n审查一下   最近的改动 ".to_string(),
            }],
            usage: None,
            session_usage: None,
            context_breakdown: None,
        }];
        assert_eq!(
            derive_agent_session_title(&messages).as_deref(),
            Some("帮我 审查一下 最近的改动")
        );
    }

    #[test]
    fn title_skips_non_user_and_empty_messages() {
        let messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text("   ".to_string()),
            timestamp: 1,
        })];
        assert_eq!(derive_session_title(&messages), None);
        assert_eq!(derive_session_title(&[]), None);
    }

    /// 回归（2026-11-24）：附件注入 hint 与用户输入拼在同一条 user text 里，
    /// 标题派生必须剥掉 hint 行，只保留真实输入。
    #[test]
    fn title_strips_file_attachment_hints() {
        let raw = concat!(
            "能不能看到文件\n",
            "The user attached a file named \"02-总体设计方案.docx\" (application/vnd.openxmlformats-officedocument.wordprocessingml.document).\n",
            "Embedded attachment contents follow:\n",
            "<attachment_content filename=\"02-总体设计方案.docx\">\nDOC BODY\n</attachment_content>"
        );
        let messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text(raw.to_string()),
            timestamp: 1,
        })];
        assert_eq!(
            derive_session_title(&messages).as_deref(),
            Some("能不能看到文件")
        );

        let agent_messages = vec![AgentMessage {
            id: "u1".to_string(),
            role: AgentRole::User,
            created_at_ms: 1,
            parts: vec![AgentPart::Text {
                text: "能不能看到文件\nThe user attached a local file named \"a.docx\".\nLocal path: /tmp/a.docx\nUse the appropriate Pi tool to inspect it when needed.".to_string(),
            }],
            usage: None,
            session_usage: None,
            context_breakdown: None,
        }];
        assert_eq!(
            derive_agent_session_title(&agent_messages).as_deref(),
            Some("能不能看到文件")
        );
    }

    /// 回归（2026-11-25）：仅附件、无正文输入时，标题回退附件文件名。
    /// 否则 catalog title 落空，重启后列表退化成 `Session <id前缀>`。
    #[test]
    fn title_falls_back_to_attachment_filename_for_attachment_only_prompt() {
        let raw = concat!(
            "The user attached a file named \"spec.pdf\" (application/pdf).\n",
            "Embedded attachment contents follow:\n",
            "<attachment_content filename=\"spec.pdf\">\nPDF BODY\n</attachment_content>"
        );
        let messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text(raw.to_string()),
            timestamp: 1,
        })];
        assert_eq!(derive_session_title(&messages).as_deref(), Some("spec.pdf"));

        let agent_messages = vec![AgentMessage {
            id: "u1".to_string(),
            role: AgentRole::User,
            created_at_ms: 1,
            parts: vec![AgentPart::Text {
                text: raw.to_string(),
            }],
            usage: None,
            session_usage: None,
            context_breakdown: None,
        }];
        assert_eq!(
            derive_agent_session_title(&agent_messages).as_deref(),
            Some("spec.pdf")
        );
    }

    /// 回归（2026-11-30 根修）：图片能力通知改走 runtime.notice 结构化事件，
    /// 不再拼进 user prompt。历史里残留的旧版注入文案（0.3.5 之前产生的会话）
    /// 仍需被标题派生剥掉，防止旧会话列表继续泄露；新写入的历史保证干净。
    #[test]
    fn title_strips_legacy_image_fallback_notices() {
        let notice = "（系统提示：用户本次还发送了 1 张图片，但当前模型不支持图像输入，你无法看到这些图片的内容。请在回复中如实告知用户你看不到图片，并建议切换到支持视觉的模型后重试；不要假装看到了图片，也不要忽略这条提示去自行猜测图片内容或做其它事情。）";
        let raw = format!("这是什么\n\n{notice}");
        let messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text(raw.clone()),
            timestamp: 1,
        })];
        assert_eq!(derive_session_title(&messages).as_deref(), Some("这是什么"));

        let agent_messages = vec![AgentMessage {
            id: "u1".to_string(),
            role: AgentRole::User,
            created_at_ms: 1,
            parts: vec![AgentPart::Text { text: raw }],
            usage: None,
            session_usage: None,
            context_breakdown: None,
        }];
        assert_eq!(
            derive_agent_session_title(&agent_messages).as_deref(),
            Some("这是什么")
        );

        // 纯通知消息（无正文）：没有可作标题的用户输入 → None（UI 兜底）。
        let notice_only = "（系统提示：当前端点不支持图像输入，本次附图已被移除；请基于上述文字内容正常回复，并简要告知用户图片未能处理，建议切换到支持视觉的模型。）";
        let notice_messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text(notice_only.to_string()),
            timestamp: 1,
        })];
        assert_eq!(derive_session_title(&notice_messages), None);

        // 新写入路径：user 正文就是用户原文，标题直接取原文，无通知段可剥。
        let clean = "这是什么";
        let clean_messages = vec![pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text(clean.to_string()),
            timestamp: 1,
        })];
        assert_eq!(
            derive_session_title(&clean_messages).as_deref(),
            Some("这是什么")
        );
    }
}

fn global_catalog_path() -> Option<PathBuf> {
    super::default_data_dir().map(|root| root.join("pi-sessions").join("catalog.json"))
}

fn load_catalog_records(path: Option<&PathBuf>) -> HashMap<String, PersistedSessionRecord> {
    let Some(path) = path else {
        return HashMap::new();
    };
    let Ok(bytes) = fs::read(path) else {
        return HashMap::new();
    };
    let Ok(records) = serde_json::from_slice::<Vec<PersistedSessionRecord>>(&bytes) else {
        return HashMap::new();
    };
    records
        .into_iter()
        .filter(|record| !record.session_id.trim().is_empty())
        .map(|record| (record.session_id.clone(), record))
        .collect()
}

/// 把 catalog 中仍指向 `<repo>/.giteam/pi-sessions` 的记录迁到
/// `~/.giteam/pi-sessions/repos/<key>/`（幂等）。返回是否改写了任何记录。
fn migrate_repo_session_paths(records: &mut HashMap<String, PersistedSessionRecord>) -> bool {
    let mut dirty = false;
    for record in records.values_mut() {
        if record.no_session {
            continue;
        }
        let Some(new_dir) = super::pi_sessions_dir_for_repo(&record.repo_path) else {
            continue;
        };
        let remapped_dir = super::remap_legacy_session_path(&record.repo_path, &record.session_dir);
        let remapped_path =
            super::remap_legacy_session_path(&record.repo_path, &record.session_path);
        if remapped_dir.is_none() && remapped_path.is_none() {
            continue;
        }
        if fs::create_dir_all(&new_dir).is_err() {
            continue;
        }
        super::secrets::write_repo_sessions_meta(&new_dir, &record.repo_path);

        let target_path = remapped_path.unwrap_or_else(|| {
            let name = record
                .session_path
                .file_name()
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("session.jsonl"));
            new_dir.join(name)
        });
        if record.session_path != target_path {
            let _ = super::migrate_session_file_bundle(&record.session_path, &target_path);
            record.session_path = target_path;
            dirty = true;
        }
        if record.session_dir != new_dir {
            record.session_dir = new_dir;
            dirty = true;
        }
    }
    dirty
}

/// 主会话侧栏是否应隐藏该 session。内存元数据优先，catalog 作兜底。
fn session_hidden_from_primary_list(
    memory_kind: &str,
    memory_parent: Option<&str>,
    session_id: &str,
    catalog_kind: &str,
    catalog_parent: Option<&str>,
) -> bool {
    let kind = if !memory_kind.trim().is_empty() {
        memory_kind
    } else {
        catalog_kind
    };
    if kind.eq_ignore_ascii_case("subagent") || kind.eq_ignore_ascii_case("system") {
        // 子 agent（有父委派）与系统巡检（机器产出，档案在 ~/.giteam/system-inspect/
        // 的 jsonl 里）都不进主列表；系统组只展示认识一下 / 手动新建的系统会话。
        return true;
    }
    if memory_parent
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
    {
        return true;
    }
    if catalog_parent
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
    {
        return true;
    }
    false
}

fn remove_session_files(path: &PathBuf) {
    let _ = fs::remove_file(path);
    let _ = fs::remove_file(path.with_extension("jsonl.bak"));
    let _ = fs::remove_file(path.with_extension("jsonl-wal"));
    let _ = fs::remove_file(path.with_extension("jsonl-shm"));
}

#[cfg(test)]
mod tests {
    use super::is_session_restore_degradable_error;

    #[test]
    fn model_unavailable_error_matches_sdk_validation_text() {
        // 真实样本：模型条目被删后恢复会话的 pi 校验错误。
        assert!(is_session_restore_degradable_error(
            "Validation error: Model openai-compatible.1/qwen4-35b-a3b not found. Run pi --list-models and check the provider's registered model IDs."
        ));
        assert!(is_session_restore_degradable_error(
            "Validation error: Provider openai-compatible.1 not found."
        ));
        // 真实样本：模型在目录但凭据已被清掉（重置后 legacy 恢复不含该 provider key）。
        assert!(is_session_restore_degradable_error(
            "Validation error: No API key found for provider openai-compatible.1. Set env var or use --api-key."
        ));
        // 其余 not found 错误不得误判降级。
        assert!(!is_session_restore_degradable_error("agent session not found: abc"));
        assert!(!is_session_restore_degradable_error("Session history file not found"));
        assert!(!is_session_restore_degradable_error(
            "unsupported persisted session schema: 2"
        ));
    }
    use std::time::Duration;

    use super::*;
    use crate::pi_agent::{AgentEvent, AGENT_EVENT_SCHEMA_VERSION};

    #[test]
    fn steer_idle_when_session_exists_but_no_active_run() {
        // 无活跃 run：调用方应改走普通 prompt，不能假排队。
        let root = std::env::temp_dir().join(format!(
            "giteam-pi-steer-idle-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let repo = root.join("repo");
        let session_dir = root.join("sessions");
        fs::create_dir_all(&repo).expect("create repo dir");

        let service = PiAgentService::new();
        let mut config = PiSessionConfig::persistent(&repo, &session_dir);
        config.provider = Some("openai".to_string());
        config.model = Some("gpt-4o".to_string());
        config.api_key = Some("dummy-key".to_string());
        let summary =
            futures::executor::block_on(service.create_session(config)).expect("create session");

        assert!(
            matches!(
                service.steer(&summary.session_id, "mid-turn note"),
                Ok(SteerOutcome::Idle)
            ),
            "no active run must return Idle"
        );
        assert!(
            matches!(
                service.steer(&summary.session_id, "   "),
                Err(PiAgentError::Sdk(_))
            ),
            "empty steer must fail closed"
        );
        assert!(
            matches!(
                service.steer("missing-session", "x"),
                Err(PiAgentError::SessionNotFound(_))
            ),
            "unknown session must 404-equivalent"
        );

        service.shutdown();
        let _ = fs::remove_dir_all(&root);
    }

    /// 回归：自定义/目录外模型在 pi 内核初始 `model_accepts_images=false`
    /// （models.json 缺 input 字段），giteam 的 `session_supports_images`
    /// 乐观判定为 true。prompt 前必须把该判定同步进内核，否则 pi 会把
    /// image block 替换成“模型不支持图片”占位符，模型回复“看不到图片”
    /// （GLM 视觉模型经 indemind 中转的实测故障）。直接断言内核 flag 被
    /// giteam 判定覆盖，不依赖网络。
    #[test]
    fn sync_model_image_support_overrides_core_default() {
        struct NoopProvider;
        #[async_trait::async_trait]
        impl pi::sdk::Provider for NoopProvider {
            fn name(&self) -> &str {
                "noop"
            }
            fn api(&self) -> &str {
                "noop"
            }
            fn model_id(&self) -> &str {
                "noop-model"
            }
            async fn stream(
                &self,
                _context: &pi::sdk::ProviderContext<'_>,
                _options: &pi::sdk::StreamOptions,
            ) -> pi::sdk::Result<
                std::pin::Pin<
                    Box<dyn futures::Stream<Item = pi::sdk::Result<pi::sdk::StreamEvent>> + Send>,
                >,
            > {
                Err(pi::sdk::Error::provider("noop", "stream unused"))
            }
        }
        let mut agent = pi::sdk::Agent::new(
            std::sync::Arc::new(NoopProvider),
            pi::sdk::ToolRegistry::new(&[], std::path::Path::new("/tmp"), None),
            pi::sdk::AgentConfig {
                system_prompt: None,
                max_tool_iterations: 10,
                stream_options: pi::sdk::StreamOptions::default(),
                block_images: false,
                // pi 对目录未收录模型的缺省：input 缺 Image → false。
                model_accepts_images: false,
                fail_closed_hooks: false,
                tool_approval: None,
                keyword_settings: None,
                max_time: None,
                cost_budget: None,
                turn_recovery: pi::turn_recovery::TurnRecoveryMode::default(),
                approval_state: None,
                bash_settings: None,
                secrets: None,
            },
        );
        assert!(
            !agent.model_accepts_images(),
            "前置条件：pi 内核对未知模型初始为不支持图片"
        );

        // giteam 乐观判定 true（自定义视觉模型）→ 必须覆盖内核缺省。
        sync_model_image_support(&mut agent, true);
        assert!(
            agent.model_accepts_images(),
            "giteam 乐观判定必须同步进内核，否则图片块会被占位符替换"
        );

        // 端点真不支持（目录判定 false）→ 保持关闭，走降级重试。
        sync_model_image_support(&mut agent, false);
        assert!(!agent.model_accepts_images());
    }

    #[test]
    fn follow_up_buffer_is_fifo_with_cap_dropping_oldest() {
        // control 安装前缓冲：FIFO + 上限 100 淘汰最旧。
        let mut queue = Vec::new();
        assert_eq!(push_pending_follow_up(&mut queue, "first"), 1);
        assert_eq!(push_pending_follow_up(&mut queue, "second"), 2);
        assert_eq!(queue, vec!["first".to_string(), "second".to_string()]);

        for index in 0..110 {
            push_pending_follow_up(&mut queue, &format!("m{index}"));
        }
        assert_eq!(queue.len(), 100, "cap should drop oldest");
        assert_eq!(queue.first().map(String::as_str), Some("m10"));
        assert_eq!(queue.last().map(String::as_str), Some("m109"));
    }

    #[test]
    fn quota_errors_are_recognized_across_providers() {
        // 限额/计费语义（中英文、连写形态）都不该进入重试循环。
        for message in [
            "402 Insufficient Balance",
            "429: exceeded your current quota, please upgrade",
            "Error: 账户余额不足，请充值",
            "AccountNoEnoughBalance",
            "usage limit reached (resets at 2026-08-18)",
            "您的人工智能免费额度已用完",
            "Rate limit 429 quota exceeded for requests",
            // z.ai code 1113：HTTP 429 但正文是余额/资源包，绝不能当瞬时限流重试。
            "OpenAI API error (HTTP 429): {\"error\":{\"code\":\"1113\",\"message\":\"Insufficient balance or no resource package. Please recharge.\"}}",
        ] {
            assert!(
                is_quota_error(message),
                "should classify as quota: {message}"
            );
        }
        // 瞬时限流与常规错误不属于限额——应继续走重试判定。
        for message in [
            "429 too many requests, retry after 30s",
            "503 service overloaded",
            "connection reset by peer",
            "context window exceeded",
        ] {
            assert!(!is_quota_error(message), "not quota: {message}");
        }
    }

    #[test]
    fn product_retry_delay_doubles_then_caps() {
        assert_eq!(product_retry_delay_ms(1_000, 30_000, 1), 1_000);
        assert_eq!(product_retry_delay_ms(1_000, 30_000, 2), 2_000);
        assert_eq!(product_retry_delay_ms(1_000, 30_000, 3), 4_000);
        assert_eq!(product_retry_delay_ms(1_000, 5_000, 10), 5_000);
    }

    #[test]
    fn event_bus_delivers_only_matching_session_and_run() {
        let service = PiAgentService::new();
        let receiver = service.subscribe_events("session-1", "run-1");
        let event = AgentEventEnvelope {
            schema_version: AGENT_EVENT_SCHEMA_VERSION,
            event_id: "event-1".to_string(),
            sequence: 1,
            repo_path: "/tmp/repo".to_string(),
            session_id: "session-1".to_string(),
            run_id: Some("run-1".to_string()),
            timestamp_ms: 1,
            from_child_session: false,
            event: AgentEvent::RuntimeWarning {
                message: "test".to_string(),
            },
        };

        publish_event(&service.subscribers, &service.event_buffers, &event);

        assert_eq!(
            receiver
                .recv_timeout(Duration::from_millis(50))
                .expect("matching subscriber should receive event"),
            event
        );
    }

    #[test]
    fn event_buffer_replays_events_after_seq() {
        let service = PiAgentService::new();
        let make = |sequence: u64| AgentEventEnvelope {
            schema_version: AGENT_EVENT_SCHEMA_VERSION,
            event_id: format!("event-{sequence}"),
            sequence,
            repo_path: "/tmp/repo".to_string(),
            session_id: "session-1".to_string(),
            run_id: Some("run-1".to_string()),
            timestamp_ms: sequence,
            from_child_session: false,
            event: AgentEvent::RuntimeWarning {
                message: format!("w{sequence}"),
            },
        };
        publish_event(&service.subscribers, &service.event_buffers, &make(1));
        publish_event(&service.subscribers, &service.event_buffers, &make(2));
        publish_event(&service.subscribers, &service.event_buffers, &make(3));

        let (replay, _live) = service.subscribe_events_after("session-1", "run-1", 1);
        assert_eq!(
            replay.iter().map(|e| e.sequence).collect::<Vec<_>>(),
            vec![2, 3]
        );
    }

    #[test]
    fn shutdown_is_idempotent_and_clears_service_state() {
        let service = PiAgentService::new();
        let _receiver = service.subscribe_events("session-1", "run-1");

        service.shutdown();
        service.shutdown();

        assert_eq!(service.session_count(), 0);
        assert_eq!(service.active_run_count(), 0);
        assert!(!service.abort("run-1"));
    }

    #[test]
    fn persisted_catalog_round_trips_without_secrets() {
        let path = std::env::temp_dir().join(format!(
            "giteam-pi-catalog-test-{}-{}.json",
            std::process::id(),
            now_ms()
        ));
        let record = PersistedSessionRecord {
            schema_version: 1,
            session_id: "session-1".to_string(),
            repo_path: PathBuf::from("/tmp/repo"),
            session_dir: PathBuf::from("/tmp/repo/.giteam/pi-sessions"),
            session_path: PathBuf::from("/tmp/repo/.giteam/pi-sessions/session-1.jsonl"),
            provider: "openai".to_string(),
            model: "gpt-5".to_string(),
            no_session: false,
            updated_at_ms: now_ms(),
            title: None,
            enabled_tools: None,
            append_system_prompt: None,
            thinking: None,
            max_tool_iterations: None,
            permission_preset: Some("auto_review".to_string()),
            session_kind: "primary".to_string(),
            parent_session_id: None,
            parent_tool_call_id: None,
        };
        fs::write(
            &path,
            serde_json::to_vec(&vec![record]).expect("serialize catalog"),
        )
        .expect("write catalog");

        let loaded = load_catalog_records(Some(&path));
        let loaded = loaded.get("session-1").expect("catalog record should load");
        assert_eq!(loaded.repo_path, PathBuf::from("/tmp/repo"));
        assert!(!serde_json::to_string(loaded)
            .expect("serialize loaded record")
            .contains("api_key"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn session_summary_uses_stable_camel_case_contract() {
        let summary = PiSessionSummary {
            session_id: "session-1".to_string(),
            repo_path: PathBuf::from("/tmp/repo"),
            provider: "openai".to_string(),
            model: "gpt-5".to_string(),
            message_count: Some(2),
            updated_at_ms: 1_700_000_000_000,
            title: Some("审查改动".to_string()),
            session_kind: "primary".to_string(),
            parent_session_id: None,
            parent_tool_call_id: None,
        };
        let value = serde_json::to_value(summary).expect("serialize summary");
        assert_eq!(value["sessionId"], "session-1");
        assert_eq!(value["repoPath"], "/tmp/repo");
        assert_eq!(value["messageCount"], 2);
        assert_eq!(value["updatedAtMs"], 1_700_000_000_000_u64);
        assert_eq!(value["title"], "审查改动");
        assert_eq!(value["sessionKind"], "primary");
        assert!(value.get("session_id").is_none());
    }

    /// 回归：pi 的 Session::open 要求 session_path 已存在，新会话必须先写入
    /// header 行，否则 create_session 报 SessionNotFound（桌面端"发不出消息"的根因）。
    #[test]
    fn with_secret_fallback_never_fills_api_key_from_vault() {
        // 回归契约：无论 vault 是否有 key，都不得把其写入 SessionOptions.api_key，
        // 否则会变成 Pi session 级 api_key_override，跨 provider 切模型 401。
        let service = PiAgentService::new();
        let mut config = PiSessionConfig::persistent("/tmp/repo", "/tmp/sessions");
        config.provider = Some("deepseek".to_string());
        config.model = Some("deepseek-chat".to_string());
        let resolved = service
            .with_secret_fallback(config)
            .expect("fallback should succeed");
        assert!(resolved.api_key.is_none());

        let mut with_explicit = PiSessionConfig::persistent("/tmp/repo", "/tmp/sessions");
        with_explicit.api_key = Some("explicit-override".to_string());
        let kept = service
            .with_secret_fallback(with_explicit)
            .expect("fallback should succeed");
        assert_eq!(kept.api_key.as_deref(), Some("explicit-override"));
    }

    #[test]
    fn create_session_pre_creates_header_for_new_persistent_session() {
        let root = std::env::temp_dir().join(format!(
            "giteam-pi-create-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let repo = root.join("repo");
        let session_dir = root.join("sessions");
        fs::create_dir_all(&repo).expect("create repo dir");

        let service = PiAgentService::new();
        let mut config = PiSessionConfig::persistent(&repo, &session_dir);
        config.provider = Some("openai".to_string());
        config.model = Some("gpt-4o".to_string());
        config.api_key = Some("dummy-key".to_string());

        let summary =
            futures::executor::block_on(service.create_session(config)).expect("create session");
        assert!(!summary.session_id.is_empty());

        let files: Vec<_> = fs::read_dir(&session_dir)
            .expect("session dir should exist")
            .filter_map(std::result::Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("jsonl"))
            .collect();
        assert_eq!(files.len(), 1, "exactly one session file should be created");
        let content = fs::read_to_string(&files[0]).expect("read session file");
        let header: serde_json::Value =
            serde_json::from_str(content.lines().next().expect("header line"))
                .expect("parse header");
        assert_eq!(header["type"], "session");
        assert_eq!(header["cwd"], repo.display().to_string());

        service.shutdown();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn strip_empty_text_blocks_in_place_removes_blank_text_keeps_rest() {
        // assistant：非空 text + 空 text + 纯空白 text + thinking(无签名)
        // → 仅删两个空/空白 text，保留 hello 与 thinking（thinking 由 pi convert 自行过滤，这里不动）
        let assistant = pi::sdk::Message::Assistant(Arc::new(pi::sdk::AssistantMessage {
            content: vec![
                pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("hello")),
                pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("")),
                pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("   ")),
                pi::sdk::ContentBlock::Thinking(pi::sdk::ThinkingContent {
                    thinking: "thought".to_string(),
                    thinking_signature: None,
                }),
            ],
            ..pi::sdk::AssistantMessage::default()
        }));
        // toolResult：非空 text + 空 text → 删空 text
        let tool_result = pi::sdk::Message::ToolResult(Arc::new(pi::sdk::ToolResultMessage {
            tool_call_id: "c1".to_string(),
            tool_name: "bash".to_string(),
            content: vec![
                pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("output")),
                pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("")),
            ],
            details: None,
            is_error: false,
            timestamp: 0,
        }));
        // user：纯文本，不应被触碰
        let user = pi::sdk::Message::User(pi::sdk::UserMessage {
            content: pi::sdk::UserContent::Text("hi".to_string()),
            timestamp: 0,
        });

        let mut messages = vec![assistant, tool_result, user];
        let changed = strip_empty_text_blocks_in_place(&mut messages);
        assert!(changed, "历史含空文本块时应报告有改动");

        let pi::sdk::Message::Assistant(assistant) = &messages[0] else {
            panic!("第一条仍是 assistant");
        };
        assert_eq!(
            assistant.content.len(),
            2,
            "删掉两个空/空白 text，保留 hello + thinking"
        );
        match &assistant.content[0] {
            pi::sdk::ContentBlock::Text(t) => assert_eq!(t.text, "hello"),
            _ => panic!("第一个块应为非空 text"),
        }
        assert!(
            matches!(&assistant.content[1], pi::sdk::ContentBlock::Thinking(_)),
            "第二个块应为 thinking"
        );

        let pi::sdk::Message::ToolResult(result) = &messages[1] else {
            panic!("第二条仍是 toolResult");
        };
        assert_eq!(result.content.len(), 1, "删掉空 text，保留 output");
        match &result.content[0] {
            pi::sdk::ContentBlock::Text(t) => assert_eq!(t.text, "output"),
            _ => panic!("toolResult 剩余块应为非空 text"),
        }

        assert!(
            matches!(&messages[2], pi::sdk::Message::User(_)),
            "user 消息不被触碰"
        );
    }

    #[test]
    fn strip_empty_text_blocks_in_place_noop_when_clean() {
        let assistant = pi::sdk::Message::Assistant(Arc::new(pi::sdk::AssistantMessage {
            content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("ok"))],
            ..pi::sdk::AssistantMessage::default()
        }));
        let mut messages = vec![assistant];
        let changed = strip_empty_text_blocks_in_place(&mut messages);
        assert!(!changed, "无空文本块时不应改动");
        assert_eq!(messages.len(), 1);
    }

    #[test]
    fn sanitize_oversized_tool_call_ids_keeps_pairing_under_64() {
        let long_id = "x".repeat(2204);
        let assistant = pi::sdk::Message::Assistant(Arc::new(pi::sdk::AssistantMessage {
            content: vec![pi::sdk::ContentBlock::ToolCall(pi::sdk::ToolCall {
                id: long_id.clone(),
                name: "bash".to_string(),
                arguments: serde_json::json!({"command": "ls"}),
                thought_signature: None,
            })],
            ..pi::sdk::AssistantMessage::default()
        }));
        let tool_result = pi::sdk::Message::ToolResult(Arc::new(pi::sdk::ToolResultMessage {
            tool_call_id: long_id,
            tool_name: "bash".to_string(),
            content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new("ok"))],
            details: None,
            is_error: false,
            timestamp: 0,
        }));
        let mut messages = vec![assistant, tool_result];
        assert!(sanitize_oversized_tool_call_ids_in_place(&mut messages));

        let pi::sdk::Message::Assistant(assistant) = &messages[0] else {
            panic!("expected assistant");
        };
        let pi::sdk::ContentBlock::ToolCall(call) = &assistant.content[0] else {
            panic!("expected tool call");
        };
        let pi::sdk::Message::ToolResult(result) = &messages[1] else {
            panic!("expected tool result");
        };
        assert!(call.id.len() <= OPENAI_TOOL_CALL_ID_MAX_LEN);
        assert_eq!(call.id, result.tool_call_id);
        assert_eq!(shorten_tool_call_id("short"), "short");
    }

    #[test]
    fn shorten_tool_call_id_collapses_repeated_stream_concatenation() {
        let unit = "call_uXpDRd1ZyOtU0XHAxi17HP0r";
        assert_eq!(unit.len(), 29);
        let long_id = unit.repeat(36);
        assert_eq!(long_id.len(), 1044);
        assert_eq!(shorten_tool_call_id(&long_id), unit);
        assert!(is_tool_call_id_overflow_error(
            r#"Invalid 'input[2].call_id': string too long. Expected a string with maximum length 64, but got a string with length 1044 instead.","code":"string_above_max_length""#
        ));
        assert!(!is_tool_call_id_overflow_error("HTTP 400 invalid api key"));
    }

    #[test]
    fn session_hidden_from_primary_list_prefers_memory_subagent_kind() {
        assert!(session_hidden_from_primary_list(
            "subagent", None, "child-1", "primary", None,
        ));
        assert!(session_hidden_from_primary_list(
            "primary",
            Some("parent-1"),
            "child-2",
            "primary",
            None,
        ));
        assert!(!session_hidden_from_primary_list(
            "primary", None, "main-1", "primary", None,
        ));
        // 系统巡检（kind="system"，根会话）：与子 agent 一同隐藏——巡检产出经
        // 首页消息流呈现，档案在 ~/.giteam/system-inspect/ 的 jsonl，不占列表。
        assert!(session_hidden_from_primary_list(
            "system", None, "inspect-1", "primary", None,
        ));
        // catalog 尚未写入时，仅靠内存 kind 也能挡住
        assert!(session_hidden_from_primary_list(
            "subagent",
            Some("parent"),
            "child-3",
            "primary",
            None,
        ));
    }
}
