# Prop Editor

[English](README.md) | **简体中文**

Android 系统属性可视化管理 WebUI，支持 KernelSU、APatch 与 Magisk。

Prop Editor 是一个面向 KernelSU、APatch 与 Magisk 的模块，内置 Vue 3 WebUI。你可以浏览并编辑 Android 系统属性，立即应用修改，或让规则在 4 个开机阶段自动执行。规则会被编译为 Shell 脚本，由设备端通过 `resetprop` 应用；运行日志与原始值快照写入模块数据目录。

## 功能特性

- **4 个标签页**
  - **属性** — 浏览、搜索（纯文本或正则表达式）、按一级属性前缀筛选，并可编辑或立即应用单个属性。
  - **已修改** — 按开机阶段管理变更，展示命令预览、原始值、实时匹配状态、被覆盖规则提示，并支持启用/禁用、**立即应用** 与还原。
  - **预设** — 创建、编辑、启用/禁用、删除、分享与导入预设包，包含内置模板。
  - **日志** — 查看当前开机与上一次开机的运行日志，查看、复制或导出生成的阶段脚本。
- **4 种规则动作** — `set`、`modify`（仅当属性已存在时写入）、`create`（仅当属性不存在时写入）与 `delete`。
- **4 个开机阶段** — `post-fs-data`、`service`、`boot-completed` 与 `post-unlock`。
- **带优先级覆盖的预设** — 已启用的预设会与手动规则合并；同一阶段、同一属性键下优先级高者生效，优先级相同时按确定规则裁决（手动规则优先于预设）。
- **内置模板** — `hide_bootloader_status`（“隐藏 Bootloader 状态”）在 `boot-completed` 阶段提供 23 条 `modify` 规则，伪造已存在的 Bootloader 锁定状态、Verified Boot、调试与异常启动模式属性，不会创建原本不存在的键。
- **分享、导入与导出** — 支持 `propeditor://v1/` 分享码、JSON 与 `.prop` 文件；导入时自动识别格式，文件可保存到 `/sdcard/Download/`。
- **实时应用与匹配检测** — 使用 `resetprop` 立即应用修改，并查看每条规则是已应用、已跳过（属性不存在、已存在或值未变化）还是未应用。删除时可选择执行 `resetprop -c` 压缩属性区。
- **阶段日志与原始快照** — 每个阶段的日志（`<stage>.log` 与 `<stage>.log.old`），以及规则执行前采样的 `orig_<stage>.tsv` 快照；还原规则时会恢复采样到的原始值。
- **Material 3 Expressive 界面与 Monet 动态取色** — 支持跟随系统、浅色与深色主题；当宿主提供系统配色时使用壁纸动态取色，否则回退到默认配色。
- **内置英文与简体中文界面** — 可跟随系统语言，或手动固定为任一语言。

## 环境要求与兼容性

- 满足以下任一支持 WebUI 的 root 方案：
  - KernelSU 及其内置 WebUI
  - APatch 及其 WebUI
  - Magisk + 支持 WebUI 的宿主（如 KsuWebUIStandalone、WebUI X）
- 设备运行环境提供 `resetprop` 与 `getprop`。
- 较新的 Android WebView。WebUI 已打包在模块 zip 内，运行时无需网络。

## 安装与使用

