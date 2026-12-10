#!/usr/bin/env bash
# Starts larp.exe under Proton (umu-run) for a build that ships no Linux scripts.
# Written by larp launcher; MIT License, see https://git.biddydev.com/dbidwell/larp-launcher
#
#   linux/run.sh [options] <game exe or folder> [larp options...] [-- arguments for larp...]
#
#   --no-tail     do not print play.log while the game runs
#   --gpu <g>     auto, amd or nvidia
#   --dry-run     prepare everything but do not run the title (larp without --execute)
#   --print-env   show what would be used, and stop
#
# The first word that is not an option is the game. Settings come from the
# environment first, then ~/.config/larp/linux.env, then the defaults below.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=common.sh
source "$HERE/common.sh"
BUILD="$(larp_build_root)"
larp_load_dirs

TAIL=1 DRY=0 PRINT=0 GAME_ARG=""
PASS=()
while (($#)); do
  case "$1" in
    --no-tail) TAIL=0 ;;
    --dry-run) DRY=1 ;;
    --print-env) PRINT=1 ;;
    --gpu)
      [[ $# -ge 2 ]] || { echo "error: --gpu needs auto, amd or nvidia" >&2; exit 1; }
      export LARP_LINUX_GPU="$2"
      shift
      ;;
    --) shift; PASS+=("$@"); break ;;
    -*) PASS+=("$1") ;;
    *)
      if [[ -z "$GAME_ARG" ]]; then GAME_ARG="$1"; else PASS+=("$1"); fi
      ;;
  esac
  shift
done

GAME_ARG="${GAME_ARG:-${LARP_GAME_EXE:-}}"
[[ -n "$GAME_ARG" ]] || { echo "error: no game given (pass it, or set LARP_GAME_EXE in linux.env)" >&2; exit 1; }
if [[ -d "$GAME_ARG" ]]; then
  for c in "$GAME_ARG/game_scarlett_master.exe" "$GAME_ARG/game/game_scarlett_master.exe"; do
    [[ -f "$c" ]] && GAME_ARG="$c" && break
  done
fi
[[ -f "$GAME_ARG" ]] || { echo "error: game executable not found: $GAME_ARG" >&2; exit 1; }
GAME="$(larp_abspath "$GAME_ARG")"

LARP_EXE="$BUILD/bin/larp.exe"
[[ -f "$LARP_EXE" ]] || { echo "error: no larp.exe at $LARP_EXE" >&2; exit 1; }

PROTON="$(larp_find_proton || true)"
[[ -n "$PROTON" ]] || { echo "error: no Proton found; install Proton Experimental in Steam or set PROTONPATH" >&2; exit 1; }
GPU="$(larp_detect_gpu)"

export GAMEID="${GAMEID:-umu-default}"
export PROTONPATH="$PROTON"
case "${LARP_PIPELINE_BLOBS:-1}" in
  0|off|OFF) ;;
  *) export VKD3D_CONFIG="${VKD3D_CONFIG:-pipeline_library_app_cache}" ;;
esac

export LARP_CACHE_DIR="${LARP_CACHE_DIR:-$(larp_to_wine_path "$LARP_LINUX_CACHE")}"
export LARP_DATA_DIR="${LARP_DATA_DIR:-$(larp_to_wine_path "$LARP_LINUX_DATA/data")}"
if [[ -z "${LARP_SHADER_REPLACE:-}" && -d "$BUILD/bin/shader-replace" ]]; then
  export LARP_SHADER_REPLACE="$(larp_to_wine_path "$BUILD/bin/shader-replace")"
fi
export LARP_FRAME_RATE="${LARP_FRAME_RATE:-60}"
CPUS="$(nproc 2>/dev/null || echo 8)"
WORKERS=$((CPUS * 2 / 3))
((WORKERS < 4)) && WORKERS=4
((WORKERS > 16)) && WORKERS=16
export LARP_DSTORAGE_WORKERS="${LARP_DSTORAGE_WORKERS:-$WORKERS}"
export LARP_DSTORAGE_STAGING_MB="${LARP_DSTORAGE_STAGING_MB:-128}"
export LARP_DSTORAGE_CACHE_GB="${LARP_DSTORAGE_CACHE_GB:-64}"

