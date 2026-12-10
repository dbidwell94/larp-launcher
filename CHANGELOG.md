# Changelog

All notable changes to the larp launcher are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

Each release's notes are taken from its section below, so a version must have one before it is tagged.

## [Unreleased]

## [0.2.0] - 2026-12-10

### Added

- Share codes: copy a build's settings as a short code to send to someone, and paste one to see
  what it changes before applying it. Folders are left out, so a code works on any computer.
- Saved settings: keep settings under a name, apply them to any build (Revert goes back), update,
  rename or delete them, and copy a share code for any of them. Pasted codes can be saved too.

### Fixed

- Linux: games launched from the AppImage no longer inherit its environment, which stopped
  umu-run (and Proton) from starting.
- Right-clicking no longer opens the web view's menu (Reload, Back); text fields keep copy and paste.

## [0.1.0] - 2026-12-10

First release.

### Added

- Manage several larp builds: add them from a folder or import them from a zip (drop it on the
  window or use Add build), label them, and delete them through the trash.
- Launch on Windows and on Linux through Proton (umu-run), with a preview of the exact command.
- Pick Proton from the installed versions (Steam, Steam Flatpak, compatibilitytools.d, system),
  with FSR 4 support and known problems flagged.
- A Proton prefix setting with auto-discovery.
- Settings chosen from lists instead of typed by hand, plus your own environment variables.
- Share saves between builds, or copy them from one build to another.
- Builds without Linux scripts get the launcher's own; builds missing run.sh are flagged before
  Play is pressed.
- The screen stays on while a game runs.
- Linux AppImage builds.

### Fixed

- Linux launches that set no game folder in the launcher.

[Unreleased]: https://github.com/dbidwell94/larp-launcher/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/dbidwell94/larp-launcher/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/dbidwell94/larp-launcher/releases/tag/v0.1.0
