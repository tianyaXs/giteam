//! 系统检查 agent：基于应用数据产出首页消息的系统层 agent。
//!
//! 与首页策展 agent（desktop `curate.rs`）同构：起一个**无工具** subagent
//! 会话（`session_kind = "subagent"`，repo/会话目录都在数据目录 `~/.giteam`
//! ——系统目录，**不产生在项目里**），喂一份确定性系统简报，让模型产出少量
//! 值得用户注意的消息，写入首页消息流（`home_messages` 统一出口）。
//!
//! # 主动设置（隐私边界）
//! 「主动」总开关（`proactive::ProactiveSettings.enabled`）关闭时本模块整体
//! 不工作（spawn 直接 no-op）；四个数据源开关逐项授权——未授权的段不进
//! 简报（agent 看不到未授权的数据，自然不会据其推消息）。
//!
//! # 消息引用
//! 简报条目带 id（`[task:xxx] 标题`），允许模型在消息里附 `refs`——前端把
//! 引用渲染成可点击 chip，跳对应会话 / 任务页。refs 只接受简报中出现过的
//! id 形状，kind 白名单校验。
//!
//! # 触发通道与兜底
//! - `system_check` 工具：任何普通会话的 agent 可点火（异步、免审批）；
//! - desktop 命令 `system_inspect_run` / 前端主动调度 / 失败联动。
//! 全部走 `spawn_system_inspect`：独立线程 + 独立 runtime，原子防并发。
//! LLM 不可用 / 解析失败时退化为确定性推送（失败任务计数 + task 引用）。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Deserialize;

use super::home_messages::{self, HomeMessageRef};
use super::{PiAgentService, PiSessionConfig};
use super::proactive::{load_proactive_settings, ProactiveSources};

/// 首页会话排序建议（系统 agent 巡检产物之一）：把某个会话提到前面。
/// 序列化 camelCase 与前端 `CurateSuggestion` / latest-curation.json 兼容。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurateSuggestion {
    /// 指向简报里的会话（[session:id] 的 id）。
    pub session_id: String,
    /// 为何此刻值得看（一句话，用户的语言）。
    #[serde(default)]
    pub reason: String,
    /// 排序权重：1.0 中性，越大越靠前（与后端 relevance 相乘）。
    #[serde(default)]
    pub boost: f32,
}

/// 系统巡检的排序产物落盘：latest-curation.json 的统一形状（前端被动轮询读）。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CurationSnapshot {
    suggestions: Vec<CurateSuggestion>,
    used_agent: bool,
    generated_at_ms: u64,
}

/// 排序产物落盘路径（与消息流同区：`<data>/curator/latest-curation.json`）。
fn latest_curation_path() -> Option<std::path::PathBuf> {
    super::default_data_dir().map(|dir| dir.join("curator").join("latest-curation.json"))
}

/// 防并发：同一时刻只跑一个检查会话。
static SYSTEM_INSPECT_RUNNING: AtomicBool = AtomicBool::new(false);

/// 提醒 hint 暂存（system_check 工具 / 命令传入，下一轮检查取走进简报）。
static SYSTEM_INSPECT_HINT: Mutex<Option<String>> = Mutex::new(None);

/// 异步点火系统检查（fire-and-forget）。已在跑或主动开关关闭返回 false。
/// `hint`：普通会话经 system_check 传来的提醒上下文（一句话，进本轮简报）。
/// 独立线程 + current_thread runtime：不依赖调用方 runtime（工具执行线程 /
/// tauri worker / control server 均可安全调用）。
pub fn spawn_system_inspect(hint: Option<String>) -> bool {
    // 主动总开关：关闭时系统 agent 完全不自主工作（手动点火也拒绝）。
    if !load_proactive_settings().enabled {
        return false;
    }
    if let Ok(mut slot) = SYSTEM_INSPECT_HINT.lock() {
        // 最近一次 hint 优先（覆盖旧的；已在跑时下一轮仍能取到）。
        *slot = hint;
    }
    if SYSTEM_INSPECT_RUNNING.swap(true, Ordering::AcqRel) {
        return false;
    }
    save_last_inspect_at();
    std::thread::spawn(|| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build();
        if let Ok(runtime) = runtime {
            runtime.block_on(run_system_inspect());
        }
        SYSTEM_INSPECT_RUNNING.store(false, Ordering::Release);
    });
    true
}

