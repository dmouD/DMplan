import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CalendarDays,
  CheckCircle2,
  Compass,
  Flame,
  Highlighter,
  Layers,
  Pause,
  Play,
  PlusCircle,
  RotateCcw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { NavTab } from './Sidebar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Kbd } from '@/components/ui/kbd';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface TutorialViewProps {
  onNavigate: (tab: NavTab) => void;
  onStartStudy: () => void;
}

interface TutorialStepMeta {
  id: number;
  badge: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}

const TUTORIAL_STEPS: TutorialStepMeta[] = [
  {
    id: 0,
    badge: 'STEP 01',
    title: '五题型极速制卡与挖空',
    subtitle: '支持问答、Cloze 挖空、多选、图片遮罩与离线 LaTeX 公式',
    icon: <PlusCircle className="size-4" />,
  },
  {
    id: 1,
    badge: 'STEP 02',
    title: '四档反馈与半衰期跃迁',
    subtitle: 'SSP-MMC 贝尔曼最优规划 + 当日模糊/忘记短时回炉闭环',
    icon: <BrainCircuit className="size-4" />,
  },
  {
    id: 2,
    badge: 'STEP 03',
    title: 'README 渐进精读与划词',
    subtitle: '宽屏章节阅读，鼠标划选重点语句一键转化为抗遗忘挖空卡',
    icon: <BookOpen className="size-4" />,
  },
  {
    id: 3,
    badge: 'STEP 04',
    title: '打卡日历与跨端离线同步',
    subtitle: '每日复习自动点亮日历连签，.dmplan.json 无损跨系统迁移',
    icon: <CalendarDays className="size-4" />,
  },
];

