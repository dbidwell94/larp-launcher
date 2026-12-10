import { invoke } from "@tauri-apps/api/core";

export interface EnvVar {
  key: string;
  value: string;
  enabled: boolean;
}

export interface Settings {
  gamePath: string;
  console: "series-x" | "series-s" | string;
  frameRate: string;
  streamBudget: string;
  skipIntro: boolean;
  env: EnvVar[];
  larpArgs: string;
  gameArgs: string;
  larpHome: string;
  savesDir: string;
  winePrefix: string;
  protonPath: string;
  gpu: string;
  commandPrefix: string;
  logPath: string;
}

/** The settings a share code carries: the rest are folders on one computer. */
export type PortableSettings = Pick<
  Settings,
  "console" | "frameRate" | "streamBudget" | "skipIntro" | "env" | "larpArgs" | "gameArgs" | "gpu" | "commandPrefix"
>;

export type Folders = Pick<Settings, "gamePath" | "larpHome" | "savesDir" | "winePrefix" | "protonPath" | "logPath">;

export interface Profile {
  id: string;
  name: string;
  settings: PortableSettings;
  /** Saved from a build here. null: from a share code, so applying it keeps the build's folders. */
  folders: Folders | null;
  savedAt: number;
}

/** What a share code holds. */
export interface Shared {
  name: string;
  settings: PortableSettings;
}

export interface Revert {
  settings: Settings;
  copiedFrom: string;
  at: number;
}

export interface BuildInfo {
  name: string;
  buildLine: string | null;
  commit: string | null;
  larpExe: string | null;
  hasLinuxScripts: boolean;
  /** Whose linux/ scripts: the build's own, the launcher's, or none yet. */
  linuxScripts: "official" | "launcher" | "none";
  hasWindowsScripts: boolean;
  gameDirTxt: string | null;
}

export interface BuildView {
  id: string;
  path: string;
  label: string;
  settings: Settings;
  revert: Revert | null;
  addedAt: number;
  lastLaunched: number | null;
  info: BuildInfo;
  running: boolean;
}

export interface AppState {
  builds: BuildView[];
  defaultGamePath: string;
  selected: string | null;
  keepAwake: boolean;
  profiles: Profile[];
  platform: "linux" | "windows";
  forgotten: string[];
}

export interface Plan {
  program: string;
  args: string[];
  env: Record<string, string>;
  clearLarpEnv: boolean;
  cwd: string;
  logPath: string;
  outputPath: string | null;
  warnings: string[];
}

export interface FoundPrefix {
  path: string;
  initialized: boolean;
  usedBy: string[];
}

export interface PrefixInfo {
  auto: string;
  current: string;
  dataAuto: string;
  currentInitialized: boolean;
  found: FoundPrefix[];
}

export interface ProtonVersion {
  path: string;
  name: string;
  source: string;
  fsr4: boolean;
  warning: string | null;
}

export interface ProtonInfo {
  installed: ProtonVersion[];
  automatic: string | null;
  automaticError: string | null;
}

export interface KnownPath {
  path: string;
  seenIn: string[];
  ok: boolean;
}

export interface Discovery {
  games: KnownPath[];
  dataFolders: KnownPath[];
  tools: string[];
}

export interface TitleSaves {
  title: string;
  files: number;
  bytes: number;
  newest: number | null;
  backups: string[];
}

export interface SavesInfo {
  current: string;
  auto: string;
  exists: boolean;
  sharedWith: string[];
  titles: TitleSaves[];
  others: { path: string; usedBy: string[] }[];
}

export interface DeleteInfo {
  path: string;
  bytes: number;
  files: number;
  inside: { what: string; path: string }[];
  blocked: string | null;
}

export interface LogChunk {
  text: string;
  nextOffset: number;
  reset: boolean;
  exists: boolean;
  size: number;
}

export interface LogSource {
  label: string;
  path: string;
}

export interface Exited {
  id: string;
  code: number | null;
  task: "game" | "setup";
}

