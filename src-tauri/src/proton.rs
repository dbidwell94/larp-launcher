use crate::detect::home_dir;
use crate::error::{Error, Result};
use anyhow::Context;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtonVersion {
    pub path: String,
    pub name: String,
    /// "Steam", "Steam (Flatpak)", "Custom" (compatibilitytools.d) or "System".
    pub source: String,
    /// Proton can swap FSR 3.1 for FSR 4 (PROTON_FSR4_UPGRADE), as run.sh checks.
    pub fsr4: bool,
    /// Known trouble with larp, as run.sh's own checks see it.
    pub warning: Option<String>,
}

/// Steam folders, as linux/run.sh looks for them.
fn steam_roots() -> Vec<(PathBuf, &'static str)> {
    let Some(h) = home_dir() else { return Vec::new() };
    vec![
        (h.join(".local/share/Steam"), "Steam"),
        (h.join(".steam/root"), "Steam"),
        (h.join(".steam/steam"), "Steam"),
        (h.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"), "Steam (Flatpak)"),
        (h.join(".var/app/com.valvesoftware.Steam/data/Steam"), "Steam (Flatpak)"),
    ]
}

const SYSTEM_TOOLS: &[&str] = &["/usr/share/steam/compatibilitytools.d", "/usr/local/share/steam/compatibilitytools.d"];

/// `"path"  "/mnt/games/SteamLibrary"` lines of libraryfolders.vdf.
fn library_paths(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|l| {
            let l = l.trim();
            let rest = l.strip_prefix("\"path\"")?.trim();
            let v = rest.strip_prefix('"')?.strip_suffix('"')?;
            Some(PathBuf::from(v.replace("\\\\", "/")))
        })
        .collect()
}

/// `"display_name" "GE-Proton11-16"` in compatibilitytool.vdf.
fn display_name(dir: &Path) -> Option<String> {
    let t = std::fs::read_to_string(dir.join("compatibilitytool.vdf")).ok()?;
    t.lines().find_map(|l| {
        let rest = l.trim().strip_prefix("\"display_name\"")?.trim();
        rest.strip_prefix('"')?.strip_suffix('"').map(str::to_string)
    })
}

fn has_fsr4(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("proton")).map(|t| t.contains("PROTON_FSR4_UPGRADE")).unwrap_or(false)
}

/// GE-Proton 11 before 11-16 crashes RADV once host ray tracing starts, and
/// older proton-cachyos 11.0 builds abort on the first frame (run.sh skips both on AMD).
fn warning(dir: &Path, folder: &str) -> Option<String> {
    if let Some(rest) = folder.strip_prefix("GE-Proton11-") {
        let minor: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if minor.parse::<u32>().map(|m| m < 16).unwrap_or(false) {
            return Some("Crashes with ray tracing on AMD; GE-Proton11-16 or later works".into());
        }
    }
    if folder.starts_with("proton-cachyos") {
        let ver = std::fs::read_to_string(dir.join("version")).unwrap_or_default();
        if let Some(i) = ver.find("cachyos-11.0-") {
            let date: String = ver[i + "cachyos-11.0-".len()..].chars().take(8).collect();
            if date.len() == 8 && date.as_str() < "20261120" {
                return Some("Too old for larp on AMD: it aborts on the first frame".into());
            }
        }
    }
    None
}

fn version_of(dir: &Path, source: &str) -> Option<ProtonVersion> {
    if !dir.join("proton").is_file() {
        return None;
    }
    let folder = dir.file_name()?.to_string_lossy().into_owned();
    Some(ProtonVersion {
        path: dir.display().to_string(),
        name: display_name(dir).unwrap_or_else(|| folder.clone()),
        source: source.to_string(),
        fsr4: has_fsr4(dir),
        warning: warning(dir, &folder),
    })
}

fn children(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect())
        .unwrap_or_default()
}

/// Every Proton installed for this user or system-wide.
pub fn installed() -> Vec<ProtonVersion> {
    // Keyed by the real folder: ~/.steam/root is usually a link to ~/.local/share/Steam.
    let mut found: BTreeMap<PathBuf, ProtonVersion> = BTreeMap::new();
    let mut add = |dir: PathBuf, source: &str| {
        let key = std::fs::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
        if found.contains_key(&key) {
            return;
        }
        if let Some(v) = version_of(&dir, source) {
            found.insert(key, v);
        }
    };
    for (root, source) in steam_roots() {
        if !root.is_dir() {
            continue;
        }
        let mut libraries = vec![root.clone()];
        for vdf in [root.join("steamapps/libraryfolders.vdf"), root.join("config/libraryfolders.vdf")] {
            if let Ok(t) = std::fs::read_to_string(vdf) {
                libraries.extend(library_paths(&t));
            }
        }
        for lib in libraries {
            for dir in children(&lib.join("steamapps/common")) {
                let is_proton = dir.file_name().map(|n| n.to_string_lossy().starts_with("Proton")).unwrap_or(false);
                if is_proton {
                    add(dir, source);
                }
            }
        }
        for dir in children(&root.join("compatibilitytools.d")) {
            add(dir, "Custom");
        }
    }
    for sys in SYSTEM_TOOLS {
        for dir in children(Path::new(sys)) {
            add(dir, "System");
        }
    }
    let mut out: Vec<ProtonVersion> = found.into_values().collect();
    // By where it comes from, then Experimental and Hotfix, then newest first.
    let source_rank = |v: &ProtonVersion| match v.source.as_str() {
        "Steam" => 0,
        "Steam (Flatpak)" => 1,
        "Custom" => 2,
        _ => 3,
    };
    let name_rank = |v: &ProtonVersion| match v.name.as_str() {
        "Proton - Experimental" => 0,
        "Proton Hotfix" => 1,
        _ => 2,
    };
    out.sort_by(|a, b| {
        (source_rank(a), name_rank(a))
            .cmp(&(source_rank(b), name_rank(b)))
            .then_with(|| natural_cmp(&b.name, &a.name))
    });
    out
}

