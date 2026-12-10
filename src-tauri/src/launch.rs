use crate::detect::{expand_home, find_larp_exe, resolve_game_exe};
use crate::logs::{linux_env_file, parse_env_file, resolve_log_path};
use crate::error::{Error, Result};
use crate::model::{Build, Settings};
use anyhow::Context;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// A command ready to start, also shown to the user as a preview.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub program: String,
    pub args: Vec<String>,
    /// Variables set for the command (on Windows, every LARP_ variable it sees).
    pub env: BTreeMap<String, String>,
    /// LARP_ variables taken away from the environment first.
    pub clear_larp_env: bool,
    pub cwd: String,
    pub log_path: String,
    /// Where the command's own output goes, when it is not play.log.
    pub output_path: Option<String>,
    pub warnings: Vec<String>,
}

fn words(s: &str, what: &'static str) -> Result<Vec<String>> {
    if s.trim().is_empty() {
        return Ok(Vec::new());
    }
    shlex::split(s).ok_or_else(|| Error::UnclosedQuotes { what, text: s.to_string() })
}

fn user_env(s: &Settings) -> impl Iterator<Item = (&str, &str)> {
    s.env
        .iter()
        .filter(|e| e.enabled && !e.key.trim().is_empty())
        .map(|e| (e.key.trim(), e.value.as_str()))
}

/// The game's exe: this build's setting, then the launcher-wide one, then the
/// build's own configuration.
fn game_input(build: &Build, default_game: &str, linux: bool) -> Option<String> {
    let s = &build.settings;
    if !s.game_path.trim().is_empty() {
        return Some(s.game_path.clone());
    }
    if !default_game.trim().is_empty() {
        return Some(default_game.to_string());
    }
    let root = Path::new(&build.path);
    if linux {
        // What run.sh would read, LARP_GAME_EXE, found here so the game can be
        // passed first: run.sh takes its first bare word as the game, and
        // without one it would take the value of --console.
        let from_settings = user_env(s).filter(|(k, v)| *k == "LARP_GAME_EXE" && !v.is_empty()).last();
        if let Some((_, v)) = from_settings {
            return Some(v.to_string());
        }
        return std::fs::read_to_string(linux_env_file())
            .ok()
            .and_then(|t| parse_env_file(&t).remove("LARP_GAME_EXE"))
            .filter(|v| !v.is_empty());
    }
    std::fs::read_to_string(root.join("game-dir.txt"))
        .ok()
        .and_then(|t| t.trim_start_matches('\u{feff}').lines().next().map(|l| l.trim().to_string()))
        .filter(|l| !l.is_empty())
}

pub fn plan(build: &Build, default_game: &str, output_dir: &Path) -> Result<Plan> {
    if cfg!(windows) {
        plan_windows(build, default_game)
    } else {
        plan_linux(build, default_game, output_dir, false)
    }
}

/// bin/launch.ps1, done here so that each setting can be changed: the same
/// defaults, then the package's user.env, then this launcher's settings.
fn plan_windows(build: &Build, default_game: &str) -> Result<Plan> {
    let root = PathBuf::from(&build.path);
    let s = &build.settings;
    let larp = find_larp_exe(&root).ok_or(Error::NoLarpExe)?;
    let game = game_input(build, default_game, false).ok_or(Error::NoGame)?;
    let game = resolve_game_exe(&game)?;
    let bin = root.join("bin");
    let mut warnings = Vec::new();

    let mut env = BTreeMap::new();
    let mut set = |k: &str, v: String| {
        env.insert(k.to_string(), v);
    };
    set("LARP_CACHE_DIR", root.join("cache").display().to_string());
    set("LARP_DATA_DIR", root.join("data").display().to_string());
    set("LARP_FRAME_RATE", if s.frame_rate.is_empty() { "60".into() } else { s.frame_rate.clone() });
    set("LARP_DLSS_PATH", bin.join("dlss").display().to_string());
    set("LARP_FSR_PATH", bin.join("fsr").display().to_string());
    set("LARP_DS_TRIGGERS", "1".into());
    set("LARP_PROMPTS", "auto".into());
    set("LARP_TRAINER", "1".into());
    if let Ok(t) = std::fs::read_to_string(root.join("user.env")) {
        warnings.push("The build's user.env is applied before these settings".into());
        for (k, v) in parse_env_file(&t) {
            if v.is_empty() {
                env.remove(&k);
            } else {
                env.insert(k, v);
            }
        }
    }
    if root.join("user.ps1").is_file() {
        warnings.push("The build's user.ps1 is not run by this launcher; put its variables here".into());
    }
    for (k, v) in crate::saves::env_for(s, false) {
        env.insert(k, v);
    }
    for (k, v) in user_env(s) {
        if v.is_empty() {
            env.remove(k);
        } else {
            env.insert(k.to_string(), v.to_string());
        }
    }

    let mut args = vec!["run".to_string(), game.display().to_string(), "--execute".into()];
    if s.console == "series-s" {
        args.extend(["--console".into(), "series-s".into()]);
    }
    if !s.stream_budget.trim().is_empty() {
        args.extend(["--stream-budget".into(), s.stream_budget.trim().into()]);
    }
    args.extend(words(&s.larp_args, "larp arguments")?);
    args.push("--".into());
    if s.skip_intro {
        args.push("-skipToIIS".into());
    }
    args.extend(words(&s.game_args, "game arguments")?);

    let prefix = words(&s.command_prefix, "command prefix")?;
    let (program, args) = with_prefix(prefix, larp.display().to_string(), args);
    Ok(Plan {
        program,
        args,
        env,
        clear_larp_env: true,
        cwd: root.display().to_string(),
        log_path: resolve_log_path(&root, s, false).display().to_string(),
        output_path: None,
        warnings,
    })
}

