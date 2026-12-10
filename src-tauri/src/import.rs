//! Unpacking a downloaded build zip into a folder beside the other builds.

use anyhow::Context;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use crate::detect;
use crate::error::{Error, Result};

/// The folder most listed builds sit in, if it still exists.
pub fn peer_dir<'a>(build_paths: impl Iterator<Item = &'a str>) -> Option<PathBuf> {
    let mut count: HashMap<PathBuf, usize> = HashMap::new();
    for p in build_paths {
        if let Some(parent) = Path::new(p).parent().filter(|d| d.is_dir()) {
            *count.entry(parent.to_path_buf()).or_default() += 1;
        }
    }
    // Most builds first; ties go to the shorter path, then by name, so the choice is stable.
    count
        .into_iter()
        .max_by(|(a, n), (b, m)| n.cmp(m).then(b.as_os_str().len().cmp(&a.as_os_str().len())).then(b.cmp(a)))
        .map(|(d, _)| d)
}

/// The folder name a zip unpacks to: its file name without ".zip".
pub fn folder_name(zip: &Path) -> String {
    let name = zip.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let stem = name.strip_suffix(".zip").or_else(|| name.strip_suffix(".ZIP")).unwrap_or(&name);
    let clean: String = stem.chars().map(|c| if c == '/' || c == '\\' { '-' } else { c }).collect();
    if clean.trim().is_empty() || clean == "." || clean == ".." {
        "larp-build".into()
    } else {
        clean.trim().to_string()
    }
}

/// The one folder every entry is inside (as in "Larp/bin/larp.exe"), which is left out when unpacking.
fn shared_top(names: &[PathBuf]) -> Option<PathBuf> {
    let mut top: Option<&std::ffi::OsStr> = None;
    for n in names {
        let mut parts = n.components();
        let first = match parts.next() {
            Some(Component::Normal(f)) => f,
            _ => return None,
        };
        // A file at the top level means there is no single folder to leave out.
        if parts.next().is_none() && !n.as_os_str().to_string_lossy().ends_with('/') {
            return None;
        }
        match top {
            None => top = Some(first),
            Some(t) if t == first => {}
            Some(_) => return None,
        }
    }
    top.map(PathBuf::from)
}

pub struct Progress<'a> {
    pub report: &'a dyn Fn(u64, u64),
}

