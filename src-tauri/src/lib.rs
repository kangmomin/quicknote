mod config;
mod notes;

use config::Config;
use notes::NoteMeta;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{ipc::InvokeBody, AppHandle, Manager, State};

struct AppState {
    cfg: Mutex<Config>,
    cfg_file: PathBuf,
}

impl AppState {
    fn dir(&self) -> PathBuf {
        PathBuf::from(&self.cfg.lock().unwrap().notes_dir)
    }
    fn update(&self, f: impl FnOnce(&mut Config)) -> Result<Config, String> {
        let mut cfg = self.cfg.lock().unwrap();
        f(&mut cfg);
        config::save(&self.cfg_file, &cfg)?;
        Ok(cfg.clone())
    }
}

/// 노트 폴더를 만들고, 이미지 표시(asset 프로토콜)를 그 폴더에만 허용.
fn prepare_dir(app: &AppHandle, dir: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    app.asset_protocol_scope()
        .allow_directory(dir, true)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_config(state: State<AppState>) -> Config {
    state.cfg.lock().unwrap().clone()
}

#[tauri::command]
fn set_last_note(state: State<AppState>, name: Option<String>) -> Result<(), String> {
    state.update(|c| c.last_note = name).map(|_| ())
}

#[tauri::command]
fn set_sidebar_open(state: State<AppState>, open: bool) -> Result<(), String> {
    state.update(|c| c.sidebar_open = open).map(|_| ())
}

#[tauri::command]
fn set_raw_mode(state: State<AppState>, raw: bool) -> Result<(), String> {
    state.update(|c| c.raw_mode = raw).map(|_| ())
}

#[tauri::command]
fn set_notes_dir(app: AppHandle, state: State<AppState>, dir: String) -> Result<Config, String> {
    prepare_dir(&app, &dir)?;
    state.update(|c| {
        c.notes_dir = dir;
        c.last_note = None;
    })
}

#[tauri::command]
fn list_notes(state: State<AppState>) -> Result<Vec<NoteMeta>, String> {
    notes::list(&state.dir())
}

#[tauri::command]
fn search_notes(state: State<AppState>, query: String) -> Result<Vec<NoteMeta>, String> {
    notes::search(&state.dir(), &query)
}

#[tauri::command]
fn read_note(state: State<AppState>, name: String) -> Result<String, String> {
    notes::read(&state.dir(), &name)
}

#[tauri::command]
fn write_note(state: State<AppState>, name: String, content: String) -> Result<(), String> {
    notes::write(&state.dir(), &name, &content)
}

#[tauri::command]
fn create_note(state: State<AppState>, base: String) -> Result<String, String> {
    notes::create(&state.dir(), &base)
}

#[tauri::command]
fn rename_note(state: State<AppState>, name: String, new_base: String) -> Result<String, String> {
    notes::rename(&state.dir(), &name, &new_base)
}

#[tauri::command]
fn delete_note(state: State<AppState>, name: String) -> Result<(), String> {
    notes::delete(&state.dir(), &name)
}

#[tauri::command]
fn remove_if_empty(state: State<AppState>, name: String) -> Result<bool, String> {
    notes::remove_if_empty(&state.dir(), &name)
}

/// 이미지는 JSON 배열 대신 원본 바이트(raw body)로 받음. 큰 스크린샷도 빠르게 전달.
#[tauri::command]
fn save_image(state: State<AppState>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("이미지 데이터가 없음".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(String::from)
    };
    let ext = header("x-ext").unwrap_or_else(|| "png".into());
    let base = header("x-name").ok_or("이미지 이름 없음")?;
    notes::save_image(&state.dir(), &base, &ext, bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let paths = app.path();
            let cfg_file = paths.app_config_dir()?.join("config.json");
            let default_dir = paths.document_dir()?.join("Notes");
            let cfg = config::load(&cfg_file, default_dir);
            prepare_dir(app.handle(), &cfg.notes_dir)?;
            app.manage(AppState {
                cfg: Mutex::new(cfg),
                cfg_file,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            set_last_note,
            set_sidebar_open,
            set_raw_mode,
            set_notes_dir,
            list_notes,
            search_notes,
            read_note,
            write_note,
            create_note,
            rename_note,
            delete_note,
            remove_if_empty,
            save_image,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
