import React, { useMemo, useState } from 'react';
import { DMplanDatabase } from '../types/models';
import { AnimatedNumber } from './AnimatedNumber';
import {
  buildForgettingCurveSeries,
  computeHeatmapGrid,
  computeReviewForecast,
  StreakSummary,
} from '../core/analytics';
import { useStudyClock } from '../core/studyClock';
import { getIncludedDeckIds } from '../core/studyScope';
import {
  buildDhpCurves,
  computeEmpiricalForgettingPoints,
  computePersistenceBreakdown,
  EmpiricalCurvePoint,
  estimatePersonalMemoryFactor,
} from '../core/sspMmc';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

interface StatsViewProps {
  db: DMplanDatabase;
  streak: StreakSummary;
}

interface KpiCardProps {
  label: string;
  valueClassName?: string;
  value: React.ReactNode;
  hint: React.ReactNode;
}

const KpiCard: React.FC<KpiCardProps> = ({ label, valueClassName, value, hint }) => (
  <Card className="gap-0 py-5">
    <CardContent className="flex flex-col gap-1">
      <div className="text-[12.5px] text-muted-foreground">{label}</div>
      <div
        className={cn(
          'text-[30px] leading-tight font-extrabold tracking-tight tabular-nums',
          valueClassName
        )}
      >
        {value}
      </div>
      <div className="text-xs text-muted-foreground">{hint}</div>
    </CardContent>
  </Card>
);

