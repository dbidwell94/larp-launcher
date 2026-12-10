use crate::detect::{expand_home, home_dir};
use crate::model::Settings;
use anyhow::Context;
use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Removes terminal escape sequences (colors, cursor moves, titles) and the
/// carriage returns of Windows line ends.
pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.next() {
                // CSI: ESC [ params... final byte in @..~
                Some('[') => {
                    for n in chars.by_ref() {
                        if ('@'..='~').contains(&n) {
                            break;
                        }
                    }
                }
                // OSC / DCS / PM / APC: up to BEL or ESC \
                Some(']') | Some('P') | Some('^') | Some('_') => {
                    while let Some(n) = chars.next() {
                        if n == '\u{7}' {
                            break;
                        }
                        if n == '\u{1b}' {
                            if chars.peek() == Some(&'\\') {
                                chars.next();
                            }
                            break;
                        }
                    }
                }
                // Two-byte sequences (charset selection takes one more).
                Some('(') | Some(')') | Some('*') | Some('+') => {
                    chars.next();
                }
                _ => {}
            },
            // C1 CSI
            '\u{9b}' => {
                for n in chars.by_ref() {
                    if ('@'..='~').contains(&n) {
                        break;
                    }
                }
            }
            '\n' | '\t' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// KEY=value lines of a shell env file such as ~/.config/larp/linux.env.
/// Only plain assignments; nothing is run.
pub fn parse_env_file(text: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else { continue };
        let k = k.trim();
        if k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            continue;
        }
        let v = v.trim();
        let v = v
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .or_else(|| v.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
            .unwrap_or(v);
        map.insert(k.to_string(), v.to_string());
    }
    map
}

fn xdg(var: &str, fallback: &str) -> PathBuf {
    std::env::var_os(var)
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().unwrap_or_default().join(fallback))
}

pub fn linux_env_file() -> PathBuf {
    if let Some(p) = std::env::var_os("LARP_LINUX_CONFIG") {
        return PathBuf::from(p);
    }
    xdg("XDG_CONFIG_HOME", ".config").join("larp/linux.env")
}