/** What every failed call turns into, whatever threw it. */
export class AppError extends Error {
  kind: string;
  detail: string | null;
  constructor(message: string, detail: string | null = null, kind = "other") {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e && typeof e === "object" && "message" in e) {
    const o = e as { message: unknown; detail?: unknown; kind?: unknown };
    return new AppError(
      String(o.message),
      typeof o.detail === "string" ? o.detail : null,
      typeof o.kind === "string" ? o.kind : "other",
    );
  }
  if (typeof e === "string") return new AppError(e);
  return new AppError("Something went wrong", String(e));
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
}

export const api = {
  loadState: () => call<AppState>("load_state"),
  addBuild: (path: string) => call<AppState>("add_build", { path }),
  importZip: (path: string, parent: string | null) => call<AppState>("import_zip", { path, parent }),
  importFolder: () => call<string | null>("import_folder"),
  setKeepAwake: (on: boolean) => call<AppState>("set_keep_awake", { on }),
  deleteInfo: (id: string) => call<DeleteInfo>("delete_info", { id }),
  deleteBuild: (id: string, permanent: boolean) => call<AppState>("delete_build", { id, permanent }),
  scanFolder: (path: string) =>
    call<{ found: number; added: number; state: AppState }>("scan_folder", { path }),
  removeBuild: (id: string) => call<AppState>("remove_build", { id }),
  selectBuild: (id: string) => call<void>("select_build", { id }),
  renameBuild: (id: string, label: string) => call<AppState>("rename_build", { id, label }),
  saveSettings: (id: string, settings: Settings) => call<AppState>("save_settings", { id, settings }),
  setDefaultGame: (path: string) => call<AppState>("set_default_game", { path }),
  copySettings: (from: string, to: string) => call<AppState>("copy_settings", { from, to }),
  shareCode: (settings: Settings, name: string) => call<string>("share_code", { settings, name }),
  profileShareCode: (profile: string) => call<string>("profile_share_code", { profile }),
  readShareCode: (code: string) => call<Shared>("read_share_code", { code }),
  applyShareCode: (id: string, code: string) => call<AppState>("apply_share_code", { id, code }),
  saveProfile: (id: string, name: string) => call<AppState>("save_profile", { id, name }),
  saveSharedProfile: (code: string, name: string) => call<AppState>("save_shared_profile", { code, name }),
  updateProfile: (profile: string, id: string) => call<AppState>("update_profile", { profile, id }),
  renameProfile: (profile: string, name: string) => call<AppState>("rename_profile", { profile, name }),
  deleteProfile: (profile: string) => call<AppState>("delete_profile", { profile }),
  applyProfile: (profile: string, id: string) => call<AppState>("apply_profile", { profile, id }),
  revertSettings: (id: string) => call<AppState>("revert_settings", { id }),
  dismissRevert: (id: string) => call<AppState>("dismiss_revert", { id }),
  previewLaunch: (id: string) => call<Plan>("preview_launch", { id }),
  launch: (id: string) => call<Plan>("launch_build", { id }),
  runSetup: (id: string) => call<Plan>("run_setup", { id }),
  stop: (id: string) => call<void>("stop_build", { id }),
  logSources: (id: string) => call<LogSource[]>("log_sources", { id }),
  readLog: (path: string, offset: number) => call<LogChunk>("read_log", { path, offset }),
  copyLinuxScripts: (from: string, to: string) => call<AppState>("copy_linux_scripts", { from, to }),
  prefixInfo: (id: string) => call<PrefixInfo>("prefix_info", { id }),
  protonVersions: (id: string) => call<ProtonInfo>("proton_versions", { id }),
  discover: () => call<Discovery>("discover"),
  savesInfo: (id: string) => call<SavesInfo>("saves_info", { id }),
  copySaves: (from: string, to: string) =>
    call<{ titles: string[]; backups: string[] }>("copy_saves", { from, to }),
  linuxEnvFile: () => call<string>("linux_env_file"),
};

export function displayName(b: BuildView): string {
  return b.label || b.info.name;
}