1. 从 [GitHub Releases](https://github.com/u9521/prop-editor/releases) 下载 `prop-editor-<version>.zip`；如果发布页提供了 `.sha256` 文件，请校验 SHA-256。
2. 在 KernelSU、APatch 或 Magisk 中刷入该 zip 并重启设备。
3. 打开模块 WebUI（KernelSU / APatch 内置 WebUI，或 Magisk 下的 KsuWebUIStandalone / WebUI X）。
4. 在 **属性** 中浏览与编辑属性，在 **已修改** 中管理各阶段变更及其实时状态，在 **预设** 中管理或导入预设包，在 **日志** 中查看运行日志与编译后的脚本。**设置** 中可调整修改默认值（默认同步到系统、解锁等待超时、开机后压缩）、外观/动态配色与界面语言。

### 数据目录

模块数据存放在模块目录下（通常为 `/data/adb/modules/prop-editor`）：

- `data/config.json` — WebUI 持久化的用户配置：默认值、手动规则与预设。
- `data/runtime/` — 编译后的阶段脚本 `post-fs-data.sh`、`service.sh`、`boot-completed.sh`、`post-unlock.sh`，以及运行时设置 `settings.sh`。
- `data/logs/` — `<stage>.log`、`<stage>.log.old` 与原始值快照 `orig_<stage>.tsv`。

安装或升级时，`customize.sh` 会将旧模块位置（`${NVBASE:-/data/adb}/modules/$MODID/data`）下已有的 `data/` 目录迁移到新安装目录，从而保留配置、编译脚本与日志。

## 开机阶段与执行流程

| 阶段 | 入口 | 时机 | 典型用途 |
| --- | --- | --- | --- |
| `post-fs-data` | `module/post-fs-data.sh` | 最早的开机阶段，在系统服务启动之前 | 只读（`ro.`）属性，例如伪造设备型号；同时轮转日志并清理上一轮开机的快照 |
| `service` | `module/service.sh` | 系统服务就绪后的开机过程中 | 大多数属性 |
| `boot-completed` | `module/boot-completed.sh` | 开机完成后（开机动画结束） | 系统容易覆盖的属性 |
| `post-unlock` | `data/runtime/post-unlock.sh`，由 `module/boot-completed.sh` 启动 | 用户 0 首次解锁屏幕后 | 依赖用户数据的属性 |

说明：

- 规则会被编译为 `data/runtime/<stage>.sh`。各模块入口脚本会加载 `module/util.sh`；`post-fs-data.sh`、`service.sh` 与 `boot-completed.sh` 会在对应阶段的运行时脚本存在时执行它，并写入 `data/logs/<stage>.log`。`boot-completed.sh` 还会在后台启动 `post-unlock`，并将其日志写入 `data/logs/post-unlock.log`。
- 在 `post-fs-data` 阶段，`<stage>.log` 会被轮转为 `<stage>.log.old`，上一轮开机的 `orig_*.tsv` 快照会被清空，每轮开机的 `boot-completed` 锁也会重置。该阶段的写入使用 `resetprop -n`（启用 persist 时，`persist.*` 键会附加 `-p`），避免在 `property_service` 启动前阻塞；界面会禁用 `post-fs-data` 的“同步到系统”。
- `boot-completed` 每轮开机只执行一次（由 `data/runtime/.boot_completed_ran` 保证），随后在后台等待首次解锁并运行 `post-unlock`。
- 在 Magisk 上（未设置 `KSU` 且未设置 `APATCH` 时），`service.sh` 会在后台启动 `resetprop -w` 监视器，在 `sys.boot_completed` 变化后调用 `boot-completed.sh`。
- `unlockTimeoutSec`（默认 `180`；有效值为 `0` 或 `10`–`3600`，其中 `0` 表示无限等待）控制解锁等待时长；超时后不会应用 `post-unlock` 的变更。
- `compactAfterBoot`（默认开启）会在 `boot-completed` 之后以及 `post-unlock` 之后各执行一次 `resetprop -c`，清理已删除属性残留。

## 预设与导入/导出

- 预设是一组规则（阶段、键、动作、值、persist、优先级与可选摘要）。已启用的预设会在每次开机时自动应用；解析阶段时会忽略已禁用的预设与已禁用的手动规则。
- 冲突处理：同一阶段内，指向同一属性键的规则只会保留一条生效规则。`priority` 更高者胜出；优先级相同时手动规则优先于预设规则，之后再按来源与规则 ID 进行确定性裁决。被覆盖的规则会在 **已修改** 中展示，且不会写入编译脚本。
- 内置模板：可在 **预设 → 导入 → 内置模板** 中选择 `hide_bootloader_status`，导入后会生成可编辑的预设，名称、描述与规则摘要均按当前语言本地化。
- **预设 → 分享** 支持以下导出格式：
  - 分享码 — `propeditor://v1/` 后接 Base64URL 编码的 UTF-8 JSON。
  - JSON — 格式化后的预设 JSON。
  - `.prop` — 按 `# stage=<stage>` 分组的 `key=value` 行，并带注释元数据（`# id:`、`# name:`、`# description:`、`# enabled:`、`# rule id= priority= persist= action=`、`# summary:`，以及删除规则的 `# @delete <key>`）。
- 导入支持粘贴文本或选择文件，自动识别上述三种格式。若导入预设的 ID 已存在，会分配新 ID，并可选择在导入后立即启用。分享内容可复制，也可保存到 `/sdcard/Download/`。

## 开发与构建

### 环境要求

- Node.js 与 pnpm
- uv 与 Python >= 3.12
- Git

使用 `pnpm --dir webui install` 安装 WebUI 依赖。

### 常用命令

| 目的 | 命令 |
| --- | --- |
| 启动本地开发服务器（无 `window.ksu` 时自动使用 `MemoryDeviceAdapter` 演示数据） | `pnpm --dir webui dev` |
| 类型检查（`vue-tsc --noEmit`） | `pnpm --dir webui typecheck` |
| 单元测试（`vitest run`） | `pnpm --dir webui test` |
| 构建 WebUI 并打包模块 zip | `uv run build` |
| 跳过 WebUI 构建，直接打包现有 `module/webroot/` | `uv run build --skip-webui` |

### 构建流程

`uv run build` 调用 `scripts/build.py`：

- 从 `git describe --tags --always` 获取 `version`，从 `git rev-list --count HEAD` 获取 `versionCode`；Git 输出为空或非法时直接报错。
- 通过 `APP_VERSION` 与 `APP_VERSION_CODE` 将版本注入 Vite 构建，并在内存中生成带版本字段的 `module.prop` 写入 zip；工作区的 `module/module.prop` 只保留静态元数据。
- 校验 `META-INF` 安装文件与 `module/util.sh`，并将 `module/` 下的 `.sh` 文件与 `update-binary` 规范为 LF。
- 生成 `dist/prop-editor-<version>.zip` 并打印其 SHA-256。

直接运行 `pnpm --dir webui dev` 或 `pnpm --dir webui build` 时，同样会从 Git 获取版本信息，并从 `module/module.prop` 读取模块 ID。

### CI 与发布

- `.github/workflows/ci.yml` 在 push 与 pull request 时运行：WebUI `typecheck`、单元测试、模块脚本的 `sh -n` 与 `shellcheck` 检查，以及 `uv run build` 打包 zip 与 `.sha256`。
- `.github/workflows/release.yml` 在推送 `v*` tag 或手动触发时运行，复用 `ci.yml` 创建草稿 GitHub Release。

### 项目结构

- `module/` — 模块脚本、安装器、`module.prop` 与构建生成的 `webroot/`。
- `webui/` — Vue 3 + Vite + TypeScript + Tailwind CSS 4 WebUI。
- `scripts/build.py` — 构建与打包脚本。
- `docs/i18n.md` — 国际化（i18n）开发规范。
- `.github/workflows/` — CI 与发布工作流。

## 许可证

本项目采用 [GPL-3.0-or-later](LICENSE) 许可证。
