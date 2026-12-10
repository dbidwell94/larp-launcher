#!/usr/bin/env bash
# Prepares the Proton prefix for a build that ships no Linux scripts: makes the
# prefix and installs Microsoft's d3dcompiler_47.dll, which larp's ray tracing needs.
# Written by larp launcher; MIT License, see https://git.biddydev.com/dbidwell/larp-launcher
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=common.sh
source "$HERE/common.sh"
BUILD="$(larp_build_root)"
larp_load_dirs

need=()
command -v umu-run >/dev/null || need+=(umu-launcher)
command -v winetricks >/dev/null || need+=(winetricks)
if ((${#need[@]})); then
  echo "error: install ${need[*]} first (from your distribution's packages)" >&2
  exit 1
fi

PROTON="$(larp_find_proton || true)"
[[ -n "$PROTON" ]] || { echo "error: no Proton found; install Proton Experimental in Steam or set PROTONPATH" >&2; exit 1; }
GPU="$(larp_detect_gpu)"
export GAMEID="${GAMEID:-umu-default}" PROTONPATH="$PROTON"

echo "Build:   $BUILD"
echo "Data:    $LARP_LINUX_DATA"
echo "Prefix:  $WINEPREFIX"
echo "Proton:  $PROTON"
echo "GPU:     $GPU"

mkdir -p "$LARP_LINUX_DATA/data" "$LARP_LINUX_DLSS_DIR" "$LARP_LINUX_FSR_DIR" "$WINEPREFIX" \
  "$LARP_LINUX_CACHE"/{gl-shader-cache,dstorage,images,pipelines,shaders}
RW="$(larp_container_paths "$BUILD" "$LARP_LINUX_DATA" "$LARP_LINUX_CACHE" "$WINEPREFIX")"
[[ -n "$RW" ]] && export PRESSURE_VESSEL_FILESYSTEMS_RW="$RW"

if [[ ! -f "$WINEPREFIX/pfx/system.reg" ]]; then
  echo "Making the Proton prefix..."
  umu-run cmd /c exit 0
else
  echo "The Proton prefix is already made."
fi

if larp_has_native_d3dcompiler && ! larp_has_old_d3dcompiler; then
  echo "d3dcompiler_47.dll is already installed."
else
  if ! larp_has_native_d3dcompiler; then
    echo "Installing d3dcompiler_47.dll with winetricks..."
    WINEPREFIX="$WINEPREFIX/pfx" winetricks -q d3dcompiler_47
  fi
  if larp_has_old_d3dcompiler; then
    # winetricks brings the 2013 file; ray tracing needs the one from the Windows SDK.
    for tool in curl cabextract sha256sum; do
      command -v "$tool" >/dev/null || { echo "error: install $tool to update d3dcompiler_47.dll" >&2; exit 1; }
    done
    echo "Replacing the 2013 d3dcompiler_47.dll with the Windows SDK one..."
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    curl -fsSL -o "$tmp/sdk.cab" \
      'https://download.microsoft.com/download/38ab8f6d-3676-4860-ae84-3361308b9d7f/KIT_BUNDLE_WINDOWSSDK_MEDIACREATION/Installers/61d57a7a82309cd161a854a6f4619e52.cab'
    member=fil3585cb2ea5db13cc0838f8d06b5c9679
    cabextract -q -L -F "$member" -d "$tmp" "$tmp/sdk.cab"
    echo "3e56c1a0867aa04cbca948b3664fcac5d51275865cd044a45a3fd6ce636ee914  $tmp/$member" | sha256sum -c --quiet -
    dll="$(larp_system32)/d3dcompiler_47.dll"
    cp -n "$dll" "$dll.old-2013"
    cp "$tmp/$member" "$dll"
  fi
  echo "d3dcompiler_47.dll is ready."
fi

if [[ "$GPU" == nvidia ]]; then
  # Frame generation and ray reconstruction come with the driver; DLSS itself must be your own copy.
  for d in /usr/lib/nvidia/wine /usr/lib64/nvidia/wine /usr/lib/x86_64-linux-gnu/nvidia/wine /run/opengl-driver/lib/nvidia/wine; do
    [[ -d "$d" ]] || continue
    for dll in nvngx_dlssg.dll nvngx_dlssd.dll; do
      [[ -e "$d/$dll" && ! -e "$LARP_LINUX_DLSS_DIR/$dll" ]] && ln -s "$d/$dll" "$LARP_LINUX_DLSS_DIR/$dll"
    done
    break
  done
  if [[ ! -e "$LARP_LINUX_DLSS_DIR/nvngx_dlss.dll" && ! -e "$BUILD/bin/dlss/nvngx_dlss.dll" ]]; then
    echo "note: for DLSS, put your own nvngx_dlss.dll in $LARP_LINUX_DLSS_DIR"
  fi
fi
if [[ "$GPU" == amd && ! -f "$BUILD/bin/fsr/amd_fidelityfx_loader_dx12.dll" && ! -f "$LARP_LINUX_FSR_DIR/amd_fidelityfx_loader_dx12.dll" ]]; then
  echo "note: this build has no FidelityFX DLLs (bin/fsr), so FSR 4 stays off"
fi
echo "Setup is done."
