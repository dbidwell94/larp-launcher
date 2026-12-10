//! Saved settings, and share codes to pass settings to someone else.
//!
//! A share code holds only what means the same on another computer: folders
//! (game, data, prefix, Proton, saves, log) stay with the build they are on.

use crate::error::{Error, Result};
use crate::model::{EnvVar, Settings};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

/// Starts every share code; the number is the format's version.
const PREFIX: &str = "larp1.";
/// A decoded code larger than this is not settings.
const MAX_JSON: u64 = 256 * 1024;

/// The settings a share code carries.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Portable {
    pub console: String,
    pub frame_rate: String,
    pub stream_budget: String,
    pub skip_intro: bool,
    pub env: Vec<EnvVar>,
    pub larp_args: String,
    pub game_args: String,
    pub gpu: String,
    pub command_prefix: String,
}

impl Default for Portable {
    fn default() -> Self {
        Portable::of(&Settings::default())
    }
}

impl Portable {
    pub fn of(s: &Settings) -> Self {
        Portable {
            console: s.console.clone(),
            frame_rate: s.frame_rate.clone(),
            stream_budget: s.stream_budget.clone(),
            skip_intro: s.skip_intro,
            env: s.env.clone(),
            larp_args: s.larp_args.clone(),
            game_args: s.game_args.clone(),
            gpu: s.gpu.clone(),
            command_prefix: s.command_prefix.clone(),
        }
    }

    fn apply(&self, s: &mut Settings) {
        s.console = self.console.clone();
        s.frame_rate = self.frame_rate.clone();
        s.stream_budget = self.stream_budget.clone();
        s.skip_intro = self.skip_intro;
        s.env = self.env.clone();
        s.larp_args = self.larp_args.clone();
        s.game_args = self.game_args.clone();
        s.gpu = self.gpu.clone();
        s.command_prefix = self.command_prefix.clone();
    }
}

/// The folders of a build's settings: kept in settings saved on this computer only.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Folders {
    pub game_path: String,
    pub larp_home: String,
    pub saves_dir: String,
    pub wine_prefix: String,
    pub proton_path: String,
    pub log_path: String,
}

impl Folders {
    pub fn of(s: &Settings) -> Self {
        Folders {
            game_path: s.game_path.clone(),
            larp_home: s.larp_home.clone(),
            saves_dir: s.saves_dir.clone(),
            wine_prefix: s.wine_prefix.clone(),
            proton_path: s.proton_path.clone(),
            log_path: s.log_path.clone(),
        }
    }

    fn apply(&self, s: &mut Settings) {
        s.game_path = self.game_path.clone();
        s.larp_home = self.larp_home.clone();
        s.saves_dir = self.saves_dir.clone();
        s.wine_prefix = self.wine_prefix.clone();
        s.proton_path = self.proton_path.clone();
        s.log_path = self.log_path.clone();
    }
}

/// Named settings kept by the launcher, for any build.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub settings: Portable,
    /// Saved from a build here: its folders too. From a share code: none, so
    /// applying it leaves the build's folders as they are.
    #[serde(default)]
    pub folders: Option<Folders>,
    #[serde(default)]
    pub saved_at: u64,
}

impl Profile {
    /// `current` with this profile's settings put over it.
    pub fn applied_to(&self, current: &Settings) -> Settings {
        let mut s = current.clone();
        self.settings.apply(&mut s);
        if let Some(f) = &self.folders {
            f.apply(&mut s);
        }
        s
    }
}

/// What a share code holds.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Shared {
    /// The sender's name for these settings; may be empty.
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub settings: Portable,
}

impl Shared {
    pub fn applied_to(&self, current: &Settings) -> Settings {
        let mut s = current.clone();
        self.settings.apply(&mut s);
        s
    }
}

