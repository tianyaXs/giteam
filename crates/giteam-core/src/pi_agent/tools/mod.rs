//! Giteam 工具装配：在 pi 内置工具集上叠加审批门禁、后台 shell 与 Question 工具。
//!
//! bash 由 Giteam 版替换（`background::GiteamBashTool`）：前台自实现（std::process
//! 新增 `run_in_background` 一等公民后台（配套 bash_output / kill_shell），
//! 并带长驻命令前台护栏，避免再起服务挂死会话。

mod approval;
mod asset_graph_tools;
mod background;
mod browser_use;
mod command_safety;
mod computer_use;
mod edit_guard;
mod mcp;
mod memory_write;
pub mod office;
mod plugin_skills;
mod question;
mod save_to_library;
mod session_title;
pub use save_to_library::SaveToLibraryTool;
mod shell_resolver;
mod system_check;
mod task;
mod todo;
mod tool_budget;
mod web;
mod workspace_guard;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use pi::sdk::{default_tool_registry, Config, Tool, ToolFactory, ToolRegistry};
use pi::tools::ToolEffects;
use serde_json::Value;

/// pi 0.8 `into_tools` 交出 `Arc<dyn Tool>`；我们的审批/沙箱包装仍吃 `Box`。
struct ArcTool(Arc<dyn Tool>);

#[async_trait]
impl Tool for ArcTool {
    fn name(&self) -> &str {
        self.0.name()
    }

    fn label(&self) -> &str {
        self.0.label()
    }

    fn description(&self) -> &str {
        self.0.description()
    }

    fn parameters(&self) -> Value {
        self.0.parameters()
    }

    fn effects(&self) -> ToolEffects {
        self.0.effects()
    }

    fn effects_for_input(&self, input: &Value) -> ToolEffects {
        self.0.effects_for_input(input)
    }

    async fn execute(
        &self,
        tool_call_id: &str,
        input: Value,
        on_update: Option<Box<dyn Fn(pi::sdk::ToolUpdate) + Send + Sync>>,
    ) -> pi::sdk::Result<pi::sdk::ToolOutput> {
        self.0.execute(tool_call_id, input, on_update).await
    }
}

use super::browser_controller::SharedBrowserController;
use super::events::AgentEvent;
use super::interactions::{InteractionHub, InteractionRisk};
use super::os_controller::SharedOsController;
use super::subagents::SubagentHost;

pub use approval::ApprovalTool;
pub use asset_graph_tools::{
    AssetContextTool, AssetPrecedentsTool, AssetSearchTool, AssetTraceTool,
};
pub use background::{BackgroundTaskRegistry, BashOutputTool, GiteamBashTool, KillShellTool};
pub use browser_use::BrowserUseTool;
pub use computer_use::ComputerUseTool;
pub use edit_guard::{EditGuardTool, ReadRecorderTool};
pub use mcp::McpTool;
pub use memory_write::MemoryWriteTool;
pub use plugin_skills::PluginSkillsTool;
pub use session_title::SessionTitleTool;
pub(crate) use session_title::SessionIdSlot;
pub use office::{
    EditDocxTool, EditPptxTool, EditXlsxTool, ReadDocxTool, ReadPptxTool, ReadXlsxTool,
    WriteDocxTool, WritePptxTool, WriteXlsxTool,
};
pub use question::QuestionTool;
pub use system_check::SystemCheckTool;
pub use task::TaskTool;
pub use todo::TodoTool;
pub use tool_budget::{ToolBudgetConfig, ToolBudgetTool};
pub use web::{WebFetchTool, WebSearchTool};
pub use workspace_guard::WorkspacePathGuardTool;

/// 收集 registry 内工具的 schema 文本，供上下文分类占用估计。
#[must_use]
pub fn collect_tool_schema_blobs(registry: &ToolRegistry) -> Vec<(String, String, String)> {
    registry
        .tools()
        .iter()
        .map(|tool| {
            (
                tool.name().to_string(),
                tool.description().to_string(),
                tool.parameters().to_string(),
            )
        })
        .collect()
}

