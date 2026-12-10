use crate::detect::expand_home;
use crate::logs::LinuxDirs;
use crate::model::{Build, Settings};
use anyhow::Context;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// The folder larp keeps saves and the game's settings in (LARP_DATA_DIR):
/// this build's choice, else where its launcher puts it.
pub fn data_dir(build: &Build, linux: bool) -> PathBuf {
    let s = &build.settings;
    if !s.saves_dir.trim().is_empty() {
        return PathBuf::from(expand_home(s.saves_dir.trim()));
    }
    auto_data_dir(build, linux)
}

/// Where the build's own launcher puts it: data\ in the package on Windows,
/// <data folder>/data under run.sh.
pub fn auto_data_dir(build: &Build, linux: bool) -> PathBuf {
    if linux {
        LinuxDirs::new(&build.settings).data().join("data")
    } else {
        Path::new(&build.path).join("data")
    }
}

/// The same folder, however it was written.
pub fn same_dir(a: &Path, b: &Path) -> bool {
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    canon(a) == canon(b)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TitleSaves {
    /// The title's id, the folder name under the data folder.
    pub title: String,
    pub files: u64,
    pub bytes: u64,
    /// Seconds since 1970 of the newest save file.
    pub newest: Option<u64>,
    /// Earlier saves kept aside (saves-*), newest first.
    pub backups: Vec<String>,
}

fn walk(dir: &Path, files: &mut u64, bytes: &mut u64, newest: &mut Option<u64>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            walk(&e.path(), files, bytes, newest);
        } else {
            *files += 1;
            *bytes += meta.len();
            let m = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_secs());
            if m > *newest {
                *newest = m;
            }
        }
    }
}

/// What saves a data folder holds, per title.
pub fn summary(data: &Path) -> Vec<TitleSaves> {
    let Ok(entries) = std::fs::read_dir(data) else { return Vec::new() };
    let mut out = Vec::new();
    for e in entries.flatten() {
        let dir = e.path();
        let saves = dir.join("saves");
        if !saves.is_dir() {
            continue;
        }
        let (mut files, mut bytes, mut newest) = (0, 0, None);
        walk(&saves, &mut files, &mut bytes, &mut newest);
        let mut backups: Vec<String> = std::fs::read_dir(&dir)
            .map(|r| {
                r.flatten()
                    .map(|b| b.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.starts_with("saves-") && dir.join(n).is_dir())
                    .collect()
            })
            .unwrap_or_default();
        backups.sort_by(|a, b| b.cmp(a));
        out.push(TitleSaves { title: e.file_name().to_string_lossy().into_owned(), files, bytes, newest, backups });
    }
    out.sort_by(|a, b| a.title.cmp(&b.title));
    out
}

/// UTC "20261209-214501" for backup folder names.
fn stamp(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    pub titles: Vec<String>,
    /// Where each title's earlier saves were moved, if it had any.
    pub backups: Vec<String>,
}

/// Copies the saves of every title in `from` into `to`. A title's saves already
/// in `to` are first renamed to saves-before-copy-<time>, never overwritten.
pub fn copy_saves(from: &Path, to: &Path, now_secs: u64) -> anyhow::Result<CopyResult> {
    let titles: Vec<String> = summary(from).into_iter().map(|t| t.title).collect();
    if titles.is_empty() {
        anyhow::bail!("There are no saves in {}", from.display());
    }
    let mut result = CopyResult { titles: titles.clone(), backups: Vec::new() };
    for title in titles {
        let src = from.join(&title).join("saves");
        let dst_title = to.join(&title);
        let dst = dst_title.join("saves");
        std::fs::create_dir_all(&dst_title).with_context(|| format!("Could not make {}", dst_title.display()))?;
        if dst.exists() {
            let backup = dst_title.join(format!("saves-before-copy-{}", stamp(now_secs)));
            std::fs::rename(&dst, &backup)
                .with_context(|| format!("Could not move the saves in {} aside", dst_title.display()))?;
            result.backups.push(backup.display().to_string());
        }
        copy_dir(&src, &dst).with_context(|| format!("Could not copy {} to {}", src.display(), dst.display()))?;
    }
    Ok(result)
}

pub fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let to = dst.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &to)?;
        } else {
            std::fs::copy(e.path(), &to)?;
        }
    }
    Ok(())
}

/// The environment that points larp at a chosen saves folder.
pub fn env_for(s: &Settings, linux: bool) -> Vec<(String, String)> {
    let dir = s.saves_dir.trim();
    if dir.is_empty() {
        return Vec::new();
    }
    let dir = expand_home(dir);
    if !linux {
        return vec![("LARP_DATA_DIR".into(), dir)];
    }
    // larp.exe runs under Wine: Z: is the Linux root. Steam's container sees only the
    // folders it is told of; run.sh adds this list to its own (and leaves out /home).
    vec![
        ("LARP_DATA_DIR".into(), format!("Z:{}", dir.replace('/', "\\"))),
        ("PRESSURE_VESSEL_FILESYSTEMS_RW".into(), dir),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamps_utc_dates() {
        assert_eq!(stamp(0), "19700101-000000");
        assert_eq!(stamp(1_796_854_501), "20261209-221501");
        assert_eq!(stamp(951_782_400), "20000229-000000");
        assert_eq!(stamp(1_765_324_800 + 3661), "20251210-010101");
    }

    #[test]
    fn copies_saves_and_keeps_the_old_ones() {
        let base = std::env::temp_dir().join(format!("larp-saves-{}", std::process::id()));
        let (a, b) = (base.join("a"), base.join("b"));
        std::fs::create_dir_all(a.join("T1/saves/u1")).unwrap();
        std::fs::write(a.join("T1/saves/u1/slot0"), b"new").unwrap();
        std::fs::write(a.join("T1/settings.ini"), b"a's settings").unwrap();
        std::fs::create_dir_all(b.join("T1/saves/u1")).unwrap();
        std::fs::write(b.join("T1/saves/u1/slot0"), b"old").unwrap();

        let r = copy_saves(&a, &b, 0).unwrap();
        assert_eq!(r.titles, vec!["T1"]);
        assert_eq!(std::fs::read(b.join("T1/saves/u1/slot0")).unwrap(), b"new");
        assert_eq!(std::fs::read(b.join("T1/saves-before-copy-19700101-000000/u1/slot0")).unwrap(), b"old");
        // Only saves: the game's settings stay as they were.
        assert!(!b.join("T1/settings.ini").exists());

        let s = summary(&b);
        assert_eq!(s[0].files, 1);
        assert_eq!(s[0].backups, vec!["saves-before-copy-19700101-000000"]);
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn linux_saves_folder_is_a_wine_path() {
        let s = Settings { saves_dir: "/mnt/games/larp-saves".into(), ..Settings::default() };
        let env = env_for(&s, true);
        assert_eq!(env[0], ("LARP_DATA_DIR".into(), "Z:\\mnt\\games\\larp-saves".into()));
        assert_eq!(env[1].1, "/mnt/games/larp-saves");
    }
}
