import React, { useMemo, useState } from 'react';
import { DMplanDatabase } from '../types/models';
import { AnimatedNumber } from './AnimatedNumber';
import {
  buildForgettingCurveSeries,
  computeHeatmapGrid,
  computeReviewForecast,
  StreakSummary,
} from '../core/analytics';
import {
  buildDhpCurves,
  computeEmpiricalForgettingPoints,
  computePersistenceBreakdown,
  estimatePersonalMemoryFactor,
} from '../core/sspMmc';

interface StatsViewProps {
  db: DMplanDatabase;
  streak: StreakSummary;
}

export const StatsView: React.FC<StatsViewProps> = ({ db, streak }) => {
  const [hoveredCell, setHoveredCell] = useState<{
    dateKey: string;
    count: number;
    minutes: number;
  } | null>(null);

  const useSspMmc = (db.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';

  const heatmap = useMemo(
    () => computeHeatmapGrid(db.reviewLogs, db.focusSessions, 168),
    [db.reviewLogs, db.focusSessions]
  );
  const forecast = useMemo(() => computeReviewForecast(db.cards, 14), [db.cards]);
  const persistence = useMemo(
    () => computePersistenceBreakdown(db.cards),
    [db.cards]
  );
  const personalFactor = useMemo(
    () => estimatePersonalMemoryFactor(db.reviewLogs),
    [db.reviewLogs]
  );
  const empiricalPoints = useMemo(
    () => computeEmpiricalForgettingPoints(db.reviewLogs),
    [db.reviewLogs]
  );

  const curves = useMemo(
    () => (useSspMmc ? buildDhpCurves(30) : buildForgettingCurveSeries(30)),
    [useSspMmc]
  );

  const maxForecast = Math.max(10, ...forecast.map((f) => f.dueCount));

  // SVG Forgetting Curve dimensions (Y range 50%..100% to showcase DHP half-life decay cleanly)
  const W = 560;
  const H = 232;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toX = (day: number) => padL + (day / 30) * plotW;
  const toY = (retPct: number) => padT + ((100 - retPct) / 50) * plotH;

  const persistenceLadder = [
    { label: '陌生未学 (0%)', count: persistence.unseen, color: '#94A3B8' },
    { label: '初识阶段 (1–30%)', count: persistence.initial, color: '#F43F5E' },
    { label: '巩固阶段 (31–60%)', count: persistence.consolidate, color: '#F59E0B' },
    { label: '熟记阶段 (61–85%)', count: persistence.familiar, color: '#3B82F6' },
    { label: '长效永固 (86–100%)', count: persistence.permanent, color: '#14B886' },
  ];

  return (
    <div className="dmplan-container">
      {/* Top KPI Cards */}
      <div className="layout-kpi-four">
        <div className="dmplan-card">
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>当前连续打卡</div>
          <div style={{ fontSize: 30, fontWeight: 800, color: '#F59E0B', marginTop: 4 }}>
            <AnimatedNumber value={streak.currentStreak} /> 天
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            历史最长连签：{streak.longestStreak} 天
          </div>
        </div>

        <div className="dmplan-card">
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>累计抗遗忘交互</div>
          <div
            style={{
              fontSize: 30,
              fontWeight: 800,
              color: 'var(--brand-primary)',
              marginTop: 4,
            }}
          >
            <AnimatedNumber value={db.reviewLogs.length} /> 次
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            活跃学习总天数：{streak.totalActiveDays} 天
          </div>
        </div>

        <div className="dmplan-card">
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            已学平均记忆持久度
          </div>
          <div style={{ fontSize: 30, fontWeight: 800, color: '#3B82F6', marginTop: 4 }}>
            <AnimatedNumber value={persistence.averagePersistence} suffix="%" />
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            个人记忆体质系数 η = {personalFactor.toFixed(2)}x
          </div>
        </div>

        <div className="dmplan-card">
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>熟记与永固卡片</div>
          <div style={{ fontSize: 30, fontWeight: 800, marginTop: 4 }}>
            <AnimatedNumber value={persistence.familiar + persistence.permanent} /> 张
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            占总知识库{' '}
            {persistence.total > 0
              ? Math.round(
                  ((persistence.familiar + persistence.permanent) / persistence.total) *
                    100
                )
              : 0}
            %
          </div>
        </div>
      </div>

      {/* 24-Week Study Heatmap */}
      <section className="dmplan-card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 14,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 750 }}>
              过去 24 周学习足迹热力图
            </h3>
            <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              {hoveredCell
                ? `${hoveredCell.dateKey}：完成 ${hoveredCell.count} 次记忆交互 · 专注 ${hoveredCell.minutes} 分钟`
                : '将鼠标悬停在任意方格上可查看当日学习详情'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <span style={{ color: 'var(--text-muted)' }}>少</span>
            {[0, 1, 2, 3, 4].map((lv) => (
              <span key={lv} className={`heatmap-cell lv-${lv}`} />
            ))}
            <span style={{ color: 'var(--text-muted)' }}>多</span>
          </div>
        </div>

        <div className="heatmap-wrap">
          {heatmap.map((cell) => (
            <div
              key={cell.dateKey}
              className={`heatmap-cell lv-${cell.level}`}
              onMouseEnter={() => setHoveredCell(cell)}
              title={`${cell.dateKey}: ${cell.count} 次复习`}
            />
          ))}
        </div>
      </section>

      {/* Two-Column Charts: DHP Forgetting Curve + Memory Persistence & 14-Day Forecast */}
      <div className="layout-two-col">
        {/* DHP / SSP-MMC Forgetting Curve + Empirical Recall Points */}
        <section className="dmplan-card">
          <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 750 }}>
            {useSspMmc
              ? 'SSP-MMC 最佳遗忘临界带与 DHP 记忆衰减曲线'
              : 'FSRS 记忆衰减与多轮复习抗遗忘曲线'}
          </h3>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-muted)' }}>
            绿色高亮带为 SSP-MMC 随机最短路径求解出的动态最佳遗忘临界区（80%–90%），圆点为你的真实复习回忆率观测值
          </p>

          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: '100%', height: 'auto', overflow: 'visible' }}
          >
            {/* SSP-MMC Optimal Critical Retention Band (80% .. 90%) */}
            <rect
              x={padL}
              y={toY(90)}
              width={plotW}
              height={toY(80) - toY(90)}
              fill="rgba(20, 184, 134, 0.09)"
            />

            {/* Horizontal grid lines 100%, 90%, 80%, 70%, 60%, 50% */}
            {[100, 90, 80, 70, 60, 50].map((pct) => {
              const y = toY(pct);
              const isThreshold = pct === 85 || pct === 90;
              return (
                <g key={pct}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke={isThreshold ? '#14B886' : 'var(--border-subtle)'}
                    strokeDasharray={isThreshold ? '5 4' : undefined}
                    strokeWidth={isThreshold ? 1.4 : 1}
                  />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill={isThreshold ? '#14B886' : 'var(--text-muted)'}
                  >
                    {pct}%
                  </text>
                </g>
              );
            })}

            {/* X axis labels */}
            {[0, 5, 10, 15, 20, 25, 30].map((d) => (
              <text
                key={d}
                x={toX(d)}
                y={H - 6}
                textAnchor="middle"
                fontSize="11"
                fill="var(--text-muted)"
              >
                {d}天
              </text>
            ))}

            {/* Theoretical DHP / FSRS Curves */}
            {curves.map((series, seriesIdx) => {
              const pathD = series.points
                .map((pt, i) => {
                  const clampedR = Math.max(50, pt.retention);
                  return `${i === 0 ? 'M' : 'L'} ${toX(pt.day).toFixed(1)} ${toY(
                    clampedR
                  ).toFixed(1)}`;
                })
                .join(' ');
              return (
                <path
                  key={series.label}
                  d={pathD}
                  fill="none"
                  stroke={series.color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  pathLength={1}
                  className="curve-draw"
                  style={{ animationDelay: `${seriesIdx * 120}ms` }}
                />
              );
            })}

            {/* User Empirical Recall Rate Dots */}
            {empiricalPoints.map((ep) => {
              const clamped = Math.max(50, Math.min(100, ep.empiricalRetention));
              return (
                <g key={ep.dayBucket}>
                  <circle
                    cx={toX(ep.dayBucket)}
                    cy={toY(clamped)}
                    r="5"
                    fill="#14B886"
                    stroke="#FFFFFF"
                    strokeWidth="2"
                    className="dot-pop"
                  >
                    <title>
                      间隔约 {ep.dayBucket} 天实测回忆率：{ep.empiricalRetention}%（样本{' '}
                      {ep.sampleCount} 次）
                    </title>
                  </circle>
                </g>
              );
            })}
          </svg>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              marginTop: 10,
              fontSize: 12,
            }}
          >
            {curves.map((s) => (
              <span
                key={s.label}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 3,
                    background: s.color,
                  }}
                />
                <span>{s.label}</span>
              </span>
            ))}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 99,
                  background: '#14B886',
                }}
              />
              <span>实测回忆率散点</span>
            </span>
          </div>
        </section>

        {/* Right: 14-Day Load-Balanced Forecast + 5-Tier Memory Persistence Ladder */}
        <section
          className="dmplan-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
          }}
        >
          <div>
            <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 750 }}>
              未来 14 天待复习负荷预测（智能削峰防雪崩）
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-muted)' }}>
              长间隔卡片在最佳临界窗内自动均衡打散，亦可在「计划与专注」开启假期顺延
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(14, minmax(0, 1fr))',
                gap: 5,
                height: 112,
                alignItems: 'end',
              }}
            >
              {forecast.map((bar, idx) => {
                const hPct = Math.max(
                  bar.dueCount > 0 ? 12 : 4,
                  Math.round((bar.dueCount / maxForecast) * 100)
                );
                return (
                  <div
                    key={bar.dateKey}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      height: '100%',
                      justifyContent: 'flex-end',
                    }}
                    title={`${bar.dateKey}：预计到期 ${bar.dueCount} 张`}
                  >
                    <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      {bar.dueCount > 0 ? bar.dueCount : ''}
                    </span>
                    <div
                      className="bar-grow"
                      style={{
                        animationDelay: `${idx * 35}ms`,
                        width: '100%',
                        height: `${hPct}%`,
                        borderRadius: '5px 5px 2px 2px',
                        background:
                          idx === 0 ? 'var(--rate-again)' : 'var(--brand-primary)',
                        opacity: bar.dueCount === 0 ? 0.22 : 0.9,
                      }}
                    />
                    <span
                      style={{
                        fontSize: 9.5,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {idx % 2 === 0 ? bar.shortLabel : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 5-Stage Memory Persistence Ladder */}
          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
              五阶「记忆持久度」分布（总计 {persistence.total} 张）
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {persistenceLadder.map((stage) => {
                const pct =
                  persistence.total > 0
                    ? Math.round((stage.count / persistence.total) * 100)
                    : 0;
                return (
                  <div
                    key={stage.label}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '126px minmax(0, 1fr) 48px',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {stage.label}
                    </span>
                    <div
                      style={{
                        height: 8,
                        borderRadius: 999,
                        background: 'var(--bg-surface-hover)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        className="bar-grow-x"
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          borderRadius: 999,
                          background: stage.color,
                        }}
                      />
                    </div>
                    <span
                      style={{
                        textAlign: 'right',
                        color: 'var(--text-muted)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {stage.count} 张
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
