//! 首页消息流统一出口：系统层 agent 数据推送的落盘 + 事件通道。
//!
//! 三个生产方写同一份 JSON（`~/.giteam/curator/home-messages.json`）：
//! - `system_inspect`（系统检查 agent 的结论）；
//! - `home_notify` 工具（普通会话 agent 主动推送一条消息）；
//! - 自动化任务失败（`automation::notify` 确定性推送，零 LLM 成本）。
//!
//! 前端经 `home_messages_list` 拉取 + `giteam://home-messages-changed` 事件
//! 即时刷新（事件由 desktop 注册 `set_home_feed_hook` 发出；CLI/control 无
//! hook 时静默，前端 60s 轮询兜底）。消息只落在数据目录，不产生会话文件，
//! 不出现在任何项目里。

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};

/// 消息保留窗口：7 天前的过期清理。
const MESSAGE_TTL_MS: u64 = 7 * 86_400_000;
/// 消息条数上限：超过后丢最旧的。
const MESSAGE_CAP: usize = 50;
/// 同文案去重窗口：窗口内同来源同文案重复推送改为刷新时间戳，不新增行。
const DEDUPE_WINDOW_MS: u64 = 10 * 60_000;

/// 首页消息流的一条：一句话、来源、级别、时间；可带引用（点击跳转）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeMessage {
    pub id: String,
    pub text: String,
    /// 来源标签（会话 repo 尾段 / 「系统检查」 / 任务标题）。
    pub source: String,
    /// "info" | "warn"；warn 前端以琥珀色呈现。
    pub level: String,
    pub created_at_ms: u64,
    /// 引用清单（可选）：消息涉及的具体对象，前端渲染成可点击 chip 跳转。
    #[serde(default)]
    pub refs: Vec<HomeMessageRef>,
    /// 叠加徽章（可选，≤2）：短标签（如「任务」「审批」），前端渲染成
    /// 会话行同款的滑动折叠徽章。
    #[serde(default)]
    pub tags: Vec<String>,
    /// 报告正文（可选，markdown）：非空时前端把这条消息渲染成可打开的
    /// 阅读文档（列表行只显示 text 摘要，点开在阅读面板里渲染 markdown，
    /// 文内 `giteam://<kind>/<id>` 链接是可点击引用）。
    #[serde(default)]
    pub body: Option<String>,
    /// 报告标题（可选）：阅读面板的标题。留白给生产 agent 设计——
    /// 缺省时前端从 body 首个 `# ` 行取，再缺省用「报告」。
    #[serde(default)]
    pub title: Option<String>,
}

/// 消息引用：指向一个可跳转的对象。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HomeMessageRef {
    /// "session"（会话）| "task"（自动化任务）| "memory"（记忆条目）| "repo"（仓库）。
    pub kind: String,
    /// 目标 id：sessionId / 任务 id / 仓库路径等。
    pub id: String,
    /// chip 显示文本（会话标题 / 任务名）。
    pub label: String,
}

/// 消息流落盘路径：`<data>/curator/home-messages.json`。
fn home_messages_path() -> Option<PathBuf> {
    crate::pi_agent::default_data_dir().map(|dir| dir.join("curator").join("home-messages.json"))
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

fn read_messages_from(path: &Path) -> Vec<HomeMessage> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<HomeMessage>>(&text).unwrap_or_default()
}

fn write_messages_to(path: &Path, messages: &[HomeMessage]) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, serde_json::to_string(messages).unwrap_or_default());
}

/// 过期清理 + 上限裁剪 + 落盘 + 通知前端。
fn prune_and_write(path: &Path, messages: &[HomeMessage], timestamp: u64) {
    let cutoff = timestamp.saturating_sub(MESSAGE_TTL_MS);
    let kept: Vec<HomeMessage> = messages
        .iter()
        .filter(|message| message.created_at_ms >= cutoff)
        .take(MESSAGE_CAP)
        .cloned()
        .collect();
    write_messages_to(path, &kept);
    notify_home_feed();
}