/// 同步跑一轮系统检查（阻塞直到消息落盘）。`spawn_system_inspect` 的线程体；
/// 也可由调用方在自己的 runtime 里直接 await。
pub async fn run_system_inspect() -> Vec<home_messages::HomeMessage> {
    let sources = load_proactive_settings().sources;
    // 取走本次提醒 hint（如有）。
    let hint = std::sync::Mutex::lock(&SYSTEM_INSPECT_HINT)
        .ok()
        .and_then(|mut slot| slot.take());
    // 会话段在 async 上下文直接拉取（嵌套 block_on 会 panic）；拿不到传 None。
    let sessions = PiAgentService::global().list_sessions().await.ok();
    let brief = build_system_brief(&sources, sessions.as_deref(), hint.as_deref());
    // 模型锚点：跟随最近主会话在用的 provider/model。None 时 pi 落到内置默认
    // （openai/gpt-5.5），官方 OpenAI provider 通常没凭据 → 每轮检查 401 空转。
    let model_hint = sessions.as_deref().and_then(|sessions| {
        sessions
            .iter()
            .find(|session| {
                session.session_kind == "primary"
                    && !session.provider.trim().is_empty()
                    && !session.model.trim().is_empty()
            })
            .map(|session| (session.provider.clone(), session.model.clone()))
    });
    let result = run_inspect_agent(&brief, model_hint).await;
    // 首页排序（原「策展」维度）：suggestions 经白名单校验后写统一出口
    // latest-curation.json，前端被动轮询读取。空 = 本轮不调整排序，
    // 不覆盖旧文件（保留上次的排序建议）。
    if let Some(output) = result.as_ref() {
        let valid_ids: std::collections::HashSet<&str> = sessions
            .as_deref()
            .map(|sessions| {
                sessions
                    .iter()
                    .filter(|session| session.session_kind == "primary")
                    .map(|session| session.session_id.as_str())
                    .collect()
            })
            .unwrap_or_default();
        let suggestions = sanitize_suggestions(&output.suggestions, &valid_ids);
        if !suggestions.is_empty() {
            save_curation_snapshot(&suggestions);
        }
        // 会话标题重写：主题总结直接覆盖 catalog 标题（与排序同源白名单）。
        // 写入即持久化；前端靠既有 60s 轮询自然刷新，不额外发事件。
        for suggestion in sanitize_session_titles(&output.session_titles, &valid_ids) {
            PiAgentService::global().set_session_title(&suggestion.session_id, &suggestion.title);
        }
        // 消息下线：过时（已处理/已失效）或与新报告内容重复的旧消息退场。
        // 白名单 = 当前消息流的 id；先下线再 append 本轮新消息。
        let feed = home_messages::list_home_messages();
        let feed_ids: std::collections::HashSet<&str> =
            feed.iter().map(|message| message.id.as_str()).collect();
        let dismissed = sanitize_dismiss_messages(&output.dismiss_messages, &feed_ids);
        if !dismissed.is_empty() {
            home_messages::remove_messages(&dismissed);
        }
    }

    let mut messages = match result {
        Some(output) if !output.messages.is_empty() => output
            .messages
            .into_iter()
            .take(5)
            .filter_map(|item| {
                let text = item.text.trim().to_string();
                (text.chars().count() >= 2).then_some(item)
            })
            .collect::<Vec<_>>(),
        // 解析失败 / agent 失败：确定性兜底（不依赖模型可用性）。
        _ => fallback_messages(&brief),
    };

    // messages 数组顺序 = 重要度顺序（模型产出约定）：append 是 insert(0)
    // 最新在前，故倒序 append 让数组头部排最前。
    messages.reverse();
    let mut appended = Vec::with_capacity(messages.len());
    for item in messages {
        let refs = sanitize_refs(item.refs);
        let tags = sanitize_tags(item.tags);
        let message = home_messages::append_home_message_draft(home_messages::HomeMessageDraft {
            text: item.text,
            source: "系统检查".to_string(),
            level: item.level,
            refs,
            tags,
            // 报告留白：值得展开的检查项带 markdown 报告（可打开阅读）。
            title: sanitize_title(item.title),
            body: sanitize_report(item.report),
        });
        if let Some(message) = message {
            appended.push(message);
        }
    }
    appended
}

// ── 系统简报（确定性数据组装，零 LLM 成本；段落由数据源开关决定）──

