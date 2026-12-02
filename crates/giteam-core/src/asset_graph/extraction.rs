//! 实体目录加载与会话意图标签写回。
//!
//! 记忆沉淀由运行中的 agent 通过 `memory_write` 工具自主完成；
//! 独立抽取 worker 已移除，这里只保留查询/写回辅助。

use super::store;

/// 加载语义实体目录（供 resolve + prompt）。
/// 默认排除已废止实体（superseded_by / closed_by / status 终态），对齐
/// Graphiti「当前有效事实」视图；历史仍在图中可经边追溯。
pub fn load_entity_catalog(
    db_path: &std::path::Path,
) -> Vec<crate::asset_graph::entity::CatalogEntity> {
    use crate::asset_graph::entity::{catalog_from_node, is_retired_status, CatalogEntity};

    let Ok(db) = store::open(db_path) else {
        return Vec::new();
    };
    let Ok(mut stmt) = db.prepare(
        "SELECT type, key, label, props FROM nodes
         WHERE key LIKE 'sem:%'
           AND id NOT IN (
             SELECT DISTINCT src_id FROM edges
             WHERE type IN ('sem/superseded_by', 'sem/closed_by')
           )
         ORDER BY last_seen_ms DESC
         LIMIT 120",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |row| {
        let etype: String = row.get(0)?;
        let key: String = row.get(1)?;
        let label: String = row.get(2)?;
        let props_text: String = row.get(3)?;
        Ok((etype, key, label, props_text))
    });
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let mut out: Vec<CatalogEntity> = Vec::new();
    for row in rows.flatten() {
        let (etype, key, label, props_text) = row;
        let props: serde_json::Value =
            serde_json::from_str(&props_text).unwrap_or_else(|_| serde_json::json!({}));
        if is_retired_status(&props) {
            continue;
        }
        out.push(catalog_from_node(&etype, &key, &label, &props));
        if out.len() >= 80 {
            break;
        }
    }
    out
}

/// 将 LLM 提炼的 session_intent 写回 session/turn 的 label 与 props.intent。
pub fn apply_intent_labels(
    db: &rusqlite::Connection,
    session_key: &str,
    turn_key: Option<&str>,
    intent: &str,
) {
    let label = snippet(intent, 80);
    let _ = db.execute(
        "UPDATE nodes SET label = ?1, props = json_set(COALESCE(props, '{}'), '$.intent', ?2)
         WHERE key = ?3 AND type = 'session'",
        rusqlite::params![label, intent, session_key],
    );
    if let Some(key) = turn_key {
        let _ = db.execute(
            "UPDATE nodes SET label = ?1, props = json_set(COALESCE(props, '{}'), '$.intent', ?2)
             WHERE key = ?3 AND type = 'turn'",
            rusqlite::params![label, intent, key],
        );
    }
}

fn snippet(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    trimmed.chars().take(max_chars).collect()
}
