//! Inside an AppImage, AppRun points PYTHONHOME, LD_LIBRARY_PATH, GTK_PATH and more
//! into the mounted image. Started programs (run.sh, umu-run, Proton) must not inherit
//! those: the system python3 then cannot find its own standard library.

use std::ffi::{OsStr, OsString};
use std::process::Command;

/// Set by AppRun for the launcher itself, never wanted by what it starts.
const APPRUN_ONLY: &[&str] = &["APPDIR", "APPIMAGE", "ARGV0", "OWD", "PYTHONDONTWRITEBYTECODE"];

/// What to change in the inherited environment: `None` removes the variable.
fn fixes<I>(appdir: &OsStr, vars: I) -> Vec<(OsString, Option<OsString>)>
where
    I: IntoIterator<Item = (OsString, OsString)>,
{
    let appdir = appdir.to_string_lossy();
    let appdir = appdir.trim_end_matches('/');
    if appdir.is_empty() {
        return Vec::new();
    }
    let inside = |p: &str| p == appdir || p.starts_with(&format!("{appdir}/"));
    let mut out = Vec::new();
    for (key, value) in vars {
        if APPRUN_ONLY.iter().any(|k| OsStr::new(k) == key) {
            out.push((key, None));
            continue;
        }
        let value = value.to_string_lossy();
        if !value.contains(appdir) {
            continue;
        }
        let kept: Vec<&str> = value.split(':').filter(|p| !p.is_empty() && !inside(p)).collect();
        if kept.is_empty() {
            out.push((key, None));
        } else {
            out.push((key, Some(kept.join(":").into())));
        }
    }
    out
}

/// Gives `cmd` the environment the launcher was started with, before AppRun changed it.
/// Does nothing outside an AppImage.
pub fn restore_env(cmd: &mut Command) {
    let Some(appdir) = std::env::var_os("APPDIR") else { return };
    for (key, value) in fixes(&appdir, std::env::vars_os()) {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(vars: &[(&str, &str)]) -> Vec<(String, Option<String>)> {
        fixes(OsStr::new("/tmp/.mount_x"), vars.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))))
            .into_iter()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect()
    }

    #[test]
    fn removes_appimage_only_values() {
        let out = run(&[
            ("PYTHONHOME", "/tmp/.mount_x/usr/"),
            ("PYTHONPATH", "/tmp/.mount_x/usr/share/pyshared/:"),
            ("APPDIR", "/tmp/.mount_x"),
            ("PYTHONDONTWRITEBYTECODE", "1"),
        ]);
        assert_eq!(
            out,
            vec![
                ("PYTHONHOME".into(), None),
                ("PYTHONPATH".into(), None),
                ("APPDIR".into(), None),
                ("PYTHONDONTWRITEBYTECODE".into(), None),
            ]
        );
    }

    #[test]
    fn keeps_the_system_part_of_paths() {
        let out = run(&[
            ("PATH", "/tmp/.mount_x/usr/bin/:/tmp/.mount_x/bin/:/usr/local/bin:/usr/bin"),
            ("XDG_DATA_DIRS", "/tmp/.mount_x/usr/share/:/usr/share"),
            ("HOME", "/home/me"),
            ("OTHER", "/tmp/.mount_xyz/bin"),
        ]);
        assert_eq!(
            out,
            vec![
                ("PATH".into(), Some("/usr/local/bin:/usr/bin".into())),
                ("XDG_DATA_DIRS".into(), Some("/usr/share".into())),
                ("OTHER".into(), Some("/tmp/.mount_xyz/bin".into())),
            ]
        );
    }

    #[test]
    fn nothing_without_appdir() {
        assert!(fixes(OsStr::new(""), [(OsString::from("PATH"), OsString::from("/usr/bin"))]).is_empty());
    }
}
