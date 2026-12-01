# DMplan 项目文档索引

本目录存放 **DMplan** 的工程构建、跨平台打包与发版维护文档。

## 文档列表

- **[安装包构建与跨平台打包指南 (`build-and-packaging.md`)](./build-and-packaging.md)**
  涵盖环境依赖准备、Windows（`.exe` 安装版 / 便携版）构建与无头冒烟验证、在 Windows 上跨平台直接封装 Ubuntu（`.deb`）的方法、在 Ubuntu 本机原生构建（`.deb` / `.AppImage`）、应用图标重生成、版本升级发版清单及常见报错排查。

---

## 最常用构建指令速查

在项目根目录下执行：

```powershell
# 1. 安装依赖（首次拉取代码后执行）
pnpm install

# 2. 在 Windows 上一键同时生成 Windows (.exe 安装版 + 便携版) 与 Ubuntu (.deb) 安装包
pnpm run dist:all

# 3. 执行包含单元测试、前端编译、Windows 打包与真实窗口冒烟自检的完整流水线
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

在 Ubuntu Linux 本机原生打包时执行：

```bash
chmod +x scripts/*.sh
./scripts/build-ubuntu.sh
```

所有构建完成的安装包统一输出在项目根目录下的 `dist-release/` 文件夹中。详细参数、前置条件与排障方法请参阅 **[`build-and-packaging.md`](./build-and-packaging.md)**。