/// The variables run.sh gets from a build's settings.
pub fn linux_env(s: &Settings) -> BTreeMap<String, String> {
    let mut env = BTreeMap::new();
    if !s.larp_home.trim().is_empty() {
        env.insert("LARP_HOME".into(), expand_home(s.larp_home.trim()));
    }
    if !s.wine_prefix.trim().is_empty() {
        env.insert("WINEPREFIX".into(), expand_home(s.wine_prefix.trim()));
    }
    if !s.proton_path.trim().is_empty() {
        env.insert("PROTONPATH".into(), expand_home(s.proton_path.trim()));
    }
    if !s.frame_rate.is_empty() {
        env.insert("LARP_FRAME_RATE".into(), s.frame_rate.clone());
    }
    env.extend(crate::saves::env_for(s, true));
    for (k, v) in user_env(s) {
        env.insert(k.to_string(), v.to_string());
    }
    env
}

/// linux/run.sh with this build's settings as its environment and arguments.
pub fn plan_linux(build: &Build, default_game: &str, output_dir: &Path, setup: bool) -> Result<Plan> {
    let root = PathBuf::from(&build.path);
    let s = &build.settings;
    let script_name = if setup { "setup.sh" } else { "run.sh" };
    let script = root.join("linux").join(script_name);
    let mut warnings = Vec::new();
    if crate::scripts::kind(&root) == crate::scripts::Kind::None {
        warnings.push(
            "This build ships no Linux scripts, so the launcher puts its own in linux/ when it starts. \
             Builds that have larp's scripts always use those."
                .to_string(),
        );
    } else if !script.is_file() {
        return Err(Error::NoLinuxScript(script_name.into()));
    }
    if find_larp_exe(&root).is_none() {
        return Err(Error::NoLarpExe);
    }
    let mut env = linux_env(s);
    let log = resolve_log_path(&root, s, true);
    env.insert("LARP_LINUX_LOG".into(), log.display().to_string());

    let mut args = vec![script.display().to_string()];
    if !setup {
        args.push("--no-tail".into());
        if !s.gpu.is_empty() && s.gpu != "auto" {
            args.extend(["--gpu".into(), s.gpu.clone()]);
        }
        // run.sh takes its first bare word as the game: it must come before any option value.
        let game = game_input(build, default_game, true).ok_or(Error::NoGame)?;
        args.push(resolve_game_exe(&game)?.display().to_string());
        args.extend(["--console".into(), s.console.clone()]);
        if !s.stream_budget.trim().is_empty() {
            args.extend(["--stream-budget".into(), s.stream_budget.trim().into()]);
        }
        args.extend(words(&s.larp_args, "larp arguments")?);
        let mut game_args = Vec::new();
        if s.skip_intro {
            game_args.push("-skipToIIS".to_string());
        }
        game_args.extend(words(&s.game_args, "game arguments")?);
        if !game_args.is_empty() {
            // run.sh eats the first `--`; the second reaches larp.exe, which hands the rest to the game.
            args.extend(["--".into(), "--".into()]);
            args.extend(game_args);
        }
    }
    let prefix = words(&s.command_prefix, "command prefix")?;
    let (program, args) = if setup {
        ("bash".to_string(), args)
    } else {
        with_prefix(prefix, "bash".into(), args)
    };
    Ok(Plan {
        program,
        args,
        env,
        clear_larp_env: false,
        cwd: root.display().to_string(),
        log_path: log.display().to_string(),
        output_path: Some(output_dir.join(format!("{}.log", build.id)).display().to_string()),
        warnings,
    })
}

fn with_prefix(prefix: Vec<String>, program: String, args: Vec<String>) -> (String, Vec<String>) {
    if prefix.is_empty() {
        return (program, args);
    }
    let mut all = prefix;
    all.push(program);
    all.extend(args);
    let program = all.remove(0);
    (program, all)
}

