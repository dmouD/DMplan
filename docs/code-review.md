# DMplan 人工代码审查指南

第一次审查可以从一张卡开始。先写下「点忘记，答两张别的卡，退出重开，再答几张会看到它」，再去代码里核对答案。这样能发现「卡还在，但顺序、次数或到期时间错了」这类问题。

审查 1.1.7 时，先用下文的「明日预计」例子手算一次，再对照[自动测试](../tests/tomorrowPlan.test.tsx)。[1.1.6 审查记录](./reviews/1.1.6.md) 保留了回炉、撤回评分和旧批注等问题的复现步骤。

## 1. 确认要审查的文件

在 VS Code 打开仓库根目录，按 `Ctrl+Shift+G` 打开源代码管理。点文件看差异，左边是原内容，右边是变更。若同时有「暂存的更改」和「更改」，分别查看两组。标记为 `U` 的新文件要打开全文。

在仓库根目录的 PowerShell 中可以一次查看本地分支相对 `main` 的全部已跟踪改动，包括当前还没提交的内容。

```powershell
git status --short --branch
$base = git merge-base main HEAD
git diff --stat $base
git diff --check $base
git diff $base -- src/components/TodayHub.tsx src/core/analytics.ts tests/tomorrowPlan.test.tsx
git diff $base -- src/core/sspMmc.ts src/core/analytics.ts src/components/StudySessionModal.tsx src/App.tsx
git diff $base -- src/core/useAppUpdater.ts src/core/useDatabasePersistence.ts src/core/useThemeTransition.ts
git ls-files --others --exclude-standard
```

按 `q` 退出 Git 的分页视图。`git diff main...HEAD` 只比较提交，当前改动尚未提交时可能没有输出。上面的 `git diff` 也不会列出未跟踪文件，因此要单独看最后一条的结果。提交前请确认 [明日预计测试](../tests/tomorrowPlan.test.tsx) 已包含在变更中。

## 2. 沿一次操作读代码

在 VS Code 按 `Ctrl+Shift+F` 搜索下表中的函数名，按 `F12` 转到定义，按 `Shift+F12` 看调用处。每次跟踪一行，先看输入和返回值，再看它写了哪些数据，最后对照测试。

