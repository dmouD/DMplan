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

const TAU = Math.PI * 2;
/** Celestial rotation speed in rad/s (~30 minutes per full revolution). */
const SKY_ROTATION_SPEED = 0.0035;
const SKY_BASE_ANGLE = 0.35;
/** Milky Way band orientation in sky space. */
const BAND_ANGLE = -0.42;
const LINK_RADIUS = 190;
const LINK_MAX_DIST = 135;

type RGB = readonly [number, number, number];

/** Approximate blackbody tints for O/B → M spectral classes, with relative frequency. */
const SPECTRAL_CLASSES: ReadonlyArray<{ rgb: RGB; weight: number }> = [
  { rgb: [155, 176, 255], weight: 0.06 },
  { rgb: [170, 191, 255], weight: 0.1 },
  { rgb: [202, 215, 255], weight: 0.16 },
  { rgb: [248, 247, 255], weight: 0.24 },
  { rgb: [255, 244, 234], weight: 0.2 },
  { rgb: [255, 210, 161], weight: 0.15 },
  { rgb: [255, 190, 140], weight: 0.09 },
];

interface SkyStar {
  /** Sky-space coordinates relative to the rotation center. */
  sx: number;
  sy: number;
  radius: number;
  alpha: number;
  depth: number;
  spectral: number;
  twinkleSpeed: number;
  twinklePhase: number;
  bright: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
  rgb: RGB;
  sparks: Spark[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
}

function pickSpectral(rand: () => number): number {
  let r = rand();
  for (let i = 0; i < SPECTRAL_CLASSES.length; i++) {
    r -= SPECTRAL_CLASSES[i].weight;
    if (r <= 0) return i;
  }
  return SPECTRAL_CLASSES.length - 1;
}

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r}, ${g}, ${b}, ${a})`;

/** Pre-baked radial glow sprite per spectral tint (drawn with drawImage for speed). */
function createStarSprite(rgb: RGB): HTMLCanvasElement | null {
  const size = 64;
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  const sctx = sprite.getContext('2d');
  if (!sctx) return null;
  const half = size / 2;
  const grad = sctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.1, rgba(rgb, 0.95));
  grad.addColorStop(0.28, rgba(rgb, 0.34));
  grad.addColorStop(0.55, rgba(rgb, 0.08));
  grad.addColorStop(1, rgba(rgb, 0));
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, size, size);
  return sprite;
}

function softBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rgb: RGB,
  alpha: number
) {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, rgba(rgb, alpha));
  grad.addColorStop(0.45, rgba(rgb, alpha * 0.45));
  grad.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/**
 * Paints the static deep-sky layer once per resize: diffuse Milky Way glow,
 * a warm galactic core, thousands of faint dust stars, dark dust lanes and
 * off-band nebulae. The layer is then rotated cheaply via CSS transform.
 */
function paintSkyLayer(layer: HTMLCanvasElement, size: number, rand: () => number): boolean {
  const scale = Math.min(window.devicePixelRatio || 1, 1.5, 3200 / size);
  layer.width = Math.max(1, Math.floor(size * scale));
  layer.height = Math.max(1, Math.floor(size * scale));
  let lctx: CanvasRenderingContext2D | null = null;
  try {
    lctx = layer.getContext('2d');
  } catch {
    return false;
  }
  if (!lctx) return false;
  lctx.setTransform(scale, 0, 0, scale, 0, 0);
  lctx.clearRect(0, 0, size, size);

  const c = size / 2;
  const ux = Math.cos(BAND_ANGLE);
  const uy = Math.sin(BAND_ANGLE);
  const nx = -uy;
  const ny = ux;
  const bandSigma = size * 0.085;
  const coreT = size * 0.12;
  const at = (t: number, off: number): [number, number] => [c + ux * t + nx * off, c + uy * t + ny * off];
  const coreWeight = (t: number) => Math.exp(-((t - coreT) ** 2) / (2 * (size * 0.18) ** 2));

  // 1. Diffuse Milky Way glow
  const bandTints: RGB[] = [
    [124, 140, 255],
    [94, 234, 212],
    [192, 132, 252],
    [125, 211, 252],
  ];
  for (let i = 0; i < 110; i++) {
    const t = (rand() - 0.5) * size * 1.05;
    const off = gaussian(rand) * bandSigma * 0.9;
    const core = coreWeight(t);
    const tint: RGB = core > 0.55 && rand() < 0.7 ? [255, 214, 170] : bandTints[Math.floor(rand() * bandTints.length)];
    const [x, y] = at(t, off);
    softBlob(lctx, x, y, size * (0.045 + rand() * 0.085), tint, 0.022 + core * 0.046 + rand() * 0.016);
  }

  // 2. Warm galactic core knots
  for (let i = 0; i < 46; i++) {
    const t = coreT + gaussian(rand) * size * 0.11;
    const off = gaussian(rand) * bandSigma * 0.42;
    const [x, y] = at(t, off);
    const tint: RGB = rand() < 0.55 ? [255, 222, 186] : [255, 196, 160];
    softBlob(lctx, x, y, size * (0.018 + rand() * 0.045), tint, 0.03 + rand() * 0.045);
  }

  // 3. Faint dust stars concentrated along the band
  const dustCount = Math.min(7200, Math.round((size * size) / 640));
  for (let i = 0; i < dustCount; i++) {
    let x: number;
    let y: number;
    let boost = 0;
    if (rand() < 0.68) {
      const t = (rand() - 0.5) * size;
      const off = gaussian(rand) * bandSigma * 0.75;
      [x, y] = at(t, off);
      boost = Math.exp(-(off * off) / (2 * bandSigma * bandSigma)) * 0.25 + coreWeight(t) * 0.15;
    } else {
      x = rand() * size;
      y = rand() * size;
    }
    const dot = 0.35 + rand() ** 4 * 0.95;
    const a = Math.min(0.85, 0.1 + rand() * 0.42 + boost);
    lctx.fillStyle = rgba(SPECTRAL_CLASSES[pickSpectral(rand)].rgb, a);
    lctx.fillRect(x, y, dot, dot);
  }

  // 4. Dark dust lanes carved through the band
  lctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 64; i++) {
    const t = (rand() - 0.5) * size * 0.95;
    const off = gaussian(rand) * bandSigma * 0.2 + bandSigma * 0.08 * Math.sin((t / size) * 9);
    const [x, y] = at(t, off);
    const r = size * (0.012 + rand() * 0.034);
    lctx.save();
    lctx.translate(x, y);
    lctx.rotate(BAND_ANGLE + (rand() - 0.5) * 0.5);
    lctx.scale(2.6, 1);
    const grad = lctx.createRadialGradient(0, 0, 0, 0, 0, r);
    const a = 0.16 + rand() * 0.3;
    grad.addColorStop(0, `rgba(0, 0, 0, ${a})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    lctx.fillStyle = grad;
    lctx.fillRect(-r, -r, r * 2, r * 2);
    lctx.restore();
  }
  lctx.globalCompositeOperation = 'source-over';

  // 5. Off-band emission / reflection nebulae
  const nebulaTints: RGB[] = [
    [45, 212, 191],
    [244, 114, 182],
    [129, 140, 248],
  ];
  nebulaTints.forEach((tint, idx) => {
    const t = (rand() - 0.5) * size * 0.7;
    const off = (idx % 2 === 0 ? 1 : -1) * size * (0.2 + rand() * 0.12);
    const [cxN, cyN] = at(t, off);
    for (let k = 0; k < 14; k++) {
      softBlob(
        lctx!,
        cxN + gaussian(rand) * size * 0.05,
        cyN + gaussian(rand) * size * 0.04,
        size * (0.03 + rand() * 0.07),
        tint,
        0.016 + rand() * 0.026
      );
    }
  });

  return true;
}

