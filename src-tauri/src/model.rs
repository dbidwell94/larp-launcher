use serde::{Deserialize, Serialize};

/// One environment variable passed to larp (or to run.sh on Linux).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub key: String,
    pub value: String,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

/// Launch settings of one build. Empty strings mean "leave it to the build's
/// own defaults".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Game folder or game_scarlett_master.exe. Empty: the launcher's default
    /// game folder, then the build's own (game-dir.txt / linux.env).
    pub game_path: String,
    /// "series-x" or "series-s".
    pub console: String,
    /// "", "30", "40" or "60".
    pub frame_rate: String,
    /// "" (the game's own) or a number of MB.
    pub stream_budget: String,
    pub skip_intro: bool,
    pub env: Vec<EnvVar>,
    /// Extra arguments to larp.exe, before `--`.
    pub larp_args: String,
    /// Extra arguments to the game, after `--`.
    pub game_args: String,
    /// Linux: LARP_HOME (prefix, caches, saves, play.log). Empty: linux.env / XDG.
    pub larp_home: String,
    /// Folder for saves and the game's settings (LARP_DATA_DIR). Empty: the
    /// build's own (data in the package on Windows, <data folder>/data on Linux).
    pub saves_dir: String,
    /// Linux: WINEPREFIX, the Proton prefix. Empty: <data folder>/pfx, as run.sh.
    pub wine_prefix: String,
    /// Linux: PROTONPATH. Empty: run.sh finds Steam's Proton.
    pub proton_path: String,
    /// Linux: "auto", "amd" or "nvidia".
    pub gpu: String,
    /// Words put in front of the command, as `gamemoderun mangohud`.
    pub command_prefix: String,
    /// play.log to show and (Linux) to write. Empty: worked out from the rest.
    pub log_path: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            game_path: String::new(),
            console: "series-x".into(),
            frame_rate: String::new(),
            stream_budget: String::new(),
            skip_intro: true,
            env: Vec::new(),
            larp_args: String::new(),
            game_args: String::new(),
            larp_home: String::new(),
            saves_dir: String::new(),
            wine_prefix: String::new(),
            proton_path: String::new(),
            gpu: "auto".into(),
            command_prefix: String::new(),
            log_path: String::new(),
        }
    }
}

/// What a build's settings were before another build's settings were copied
/// over them.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Revert {
    pub settings: Settings,
    pub copied_from: String,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub id: String,
    pub path: String,
    /// The user's own name for it; empty shows the detected one.
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub revert: Option<Revert>,
    #[serde(default)]
    pub added_at: u64,
    #[serde(default)]
    pub last_launched: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Store {
    pub builds: Vec<Build>,
    pub default_game_path: String,
    pub selected: Option<String>,
    /// Keep the screen on and the computer awake while a game runs.
    pub keep_awake: bool,
    /// Named settings, for any build.
    pub profiles: Vec<crate::profiles::Profile>,
}

impl Default for Store {
    fn default() -> Self {
        Store {
            builds: Vec::new(),
            default_game_path: String::new(),
            selected: None,
            keep_awake: true,
            profiles: Vec::new(),
        }
    }
}

/// What the launcher finds in a build's folder.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    pub name: String,
    pub build_line: Option<String>,
    pub commit: Option<String>,
    pub larp_exe: Option<String>,
    pub has_linux_scripts: bool,
    /// Whose linux/ scripts the build has: its own, the launcher's, or none.
    pub linux_scripts: crate::scripts::Kind,
    pub has_windows_scripts: bool,
    pub game_dir_txt: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildView {
    #[serde(flatten)]
    pub build: Build,
    pub info: BuildInfo,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    pub builds: Vec<BuildView>,
    pub default_game_path: String,
    pub selected: Option<String>,
    pub keep_awake: bool,
    pub profiles: Vec<crate::profiles::Profile>,
    pub platform: &'static str,
    /// Builds forgotten on this load because their folder is gone.
    pub forgotten: Vec<String>,
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
