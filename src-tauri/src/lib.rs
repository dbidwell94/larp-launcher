mod detect;
mod appimage;
mod awake;
mod delete;
mod error;
mod import;
mod launch;
mod logs;
mod model;
mod profiles;
mod proton;
mod saves;
mod scripts;

use anyhow::Context;
use error::{Error, Result};
use model::{now, AppState, Build, BuildView, Revert, Settings, Store};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::{AppHandle, Emitter, Manager, State};

struct Inner {
    store: Store,
    /// Build id -> process id of the command started for it.
    running: HashMap<String, u32>,
    /// Builds whose game (not setup) is running.
    playing: std::collections::HashSet<String>,
    awake: awake::Awake,
}

impl Inner {
    /// Holds the screen and sleep locks exactly while a game runs, if wanted.
    fn sync_awake(&self) {
        self.awake.set(self.store.keep_awake && !self.playing.is_empty());
    }
}

struct App(Mutex<Inner>);

impl App {
    /// A command that failed while holding the lock leaves the data as it was
    /// last written, which is still good to use.
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn store_path(app: &AppHandle) -> anyhow::Result<PathBuf> {
    let dir = app.path().app_config_dir().context("Could not find the settings folder")?;
    Ok(dir.join("builds.json"))
}

fn output_dir(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_data_dir().context("Could not find the launcher's data folder")?;
    Ok(dir.join("output"))
}

fn save(app: &AppHandle, store: &Store) -> Result<()> {
    let p = store_path(app)?;
    let fail = || format!("Could not save the build list to {}", p.display());
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).with_context(fail)?;
    }
    let tmp = p.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(store).with_context(fail)?;
    std::fs::write(&tmp, json).with_context(fail)?;
    std::fs::rename(&tmp, &p).with_context(fail)?;
    Ok(())
}

fn view(inner: &Inner, forgotten: Vec<String>) -> AppState {
    let builds = inner
        .store
        .builds
        .iter()
        .map(|b| BuildView {
            info: detect::inspect(Path::new(&b.path)),
            running: inner.running.contains_key(&b.id),
            build: b.clone(),
        })
        .collect();
    AppState {
        builds,
        default_game_path: inner.store.default_game_path.clone(),
        selected: inner.store.selected.clone(),
        keep_awake: inner.store.keep_awake,
        profiles: inner.store.profiles.clone(),
        platform: if cfg!(windows) { "windows" } else { "linux" },
        forgotten,
    }
}

fn find<'a>(inner: &'a mut Inner, id: &str) -> Result<&'a mut Build> {
    inner.store.builds.iter_mut().find(|b| b.id == id).ok_or(Error::UnknownBuild)
}

fn get<'a>(inner: &'a Inner, id: &str) -> Result<&'a Build> {
    inner.store.builds.iter().find(|b| b.id == id).ok_or(Error::UnknownBuild)
}

/// Builds whose folder is gone, or no longer holds larp.exe, are forgotten.
fn prune(inner: &mut Inner) -> Vec<String> {
    let mut forgotten = Vec::new();
    inner.store.builds.retain(|b| {
        let keep = detect::is_build(Path::new(&b.path)) || inner.running.contains_key(&b.id);
        if !keep {
            forgotten.push(if b.label.is_empty() { b.path.clone() } else { b.label.clone() });
        }
        keep
    });
    if let Some(sel) = &inner.store.selected {
        if !inner.store.builds.iter().any(|b| &b.id == sel) {
            inner.store.selected = inner.store.builds.first().map(|b| b.id.clone());
        }
    }
    forgotten
}

#[tauri::command]
fn load_state(app: AppHandle, state: State<App>) -> Result<AppState> {
    let mut inner = state.lock();
    let forgotten = prune(&mut inner);
    if !forgotten.is_empty() {
        save(&app, &inner.store)?;
    }
    Ok(view(&inner, forgotten))
}

