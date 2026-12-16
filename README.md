# Prop Editor

**English** | [简体中文](README_zh-CN.md)

Visual Android system property manager WebUI for KernelSU, APatch, and Magisk.

Prop Editor is a module for KernelSU, APatch, and Magisk that bundles a Vue 3 WebUI. Browse and edit Android system properties, apply changes immediately, or schedule rules to run automatically at four boot stages. Rules are compiled into shell scripts and applied on-device with `resetprop`; logs and original-value snapshots are written to the module data directory.

## Features

- **Four tabs**
  - **Properties** — browse, search (plain text or regular expressions), filter by first-level property prefix, and edit or apply individual properties.
  - **Modified** — manage changes grouped by boot stage, with command previews, original values, live match status, overridden-rule notices, enable/disable, **Apply now**, and revert.
  - **Presets** — create, edit, enable/disable, delete, share, and import preset bundles, including built-in templates.
  - **Logs** — view runtime logs for the current and previous boot and inspect, copy, or export the generated stage scripts.
- **Four rule actions** — `set`, `modify` (only when the property exists), `create` (only when the property does not exist), and `delete`.
- **Four boot stages** — `post-fs-data`, `service`, `boot-completed`, and `post-unlock`.
- **Presets with priority overrides** — enabled presets merge with manual rules; for the same stage and property key, the higher priority wins, with deterministic tie-breaking (manual rules before presets).
- **Built-in template** — `hide_bootloader_status` ("Hide bootloader status") provides 23 `modify` rules at `boot-completed` that spoof existing bootloader, Verified Boot, debugging, and abnormal boot-mode properties without creating missing keys.
- **Share, import, and export** — `propeditor://v1/` share codes, JSON, and `.prop` files; import detects the format automatically, and files can be saved to `/sdcard/Download/`.
- **Live apply and match detection** — apply a change immediately with `resetprop` and see whether each rule is applied, skipped (property missing, already exists, or unchanged), or not applied. Deletion can optionally run `resetprop -c` to compact the property area.
- **Stage logs and original snapshots** — per-stage logs (`<stage>.log` and `<stage>.log.old`) plus `orig_<stage>.tsv` snapshots sampled before rules run; reverting a rule restores the sampled original value.
- **Material 3 Expressive UI with Monet dynamic color** — system, light, and dark themes, wallpaper-based dynamic color when the host exposes system colors, and a default-color fallback.
- **English and Simplified Chinese UI** — follow the system language or pin either language.

## Requirements & Compatibility

- One of the supported root solutions with a WebUI-capable environment:
  - KernelSU with its built-in WebUI
  - APatch with its WebUI
  - Magisk with a WebUI-capable host such as KsuWebUIStandalone or WebUI X
- A device environment providing `resetprop` and `getprop`.
- A modern Android WebView. The WebUI is bundled in the module zip and needs no network access at runtime.

## Installation & Usage

