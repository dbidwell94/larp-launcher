# larp launcher

A desktop launcher for local larp builds, on Linux and Windows. Built with Tauri 2 and React.

- **Builds you have on disk.** Drop a downloaded build zip on the window (or choose *Add build… → From a zip*)
  and it is unpacked beside your other builds, into a folder named after the zip, and added. Or add a build
  folder (the one with `bin/larp.exe`), or point the launcher at a folder and it finds every build up to two
  levels down. The list is kept between runs; a build whose folder
  is gone is dropped from it on the next start.
- **Remove or delete builds.** Removing only drops a build from the list. Deleting moves its folder to the
  trash, after showing its size and any saves or prefix kept inside it; it is refused while the build runs,
  or while another build keeps its saves or prefix there or sits inside it. If the trash can't take it, it
  can be deleted permanently instead.
- **Keeps the screen on while a game runs** (an option in the sidebar, on by default): no dimming, screen
  lock or sleep until the game exits. Uses the desktop's screen-saver inhibitor and logind on Linux, and the
  usual power request on Windows.
- **Launch settings per build.** Console (Series X/S), frame rate, stream budget, intro, the common `LARP_`
  graphics variables, any other environment variable (each can be switched off without deleting it), extra
  larp and game arguments, and a command to run through (`gamemoderun`, `mangohud`, …). On Linux also the
  data folder (`LARP_HOME`), Proton and the GPU vendor. The Build tab shows the exact command Play runs.
- **Shared or separate saves.** Each build keeps its saves (and the game's own settings) in its own folder,
  or in another build's: pick it under Saves, and both play the same saves. Builds sharing a folder cannot run
  at the same time. Saves can also be copied from one build to another; the saves already there are kept
  aside in `saves-before-copy-<time>`, never overwritten.
- **Copy settings between builds.** Pick a source build, review what would change, copy. The build keeps its
  earlier settings until you choose *Revert* or *Keep these*.
- **Logs in the launcher.** `play.log` is followed live with terminal color codes removed, colored by level,
  with a text filter, level toggles, and copy/open actions. On Linux the output of `run.sh` and `setup.sh` is
  a second log.

## How a build is started

| Platform | What Play runs |
| --- | --- |
| Linux | The build's own `linux/run.sh` (umu-run + Proton), with the settings as its arguments and environment. Settings left empty fall back to `~/.config/larp/linux.env`, then to run.sh's defaults. Windows-only packages have no `linux/` folder; for those the launcher puts its own scripts there (see below). Run setup once per data folder. |
| Windows | `bin\larp.exe` directly, with the defaults of the package's `bin\launch.ps1`, then its `user.env`, then the launcher's settings. Output goes to the package's `logs\play.log`, as with `series-x.cmd`. |

The game folder can be set per build, or once for all builds in the sidebar; if neither is set, the build's
own `game-dir.txt` (Windows) or `LARP_GAME_EXE` in `linux.env` (Linux) is used.

### Builds without Linux scripts

Packages made for Windows ship no `linux/` folder. When such a build is first started or set up on Linux, the
launcher writes its own `run.sh`, `setup.sh` and `common.sh` into the build's `linux/`, marked by
`linux/LAUNCHER-SCRIPTS.txt` (source in `src-tauri/scripts/`). They take the same arguments and read the same
`linux.env` as larp's scripts: they pick a Proton (FSR 4 capable ones first on AMD, skipping versions known to
fail on RADV), set the Wine paths, FSR/DLSS and GPU variables, and run `bin/larp.exe` with umu-run, with its
output in `play.log`. Setup makes the prefix and installs `d3dcompiler_47.dll` for ray tracing (needs
`winetricks`, plus `curl` and `cabextract` to replace the old 2013 file).

A build that has larp's own scripts always uses them; the launcher never changes them. The launcher's copy
is updated when the launcher's scripts change, and is replaced if larp's scripts are copied in from another
build on the Build tab. They cover starting the game, not larp's build tooling, and they follow larp's
script fixes only as they are added here.

## Downloads

CI (`.gitea/workflows/appimage.yml`) builds an AppImage for every push to `master` and every pull request,
kept with the run for 30 days. Pushing a tag `v<version>` (the version in `src-tauri/tauri.conf.json`) also
publishes it as a release, here and on the GitHub mirror.

## Development

Needs Node, pnpm and Rust, plus [Tauri's system dependencies](https://tauri.app/start/prerequisites/)
(webkit2gtk-4.1 on Linux).

```sh
pnpm install
pnpm tauri dev          # run
pnpm tauri build        # installers in src-tauri/target/release/bundle
cd src-tauri && cargo test
```

The build list is stored in the app's config folder (`~/.config/dev.larp-launcher.app/builds.json` on Linux,
`%APPDATA%\dev.larp-launcher.app\builds.json` on Windows).

## License

MIT
