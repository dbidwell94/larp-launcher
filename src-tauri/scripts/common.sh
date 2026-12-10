# Helpers for the larp launcher's Linux scripts (run.sh, setup.sh).
# Written by larp launcher for builds that ship no linux/ folder of their own.
# MIT License, see https://git.biddydev.com/dbidwell/larp-launcher
# shellcheck shell=bash

# The build: the folder holding linux/ and bin/larp.exe.
larp_build_root() {
  (cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
}

larp_abspath() {
  realpath -m -- "$1" 2>/dev/null || printf '%s\n' "$1"
}

# Wine sees the Linux root as drive Z:.
larp_to_wine_path() {
  local p
  p="$(larp_abspath "$1")"
  printf 'Z:%s\n' "${p//\//\\}"
}

# $NAME and ${NAME} in a value, from variables already set (nothing is run).
larp_expand_vars() {
  local s="$1" out="" name
  while [[ "$s" =~ ^([^$]*)\$(\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))(.*)$ ]]; do
    name="${BASH_REMATCH[3]:-${BASH_REMATCH[4]}}"
    out+="${BASH_REMATCH[1]}${!name:-}"
    s="${BASH_REMATCH[5]}"
  done
  printf '%s\n' "$out$s"
}

# Reads linux.env (KEY=value lines) without letting it change variables that
# were already exported: what the launcher passes wins over the file.
larp_load_dirs() {
  local cfg="${LARP_LINUX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/larp/linux.env}"
  if [[ -f "$cfg" ]]; then
    local line key value
    while IFS= read -r line || [[ -n "$line" ]]; do
      line="${line#"${line%%[![:space:]]*}"}"
      [[ -z "$line" || "$line" == \#* ]] && continue
      line="${line#export }"
      [[ "$line" == *=* ]] || continue
      key="${line%%=*}"
      value="${line#*=}"
      [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
      if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then
        value="${BASH_REMATCH[1]}"
      fi
      value="${value/#\~/$HOME}"
      value="$(larp_expand_vars "$value")"
      [[ -n "${!key+x}" ]] && continue
      export "$key=$value"
    done < "$cfg"
  fi

  if [[ -n "${LARP_HOME:-}" ]]; then
    LARP_LINUX_DATA="${LARP_LINUX_DATA:-$LARP_HOME}"
    LARP_LINUX_CACHE="${LARP_LINUX_CACHE:-$LARP_HOME/cache}"
  else
    LARP_LINUX_DATA="${LARP_LINUX_DATA:-${XDG_DATA_HOME:-$HOME/.local/share}/larp}"
    LARP_LINUX_CACHE="${LARP_LINUX_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/larp}"
  fi
  export LARP_LINUX_DATA LARP_LINUX_CACHE
  export WINEPREFIX="${WINEPREFIX:-$LARP_LINUX_DATA/pfx}"
  export LARP_LINUX_DLSS_DIR="${LARP_LINUX_DLSS_DIR:-$LARP_LINUX_DATA/dlss}"
  export LARP_LINUX_FSR_DIR="${LARP_LINUX_FSR_DIR:-$LARP_LINUX_DATA/fsr}"
  export LARP_LINUX_LOG="${LARP_LINUX_LOG:-$LARP_LINUX_DATA/play.log}"
}

# nvidia, amd or unknown, from the PCI vendor of each DRM card. A system with
# both counts as NVIDIA unless LARP_LINUX_GPU=amd says otherwise.
larp_detect_gpu() {
  local want="${LARP_LINUX_GPU:-auto}"
  want="${want,,}"
  if [[ "$want" == nvidia || "$want" == amd ]]; then
    printf '%s\n' "$want"
    return
  fi
  local f vendor nvidia=0 amd=0
  for f in /sys/class/drm/card*/device/vendor; do
    [[ -r "$f" ]] || continue
    vendor="$(<"$f")"
    case "${vendor,,}" in
      0x10de) nvidia=1 ;;
      0x1002) amd=1 ;;
    esac
  done
  if ((nvidia)); then
    printf 'nvidia\n'
  elif ((amd)); then
    printf 'amd\n'
  else
    printf 'unknown\n'
  fi
}

# Whether a Proton can swap FSR 3.1 for FSR 4.
larp_proton_has_fsr4() {
  [[ -f "$1/proton" ]] && grep -q 'PROTON_FSR4_UPGRADE' "$1/proton" 2>/dev/null
}

# Protons known to fail with larp on AMD's RADV driver: GE-Proton 11 before
# 11-16 (crashes once ray tracing starts) and proton-cachyos 11.0 built before
# 2026-11-20 (aborts on the first frame).
larp_proton_bad_on_radv() {
  local dir="$1" name="${1##*/}" version
  if [[ "$name" =~ ^GE-Proton11-([0-9]+) ]] && ((10#${BASH_REMATCH[1]} < 16)); then
    return 0
  fi
  if [[ "$name" == proton-cachyos* && -f "$dir/version" ]]; then
    version="$(<"$dir/version")"
    if [[ "$version" =~ cachyos-11\.0-([0-9]{8}) ]] && ((10#${BASH_REMATCH[1]} < 20261120)); then
      return 0
    fi
  fi
  return 1
}

larp_steam_roots() {
  local r
  for r in "$HOME/.local/share/Steam" "$HOME/.steam/root" "$HOME/.steam/steam" \
    "$HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam" \
    "$HOME/.var/app/com.valvesoftware.Steam/data/Steam"; do
    [[ -d "$r" ]] && printf '%s\n' "$r"
  done
}

# Steam roots and every library folder they list, each once.
larp_steam_libraries() {
  local root vdf
  {
    while IFS= read -r root; do
      printf '%s\n' "$root"
      for vdf in "$root/steamapps/libraryfolders.vdf" "$root/config/libraryfolders.vdf"; do
        [[ -r "$vdf" ]] && sed -n 's/^[[:space:]]*"path"[[:space:]]*"\([^"]*\)".*/\1/p' "$vdf"
      done
    done < <(larp_steam_roots)
  } | while IFS= read -r root; do
    [[ -d "$root" ]] && larp_abspath "$root"
  done | awk '!seen[$0]++'
}

# Proton folders in compatibilitytools.d (user and system), newest name first.
larp_compat_tools() {
  local root
  {
    while IFS= read -r root; do
      compgen -G "$root/compatibilitytools.d/*" || true
    done < <(larp_steam_roots)
    compgen -G "/usr/share/steam/compatibilitytools.d/*" || true
  } | while IFS= read -r root; do
    [[ -f "$root/proton" ]] && root="$(larp_abspath "$root")" && printf '%s\t%s\n' "${root##*/}" "$root"
  done | awk -F'\t' '!seen[$2]++' | sort -t$'\t' -k1,1Vr | cut -f2-
}

# The Proton to run larp with: PROTONPATH when set, else the best one installed.
# On AMD a Proton that runs FSR 4 comes first, then Proton Experimental, then a
# GE-Proton, then Steam's newest Proton, then any other; known-bad ones are skipped.
larp_find_proton() {
  if [[ -n "${PROTONPATH:-}" ]]; then
    [[ -f "$PROTONPATH/proton" ]] && printf '%s\n' "$PROTONPATH"
    return
  fi
  local gpu radv=0 cand lib
  gpu="$(larp_detect_gpu)"
  [[ "$gpu" == amd && "${AMD_VULKAN_ICD:-RADV}" != AMDVLK ]] && radv=1

  local -a tools=()
  mapfile -t tools < <(larp_compat_tools)
  ok() { ! ((radv)) || ! larp_proton_bad_on_radv "$1"; }

  if [[ "$gpu" == amd ]]; then
    for cand in "${tools[@]}"; do
      [[ "${cand##*/}" == GE-Proton* ]] && ok "$cand" && larp_proton_has_fsr4 "$cand" && { printf '%s\n' "$cand"; return; }
    done
    for cand in "${tools[@]}"; do
      ok "$cand" && larp_proton_has_fsr4 "$cand" && { printf '%s\n' "$cand"; return; }
    done
  fi
  while IFS= read -r lib; do
    cand="$lib/steamapps/common/Proton - Experimental"
    [[ -f "$cand/proton" ]] && { printf '%s\n' "$cand"; return; }
  done < <(larp_steam_libraries)
  for cand in "${tools[@]}"; do
    [[ "${cand##*/}" == GE-Proton* ]] && ok "$cand" && { printf '%s\n' "$cand"; return; }
  done
  while IFS= read -r cand; do
    [[ -f "$cand/proton" ]] && { printf '%s\n' "$cand"; return; }
  done < <(larp_steam_libraries | while IFS= read -r lib; do compgen -G "$lib/steamapps/common/Proton *" || true; done | sort -Vr)
  for cand in "${tools[@]}"; do
    ok "$cand" && { printf '%s\n' "$cand"; return; }
  done
  return 1
}

# Folders Steam's container must be able to write. It sees the home folder and
# the system already, so only other places are listed.
larp_container_paths() {
  local p out=() seen=":"
  local -a given=()
  IFS=':' read -r -a given <<< "${PRESSURE_VESSEL_FILESYSTEMS_RW:-}"
  for p in "${given[@]}" "$@"; do
    [[ -n "$p" ]] || continue
    [[ -f "$p" ]] && p="$(dirname "$p")"
    p="$(larp_abspath "$p")"
    case "$p" in
      /|/home|/home/*|/tmp|/tmp/*|/usr|/usr/*|/var|/var/*|/etc|/etc/*|/run|/run/*|/dev|/dev/*|/proc|/proc/*|/sys|/sys/*|/nix|/nix/*) continue ;;
    esac
    [[ "$seen" == *":$p:"* ]] && continue
    seen+="$p:"
    out+=("$p")
  done
  local IFS=':'
  printf '%s\n' "${out[*]}"
}

larp_system32() {
  printf '%s/pfx/drive_c/windows/system32\n' "$WINEPREFIX"
}

# A native d3dcompiler_47.dll (Wine's own is a small stub), needed for ray tracing.
larp_has_native_d3dcompiler() {
  local dll
  dll="$(larp_system32)/d3dcompiler_47.dll"
  [[ -f "$dll" ]] && (($(stat -c %s "$dll" 2>/dev/null || echo 0) >= 1000000))
}

# The 2013 d3dcompiler_47.dll winetricks installs is too old for ray tracing.
LARP_D3DCOMPILER_2013_SHA256=e994847e01a6f1e4cbdc5a864616ac262f67ee4f14db194984661a8d927ab7f4
larp_has_old_d3dcompiler() {
  local dll
  dll="$(larp_system32)/d3dcompiler_47.dll"
  [[ -f "$dll" && "$(sha256sum "$dll" | cut -d' ' -f1)" == "$LARP_D3DCOMPILER_2013_SHA256" ]]
}

# Whether the prefix's user.reg already reports Windows 11 to larp.exe.
larp_has_win11() {
  [[ -f "$1" ]] && awk '
    /^\[/ { on = (tolower($0) ~ /appdefaults\\+larp\.exe\]/); next }
    on && tolower($0) ~ /^"version"="win11"/ { found = 1 }
    END { exit !found }
  ' "$1"
}
