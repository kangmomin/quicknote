//! 노트 파일 처리. 모든 함수는 노트 폴더(dir) 기준 "파일 이름"만 받는다.
//! 경로 대신 이름만 받는 이유: 프론트에서 폴더 밖 파일에 접근하는 것을 원천 차단.

use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const ASSETS_DIR: &str = "assets";

#[derive(Serialize, Debug, Clone)]
pub struct NoteMeta {
    pub name: String,
    pub title: String,
    /// 수정 시각 (ms)
    pub mtime: u64,
}

/// 노트 이름 검사: 하위 폴더 없이 `xxx.md` 형태만 허용.
pub fn validate_name(name: &str) -> Result<(), String> {
    let bad = name.is_empty()
        || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || name.starts_with('.')
        || name.trim() != name
        || !name.to_lowercase().ends_with(".md")
        || name.len() <= 3;
    if bad {
        Err(format!("잘못된 노트 이름: {name}"))
    } else {
        Ok(())
    }
}

fn note_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    validate_name(name)?;
    Ok(dir.join(name))
}

/// 첫 번째 내용 줄을 제목으로 사용. `#` 기호는 제거. 비어 있으면 파일 이름.
pub fn title_from_text(text: &str, fallback: &str) -> String {
    text.lines()
        .map(|l| l.trim().trim_start_matches('#').trim())
        .find(|l| !l.is_empty())
        .map(|l| l.chars().take(80).collect())
        .unwrap_or_else(|| fallback.trim_end_matches(".md").to_string())
}

fn read_title(path: &Path, fallback: &str) -> String {
    // 목록에는 제목만 필요하므로 앞부분 몇 줄만 읽음
    let Ok(f) = fs::File::open(path) else {
        return fallback.to_string();
    };
    let head: String = BufReader::new(f)
        .lines()
        .take(20)
        .map_while(Result::ok)
        .collect::<Vec<_>>()
        .join("\n");
    title_from_text(&head, fallback)
}

fn mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 수정 시각 최신순 목록.
pub fn list(dir: &Path) -> Result<Vec<NoteMeta>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(String::from) else {
            continue;
        };
        if !path.is_file() || validate_name(&name).is_err() {
            continue;
        }
        out.push(NoteMeta {
            title: read_title(&path, &name),
            mtime: mtime_ms(&path),
            name,
        });
    }
    out.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    Ok(out)
}

pub fn read(dir: &Path, name: &str) -> Result<String, String> {
    fs::read_to_string(note_path(dir, name)?).map_err(|e| e.to_string())
}

/// 임시 파일에 쓴 뒤 교체. 저장 도중 앱이 꺼져도 기존 내용이 깨지지 않음.
pub fn write(dir: &Path, name: &str, content: &str) -> Result<(), String> {
    let path = note_path(dir, name)?;
    atomic_write(&dir.join(format!(".{name}.tmp")), &path, content.as_bytes())
}

/// tmp 에 쓰고 디스크에 확실히 기록(sync)한 뒤 교체.
/// sync 가 없으면 전원이 끊길 때 rename 만 반영되어 빈 파일이 남을 수 있음.
pub fn atomic_write(tmp: &Path, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let result = (|| {
        let mut f = fs::File::create(tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(tmp, path)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(tmp);
        e.to_string()
    })
}

/// 같은 이름이 있으면 `이름-2.md`, `이름-3.md` ... 로 바꿈.
pub fn unique_name(dir: &Path, base: &str, ext: &str) -> String {
    let first = format!("{base}.{ext}");
    if !dir.join(&first).exists() {
        return first;
    }
    (2..)
        .map(|i| format!("{base}-{i}.{ext}"))
        .find(|n| !dir.join(n).exists())
        .expect("무한 반복자")
}

pub fn create(dir: &Path, base: &str) -> Result<String, String> {
    let name = unique_name(dir, base, "md");
    validate_name(&name)?;
    fs::write(dir.join(&name), "").map_err(|e| e.to_string())?;
    Ok(name)
}

pub fn rename(dir: &Path, old: &str, new_base: &str) -> Result<String, String> {
    let from = note_path(dir, old)?;
    let base = new_base.trim().trim_end_matches(".md").trim();
    let wanted = format!("{base}.md");
    validate_name(&wanted)?;
    if wanted == old {
        return Ok(wanted);
    }
    // 대소문자만 바뀐 경우(Windows는 같은 파일로 봄)는 그대로 이름 변경
    let new = if wanted.eq_ignore_ascii_case(old) {
        wanted
    } else {
        unique_name(dir, base, "md")
    };
    fs::rename(&from, dir.join(&new)).map_err(|e| e.to_string())?;
    Ok(new)
}

/// 내용이 비어 있는 노트만 바로 삭제 (새 노트를 만들고 아무것도 안 쓴 경우 정리용).
/// 반환값: 삭제 여부.
pub fn remove_if_empty(dir: &Path, name: &str) -> Result<bool, String> {
    let path = note_path(dir, name)?;
    match fs::read_to_string(&path) {
        Ok(t) if t.trim().is_empty() => fs::remove_file(&path).map(|_| true).map_err(|e| e.to_string()),
        _ => Ok(false),
    }
}

/// 바로 지우지 않고 휴지통으로 이동.
pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    trash::delete(note_path(dir, name)?).map_err(|e| e.to_string())
}

