//! `session_title`：普通会话 agent **总结当前会话主题并修改会话标题**（免审批）。
//!
//! 会话 id 的解析用「延迟回填 slot」：工厂在 session_id 生成前构造（pi 内核
//! 建会话时才调 factory），`create_session` / 恢复路径拿到 id 后回填
//! `Arc<Mutex<Option<String>>>`；工具执行只发生在 prompt 阶段，远晚于回填。
//! 每个工厂实例持有独立 slot，多会话并行互不串扰。
//!
//! # 审批模型
//! 只写 giteam 自己 catalog 的会话标题（元数据，不碰工作区）：
//! `ToolEffects::read()` 免审批，不经 wrap（同 system_check）。

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;
use std::sync::{Arc, Mutex};

/// 会话 id 槽：工厂构造时创建，`create_session` / 恢复路径拿到 id 后回填。
pub(crate) type SessionIdSlot = Arc<Mutex<Option<String>>>;

#[derive(Clone)]
pub struct SessionTitleTool {
    session_slot: SessionIdSlot,
}

impl SessionTitleTool {
    #[must_use]
    pub fn new(session_slot: SessionIdSlot) -> Self {
        Self { session_slot }
    }
}

#[async_trait]
impl Tool for SessionTitleTool {
    fn name(&self) -> &str {
        "session_title"
    }

    fn label(&self) -> &str {
        "SessionTitle"
    }

    fn description(&self) -> &str {
        "Set the CURRENT session's title from its topic. Call it proactively on YOUR OWN \
         judgment — as soon as the conversation's theme is clear and the existing title \
         (often derived from the first message) does not reflect it — do NOT wait for the \
         user to ask. title: ONE short line in the user's language (<= 20 chars) naming \
         the topic being discussed or built (e.g. \"修复 Windows HTTPS 10057\"), not a \
         restatement of the first message. Only touches this session's own metadata; \
         later turns may refine it again if the topic genuinely shifts."
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "会话主题标题（用户的语言，≤20 字）；如「修复 Windows HTTPS 10057」"
                }
            },
            "required": ["title"]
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
        let session_id = self
            .session_slot
            .lock()
            .ok()
            .and_then(|slot| slot.clone())
            .filter(|id| !id.trim().is_empty());
        let Some(session_id) = session_id else {
            return Ok(text_output(
                "无法确定当前会话（slot 未回填）：标题未修改。".to_string(),
            ));
        };
        let title = input
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|title| !title.is_empty())
            .map(str::to_string);
        let Some(title) = title else {
            return Ok(text_output("缺少 title 参数：标题未修改。".to_string()));
        };
        let applied =
            crate::pi_agent::PiAgentService::global().set_session_title(&session_id, &title);
        let text = if applied {
            format!("会话标题已更新为「{title}」。")
        } else {
            "标题未变化（与现标题相同）。".to_string()
        };
        Ok(text_output(text))
    }
}

fn text_output(text: String) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(text))],
        details: None,
        is_error: false,
    }
}
