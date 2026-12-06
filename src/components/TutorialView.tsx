import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Flame,
  FolderPlus,
  FolderTree,
  Highlighter,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Play,
  PlusCircle,
  Settings,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { CardType } from '../types/models';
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
  onCompleteTutorial?: () => void;
}

interface TutorialStepMeta {
  id: number;
  badge: string;
  title: string;
  shortDesc: string;
  icon: React.ReactNode;
}

const TUTORIAL_STEPS: TutorialStepMeta[] = [
  {
    id: 0,
    badge: '01',
    title: '牌组与卡片关系',
    shortDesc: '图解牌组创建方法与多级牌组 ⊃ 卡片归属关系',
    icon: <FolderTree className="size-4" />,
  },
  {
    id: 1,
    badge: '02',
    title: '五大卡片题型区别',
    shortDesc: '图形化一眼看懂五种卡片版式与适用场景',
    icon: <Layers className="size-4" />,
  },
  {
    id: 2,
    badge: '03',
    title: '制卡与公式挖空',
    shortDesc: '一键挖空与离线 KaTeX 公式实时渲染',
    icon: <PlusCircle className="size-4" />,
  },
  {
    id: 3,
    badge: '04',
    title: '四档反馈记忆曲线',
    shortDesc: '点击评分动态查看半衰期衰减曲线变化',
    icon: <BrainCircuit className="size-4" />,
  },
  {
    id: 4,
    badge: '05',
    title: '长文精读划词制卡',
    shortDesc: '宽屏章节阅读与划词一键沉淀闪卡',
    icon: <BookOpen className="size-4" />,
  },
  {
    id: 5,
    badge: '06',
    title: '打卡日历与离线同步',
    shortDesc: '点击体验日历打卡与双平台离线迁移',
    icon: <CalendarDays className="size-4" />,
  },
];

interface CardTypeGuide {
  type: CardType;
  name: string;
  tagline: string;
  bestFor: string;
  layoutStyle: string;
  interactionHint: string;
  accentClass: string;
}

const CARD_TYPE_GUIDES: CardTypeGuide[] = [
  {
    type: 'basic',
    name: '问答题 / 单词闪卡',
    tagline: '经典正反双面 · 答案分隔线',
    bestFor: '专业术语解释、外语词汇、面试高频问答、简短结论背诵',
    layoutStyle: '居中高专注度闪卡（正面提问 → 虚线答案线 → 背面详解 + 巧记口诀）',
    interactionHint: '先在脑中主动回忆，按 Space 揭晓背面详解',
    accentClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    type: 'cloze',
    name: '填空挖空题',
    tagline: '句内局部遮挡 · 精准上下文回忆',
    bestFor: '定理关键条件、API 参数语法、法条/政治关键词、公式核心项',
    layoutStyle: '句中嵌入可点击挖空胶囊 [ ? ]，保留完整语境只隐藏核心词',
    interactionHint: '可逐个点击胶囊或按 Space 全部高亮展开',
    accentClass: 'text-teal-600 dark:text-teal-400',
  },
  {
    type: 'passage',
    name: 'README / 长文精读卡',
    tagline: '宽屏学术双栏 · 浮动 TOC 目录',
    bestFor: '定理推导全文、开源项目 README 章节、系统设计文档与论文笔记',
    layoutStyle: '进入学习后自动切换宽屏精读纸面 + 右侧浮动目录 + 自检通关核对表',
    interactionHint: '边通读边勾选自检要点，还可在正文划词派生挖空子卡',
    accentClass: 'text-sky-600 dark:text-sky-400',
  },
  {
    type: 'choice',
    name: '选择题 / 易错辨析卡',
    tagline: 'A / B / C / D 交互选项即时判题',
    bestFor: '概念易混淆点辨析、资格认证/考研客观题、代码输出判断',
    layoutStyle: '题干下方展示交互选项组，作答后绿勾标正确项、红叉标错选并展开解析',
    interactionHint: '点击选项立即判题反馈，避免「眼熟以为会」的假性掌握',
    accentClass: 'text-amber-600 dark:text-amber-400',
  },
  {
    type: 'occlusion',
    name: '图片遮罩挖空卡',
    tagline: '原图框选色块 · 空间视觉记忆',
    bestFor: '系统架构图、算法流程图、电路图、医学解剖图与思维导图',
    layoutStyle: '在高清原图上方覆盖彩色矩形遮罩块，按区域逐一考验图形记忆',
    interactionHint: '制卡时鼠标在图上拖拽画框，复习时点击任意遮罩块单独掀开',
    accentClass: 'text-violet-600 dark:text-violet-400',
  },
];

