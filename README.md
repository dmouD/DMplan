# DMplan — 跨平台抗遗忘学习与长文精读复习软件（Windows & Ubuntu）

**DMplan** 是一款离线优先（Offline-First）、基于 **MyGo (`0.10.0`)** 纯 Go 宿主与系统原生 WebView（Windows **WebView2** / Ubuntu **WebKitGTK**）构建的现代化学习规划、闪卡记忆与长文渐进精读工作台（纯 Go `CGO_ENABLED=0`，单可执行文件体积约 11–12 MB）：

- **清爽现代双主题视觉设计**：采用薄荷青绿主色调与高留白卡片排版，支持**清爽白昼模式**与**夜间护眼深色模式**一键切换，配备人体工学四档直觉反馈底栏（`认识 / 模糊 / 忘记 / 熟知`）、答案解析分隔线、一键标熟与 `Ctrl+Z` 评分撤回。
- **点击「开始学习」后双版式自适应（闪卡模式 + 宽屏学术精读版式）**：
  - 针对词汇、简答、选择题与图片遮罩卡，采用居中高专注度闪卡视图；
  - 针对长篇定理推导、代码讲义与 `README.md` 章节，进入学习后自动切换为**宽屏学术精读版式 + 右侧浮动目录大纲（TOC）+ 自检通关核对表 + 正文划词一键提炼挖空卡**。
- **双引擎科学抗遗忘调度内核（SSP-MMC + DHP 动态规划 / FSRS v5 自由切换）**：
  - **DHP 记忆动力学模型**（Difficulty - Halflife - P(recall)）：基于半衰期指数遗忘方程 $p(\Delta t, h) = 2^{-\Delta t / h}$ 与 18 级难度分层，动态追踪每张卡片的**记忆半衰期 $h$** 与 **0%–100% 记忆持久度（Memory Persistence）**。
  - **SSP-MMC 贝尔曼最优控制调度**（Stochastic-Shortest-Path Minimize-Memorization-Cost）：通过贝尔曼值迭代求解状态 $(d, h)$ 到长效记忆终点（$h_{\text{target}} = 360\text{ 天}$）的**最小总记忆时间成本**，个性化锁定每张卡片的**最佳遗忘临界点 $r^*(d, h)$**，并结合历史复习日志自动校准**个人记忆体质系数 $\eta$** 与**智能削峰负载均衡**。
  - **「首评定长期、重现固当日」短时巩固闭环**：当天首次遇到卡片时，点击「认识」直接进入跨天最优周期；点击「模糊」或「忘记」自动排入当日队列后部进行 1～2 轮短时回炉巩固，且当日重现点击「认识」仅确认短时闭环，绝不虚增长期跨天间隔。
- **五大核心卡片题型与全离线公式渲染**：内置本地打包 KaTeX 字体与渲染管线，无需联网即可渲染行内/独立 LaTeX 数学公式、代码块、GitHub 风格提示框（`[!NOTE]` / `[!TIP]` / `[!IMPORTANT]`），支持**问答题、填空挖空题、多选辨析题、图片拖拽框选遮罩题、长文精读题**。
- **渐进精读与多格式导入导出**：支持直接导入任意 `README.md` / Markdown 笔记自动拆分为精读章节与概念挖空卡，支持 CSV / TSV 批量导入导出以及 `.dmplan.json` 全量跨平台备份迁移。

---

## 一、 快速运行与打包指南

详细环境配置、镜像加速、交叉编译与排障说明请查阅 **[文档索引 (`docs/README.md`)](./docs/README.md)** 与 **[构建与打包指南 (`docs/build-and-packaging.md`)](./docs/build-and-packaging.md)**。

### 1. 环境准备（Go `1.27.4` + Node.js / pnpm）

- Go 工具链：`1.27.4`（`CGO_ENABLED=0`，`GOPROXY=https://mirrors.aliyun.com/goproxy/,direct`），将 `$HOME/.local/go/bin` 与 `$HOME/go/bin` 加入 `PATH`。
- 前端与 MyGo CLI：Node.js `>= 20`，`pnpm`（`https://registry.npmmirror.com/`），`mygo-cli` `0.10.0` / `mygo-runtime` `0.10.0`。

### 2. Windows 平台（纯 Go + WebView2）

```powershell
pnpm install
pnpm run dev:desktop   # 启动 MyGo 开发桌面窗口（前端热更新 + Go IPC）
pnpm run dist:all      # 一键构建双平台安装包并按平台归档至 dist-release/windows 与 dist-release/linux
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1  # 全量测试 + 构建 + --smoke-test 校验
```

- **发版归档目录（`dist-release/`）**：
  - Windows：`dist-release/windows/dmplan-setup-1.0.2-amd64.exe`（安装向导版）与 `dist-release/windows/dmplan-portable-1.0.2-amd64.exe`（单文件便携版）。
  - Ubuntu / Linux：`dist-release/linux/dmplan_1.0.2_amd64.deb` 与 `dist-release/linux/dmplan-1.0.2-linux-amd64.tar.gz`。
