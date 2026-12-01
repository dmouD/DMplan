# DMplan 安装包构建与跨平台打包指南

本文档详细说明如何从源码构建 **DMplan** 的 **Windows**（`.exe` 安装向导版、单文件免安装便携版）与 **Ubuntu / Debian Linux**（`.deb` 标准软件包、`.AppImage` 便携包）安装包，以及构建产物的验证、升级发版与常见故障排查方法。

---

## 目录

1. [构建产物一览](#1-构建产物一览)
2. [环境要求与前置准备](#2-环境要求与前置准备)
3. [打包指令速查表](#3-打包指令速查表)
4. [分场景构建方法详解](#4-分场景构建方法详解)
   - [4.1 场景一：在 Windows 上一键生成 `.exe` + Ubuntu `.deb`（推荐日常发版）](#41-场景一在-windows-上一键生成-exe--ubuntu-deb推荐日常发版)
   - [4.2 场景二：Windows 完整流水线构建与桌面冒烟自检](#42-场景二windows-完整流水线构建与桌面冒烟自检)
   - [4.3 场景三：在 Ubuntu Linux 本机原生构建 `.deb` 与 `.AppImage`](#43-场景三在-ubuntu-linux-本机原生构建-deb-与-appimage)
   - [4.4 可选步骤：重新生成多尺寸应用图标](#44-可选步骤重新生成多尺寸应用图标)
5. [安装包测试、安装与卸载方法](#5-安装包测试安装与卸载方法)
6. [版本号升级与 GitHub Release 发版流程](#6-版本号升级与-github-release-发版流程)
7. [核心打包配置文件说明](#7-核心打包配置文件说明)
8. [常见问题排查（Troubleshooting）](#8-常见问题排查troubleshooting)

---

## 1. 构建产物一览

所有打包命令默认将产物输出至项目根目录下的 `dist-release/` 目录（已被 `.gitignore` 忽略，不纳入 Git 源码树）。以 `package.json` 中 `"version": "1.0.2"` 为例，各产物说明如下：

| 产物文件路径（位于 `dist-release/` 下） | 目标系统与架构 | 包类型说明 |
| :--- | :--- | :--- |
| `DMplan-Setup-1.0.2.exe` | Windows 10 / 11 (`x64`) | **NSIS 标准安装向导版**。支持自定义安装目录、自动创建桌面与开始菜单快捷方式、内置标准卸载程序。 |
| `DMplan-Portable-1.0.2.exe` | Windows 10 / 11 (`x64`) | **单文件免安装便携版**。无需安装或管理员权限，拷贝至任意目录或 U 盘双击即可直接运行。 |
| `win-unpacked/DMplan.exe` | Windows 10 / 11 (`x64`) | **未压缩目录版**。供本地快速启动核验及 `--smoke-test` 自动化冒烟测试使用；内部包含跨平台通用的 `resources/app.asar`。 |
| `dmplan_1.0.2_amd64.deb` | Ubuntu 20.04 / 22.04 / 24.04 & Debian (`amd64`) | **Debian 标准安装包**。自动注册系统应用菜单图标、`/usr/bin/dmplan` 命令软链，内置 X11 / Wayland 自适应与 Ubuntu 24.04 沙箱回退策略。 |
| `DMplan-1.0.2.AppImage` | Linux 发行版通用 (`x86_64`) | **Linux 单文件便携包**（仅在 Ubuntu / Linux 本机执行原生构建时产出）。赋予可执行权限后即可直接运行。 |

---

## 2. 环境要求与前置准备

### 2.1 基础工具链

| 工具 | 版本要求 | 用途说明 |
| :--- | :--- | :--- |
| **Node.js** | `>= 20.x`（推荐 `22 LTS` 或 `24.x`） | 前端 TypeScript / Vite 编译与 `electron-builder` 运行环境 |
| **pnpm** | `>= 9.x`（兼容 `pnpm 10 / 11`） | 依赖包管理（仓库根目录 `pnpm-workspace.yaml` 已预置 `allowBuilds` 允许构建 `electron` 与 `esbuild`） |
| **Python** | `>= 3.10`（仅标准库，零第三方依赖） | 运行 `scripts/pack_linux_deb.py` 跨平台封装 `.deb` 包，以及运行 `scripts/generate_icons.py` 生成图标 |
| **PowerShell** | `pwsh`（7+）或 Windows 自带 `powershell`（5.1） | 在 Windows 上运行 `scripts/build-windows.ps1` 自动化构建与冒烟测试脚本 |

如果本机尚未安装 `pnpm`，可通过 Node.js 内置的 `corepack` 直接启用：

```powershell
corepack enable
corepack prepare pnpm@latest --activate
```

### 2.2 镜像源与网络配置

项目根目录下的 [`.npmrc`](../.npmrc) 已默认配置国内高速镜像源，避免拉取 Electron 二进制运行时超时：

```ini
registry=https://registry.npmmirror.com/
electron_mirror=https://npmmirror.com/mirrors/electron/
electron_builder_binaries_mirror=https://npmmirror.com/mirrors/electron-builder-binaries/
```

> **提示**：若在海外服务器或 GitHub Actions 等环境中构建，可在执行命令前通过环境变量 `ELECTRON_MIRROR` 与 `ELECTRON_BUILDER_BINARIES_MIRROR` 覆盖镜像地址，或按需调整本地环境配置。

### 2.3 安装项目依赖

首次克隆仓库后，在项目根目录执行：

```powershell
pnpm install
```

打包前建议先运行一次类型检查与测试套件，确保代码状态健康：

```powershell
pnpm run typecheck
pnpm test
```

---

## 3. 打包指令速查表

| 指令 | 适用宿主系统 | 功能与产出物说明 |
| :--- | :--- | :--- |
| `pnpm run dist:all` | Windows `x64` | **一键全量构建**：先编译前端并打包 Windows `.exe`（Setup + Portable），随后自动调用 Python 封装并校验 Ubuntu `.deb` 包 |
| `pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1` | Windows `x64` | **Windows 完整验证构建**：依次执行 `pnpm test`、`build:web`、Windows `.exe` 打包，并启动隔离环境 `--smoke-test` 冒烟校验 |
| `pnpm run dist:win` | Windows `x64` | 编译前端并生成 `DMplan-Setup-<version>.exe`、`DMplan-Portable-<version>.exe` 与 `win-unpacked/` |
| `pnpm run pack:dir` | Windows / Linux | 仅编译前端并生成未压缩目录版（`dist-release/win-unpacked` 或 `linux-unpacked`），跳过安装器压缩，耗时最短 |
| `pnpm run dist:deb` | Windows / Linux / macOS | 调用 `python scripts/pack_linux_deb.py` 生成并校验 `dmplan_<version>_amd64.deb`（**需先存在 `win-unpacked/resources/app.asar`**） |
| `./scripts/build-ubuntu.sh` | Ubuntu / Debian `x64` | **Linux 原生完整构建**：自动安装依赖、运行测试、编译前端并调用 `electron-builder` 打包 `.AppImage` 与 `.deb` |
| `pnpm run dist:linux` | Ubuntu / Debian `x64` | 在已安装依赖的 Linux 环境中直接编译前端并打包 `.AppImage` 与 `.deb` |
| `python scripts/generate_icons.py` | 任意平台 | 从矢量算法重新渲染生成 `build/icon.ico`、`build/icon.png` 及 `build/icons/{32..512}x{32..512}.png` |

---

## 4. 分场景构建方法详解

### 4.1 场景一：在 Windows 上一键生成 `.exe` + Ubuntu `.deb`（推荐日常发版）

无需安装 WSL、Docker 或 Linux 虚拟机，在 Windows 开发机上即可直接同时产出 Windows 与 Ubuntu 两大平台的正式安装包：

```powershell
# 1. 运行测试确认核心调度算法与 UI 组件全部通过
pnpm test

# 2. 一键构建 Windows (.exe 安装版 + 便携版) 与 Ubuntu (.deb)
pnpm run dist:all
```

#### 跨平台封装 `.deb` 的工作原理与前置顺序

1. **纯跨平台 `app.asar`**：DMplan 的前端界面、离线 KaTeX 公式库与 Electron 主进程均不包含平台绑定的 C++ 原生 `.node` 插件，因此 `electron-builder` 生成的 `dist-release/win-unpacked/resources/app.asar` 在 Windows 与 Linux 上完全一致。
2. **Linux 运行时合成与缓存**：`scripts/pack_linux_deb.py` 会自动下载官方 Linux `x64` Electron 运行时压缩包并缓存到 `.cache/electron/electron-v34.5.8-linux-x64.zip`（后续重复打包直接秒级复用本地缓存，无需重复下载）。
3. **注入桌面集成与沙箱兼容层**：脚本自动将 `app.asar`、`/opt/DMplan/dmplan` 启动器（自动开启 `--ozone-platform-hint=auto` 并在 `chrome-sandbox` 缺少 SUID 权限时优雅回退 `--no-sandbox`）、`/usr/share/applications/dmplan.desktop`、多尺寸 Hicolor 图标以及 `postinst` / `postrm` 脚本写入符合 Debian 规范的 `ar` 归档。
4. **内置归档与 ELF 自检**：生成 `.deb` 后，脚本会立即反向解析归档头、`control.tar.gz`、`data.tar.gz` 及主程序 `\x7fELF` 二进制魔数与可执行权限位，校验通过才会输出 `SUCCESS`。

> **注意调用顺序**：如果你只想单独重打 `.deb` 包（运行 `pnpm run dist:deb`），请确保此前至少执行过一次 `pnpm run dist:win` 或 `pnpm run pack:dir`，且前端源码修改后已重新生成最新的 `dist-release/win-unpacked/resources/app.asar`。直接使用 `pnpm run dist:all` 则会自动按正确顺序串联两步。

---

### 4.2 场景二：Windows 完整流水线构建与桌面冒烟自检

在正式发布前，推荐使用 `scripts/build-windows.ps1` 执行带真实桌面窗口渲染校验的构建流水线：

```powershell
# 若已安装 PowerShell 7 (pwsh)：
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1

# 若使用系统自带的 Windows PowerShell 5.1：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

该脚本会自动完成以下 3 个阶段：

1. **`[1/3]` 单元测试与前端生产构建**：执行 `pnpm test` 与 `pnpm run build:web`（含 `tsc --noEmit` 严格类型检查与 Vite 资源打包）。
2. **`[2/3]` Windows 双格式封装**：执行 `pnpm exec electron-builder --win nsis portable --x64`，产出 `DMplan-Setup-<version>.exe` 与 `DMplan-Portable-<version>.exe`。
3. **`[3/3]` 隔离环境无头桌面冒烟测试**：启动 `.\dist-release\win-unpacked\DMplan.exe --smoke-test --smoke-out=...\dist-release\smoke-artifacts`。
   - `--smoke-test` 会自动将 Electron 的 `userData` 指向临时隔离目录，**绝不读写或污染当前电脑 `%APPDATA%\DMplan` 下的个人学习数据**；
   - 窗口完成首屏渲染后会自动截图并导出诊断报告 `dist-release/smoke-artifacts/desktop-smoke.json` 与 `desktop-smoke.png`，验证打包后的主进程 IPC 与前端资源加载完整无误。

若需在此之后顺带生成 Ubuntu `.deb` 包，接着运行一行 `pnpm run dist:deb` 即可。

---

### 4.3 场景三：在 Ubuntu Linux 本机原生构建 `.deb` 与 `.AppImage`

如果你在 Ubuntu `20.04 / 22.04 / 24.04`（`x86_64`）真机或 Linux CI 容器中进行原生编译打包，可同时获得 `.deb` 与 `.AppImage` 两种格式的产物：

```bash
# 1. 确保脚本具备可执行权限
chmod +x scripts/*.sh

# 2. 一键完成依赖安装、测试、前端构建与 Linux 双格式打包
./scripts/build-ubuntu.sh
```

也可以分步手动执行：

```bash
pnpm install
pnpm test
pnpm run dist:linux
```

构建完成后，可在 `./dist-release/` 目录下查看生成的 `.deb` 与 `.AppImage` 文件：

```bash
ls -lh ./dist-release/*.deb ./dist-release/*.AppImage
```

---

### 4.4 可选步骤：重新生成多尺寸应用图标

当调整了品牌图标设计逻辑（`scripts/generate_icons.py`）后，无需安装 Pillow 或 ImageMagick 等外部库，直接用 Python 标准库即可重新渲染全套高清抗锯齿图标：

```powershell
python scripts/generate_icons.py
```

该命令会同步更新以下打包资源：
- Windows 应用与安装器图标：`build/icon.ico`（内嵌 `256x256`、`64x64`、`32x32` 多分辨率图层）
- 通用高清图标：`build/icon.png`（`512x512`）
- Linux Hicolor 规范图标集：`build/icons/32x32.png`、`64x64.png`、`128x128.png`、`256x256.png`、`512x512.png`

图标更新后，重新执行 `pnpm run dist:all` 即可将新图标打入所有平台安装包。

---

## 5. 安装包测试、安装与卸载方法

### 5.1 Windows 平台

- **安装向导版（`DMplan-Setup-<version>.exe`）**：
  - **安装**：双击运行，可自由选择安装目标文件夹，安装完成后可通过桌面或开始菜单的 `DMplan` 快捷方式启动。
  - **卸载**：打开 Windows「设置 -> 应用 -> 已安装的应用」，搜索 `DMplan` 点击「卸载」；或直接运行安装目录下的 `Uninstall DMplan.exe`。
- **免安装便携版（`DMplan-Portable-<version>.exe`）**：
  - **运行 / 卸载**：双击即用；不需要时直接删除该 `.exe` 文件即可，不写入系统注册表卸载项。
- **用户学习数据路径**：
  - 默认保存在 `%APPDATA%\DMplan\dmplan-store.json`（每日自动快照位于 `%APPDATA%\DMplan\backups\`）。
  - 为防止误删学习记录，卸载程序默认保留 `%APPDATA%\DMplan`；如需彻底清空本地数据，可在卸载后手动删除该文件夹（可直接在文件资源管理器地址栏输入 `%APPDATA%\DMplan` 回车定位）。

### 5.2 Ubuntu Linux 平台

- **安装 `.deb` 软件包**：
  ```bash
  sudo apt install ./dist-release/dmplan_1.0.2_amd64.deb
  ```
  > 使用 `apt install ./xxx.deb`（路径必须带 `./` 或绝对路径）而非裸 `dpkg -i`，以便 `apt` 自动补齐系统缺失的图形运行库依赖（如 `libgtk-3-0`、`libnss3`、`libasound2` / `libasound2t64` 等）。
- **启动应用**：
  在系统应用启动器中点击 **DMplan** 图标，或在终端执行：
  ```bash
  dmplan
  ```
- **运行 `.AppImage` 便携包**：
  ```bash
  chmod +x ./dist-release/DMplan-1.0.2.AppImage
  ./dist-release/DMplan-1.0.2.AppImage
  ```
  *（注：Ubuntu 22.04 / 24.04 运行 AppImage 如提示缺少 FUSE，可执行 `sudo apt install libfuse2` 或 `sudo apt install libfuse2t64`。）*
- **卸载 `.deb` 软件包**：
  ```bash
  sudo apt remove dmplan
  # 如需连同软件包配置记录一并清除：
  sudo apt purge dmplan
  ```
- **用户学习数据路径**：
  默认保存在 `~/.config/DMplan/dmplan-store.json`（彻底清理可执行 `rm -rf ~/.config/DMplan`）。

---

## 6. 版本号升级与 GitHub Release 发版流程

每次准备发布新版本安装包时，建议按以下核对清单操作：

1. **更新版本号**：编辑根目录 [`package.json`](../package.json) 中的 `"version"` 字段（遵循语义化版本，例如从 `"1.0.2"` 升至 `"1.0.3"`）。`electron-builder.yml` 与 `scripts/pack_linux_deb.py` 均会自动读取该版本号命名输出文件。
2. **确认纯净初始状态**：正式版默认在首次启动时初始化纯净空白工作区（由 `src/core/storage.ts` 中的 `createEmptyDatabase()` 保证，内置示例牌组仅在用户主动点击导入时加载）。
3. **执行完整测试与双平台构建**：
   ```powershell
   pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
   pnpm run dist:deb
   ```
4. **核对 `dist-release/` 下的三个核心发行文件**：
   - `DMplan-Setup-<version>.exe`（Windows 安装向导版）
   - `DMplan-Portable-<version>.exe`（Windows 单文件免安装便携版）
   - `dmplan_<version>_amd64.deb`（Ubuntu / Debian `amd64` 安装包）
5. **上传 GitHub Releases**：
   在 GitHub 仓库新建对应版本的 Tag（如 `v1.0.3`），将上述 3 个安装包拖入 Release Assets 附件栏并填写更新说明即可发布。

---

## 7. 核心打包配置文件说明

| 文件路径 | 作用说明 |
| :--- | :--- |
| [`package.json`](../package.json) | 定义项目版本号 `version`、应用入口 `electron/main.cjs` 及所有 `build:*` / `dist:*` 脚本命令 |
| [`electron-builder.yml`](../electron-builder.yml) | 配置 `appId`（`com.dmplan.studyapp`）、打包纳入文件白名单、Windows `nsis`/`portable` 规则及 Linux `AppImage`/`deb` 元数据与依赖声明 |
| [`scripts/build-windows.ps1`](../scripts/build-windows.ps1) | Windows 一站式构建脚本（串联测试、前端构建、NSIS/Portable 封装与 `--smoke-test` 冒烟校验） |
| [`scripts/pack_linux_deb.py`](../scripts/pack_linux_deb.py) | 纯 Python 跨平台 Debian `.deb` 构建与二进制完整性校验器，支持在 Windows 上直接产出合规 Linux 安装包 |
| [`scripts/build-ubuntu.sh`](../scripts/build-ubuntu.sh) | Ubuntu 本机原生打包脚本（产出 `.AppImage` + `.deb`） |
| [`scripts/run-ubuntu.sh`](../scripts/run-ubuntu.sh) | Ubuntu 源码免打包一键启动脚本 |
| [`scripts/install-ubuntu.sh`](../scripts/install-ubuntu.sh) | Ubuntu 源码模式下向 `~/.local/share/applications` 注册桌面图标的辅助脚本 |
| [`scripts/generate_icons.py`](../scripts/generate_icons.py) | 零外部依赖生成 Windows `.ico` 与 Linux 多尺寸 `.png` 图标的脚本 |
| [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) | 声明 `allowBuilds` 白名单，确保 `pnpm` 自动完成 `electron` 与 `esbuild` 二进制安装 |
| [`.gitattributes`](../.gitattributes) | 强制 `*.sh` 与 `*.desktop` 保持 `LF` 换行符、`*.ps1` 保持 `CRLF` 换行符，防止跨系统脚本报错 |

---

## 8. 常见问题排查（Troubleshooting）

### Q1：Windows 打包时报错 `cannot access the file` 或 `output file is locked for writing`
- **原因**：上一次构建生成的 `dist-release/DMplan-Portable-<version>.exe` 或 `dist-release/win-unpacked/DMplan.exe` 当前仍在运行中，Windows 文件系统锁定了同名 `.exe` 的写入句柄。
- **解决**：先关闭正在运行的 DMplan 窗口（并在任务管理器确认无残留 `DMplan.exe` 进程），再重新运行打包命令；或者先将 `package.json` 中的 `"version"` 递增到新版本号再构建。

### Q2：单独执行 `pnpm run dist:deb` 报错 `FileNotFoundError: Missing .../dist-release/win-unpacked/resources/app.asar`
- **原因**：`pack_linux_deb.py` 需要复用已封装好的 `app.asar` 资源包，若尚未执行过 Windows 打包或刚清空了 `dist-release/`，该文件尚不存在。
- **解决**：先运行 `pnpm run pack:dir`（仅生成目录版，速度最快）或 `pnpm run dist:win`，随后再执行 `pnpm run dist:deb`；也可直接执行 `pnpm run dist:all` 一次完成。

### Q3：`pnpm install` 后运行报 `Electron failed to install correctly`
- **原因**：`electron` 安装脚本被跳过或下载中断。
- **解决**：确认仓库根目录保留了 [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) 中的 `allowBuilds` 配置，然后执行：
  ```powershell
  $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
  pnpm rebuild electron esbuild
  ```

### Q4：执行 `pnpm run dist:deb` 下载 Linux Electron 运行时缓慢或网络受限
- **原因**：首次运行 `pack_linux_deb.py` 时需从镜像拉取约 100 MB 的 `electron-v34.5.8-linux-x64.zip`。
- **解决**：可手动通过浏览器或下载工具获取 `https://registry.npmmirror.com/-/binary/electron/v34.5.8/electron-v34.5.8-linux-x64.zip`，将其放置到项目下的 `.cache/electron/electron-v34.5.8-linux-x64.zip`。脚本检测到本地缓存文件大于 50 MB 时会自动跳过网络下载直接离线封装。

### Q5：将源码直接拷贝到 Ubuntu 后运行 `.sh` 提示 `$'\r': command not found`
- **原因**：若未通过 Git 克隆而是手动编辑/传输导致 Shell 脚本混入了 Windows 的 `CRLF` 换行符。
- **解决**：在 Ubuntu 终端执行以下命令将脚本统一转回 `LF` 换行符：
  ```bash
  sed -i 's/\r$//' scripts/*.sh packaging/linux/*.desktop
  chmod +x scripts/*.sh
  ```
