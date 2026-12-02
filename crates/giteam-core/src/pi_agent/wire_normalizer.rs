//! 出站 wire 规范化：连续 user 消息合并（strict role-alternation 中转兼容）。
//!
//! # 背景
//! 新会话第一轮的持久上下文是 `[system, user(runtime_context Custom), user(正文)]`。
//! 直连 provider 允许连续 user，但中转（Claude 账号池渠道等）要求 role 交替，
//! 合并时只保留第一条——真正的问题被丢掉，模型只能对着 runtime context 答非所问。
//!
//! # 修复
//! pi 只读依赖，无法改其出站转换；但 pi 在每个 JSON-body provider 路由上公开
//! `StreamOptions.before_provider_request` 钩子（`pi::provider::BeforeProviderRequestHook`），
//! 允许在发送前重写请求体（校验失败自动 fail-open 原请求）。
//!
//! 这里在 hook 层做规范化：遍历 `messages` 数组，把 `giteam.runtime_context`
//! Custom 消息（wire 上即 user role）的文本并入**下一条 user** 的文本前缀
//! （`<runtime_context>` 围栏，与 `strip_runtime_context` 兼容），并从数组删除该条。
//! 落盘历史仍是持久 Custom（UI/标题/抽取路径不变），只影响出站投影。
//!
//! # 安装
//! 每次 prompt 前通过 `agent.stream_options_mut()` 安装（pi 切换模型重建 provider /
//! StreamOptions 每次新建，都需重装；安装幂等，直接覆盖）。

use pi::provider::BeforeProviderRequestHook;

/// 从 user wire 消息提取首段 text（兼容 string / blocks 两种形态）。
fn first_user_text(msg: &serde_json::Value) -> Option<String> {
    let content = msg.get("content")?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let blocks = content.as_array()?;
    for block in blocks {
        if block.get("type").and_then(serde_json::Value::as_str) == Some("text") {
            if let Some(text) = block.get("text").and_then(serde_json::Value::as_str) {
                return Some(text.to_string());
            }
        }
    }
    None
}

/// 构造出站规范化钩子。
#[must_use]
pub fn wire_normalizer_hook() -> BeforeProviderRequestHook {
    BeforeProviderRequestHook::new(|event| {
        Box::pin(async move { normalize_wire_user_roles(event.payload) })
    })
}

/// 确保 agent 出站请求已安装规范化钩子。
pub fn ensure_wire_normalizer(agent: &mut pi::sdk::Agent) {
    agent
        .stream_options_mut()
        .before_provider_request
        .replace(wire_normalizer_hook());
}

/// 出站 `messages` 数组规范化：合并 runtime_context → 下一条 user。
///
/// 只有实际发生变化时才返回 `Some`；否则返回 `None` 保持原请求（零成本直连）。
#[must_use]
pub fn normalize_wire_user_roles(payload: serde_json::Value) -> Option<serde_json::Value> {
    let mut body = payload;
    let messages = body.get_mut("messages")?.as_array_mut()?;
    let runtime_indices: Vec<usize> = messages
        .iter()
        .enumerate()
        .filter(|(_, msg)| {
            msg.get("role").and_then(serde_json::Value::as_str) == Some("user")
                && msg
                    .get("content")
                    .and_then(|c| {
                        c.as_str().or_else(|| {
                            c.as_array()
                                .and_then(|blocks| blocks.first())
                                .and_then(|b| b.get("text"))
                                .and_then(serde_json::Value::as_str)
                        })
                    })
                    .is_some_and(|text| text.contains("# Runtime Context"))
        })
        .map(|(idx, _)| idx)
        .collect();
    if runtime_indices.is_empty() {
        return None;
    }
    // 逐条合并：runtime_context 文本并入下一条 user 的文本前缀。
    let mut consumed: std::collections::HashSet<usize> = std::collections::HashSet::new();
    let mut changed = false;
    for idx in runtime_indices {
        if consumed.contains(&idx) {
            continue;
        }
        // 找紧随其后的第一条 user（tool/assistant 间隔理论上不存在——持久 Custom
        // 写在 turn 边界，其后必是用户正文；防御式跳过 assistant/tool）。
        let mut target = None;
        for j in (idx + 1)..messages.len() {
            if messages[j].get("role").and_then(serde_json::Value::as_str) == Some("user") {
                target = Some(j);
                break;
            }
            if matches!(
                messages[j].get("role").and_then(serde_json::Value::as_str),
                Some("assistant") | Some("tool")
            ) {
                break;
            }
        }
        let Some(target_idx) = target else {
            continue;
        };
        let Some(runtime_text) = first_user_text(&messages[idx]) else {
            continue;
        };
        let fenced = format!("<runtime_context>\n{runtime_text}\n</runtime_context>");
        let target_msg = &mut messages[target_idx];
        if let Some(text) = target_msg.get_mut("content") {
            if let Some(existing) = text.as_str().map(str::to_string) {
                *text = serde_json::Value::String(format!("{fenced}\n\n{existing}"));
                changed = true;
            } else if let Some(blocks) = text.as_array_mut() {
                if let Some(first_block) = blocks.first_mut() {
                    if first_block.get("type").and_then(serde_json::Value::as_str) == Some("text") {
                        if let Some(t) = first_block.get_mut("text") {
                            if let Some(existing) = t.as_str().map(str::to_string) {
                                *t = serde_json::Value::String(format!("{fenced}\n\n{existing}"));
                                changed = true;
                            }
                        }
                    }
                }
                if !changed {
                    // blocks 无 text 首块（如 image-only）：插一个文本块在前。
                    blocks.insert(0, serde_json::json!({"type": "text", "text": fenced}));
                    changed = true;
                }
            }
        }
        if changed {
            consumed.insert(idx);
        }
    }
    if consumed.is_empty() {
        return None;
    }
    // 删除已合并的 runtime 条目（从后往前，索引稳定）。
    if let Some(arr) = body
        .get_mut("messages")
        .and_then(serde_json::Value::as_array_mut)
    {
        let mut idxs: Vec<usize> = consumed.into_iter().collect();
        idxs.sort_unstable_by(|a, b| b.cmp(a));
        for idx in idxs {
            arr.remove(idx);
        }
    }
    Some(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn merges_consecutive_user_and_drops_runtime_entry() {
        let payload = json!({
            "model": "claude-x",
            "messages": [
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "# Runtime Context\nsandbox info"},
                {"role": "user", "content": "北京天气"}
            ]
        });
        let out = normalize_wire_user_roles(payload).expect("should rewrite");
        let messages = out["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(
            messages[1]["content"]
                .as_str()
                .unwrap()
                .contains("北京天气"),
            true
        );
        assert_eq!(
            messages[1]["content"]
                .as_str()
                .unwrap()
                .starts_with("<runtime_context>"),
            true
        );
    }

    #[test]
    fn handles_blocks_form_and_no_runtime_passthrough() {
        let blocks_payload = json!({
            "messages": [
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "# Runtime Context\nx"},
                {"role": "user", "content": [
                    {"type": "text", "text": "hi"},
                    {"type": "image_url", "image_url": {"url": "data:..."}}
                ]}
            ]
        });
        let out = normalize_wire_user_roles(blocks_payload).expect("should rewrite");
        let first = &out["messages"][1]["content"][0];
        assert_eq!(first["text"].as_str().unwrap().contains("hi"), true);

        let plain = json!({"messages": [
            {"role": "user", "content": "直接问题"}
        ]});
        assert!(normalize_wire_user_roles(plain).is_none());
    }
}