/** Compact SVG wireframe miniature illustrating the visual structure of each card type. */
const CardTypeWireframeSVG: React.FC<{ type: CardType; active: boolean }> = ({
  type,
  active,
}) => {
  const stroke = active ? 'var(--primary)' : 'currentColor';
  if (type === 'basic') {
    return (
      <svg viewBox="0 0 120 72" className="h-14 w-full" fill="none">
        <rect x="6" y="4" width="108" height="64" rx="8" stroke={stroke} strokeOpacity={active ? 0.8 : 0.28} strokeWidth="1.5" fill="var(--card)" />
        <rect x="18" y="14" width="54" height="6" rx="3" fill={stroke} fillOpacity={active ? 0.85 : 0.4} />
        <rect x="18" y="24" width="84" height="4" rx="2" fill="currentColor" fillOpacity="0.22" />
        <line x1="16" y1="36" x2="104" y2="36" stroke={stroke} strokeDasharray="4 3" strokeWidth="1.4" strokeOpacity="0.7" />
        <rect x="18" y="44" width="76" height="5" rx="2.5" fill="#14b886" fillOpacity="0.55" />
        <rect x="18" y="53" width="48" height="4" rx="2" fill="currentColor" fillOpacity="0.2" />
      </svg>
    );
  }
  if (type === 'cloze') {
    return (
      <svg viewBox="0 0 120 72" className="h-14 w-full" fill="none">
        <rect x="6" y="4" width="108" height="64" rx="8" stroke={stroke} strokeOpacity={active ? 0.8 : 0.28} strokeWidth="1.5" fill="var(--card)" />
        <rect x="16" y="16" width="26" height="6" rx="3" fill="currentColor" fillOpacity="0.28" />
        <rect x="46" y="14" width="32" height="10" rx="4" fill="#14b886" fillOpacity="0.24" stroke="#14b886" strokeDasharray="2 2" strokeWidth="1.2" />
        <rect x="82" y="16" width="22" height="6" rx="3" fill="currentColor" fillOpacity="0.28" />
        <rect x="16" y="34" width="44" height="6" rx="3" fill="currentColor" fillOpacity="0.22" />
        <rect x="64" y="32" width="38" height="10" rx="4" fill="#14b886" fillOpacity="0.24" stroke="#14b886" strokeDasharray="2 2" strokeWidth="1.2" />
        <rect x="16" y="51" width="66" height="5" rx="2.5" fill="currentColor" fillOpacity="0.18" />
      </svg>
    );
  }
  if (type === 'passage') {
    return (
      <svg viewBox="0 0 120 72" className="h-14 w-full" fill="none">
        <rect x="6" y="4" width="108" height="64" rx="8" stroke={stroke} strokeOpacity={active ? 0.8 : 0.28} strokeWidth="1.5" fill="var(--card)" />
        {/* Left wide paper */}
        <rect x="14" y="13" width="64" height="6" rx="3" fill="#0ea5e9" fillOpacity="0.7" />
        <rect x="14" y="23" width="64" height="4" rx="2" fill="currentColor" fillOpacity="0.24" />
        <rect x="14" y="31" width="58" height="12" rx="4" fill="#0ea5e9" fillOpacity="0.12" stroke="#0ea5e9" strokeOpacity="0.35" />
        <rect x="14" y="48" width="62" height="4" rx="2" fill="currentColor" fillOpacity="0.22" />
        <rect x="14" y="55" width="48" height="4" rx="2" fill="currentColor" fillOpacity="0.18" />
        {/* Right TOC sidebar */}
        <line x1="84" y1="12" x2="84" y2="60" stroke="currentColor" strokeOpacity="0.15" />
        <rect x="89" y="14" width="18" height="4" rx="2" fill="#14b886" fillOpacity="0.8" />
        <rect x="89" y="23" width="16" height="3.5" rx="1.75" fill="currentColor" fillOpacity="0.28" />
        <rect x="89" y="31" width="19" height="3.5" rx="1.75" fill="currentColor" fillOpacity="0.22" />
        <rect x="89" y="43" width="18" height="12" rx="3" fill="#14b886" fillOpacity="0.15" />
      </svg>
    );
  }
  if (type === 'choice') {
    return (
      <svg viewBox="0 0 120 72" className="h-14 w-full" fill="none">
        <rect x="6" y="4" width="108" height="64" rx="8" stroke={stroke} strokeOpacity={active ? 0.8 : 0.28} strokeWidth="1.5" fill="var(--card)" />
        <rect x="16" y="12" width="70" height="5" rx="2.5" fill="currentColor" fillOpacity="0.35" />
        <rect x="16" y="23" width="40" height="15" rx="4" stroke="currentColor" strokeOpacity="0.22" />
        <rect x="62" y="23" width="42" height="15" rx="4" fill="#14b886" fillOpacity="0.2" stroke="#14b886" strokeWidth="1.4" />
        <rect x="16" y="44" width="40" height="15" rx="4" fill="#f43f5e" fillOpacity="0.14" stroke="#f43f5e" strokeOpacity="0.55" />
        <rect x="62" y="44" width="42" height="15" rx="4" stroke="currentColor" strokeOpacity="0.22" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 72" className="h-14 w-full" fill="none">
      <rect x="6" y="4" width="108" height="64" rx="8" stroke={stroke} strokeOpacity={active ? 0.8 : 0.28} strokeWidth="1.5" fill="var(--card)" />
      {/* Background diagram shapes */}
      <circle cx="32" cy="36" r="14" stroke="#8b5cf6" strokeOpacity="0.4" strokeWidth="1.5" />
      <path d="M46 36 H72" stroke="#8b5cf6" strokeOpacity="0.5" strokeWidth="1.5" />
      <rect x="74" y="22" width="28" height="28" rx="6" stroke="#0ea5e9" strokeOpacity="0.45" strokeWidth="1.5" />
      {/* Colored occlusion masks */}
      <rect x="18" y="28" width="28" height="14" rx="3" fill="#8b5cf6" fillOpacity="0.82" />
      <rect x="76" y="30" width="24" height="13" rx="3" fill="#f59e0b" fillOpacity="0.85" />
    </svg>
  );
};

export const TutorialView: React.FC<TutorialViewProps> = ({
  onNavigate,
  onStartStudy,
  onCompleteTutorial,
}) => {
  // Manual navigation state with direction tracking for smooth directional slide animations
  const [activeStep, setActiveStep] = useState<number>(0);
  const [stepDir, setStepDir] = useState<'next' | 'prev'>('next');

  // Step 0: Interactive Deck Creation & Deck <-> Card Hierarchy Demo
  const [demoExtraDeckAdded, setDemoExtraDeckAdded] = useState<boolean>(false);
  const [selectedDemoDeckId, setSelectedDemoDeckId] = useState<
    'root' | 'child-mdp' | 'child-bellman' | 'child-ppo'
  >('root');

  // Step 1: Card Type Visual Comparison state
  const [selectedCardType, setSelectedCardType] = useState<CardType>('basic');
  const [cardDir, setCardDir] = useState<'next' | 'prev'>('next');
  const [basicRevealed, setBasicRevealed] = useState<boolean>(false);
  const [clozeRevealed, setClozeRevealed] = useState<{ c1: boolean; c2: boolean }>({
    c1: false,
    c2: false,
  });
  const [passageSection, setPassageSection] = useState<number>(0);
  const [passageChecks, setPassageChecks] = useState<boolean[]>([true, false]);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [revealedMasks, setRevealedMasks] = useState<Record<string, boolean>>({});

  // Step 2 (UI STEP 03): Cloze & Formula interactive stage (0=raw, 1=cloze masked, 2=revealed)
  const [editorDemoPhase, setEditorDemoPhase] = useState<0 | 1 | 2>(0);

  // Step 2: Interactive SSP-MMC rating & SVG curve state
  const [demoRating, setDemoRating] = useState<'good' | 'hard' | 'again' | 'easy'>('good');

  // Step 3: Interactive Reader highlight-to-card demo
  const [readerExtracted, setReaderExtracted] = useState<boolean>(false);

  // Step 4: Interactive Calendar check-in demo
  const [demoCheckedDays, setDemoCheckedDays] = useState<number[]>([0, 1, 2, 3, 4]);

  const goToStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, nextIdx));
    if (clamped === activeStep) return;
    setStepDir(clamped > activeStep ? 'next' : 'prev');
    if (clamped === 2) {
      setEditorDemoPhase(0);
    }
    setActiveStep(clamped);
  };

  // STEP 02 (activeStep === 1): Intercept Space key across keydown/keypress/keyup so it reveals
  // the demo answer without triggering Chromium's keypress page-down scroll or button keyup re-click.
  useEffect(() => {
    if (activeStep !== 1) return;

    const shouldInterceptSpace = (e: KeyboardEvent): boolean => {
      if (e.code !== 'Space' && e.key !== ' ') return false;
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return false;
      }
      return true;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!shouldInterceptSpace(e)) return;
      e.preventDefault();
      if (e.repeat) return;

      if (selectedCardType === 'basic') {
        setBasicRevealed((v) => !v);
      } else if (selectedCardType === 'cloze') {
        setClozeRevealed((prev) => {
          const both = prev.c1 && prev.c2;
          return { c1: !both, c2: !both };
        });
      } else if (selectedCardType === 'occlusion') {
        setRevealedMasks((prev): Record<string, boolean> => {
          const allOpen = Boolean(prev.m1 && prev.m2 && prev.m3);
          return allOpen ? {} : { m1: true, m2: true, m3: true };
        });
      } else if (selectedCardType === 'choice') {
        setSelectedChoice((prev) => (prev === null ? 'B' : null));
      } else if (selectedCardType === 'passage') {
        setPassageChecks((prev) => {
          const allChecked = prev.every(Boolean);
          return prev.map(() => !allChecked);
        });
      }
    };

    const suppressDefaultSpace = (e: KeyboardEvent) => {
      if (!shouldInterceptSpace(e)) return;
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keypress', suppressDefaultSpace, { capture: true });
    window.addEventListener('keyup', suppressDefaultSpace, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keypress', suppressDefaultSpace, { capture: true });
      window.removeEventListener('keyup', suppressDefaultSpace, { capture: true });
    };
  }, [activeStep, selectedCardType]);

  const selectCardType = (nextType: CardType) => {
    if (nextType === selectedCardType) return;
    const oldIdx = CARD_TYPE_GUIDES.findIndex((g) => g.type === selectedCardType);
    const newIdx = CARD_TYPE_GUIDES.findIndex((g) => g.type === nextType);
    setCardDir(newIdx > oldIdx ? 'next' : 'prev');
    setSelectedCardType(nextType);
  };

  const currentCardGuide =
    CARD_TYPE_GUIDES.find((g) => g.type === selectedCardType) || CARD_TYPE_GUIDES[0];

  const ratingConfig = {
    good: {
      label: '认识 (1)',
      nextHalflife: 5.4,
      persistence: 68,
      nextDue: '5 天后复习',
      color: '#14b886',
      note: '首次点「认识」直接进入跨天最优半衰期，记忆稳步拉长。',
    },
    hard: {
      label: '模糊 (2)',
      nextHalflife: 2.1,
      persistence: 44,
      nextDue: '今日队尾巩固 1 次',
      color: '#f59e0b',
      note: '排入今日队列后部短时回炉巩固，确保当天真正记牢。',
    },
    again: {
      label: '忘记 (3)',
      nextHalflife: 0.9,
      persistence: 20,
      nextDue: '今日重学巩固 2 次',
      color: '#f43f5e',
      note: '重置短期巩固节奏，降低遗忘难度，当天高频强化。',
    },
    easy: {
      label: '熟知 (4)',
      nextHalflife: 14.0,
      persistence: 90,
      nextDue: '14 天后复习',
      color: '#3b82f6',
      note: '显著跃迁至长效记忆区间，节省后续重复时间成本。',
    },
  }[demoRating];

  // Build SVG path for DHP forgetting curve p(t, h) = 2^(-t / h) over t in [0..20] days
  const buildCurvePath = (halflife: number) => {
    const pts: string[] = [];
    for (let day = 0; day <= 20; day++) {
      const x = 36 + (day / 20) * 320;
      const p = Math.pow(2, -day / halflife); // 0..1
      const y = 148 - p * 124;
      pts.push(`${day === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  };

  const toggleDemoDay = (idx: number) => {
    setDemoCheckedDays((prev) =>
      prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const stageAnimClass = stepDir === 'next' ? 'tutorial-stage-next' : 'tutorial-stage-prev';
  const cardAnimClass = cardDir === 'next' ? 'tutorial-stage-next' : 'tutorial-stage-prev';

  const demoCardsByDeck: Record<
    'child-mdp' | 'child-bellman' | 'child-ppo',
    { id: string; typeLabel: string; title: string; halflife: string; tone: string }[]
  > = {
    'child-mdp': [
      {
        id: 'dc1',
        typeLabel: '精读卡',
        title: 'MDP 五元组与状态转移概率定义',
        halflife: 'h = 6.2d',
        tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      },
      {
        id: 'dc2',
        typeLabel: '挖空卡',
        title: '马尔可夫性质无后效性条件公式',
        halflife: 'h = 2.4d',
        tone: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
      },
    ],
    'child-bellman': [
      {
        id: 'dc3',
        typeLabel: '公式挖空',
        title: '贝尔曼最优方程 V*(s) 压缩映射',
        halflife: 'h = 1.8d',
        tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      },
      {
        id: 'dc4',
        typeLabel: '选择辨析',
        title: 'γ = 1 时值迭代为何可能不收敛？',
        halflife: '今日待复习',
        tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      },
    ],
    'child-ppo': [
      {
        id: 'dc5',
        typeLabel: '问答闪卡',
        title: 'PPO-Clip 裁剪比率 ε 的核心作用',
        halflife: '新卡 · 未学',
        tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      },
      {
        id: 'dc6',
        typeLabel: '图片遮罩',
        title: 'Actor-Critic 优势函数计算架构图',
        halflife: '新卡 · 未学',
        tone: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
      },
    ],
  };

  const visibleDemoCards =
    selectedDemoDeckId === 'root'
      ? [
          ...demoCardsByDeck['child-mdp'],
          ...demoCardsByDeck['child-bellman'],
          ...(demoExtraDeckAdded ? demoCardsByDeck['child-ppo'] : []),
        ]
      : demoCardsByDeck[selectedDemoDeckId];

  const handleToggleDemoDeck = () => {
    if (demoExtraDeckAdded) {
      setDemoExtraDeckAdded(false);
      if (selectedDemoDeckId === 'child-ppo') setSelectedDemoDeckId('root');
    } else {
      setDemoExtraDeckAdded(true);
      setSelectedDemoDeckId('child-ppo');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1220px] flex-col gap-6">
      {/* Top Manual Navigation Header */}
      <Card className="overflow-hidden border-primary/25 bg-gradient-to-br from-primary/[0.08] via-card to-card">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="soft" className="gap-1">
                <Compass className="size-3.5" />
                <span>手动交互 · 图形化教程</span>
              </Badge>
              <span className="text-xs text-muted-foreground">
                可在「数据与设置」中随时隐藏左侧导航栏的教程入口
              </span>
            </div>
            <CardTitle className="text-xl font-extrabold tracking-tight">
              DMplan 图形化交互使用教程（{activeStep + 1} / {TUTORIAL_STEPS.length}）
            </CardTitle>
            <CardDescription className="max-w-2xl">
              点击下方步骤卡片或「上一步 / 下一步」手动切换页面，每一步均配有可点击交互的图形演示。
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={activeStep === 0}
              onClick={() => goToStep(activeStep - 1)}
            >
              <ChevronLeft className="size-4" />
              <span>上一步</span>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={activeStep === TUTORIAL_STEPS.length - 1}
              onClick={() => goToStep(activeStep + 1)}
            >
              <span>下一步</span>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Manual Step Tabs */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {TUTORIAL_STEPS.map((step, idx) => {
          const isCurrent = activeStep === idx;
          return (
            <button
              key={step.id}
              type="button"
              data-tutorial-step={idx}
              onClick={() => goToStep(idx)}
              className={cn(
                'group relative flex flex-col justify-between overflow-hidden rounded-xl border p-3.5 text-left transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                isCurrent
                  ? 'border-primary bg-primary/[0.09] shadow-sm'
                  : 'border-border bg-card hover:border-primary/35 hover:bg-accent/40'
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'font-mono text-xs font-extrabold',
                      isCurrent ? 'text-primary' : 'text-muted-foreground'
                    )}
                  >
                    STEP {step.badge}
                  </span>
                  <span
                    className={cn(
                      'rounded-lg p-1.5 transition-transform duration-200 group-hover:scale-105',
                      isCurrent
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {step.icon}
                  </span>
                </div>
                <div className="mt-2 text-sm font-bold text-foreground">{step.title}</div>
                <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">
                  {step.shortDesc}
                </p>
              </div>
              <div
                className={cn(
                  'mt-3 h-1 w-full rounded-full transition-all duration-300',
                  isCurrent ? 'bg-primary' : 'bg-muted'
                )}
              />
            </button>
          );
        })}
      </div>

      {/* Main Directional Animated Graphic Stage */}
      <Card className="overflow-hidden">
        <CardContent className="p-6 md:p-7">
          <div key={activeStep} className={stageAnimClass}>
            {/* ==================== STEP 0: Deck Creation & Deck <-> Card Relationship ==================== */}
            {activeStep === 0 && (
              <div className="grid items-start gap-7 lg:grid-cols-[0.95fr_1.25fr]">
                <div className="space-y-4">
                  <Badge variant="soft">STEP 01 · 牌组创建与层级关系</Badge>
                  <h3 className="text-xl font-extrabold tracking-tight">
                    牌组就像「知识文件夹」，卡片是其中的「独立记忆单元」
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    刚开始使用时，建议先按学科或课程建立<strong>牌组（Deck）</strong>，再把知识点做成<strong>卡片（Card）</strong>装进对应牌组。
                  </p>

                  <div className="space-y-2.5">
                    <div className="rounded-xl border bg-subtle/70 p-3.5">
                      <div className="text-xs font-extrabold text-primary">
                        ① 如何创建牌组（两种快捷方式）
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        进入左侧<strong>「知识牌组」→ 点击「新建牌组」</strong>，可自定义名称、配色与父牌组形成多级目录；也可以在<strong>「制卡与导入」</strong>直接导入 Markdown，空白工作区会自动按文档标题新建牌组。
                      </p>
                    </div>

                    <div className="rounded-xl border bg-subtle/70 p-3.5">
                      <div className="text-xs font-extrabold text-foreground">
                        ② 一对多归属 & 父子汇总关系
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        1 个牌组可同时装入问答、挖空、长文精读、选择、图片遮罩等全部 5 类卡片；点击<strong>父牌组</strong>复习时，会自动汇总其下所有<strong>子牌组</strong>的待复习卡片。
                      </p>
                    </div>

                    <div className="rounded-xl border bg-subtle/70 p-3.5">
                      <div className="text-xs font-extrabold text-foreground">
                        ③ 牌组管配额，卡片管记忆曲线
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        牌组负责管理「每日新卡上限 / 复习上限 / 目标保留率」；而每一张卡片都拥有各自独立的 DHP 半衰期，互不干扰。
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="button" onClick={() => onNavigate('decks')}>
                      <FolderPlus className="size-4" />
                      <span>去「知识牌组」新建牌组</span>
                    </Button>
                    <Button type="button" variant="outline" onClick={() => onNavigate('editor')}>
                      <PlusCircle className="size-4" />
                      <span>去制卡与导入</span>
                    </Button>
                  </div>
                </div>

                {/* Interactive Deck Tree <-> Card Pool Graphic Diagram */}
                <div className="tutorial-graphic-pop flex flex-col gap-4 rounded-2xl border bg-subtle p-5 shadow-inner">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <FolderTree className="size-4 text-primary" />
                      <span>交互关系图解：点击左侧牌组，观察右侧卡片归属</span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      data-testid="tutorial-create-demo-deck-btn"
                      variant={demoExtraDeckAdded ? 'outline' : 'default'}
                      onClick={handleToggleDemoDeck}
                    >
                      <FolderPlus className="size-3.5" />
                      <span>{demoExtraDeckAdded ? '重置演示子牌组' : '+ 模拟新建子牌组'}</span>
                    </Button>
                  </div>

                  {/* Architecture Formula Bar */}
                  <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-primary/35 bg-card px-3 py-2 text-xs font-semibold">
                    <span className="rounded-md bg-primary/14 px-2 py-0.5 text-brand-ink">根牌组（学科）</span>
                    <span className="text-muted-foreground">⊃</span>
                    <span className="rounded-md bg-sky-500/14 px-2 py-0.5 text-sky-700 dark:text-sky-300">子牌组（章节）</span>
                    <span className="text-muted-foreground">⊃</span>
                    <span className="rounded-md bg-amber-500/14 px-2 py-0.5 text-amber-700 dark:text-amber-300">多题型记忆卡片（独立半衰期）</span>
                  </div>

                  {/* Two-Column Visual Tree <-> Cards (fixed uniform desktop height so switching nodes causes 0px layout shift) */}
                  <div
                    data-testid="tutorial-step1-diagram-grid"
                    className="grid gap-3.5 sm:h-[316px] sm:grid-cols-[0.95fr_1.15fr]"
                  >
                    {/* Left: Interactive Deck Hierarchy Tree */}
                    <div className="flex h-full min-h-0 flex-col gap-2 rounded-xl border bg-card p-3.5">
                      <div className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                        牌组树（Deck 层级）
                      </div>

                      {/* Root Deck */}
                      <button
                        type="button"
                        data-demo-deck="root"
                        onClick={() => setSelectedDemoDeckId('root')}
                        className={cn(
                          'flex items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs font-bold transition-colors',
                          selectedDemoDeckId === 'root'
                            ? 'border-primary bg-primary/12 text-brand-ink shadow-xs'
                            : 'border-border bg-subtle/60 text-foreground hover:border-primary/40'
                        )}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" />
                          <span className="truncate">强化学习（根牌组）</span>
                        </span>
                        <Badge variant="soft" className="px-1.5 text-[10px] tabular-nums">
                          {demoExtraDeckAdded ? '6 卡' : '4 卡'}
                        </Badge>
                      </button>

                      {/* Child Decks with Tree Connector */}
                      <div className="ml-3 flex flex-col gap-1.5 border-l-2 border-primary/30 pl-3">
                        <button
                          type="button"
                          data-demo-deck="child-mdp"
                          onClick={() => setSelectedDemoDeckId('child-mdp')}
                          className={cn(
                            'flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition-colors',
                            selectedDemoDeckId === 'child-mdp'
                              ? 'border-primary bg-primary/12 text-brand-ink'
                              : 'border-border bg-subtle/50 text-muted-foreground hover:border-primary/35 hover:text-foreground'
                          )}
                        >
                          <span className="truncate">01 · MDP 基础框架</span>
                          <span className="font-mono text-[10.5px] tabular-nums">2 卡</span>
                        </button>

                        <button
                          type="button"
                          data-demo-deck="child-bellman"
                          onClick={() => setSelectedDemoDeckId('child-bellman')}
                          className={cn(
                            'flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition-colors',
                            selectedDemoDeckId === 'child-bellman'
                              ? 'border-primary bg-primary/12 text-brand-ink'
                              : 'border-border bg-subtle/50 text-muted-foreground hover:border-primary/35 hover:text-foreground'
                          )}
                        >
                          <span className="truncate">02 · 贝尔曼方程</span>
                          <span className="font-mono text-[10.5px] tabular-nums">2 卡</span>
                        </button>

                        {demoExtraDeckAdded && (
                          <button
                            type="button"
                            data-demo-deck="child-ppo"
                            onClick={() => setSelectedDemoDeckId('child-ppo')}
                            className={cn(
                              'flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition-colors animate-fade-in',
                              selectedDemoDeckId === 'child-ppo'
                                ? 'border-primary bg-primary/12 text-brand-ink'
                                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            )}
                          >
                            <span className="truncate">03 · 策略梯度 PPO</span>
                            <span className="font-mono text-[10.5px] tabular-nums">+2 卡</span>
                          </button>
                        )}
                      </div>

                      <div className="mt-auto flex min-h-[48px] items-center rounded-lg bg-subtle px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
                        {selectedDemoDeckId === 'root'
                          ? '当前选中根牌组：右侧自动汇总全部子牌组内的卡片！'
                          : '当前选中子牌组：右侧仅展示归属于该子牌组的卡片。'}
                      </div>
                    </div>

                    {/* Right: Cards Belonging to Selected Deck (stationary outer frame, fade-in inner list) */}
                    <div
                      data-testid="tutorial-step1-card-pool"
                      className="flex h-full min-h-0 flex-col gap-2 rounded-xl border bg-card p-3.5"
                    >
                      <div className="flex shrink-0 items-center justify-between">
                        <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                          归属卡片池（独立记忆曲线）
                        </span>
                        <Badge variant="outline" className="font-mono text-[10.5px] tabular-nums">
                          共 {visibleDemoCards.length} 张
                        </Badge>
                      </div>

                      <div
                        key={`${selectedDemoDeckId}-${demoExtraDeckAdded}`}
                        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5 animate-fade-in"
                      >
                        {visibleDemoCards.map((c) => (
                          <div
                            key={c.id}
                            className="flex shrink-0 items-center justify-between gap-2 rounded-lg border bg-subtle/60 px-2.5 py-2 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold', c.tone)}>
                                {c.typeLabel}
                              </span>
                              <span className="truncate font-medium text-foreground">{c.title}</span>
                            </div>
                            <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                              {c.halflife}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== STEP 1: 5 Card Types Visual Comparison ==================== */}
            {activeStep === 1 && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-extrabold tracking-tight">
                      五大卡片题型图形对比：点击任意缩略图切换交互演示
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      根据学习材料形态选择最匹配的题型，复习屏会自动切换最舒适的版式与交互方式。
                    </p>
                  </div>
                  <Button type="button" size="sm" onClick={() => onNavigate('editor')}>
                    <PlusCircle className="size-4" />
                    <span>去制卡器创建</span>
                  </Button>
                </div>

                {/* 5 Wireframe Visual Cards */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {CARD_TYPE_GUIDES.map((guide) => {
                    const isSelected = selectedCardType === guide.type;
                    return (
                      <button
                        key={guide.type}
                        type="button"
                        data-card-guide={guide.type}
                        onClick={() => selectCardType(guide.type)}
                        className={cn(
                          'group flex flex-col gap-2 rounded-xl border p-3 text-left transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                          isSelected
                            ? 'border-primary bg-primary/[0.08] shadow-sm ring-1 ring-primary/35'
                            : 'border-border bg-subtle/50 hover:border-primary/40 hover:bg-card'
                        )}
                      >
                        <div className="transition-transform duration-200 group-hover:scale-[1.03]">
                          <CardTypeWireframeSVG type={guide.type} active={isSelected} />
                        </div>
                        <div>
                          <div className="text-xs font-extrabold text-foreground">
                            {guide.name}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                            {guide.tagline}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Interactive Detailed Graphic Stage for Selected Card Type */}
                <div
                  key={selectedCardType}
                  className={cn(
                    'grid items-stretch gap-6 rounded-2xl border bg-subtle/60 p-5 md:p-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)]',
                    cardAnimClass
                  )}
                >
                  {/* Left: Structured Diff Specs */}
                  <div className="flex flex-col justify-between gap-4">
                    <div className="space-y-3.5">
                      <div className="flex items-center gap-2">
                        <Badge variant="soft" className="font-bold">
                          题型图解
                        </Badge>
                        <span className={cn('text-sm font-extrabold', currentCardGuide.accentClass)}>
                          {currentCardGuide.name}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        <div className="rounded-xl border bg-card p-3.5">
                          <div className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                            最佳适用场景
                          </div>
                          <div className="mt-1 text-xs leading-relaxed font-medium text-foreground">
                            {currentCardGuide.bestFor}
                          </div>
                        </div>

                        <div className="rounded-xl border bg-card p-3.5">
                          <div className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                            界面图形版式区别
                          </div>
                          <div className="mt-1 text-xs leading-relaxed font-medium text-foreground">
                            {currentCardGuide.layoutStyle}
                          </div>
                        </div>

                        <div className="rounded-xl border border-primary/25 bg-primary/[0.06] p-3.5">
                          <div className="text-[11px] font-bold tracking-wider text-primary uppercase">
                            复习互动方式
                          </div>
                          <div className="mt-1 text-xs leading-relaxed font-medium text-foreground">
                            {currentCardGuide.interactionHint}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>← 点击上方 5 张结构图自由切换对比</span>
                      <span className="font-mono">
                        {CARD_TYPE_GUIDES.findIndex((g) => g.type === selectedCardType) + 1} / 5
                      </span>
                    </div>
                  </div>

                  {/* Right: Live Clickable Visual Graphic Simulator */}
                  <div className="tutorial-graphic-pop flex flex-col justify-between rounded-2xl border bg-card p-5 shadow-sm">
                    {/* 1. BASIC CARD GRAPHIC */}
                    {selectedCardType === 'basic' && (
                      <div className="flex h-full flex-col justify-between gap-4">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary">交互图形演示 · 问答题 / 单词闪卡</Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setBasicRevealed((v) => !v)}
                          >
                            {basicRevealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                            <span>{basicRevealed ? '折叠答案线' : '点击揭晓背面解析'}</span>
                          </Button>
                        </div>

                        <div className="rounded-xl border bg-subtle/60 p-4">
                          <div className="text-[11px] font-bold text-muted-foreground">正面提问区</div>
                          <div className="mt-1.5 text-base font-extrabold text-foreground">
                            什么是马尔可夫性质（Markov Property）？
                          </div>
                        </div>

                        <div className="relative flex items-center justify-center">
                          <div className="w-full border-t border-dashed border-primary/50" />
                          <span className="absolute rounded-full border bg-card px-3 py-0.5 text-[11px] font-bold text-primary">
                            答案分隔线
                          </span>
                        </div>

                        <div
                          data-testid="tutorial-basic-answer-box"
                          onClick={() => {
                            if (!basicRevealed) setBasicRevealed(true);
                          }}
                          className={cn(
                            'flex min-h-[86px] flex-col justify-center rounded-xl border p-4 transition-all duration-300',
                            basicRevealed
                              ? 'border-emerald-500/40 bg-emerald-500/[0.07] opacity-100'
                              : 'cursor-pointer border-dashed bg-muted/40 opacity-85 hover:border-primary/45 hover:bg-muted/60'
                          )}
                        >
                          {basicRevealed ? (
                            <div className="space-y-2 text-xs leading-relaxed animate-fade-in">
                              <div className="font-bold text-emerald-700 dark:text-emerald-300">
                                背面解析：未来状态的概率分布仅取决于当前状态与当前动作，与历史路径无关。
                              </div>
                              <div className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                <Sparkles className="size-3" />
                                <span>巧记口诀：未来只看当下，不问过去</span>
                              </div>
                            </div>
                          ) : (
                            <div className="py-2 text-center text-xs text-muted-foreground">
                              按下键盘 <Kbd>Space</Kbd> 或点击此处揭晓答案线下方内容
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 2. CLOZE CARD GRAPHIC */}
                    {selectedCardType === 'cloze' && (
                      <div className="flex h-full flex-col justify-between gap-4">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary">交互图形演示 · 填空挖空题</Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setClozeRevealed((prev) => {
                                const both = prev.c1 && prev.c2;
                                return { c1: !both, c2: !both };
                              })
                            }
                          >
                            <span>{clozeRevealed.c1 && clozeRevealed.c2 ? '重新隐藏挖空' : '全部展开'}</span>
                          </Button>
                        </div>

                        <div className="rounded-xl border bg-subtle/60 p-5 text-sm leading-8 text-foreground">
                          在 DHP 遗忘动力学模型中，当复习间隔 Δt 恰好等于记忆半衰期 h 时，卡片的召回概率为{' '}
                          <button
                            type="button"
                            onClick={() => setClozeRevealed((p) => ({ ...p, c1: !p.c1 }))}
                            className={cn(
                              'mx-0.5 inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-extrabold transition-all duration-200',
                              clozeRevealed.c1
                                ? 'bg-emerald-500/18 text-emerald-700 ring-1 ring-emerald-500/45 dark:text-emerald-300'
                                : 'border border-dashed border-primary bg-primary/12 text-primary hover:bg-primary/20'
                            )}
                          >
                            {clozeRevealed.c1 ? '50%（p = 0.5）' : '[ ? 点击揭晓 #1 ]'}
                          </button>
                          ；而 SSP-MMC 调度器通过{' '}
                          <button
                            type="button"
                            onClick={() => setClozeRevealed((p) => ({ ...p, c2: !p.c2 }))}
                            className={cn(
                              'mx-0.5 inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-extrabold transition-all duration-200',
                              clozeRevealed.c2
                                ? 'bg-emerald-500/18 text-emerald-700 ring-1 ring-emerald-500/45 dark:text-emerald-300'
                                : 'border border-dashed border-primary bg-primary/12 text-primary hover:bg-primary/20'
                            )}
                          >
                            {clozeRevealed.c2 ? '贝尔曼值迭代' : '[ ? 点击揭晓 #2 ]'}
                          </button>
                          {' '}求解最小总记忆时间成本。
                        </div>

                        <div className="rounded-lg border border-dashed bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
                          特点：完整句子上下文始终可见，仅对关键术语挖空，适合高密度精准考点。
                        </div>
                      </div>
                    )}

                    {/* 3. PASSAGE CARD GRAPHIC */}
                    {selectedCardType === 'passage' && (
                      <div className="flex h-full flex-col justify-between gap-3.5">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary">交互图形演示 · 宽屏学术精读版式</Badge>
                          <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                            自动展开双栏 + TOC
                          </span>
                        </div>

                        <div className="grid gap-3 rounded-xl border bg-subtle/60 p-3.5 sm:grid-cols-[1.5fr_0.9fr]">
                          <div className="space-y-2.5 rounded-lg border bg-card p-3.5">
                            <div className="text-xs font-extrabold text-sky-600 dark:text-sky-400">
                              {passageSection === 0 ? '§ 1. 贝尔曼期望方程推导' : '§ 2. 压缩映射不动点收敛性'}
                            </div>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {passageSection === 0
                                ? '将回报拆解为即时奖励与折扣后续价值：V(s) = E[ R_{t+1} + γ V(S_{t+1}) ]，形成自洽递归结构。'
                                : '由于折扣因子 γ ∈ [0, 1)，贝尔曼最优算子 T* 在无穷范数下满足 γ-压缩映射，必存在唯一最优值函数 V*。'}
                            </p>
                            <div className="space-y-1.5 border-t pt-2">
                              <div className="text-[11px] font-bold text-foreground">自检通关核对表：</div>
                              {['能独立写出递推展开式', '能证明 γ < 1 时的唯一不动点'].map((cp, i) => (
                                <button
                                  key={cp}
                                  type="button"
                                  onClick={() =>
                                    setPassageChecks((prev) => prev.map((v, idx) => (idx === i ? !v : v)))
                                  }
                                  className="flex w-full items-center gap-1.5 text-left text-[11px] text-foreground/90 hover:text-primary"
                                >
                                  <CheckCircle2
                                    className={cn(
                                      'size-3.5 shrink-0',
                                      passageChecks[i] ? 'text-primary' : 'text-muted-foreground/40'
                                    )}
                                  />
                                  <span className={cn(passageChecks[i] && 'line-through opacity-70')}>
                                    {cp}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
                            <div className="text-[10.5px] font-bold tracking-wider text-muted-foreground uppercase">
                              右侧浮动目录 (TOC)
                            </div>
                            {['1. 期望方程推导', '2. 压缩映射收敛'].map((heading, idx) => (
                              <button
                                key={heading}
                                type="button"
                                onClick={() => setPassageSection(idx)}
                                className={cn(
                                  'rounded-md px-2 py-1.5 text-left text-[11px] font-semibold transition-colors',
                                  passageSection === idx
                                    ? 'bg-primary/14 text-brand-ink'
                                    : 'text-muted-foreground hover:bg-muted'
                                )}
                              >
                                {heading}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 4. CHOICE CARD GRAPHIC */}
                    {selectedCardType === 'choice' && (
                      <div className="flex h-full flex-col justify-between gap-3.5">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary">交互图形演示 · 选择题即时判题</Badge>
                          {selectedChoice && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setSelectedChoice(null)}
                            >
                              重置选项
                            </Button>
                          )}
                        </div>

                        <div className="text-sm font-bold text-foreground">
                          以下哪项操作会触发 DMplan 的「当日短时回炉巩固」机制？
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                          {[
                            { id: 'A', text: '首次复习点击「认识」', correct: false },
                            { id: 'B', text: '首次复习点击「模糊」或「忘记」', correct: true },
                            { id: 'C', text: '直接点击右上角「标熟」', correct: false },
                            { id: 'D', text: '仅在牌组页浏览卡片', correct: false },
                          ].map((opt) => {
                            const picked = selectedChoice === opt.id;
                            const showResult = selectedChoice !== null;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setSelectedChoice(opt.id)}
                                className={cn(
                                  'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-all duration-200',
                                  !showResult
                                    ? 'bg-subtle/60 hover:border-primary/45 hover:bg-card'
                                    : opt.correct
                                    ? 'border-emerald-500 bg-emerald-500/15 font-bold text-emerald-700 dark:text-emerald-300'
                                    : picked
                                    ? 'border-rose-500 bg-rose-500/14 text-rose-700 dark:text-rose-300'
                                    : 'opacity-55'
                                )}
                              >
                                <span>
                                  <strong className="mr-1.5">{opt.id}.</strong>
                                  {opt.text}
                                </span>
                                {showResult && opt.correct && (
                                  <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                                )}
                                {showResult && picked && !opt.correct && (
                                  <XCircle className="size-4 shrink-0 text-rose-500" />
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <div className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted-foreground">
                          {selectedChoice
                            ? selectedChoice === 'B'
                              ? '回答正确！点击模糊或忘记会自动排入当日队尾巩固，不虚增跨天间隔。'
                              : '再想想：只有「模糊 / 忘记」会触发当日短时回炉巩固（正确答案为 B）。'
                            : '点击上方任意选项 A/B/C/D，体验选择题即时判题动画！'}
                        </div>
                      </div>
                    )}

                    {/* 5. IMAGE OCCLUSION CARD GRAPHIC */}
                    {selectedCardType === 'occlusion' && (
                      <div className="flex h-full flex-col justify-between gap-3.5">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary" className="gap-1">
                            <ImageIcon className="size-3.5" />
                            <span>交互图形演示 · 点击色块掀开遮罩</span>
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const allOpen = revealedMasks.m1 && revealedMasks.m2 && revealedMasks.m3;
                              setRevealedMasks(allOpen ? {} : { m1: true, m2: true, m3: true });
                            }}
                          >
                            {revealedMasks.m1 && revealedMasks.m2 && revealedMasks.m3
                              ? '重新盖上遮罩'
                              : '全部揭晓'}
                          </Button>
                        </div>

                        {/* Interactive Diagram with Clickable Occlusion Rectangles */}
                        <div className="relative overflow-hidden rounded-xl border bg-gradient-to-br from-teal-500/[0.08] via-card to-sky-500/[0.08] p-4">
                          <svg viewBox="0 0 420 175" className="w-full" fill="none">
                            {/* Underlying diagram */}
                            <rect x="20" y="24" width="140" height="50" rx="12" fill="var(--card)" stroke="#14b886" strokeWidth="2" />
                            <text x="90" y="54" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
                              智能体 π(a | s)
                            </text>

                            <rect x="260" y="24" width="140" height="50" rx="12" fill="var(--card)" stroke="#3b82f6" strokeWidth="2" />
                            <text x="330" y="54" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
                              环境 P(s&apos;, r | s, a)
                            </text>

                            <path d="M160 49 H252" stroke="#0ea5e9" strokeWidth="2.5" />
                            <polygon points="256,49 246,43 246,55" fill="#0ea5e9" />

                            <path d="M330 74 V136 H90 V80" stroke="#f59e0b" strokeWidth="2.5" strokeDasharray="5 4" />
                            <polygon points="90,76 84,86 96,86" fill="#f59e0b" />

                            <rect x="148" y="114" width="124" height="42" rx="10" fill="var(--card)" stroke="#f59e0b" strokeWidth="2" />
                            <text x="210" y="140" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
                              奖励 R 与新状态 S&apos;
                            </text>

                            {/* Interactive Occlusion Masks */}
                            <g
                              className="cursor-pointer"
                              onClick={() => setRevealedMasks((p) => ({ ...p, m1: !p.m1 }))}
                            >
                              <rect
                                x="24"
                                y="28"
                                width="132"
                                height="42"
                                rx="9"
                                fill={revealedMasks.m1 ? 'rgba(20,184,134,0.12)' : '#8b5cf6'}
                                stroke="#8b5cf6"
                                strokeWidth="2"
                                strokeDasharray={revealedMasks.m1 ? '4 3' : undefined}
                              />
                              {!revealedMasks.m1 && (
                                <text x="90" y="54" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">
                                  遮罩 #1（点击揭晓）
                                </text>
                              )}
                            </g>

                            <g
                              className="cursor-pointer"
                              onClick={() => setRevealedMasks((p) => ({ ...p, m2: !p.m2 }))}
                            >
                              <rect
                                x="264"
                                y="28"
                                width="132"
                                height="42"
                                rx="9"
                                fill={revealedMasks.m2 ? 'rgba(59,130,246,0.12)' : '#0ea5e9'}
                                stroke="#0ea5e9"
                                strokeWidth="2"
                                strokeDasharray={revealedMasks.m2 ? '4 3' : undefined}
                              />
                              {!revealedMasks.m2 && (
                                <text x="330" y="54" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">
                                  遮罩 #2（点击揭晓）
                                </text>
                              )}
                            </g>

                            <g
                              className="cursor-pointer"
                              onClick={() => setRevealedMasks((p) => ({ ...p, m3: !p.m3 }))}
                            >
                              <rect
                                x="152"
                                y="118"
                                width="116"
                                height="34"
                                rx="8"
                                fill={revealedMasks.m3 ? 'rgba(245,158,11,0.12)' : '#f59e0b'}
                                stroke="#f59e0b"
                                strokeWidth="2"
                                strokeDasharray={revealedMasks.m3 ? '4 3' : undefined}
                              />
                              {!revealedMasks.m3 && (
                                <text x="210" y="139" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">
                                  遮罩 #3（点击揭晓）
                                </text>
                              )}
                            </g>
                          </svg>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== STEP 2: Fast Card Authoring & Cloze Pipeline ==================== */}
            {activeStep === 2 && (
              <div className="grid items-center gap-8 lg:grid-cols-[0.95fr_1.15fr]">
                <div className="space-y-4">
                  <Badge variant="soft">STEP 03 · 制卡与公式渲染流</Badge>
                  <h3 className="text-xl font-extrabold tracking-tight">
                    所见即所得制卡：一键挖空 + 全离线 KaTeX 公式
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    点击右侧 3 个阶段按钮，手动切换查看源码如何一键转为带公式的挖空闪卡：
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 0 as const, label: '① 原始笔记输入' },
                      { id: 1 as const, label: '② 一键挖空预览' },
                      { id: 2 as const, label: '③ 复习揭晓高亮' },
                    ].map((btn) => (
                      <Button
                        key={btn.id}
                        type="button"
                        size="sm"
                        data-testid={`tutorial-step3-phase-${btn.id}`}
                        aria-pressed={editorDemoPhase === btn.id}
                        variant={editorDemoPhase === btn.id ? 'default' : 'outline'}
                        onClick={() => setEditorDemoPhase(btn.id)}
                      >
                        {btn.label}
                      </Button>
                    ))}
                  </div>
                  <div className="pt-2">
                    <Button type="button" onClick={() => onNavigate('editor')}>
                      <PlusCircle className="size-4" />
                      <span>打开富文本制卡器</span>
                      <ArrowRight className="size-4" />
                    </Button>
                  </div>
                </div>

                {/* Graphic Flow Visual */}
                <div className="tutorial-graphic-pop rounded-2xl border bg-subtle p-5 shadow-inner">
                  <svg viewBox="0 0 420 56" className="mb-4 w-full" fill="none">
                    {['输入题干 / 公式', '选中一键挖空', '复习实时渲染'].map((lbl, idx) => {
                      const active = editorDemoPhase >= idx;
                      const x = 10 + idx * 142;
                      return (
                        <g key={lbl}>
                          <rect
                            x={x}
                            y="8"
                            width="118"
                            height="38"
                            rx="10"
                            fill={active ? 'rgba(20,184,134,0.16)' : 'var(--card)'}
                            stroke={active ? '#14b886' : 'var(--border)'}
                            strokeWidth={active ? 2 : 1.2}
                          />
                          <text
                            x={x + 59}
                            y="31"
                            textAnchor="middle"
                            fill="currentColor"
                            fontSize="12"
                            fontWeight={active ? '700' : '500'}
                          >
                            {lbl}
                          </text>
                          {idx < 2 && (
                            <path
                              d={`M ${x + 122} 27 H ${x + 138}`}
                              stroke={editorDemoPhase > idx ? '#14b886' : 'var(--border)'}
                              strokeWidth="2"
                            />
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  <div
                    key={editorDemoPhase}
                    className="tutorial-graphic-pop rounded-xl border bg-card p-5 shadow-xs"
                  >
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <Badge variant="outline">
                        {editorDemoPhase === 0 && '编辑态源码'}
                        {editorDemoPhase === 1 && '复习态（答案已隐藏）'}
                        {editorDemoPhase === 2 && '揭晓态（高亮核对）'}
                      </Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        离线 KaTeX 引擎
                      </span>
                    </div>
                    <div className="text-sm leading-7 text-foreground">
                      半衰期遗忘曲线方程为{' '}
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-brand-ink">
                        p(Δt, h) = 2^(-Δt / h)
                      </code>
                      ，当间隔等于半衰期时召回概率恰好为{' '}
                      {editorDemoPhase === 0 && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs text-amber-700 dark:text-amber-300">
                          {'{{c1::50%::关键数值}}'}
                        </span>
                      )}
                      {editorDemoPhase === 1 && (
                        <span className="inline-flex rounded-md border border-dashed border-primary bg-primary/12 px-2.5 py-0.5 text-xs font-bold text-primary">
                          [ ? 关键数值 ]
                        </span>
                      )}
                      {editorDemoPhase === 2 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/18 px-2.5 py-0.5 text-xs font-extrabold text-emerald-600 ring-1 ring-emerald-500/40 dark:text-emerald-300">
                          <CheckCircle2 className="size-3.5" />
                          <span>50%</span>
                        </span>
                      )}
                      。
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== STEP 3: Interactive SVG Forgetting Curve ==================== */}
            {activeStep === 3 && (
              <div className="grid items-center gap-8 lg:grid-cols-[0.95fr_1.15fr]">
                <div className="space-y-4">
                  <Badge variant="soft">STEP 04 · 动态记忆半衰期图解</Badge>
                  <h3 className="text-xl font-extrabold tracking-tight">
                    点击四档评分按钮，直观观察遗忘曲线如何被拉平
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    每次复习点击不同反馈后，SSP-MMC + DHP 引擎会实时调整卡片的记忆半衰期 h 与下一次最佳复习临界点：
                  </p>

                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        { id: 'good', label: '认识 (1)', sub: '稳步拉长' },
                        { id: 'hard', label: '模糊 (2)', sub: '当日巩固' },
                        { id: 'again', label: '忘记 (3)', sub: '重学回炉' },
                        { id: 'easy', label: '熟知 (4)', sub: '长效跃迁' },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.id}
                        type="button"
                        onClick={() => setDemoRating(btn.id)}
                        className={cn(
                          'flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-all duration-200',
                          demoRating === btn.id
                            ? 'border-primary bg-primary/12 shadow-xs ring-1 ring-primary/40'
                            : 'bg-card hover:border-primary/35'
                        )}
                      >
                        <span className="text-xs font-bold text-foreground">{btn.label}</span>
                        <span className="text-[11px] text-muted-foreground">{btn.sub}</span>
                      </button>
                    ))}
                  </div>

                  <div className="pt-1">
                    <Button type="button" onClick={onStartStudy}>
                      <Play className="size-4" fill="currentColor" />
                      <span>开始真实复习体验</span>
                    </Button>
                  </div>
                </div>

                {/* Live Interactive SVG Forgetting Curve */}
                <div className="tutorial-graphic-pop rounded-2xl border bg-subtle p-5 shadow-inner">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-foreground">
                      DHP 半衰期衰减曲线（当前：{ratingConfig.label}）
                    </span>
                    <Badge variant="soft" className="font-mono">
                      h = {ratingConfig.nextHalflife} 天 · {ratingConfig.nextDue}
                    </Badge>
                  </div>

                  <div className="rounded-xl border bg-card p-4">
                    <svg viewBox="0 0 380 176" className="w-full" fill="none">
                      {/* Grid lines */}
                      <line x1="36" y1="24" x2="356" y2="24" stroke="var(--border)" strokeDasharray="3 3" />
                      <line x1="36" y1="86" x2="356" y2="86" stroke="#14b886" strokeOpacity="0.4" strokeDasharray="4 4" />
                      <line x1="36" y1="148" x2="356" y2="148" stroke="var(--border)" />
                      <line x1="36" y1="24" x2="36" y2="148" stroke="var(--border)" />

                      <text x="28" y="28" textAnchor="end" fill="currentColor" fontSize="9.5" opacity="0.6">100%</text>
                      <text x="28" y="89" textAnchor="end" fill="#14b886" fontSize="9.5" fontWeight="700">50%</text>
                      <text x="28" y="151" textAnchor="end" fill="currentColor" fontSize="9.5" opacity="0.6">0%</text>
                      <text x="36" y="164" fill="currentColor" fontSize="9.5" opacity="0.6">0天</text>
                      <text x="196" y="164" textAnchor="middle" fill="currentColor" fontSize="9.5" opacity="0.6">10天</text>
                      <text x="356" y="164" textAnchor="end" fill="currentColor" fontSize="9.5" opacity="0.6">20天</text>

                      {/* Baseline reference curve (initial h=1.2d) */}
                      <path
                        d={buildCurvePath(1.2)}
                        stroke="currentColor"
                        strokeOpacity="0.22"
                        strokeWidth="2"
                        strokeDasharray="4 4"
                      />

                      {/* Dynamic morphed active curve */}
                      <path
                        d={buildCurvePath(ratingConfig.nextHalflife)}
                        stroke={ratingConfig.color}
                        strokeWidth="3"
                        strokeLinecap="round"
                        style={{ transition: 'd 380ms cubic-bezier(0.22, 1, 0.36, 1), stroke 250ms ease' }}
                      />
                    </svg>

                    <div className="mt-3 space-y-2 border-t pt-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">记忆持久度进度</span>
                        <span className="font-bold text-primary tabular-nums">
                          {ratingConfig.persistence}%
                        </span>
                      </div>
                      <Progress value={ratingConfig.persistence} className="h-2" />
                      <p className="text-xs text-muted-foreground">{ratingConfig.note}</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== STEP 4: README Incremental Reading ==================== */}
            {activeStep === 4 && (
              <div className="grid items-center gap-8 lg:grid-cols-[0.95fr_1.15fr]">
                <div className="space-y-4">
                  <Badge variant="soft">STEP 05 · 渐进精读与划词制卡</Badge>
                  <h3 className="text-xl font-extrabold tracking-tight">
                    把长篇 Markdown 文档变成结构化精读课 + 自动闪卡
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    按 <Kbd>Ctrl+I</Kbd> 导入任意 <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">README.md</code> 或学习笔记，系统自动按标题切分章节；阅读时划选关键结论即可一键沉淀到复习队列。
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <Button
                      type="button"
                      variant={readerExtracted ? 'outline' : 'default'}
                      onClick={() => setReaderExtracted((v) => !v)}
                    >
                      <Highlighter className="size-4" />
                      <span>{readerExtracted ? '重置划词演示' : '点击模拟「划词一键制卡」'}</span>
                    </Button>
                    <Button type="button" variant="outline" onClick={() => onNavigate('reader')}>
                      <BookOpen className="size-4" />
                      <span>打开精读工作台</span>
                    </Button>
                  </div>
                </div>

                {/* Graphic Reader Demo */}
                <div className="tutorial-graphic-pop rounded-2xl border bg-subtle p-5 shadow-inner">
                  <div className="mb-3 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-bold text-foreground">
                      <BookOpen className="size-4 text-primary" />
                      <span>README 精读纸面图解</span>
                    </span>
                    <Badge
                      variant={readerExtracted ? 'soft' : 'secondary'}
                      className="transition-transform duration-300"
                    >
                      关联闪卡数：{readerExtracted ? '4 张 (+1 新卡!)' : '3 张'}
                    </Badge>
                  </div>

                  <div className="rounded-xl border bg-card p-4 shadow-xs">
                    <div className="mb-2 text-sm font-bold">§ 3.2 为什么需要渐进精读？</div>
                    <p className="text-xs leading-6 text-muted-foreground">
                      面对数十页的技术文档，一次性通读极易遗忘。将正文按节拆解，并用鼠标划选{' '}
                      <span
                        className={cn(
                          'rounded px-1 py-0.5 transition-all duration-300',
                          readerExtracted
                            ? 'bg-primary/22 font-bold text-brand-ink ring-1 ring-primary/45'
                            : 'underline decoration-primary/50 decoration-dashed underline-offset-4'
                        )}
                      >
                        核心定义与关键公式推导结论
                      </span>
                      {' '}直接转化为间隔重复挖空卡，才能形成长期记忆复利。
                    </p>

                    <div
                      className={cn(
                        'mt-4 flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs transition-all duration-300',
                        readerExtracted
                          ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-dashed bg-subtle text-muted-foreground'
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-semibold">
                        {readerExtracted ? (
                          <>
                            <CheckCircle2 className="size-4 text-emerald-500" />
                            <span>已提炼为新挖空卡并关联到原文档！</span>
                          </>
                        ) : (
                          <span>点击左侧「模拟划词一键制卡」查看提炼动效</span>
                        )}
                      </span>
                      <Badge variant={readerExtracted ? 'soft' : 'outline'}>
                        {readerExtracted ? '已入库' : '待划词'}
                      </Badge>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== STEP 5: Check-in Calendar & Offline Backup ==================== */}
            {activeStep === 5 && (
              <div className="grid items-center gap-8 lg:grid-cols-[0.95fr_1.15fr]">
                <div className="space-y-4">
                  <Badge variant="soft">STEP 06 · 连签日历与离线同步</Badge>
                  <h3 className="text-xl font-extrabold tracking-tight">
                    点亮每一天的坚持印记，本地原子存储跨端无忧
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    点击左侧栏底部或首页的<strong>「连续坚持 X 天」</strong>即可打开完整月度打卡日历；所有数据以纯本地 JSON 原子化持久化，支持 Windows ⇄ Ubuntu 一键导出迁移。
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <Button type="button" onClick={() => onNavigate('calendar')}>
                      <CalendarDays className="size-4" />
                      <span>查看我的打卡日历</span>
                    </Button>
                    <Button type="button" variant="outline" onClick={() => onNavigate('settings')}>
                      <Settings className="size-4" />
                      <span>备份与偏好设置</span>
                    </Button>
                  </div>
                </div>

                {/* Interactive Graphic Mini-Calendar + Cross-Platform Sync SVG */}
                <div className="tutorial-graphic-pop flex flex-col gap-4 rounded-2xl border bg-subtle p-5 shadow-inner">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-bold text-foreground">
                      <Flame className="size-4 text-amber-500" />
                      <span>点击任意日期格亲自点亮打卡：</span>
                    </span>
                    <Badge variant="soft" className="tabular-nums">
                      本周已打卡 {demoCheckedDays.length} / 7 天
                    </Badge>
                  </div>

                  <div className="grid grid-cols-7 gap-2 rounded-xl border bg-card p-3.5 shadow-xs">
                    {['一', '二', '三', '四', '五', '六', '日'].map((w, idx) => {
                      const lit = demoCheckedDays.includes(idx);
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => toggleDemoDay(idx)}
                          className={cn(
                            'flex flex-col items-center gap-1 rounded-lg border py-2.5 text-xs transition-all duration-200 active:scale-95',
                            lit
                              ? 'border-primary/45 bg-primary/14 font-bold text-brand-ink shadow-xs'
                              : 'border-border bg-subtle/60 text-muted-foreground hover:border-primary/35'
                          )}
                        >
                          <span className="text-[10px]">周{w}</span>
                          {lit ? (
                            <span className="whitespace-nowrap rounded-full bg-primary/20 px-1.5 py-0.5 text-[9.5px] leading-none font-bold text-brand-ink">
                              已打卡
                            </span>
                          ) : (
                            <span className="text-[10px] opacity-60">点击</span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Windows <-> Ubuntu SVG Diagram */}
                  <div className="flex items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <ShieldCheck className="size-4 text-primary" />
                      <span>Windows (.exe) ⇄ .dmplan.json ⇄ Ubuntu (.deb)</span>
                    </div>
                    <Badge variant="outline">原子落盘 + 每日快照</Badge>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Manual Stepper Controls */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t pt-5">
            <Button
              type="button"
              variant="outline"
              disabled={activeStep === 0}
              onClick={() => goToStep(activeStep - 1)}
            >
              <ChevronLeft className="size-4" />
              <span>上一页</span>
            </Button>

            <div className="flex items-center gap-2" role="tablist" aria-label="教程步骤指示器">
              {TUTORIAL_STEPS.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={activeStep === idx}
                  aria-label={`第 ${idx + 1} 步：${s.title}`}
                  onClick={() => goToStep(idx)}
                  className={cn(
                    'h-2.5 rounded-full transition-all duration-300',
                    activeStep === idx
                      ? 'w-8 bg-primary'
                      : 'w-2.5 bg-muted-foreground/30 hover:bg-primary/50'
                  )}
                />
              ))}
            </div>

            {activeStep < TUTORIAL_STEPS.length - 1 ? (
              <Button type="button" onClick={() => goToStep(activeStep + 1)}>
                <span>下一页：{TUTORIAL_STEPS[activeStep + 1].title}</span>
                <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button
                type="button"
                data-testid="tutorial-complete-btn"
                title="完成后将自动隐藏左侧栏的「使用教程」入口，随时可在设置中恢复"
                onClick={() => {
                  if (onCompleteTutorial) {
                    onCompleteTutorial();
                  } else {
                    onNavigate('today');
                  }
                }}
              >
                <Sparkles className="size-4" />
                <span>完成教程，进入工作台</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Keyboard Shortcuts Reference */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-bold">
            <ListChecks className="size-4 text-primary" />
            <span>全局高频快捷键速查</span>
          </CardTitle>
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