/// 基于 pi `default_tool_registry` 装配，写/执行类工具包装 ApprovalTool；
/// question/todowrite/task 与后台三件套（bash/bash_output/kill_shell）不是 pi 内置工具，按启用情况追加。
pub struct GiteamToolFactory {
    hub: Arc<InteractionHub>,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "question" 时为 true。
    question_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "todowrite" 时为 true。
    todo_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "web_fetch" 时为 true。
    web_fetch_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "web_search" 时为 true。
    web_search_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "browser_use" 时为 true。
    browser_use_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "computer_use" 时为 true。
    computer_use_enabled: bool,
    /// enabled_tools 未显式指定（默认全量）或显式包含 "task" 时为 true；
    /// 实际注册还需要 `subagent_host`（子 agent 默认不注入 host，故不注册 task）。
    task_enabled: bool,
    /// 内置浏览器控制器；desktop 注入实现，CLI/control 为 None。
    browser_controller: SharedBrowserController,
    /// OS 控制器（computer_use 执行层）；desktop 注入实现，CLI/control 为 None。
    os_controller: SharedOsController,
    /// 后台任务日志目录（会话目录下）；no_session 模式为 None（落临时目录）。
    session_dir: Option<PathBuf>,
    /// 子 agent 宿主；主会话注入，plan 子会话为 None（禁止再委派）。
    subagent_host: Option<Arc<dyn SubagentHost>>,
    /// 工具结果预算（截断/落盘）；子 agent 用紧预算。
    tool_budget: Arc<ToolBudgetConfig>,
    /// 资产图谱工具（asset_context 等）：enabled_tools 未显式指定（默认全量）
    /// 或显式包含 "asset_context" 时为 true。子 agent 同样可用（只读）。
    asset_graph_enabled: bool,
    /// Office 文档工具（read_xlsx / write_xlsx）：默认全量或显式包含同名项。
    /// 子 agent 白名单默认不含；显式 enabled 时才注册。
    office_enabled: bool,
    /// system_check（提醒系统 agent）：默认全量（普通会话即可提醒系统层）
    /// 或显式包含同名项；策展/检查等显式空清单的 subagent 不含。
    home_feed_enabled: bool,
    /// 仓库级 MCP 运行时：快照工具全部注册（enabled 只控制服务层）。
    /// 经 wrap 链：ToolBudget + Approval（mcp__* 归 Write，fail-closed）。
    /// 配置变化只对新会话生效（load_for_repo 在 create_session 异步边界）。
    mcp_runtime: Option<Arc<super::mcp::McpRuntime>>,
    /// 子会话专用：父 run 事件投影 sink。ApprovalTool 用它把子会话审批事件
    /// 镜像到父会话 stream；主会话恒为 None。
    parent_event_sink: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
    /// 会话 id 延迟回填槽（session_title 用）：工厂在 pi 内核建会话前构造，
    /// 此时 session_id 还不存在；id 生成后由 service 回填（slot 经
    /// `sdk_options_with_factory` 返回）。每工厂独立 slot，多会话不串扰。
    session_slot: session_title::SessionIdSlot,
    /// session_title（总结会话主题改标题）：默认全量（普通会话）或显式包含
    /// 同名项；系统巡检（显式空清单）与子 agent（受限清单）不含。
    title_tool_enabled: bool,
    /// save_to_library（交付归档进资料库）：默认全量（普通项目会话）或显式
    /// 包含同名项；系统巡检（显式空清单）与子 agent（受限清单）不含。
    save_to_library_enabled: bool,
}

impl GiteamToolFactory {
    #[must_use]
    pub fn new(
        hub: Arc<InteractionHub>,
        enabled_tools: Option<&[String]>,
        session_dir: Option<PathBuf>,
        browser_controller: SharedBrowserController,
        os_controller: SharedOsController,
        subagent_host: Option<Arc<dyn SubagentHost>>,
        tool_budget: ToolBudgetConfig,
        mcp_runtime: Option<Arc<super::mcp::McpRuntime>>,
    ) -> Self {
        Self::with_parent_sink(
            hub,
            enabled_tools,
            session_dir,
            browser_controller,
            os_controller,
            subagent_host,
            tool_budget,
            mcp_runtime,
            None,
        )
    }