export const TutorialView: React.FC<TutorialViewProps> = ({
  onNavigate,
  onStartStudy,
}) => {
  const [activeStep, setActiveStep] = useState<number>(0);
  const [frame, setFrame] = useState<number>(0); // 0..3 sub-animation beat per step
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [autoAdvanceSteps, setAutoAdvanceSteps] = useState<boolean>(false);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setFrame((prev) => {
        if (prev < 3) return prev + 1;
        if (autoAdvanceSteps) {
          setActiveStep((s) => (s + 1) % TUTORIAL_STEPS.length);
        }
        return 0;
      });
    }, 1350);
    return () => window.clearInterval(timer);
  }, [isPlaying, autoAdvanceSteps]);

  const handleSelectStep = (idx: number) => {
    setActiveStep(idx);
    setFrame(0);
  };

  const handleReplay = () => {
    setFrame(0);
    setIsPlaying(true);
  };

  const frameProgressPct = ((frame + 1) / 4) * 100;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
      {/* Top Banner */}
      <Card className="overflow-hidden border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-card">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Badge variant="soft" className="gap-1">
                <Compass className="size-3.5" />
                <span>交互式动态使用指南</span>
              </Badge>
              <span className="text-xs text-muted-foreground">
                可在「数据与设置」中随时隐藏左侧导航栏的教程入口
              </span>
            </div>
            <CardTitle className="text-xl font-extrabold tracking-tight">
              3 分钟上手 DMplan 抗遗忘学习与渐进精读闭环
            </CardTitle>
            <CardDescription className="max-w-2xl">
              点击下方任意步骤切换实时交互动画演示，直观了解从「制卡/导入」到「贝尔曼最优间隔复习」的全流程操作。
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAutoAdvanceSteps((v) => !v)}
            >
              <Sparkles className="size-3.5 text-primary" />
              <span>{autoAdvanceSteps ? '四步连播：开启' : '单步循环演示'}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsPlaying((p) => !p)}
            >
              {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              <span>{isPlaying ? '暂停动画' : '继续播放'}</span>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={handleReplay}>
              <RotateCcw className="size-3.5" />
              <span>重播</span>
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Step Selector Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TUTORIAL_STEPS.map((step, idx) => {
          const isCurrent = activeStep === idx;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => handleSelectStep(idx)}
              className={cn(
                'relative flex flex-col justify-between overflow-hidden rounded-xl border p-4 text-left transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isCurrent
                  ? 'border-primary bg-primary/[0.08] shadow-sm'
                  : 'border-border bg-card hover:border-primary/35 hover:bg-accent/40'
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'text-[11px] font-extrabold tracking-wider uppercase',
                      isCurrent ? 'text-primary' : 'text-muted-foreground'
                    )}
                  >
                    {step.badge}
                  </span>
                  <span
                    className={cn(
                      'rounded-md p-1.5 transition-colors',
                      isCurrent
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {step.icon}
                  </span>
                </div>
                <div className="mt-2 text-sm font-bold text-foreground">{step.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {step.subtitle}
                </p>
              </div>

              {isCurrent && (
                <div className="mt-3">
                  <Progress value={frameProgressPct} className="h-1" />
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Live Animated Demonstration Stage */}
      <Card className="overflow-hidden">
        <CardContent className="p-6 md:p-8">
          {/* STAGE 0: Card Creation & Cloze Animation */}
          {activeStep === 0 && (
            <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.15fr]">
              <div className="space-y-4">
                <Badge variant="soft">动态演示 · 制卡与挖空语法</Badge>
                <h3 className="text-xl font-extrabold tracking-tight">
                  选中重点按一下挖空，自动生成高颜值复习闪卡
                </h3>
                <ul className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      在编辑器中选中任意概念点击<strong>「挖空选中词」</strong>，自动包裹为{' '}
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-brand-ink">
                        {'{{c1::关键结论}}'}
                      </code>
                      。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      内置<strong>全离线 KaTeX 数学引擎</strong>，行内{' '}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">$...$</code>{' '}
                      与独立公式块无需联网即可高清排版。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      上传架构图或解剖图后，鼠标<strong>拖拽画框</strong>即可制作图片遮罩记忆卡。
                    </span>
                  </li>
                </ul>
                <div className="pt-2">
                  <Button type="button" onClick={() => onNavigate('editor')}>
                    <PlusCircle className="size-4" />
                    <span>前往富文本制卡器试试</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              </div>

              {/* Animated Mock Editor -> Live Card Preview */}
              <div className="relative rounded-2xl border bg-subtle p-5 shadow-inner">
                <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">
                    实时动画预览（阶段 {frame + 1}/4）
                  </span>
                  <Badge variant="outline">
                    {frame === 0 && '1. 输入题干与公式'}
                    {frame === 1 && '2. 一键添加 Cloze 挖空'}
                    {frame === 2 && '3. 复习态自动隐藏答案'}
                    {frame === 3 && '4. 揭晓答案高亮展示'}
                  </Badge>
                </div>

                {/* Simulated Source Box */}
                <div className="rounded-xl border bg-card p-3.5 font-mono text-xs leading-relaxed shadow-xs transition-all duration-300">
                  <div className="mb-1.5 text-[11px] font-sans font-semibold text-muted-foreground">
                    正面 Markdown 源码
                  </div>
                  <div className="text-foreground">
                    记忆衰减方程满足半衰期幂律：当经过时间 Δt = h 时，召回概率为{' '}
                    <span
                      className={cn(
                        'inline-block rounded px-1 py-0.5 transition-all duration-300',
                        frame >= 1
                          ? 'bg-primary/15 font-bold text-brand-ink ring-1 ring-primary/40'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      )}
                    >
                      {frame === 0 ? '50%（即 p = 0.5）' : '{{c1::50%（即 p = 0.5）::核心定义}}'}
                    </span>
                    <span className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-primary align-middle" />
                  </div>
                </div>

                {/* Animated Arrow Connector */}
                <div className="my-3 flex justify-center">
                  <div
                    className={cn(
                      'rounded-full border bg-card px-3 py-1 text-[11px] font-semibold transition-all duration-300',
                      frame >= 2
                        ? 'scale-105 border-primary/50 text-primary shadow-xs'
                        : 'text-muted-foreground'
                    )}
                  >
                    ↓ 实时渲染为复习闪卡
                  </div>
                </div>

                {/* Simulated Rendered Flashcard */}
                <div className="rounded-xl border bg-card p-4 shadow-sm transition-all duration-300">
                  <div className="mb-2 flex items-center justify-between">
                    <Badge variant="secondary">填空挖空题</Badge>
                    <span className="text-[11px] text-muted-foreground">KaTeX 离线公式已就绪</span>
                  </div>
                  <div className="text-sm leading-relaxed text-foreground">
                    记忆衰减方程满足半衰期幂律：当经过时间 Δt = h 时，召回概率为{' '}
                    {frame < 3 ? (
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md border border-dashed border-primary bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary transition-all duration-300',
                          frame === 2 && 'scale-105 ring-2 ring-primary/35'
                        )}
                      >
                        [ ? 核心定义 ]
                      </span>
                    ) : (
                      <span className="inline-flex scale-105 items-center gap-1 rounded-md bg-emerald-500/15 px-2.5 py-0.5 text-xs font-extrabold text-emerald-600 ring-1 ring-emerald-500/40 transition-all duration-300 dark:text-emerald-400">
                        <CheckCircle2 className="size-3.5" />
                        <span>50%（即 p = 0.5）</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STAGE 1: Study Session & SSP-MMC Halflife Leap */}
          {activeStep === 1 && (
            <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.15fr]">
              <div className="space-y-4">
                <Badge variant="soft">动态演示 · 科学抗遗忘调度</Badge>
                <h3 className="text-xl font-extrabold tracking-tight">
                  四档直觉反馈，自动计算最小记忆成本的最佳复习日
                </h3>
                <ul className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      按 <Kbd>Space</Kbd> 揭晓解析后，通过键盘 <Kbd>1</Kbd> <Kbd>2</Kbd>{' '}
                      <Kbd>3</Kbd> <Kbd>4</Kbd> 快速选择<strong>认识 / 模糊 / 忘记 / 熟知</strong>。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      <strong>首评定长期、重现固当日</strong>：当天选「模糊 / 忘记」会自动排入队尾短时回炉巩固，直到稳固掌握。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      手滑按错可随时按 <Kbd>Ctrl+Z</Kbd> 一键无损撤回上一题评分。
                    </span>
                  </li>
                </ul>
                <div className="pt-2">
                  <Button type="button" onClick={onStartStudy}>
                    <Play className="size-4" fill="currentColor" />
                    <span>开始今日复习体验</span>
                  </Button>
                </div>
              </div>

              {/* Animated Study Overlay Simulation */}
              <div className="rounded-2xl border bg-subtle p-5 shadow-inner">
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">
                    SSP-MMC 记忆状态跃迁演示
                  </span>
                  <span className="font-mono text-primary tabular-nums">
                    半衰期 h: {frame < 2 ? '1.5 天' : frame === 2 ? '1.5 → 5.4 天' : '5.4 天 (跃升!)'}
                  </span>
                </div>

                {/* Persistence Bar */}
                <div className="mb-4 rounded-xl border bg-card p-3.5">
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span className="text-muted-foreground">卡片记忆持久度 (Persistence)</span>
                    <span className="font-bold text-primary tabular-nums">
                      {frame < 2 ? '32%' : '68%'}
                    </span>
                  </div>
                  <Progress value={frame < 2 ? 32 : 68} className="h-2" />
                </div>

                {/* Simulated Card + Rating Buttons */}
                <div className="rounded-xl border bg-card p-4 shadow-xs">
                  <div className="text-sm font-bold text-foreground">
                    问：为什么 SSP-MMC 比固定间隔复习更节省总记忆时间？
                  </div>
                  <div
                    className={cn(
                      'mt-3 overflow-hidden rounded-lg border-l-2 border-primary bg-subtle px-3 py-2 text-xs leading-relaxed text-muted-foreground transition-all duration-300',
                      frame === 0 ? 'max-h-9 opacity-60 blur-[2px]' : 'max-h-32 opacity-100 blur-0'
                    )}
                  >
                    答：通过贝尔曼值迭代为不同难度 d 与半衰期 h 求解最优遗忘临界点 r*(d,h)，避免过早无效重复与过晚遗忘重学。
                  </div>

                  {frame === 0 ? (
                    <div className="mt-4 flex justify-center">
                      <div className="inline-flex animate-pulse items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm">
                        <span>显示答案与解析</span>
                        <Kbd className="bg-primary-foreground/20 text-primary-foreground">Space</Kbd>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-4 gap-2">
                      {[
                        { key: '1', label: '认识', sub: '5天后', active: frame >= 2, tone: 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
                        { key: '2', label: '模糊', sub: '今日回炉', active: false, tone: '' },
                        { key: '3', label: '忘记', sub: '重学巩固', active: false, tone: '' },
                        { key: '4', label: '熟知', sub: '12天后', active: false, tone: '' },
                      ].map((btn) => (
                        <div
                          key={btn.key}
                          className={cn(
                            'flex flex-col items-center rounded-lg border px-2 py-2 text-center transition-all duration-300',
                            btn.active
                              ? cn(btn.tone, 'scale-105 shadow-sm ring-2 ring-emerald-500/40')
                              : 'border-border bg-subtle/60 text-muted-foreground'
                          )}
                        >
                          <span className="text-xs font-bold">{btn.label}</span>
                          <span className="mt-0.5 text-[10px] opacity-80">{btn.sub}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STAGE 2: Incremental Reading & Highlight-to-Cloze */}
          {activeStep === 2 && (
            <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.15fr]">
              <div className="space-y-4">
                <Badge variant="soft">动态演示 · 长文渐进精读</Badge>
                <h3 className="text-xl font-extrabold tracking-tight">
                  导入整篇 README / 论文讲义，边读边划词沉淀闪卡
                </h3>
                <ul className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      按 <Kbd>Ctrl+I</Kbd> 导入任意 Markdown 文档，系统自动按标题拆分为可逐节打卡的精读目录树。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      阅读时用鼠标<strong>划选任意关键段落（4～400 字）</strong>，即可一键生成关联原文档的挖空闪卡。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      进入学习屏后，长文卡片会自动切换为<strong>宽屏学术双栏 + 右侧 TOC 浮动大纲</strong>。
                    </span>
                  </li>
                </ul>
                <div className="pt-2">
                  <Button type="button" onClick={() => onNavigate('reader')}>
                    <BookOpen className="size-4" />
                    <span>打开长文精读工作台</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              </div>

              {/* Animated Reader Highlight Scene */}
              <div className="rounded-2xl border bg-subtle p-5 shadow-inner">
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Highlighter className="size-3.5 text-primary" />
                    <span>精读划词转闪卡实时演示</span>
                  </span>
                  <Badge variant={frame === 3 ? 'soft' : 'secondary'} className="tabular-nums">
                    关联卡片数：{frame === 3 ? '4 张 (+1!)' : '3 张'}
                  </Badge>
                </div>

                <div className="rounded-xl border bg-card p-4 text-xs leading-6 text-foreground shadow-xs">
                  <div className="mb-2 text-sm font-bold">§ 2.1 马尔可夫决策过程无后效性</div>
                  <p className="text-muted-foreground">
                    在强化学习框架中，环境下一时刻的状态分布仅取决于{' '}
                    <span
                      className={cn(
                        'rounded px-1 py-0.5 transition-all duration-300',
                        frame >= 1
                          ? 'bg-primary/20 font-semibold text-brand-ink ring-1 ring-primary/40'
                          : ''
                      )}
                    >
                      当前状态 S_t 与智能体执行的动作 A_t
                    </span>
                    ，而与更早的历史轨迹条件独立。
                  </p>

                  {/* Floating Action Popover Simulation */}
                  <div
                    className={cn(
                      'mt-3 flex items-center justify-between rounded-lg border px-3 py-2 transition-all duration-300',
                      frame >= 2
                        ? 'translate-y-0 border-primary/45 bg-primary/10 opacity-100'
                        : 'translate-y-1 border-dashed border-border opacity-45'
                    )}
                  >
                    <span className="text-[11px] font-medium text-brand-ink">
                      {frame === 0 && '等待鼠标划选重点语句...'}
                      {frame === 1 && '已捕获划选文本（19 字）'}
                      {frame === 2 && '点击「一键提炼挖空卡」...'}
                      {frame === 3 && '已加入记忆队列并绑定原章节！'}
                    </span>
                    <span
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-bold transition-all duration-300',
                        frame >= 2
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {frame === 3 ? '✓ 已生成闪卡' : '提炼挖空卡'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STAGE 3: Check-in Calendar & Cross-Platform Backup */}
          {activeStep === 3 && (
            <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.15fr]">
              <div className="space-y-4">
                <Badge variant="soft">动态演示 · 打卡日历与数据安全</Badge>
                <h3 className="text-xl font-extrabold tracking-tight">
                  可视化每日坚持足迹，纯本地原子存储安心无忧
                </h3>
                <ul className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      点击左下角或首页的<strong>「连续坚持 X 天」</strong>即可打开月度打卡日历，回溯每一天的学习卡片与专注时长。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      采用 <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">.tmp</code>{' '}
                      原子写入 + <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">.bak</code>{' '}
                      损坏自愈 + 每日自动快照，断电也不丢卡。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      支持导出全量 <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">.dmplan.json</code>{' '}
                      在 Windows 与 Ubuntu 间一键迁移，并支持 GitHub Release 新版本自动提醒。
                    </span>
                  </li>
                </ul>
                <div className="flex flex-wrap gap-2.5 pt-2">
                  <Button type="button" onClick={() => onNavigate('calendar')}>
                    <CalendarDays className="size-4" />
                    <span>查看我的打卡日历</span>
                  </Button>
                  <Button type="button" variant="outline" onClick={() => onNavigate('settings')}>
                    <Settings className="size-4" />
                    <span>前往数据与设置</span>
                  </Button>
                </div>
              </div>

              {/* Animated Mini Check-in Calendar */}
              <div className="rounded-2xl border bg-subtle p-5 shadow-inner">
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Flame className="size-4 text-amber-500" />
                    <span>连续打卡点亮演示</span>
                  </span>
                  <span className="font-bold text-amber-500 tabular-nums">
                    连续坚持 {4 + frame} 天
                  </span>
                </div>

                <div className="grid grid-cols-7 gap-2 rounded-xl border bg-card p-4 shadow-xs">
                  {['一', '二', '三', '四', '五', '六', '日'].map((d, idx) => {
                    const checked = idx <= 3 + frame;
                    const isJustLit = idx === 3 + frame;
                    return (
                      <div
                        key={d}
                        className={cn(
                          'flex flex-col items-center justify-center gap-1 rounded-lg border py-2.5 text-xs transition-all duration-300',
                          checked
                            ? 'border-primary/45 bg-primary/14 font-bold text-brand-ink'
                            : 'border-border bg-subtle/50 text-muted-foreground',
                          isJustLit && 'scale-105 ring-2 ring-primary/50'
                        )}
                      >
                        <span className="text-[10px] opacity-75">周{d}</span>
                        {checked ? (
                          <CheckCircle2 className="size-4 text-primary" />
                        ) : (
                          <span className="size-4 rounded-full border border-dashed border-muted-foreground/40" />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center justify-between rounded-xl border bg-card px-4 py-2.5 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <Layers className="size-3.5 text-primary" />
                    <span>自动快照：backups/dmplan-YYYY-MM-DD.json</span>
                  </span>
                  <Badge variant="soft">离线安全已保护</Badge>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Keyboard Shortcuts Reference */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold">全局高频快捷键速查</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { keys: ['Space', 'Enter'], desc: '复习中揭晓卡片答案与解析' },
              { keys: ['1', '2', '3', '4'], desc: '揭晓后依次对应 认识 / 模糊 / 忘记 / 熟知' },
              { keys: ['Ctrl', 'Z'], desc: '复习中撤回上一张卡片评分' },
              { keys: ['Ctrl', 'N'], desc: '主界面快速新建知识闪卡' },
              { keys: ['Ctrl', 'I'], desc: '快速打开 README / TSV 批量导入' },
              { keys: ['Esc'], desc: '保存本次专注时长并退出复习屏' },
            ].map((item) => (
              <div
                key={item.desc}
                className="flex items-center justify-between gap-2 rounded-lg border bg-subtle px-3.5 py-2.5 text-xs"
              >
                <span className="text-muted-foreground">{item.desc}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {item.keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