pub fn encode(shared: &Shared) -> Result<String> {
    let json = serde_json::to_vec(shared).map_err(|e| anyhow::anyhow!(e).context("Could not write the share code"))?;
    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
    z.write_all(&json).and_then(|_| z.finish()).map(|bytes| format!("{PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes))).map_err(
        |e| anyhow::anyhow!(e).context("Could not write the share code").into(),
    )
}

pub fn decode(code: &str) -> Result<Shared> {
    // Chat apps wrap long text and add spaces; quotes come with copying from code blocks.
    let code: String = code.chars().filter(|c| !c.is_whitespace() && !matches!(c, '`' | '"' | '\'')).collect();
    if code.is_empty() {
        return Err(Error::BadShareCode("it is empty".into()));
    }
    let Some(body) = code.strip_prefix(PREFIX) else {
        return Err(match code.split_once('.') {
            Some((p, _)) if p.starts_with("larp") => {
                Error::BadShareCode("it was made by a newer launcher; update this one to use it".into())
            }
            _ => Error::BadShareCode(format!("it does not start with {PREFIX}")),
        });
    };
    let bytes = URL_SAFE_NO_PAD
        .decode(body.trim_end_matches('='))
        .map_err(|_| Error::BadShareCode("part of it is missing or was changed".into()))?;
    let mut json = Vec::new();
    flate2::read::DeflateDecoder::new(bytes.as_slice())
        .take(MAX_JSON + 1)
        .read_to_end(&mut json)
        .map_err(|_| Error::BadShareCode("part of it is missing or was changed".into()))?;
    if json.len() as u64 > MAX_JSON {
        return Err(Error::BadShareCode("it is far too large to be settings".into()));
    }
    serde_json::from_slice(&json).map_err(|_| Error::BadShareCode("it does not hold launcher settings".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Settings {
        Settings {
            game_path: "/games/x".into(),
            wine_prefix: "/pfx".into(),
            frame_rate: "60".into(),
            console: "series-s".into(),
            env: vec![EnvVar { key: "LARP_UPSCALER".into(), value: "fsr".into(), enabled: true }],
            command_prefix: "gamemoderun".into(),
            ..Settings::default()
        }
    }

    #[test]
    fn round_trips_and_leaves_folders_out() {
        let shared = Shared { name: "Smooth 60".into(), settings: Portable::of(&sample()) };
        let code = encode(&shared).unwrap();
        assert!(code.starts_with(PREFIX));
        assert!(!code.contains("/games/x"));
        assert_eq!(decode(&code).unwrap(), shared);
    }

    #[test]
    fn tolerates_wrapping_and_quotes() {
        let code = encode(&Shared { name: String::new(), settings: Portable::of(&sample()) }).unwrap();
        let (a, b) = code.split_at(code.len() / 2);
        let messy = format!("  `{a}\n  {b}`  ");
        assert_eq!(decode(&messy).unwrap().settings.frame_rate, "60");
    }

    #[test]
    fn applying_a_share_code_keeps_this_builds_folders() {
        let mine = Settings { game_path: "/mine".into(), proton_path: "/proton".into(), ..Settings::default() };
        let got = Shared { name: String::new(), settings: Portable::of(&sample()) }.applied_to(&mine);
        assert_eq!(got.game_path, "/mine");
        assert_eq!(got.proton_path, "/proton");
        assert_eq!(got.frame_rate, "60");
        assert_eq!(got.console, "series-s");
    }

    #[test]
    fn a_profile_saved_here_brings_its_folders() {
        let p = Profile {
            id: "p".into(),
            name: "n".into(),
            settings: Portable::of(&sample()),
            folders: Some(Folders::of(&sample())),
            saved_at: 0,
        };
        let got = p.applied_to(&Settings { game_path: "/mine".into(), ..Settings::default() });
        assert_eq!(got, sample());
    }

    #[test]
    fn bad_codes_say_why() {
        for (code, want) in [
            ("", "empty"),
            ("hello", "does not start"),
            ("larp9.abc", "newer launcher"),
            ("larp1.!!!", "missing or was changed"),
            ("larp1.AAAA", "missing or was changed"),
        ] {
            let msg = match decode(code) {
                Err(Error::BadShareCode(m)) => m,
                other => panic!("{code}: {other:?}"),
            };
            assert!(msg.contains(want), "{code}: {msg}");
        }
    }
}