export const StatsView: React.FC<StatsViewProps> = ({ db, streak }) => {
  const [hoveredCell, setHoveredCell] = useState<{
    dateKey: string;
    count: number;
    minutes: number;
  } | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<EmpiricalCurvePoint['dayBucket'] | null>(null);

  const useSspMmc = (db.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';
  const liveNow = useStudyClock(db.settings.dayRolloverHour);

  const heatmap = useMemo(
    () =>
      computeHeatmapGrid(
        db.reviewLogs,
        db.focusSessions,
        168,
        liveNow,
        db.settings.dayRolloverHour
      ),
    [db.reviewLogs, db.focusSessions, liveNow, db.settings.dayRolloverHour]
  );
  const includedDeckIds = useMemo(() => getIncludedDeckIds(db.decks), [db.decks]);
  const hasExcludedDecks = includedDeckIds.size < db.decks.length;
  const forecast = useMemo(
    () =>
      computeReviewForecast(
        db.cards,
        14,
        liveNow,
        db.settings.dayRolloverHour,
        db.reviewLogs,
        hasExcludedDecks ? includedDeckIds : undefined
      ),
    [db.cards, liveNow, db.settings.dayRolloverHour, db.reviewLogs, hasExcludedDecks, includedDeckIds]
  );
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
  const hoveredEmpirical = empiricalPoints.find((ep) => ep.dayBucket === hoveredBucket);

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
    { label: '陌生未学 (0%)', count: persistence.unseen, color: 'var(--muted-foreground)' },
    { label: '初识阶段 (1–30%)', count: persistence.initial, color: 'var(--chart-4)' },
    { label: '巩固阶段 (31–60%)', count: persistence.consolidate, color: 'var(--chart-3)' },
    { label: '熟记阶段 (61–85%)', count: persistence.familiar, color: 'var(--chart-2)' },
    { label: '长效永固 (86–100%)', count: persistence.permanent, color: 'var(--chart-1)' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {/* Top KPI Cards */}
      <div className="stagger-children grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="当前连续打卡"
          valueClassName="text-chart-3"
          value={
            <>
              <AnimatedNumber value={streak.currentStreak} /> 天
            </>
          }
          hint={<>历史最长连签：{streak.longestStreak} 天</>}
        />

        <KpiCard
          label="累计抗遗忘交互"
          valueClassName="text-primary"
          value={
            <>
              <AnimatedNumber value={db.reviewLogs.length} /> 次
            </>
          }
          hint={<>活跃学习总天数：{streak.totalActiveDays} 天</>}
        />

        <KpiCard
          label="已学平均记忆持久度"
          valueClassName="text-chart-2"
          value={<AnimatedNumber value={persistence.averagePersistence} suffix="%" />}
          hint={<>个人记忆体质系数 η = {personalFactor.toFixed(2)}x</>}
        />

        <KpiCard
          label="熟记与永固卡片"
          value={
            <>
              <AnimatedNumber value={persistence.familiar + persistence.permanent} /> 张
            </>
          }
          hint={
            <>
              占总知识库{' '}
              {persistence.total > 0
                ? Math.round(
                    ((persistence.familiar + persistence.permanent) / persistence.total) *
                      100
                  )
                : 0}
              %
            </>
          }
        />
      </div>

      {/* 24-Week Study Heatmap */}
      <Card className="gap-4 py-5">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <CardTitle className="text-base font-bold">过去 24 周学习足迹热力图</CardTitle>
            <CardDescription className="text-[12.5px]">
              {hoveredCell
                ? `${hoveredCell.dateKey}：完成 ${hoveredCell.count} 次记忆交互 · 专注 ${hoveredCell.minutes} 分钟`
                : '将鼠标悬停在任意方格上可查看当日学习详情'}
            </CardDescription>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">少</span>
            {[0, 1, 2, 3, 4].map((lv) => (
              <span key={lv} className={`heatmap-cell lv-${lv}`} />
            ))}
            <span className="text-muted-foreground">多</span>
          </div>
        </CardHeader>

        <CardContent>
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
        </CardContent>
      </Card>

      {/* Two-Column Charts: DHP Forgetting Curve + Memory Persistence & 14-Day Forecast */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {/* DHP / SSP-MMC Forgetting Curve + Empirical Recall Points */}
        <Card className="gap-4 py-5">
          <CardHeader>
            <CardTitle className="text-base leading-snug font-bold">
              {useSspMmc
                ? 'SSP-MMC 最佳遗忘临界带与 DHP 记忆衰减曲线'
                : 'FSRS 记忆衰减与多轮复习抗遗忘曲线'}
            </CardTitle>
            <CardDescription className="text-[12.5px] leading-relaxed">
              绿色高亮带为 SSP-MMC 随机最短路径求解出的动态最佳遗忘临界区（80%–90%），圆点为你的真实复习回忆率观测值
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-3">
            <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible">
              {/* SSP-MMC Optimal Critical Retention Band (80% .. 90%) */}
              <rect
                x={padL}
                y={toY(90)}
                width={plotW}
                height={toY(80) - toY(90)}
                fill="var(--chart-1)"
                fillOpacity={0.09}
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
                      stroke={isThreshold ? 'var(--chart-1)' : 'var(--border)'}
                      strokeDasharray={isThreshold ? '5 4' : undefined}
                      strokeWidth={isThreshold ? 1.4 : 1}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill={isThreshold ? 'var(--chart-1)' : 'var(--muted-foreground)'}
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
                  fill="var(--muted-foreground)"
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

              {/* Dashed Trajectory Connecting Empirical Recall Dots */}
              {empiricalPoints.length >= 2 && (
                <polyline
                  data-testid="empirical-recall-trend-line"
                  fill="none"
                  stroke="var(--chart-1)"
                  strokeWidth="1.75"
                  strokeDasharray="4 4"
                  strokeOpacity="0.62"
                  strokeLinecap="round"
                  points={empiricalPoints
                    .map((ep) => {
                      const cx = toX(Math.min(30, ep.meanElapsedDays)).toFixed(1);
                      const cy = toY(
                        Math.max(50, Math.min(100, ep.empiricalRetention))
                      ).toFixed(1);
                      return `${cx},${cy}`;
                    })
                    .join(' ')}
                />
              )}

              {/* User Empirical Recall Rate Dots */}
              {empiricalPoints.map((ep) => {
                const clamped = Math.max(50, Math.min(100, ep.empiricalRetention));
                const cx = toX(Math.min(30, ep.meanElapsedDays));
                const cy = toY(clamped);
                const isHovered = hoveredEmpirical === ep;
                return (
                  <g
                    key={ep.dayBucket}
                    data-testid={`empirical-recall-point-${ep.dayBucket}`}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHovered ? '10' : '7.5'}
                      fill="var(--chart-1)"
                      fillOpacity={isHovered ? 0.24 : 0.12}
                      className="transition-all duration-150"
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHovered ? '6' : '5'}
                      fill="var(--chart-1)"
                      stroke="var(--card)"
                      strokeWidth="2"
                      className="dot-pop transition-all duration-150"
                    >
                      <title>
                        实际间隔约 {ep.meanElapsedDays} 天实测回忆率：{ep.empiricalRetention}%（样本{' '}
                        {ep.sampleCount} 次）
                      </title>
                    </circle>
                    <circle
                      cx={cx}
                      cy={cy}
                      r="13"
                      fill="transparent"
                      data-testid={`empirical-recall-hit-${ep.dayBucket}`}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredBucket(ep.dayBucket)}
                      onMouseLeave={() =>
                        setHoveredBucket((cur) => cur === ep.dayBucket ? null : cur)
                      }
                      onClick={() => setHoveredBucket(ep.dayBucket)}
                    />
                  </g>
                );
              })}
            </svg>

            {empiricalPoints.length > 0 && (
              <div
                data-testid="empirical-recall-detail-card"
                className={cn(
                  'grid grid-cols-1 items-center rounded-lg border px-3 py-2 text-xs transition-colors',
                  hoveredEmpirical
                    ? 'border-primary/40 bg-primary/[0.08] text-foreground'
                    : 'border-border/70 bg-subtle/60 text-muted-foreground'
                )}
              >
                {/* Share a grid cell so the tallest wrapped reading sets the height.
                    Shrinking this row at the scroll limit moves the dot out from under the cursor. */}
                <span
                  className="col-start-1 row-start-1 aria-[hidden=true]:invisible"
                  aria-hidden={Boolean(hoveredEmpirical)}
                >
                  已点亮 {empiricalPoints.length} / 4 个跨天间隔实测散点（鼠标移入绿点查看回忆率与样本数
                  {empiricalPoints.length < 4
                    ? '；12 天、24 天等长周期卡片到期复习后将自动点亮后续散点'
                    : ''}
                  ）
                </span>
                {empiricalPoints.map((ep) => (
                  <div
                    key={ep.dayBucket}
                    className="col-start-1 row-start-1 flex flex-wrap items-center gap-2 tabular-nums aria-[hidden=true]:invisible"
                    aria-hidden={hoveredEmpirical !== ep}
                  >
                    <span className="size-2 shrink-0 rounded-full bg-chart-1" />
                    <span className="font-semibold text-brand-ink">
                      实际间隔约 {ep.meanElapsedDays} 天
                    </span>
                    <span>·</span>
                    <span>
                      实测回忆率{' '}
                      <strong className="text-foreground">
                        {ep.empiricalRetention}%
                      </strong>
                    </span>
                    <span>·</span>
                    <span>跨天复习样本 {ep.sampleCount} 次</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-muted-foreground">
              {curves.map((s) => (
                <span key={s.label} className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2.5 shrink-0 rounded-[3px]"
                    style={{ background: s.color }}
                  />
                  <span>{s.label}</span>
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <span className="size-[9px] shrink-0 rounded-full bg-chart-1" />
                <span>实测回忆率散点</span>
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Right: 14-Day Load-Balanced Forecast + 5-Tier Memory Persistence Ladder */}
        <Card className="gap-4 py-5">
          <CardHeader>
            <CardTitle className="text-base leading-snug font-bold">
              未来 14 天待复习负荷预测（智能削峰防雪崩）
            </CardTitle>
            <CardDescription className="text-[12.5px] leading-relaxed">
              {hasExcludedDecks
                ? '已按当前学习范围过滤（仅统计已选复习牌组）；长间隔卡片在最佳临界窗内自动均衡打散'
                : '长间隔卡片在最佳临界窗内自动均衡打散，亦可在「计划与专注」开启假期顺延'}
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-5">
            <div className="grid h-28 grid-cols-14 items-end gap-[5px]">
              {forecast.map((bar, idx) => {
                const hPct = Math.max(
                  bar.dueCount > 0 ? 12 : 4,
                  Math.round((bar.dueCount / maxForecast) * 100)
                );
                return (
                  <div
                    key={bar.dateKey}
                    className="flex h-full flex-col items-center justify-end gap-1"
                    title={`${bar.dateKey}：预计到期 ${bar.dueCount} 张`}
                  >
                    <span className="text-[10px] text-muted-foreground tabular-nums">
                      {bar.dueCount > 0 ? bar.dueCount : ''}
                    </span>
                    <div
                      className={cn(
                        'bar-grow w-full rounded-t-[5px] rounded-b-[2px]',
                        idx === 0 ? 'bg-again' : 'bg-primary',
                        bar.dueCount === 0 ? 'opacity-20' : 'opacity-90'
                      )}
                      style={{ animationDelay: `${idx * 35}ms`, height: `${hPct}%` }}
                    />
                    <span className="text-[9.5px] whitespace-nowrap text-muted-foreground">
                      {idx % 2 === 0 ? bar.shortLabel : ''}
                    </span>
                  </div>
                );
              })}
            </div>

            <Separator />

            {/* 5-Stage Memory Persistence Ladder */}
            <div className="flex flex-col gap-2.5">
              <div className="text-[13px] font-bold">
                五阶「记忆持久度」分布（总计 {persistence.total} 张）
              </div>

              <div className="flex flex-col gap-2">
                {persistenceLadder.map((stage) => {
                  const pct =
                    persistence.total > 0
                      ? Math.round((stage.count / persistence.total) * 100)
                      : 0;
                  return (
                    <div
                      key={stage.label}
                      className="grid grid-cols-[126px_minmax(0,1fr)_48px] items-center gap-2 text-xs"
                    >
                      <span className="text-muted-foreground">{stage.label}</span>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="bar-grow-x h-full rounded-full"
                          style={{ width: `${pct}%`, background: stage.color }}
                        />
                      </div>
                      <span className="text-right text-muted-foreground tabular-nums">
                        {stage.count} 张
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
