//! 会话 token 消耗统计：扫描 `~/.giteam/pi-sessions` 下的 JSONL，
//! 聚合总消耗、按日时间序列、模型分布与最近会话，供桌面「统计」模块展示。
//!
//! 扫描策略（性能考量）：逐行流式读取，行超过 1 MiB 直接跳过（含图片 base64
//! 的 message entry 可能非常大，与统计无关），只解析 session 头与 assistant usage。

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 单行最大解析长度；超过视为二进制/超长附件行，跳过。
const MAX_LINE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UsageTotals {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
    pub cost_usd: f64,
}

impl UsageTotals {
    fn add(&mut self, other: &UsageTotals) {
        self.input += other.input;
        self.output += other.output;
        self.cache_read += other.cache_read;
        self.cache_write += other.cache_write;
        self.total += other.total;
        self.cost_usd += other.cost_usd;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageDailyPoint {
    pub date: String,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
    pub sessions: u64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageModelStats {
    pub provider: String,
    pub model: String,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
    pub cost_usd: f64,
    pub sessions: u64,
    pub messages: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRepoStats {
    pub name: String,
    pub input: u64,
    pub output: u64,
    pub total: u64,
    pub cost_usd: f64,
    pub sessions: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSessionStats {
    pub session_id: String,
    pub title: Option<String>,
    pub repo_name: String,
    pub provider: String,
    pub model: String,
    pub session_kind: String,
    pub updated_at_ms: u64,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
    pub cost_usd: f64,
    pub messages: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageStatsReport {
    pub totals: UsageTotals,
    pub session_count: u64,
    pub assistant_messages: u64,
    pub active_days: u64,
    pub daily: Vec<UsageDailyPoint>,
    pub models: Vec<UsageModelStats>,
    pub repos: Vec<UsageRepoStats>,
    pub sessions: Vec<UsageSessionStats>,
    pub scanned_sessions: u64,
    pub skipped_files: u64,
}

#[derive(Deserialize)]
struct SessionHeaderLine {
    #[serde(default)]
    timestamp: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSessionRecord {
    session_id: String,
    #[serde(default)]
    repo_path: Option<PathBuf>,
    #[serde(default)]
    session_path: Option<PathBuf>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    title: Option<String>,
    updated_at_ms: u64,
    #[serde(default = "default_session_kind")]
    session_kind: String,
    #[serde(default)]
    no_session: bool,
}

fn default_session_kind() -> String {
    "primary".to_string()
}

#[derive(Deserialize)]
struct RawMessageLine {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    message: Option<RawMessageBody>,
    #[serde(default)]
    timestamp: Option<String>,
}

#[derive(Deserialize)]
struct RawMessageBody {
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    usage: Option<RawUsage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawUsage {
    #[serde(default)]
    input: u64,
    #[serde(default)]
    output: u64,
    #[serde(default)]
    #[allow(dead_code)]
    cache_read: u64,
    #[serde(default)]
    #[allow(dead_code)]
    cache_write: u64,
    #[serde(default)]
    #[allow(dead_code)]
    total_tokens: u64,
    #[serde(default)]
    cost: Option<RawCost>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCost {
    #[serde(default)]
    input: f64,
    #[serde(default)]
    output: f64,
    #[serde(default)]
    cache_read: f64,
    #[serde(default)]
    cache_write: f64,
    #[serde(default)]
    total: f64,
}

impl From<&RawUsage> for UsageTotals {
    fn from(usage: &RawUsage) -> Self {
        let cost = usage.cost.as_ref();
        Self {
            input: usage.input,
            output: usage.output,
            cache_read: usage.cache_read,
            cache_write: usage.cache_write,
            total: usage.total_tokens,
            cost_usd: cost.map(|c| c.total).unwrap_or(0.0),
        }
    }
}

/// 从 UTC ISO 时间戳提取 `YYYY-MM-DD`；解析失败返回 None。
fn date_prefix_from_iso(timestamp: &str) -> Option<String> {
    let bytes = timestamp.as_bytes();
    if bytes.len() >= 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && timestamp[..4].chars().all(|c| c.is_ascii_digit())
    {
        Some(timestamp[..10].to_string())
    } else {
        None
    }
}

struct SessionAgg {
    input: u64,
    output: u64,
    cache_read: u64,
    cache_write: u64,
    total: u64,
    cost_usd: f64,
    messages: u64,
    date: Option<String>,
}

impl SessionAgg {
    fn new() -> Self {
        Self {
            input: 0,
            output: 0,
            cache_read: 0,
            cache_write: 0,
            total: 0,
            cost_usd: 0.0,
            messages: 0,
            date: None,
        }
    }

    fn add_usage(&mut self, usage: &UsageTotals) {
        self.input += usage.input;
        self.output += usage.output;
        self.cache_read += usage.cache_read;
        self.cache_write += usage.cache_write;
        self.total += usage.total;
        self.cost_usd += usage.cost_usd;
        self.messages += 1;
    }

    fn totals(&self) -> UsageTotals {
        UsageTotals {
            input: self.input,
            output: self.output,
            cache_read: self.cache_read,
            cache_write: self.cache_write,
            total: self.total,
            cost_usd: self.cost_usd,
        }
    }
}

fn repo_display_name(repo_path: Option<&Path>) -> String {
    repo_path
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "未知仓库".to_string())
}

fn scan_session_file(path: &Path, agg: &mut SessionAgg) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    let mut header_done = false;
    loop {
        line.clear();
        match read_line_limited(&mut reader, &mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => return false,
        }
        if line.len() > MAX_LINE_BYTES {
            continue;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !header_done {
            if let Ok(header) = serde_json::from_str::<SessionHeaderLine>(trimmed) {
                if header.timestamp.is_some() {
                    agg.date = header.timestamp.as_deref().and_then(date_prefix_from_iso);
                    header_done = true;
                    continue;
                }
            }
            // 非首行 session 头，忽略。
        }
        let Ok(entry) = serde_json::from_str::<RawMessageLine>(trimmed) else {
            continue;
        };
        if entry.kind != "message" {
            continue;
        }
        let Some(message) = entry.message else {
            continue;
        };
        if message.role.as_deref() != Some("assistant") {
            continue;
        }
        let Some(usage) = message.usage else {
            continue;
        };
        agg.add_usage(&UsageTotals::from(&usage));
    }
    true
}

/// `BufRead::read_line` 会为超长行无限扩容；`take()` 限长读取，超出即丢弃该行内容。
fn read_line_limited(reader: &mut BufReader<File>, out: &mut String) -> std::io::Result<usize> {
    use std::io::Read as _;
    let mut buf = Vec::with_capacity(8192);
    let mut limited = reader.take((MAX_LINE_BYTES + 1) as u64);
    let read = limited.read_until(b'\n', &mut buf)?;
    if read > MAX_LINE_BYTES {
        // 超长行：丢弃内容，只返回读取长度，调用方按 trim 后为空跳过。
        return Ok(read);
    }
    out.push_str(&String::from_utf8_lossy(&buf));
    Ok(read)
}

/// 扫描 catalog 中全部会话文件并聚合统计。catalog 缺失或损坏时返回空报告。
pub fn scan_usage_stats(data_dir: Option<&Path>) -> UsageStatsReport {
    let catalog_path = data_dir.map(|root| root.join("pi-sessions").join("catalog.json"));
    let records: Vec<RawSessionRecord> = catalog_path
        .and_then(|p| fs_read_json(p))
        .unwrap_or_default();

    let mut sessions: Vec<UsageSessionStats> = Vec::new();
    let mut daily: HashMap<String, UsageDailyPoint> = HashMap::new();
    let mut models: HashMap<(String, String), UsageModelStats> = HashMap::new();
    let mut repos: HashMap<String, UsageRepoStats> = HashMap::new();
    let mut totals = UsageTotals::default();
    let mut scanned = 0u64;
    let mut skipped = 0u64;
    let mut session_count = 0u64;

    for record in records {
        if record.no_session {
            continue;
        }
        let Some(session_path) = record.session_path.as_ref() else {
            continue;
        };
        let mut agg = SessionAgg::new();
        if !scan_session_file(session_path, &mut agg) {
            skipped += 1;
            if agg.messages == 0 {
                continue;
            }
        }
        scanned += 1;
        if agg.messages == 0 {
            continue;
        }
        session_count += 1;
        let file_totals = agg.totals();
        totals.add(&file_totals);
        let repo_name = repo_display_name(record.repo_path.as_deref());
        let provider = record.provider.clone().unwrap_or_default();
        let model = record.model.clone().unwrap_or_default();

        sessions.push(UsageSessionStats {
            session_id: record.session_id.clone(),
            title: record.title.clone(),
            repo_name: repo_name.clone(),
            provider: provider.clone(),
            model: model.clone(),
            session_kind: record.session_kind.clone(),
            updated_at_ms: record.updated_at_ms,
            input: file_totals.input,
            output: file_totals.output,
            cache_read: file_totals.cache_read,
            cache_write: file_totals.cache_write,
            total: file_totals.total,
            cost_usd: file_totals.cost_usd,
            messages: agg.messages,
        });

        let model_key = (provider.clone(), model.clone());
        let model_stats = models.entry(model_key).or_insert_with(|| UsageModelStats {
            provider: provider.clone(),
            model: model.clone(),
            input: 0,
            output: 0,
            cache_read: 0,
            cache_write: 0,
            total: 0,
            cost_usd: 0.0,
            sessions: 0,
            messages: 0,
        });
        model_stats.input += file_totals.input;
        model_stats.output += file_totals.output;
        model_stats.cache_read += file_totals.cache_read;
        model_stats.cache_write += file_totals.cache_write;
        model_stats.total += file_totals.total;
        model_stats.cost_usd += file_totals.cost_usd;
        model_stats.sessions += 1;
        model_stats.messages += agg.messages as u64;

        let repo_stats = repos
            .entry(repo_name.clone())
            .or_insert_with(|| UsageRepoStats {
                name: repo_name.clone(),
                input: 0,
                output: 0,
                total: 0,
                cost_usd: 0.0,
                sessions: 0,
            });
        repo_stats.input += file_totals.input;
        repo_stats.output += file_totals.output;
        repo_stats.total += file_totals.total;
        repo_stats.cost_usd += file_totals.cost_usd;
        repo_stats.sessions += 1;

        if let Some(date) = &agg.date {
            let point = daily
                .entry(date.clone())
                .or_insert_with(|| UsageDailyPoint {
                    date: date.clone(),
                    input: 0,
                    output: 0,
                    cache_read: 0,
                    cache_write: 0,
                    total: 0,
                    sessions: 0,
                    cost_usd: 0.0,
                });
            point.input += file_totals.input;
            point.output += file_totals.output;
            point.cache_read += file_totals.cache_read;
            point.cache_write += file_totals.cache_write;
            point.total += file_totals.total;
            point.sessions += 1;
            point.cost_usd += file_totals.cost_usd;
        }
    }

    sessions.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms));
    let mut daily: Vec<UsageDailyPoint> = daily.into_values().collect();
    daily.sort_by(|a, b| a.date.cmp(&b.date));
    let mut models: Vec<UsageModelStats> = models.into_values().collect();
    models.sort_by(|a, b| {
        b.total
            .cmp(&a.total)
            .then_with(|| a.provider.cmp(&b.provider))
    });
    let mut repos: Vec<UsageRepoStats> = repos.into_values().collect();
    repos.sort_by(|a, b| b.total.cmp(&a.total).then_with(|| a.name.cmp(&b.name)));

    UsageStatsReport {
        session_count,
        assistant_messages: total_session_messages(&sessions),
        active_days: daily.len() as u64,
        daily,
        models,
        repos,
        sessions,
        scanned_sessions: scanned,
        skipped_files: skipped,
        totals,
    }
}

fn total_session_messages(sessions: &[UsageSessionStats]) -> u64 {
    sessions.iter().map(|s| s.messages).sum()
}

fn fs_read_json<T: for<'de> Deserialize<'de>>(path: PathBuf) -> Option<Vec<T>> {
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let mut f = File::create(path).unwrap();
        f.write_all(content.as_bytes()).unwrap();
    }

    #[test]
    fn date_prefix_parses_iso() {
        assert_eq!(
            date_prefix_from_iso("2026-12-01T08:12:51.728Z"),
            Some("2026-12-01".to_string())
        );
        assert_eq!(date_prefix_from_iso("garbage"), None);
    }

    #[test]
    fn scan_aggregates_usage_and_daily() {
        let dir = std::env::temp_dir().join(format!("giteam-usage-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let session = dir.join("session-1.jsonl");
        write(
            &session,
            r#"{"type":"session","version":3,"id":"abc","timestamp":"2026-12-01T08:12:51.728Z","cwd":"/tmp/p","provider":"kimi-coding","modelId":"kimi-for-coding"}
{"type":"message","message":{"role":"user","content":"hi"}}
{"type":"message","message":{"role":"assistant","usage":{"input":100,"output":40,"cacheRead":200,"cacheWrite":10,"totalTokens":350,"cost":{"total":0.5}}}}
{"type":"message","message":{"role":"assistant","usage":{"input":50,"output":20,"cacheRead":0,"cacheWrite":0,"totalTokens":70,"cost":{"total":0.1}}}}
"#,
        );
        let catalog = dir.join("pi-sessions").join("catalog.json");
        write(
            &catalog,
            r#"[{"sessionId":"abc","repoPath":"/tmp/p","sessionPath":"SESSION_PLACEHOLDER","provider":"kimi-coding","model":"kimi-for-coding","updatedAtMs":1796112771728}]"#,
        );
        // 替换占位符，避免测试字符串里嵌套引号。
        let content = std::fs::read_to_string(&catalog)
            .unwrap()
            .replace("SESSION_PLACEHOLDER", &session.to_string_lossy());
        std::fs::write(&catalog, content).unwrap();

        let report = scan_usage_stats(Some(&dir));
        eprintln!(
            "scanned={} skipped={} sessions={}",
            report.scanned_sessions, report.skipped_files, report.session_count
        );
        assert_eq!(report.session_count, 1);
        assert_eq!(report.assistant_messages, 2);
        assert_eq!(report.totals.input, 150);
        assert_eq!(report.totals.output, 60);
        assert_eq!(report.totals.cache_read, 200);
        assert_eq!(report.totals.total, 420);
        assert!((report.totals.cost_usd - 0.6).abs() < 1e-6);
        assert_eq!(report.active_days, 1);
        assert_eq!(report.daily[0].date, "2026-12-01");
        assert_eq!(report.daily[0].sessions, 1);
        assert_eq!(report.models.len(), 1);
        assert_eq!(report.models[0].provider, "kimi-coding");
        assert_eq!(report.models[0].messages, 2);
        assert_eq!(report.repos.len(), 1);
        assert_eq!(report.repos[0].name, "p");
        assert_eq!(report.sessions.len(), 1);
        assert_eq!(report.sessions[0].messages, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn date_prefix_parses_real_iso() {
        assert_eq!(
            date_prefix_from_iso("2026-12-01T08:12:51.728Z"),
            Some("2026-12-01".to_string())
        );
    }

    /// 真实数据性能探针：catalog 在本机存在时验证全量扫描吞吐；CI 上自动跳过。
    #[test]
    fn scan_real_catalog_when_present() {
        let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) else {
            return;
        };
        let catalog = home
            .join(".giteam")
            .join("pi-sessions")
            .join("catalog.json");
        if !catalog.exists() {
            return;
        }
        let started = std::time::Instant::now();
        let report = scan_usage_stats(Some(&home.join(".giteam")));
        let elapsed = started.elapsed();
        eprintln!(
            "real scan: sessions={} messages={} total={} tokens elapsed={:.2}s",
            report.session_count,
            report.assistant_messages,
            report.totals.total,
            elapsed.as_secs_f64()
        );
        assert!(report.session_count > 0);
        assert!(elapsed.as_secs_f64() < 10.0);
    }

    #[test]
    fn missing_catalog_returns_empty() {
        let report = scan_usage_stats(Some(Path::new("/tmp/giteam-usage-missing-dir")));
        assert_eq!(report.session_count, 0);
        assert!(report.sessions.is_empty());
    }
}
