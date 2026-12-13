import {
  Deck,
  DMplanDatabase,
  FocusSession,
  PlanTask,
  ReadingDocument,
  ReviewLogEntry,
  StudyCard,
} from '../types/models';
import { createInitialFSRSState, toLocalDateKey } from './fsrs';

/** Clean inline SVG diagram for Image Occlusion demonstration (MDP Agent-Environment Loop). */
function buildMdpDiagramDataUrl(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="420" viewBox="0 0 840 420">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="840" y2="420" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F0FDFA"/>
        <stop offset="100%" stop-color="#EFF6FF"/>
      </linearGradient>
    </defs>
    <rect width="840" height="420" rx="24" fill="url(#bg)"/>
    <text x="420" y="46" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#0F172A">强化学习马尔可夫决策过程 (MDP) 闭环交互架构图</text>

    <!-- Agent Box -->
    <rect x="230" y="84" width="380" height="92" rx="18" fill="#FFFFFF" stroke="#14B886" stroke-width="3"/>
    <text x="420" y="125" text-anchor="middle" font-family="sans-serif" font-size="19" font-weight="700" fill="#0F766E">智能体 Agent · 策略 π(a | s)</text>
    <text x="420" y="154" text-anchor="middle" font-family="sans-serif" font-size="13.5" fill="#64748B">根据当前状态选择最大化长期价值的动作</text>

    <!-- Environment Box -->
    <rect x="230" y="264" width="380" height="96" rx="18" fill="#FFFFFF" stroke="#3B82F6" stroke-width="3"/>
    <text x="420" y="305" text-anchor="middle" font-family="sans-serif" font-size="19" font-weight="700" fill="#1D4ED8">环境 Environment · P(s', r | s, a)</text>
    <text x="420" y="336" text-anchor="middle" font-family="sans-serif" font-size="13.5" fill="#64748B">无后效状态转移与即时标量反馈</text>

    <!-- Right Arrow: Action A_t -->
    <path d="M610 130 H724 V312 H618" fill="none" stroke="#0EA5E9" stroke-width="3.5" stroke-dasharray="0"/>
    <polygon points="618,312 632,304 632,320" fill="#0EA5E9"/>
    <rect x="642" y="196" width="158" height="52" rx="12" fill="#E0F2FE" stroke="#0284C7" stroke-width="2"/>
    <text x="721" y="228" text-anchor="middle" font-family="sans-serif" font-size="17.5" font-weight="700" fill="#0369A1">执行动作 Aₜ</text>

    <!-- Left Outer Arrow: State S_{t+1} -->
    <path d="M230 322 H108 V124 H222" fill="none" stroke="#10B981" stroke-width="3.5"/>
    <polygon points="222,124 208,116 208,132" fill="#10B981"/>
    <rect x="34" y="168" width="164" height="50" rx="12" fill="#DCFCE7" stroke="#059669" stroke-width="2"/>
    <text x="116" y="199" text-anchor="middle" font-family="sans-serif" font-size="17.5" font-weight="700" fill="#065F46">新状态 Sₜ₊₁</text>

    <!-- Left Inner Arrow: Reward R_{t+1} -->
    <path d="M230 292 H210 V154 H222" fill="none" stroke="#F59E0B" stroke-width="3" stroke-dasharray="6 4"/>
    <polygon points="222,154 208,147 208,161" fill="#F59E0B"/>
    <rect x="52" y="238" width="154" height="46" rx="12" fill="#FEF3C7" stroke="#D97706" stroke-width="2"/>
    <text x="129" y="267" text-anchor="middle" font-family="sans-serif" font-size="17.5" font-weight="700" fill="#92400E">即时奖励 Rₜ₊₁</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function createEmptyDatabase(): DMplanDatabase {
  return {
    schemaVersion: 1,
    decks: [],
    cards: [],
    documents: [],
    readerFolders: [],
    reviewLogs: [],
    tasks: [],
    focusSessions: [],
    settings: {
      theme: 'light',
      fontScale: 'normal',
      readerWidth: 'standard',
      schedulerAlgorithm: 'ssp-mmc',
      autoStartFocusOnStudy: true,
      focusDurationMinutes: 25,
      showKeyboardHints: true,
      vacationPostponeDays: 0,
      dayRolloverHour: 4,
      hideTutorialInSidebar: false,
      sidebarCollapsed: false,
      enable3DBookshelf: false,
      autoCheckUpdates: true,
      autoDownloadUpdates: true,
      updateMirrorFallback: true,
      updateMirrorPrefix: '',
      skippedUpdateVersion: '',
    },
  };
}

export function createSeedDatabase(now: Date = new Date()): DMplanDatabase {
  const nowIso = now.toISOString();
  const pastDays = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
  const futureDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
  const todayKey = toLocalDateKey(now);
  const tomorrowKey = toLocalDateKey(new Date(now.getTime() + 86_400_000));

  const decks: Deck[] = [
    {
      id: 'deck_ai_root',
      name: '强化学习与决策科学',
      parentId: null,
      description: '涵盖 MDP 五元组、贝尔曼期望/最优方程、长文数学推导精读与概念闪卡。',
      icon: 'BrainCircuit',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: pastDays(28),
      updatedAt: nowIso,
    },
    {
      id: 'deck_mdp',
      name: 'MDP 与贝尔曼方程精讲',
      parentId: 'deck_ai_root',
      description: '条件期望、马尔可夫无后效性、价值函数递推与最优策略算子。',
      icon: 'Sigma',
      accentColor: '#10B981',
      dailyNewLimit: 15,
      dailyReviewLimit: 100,
      desiredRetention: 0.9,
      createdAt: pastDays(25),
      updatedAt: nowIso,
    },
    {
      id: 'deck_sys_root',
      name: 'C++ 与机器人工程实战',
      parentId: null,
      description: 'Modern C++ 内存管理、CMake 依赖传递、ROS 2 通信与卡尔曼滤波工程卡片。',
      icon: 'Cpu',
      accentColor: '#3B82F6',
      dailyNewLimit: 20,
      dailyReviewLimit: 100,
      desiredRetention: 0.9,
      createdAt: pastDays(21),
      updatedAt: nowIso,
    },
    {
      id: 'deck_vocab',
      name: '学术论文高频核心英语',
      parentId: null,
      description: '计算机与顶会论文常见高阶词汇、精准释义、学术例句与词根助记。',
      icon: 'BookOpenCheck',
      accentColor: '#F59E0B',
      dailyNewLimit: 25,
      dailyReviewLimit: 150,
      desiredRetention: 0.9,
      createdAt: pastDays(30),
      updatedAt: nowIso,
    },
  ];

  const mdpDocMarkdown = `# 从马尔可夫决策过程（MDP）到贝尔曼方程

> [!IMPORTANT]
> **贝尔曼方程**（Bellman Equation）是动态规划与强化学习的数学基石。它将无限步随机交互序列递归拆解为当前步的**即时奖励**与下一状态的**折扣期望价值**之和。

## 一、全期望公式与折扣收敛性

当给定前置条件 $Y = y$ 且中间经过随机变量 $Z$ 时，可借助**全期望公式**（Law of Total Expectation）分步展开加权平均：

$$\\mathbb{E}[X \\mid Y = y] = \\sum_z \\Pr(Z = z \\mid Y = y) \\, \\mathbb{E}[X \\mid Y = y, Z = z]$$

在强化学习中，当折扣因子满足 $0 \\le \\gamma < 1$ 时，无穷等比级数严格收敛于有限值：

$$\\sum_{k=0}^{\\infty} \\gamma^k = \\frac{1}{1 - \\gamma}$$

只要单步奖励满足 $\\lvert R_{t+k+1} \\rvert \\le R_{\\max}$，累积折扣回报上界即不超过 $\\frac{R_{\\max}}{1 - \\gamma}$，从数学上保证长期价值函数不会发散。

## 二、马尔可夫性质与五元组定义

环境满足**马尔可夫性质**（无后效性）是指：下一时刻的状态和奖励仅取决于当前的 $(S_t, A_t)$，与更早之前的历史轨迹无关：

$$\\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t, \\dots, S_0, A_0) = \\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t)$$

客观环境规则由五元组 $\\langle \\mathcal{S}, \\mathcal{A}, P, R, \\gamma \\rangle$ 完整刻画：

- **状态空间**：环境中所有可能处境构成的集合 $\\mathcal{S}$
- **动作空间**：智能体可执行的所有动作构成的集合 $\\mathcal{A}$
- **状态转移概率**：在状态 $s$ 执行动作 $a$ 后转移到 $s'$ 的条件分布 $P(s' \\mid s, a)$
- **奖励函数**：刻画单步交互反馈的期望即时奖励 $R(s, a)$
- **折扣因子**：权衡近期收益与远期规划视野的超参数 $\\gamma \\in [0, 1)$

## 三、贝尔曼期望方程与最优算子

对状态价值函数 $V_\\pi(s) = \\mathbb{E}_\\pi[G_t \\mid S_t = s]$ 应用回报递推关系 $G_t = R_{t+1} + \\gamma G_{t+1}$，按“策略选动作 $\\pi(a \\mid s)$”与“环境转状态 $p(s', r \\mid s, a)$”两阶段展开全期望，即可得到**贝尔曼期望方程**：

$$V_\\pi(s) = \\sum_{a \\in \\mathcal{A}} \\pi(a \\mid s) \\sum_{s', r} p(s', r \\mid s, a) \\bigl[ r + \\gamma V_\\pi(s') \\bigr]$$

求解最优策略 $\\pi_*$ 时，需严格区分两个算子：

- **最大值算子** $\\max_{a \\in \\mathcal{A}} Q_*(s, a)$：返回最优动作价值的**数值本身**，构成非线性贝尔曼最优方程。
- **最大点算子** $\\arg\\max_{a \\in \\mathcal{A}} Q_*(s, a)$：返回取得最大价值的**最优动作自变量 $a$**，用于策略提取。`;

  const documents: ReadingDocument[] = [
    {
      id: 'doc_mdp_bellman',
      title: '从马尔可夫决策过程（MDP）到贝尔曼方程',
      deckId: 'deck_mdp',
      sourceFileName: 'MDP_Bellman_README.md',
      markdown: mdpDocMarkdown,
      sections: [
        {
          id: 'sec_mdp_1',
          heading: '一、全期望公式与折扣收敛性',
          level: 2,
          completed: true,
          highlights: [
            {
              id: 'hl_1',
              quote: '只要单步奖励满足 |R_{t+k+1}| ≤ R_max，累积折扣回报上界即不超过 R_max / (1 - γ)',
              note: '面试常考：为什么连续无限步任务必须要求 γ < 1？',
              color: 'emerald',
            },
          ],
          content: `当给定前置条件 $Y = y$ 且中间经过随机变量 $Z$ 时，可借助**全期望公式**（Law of Total Expectation）分步展开加权平均：

$$\\mathbb{E}[X \\mid Y = y] = \\sum_z \\Pr(Z = z \\mid Y = y) \\, \\mathbb{E}[X \\mid Y = y, Z = z]$$

在强化学习中，当折扣因子满足 $0 \\le \\gamma < 1$ 时，无穷等比级数严格收敛于有限值：

$$\\sum_{k=0}^{\\infty} \\gamma^k = \\frac{1}{1 - \\gamma}$$

只要单步奖励满足 $\\lvert R_{t+k+1} \\rvert \\le R_{\\max}$，累积折扣回报上界即不超过 $\\frac{R_{\\max}}{1 - \\gamma}$，从数学上保证长期价值函数不会发散。`,
        },
        {
          id: 'sec_mdp_2',
          heading: '二、马尔可夫性质与五元组定义',
          level: 2,
          completed: false,
          highlights: [],
          content: `环境满足**马尔可夫性质**（无后效性）是指：下一时刻的状态和奖励仅取决于当前的 $(S_t, A_t)$，与更早之前的历史轨迹无关：

$$\\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t, \\dots, S_0, A_0) = \\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t)$$

客观环境规则由五元组 $\\langle \\mathcal{S}, \\mathcal{A}, P, R, \\gamma \\rangle$ 完整刻画：

- **状态空间**：环境中所有可能处境构成的集合 $\\mathcal{S}$
- **动作空间**：智能体可执行的所有动作构成的集合 $\\mathcal{A}$
- **状态转移概率**：在状态 $s$ 执行动作 $a$ 后转移到 $s'$ 的条件分布 $P(s' \\mid s, a)$
- **奖励函数**：刻画单步交互反馈的期望即时奖励 $R(s, a)$
- **折扣因子**：权衡近期收益与远期规划视野的超参数 $\\gamma \\in [0, 1)$`,
        },
        {
          id: 'sec_mdp_3',
          heading: '三、贝尔曼期望方程与最优算子',
          level: 2,
          completed: false,
          highlights: [],
          content: `对状态价值函数 $V_\\pi(s) = \\mathbb{E}_\\pi[G_t \\mid S_t = s]$ 应用回报递推关系 $G_t = R_{t+1} + \\gamma G_{t+1}$，按“策略选动作 $\\pi(a \\mid s)$”与“环境转状态 $p(s', r \\mid s, a)$”两阶段展开全期望，即可得到**贝尔曼期望方程**：

$$V_\\pi(s) = \\sum_{a \\in \\mathcal{A}} \\pi(a \\mid s) \\sum_{s', r} p(s', r \\mid s, a) \\bigl[ r + \\gamma V_\\pi(s') \\bigr]$$

求解最优策略 $\\pi_*$ 时，需严格区分两个算子：

- **最大值算子** $\\max_{a \\in \\mathcal{A}} Q_*(s, a)$：返回最优动作价值的**数值本身**，构成非线性贝尔曼最优方程。
- **最大点算子** $\\arg\\max_{a \\in \\mathcal{A}} Q_*(s, a)$：返回取得最大价值的**最优动作自变量 $a$**，用于策略提取。`,
        },
      ],
      lastSectionId: 'sec_mdp_2',
      createdAt: pastDays(14),
      updatedAt: nowIso,
    },
  ];

  const cards: StudyCard[] = [
    // 1. Long-Form Passage Card ("开始后大段精读样式" — README / Reader Layout!)
    {
      id: 'card_mdp_passage_1',
      deckId: 'deck_mdp',
      cardType: 'passage',
      title: '精读推导 · 贝尔曼期望方程两阶段全期望展开',
      front: `# 贝尔曼期望方程的两阶段全期望推导

> [!NOTE]
> 本卡为**大段精读推导卡**。阅读时可借助右侧大纲跳转，点击正文中绿色虚线框可逐步自测关键公式，也可划选任意句子一键提炼为独立闪卡。

## 1. 累积折扣回报的递归拆解

设时刻 $t$ 起的累积折扣回报为 $G_t$，利用提取公因式 $\\gamma$ 可将其改写为**即时奖励 + 下一时刻回报**的递归形式：

$$G_t = R_{t+1} + \\gamma R_{t+2} + \\gamma^2 R_{t+3} + \\dots = {{c1::R_{t+1} + \\gamma G_{t+1}::回报递推式}}$$

## 2. 利用全期望公式分两阶段展开 $V_\\pi(s)$

状态价值函数定义为 $V_\\pi(s) = \\mathbb{E}_\\pi[G_t \\mid S_t = s]$。由期望的线性性质与马尔可夫无后效性：

1. **第一阶段（策略采样动作）**：在状态 $s$ 下，智能体按策略分布 $\\pi(a \\mid s)$ 选择动作 $a$，衔接桥梁就是**动作价值函数** $Q_\\pi(s, a)$：
   $$V_\\pi(s) = \\sum_{a \\in \\mathcal{A}} {{c2::\\pi(a \\mid s) Q_\\pi(s, a)::V与Q的关系}}$$

2. **第二阶段（环境动力学转移）**：给定 $(s, a)$，环境以联合转移概率 $p(s', r \\mid s, a)$ 给出奖励 $r$ 并进入新状态 $s'$，此时条件期望 $\\mathbb{E}_\\pi[G_{t+1} \\mid S_{t+1} = s'] = V_\\pi(s')$：
   $$Q_\\pi(s, a) = \\sum_{s' \\in \\mathcal{S}, r} p(s', r \\mid s, a) \\bigl[ r + \\gamma V_\\pi(s') \\bigr]$$

## 3. 代码对照：网格世界策略评估 (Policy Evaluation)

\`\`\`python
def policy_evaluation(V, policy, P, gamma=0.9, theta=1e-6):
    while True:
        delta = 0.0
        for s in range(len(V)):
            v_new = 0.0
            for a, action_prob in enumerate(policy[s]):
                for prob, next_s, reward, done in P[s][a]:
                    target = reward + (0.0 if done else gamma * V[next_s])
                    v_new += action_prob * prob * target
            delta = max(delta, abs(v_new - V[s]))
            V[s] = v_new
        if delta < theta:
            break
    return V
\`\`\``,
      back: `**自检通关要点**：
1. 能够默写出 $G_t = R_{t+1} + \\gamma G_{t+1}$ 的提取公因式过程；
2. 理解外层求和对应**策略随机性** $\\pi(a \\mid s)$，内层求和对应**环境状态转移随机性** $p(s', r \\mid s, a)$；
3. 在策略评估代码实现中，终止状态 \`done=True\` 时后续价值项必须置零。`,
      mnemonic: '外层求和看智能体（选动作 π），内层求和看大自然（转状态 p）！',
      checkpoints: [
        '能够不看提示写出回报递推关系 G_t = R_{t+1} + γ G_{t+1}',
        '能够解释 V_π(s) 与 Q_π(s,a) 相互嵌套的二部图直觉',
        '看懂同步/异步迭代 Policy Evaluation 的收敛判据 delta < theta',
      ],
      tags: ['强化学习', '长文精读', '公式推导'],
      starred: true,
      sourceDocId: 'doc_mdp_bellman',
      createdAt: pastDays(12),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 6.4,
        difficulty: 5.2,
        elapsedDays: 7,
        scheduledDays: 6,
        reps: 3,
        lapses: 0,
        due: pastDays(0.9), // Due earliest so Start Study opens long-form passage first!
        lastReview: pastDays(7),
      },
    },

    // 2. Cloze Card with KaTeX Math
    {
      id: 'card_mdp_cloze_1',
      deckId: 'deck_mdp',
      cardType: 'cloze',
      title: '马尔可夫无后效性数学定义',
      front: `强化学习环境满足 {{c1::**马尔可夫性质**（无后效性）::核心性质名称}}，意味着下一时刻状态与奖励的联合分布仅取决于当前的 {{c2::$(S_t, A_t)$::条件变量}}，而与更早的历史轨迹 $(S_0, A_0, \\dots, S_{t-1}, A_{t-1})$ 条件独立：

$$\\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t, \\dots, S_0, A_0) = \\Pr(S_{t+1} = s', R_{t+1} = r \\mid S_t, A_t)$$`,
      back: `如果观测状态缺失关键历史信息（如单帧图像看不出小球运动速度），则变为**部分可观测马尔可夫决策过程（POMDP）**，工程中常通过帧堆叠（Frame Stacking）或 RNN 状态编码恢复马尔可夫性。`,
      mnemonic: '“现在浓缩了预测未来所需的全部过去信息。”',
      tags: ['MDP', '核心公式', '挖空'],
      createdAt: pastDays(15),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 5.1,
        difficulty: 4.6,
        elapsedDays: 6,
        scheduledDays: 5,
        reps: 3,
        lapses: 0,
        due: pastDays(0.5), // Due today!
        lastReview: pastDays(6),
      },
    },

    // 3. Multiple Choice Card
    {
      id: 'card_mdp_choice_1',
      deckId: 'deck_mdp',
      cardType: 'choice',
      title: 'max 与 arg max 算子辨析',
      front: `在由最优动作价值函数 $Q_*(s, a)$ 提取确定性最优策略 $\\pi_*(s)$ 时，正确的数学表达式是哪一项？`,
      options: [
        {
          id: 'opt_a',
          label: 'A',
          text: `$\\pi_*(s) = \\max_{a \\in \\mathcal{A}} Q_*(s, a)$`,
          isCorrect: false,
        },
        {
          id: 'opt_b',
          label: 'B',
          text: `$\\pi_*(s) = \\arg\\max_{a \\in \\mathcal{A}} Q_*(s, a)$`,
          isCorrect: true,
        },
        {
          id: 'opt_c',
          label: 'C',
          text: `$\\pi_*(s) = \\sum_{a \\in \\mathcal{A}} Q_*(s, a)$`,
          isCorrect: false,
        },
        {
          id: 'opt_d',
          label: 'D',
          text: `$\\pi_*(s) = \\gamma \\max_{s' \\in \\mathcal{S}} V_*(s')$`,
          isCorrect: false,
        },
      ],
      back: `- $\\max_{a \\in \\mathcal{A}} Q_*(s, a)$ 返回的是**最大价值标量数值**，等于最优状态价值 $V_*(s)$；
- $\\arg\\max_{a \\in \\mathcal{A}} Q_*(s, a)$ 返回的是**令 $Q_*$ 取得最大值的动作自变量 $a \\in \\mathcal{A}$**，这才是策略 $\\pi_*(s)$ 需要输出的决策动作！`,
      mnemonic: 'max 求最高分是多少分；arg max 求拿最高分的是哪一招。',
      tags: ['MDP', '易错辨析', '选择题'],
      createdAt: pastDays(10),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 3.8,
        difficulty: 5.5,
        elapsedDays: 4,
        scheduledDays: 4,
        reps: 2,
        lapses: 0,
        due: pastDays(0.1), // Due today!
        lastReview: pastDays(4),
      },
    },

    // 4. Image Occlusion Card (图片遮罩挖空)
    {
      id: 'card_mdp_occlusion_1',
      deckId: 'deck_mdp',
      cardType: 'occlusion',
      title: '图片遮罩 · MDP 智能体与环境闭环信号流',
      front: '观察下方强化学习 MDP 闭环示意图，回忆各被遮罩区域对应的核心交互信号或模块：',
      back: `每个离散时间步 $t$：
1. **智能体 Agent** 依据策略 $\\pi(a \\mid s)$ 输出 **执行动作 $A_t$**；
2. **环境 Environment** 依据转移分布 $P(s', r \\mid s, a)$ 反馈 **即时奖励 $R_{t+1}$** 与 **新状态 $S_{t+1}$**。`,
      imageDataUrl: buildMdpDiagramDataUrl(),
      masks: [
        { id: 'mask_1', x: 0.764, y: 0.466, width: 0.188, height: 0.124, label: '执行动作 Aₜ' },
        { id: 'mask_2', x: 0.04, y: 0.4, width: 0.195, height: 0.119, label: '新状态 Sₜ₊₁' },
        { id: 'mask_3', x: 0.062, y: 0.566, width: 0.183, height: 0.11, label: '即时奖励 Rₜ₊₁' },
      ],
      mnemonic: '右出动作 A_t，左回状态 S_{t+1} 与奖励 R_{t+1}（下标同步加 1）。',
      tags: ['图片遮罩', '架构图', 'MDP'],
      createdAt: pastDays(8),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 4.2,
        difficulty: 4.9,
        elapsedDays: 5,
        scheduledDays: 4,
        reps: 2,
        lapses: 0,
        due: pastDays(0.2), // Due today!
        lastReview: pastDays(5),
      },
    },

    // 5. Modern C++ Basic Q&A Card
    {
      id: 'card_cpp_1',
      deckId: 'deck_sys_root',
      cardType: 'basic',
      title: 'std::shared_ptr 循环引用与 std::weak_ptr',
      front: `在 Modern C++ 中，为什么两个对象互相持有 \`std::shared_ptr\` 会导致内存泄漏？应当如何优雅解决并安全访问目标对象？`,
      back: `### 原因分析
\`std::shared_ptr\` 采用**引用计数（Reference Counting）**机制：当两个节点互相持有强引用时，即使外部所有局部指针离开作用域，两者的强引用计数 \`use_count()\` 仍维持为 \`1\`，析构函数永远不会被调用。

### 解决方案
将环路中“观察者 / 回指父节点”一侧改为弱引用 \`std::weak_ptr<T>\`（不增加强引用计数）。访问时必须调用 \`lock()\` 提升为临时 \`std::shared_ptr\` 判空：

\`\`\`cpp
if (auto parent = weak_parent_.lock()) {
    parent->notify(); // 线程安全地延长生命周期至作用域结束
}
\`\`\``,
      mnemonic: '拥有权往下传用 shared_ptr，回指观察用 weak_ptr + lock()！',
      tags: ['Modern-C++', '智能指针', '面试高频'],
      starred: true,
      createdAt: pastDays(16),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 8.5,
        difficulty: 4.3,
        elapsedDays: 9,
        scheduledDays: 8,
        reps: 4,
        lapses: 0,
        due: pastDays(0.4), // Due today!
        lastReview: pastDays(9),
      },
    },

    // 6. ROS 2 / CMake Cloze Card (New Card!)
    {
      id: 'card_ros2_1',
      deckId: 'deck_sys_root',
      cardType: 'cloze',
      title: 'CMake target_link_libraries 依赖传递关键字',
      front: `在现代 CMake 中配置 \`target_link_libraries(my_lib ...)\` 时：
- 若依赖仅在 \`.cpp\` 实现内部使用、不暴露在公共头文件中，应声明为 {{c1::\`PRIVATE\`::作用域关键字}}；
- 若依赖同时出现在公共头文件 \`.hpp\` 和实现文件 \`.cpp\` 中，应声明为 {{c2::\`PUBLIC\`::作用域关键字}}；
- 若为纯头文件库（Header-only Library），则应声明为 {{c3::\`INTERFACE\`::作用域关键字}}。`,
      back: `精确控制依赖可见性可以显著加快大型 C++ / ROS 2 工作空间的增量编译速度，并避免下游包污染头文件搜索路径。`,
      tags: ['CMake', 'C++工程', '挖空'],
      createdAt: pastDays(5),
      updatedAt: nowIso,
      fsrs: createInitialFSRSState(now),
    },

    // 7. ROS 2 EKF Long-form Passage Card (New Card!)
    {
      id: 'card_ekf_passage',
      deckId: 'deck_sys_root',
      cardType: 'passage',
      title: '精读手册 · 卡尔曼滤波 (KF / EKF) 黄金五公式工程直觉',
      front: `# 卡尔曼滤波（KF / EKF）黄金五公式与协方差直觉

> [!TIP]
> 把卡尔曼滤波理解成**“动力学模型预测”与“传感器观测修正”按不确定度（协方差）反比加权融合**，5 个公式即可一气呵成推导出来！

## 一、预测步（Predict / 先验估计）

利用运动学模型从上一时刻后验 $(\\hat{x}_{k-1}, P_{k-1})$ 向前推演，不确定度因过程噪声 $Q_k$ 而**膨胀**：

1. **状态先验预测**：$\\hat{x}_k^- = F_k \\hat{x}_{k-1} + B_k u_k$
2. **协方差先验预测**：$P_k^- = F_k P_{k-1} F_k^\\top + {{c1::Q_k::过程噪声协方差}}$

## 二、更新步（Update / 后验融合）

引入传感器量测 $z_k$（量测噪声协方差为 $R_k$），计算**卡尔曼增益 $K_k$** 修正先验，不确定度随之**收缩**：

3. **卡尔曼增益**：$K_k = P_k^- H_k^\\top {{c2::(H_k P_k^- H_k^\\top + R_k)^{-1}::新息协方差求逆}}$
4. **状态后验更新**：$\\hat{x}_k = \\hat{x}_k^- + K_k (z_k - H_k \\hat{x}_k^-)$
5. **协方差后验更新**：$P_k = (I - K_k H_k) P_k^-$

## 三、两个极限边界直觉检验

- 当传感器极其精准（$R_k \\to 0$）时，$K_k \\to H_k^{-1}$，后验完全信任**传感器观测 $z_k$**；
- 当传感器噪声极大（$R_k \\to \\infty$）时，$K_k \\to 0$，后验完全维持**模型预测 $\\hat{x}_k^-$**。`,
      back: `在非线性系统（如差速/阿克曼移动机器人位姿估计 EKF）中，只需在当前工作点一阶泰勒展开，用运动雅可比矩阵 $F_k = \\frac{\\partial f}{\\partial x}$ 和观测雅可比矩阵 $H_k = \\frac{\\partial h}{\\partial x}$ 替代线性矩阵即可。`,
      checkpoints: [
        '记住预测步协方差因 +Q_k 变大，更新步协方差因 (I - K_k H_k) 变小',
        '用 R_k → 0 和 R_k → ∞ 两个极限秒验卡尔曼增益 K_k 分子分母是否写反',
      ],
      tags: ['卡尔曼滤波', 'SLAM', '长文精读'],
      createdAt: pastDays(3),
      updatedAt: nowIso,
      fsrs: createInitialFSRSState(now),
    },

    // 8. Academic Vocabulary Cards
    {
      id: 'card_vocab_1',
      deckId: 'deck_vocab',
      cardType: 'basic',
      title: 'tractable',
      front: `## tractable  \`/ˈtræktəbəl/\`

> *Making high-dimensional reinforcement learning **tractable** requires function approximation.*`,
      back: `**adj. 易处理的；可求解的（计算复杂度可接受的）**

- **反义词**：\`intractable\`（难解的、指数级爆炸无法精确计算的，如大状态空间下的精确动态规划）
- **常见搭配**：*computationally tractable*（计算上可行的）、*analytically tractable*（可解析求解的）`,
      mnemonic: '词根 tract（拉、牵引，如 tractor 拖拉机）+ able → 拉得动的 → 可处理的、易驾驭的。',
      tags: ['学术高频', '论文阅读'],
      createdAt: pastDays(20),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 14.2,
        difficulty: 3.8,
        elapsedDays: 15,
        scheduledDays: 14,
        reps: 5,
        lapses: 0,
        due: pastDays(0.2), // Due today!
        lastReview: pastDays(15),
      },
    },
    {
      id: 'card_vocab_2',
      deckId: 'deck_vocab',
      cardType: 'basic',
      title: 'empirical',
      front: `## empirical  \`/ɪmˈpɪrɪkəl/\`

> *We provide both theoretical convergence guarantees and **empirical** evaluations on MuJoCo benchmarks.*`,
      back: `**adj. 经验主义的；实证的；基于实验观测的**

- **对比词汇**：\`theoretical\`（理论推导的）、\`heuristic\`（启发式的）
- **高频短语**：*empirical risk minimization (ERM)*（经验风险最小化）、*empirical study / evidence*（实证研究 / 实验证据）`,
      mnemonic: '论文里 Theoretical 管数学证明，Empirical 管跑实验看曲线！',
      tags: ['学术高频', '机器学习'],
      createdAt: pastDays(18),
      updatedAt: nowIso,
      fsrs: createInitialFSRSState(now),
    },
    {
      id: 'card_vocab_3',
      deckId: 'deck_vocab',
      cardType: 'basic',
      title: 'amortize',
      front: `## amortize  \`/ˈæmərtaɪz/\`

> *Dynamic vector \`push_back\` achieves **amortized** $O(1)$ time complexity.*`,
      back: `**v. 分摊；摊销（将偶发的高昂代价平摊到大量常规操作中）**

- **计算机核心术语**：*amortized analysis*（摊还分析）、*amortized variational inference*（摊销变分推断）`,
      mnemonic: '虽然偶尔扩容要 O(N)，但平摊（amortize）到每次插入只有 O(1)。',
      tags: ['算法词汇', '复杂度'],
      createdAt: pastDays(25),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 26.5,
        difficulty: 3.4,
        elapsedDays: 12,
        scheduledDays: 26,
        reps: 6,
        lapses: 0,
        due: futureDays(3), // Future forecast!
        lastReview: pastDays(12),
      },
    },
    {
      id: 'card_mdp_future_1',
      deckId: 'deck_mdp',
      cardType: 'basic',
      title: '折扣因子 γ 的视野半径直觉',
      front: `折扣因子 $\\gamma \\in [0, 1)$ 对应的“有效规划视野步数（Effective Horizon）”大约是多少步？例如 $\\gamma = 0.99$ 与 $\\gamma = 0.9$ 分别关注多远的未来？`,
      back: `由无穷等比级数 $\\sum_{k=0}^\\infty \\gamma^k = \\frac{1}{1 - \\gamma}$，有效规划步数量级约为 **$\\frac{1}{1 - \\gamma}$**：
- 当 $\\gamma = 0.9$ 时，有效视野约为 $\\frac{1}{0.1} = 10$ 步；
- 当 $\\gamma = 0.99$ 时，有效视野约为 $\\frac{1}{0.01} = 100$ 步。`,
      mnemonic: '有效视野 ≈ 1 / (1 - γ)。',
      tags: ['MDP', '直觉'],
      createdAt: pastDays(18),
      updatedAt: nowIso,
      fsrs: {
        state: 'review',
        stability: 22.0,
        difficulty: 4.0,
        elapsedDays: 20,
        scheduledDays: 21,
        reps: 5,
        lapses: 0,
        due: futureDays(1), // Due tomorrow!
        lastReview: pastDays(20),
      },
    },
  ];

  // Generate realistic past 21 days review logs for vibrant Heatmap & Streak out of the box
  const reviewLogs: ReviewLogEntry[] = [];
  const samplePattern = [14, 22, 18, 31, 0, 12, 26, 35, 19, 28, 46, 16, 24, 30, 15, 29, 38, 21, 27, 33, 18];
  samplePattern.forEach((count, idx) => {
    const daysAgo = samplePattern.length - idx; // 21 days ago .. 1 day ago
    if (count === 0) return;
    const dObj = new Date(now.getTime() - daysAgo * 86_400_000);
    const dk = toLocalDateKey(dObj);
    for (let k = 0; k < count; k++) {
      const sampleCard = cards[k % cards.length];
      reviewLogs.push({
        id: `seedlog_${daysAgo}_${k}`,
        cardId: sampleCard.id,
        deckId: sampleCard.deckId,
        rating: k % 9 === 0 ? 2 : k % 5 === 0 ? 4 : 3,
        stateBefore: k < 3 ? 'new' : 'review',
        stateAfter: 'review',
        stabilityBefore: 3.5,
        stabilityAfter: 8.2,
        difficultyAfter: 4.6,
        scheduledDays: 8,
        durationMs: 9500 + (k % 5) * 2200,
        reviewedAt: dObj.toISOString(),
        dateKey: dk,
      });
    }
  });

  const tasks: PlanTask[] = [
    {
      id: 'task_1',
      title: '完成《MDP 与贝尔曼方程》今日到期复习与长文精读',
      dueDate: todayKey,
      priority: 'high',
      completed: false,
      estimatedMinutes: 25,
      linkedDeckId: 'deck_mdp',
      linkedDocId: 'doc_mdp_bellman',
      note: '重点巩固全期望公式两阶段展开与 argmax 策略提取',
      createdAt: pastDays(2),
    },
    {
      id: 'task_2',
      title: '精读卡尔曼滤波黄金五公式并完成挖空自测',
      dueDate: todayKey,
      priority: 'medium',
      completed: false,
      estimatedMinutes: 20,
      linkedDeckId: 'deck_sys_root',
      createdAt: pastDays(1),
    },
    {
      id: 'task_3',
      title: '刷完学术论文高频核心英语新词 15 张',
      dueDate: todayKey,
      priority: 'medium',
      completed: true,
      estimatedMinutes: 15,
      linkedDeckId: 'deck_vocab',
      createdAt: pastDays(1),
    },
    {
      id: 'task_4',
      title: '导入个人 Markdown 学习笔记建立新章节卡片',
      dueDate: tomorrowKey,
      priority: 'low',
      completed: false,
      estimatedMinutes: 15,
      createdAt: nowIso,
    },
  ];

  const focusSessions: FocusSession[] = [
    {
      id: 'focus_seed_1',
      startedAt: pastDays(1),
      dateKey: toLocalDateKey(new Date(now.getTime() - 86_400_000)),
      minutes: 25,
      mode: 'pomodoro',
      linkedDeckId: 'deck_mdp',
      note: '推导贝尔曼最优方程压缩映射性质',
    },
    {
      id: 'focus_seed_2',
      startedAt: pastDays(2),
      dateKey: toLocalDateKey(new Date(now.getTime() - 2 * 86_400_000)),
      minutes: 45,
      mode: 'reading',
      linkedDeckId: 'deck_sys_root',
      note: '整理 Modern C++ 智能指针工程笔记',
    },
  ];

  return {
    schemaVersion: 1,
    decks,
    cards,
    documents,
    readerFolders: [],
    reviewLogs,
    tasks,
    focusSessions,
    settings: {
      theme: 'light',
      fontScale: 'normal',
      readerWidth: 'standard',
      schedulerAlgorithm: 'ssp-mmc',
      autoStartFocusOnStudy: true,
      focusDurationMinutes: 25,
      showKeyboardHints: true,
      vacationPostponeDays: 0,
      dayRolloverHour: 4,
      hideTutorialInSidebar: false,
      sidebarCollapsed: false,
      enable3DBookshelf: false,
      autoCheckUpdates: true,
      autoDownloadUpdates: true,
      updateMirrorFallback: true,
      updateMirrorPrefix: '',
      skippedUpdateVersion: '',
    },
  };
}
