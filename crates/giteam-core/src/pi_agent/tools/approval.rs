//! 审批包装工具：把写/执行类 pi 内置工具包装为"先审批、后执行"。
//! 审批通过前内部工具绝不执行；拒绝/超时/中止一律以 is_error 结果收尾，
//! 让模型感知失败并调整策略。

use std::sync::Arc;

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;

use super::super::events::AgentEvent;
use super::super::interactions::{
    new_interaction_id, now_ms, redact_tool_input, InteractionHub, InteractionResolution,
    InteractionRisk, DEFAULT_INTERACTION_TIMEOUT,
};
use super::super::types::{AgentInteraction, AgentInteractionReply};

pub struct ApprovalTool {
    inner: Box<dyn Tool>,
    hub: Arc<InteractionHub>,
    risk: InteractionRisk,
    /// 子会话标记：审批事件转发到父 run stream（订阅端可见、可裁决）。
    /// 子会话自身 hub 无独立 run 上下文时不改此值则用户永远看不到审批卡。
    is_subagent: bool,
    /// 父 run stream 投影 sink；仅 `is_subagent` 时非 None。
    parent_sink: Option<Arc<dyn Fn(AgentEvent) + Send + Sync>>,
}

impl ApprovalTool {
    #[must_use]
    pub fn new(inner: Box<dyn Tool>, hub: Arc<InteractionHub>) -> Self {
        let risk = InteractionRisk::for_tool(inner.name());
        Self {
            inner,
            hub,
            risk,
            is_subagent: false,
            parent_sink: None,
        }
    }

    /// 子会话构造：审批事件（requested/resolved）同时投递到父 run stream，
    /// 让桌面端把子 agent 的权限卡与普通会话一视同仁地渲染出来。
    #[must_use]
    pub fn for_subagent(
        inner: Box<dyn Tool>,
        hub: Arc<InteractionHub>,
        parent_sink: Arc<dyn Fn(AgentEvent) + Send + Sync>,
    ) -> Self {
        let risk = InteractionRisk::for_tool(inner.name());
        Self {
            inner,
            hub,
            risk,
            is_subagent: true,
            parent_sink: Some(parent_sink),
        }
    }

    /// 把审批事件镜像到父 run stream（子会话专用；主会话为直发，不走此路径）。
    fn forward_to_parent(&self, event: &AgentEvent) {
        if !self.is_subagent {
            return;
        }
        if let Some(sink) = &self.parent_sink {
            sink(event.clone());
        }
    }
}

#[async_trait]
impl Tool for ApprovalTool {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn label(&self) -> &str {
        self.inner.label()
    }

    fn description(&self) -> &str {
        self.inner.description()
    }

    fn parameters(&self) -> Value {
        self.inner.parameters()
    }

    fn effects(&self) -> ToolEffects {
        self.inner.effects()
    }

    async fn execute(
        &self,
        tool_call_id: &str,
        input: Value,
        on_update: Option<Box<dyn Fn(ToolUpdate) + Send + Sync>>,
    ) -> Result<ToolOutput> {
        let tool = self.inner.name().to_string();
        if self.hub.is_denied(&tool, &input) {
            return Ok(denied_output(
                &tool,
                "该操作被项目 deny 规则拒绝（.giteam/permissions.json）",
            ));
        }
        // 快路径：显式自动接受或命中 session 级 always 规则。审计事件照常发布。
        if self.hub.is_allowed(&tool, &input) {
            if let Some(context) = self.hub.run_context() {
                publish_auto_approval(&context);
            }
            return self.inner.execute(tool_call_id, input, on_update).await;
        }
        // 命令级只读白名单（仅 bash）：ls/cat/git status 这类探测命令直行，
        // 不逐条弹审批（对照 Codex execpolicy safe 白名单）。保守 fail-closed：
        // 复合命令每段只读才放行；替换/重定向/变量/路径执行一律仍走审批。
        if tool == "bash" && readonly_bash_input(&input) {
            if let Some(context) = self.hub.run_context() {
                publish_auto_approval(&context);
            }
            return self.inner.execute(tool_call_id, input, on_update).await;
        }
        // xdev 只读快路径：list/describe 是纯内联读取（对照 pi xdev 内核语义，
        // run/promote 才有副作用），逐次审批会把子 agent 的探索调用逐张弹卡，
        // 一次弹两张后点一张两张同消（前端 slice(0,2) + 快速重排）。dsh 哲学
        // 同向：只读不弹卡、写执行保留审批。保守 fail-closed：未知/其他 action
        // 一律仍走审批。
        if tool == "xdev" && readonly_xdev_input(&input) {
            if let Some(context) = self.hub.run_context() {
                publish_auto_approval(&context);
            }
            return self.inner.execute(tool_call_id, input, on_update).await;
        }
        let Some(context) = self.hub.run_context() else {
            // 无运行上下文属异常状态，fail-closed 拒绝执行。
            return Ok(denied_output(&tool, "缺少运行上下文，无法发起审批"));
        };
        let interaction = AgentInteraction::Permission {
            id: new_interaction_id(),
            session_id: context.session_id.clone(),
            run_id: context.run_id.clone(),
            tool_call_id: tool_call_id.to_string(),
            tool: tool.clone(),
            risk: self.risk.as_str().to_string(),
            input: redact_tool_input(&input),
            created_at_ms: now_ms(),
        };
        // 子会话：requested 事件不会出现在父 run stream（hub.run_context 是子会话的
        // 独立 translator），必须显式镜像，否则前端永远看不到审批卡 → 300s 超时静默。
        self.forward_to_parent(&AgentEvent::InteractionRequested {
            interaction: interaction.clone(),
        });

        let resolved_id = interaction.id().to_string();
        let resolution = self
            .hub
            .store()
            .request(interaction, &context, DEFAULT_INTERACTION_TIMEOUT)
            .await;
        // resolved 事件同样镜像：让父订阅端把子 agent 的审批卡移除。
        let resolved_event = |resolution: &str| AgentEvent::InteractionResolved {
            id: resolved_id.clone(),
            resolution: resolution.to_string(),
            automatic: false,
        };
        let publish_resolved = |resolution: &str| {
            self.forward_to_parent(&resolved_event(resolution));
        };
        match resolution {
            InteractionResolution::Reply(AgentInteractionReply::Once) => {
                publish_resolved("once");
                self.inner.execute(tool_call_id, input, on_update).await
            }
            InteractionResolution::Reply(AgentInteractionReply::Always) => {
                publish_resolved("always");
                self.hub.remember_always(&tool, &input);
                // 持久化细粒度键：跨会话/重启后同命令/路径不再弹窗（对照 Claude Code 的 permissions）。
                self.hub.persist_allow(&tool, &input);
                self.inner.execute(tool_call_id, input, on_update).await
            }
            InteractionResolution::Reply(AgentInteractionReply::Reject) => {
                publish_resolved("reject");
                Ok(denied_output(&tool, "用户拒绝了本次调用"))
            }
            InteractionResolution::Timeout => {
                publish_resolved("timeout");
                Ok(denied_output(&tool, "等待审批超时，已自动拒绝"))
            }
            InteractionResolution::Aborted => {
                publish_resolved("aborted");
                Ok(denied_output(&tool, "任务已中止"))
            }
            InteractionResolution::Shutdown => {
                publish_resolved("shutdown");
                Ok(denied_output(&tool, "服务已关闭"))
            }
            // 种类不匹配的回复按拒绝处理（fail-closed）
            other => {
                publish_resolved("invalid");
                let _ = other;
                Ok(denied_output(&tool, "无效的审批回复"))
            }
        }
    }
}

