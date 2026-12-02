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
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const appVersion = platformInfo?.appVersion || DEFAULT_APP_VERSION;
  const runtimeLabel = platformInfo
    ? `${platformInfo.platform} (${platformInfo.arch})`
    : 'desktop / web';

  // Escape key returns seamlessly to the workspace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onBackToToday();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBackToToday]);

  // Full-viewport 60fps starfield + shooting stars + subtle pointer parallax
  useEffect(() => {
    const canvas = canvasRef.current;
    const backdrop = backdropRef.current;
    if (!canvas || !backdrop) return;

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

    let width = Math.max(backdrop.clientWidth || window.innerWidth || 1280, 320);
    let height = Math.max(backdrop.clientHeight || window.innerHeight || 720, 420);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const starPalette = ['#ffffff', '#e0f2fe', '#ccfbf1', '#c7d2fe', '#fef3c7'];
    const createStars = (w: number, h: number): Star[] => {
      const count = Math.min(280, Math.max(150, Math.round((w * h) / 4800)));
      return Array.from({ length: count }, (_, idx) => {
        const depth = (idx % 3) + 1; // 1 = far, 2 = mid, 3 = near
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          radius:
            depth === 3
              ? 1.55 + Math.random() * 1.15
              : depth === 2
              ? 0.95 + Math.random() * 0.7
              : 0.45 + Math.random() * 0.45,
          depth,
          baseAlpha: depth === 3 ? 0.82 : depth === 2 ? 0.58 : 0.36,
          twinkleSpeed: 0.55 + Math.random() * 1.85,
          twinklePhase: Math.random() * Math.PI * 2,
          hue: starPalette[idx % starPalette.length],
        };
      });
    };

    let stars: Star[] = createStars(width, height);
    const shootingStars: ShootingStar[] = [];
    let lastShootTime = 0;

    // Gentle cursor parallax offsets
    let targetOffsetX = 0;
    let targetOffsetY = 0;
    let currentOffsetX = 0;
    let currentOffsetY = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (prefersReducedMotion) return;
      const nx = (e.clientX / Math.max(width, 1) - 0.5) * 2;
      const ny = (e.clientY / Math.max(height, 1) - 0.5) * 2;
      targetOffsetX = -nx * 14;
      targetOffsetY = -ny * 10;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const resize = () => {
      width = Math.max(backdrop.clientWidth || window.innerWidth || 1280, 320);
      height = Math.max(backdrop.clientHeight || window.innerHeight || 720, 420);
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

    const spawnShootingStar = () => {
      const startX = width * (0.15 + Math.random() * 0.8);
      const startY = height * (0.04 + Math.random() * 0.35);
      const speed = 520 + Math.random() * 340;
      const angle = Math.PI * (0.68 + Math.random() * 0.14);
      shootingStars.push({
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        length: 100 + Math.random() * 110,
        life: 0,
        maxLife: 0.72 + Math.random() * 0.52,
      });
    };

    const drawFrame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      currentOffsetX += (targetOffsetX - currentOffsetX) * Math.min(1, dt * 4);
      currentOffsetY += (targetOffsetY - currentOffsetY) * Math.min(1, dt * 4);

      ctx!.clearRect(0, 0, width, height);

      // Draw parallax twinkling stars
      for (const s of stars) {
        if (!prefersReducedMotion) {
          s.y -= s.depth * 7.5 * dt;
          s.x += s.depth * 2.2 * dt;
          if (s.y < -6) {
            s.y = height + 6;
            s.x = Math.random() * width;
          }
          if (s.x > width + 6) {
            s.x = -6;
          }
        }

        const px = s.x + currentOffsetX * (s.depth * 0.45);
        const py = s.y + currentOffsetY * (s.depth * 0.45);

        const twinkle = prefersReducedMotion
          ? 1
          : 0.55 + 0.45 * Math.sin(ts * 0.001 * s.twinkleSpeed + s.twinklePhase);
        const alpha = Math.min(1, s.baseAlpha * twinkle);

        ctx!.save();
        ctx!.globalAlpha = alpha;
        ctx!.fillStyle = s.hue;
        ctx!.beginPath();
        ctx!.arc(px, py, s.radius, 0, Math.PI * 2);
        ctx!.fill();

        if (s.depth === 3 && twinkle > 0.85) {
          ctx!.globalAlpha = alpha * 0.3;
          ctx!.beginPath();
          ctx!.arc(px, py, s.radius * 3.1, 0, Math.PI * 2);
          ctx!.fill();
        }
        ctx!.restore();
      }

      // Periodic shooting stars across the full sky
      if (!prefersReducedMotion) {
        if (ts - lastShootTime > 2400 + Math.random() * 1800) {
          spawnShootingStar();
          lastShootTime = ts;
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
          grad.addColorStop(0.35, `rgba(56, 189, 248, ${0.58 * fade})`);
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');

          ctx!.save();
          ctx!.strokeStyle = grad;
          ctx!.lineWidth = 2.2;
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
      observer.observe(backdrop);
    }
    window.addEventListener('resize', resize);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return (
    <div
      data-testid="about-starfield-view"
      className="fixed inset-0 z-[90] overflow-y-auto bg-[radial-gradient(ellipse_at_top,#10233f_0%,#070d1e_55%,#040711_100%)] text-slate-100 animate-fade-in"
    >
      {/* Fixed Edge-to-Edge Cosmic Starfield Backdrop */}
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="starfield-nebula absolute -top-36 -left-32 size-[560px] rounded-full bg-emerald-400/18 blur-[120px]" />
        <div className="starfield-nebula-alt absolute -right-32 -bottom-36 size-[620px] rounded-full bg-sky-500/16 blur-[130px]" />
        <div className="absolute top-1/2 left-1/2 size-[460px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500/12 blur-[125px]" />

        <canvas
          ref={canvasRef}
          data-testid="starfield-canvas"
          className="absolute inset-0 h-full w-full"
        />
      </div>

      {/* Top Floating Back Bar */}
      <div className="pointer-events-none fixed top-0 right-0 left-0 z-20 flex items-center justify-between px-6 py-5">
        <button
          type="button"
          data-testid="about-back-btn"
          onClick={onBackToToday}
          className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/15 bg-slate-950/55 px-4 py-2 text-xs font-semibold text-slate-200 shadow-lg backdrop-blur-md transition-all duration-150 outline-none hover:border-emerald-400/50 hover:bg-slate-900/75 hover:text-white focus-visible:ring-2 focus-visible:ring-emerald-400/60 active:scale-[0.98]"
        >
          <ArrowLeft className="size-3.5" />
          <span>返回工作台</span>
          <kbd className="ml-1 rounded border border-white/15 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            ESC
          </kbd>
        </button>

        <div className="pointer-events-auto hidden items-center gap-2 rounded-full border border-white/12 bg-slate-950/45 px-3.5 py-1.5 text-xs text-slate-300 backdrop-blur-md sm:inline-flex">
          <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span className="font-mono font-semibold text-slate-100">DMplan v{appVersion}</span>
        </div>
      </div>

      {/* Full-Viewport Centered Showcase Stage */}
      <div className="relative z-10 flex min-h-screen w-full items-center justify-center px-5 py-20 sm:px-8">
        <div className="w-full max-w-[820px] rounded-3xl border border-white/14 bg-slate-950/50 p-7 shadow-[0_28px_90px_rgba(0,0,0,0.62)] backdrop-blur-xl sm:p-11">
          {/* Top Brand Emblem & Version Pill */}
          <div className="flex flex-col items-center text-center">
            <div className="relative mb-5 flex items-center justify-center">
              <svg
                aria-hidden="true"
                className="starfield-orbit absolute size-32 text-emerald-400/40"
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
              <div className="relative grid size-[76px] place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-500 to-cyan-600 text-2xl font-black tracking-tight text-white shadow-[0_0_40px_rgba(20,184,134,0.6)] ring-2 ring-white/25">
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
    </div>
  );
};