| 场景 | 从哪里开始读 | 要回答的问题 |
| --- | --- | --- |
| 点评分按钮 | [StudySessionModal](../src/components/StudySessionModal.tsx) 的 `handleRate` → [App](../src/App.tsx) 的 `handleRateCard` → [SSP-MMC](../src/core/sspMmc.ts) 或 [FSRS](../src/core/fsrs.ts) | 评分值与键盘数字是否混淆？谁改了到期时间 `due`？谁追加了评分日志？ |
| 退出再进入 | [App](../src/App.tsx) 的 `handleStartSession` → [analytics](../src/core/analytics.ts) 的 `buildStudySession` → [sspMmc](../src/core/sspMmc.ts) 的 `getTodayReviewProgress` | 用同一批日志恢复后，次数、位置和可复习时间是否与退出前一致？队列空了还会执行什么？ |
| 明日预计 | [今日学习](../src/components/TodayHub.tsx) → [统计](../src/core/analytics.ts) 的 `computeAllDeckStatsMap` → [学习日边界](../src/core/fsrs.ts) | 今天剩余额度扣了几张？子牌组是否重复计入？明日复习和新学是否分别受限？ |
| 牌组学习范围 | [学习范围引擎](../src/core/studyScope.ts) → [范围弹窗](../src/components/StudyScopeDialog.tsx) → [队列与统计](../src/core/analytics.ts) | 未选中的牌组和子章节是否从待复习/明日预计/累计进度/14 天预测/全库顺延及 5 种全局学习模式中全部排除？知识牌组是否仍支持临时单学抽查？ |
| 累计复习进度 | [今日学习](../src/components/TodayHub.tsx) → [统计](../src/core/deckReviewProgress.ts) → [进度条](../src/components/StudyDeckProgress.tsx) | 父牌组是否汇总所有子牌组？暂停、标熟和未到期卡是否仍在分母里？回炉是否重复累计？ |
| 独立加练 | [选卡](../src/core/analytics.ts) 的 `practiceIds` → [本轮回炉](../src/components/StudySessionModal.tsx) → [评分](../src/App.tsx) 的 `isPractice` | 混合队列中计划内卡是否先完成？计划外卡的 `fsrs` 对象、今日额度和正式回炉是否保持原值？ |
| 撤回评分 | [StudySessionModal](../src/components/StudySessionModal.tsx) 的 `handleUndo` → [App](../src/App.tsx) 的 `handleUndoRating` | 是否只撤回目标日志、调度字段和插入的那次回炉？后来写的笔记、星标和标熟状态还在吗？ |
| Markdown 与旧批注 | [importer](../src/core/importer.ts) → [markdown](../src/core/markdown.ts) → [RichContent](../src/components/RichContent.tsx) → [domHighlighter](../src/core/domHighlighter.ts) | 先对照导入原文、可见正文和批注摘录 `quote`。哪一步开始不一致？ |
| 更新进度与提醒 | [useAppUpdater](../src/core/useAppUpdater.ts) 的 `onProgress` → [顶栏](../src/components/AppUpdater.tsx)和[弹窗](../src/components/AppUpdateDialog.tsx) | 卸载时是否退订？同一版本会重复提醒吗？旧响应能否覆盖就绪事件？切换目标版本后还能重启旧版吗？ |
| 重启前保存 | [useAppUpdater](../src/core/useAppUpdater.ts) 的 `relaunch` → [useDatabasePersistence](../src/core/useDatabasePersistence.ts) 的 `flushPendingSave` | 保存已经发出时会不会提前重启？写入失败后能否保留修改并再次保存？ |
| 明暗主题 | [useThemeTransition](../src/core/useThemeTransition.ts) 的 `applyThemeSmoothly` → 快照回调、超时与清理 | `flushSync` 是否只在过渡回调中运行？连续切换时最后一次选择、图标、页面和保存结果是否一致？ |
| 加载与内存 | [App](../src/App.tsx) 的 `React.lazy` → [ReaderStudio](../src/components/ReaderStudio.tsx) 的 `fullText` → [markdown](../src/core/markdown.ts) 的缓存 | 初始页加载了什么？切回章节后，大文档的全文节点是否释放？重复操作后保留的对象是否持续增长？ |

**手算一遍回炉顺序。** 在默认 SSP-MMC 下，按出题顺序将六张新卡记作 A 至 F。A 点「忘记」，B、C 点「认识」，退出再进入智能学习。若没有其他卡穿插，此时待答顺序为 D、A、E、F。D 点「认识」，接着给首次回炉的 A 点「认识」。A 还剩一次，排到队尾。此时再退出重进，预期是 E、F、A。若 A 最初点的是「模糊」，答完 B、C 后还需隔两张，顺序应为 D、E、A、F。

## 3. 在独立测试环境里试用

首次准备环境见[打包指南](./build-and-packaging.md)。在项目根目录运行下面的命令，用浏览器新建一个空白的隐私窗口打开终端显示的本地地址。浏览器模式使用站点存储，保留同一个窗口以便刷新后继续测试。只录入虚构卡片，避免在日常资料库试验撤回或覆盖导入。

```powershell
pnpm run dev
```

1. **回炉与撤回。** 用一个只有六张新卡的牌组跑上面的例子。分别试「退出本轮」和刷新页面。观察题目、待回炉数、通关进度及牌组待复习数。在同一轮答完两张后连续撤回两次，检查是否多出同一张卡。退出重开后只恢复待回炉卡，撤回历史保留在原会话内。
2. **FSRS。** 使用只有一张新卡的空白测试库，在「数据与设置」切换算法。给它点「忘记」并退出。评分满 5 分钟前后分别进入「仅复习到期卡」和「智能规划」，检查是否提前出现或重复入队。看板定时刷新可能相差约 30 秒。跨日场景用固定时间测试，避免修改系统时钟。
3. **Markdown。** 新建填空挖空题，输入下方样例。在制卡预览和学习页分别核对。只有术语加粗，两个数字范围都可见，只有「删去」带删除线。点击「指令」应显示「取数」，公式仍正常。

