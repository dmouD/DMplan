# DMplan 项目文档索引

本目录存放 **DMplan** 基于 **MyGo (`0.10.0`)** 与纯 Go 工具链（Go `1.27.4`，`CGO_ENABLED=0`）的工程构建、跨平台打包与发版维护文档。

## 文档列表

- **[安装包构建与跨平台打包指南 (`build-and-packaging.md`)](./build-and-packaging.md)**
  涵盖环境依赖准备（Go `1.27.4`、MyGo `0.10.0`、pnpm 镜像）、Windows（`build/windows-amd64/DMplan.exe`）构建与 `--smoke-test` 隔离冒烟验证、在 Windows 上跨平台构建并校验 Ubuntu `amd64` 产物（纯 Go ELF64、`dmplan_1.0.2_amd64.deb`、`dmplan-1.0.2-linux-amd64.tar.gz`）、Ubuntu 本机原生构建、应用图标重生成、本地数据存储路径说明与常见问题排查。
- **[项目主 README (`../README.md`)](../README.md)**
  涵盖产品特性、抗遗忘双调度引擎介绍、快捷键一览与工程目录结构。

---

## 最常用构建指令速查

在项目根目录下执行：

```powershell
# 1. 安装前端与 MyGo CLI 依赖（首次拉取代码后执行）
pnpm install

# 2. 仅构建 Windows 桌面可执行文件（输出至 build/windows-amd64/DMplan.exe）
pnpm run build:win

# 3. 跨平台构建并后处理/校验 Linux amd64 二进制、.deb 与 .tar.gz（输出至 build/linux-amd64/）
pnpm run build:linux

# 4. 执行包含 Vitest、Go 单测、Windows 构建与 --smoke-test 隔离自检的完整流水线
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

在 Ubuntu Linux 本机原生打包时执行：

```bash
chmod +x scripts/*.sh
./scripts/build-ubuntu.sh
```

所有构建产物统一输出在项目根目录下的 `build/` 目录中（已被 `.gitignore` 忽略）。详细环境配置与排障方法请参阅 **[`build-and-packaging.md`](./build-and-packaging.md)**。