/// 检查简报：只组装已授权的段。条目带 `[kind:id]` 前缀供模型输出引用。
/// `sessions` 为最近会话摘要（None = 拉取失败或调用方未提供，按无会话处理）；
/// `hint` 为普通会话经 system_check 传来的提醒上下文（如有）。
fn build_system_brief(
    sources: &ProactiveSources,
    sessions: Option<&[super::PiSessionSummary]>,
    hint: Option<&str>,
) -> String {
    let mut lines: Vec<String> = Vec::new();

    // 提醒上下文放最前：普通会话认为值得系统看的点（系统 agent 自行判断采纳）。
    if let Some(hint) = hint.map(str::trim).filter(|hint| !hint.is_empty()) {
        lines.push(format!("会话提醒（普通会话请求关注）：{hint}"));
    }

    // 创办的任务：计数 + 逐条（带 id 供引用）。
    let tasks = collect_automation_tasks();
    if sources.tasks {
        let enabled = tasks.iter().filter(|task| task.enabled).count();
        let paused = tasks.len() - enabled;
        if tasks.is_empty() {
            lines.push("自动化任务：还没有创建任何任务。".to_string());
        } else {
            lines.push(format!(
                "自动化任务（[task:id] 标题）：共 {} 个（启用 {enabled}，暂停 {paused}）。",
                tasks.len()
            ));
            for task in tasks.iter().take(10) {
                let status = if task.last_status.as_deref() == Some("failure") {
                    "，最近一次运行失败"
                } else if task.last_status.as_deref() == Some("success") {
                    "，最近一次运行成功"
                } else {
                    ""
                };
                lines.push(format!(
                    "- [task:{}] {}（{}{}{status}）",
                    task.id,
                    task.title,
                    if task.enabled { "启用" } else { "暂停" },
                    task.schedule_kind.as_str(),
                ));
            }
        }
    } else {
        lines.push("自动化任务：（用户未授权查看）。".to_string());
    }

    // 操作记录：失败任务最近的运行错误（activity 授权）。
    if sources.activity {
        let failed: Vec<&AutomationTaskLike> = tasks
            .iter()
            .filter(|task| task.last_status.as_deref() == Some("failure"))
            .take(3)
            .collect();
        if failed.is_empty() {
            lines.push("操作记录：最近无失败运行。".to_string());
        } else {
            lines.push("操作记录（最近失败运行）：".to_string());
            for task in failed {
                if let Some(error) = last_run_error(&task.id) {
                    let short: String = error.chars().take(120).collect();
                    lines.push(format!("- [task:{}] {}：{short}", task.id, task.title));
                } else {
                    lines.push(format!("- [task:{}] {}：（无错误详情）", task.id, task.title));
                }
            }
        }
    } else {
        lines.push("操作记录：（用户未授权查看）。".to_string());
    }

    // 会话：最近会话标题 + 主题摘录（sessions 授权；摘录取自资产图谱的
    // 会话意图——首条用户消息截短，不含完整内容）。
    if sources.sessions {
        let intents = session_intents();
        let session_lines = sessions
            .map(|sessions| session_lines(sessions, &intents))
            .unwrap_or_default();
        if session_lines.is_empty() {
            lines.push("最近会话：暂无。".to_string());
        } else {
            lines.push("最近会话（[session:id] 标题）：".to_string());
            lines.extend(session_lines);
        }
    } else {
        lines.push("最近会话：（用户未授权查看）。".to_string());
    }

    // 记忆：各注册仓库的未闭环事项 / 近期意图（memory 授权）。
    if sources.memory {
        let memory_lines = memory_lines();
        if memory_lines.is_empty() {
            lines.push("记忆：暂未积累未闭环事项。".to_string());
        } else {
            lines.push("记忆（未闭环事项 / 近期意图，[repo:path] 归属）：".to_string());
            lines.extend(memory_lines);
        }
    } else {
        lines.push("记忆：（用户未授权查看）。".to_string());
    }

    // 当前消息流：系统 agent 自己的产出物（管理判断不受数据源授权约束）——
    // 哪些消息过时 / 重复该退场，由本轮巡检基于此段决定。
    let feed = home_messages::list_home_messages();
    if feed.is_empty() {
        lines.push("当前消息流：空。".to_string());
    } else {
        lines.push("当前消息流（[message:id] 摘要，最新在前）：".to_string());
        for message in feed.iter().take(10) {
            let title_or_text = message
                .title
                .as_deref()
                .map(str::trim)
                .filter(|title| !title.is_empty())
                .unwrap_or(message.text.as_str());
            let short: String = title_or_text.chars().take(40).collect();
            lines.push(format!(
                "- [message:{}]（{}）{short}",
                message.id,
                relative_time(message.created_at_ms),
            ));
        }
    }

    lines.join("\n")
}

/// 相对时间（巡检简报用）：刚刚 / N 分钟前 / N 小时前 / N 天前。
fn relative_time(timestamp_ms: u64) -> String {
    let minutes = home_messages::now_ms().saturating_sub(timestamp_ms) / 60_000;
    if minutes < 1 {
        "刚刚".to_string()
    } else if minutes < 60 {
        format!("{minutes} 分钟前")
    } else if minutes < 60 * 48 {
        format!("{} 小时前", minutes / 60)
    } else {
        format!("{} 天前", minutes / (60 * 24))
    }
}

/// automation 任务的最小形状（测试可注入）。
struct AutomationTaskLike {
    id: String,
    title: String,
    enabled: bool,
    schedule_kind: String,
    last_status: Option<String>,
}

/// 读自动化任务清单（store 不可用返回空）。
fn collect_automation_tasks() -> Vec<AutomationTaskLike> {
    let Some(path) = crate::automation::default_db_path() else {
        return Vec::new();
    };
    let Ok(store) = crate::automation::AutomationStore::open(&path) else {
        return Vec::new();
    };
    let Ok(tasks) = store.list_tasks(crate::automation::TaskFilter::All, None) else {
        return Vec::new();
    };
    tasks
        .into_iter()
        .take(20)
        .map(|task| AutomationTaskLike {
            id: task.id,
            title: task.title,
            enabled: task.enabled,
            schedule_kind: task.schedule_kind.as_str().to_string(),
            last_status: task.last_status,
        })
        .collect()
}

/// 某任务最近一次失败运行的错误描述。
fn last_run_error(task_id: &str) -> Option<String> {
    let Some(path) = crate::automation::default_db_path() else {
        return None;
    };
    let Ok(store) = crate::automation::AutomationStore::open(&path) else {
        return None;
    };
    let Ok(runs) = store.list_runs(task_id, 3) else {
        return None;
    };
    runs.iter()
        .find(|run| run.error_message.is_some())
        .and_then(|run| run.error_message.clone())
        .or_else(|| runs.first().and_then(|run| run.summary.clone()))
}