    /// 带父 run 投影 sink 的构造（子会话专用）。`parent_event_sink` 非 None 时，
    /// 所有经审批门禁的工具会把 requested/resolved 事件同时镜像到父 stream。
    #[must_use]
    #[allow(clippy::too_many_arguments)]
    pub fn with_parent_sink(
        hub: Arc<InteractionHub>,
        enabled_tools: Option<&[String]>,
        session_dir: Option<PathBuf>,
        browser_controller: SharedBrowserController,
        os_controller: SharedOsController,
        subagent_host: Option<Arc<dyn SubagentHost>>,
        tool_budget: ToolBudgetConfig,
        mcp_runtime: Option<Arc<super::mcp::McpRuntime>>,
        parent_event_sink: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
    ) -> Self {
        let question_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "question"));
        let todo_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "todowrite"));
        let web_fetch_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "web_fetch"));
        let web_search_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "web_search"));
        let browser_use_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "browser_use"));
        let computer_use_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "computer_use"));
        let task_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "task"));
        let asset_graph_enabled = enabled_tools.is_none_or(|tools| {
            tools.iter().any(|tool| {
                matches!(
                    tool.as_str(),
                    "asset_context"
                        | "asset_search"
                        | "asset_trace"
                        | "asset_precedents"
                        | "memory_write"
                )
            })
        });
        let office_enabled = enabled_tools.is_none_or(|tools| {
            tools.iter().any(|tool| {
                matches!(
                    tool.as_str(),
                    "read_xlsx"
                        | "write_xlsx"
                        | "read_docx"
                        | "write_docx"
                        | "read_pptx"
                        | "write_pptx"
                        | "edit_xlsx"
                        | "edit_docx"
                        | "edit_pptx"
                )
            })
        });
        let home_feed_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "system_check"));
        let title_tool_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "session_title"));
        let save_to_library_enabled =
            enabled_tools.is_none_or(|tools| tools.iter().any(|tool| tool == "save_to_library"));
        Self {
            asset_graph_enabled,
            office_enabled,
            home_feed_enabled,
            title_tool_enabled,
            save_to_library_enabled,
            session_slot: Arc::new(std::sync::Mutex::new(None)),
            hub,
            question_enabled,
            todo_enabled,
            web_fetch_enabled,
            web_search_enabled,
            browser_use_enabled,
            computer_use_enabled,
            task_enabled,
            browser_controller,
            os_controller,
            session_dir,
            subagent_host,
            tool_budget: Arc::new(tool_budget),
            mcp_runtime,
            parent_event_sink,
        }
    }

    /// 会话 id 回填槽：`sdk_options_with_factory` 取出交给 service，
    /// id 生成后回填（见 service.rs 两个调用点）。
    #[must_use]
    pub fn session_slot(&self) -> session_title::SessionIdSlot {
        Arc::clone(&self.session_slot)
    }
}

