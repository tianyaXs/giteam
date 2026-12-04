//! `memory_write`：让当前会话的 agent 自主写入跨会话记忆图谱。
//!
//! # 背景
//! 旧架构是「turn 结束 → 独立 Stage-1 抽取 agent 发一次 LLM 请求」，
//! 每轮翻倍成本且中转并发紧张时挤压主对话。改为 agent 自主模式：
//! 主对话 agent 在回答过程中判断哪些内容值得持久化（用户偏好/重要决策/
//! 项目事实），调用本工具直接写库——一轮只发一次 LLM 请求。
//!
//! # 数据流
//! 入参 JSON → 构造 `ExtractionAnchors`（session 用 `__memory_write__` 虚拟锚点）
//! → `semantic::parse_extraction`（完整复用：confidence 门槛、evidence 校验、
//! 身份归并、quality 分档、session_intent 升格 open_task）→ `store::write_batch`
//! → session 节点 UPDATE intent/quality。
//!
//! # 审批模型
//! `ToolEffects::read()` + `InteractionRisk::Read`：只写本地记忆库
//! （`~/.giteam/memory/`），不触碰用户工作区文件；与 asset_* 只读工具同一
//! 免审批队列，避免打断对话流。

use async_trait::async_trait;
use pi::sdk::{Result, Tool, ToolOutput, ToolUpdate};
use pi::tools::ToolEffects;
use serde_json::Value;
use std::path::PathBuf;

pub struct MemoryWriteTool {
    repo_root: PathBuf,
}

impl MemoryWriteTool {
    #[must_use]
    pub fn new(repo_root: PathBuf) -> Self {
        Self { repo_root }
    }
}

#[async_trait]
impl Tool for MemoryWriteTool {
    fn name(&self) -> &str {
        "memory_write"
    }

    fn label(&self) -> &str {
        "MemoryWrite"
    }

