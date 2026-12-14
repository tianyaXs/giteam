//! 首页系统巡检的读出口（写侧在 core `system_inspect`：系统 agent 一轮醒来
//! 产出消息流 + 会话排序，统一落盘）。
//!
//! 历史说明：本文件曾是独立的「策展 agent」（无工具 LLM 排序 + 整理报告）；
//! 2026-12-10 收敛为单一系统 agent——策展排序（suggestions）并入巡检输出
//! 协议，`latest-curation.json` 统一出口不变，前端被动轮询读这份文件。

use giteam_core::pi_agent::CurateSuggestion;

/// 系统巡检的排序产物（latest-curation.json 的形状；前端 CurateResult 兼容）。
#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurateResult {
    /// 排序建议（可能为空 = 本轮未调整排序）。
    pub suggestions: Vec<CurateSuggestion>,
    /// 产出是否走了 LLM（false = 确定性兜底；旧文件兼容字段）。
    pub used_agent: bool,
    /// 产出时间（毫秒）；前端判断新鲜度（过期结果不覆盖现有排序）。
    pub generated_at_ms: u64,
}

/// 排序产物落盘路径：`<data>/curator/latest-curation.json`。
fn latest_curation_path() -> Option<std::path::PathBuf> {
    giteam_core::pi_agent::default_data_dir().map(|dir| dir.join("curator").join("latest-curation.json"))
}

/// 读最近一次巡检的排序产物（系统 agent 写、前端被动轮询读的统一出口）。
/// 无结果返回 None。
#[tauri::command]
pub fn home_latest_curation() -> Result<Option<CurateResult>, String> {
    let Some(path) = latest_curation_path() else {
        return Ok(None);
    };
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(_) => return Ok(None),
    };
    serde_json::from_str::<CurateResult>(&text)
        .map(Some)
        .map_err(|error| error.to_string())
}
