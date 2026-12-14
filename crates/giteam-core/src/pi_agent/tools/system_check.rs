//! `system_check`：普通会话 agent **提醒**系统检查 agent 做一轮检查（异步、免审批）。
//!
//! 架构边界（用户拍板）：发消息到首页是**系统 agent 专属**（全局视角决定
//! 推什么、排什么序）；普通会话不直发首页，只具备「提醒」能力——可选带
//! `hint` 一句话说明为什么提醒（会话里刚发生了什么值得系统看）。
//! hint 经 `system_inspect::spawn_system_inspect` 传入，进下一轮简报。
//!
//! # 审批模型
//! `ToolEffects::read()` + `InteractionRisk::Read`：只触发本地检查，
//! 不写工作区；结论经消息流落盘，与 memory_write 同一免审批队列。

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;

#[derive(Default)]
pub struct SystemCheckTool;

impl SystemCheckTool {
    #[must_use]
    pub fn new() -> Self {
        Self
    }
}

#[async_trait]
impl Tool for SystemCheckTool {
    fn name(&self) -> &str {
        "system_check"
    }

    fn label(&self) -> &str {
        "SystemCheck"
    }

    fn description(&self) -> &str {
        "Nudge the system inspection agent to review app-level data (automation tasks, \
         sessions, memory, activity) and decide what deserves a message on the Giteam home \
         feed. Optionally pass hint — ONE short line on why you are nudging (what just \
         happened here the system should look at). It runs in the background and the \
         system agent decides what to push; do NOT wait for or fabricate its results. \
         USE FOR: the user asking for a system/status check, or when something in this \
         conversation warrants a system-level look."
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "hint": {
                    "type": "string",
                    "description": "为什么提醒（一句话，用户的语言，≤80 字）；如「刚修复了 HTTPS 连接问题，建议检查相关任务状态」"
                }
            },
            "required": []
        })
    }

    fn effects(&self) -> ToolEffects {
        ToolEffects::read()
    }

    async fn execute(
        &self,
        _tool_call_id: &str,
        input: Value,
        _on_update: Option<Box<dyn Fn(ToolUpdate) + Send + Sync>>,
    ) -> Result<ToolOutput> {
        let hint = input
            .get("hint")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|hint| !hint.is_empty())
            .map(str::to_string);
        let started = crate::pi_agent::system_inspect::spawn_system_inspect(hint);
        let text = if started {
            "已提醒系统 agent 检查：它会在后台核查应用数据并自行决定推什么到首页。"
        } else {
            "系统检查未启动：检查可能已在后台进行，或用户尚未在设置中开启「主动」。"
        };
        Ok(text_output(text.to_string()))
    }
}

fn text_output(text: String) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(text))],
        details: None,
        is_error: false,
    }
}