fn add_path(inner: &mut Inner, path: &Path) -> Option<String> {
    let canon = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let p = canon.display().to_string();
    if let Some(b) = inner.store.builds.iter().find(|b| b.path == p) {
        return Some(b.id.clone());
    }
    if !detect::is_build(&canon) {
        return None;
    }
    let id = uuid::Uuid::new_v4().to_string();
    inner.store.builds.push(Build {
        id: id.clone(),
        path: p,
        label: String::new(),
        settings: Settings::default(),
        revert: None,
        added_at: now(),
        last_launched: None,
    });
    Some(id)
}

#[tauri::command]
fn add_build(app: AppHandle, state: State<App>, path: String) -> Result<AppState> {
    let mut inner = state.lock();
    let id = add_path(&mut inner, Path::new(&path)).ok_or(Error::NotABuild(path))?;
    inner.store.selected = Some(id);
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportProgress {
    zip: String,
    done: u64,
    total: u64,
}

/// Unpacks a build zip into `parent`, or beside the listed builds, and adds it.
#[tauri::command]
async fn import_zip(app: AppHandle, path: String, parent: Option<String>) -> Result<AppState> {
    let parent = match parent.filter(|p| !p.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => {
            let st = app.try_state::<App>().ok_or(Error::UnknownBuild)?;
            let inner = st.lock();
            import::peer_dir(inner.store.builds.iter().map(|b| b.path.as_str())).ok_or(Error::NoImportFolder)?
        }
    };
    let zip = PathBuf::from(&path);
    let emitter = app.clone();
    let dest = tauri::async_runtime::spawn_blocking(move || {
        let report = |done: u64, total: u64| {
            let _ = emitter.emit("import-progress", ImportProgress { zip: path.clone(), done, total });
        };
        import::unpack(&zip, &parent, import::Progress { report: &report })
    })
    .await
    .context("The import stopped unexpectedly")
    .map_err(Error::from)??;

    let st = app.try_state::<App>().ok_or(Error::UnknownBuild)?;
    let mut inner = st.lock();
    let id = add_path(&mut inner, &dest).ok_or_else(|| Error::NotABuild(dest.display().to_string()))?;
    inner.store.selected = Some(id);
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Where a zip would be unpacked without asking: beside most listed builds.
#[tauri::command]
fn import_folder(state: State<App>) -> Option<String> {
    let inner = state.lock();
    import::peer_dir(inner.store.builds.iter().map(|b| b.path.as_str())).map(|p| p.display().to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanResult {
    found: usize,
    added: usize,
    state: AppState,
}

#[tauri::command]
fn scan_folder(app: AppHandle, state: State<App>, path: String) -> Result<ScanResult> {
    let found = detect::scan(Path::new(&path));
    let mut inner = state.lock();
    let before = inner.store.builds.len();
    let mut last = None;
    for p in &found {
        last = add_path(&mut inner, p).or(last);
    }
    let added = inner.store.builds.len() - before;
    if added > 0 {
        inner.store.selected = last;
    }
    save(&app, &inner.store)?;
    Ok(ScanResult { found: found.len(), added, state: view(&inner, vec![]) })
}

#[tauri::command]
fn remove_build(app: AppHandle, state: State<App>, id: String) -> Result<AppState> {
    let mut inner = state.lock();
    if inner.running.contains_key(&id) {
        return Err(Error::StillRunning);
    }
    inner.store.builds.retain(|b| b.id != id);
    if inner.store.selected.as_deref() == Some(&id) {
        inner.store.selected = inner.store.builds.first().map(|b| b.id.clone());
    }
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// The builds and running ids, copied out so the disk work happens without the lock.
fn snapshot(app: &AppHandle) -> Result<(Vec<Build>, std::collections::HashSet<String>)> {
    let st = app.try_state::<App>().ok_or(Error::UnknownBuild)?;
    let inner = st.lock();
    Ok((inner.store.builds.clone(), inner.running.keys().cloned().collect()))
}

/// What deleting a build's folder would remove, and whether anything stops it.
#[tauri::command]
async fn delete_info(app: AppHandle, id: String) -> Result<delete::DeleteInfo> {
    let (all, running) = snapshot(&app)?;
    let target = all.iter().find(|b| b.id == id).cloned().ok_or(Error::UnknownBuild)?;
    tauri::async_runtime::spawn_blocking(move || {
        delete::info(&target, &all, &|id| running.contains(id), !cfg!(windows))
    })
    .await
    .context("Could not look into the build's folder")
    .map_err(Error::from)
}

/// Moves a build's folder to the trash (or deletes it, when `permanent`) and drops it from the list.
#[tauri::command]
async fn delete_build(app: AppHandle, id: String, permanent: bool) -> Result<AppState> {
    let (all, running) = snapshot(&app)?;
    let target = all.iter().find(|b| b.id == id).cloned().ok_or(Error::UnknownBuild)?;
    tauri::async_runtime::spawn_blocking(move || {
        delete::delete(&target, &all, &|id| running.contains(id), !cfg!(windows), permanent)
    })
    .await
    .context("The delete stopped unexpectedly")
    .map_err(Error::from)??;
    let st = app.try_state::<App>().ok_or(Error::UnknownBuild)?;
    let mut inner = st.lock();
    inner.store.builds.retain(|b| b.id != id);
    if inner.store.selected.as_deref() == Some(&id) {
        inner.store.selected = inner.store.builds.first().map(|b| b.id.clone());
    }
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn set_keep_awake(app: AppHandle, state: State<App>, on: bool) -> Result<AppState> {
    let mut inner = state.lock();
    inner.store.keep_awake = on;
    inner.sync_awake();
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn select_build(app: AppHandle, state: State<App>, id: String) -> Result<()> {
    let mut inner = state.lock();
    inner.store.selected = Some(id);
    save(&app, &inner.store)
}

#[tauri::command]
fn rename_build(app: AppHandle, state: State<App>, id: String, label: String) -> Result<AppState> {
    let mut inner = state.lock();
    find(&mut inner, &id)?.label = label.trim().to_string();
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn save_settings(app: AppHandle, state: State<App>, id: String, settings: Settings) -> Result<AppState> {
    let mut inner = state.lock();
    find(&mut inner, &id)?.settings = settings;
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn set_default_game(app: AppHandle, state: State<App>, path: String) -> Result<AppState> {
    let mut inner = state.lock();
    inner.store.default_game_path = path.trim().to_string();
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Copies one build's settings over another's, keeping the old ones for Revert.
#[tauri::command]
fn copy_settings(app: AppHandle, state: State<App>, from: String, to: String) -> Result<AppState> {
    let mut inner = state.lock();
    let src = get(&inner, &from)?;
    let settings = src.settings.clone();
    let src_name = if src.label.is_empty() { detect::inspect(Path::new(&src.path)).name } else { src.label.clone() };
    replace_settings(find(&mut inner, &to)?, settings, src_name);
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Puts `settings` on a build, keeping the old ones for Revert.
fn replace_settings(dst: &mut Build, settings: Settings, from: String) {
    // A second copy keeps the first Revert point: Revert goes back to the user's own settings.
    if dst.revert.is_none() {
        dst.revert = Some(Revert { settings: dst.settings.clone(), copied_from: from, at: now() });
    } else if let Some(r) = dst.revert.as_mut() {
        r.copied_from = from;
    }
    dst.settings = settings;
}

fn profile_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::NoProfileName);
    }
    Ok(name.to_string())
}

fn find_profile<'a>(inner: &'a mut Inner, id: &str) -> Result<&'a mut profiles::Profile> {
    inner.store.profiles.iter_mut().find(|p| p.id == id).ok_or(Error::UnknownProfile)
}

/// A share code for settings (as shown, saved or not), under the sender's name for them.
#[tauri::command]
fn share_code(settings: Settings, name: String) -> Result<String> {
    profiles::encode(&profiles::Shared { name: name.trim().to_string(), settings: profiles::Portable::of(&settings) })
}

#[tauri::command]
fn profile_share_code(state: State<App>, profile: String) -> Result<String> {
    let mut inner = state.lock();
    let p = find_profile(&mut inner, &profile)?;
    profiles::encode(&profiles::Shared { name: p.name.clone(), settings: p.settings.clone() })
}

/// What a share code holds, to show before it is used.
#[tauri::command]
fn read_share_code(code: String) -> Result<profiles::Shared> {
    profiles::decode(&code)
}

#[tauri::command]
fn apply_share_code(app: AppHandle, state: State<App>, id: String, code: String) -> Result<AppState> {
    let shared = profiles::decode(&code)?;
    let mut inner = state.lock();
    let b = find(&mut inner, &id)?;
    let settings = shared.applied_to(&b.settings);
    let from = if shared.name.is_empty() { "a share code".to_string() } else { shared.name };
    replace_settings(b, settings, from);
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Saves a build's settings, folders included, under a name.
#[tauri::command]
fn save_profile(app: AppHandle, state: State<App>, id: String, name: String) -> Result<AppState> {
    let name = profile_name(&name)?;
    let mut inner = state.lock();
    let s = get(&inner, &id)?.settings.clone();
    inner.store.profiles.push(profiles::Profile {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        settings: profiles::Portable::of(&s),
        folders: Some(profiles::Folders::of(&s)),
        saved_at: now(),
    });
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Saves a share code's settings under a name, without folders.
#[tauri::command]
fn save_shared_profile(app: AppHandle, state: State<App>, code: String, name: String) -> Result<AppState> {
    let shared = profiles::decode(&code)?;
    let name = profile_name(&name)?;
    let mut inner = state.lock();
    inner.store.profiles.push(profiles::Profile {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        settings: shared.settings,
        folders: None,
        saved_at: now(),
    });
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

/// Replaces saved settings with a build's current ones, folders included.
#[tauri::command]
fn update_profile(app: AppHandle, state: State<App>, profile: String, id: String) -> Result<AppState> {
    let mut inner = state.lock();
    let s = get(&inner, &id)?.settings.clone();
    let p = find_profile(&mut inner, &profile)?;
    p.settings = profiles::Portable::of(&s);
    p.folders = Some(profiles::Folders::of(&s));
    p.saved_at = now();
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn rename_profile(app: AppHandle, state: State<App>, profile: String, name: String) -> Result<AppState> {
    let name = profile_name(&name)?;
    let mut inner = state.lock();
    find_profile(&mut inner, &profile)?.name = name;
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn delete_profile(app: AppHandle, state: State<App>, profile: String) -> Result<AppState> {
    let mut inner = state.lock();
    let before = inner.store.profiles.len();
    inner.store.profiles.retain(|p| p.id != profile);
    if inner.store.profiles.len() == before {
        return Err(Error::UnknownProfile);
    }
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn apply_profile(app: AppHandle, state: State<App>, profile: String, id: String) -> Result<AppState> {
    let mut inner = state.lock();
    let p = find_profile(&mut inner, &profile)?.clone();
    let b = find(&mut inner, &id)?;
    let settings = p.applied_to(&b.settings);
    replace_settings(b, settings, p.name);
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn revert_settings(app: AppHandle, state: State<App>, id: String) -> Result<AppState> {
    let mut inner = state.lock();
    let b = find(&mut inner, &id)?;
    let r = b.revert.take().ok_or(Error::NothingToRevert)?;
    b.settings = r.settings;
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn dismiss_revert(app: AppHandle, state: State<App>, id: String) -> Result<AppState> {
    let mut inner = state.lock();
    find(&mut inner, &id)?.revert = None;
    save(&app, &inner.store)?;
    Ok(view(&inner, vec![]))
}

#[tauri::command]
fn preview_launch(app: AppHandle, state: State<App>, id: String) -> Result<launch::Plan> {
    let inner = state.lock();
    let b = get(&inner, &id)?;
    launch::plan(b, &inner.store.default_game_path, &output_dir(&app)?)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Exited {
    id: String,
    code: Option<i32>,
    task: &'static str,
}

fn start(app: AppHandle, state: State<App>, id: String, setup: bool) -> Result<launch::Plan> {
    let mut inner = state.lock();
    if inner.running.contains_key(&id) {
        return Err(Error::AlreadyRunning);
    }
    let default_game = inner.store.default_game_path.clone();
    let linux = !cfg!(windows);
    if !setup {
        let me = get(&inner, &id)?;
        let mine = saves::data_dir(me, linux);
        let clash = inner.store.builds.iter().find(|o| {
            o.id != id && inner.running.contains_key(&o.id) && saves::same_dir(&saves::data_dir(o, linux), &mine)
        });
        if let Some(o) = clash {
            return Err(Error::SavesInUse(name_of(o)));
        }
    }
    let b = find(&mut inner, &id)?;
    if linux {
        // A build without Linux scripts gets the launcher's; a build's own are never touched.
        scripts::install(Path::new(&b.path))
            .with_context(|| format!("Could not add the launcher's Linux scripts to {}", b.path))?;
    }
    let plan = if setup {
        launch::plan_linux(b, &default_game, &output_dir(&app)?, true)?
    } else {
        launch::plan(b, &default_game, &output_dir(&app)?)?
    };
    let mut child = launch::spawn(&plan)?;
    if !setup {
        b.last_launched = Some(now());
    }
    inner.running.insert(id.clone(), child.id());
    if !setup {
        inner.playing.insert(id.clone());
        inner.sync_awake();
    }
    save(&app, &inner.store)?;
    drop(inner);

    let handle = app.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        if let Some(app) = handle.try_state::<App>() {
            let mut inner = app.lock();
            inner.running.remove(&id);
            inner.playing.remove(&id);
            inner.sync_awake();
        }
        let _ = handle.emit("build-exited", Exited { id, code, task: if setup { "setup" } else { "game" } });
    });
    Ok(plan)
}

#[tauri::command]
fn launch_build(app: AppHandle, state: State<App>, id: String) -> Result<launch::Plan> {
    start(app, state, id, false)
}

#[tauri::command]
fn run_setup(app: AppHandle, state: State<App>, id: String) -> Result<launch::Plan> {
    if cfg!(windows) {
        return Err(Error::SetupIsLinuxOnly);
    }
    start(app, state, id, true)
}

#[tauri::command]
fn stop_build(state: State<App>, id: String) -> Result<()> {
    let inner = state.lock();
    let pid = *inner.running.get(&id).ok_or(Error::NotRunning)?;
    launch::stop(pid);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogSource {
    label: String,
    path: String,
}

#[tauri::command]
fn log_sources(app: AppHandle, state: State<App>, id: String) -> Result<Vec<LogSource>> {
    let inner = state.lock();
    let b = get(&inner, &id)?;
    let linux = !cfg!(windows);
    let mut out = vec![LogSource {
        label: "play.log".into(),
        path: logs::resolve_log_path(Path::new(&b.path), &b.settings, linux).display().to_string(),
    }];
    if linux {
        out.push(LogSource {
            label: "Launcher output".into(),
            path: output_dir(&app)?.join(format!("{}.log", b.id)).display().to_string(),
        });
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FoundPrefix {
    path: String,
    initialized: bool,
    /// Builds whose settings lead to this prefix.
    used_by: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PrefixInfo {
    /// What run.sh uses when this build sets no prefix.
    auto: String,
    /// What it uses now.
    current: String,
    /// The data folder run.sh uses when this build sets none.
    data_auto: String,
    current_initialized: bool,
    found: Vec<FoundPrefix>,
}

/// The prefix a build will run in, and the prefixes already on disk to choose from.
#[tauri::command]
fn prefix_info(state: State<App>, id: String) -> Result<PrefixInfo> {
    let inner = state.lock();
    let b = get(&inner, &id)?;
    let mut auto_settings = b.settings.clone();
    auto_settings.wine_prefix.clear();
    auto_settings.env.retain(|e| e.key != "WINEPREFIX");
    let auto = logs::LinuxDirs::new(&auto_settings).prefix().0;
    let current = logs::LinuxDirs::new(&b.settings).prefix().0;
    let mut data_settings = b.settings.clone();
    data_settings.larp_home.clear();
    data_settings.env.retain(|e| e.key != "LARP_HOME" && e.key != "LARP_LINUX_DATA");
    let data_auto = logs::LinuxDirs::new(&data_settings).data();

    let key = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let mut found: Vec<(PathBuf, FoundPrefix)> = Vec::new();
    let mut note = |p: PathBuf, user: Option<String>| {
        let k = key(&p);
        if let Some((_, f)) = found.iter_mut().find(|(fk, _)| *fk == k) {
            if let Some(u) = user {
                if !f.used_by.contains(&u) {
                    f.used_by.push(u);
                }
            }
            return;
        }
        let initialized = logs::is_initialized_prefix(&p);
        if !initialized && user.is_none() {
            return;
        }
        found.push((
            k,
            FoundPrefix { path: p.display().to_string(), initialized, used_by: user.into_iter().collect() },
        ));
    };
    for other in &inner.store.builds {
        let name = if other.label.is_empty() { detect::inspect(Path::new(&other.path)).name } else { other.label.clone() };
        note(logs::LinuxDirs::new(&other.settings).prefix().0, Some(name));
    }
    for root in logs::prefix_search_roots() {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for e in entries.flatten() {
            if e.path().is_dir() {
                note(e.path(), None);
            }
        }
    }
    // Prefixes in use and set up first, then the rest.
    let mut found: Vec<FoundPrefix> = found.into_iter().map(|(_, f)| f).collect();
    found.sort_by_key(|f| (!f.initialized, f.used_by.is_empty(), f.path.clone()));
    Ok(PrefixInfo {
        auto: auto.display().to_string(),
        current_initialized: logs::is_initialized_prefix(&current),
        current: current.display().to_string(),
        data_auto: data_auto.display().to_string(),
        found,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProtonInfo {
    installed: Vec<proton::ProtonVersion>,
    /// What run.sh picks for this build when no Proton is chosen.
    automatic: Option<String>,
    /// Why that could not be worked out.
    automatic_error: Option<String>,
}

/// Installed Proton versions, and which one the build's run.sh would pick itself.
#[tauri::command]
async fn proton_versions(app: AppHandle, id: String) -> Result<ProtonInfo> {
    let scratch = app.path().app_data_dir().context("Could not find the launcher's data folder")?;
    let (root, env) = {
        let st = app.try_state::<App>().ok_or(Error::UnknownBuild)?;
        let inner = st.lock();
        let b = get(&inner, &id)?;
        (PathBuf::from(&b.path), launch::linux_env(&b.settings))
    };
    tauri::async_runtime::spawn_blocking(move || {
        let installed = proton::installed();
        let found = scripts::common_sh(&root, &scratch).map_err(Error::from).and_then(|c| proton::automatic(&c, &env));
        let (automatic, automatic_error) = match found {
            Ok(Some(p)) => (Some(p), None),
            Ok(None) => (None, Some("run.sh finds no Proton it can use. Install one through Steam, or choose a folder.".to_string())),
            Err(e) => (None, Some(e.to_string())),
        };
        ProtonInfo { installed, automatic, automatic_error }
    })
    .await
    .context("Could not look for Proton versions")
    .map_err(Error::from)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct KnownPath {
    path: String,
    /// Where the launcher saw it: builds that use it, game-dir.txt, linux.env.
    seen_in: Vec<String>,
    /// A game folder that holds the game, a data folder that exists.
    ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Discovery {
    games: Vec<KnownPath>,
    data_folders: Vec<KnownPath>,
    /// Wrapper commands found on PATH, for "Run through".
    tools: Vec<String>,
}

#[derive(Default)]
struct PathList(Vec<(PathBuf, KnownPath)>);

impl PathList {
    fn add(&mut self, path: &str, seen_in: &str, key: PathBuf, ok: bool) {
        let path = path.trim();
        if path.is_empty() {
            return;
        }
        if let Some((_, k)) = self.0.iter_mut().find(|(k, _)| *k == key) {
            if !k.seen_in.iter().any(|s| s == seen_in) {
                k.seen_in.push(seen_in.to_string());
            }
            return;
        }
        let entry = KnownPath { path: path.to_string(), seen_in: vec![seen_in.to_string()], ok };
        self.0.push((key, entry));
    }

    fn done(self) -> Vec<KnownPath> {
        let mut v: Vec<KnownPath> = self.0.into_iter().map(|(_, k)| k).collect();
        v.sort_by_key(|k| (!k.ok, k.path.clone()));
        v
    }
}

const WRAPPERS: &[&str] = &["gamemoderun", "mangohud", "prime-run", "obs-gamecapture"];

fn on_path(cmd: &str) -> bool {
    let Some(paths) = std::env::var_os("PATH") else { return false };
    std::env::split_paths(&paths).any(|d| d.join(cmd).is_file())
}

/// Game folders, data folders and wrapper tools already on this computer, to choose from.
#[tauri::command]
fn discover(state: State<App>) -> Result<Discovery> {
    let inner = state.lock();
    let linux_env = std::fs::read_to_string(logs::linux_env_file())
        .map(|t| logs::parse_env_file(&t))
        .unwrap_or_default();

    let mut games = PathList::default();
    let mut add_game = |path: &str, seen: &str| {
        let full = detect::expand_home(path.trim());
        let (key, ok) = match detect::resolve_game_exe(&full) {
            Ok(exe) => (std::fs::canonicalize(&exe).unwrap_or(exe), true),
            Err(_) => (PathBuf::from(&full), false),
        };
        games.add(&full, seen, key, ok);
    };
    add_game(&inner.store.default_game_path, "Game folder for all builds");
    if let Some(g) = linux_env.get("LARP_GAME_EXE") {
        add_game(g, "linux.env");
    }
    for b in &inner.store.builds {
        let info = detect::inspect(Path::new(&b.path));
        let name = if b.label.is_empty() { info.name.clone() } else { b.label.clone() };
        add_game(&b.settings.game_path, &name);
        if let Some(g) = &info.game_dir_txt {
            add_game(g, &format!("game-dir.txt of {name}"));
        }
    }

    let mut data = PathList::default();
    let mut add_data = |path: &str, seen: &str| {
        let full = detect::expand_home(path.trim());
        let p = PathBuf::from(&full);
        let key = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
        data.add(&full, seen, key, p.is_dir());
    };
    for k in ["LARP_HOME", "LARP_LINUX_DATA"] {
        if let Some(v) = linux_env.get(k) {
            add_data(v, "linux.env");
        }
    }
    for b in &inner.store.builds {
        let name = if b.label.is_empty() { detect::inspect(Path::new(&b.path)).name } else { b.label.clone() };
        add_data(&b.settings.larp_home, &name);
    }
    add_data(&logs::default_data_dir().display().to_string(), "run.sh's default");

    let tools = if cfg!(windows) {
        Vec::new()
    } else {
        WRAPPERS.iter().filter(|t| on_path(t)).map(|t| t.to_string()).collect()
    };
    Ok(Discovery { games: games.done(), data_folders: data.done(), tools })
}

fn name_of(b: &Build) -> String {
    if b.label.is_empty() { detect::inspect(Path::new(&b.path)).name } else { b.label.clone() }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavesFolder {
    path: String,
    used_by: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavesInfo {
    /// The folder this build uses now.
    current: String,
    /// The build's own, when it chooses none.
    auto: String,
    exists: bool,
    /// Other builds that use the same folder.
    shared_with: Vec<String>,
    titles: Vec<saves::TitleSaves>,
    /// The other builds' folders, to share one of them.
    others: Vec<SavesFolder>,
}

#[tauri::command]
fn saves_info(state: State<App>, id: String) -> Result<SavesInfo> {
    let inner = state.lock();
    let linux = !cfg!(windows);
    let b = get(&inner, &id)?;
    let current = saves::data_dir(b, linux);
    let auto = saves::auto_data_dir(b, linux);
    let mut others: Vec<SavesFolder> = Vec::new();
    let mut shared_with = Vec::new();
    for o in inner.store.builds.iter().filter(|o| o.id != id) {
        let dir = saves::data_dir(o, linux);
        if saves::same_dir(&dir, &current) {
            shared_with.push(name_of(o));
            continue;
        }
        match others.iter_mut().find(|f| saves::same_dir(Path::new(&f.path), &dir)) {
            Some(f) => f.used_by.push(name_of(o)),
            None => others.push(SavesFolder { path: dir.display().to_string(), used_by: vec![name_of(o)] }),
        }
    }
    Ok(SavesInfo {
        exists: current.is_dir(),
        titles: saves::summary(&current),
        current: current.display().to_string(),
        auto: auto.display().to_string(),
        shared_with,
        others,
    })
}

/// Copies another build's saves into this build's folder, keeping the ones there aside.
#[tauri::command]
fn copy_saves(state: State<App>, from: String, to: String) -> Result<saves::CopyResult> {
    let inner = state.lock();
    let linux = !cfg!(windows);
    if inner.running.contains_key(&to) {
        return Err(Error::StillRunning);
    }
    let src = saves::data_dir(get(&inner, &from)?, linux);
    let dst = saves::data_dir(get(&inner, &to)?, linux);
    if saves::same_dir(&src, &dst) {
        return Err(Error::SameSavesFolder);
    }
    Ok(saves::copy_saves(&src, &dst, now())?)
}

#[tauri::command]
fn read_log(path: String, offset: u64) -> Result<logs::LogChunk> {
    Ok(logs::read_chunk(Path::new(&path), offset)?)
}

/// Copies linux/ from one build into another that has none (an AMD zip plus
/// the Linux zip's scripts of the same version).
#[tauri::command]
fn copy_linux_scripts(state: State<App>, from: String, to: String) -> Result<AppState> {
    let inner = state.lock();
    let src = PathBuf::from(&get(&inner, &from)?.path).join("linux");
    let dst = PathBuf::from(&get(&inner, &to)?.path).join("linux");
    let to_root = PathBuf::from(&get(&inner, &to)?.path);
    if scripts::kind(&to_root) == scripts::Kind::Launcher {
        // larp's own scripts replace the launcher's.
        scripts::remove(&to_root)?;
    }
    if dst.exists() {
        return Err(Error::AlreadyExists(dst.display().to_string()));
    }
    let from_root = src.parent().map(Path::to_path_buf).unwrap_or_default();
    if scripts::kind(&from_root) != scripts::Kind::Official {
        return Err(Error::NoLinuxScript("run.sh".into()));
    }
    saves::copy_dir(&src, &dst).with_context(|| format!("Could not copy {} to {}", src.display(), dst.display()))?;
    Ok(view(&inner, vec![]))
}


#[tauri::command]
fn linux_env_file() -> String {
    logs::linux_env_file().display().to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() -> anyhow::Result<()> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let path = store_path(app.handle())?;
            let store: Store = match std::fs::read_to_string(&path) {
                Err(_) => Store::default(),
                Ok(t) => serde_json::from_str(&t).unwrap_or_else(|e| {
                    // Keep an unreadable list rather than writing over it.
                    eprintln!("{}: {e}; kept as builds.json.bad", path.display());
                    let _ = std::fs::rename(&path, path.with_extension("json.bad"));
                    Store::default()
                }),
            };
            let awake = awake::Awake::start(app.handle().clone());
            app.manage(App(Mutex::new(Inner { store, running: HashMap::new(), playing: Default::default(), awake })));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_keep_awake,
            delete_info,
            delete_build,
            import_zip,
            import_folder,
            load_state,
            add_build,
            scan_folder,
            remove_build,
            select_build,
            rename_build,
            save_settings,
            set_default_game,
            copy_settings,
            share_code,
            profile_share_code,
            read_share_code,
            apply_share_code,
            save_profile,
            save_shared_profile,
            update_profile,
            rename_profile,
            delete_profile,
            apply_profile,
            revert_settings,
            dismiss_revert,
            preview_launch,
            launch_build,
            run_setup,
            stop_build,
            log_sources,
            read_log,
            prefix_info,
            proton_versions,
            discover,
            saves_info,
            copy_saves,
            copy_linux_scripts,
            linux_env_file,
        ])
        .run(tauri::generate_context!())
        .context("The launcher stopped with an error")
}
