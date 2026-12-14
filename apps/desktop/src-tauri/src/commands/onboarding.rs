//! 首次使用「认识你」流程：默认资产目录 `~/giteam` 的引导与状态机。
//!
//! 职责：
//! 1. 确保 `~/giteam` 及其子目录/profile/GITEAM.md 骨架存在，并把它注册为仓库；
//! 2. 读写 `~/giteam/onboarding/state.json`，供前端判定访谈/准备/完成阶段。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;

use super::db::{db_add_repository, RepositoryEntry};

const GITEAM_ASSET_DIR_NAME: &str = "giteam";
const PROFILE_FILE: &str = "profile.json";
const PROJECT_MEMORY_FILE: &str = "GITEAM.md";
const ONBOARDING_STATE_FILE: &str = "state.json";

/// `~/giteam` 绝对路径；home 解析失败时返回 Err（极罕见）。
pub fn giteam_home_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "cannot resolve home directory".to_string())?;
    Ok(home.join(GITEAM_ASSET_DIR_NAME))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingState {
    /// not_started / interview / prepare / done
    pub phase: String,
    pub updated_at: u64,
    pub session_id: String,
}

impl Default for OnboardingState {
    fn default() -> Self {
        Self {
            phase: "not_started".to_string(),
            updated_at: 0,
            session_id: String::new(),
        }
    }
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn onboarding_state_path() -> Result<PathBuf, String> {
    Ok(giteam_home_dir()?.join("onboarding").join(ONBOARDING_STATE_FILE))
}

fn read_state() -> OnboardingState {
    let path = match onboarding_state_path() {
        Ok(p) => p,
        Err(_) => return OnboardingState::default(),
    };
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => OnboardingState::default(),
    }
}

fn write_state(state: &OnboardingState) -> Result<(), String> {
    let path = onboarding_state_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create onboarding dir failed: {e}"))?;
    }
    let raw = serde_json::to_string_pretty(state).map_err(|e| format!("serialize state failed: {e}"))?;
    fs::write(&path, raw).map_err(|e| format!("write onboarding state failed: {e}"))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingBootstrapResult {
    pub home: String,
    pub repo: RepositoryEntry,
    pub state: OnboardingState,
}

const DEFAULT_PROFILE_SKELETON: &str = r#"{
  "name": "",
  "occupations": [],
  "teamSize": "",
  "tools": [],
  "preferences": {
    "language": "",
    "detailLevel": ""
  },
  "painPoints": []
}
"#;

const DEFAULT_GITEAM_MD_SKELETON: &str = r#"# GITEAM.md

<!-- 首次使用「认识你」会话完成后，由 agent 根据用户画像补全本文件。
     本文件会注入到之后所有会话的 system prompt。 -->
"#;

/// 幂等确保 `~/giteam` 骨架存在（profile.json/GITEAM.md/onboarding/），
/// 已存在的文件不覆盖。同时把它注册为仓库（供 agent 会话挂载 repoPath）。
#[tauri::command]
pub fn onboarding_bootstrap_home(app: AppHandle) -> Result<OnboardingBootstrapResult, String> {
    let home = giteam_home_dir()?;
    fs::create_dir_all(&home).map_err(|e| format!("create giteam home failed: {e}"))?;
    for sub in ["workspaces", "skills"] {
        let dir = home.join(sub);
        if !dir.is_dir() {
            fs::create_dir_all(&dir).map_err(|e| format!("create {sub} dir failed: {e}"))?;
        }
    }
    let profile = home.join(PROFILE_FILE);
    if !profile.exists() {
        fs::write(&profile, DEFAULT_PROFILE_SKELETON)
            .map_err(|e| format!("write profile skeleton failed: {e}"))?;
    }
    let giteam_md = home.join(PROJECT_MEMORY_FILE);
    if !giteam_md.exists() {
        fs::write(&giteam_md, DEFAULT_GITEAM_MD_SKELETON)
            .map_err(|e| format!("write GITEAM.md skeleton failed: {e}"))?;
    }

    let home_str = home.to_string_lossy().to_string();
    let repo = db_add_repository(app, &home_str, Some("Giteam".to_string()))?;
    let state = read_state();
    Ok(OnboardingBootstrapResult { home: home_str, repo, state })
}

#[tauri::command]
pub fn onboarding_get_state() -> OnboardingState {
    read_state()
}

#[tauri::command]
pub fn onboarding_set_state(
    phase: Option<String>,
    session_id: Option<String>,
) -> Result<OnboardingState, String> {
    let mut state = read_state();
    if let Some(p) = phase.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        state.phase = p;
    }
    if let Some(sid) = session_id {
        state.session_id = sid;
    }
    state.updated_at = now_millis();
    write_state(&state)?;
    Ok(state)
}

#[tauri::command]
pub fn onboarding_home_dir() -> Result<String, String> {
    giteam_home_dir().map(|p| p.to_string_lossy().to_string())
}

/// 「初次相识」纸张卡的数据源：读 `~/giteam/profile.json`。
/// agent 写什么前端就展示什么（未知字段容忍），文件缺失或解析失败返回骨架空值。
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OnboardingProfile {
    pub name: String,
    pub occupations: Vec<String>,
    pub team_size: String,
    pub tools: Vec<String>,
    pub preferences: OnboardingProfilePreferences,
    pub pain_points: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OnboardingProfilePreferences {
    pub language: String,
    pub detail_level: String,
}

impl Default for OnboardingProfilePreferences {
    fn default() -> Self {
        Self {
            language: String::new(),
            detail_level: String::new(),
        }
    }
}

impl Default for OnboardingProfile {
    fn default() -> Self {
        Self {
            name: String::new(),
            occupations: Vec::new(),
            team_size: String::new(),
            tools: Vec::new(),
            preferences: OnboardingProfilePreferences::default(),
            pain_points: Vec::new(),
        }
    }
}

#[tauri::command]
pub fn onboarding_get_profile() -> OnboardingProfile {
    let path = match giteam_home_dir() {
        Ok(home) => home.join(PROFILE_FILE),
        Err(_) => return OnboardingProfile::default(),
    };
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => OnboardingProfile::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_state_is_not_started() {
        let state = OnboardingState::default();
        assert_eq!(state.phase, "not_started");
        assert_eq!(state.updated_at, 0);
        assert!(state.session_id.is_empty());
    }

    /// model_setup 阶段字符串原样透传（前端 parseOnboardingPhase 识别）。
    #[test]
    fn state_roundtrip_model_setup() {
        let state = OnboardingState {
            phase: "model_setup".to_string(),
            updated_at: 42,
            session_id: String::new(),
        };
        let raw = serde_json::to_string(&state).unwrap();
        let back: OnboardingState = serde_json::from_str(&raw).unwrap();
        assert_eq!(back.phase, "model_setup");
    }

    #[test]
    fn state_roundtrip() {
        let state = OnboardingState {
            phase: "prepare".to_string(),
            updated_at: 12345,
            session_id: "ses_test".to_string(),
        };
        let raw = serde_json::to_string(&state).unwrap();
        let back: OnboardingState = serde_json::from_str(&raw).unwrap();
        assert_eq!(back.phase, "prepare");
        assert_eq!(back.session_id, "ses_test");
    }
}
