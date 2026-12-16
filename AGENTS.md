# AGENTS.md — Prop Editor 开发规范

本文件是仓库级开发规范，面向后续人类与 AI 开发者。开始改动前先读本文件；**凡是涉及界面文案、错误消息、Snackbar 反馈、内置模板或语言切换的改动，动手前必须先阅读 [docs/i18n.md](docs/i18n.md)**。

## 项目概览

Prop Editor 是面向 KernelSU / APatch / Magisk WebUI 的 Android 系统属性可视化管理模块。WebUI 编辑手动规则与预设，编译为 4 个开机阶段的 Shell 脚本；设备端模块脚本在对应阶段调用 `resetprop` 应用修改，并把日志与原始值快照写入模块数据目录。

### 目录与文件职责

| 路径 | 职责 |
| --- | --- |
| `module/` | Magisk 模块本体：`module.prop`、开机入口脚本 `post-fs-data.sh` / `service.sh` / `boot-completed.sh`、共享函数 `util.sh`、安装脚本 `customize.sh`、`META-INF/` 安装器，以及构建生成的 `webroot/`。 |
| `webui/` | Vue 3 + Vite + TypeScript + Tailwind CSS 4 前端。`src/core/` 领域层、`src/adapters/` 设备适配层、`src/components/` 视图与弹窗、`src/i18n/` 国际化、`src/composables/` 组合式函数、`src/utils/` 运行时工具。 |
| `scripts/` | Python 构建与打包脚本（`scripts/build.py`），由 `uv run build` 调用。 |
| `docs/` | 专项开发规范；当前为 `docs/i18n.md`。 |
| `.github/workflows/ci.yml` | push / pull_request 的 CI 检查：WebUI `typecheck` 与单元测试、模块脚本 `sh -n` 与 `shellcheck`，以及 `uv run build` 打包 zip 与 `.sha256`。 |
| `.github/workflows/release.yml` | 推送 `v*` tag 或手动触发，复用 `ci.yml` 自动创建 GitHub Release。 |
| `README.md` | 英文主文档：功能、兼容性、安装与数据目录、开机阶段、预设与导入/导出、开发构建、许可证；与中文版逐节镜像，不放徽章。 |
| `README_zh-CN.md` | `README.md` 的简体中文译本，结构、术语与命令保持一致；4 个阶段名、文件路径与命令保留英文原文。 |
| `LICENSE` | GPL-3.0-or-later 许可证全文。 |
| `dist/` | 打包产物 `dist/{id}-{version}.zip`，Git 忽略。 |
| `module/webroot/` | Vite 构建产物，由构建过程重新生成，Git 忽略，不手动修改。 |

设备端数据目录（模块目录下，运行时由适配器与 Shell 脚本读写）：

- `data/config.json`：WebUI 持久化的用户配置（默认值、手动规则、预设）。
- `data/runtime/`：编译产物，含 4 个阶段脚本 `post-fs-data.sh`、`service.sh`、`boot-completed.sh`、`post-unlock.sh` 与 `settings.sh`。
- `data/logs/`：各阶段日志 `<stage>.log` 与上一轮 `<stage>.log.old`，以及原始属性快照 `orig_<stage>.tsv`。

## 架构边界与核心约束

### Deep Modules 分层

- `webui/src/core/` 与 `webui/src/adapters/` 是纯领域/适配层：不导入 Vue 响应式、不访问 DOM、不硬编码界面文案；界面文案与格式化统一通过 `webui/src/i18n/` 完成。
- `DevicePort`（`webui/src/core/device.ts`）是设备 I/O 的唯一接口；`KsuDeviceAdapter`（`webui/src/adapters/ksu.ts`）封装 `kernelsu` 的 `exec` / `io` / `moduleInfo`，`MemoryDeviceAdapter`（`webui/src/adapters/memory.ts`）提供本地演示数据。`createDeviceAdapter()`（`webui/src/utils/env.ts`）按是否存在 `window.ksu` 在两者间切换。
- 配置变更统一走 `PropWorkspace`（`webui/src/core/workspace.ts`）：串行写入 `data/config.json`、4 个阶段脚本与 `data/runtime/settings.sh`，并派生 `resolvedStages` / `compiledScripts` / `stageItems`。组件不直接操作 `DevicePort` 或文件。

### 统一用户反馈（M3 Snackbar）

- 所有用户反馈统一由 `App.vue` 通过 `useToast()`（`webui/src/composables/useToast.ts`）渲染为应用内 M3 Snackbar（`.m3-snackbar`）；子组件通过 `toast` 事件交给 `App.vue` 的 `notify()`，由 `pushToast()` 展示。
- `DevicePort`、`webui/src/adapters/`、`webui/src/core/` 只返回结构化结果（如 `LiveApplyResult.skippedReason`、`StageLogFile.error`、`WorkspaceState.error`），不触发界面提示。KSU 原生 `toast` 已移除，不要在任何层重新引入；需要提示时回到 Snackbar。

### 结构化错误

- 校验、预设编解码、日志读取与工作区状态错误使用 `I18nMessage` / `LocalizedError`（`webui/src/i18n/types.ts`、`webui/src/i18n/core.ts`）：
  - `validatePropKey()`、`validateUnlockTimeoutSec()` 返回 `I18nMessage | null`；
  - `PresetCodec.decodePreset()` 失败返回 `{ ok: false, error: I18nMessage }`；
  - 需要抛出的领域错误使用 `LocalizedError`；`WorkspaceState.error` 为 `I18nMessage | string | null`（由 `webui/src/core/workspace.ts` 的 `toWorkspaceError()` 归一化），`StageLogFile.error` 为 `I18nMessage | string`；两者都可能携带设备桥返回的原始错误文本。
