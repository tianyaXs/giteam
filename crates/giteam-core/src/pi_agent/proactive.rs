//! 主动设置：系统检查 agent 的自主工作与数据源授权（`~/.giteam/curator/
//! proactive-settings.json`）。
//!
//! 总开关（`enabled`）决定系统 agent 能否在用户无感知时自主跑检查并推送
//! 消息；四个数据源开关逐项授权——不开的数据段不进检查简报（隐私边界：
//! agent 看不到未授权的数据，自然不会据其推消息）。落盘而非 localStorage：
//! 组装简报发生在 Rust 侧（system_inspect），必须可读。

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// 检查间隔下限（分钟）：防止用户设得过小导致频繁起 LLM 会话。
pub const MIN_INTERVAL_MIN: u32 = 5;
/// 检查间隔上限（分钟，4 周）：档位最大为「每周」，钳掉手改 JSON 的离谱值。
pub const MAX_INTERVAL_MIN: u32 = 40_320;
/// 检查间隔默认值（分钟）。
pub const DEFAULT_INTERVAL_MIN: u32 = 30;

/// 锚点调度：「每天 / 每周的固定时刻」。间隔 ≥ 一天的档位不再用「距上次满
/// interval」的漂移语义，改为「最近一个已过锚点若未跑则跑」——跑的时间固定，
/// 应用没开就开机后补跑。短间隔档不使用（None = 间隔语义）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ScheduleAnchor {
    /// 每天某时刻。
    Daily {
        /// "HH:MM"（00:00–23:59）。
        time: String,
    },
    /// 每周某天某时刻。
    Weekly {
        /// 1=周一 … 7=周日（ISO 顺序）。
        weekday: u8,
        /// "HH:MM"（00:00–23:59）。
        time: String,
    },
}

/// 校验 "HH:MM"（00:00–23:59）：合法返回归一化形式，否则 None。
#[must_use]
pub fn normalize_time(raw: &str) -> Option<String> {
    let (hour, minute) = raw.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    let (h, m) = (hour.parse::<u32>().ok()?, minute.parse::<u32>().ok()?);
    if h > 23 || m > 59 {
        return None;
    }
    Some(format!("{h:02}:{m:02}"))
}

/// 校验锚点：时刻归一化、周几钳 1..=7；非法整体判 None（调用方清空退回间隔语义）。
#[must_use]
pub fn normalize_anchor(anchor: &ScheduleAnchor) -> Option<ScheduleAnchor> {
    match anchor {
        ScheduleAnchor::Daily { time } => {
            normalize_time(time).map(|time| ScheduleAnchor::Daily { time })
        }
        ScheduleAnchor::Weekly { weekday, time } => {
            let time = normalize_time(time)?;
            let weekday = *weekday;
            (1..=7).contains(&weekday)
                .then_some(ScheduleAnchor::Weekly { weekday, time })
        }
    }
}

/// 主动设置：总开关 + 检查间隔 + 数据源逐项授权。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProactiveSettings {
    /// 总开关：允许系统 agent 在后台自主检查并主动推消息。
    pub enabled: bool,
    /// 主动检查间隔（分钟）。
    pub interval_min: u32,
    /// 锚点调度：「每天/每周」档的固定时刻（可选）。
    pub anchor: Option<ScheduleAnchor>,
    /// 数据源授权（每一项都需用户显式开启）。
    pub sources: ProactiveSources,
}

/// 数据源授权：检查简报里允许出现的段落。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProactiveSources {
    /// 会话：最近会话标题（不含内容）。
    pub sessions: bool,
    /// 记忆：各注册仓库的未闭环事项 / 近期意图。
    pub memory: bool,
    /// 操作记录：自动化运行历史（错误 / 摘要）。
    pub activity: bool,
    /// 创办的任务：自动化任务清单。
    pub tasks: bool,
}

impl Default for ProactiveSources {
    fn default() -> Self {
        // 每一项都需要用户显式开启：默认全关。
        Self { sessions: false, memory: false, activity: false, tasks: false }
    }
}

impl Default for ProactiveSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            interval_min: DEFAULT_INTERVAL_MIN,
            anchor: None,
            sources: ProactiveSources::default(),
        }
    }
}

