import type { PipClip, PipEntranceAnimation, PipExitAnimation } from './types';

export interface PipAnimationFrame {
  offsetXPx: number;
  offsetYPx: number;
  scale: number;
  rotationDeg: number;
  opacityMultiplier: number;
}

export const PIP_ENTRANCE_OPTIONS: Array<{
  value: PipEntranceAnimation;
  label: string;
}> = [
  { value: 'none', label: '없음' },
  { value: 'zoom-in', label: '줌 인 (커지며 등장)' },
  { value: 'zoom-out', label: '줌 아웃 (작아지며 등장)' },
  { value: 'pop', label: '팝 효과 (탄성 등장)' },
  { value: 'slide-up', label: '슬라이드 1 · 아래 → 위' },
  { value: 'slide-down', label: '슬라이드 2 · 위 → 아래' },
  { value: 'slide-right', label: '슬라이드 3 · 왼쪽 → 오른쪽' },
  { value: 'slide-left', label: '슬라이드 4 · 오른쪽 → 왼쪽' },
];

export const PIP_EXIT_OPTIONS: Array<{
  value: PipExitAnimation;
  label: string;
}> = [
  { value: 'none', label: '없음' },
  { value: 'zoom-in', label: '줌 인 (커지며 퇴장)' },
  { value: 'zoom-out', label: '줌 아웃 (작아지며 퇴장)' },
  { value: 'pop', label: '팝 효과 (축소되며 퇴장)' },
  { value: 'slide-up', label: '슬라이드 1 · 아래 → 위' },
  { value: 'slide-down', label: '슬라이드 2 · 위 → 아래' },
  { value: 'slide-right', label: '슬라이드 3 · 왼쪽 → 오른쪽' },
  { value: 'slide-left', label: '슬라이드 4 · 오른쪽 → 왼쪽' },
];

export const DEFAULT_PIP_ANIMATION_DURATION_SEC = 0.5;
export const DEFAULT_PIP_WAVE_DISTANCE_PX = 18;
export const DEFAULT_PIP_WAVE_PERIOD_SEC = 1.6;
export const DEFAULT_PIP_WOBBLE_ANGLE_DEG = 8;
export const DEFAULT_PIP_WOBBLE_PERIOD_SEC = 1.0;

function easeOutCubic(p: number): number {
  const inv = 1 - p;
  return 1 - inv * inv * inv;
}

function easeInCubic(q: number): number {
  return q * q * q;
}

function easeOutBack(p: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const t = p - 1;
  return 1 + c3 * t * t * t + c1 * t * t;
}

function easeInBack(q: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return c3 * q * q * q - c1 * q * q;
}

export function getPipSlideDistance(stageWidth: number, stageHeight: number): {
  x: number;
  y: number;
} {
  const scaleFactor = stageWidth / 1080;
  return {
    x: Math.max(stageWidth * 0.25, 220 * scaleFactor),
    y: Math.max(stageHeight * 0.25, 220 * scaleFactor),
  };
}

export function computePipAnimationFrame(
  pip: PipClip,
  elapsedSec: number,
  stageWidth: number,
  stageHeight: number,
): PipAnimationFrame {
  const dur = Math.max(0.2, pip.durationSec);
  const t = Math.max(0, Math.min(dur, elapsedSec));
  const entrance = pip.entranceAnimation ?? 'none';
  const exit = pip.exitAnimation ?? 'none';
  const animDur = Math.max(
    0.15,
    Math.min(dur, pip.animationDurationSec ?? DEFAULT_PIP_ANIMATION_DURATION_SEC),
  );
  const exitDur = Math.max(
    0.15,
    Math.min(dur, pip.exitAnimationDurationSec ?? DEFAULT_PIP_ANIMATION_DURATION_SEC),
  );
  const slideDist = getPipSlideDistance(stageWidth, stageHeight);

  let offsetXPx = 0;
  let offsetYPx = 0;
  let scale = 1;
  let rotationDeg = 0;
  let opacityMultiplier = 1;

  if (entrance !== 'none' && t < animDur) {
    const p = Math.max(0, Math.min(1, t / animDur));
    const eased = easeOutCubic(p);

    switch (entrance) {
      case 'zoom-in':
        scale *= 0.35 + 0.65 * eased;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      case 'zoom-out':
        scale *= 1.55 - 0.55 * eased;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      case 'pop':
        scale *= Math.max(0.05, easeOutBack(p));
        opacityMultiplier *= Math.min(1, p * 3.5);
        break;
      case 'slide-up':
        offsetYPx += (1 - eased) * slideDist.y;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      case 'slide-down':
        offsetYPx -= (1 - eased) * slideDist.y;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      case 'slide-right':
        offsetXPx -= (1 - eased) * slideDist.x;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      case 'slide-left':
        offsetXPx += (1 - eased) * slideDist.x;
        opacityMultiplier *= Math.min(1, p * 2.5);
        break;
      default:
        break;
    }
  }

  const remaining = dur - t;
  if (exit !== 'none' && remaining < exitDur) {
    const q = Math.max(0, Math.min(1, 1 - remaining / exitDur));
    const eased = easeInCubic(q);

    switch (exit) {
      case 'zoom-in':
        scale *= 1 + 0.55 * eased;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      case 'zoom-out':
        scale *= 1 - 0.65 * eased;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      case 'pop':
        scale *= Math.max(0.05, 1 - easeInBack(q));
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 3.5));
        break;
      case 'slide-up':
        offsetYPx -= eased * slideDist.y;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      case 'slide-down':
        offsetYPx += eased * slideDist.y;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      case 'slide-right':
        offsetXPx += eased * slideDist.x;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      case 'slide-left':
        offsetXPx -= eased * slideDist.x;
        opacityMultiplier *= Math.max(0, Math.min(1, (1 - q) * 2.5));
        break;
      default:
        break;
    }
  }

  if (pip.waveEnabled) {
    const scaleFactor = stageWidth / 1080;
    const waveDist = Math.max(0, pip.waveDistancePx ?? DEFAULT_PIP_WAVE_DISTANCE_PX) * scaleFactor;
    const wavePeriod = Math.max(0.2, pip.wavePeriodSec ?? DEFAULT_PIP_WAVE_PERIOD_SEC);
    offsetYPx += Math.sin((2 * Math.PI * t) / wavePeriod) * waveDist;
  }

  if (pip.wobbleEnabled) {
    const angle = Math.max(0, pip.wobbleAngleDeg ?? DEFAULT_PIP_WOBBLE_ANGLE_DEG);
    const wobblePeriod = Math.max(0.2, pip.wobblePeriodSec ?? DEFAULT_PIP_WOBBLE_PERIOD_SEC);
    rotationDeg += Math.sin((2 * Math.PI * t) / wobblePeriod) * angle;
  }

  return {
    offsetXPx,
    offsetYPx,
    scale,
    rotationDeg,
    opacityMultiplier,
  };
}