```markdown
1. **网络操作系统（NOS）**的本质是资源共享。
2. **分布式操作系统（DOS）**的本质是统一。

执行阶段（步 6~7），随后在步 8~9 出现关键分叉。
{{c1::取数::指令}}  ~~删去~~  $x^2$
```

**公式内写想法。** 在长文精读卡里粘贴下列示例。揭晓答案，选中分子里的绿色 `IC` 并点「写想法」。保存后仅分子中的两个字母应高亮，正文里的 `IC` 和右侧 `CPI` 保持原样，分数线与各项位置不变。点「注」核对内容，再退出重进。遮住答案时正文不应出现这个标记，再次揭晓后批注应回到分子。旧版批注与重复公式用[公式批注测试](../tests/formulaHighlights.test.ts)复核。

```markdown
设程序包含指令条数为 $\mathrm{IC}$，计算 CPU 执行时间。

$$\mathrm{CPU}\text{ 执行时间} = {{c1::\frac{\mathrm{IC}\times\mathrm{CPI}}{f}::核心公式}}$$
```

**分母挖空与表格。** 在空白测试库导入下列内容，在制卡预览和学习页分别点击分母。分数线应一直可见，分母从「填空」变为 `1+8+2`，正文中的两处提示仍然遮挡。表格始终有三列，第二列居中、第三列靠右。缩窄窗口时可在表格内左右滚动。

```markdown
### 专项挖空：串行异步通信

1 位 {{c1::低::起始位电平极性}} 起始位、8 位数据位和 2 位 {{c2::高::终止位电平极性}} 终止位，线路波特率为 110 bps。

$$R_{\text{有效}} = 110 \times \frac{8}{{c3::1+8+2}} = 80\text{ bps}$$

| 参数 | 表达式 | 数值 |
| :--- | :---: | ---: |
| 绝对值 | $|x|$ | 8 |
| 代码 | `a\|b` | 2 |
| 比值 | $$\frac{{c4::8::分子}}{{c5::11::分母}}$$ | 0.727 |
```

**快速评分。** 在独立的 8 张新卡上，前 4 张评「认识」，后 4 张评「模糊」。尝试同时按评分键和点击按钮。第 8 张评分后应显示「本轮通关 4 / 8」「待回炉 4」，进度为 50%。回炉时全部评「认识」，完成后按 Z 撤回应回到「7 / 8」「待回炉 1」。重评后共 8 张通关，保存 8 条首答和 4 条回炉记录。对应[连续操作测试](../tests/reviewBurst.test.tsx)和[双算法保存测试](../tests/reviewRecovery.test.tsx)。

**明日预计。** 用测试数据核对「今日学习」四项数字下方的日期和两项张数。可以运行 `pnpm exec vitest run tests/tomorrowPlan.test.tsx` 检查换日、撤回和回炉。

1. 只放一个顶层牌组，复习上限 10 张，已复习 4 张，仍有 9 张到期，另有 5 张明日到期。今天可再复习 6 张，余下 3 张加上明日到期的 5 张，预计复习 8 张。
2. 新学上限 5 张，已新学 2 张，还有 7 张未学。今天再学 3 张，预计明日新学 4 张。
3. 再加 5 张明日到期卡和一个空牌组。预计复习最多 10 张，空牌组的空余额度不转给其他牌组。只加练一轮再退出，两项预计都应保持不变。
4. 当天任务完成后检查两项预计仍可见。调整换日时间，核对日期随学习日切换。复习数只包含已知到期安排和超额积压，实际评分改变到期安排时应同步更新。

**累计复习进度。** 准备 100 张卡，其中 30 张已有评分。打开「今日学习」，看圆环下面的全库进度，展开「我的牌组队列」中的「子牌组进度」。复习 5 张旧卡，退出后仍应显示已复习 30 张、剩余 70 张（70%）。首次复习另外 5 张再返回，应剩 65 张（65%）。试一次撤回首次评分并退出，预期剩 66 张。答题和完成页都不应出现累计进度栏。