/// 제목 또는 본문에 query가 들어간 노트 (대소문자 무시).
pub fn search(dir: &Path, query: &str) -> Result<Vec<NoteMeta>, String> {
    let q = query.to_lowercase();
    let all = list(dir)?;
    if q.trim().is_empty() {
        return Ok(all);
    }
    Ok(all
        .into_iter()
        .filter(|n| {
            n.title.to_lowercase().contains(&q)
                || n.name.to_lowercase().contains(&q)
                || fs::read_to_string(dir.join(&n.name))
                    .map(|t| t.to_lowercase().contains(&q))
                    .unwrap_or(false)
        })
        .collect())
}

/// 이미지를 assets 폴더에 저장하고 노트 기준 상대 경로를 돌려줌.
pub fn save_image(dir: &Path, base: &str, ext: &str, bytes: &[u8]) -> Result<String, String> {
    let ext = ext.to_lowercase();
    if !["png", "jpg", "jpeg", "gif", "webp", "bmp"].contains(&ext.as_str()) {
        return Err(format!("지원하지 않는 이미지 형식: {ext}"));
    }
    // 영문/숫자/-/_ 만 허용. "C:x" 같은 드라이브 경로나 NTFS 스트림(":")으로 폴더 밖에 쓰는 것을 막음
    if base.is_empty() || !base.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("잘못된 이미지 이름".into());
    }
    let assets = dir.join(ASSETS_DIR);
    fs::create_dir_all(&assets).map_err(|e| e.to_string())?;
    let name = unique_name(&assets, base, &ext);
    let path = assets.join(&name);
    if path.parent() != Some(assets.as_path()) {
        return Err("잘못된 이미지 경로".into());
    }
    fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(format!("{ASSETS_DIR}/{name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir() -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "quicknote-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn rejects_paths_outside_folder() {
        for bad in ["../x.md", "a/b.md", "a\\b.md", "C:x.md", "x.txt", ".md", ".hidden.md", ""] {
            assert!(validate_name(bad).is_err(), "{bad}");
        }
        assert!(validate_name("2026-12-07_1430.md").is_ok());
        assert!(validate_name("한글 노트.md").is_ok());
    }

    #[test]
    fn title_rules() {
        assert_eq!(title_from_text("\n\n# 안녕\n본문", "f.md"), "안녕");
        assert_eq!(title_from_text("   \n", "f.md"), "f");
    }

    #[test]
    fn write_read_list_rename_flow() {
        let d = tmpdir();
        let a = create(&d, "note").unwrap();
        let b = create(&d, "note").unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("note.md", "note-2.md"));

        write(&d, &a, "# 제목\n내용").unwrap();
        assert_eq!(read(&d, &a).unwrap(), "# 제목\n내용");
        assert!(!d.join(".note.md.tmp").exists());

        let list = list(&d).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|n| n.title == "제목"));

        // 이미 있는 이름으로 바꾸면 번호가 붙음
        let r = rename(&d, &a, "note-2").unwrap();
        assert_eq!(r, "note-2-2.md");

        assert_eq!(search(&d, "내용").unwrap().len(), 1);

        // 빈 노트만 삭제
        assert!(!remove_if_empty(&d, &r).unwrap());
        assert!(remove_if_empty(&d, "note-2.md").unwrap());
        assert!(!d.join("note-2.md").exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn image_saved_in_assets() {
        let d = tmpdir();
        let p = save_image(&d, "img", "PNG", &[1, 2, 3]).unwrap();
        assert_eq!(p, "assets/img.png");
        assert!(save_image(&d, "../x", "png", &[]).is_err());
        assert!(save_image(&d, "C:x", "png", &[]).is_err());
        assert!(save_image(&d, "a:b", "png", &[]).is_err());
        assert!(save_image(&d, "x", "exe", &[]).is_err());
        fs::remove_dir_all(&d).unwrap();
    }
}