/// Names with numbers in them in number order: GE-Proton11-16 after GE-Proton11-3.
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    fn parts(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = Vec::new();
        for c in s.chars() {
            let digit = c.is_ascii_digit();
            match out.last_mut() {
                Some((d, p)) if *d == digit => p.push(c),
                _ => out.push((digit, c.to_string())),
            }
        }
        out
    }
    let (pa, pb) = (parts(&a.to_lowercase()), parts(&b.to_lowercase()));
    for ((da, sa), (db, sb)) in pa.iter().zip(pb.iter()) {
        let o = if *da && *db {
            sa.parse::<u64>().unwrap_or(0).cmp(&sb.parse::<u64>().unwrap_or(0))
        } else {
            sa.cmp(sb)
        };
        if o != std::cmp::Ordering::Equal {
            return o;
        }
    }
    pa.len().cmp(&pb.len())
}

/// The Proton run.sh picks when PROTONPATH is not set: asked of the common.sh
/// it uses (the build's own, whose rules change between releases, or the launcher's).
pub fn automatic(common: &Path, env: &BTreeMap<String, String>) -> Result<Option<String>> {
    if !common.is_file() {
        return Err(Error::NoLinuxScript("common.sh".into()));
    }
    // Only finding: larp_load_dirs reads linux.env, larp_find_proton looks at folders and the GPU.
    let script = r#"source "$1" >/dev/null 2>&1 || exit 3
larp_load_dirs >/dev/null 2>&1 || true
unset PROTONPATH
larp_find_proton 2>/dev/null"#;
    let mut cmd = Command::new("bash");
    crate::appimage::restore_env(&mut cmd);
    let mut child = cmd
        .args(["-c", script, "larp-find-proton"])
        .arg(common)
        .envs(env.iter().filter(|(k, _)| k.as_str() != "PROTONPATH"))
        .env_remove("PROTONPATH")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("Could not run bash to ask run.sh which Proton it picks")?;
    let started = Instant::now();
    loop {
        if child.try_wait().context("Could not ask run.sh which Proton it picks")?.is_some() {
            break;
        }
        if started.elapsed() > Duration::from_secs(10) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(anyhow::anyhow!("run.sh took too long to pick a Proton").into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let out = child.wait_with_output().context("Could not read which Proton run.sh picks")?;
    let path = String::from_utf8_lossy(&out.stdout).lines().last().unwrap_or("").trim().to_string();
    Ok((!path.is_empty()).then_some(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_library_folders() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"/home/u/.local/share/Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"/mnt/games/SteamLibrary\"\n\t\t\"label\"\t\t\"\"\n\t}\n}";
        assert_eq!(
            library_paths(vdf),
            vec![PathBuf::from("/home/u/.local/share/Steam"), PathBuf::from("/mnt/games/SteamLibrary")]
        );
    }

    #[test]
    fn sorts_versions_by_number() {
        let mut v = vec!["GE-Proton11-3", "GE-Proton11-16", "GE-Proton10-25", "GE-Proton11-16-rtsp"];
        v.sort_by(|a, b| natural_cmp(b, a));
        assert_eq!(v, vec!["GE-Proton11-16-rtsp", "GE-Proton11-16", "GE-Proton11-3", "GE-Proton10-25"]);
    }

    #[test]
    fn warns_about_early_ge_proton_11() {
        assert!(warning(Path::new("/x"), "GE-Proton11-3").is_some());
        assert!(warning(Path::new("/x"), "GE-Proton11-16").is_none());
        assert!(warning(Path::new("/x"), "GE-Proton10-25").is_none());
    }
}

#[cfg(test)]
mod machine {
    /// `cargo test -- --ignored --nocapture probe` lists what this machine has.
    #[test]
    #[ignore]
    fn probe() {
        for v in super::installed() {
            println!("{:<28} {:<16} fsr4={} {:?}  {}", v.name, v.source, v.fsr4, v.warning, v.path);
        }
        if let Ok(root) = std::env::var("LARP_PROBE_BUILD") {
            println!("automatic: {:?}", super::automatic(&std::path::Path::new(&root).join("linux/common.sh"), &Default::default()).map_err(|e| e.to_string()));
        }
    }
}