EXTRA_PATHS=()
case "$GPU" in
  amd)
    export AMD_VULKAN_ICD="${AMD_VULKAN_ICD:-RADV}"
    export LARP_AMD_GLASS_PREPASS="${LARP_AMD_GLASS_PREPASS:-1}"
    larp_proton_has_fsr4 "$PROTON" && export PROTON_FSR4_UPGRADE="${PROTON_FSR4_UPGRADE:-1}"
    if [[ -z "${LARP_FSR_PATH:-}" ]]; then
      if [[ -f "$BUILD/bin/fsr/amd_fidelityfx_loader_dx12.dll" ]]; then
        export LARP_FSR_PATH="$(larp_to_wine_path "$BUILD/bin/fsr")"
      elif [[ -f "$LARP_LINUX_FSR_DIR/amd_fidelityfx_loader_dx12.dll" ]]; then
        export LARP_FSR_PATH="$(larp_to_wine_path "$LARP_LINUX_FSR_DIR")"
      fi
    fi
    if [[ "${LARP_RADV_TRANSFER_QUEUE:-0}" == 1 && ",${RADV_EXPERIMENTAL:-}," != *,transfer_queue,* ]]; then
      export RADV_EXPERIMENTAL="${RADV_EXPERIMENTAL:+$RADV_EXPERIMENTAL,}transfer_queue"
    fi
    if [[ -n "${LARP_FSR_PATH:-}" ]]; then
      export LARP_UPSCALER="${LARP_UPSCALER:-fsr}"
      export LARP_UPSCALER_SCALE="${LARP_UPSCALER_SCALE:-balanced}"
    fi
    ;;
  nvidia)
    export PROTON_FORCE_NVAPI="${PROTON_FORCE_NVAPI:-1}"
    export VKD3D_FILTER_DEVICE_NAME="${VKD3D_FILTER_DEVICE_NAME:-NVIDIA}"
    export DXVK_FILTER_DEVICE_NAME="${DXVK_FILTER_DEVICE_NAME:-NVIDIA}"
    export __GL_SHADER_DISK_CACHE="${__GL_SHADER_DISK_CACHE:-1}"
    export __GL_SHADER_DISK_CACHE_SKIP_CLEANUP="${__GL_SHADER_DISK_CACHE_SKIP_CLEANUP:-1}"
    export __GL_SHADER_DISK_CACHE_PATH="${__GL_SHADER_DISK_CACHE_PATH:-$LARP_LINUX_CACHE/gl-shader-cache}"
    # DLSS: your own copy in the data folder first, else the package's.
    for dlss in "$LARP_LINUX_DLSS_DIR" "$BUILD/bin/dlss"; do
      if [[ -z "${LARP_DLSS_PATH:-}" && -e "$dlss/nvngx_dlss.dll" ]]; then
        export LARP_DLSS_PATH="$(larp_to_wine_path "$dlss")"
        export LARP_UPSCALER="${LARP_UPSCALER:-dlss}"
        export LARP_UPSCALER_SCALE="${LARP_UPSCALER_SCALE:-balanced}"
        export LARP_REFLEX="${LARP_REFLEX:-boost}"
        EXTRA_PATHS+=("$dlss")
        for f in "$dlss"/nvngx_*.dll; do
          [[ -L "$f" ]] && EXTRA_PATHS+=("$(dirname "$(readlink -f "$f")")")
        done
      fi
    done
    ;;
esac

RW="$(larp_container_paths "$BUILD" "$(dirname "$GAME")" "$LARP_LINUX_DATA" "$LARP_LINUX_CACHE" "$WINEPREFIX" "${EXTRA_PATHS[@]}")"
[[ -n "$RW" ]] && export PRESSURE_VESSEL_FILESYSTEMS_RW="$RW"

ARGS=(run "$(larp_to_wine_path "$GAME")")
((DRY)) || ARGS+=(--execute)
ARGS+=("${PASS[@]}")

if ((PRINT)); then
  cat <<EOF
