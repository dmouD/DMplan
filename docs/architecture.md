# DMplan 仓库架构与模块职责指南

本文档面向 **DMplan (`v1.2.1`)** 开发者与维护者，基于当前仓库源码梳理整体系统架构、双模运行拓扑、目录布局、Go 桌面宿主与后端模块、React/TypeScript 前端核心引擎与 UI 组件边界、样式与安全策略，以及测试与打包基础设施的职责分工。

> 相关文档：
> - 构建、交叉编译、签名与安装说明：[`build-and-packaging.md`](./build-and-packaging.md)
> - AI Agent 结构化制卡技能规范：[`skills/dmplan-card-maker/SKILL.md`](./skills/dmplan-card-maker/SKILL.md)
> - 文档目录索引：[`README.md`](./README.md)

---

## 目录

1. [系统总体架构与技术栈](#1-系统总体架构与技术栈)
2. [仓库目录结构与核心配置](#2-仓库目录结构与核心配置)
3. [Go 桌面宿主与后端模块](#3-go-桌面宿主与后端模块)
4. [前后端 IPC 桥接与数据模型](#4-前后端-ipc-桥接与数据模型)
5. [前端核心领域引擎（`src/core/`）](#5-前端核心领域引擎srccore)
6. [前端应用壳、UI 模块与样式系统](#6-前端应用壳ui-模块与样式系统)
7. [脚本、打包与多层测试体系](#7-脚本打包与多层测试体系)

---

## 1. 系统总体架构与技术栈

**DMplan** 是一款离线优先（offline-first）的间隔重复记忆、长文渐进精读与学习规划桌面/Web 应用，采用 **纯 Go 桌面宿主 + OS 原生 WebView + React/TypeScript 单页前端** 的分层架构，核心调度算法可独立于桌面宿主运行与测试。

### 1.1 核心技术栈

| 层次 | 技术选型 | 版本 / 关键参数 | 作用 |
| :--- | :--- | :--- | :--- |
| **桌面宿主与运行时** | **Go** + **MyGo** | Go `1.27.4` (`CGO_ENABLED=0`) + `github.com/egoist/mygo v0.10.0` | 单实例控制、原生窗口、文件/目录与系统外链桥接、内嵌静态资源服务、Ed25519 自动更新 |
| **原生 WebView** | WebView2 / WebKitGTK | Windows: Edge WebView2；Linux: GTK 3 + WebKitGTK（`purego` 零 CGO 动态加载） | 渲染前端界面，无需内置重型浏览器运行时 |
| **前端框架与语言** | **React** + **TypeScript** | React `^19.0.0` + TypeScript `^5.7.3` (`strict: true`，由 `pnpm-lock.yaml` 锁定) | 组件化工作台、中央状态管理与强类型领域模型 |
| **构建与样式** | **Vite** + **Tailwind CSS** + **shadcn/ui** | Vite `^6.2.0` + `@tailwindcss/vite` `^4.3.5` + `new-york` 风格 + `lucide-react` | 资源打包、`?raw` 技能文本嵌入、CSS 变量主题与动效 |
| **内容与公式渲染** | **marked** + **KaTeX** + **DOMPurify** | `marked` `^15.0.7` + `katex` `^0.16.21` + `dompurify` `^3.2.4` | 离线 Markdown/GFM、LaTeX 公式、交互式挖空与 XSS 净化 |
| **自动化测试** | **Go Test** + **Vitest** + **Node E2E** | `go test` + Vitest `^3.0.7` (`jsdom`，由 `pnpm-lock.yaml` 锁定) + Node ESM 校验套件 | 后端并发/原子写单测、前端引擎与 UI 集成测试、交付物与文档规范 E2E 校验 |

### 1.2 双模运行拓扑（MyGo 桌面 vs 浏览器回退）

前端通过 [`src/core/storage.ts`](../src/core/storage.ts) 屏蔽底层环境差异，支持两种对称运行模式：

1. **MyGo 桌面模式（生产与 `mygo dev`）**：
   - `main.go` 将 `*app.DMplanAPI` 通过 `mygo.Bind(api)` 暴露给 WebView；`mygo generate` 生成 [`src/mygo.ts`](../src/mygo.ts)。
   - 生产构建由 `mygo build` 内嵌 `dist/`，通过 `mygo://localhost/`（Windows 下 `http://mygo.localhost/`）提供离线资源；开发期设置 `MYGO_DEV_URL`（默认 `http://127.0.0.1:5178`）连接 Vite 热更新服务。
   - 数据持久化至 OS 配置目录中的 `dmplan-store.json`（含 `.bak` 与每日 UTC `backups/`），文件导入导出调用原生系统对话框，自动更新由 Go `updaterController` 执行。
2. **浏览器预览与测试回退模式（`pnpm run dev` / `preview` / Vitest `jsdom`）**：
   - 当 `isMyGo()` 与 `window.dmplanAPI` 均不存在时，`getDesktopAPI()` 返回 `null`。
   - 数据读写回退到 `window.localStorage`（键名 `dmplan_database_v1`）；文件导入/导出回退到 `<input type="file">` 与 `Blob` 下载；更新检测回退到浏览器 `fetch` GitHub Releases API（`jsdom` 下安全跳过网络请求）；外链拉起使用 `window.open` 或临时 `<a>` 标签触发深链。

### 1.3 端到端数据流与 IPC 拓扑图

```text
+------------------------------------------------------------------------------+
| 前端工作台 (React 19 + Vite, 运行于 WebView / 浏览器 / jsdom)                |
|                                                                              |
|  [业务视图与组件 src/components/*.tsx] <---> [src/App.tsx 中央 db 状态 & 路由]  |
|             |                                     |           ^              |
|             v                                     | 180ms防抖 | 初始化/事件   |
|  [src/core/ 领域引擎]                              v           |              |
|   - sspMmc.ts / fsrs.ts (调度)             [src/core/storage.ts & mediaStorage]|
|   - markdown.ts / importer.ts (解析渲染)     |                        |       |
|   - analytics.ts / seedData.ts / usePomodoro | (浏览器回退)           | (MyGo)|
+----------------------------------------------|------------------------|------+
                                               v                        v
                                     localStorage / IndexedDB   [src/mygo.ts]
                                     & GitHub REST fetch      (mygo generate)
                                                                        |
====================================== MyGo IPC (Bind + Event) =========|======
                                                                        v
+------------------------------------------------------------------------------+
| Go 桌面宿主 (CGO_ENABLED=0, main.go)                                          |
|                                                                              |
|  [internal/app/service.go: DMplanAPI (17 个 RPC 方法)]                        |
|    |-- LoadDatabase / SaveDatabase / OpenDataFolder                          |
|    |-- SaveMedia / LoadMedia / ExportAllMedia / ImportMediaBatch             |
|    |      --> [internal/store/store.go]                                      |
|    |           |-- dmplan-store.json (.tmp 原子写 + .bak 滚动备份)             |
|    |           |-- media/<sha256-128bit>.<ext> (内容寻址本地图片/SVG 仓库)     |
|    |           +-- backups/dmplan-YYYY-MM-DD.json (UTC 日快照)               |
|    |-- ExportFile / ImportFile --> mygo.Dialog 原生文件对话框                 |
|    |-- OpenExternalURL ----------> 白名单 scheme 校验 + mygo.Shell.OpenExternal|
|    +-- CheckForUpdates / ConfigureUpdater / GetUpdateState /                 |
|        DownloadAndInstallUpdate / CancelUpdateDownload / RelaunchToApplyUpdate|
|           --> [internal/app/updater.go: updaterController & mirrorUpdateSource]|
|                |-- 直连 / 自定义加速 / CN 镜像回退 + 60s Watchdog + Ed25519   |
|                +-- UpdateStateEvent ("update-state") 实时推送进度至前端       |
+------------------------------------------------------------------------------+
```

---

## 2. 仓库目录结构与核心配置

### 2.1 完整仓库目录树

以下目录结构按“受 Git 追踪的源码/配置/文档”与“被 `.gitignore` 忽略的构建/本地产物”区分列出：

```text
studyplan_app/
├── .agents/
│   └── skills.json                     # AI 技能发现入口，指向 "docs/skills"
├── .gitattributes                      # 换行符规范：*.sh/*.desktop/*.ts/*.tsx/*.json/*.mjs=LF，*.ps1=CRLF
├── .gitignore                          # 忽略 node_modules/、dist/、dist-release/、build/{windows-amd64,linux-amd64,smoke-artifacts}、*.apk、mygo-update.key 等
├── .npmrc                              # npm/pnpm 国内镜像源（registry.npmmirror.com）
├── AGENTS.md                           # 协作分支策略、Conventional Commits 规范与工具链说明
├── CHANGELOG.md                        # 版本变更记录（当前为 1.2.1）
├── README.md                           # 项目主说明文档
├── components.json                     # shadcn/ui 配置（style: new-york, rsc: false, tsx: true, iconLibrary: lucide）
├── go.mod                              # Go 1.27.4 模块声明（module dmplan, require github.com/egoist/mygo v0.10.0）
├── go.sum                              # Go 依赖校验和
├── index.html                          # 前端 HTML 入口，配置严格离线 CSP 与挂载节点 #root
├── main.go                             # Go 桌面宿主入口：fallback FS、--smoke-test、单实例锁、窗口与 URL 守卫
├── main_test.go                        # main.go 导航守卫单元测试（TestHandleWillNavigate_SchemeGuard）
├── mygo.config.ts                      # MyGo v0.10.0 配置（版本 1.2.1、输出目录、绑定目标 src/mygo.ts、Ed25519 公钥与 GitHub 仓库）
├── package.json                        # 前端依赖与脚本清单（dev/build/generate/dist/test/typecheck）
├── pnpm-lock.yaml                      # pnpm 依赖锁定文件
├── pnpm-workspace.yaml                 # pnpm 工作区与 allowBuilds（esbuild）白名单
├── tsconfig.json                       # TypeScript 编译配置（strict: true, jsx: react-jsx, @/* -> ./src/*）
├── vite.config.ts                      # Vite 6 与 Vitest（jsdom）统一配置
├── cmd/
│   └── resign-update/
│       └── main.go                     # Ed25519 更新清单验签/重签与 -drop-deltas 独立 CLI 工具
├── internal/
│   ├── app/
│   │   ├── service.go                  # DMplanAPI 类型化 IPC 服务（17 个方法）与 GitHub Release API 回退
│   │   ├── service_test.go             # DMplanAPI 单元测试
│   │   ├── updater.go                  # 自动更新控制器、CN 镜像回退、60s Watchdog、UpdateStateEvent 事件广播
│   │   └── updater_test.go             # 更新器路由规范化、回退、下载/取消/重启单元测试
│   └── store/
│       ├── store.go                    # 线程安全本地 JSON 对象存储与 media/ 内容寻址图片/SVG 仓库
│       └── store_test.go               # Store 读写、损坏恢复、Windows 文件锁回退与并发测试
├── public/
│   └── dmplan-icon.svg                 # 前端静态 SVG 图标（构建时复制到 dist/dmplan-icon.svg）
├── packaging/
│   └── linux/
│       └── dmplan.desktop              # Linux Desktop Entry 启动器模板（LF）
├── scripts/
│   ├── build-ubuntu.sh                 # Ubuntu 本机原生安装、测试与 build:linux 流水线（LF）
│   ├── build-windows.ps1               # Windows Vitest -> go test -> build:win -> --smoke-test 全流程脚本（CRLF）
│   ├── generate_icons.py               # 零第三方依赖生成 build/icon.{ico,png} 与 build/icons/*.png
│   ├── install-ubuntu.sh               # 注册 ~/.local/share/applications/dmplan.desktop 与图标（LF）
│   ├── pack_linux_deb.py               # 修复交叉编译 Linux .deb/.tar.gz 的 0755 权限、校验结构并重签更新清单
│   ├── run-ubuntu.sh                   # Linux 一键启动（缺失二进制时自动构建）（LF）
│   └── stage-release.mjs               # 按平台整理构建产物至 dist-release/{windows,linux} 并校验签名（支持 --build）
├── docs/
│   ├── README.md                       # 文档目录索引与常用构建速查
│   ├── architecture.md                 # 本文档：仓库架构与模块职责指南
│   ├── code-review.md                  # 人工审查流程、样例与测试命令
│   ├── reviews/                        # 分版本的审查记录与复现步骤
│   ├── build-and-packaging.md          # MyGo 构建、交叉编译、冒烟校验与排障手册
│   └── skills/
│       └── dmplan-card-maker/          # 【核心承载资产】通过 Vite ?raw 嵌入前端 AgentOrganizePanel.tsx，勿随意移动或破坏
│           ├── SKILL.md                # AI Agent 制卡技能主说明
│           ├── examples/sample-study-pack.md   # 标准可导入示例卡片包
│           ├── references/import-spec.md       # 与 importer.ts/markdown.ts 对齐的语法规范
│           └── scripts/validate-md.mjs         # 零依赖 Node 制卡干跑校验脚本
├── src/
│   ├── App.tsx                         # 根工作台：全局 db 状态、180ms 防抖落盘、10 个导航视图、更新器与快捷键编排
│   ├── main.tsx                        # React 挂载入口：加载全局样式并调用 initMyGoBridge()
│   ├── mygo.ts                         # 由 mygo generate 自动生成的强类型 RPC/事件绑定（禁止手改）
│   ├── vite-env.d.ts                   # Vite 客户端类型声明（支持 ?raw 等资源导入）
│   ├── lib/utils.ts                    # Tailwind 类名合并工具 cn()
│   ├── types/models.ts                 # 全局领域数据模型、调度状态与 IPC 接口类型定义
│   ├── styles/
│   │   ├── globals.css                 # Tailwind v4 入口、@custom-variant dark、明暗主题与语义色 token
│   │   └── app.css                     # 30 个命名 @keyframes 动效（22 个核心由 E2E 校验）、.dmplan-prose 排版、KaTeX/遮罩/热力图样式
│   ├── core/
│   │   ├── analytics.ts                # 牌组树（含环检测）、单遍聚合统计、学习队列、连续打卡、24 周热力图、预测
│   │   ├── deckReviewProgress.ts       # 全库及多级牌组的累计复习张数
│   │   ├── bookParsers.ts              # MDX / EPUB / PDF 多格式离线解析、封面提取与布纹书脊主题配色引擎
│   │   ├── domHighlighter.ts           # 正文、行内公式和块级公式的选区定位、批注高亮与滚动闪烁
│   │   ├── fsrs.ts                     # FSRS v4.5/v5 调度引擎、遗忘曲线、假期顺延与日期键工具
│   │   ├── importer.ts                 # Markdown 拆节抽卡、长文笔记导出、CSV/TSV 导入导出与备份校验
│   │   ├── markdown.ts                 # 离线富文本渲染管道（代码/公式/SVG 保护、KaTeX、挖空、Callout、TOC、DOMPurify、LRU 缓存）
│   │   ├── mediaStorage.ts             # 双模本地媒体仓库（桌面端 media/ + 浏览器端 IndexedDB）、SVG 安全净化与 dmplan-media:// 解析
│   │   ├── seedData.ts                 # createEmptyDatabase() 与含 SVG 遮罩图的演示牌组 createSeedDatabase()
│   │   ├── sspMmc.ts                   # DHP 记忆动力学 + SSP-MMC 贝尔曼最优控制 + 当日巩固 + 个人体质因子 + 削峰
│   │   ├── studyScope.ts               # 多级牌组学习范围三态选择（checked/unchecked/indeterminate）、父子联动与过滤工具
│   │   ├── storage.ts                  # MyGo / localStorage 双模存储、版本迁移、安全只读降级、更新器封装
│   │   ├── useAppUpdater.ts            # 更新检查、订阅与释放、下载和重启
│   │   ├── useDatabasePersistence.ts   # 防抖保存、离开窗口时写入、重启前等待
│   │   ├── usePomodoro.ts              # 根级常驻番茄钟 Hook（跨页面计时与强制专注锁）
│   │   └── useThemeTransition.ts       # 主题切换、过渡快照与旧回调清理
│   └── components/
│       ├── ui/                         # 19 个 shadcn/ui（new-york）基础组件
│       ├── AboutStarfieldView.tsx      # 60fps Canvas 深空银河关于页（旋转天穹、光谱恒星、星座连线、流星）
│       ├── AgentOrganizePanel.tsx      # 网页 AI 与本地 Coding Agent 深链启动器（?raw 嵌入制卡 Skill）
│       ├── AnimatedNumber.tsx          # 数值平滑递增动效组件
│       ├── AppUpdater.tsx              # 更新状态与顶栏、设置页的连接
│       ├── AppUpdateDialog.tsx         # 发行说明、下载进度、忽略版本与重启
│       ├── BookImportModal.tsx         # 书架专属多格式书籍导入弹窗与拖拽上传（.md/.mdx/.pdf/.epub）
│       ├── Bookshelf3DGallery.tsx      # 交互式 3D 立式书脊长廊与双页扉页导读展开组件
│       ├── CardEditorStudio.tsx        # 5 题型制卡工作台、图片遮罩绘制、批量导入与 AI 整理宿主
│       ├── CheckInCalendarView.tsx     # 坚持打卡月历与每日详情检查器
│       ├── DeckWorkspace.tsx           # 牌组操作、移动卡片、导出和编辑选择
│       ├── DecksView.tsx               # 多级牌组树、分批渐进挂载卡片浏览、标熟/暂停/导出管理
│       ├── PassageHighlightOverlay.tsx # 划词上方悬浮 4 色荧光笔/想法气泡条与点击染色区编辑气泡
│       ├── PassageNoteEditor.tsx       # 随章/全书离线 Markdown 笔记编辑器（公式栏、SVG、Ctrl+V 贴图与同屏预览）
│       ├── PassageResizableSplit.tsx   # 长文左读右记可拖拽调宽分隔条与宽度记忆 Hook
│       ├── PdfCanvasReader.tsx         # 离线高清原版 PDF 页面画布与可选文字层阅读器
│       ├── PlannerDatePicker.tsx       # 视口自适应悬浮完整月历选择器（含快捷日期与当日计划状态点）
│       ├── PlanBoard.tsx               # 按日、区间、习惯与月历视图，保留单次任务快捷入口
│       ├── PlanEditorDialog.tsx        # 创建与编辑计划，校验排期并预览建议量
│       ├── PlanTaskRow.tsx             # 今日学习和计划页共享进度与联动操作
│       ├── PlannerFocusView.tsx        # 学习计划、番茄钟严格锁全屏遮罩与假期顺延
│       ├── ReaderWorkspace.tsx         # 书架整理、摘录制卡、批注与笔记写入
│       ├── ReaderStudio.tsx            # 渐进精读工作台（书架收纳、4 色荧光染色、对开分屏笔记本与 .md 笔记导出）
│       ├── RichContent.tsx             # 封装 renderRichMarkdown、非侵入式高亮染色与 Lightbox 放大预览
│       ├── SettingsDataView.tsx        # 外观/调度/更新配置、数据目录打开、备份导出导入与清理
│       ├── Sidebar.tsx                 # 左侧导航栏（NavTab）、滑动指示器、牌组快捷过滤与主题切换
│       ├── StatsView.tsx               # 核心 KPI、24 周热力图、DHP/FSRS 曲线对比与 14 天负荷预测
│       ├── StudyDeckProgress.tsx       # 今日学习的全库/已选牌组及各级子牌组进度（支持内联三态勾选）
│       ├── StudyScopeDialog.tsx        # 多级树形「学习范围」选择器弹窗与共享三态勾选组件 DeckScopeCheckbox
│       ├── StudySessionModal.tsx       # 全屏沉浸式复习与宽屏精读弹窗（共享随章笔记/划线与防剧透折叠）
│       ├── TaskPriority.tsx            # 任务优先级元数据、排序、彩色徽章/左侧色条与分段选择器（共享组件）
│       ├── TodayHub.tsx                # 今日学习总览、明日预计、学习模式选择、完成度圆环与今日任务
│       └── TutorialView.tsx            # 6 步交互式图形新手教程
├── tests/
│   ├── appUpdater.test.tsx            # 订阅清理、通知去重、版本与异步进度
│   ├── themeTransition.test.tsx       # 主题快照、动画降级、快速切换与清理
│   ├── updateRelaunch.test.tsx        # 重启等待、保存失败与退出窗口
│   ├── core.test.ts                    # 核心领域算法与存储适配器 Vitest 单测
│   ├── markdown.test.ts                # 题干导入、排版、挖空及缓存边界
│   ├── reviewRecovery.test.tsx         # 正式评分与加练隔离、换日、FSRS 等待与回炉顺序
│   ├── studyModes.test.ts              # 五个入口的选卡、排序与正式配额
│   ├── studyScope.test.tsx             # 多级牌组学习范围三态勾选、全局统计/预测/队列隔离与知识牌组临时单学
│   ├── deckReviewProgress.test.ts      # 多级汇总、历史评分与移动卡片
│   ├── studyDeckProgress.test.tsx      # 累计复习、父子牌组、暂停卡、跨天与回炉去重
│   ├── studyPerformance.test.ts        # 策略表、日志重放、配额与队列等价性
│   ├── ui.test.tsx                     # 前端工作台完整交互流程 Vitest + jsdom 集成测试
│   └── e2e/                            # Node 端到端交付产物与仓库规范校验套件
│       ├── run-e2e.mjs                 # E2E CLI 执行器（--tier 1..4|all, --self-test, --list, --json）
│       ├── self-test.mjs               # 13 组正/负合成夹具自检
│       ├── lib/helpers.mjs             # PE64/ELF64/.deb/.tar.gz/PNG/CSP/CSS/MyGo/文档检查器
│       └── tiers/
│           ├── tier1-features.mjs      # Tier 1 核心特性校验
│           ├── tier2-boundaries.mjs    # Tier 2 边界条件与文档路径/脚本校验
│           ├── tier3-combinations.mjs  # Tier 3 跨特性组合校验
│           └── tier4-scenarios.mjs     # Tier 4 端到端场景校验
└── build/
    ├── icon.ico                        # 【追踪】Windows 应用图标
    ├── icon.png                        # 【追踪】512x512 主 PNG 图标
    └── icons/{32,64,128,256,512}x*.png # 【追踪】多尺寸 PNG 图标资产
```

> **`.gitignore` 忽略目录与本地产物说明**：
> - `dist/`：Vite 编译产出的前端静态包，由 `mygo build` 内嵌进二进制。
> - `build/windows-amd64/`、`build/linux-amd64/`、`build/smoke-artifacts/`、`build/SHA256SUMS`：各平台构建输出、更新清单与 `--smoke-test` 冒烟输出。
> - `dist-release/`：运行 `pnpm run dist:stage` / `pnpm run dist:all` 后整理的干净跨平台发布目录（`windows/` 与 `linux/` 子目录）。
> - `*.apk`、`.cache/`、`node_modules/`、`mygo-update.key`：本地参考安装包、工具缓存、JS 依赖与 Ed25519 私钥文件（严禁提交私钥）。

### 2.2 根配置文件职责矩阵

| 文件 | 关键配置与职责 |
| :--- | :--- |
| [`package.json`](../package.json) | 声明包名 `dmplan`、版本 `1.2.1`、全部脚本（`dev`, `dev:desktop`, `generate`, `build:web`, `build:win`, `build:linux`, `dist:stage`, `dist:all`, `preview`, `test`, `test:watch`, `typecheck`）及前后端 JS 依赖 |
| [`go.mod`](../go.mod) | 声明 `module dmplan`、`go 1.27.4` 与 `github.com/egoist/mygo v0.10.0`（间接依赖含 `ebitengine/purego`、`golang.org/x/net`、`golang.org/x/text`） |
| [`mygo.config.ts`](../mygo.config.ts) | 配置 MyGo 应用标识 `com.dmplan.studyapp`、版本 `1.2.1`、产物目录 `build/`、前端目录 `dist/`、绑定生成路径 `src/mygo.ts`、开发地址 `http://127.0.0.1:5178`、Ed25519 `updates.publicKey`、GitHub 仓库 `dmouD/DMplan` 及 `deltas: 3` |
| [`tsconfig.json`](../tsconfig.json) | 启用 `strict: true`、`jsx: "react-jsx"`、`noEmit: true`，包含 `src` 与 `tests`，定义路径别名 `@/* -> ./src/*` |
| [`vite.config.ts`](../vite.config.ts) | 设置 `base: './'`、React 与 `@tailwindcss/vite` 插件、`@` 别名、开发端口 `5178`、预览端口 `4178`、构建输出 `dist/`，以及 Vitest `jsdom` 测试配置 |
| [`components.json`](../components.json) | shadcn/ui CLI 元数据（`style: "new-york"`、`rsc: false`、`tsx: true`、`css: "src/styles/globals.css"`、`iconLibrary: "lucide"`） |
| [`index.html`](../index.html) | 设置 `lang="zh-CN"`、严格离线 CSP `<meta>`、引用 `./dmplan-icon.svg` 与 `/src/main.tsx` |
| [`.agents/skills.json`](../.agents/skills.json) | 将本地 AI 技能扫描目录注册为 `docs/skills` |
| [`CHANGELOG.md`](../CHANGELOG.md) | 维护发版说明（当前记录 `1.2.1` 特性清单） |
| [`AGENTS.md`](../AGENTS.md) | 维护分支保护、`rebase` 同步要求与 Conventional Commits 格式约定 |

---

## 3. Go 桌面宿主与后端模块

### 3.1 桌面宿主入口（[`main.go`](../main.go)）

`main.go` 负责将原生窗口生命周期、CLI 自检分支、存储服务与安全导航边界串联起来：

- **独立编译兜底（`init()` + `fallbackFrontendFS`）**：当环境变量 `MYGO_FRONTEND_DIST` 为空时，注册仅含最小 `index.html` 的内存 `fs.FS`（实现 `fs.ReadFileFS`）。这使得在尚未生成 `dist/` 与 `mygo_frontend_gen.go` 时，纯 `go build` 与 `go test` 也能顺利通过；正式 `mygo build` 生成的文件在词法序上晚于 `main.go` 执行 `init()`，会自动覆盖该兜底 FS。
- **CLI 参数与冒烟自检（`parseCLIArgs` / `runSmokeTest`）**：支持 `--smoke-test` 与 `--smoke-out=<dir>`（默认 `build/smoke-artifacts`）。启用后将数据目录完全隔离到 `<smokeOutDir>/smoke-userdata`，依次验证 `GetPlatformInfo`（确认 `isElectron == false`）、空白首次 `LoadDatabase` 返回 `nil`、`SaveDatabase` / `LoadDatabase` 往返一致、`dmplan-store.json` 与当日 UTC 快照落盘，最终写入 `smoke-report.json` 并退出（不启动 GUI）。
- **单实例锁与窗口管理**：通过 `mygo.App.RequestSingleInstanceLock()` 防止多开；触发二次启动时 `OnSecondInstance` 自动恢复最小化并聚焦主窗口。`WhenReady` 创建初始 `1380x880`（最小 `980x660`、`AutoHideMenuBar: true`、`BackgroundColor: "#F6F8FA"`）的主窗口。
- **绑定生成兼容（`MYGO_GENERATE`）**：当检测到 `MYGO_GENERATE` 非空时直接调用 `mygo.App.Run()` 完成代码生成并退出，不申请单实例锁或打开窗口。
- **导航与外链安全守卫（`isAllowedInternalURL` / `isExternalSchemeURL` / `handleWillNavigate`）**：
  - 仅允许 `about:*`、`mygo://localhost`、`http://mygo.localhost` 以及开发模式下的 `MYGO_DEV_URL` 在 WebView 内导航；
  - 对非内部 URL 一律 `PreventDefault()`，若属于外部可安全拉起协议（`http`/`https` 非 `mygo.localhost` 或 `mailto`）则交由 `mygo.Shell.OpenExternal` 在系统浏览器打开；
  - 同时拦截 `SetWindowOpenHandler` 弹窗请求，避免应用内跳出未知页面。

### 3.2 线程安全原子持久化（[`internal/store/store.go`](../internal/store/store.go)）

`store.Store` 实现了与 DMplan 数据格式兼容的并发安全本地存储：

- **标准数据目录（`DefaultBaseDir`）**：基于 `os.UserConfigDir()` 解析：
  - Windows：`%APPDATA%\DMplan`
  - Linux：`$XDG_CONFIG_HOME/DMplan`（通常为 `~/.config/DMplan`）
  - 调用 `store.New(...)` 时采用**惰性策略**，不会提前在磁盘创建空目录或空文件，直到首次 `Save` 才落盘。
- **读取与自动回退（`Load`）**：受 `sync.Mutex` 保护，优先读取 `dmplan-store.json` 并通过 `isValidJSONObject` 校验其必须是合法 JSON 对象；若主文件缺失或损坏，自动回退读取 `dmplan-store.json.bak`；两者均无效时返回 `(nil, nil)`。
- **原子写入与三重容错（`Save`）**：
  1. 校验入参 `jsonString` 为合法 JSON 对象，否则拒绝写入；
  2. 将新数据写入 `dmplan-store.json.tmp`；
  3. 若当前 `dmplan-store.json` 有效，则先原子写入更新 `dmplan-store.json.bak`；
  4. 调用 `renameWithFallback` 将 `.tmp` 重命名覆盖主文件——若遇 Windows 杀毒软件或文件句柄瞬时占用导致 `os.Rename` 失败，自动回退为 `copyFile` + 删除 `.tmp`；
  5. 检查 `backups/dmplan-YYYY-MM-DD.json`（按 UTC 日期命名），若当日尚无有效快照（首次保存或旧快照已损坏），则原子写入每日快照，同日后续保存不会重复覆写已有效的快照。
- **内容寻址本地媒体仓库（`media/`）**：通过 `SaveMedia` / `LoadMedia` / `ExportAllMediaBase64` / `ImportMediaBase64` 将 `.svg`、`.png`、`.jpg`、`.gif`、`.webp`、`.bmp`、`.avif`（单文件 `<= 20 MB`）按 `<sha256-128bit>.<ext>` 去重存储在 `media/` 子目录，避免大体积栅格图塞入 `dmplan-store.json` 阻塞 `180ms` 自动保存。

### 3.3 类型化 IPC 服务（[`internal/app/service.go`](../internal/app/service.go)）

`DMplanAPI` 通过 `mygo.Bind(api)` 暴露桌面接口。完整签名见自动生成的 [mygo.ts](../src/mygo.ts)。

**可选自建同步**由 [useCloudSync](../src/core/useCloudSync.ts) 调度，使用 [cloud.go](../internal/app/cloud.go) 连接 [Go 客户端](../internal/syncclient/)。前端在未配对时只读取本机状态，普通保存仍走原来的磁盘写入路径。网络传输期间可以继续保存，下载完成后在空闲页面确认内存状态和磁盘内容都未变化才替换学习库。客户端从系统凭据库读取令牌，`sync-profile.json` 只记录设备、地址、共同版本和暂停状态。独立的 [dmplan-sync](../cmd/dmplan-sync/) 服务运行在服务器上，每个数据目录对应一个空间，由单进程管理压缩快照和独立附件。详见[同步接口](./sync/api.md)与[部署文档](./sync/deployment.md)。

| 分组 | RPC 方法 | 职责与实现要点 |
| :--- | :--- | :--- |
| **宿主元信息** | `GetPlatformInfo()` | 返回 `PlatformInfo`（`platform`: `win32`/`linux`/`darwin`、`arch`: `x64`/`ia32`/`arm64`、`userDataPath`、`storeFilePath`、`appVersion`、`isElectron: false`） |
| **数据库与目录** | `LoadDatabase()` | 调用 `store.LoadWithSource()`，主库缺失或损坏时为已配对设备暂停自动覆盖 |
| | `SaveDatabase(jsonString)` | 调用 `store.Save(jsonString)` 返回 `SaveResult{ok, path}` |
| | `OpenDataFolder()` | 确保 `BaseDir()` 存在后通过 `mygo.Shell.OpenPath` 在系统文件管理器中打开 |
| **本地媒体仓库** | `SaveMedia(ctx, req)` | 将 Base64 图片/SVG 原子去重写入 `media/<sha256-128bit>.<ext>` 并返回 `mediaId` |
| | `LoadMedia(ctx, mediaID)` | 校验 `mediaId` 白名单后读取本地媒体字节与 MIME |
| | `ExportAllMedia()` | 本地单文件备份仅嵌入可读取且单件不超过 50 MiB 的媒体。云同步单独传输引用的附件 |
| **云同步** | `CloudStatus`、`CloudConnect`、`CloudDisconnect` | 本机状态、一次性配对和停用 |
| | `CloudSync`、`CloudHistory`、`CloudApply` | 比较与传输、查询历史、使用一次性凭证提交待恢复的本机版本 |
| | `ImportMediaBatch(ctx, assets)` | 从全量备份批量恢复本地媒体资产 |
| **原生文件对话框** | `ExportFile(ctx, opts)` | 弹出系统保存对话框（支持 `.json`/`.md`/`.csv`/`.tsv` 过滤），写入 UTF-8 文本 |
| | `ImportFile(ctx, opts)` | 弹出系统多选打开对话框（默认过滤 `.md`, `.markdown`, `.json`, `.csv`, `.tsv`, `.txt`），批量读取内容并自动扫描 `.md` 相对路径本地图片入库改写为 `dmplan-media://<mediaId>` |
| **应用内自动更新** | `CheckForUpdates(ctx)` | 委托 `updaterController.Check`，并传入 `checkGitHubReleaseAPI` 作为注解补全/降级后端 |
| | `ConfigureUpdater(opts)` | 动态更新 `mirrorFallbackEnabled` 与 `customMirrorPrefix` |
| | `GetUpdateState()` | 返回当前 `UpdateState` 快照 |
| | `DownloadAndInstallUpdate(ctx, opts)` | 支持交互式或 `Silent: true` 后台静默异步下载、Ed25519 验签与安装 |
| | `CancelUpdateDownload()` | 取消进行中的下载并将状态安全恢复为 `available` |
| | `RelaunchToApplyUpdate()` | 若新版本已就绪（`InstalledReady`），延迟 `90ms` 后调用 `mygo.App.Relaunch()` 重启应用 |
| **外链与 Agent 深链** | `OpenExternalURL(rawURL)` | 校验 URL 合法且命中 `allowedExternalSchemes` 白名单（`http`, `https`, `codex`, `claude`, `claude-cli`, `cursor`, `windsurf`, `ghapp`, `opencode`, `qoder`）后交给 OS 拉起 |

### 3.4 自动更新器与镜像回退（[`internal/app/updater.go`](../internal/app/updater.go)）

`updater.go` 在 MyGo 内建 Ed25519 签名更新器之上封装了面向国内网络环境的路由探测、容错与实时状态流：

- **多路由源 `mirrorUpdateSource`（实现 `mygo.UpdateSource`）**：
  - **目标清单**：`https://github.com/dmouD/DMplan/releases/latest/download/update-<goos>-<goarch>.json`。
  - **候选路由顺序**：历史胜出路由（下载阶段优先复用） → 用户自定义加速前缀（`custom-mirror`，支持 `{url}` 模板或前缀拼接，仅允许 `https://` 或回环测试地址） → GitHub 直连（`direct`） → 内置中国镜像回退（`https://gh-proxy.com/`、`https://ghfast.top/`、`https://ghproxy.net/`，仅在开启 `mirrorFallbackEnabled` 且目标为 GitHub/回环测试域时启用）。
  - **镜像污染与卡死防护**：`Manifest()` 验证响应体积上限（`1 MiB`）、JSON 合法性与必须字段，拒绝返回 HTTP 200 的 HTML 错误页；`Open()` 使用 `isSafeUpdateURL` 强制 HTTPS、拒绝 `text/html` 响应，并通过 `watchdogReadCloser` 监控下载流，若超过 `60s`（`mirrorBodyStallTimeout`）无新字节到达则自动取消当前路由并尝试下一候选。
  - **镜像验签失败熔断**：若某个社区镜像返回被截断或篡改的压缩包导致 Ed25519 签名校验失败，内置安全机制会拒绝安装，`runInstallWorker` 会调用 `MarkCurrentMirrorFailed()` 在本次会话拉黑该镜像并自动换路重试一次。
- **状态机 `updaterController` 与事件广播**：
  - `evaluateCapability()` 在启动与检查前检测环境：若 `mygo.Updater.Enabled()` 为 `false`（例如 Linux `.deb` 安装在 `/opt/` 只读目录，或测试/无密钥构建）或 Windows 便携版可执行文件名不是 `DMplan.exe`，则禁用原生自更新并返回中文提示 `DisabledReason`，自动退化为仅展示 GitHub Release 发现与手动下载链接。
  - 生命周期阶段（`Phase`）：`idle` → `checking` → `available` → `downloading` → `installing` → `ready`（或 `error`）。
  - 每次状态迁移及下载进度（按 `90ms` 节流）通过 `UpdateStateEvent`（事件名 `"update-state"`）推送至前端。

### 3.5 更新清单重签与验签 CLI（[`cmd/resign-update/main.go`](../cmd/resign-update/main.go)）

`cmd/resign-update/main.go` 是独立 CLI 工具，服务于打包脚本 [`scripts/pack_linux_deb.py`](../scripts/pack_linux_deb.py) 与 [`scripts/stage-release.mjs`](../scripts/stage-release.mjs)：

- **重签模式（默认）**：读取 `-manifest`（`update-<target>.json`）与 `-archive`（`.tar.gz`），计算归档 SHA-256 摘要，通过 `MYGO_UPDATER_PRIVATE_KEY` 环境变量或 `-key-file`（默认 `<UserConfigDir>/mygo/update-keys/mygo-update.key`）加载 Ed25519 私钥重新签名并更新 `size` 与 `signature`（可选传入 `-pubkey` 校验密钥配对），通过 `.tmp` 原子替换清单文件。
- **`-drop-deltas` 标志**：在 Windows 上交叉编译 Linux 归档并由 `pack_linux_deb.py` 修正 `0755` 权限后，旧 `.delta` 补丁不再匹配新归档字节；该标志会清理同目录 `.delta` 文件并清空清单中的 `deltas` 字段。
- **`-verify` 模式**：要求提供 `-pubkey`（对应 `mygo.config.ts` 中的 `updates.publicKey`），校验 `update-<target>.json` 与主归档及本地存在的所有 `.delta` 文件的字节大小与 Ed25519 签名是否完全一致。

---

## 4. 前后端 IPC 桥接与数据模型

### 4.1 入口挂载与代码生成绑定（[`src/main.tsx`](../src/main.tsx)、[`src/mygo.ts`](../src/mygo.ts)）

- [`src/main.tsx`](../src/main.tsx)：导入 `./styles/globals.css`，在渲染 `<App />` 之前立即调用 `initMyGoBridge()`，确保首帧挂载时 `window.dmplanAPI` 已就绪。
- [`src/mygo.ts`](../src/mygo.ts)：由 `pnpm run generate`（底层调用 `mygo generate`）根据 Go 侧 `DMplanAPI` 与 `UpdateStateEvent` 自动生成（文件首行标注 `DO NOT EDIT`）。内部通过 `mygo-runtime` 的 `bind(...)` 导出 `DMplanAPI` 的 17 个 camelCase 方法，通过 `event<UpdateState>("update-state")` 导出 `events.updateState` 订阅对象。

### 4.2 双模存储、迁移与更新客户端封装（[`src/core/storage.ts`](../src/core/storage.ts)）

`storage.ts` 是前端访问系统能力与持久化数据的唯一边界：

- **桥接解析**：`initMyGoBridge()` 在 `isMyGo()` 为真时将 `mygoDesktopAdapter` 挂载到 `window.dmplanAPI`；`getDesktopAPI()` 优先读取 `window.dmplanAPI`（方便测试注入 mock），其次在 `isMyGo()` 为真时返回 `mygoDesktopAdapter`，浏览器环境下返回 `null`。
- **防误覆写保护（`loadDMplanDatabaseWithStatus`）**：
  - 仅当持久化返回 `null`/`undefined`（明确首次空库）时，才初始化 `createEmptyDatabase()` 并自动写回一次；
  - 若 IPC 读取抛出异常或已有 JSON 内容解析失败/结构非法（`!isPersistedDatabaseShape`），**返回只读空白工作区及 `warning` 提示，但绝不写回覆盖磁盘或 `localStorage` 中的原数据**。
- **版本迁移（`migrateDatabaseIfNeeded`）**：将不完整或旧版 JSON 安全补齐到最新 `DMplanDatabase` 结构，并为 `settings` 所有字段（含 `schedulerAlgorithm` 默认 `'ssp-mmc'`、更新器偏好与防跳过版本字段）填充默认值。
- **更新器与外链封装**：提供 `checkAppUpdate`（桌面走 `DMplanAPI.checkForUpdates`，浏览器非 `jsdom` 走 GitHub API `fetch`）、`configureAppUpdater`、`getAppUpdateState`、`downloadAndInstallAppUpdate`、`cancelAppUpdateDownload`、`relaunchAppToApplyUpdate`、`subscribeAppUpdateState`、`formatUpdateBytes`、`formatUpdateRouteLabel`、`openExternalLink`。

### 4.3 核心数据模型（[`src/types/models.ts`](../src/types/models.ts)）

`DMplanDatabase` 聚合全部本地持久化实体：

```text
DMplanDatabase (schemaVersion = 1)
 ├── decks: Deck[]                 # 支持 parentId 多级嵌套；独立配置 dailyNewLimit / dailyReviewLimit / desiredRetention / studyExcluded
 ├── cards: StudyCard[]            # 归属 deckId（可选关联 sourceDocId），支持 5 种 cardType：
 │    │                              'basic' | 'cloze' | 'choice' | 'occlusion' | 'passage'
 │    └── fsrs: FSRSCardState      # 统一记忆状态（state, stability, halflife, optimalRetention, difficulty, due, reps, lapses, mastered, suspended）
 ├── documents: ReadingDocument[]  # 精读文档（markdown 原文 + sections: ReadingSection[] + lastSectionId + folderId）
 ├── readerFolders?: ReaderFolder[] # 精读工作台书架文件夹（name, color, collapsed, createdAt）
 ├── reviewLogs: ReviewLogEntry[]  # 复习日志（rating 1..4、前后稳定性、dateKey、isSameDayConsolidation、isPractice）
 ├── tasks: PlanTask[]             # 单次任务和可选 plan 定义，records 按本地自然日保存
 ├── focusSessions: FocusSession[] # 专注记录（pomodoro | immersive | reading）
 └── settings: AppSettings         # 外观（theme/fontScale/readerWidth）、算法（ssp-mmc | fsrs）、专注、教程与更新器配置
```

同时定义了 `StudySessionMode`（`'smart' | 'review-only' | 'new-only' | 'passage' | 'starred' | 'cram'`）、`UpdatePhase` / `UpdateState` / `UpdateCheckResult` 与 `DMplanDesktopAPI` 接口。

---

## 5. 前端核心领域引擎（`src/core/`）

### 计划排期、进度与兼容性

普通单次任务继续用 `dueDate` 和 `completed`。新计划在同一条 `PlanTask` 中保存 `plan`，包含执行频率、起止日期、ISO 星期、完成方式、漏做策略和手动记录。每个日期只存实际数量或已勾选的步骤 ID，无截止日期时也无需生成未来任务。备份与自建云同步继续使用现有的 `tasks` 数组与版本 1 的学习库结构。

- [planSchedule.ts](../src/core/planSchedule.ts) 将自然日转为日期序号，按执行日计算剩余天数和建议量，按有记录的日期建立累计值。日历可复用同一份记录索引。
- [planLinks.ts](../src/core/planLinks.ts) 从首次评分、标熟时间、已结束的番茄钟、章节完成时间和 PDF 每日最远页读取实际进度。学习上限仍由原调度逻辑管理。
- [planView.ts](../src/core/planView.ts) 为今日清单、侧栏和计划面板提供同一日期的任务及完成数。展示对象单独保留原始任务，避免把某一天的达标状态保存为整个计划的完成状态。
- [planValidation.ts](../src/core/planValidation.ts) 与 [plans.go](../internal/syncproto/plans.go) 检查导入和同步的日期、步骤、记录及进度字段。初始读取异常时，自动保存、退出写入及同步暂停，显式恢复有效备份后可继续保存。

`src/core/` 包含 TypeScript 领域逻辑和 React Hook。桌面功能由 [storage.ts](../src/core/storage.ts) 适配，可在浏览器或 `jsdom` 中使用替身验证。

| 模块 | 核心导出与算法/职责说明 |
| :--- | :--- |
| [`src/core/sspMmc.ts`](../src/core/sspMmc.ts) | **主抗遗忘调度引擎（DHP + SSP-MMC）**：<br>1. **DHP 记忆动力学**：18 个难度档位（与 FSRS `difficulty` 1..10 双射），指数遗忘函数 $p = 2^{-\Delta t / h}$，目标长期半衰期 `TARGET_LONG_TERM_HALFLIFE = 360` 天，并输出 0–100% 记忆持久度（`computeMemoryPersistence`）。<br>2. **SSP-MMC 贝尔曼最优控制**：基于 44 档对数离散半衰期网格迭代求得最优遗忘临界点 $r^*(d, h)$ 与对应间隔（`getSspMmcPolicyTable` / `lookupSspOptimalSchedule`）。<br>3. **个人记忆体质与削峰均衡**：`estimatePersonalMemoryFactor` 按追加顺序向前取最多 120 条 `stateBefore !== 'new'` 的评分日志估计 $\eta \in [0.82, 1.28]$；`balanceIntervalAcrossDays` 在 `baseDays >= 5` 时于 `[baseDays - 1, baseDays, baseDays + 1]`（$\pm 1$ 天）窗口内避开未来高负载日。<br>4. **首评定长期，重现固当日**：正常首评更新长期半衰期与跨天 `due`。点「模糊」或「忘记」后安排回炉，重复作答的日志用 `isSameDayConsolidation` 标记。评分映射遵循 `1=忘记, 2=模糊, 3=认识, 4=熟知`。 |
| [`src/core/fsrs.ts`](../src/core/fsrs.ts) | **备选开源 FSRS v4.5/v5 引擎**：采用幂律遗忘曲线 $R(t, S) = (1 + \frac{19}{81}\cdot\frac{t}{S})^{-0.5}$（`DEFAULT_W` 19 维默认权重），提供 `scheduleFSRS`、`previewAllRatings`、到期判断 `isCardDue`、假期顺延 `postponeCardDue` 及本地日期键 `toLocalDateKey`。 |
| [`src/core/markdown.ts`](../src/core/markdown.ts) | **离线富文本与矢量图渲染管道（`renderRichMarkdown`）**：<br>1. 优先识别 ```` ```svg ```` / ```` ```xml-svg ```` 矢量图围栏与多行原生 `<svg>...</svg>`，经 `DOMPurify`（`svg` + `svgFilters` 专用配置）净化后存入 `svgVault`，再保护普通围栏代码块与行内代码；<br>2. 保护行间公式（`$$...$$` / `\[...\]`）；<br>3. 保护行内公式（`$...$` / `\(...\)`）并用 `KaTeX` 离线渲染（支持公式内部直接书写 `{{cN::答案::提示}}`）；<br>4. 基于平衡括号状态机（`replaceClozeTokens`）解析 `{{cN::answer::hint}}` 生成交互式挖空占位或揭示态；<br>5. 转换 GitHub 风格提示块（`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`）并保护 `data:image/svg+xml` 与 `dmplan-media://<id>` 图片引用；<br>6. 通过 `marked`（GFM + `breaks`）渲染并收集 H1–H3 `TocItem` 目录；<br>7. 按“挖空 → 数学 → 代码”逆序还原占位符；<br>8. 调用 `DOMPurify` 白名单净化 HTML/MathML 后还原已净化的 SVG/媒体图框并写入 LRU 渲染缓存。另导出 `extractClozeItems`。 |
| [`src/core/mediaStorage.ts`](../src/core/mediaStorage.ts) | **双模本地媒体存储与 SVG 净化（`storeMediaBlob` / `resolveMediaUrl`）**：桌面端对接 `DMplanAPI.saveMedia/loadMedia`（落盘 `media/<sha256-128bit>.<ext>`），浏览器/预览模式自动回退至 `IndexedDB`（`jsdom` 回退内存 Map）；将 `dmplan-media://<id>` 解析为符合离线 CSP `img-src 'self' data: blob:` 的 `blob:` 或净化后的 `data:image/svg+xml` URL，并提供全量备份媒体打包与多选伴随图片自动改写。 |
| [`src/core/importer.ts`](../src/core/importer.ts) | **结构化导入与导出**：<br>- `parseMarkdownToStudyPack`：按 `#..###` 标题拆分为 `ReadingDocument` 与 `ReadingSection[]`，自动三路抽卡——含 `{{...}}` 段落生成 `cloze` 卡、不含显式挖空且长度 `>= 45` 字符的章节生成 `passage` 精读卡（附自检要点）、`- **术语**：解释` 结构提取概念 `cloze` 卡；<br>- `parseDelimitedCards`：兼容 CSV/TSV（支持引号转义、`<br/>` 换行还原与表头跳过）；<br>- `exportDeckToMarkdown` / `exportDeckToTSV` 与备份校验 `validateImportedDatabase`。 |
| [`src/core/analytics.ts`](../src/core/analytics.ts) | **树形统计、队列编排与看板计算**：<br>- `buildDeckTree`（含 `createsCycle` 环检测防死循环）与 `getDescendantDeckIds`；<br>- `computeDeckStats` / `computeAllDeckStatsMap`（聚合同级与子牌组今日额度、明日预计与平均保持率，默认排除 `studyExcluded` 牌组并保留 `activeTotalByDeckId` 真实卡数）；<br>- `buildStudySession` 返回有序队列及计划外卡片的 ID 集合（支持排除未选牌组与单组临时抽查），`buildStudyQueue` 仅返回队列。今日学习有五个入口，另保留内部的 `new-only` 类型；<br>- `computeStreakSummary`、`computeHeatmapGrid`（24 周）、`computeReviewForecast`（14 天，支持按已选牌组过滤）、`computeMaturityBreakdown`、`buildForgettingCurveSeries`。 |
| [`src/core/studyScope.ts`](../src/core/studyScope.ts) | **多级学习范围三态引擎**：封装 `computeDeckSelectionMap`（计算 `checked / unchecked / indeterminate` 与子章节统计）、`setDeckSubtreeStudyExcluded`（父子级联并自动同步空容器祖先）、`toggleDeckSubtreeStudyIncluded`、`selectOnlyDueDecks` 与 `shouldNewChildInheritExcluded`。 |
| [`src/core/seedData.ts`](../src/core/seedData.ts) | `createEmptyDatabase()` 返回纯净空白初始库（默认首次启动状态）；`createSeedDatabase()` 生成含 4 个牌组、11 张覆盖全部 5 题型的示例卡片（含内联 SVG 马尔可夫决策过程图像遮罩卡）与 21 天复习历史的可选演示库。 |
| [useAppUpdater.ts](../src/core/useAppUpdater.ts) | 启动检查、订阅、同版本提醒去重和更新命令。旧响应不能覆盖实时进度。 |
| [useDatabasePersistence.ts](../src/core/useDatabasePersistence.ts) | 追踪待保存修改与正在进行的写入。更新重启等待写入成功，失败时保留待重试的数据。 |
| [useThemeTransition.ts](../src/core/useThemeTransition.ts) | 维护主题切换意图并清理动画回调，加载或恢复备份时直接同步主题。 |
| [`src/core/usePomodoro.ts`](../src/core/usePomodoro.ts) | **根级常驻番茄钟 Hook**：提升至 `App.tsx` 根节点执行，确保切换标签页或进入 `StudySessionModal` 全屏复习时倒计时不中断、不重置；提供 `strictLock` 强制专注锁及 `StrictMode` 安全的单次完成事件回调。 |

### 5.1 从评分到恢复回炉

1. [学习窗口](../src/components/StudySessionModal.tsx)的 `handleRate` 根据按钮取评分值。默认 SSP-MMC 快捷键从左到右是「认识、模糊、忘记、熟知」，对应写入日志的数值依次为 3、2、1、4。[App](../src/App.tsx) 的 `handleRateCard` 更新卡片并追加 `reviewLogs`。SSP-MMC 回炉点「认识」保留原跨天计划，点「熟知」会重新计算调度。
2. [sspMmc.ts](../src/core/sspMmc.ts) 的 `nextConsolidationsLeft` 与 `consolidationSpacing` 供实时答题和日志重放共用。点「忘记」重置为两次，隔三次作答再出现。点「模糊」保留至少一次，隔四次作答再出现。「认识」或「熟知」减一次，若仍有剩余就排到队尾。队列不足时插到末尾。
3. 重新进入时，`getTodayReviewProgress` 按当前本地换日线过滤日志，按追加顺序重放。有效时间戳优先，无法解析时使用 `dateKey`。已答次数按当天全库的正式学习日志计算，跳过 `isPractice`。剩余次数和位置由日志推导，无需另存一份学习队列。重放时用最近几个待答位置追踪重叠的插入，已经错过的回炉位置按先后顺序恢复。
4. [analytics.ts](../src/core/analytics.ts) 的 `buildStudySession` 先按牌组和模式过滤，排除暂停、已标熟的卡。普通卡按根牌组配额分组，智能模式按三张到期卡配一张新卡。恢复的回炉卡按剩余间隔插入，不额外占用复习名额。「仅新卡」不加入回炉。看板将已解锁的回炉卡按卡计入待复习数，一张卡剩两次也只计一张。
5. [fsrs.ts](../src/core/fsrs.ts) 的 `isIntradayLearningStep` 识别不足一天的学习或重学步骤。同一学习日退出重进要等原定 `due`，原会话内仍按答题间隔插回。[studyClock.ts](../src/core/studyClock.ts) 每 30 秒及窗口重新聚焦、页面重新可见和换日时刷新时间。所有新建队列都先检查分钟级等待，包括计划外的练习。等待页提示原定解锁时间，到点重新进入即可。
6. 学习窗口在评分时重新读取学习日，使用同一时间戳判定是否跨日、计算调度并写入日志。正式学习换日后不再沿用上一学习日的回炉次数。
7. 撤回以相反顺序删除回炉插入和对应评分日志，只回滚该次评分修改的调度状态。笔记、批注、星标和手动标熟保留当前值。队列在定位下一题及计算间隔时跳过已标熟卡。完成页与答题页共用同一个计时起点。

#### 今日学习的五个入口

| 入口 | 选卡和评分 |
| --- | --- |
| 智能规划 `smart` | 按今日限额安排到期卡、新卡及已解锁回炉。计划清空后显示完成页。 |
| 仅复习到期卡 `review-only` | 到期卡和已解锁回炉。还有计划新卡时提示仍可新学。 |
| 长文精读专场 `passage` | 保留全部可练长文，按今日计划、今天正式评过的卡、其余卡排序。每组按到期时间排序。 |
| 星标与难点强训 `starred` | 保留全部可练卡，使用与长文相同的分组顺序。组内优先星标、曾遗忘或难度至少 7 的卡，待回炉卡按间隔恢复。 |
| 加练 `cram` | 全部可练卡，星标和难点优先。即使卡片同时在今日计划内，本次也仅记录加练。 |

长文与强训使用智能规划的同一份额度来区分计划内外，先完成正式卡及其回炉。今日任务完成后，这两个入口仍可继续练习。所有模式都排除已标熟、已暂停以及尚未到解锁时间的卡片。

计划外卡的 ID 写入本轮 `practiceIds`。评分日志标记 `isPractice: true`，保留练习时间、活跃日和累计进度。两种算法都跳过正式调度，今日已完成数、正式配额、记忆参数和待回炉间隔保持原值。加练时点「忘记」或「模糊」只在本轮插回。旧日志没有该字段时仍按原有规则读取。

### 5.2 加载、渲染与内存

- **调度计算。** SSP-MMC 建表先按难度、半衰期和候选保持率预计算状态转移，再进行贝尔曼迭代。网格使用二分查找。全局队列以牌组 ID 查找对应的根牌组，一次分配候选卡，按到期优先级排序并轮流取新卡。
- **富文本。** `StudyMarkdownTokenizer` 在渲染时兼容中文标点旁的加粗和 `6~7`、`40%~60%`、`-6~-3` 等范围。导入的 Markdown 原文保持不变。学习页复用已解析的正面 HTML，隐藏的普通挖空答案在揭晓时才解析行内格式。
- **公式批注。** [Markdown 渲染器](../src/core/markdown.ts) 从挖空替换前的 TeX 和显示方式生成公式标识。选区和高亮共用 KaTeX 可见字符的顺序，排除隐藏的 MathML 和「注」徽标。公式内的摘录附带可选的 `mathAnchor`，记录标识、同式出现序号和公式内偏移。恢复时只在对应公式内核对原文，答案遮挡时暂不显示。旧记录缺少定位信息时，按原文及上下文匹配。遇到已遮挡的公式和上下文不符的同名词时，用独立文档校对完整公式，避免将批注移到正文。原始笔记保持不变。
- **旧划线。** [domHighlighter.ts](../src/core/domHighlighter.ts) 优先匹配当前可见正文。疑似受旧排版影响的摘录才会按需重建旧版文本，结合前后文定位。每轮绘制最多建立一次临时映射，原始摘录不变。上下文不足以区分多个位置时不猜测。
- **渲染缓存。** LRU 最多 36 条。按键与结果 HTML 的 JavaScript 字符串长度合计，单条上限 524,288，总上限 2,097,152，单位为 UTF-16 码元。超大条目跳过缓存。该限额不包括 DOM、图片或整进程内存。
- **精读。** 有章节的文档在章节模式下按需加载正文。首次打开全文后，Markdown 长度不超过 65,536 个 UTF-16 码元的文档切回章节时可保留全文节点，大文档则卸载全文节点。PDF 原版视图和 3D 书架显示时跳过对应的 Markdown 正文解析。

---

## 6. 前端应用壳、UI 模块与样式系统

### 6.1 根应用壳与状态编排（[`src/App.tsx`](../src/App.tsx)）

[App](../src/App.tsx) 持有工作区数据库、页面选择、全局快捷键和学习会话。严格专注时拦截跨页导航。评分和撤回路径见上文的学习会话说明。

- **按需加载。** [DeckWorkspace](../src/components/DeckWorkspace.tsx) 负责牌组操作，[ReaderWorkspace](../src/components/ReaderWorkspace.tsx) 负责书架、划线和笔记写入。两者随对应页面加载。学习、制卡、教程和更新说明富文本也通过 `React.lazy` 与 `Suspense` 加载。
- **自动保存。** [useDatabasePersistence](../src/core/useDatabasePersistence.ts) 跳过首次读取，编辑后防抖 180 ms。隐藏窗口时主动保存，退出时立即将最新修改交给宿主。应用内重启会等正在写入的数据保存成功。发生错误时保留待保存标记，允许再次尝试。
- **主题切换。** [useThemeTransition](../src/core/useThemeTransition.ts) 只在 `startViewTransition` 的快照回调里用 `flushSync` 同步主题与图标。减少动画、接口缺失或启动过渡失败时走普通更新。连续点击时丢弃旧动画的回调。
- **后台更新。** [AppUpdaterProvider](../src/components/AppUpdater.tsx) 持有 [useAppUpdater](../src/core/useAppUpdater.ts) 的状态。进度事件只触发顶栏、[更新弹窗](../src/components/AppUpdateDialog.tsx)和已打开的设置页刷新。卸载时取消订阅。弹窗状态由 React 管理，通知去重和异步响应顺序单独记录，避免不同版本共用下载和重启操作。

**明日预计。** [今日学习](../src/components/TodayHub.tsx) 从 [`computeAllDeckStatsMap`](../src/core/analytics.ts) 的 `tomorrowPlan` 读取日期、复习数和新学数。沿用今日队列的顶层牌组范围，子牌组合并到所属顶层，逐组计算后相加。日期使用本地学习日的换日时间，包含明日换日时刻，排除后日换日时刻。

- 复习先用今天剩余额度抵扣今天到期的普通卡，包含稍后才解锁的分钟级学习步。超额部分加上已排在明日到期的卡，再取明日复习上限以内的张数。
- 新学从可学的新卡中扣掉今天剩余计划新学的卡，再取明日新学上限以内的张数。
- 暂停和标熟卡不参与。加练和同日回炉不额外消耗正式额度。回炉卡本身已排到明日的正式复习仍计一次。
- 只使用已保存的到期时间，评分、撤回和换日会刷新结果。记忆统计的 14 天图按到期日展示原始数量，未套用牌组额度，两处数字可能不同。

**今日、本轮和累计进度。** 今日目标圆环按本学习日的正式作答和剩余任务计算。答题顶栏显示本轮通关和待回炉。只有「今日学习」展示累计进度，条形图表示已复习比例，旁边的数字表示剩余张数和比例。[累计统计](../src/core/deckReviewProgress.ts) 按现有卡片的评分记录与标熟状态去重，包含未到期、超出限额和暂停的卡片。按当前归属自底向上汇总到父牌组。移动卡片后更新归属，删除卡片后不再参与统计。

### 6.2 业务视图与组件矩阵（`src/components/*.tsx`）

| 组件文件 | 职责边界 |
| :--- | :--- |
| [`Sidebar.tsx`](../src/components/Sidebar.tsx) | 定义 `NavTab`（10 视图），渲染左侧导航栏、DOM 测量滑动高亮指示器、左上角品牌关于入口、可展开多级牌组快捷树与待复习徽标、底部连续打卡入口与主题切换开关 |
| [`TodayHub.tsx`](../src/components/TodayHub.tsx) | 今日学习中心：KPI 动态数字、明日预计、学习模式选择器（`smart`/`review-only`/`passage`/`starred`/`cram`）、完成度 SVG 圆环、各牌组快速开始卡片与按优先级排序着色的今日任务清单 |
| [`DecksView.tsx`](../src/components/DecksView.tsx) | 牌组树管理器、多维度搜索/题型/状态筛选、卡片详情预览、新建/子牌组配置对话框（每日新卡/复习上限与目标保持率）、标熟/暂停/标星切换及 `.md`/`.tsv` 导出 |
| [StudyDeckProgress.tsx](../src/components/StudyDeckProgress.tsx) | 「今日学习」圆环下展示全库累计进度，牌组卡展示父组进度，可展开查看多级子牌组。答题和完成页不显示累计进度。 |
| [`StudySessionModal.tsx`](../src/components/StudySessionModal.tsx) | 全屏沉浸式复习弹窗：自动区分常规闪卡居中布局（`860px`）与 `passage` 双栏学术阅读+粘性 TOC 布局（`1180px`/`1340px`）；支持交互式挖空、图片遮罩点击/全显、选择题即时判分、划词抽卡、`忘记`/`模糊` 当日重现队列插入、`Ctrl+Z` 撤销、快捷键（`Space`/`1-4`）及独立计时组件。撤回记录用链表保存卡片快照、评分和队列插入位置，避免每次评分都保留整份队列 |
| [`ReaderStudio.tsx`](../src/components/ReaderStudio.tsx) | 三栏式 README / 长文渐进精读工作台：左侧支持书架文件夹分组收纳、流畅折叠动画、文件夹/书名双向搜索及一键按学科归档；中间按需切换章节与全文；右侧实时目录（TOC）与文本划词一键生成挖空闪卡 |
| [`CardEditorStudio.tsx`](../src/components/CardEditorStudio.tsx) | 制卡与导入工作室（滑动指示器三子页）：`create`（支持 5 种题型编辑器、SVG 矢量图模板、题干/解析配图按钮与剪贴板截图粘贴/拖拽入库、图片遮罩绘制与右侧实时预览）、`import`（Markdown/TSV 粘贴或含伴随图片的本地多文件导入预览）、`agent`（挂载 `AgentOrganizePanel`） |
| [`AgentOrganizePanel.tsx`](../src/components/AgentOrganizePanel.tsx) | AI 一键制卡面板：通过 Vite `?raw` 编译期嵌入单文件自包含版 [`docs/skills/dmplan-card-maker/SKILL.md`](./skills/dmplan-card-maker/SKILL.md)（内含完整导入语法规范、公式/挖空规则、TSV 规范与标准范本）及 [`examples/sample-study-pack.md`](./skills/dmplan-card-maker/examples/sample-study-pack.md)；支持一键拉起 4 个网页 AI（ChatGPT / Claude / Grok / DeepSeek）与 8 款本地 Coding Agent（Codex / Claude Desktop / Claude Code / Cursor / Devin / GitHub Copilot / OpenCode / Qoder）深链，或导出/预览离线 `SKILL.md` |
| [`StatsView.tsx`](../src/components/StatsView.tsx) | 记忆科学统计看板：4 项核心 KPI、24 周学习热力图、DHP/FSRS 记忆曲线与最优保持率区间对比图（含经验复习散点）、14 天待复习负荷预测柱图及 5 阶持久度分层 |
| [`PlannerDatePicker.tsx`](../src/components/PlannerDatePicker.tsx) | 视口自适应悬浮 6×7 月历日期选择器（含今天/明天/后天快捷胶囊与当日待办/已完成状态圆点） |
| [`PlannerFocusView.tsx`](../src/components/PlannerFocusView.tsx) | 当日学习任务清单（严格按所选日期过滤、勾选弹性打勾+划线划过+FLIP 顺滑重排）、同步根级 `usePomodoro` 计时器（含全屏强制专注锁遮罩与紧急放弃确认弹窗）、假期顺延与近期专注记录 |
| [`TaskPriority.tsx`](../src/components/TaskPriority.tsx) | 任务优先级共享模块：`PRIORITY_META`（高优先级=玫红 `again`、中优先级=琥珀 `hard`、常规=中性灰）、`sortTasksByPriority` 稳定排序、`TaskPriorityBadge` 彩色徽章、`TaskPriorityStripe` 左侧色条与 `TaskPriorityPicker` 分段选择器，供 `PlannerFocusView` 与 `TodayHub` 复用 |
| [`CheckInCalendarView.tsx`](../src/components/CheckInCalendarView.tsx) | 周一为首的月度打卡日历，汇总 `reviewLogs` 与 `focusSessions`，点击任意日期可查看当日复习与专注明细 |
| [`TutorialView.tsx`](../src/components/TutorialView.tsx) | 6 步交互式图形新手教程：以交互图例演示“牌组-卡片树”、5 大题型线框图、挖空与 KaTeX、四档评分与曲线、长文划词与打卡，并支持完成后自动收起侧边栏教程入口 |
| [`AboutStarfieldView.tsx`](../src/components/AboutStarfieldView.tsx) | 全屏 60fps 深空银河关于页：静态天空层（银河漫射光、暖色银心、数千颗尘埃星、暗尘带与星云，固定种子按尺寸预渲染一次）经 CSS `transform` 缓慢旋转；动态层以预烘焙精灵绘制按 O→M 光谱着色的闪烁恒星（亮星带衍射十字芒）、鼠标视差与邻近星座连线、带火花拖尾的流星；尊重 `prefers-reduced-motion`，支持 `Esc` 返回上一工作区标签并提供仓库与 Releases 外链跳转 |
| [`SettingsDataView.tsx`](../src/components/SettingsDataView.tsx) | 主题/字号/精读宽度/调度算法（SSP-MMC vs FSRS）/自动番茄钟/快捷键/教程入口开关；打开 OS 数据目录、导出/导入 `.dmplan.json` 备份、加载演示数据或清空；应用内自动更新状态、进度条、镜像开关与自定义 `https://` 加速前缀配置 |
| [`RichContent.tsx`](../src/components/RichContent.tsx) | 围绕 `renderRichMarkdown` 的记忆化组件，代理点击 `[data-cloze-key]` 切换挖空答案、异步水合 `img[data-dmplan-media]` 本地图库资源，并支持点击任意 SVG/配图弹出全屏高清放大镜（Lightbox） |
| [`AnimatedNumber.tsx`](../src/components/AnimatedNumber.tsx) | 基于 `requestAnimationFrame` 三次缓出动画的数字递增展示组件 |

### 6.3 UI 基础原语、样式系统与安全策略

- **shadcn/ui 原语（`src/components/ui/` 共 19 个文件）**：`alert.tsx`、`badge.tsx`、`button.tsx`、`card.tsx`、`checkbox.tsx`、`dialog.tsx`、`empty.tsx`、`field.tsx`、`input.tsx`、`kbd.tsx`、`label.tsx`、`native-select.tsx`、`progress.tsx`、`scroll-area.tsx`、`separator.tsx`、`switch.tsx`、`tabs.tsx`、`textarea.tsx`、`tooltip.tsx`，配合 [`src/lib/utils.ts`](../src/lib/utils.ts) 导出的 `cn()`（`clsx` + `tailwind-merge`）统一组合样式。
- **样式分层（[`src/styles/globals.css`](../src/styles/globals.css)、[`src/styles/app.css`](../src/styles/app.css)）**：
  - `globals.css` 导入 Tailwind v4 与 `tw-animate-css`，将 `app.css` 置入 `layer(components)` 以确保原子工具类优先级最高；定义 `@custom-variant dark`（匹配 `[data-theme='dark']`）、`[data-font-scale]` 与四档记忆评分语义色（`--again` / `--hard` / `--good` / `--easy`）。
  - `app.css` 集中维护 30 个命名 `@keyframes` 动效（其中 22 个核心动效由 E2E 套件校验，如 `title-in`、`fade-in`、`rise-in`、`pop-in`、`card-in-forward`、`cloze-reveal` 等）、`.dmplan-prose` 学术长文与代码块排版、GitHub Callouts、图片遮罩层及热力图样式。
- **严格离线 CSP（[`index.html`](../index.html)）**：声明 `default-src 'self' data: blob:; connect-src 'self' https://api.github.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob:; font-src 'self' data:; script-src 'self';`，禁止任何远程脚本或内联 `<script>` 执行，同时允许浏览器预览模式下安全请求 GitHub Releases API 检查更新；所有 KaTeX 字体与核心样式均随 Vite 打包离线分发。

---

## 7. 脚本、打包与多层测试体系

### 7.1 自动化脚本与桌面配置概览

| 路径 | 职责概要（详细参数与步骤见 [`build-and-packaging.md`](./build-and-packaging.md)） |
| :--- | :--- |
| [`scripts/build-windows.ps1`](../scripts/build-windows.ps1) | Windows 完整验证流水线：运行 Vitest → `go test` → `pnpm run build:win` → `DMplan.exe --smoke-test` |
| [`scripts/pack_linux_deb.py`](../scripts/pack_linux_deb.py) | 修复交叉编译 Linux `.deb`/`.tar.gz` 的 `0755` 可执行权限、验证 ELF64 (`purego`) / `md5sums` / WebKitGTK 依赖，并调用 `cmd/resign-update` 重签更新清单（附 `-drop-deltas`） |
| [`scripts/stage-release.mjs`](../scripts/stage-release.mjs) | 对应 `pnpm run dist:stage` / `pnpm run dist:all`，按平台归档安装包与签名更新文件到 `dist-release/{windows,linux}` 并调用 `cmd/resign-update -verify` 验签 |
| [`scripts/build-ubuntu.sh`](../scripts/build-ubuntu.sh) | Ubuntu 本机原生构建：安装依赖、运行前后端全量测试并执行 `pnpm run build:linux` |
| [`scripts/run-ubuntu.sh`](../scripts/run-ubuntu.sh) | Ubuntu 快速启动入口（缺少 `build/linux-amd64/dmplan` 时自动触发构建） |
| [`scripts/install-ubuntu.sh`](../scripts/install-ubuntu.sh) | 将 `512x512.png` 图标与实例化后的 [`packaging/linux/dmplan.desktop`](../packaging/linux/dmplan.desktop) 注册到当前用户桌面菜单 |
| [`scripts/generate_icons.py`](../scripts/generate_icons.py) | 零外部依赖生成 `build/icon.ico`、`build/icon.png` 及多尺寸 `build/icons/*.png` |

### 7.2 四层自动化验证矩阵

| 测试层 | 文件与覆盖范围 | 执行命令 |
| :--- | :--- | :--- |
| **1. TypeScript 静态类型检查** | 全量 `src/` 与 `tests/` 严格类型校验 | `pnpm run typecheck` |
| **2. 前端 Vitest 单元与 UI 集成测试** | [`tests/core.test.ts`](../tests/core.test.ts)（FSRS、Markdown/KaTeX/Cloze、导入导出、分析、SSP-MMC、存储/IPC 与边界测试）<br>[`tests/markdown.test.ts`](../tests/markdown.test.ts)（中文排版、导入与缓存）<br>[`tests/formulaHighlights.test.ts`](../tests/formulaHighlights.test.ts)（公式选区、重复符号和挖空恢复）<br>[`tests/studyPerformance.test.ts`](../tests/studyPerformance.test.ts)（策略表、日志和队列结果等价性）<br>[`tests/reviewRecovery.test.tsx`](../tests/reviewRecovery.test.tsx)（加练、换日、FSRS 等待与多卡重叠）<br>[学习模式](../tests/studyModes.test.ts)、[累计统计](../tests/deckReviewProgress.test.ts)、[今日学习界面](../tests/studyDeckProgress.test.tsx)<br>[`tests/ui.test.tsx`](../tests/ui.test.tsx)（`jsdom` 工作台、回炉、撤回与长文交互） | `pnpm test` |
| **3. Go 后端与宿主单元测试** | [`main_test.go`](../main_test.go)（导航协议拦截）<br>[`internal/store/store_test.go`](../internal/store/store_test.go)（原子写入、`.bak` 恢复、Windows 锁回退、日快照）<br>[`internal/app/service_test.go`](../internal/app/service_test.go)（17 个 IPC 方法、本地媒体去重与相对图片自动入库、对话框、GitHub API、外链白名单）<br>[`internal/app/updater_test.go`](../internal/app/updater_test.go)（镜像前缀、HTML 拒绝、看门狗、下载/取消/重启状态机） | Windows PowerShell:<br>`$env:CGO_ENABLED="0"; go test -count=1 ./...`<br>Linux Bash:<br>`CGO_ENABLED=0 go test -count=1 ./...` |
| **4. Node E2E 交付物与规范套件** | [`tests/e2e/run-e2e.mjs`](../tests/e2e/run-e2e.mjs) + [`self-test.mjs`](../tests/e2e/self-test.mjs) + [`lib/helpers.mjs`](../tests/e2e/lib/helpers.mjs) + `tiers/tier1..4.mjs`（校验仓库规范、二进制格式、CSP、22 个核心 keyframes、KaTeX 字体与文档链接/路径/指令一致性） | 自检夹具：`node tests/e2e/run-e2e.mjs --self-test`<br>列出用例：`node tests/e2e/run-e2e.mjs --list`<br>完整交付验证：`node tests/e2e/run-e2e.mjs --tier all` |
