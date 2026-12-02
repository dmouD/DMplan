import React, { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Code2,
  Cpu,
  ExternalLink,
  Github,
  Layers,
  Scale,
  Sparkles,
  Tag,
  User,
} from 'lucide-react';
import { PlatformInfo } from '../types/models';
import {
  DEFAULT_APP_VERSION,
  GITHUB_RELEASES_URL,
  openExternalLink,
} from '../core/storage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface AboutStarfieldViewProps {
  platformInfo: PlatformInfo | null;
  onBackToToday: () => void;
}

const GITHUB_REPO_URL = 'https://github.com/dmouD/DMplan';

interface Star {
  x: number;
  y: number;
  radius: number;
  depth: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  hue: string;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
}

export const AboutStarfieldView: React.FC<AboutStarfieldViewProps> = ({
  platformInfo,
  onBackToToday,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const appVersion = platformInfo?.appVersion || DEFAULT_APP_VERSION;
  const runtimeLabel = platformInfo
    ? `${platformInfo.platform} (${platformInfo.arch})`
    : 'desktop / web';

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = Math.max(container.clientWidth || 960, 320);
    let height = Math.max(container.clientHeight || 620, 420);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const starPalette = ['#ffffff', '#e0f2fe', '#ccfbf1', '#c7d2fe', '#fef3c7'];
    const createStars = (w: number, h: number): Star[] => {
      const count = Math.min(180, Math.max(110, Math.round((w * h) / 5200)));
      return Array.from({ length: count }, (_, idx) => {
        const depth = (idx % 3) + 1; // 1 = far, 2 = mid, 3 = near
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          radius: depth === 3 ? 1.5 + Math.random() * 1.1 : depth === 2 ? 0.9 + Math.random() * 0.7 : 0.45 + Math.random() * 0.45,
          depth,
          baseAlpha: depth === 3 ? 0.75 : depth === 2 ? 0.55 : 0.35,
          twinkleSpeed: 0.6 + Math.random() * 1.8,
          twinklePhase: Math.random() * Math.PI * 2,
          hue: starPalette[idx % starPalette.length],
        };
      });
    };

    let stars: Star[] = createStars(width, height);
    const shootingStars: ShootingStar[] = [];
    let lastShootTime = 0;

    const resize = () => {
      width = Math.max(container.clientWidth || 960, 320);
      height = Math.max(container.clientHeight || 620, 420);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = createStars(width, height);
    };

    resize();

    let rafId = 0;
    let lastTs = performance.now();

    const drawFrame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const t = ts / 1000;

      ctx!.clearRect(0, 0, width, height);

      // Draw parallax twinkling stars
      for (const s of stars) {
        if (!prefersReducedMotion) {
          s.x -= s.depth * 4.5 * dt;
          s.y += s.depth * 1.4 * dt;
          if (s.x < -4) s.x = width + 4;
          if (s.y > height + 4) s.y = -4;
        }
        const twinkle = prefersReducedMotion
          ? 1
          : 0.62 + 0.38 * Math.sin(t * s.twinkleSpeed + s.twinklePhase);
        const alpha = Math.min(1, s.baseAlpha * twinkle);

        ctx!.save();
        ctx!.globalAlpha = alpha;
        ctx!.fillStyle = s.hue;
        if (s.depth === 3) {
          ctx!.shadowColor = s.hue;
          ctx!.shadowBlur = 8;
        }
        ctx!.beginPath();
        ctx!.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx!.fill();
        ctx!.restore();
      }

      // Periodically spawn graceful diagonal shooting stars
      if (!prefersReducedMotion) {
        if (ts - lastShootTime > 3600 + Math.random() * 2400 && shootingStars.length < 2) {
          lastShootTime = ts;
          shootingStars.push({
            x: width * (0.25 + Math.random() * 0.72),
            y: height * (0.04 + Math.random() * 0.32),
            vx: -(360 + Math.random() * 180),
            vy: 150 + Math.random() * 90,
            length: 95 + Math.random() * 65,
            life: 0,
            maxLife: 0.85 + Math.random() * 0.35,
          });
        }

        for (let i = shootingStars.length - 1; i >= 0; i--) {
          const st = shootingStars[i];
          st.life += dt;
          st.x += st.vx * dt;
          st.y += st.vy * dt;
          const progress = st.life / st.maxLife;
          if (progress >= 1) {
            shootingStars.splice(i, 1);
            continue;
          }

          const fade = Math.sin(progress * Math.PI);
          const speed = Math.hypot(st.vx, st.vy) || 1;
          const tailX = st.x - (st.vx / speed) * st.length;
          const tailY = st.y - (st.vy / speed) * st.length;

          const grad = ctx!.createLinearGradient(st.x, st.y, tailX, tailY);
          grad.addColorStop(0, `rgba(204, 251, 241, ${0.95 * fade})`);
          grad.addColorStop(0.35, `rgba(56, 189, 248, ${0.55 * fade})`);
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');

          ctx!.save();
          ctx!.strokeStyle = grad;
          ctx!.lineWidth = 2;
          ctx!.lineCap = 'round';
          ctx!.beginPath();
          ctx!.moveTo(st.x, st.y);
          ctx!.lineTo(tailX, tailY);
          ctx!.stroke();
          ctx!.restore();
        }

        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawFrame(lastTs);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(resize);
      observer.observe(container);
    } else {
      window.addEventListener('resize', resize);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (observer) {
        observer.disconnect();
      } else {
        window.removeEventListener('resize', resize);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      data-testid="about-starfield-view"
      className="relative mx-auto flex min-h-[calc(100vh-132px)] w-full max-w-[1200px] items-center justify-center overflow-hidden rounded-3xl border border-slate-700/60 bg-[radial-gradient(ellipse_at_top,#10233f_0%,#070d1e_55%,#040711_100%)] px-6 py-10 text-slate-100 shadow-float"
    >
      {/* Ambient Cosmic Nebula Layers */}
      <div
        aria-hidden="true"
        className="starfield-nebula pointer-events-none absolute -top-28 -left-24 size-[380px] rounded-full bg-emerald-400/18 blur-[90px]"
      />
      <div
        aria-hidden="true"
        className="starfield-nebula-alt pointer-events-none absolute -right-24 -bottom-28 size-[420px] rounded-full bg-sky-500/16 blur-[100px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 size-[300px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500/12 blur-[100px]"
      />

      {/* Live Animated Starfield Canvas */}
      <canvas
        ref={canvasRef}
        data-testid="starfield-canvas"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {/* Glassmorphic Developer & Version Showcase Card */}
      <div className="relative z-10 w-full max-w-[780px] rounded-3xl border border-white/14 bg-slate-950/60 p-7 shadow-[0_24px_80px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:p-10">
        {/* Top Brand Emblem & Version Pill */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-5 flex items-center justify-center">
            <svg
              aria-hidden="true"
              className="starfield-orbit absolute size-28 text-emerald-400/35"
              viewBox="0 0 120 120"
              fill="none"
            >
              <circle
                cx="60"
                cy="60"
                r="52"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeDasharray="6 8"
              />
              <circle cx="112" cy="60" r="3.5" fill="#34d399" />
              <circle cx="14" cy="36" r="2.2" fill="#38bdf8" />
            </svg>
            <div className="relative grid size-[72px] place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-500 to-cyan-600 text-2xl font-black tracking-tight text-white shadow-[0_0_34px_rgba(20,184,134,0.55)] ring-2 ring-white/25">
              DM
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <h2 className="bg-gradient-to-r from-white via-emerald-100 to-cyan-200 bg-clip-text text-3xl font-black tracking-tight text-transparent sm:text-4xl">
              DMplan
            </h2>
            <Badge className="border border-emerald-400/40 bg-emerald-400/15 px-3 py-1 font-mono text-xs font-bold text-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.28)]">
              <Tag className="mr-1 size-3" />
              v{appVersion}
            </Badge>
          </div>

          <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-slate-300">
            离线优先的跨平台抗遗忘学习规划、闪卡记忆与长文渐进精读工作台
          </p>
        </div>

        {/* Developer Info Grid */}
        <div className="mt-8 grid gap-3.5 sm:grid-cols-2">
          <div className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-emerald-400/35 hover:bg-white/[0.07]">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-500/18 text-emerald-300">
              <User className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-400">开发者 / 作者</div>
              <div className="mt-0.5 text-base font-bold text-white">dmouD</div>
              <div className="mt-0.5 text-xs text-slate-400">DMplan Studio 独立开发维护</div>
            </div>
          </div>

          <div className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-sky-400/35 hover:bg-white/[0.07]">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-500/18 text-sky-300">
              <Sparkles className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-400">当前软件版本</div>
              <div className="mt-0.5 font-mono text-base font-bold text-emerald-300">
                v{appVersion}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">运行环境：{runtimeLabel}</div>
            </div>
          </div>

          <div className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-indigo-400/35 hover:bg-white/[0.07]">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-500/18 text-indigo-300">
              <Github className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-400">GitHub 开源仓库</div>
              <button
                type="button"
                onClick={() => openExternalLink(GITHUB_REPO_URL)}
                className="mt-0.5 inline-flex items-center gap-1 text-left font-mono text-sm font-semibold text-sky-300 underline-offset-4 hover:text-sky-200 hover:underline"
              >
                <span>dmouD/DMplan</span>
                <ExternalLink className="size-3.5" />
              </button>
              <div className="mt-0.5 text-xs text-slate-400">欢迎提交 Issue 与 Pull Request</div>
            </div>
          </div>

          <div className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-amber-400/35 hover:bg-white/[0.07]">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-500/18 text-amber-300">
              <Scale className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-400">开源许可协议</div>
              <div className="mt-0.5 text-base font-bold text-white">MIT License</div>
              <div className="mt-0.5 text-xs text-slate-400">Copyright © 2026 DMplan Studio</div>
            </div>
          </div>
        </div>

        {/* Architecture Pills */}
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-400 uppercase">
            <Cpu className="size-3.5 text-emerald-400" />
            <span>核心技术栈与引擎</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { icon: <Cpu className="size-3" />, label: 'MyGo 0.10 · Pure Go (零 CGO)' },
              { icon: <Code2 className="size-3" />, label: 'React 19 · TypeScript' },
              { icon: <Layers className="size-3" />, label: 'shadcn/ui (new-york) · Tailwind CSS v4' },
              { icon: <Sparkles className="size-3" />, label: 'SSP-MMC + DHP / FSRS v5 双核调度' },
            ].map((pill) => (
              <span
                key={pill.label}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-xs font-medium text-slate-200"
              >
                <span className="text-emerald-300">{pill.icon}</span>
                <span>{pill.label}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Button
            type="button"
            onClick={() => openExternalLink(GITHUB_REPO_URL)}
            className="bg-emerald-500 text-slate-950 hover:bg-emerald-400"
          >
            <Github className="size-4" />
            <span>访问 GitHub 项目主页</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => openExternalLink(GITHUB_RELEASES_URL)}
            className="border-white/20 bg-white/[0.06] text-white hover:bg-white/[0.12] hover:text-white"
          >
            <ExternalLink className="size-4" />
            <span>查看 Releases 发行版</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onBackToToday}
            className="text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="size-4" />
            <span>返回工作台</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
