//! `save_to_library`：项目会话把成果归档进用户资料库（交付语义，D4 本期）。
//!
//! 经它写入的文件即「产物」（`provenance='agent'`，资料模块「产物」组数据源）。
//! 审批模型：归 `InteractionRisk::Write`（默认审批询问，persist_allow/remember_always
//! 可记忆，§4.4/§7）；目标路径在 core `library::save_to_library` 内做词法 +
//! canonicalize 双层防穿越，且拒绝 `.trash` 目标。
//!
//! 返回值携带现成 `giteam://file/` 链接（D5）：agent 回复直接引用，无需手拼。

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;
use std::path::PathBuf;

use super::approval::denied_output;

pub struct SaveToLibraryTool {
    cwd: PathBuf,
}

impl SaveToLibraryTool {
    #[must_use]
    pub fn new(cwd: PathBuf) -> Self {
        Self { cwd }
    }
}

#[async_trait]
impl Tool for SaveToLibraryTool {
    fn name(&self) -> &str {
        "save_to_library"
    }

    fn label(&self) -> &str {
        "SaveToLibrary"
    }

    fn description(&self) -> &str {
        "Archive a finished deliverable into the user's library (资料库). Use ONLY for final \
         outputs the user asked for (reports, documents, generated files) — not intermediate \
         screenshots or scratch files. Provide exactly one of `content` (text to write) or \
         `source_path` (existing file to copy, absolute or relative to this workspace). \
         Returns the absolute path plus a ready-to-use giteam://file/ link to cite in your reply."
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "要写入的文本内容（与 source_path 二选一）"},
                "source_path": {"type": "string", "description": "要复制入库的已有文件路径（绝对路径或相对当前工作区；与 content 二选一）"},
                "target_dir": {"type": "string", "description": "库内目标分组（相对路径）。缺省按资料库 GITEAM.md 手册约定，兜底「收件箱/」"},
                "filename": {"type": "string", "description": "入库文件名；source_path 时缺省沿用原名。重名自动追加 -2/-3 序号"}
            }
        })
    }

    fn effects(&self) -> ToolEffects {
        ToolEffects::write()
    }

    async fn execute(
        &self,
        _tool_call_id: &str,
        input: Value,
        _on_update: Option<Box<dyn Fn(ToolUpdate) + Send + Sync>>,
    ) -> Result<ToolOutput> {
        // owned 化后移入阻塞线程（'static 闭包不得借用 input）。
        let content = input.get("content").and_then(Value::as_str).map(String::from);
        let source_path = input.get("source_path").and_then(Value::as_str).map(String::from);
        let target_dir = input.get("target_dir").and_then(Value::as_str).map(String::from);
        let filename = input.get("filename").and_then(Value::as_str).map(String::from);

        let cwd = self.cwd.clone();
        let saved = match tokio::task::spawn_blocking(move || {
            crate::pi_agent::library::save_to_library(
                &cwd,
                content.as_deref(),
                source_path.as_deref(),
                target_dir.as_deref(),
                filename.as_deref(),
            )
        })
        .await
        {
            Ok(saved) => saved,
            Err(err) => return Ok(denied_output("save_to_library", &format!("归档任务中断：{err}"))),
        };

        match saved {
            Ok(saved) => {
                let text = format!(
                    "已归档到资料库：\n- 相对路径：{}\n- 绝对路径：{}\n- 引用链接：{}\n回复中引用该文件请直接使用上面的 giteam://file/ 链接。",
                    saved.rel_path, saved.abs_path, saved.link
                );
                Ok(text_output(text))
            }
            Err(reason) => Ok(denied_output("save_to_library", &reason)),
        }
    }
}

fn text_output(text: String) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(text))],
        details: None,
        is_error: false,
    }
}
