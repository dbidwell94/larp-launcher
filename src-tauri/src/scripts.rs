//! The launcher's own Linux scripts, for builds that ship no linux/ folder
//! (packages made for Windows). They take the same arguments as larp's own
//! run.sh and setup.sh, so a build runs the same way with either.

use anyhow::Context;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Raised whenever the scripts change, so builds that have an older copy get the new one.
pub const VERSION: u32 = 1;

const MARKER: &str = "LAUNCHER-SCRIPTS.txt";

const FILES: &[(&str, &str)] = &[
    ("common.sh", include_str!("../scripts/common.sh")),
    ("run.sh", include_str!("../scripts/run.sh")),
    ("setup.sh", include_str!("../scripts/setup.sh")),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// larp's own scripts, shipped with the build.
    Official,
    /// This launcher's, added because the build had none.
    Launcher,
    None,
}

pub fn kind(root: &Path) -> Kind {
    let dir = root.join("linux");
    if dir.join(MARKER).is_file() {
        Kind::Launcher
    } else if dir.join("run.sh").is_file() {
        Kind::Official
    } else {
        Kind::None
    }
}

fn installed_version(root: &Path) -> Option<u32> {
    let text = std::fs::read_to_string(root.join("linux").join(MARKER)).ok()?;
    text.lines().find_map(|l| l.strip_prefix("launcher-scripts-version=")?.trim().parse().ok())
}

fn write_scripts(dir: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(dir).with_context(|| format!("Could not make {}", dir.display()))?;
    for (name, text) in FILES {
        let path = dir.join(name);
        std::fs::write(&path, text).with_context(|| format!("Could not write {}", path.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))
                .with_context(|| format!("Could not make {} runnable", path.display()))?;
        }
    }
    Ok(())
}

/// Puts the launcher's scripts in a build that has none, or brings an older copy
/// of them up to date. A build's own scripts are never touched. True when written.
pub fn install(root: &Path) -> anyhow::Result<bool> {
    match kind(root) {
        Kind::Official => return Ok(false),
        Kind::Launcher if installed_version(root) == Some(VERSION) => return Ok(false),
        _ => {}
    }
    let dir = root.join("linux");
    write_scripts(&dir)?;
    let marker = format!(
        "These Linux scripts were added by larp launcher because this build ships none of its own.\n\
         They start bin/larp.exe under Proton with umu-run, like the scripts of larp's Linux packages.\n\
         The launcher updates or removes them; it never changes scripts that came with a build.\n\
         launcher-scripts-version={VERSION}\n"
    );
    std::fs::write(dir.join(MARKER), marker).with_context(|| format!("Could not write {}", dir.join(MARKER).display()))?;
    Ok(true)
}

/// Takes the launcher's scripts out of a build again (before official ones go in).
pub fn remove(root: &Path) -> anyhow::Result<()> {
    if kind(root) != Kind::Launcher {
        return Ok(());
    }
    let dir = root.join("linux");
    for name in FILES.iter().map(|(n, _)| *n).chain([MARKER]) {
        let p = dir.join(name);
        if p.exists() {
            std::fs::remove_file(&p).with_context(|| format!("Could not remove {}", p.display()))?;
        }
    }
    // The folder goes too when nothing else is in it.
    let _ = std::fs::remove_dir(&dir);
    Ok(())
}

/// A common.sh to ask which Proton a build would use: the build's own, else the
/// launcher's (kept in `scratch`, as the build may not have it yet).
pub fn common_sh(root: &Path, scratch: &Path) -> anyhow::Result<PathBuf> {
    let own = root.join("linux/common.sh");
    if own.is_file() {
        return Ok(own);
    }
    let dir = scratch.join("launcher-scripts").join("linux");
    write_scripts(&dir)?;
    Ok(dir.join("common.sh"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("larp-scripts-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn installs_into_a_build_without_scripts_and_removes_again() {
        let root = temp("none");
        assert_eq!(kind(&root), Kind::None);
        assert!(install(&root).unwrap());
        assert_eq!(kind(&root), Kind::Launcher);
        assert!(root.join("linux/run.sh").is_file());
        assert!(!install(&root).unwrap(), "an up-to-date copy is left alone");
        remove(&root).unwrap();
        assert_eq!(kind(&root), Kind::None);
        assert!(!root.join("linux").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn never_touches_a_builds_own_scripts() {
        let root = temp("official");
        std::fs::create_dir_all(root.join("linux")).unwrap();
        std::fs::write(root.join("linux/run.sh"), "official").unwrap();
        assert_eq!(kind(&root), Kind::Official);
        assert!(!install(&root).unwrap());
        remove(&root).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("linux/run.sh")).unwrap(), "official");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn updates_an_older_launcher_copy() {
        let root = temp("old");
        install(&root).unwrap();
        std::fs::write(root.join("linux").join(MARKER), "launcher-scripts-version=0\n").unwrap();
        std::fs::write(root.join("linux/run.sh"), "old").unwrap();
        assert!(install(&root).unwrap());
        assert_ne!(std::fs::read_to_string(root.join("linux/run.sh")).unwrap(), "old");
        std::fs::remove_dir_all(&root).ok();
    }
}