/// Unpacks `zip` into `parent/<zip name>` and returns that folder. It goes into a
/// hidden folder first and is renamed into place only once it is complete, so a
/// failed or cancelled import leaves nothing that looks like a build behind.
pub fn unpack(zip: &Path, parent: &Path, progress: Progress) -> Result<PathBuf> {
    let file = File::open(zip).with_context(|| format!("Could not open {}", zip.display()))?;
    let mut archive =
        zip::ZipArchive::new(file).with_context(|| format!("{} is not a zip file that can be read", zip.display()))?;

    // Entry names, refusing any that would land outside the folder.
    let mut names = Vec::with_capacity(archive.len());
    let mut total = 0u64;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).context("Could not read the zip's list of files")?;
        let Some(name) = entry.enclosed_name() else {
            return Err(anyhow::anyhow!("The zip has a file outside its own folder ({})", entry.name().unwrap_or_default()).into());
        };
        total += entry.size();
        names.push(if entry.is_dir() { PathBuf::from(format!("{}/", name.display())) } else { name });
    }
    let top = shared_top(&names);
    let strip = |n: &Path| -> PathBuf {
        match &top {
            Some(t) => n.strip_prefix(t).map(Path::to_path_buf).unwrap_or_else(|_| n.to_path_buf()),
            None => n.to_path_buf(),
        }
    };
    let rel: Vec<PathBuf> = names.iter().map(|n| strip(n)).collect();
    let has_exe = rel.iter().any(|r| {
        let s = r.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
        s == "bin/larp.exe" || s == "target/x86_64-pc-windows-msvc/release/larp.exe"
    });
    if !has_exe {
        return Err(Error::ZipNotABuild(zip.display().to_string()));
    }

    let dest = parent.join(folder_name(zip));
    if dest.exists() {
        return Err(Error::AlreadyExists(dest.display().to_string()));
    }
    std::fs::create_dir_all(parent).with_context(|| format!("Could not make {}", parent.display()))?;
    let work = parent.join(format!(".{}.unpacking", folder_name(zip)));
    if work.exists() {
        // Left by an import that was stopped part way; it is only ever ours.
        std::fs::remove_dir_all(&work).with_context(|| format!("Could not clear {}", work.display()))?;
    }

    let result = (|| -> Result<()> {
        let mut done = 0u64;
        let mut last = 0u64;
        let mut buf = vec![0u8; 1 << 20];
        for (i, rel) in rel.iter().enumerate() {
            let mut entry = archive.by_index(i).context("Could not read the zip")?;
            if rel.as_os_str().is_empty() {
                continue;
            }
            let out = work.join(rel);
            if entry.is_dir() {
                std::fs::create_dir_all(&out).with_context(|| format!("Could not make {}", out.display()))?;
                continue;
            }
            if entry.is_symlink() {
                // Builds hold no links; one in a download is not followed.
                continue;
            }
            if let Some(d) = out.parent() {
                std::fs::create_dir_all(d).with_context(|| format!("Could not make {}", d.display()))?;
            }
            let mut f = File::create(&out).with_context(|| format!("Could not write {}", out.display()))?;
            loop {
                let n = entry.read(&mut buf).with_context(|| format!("Could not unpack {}", rel.display()))?;
                if n == 0 {
                    break;
                }
                f.write_all(&buf[..n]).with_context(|| format!("Could not write {}", out.display()))?;
                done += n as u64;
                if done - last > total / 200 {
                    last = done;
                    (progress.report)(done, total);
                }
            }
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                if mode & 0o111 != 0 {
                    let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(0o755));
                }
            }
        }
        (progress.report)(total, total);
        if !detect::is_build(&work) {
            return Err(Error::ZipNotABuild(zip.display().to_string()));
        }
        std::fs::rename(&work, &dest)
            .with_context(|| format!("Could not move the unpacked build to {}", dest.display()))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&work);
    }
    result.map(|()| dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("larp-import-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn make_zip(path: &Path, files: &[(&str, &[u8])]) {
        let mut w = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, data) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored))
                .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn unpacks_beside_peers_without_the_top_folder() {
        let d = temp("ok");
        let z = d.join("larp-v9-amd-FULL.zip");
        make_zip(&z, &[("Larp/bin/larp.exe", b"MZ"), ("Larp/BUILD.txt", b"larp v9 - test\n")]);
        let seen = std::cell::Cell::new(0u64);
        let report = |done: u64, _total: u64| seen.set(done);
        let out = unpack(&z, &d.join("builds"), Progress { report: &report }).unwrap();
        assert_eq!(out, d.join("builds/larp-v9-amd-FULL"));
        assert!(out.join("bin/larp.exe").is_file());
        assert!(!d.join("builds/.larp-v9-amd-FULL.unpacking").exists());
        assert!(seen.get() > 0);
        assert!(matches!(unpack(&z, &d.join("builds"), Progress { report: &report }), Err(Error::AlreadyExists(_))));
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn refuses_a_zip_without_larp() {
        let d = temp("none");
        let z = d.join("other.zip");
        make_zip(&z, &[("readme.txt", b"hi")]);
        let r = unpack(&z, &d, Progress { report: &|_, _| {} });
        assert!(matches!(r, Err(Error::ZipNotABuild(_))));
        assert!(!d.join("other").exists());
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn picks_the_folder_most_builds_are_in() {
        let d = temp("peers");
        for n in ["a", "b", "c"] {
            std::fs::create_dir_all(d.join("games").join(n)).unwrap();
        }
        std::fs::create_dir_all(d.join("else/x")).unwrap();
        let paths: Vec<String> =
            ["games/a", "games/b", "else/x"].iter().map(|p| d.join(p).display().to_string()).collect();
        assert_eq!(peer_dir(paths.iter().map(String::as_str)), Some(d.join("games")));
        assert_eq!(peer_dir(std::iter::empty()), None);
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn names() {
        assert_eq!(folder_name(Path::new("/x/larp-v1.3.1-amd-rc.3-windows-amd-FULL.zip")), "larp-v1.3.1-amd-rc.3-windows-amd-FULL");
        assert_eq!(shared_top(&[PathBuf::from("Larp/bin/larp.exe"), PathBuf::from("Larp/")]), Some(PathBuf::from("Larp")));
        assert_eq!(shared_top(&[PathBuf::from("bin/larp.exe"), PathBuf::from("README.txt")]), None);
    }

    /// Unpacks a real zip: LARP_IMPORT_ZIP=<zip> LARP_IMPORT_TO=<folder> cargo test -- --ignored real_zip
    #[test]
    #[ignore]
    fn real_zip() {
        let (Ok(z), Ok(to)) = (std::env::var("LARP_IMPORT_ZIP"), std::env::var("LARP_IMPORT_TO")) else { return };
        let started = std::time::Instant::now();
        let out = unpack(Path::new(&z), Path::new(&to), Progress { report: &|_, _| {} }).unwrap();
        println!("unpacked to {} in {:?}", out.display(), started.elapsed());
    }
}
