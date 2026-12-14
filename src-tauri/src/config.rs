use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub notes_dir: String,
    pub last_note: Option<String>,
    pub sidebar_open: bool,
    // "끔" 을 true 로 저장. 이 값이 없는 기존 설정 파일도 기본값(false)으로 markdown 이 켜짐
    pub raw_mode: bool,
}

pub fn load(file: &Path, default_notes_dir: PathBuf) -> Config {
    let mut cfg = match fs::read_to_string(file) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_else(|_| {
            // 깨진 설정 파일은 다음 저장 때 덮어써지므로 먼저 백업해 둠
            let _ = fs::copy(file, file.with_extension("json.bak"));
            Config::default()
        }),
        Err(_) => Config::default(),
    };
    if cfg.notes_dir.trim().is_empty() {
        cfg.notes_dir = default_notes_dir.to_string_lossy().into_owned();
    }
    cfg
}

pub fn save(file: &Path, cfg: &Config) -> Result<(), String> {
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    crate::notes::atomic_write(&file.with_extension("json.tmp"), file, json.as_bytes())
}