/// 最近会话行（primary 会话，限 8 条；会话摘要由调用方在 async 上下文拉取）。
fn session_lines(sessions: &[super::PiSessionSummary], intents: &std::collections::HashMap<String, String>) -> Vec<String> {
    let mut lines = Vec::new();
    for session in sessions
        .iter()
        .filter(|session| session.session_kind == "primary")
        .take(8)
    {
        let title = session.title.as_deref().unwrap_or("未命名会话");
        let repo = session
            .repo_path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("未知仓库");
        let theme = intents
            .get(&session.session_id)
            .map(|intent| {
                let short: String = intent.chars().take(60).collect();
                format!("，主题：{short}")
            })
            .unwrap_or_default();
        lines.push(format!(
            "- [session:{}] {title}（{repo}，更新于 {}{theme}）",
            session.session_id, session.updated_at_ms
        ));
    }
    lines
}

/// 会话主题摘录表（sessionId → 意图）：来自注册仓库资产图谱的会话节点
/// （首条用户消息截短 / LLM 提炼意图）。供简报会话段与标题总结做输入。
fn session_intents() -> std::collections::HashMap<String, String> {
    let Some(data_dir) = super::default_data_dir() else {
        return std::collections::HashMap::new();
    };
    let mut intents = std::collections::HashMap::new();
    for repo_path in registered_repo_paths(&data_dir).iter().take(6) {
        let Ok(graph) = crate::asset_graph::AssetGraph::open(std::path::Path::new(repo_path)) else {
            continue;
        };
        for session in graph.query().recent_sessions(30) {
            if !session.session_id.is_empty() && !session.intent.is_empty() {
                intents.insert(session.session_id, session.intent);
            }
        }
    }
    intents
}

/// 记忆行：注册仓库的未闭环事项 + 近期意图（容错：读不到仓库表则返回空）。
fn memory_lines() -> Vec<String> {
    let Some(data_dir) = super::default_data_dir() else {
        return Vec::new();
    };
    let repo_paths = registered_repo_paths(&data_dir);
    let mut lines = Vec::new();
    for repo_path in repo_paths.iter().take(6) {
        let Ok(graph) = crate::asset_graph::AssetGraph::open(std::path::Path::new(repo_path)) else {
            continue;
        };
        let query = graph.query();
        let repo_name = std::path::Path::new(repo_path)
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(repo_path);
        for hit in query.open_loops(3) {
            lines.push(format!("- [repo:{repo_path}] {repo_name}：{}", hit.label));
        }
        for session in query.recent_sessions(2) {
            if !session.intent.is_empty() {
                lines.push(format!("- [repo:{repo_path}] {repo_name}：最近在弄 {}", session.intent));
            }
        }
    }
    lines.truncate(12);
    lines
}

/// 注册仓库路径列表（读 desktop 的 client.db repositories 表；容错）。
fn registered_repo_paths(data_dir: &std::path::Path) -> Vec<String> {
    let Ok(conn) = rusqlite::Connection::open(data_dir.join("client.db")) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare("SELECT path FROM repositories ORDER BY added_at_ms DESC") else {
        return Vec::new();
    };
    stmt.query_map([], |row| row.get::<_, String>(0))
        .ok()
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>().ok())
        .unwrap_or_default()
}

// ── 检查会话（策展 agent 同构：无工具 subagent，会话落系统目录）──

/// 检查 agent 输出的一条消息（未知字段忽略）。`title` / `report` 是留白：
/// 值得展开的消息给 markdown 报告（可打开阅读），一句话说得清的就纯通知。
#[derive(Debug, Clone, Deserialize, PartialEq)]
struct InspectMessage {
    #[serde(default)]
    text: String,
    #[serde(default)]
    level: String,
    #[serde(default)]
    refs: Vec<HomeMessageRef>,
    /// 叠加徽章（短标签，如「任务」「审批」），前端渲染成滑动折叠徽章。
    #[serde(default)]
    tags: Vec<String>,
    /// 报告标题（agent 自拟）；与 report 成对出现。
    #[serde(default)]
    title: Option<String>,
    /// markdown 报告全文（可打开阅读）；缺省 = 纯通知，不可打开。
    #[serde(default)]
    report: Option<String>,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct InspectOutput {
    #[serde(default)]
    messages: Vec<InspectMessage>,
    /// 消息下线：简报「当前消息流」段里 [message:id] 的 id——过时（已处理 /
    /// 已失效）或与新报告内容重复的旧消息，agent 判断后让它们退场。
    #[serde(default)]
    dismiss_messages: Vec<String>,
    /// 首页排序：此刻最值得用户看的会话次序（可选，会话授权时才有输入）。
    #[serde(default)]
    suggestions: Vec<CurateSuggestion>,
    /// 会话标题重写：把跑题 / 不达意的会话标题总结成主题标题（可选）。
    #[serde(default)]
    session_titles: Vec<SessionTitleSuggestion>,
}

/// 会话标题重写建议（系统 agent 巡检产物之一）。
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionTitleSuggestion {
    /// 简报「最近会话」段里 [session:id] 的 id。
    session_id: String,
    /// 总结出的主题标题（用户语言，简短）。
    title: String,
}

/// 引用白名单：kind 限定 + id/label 非空 + 条数上限。
fn sanitize_refs(refs: Vec<HomeMessageRef>) -> Vec<HomeMessageRef> {
    refs.into_iter()
        .filter(|reference| {
            matches!(reference.kind.as_str(), "session" | "task" | "memory" | "repo")
                && !reference.id.trim().is_empty()
                && !reference.label.trim().is_empty()
        })
        .take(3)
        .collect()
}

/// 徽章白名单：非空、≤8 字、去重、≤2 个。
fn sanitize_tags(tags: Vec<String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag.trim().to_string();
        if tag.is_empty() || tag.chars().count() > 8 || kept.contains(&tag) {
            continue;
        }
        kept.push(tag);
        if kept.len() >= 2 {
            break;
        }
    }
    kept
}

