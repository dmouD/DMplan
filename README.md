# DMplan — 跨平台抗遗忘学习与长文精读复习软件（Windows & Ubuntu）

**[下载 DMplan 1.2.1](https://github.com/dmouD/DMplan/releases/tag/v1.2.1)** · [更新日志](./CHANGELOG.md)。本次修复假期回炉、计划进度、Markdown 表格与公式、阅读书签、备份恢复和云同步问题。

通过[长期计划与习惯打卡](./docs/plans.md)安排区间目标、每日任务和每周重复任务，按打卡、数量、子任务或已有的牌组、番茄钟、阅读记录跟踪进度。默认离线，沿用原有学习上限。

**DMplan** 是一款离线优先（Offline-First）、基于 **MyGo (`0.10.0`)** 纯 Go 宿主与系统原生 WebView（Windows **WebView2** / Ubuntu **WebKitGTK**）构建的现代化学习规划、闪卡记忆与长文渐进精读工作台（纯 Go `CGO_ENABLED=0`）。

- **清爽现代双主题视觉设计**：基于 **shadcn/ui (`new-york`) + Tailwind CSS v4** 构建薄荷青绿主色调与高留白卡片排版，支持**清爽白昼模式**与**夜间护眼深色模式**丝滑过渡切换，配备人体工学四档直觉反馈底栏（`认识 / 模糊 / 忘记 / 熟知`）、答案解析分隔线、一键标熟与 `Ctrl+Z` 评分撤回。
- **点击「开始学习」后双版式自适应（闪卡模式 + 宽屏学术精读版式）**：
  - 针对词汇、简答、选择题与图片遮罩卡，采用居中高专注度闪卡视图；
  - 针对长篇定理推导、代码讲义与 `README.md` 章节，进入学习后自动切换为**宽屏学术精读版式 + 右侧浮动目录大纲（TOC）+ 自检通关核对表 + 正文划词一键提炼挖空卡**。
- **双引擎科学抗遗忘调度内核（SSP-MMC + DHP 动态规划 / FSRS v5 自由切换）**：
  - **DHP 记忆动力学模型**（Difficulty - Halflife - P(recall)）：基于半衰期指数遗忘方程 $p(\Delta t, h) = 2^{-\Delta t / h}$ 与 18 级难度分层，动态追踪每张卡片的**记忆半衰期 $h$** 与 **0%–100% 记忆持久度（Memory Persistence）**。
  - **SSP-MMC 贝尔曼最优控制调度**（Stochastic-Shortest-Path Minimize-Memorization-Cost）：通过贝尔曼值迭代求解状态 $(d, h)$ 到长效记忆终点（$h_{\text{target}} = 360\text{ 天}$）的**最小总记忆时间成本**，个性化锁定每张卡片的**最佳遗忘临界点 $r^*(d, h)$**，并结合历史复习日志自动校准**个人记忆体质系数 $\eta$** 与**智能削峰负载均衡**。
  - **明日预计。** 「今日学习」在四项今日数据下方显示下一个学习日的日期、复习和新学张数。按今天完成剩余计划估算，超出今日复习额度的卡会排入明天，新卡先扣掉今日计划。两项各自受牌组每日上限约束，随实际评分更新。
  - **退出后继续回炉。** 默认算法下，首次点「忘记」需再答对两次，点「模糊」需再答对一次。同一学习日重新开始时，已经答过的卡计入间隔。回炉时点「认识」保留原来的跨天安排。FSRS 有分钟级学习步，重进时要看原定到期时间。主动加练的回炉只保留在本轮。撤回评分时保留新写的笔记、批注、星标和标熟状态。详见[回炉规则和复测结果](./docs/reviews/1.1.6.md)。
- **今日学习与累计进度**。今日目标圆环下方显示全部牌组的累计已复习数、剩余张数和剩余比例。「我的牌组队列」显示各组进度，点「子牌组进度」可逐级展开。每张卡首次评分或标熟计一次，暂停卡保留进度。
- **五种学习模式**。今日学完后，智能规划与仅复习到期卡会显示完成页。长文精读和星标强训保留原有选卡范围，优先安排今日任务。第五项「加练」可练习所有可用卡。计划外练习和加练的评分只记录练习与累计进度，不调整正式复习时间。
- **五大核心卡片题型与全离线公式渲染**：内置本地打包 KaTeX 字体与渲染管线，无需联网即可渲染行内/独立 LaTeX 数学公式、代码块、GitHub 风格提示框（`[!NOTE]` / `[!TIP]` / `[!IMPORTANT]`），支持**问答题、填空挖空题、多选辨析题、图片拖拽框选遮罩题、长文精读题**。
- **交互式 3D 藏书阁、多格式电子书与四色划线吸顶笔记**：支持离线导入 `.md` / `.mdx` / `.pdf`（最高 **500 MB** 流式分片秒开、内置离线 CJK 字库、支持单页 / 双页并排对开 + 奇偶错位 / 连续纵向滚动多页阅读与毛玻璃居中集中阅读模式）/ `.epub` 电子书，提供与经典效率书架两级目录 1:1 双向同步的**三级交互式 3D 藏书阁**（文件夹分类、滚轮/鼠标拖拽滑书、拟真翻页与右键封面配色编辑）；精读工作台与长文学习屏同步支持**四色荧光划线批注**、右侧可拖拽宽幅**吸顶 Markdown 笔记栏**（`Alt+N` 双栏对开）与结构化 `.md` 读书笔记一键导出，纯阅读藏书与复习牌组配额完全解耦。
- **AI Agent 快速制卡与多格式导入导出**：内置 **[`dmplan-card-maker`](./docs/skills/dmplan-card-maker/SKILL.md)** 制卡技能与「Agent 快速整理」面板，支持一键拉起 4 款网页 AI 与 8 款主流本地 Coding Agent 自动携带制卡提示词，离线复制/导出 `SKILL.md`；同时支持 `README.md` / Markdown 章节拆解、CSV / TSV 批量导入导出以及 `.dmplan.json` 全量跨平台备份迁移。
- **专注防分心与可视化引导体验**：内置**跨页常驻番茄专注钟**（切换工作台或进入闪卡复习均持续计时，支持**强制专注锁**防切页分心）、**学习坚持打卡日历**、**6 步交互式图形新手教程**以及 **60fps 动态星空关于页**。
- **应用内 Ed25519 签名自动更新**：接入 MyGo 原生 `Updater` 支持 `bsdiff` 二进制增量补丁、Ed25519 公钥强验签、后台静默下载与一键重启生效，内置国内加速镜像自动回退与自定义加速前缀配置，更新公告支持完整 Markdown 渲染。

---

## 可选的自建云同步

桌面端默认仅在本机保存学习数据，无需登录。要在两台电脑上继续学习，可在自己的服务器上运行独立的 `dmplan-sync`，然后从「数据与设置 → 云同步 → 连接自建服务器」逐台配对。启用后仍可离线使用。第一次传输需确认方向，出现冲突时由用户选择整库版本。历史版本可恢复到本机。

| 要做的事 | 从这里开始 |
| --- | --- |
| 在 Windows 本机试用，或在 Linux 上用 Docker Compose / systemd 部署 | [管理员部署、HTTPS、设备撤销和备份指南](./docs/sync/deployment.md) |
| 连接第一台和第二台电脑，处理冲突和恢复旧版本 | [客户端接入与使用指南](./docs/sync/client.md) |
| 开发兼容服务或客户端 | [同步协议说明](./docs/sync/api.md) · [OpenAPI 描述](./docs/sync/openapi.yaml) |

一套服务对应一个私人学习库。所有配对设备都可读写全库，请仅与自己的设备配对。服务器管理员可读取上传的内容。当前没有官方托管、公开注册或自动合并两份离线修改的功能。浏览器预览仍只使用本机存储。

## 一、 文档导航与快速运行指南

开发、审查和打包说明见 `docs/` 目录。

- **[人工代码审查指南](./docs/code-review.md)** 和 **[1.1.6 审查记录](./docs/reviews/1.1.6.md)**
- **[项目文档索引 (`docs/README.md`)](./docs/README.md)**
- **[仓库架构与模块职责指南 (`docs/architecture.md`)](./docs/architecture.md)**
- **[安装包构建与跨平台打包指南 (`docs/build-and-packaging.md`)](./docs/build-and-packaging.md)**
- **[AI Agent 快速制卡技能 (`docs/skills/dmplan-card-maker/SKILL.md`)](./docs/skills/dmplan-card-maker/SKILL.md)**

### 1. 环境准备（Go `1.27.4` + Node.js / pnpm）

- Go 工具链：`1.27.4`（`CGO_ENABLED=0`，`GOPROXY=https://mirrors.aliyun.com/goproxy/,direct`），将 `$HOME/.local/go/bin` 与 `$HOME/go/bin` 加入 `PATH`。
- 前端与 MyGo CLI：Node.js `>= 20`，`pnpm`（`https://registry.npmmirror.com/`），`mygo-cli` `0.10.0` / `mygo-runtime` `0.10.0`。

### 2. Windows 平台（纯 Go + WebView2）

> `dist:all` 和 `dist:stage` 会清空并重建 `dist-release/`，包括其中的版本子目录。保留旧包时请先备份到该目录之外。只做代码审查可以直接运行[测试和浏览器预览](./docs/code-review.md)。

```powershell
pnpm install
pnpm run dev:desktop   # 启动 MyGo 开发桌面窗口（前端热更新 + Go IPC）
pnpm run dist:all      # 一键构建双平台安装包与签名自动更新产物至 dist-release/
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1  # 全量测试 + 构建 + --smoke-test 校验
```

- **发版归档目录（`dist-release/`）**：
  - Windows（`dist-release/windows/`）：`dmplan-setup-1.2.1-amd64.exe`（NSIS 安装向导版）、`dmplan-portable-1.2.1-amd64.exe`（单文件便携版）、`dmplan-1.2.1-windows-amd64.tar.gz` 与 `update-windows-amd64.json`（Ed25519 签名自动更新归档、清单及可选 `.delta` 增量包）。
  - Ubuntu / Linux（`dist-release/linux/`）：`dmplan_1.2.1_amd64.deb`、`dmplan-1.2.1-linux-amd64.tar.gz`、`update-linux-amd64.json` 与 `install.sh`。
- **MyGo 编译输出目录**：`build/windows-amd64/DMplan.exe`、`build/linux-amd64/`。
- **Windows 本地数据目录**：`%APPDATA%\DMplan\dmplan-store.json`（自动维护 `.bak` 滚动备份、`.tmp` 原子写入与每日 UTC 快照至 `backups/dmplan-YYYY-MM-DD.json`）。

### 3. Ubuntu Linux 平台（纯 Go + WebKitGTK，兼容 X11 / Wayland）

- **安装已生成的 `.deb` 软件包**（支持在 Windows 或 Linux 上执行 `pnpm run build:linux` 生成）：
  ```bash
  sudo apt install ./build/linux-amd64/dmplan_1.2.1_amd64.deb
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
| `Z` / `Backspace` / `Ctrl + Z` | 学习窗口，焦点在输入框外 | 撤回上一笔评分，可连续撤回 |
| `Esc` | 沉浸学习复习 / 关于页 | 保存专注时长退出学习屏，或关闭全屏星空关于页返回上一视图 |
| `Ctrl + N` | 主工作台 | 快速打开五题型富文本制卡器（番茄钟强制专注锁开启时自动屏蔽） |
| `Ctrl + I` | 主工作台 | 快速打开 `README.md` / Markdown / TSV 批量导入器（强制专注锁开启时自动屏蔽） |

---

## 三、 工程目录结构

完整模块边界与数据流说明请参阅 **[`docs/architecture.md`](./docs/architecture.md)**。

```text
├── .agents/skills.json           # AI Agent 技能发现配置（指向 docs/skills）
├── CHANGELOG.md                  # 版本发布说明（供 MyGo 自动更新清单提取）
├── main.go                       # MyGo 桌面宿主入口（单实例锁、外链拦截、--smoke-test 隔离自检）
├── go.mod                        # Go 1.27.4 模块配置（github.com/egoist/mygo v0.10.0）
├── mygo.config.ts                # MyGo 0.10.0 构建与 Ed25519 自动更新公钥配置
├── cmd/
│   ├── dmplan-sync/              # 可独立部署的私人同步服务器及设备管理 CLI
│   └── resign-update/main.go     # 跨平台权限修复后的归档 Ed25519 重签名与验签 CLI 工具
├── deploy/                       # 自建同步的 Docker Compose、systemd 和 Caddy 示例
├── internal/
│   ├── syncclient/               # 设备授权、同步决策、附件续传及分阶段恢复
│   ├── syncproto/                # v1 协议、学习库投影和媒体清单校验
│   ├── syncserver/               # 服务端设备认证、版本和附件存储
│   ├── store/store.go            # 纯 Go 本地原子化存储（dmplan-store.json / .bak / .tmp / backups/）
│   └── app/
│       ├── service.go            # mygo.Bind 强类型 IPC 服务（DMplanAPI 13 个方法与协议深链白名单）
│       └── updater.go            # 自动更新状态机、国内镜像回退、自定义加速前缀与进度事件广播
├── src/
│   ├── App.tsx                   # 根工作台：全局状态、防抖持久化、10 大视图路由与自动更新编排
│   ├── mygo.ts                   # `mygo generate` 自动生成的强类型前端 IPC 与事件绑定
│   ├── types/models.ts           # 全局领域数据模型、调度参数与桌面桥接接口定义
│   ├── core/
│   │   ├── sspMmc.ts             # SSP-MMC 随机最短路径贝尔曼规划与 DHP 半衰期核心引擎
│   │   ├── fsrs.ts               # FSRS v5 间隔重复调度引擎与假期顺延算法
│   │   ├── markdown.ts           # 代码/公式保护 + KaTeX + 交互挖空 + GitHub Callout + TOC 管线
│   │   ├── importer.ts           # README/Markdown 自动章节拆解、概念提炼与 CSV/TSV 导入导出
│   │   ├── analytics.ts          # 多级牌组树统计、智能交错队列、24 周热力图与遗忘曲线计算
│   │   ├── storage.ts            # MyGo 桌面 IPC 与浏览器 localStorage 双模存储及更新适配器
│   │   ├── seedData.ts           # 纯净空白工作区初始化与可选演示示例知识库
│   │   └── usePomodoro.ts        # 根级跨页常驻番茄专注钟与强制专注锁状态机 Hook
│   ├── components/               # 16 个业务视图与共享组件（今日看板、牌组、学习屏、精读、制卡/Agent整理、打卡日历、教程、星空关于、设置等）与 ui/ 原语
│   └── styles/                   # globals.css (Tailwind v4 / shadcn 主题变量) 与 app.css (阅读排版及动效)
├── packaging/linux/
│   └── dmplan.desktop            # Linux 桌面启动器模板（LF 换行）
├── scripts/                      # Windows (.ps1) / Linux (.py / .sh) / Node (.mjs) 构建、重签名与归档脚本
├── docs/                         # 架构、人工审查 (code-review.md)、打包指南与制卡 Skill
└── tests/                        # 调度、Markdown、性能等价性、UI 集成与 E2E 校验套件
```