function createSkyStars(radius: number, area: number, rand: () => number): SkyStar[] {
  const count = Math.min(640, Math.max(260, Math.round(area / 3000)));
  const ux = Math.cos(BAND_ANGLE);
  const uy = Math.sin(BAND_ANGLE);
  const bandSigma = radius * 0.17;
  return Array.from({ length: count }, () => {
    let sx: number;
    let sy: number;
    if (rand() < 0.34) {
      const t = (rand() - 0.5) * radius * 2;
      const off = gaussian(rand) * bandSigma;
      sx = ux * t - uy * off;
      sy = uy * t + ux * off;
    } else {
      const r = radius * Math.sqrt(rand());
      const a = rand() * TAU;
      sx = Math.cos(a) * r;
      sy = Math.sin(a) * r;
    }
    // Power-law magnitude distribution: many faint stars, very few bright ones
    const starRadius = 0.38 + 2.5 * rand() ** 6;
    return {
      sx,
      sy,
      radius: starRadius,
      alpha: 0.32 + 0.68 * Math.min(1, starRadius / 1.8),
      depth: Math.min(1, 0.2 + starRadius / 2.6),
      spectral: pickSpectral(rand),
      twinkleSpeed: 0.6 + rand() * 2.2,
      twinklePhase: rand() * TAU,
      bright: starRadius > 1.95,
    };
  });
}