/// 标题白名单：trim、非空、≤40 字。
fn sanitize_title(title: Option<String>) -> Option<String> {
    title
        .map(|title| title.trim().to_string())
        .filter(|title| !title.is_empty())
        .map(|title| title.chars().take(40).collect())
}

/// 报告白名单：trim、非空、上限 10_000 字（防失控输出）。
fn sanitize_report(report: Option<String>) -> Option<String> {
    report
        .map(|report| report.trim().to_string())
        .filter(|report| !report.is_empty())
        .map(|report| report.chars().take(10_000).collect())
}

/// 排序建议白名单：只接受简报里出现过的 sessionId，boost 钳到 0~2，≤8 条。
fn sanitize_suggestions(
    suggestions: &[CurateSuggestion],
    valid_ids: &std::collections::HashSet<&str>,
) -> Vec<CurateSuggestion> {
    let mut seen = std::collections::HashSet::new();
    suggestions
        .iter()
        .filter(|suggestion| {
            valid_ids.contains(suggestion.session_id.as_str())
                && seen.insert(suggestion.session_id.clone())
        })
        .take(8)
        .map(|suggestion| CurateSuggestion {
            session_id: suggestion.session_id.clone(),
            reason: suggestion.reason.chars().take(80).collect(),
            boost: suggestion.boost.clamp(0.0, 2.0),
        })
        .collect()
}

/// 标题重写白名单：只接受简报里的 primary 会话，标题 trim 非空 ≤30 字，≤8 条。
fn sanitize_session_titles(
    suggestions: &[SessionTitleSuggestion],
    valid_ids: &std::collections::HashSet<&str>,
) -> Vec<SessionTitleSuggestion> {
    let mut seen = std::collections::HashSet::new();
    suggestions
        .iter()
        .filter(|suggestion| {
            valid_ids.contains(suggestion.session_id.as_str())
                && seen.insert(suggestion.session_id.clone())
        })
        .take(8)
        .map(|suggestion| SessionTitleSuggestion {
            session_id: suggestion.session_id.clone(),
            title: suggestion.title.trim().chars().take(30).collect(),
        })
        .filter(|suggestion| !suggestion.title.is_empty())
        .collect()
}

/// 排序产物落盘统一出口（写失败不影响本轮消息推送）。
fn save_curation_snapshot(suggestions: &[CurateSuggestion]) {
    let Some(path) = latest_curation_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let snapshot = CurationSnapshot {
        suggestions: suggestions.to_vec(),
        used_agent: true,
        generated_at_ms: home_messages::now_ms(),
    };
    let _ = std::fs::write(path, serde_json::to_string(&snapshot).unwrap_or_default());
}

/// 跑一轮无工具检查会话；返回解析输出（消息 + 记忆排序建议）。
/// `model_hint`：用户当前在用的 provider/model（检查 agent 跟随主会话模型）。
/// 任何失败返回 None（走兜底）。
async fn run_inspect_agent(brief: &str, model_hint: Option<(String, String)>) -> Option<InspectOutput> {
    let data_dir = super::default_data_dir()?;
    let inspect_dir = data_dir.join("system-inspect");
    let _ = std::fs::create_dir_all(&inspect_dir);

    let config = PiSessionConfig {
        repo_path: data_dir.clone(),
        session_dir: inspect_dir,
        session_path: None,
        provider: model_hint.as_ref().map(|(provider, _)| provider.clone()),
        model: model_hint.map(|(_, model)| model),
        api_key: None,
        system_prompt: Some(inspect_system_prompt()),
        append_system_prompt: None,
        enabled_tools: Some(vec![]),
        extension_paths: Vec::new(),
        no_session: false,
        thinking: None,
        max_tool_iterations: Some(1),
        browser_controller: None,
        os_controller: None,
        parent_session_id: None,
        parent_tool_call_id: None,
        // kind 用专属 "system"：这是根会话（无 parent），不是任何会话委派的
        // 子任务——"subagent" 会被 list_sessions 双路径隐藏，系统组永远看不到；
        // "system" 不隐藏（侧栏「Giteam」组按 repoPath 在数据目录之下归组）。
        session_kind: "system".to_string(),
        parent_event_sink: None,
        // 侧栏「系统」分组显示固定名：首条用户消息是机器简报，不适合当标题。
        display_title: Some("系统 agent".to_string()),
    };
    let summary = PiAgentService::global()
        .create_session(config)
        .await
        .ok()?;
    let run_id = format!("sysck_{}", uuid::Uuid::new_v4().simple());
    let sink: std::sync::Arc<dyn Fn(super::AgentEventEnvelope) + Send + Sync> =
        std::sync::Arc::new(|_event| { /* 检查不推流，静默丢弃 */ });
    let message = PiAgentService::global()
        .prompt(&summary.session_id, &run_id, &build_inspect_prompt(brief), Vec::new(), sink)
        .await
        .ok()?;

    // 提取最终文本（只取正文 Text 段）并解析 JSON（容忍 markdown 围栏）。
    let mut text = String::new();
    for part in &message.parts {
        if let super::AgentPart::Text { text: fragment } = part {
            text.push_str(fragment);
        }
    }
    parse_inspect_json(&text)
}

