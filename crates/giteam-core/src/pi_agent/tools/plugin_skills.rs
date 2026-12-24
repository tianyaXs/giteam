//! plugin_skills 工具：按需查询已启用插件的技能清单（三层注入模型的第二层）。
//!
//! prompt 只注入插件级概览（名字 + 描述 + 技能数，见 skills.rs
//! `format_plugins_overview`）；agent 用本工具拉取某插件的技能清单
//! （名字 / 描述 / SKILL.md 路径），再按需 read 详情（第三层）。
//! 只读本地插件目录、无副作用，InteractionRisk::Read 免审批。

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;

use crate::pi_agent::plugins::{collect_skill_frontmatters, enabled_plugins, EnabledPlugin};

pub struct PluginSkillsTool;

impl PluginSkillsTool {
    #[must_use]
    pub fn new() -> Self {
        Self
    }
}

impl Default for PluginSkillsTool {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Tool for PluginSkillsTool {
    fn name(&self) -> &str {
        "plugin_skills"
    }

    fn label(&self) -> &str {
        "Plugin Skills"
    }

    fn description(&self) -> &str {
        "Queries skills provided by enabled plugins. The system prompt lists only plugin names and descriptions; call this tool with a plugin name to get its skills (name / description / SKILL.md path), then read a SKILL.md when a task matches. Omit the parameter to list all enabled plugins with their skill counts."
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "plugin": {
                    "type": "string",
                    "description": "插件名（如 expo）。省略时返回全部已启用插件及各自技能数"
                }
            }
        })
    }

    fn effects(&self) -> ToolEffects {
        // 只读本地插件目录，不写盘、不执行命令。
        ToolEffects::read()
    }

    async fn execute(
        &self,
        _tool_call_id: &str,
        input: Value,
        _on_update: Option<Box<dyn Fn(ToolUpdate) + Send + Sync>>,
    ) -> Result<ToolOutput> {
        let plugins = enabled_plugins();
        let requested = input
            .get("plugin")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty());
        let Some(target) = requested else {
            return Ok(list_output(&plugins));
        };
        let case_folded = target.to_lowercase();
        let Some(plugin) = plugins
            .iter()
            .find(|plugin| plugin.name.to_lowercase() == case_folded)
        else {
            return Ok(invalid_output(format!(
                "未找到已启用插件「{target}」。省略 plugin 参数可列出全部已启用插件。"
            )));
        };
        let items = collect_skill_frontmatters(&plugin.skills_dir);
        Ok(skill_list_output(&plugin.name, &items))
    }
}

/// 全部已启用插件的概览输出。
fn list_output(plugins: &[EnabledPlugin]) -> ToolOutput {
    if plugins.is_empty() {
        return ToolOutput {
            content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
                "当前没有已启用插件的技能目录。".to_string(),
            ))],
            details: None,
            is_error: false,
        };
    }
    let mut lines = vec![format!("已启用 {} 个插件：", plugins.len())];
    let mut details = Vec::with_capacity(plugins.len());
    for plugin in plugins {
        let count = collect_skill_frontmatters(&plugin.skills_dir).len();
        let description = plugin.description.trim();
        let suffix = if description.is_empty() {
            String::new()
        } else {
            format!("：{description}")
        };
        lines.push(format!(
            "- {}（{} 个技能）{}",
            plugin.name, count, suffix
        ));
        details.push(serde_json::json!({
            "name": plugin.name,
            "description": plugin.description,
            "skills": count,
        }));
    }
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
            lines.join("\n"),
        ))],
        details: Some(serde_json::json!({ "plugins": details })),
        is_error: false,
    }
}

/// 单个插件的技能清单输出：名字 / 描述 / SKILL.md 路径。
fn skill_list_output(plugin_name: &str, items: &[(String, String, std::path::PathBuf)]) -> ToolOutput {
    if items.is_empty() {
        return ToolOutput {
            content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
                format!("插件「{plugin_name}」没有可发现的技能（skills 目录为空）。"),
            ))],
            details: Some(serde_json::json!({ "plugin": plugin_name, "skills": [] })),
            is_error: false,
        };
    }
    let mut lines = vec![format!("插件「{plugin_name}」共 {} 个技能：", items.len())];
    let mut details = Vec::with_capacity(items.len());
    for (name, description, path) in items {
        let description = description.trim();
        if description.is_empty() {
            lines.push(format!("- {name}"));
        } else {
            lines.push(format!("- {name}：{description}"));
        }
        lines.push(format!("  {}", path.display()));
        details.push(serde_json::json!({
            "name": name,
            "description": description,
            "path": path.display().to_string(),
        }));
    }
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
            lines.join("\n"),
        ))],
        details: Some(serde_json::json!({ "plugin": plugin_name, "skills": details })),
        is_error: false,
    }
}

fn invalid_output(message: String) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(
            format!("plugin_skills 参数无效：{message}"),
        ))],
        details: None,
        is_error: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(name: &str, description: &str) -> (String, String, std::path::PathBuf) {
        (
            name.to_string(),
            description.to_string(),
            std::path::PathBuf::from(format!("/plugins/expo/skills/{name}/SKILL.md")),
        )
    }

    #[test]
    fn skill_list_lists_name_description_and_path() {
        let items = vec![skill("expo-deployment", "Deploying Expo apps")];
        let output = skill_list_output("expo", &items);
        let text = match &output.content[0] {
            pi::sdk::ContentBlock::Text(text) => text.text.clone(),
            _ => panic!("expected text content"),
        };
        assert!(text.contains("expo」共 1 个技能"));
        assert!(text.contains("- expo-deployment：Deploying Expo apps"));
        assert!(text.contains("/plugins/expo/skills/expo-deployment/SKILL.md"));
        assert!(!output.is_error);
        let details = output.details.expect("details present");
        assert_eq!(details["plugin"], "expo");
        assert_eq!(details["skills"][0]["name"], "expo-deployment");
    }

    #[test]
    fn empty_skill_list_is_not_an_error() {
        let output = skill_list_output("expo", &[]);
        assert!(!output.is_error);
    }

    #[test]
    fn missing_plugin_reports_error_with_hint() {
        // 经 execute 校验错误路径：未知插件名 → is_error 且提示列全量。
        let output = futures_now(async {
            PluginSkillsTool::new()
                .execute("call-1", serde_json::json!({ "plugin": "nope" }), None)
                .await
                .expect("execute ok")
        });
        assert!(output.is_error);
        let text = match &output.content[0] {
            pi::sdk::ContentBlock::Text(text) => text.text.clone(),
            _ => panic!("expected text content"),
        };
        assert!(text.contains("未找到已启用插件「nope」"));
    }

    // execute 是 async fn：测试用极简 block-on 驱动（单 future、无 IO 等待）。
    fn futures_now<F: std::future::Future>(future: F) -> F::Output {
        use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};
        fn noop_raw_waker() -> RawWaker {
            fn clone(_: *const ()) -> RawWaker {
                noop_raw_waker()
            }
            static VTABLE: RawWakerVTable =
                RawWakerVTable::new(clone, |_: *const ()| {}, |_: *const ()| {}, |_: *const ()| {});
            RawWaker::new(std::ptr::null(), &VTABLE)
        }
        let waker = unsafe { Waker::from_raw(noop_raw_waker()) };
        let mut cx = Context::from_waker(&waker);
        let mut future = Box::pin(future);
        match future.as_mut().poll(&mut cx) {
            Poll::Ready(value) => value,
            Poll::Pending => panic!("future unexpectedly pending"),
        }
    }
}