scripts:          larp launcher's own (linux/LAUNCHER-SCRIPTS.txt)
GPU vendor:       $GPU
PROTONPATH:       $PROTONPATH
WINEPREFIX:       $WINEPREFIX
LARP_LINUX_DATA:  $LARP_LINUX_DATA
LARP_LINUX_CACHE: $LARP_LINUX_CACHE
LARP_CACHE_DIR:   $LARP_CACHE_DIR
LARP_DATA_DIR:    $LARP_DATA_DIR
LARP_FSR_PATH:    ${LARP_FSR_PATH:-}
LARP_DLSS_PATH:   ${LARP_DLSS_PATH:-}
LARP_UPSCALER:    ${LARP_UPSCALER:-} ${LARP_UPSCALER_SCALE:-}
container paths:  ${PRESSURE_VESSEL_FILESYSTEMS_RW:-}
log:              $LARP_LINUX_LOG
command:          umu-run $(larp_to_wine_path "$LARP_EXE") ${ARGS[*]}
EOF
  exit 0
fi

command -v umu-run >/dev/null || { echo "error: umu-run is needed: install umu-launcher" >&2; exit 1; }
if [[ ! -f "$WINEPREFIX/pfx/system.reg" ]]; then
  echo "warning: the Proton prefix $WINEPREFIX is not set up: run linux/setup.sh first" >&2
elif larp_has_old_d3dcompiler || ! larp_has_native_d3dcompiler; then
  echo "warning: the prefix has no usable d3dcompiler_47.dll, so ray tracing stays off: run linux/setup.sh" >&2
fi

mkdir -p "$(dirname "$LARP_LINUX_LOG")" "$LARP_LINUX_DATA/data" "$LARP_LINUX_CACHE/gl-shader-cache"
: > "$LARP_LINUX_LOG"

# cmd.exe runs larp.exe so that its output lands in play.log with its exit code.
BATCH="$(mktemp -p "$LARP_LINUX_CACHE" larp-launch.XXXXXX.cmd)"
LOG_WIN="$(larp_to_wine_path "$LARP_LINUX_LOG")"
QUOTED=()
for a in "${ARGS[@]}"; do
  if [[ "$a" == *[[:space:]]* ]]; then QUOTED+=("\"$a\""); else QUOTED+=("$a"); fi
done
printf '@echo off\r\n"%s" %s > "%s" 2>&1\r\nset LARP_RC=%%ERRORLEVEL%%\r\necho [larp exited with code %%LARP_RC%%] >> "%s"\r\nexit /b %%LARP_RC%%\r\n' \
  "$(larp_to_wine_path "$LARP_EXE")" "${QUOTED[*]}" "$LOG_WIN" "$LOG_WIN" > "$BATCH"

TAIL_PID=""
cleanup() {
  [[ -n "$TAIL_PID" ]] && kill "$TAIL_PID" 2>/dev/null || true
  rm -f "$BATCH"
}
trap cleanup EXIT
if ((TAIL)); then
  tail -n +1 -f "$LARP_LINUX_LOG" &
  TAIL_PID=$!
fi

# AMD's FSR frame generation only starts when the program is told it runs on
# Windows 11; set that for larp.exe alone, once per prefix (LARP_WIN11=0 skips it).
if ((!DRY)) && [[ "$GPU" == amd && -n "${LARP_FSR_PATH:-}" && "${LARP_WIN11:-1}" != 0 ]] &&
  ! larp_has_win11 "$WINEPREFIX/pfx/user.reg"; then
  echo "Reporting Windows 11 to larp.exe for FSR frame generation (LARP_WIN11=0 skips this)"
  umu-run reg add 'HKCU\Software\Wine\AppDefaults\larp.exe' /v Version /t REG_SZ /d win11 /f >/dev/null 2>&1 ||
    echo "warning: could not report Windows 11 to larp.exe; FSR frame generation may not start" >&2
fi

set +e
umu-run cmd /c "$(larp_to_wine_path "$BATCH")"
UMU_RC=$?
set -e
sleep 0.2
LARP_RC="$(sed -n 's/^\[larp exited with code \([0-9-]*\)\].*/\1/p' "$LARP_LINUX_LOG" | tail -n1 | tr -d '\r')"
((UMU_RC == 0)) || exit "$UMU_RC"
[[ -z "$LARP_RC" || "$LARP_RC" == 0 ]] || exit "$LARP_RC"