impl ProactiveSettings {
    /// 归一化：间隔钳制到 [5 分钟, 4 周]；锚点非法（时刻/周几越界）清空。
    pub fn normalized(mut self) -> Self {
        self.interval_min = self.interval_min.clamp(MIN_INTERVAL_MIN, MAX_INTERVAL_MIN);
        self.anchor = self.anchor.as_ref().and_then(normalize_anchor);
        self
    }
}

/// 设置落盘路径：`<data>/curator/proactive-settings.json`。
fn settings_path() -> Option<PathBuf> {
    crate::pi_agent::default_data_dir().map(|dir| dir.join("curator").join("proactive-settings.json"))
}

/// 读主动设置（无文件 / 解析失败返回默认值）。
#[must_use]
pub fn load_proactive_settings() -> ProactiveSettings {
    let Some(path) = settings_path() else {
        return ProactiveSettings::default();
    };
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<ProactiveSettings>(&text).ok())
        .unwrap_or_default()
        .normalized()
}

/// 保存主动设置（写失败静默——设置不可用只影响主动功能，不阻塞调用方）。
pub fn save_proactive_settings(settings: &ProactiveSettings) {
    let Some(path) = settings_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let normalized = settings.clone().normalized();
    let _ = std::fs::write(path, serde_json::to_string(&normalized).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_fully_off() {
        let settings = ProactiveSettings::default();
        assert!(!settings.enabled);
        assert!(!settings.sources.sessions);
        assert!(!settings.sources.memory);
        assert!(!settings.sources.activity);
        assert!(!settings.sources.tasks);
        assert_eq!(settings.interval_min, DEFAULT_INTERVAL_MIN);
    }

    #[test]
    fn normalized_clamps_interval() {
        let settings = ProactiveSettings { interval_min: 1, ..ProactiveSettings::default() };
        assert_eq!(settings.normalized().interval_min, MIN_INTERVAL_MIN);
    }

    #[test]
    fn time_validates_format() {
        assert_eq!(normalize_time("9:00"), None);
        assert_eq!(normalize_time("09:00"), Some("09:00".to_string()));
        assert_eq!(normalize_time("23:59"), Some("23:59".to_string()));
        assert_eq!(normalize_time("24:00"), None);
        assert_eq!(normalize_time("09:60"), None);
        assert_eq!(normalize_time("0900"), None);
        assert_eq!(normalize_time(""), None);
    }

    #[test]
    fn anchor_validates_weekday_and_time() {
        let daily = ScheduleAnchor::Daily { time: "09:30".into() };
        assert_eq!(normalize_anchor(&daily), Some(daily.clone()));
        assert_eq!(normalize_anchor(&ScheduleAnchor::Daily { time: "99:99".into() }), None);
        let weekly = ScheduleAnchor::Weekly { weekday: 1, time: "08:00".into() };
        assert_eq!(normalize_anchor(&weekly), Some(weekly));
        for bad in [0u8, 8, 255] {
            assert_eq!(
                normalize_anchor(&ScheduleAnchor::Weekly { weekday: bad, time: "08:00".into() }),
                None,
                "weekday {bad} should be rejected"
            );
        }
    }

    #[test]
    fn normalized_clears_invalid_anchor() {
        let settings = ProactiveSettings {
            anchor: Some(ScheduleAnchor::Weekly { weekday: 9, time: "08:00".to_string() }),
            ..ProactiveSettings::default()
        };
        assert_eq!(settings.normalized().anchor, None);
    }

    #[test]
    fn roundtrips_through_json() {
        let settings = ProactiveSettings {
            enabled: true,
            interval_min: 60,
            anchor: Some(ScheduleAnchor::Weekly { weekday: 3, time: "09:30".to_string() }),
            sources: ProactiveSources { sessions: true, memory: false, activity: true, tasks: true },
        };
        let text = serde_json::to_string(&settings).unwrap();
        let parsed: ProactiveSettings = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed.enabled, true);
        assert_eq!(parsed.sources.sessions, true);
        assert_eq!(parsed.anchor, Some(ScheduleAnchor::Weekly { weekday: 3, time: "09:30".to_string() }));
    }
}