/// The play.log a build writes, worked out the way linux/run.sh and
/// bin/launch.ps1 do.
pub fn resolve_log_path(build_root: &Path, s: &Settings, linux: bool) -> PathBuf {
    if !s.log_path.trim().is_empty() {
        return PathBuf::from(expand_home(s.log_path.trim()));
    }
    let env_of = |k: &str| {
        s.env
            .iter()
            .rev()
            .find(|e| e.enabled && e.key == k && !e.value.is_empty())
            .map(|e| expand_home(&e.value))
    };
    if !linux {
        return build_root.join("logs").join("play.log");
    }
    if let Some(p) = env_of("LARP_LINUX_LOG") {
        return PathBuf::from(p);
    }
    let file_env = std::fs::read_to_string(linux_env_file())
        .map(|t| parse_env_file(&t))
        .unwrap_or_default();
    let from_file = |k: &str| file_env.get(k).filter(|v| !v.is_empty()).map(|v| expand_home(v));
    let home = (!s.larp_home.trim().is_empty())
        .then(|| expand_home(s.larp_home.trim()))
        .or_else(|| env_of("LARP_HOME"));
    // run.sh: an exported variable wins over linux.env, and LARP_LINUX_LOG over
    // LARP_LINUX_DATA over LARP_HOME.
    if let Some(log) = from_file("LARP_LINUX_LOG") {
        return PathBuf::from(log);
    }
    let data = env_of("LARP_LINUX_DATA")
        .or_else(|| from_file("LARP_LINUX_DATA"))
        .or(home)
        .or_else(|| from_file("LARP_HOME"));
    match data {
        Some(d) => PathBuf::from(d).join("play.log"),
        None => xdg("XDG_DATA_HOME", ".local/share").join("larp/play.log"),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogChunk {
    pub text: String,
    pub next_offset: u64,
    /// The file is new or shorter than before: drop what was shown.
    pub reset: bool,
    pub exists: bool,
    pub size: u64,
}

/// At most this much is read in one call; the first read of a big log shows its tail.
const MAX_READ: u64 = 4 * 1024 * 1024;

pub fn read_chunk(path: &Path, offset: u64) -> anyhow::Result<LogChunk> {
    let mut f = match File::open(path) {
        Ok(f) => f,
        Err(_) => {
            return Ok(LogChunk { text: String::new(), next_offset: 0, reset: offset > 0, exists: false, size: 0 })
        }
    };
    let what = || format!("Could not read {}", path.display());
    let size = f.metadata().with_context(what)?.len();
    let mut reset = size < offset;
    let mut start = if reset { 0 } else { offset };
    if size - start > MAX_READ {
        // Too much to show: skip to the tail and show it alone.
        reset = true;
        start = size - MAX_READ;
    }
    f.seek(SeekFrom::Start(start)).with_context(what)?;
    let mut buf = Vec::new();
    f.take(size - start).read_to_end(&mut buf).with_context(what)?;
    // Only whole lines, so a line being written is not cut in two.
    let end = match buf.iter().rposition(|&b| b == b'\n') {
        Some(i) => i + 1,
        None if buf.len() as u64 >= MAX_READ => buf.len(),
        None => 0,
    };
    buf.truncate(end);
    let mut text = String::from_utf8_lossy(&buf).into_owned();
    // A tail read starts mid-line: drop that partial first line.
    if reset && start > 0 {
        if let Some(i) = text.find('\n') {
            text.drain(..=i);
        }
    }
    Ok(LogChunk { text: strip_ansi(&text), next_offset: start + end as u64, reset, exists: true, size })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_colors_from_tracing_lines() {
        let line = "\u{1b}[2m2026-12-09T18:09:51.531915Z\u{1b}[0m \u{1b}[32m INFO\u{1b}[0m \u{1b}[2mlarp:\u{1b}[0m hello\r\n";
        assert_eq!(strip_ansi(line), "2026-12-09T18:09:51.531915Z  INFO larp: hello\n");
    }

    #[test]
    fn strips_osc_and_cursor_sequences() {
        assert_eq!(strip_ansi("\u{1b}]0;title\u{7}a\u{1b}[2K\u{1b}[1Gb\u{1b}(Bc"), "abc");
        assert_eq!(strip_ansi("x\u{1b}]8;;http://a\u{1b}\\link\u{1b}]8;;\u{1b}\\y"), "xlinky");
    }

    #[test]
    fn keeps_unicode_and_tabs() {
        assert_eq!(strip_ansi("é\tü → ok"), "é\tü → ok");
    }

    #[test]
    fn parses_env_files() {
        let m = parse_env_file("# c\nexport LARP_HOME=\"/x/y\"\nLARP_FRAME_RATE=60\nbad line\nA='q'\n");
        assert_eq!(m["LARP_HOME"], "/x/y");
        assert_eq!(m["LARP_FRAME_RATE"], "60");
        assert_eq!(m["A"], "q");
        assert_eq!(m.len(), 3);
    }

    #[test]
    fn windows_log_is_in_the_package() {
        let s = Settings::default();
        assert_eq!(resolve_log_path(Path::new("/b"), &s, false), PathBuf::from("/b/logs/play.log"));
    }

    #[test]
    fn larp_home_setting_decides_linux_log() {
        let s = Settings { larp_home: "/data/larp".into(), ..Settings::default() };
        assert_eq!(resolve_log_path(Path::new("/b"), &s, true), PathBuf::from("/data/larp/play.log"));
    }

    #[test]
    fn reads_whole_lines_and_resets_on_truncate() {
        let dir = std::env::temp_dir().join(format!("larp-launcher-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("play.log");
        std::fs::write(&p, "one\n\u{1b}[31mtwo\u{1b}[0m\npart").unwrap();
        let c = read_chunk(&p, 0).unwrap();
        assert_eq!(c.text, "one\ntwo\n");
        let c2 = read_chunk(&p, c.next_offset).unwrap();
        assert_eq!(c2.text, "");
        std::fs::write(&p, "new\n").unwrap();
        let c3 = read_chunk(&p, c.next_offset).unwrap();
        assert!(c3.reset);
        assert_eq!(c3.text, "new\n");
        std::fs::remove_dir_all(&dir).ok();
    }
}