**五个入口。** 让今日额度用完，保留至少一张未到期长文和一张星标卡。逐个选择模式并点开始。

| 入口 | 人工核对 |
| --- | --- |
| 智能规划、仅复习到期卡 | 显示「已完成今日的复习和学习」。同样检查顶栏「开始学习」和「开始本组」，避免空队列自动进入加练。 |
| 长文精读专场、星标与难点强训 | 今日完成后仍能练习。再用有今日任务的牌组复测，先出计划内卡，随后优先练今天已复习的卡。计划外卡显示「加练」提示。 |
| 加练 | 从全部可练卡开始，优先星标和难点。点「忘记」后本轮出现待回炉，退出后该回炉消失。重新进入智能规划仍应显示完成页。 |

分别用 SSP-MMC 和 FSRS 试一次加练。检查加练「熟知」前后的正式到期时间，另用一张正式回炉卡验证加练不会抵扣剩余次数。FSRS 尚未解锁时，五个入口都不能提前出题。可对照[队列测试](../tests/studyModes.test.ts)、[学习恢复测试](../tests/reviewRecovery.test.tsx)及[进度测试](../tests/studyDeckProgress.test.tsx)。

**复核根组件拆分。** 在测试库里快速切换两次主题，刷新后检查颜色与图标。打开牌组并移动一张卡，再到精读页写一条笔记，切换标签后回来核对。设置系统减少动态效果后再切换主题。订阅、下载乱序和保存失败用下一节的模拟桌面接口测试复现，无需实际下载更新或破坏磁盘权限。

**长文与内存。** 用相同的测试文档分别打开章节、全文，再切回章节。重复 5 次。在浏览器开发者工具的「性能」与「内存」面板，比较每轮切换耗时、回收后的堆大小及残留的全文节点。保持文档、设备、构建模式一致，首次打开和再次打开分开记录。入口脚本体积不能代表运行时内存占用。

## 4. 用测试复核判断

另开一个 PowerShell 终端，在项目根目录逐条运行。第一组方便定位具体功能，第二组在给出审查结论前运行。

```powershell
pnpm exec vitest run tests/core.test.ts -t "resumes"
pnpm exec vitest run tests/markdown.test.ts tests/formulaHighlights.test.ts tests/studyPerformance.test.ts
pnpm exec vitest run tests/reviewRecovery.test.tsx tests/studyDeckProgress.test.tsx
pnpm exec vitest run tests/studyModes.test.ts tests/deckReviewProgress.test.ts tests/studyScope.test.tsx
pnpm exec vitest run tests/appUpdater.test.tsx tests/updateRelaunch.test.tsx tests/themeTransition.test.tsx
pnpm exec vitest run tests/ui.test.tsx -t "resumes pending consolidation|keeps later notes|skips mastered cards|retains fractional seconds"
```

```powershell
pnpm run typecheck
pnpm exec vitest run --maxWorkers=2 --minWorkers=1
$env:CGO_ENABLED = '0'
go test -count=1 ./...
```

核实测试确实执行了预期用例。某个函数返回空队列的断言通过了，还要查看调用者是否又切换了模式。遇到未覆盖的问题，先记录能让旧代码失败的输入和预期结果。打包命令会重建归档目录，日常审查不需要运行。

## 5. 给出可以复核的意见

每个问题写明「位置、前置条件、操作、实际结果、期望结果、影响、验证用例」。区分旧版同样存在的问题和本次新增的回归。若有 PR，在 **Files changed** 对应行留下意见。按[仓库贡献规则](../AGENTS.md)通过功能分支提交 PR。

> 修复前的审查示例 · 请求修改 · `App.tsx / handleUndoRating`
>
> 一张独立长文卡点「忘记」后，回炉时加星并写笔记，再撤回上一笔评分。星标和笔记也被还原。请限定撤回所影响的字段，并用保存后重新加载的断言证明笔记和星标仍在。

存在可复现的数据丢失、无法完成学习或关键兼容问题时，建议先请求修改。修复后用同一组输入复测，再决定是否通过。
