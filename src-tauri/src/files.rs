use std::{borrow::Cow, fs, io, path::{Component, Path, PathBuf}, time::UNIX_EPOCH};
use serde::Deserialize;
use tauri::{AppHandle, Manager, ipc::{InvokeBody, Request, Response}};

type Res<T> = Result<T, String>;
fn err(e: impl ToString) -> String { e.to_string() }

/// The Attic folder in the user folder on a laptop, so Claude Code can edit the files too. Not Documents,
/// because OneDrive often syncs that and would fight with our own sync. Private app storage on a phone.
pub fn root(app: &AppHandle) -> Res<PathBuf> {
    #[cfg(desktop)]
    let dir = app.path().home_dir().map_err(err)?.join("Attic");
    #[cfg(mobile)]
    let dir = app.path().app_data_dir().map_err(err)?.join("attic");
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir)
}

/// Only plain relative paths are allowed, so nothing can escape the Attic folder.
fn inside(root: &Path, path: &str) -> Res<PathBuf> {
    let ok = !path.is_empty()
        && !path.contains([':', '\\'])
        && Path::new(path).components().all(|c| matches!(c, Component::Normal(n) if !n.to_string_lossy().starts_with('.')));
    if ok { Ok(root.join(path)) } else { Err(format!("Not a valid page path: {path}")) }
}

#[derive(serde::Serialize)]
pub struct Info { path: String, mtime: u64, size: u64 }

fn walk(dir: &Path, prefix: &str, out: &mut Vec<Info>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') { continue; }
        let path = format!("{prefix}{name}");
        let kind = entry.file_type()?;
        if kind.is_dir() { walk(&entry.path(), &format!("{path}/"), out)?; }
        else if kind.is_file() {
            let meta = entry.metadata()?;
            let mtime = meta.modified()?.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
            out.push(Info { path, mtime, size: meta.len() });
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn files_list(app: AppHandle) -> Res<Vec<Info>> {
    let mut out = Vec::new();
    walk(&root(&app)?, "", &mut out).map_err(err)?;
    Ok(out)
}

#[tauri::command(async)]
pub fn file_read(app: AppHandle, path: String) -> Res<Response> {
    fs::read(inside(&root(&app)?, &path)?).map(Response::new).map_err(err)
}

/// Writes to a temporary file first, so a crash can never leave half a page.
fn replace(target: &Path, data: &[u8]) -> io::Result<()> {
    let dir = target.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".tmp-{}", target.file_name().unwrap_or_default().to_string_lossy()));
    fs::write(&tmp, data)?;
    fs::rename(&tmp, target)
}

/// Android can't pass raw bytes to the app, so there they arrive as a JSON list of numbers.
fn contents(body: &InvokeBody) -> Res<Cow<'_, [u8]>> {
    match body {
        InvokeBody::Raw(data) => Ok(Cow::Borrowed(data)),
        InvokeBody::Json(list) => Vec::<u8>::deserialize(list).map(Cow::Owned).map_err(|_| "Expected file contents".into()),
    }
}

/// The path arrives URL-encoded in a header, because the body is the raw file.
#[tauri::command(async)]
pub fn file_write(app: AppHandle, request: Request<'_>) -> Res<()> {
    let data = contents(request.body())?;
    let path = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("Missing path")?;
    replace(&inside(&root(&app)?, &decode(path)?)?, &data).map_err(err)
}

fn decode(s: &str) -> Res<String> {
    let (b, mut out, mut i) = (s.as_bytes(), Vec::new(), 0);
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or("Bad path")?;
            out.push(u8::from_str_radix(hex, 16).map_err(err)?);
            i += 3;
        } else { out.push(b[i]); i += 1; }
    }
    String::from_utf8(out).map_err(err)
}

#[tauri::command(async)]
pub fn file_remove(app: AppHandle, path: String) -> Res<()> {
    let root = root(&app)?;
    let file = inside(&root, &path)?;
    fs::remove_file(&file).map_err(err)?;
    let mut dir = file.parent();
    while let Some(d) = dir.filter(|d| *d != root) {
        if fs::remove_dir(d).is_err() { break; } // only succeeds on empty folders
        dir = d.parent();
    }
    Ok(())
}

fn state_file(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join("sync.json"))
}
#[tauri::command(async)]
pub fn state_get(app: AppHandle) -> Res<Option<String>> { Ok(fs::read_to_string(state_file(&app)?).ok()) }
#[tauri::command(async)]
pub fn state_set(app: AppHandle, text: String) -> Res<()> { replace(&state_file(&app)?, text.as_bytes()).map_err(err) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn contents_arrive_raw_or_as_json() {
        assert_eq!(*contents(&InvokeBody::Raw(vec![0, 255])).unwrap(), [0, 255]);
        assert_eq!(*contents(&InvokeBody::Json(vec![0, 255].into())).unwrap(), [0, 255]);
        assert!(contents(&InvokeBody::Json("x".into())).is_err());
        assert!(contents(&InvokeBody::Json(vec![256].into())).is_err());
    }
    #[test]
    fn very_deep_pages_can_be_saved() {
        let dir = std::env::temp_dir().join(format!("attic-deep-{}", std::process::id()));
        let path = format!("projects/{}x.md", "a-long-page-name/".repeat(60)); // far past Windows' old 260 limit
        let file = inside(&dir, &path).unwrap();
        replace(&file, b"deep").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"deep");
        let mut found = Vec::new();
        walk(&dir, "", &mut found).unwrap();
        assert_eq!(found[0].path, path);
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn paths_stay_inside() {
        let root = Path::new("root");
        assert!(inside(root, "notes/página.md").is_ok());
        for bad in ["", "../x", "a/../../x", "/etc/x", "C:/x", "C:x", "a\\b", ".git/config", "a/.b"] {
            assert!(inside(root, bad).is_err(), "{bad}");
        }
        assert_eq!(decode("a%20b%2Fp%C3%A1.md").unwrap(), "a b/pá.md");
        assert!(decode("a%2").is_err());
    }
}