export const AboutStarfieldView: React.FC<AboutStarfieldViewProps> = ({
  platformInfo,
  onBackToToday,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const skyLayerRef = useRef<HTMLCanvasElement | null>(null);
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

  // Deep-sky Milky Way: slowly rotating sky, spectral twinkling stars with
  // diffraction spikes, pointer parallax + constellation links, and meteors.
  useEffect(() => {
    const canvas = canvasRef.current;
    const skyLayer = skyLayerRef.current;
    const backdrop = backdropRef.current;
    if (!canvas || !skyLayer || !backdrop) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const sprites = SPECTRAL_CLASSES.map((s) => createStarSprite(s.rgb));
    const headSprite = createStarSprite([224, 242, 254]);
    if (sprites.some((s) => !s) || !headSprite) return;
    const starSprites = sprites as HTMLCanvasElement[];

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let skySize = 0;
    let stars: SkyStar[] = [];
    const meteors: Meteor[] = [];

    const resize = () => {
      const nextW = Math.max(backdrop.clientWidth || window.innerWidth || 1280, 320);
      const nextH = Math.max(backdrop.clientHeight || window.innerHeight || 720, 420);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(nextW * dpr);
      canvas.height = Math.floor(nextH * dpr);
      canvas.style.width = `${nextW}px`;
      canvas.style.height = `${nextH}px`;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

      const nextSky = Math.ceil(Math.hypot(nextW, nextH)) + 80;
      const sizeChanged = Math.abs(nextSky - skySize) > 24 || stars.length === 0;
      width = nextW;
      height = nextH;
      if (sizeChanged) {
        skySize = nextSky;
        // Fixed seed: the same recognisable sky every time the page opens
        paintSkyLayer(skyLayer, skySize, mulberry32(0x0d3a7c5));
        stars = createSkyStars(skySize / 2, width * height, mulberry32(0x5eed42));
      }
      skyLayer.style.width = `${skySize}px`;
      skyLayer.style.height = `${skySize}px`;
      skyLayer.style.left = `${(width - skySize) / 2}px`;
      skyLayer.style.top = `${(height - skySize) / 2}px`;
    };

    resize();

    // Pointer parallax & constellation linking
    let targetOffsetX = 0;
    let targetOffsetY = 0;
    let offsetX = 0;
    let offsetY = 0;
    let pointerX = -9999;
    let pointerY = -9999;
    let lastPointerTs = -Infinity;

    const onPointerMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      lastPointerTs = performance.now();
      if (prefersReducedMotion) return;
      const nx = (e.clientX / Math.max(width, 1) - 0.5) * 2;
      const ny = (e.clientY / Math.max(height, 1) - 0.5) * 2;
      targetOffsetX = -nx * 18;
      targetOffsetY = -ny * 12;
    };
    const onPointerLeave = () => {
      lastPointerTs = -Infinity;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);

    const spawnMeteor = () => {
      const leftToRight = Math.random() < 0.5;
      const angle = leftToRight
        ? Math.PI * (0.14 + Math.random() * 0.16)
        : Math.PI * (0.7 + Math.random() * 0.16);
      const speed = 620 + Math.random() * 520;
      const tints: RGB[] = [
        [204, 251, 241],
        [224, 231, 255],
        [254, 243, 199],
      ];
      meteors.push({
        x: leftToRight ? width * (0.05 + Math.random() * 0.55) : width * (0.4 + Math.random() * 0.55),
        y: height * (0.02 + Math.random() * 0.32),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        length: 130 + Math.random() * 170,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.65,
        rgb: tints[Math.floor(Math.random() * tints.length)],
        sparks: [],
      });
    };

    const startTs = performance.now();
    let lastTs = startTs;
    let nextMeteorTs = startTs + 1400 + Math.random() * 2200;
    let burstMeteorTs = 0;
    let rafId = 0;
    const nearby: Array<{ x: number; y: number; d: number }> = [];

    const drawFrame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const t = (ts - startTs) / 1000;
      const c = ctx!;

      offsetX += (targetOffsetX - offsetX) * Math.min(1, dt * 3.2);
      offsetY += (targetOffsetY - offsetY) * Math.min(1, dt * 3.2);

      const angle = prefersReducedMotion ? SKY_BASE_ANGLE : SKY_BASE_ANGLE + t * SKY_ROTATION_SPEED;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      skyLayer.style.transform = `translate3d(${(offsetX * 0.3).toFixed(2)}px, ${(offsetY * 0.3).toFixed(2)}px, 0) rotate(${angle.toFixed(5)}rad)`;

      c.clearRect(0, 0, width, height);
      c.globalCompositeOperation = 'lighter';

      const cx = width / 2;
      const cy = height / 2;
      const pointerAge = ts - lastPointerTs;
      const linkStrength = prefersReducedMotion
        ? 0
        : Math.max(0, Math.min(1, 1 - (pointerAge - 2600) / 900));
      nearby.length = 0;

      // Stars
      for (const s of stars) {
        const x = cx + s.sx * cos - s.sy * sin + offsetX * s.depth;
        const y = cy + s.sx * sin + s.sy * cos + offsetY * s.depth;
        if (x < -30 || y < -30 || x > width + 30 || y > height + 30) continue;

        let twinkle = 1;
        if (!prefersReducedMotion) {
          twinkle = s.bright
            ? 0.78 +
              0.14 * Math.sin(t * s.twinkleSpeed * 2.3 + s.twinklePhase) +
              0.08 * Math.sin(t * s.twinkleSpeed * 5.1 + s.twinklePhase * 1.7)
            : 0.62 + 0.38 * Math.sin(t * s.twinkleSpeed + s.twinklePhase);
        }

        let alpha = s.alpha * twinkle;
        let sizeBoost = 1;
        if (linkStrength > 0 && s.radius > 0.75) {
          const d = Math.hypot(x - pointerX, y - pointerY);
          if (d < LINK_RADIUS) {
            nearby.push({ x, y, d });
            const lift = (1 - d / LINK_RADIUS) * linkStrength;
            alpha = Math.min(1, alpha + lift * 0.35);
            sizeBoost = 1 + lift * 0.35;
          }
        }

        const size = s.radius * 7 * sizeBoost;
        c.globalAlpha = Math.min(1, alpha);
        c.drawImage(starSprites[s.spectral], x - size / 2, y - size / 2, size, size);

        // Diffraction spikes on the brightest stars
        if (s.bright) {
          const rgb = SPECTRAL_CLASSES[s.spectral].rgb;
          const len = s.radius * (8 + 6 * twinkle);
          c.globalAlpha = Math.min(1, alpha * 0.85);
          c.lineWidth = 0.9;
          for (const [dx, dy] of [
            [1, 0],
            [0, 1],
          ] as const) {
            const grad = c.createLinearGradient(x - dx * len, y - dy * len, x + dx * len, y + dy * len);
            grad.addColorStop(0, rgba(rgb, 0));
            grad.addColorStop(0.5, rgba(rgb, 0.9));
            grad.addColorStop(1, rgba(rgb, 0));
            c.strokeStyle = grad;
            c.beginPath();
            c.moveTo(x - dx * len, y - dy * len);
            c.lineTo(x + dx * len, y + dy * len);
            c.stroke();
          }
        }
      }

      // Constellation links near the pointer
      if (nearby.length > 1 && linkStrength > 0) {
        nearby.sort((a, b) => a.d - b.d);
        const pts = nearby.slice(0, 12);
        c.lineWidth = 0.75;
        for (let i = 0; i < pts.length; i++) {
          let links = 0;
          for (let j = i + 1; j < pts.length && links < 3; j++) {
            const dist = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
            if (dist > LINK_MAX_DIST) continue;
            links += 1;
            const fade =
              (1 - dist / LINK_MAX_DIST) *
              (1 - Math.max(pts[i].d, pts[j].d) / LINK_RADIUS) *
              linkStrength;
            c.globalAlpha = Math.min(0.55, fade * 0.65);
            c.strokeStyle = 'rgb(167, 243, 208)';
            c.beginPath();
            c.moveTo(pts[i].x, pts[i].y);
            c.lineTo(pts[j].x, pts[j].y);
            c.stroke();
          }
        }
      }

      // Meteors with glowing heads, tapered tails and sparks
      if (!prefersReducedMotion) {
        if (ts >= nextMeteorTs) {
          spawnMeteor();
          // Occasional twin meteors for a brief "shower" feel
          burstMeteorTs = Math.random() < 0.18 ? ts + 180 + Math.random() * 420 : 0;
          nextMeteorTs = ts + 2800 + Math.random() * 4200;
        }
        if (burstMeteorTs && ts >= burstMeteorTs) {
          spawnMeteor();
          burstMeteorTs = 0;
        }

        for (let i = meteors.length - 1; i >= 0; i--) {
          const m = meteors[i];
          m.life += dt;
          m.x += m.vx * dt;
          m.y += m.vy * dt;
          const progress = m.life / m.maxLife;

          for (let k = m.sparks.length - 1; k >= 0; k--) {
            const sp = m.sparks[k];
            sp.life += dt;
            sp.x += sp.vx * dt;
            sp.y += sp.vy * dt;
            if (sp.life >= sp.maxLife) {
              m.sparks.splice(k, 1);
              continue;
            }
            const sa = 1 - sp.life / sp.maxLife;
            c.globalAlpha = sa * 0.8;
            c.drawImage(headSprite, sp.x - 3, sp.y - 3, 6, 6);
          }

          if (progress >= 1) {
            if (m.sparks.length === 0) meteors.splice(i, 1);
            continue;
          }

          const fade =
            progress < 0.12 ? progress / 0.12 : Math.pow(1 - (progress - 0.12) / 0.88, 1.4);
          const speed = Math.hypot(m.vx, m.vy) || 1;
          const dirX = m.vx / speed;
          const dirY = m.vy / speed;
          const tailLen = m.length * (0.35 + 0.65 * Math.min(1, progress * 3));
          const tailX = m.x - dirX * tailLen;
          const tailY = m.y - dirY * tailLen;

          const grad = c.createLinearGradient(m.x, m.y, tailX, tailY);
          grad.addColorStop(0, rgba(m.rgb, 0.95));
          grad.addColorStop(0.3, rgba([56, 189, 248], 0.45));
          grad.addColorStop(1, rgba([56, 189, 248], 0));
          c.strokeStyle = grad;
          c.lineCap = 'round';

          c.globalAlpha = fade * 0.35;
          c.lineWidth = 4;
          c.beginPath();
          c.moveTo(m.x, m.y);
          c.lineTo(tailX, tailY);
          c.stroke();

          c.globalAlpha = fade;
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(m.x, m.y);
          c.lineTo(tailX, tailY);
          c.stroke();

          const head = 9 + 7 * fade;
          c.drawImage(headSprite, m.x - head / 2, m.y - head / 2, head, head);

          if (Math.random() < dt * 30 * fade) {
            m.sparks.push({
              x: m.x - dirX * Math.random() * 18,
              y: m.y - dirY * Math.random() * 18,
              vx: m.vx * 0.04 + (Math.random() - 0.5) * 40,
              vy: m.vy * 0.04 + (Math.random() - 0.5) * 40 + 12,
              life: 0,
              maxLife: 0.35 + Math.random() * 0.45,
            });
          }
        }
      }

      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    let resizeRaf = 0;
    const scheduleResize = () => {
      if (resizeRaf) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        resize();
        if (prefersReducedMotion) {
          drawFrame(performance.now());
        }
      });
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleResize);
      observer.observe(backdrop);
    }
    window.addEventListener('resize', scheduleResize);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return (
    <div
      data-testid="about-starfield-view"
      className="fixed inset-0 z-[90] overflow-y-auto bg-[radial-gradient(ellipse_at_50%_125%,#0b2b3d_0%,transparent_55%),radial-gradient(ellipse_at_top,#0a1330_0%,#050817_55%,#02030a_100%)] text-slate-100 animate-fade-in"
    >
      {/* Fixed Edge-to-Edge Deep-Sky Backdrop */}
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <canvas
          ref={skyLayerRef}
          data-testid="starfield-sky-layer"
          className="absolute origin-center will-change-transform"
        />
        <canvas
          ref={canvasRef}
          data-testid="starfield-canvas"
          className="absolute inset-0 h-full w-full"
        />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_52%,rgba(1,2,8,0.6)_100%)]" />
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
