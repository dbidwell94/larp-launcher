//! Deleting a build's folder: what would go with it, and what stops it.

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::detect;
use crate::error::{Error, Result};
use crate::logs::LinuxDirs;
use crate::model::Build;
use crate::saves;

/// Something of the user's inside the build folder that would be deleted with it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inside {
    pub what: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteInfo {
    pub path: String,
    pub bytes: u64,
    pub files: u64,
    /// Saves, prefix and other data of this build that live in its folder.
    pub inside: Vec<Inside>,
    /// Why it cannot be deleted, when it cannot.
    pub blocked: Option<String>,
}

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn within(p: &Path, root: &Path) -> bool {
    canon(p).starts_with(root)
}

/// The folders a build writes to: its saves, and on Linux its data folder and prefix.
fn used_paths(b: &Build, linux: bool) -> Vec<(&'static str, PathBuf)> {
    let mut v = vec![("Saves and the game's settings", saves::data_dir(b, linux))];
    if linux {
        let d = LinuxDirs::new(&b.settings);
        v.push(("Data folder (play.log, caches)", d.data()));
        v.push(("Proton prefix", d.prefix().0));
    }
    v
}

fn size(root: &Path) -> (u64, u64) {
    let (mut bytes, mut files) = (0, 0);
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            // Links are counted as links: what they point to is not deleted.
            let Ok(m) = std::fs::symlink_metadata(e.path()) else { continue };
            if m.is_dir() {
                stack.push(e.path());
            } else {
                bytes += m.len();
                files += 1;
            }
        }
    }
    (bytes, files)
}

/// Why `target` must not be deleted, if anything stops it.
fn blocker(target: &Build, all: &[Build], running: &dyn Fn(&str) -> bool, linux: bool) -> Option<String> {
    let root = canon(Path::new(&target.path));
    if !detect::is_build(&root) {
        return Some(format!("{} is no longer a larp build folder.", root.display()));
    }
    let shallow = root.components().count() < 3;
    if shallow || detect::home_dir().is_some_and(|h| canon(&h) == root) {
        return Some(format!("{} is too high up to delete from here.", root.display()));
    }
    if running(&target.id) {
        return Some("It is running. Stop it first.".into());
    }
    for o in all.iter().filter(|o| o.id != target.id) {
        let name = crate::name_of(o);
        if within(Path::new(&o.path), &root) {
            return Some(format!("{name} is inside this folder."));
        }
        if let Some((what, _)) = used_paths(o, linux).into_iter().find(|(_, p)| within(p, &root)) {
            return Some(format!("{name} keeps its {} in this folder.", what.to_lowercase()));
        }
    }
    None
}

pub fn info(target: &Build, all: &[Build], running: &dyn Fn(&str) -> bool, linux: bool) -> DeleteInfo {
    let root = canon(Path::new(&target.path));
    let mut inside = Vec::new();
    for (what, p) in used_paths(target, linux) {
        if within(&p, &root) && p.exists() {
            let what = if what.starts_with("Saves") {
                let n: u64 = saves::summary(&p).iter().map(|t| t.files).sum();
                if n == 0 {
                    continue;
                }
                format!("{what}: {n} save {}", if n == 1 { "file" } else { "files" })
            } else {
                what.to_string()
            };
            inside.push(Inside { what, path: p.display().to_string() });
        }
    }
    let (bytes, files) = size(&root);
    DeleteInfo { path: root.display().to_string(), bytes, files, inside, blocked: blocker(target, all, running, linux) }
}

/// Moves the build folder to the trash, or deletes it outright when `permanent`.
pub fn delete(target: &Build, all: &[Build], running: &dyn Fn(&str) -> bool, linux: bool, permanent: bool) -> Result<()> {
    if let Some(why) = blocker(target, all, running, linux) {
        return Err(Error::CannotDelete(why));
    }
    let root = canon(Path::new(&target.path));
    if permanent {
        std::fs::remove_dir_all(&root)
            .map_err(|e| anyhow::anyhow!(e).context(format!("Could not delete {}", root.display())))?;
    } else {
        trash::delete(&root).map_err(|e| Error::TrashFailed(e.to_string()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Settings;

    fn build(id: &str, path: &Path) -> Build {
        Build {
            id: id.into(),
            path: path.display().to_string(),
            label: id.into(),
            settings: Settings::default(),
            revert: None,
            added_at: 0,
            last_launched: None,
        }
    }

    #[test]
    fn blocks_when_another_build_uses_the_folder() {
        let d = std::env::temp_dir().join(format!("larp-delete-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for n in ["a", "b"] {
            std::fs::create_dir_all(d.join(n).join("bin")).unwrap();
            std::fs::write(d.join(n).join("bin/larp.exe"), b"MZ").unwrap();
        }
        let a = build("a", &d.join("a"));
        let mut b = build("b", &d.join("b"));
        let idle = |_: &str| false;
        assert_eq!(blocker(&a, &[a.clone(), b.clone()], &idle, false), None);
        assert!(blocker(&a, std::slice::from_ref(&a), &|_| true, false).unwrap().contains("running"));
        b.settings.saves_dir = d.join("a/data").display().to_string();
        assert!(blocker(&a, &[a.clone(), b.clone()], &idle, false).unwrap().contains("saves"));
        let i = info(&a, std::slice::from_ref(&a), &idle, false);
        assert_eq!(i.files, 1);
        std::fs::remove_dir_all(&d).ok();
    }
}