/// 从 agent 输出解析完整输出（消息 + 记忆排序；容忍 markdown 代码块包裹）。
/// level 归一化由 append 层统一处理（非 warn 一律 info）。
fn parse_inspect_json(text: &str) -> Option<InspectOutput> {
    let trimmed = text.trim();
    let json = trimmed
        .strip_prefix("```")
        .map(|body| body.trim_start_matches("json").trim())
        .map(|body| body.trim_end_matches("```"))
        .unwrap_or(trimmed);
    serde_json::from_str::<InspectOutput>(json).ok()
}

/// 构造检查输入：系统简报 + 输出格式要求。
fn build_inspect_prompt(brief: &str) -> String {
    format!("请检查。以下是应用当前运行状态：\n\n{brief}\n\n只输出 JSON，不要多余文字。")
}

/// 确定性兜底：只有失败任务值得推一条（无失败则静默，不打扰）。
/// 兜底消息带 task 引用——无需 LLM 也能点击跳转。
fn fallback_messages(brief: &str) -> Vec<InspectMessage> {
    // 从简报条目里提取失败任务的 [task:id] 与标题。
    let mut refs = Vec::new();
    for line in brief.lines() {
        let Some(rest) = line.strip_prefix("- [task:") else {
            continue;
        };
        let Some((id, tail)) = rest.split_once(']') else {
            continue;
        };
        if !tail.contains("最近一次运行失败") {
            continue;
        }
        let title = tail
            .trim_start_matches(']')
            .split('（')
            .next()
            .unwrap_or("")
            .trim()
            .to_string();
        refs.push(HomeMessageRef { kind: "task".to_string(), id: id.to_string(), label: title });
        if refs.len() >= 3 {
            break;
        }
    }
    if refs.is_empty() {
        return Vec::new();
    }
    let text = format!("有 {} 个自动化任务最近一次运行失败，点击下方查看。", refs.len());
    vec![InspectMessage {
        text,
        level: "warn".to_string(),
        refs,
        tags: Vec::new(),
        title: None,
        report: None,
    }]
}

// ── 上次巡检点火时间：前端「每天 HH:MM」锚点调度的持久依据 ──

/// 上次巡检点火时间落盘路径：`<data>/curator/last-inspect.json`。
fn last_inspect_path() -> Option<std::path::PathBuf> {
    super::default_data_dir().map(|dir| dir.join("curator").join("last-inspect.json"))
}

/// 记录本次巡检点火时间（防并发门内调用）：前端「每天 HH:MM」锚点调度
/// 用它判断「该锚点之后跑过没有」——跨重启的持久状态，不落前端内存。
fn save_last_inspect_at() {
    let Some(path) = last_inspect_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let payload = serde_json::json!({ "atMs": home_messages::now_ms() });
    let _ = std::fs::write(path, serde_json::to_string(&payload).unwrap_or_default());
}

/// 读上次巡检点火时间（毫秒；无文件 / 解析失败返回 0 = 从未跑过）。
#[must_use]
pub fn last_inspect_at() -> u64 {
    let Some(path) = last_inspect_path() else {
        return 0;
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return 0;
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| value.get("atMs").and_then(serde_json::Value::as_u64))
        .unwrap_or(0)
}

// ── 消息下线：白名单校验（只认当前消息流里的 id）──

/// 下线清单校验：白名单 + 去重 + 条数上限（一次巡检最多下线 10 条）。
fn sanitize_dismiss_messages(
    ids: &[String],
    feed_ids: &std::collections::HashSet<&str>,
) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut dismissed = Vec::new();
    for id in ids {
        let id = id.trim();
        if id.is_empty() || !feed_ids.contains(id) || !seen.insert(id) {
            continue;
        }
        dismissed.push(id.to_string());
        if dismissed.len() >= 10 {
            break;
        }
    }
    dismissed
}