impl ToolFactory for GiteamToolFactory {
    fn create_tool_registry(&self, enabled: &[&str], cwd: &Path, config: &Config) -> ToolRegistry {
        let wants_question = enabled.contains(&"question");
        let wants_todo = enabled.contains(&"todowrite");
        // plugin_skills：能读文件的会话即可下钻插件技能清单（prompt 概览层
        // 只注入插件名+描述，查询工具是第二层入口）；巡检等无 read 会话不带。
        let wants_plugin_skills = enabled.contains(&"read");
        // bash 走 Giteam 版（前台护栏 + run_in_background），不再用 pi 内置；
        // bash_output/kill_shell 随 bash 启用，由本工厂显式注册。
        let bash_enabled = enabled.contains(&"bash");
        let wants_web_fetch = enabled.contains(&"web_fetch");
        let wants_web_search = enabled.contains(&"web_search");
        let wants_browser_use = enabled.contains(&"browser_use");
        let wants_computer_use = enabled.contains(&"computer_use");
        let wants_task = enabled.contains(&"task");
        let wants_home_feed = enabled.contains(&"system_check");
        let wants_session_title = enabled.contains(&"session_title");
        let wants_office = enabled.iter().any(|name| {
            matches!(
                *name,
                "read_xlsx"
                    | "write_xlsx"
                    | "read_docx"
                    | "write_docx"
                    | "read_pptx"
                    | "write_pptx"
                    | "edit_xlsx"
                    | "edit_docx"
                    | "edit_pptx"
            )
        });
        let builtin: Vec<&str> = enabled
            .iter()
            .copied()
            .filter(|name| {
                !matches!(
                    *name,
                    "question"
                        | "todowrite"
                        | "bash"
                        | "bash_output"
                        | "kill_shell"
                        | "web_fetch"
                        | "web_search"
                        | "browser_use"
                        | "task"
                        | "system_check"
                        | "read_xlsx"
                        | "write_xlsx"
                        | "read_docx"
                        | "write_docx"
                        | "read_pptx"
                        | "write_pptx"
                        | "edit_xlsx"
                        | "edit_docx"
                        | "edit_pptx"
                )
            })
            .collect();
        let tools = default_tool_registry(&builtin, cwd, config).into_tools();

        // 统一包装链：
        // 1) 写/编辑类 → WorkspacePathGuard（按会话当前 SandboxMode 热读，禁止跳出 repo / 只读拒写）
        // 2) read → ReadRecorder；edit/write/hashline_edit → EditGuard
        // 3) 全工具 → ToolBudget（截断/落盘；read 还钳制 limit）
        // 4) 写/执行类 → ApprovalTool（最外）
        // pi 0.8 into_tools 返回 Arc；先 ArcTool 转成 Box 再走同一 wrap。
        let wrap = |tool: Box<dyn Tool>| -> Box<dyn Tool> {
            let name = tool.name().to_string();
            let tool: Box<dyn Tool> = if matches!(
                name.as_str(),
                "edit"
                    | "write"
                    | "hashline_edit"
                    | "read"
                    | "write_xlsx"
                    | "write_docx"
                    | "write_pptx"
                    | "edit_xlsx"
                    | "edit_docx"
                    | "edit_pptx"
            ) {
                Box::new(WorkspacePathGuardTool::new(
                    tool,
                    Arc::clone(&self.hub),
                    cwd,
                ))
            } else {
                tool
            };
            let tool: Box<dyn Tool> = if name == "read" {
                Box::new(ReadRecorderTool::new(tool, Arc::clone(&self.hub)))
            } else if matches!(name.as_str(), "edit" | "write" | "hashline_edit") {
                Box::new(EditGuardTool::new(tool, Arc::clone(&self.hub)))
            } else {
                tool
            };
            let tool: Box<dyn Tool> =
                Box::new(ToolBudgetTool::new(tool, Arc::clone(&self.tool_budget)));
            if InteractionRisk::for_tool(tool.name()).requires_approval() {
                // 子会话：审批事件必须镜像到父 run stream，否则桌面端看不到
                // 权限卡 → 300s 超时 → 用户侧表现为「长时间无进展被 stall 杀」。
                let approval_tool: Box<dyn Tool> =
                    if let Some(parent_sink) = &self.parent_event_sink {
                        Box::new(ApprovalTool::for_subagent(
                            tool,
                            Arc::clone(&self.hub),
                            Arc::clone(parent_sink),
                        ))
                    } else {
                        Box::new(ApprovalTool::new(tool, Arc::clone(&self.hub)))
                    };
                approval_tool
            } else {
                tool
            }
        };

        let wrapped: Vec<Box<dyn Tool>> = tools
            .into_iter()
            .map(|tool| wrap(Box::new(ArcTool(tool))))
            .collect();
        let mut registry = ToolRegistry::from_tools(wrapped);

        if bash_enabled {
            let background = Arc::new(BackgroundTaskRegistry::new(
                self.session_dir
                    .as_ref()
                    .map(|dir| dir.join("background-tasks")),
            ));
            registry.push(wrap(Box::new(GiteamBashTool::new(
                cwd,
                config,
                Arc::clone(&background),
                Arc::clone(&self.hub),
            ))));
            registry.push(wrap(Box::new(BashOutputTool::new(Arc::clone(&background)))));
            registry.push(wrap(Box::new(KillShellTool::new(background))));
        }
        if self.question_enabled || wants_question {
            registry.push(Box::new(QuestionTool::new(Arc::clone(&self.hub))));
        }
        // 资产图谱三件套：只读（InteractionRisk::Read，免审批）、自带 8KB
        // 输出限幅；与 Todo/Question 同模式不经 wrap（ToolBudget 面向大输出
        // 工具如 read/bash，这里无需再套）。
        if self.asset_graph_enabled {
            registry.push(Box::new(AssetContextTool::new(cwd.to_path_buf())));
            registry.push(Box::new(AssetSearchTool::new(cwd.to_path_buf())));
            registry.push(Box::new(AssetPrecedentsTool::new(cwd.to_path_buf())));
            registry.push(Box::new(AssetTraceTool::new(cwd.to_path_buf())));
            // agent 自主记忆写入（只写 ~/.giteam 记忆库，Read 免审批）。
            registry.push(Box::new(MemoryWriteTool::new(cwd.to_path_buf())));
        }
        // system_check：普通会话提醒系统 agent 做一轮检查（结论经统一出口落
        // ~/.giteam，由系统 agent 决定推什么消息——普通会话不直发首页）。
        // Read 免审批，不经 wrap（输出极小）。
        if self.home_feed_enabled || wants_home_feed {
            registry.push(Box::new(SystemCheckTool::new()));
        }
        // session_title：普通会话 agent 总结本会话主题并改标题（只写 catalog
        // 元数据，Read 免审批不经 wrap）。系统巡检（显式空清单）与子 agent
        // （受限清单）不含——标题改写另有系统 agent 巡检通道兜底。
        if self.title_tool_enabled || wants_session_title {
            registry.push(Box::new(SessionTitleTool::new(self.session_slot())));
        }
        if self.todo_enabled || wants_todo {
            registry.push(Box::new(TodoTool::new()));
        }
        if wants_plugin_skills {
            // 只读本地插件目录，InteractionRisk::Read 免审批，不进 wrap 链。
            registry.push(Box::new(PluginSkillsTool::new()));
        }
        // web 工具经 wrap：InteractionRisk::for_tool 归 Network → 自动套 ApprovalTool。
        if self.web_fetch_enabled || wants_web_fetch {
            registry.push(wrap(Box::new(WebFetchTool::new())));
        }
        if self.web_search_enabled || wants_web_search {
            registry.push(wrap(Box::new(WebSearchTool::new())));
        }
        // Office 工具经 wrap：read_xlsx 归 Read 免审批；write_xlsx 归 Write
        // → 自动套 ToolBudget + ApprovalTool（覆盖工作区外的任意路径写入）。
        if self.office_enabled || wants_office {
            let cwd = cwd.to_path_buf();
            registry.push(wrap(Box::new(ReadXlsxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(WriteXlsxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(ReadDocxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(WriteDocxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(ReadPptxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(WritePptxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(EditXlsxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(EditDocxTool::new(cwd.clone()))));
            registry.push(wrap(Box::new(EditPptxTool::new(cwd))));
        }
        // save_to_library 经 wrap：InteractionRisk 默认归 Write → 自动套
        // ApprovalTool（默认审批询问，persist_allow 可记忆，资料模块 §4.4/§7）。
        if self.save_to_library_enabled || enabled.contains(&"save_to_library") {
            registry.push(wrap(Box::new(SaveToLibraryTool::new(cwd.to_path_buf()))));
        }
        // browser_use 经 wrap：InteractionRisk::for_tool 归 Network → 自动套 ApprovalTool。
        if self.browser_use_enabled || wants_browser_use {
            registry.push(wrap(Box::new(BrowserUseTool::new(
                self.browser_controller.clone(),
            ))));
        }
        // computer_use / guide 经 wrap：归 System → 自动套 ApprovalTool（逐次审批，
        // always 仅会话内工具名粒度）。controller None 时工具仍注册（返回
        // 「仅桌面端可用」），保证工具清单在 CLI/control 端稳定可见。
        if self.computer_use_enabled || wants_computer_use {
            registry.push(wrap(Box::new(ComputerUseTool::new(
                self.os_controller.clone(),
            ))));
        }
        // task：主会话全量或显式启用，且有 SubagentHost；子 agent 白名单不含 task / host=None。
        if (self.task_enabled || wants_task) && self.subagent_host.is_some() {
            let host = Arc::clone(self.subagent_host.as_ref().expect("checked above"));
            registry.push(Box::new(TaskTool::new(Arc::clone(&self.hub), host)));
        }
        // MCP 快照工具：全部注册（enabled 只控制服务层）；经 wrap 自动获得
        // ToolBudget + Approval（未知工具 fail-closed 归 Write）。
        if let Some(runtime) = &self.mcp_runtime {
            for spec in runtime.tools.iter() {
                registry.push(wrap(Box::new(McpTool::new(
                    spec.clone(),
                    Arc::clone(runtime),
                ))));
            }
        }
        registry
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi_agent::interactions::InteractionStore;
    use crate::pi_agent::subagents::{
        SubagentHost, SubagentSpawnRequest, SubagentSpawnResult, PLAN_ENABLED_TOOLS,
    };
    use async_trait::async_trait;

    struct StubSubagentHost;

    #[async_trait]
    impl SubagentHost for StubSubagentHost {
        async fn run_subagent(
            &self,
            _request: SubagentSpawnRequest,
        ) -> std::result::Result<SubagentSpawnResult, String> {
            Err("stub".to_string())
        }
    }

    fn make_factory(enabled_tools: Option<&[String]>) -> GiteamToolFactory {
        let hub = Arc::new(InteractionHub::new(Arc::new(InteractionStore::new())));
        GiteamToolFactory::new(
            hub,
            enabled_tools,
            None,
            None,
            None,
            None,
            ToolBudgetConfig::for_primary(None),
            None,
        )
    }

    fn make_factory_with_host(enabled_tools: Option<&[String]>) -> GiteamToolFactory {
        let hub = Arc::new(InteractionHub::new(Arc::new(InteractionStore::new())));
        let host: Arc<dyn SubagentHost> = Arc::new(StubSubagentHost);
        GiteamToolFactory::new(
            hub,
            enabled_tools,
            None,
            None,
            None,
            Some(host),
            ToolBudgetConfig::for_primary(None),
            None,
        )
    }

    fn tool_names(registry: &ToolRegistry) -> Vec<String> {
        registry
            .tools()
            .iter()
            .map(|tool| tool.name().to_string())
            .collect()
    }

    #[test]
    fn factory_replaces_pi_bash_with_giteam_background_suite() {
        let factory = make_factory(None);
        let enabled: Vec<&str> = super::super::prompt::ALL_BUILTIN_TOOLS.to_vec();
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);

        let bash = registry.get("bash").expect("bash must be registered");
        // Giteam 版 bash：schema 带 run_in_background，描述引导后台用法。
        let params = bash.parameters().to_string();
        assert!(params.contains("run_in_background"), "params: {params}");
        assert!(bash.description().contains("run_in_background"));
        // 后台配套工具随 bash 注册。
        assert!(names.contains(&"bash_output".to_string()), "{names:?}");
        assert!(names.contains(&"kill_shell".to_string()), "{names:?}");
        // 审批包装：bash/kill_shell 需审批（Execute），bash_output 直通（Read）。
        assert!(InteractionRisk::for_tool("bash").requires_approval());
        assert!(InteractionRisk::for_tool("kill_shell").requires_approval());
        assert!(!InteractionRisk::for_tool("bash_output").requires_approval());
    }

    #[test]
    fn factory_omits_background_suite_without_bash() {
        let enabled_tools = vec!["read".to_string(), "grep".to_string()];
        let factory = make_factory(Some(&enabled_tools));
        let enabled = ["read", "grep"];
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(!names.contains(&"bash".to_string()));
        assert!(!names.contains(&"bash_output".to_string()));
        assert!(!names.contains(&"kill_shell".to_string()));
    }

    #[test]
    fn factory_registers_office_suite_with_risk_split() {
        // 默认全量：read_xlsx/write_xlsx 随主会话注册。
        let factory = make_factory(None);
        let enabled: Vec<&str> = super::super::prompt::ALL_BUILTIN_TOOLS.to_vec();
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(names.contains(&"read_xlsx".to_string()), "{names:?}");
        assert!(names.contains(&"write_xlsx".to_string()), "{names:?}");
        assert!(names.contains(&"read_docx".to_string()), "{names:?}");
        assert!(names.contains(&"write_docx".to_string()), "{names:?}");
        assert!(names.contains(&"read_pptx".to_string()), "{names:?}");
        assert!(names.contains(&"write_pptx".to_string()), "{names:?}");
        // 风险分型：读免审批、写走 Approval（Write fail-closed）。
        assert!(!InteractionRisk::for_tool("read_xlsx").requires_approval());
        assert!(InteractionRisk::for_tool("write_xlsx").requires_approval());
        assert!(!InteractionRisk::for_tool("read_docx").requires_approval());
        assert!(InteractionRisk::for_tool("write_docx").requires_approval());
        assert!(!InteractionRisk::for_tool("read_pptx").requires_approval());
        assert!(InteractionRisk::for_tool("write_pptx").requires_approval());

        // 显式排除：enabled_tools 不含 office 项则不注册。
        let without_office = vec!["read".to_string(), "grep".to_string()];
        let factory = make_factory(Some(&without_office));
        let registry = factory.create_tool_registry(&["read", "grep"], &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(!names.contains(&"read_xlsx".to_string()), "{names:?}");
        assert!(!names.contains(&"write_xlsx".to_string()), "{names:?}");
    }

    #[test]
    fn factory_full_tools_registers_task_when_host_present() {
        let factory = make_factory_with_host(None);
        let enabled: Vec<&str> = super::super::prompt::ALL_BUILTIN_TOOLS.to_vec();
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(names.contains(&"task".to_string()), "{names:?}");
        assert!(!InteractionRisk::for_tool("task").requires_approval());
    }

    #[test]
    fn factory_plan_whitelist_omits_task() {
        let enabled_tools: Vec<String> = PLAN_ENABLED_TOOLS
            .iter()
            .map(|name| (*name).to_string())
            .collect();
        // 即便误传 host，plan 白名单也不含 task → 不注册。
        let factory = make_factory_with_host(Some(&enabled_tools));
        let enabled: Vec<&str> = enabled_tools.iter().map(String::as_str).collect();
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(!names.contains(&"task".to_string()), "{names:?}");
        for name in PLAN_ENABLED_TOOLS {
            assert!(
                names.contains(&(*name).to_string()),
                "missing {name} in {names:?}"
            );
        }
    }

    #[test]
    fn factory_omits_task_without_host() {
        let factory = make_factory(None);
        let enabled: Vec<&str> = super::super::prompt::ALL_BUILTIN_TOOLS.to_vec();
        let cwd = std::env::temp_dir();
        let registry = factory.create_tool_registry(&enabled, &cwd, &Config::default());
        let names = tool_names(&registry);
        assert!(!names.contains(&"task".to_string()), "{names:?}");
    }
}