pub fn spawn(plan: &Plan) -> Result<std::process::Child> {
    let mut cmd = Command::new(&plan.program);
    cmd.args(&plan.args).current_dir(&plan.cwd).stdin(Stdio::null());
    crate::appimage::restore_env(&mut cmd);
    if plan.clear_larp_env {
        for (k, _) in std::env::vars_os() {
            if k.to_string_lossy().to_ascii_uppercase().starts_with("LARP_") {
                cmd.env_remove(k);
            }
        }
    }
    cmd.envs(&plan.env);
    // play.log on Windows (as launch.ps1), run.sh's own output on Linux.
    let out_path = plan.output_path.clone().unwrap_or_else(|| plan.log_path.clone());
    if let Some(dir) = Path::new(&out_path).parent() {
        std::fs::create_dir_all(dir).with_context(|| format!("Could not make the log folder {}", dir.display()))?;
    }
    let out = File::create(&out_path).with_context(|| format!("Could not write the log {out_path}"))?;
    let err = out.try_clone().with_context(|| format!("Could not write the log {out_path}"))?;
    cmd.stdout(out).stderr(err);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Its own process group, so Stop reaches umu-run, Proton and the game.
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(cmd.spawn().with_context(|| format!("Could not start {}", plan.program))?)
}

/// Ends a started command and everything it started.
pub fn stop(pid: u32) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGTERM);
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::EnvVar;

    fn fake_build(dir: &Path) -> Build {
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        std::fs::create_dir_all(dir.join("linux")).unwrap();
        std::fs::create_dir_all(dir.join("game")).unwrap();
        std::fs::write(dir.join("bin/larp.exe"), b"").unwrap();
        std::fs::write(dir.join("linux/run.sh"), b"").unwrap();
        std::fs::write(dir.join("game/game_scarlett_master.exe"), b"").unwrap();
        Build {
            id: "b1".into(),
            path: dir.display().to_string(),
            label: String::new(),
            settings: Settings::default(),
            revert: None,
            added_at: 0,
            last_launched: None,
        }
    }

    #[test]
    fn linux_plan_puts_game_first_and_double_dash_for_game_args() {
        let dir = std::env::temp_dir().join(format!("larp-plan-{}", std::process::id()));
        let mut b = fake_build(&dir);
        b.settings.game_path = dir.join("game").display().to_string();
        b.settings.console = "series-s".into();
        b.settings.stream_budget = "2000".into();
        b.settings.larp_home = "/tmp/lh".into();
        b.settings.command_prefix = "gamemoderun".into();
        b.settings.wine_prefix = "/tmp/pfx-x".into();
        b.settings.env.push(EnvVar { key: "LARP_UPSCALER_SCALE".into(), value: "performance".into(), enabled: true });
        b.settings.env.push(EnvVar { key: "LARP_HDR".into(), value: "1".into(), enabled: false });
        let p = plan_linux(&b, "", Path::new("/tmp/out"), false).unwrap();
        assert_eq!(p.program, "gamemoderun");
        let game = dir.join("game/game_scarlett_master.exe").display().to_string();
        let run = dir.join("linux/run.sh").display().to_string();
        assert_eq!(
            p.args,
            vec!["bash", &run, "--no-tail", &game, "--console", "series-s", "--stream-budget", "2000", "--", "--", "-skipToIIS"]
        );
        assert_eq!(p.env["LARP_UPSCALER_SCALE"], "performance");
        assert!(!p.env.contains_key("LARP_HDR"));
        assert_eq!(p.env["WINEPREFIX"], "/tmp/pfx-x");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn linux_plan_passes_the_game_first_when_only_a_variable_names_it() {
        let dir = std::env::temp_dir().join(format!("larp-plan-env-{}", std::process::id()));
        let mut b = fake_build(&dir);
        let game = dir.join("game/game_scarlett_master.exe").display().to_string();
        b.settings.env.push(EnvVar { key: "LARP_GAME_EXE".into(), value: game.clone(), enabled: true });
        let p = plan_linux(&b, "", Path::new("/tmp/out"), false).unwrap();
        // run.sh takes the first bare word as the game: it must not be "series-x".
        assert_eq!(p.args[2], game);
        assert_eq!(&p.args[3..5], &["--console".to_string(), "series-x".to_string()]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn windows_plan_mirrors_launch_ps1() {
        let dir = std::env::temp_dir().join(format!("larp-planw-{}", std::process::id()));
        let mut b = fake_build(&dir);
        std::fs::write(dir.join("game-dir.txt"), format!("\u{feff}{}\r\n", dir.join("game").display())).unwrap();
        b.settings.env.push(EnvVar { key: "LARP_PROMPTS".into(), value: "".into(), enabled: true });
        let p = plan_windows(&b, "").unwrap();
        assert_eq!(p.args[0], "run");
        assert_eq!(p.args[2], "--execute");
        assert_eq!(p.args.last().unwrap(), "-skipToIIS");
        assert_eq!(p.env["LARP_FRAME_RATE"], "60");
        assert!(!p.env.contains_key("LARP_PROMPTS"));
        assert!(p.log_path.ends_with("play.log"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
