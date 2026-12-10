import type { EnvVar, Settings } from "./api";

/** larp variables shown as their own fields. They are stored in the env list like any other. */
export interface KnownVar {
  key: string;
  label: string;
  hint: string;
  suggestions: string[];
}

export const KNOWN_VARS: KnownVar[] = [
  { key: "LARP_UPSCALER", label: "Upscaler", hint: "fsr or dlss", suggestions: ["fsr", "dlss", "xess"] },
  {
    key: "LARP_UPSCALER_SCALE",
    label: "Upscaler mode",
    hint: "How far below the output the game renders",
    suggestions: ["quality", "balanced", "performance"],
  },
  {
    key: "LARP_RESOLUTION",
    label: "Output resolution",
    hint: "As 2560x1440",
    suggestions: ["1920x1080", "2560x1440", "3840x2160"],
  },
  {
    key: "LARP_DISPLAY_MODE",
    label: "Display mode",
    hint: "",
    suggestions: ["borderless", "fullscreen", "windowed"],
  },
  { key: "LARP_HDR", label: "HDR", hint: "", suggestions: ["auto", "0", "1"] },
  { key: "LARP_FRAME_GENERATION", label: "Frame generation", hint: "", suggestions: ["off", "2x"] },
  { key: "LARP_SHARPENING", label: "Sharpening", hint: "0 to 1", suggestions: ["0", "0.2", "0.4"] },
];

export const KNOWN_KEYS = new Set(KNOWN_VARS.map((v) => v.key));

/** The value an enabled variable has, or "" when it is not set. */
export function envValue(env: EnvVar[], key: string): string {
  for (let i = env.length - 1; i >= 0; i--) {
    if (env[i].key === key && env[i].enabled) return env[i].value;
  }
  return "";
}

/** Sets a variable; an empty value takes it away. */
export function setEnv(env: EnvVar[], key: string, value: string): EnvVar[] {
  const rest = env.filter((e) => e.key !== key);
  if (value === "") return rest;
  const at = env.findIndex((e) => e.key === key);
  const next = { key, value, enabled: true };
  if (at < 0) return [...rest, next];
  const out = [...rest];
  out.splice(Math.min(at, out.length), 0, next);
  return out;
}

export interface Change {
  label: string;
  before: string;
  after: string;
}

const FIELDS: [keyof Settings, string][] = [
  ["gamePath", "Game folder"],
  ["console", "Console"],
  ["frameRate", "Frame rate"],
  ["streamBudget", "Stream budget"],
  ["skipIntro", "Skip intro"],
  ["larpArgs", "larp arguments"],
  ["gameArgs", "Game arguments"],
  ["commandPrefix", "Command prefix"],
  ["larpHome", "LARP_HOME"],
  ["winePrefix", "Proton prefix"],
  ["protonPath", "Proton"],
  ["gpu", "GPU"],
  ["logPath", "Log file"],
];

function show(v: unknown): string {
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = String(v ?? "");
  return s === "" ? "default" : s;
}

function envMap(env: EnvVar[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of env) {
    if (e.key) m.set(e.key, e.enabled ? e.value : `${e.value} (off)`);
  }
  return m;
}

/** What changes when `next` replaces `prev`. */
export function diffSettings(prev: Settings, next: Settings): Change[] {
  const out: Change[] = [];
  for (const [k, label] of FIELDS) {
    if (prev[k] !== next[k]) out.push({ label, before: show(prev[k]), after: show(next[k]) });
  }
  const a = envMap(prev.env);
  const b = envMap(next.env);
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(key) !== b.get(key)) {
      out.push({ label: key, before: a.get(key) ?? "not set", after: b.get(key) ?? "not set" });
    }
  }
  return out;
}