1. Download `prop-editor-<version>.zip` from [GitHub Releases](https://github.com/u9521/prop-editor/releases) and verify the SHA-256 checksum if a `.sha256` asset is provided.
2. Install the zip in KernelSU, APatch, or Magisk and reboot.
3. Open the module WebUI (KernelSU/APatch built-in WebUI, or KsuWebUIStandalone / WebUI X on Magisk).
4. Use **Properties** to browse and edit properties, **Modified** to manage per-stage changes and their live status, **Presets** to manage or import preset bundles, and **Logs** to inspect runtime logs and compiled scripts. **Settings** controls change defaults (sync new changes to the system, unlock wait timeout, post-boot compaction), appearance/dynamic color, and interface language.

### Data directory

Module data is stored under the module directory (normally `/data/adb/modules/prop-editor`):

- `data/config.json` — persisted user configuration: defaults, manual rules, and presets.
- `data/runtime/` — compiled stage scripts `post-fs-data.sh`, `service.sh`, `boot-completed.sh`, `post-unlock.sh`, and runtime settings `settings.sh`.
- `data/logs/` — `<stage>.log`, `<stage>.log.old`, and original-value snapshots `orig_<stage>.tsv`.

On install or upgrade, `customize.sh` migrates an existing `data/` directory from the previous module location (`${NVBASE:-/data/adb}/modules/$MODID/data`) into the new installation, preserving configuration, compiled scripts, and logs.

## Boot Stages & Execution

| Stage | Entry point | Timing | Typical use |
| --- | --- | --- | --- |
| `post-fs-data` | `module/post-fs-data.sh` | Earliest boot stage, before system services start | Read-only (`ro.`) properties such as device model spoofing; also rotates logs and clears previous-boot snapshots |
| `service` | `module/service.sh` | During boot once system services are ready | Most properties |
| `boot-completed` | `module/boot-completed.sh` | After boot completes (boot animation ends) | Properties the system tends to overwrite |
| `post-unlock` | `data/runtime/post-unlock.sh`, launched by `module/boot-completed.sh` | After user 0 unlocks the screen for the first time | Properties that need user data |

Notes:

- Rules compile into `data/runtime/<stage>.sh`. Each module entry script sources `module/util.sh`; `post-fs-data.sh`, `service.sh`, and `boot-completed.sh` run their stage's runtime script when present and write `data/logs/<stage>.log`. `boot-completed.sh` also launches `post-unlock` in the background and logs it to `data/logs/post-unlock.log`.
- At `post-fs-data`, `<stage>.log` files are rotated to `<stage>.log.old`, previous-boot `orig_*.tsv` snapshots are cleared, and the per-boot `boot-completed` lock is reset. Writes at this stage use `resetprop -n` (plus `-p` for `persist.*` keys when persist is enabled) to avoid blocking before `property_service` starts, and the UI disables "Sync to system" for `post-fs-data`.
- `boot-completed` runs once per boot (guarded by `data/runtime/.boot_completed_ran`), then starts a background waiter for the first unlock that runs `post-unlock`.
- On Magisk (when neither `KSU` nor `APATCH` is set), `service.sh` starts a background `resetprop -w` watcher that invokes `boot-completed.sh` after `sys.boot_completed` changes.
- `unlockTimeoutSec` (default `180`; valid values `0` or `10`–`3600`, where `0` waits forever) limits how long the unlock waiter waits. If the wait times out, `post-unlock` changes are not applied.
- `compactAfterBoot` (enabled by default) runs `resetprop -c` after `boot-completed` and again after `post-unlock` to clean up deleted property leftovers.

## Presets & Import/Export

- A preset bundles rules (stage, key, action, value, persist, priority, and optional summary). Enabled presets apply automatically on every boot; disabled presets and disabled manual rules are ignored when resolving stages.
- Conflict resolution: within a stage, rules targeting the same property key resolve to one active rule. Higher `priority` wins; equal priority prefers manual rules over preset rules, then breaks ties deterministically by source and rule ID. Overridden rules are shown in **Modified** and omitted from compiled scripts.
- Built-in template: `hide_bootloader_status` is available from **Presets → Import → Built-in templates** and is materialized as an editable preset with localized name, description, and rule summaries.
- Export formats from **Presets → Share**:
  - Share code — `propeditor://v1/` followed by Base64URL-encoded UTF-8 JSON.
  - JSON — pretty-printed preset JSON.
  - `.prop` — `key=value` lines grouped by `# stage=<stage>`, with comment metadata (`# id:`, `# name:`, `# description:`, `# enabled:`, `# rule id= priority= persist= action=`, `# summary:`, and `# @delete <key>` for delete rules).
- Import accepts any of the three formats as pasted text or a file; the format is detected automatically. An imported preset receives a new ID if its ID already exists and can be enabled immediately. Share output can be copied or saved to `/sdcard/Download/`.

## Development & Building

### Prerequisites

- Node.js and pnpm
- uv and Python >= 3.12
- Git

Install WebUI dependencies with `pnpm --dir webui install`.

### Commands

| Purpose | Command |
| --- | --- |
| Start the local dev server (uses `MemoryDeviceAdapter` demo data when `window.ksu` is unavailable) | `pnpm --dir webui dev` |
| Type check (`vue-tsc --noEmit`) | `pnpm --dir webui typecheck` |
| Unit tests (`vitest run`) | `pnpm --dir webui test` |
| Build the WebUI and package the module zip | `uv run build` |
| Package the existing `module/webroot/` without rebuilding the WebUI | `uv run build --skip-webui` |

### Build process

`uv run build` runs `scripts/build.py`:

- Derives `version` from `git describe --tags --always` and `versionCode` from `git rev-list --count HEAD`, failing on empty or invalid Git output.
- Passes `APP_VERSION` and `APP_VERSION_CODE` to the Vite build and writes a versioned `module.prop` into the zip in memory; the workspace `module/module.prop` keeps only static metadata.
- Validates the `META-INF` installer files and `module/util.sh`, and normalizes `.sh` files and `update-binary` under `module/` to LF.
- Produces `dist/prop-editor-<version>.zip` and prints its SHA-256.

Running `pnpm --dir webui dev` or `pnpm --dir webui build` directly derives the same Git version metadata and reads the module ID from `module/module.prop`.

### CI and releases

- `.github/workflows/ci.yml` runs on pushes and pull requests: WebUI `typecheck`, unit tests, `sh -n` and `shellcheck` checks for module shell scripts, and `uv run build` to package the zip and `.sha256`.
- `.github/workflows/release.yml` runs on `v*` tags or manual dispatch and reuses `ci.yml` to create a draft GitHub Release.

### Project layout

- `module/` — module scripts, installer, `module.prop`, and generated `webroot/`.
- `webui/` — Vue 3 + Vite + TypeScript + Tailwind CSS 4 WebUI.
- `scripts/build.py` — build and packaging script.
- `docs/i18n.md` — i18n development conventions.
- `.github/workflows/` — CI and release workflows.

## License

This project is licensed under [GPL-3.0-or-later](LICENSE).