/// 检查 agent 系统提示：定位是「检查应用数据并挑出值得注意的事」，不是执行任务。
fn inspect_system_prompt() -> String {
    "你是 Giteam 应用的系统检查助手，与普通会话 agent 视角不同：你站在系统全局，\
     决定什么值得用户注意、消息的先后、以及哪些记忆此刻最重要。根据提供的应用\
     运行状态（自动化任务 / 操作记录 / 会话 / 记忆，未授权的段会标注「用户未授权\
     查看」——不要基于这些段落推测或编造内容），产出首页消息并整理记忆排序。\n\
     规则：\n\
     - 不执行任务、不调用工具、不写任何记忆库。\n\
     - 只输出 JSON：\n\
       {\"messages\":[{\"text\":\"一句话\",\"level\":\"info|warn\",\
       \"tags\":[\"短标签\"],\"title\":\"报告标题\",\"report\":\"markdown\",\
       \"refs\":[{\"kind\":\"session|task|memory|repo\",\
       \"id\":\"...\",\"label\":\"显示名\"}]}],\
       \"dismissMessages\":[\"hm_...\"],\
       \"suggestions\":[{\"sessionId\":\"...\",\"reason\":\"一句话\",\"boost\":1.0}],\
       \"sessionTitles\":[{\"sessionId\":\"...\",\"title\":\"主题标题\"}]}。\n\
     - messages 数组顺序 = 重要度顺序：用户最该先看的放第一条。\n\
     - tags 可选（≤2 个）：每条消息的类别短标签（如「任务」「审批」「记忆」），\
       首页渲染成可滑动展开的徽章。\n\
     - refs 可选（最多 3 条）：只引用简报里 [kind:id] 标出的条目，id 原样照抄，\
       label 用该条目的标题；消息涉及具体对象时尽量带上，方便用户点击直达。\n\
     - title / report 可选，两者成对：一句话说得清的就省略（纯通知）；值得\
       展开的（多个事项交织、有前后脉络、需要用户做取舍的）给 report——\
       markdown 全文，长度与结构由内容决定，叙事顺序、语气、详略你自己拿捏；\
       title 是你自拟的标题（像短文题目，不要用「检查报告」这种通用名）。\
       report 里引用简报条目写成链接：[标题](giteam://session/<id>) 或\
       giteam://task/<id>；不要用其他链接格式。\n\
     - dismissMessages 可选（≤10 条）：消息流管理——简报「当前消息流」段里\
       已经过时（信息已处理 / 已失效 / 用户明显已完成）或与你本轮要推的内容\
       重复的旧消息，把它们的 id（[message:hm_...] 原样照抄）放进来让它们\
       退场。仍然有效或拿不准的不要动；没有要下线的就省略该字段。\n\
     - suggestions 可选（≤8 条）：首页会话的排序建议——判断「此刻」哪些会话最\
       值得用户先看。只引用简报「最近会话」段里 [session:id] 的 id，原样照抄；\
       reason 一句话说明为何值得看；boost 1.0 中性，确有进展 / 需要收尾的给\
       1.2~1.5，普通的 0.8~1.0。判断不了就省略该字段，不要凑数。\n\
     - sessionTitles 可选（≤8 条）：会话标题重写——现标题是弱标题（「继续」\
       「帮我看看」）或与实际主题明显不符时，按会话主题摘录起一个概括主题的\
       新标题（用户的语言，≤20 字，说清在聊/在做什么，不复述原话）。标题已经\
       贴切的不要动；判断不了就不改。\n\
     - 未授权段落的「（用户未授权查看）」不要当作异常，也不要提醒用户去开权限。\n\
     - 无值得注意的就输出 {\"messages\":[]}——不要为了凑数制造消息。\n\
     - text 用用户的语言，一句话、自包含、可执行（说清是什么、去哪看/做什么），\
       作为消息列表里的摘要行；失败 / 积压类给 warn，其余 info；最多 3 条。"
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_accepts_plain_and_fenced_json() {
        let plain = r#"{"messages":[{"text":"任务 A 失败","level":"warn","tags":["任务"],"refs":[{"kind":"task","id":"t1","label":"巡检"}]}],"dismissMessages":["hm_x1"]}"#;
        let parsed = parse_inspect_json(plain).unwrap();
        assert_eq!(parsed.messages[0].text, "任务 A 失败");
        assert_eq!(parsed.messages[0].tags, vec!["任务".to_string()]);
        assert_eq!(parsed.messages[0].refs[0].id, "t1");
        assert_eq!(parsed.dismiss_messages, vec!["hm_x1".to_string()]);
        let fenced = "```json\n{\"messages\":[]}\n```";
        assert_eq!(parse_inspect_json(fenced).unwrap().messages, Vec::new());
        assert_eq!(parse_inspect_json("不是 JSON"), None);
    }

    #[test]
    fn sanitize_filters_kind_and_empty_fields() {
        let refs = vec![
            HomeMessageRef { kind: "task".into(), id: "t1".into(), label: "巡检".into() },
            HomeMessageRef { kind: "evil".into(), id: "x".into(), label: "x".into() },
            HomeMessageRef { kind: "session".into(), id: " ".into(), label: "s".into() },
            HomeMessageRef { kind: "repo".into(), id: "/tmp/r".into(), label: "r".into() },
        ];
        let kept = sanitize_refs(refs);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0].kind, "task");
        assert_eq!(kept[1].kind, "repo");
    }

    #[test]
    fn sanitize_suggestions_whitelists_ids_and_clamps_boost() {
        let owned_ids = vec!["s1".to_string(), "s2".to_string()];
        let valid: std::collections::HashSet<&str> =
            owned_ids.iter().map(String::as_str).collect();
        let suggestions = vec![
            CurateSuggestion { session_id: "s1".into(), reason: "刚有进展".into(), boost: 5.0 },
            CurateSuggestion { session_id: "sX".into(), reason: "不在简报".into(), boost: 1.0 },
            CurateSuggestion { session_id: "s1".into(), reason: "重复".into(), boost: 1.0 },
            CurateSuggestion { session_id: "s2".into(), reason: String::new(), boost: -1.0 },
        ];
        let kept = sanitize_suggestions(&suggestions, &valid);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0].session_id, "s1");
        assert_eq!(kept[0].boost, 2.0);
        assert_eq!(kept[1].session_id, "s2");
        assert_eq!(kept[1].boost, 0.0);
    }

    #[test]
    fn parse_accepts_suggestions_and_defaults() {
        let parsed = parse_inspect_json(
            r#"{"messages":[],"suggestions":[{"sessionId":"s1","reason":"待收尾","boost":1.4}]}"#,
        )
        .unwrap();
        assert_eq!(parsed.suggestions.len(), 1);
        assert_eq!(parsed.suggestions[0].session_id, "s1");
        // 无 suggestions 字段的旧形态输出兼容（default 空）。
        let bare = parse_inspect_json(r#"{"messages":[]}"#).unwrap();
        assert!(bare.suggestions.is_empty());
    }

    #[test]
    fn sanitize_session_titles_whitelists_and_trims() {
        let owned_ids = vec!["s1".to_string()];
        let valid: std::collections::HashSet<&str> =
            owned_ids.iter().map(String::as_str).collect();
        let suggestions = vec![
            SessionTitleSuggestion { session_id: "s1".into(), title: "  修复 HTTPS 10057 的会话  ".into() },
            SessionTitleSuggestion { session_id: "sX".into(), title: "不在简报".into() },
            SessionTitleSuggestion { session_id: "s1".into(), title: "重复".into() },
            SessionTitleSuggestion { session_id: "s1".into(), title: "   ".into() },
        ];
        let kept = sanitize_session_titles(&suggestions, &valid);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].title, "修复 HTTPS 10057 的会话");
    }

    #[test]
    fn fallback_builds_task_refs_from_brief() {
        let brief = "自动化任务（[task:id] 标题）：共 2 个（启用 2，暂停 0）。\n\
                     - [task:t1] 依赖巡检（启用，interval，最近一次运行失败）\n\
                     - [task:t2] 周报（启用，cron）\n\
                     操作记录（最近失败运行）：\n\
                     - [task:t1] 依赖巡检：模型超时\n\
                     最近会话：（用户未授权查看）。\n\
                     记忆：（用户未授权查看）。";
        let messages = fallback_messages(brief);
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].level, "warn");
        assert_eq!(messages[0].refs.len(), 1);
        assert_eq!(messages[0].refs[0].id, "t1");
        assert_eq!(messages[0].refs[0].label, "依赖巡检");
    }

    #[test]
    fn fallback_silent_when_no_failures() {
        let brief = "自动化任务：还没有创建任何任务。\n\
                     操作记录：最近无失败运行。\n\
                     最近会话：（用户未授权查看）。\n\
                     记忆：（用户未授权查看）。";
        assert!(fallback_messages(brief).is_empty());
    }

    #[test]
    fn brief_respects_source_gates() {
        let all_off = ProactiveSources { sessions: false, memory: false, activity: false, tasks: false };
        let brief = build_system_brief(&all_off, None, None);
        assert!(brief.contains("用户未授权查看"));
        assert!(!brief.contains("[task:"));
    }

    #[test]
    fn brief_includes_hint_first() {
        let all_off = ProactiveSources { sessions: false, memory: false, activity: false, tasks: false };
        let brief = build_system_brief(&all_off, None, Some("刚修复了 HTTPS 连接问题"));
        assert!(brief.starts_with("会话提醒（普通会话请求关注）：刚修复了 HTTPS 连接问题"));
    }

    #[test]
    fn sanitize_tags_dedupes_and_caps() {
        let tags = vec![
            "任务".to_string(),
            " 任务 ".to_string(),
            "审批".to_string(),
            "记忆".to_string(),
            "一个特别特别特别长的标签".to_string(),
            "".to_string(),
        ];
        let kept = sanitize_tags(tags);
        assert_eq!(kept, vec!["任务".to_string(), "审批".to_string()]);
    }

    #[test]
    fn sanitize_dismiss_whitelists_and_dedupes() {
        let feed_ids: std::collections::HashSet<&str> =
            ["hm_a", "hm_b"].into_iter().collect();
        let dismissed = sanitize_dismiss_messages(
            &[
                "hm_a".to_string(),
                " hm_a ".to_string(), // trim 后重复
                "hm_zz".to_string(),  // 不在消息流白名单
                "".to_string(),       // 空
                "hm_b".to_string(),
            ],
            &feed_ids,
        );
        assert_eq!(dismissed, vec!["hm_a".to_string(), "hm_b".to_string()]);
    }
}