    fn description(&self) -> &str {
        "Persist durable cross-session memory (repo-level knowledge graph). Call ONLY when the \
         user states a lasting preference, a key project decision/fact, or an unresolved task \
         worth remembering — NOT for social chatter, transient status, or content already in \
         GITEAM.md/AGENTS.md. Provide entities (typed: decision/feature/module/tech_concept/\
         error_pattern/api/tradeoff/open_task) with verbatim evidence from this conversation, \
         typed relations linking them, and ALWAYS a short session_intent title (≤40 chars, \
         user's language). Idempotent; same concepts merge into existing nodes."
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "entities": {
                    "type": "array",
                    "description": "要记住的实体（0-10 条；无则空数组）",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": {
                                "type": "string",
                                "enum": [
                                    "decision", "feature", "module", "tech_concept",
                                    "error_pattern", "api", "tradeoff", "open_task"
                                ]
                            },
                            "title": {"type": "string", "description": "人类可读名称（非 slug）"},
                            "confidence": {"type": "number", "description": "0.0-1.0"},
                            "evidence": {"type": "string", "description": "对话原文逐字引用（≤100 字符，必填）"},
                            "chose": {"type": "string", "description": "decision 类型：选择了什么"},
                            "rejected": {"type": "string", "description": "decision 类型：放弃了什么"},
                            "because": {"type": "string", "description": "decision 类型：理由"}
                        },
                        "required": ["type", "title", "confidence", "evidence"]
                    }
                },
                "relations": {
                    "type": "array",
                    "description": "实体间关系（如 decided/rationale/implements/located_in/affects/pattern_of/involves/supersedes/closes）",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string"},
                            "subject": {"type": "string", "description": "实体 slug/title 或文件路径或 session"},
                            "object": {"type": "string"}
                        },
                        "required": ["type", "subject", "object"]
                    }
                },
                "session_intent": {
                    "type": "string",
                    "description": "本会话的短标题（≤40 字符，用户语言）；即使无实体也应提供"
                }
            },
            "required": ["session_intent"]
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
        let session_intent = input
            .get("session_intent")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        if session_intent.chars().count() < 2 {
            return Ok(text_output("缺少 session_intent（会话标题）。".into()));
        }

        let Some(db_path) = crate::pi_agent::memory_db_path_for_repo(&self.repo_root) else {
            return Ok(text_output("记忆库不可用（无法解析数据目录）。".into()));
        };

        // 虚拟锚点：写库走完整 parse_extraction 校验链，但不绑定具体 turn 节点。
        let now_ms: u64 = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or_default();
        let session_key = crate::asset_graph::store::node_id("session", "__memory_write__");
        let anchors = crate::asset_graph::semantic::ExtractionAnchors {
            session_key,
            turn_key: None,
            file_keys: Vec::new(),
            timestamp_ms: now_ms,
            session_id: "__memory_write__".to_string(),
            run_id: "__memory_write__".to_string(),
            sequence: 0,
            event_id: format!("memory-write-{now_ms}"),
            // memory_write 的 evidence 是 agent 从当前对话摘录的原文；无固定
            // source_text 可比对 → 空串 = 不强制逐字校验（evidence_supported
            // 对空源直接放行），仍要求非空 evidence 字段本身。
            source_text: String::new(),
        };

        // 入参 → 抽取器统一 schema（复用 parse_extraction 全部守卫）。
        let summary = serde_json::json!({
            "session_intent": session_intent,
            "quality": "medium",
            "priority": "normal",
            "entities": input.get("entities").cloned().unwrap_or(Value::Array(Vec::new())),
            "relations": input.get("relations").cloned().unwrap_or(Value::Array(Vec::new())),
        });
        let catalog = crate::asset_graph::extraction::load_entity_catalog(&db_path);
        let extraction = crate::asset_graph::semantic::parse_extraction(
            &summary.to_string(),
            &anchors,
            &catalog,
        );

        let db = match crate::asset_graph::store::open(&db_path) {
            Ok(db) => db,
            Err(error) => {
                return Ok(text_output(format!("记忆库打开失败：{error}")));
            }
        };

        // 写 session/turn 标题（若为本会话首次写）。注意 session_key 用虚拟锚点
        // ——session_id 为 "__memory_write__" 时 node_id 是固定值，不会被真实
        // 会话命中；这里只写 intent 标题到 session 节点（若存在）。
        if let Some(intent) = extraction
            .intent
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            crate::asset_graph::extraction::apply_intent_labels(
                &db,
                &anchors.session_key,
                None,
                intent,
            );
        }

        let mut wrote_entities = 0usize;
        let mut wrote_relations = 0usize;
        if extraction.should_write_semantics() && !extraction.batch.is_empty() {
            if let Err(error) = crate::asset_graph::store::write_batch(&db, &extraction.batch) {
                return Ok(text_output(format!("记忆写入失败：{error}")));
            }
            wrote_entities = extraction.entity_count;
            wrote_relations = extraction.relation_count;
        }

        if wrote_entities == 0 && wrote_relations == 0 {
            return Ok(text_output(
                "已记录会话标题；未写入实体（低置信/证据缺失/类型不符）。".into(),
            ));
        }
        Ok(text_output(format!(
            "已写入记忆：{wrote_entities} 个实体、{wrote_relations} 条关系；会话标题「{session_intent}」。"
        )))
    }
}

fn text_output(text: String) -> ToolOutput {
    ToolOutput {
        content: vec![pi::sdk::ContentBlock::Text(pi::sdk::TextContent::new(text))],
        details: None,
        is_error: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn requires_session_intent() {
        let tool = MemoryWriteTool::new(std::env::temp_dir());
        let out = tool
            .execute("t", serde_json::json!({}), None)
            .await
            .unwrap();
        assert!(out
            .content
            .first()
            .and_then(|c| match c {
                pi::sdk::ContentBlock::Text(t) => Some(t.text.as_str()),
                _ => None,
            })
            .unwrap()
            .contains("session_intent"));
    }
}