/// 待追加的一条首页消息（生产方构造）。`title` / `body` 是留给 agent
/// 设计的留白：title 是阅读面板标题；body 是 markdown 报告正文（非空
/// 才可打开）。其余字段语义同 `HomeMessage`。
pub struct HomeMessageDraft {
    pub text: String,
    pub source: String,
    pub level: String,
    pub refs: Vec<HomeMessageRef>,
    pub tags: Vec<String>,
    pub title: Option<String>,
    pub body: Option<String>,
}

/// 追加逻辑主体（路径参数化：生产走默认目录，测试注入临时目录）。
fn append_at(path: &Path, draft: HomeMessageDraft) -> Option<HomeMessage> {
    let HomeMessageDraft {
        text,
        source,
        level,
        refs,
        tags,
        title,
        body,
    } = draft;
    let text = text.trim().to_string();
    if text.chars().count() < 2 {
        return None;
    }
    let level = if level == "warn" { "warn" } else { "info" }.to_string();
    let source = if source.trim().is_empty() { "系统" } else { source.trim() };
    let timestamp = now_ms();
    let mut messages = read_messages_from(path);

    // 去重：同来源同文案且在窗口内 → 刷新时间戳（id 不变，前端 key 稳定）。
    if let Some(existing) = messages.iter_mut().find(|message| {
        message.text == text
            && message.source == source
            && message.level == level
            && timestamp.saturating_sub(message.created_at_ms) < DEDUPE_WINDOW_MS
    }) {
        existing.created_at_ms = timestamp;
        // 引用 / 徽章 / 报告元数据以本次为准（同文案情形下内容更新）。
        existing.refs = refs;
        existing.tags = tags;
        existing.body = body;
        existing.title = title;
        let bumped = existing.clone();
        prune_and_write(path, &messages, timestamp);
        return Some(bumped);
    }

    let message = HomeMessage {
        id: format!("hm_{}", uuid::Uuid::new_v4().simple()),
        text,
        source: source.to_string(),
        level,
        created_at_ms: timestamp,
        refs,
        tags,
        body,
        title,
    };
    messages.insert(0, message.clone());
    prune_and_write(path, &messages, timestamp);
    Some(message)
}

/// 追加一条首页消息（去重 / 过期 / 上限），落盘并通知前端。返回落盘的消息。
#[must_use]
pub fn append_home_message(text: impl Into<String>, source: &str, level: &str) -> Option<HomeMessage> {
    append_home_message_with_refs(text, source, level, Vec::new())
}

/// 带引用的追加：refs 渲染为可点击 chip（跳会话 / 任务页等）。
#[must_use]
pub fn append_home_message_with_refs(
    text: impl Into<String>,
    source: &str,
    level: &str,
    refs: Vec<HomeMessageRef>,
) -> Option<HomeMessage> {
    append_home_message_full(text, source, level, refs, Vec::new(), None)
}

/// 完整追加：引用 + 叠加徽章 + 报告元数据（系统 agent 产出）。`body` 为
/// markdown 报告全文（None = 普通消息，不可打开阅读）。
#[must_use]
pub fn append_home_message_full(
    text: impl Into<String>,
    source: &str,
    level: &str,
    refs: Vec<HomeMessageRef>,
    tags: Vec<String>,
    body: Option<String>,
) -> Option<HomeMessage> {
    append_home_message_draft(HomeMessageDraft {
        text: text.into(),
        source: source.to_string(),
        level: level.to_string(),
        refs,
        tags,
        title: None,
        body,
    })
}

/// 完整草稿追加：生产方完全掌控消息元数据（含 title 留白）。
#[must_use]
pub fn append_home_message_draft(draft: HomeMessageDraft) -> Option<HomeMessage> {
    let path = home_messages_path()?;
    append_at(&path, draft)
}

/// 读当前消息流（按时间倒序，先做惰性过期清理）。无文件返回空。
#[must_use]
pub fn list_home_messages() -> Vec<HomeMessage> {
    let Some(path) = home_messages_path() else {
        return Vec::new();
    };
    let mut messages = read_messages_from(&path);
    let cutoff = now_ms().saturating_sub(MESSAGE_TTL_MS);
    let before = messages.len();
    messages.retain(|message| message.created_at_ms >= cutoff);
    if messages.len() != before {
        write_messages_to(&path, &messages);
    }
    messages.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    messages
}