/// 从 interaction 提取 id（ApprovalTool 路径只发 Permission）。
fn interaction_id_for_resolution(interaction: &AgentInteraction) -> String {
    interaction.id().to_string()
}

/// 自动接受的审计轨迹：只发单条 resolved(auto)。
/// 不能再先发 requested：requested/resolved 是两条独立 SSE 消息，前端在两条
/// 消息之间会真实渲染一帧权限卡片，用户感知为"auto 模式下仍弹审批"。
fn publish_auto_approval(context: &super::super::interactions::InteractionRunContext) {
    context.publish(super::super::events::AgentEvent::InteractionResolved {
        id: new_interaction_id(),
        resolution: "auto".to_string(),
        automatic: true,
    });
}

/// xdev 输入是否只读：仅 `action: "list" | "describe"` 直行（对应 pi xdev
/// 内核语义——二者纯内联读取、无副作用；`run`/`promote` 才可能触发副作用）。
/// 非对象 / 缺 action / 其他 action 一律 `false`（fail-closed，继续走审批）。
fn readonly_xdev_input(input: &Value) -> bool {
    matches!(
        input.get("action").and_then(Value::as_str),
        Some("list") | Some("describe")
    )
}

/// bash 输入是否整体只读（走命令安全白名单）；非 bash 或缺 command 字段
/// 一律 `false`（fail-closed，继续走审批）。
fn readonly_bash_input(input: &Value) -> bool {
    input
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(super::command_safety::is_readonly_command)
}

#[cfg(test)]
mod tests {
    use super::{readonly_bash_input, readonly_xdev_input};
    use serde_json::json;

    #[test]
    fn readonly_xdev_input_accepts_inline_read_actions() {
        assert!(readonly_xdev_input(&json!({ "action": "list" })));
        assert!(readonly_xdev_input(
            &json!({ "action": "describe", "name": "eval" })
        ));
    }

    #[test]
    fn readonly_xdev_input_rejects_side_effecting_or_malformed() {
        assert!(!readonly_xdev_input(
            &json!({ "action": "run", "name": "eval" })
        ));
        assert!(!readonly_xdev_input(
            &json!({ "action": "promote", "name": "eval" })
        ));
        assert!(!readonly_xdev_input(&json!({})));
        assert!(!readonly_xdev_input(&json!({ "action": 1 })));
        assert!(!readonly_xdev_input(&json!({ "act": "list" })));
    }

    #[test]
    fn readonly_bash_input_accepts_probing_commands() {
        assert!(readonly_bash_input(&json!({ "command": "git status" })));
        assert!(readonly_bash_input(&json!({ "command": "ls -la" })));
    }

    #[test]
    fn readonly_bash_input_rejects_mutating_or_malformed() {
        assert!(!readonly_bash_input(&json!({ "command": "rm -rf /tmp/x" })));
        assert!(!readonly_bash_input(
            &json!({ "command": "git status && rm x" })
        ));
        assert!(!readonly_bash_input(&json!({})));
        assert!(!readonly_bash_input(&json!({ "command": 1 })));
        assert!(!readonly_bash_input(&json!({ "cmd": "git status" })));
    }
}

#[must_use]
pub fn denied_output(tool: &str, reason: &str) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
            format!("{tool} 未执行：{reason}。"),
        ))],
        details: None,
        is_error: true,
    }
}
