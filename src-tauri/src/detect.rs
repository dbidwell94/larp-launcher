use crate::error::{Error, Result};
use crate::model::BuildInfo;
use std::fs;
use std::path::{Path, PathBuf};

pub const GAME_EXE: &str = "game_scarlett_master.exe";

/// larp.exe of a release package (bin/) or of a source checkout (target/).
pub fn find_larp_exe(root: &Path) -> Option<PathBuf> {
    let candidates = [
        root.join("bin").join("larp.exe"),
        root.join("target/x86_64-pc-windows-msvc/release/larp.exe"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

pub fn is_build(root: &Path) -> bool {
    find_larp_exe(root).is_some()
}

pub fn inspect(root: &Path) -> BuildInfo {
    let build_txt = fs::read_to_string(root.join("BUILD.txt")).ok();
    let build_line = build_txt
        .as_deref()
        .and_then(|t| t.lines().next())
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty());
    let commit = build_txt.as_deref().and_then(|t| {
        t.lines()
            .find_map(|l| l.strip_prefix("Commit:"))
            .map(|c| c.trim().chars().take(12).collect::<String>())
    });
    let folder = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.display().to_string());
    // "LarpCity v1.3.1-amd-rc.2 - Windows AMD [Test] (FULL)" -> "LarpCity v1.3.1-amd-rc.2"
    let name = build_line
        .as_deref()
        .map(|l| l.split(" - ").next().unwrap_or(l).trim().to_string())
        .unwrap_or(folder);
    let game_dir_txt = fs::read_to_string(root.join("game-dir.txt"))
        .ok()
        .and_then(|t| {
            t.trim_start_matches('\u{feff}')
                .lines()
                .next()
                .map(|l| l.trim().to_string())
        })
        .filter(|l| !l.is_empty());
    BuildInfo {
        name,
        build_line,
        commit,
        larp_exe: find_larp_exe(root).map(|p| p.display().to_string()),
        has_linux_scripts: root.join("linux/run.sh").is_file(),
        linux_scripts: crate::scripts::kind(root),
        has_windows_scripts: root.join("bin/launch.ps1").is_file(),
        game_dir_txt,
    }
}

/// Builds in `dir` itself and up to two levels below it.
pub fn scan(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    walk(dir, 0, &mut found);
    found.sort();
    found
}

fn walk(dir: &Path, depth: u32, found: &mut Vec<PathBuf>) {
    if is_build(dir) {
        found.push(dir.to_path_buf());
        return;
    }
    if depth >= 2 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        let hidden = e.file_name().to_string_lossy().starts_with('.');
        if !hidden && p.is_dir() {
            walk(&p, depth + 1, found);
        }
    }
}

/// The game's exe from a folder or exe path, as linux/run.sh finds it.
pub fn resolve_game_exe(input: &str) -> Result<PathBuf> {
    let p = PathBuf::from(expand_home(input.trim()));
    if p.is_dir() {
        for c in [p.join(GAME_EXE), p.join("game").join(GAME_EXE)] {
            if c.is_file() {
                return Ok(c);
            }
        }
        return Err(Error::GameNotInFolder(p.display().to_string()));
    }
    if p.is_file() {
        return Ok(p);
    }
    Err(Error::GamePathMissing(p.display().to_string()))
}

pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// `~`, `$HOME` and `${HOME}` at the start of a path.
pub fn expand_home(s: &str) -> String {
    let Some(home) = home_dir() else { return s.to_string() };
    let home = home.display().to_string();
    for prefix in ["~", "$HOME", "${HOME}"] {
        if s == prefix {
            return home;
        }
        if let Some(rest) = s.strip_prefix(prefix) {
            if rest.starts_with('/') {
                return format!("{home}{rest}");
            }
        }
    }
    s.to_string()
}