/// 按 id 下线消息（系统 agent 巡检的 dismissMessages 应用）：只删命中的 id，
/// 其余经 prune 常规清理后写回并通知前端。返回实际删除条数。
pub fn remove_messages(ids: &[String]) -> usize {
    if ids.is_empty() {
        return 0;
    }
    let Some(path) = home_messages_path() else {
        return 0;
    };
    let dismissed: std::collections::HashSet<&str> =
        ids.iter().map(String::as_str).collect();
    let messages = read_messages_from(&path);
    let before = messages.len();
    let kept: Vec<HomeMessage> = messages
        .into_iter()
        .filter(|message| !dismissed.contains(message.id.as_str()))
        .collect();
    let removed = before - kept.len();
    if removed > 0 {
        prune_and_write(&path, &kept, now_ms());
    }
    removed
}

// ── 前端事件钩子：desktop 注册后，任何生产方追加消息即刻 emit ──

type HomeFeedHook = Arc<dyn Fn() + Send + Sync>;

static HOME_FEED_EVENT_HOOK: OnceLock<HomeFeedHook> = OnceLock::new();

/// Desktop 注册：追加消息时 emit `giteam://home-messages-changed`（UI_EVENT_HOOK 同模式）。
pub fn set_home_feed_hook(hook: HomeFeedHook) {
    let _ = HOME_FEED_EVENT_HOOK.set(hook);
}

fn notify_home_feed() {
    if let Some(hook) = HOME_FEED_EVENT_HOOK.get() {
        hook();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(dir: &Path) -> PathBuf {
        dir.join("curator").join("home-messages.json")
    }

    /// 测试入口：无引用无徽章的追加（以后 append_at 改签名只改这里）。
    fn push(path: &Path, text: impl Into<String>, source: &str, level: &str) -> Option<HomeMessage> {
        append_at(
            path,
            HomeMessageDraft {
                text: text.into(),
                source: source.to_string(),
                level: level.to_string(),
                refs: Vec::new(),
                tags: Vec::new(),
                title: None,
                body: None,
            },
        )
    }

    #[test]
    fn append_dedupes_within_window_and_keeps_id() {
        let dir = tempfile::tempdir().unwrap();
        let path = temp_path(dir.path());
        let first = push(&path, "依赖安全巡检连续两次失败", "系统检查", "warn").unwrap();
        let second = push(&path, "依赖安全巡检连续两次失败", "系统检查", "warn").unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(read_messages_from(&path).len(), 1);
    }

    #[test]
    fn append_different_text_adds_row_and_caps_at_50() {
        let dir = tempfile::tempdir().unwrap();
        let path = temp_path(dir.path());
        for i in 0..60 {
            push(&path, &format!("消息 {i}"), "系统检查", "info");
        }
        let list = read_messages_from(&path);
        assert_eq!(list.len(), MESSAGE_CAP);
        // 最新在前。
        assert_eq!(list[0].text, "消息 59");
    }

    #[test]
    fn rejects_short_or_blank_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = temp_path(dir.path());
        assert!(push(&path, " ", "系统", "info").is_none());
        assert!(push(&path, "好", "系统", "info").is_none());
    }

    #[test]
    fn normalizes_level_and_empty_source() {
        let dir = tempfile::tempdir().unwrap();
        let path = temp_path(dir.path());
        let message = push(&path, "有个提醒", "", "alert").unwrap();
        assert_eq!(message.level, "info");
        assert_eq!(message.source, "系统");
    }

    #[test]
    fn dedupe_window_expiry_creates_new_row() {
        let dir = tempfile::tempdir().unwrap();
        let path = temp_path(dir.path());
        let first = push(&path, "同一个提醒", "任务", "warn").unwrap();
        // 手动把已有时戳拨出窗口，再推同文案应产生新行。
        let mut messages = read_messages_from(&path);
        messages[0].created_at_ms -= DEDUPE_WINDOW_MS + 1;
        write_messages_to(&path, &messages);
        let second = push(&path, "同一个提醒", "任务", "warn").unwrap();
        assert_ne!(first.id, second.id);
        assert_eq!(read_messages_from(&path).len(), 2);
    }
}
