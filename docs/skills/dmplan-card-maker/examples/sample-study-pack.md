---
deck: 人工智能与强化学习 / 强化学习核心定理速查
---
# 强化学习核心定理速查

## 1.1 马尔可夫决策过程（MDP）基础框架

强化学习将智能体与环境的序贯交互建模为五元组 $(\mathcal{S}, \mathcal{A}, \mathcal{P}, \mathcal{R}, \gamma)$。理解状态转移与折扣回报是推导全部贝尔曼方程的起点。

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 116">
  <rect width="560" height="116" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <rect x="44" y="30" width="168" height="56" rx="12" fill="#ECFDF5" stroke="#10B981" stroke-width="2"/>
  <text x="128" y="63" text-anchor="middle" font-size="14" font-weight="700" fill="#065F46">智能体 Agent π(a|s)</text>
  <path d="M212 46 H340" stroke="#0EA5E9" stroke-width="2.5"/>
  <polygon points="344,46 334,40 334,52" fill="#0EA5E9"/>
  <text x="278" y="38" text-anchor="middle" font-size="12" font-weight="600" fill="#0369A1">动作 A_t</text>
  <path d="M348 72 H220" stroke="#F59E0B" stroke-width="2.5" stroke-dasharray="5 4"/>
  <polygon points="216,72 226,66 226,78" fill="#F59E0B"/>
  <text x="278" y="92" text-anchor="middle" font-size="12" font-weight="600" fill="#B45309">状态 S_{t+1}, 奖励 R_{t+1}</text>
  <rect x="348" y="30" width="168" height="56" rx="12" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2"/>
  <text x="432" y="63" text-anchor="middle" font-size="14" font-weight="700" fill="#1E40AF">环境 Env P(s',r|s,a)</text>
</svg>
```

#### 核心要素速览

- **马尔可夫性质**（Markov Property）：未来状态的概率分布仅取决于当前状态与当前动作，与历史轨迹无关，即 $P(S_{t+1}\mid S_t, A_t) = P(S_{t+1}\mid S_0, A_0, \dots, S_t, A_t)$。
- **折扣回报**（Discounted Return）：从时刻 $t$ 起累积的未来折扣奖励之和 $G_t = \sum_{k=0}^{\infty} \gamma^k R_{t+k+1}$，其中折扣因子 $\gamma \in [0, 1)$ 保证无穷级数收敛。
- **状态价值函数**（State-Value Function）：在策略 $\pi$ 下从状态 $s$ 出发的期望回报 $V^\pi(s) = \mathbb{E}_\pi[G_t \mid S_t = s]$。
- **动作价值函数**（Action-Value Function）：在状态 $s$ 执行动作 $a$ 后继续遵循策略 $\pi$ 的期望回报 $Q^\pi(s,a) = \mathbb{E}_\pi[G_t \mid S_t = s, A_t = a]$。

> [!TIP]
> **巧记口诀**：$V(s)$ 衡量「所处位置好不好」，$Q(s,a)$ 衡量「在这个位置迈出这一步好不好」。

### 专项挖空：在线策略与离线策略的核心区别

1. **同策略算法**（如 SARSA、PPO）在更新价值或策略时，目标策略与采样行为策略 {{c1::必须完全一致::On-policy 条件}}。
2. **异策略算法**（如 Q-Learning、DQN）在更新时直接使用下一状态的 {{c2::最大动作价值 max_a Q(s',a)::贪心目标}}，因此可以复用经验回放池中的历史轨迹。

## 1.2 贝尔曼最优方程与收敛保证

价值迭代算法依赖**贝尔曼最优算子**的**压缩映射**性质，在有限状态空间中能以几何速率收敛到唯一最优解 $V^*$。

- **贝尔曼最优算子**（Bellman Optimality Operator）：将任意价值函数 $V$ 映射为一步贪心回溯结果 $(\mathcal{T}^* V)(s) = \max_a \mathbb{E}[R_{t+1} + \gamma V(S_{t+1}) \mid S_t=s, A_t=a]$。
- **压缩映射定理**（Banach Fixed-Point Theorem）：当 $\gamma \in [0, 1)$ 时，$\|\mathcal{T}^* U - \mathcal{T}^* V\|_\infty \le \gamma \|U - V\|_\infty$，因此必存在唯一不动点 $V^* = \mathcal{T}^* V^*$。

> [!WARNING]
> **易错提醒**：折扣因子必须满足 $\gamma < 1$（或存在必然终止的吸收状态），否则无穷视野下算子不再严格压缩。

### 专项挖空：贝尔曼最优方程递推形式

在离散有限 MDP 中，最优状态价值函数满足贝尔曼最优方程：

$$V^*(s) = \max_{a \in \mathcal{A}} \sum_{s', r} p(s', r \mid s, a) \left[ r + {{c1::\gamma V^*(s')::折扣后续最优价值}} \right]$$

当价值函数收敛至 $V^*$ 后，只需对一步期望回报取 {{c2::贪心 argmax::最优策略提取方式}} 即可得到确定性最优策略 $\pi^*(s)$。
