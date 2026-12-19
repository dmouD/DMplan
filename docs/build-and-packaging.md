# DMplan 安装包构建与跨平台打包指南

本文档详细说明如何基于 **MyGo (`0.10.0`)** 纯 Go 桌面框架与 OS 原生 WebView 模式，从源码构建 **DMplan** 的 **Windows**（`DMplan.exe`）与 **Ubuntu / Debian Linux**（静态 ELF64 `dmplan`、`.deb` 标准软件包、`.tar.gz` 便携压缩包）交付产物，以及构建产物的结构校验、数据目录兼容性与常见故障排查方法。

---

## 目录

1. [架构概览与构建产物一览](#1-架构概览与构建产物一览)
2. [环境要求与前置准备](#2-环境要求与前置准备)
3. [打包指令速查表](#3-打包指令速查表)
4. [分场景构建方法详解](#4-分场景构建方法详解)
   - [4.1 场景一：前端编译与 `mygo generate` / `mygo dev` 开发调试](#41-场景一前端编译与-mygo-generate--mygo-dev-开发调试)
   - [4.2 场景二：Windows 完整流水线构建与 `--smoke-test` 冒烟自检](#42-场景二windows-完整流水线构建与---smoke-test-冒烟自检)
   - [4.3 场景三：跨平台构建并后处理校验 Ubuntu `amd64` 产物](#43-场景三跨平台构建并后处理校验-ubuntu-amd64-产物)
   - [4.4 场景四：在 Ubuntu Linux 本机原生构建与运行](#44-场景四在-ubuntu-linux-本机原生构建与运行)
   - [4.5 可选步骤：重新生成多尺寸应用图标](#45-可选步骤重新生成多尺寸应用图标)
5. [安装、运行与本地数据目录说明](#5-安装运行与本地数据目录说明)
6. [版本号升级与发版流程](#6-版本号升级与发版流程)
7. [核心配置文件与脚本说明](#7-核心配置文件与脚本说明)
8. [常见问题排查（Troubleshooting）](#8-常见问题排查troubleshooting)

---

## 1. 架构概览与构建产物一览

### 1.1 MyGo WebView 模式架构

- **纯 Go 宿主（`main.go`、`internal/store/store.go`、`internal/app/service.go`）**：使用 Go `1.27.4` 与 `github.com/egoist/mygo v0.10.0`（`CGO_ENABLED=0`），通过 OS 原生 WebView 渲染前端界面。
  - **Windows**：调用系统 **Microsoft Edge WebView2** 运行时。
  - **Ubuntu / Debian Linux**：通过 `purego` 零 CGO 动态加载 **GTK 3**（`libgtk-3-0`）与 **WebKitGTK**（`libwebkit2gtk-4.1-0` / `libwebkit2gtk-4.0-37`）。
- **前端资产嵌入与类型安全 IPC**：`mygo build` 自动先执行 `pnpm run build:web` 生成 `dist/`，再将其直接嵌入 Go 二进制并通过 `mygo://localhost/`（Windows 下为 `http://mygo.localhost/`）提供离线服务；后端 `DMplanAPI` 通过 `mygo.Bind(...)` 与 `mygo generate` 生成的 `src/mygo.ts` 与前端通信。完整的 Go 宿主、自动更新器、前端核心引擎与 UI 模块职责参阅 [`architecture.md`](./architecture.md)。

### 1.2 构建产物目录（`build/`）

所有打包命令均将产物输出至项目根目录下的 `build/` 目录（除追踪的应用图标 `build/icon.ico`、`build/icon.png` 及 `build/icons/*.png` 外，编译产物均已被 `.gitignore` 忽略）。以 `1.1.7` 版本为例：

| 产物文件路径（位于 `build/` 下） | 目标系统与架构 | 说明 |
| :--- | :--- | :--- |
| `build/windows-amd64/DMplan.exe` | Windows 10 / 11 (`x64`) | **Windows 单文件桌面程序**（PE32+ GUI，纯 Go 零 CGO，内嵌 `dist/` 与图标资源，1.1.6 复测版约 18.35 MiB） |
| `build/linux-amd64/dmplan` | Linux (`amd64`) | **纯 Go（`CGO_ENABLED=0`）ELF64 可执行文件**（仅通过 `purego` 动态引用标准 glibc `dlopen` 符号，无需编译期 GTK/WebKit 链接，1.1.6 复测版约 17.81 MiB） |
| `build/linux-amd64/dmplan_1.1.7_amd64.deb` | Ubuntu 20.04 / 22.04 / 24.04 & Debian (`amd64`) | **Debian 标准安装包**（声明 `libgtk-3-0` 与 WebKitGTK 依赖，含 `0755` 权限二进制、`.desktop`、`md5sums` 与 Hicolor 图标） |
| `build/linux-amd64/dmplan-1.1.7-linux-amd64.tar.gz` | Linux (`amd64`) | **Linux 便携压缩包**（包含 `0755` 权限 `dmplan` 二进制与 `.desktop` 启动器文件） |
| `build/smoke-artifacts/smoke-report.json` | Windows 冒烟校验报告 | 执行 `--smoke-test` 后生成的隔离自检报告 |

> **防止覆盖旧包。** [stage-release.mjs](../scripts/stage-release.mjs) 会清空并重建整个 `dist-release/`。`pnpm run dist:all` 和 `pnpm run dist:stage` 都会触发清理。需要保留的包请先备份到该目录以外，或在独立源码副本构建。只做[人工审查](./code-review.md)时无需运行这两条命令。

1.1.7 试用包在独立源码副本构建，另存到 `dist-release/1.1.7-tomorrow/`，包含两个平台的文件和 `SHA256SUMS`。运行便携版仍会使用当前系统用户的学习数据目录，试用前可在「数据与设置」导出备份。

本地 1.1.6 在独立副本构建。修复公式批注错位的归档位于 `dist-release/1.1.6-ic/`，含 `windows/`、`linux/` 和 `SHA256SUMS`。此前的 `1.1.6/`、`1.1.6-reviewed/`、`1.1.6-modular/`、`1.1.6-stats/`、`1.1.6-progress/` 和 `1.1.6-today/` 留作对照。各目录使用相同的版本号和文件名，请用对应目录里的校验和核对。版本子目录由构建者另存，下次清理也会受影响。

脚本默认输出的文件如下。Windows 安装版需要能找到 NSIS 的 `makensis`，否则脚本会跳过安装版。

- `dist-release/windows/dmplan-setup-1.1.7-amd64.exe`（Windows NSIS 安装向导版）
- `dist-release/windows/dmplan-portable-1.1.7-amd64.exe`（Windows 单文件免安装便携版）
- `dist-release/linux/dmplan_1.1.7_amd64.deb`（Ubuntu / Debian 标准安装包）
- `dist-release/linux/dmplan-1.1.7-linux-amd64.tar.gz`（Linux 免 root 便携压缩包）

---

## 2. 环境要求与前置准备

### 2.1 基础工具链

| 工具 | 版本要求 | 用途说明 |
| :--- | :--- | :--- |
| **Go** | `1.27.4` | 编译纯 Go 桌面宿主与交叉编译 Linux `amd64` 静态二进制（推荐安装于用户目录 `$HOME/.local/go/bin`，`GOPATH=$HOME/go`） |
| **MyGo** | `0.10.0` | Go 模块 `github.com/egoist/mygo v0.10.0` 搭配 npm 包 `mygo-cli` `0.10.0` 与 `mygo-runtime` `0.10.0` |
| **Node.js** | `>= 20.x`（推荐 `22 LTS` 或 `24.x`） | 前端 TypeScript / Vite 编译与 `mygo-cli` 运行环境 |
| **pnpm** | `>= 9.x`（兼容 `10.x / 11.x`） | 前端依赖包管理（`pnpm-workspace.yaml` 已预置 `esbuild` 构建白名单） |
| **Python** | `>= 3.10`（仅标准库） | 运行 `scripts/pack_linux_deb.py` 对 Linux 归档进行 `0755` 权限修复与结构校验，以及运行 `scripts/generate_icons.py` |
| **PowerShell** | `pwsh`（7+）或 Windows PowerShell（5.1） | 在 Windows 上运行 `scripts/build-windows.ps1` 完整构建与冒烟测试脚本 |

### 2.2 环境变量与国内镜像配置

1. **npm 镜像配置**：项目根目录 [`.npmrc`](../.npmrc) 已配置国内镜像源：
   ```ini
   registry=https://registry.npmmirror.com/
   ```
2. **Go 工具链与代理环境变量**：每次构建或测试前建议确保以下环境（`scripts/build-windows.ps1` 与 `scripts/build-ubuntu.sh` 均会自动配置）：
   - **Windows PowerShell**：
     ```powershell
     $env:Path = "$env:USERPROFILE\.local\go\bin;$env:USERPROFILE\go\bin;$env:Path"
     $env:CGO_ENABLED = "0"
     $env:GOPROXY = "https://mirrors.aliyun.com/goproxy/,direct"
     ```
   - **Linux Bash**：
     ```bash
     export PATH="$HOME/.local/go/bin:$HOME/go/bin:$PATH"
     export CGO_ENABLED=0
     export GOPROXY="https://mirrors.aliyun.com/goproxy/,direct"
     ```

### 2.3 安装依赖与日常测试

```powershell
pnpm install
pnpm run typecheck
pnpm test
$env:CGO_ENABLED = '0'
go test -count=1 ./...
```

---

## 3. 打包指令速查表

| 指令 | 适用宿主系统 | 功能与产出物说明 |
| :--- | :--- | :--- |
| `pnpm run dev:desktop` | Windows / Linux | 启动 `mygo dev` 热更新桌面调试窗口 |
| `pnpm run generate` | Windows / Linux | 运行 `mygo generate`，根据 `DMplanAPI` 重新生成 `src/mygo.ts` |
| `pnpm run build:web` | 任意平台 | 执行 `tsc --noEmit && vite build`，产出 `dist/` 前端静态资源 |
| `pnpm run dist:all` | Windows / Linux | 一键执行 Windows（检测到 NSIS 时包含安装包）与 Linux 构建校验，并按平台自动归档至 `dist-release/windows/` 与 `dist-release/linux/` |
| `pnpm run dist:stage` | 任意平台 | 将 `build/` 下已构建完成的产物按平台整理归档至 `dist-release/windows/` 与 `dist-release/linux/` |
| `pnpm run build:win` | Windows `x64` | 运行 `mygo build -platform windows/amd64 -skip-installer`，生成 `build/windows-amd64/DMplan.exe` |
| `pnpm run build:linux` | Windows / Linux | 运行 `mygo build -platform linux/amd64` 并自动调用 `scripts/pack_linux_deb.py` 修复 `0755` 权限与校验 `.deb`/`.tar.gz` |
| `pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1` | Windows `x64` | 一站式执行 Vitest、`go test`、`build:win` 与 `--smoke-test` 隔离校验 |
| `python scripts/pack_linux_deb.py` | Windows / Linux | 对已生成的 `build/linux-amd64/` 产物执行权限修复与 ELF64 / `.deb` / `.tar.gz` 完整性校验（支持 `--build` 先触发构建） |
| `./scripts/build-ubuntu.sh` | Ubuntu / Debian `x64` | Linux 本机完整流水线：安装依赖、运行前后端测试并生成 `build/linux-amd64/` 全部产物 |
| `python scripts/generate_icons.py` | 任意平台 | 零外部依赖重新渲染 `build/icon.ico`、`build/icon.png` 及 `build/icons/*.png` |

---

## 4. 分场景构建方法详解

### 4.1 场景一：前端编译与 `mygo generate` / `mygo dev` 开发调试

当修改了 `internal/app/service.go` 中暴露给前端的 `DMplanAPI` 方法签名时，执行以下命令同步更新前端强类型绑定 `src/mygo.ts`：

```powershell
pnpm run generate
pnpm run typecheck
```

仅需单独验证前端资源编译时执行：

```powershell
pnpm run build:web
```

需要桌面窗口实时预览时启动：

```powershell
pnpm run dev:desktop
```

---

### 4.2 场景二：Windows 完整流水线构建与 `--smoke-test` 冒烟自检

推荐使用 `scripts/build-windows.ps1` 执行全流程验证构建：

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

脚本按顺序执行以下 4 个阶段：
1. **`[1/4]` Vitest 单测**：运行 `pnpm test -- --run`。
2. **`[2/4]` Go 后端与本地存储单测**：设置 `CGO_ENABLED=0` 与阿里云 `GOPROXY`，运行 `go test -count=1 ./...`。
3. **`[3/4]` 构建 Windows 桌面可执行文件**：运行 `pnpm run build:win`（内部调用 `mygo build -platform windows/amd64 -skip-installer`，自动完成 `build:web` 并嵌入 `dist/`），产出 `build/windows-amd64/DMplan.exe`。
4. **`[4/4]` 隔离环境 `--smoke-test` 冒烟校验**：
   ```powershell
   .\build\windows-amd64\DMplan.exe --smoke-test --smoke-out=build\smoke-artifacts
   ```
   - 自检会重置输出目录下的 `smoke-userdata/`。自定义 `--smoke-out` 时请使用专用测试目录。
   - `--smoke-test` 与 `--smoke-out` 会将存储目录隔离到 `build/smoke-artifacts/smoke-userdata`，**不会读写用户真实的 `%APPDATA%\DMplan` 数据**；
   - 自动验证 `GetPlatformInfo`（`isElectron: false`）、首次空库加载、保存/读取往返、`dmplan-store.json` 落盘与每日 UTC 快照写入，并输出 `build/smoke-artifacts/smoke-report.json`（校验 `ok: true`）。

---

### 4.3 场景三：跨平台构建并后处理校验 Ubuntu `amd64` 产物

在 Windows 或 Linux 上均可直接执行交叉编译与封装校验：

```powershell
pnpm run build:linux
```

或直接调用支持自动构建的 Python 校验器：

```powershell
python scripts/pack_linux_deb.py --build
```

#### 为什么需要 `scripts/pack_linux_deb.py` 后处理

1. **修复 Windows 交叉编译的 POSIX 可执行位**：在 Windows NTFS 上运行 `mygo build -platform linux/amd64` 时，Go 的 `os.Stat` 无法提供 POSIX `0111` 可执行权限位，导致生成的 `dmplan_1.1.7_amd64.deb`（`./opt/dmplan/dmplan`）与 `dmplan-1.1.7-linux-amd64.tar.gz`（`dmplan`）缺少 `0755` 权限。
2. **原子重打包与全项校验**：`scripts/pack_linux_deb.py` 使用标准库 `tarfile.GNU_FORMAT` 原地修正可执行位（保持文件字节不变，使 `control.tar.gz` 中的 `md5sums` 保持完全有效），随后对所有产物执行严格校验：
   - 验证 `build/linux-amd64/dmplan` 为 `2–40 MB` 的纯 Go（`CGO_ENABLED=0`）x86_64 ELF64 可执行文件（`DT_NEEDED` 仅包含标准 glibc `libdl.so.2` / `libpthread.so.0` / `libc.so.6`）；
   - 验证 `.deb` 的 `ar` 成员顺序（`debian-binary`、`control.tar.gz`、`data.tar.gz`）、`control` 元数据（`Package: dmplan`、`Architecture: amd64`、`Depends` 包含 `libgtk-3-0` 与 `libwebkit2gtk-4.1-0`）、`md5sums` 全量哈希一致、`./opt/dmplan/dmplan` 权限 `0755`、`/usr/bin/dmplan` 软链接、`dmplan.desktop` 配置及 `256x256` / `512x512` PNG 图标；
   - 验证 `.tar.gz` 中的 `dmplan` 二进制权限为 `0755` 且包含 `.desktop` 文件。

---

### 4.4 场景四：在 Ubuntu Linux 本机原生构建与运行

在 Ubuntu `20.04 / 22.04 / 24.04`（`x86_64`）环境下：

```bash
chmod +x scripts/*.sh
./scripts/build-ubuntu.sh
```

也可以直接运行源码或注册桌面启动器：

```bash
./scripts/run-ubuntu.sh      # 若缺少 build/linux-amd64/dmplan 则自动构建后启动
./scripts/install-ubuntu.sh  # 复制图标并基于 packaging/linux/dmplan.desktop 注册启动器
```

---

### 4.5 可选步骤：重新生成多尺寸应用图标

无需任何第三方图像处理库，直接运行标准库脚本即可重绘图标资产：

```powershell
python scripts/generate_icons.py
```

输出文件包括 `build/icon.ico`、`build/icon.png`（`512x512`）及 `build/icons/{32,64,128,256,512}x{32,64,128,256,512}.png`。

---

## 5. 安装、运行与本地数据目录说明

### 5.1 Windows 平台

- **运行方式**：直接运行或分发 `build/windows-amd64/DMplan.exe`（需系统已具备 Microsoft Edge WebView2 运行时，Windows 11 默认内置，Windows 10 大多数更新已自带）。
- **本地数据目录**：`%APPDATA%\DMplan\dmplan-store.json`
  - 每次保存先写入 `dmplan-store.json.tmp` 并校验 JSON 合法性，将旧库备份至 `dmplan-store.json.bak`，再原子重命名覆盖（遇 Windows 文件锁自动回退复制并清理 `.tmp`）；
  - 每日首次保存自动在 `%APPDATA%\DMplan\backups\dmplan-YYYY-MM-DD.json` 生成 UTC 日快照；
  - 首次启动若无有效数据库则返回空，由前端初始化纯净空白工作区。

### 5.2 Ubuntu / Debian Linux 平台

- **安装 `.deb` 软件包**：
  ```bash
  sudo apt install ./build/linux-amd64/dmplan_1.1.7_amd64.deb
  ```
  > 建议使用 `apt install ./xxx.deb` 自动安装 `libgtk-3-0` 与 `libwebkit2gtk-4.1-0` 运行时依赖；安装后可在应用菜单点击 **DMplan** 或终端执行 `dmplan` 启动。
- **卸载 `.deb` 软件包**：
  ```bash
  sudo apt remove dmplan
  ```
- **本地数据目录**：`~/.config/DMplan/dmplan-store.json`（若设置 `$XDG_CONFIG_HOME` 则位于 `$XDG_CONFIG_HOME/DMplan/dmplan-store.json`），同样维护 `.bak`、`.tmp` 与 `backups/dmplan-YYYY-MM-DD.json`。

---

## 6. 版本号升级与发版流程

1. 先阅读[人工代码审查指南](./code-review.md)，核对影响范围、未跟踪的新测试和需要补测的边界。同步更新 [`package.json`](../package.json)、[`mygo.config.ts`](../mygo.config.ts)、[`main.go`](../main.go)（`appVersion`）、[`internal/app/service.go`](../internal/app/service.go)（`defaultAppVersion`）、[`src/core/storage.ts`](../src/core/storage.ts)（`DEFAULT_APP_VERSION` 与浏览器回退信息）及 [`CHANGELOG.md`](../CHANGELOG.md) 中的版本常量与更新说明。同时检查 [stage-release.mjs](../scripts/stage-release.mjs)、[pack_linux_deb.py](../scripts/pack_linux_deb.py) 的备用版本号，以及 [Go 服务测试](../internal/app/service_test.go) 和 [前端版本测试](../tests/core.test.ts) 的预期版本。
2. **重新生成绑定（如有 IPC 变更）并执行全量测试**：
   ```powershell
   pnpm run generate
   pnpm run typecheck
   pnpm test
   $env:CGO_ENABLED = '0'
   go test -count=1 ./...
   ```
3. 若需安装版和签名更新归档，先按第 1.2 节保留旧包，确认 NSIS 和项目签名环境可用，再执行 `pnpm run dist:all`。若只需 Windows 可执行文件自检和 Linux 构建，执行下面两条命令。
   ```powershell
   pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
   pnpm run build:linux
   ```
4. **核对交付文件**：
   - `build/windows-amd64/DMplan.exe`
   - `build/linux-amd64/dmplan`
   - `build/linux-amd64/dmplan_<version>_amd64.deb`
   - `build/linux-amd64/dmplan-<version>-linux-amd64.tar.gz`
5. 整理归档后逐个确认所需文件存在，核对版本、两个平台的更新清单、签名验证输出和 `SHA256SUMS`。脚本可跳过缺失的文件。交叉编译时 Linux 使用重新签名的完整归档，结构和权限检查不能代替 Linux 桌面试用。

---

## 7. 核心配置文件与脚本说明

| 文件路径 | 作用说明 |
| :--- | :--- |
| [`package.json`](../package.json) | 定义版本号 `version` 与 `dev`、`dev:desktop`、`generate`、`build:web`、`build:win`、`build:linux`、`dist:stage`、`dist:all`、`test`、`typecheck` 等脚本 |
| [`mygo.config.ts`](../mygo.config.ts) | MyGo `0.10.0` 构建、打包与自动更新配置（输出目录 `build/`、前端目录 `dist/`、绑定 `src/mygo.ts`、Ed25519 `updates.publicKey` 与 GitHub 仓库） |
| [`tsconfig.json`](../tsconfig.json) | TypeScript 严格模式配置（`strict: true`、`jsx: "react-jsx"`、路径别名 `@/* -> ./src/*`） |
| [`vite.config.ts`](../vite.config.ts) | Vite 6 打包配置（`base: './'`、React 与 Tailwind v4 插件、开发端口 `5178`）及 Vitest `jsdom` 测试配置 |
| [`components.json`](../components.json) | shadcn/ui（`new-york` 风格、`lucide` 图标库、`src/styles/globals.css`）配置 |
| [`go.mod`](../go.mod) | Go `1.27.4` 模块依赖声明（`github.com/egoist/mygo v0.10.0`） |
| [`main.go`](../main.go) | 纯 Go 桌面宿主入口（fallback FS、单实例锁、外链拦截、`--smoke-test` 与 `--smoke-out` 参数解析） |
| [`cmd/resign-update/main.go`](../cmd/resign-update/main.go) | 独立 CLI 工具：使用 Ed25519 密钥对 `update-<target>.json` 进行重签与 `-verify` 验签，支持交叉编译后 `-drop-deltas` |
| [`internal/store/store.go`](../internal/store/store.go) | 跨平台本地存储实现（`dmplan-store.json`、`.bak` 回退、`.tmp` 原子写入、每日 UTC `backups/`） |
| [`internal/app/service.go`](../internal/app/service.go) | 绑定至前端的 `DMplanAPI` IPC 接口（13 个导出方法）、原生打开/保存文件对话框与 GitHub Release API 回退 |
| [`internal/app/updater.go`](../internal/app/updater.go) | 应用内自动更新控制器（`mirrorUpdateSource` 国内镜像回退与自定义加速、60s 看门狗、Ed25519 验签、`UpdateStateEvent` 推送） |
| [`scripts/build-windows.ps1`](../scripts/build-windows.ps1) | Windows 自动化测试、构建与 `--smoke-test` 校验脚本（CRLF） |
| [`scripts/pack_linux_deb.py`](../scripts/pack_linux_deb.py) | Linux `amd64` 归档权限修复（`0755`）、ELF64 / `.deb` / `.tar.gz` 完整性校验及更新清单重签脚本 |
| [`scripts/stage-release.mjs`](../scripts/stage-release.mjs) | 按平台整理 `dist-release/{windows,linux}` 交付目录并调用 `cmd/resign-update -verify` 校验签名（支持 `--build`） |
| [`scripts/build-ubuntu.sh`](../scripts/build-ubuntu.sh) | Ubuntu 本机测试与 MyGo Linux 打包脚本（LF） |
| [`scripts/run-ubuntu.sh`](../scripts/run-ubuntu.sh) | Ubuntu 快速启动脚本（LF） |
| [`scripts/install-ubuntu.sh`](../scripts/install-ubuntu.sh) | Ubuntu 用户桌面启动器安装脚本（LF） |
| [`scripts/generate_icons.py`](../scripts/generate_icons.py) | 零外部依赖生成 Windows `.ico` 与 Linux `.png` 多尺寸图标脚本 |
| [`packaging/linux/dmplan.desktop`](../packaging/linux/dmplan.desktop) | Linux 桌面入口文件模板（LF） |
| [`.npmrc`](../.npmrc) | 配置 `https://registry.npmmirror.com/` 国内 npm 镜像源 |
| [`.gitattributes`](../.gitattributes) | 强制 `*.sh` / `*.desktop` 保持 `LF`、`*.ps1` 保持 `CRLF` |

---

## 8. 常见问题排查（Troubleshooting）

### Q1：运行 `mygo` 或 `pnpm run build:win` / `pnpm run build:linux` 提示找不到 `go` 命令
- **原因**：Go `1.27.4` 安装在用户目录 `$HOME/.local/go/bin` 下，当前终端会话的 `PATH` 尚未包含该目录。
- **解决**：使用 `scripts/build-windows.ps1` / `scripts/build-ubuntu.sh` 启动，或在当前终端手动将 `$HOME/.local/go/bin` 与 `$HOME/go/bin` 前置加入 `PATH`，并设置 `CGO_ENABLED=0` 与 `GOPROXY=https://mirrors.aliyun.com/goproxy/,direct`。

### Q2：Windows 重新执行 `pnpm run build:win` 时提示 `build/windows-amd64/DMplan.exe` 被占用
- **原因**：之前启动的 `DMplan.exe` 仍在后台运行，文件句柄被 Windows 锁定。
- **解决**：关闭所有正在运行的 DMplan 窗口并确认无残留 `DMplan.exe` 进程后重新构建。

### Q3：Windows 上 `pnpm run build:linux` 报 `Python 3 not found` 或触发 Microsoft Store 跳转
- **原因**：Windows 默认的 `python3` 别名可能指向 Microsoft Store 占位符，而真实 Python 解释器为 `python` 或 `py`。
- **解决**：确认已安装 Python 3 并可通过 `python --version` 调用；`package.json` 的 `build:linux` 脚本在 Windows 上会优先解析 `python` 与 `py`，避开 `python3` 占位符。

### Q4：Ubuntu 安装或启动后无法打开窗口，提示缺少 WebKitGTK 动态库
- **原因**：系统中尚未安装 GTK 3 或 WebKitGTK 运行库。
- **解决**：
  - 使用 `sudo apt install ./build/linux-amd64/dmplan_1.1.7_amd64.deb` 安装，或手动安装依赖：
    ```bash
    sudo apt update
    sudo apt install -y libgtk-3-0 libwebkit2gtk-4.1-0
    ```
  - 若为较旧的 Ubuntu 20.04 系统，可安装 `libwebkit2gtk-4.0-37` 作为替代运行时。

### Q5：在 Ubuntu 终端运行 `scripts/*.sh` 提示 `$'\r': command not found`
- **原因**：手动跨平台复制文件时意外引入了 Windows `CRLF` 换行符。
- **解决**：执行以下命令恢复 `LF` 换行符并赋予执行权限：
  ```bash
  sed -i 's/\r$//' scripts/*.sh packaging/linux/*.desktop
  chmod +x scripts/*.sh
  ```