- **MyGo 编译输出目录**：`build/windows-amd64/DMplan.exe`、`build/linux-amd64/`。
- **Windows 本地数据目录**：`%APPDATA%\DMplan\dmplan-store.json`（自动维护 `.bak` 滚动备份、`.tmp` 原子写入与每日 UTC 快照至 `backups/dmplan-YYYY-MM-DD.json`）。

### 3. Ubuntu Linux 平台（纯 Go + WebKitGTK，兼容 X11 / Wayland）

- **安装已生成的 `.deb` 软件包**（支持在 Windows 或 Linux 上执行 `pnpm run build:linux` 生成）：
  ```bash
  sudo apt install ./build/linux-amd64/dmplan_1.0.2_amd64.deb
  # 安装后可直接在系统应用启动器点击 DMplan 图标，或在终端执行：
  dmplan
  ```
- **从源码直接启动或原生构建**：
  ```bash
  chmod +x scripts/*.sh
  ./scripts/build-ubuntu.sh   # 安装依赖、运行测试并生成 build/linux-amd64/ 产物
  ./scripts/run-ubuntu.sh     # 启动构建产物（缺失时自动触发构建）
  ./scripts/install-ubuntu.sh # 注册用户级桌面启动器图标
  ```
- **Ubuntu 本地数据目录**：`~/.config/DMplan/dmplan-store.json`（遵循 `$XDG_CONFIG_HOME/DMplan`，同样自动维护 `.bak` 与每日 `backups/dmplan-YYYY-MM-DD.json`）。

---

## 二、 常用快捷键一览

| 快捷键 | 作用域 | 功能说明 |
| :--- | :--- | :--- |
| `Space` / `Enter` | 沉浸学习复习中 | 揭晓当前卡片答案、解析与遮罩 |
| `1` / `2` / `3` / `4` | 揭晓答案后 | 默认 SSP-MMC 模式下依次对应左起 **认识 (1) / 模糊 (2) / 忘记 (3) / 熟知 (4)** |
| `Ctrl + Z` | 沉浸学习复习中 | 撤回上一张卡片的评分并回退状态 |
| `Esc` | 沉浸学习复习中 | 保存本次专注时长并退出学习屏 |
| `Ctrl + N` | 主工作台 | 快速打开五题型富文本制卡器 |
| `Ctrl + I` | 主工作台 | 快速打开 `README.md` / Markdown / TSV 批量导入器 |

---

## 三、 工程目录结构

```text
├── main.go                       # MyGo 桌面宿主入口（单实例锁、外链拦截、--smoke-test 隔离自检）
├── go.mod                        # Go 1.27.4 模块配置（github.com/egoist/mygo v0.10.0）
├── mygo.config.ts                # MyGo 0.10.0 构建配置（输出至 build/，嵌入 dist/）
├── internal/
│   ├── store/store.go            # 纯 Go 本地原子化存储（dmplan-store.json / .bak / .tmp / backups/）
│   └── app/service.go            # mygo.Bind 强类型 IPC 服务（DMplanAPI 与原生文件对话框）
├── src/
│   ├── mygo.ts                   # `mygo generate` 自动生成的类型安全前端 IPC 绑定
│   ├── core/
│   │   ├── sspMmc.ts             # SSP-MMC 随机最短路径贝尔曼规划与 DHP 半衰期核心引擎
│   │   ├── fsrs.ts               # FSRS v5 间隔重复调度引擎与假期顺延算法
│   │   ├── markdown.ts           # 代码/公式保护 + KaTeX + 交互挖空 + GitHub Callout + TOC 管线
│   │   ├── importer.ts           # README/Markdown 自动章节拆解、概念提炼与 CSV/TSV 导入导出
│   │   ├── analytics.ts          # 多级牌组树统计、智能交错队列、24周热力图与遗忘曲线计算
│   │   ├── storage.ts            # MyGo 桌面 IPC 与浏览器 localStorage 双模存储适配器
│   │   └── seedData.ts           # 纯净空白工作区初始化与可选演示示例知识库
│   ├── components/               # 今日看板、牌组管理、沉浸学习/宽屏精读双模界面、制卡器、统计与番茄钟
│   └── styles/app.css            # 明暗双主题视觉设计系统与学术阅读排版样式
├── packaging/linux/
│   └── dmplan.desktop            # Linux 桌面启动器模板（LF 换行）
├── scripts/                      # Windows (.ps1) 与 Linux (.py / .sh) 构建、校验与启动脚本
├── docs/                         # 工程文档目录（docs/README.md、docs/build-and-packaging.md）
└── tests/                        # 核心算法、Markdown 公式解析、UI 与 E2E 测试套件
```