- UI 层用 `useI18n()` 的 `formatMessage()` / `formatError()` 渲染错误（如 `App.vue` 顶部错误横幅按 `formatMessage(state.error)` 响应式渲染）；按结构化字段（`skippedReason`、`LiveMatchStatus` 等）分支，不对报错文本做中文正则或子串匹配。
- 设备桥、`exec`、`ksu.io` 等底层错误保留原始 `Error` 文本透传，不翻译、不猜测。

### 精简优先，拒绝过度设计

- 模块脚本依赖运行环境已提供的前提：安装脚本 `customize.sh` 使用管理器提供的 `$MODID` / `$MODPATH` / `$NVBASE`，运行脚本通过 `MODDIR="${0%/*}"` 定位目录；这些路径由环境与脚本自身保证，不要叠加多层兜底。
- 版本信息必须来自 Git：`scripts/build.py` 的 `run_git()` 与 `webui/vite.config.ts` 的 `readGitOutput()` 在命令失败、输出为空或格式非法时直接报错退出，不伪造版本号。

### UI 规范（M3 Expressive）

- 视觉与交互遵循 M3 Expressive（M3E），复用 `webui/src/style.css` 的 `.m3-*` 组件类与 `webui/src/composables/useTheme.ts` 的动态配色。
- 开关统一使用 `role="switch"` + `.m3-switch`（含 `.m3-switch-thumb`）；弹窗统一复用 `.m3-sheet` 与 `useSheetDrag`（`webui/src/composables/useSheetDrag.ts`）。
- 4 个启动阶段名固定为英文 `post-fs-data`、`service`、`boot-completed`、`post-unlock`（`STAGE_META_MAP` 的 `label` / `shortLabel`，见 `webui/src/utils/stages.ts`）；命令预览（`formatPreviewCommand`）与设备端 Shell 日志（`module/util.sh` 的 `log_line` 及 `module/*.sh` 输出）保持英文，不随界面语言变化。

## 构建与 Git 版本机制

- `module/module.prop` 只维护静态元数据：`id`、`name`、`author`、`description`；不提交 `version` / `versionCode`。
- `uv run build`（`scripts/build.py`）流程：
  - `version` 来自 `git describe --tags --always`（不带 `--dirty`）；
  - `versionCode` 来自 `git rev-list --count HEAD`；
  - 通过环境变量 `APP_VERSION` / `APP_VERSION_CODE` 透传给 Vite 构建 WebUI；
  - 打包时用 `render_module_prop()` 在内存中生成带版本字段的 `module.prop` 写入 zip，工作区的 `module/module.prop` 保持不变；
  - 产物为 `dist/{id}-{version}.zip`，并打印 SHA-256；打包前校验 `META-INF` 安装文件与 `module/util.sh`，并将 `module/` 下 `.sh` 与 `update-binary` 规范为 LF；
  - `--skip-webui` 跳过 WebUI 构建，直接用现有 `module/webroot/` 打包。
- 独立运行 `pnpm --dir webui dev` / `pnpm --dir webui build` 时，`webui/vite.config.ts` 直接调用同样的 Git 命令注入 `__APP_VERSION__`、`__APP_VERSION_CODE__`，并从 `module/module.prop` 读取 `id` 注入 `__MODULE_ID__`；`webui/vitest.config.ts` 同样注入这三个常量。类型声明在 `webui/src/env.d.ts`。
- CI 与发布工作流（`.github/workflows/ci.yml`、`.github/workflows/release.yml`）直接调用同一 `uv run build`，不维护第二套版本逻辑。

## 常用开发与验收命令

| 目的 | 命令 |
| --- | --- |
| 启动本地开发服务器（无 `window.ksu` 时自动使用 `MemoryDeviceAdapter` 演示数据） | `pnpm --dir webui dev` |
| 类型检查（`vue-tsc --noEmit`） | `pnpm --dir webui typecheck` |
| 单元测试（`vitest run`） | `pnpm --dir webui test` |
| 完整构建 WebUI 并打包模块 zip | `uv run build` |
| 跳过 WebUI 构建，直接打包现有 `module/webroot/` | `uv run build --skip-webui` |

提交前至少运行 `pnpm --dir webui typecheck` 与 `pnpm --dir webui test`；涉及构建脚本、模块脚本或 `module.prop` 的改动再运行 `uv run build` 验证产物。

## 文档规范

- `README.md` 与 `README_zh-CN.md` 结构逐节镜像、顶部语言切换条互链、不放徽章；功能、命令、路径与默认值以源码为准，行为变更时同步更新两份文档。
- 新增或调整构建、CI 与发布流程时，同步更新本文件的目录与文件职责及「构建与 Git 版本机制」说明。

## 专项规范

- [docs/i18n.md](docs/i18n.md)：国际化（i18n）开发规范。新增或修改界面文案、错误消息、Snackbar 提示、内置模板、语言偏好或语言列表时，先按该文档执行；其中包含 key 命名、占位符、英文数量文案、固定英文项、错误格式化、语言弹窗规范、新增语言 Checklist 与自动化守卫。
