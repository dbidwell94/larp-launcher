import { LARP_VARS } from "./larpVars.generated";

/** One environment variable the launcher knows about. */
export interface VarInfo {
  key: string;
  section: string;
  /** choice: one of `choices`; bool: 0 or 1; text: free, `choices` are suggestions; path: a folder or file. */
  kind: "choice" | "bool" | "text" | "path";
  choices: string[];
  /** The accepted values as larp's documentation states them. */
  values: string;
  default: string;
  about: string;
}

/**
 * Exact choices from larp's own settings table (the F10 menu), which the
 * documentation gives as ranges. These win over the generated entries.
 */
const OVERRIDES: Record<string, Partial<VarInfo>> = {
  LARP_RESOLUTION: {
    kind: "choice",
    choices: ["3840x2160", "5120x1440", "3440x1440", "2560x1440", "1920x1080", "1664x936", "1280x720"],
  },
  LARP_UPSCALER_SCALE: {
    kind: "choice",
    choices: ["native", "ultra quality", "quality", "balanced", "performance", "ultra performance"],
  },
  LARP_SHARPENING: {
    kind: "choice",
    choices: ["off", "0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.9", "1"],
  },
  LARP_FRAME_GENERATION: { kind: "choice", choices: ["off", "2x", "3x", "4x", "5x", "6x"] },
  LARP_HDR: { kind: "bool", choices: ["0", "1"] },
  LARP_MONITOR: { kind: "choice", choices: ["auto", "1", "2", "3", "4"] },
  LARP_EXPOSURE: {
    kind: "choice",
    choices: ["-2.0", "-1.5", "-1.0", "-0.75", "-0.5", "-0.25", "0.0", "+0.25", "+0.5", "+0.75", "+1.0", "+1.5", "+2.0"],
  },
  LARP_HDR_PAPER_WHITE: { kind: "choice", choices: ["80", "100", "120", "150", "203", "250", "300", "400", "500"] },
  LARP_HDR_MAX_NITS: { kind: "choice", choices: ["400", "600", "800", "1000", "1500", "2000", "4000"] },
  LARP_PRELOAD_THREADS: { kind: "choice", choices: ["low", "medium", "high", "max"] },
};

/** Variables for Proton, Wine, vkd3d and the drivers that are often set for larp. */
const OTHERS: VarInfo[] = [
  ["PROTON_LOG", "bool", ["0", "1"], "Writes a Proton log, steam-<appid>.log, to your home folder."],
  ["PROTON_FSR4_UPGRADE", "bool", ["0", "1"], "Proton swaps FSR 3.1 for FSR 4 where it can (run.sh sets it on AMD)."],
  ["PROTON_ENABLE_WAYLAND", "bool", ["0", "1"], "Runs the game as a native Wayland window instead of through Xwayland."],
  ["PROTON_NO_ESYNC", "bool", ["0", "1"], "Turns off esync."],
  ["PROTON_NO_FSYNC", "bool", ["0", "1"], "Turns off fsync."],
  ["WINEDEBUG", "text", ["-all", "+timestamp,+pid,+seh"], "Wine's debug channels; -all keeps Wine quiet."],
  ["VKD3D_CONFIG", "text", ["pipeline_library_app_cache", "dxr", "nodxr"], "vkd3d-proton options, comma-separated."],
  ["VKD3D_DEBUG", "choice", ["none", "err", "warn", "fixme", "info", "trace"], "vkd3d-proton log level."],
  ["VKD3D_SHADER_DEBUG", "choice", ["none", "err", "warn", "fixme", "info", "trace"], "vkd3d-proton shader log level."],
  ["RADV_PERFTEST", "text", ["rt", "transfer_queue"], "RADV feature switches, comma-separated."],
  ["RADV_DEBUG", "text", ["nocompute", "nohiz", "nodcc"], "RADV debug switches, comma-separated."],
  ["RADV_EXPERIMENTAL", "text", ["transfer_queue"], "RADV experimental switches (run.sh sets transfer_queue with LARP_RADV_TRANSFER_QUEUE=1)."],
  ["AMD_VULKAN_ICD", "choice", ["RADV", "AMDVLK"], "Which AMD Vulkan driver to use when both are installed."],
  ["MESA_SHADER_CACHE_MAX_SIZE", "text", ["10G", "20G"], "Size cap of Mesa's shader cache."],
  ["MANGOHUD", "bool", ["0", "1"], "Shows MangoHud's overlay."],
  ["MANGOHUD_CONFIG", "text", ["fps,frametime,gpu_stats,vram", "full"], "MangoHud overlay options."],
  ["DXVK_HUD", "text", ["fps", "fps,frametimes,memory"], "vkd3d-proton/DXVK overlay."],
  ["GAMEID", "text", ["umu-default"], "umu-run's game id: picks the protonfixes applied."],
].map(([key, kind, choices, about]) => ({
  key: key as string,
  section: "Proton, Wine & drivers",
  kind: kind as VarInfo["kind"],
  choices: choices as string[],
  values: (choices as string[]).join(", "),
  default: "",
  about: about as string,
}));

export const VARS: VarInfo[] = [
  ...LARP_VARS.map((v) => ({ ...v, ...OVERRIDES[v.key] })),
  ...OTHERS,
];

const BY_KEY = new Map(VARS.map((v) => [v.key, v]));

export const varInfo = (key: string): VarInfo | undefined => BY_KEY.get(key);

export const VAR_SECTIONS: string[] = [...new Set(VARS.map((v) => v.section))];

/** How a value reads in a list: "0"/"1" as Off/On. */
export function choiceLabel(info: VarInfo, value: string): string {
  if (info.kind === "bool") return value === "1" ? "On" : value === "0" ? "Off" : value;
  return value;
}
