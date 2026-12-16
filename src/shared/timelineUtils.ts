import { SUBTITLE_PRESETS } from './presets';
import type {
  AiDisclosureAnimation,
  AiDisclosureConfig,
  AiDisclosureExtraSpan,
  AudioClip,
  ContentPlan,
  MediaSourceKind,
  SubtitleSegment,
  SubtitleWord,
  TextBorderStyle,
  TextOverlay,
  ThumbnailScaleProgression,
  TimelineState,
  TransitionItem,
  TransitionType,
  VideoClip,
  VideoFormat,
} from './types';

export interface ResolvedTextOverlayStyle {
  bgEnabled: boolean;
  bgColor: string;
  bgPaddingX: number;
  bgPaddingY: number;
  bgRadius: number;
  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;
  borderEnabled: boolean;
  borderColor: string;
  borderWidth: number;
  borderStyle: TextBorderStyle;
}

const VALID_BORDER_STYLES: TextBorderStyle[] = ['solid', 'dashed', 'dotted', 'double'];

export function resolveTextOverlayStyle(item: TextOverlay): ResolvedTextOverlayStyle {
  const hasVisibleBg = Boolean(item.bgColor && item.bgColor !== 'transparent');
  const bgEnabled = item.bgEnabled !== undefined ? item.bgEnabled : hasVisibleBg;
  const bgColor = hasVisibleBg ? item.bgColor : 'rgba(0,0,0,0.65)';
  const hasVisibleStroke = item.strokeWidth > 0 && item.strokeColor !== 'transparent';
  const strokeEnabled = item.strokeEnabled !== undefined ? item.strokeEnabled : hasVisibleStroke;
  const strokeColor =
    item.strokeColor && item.strokeColor !== 'transparent' ? item.strokeColor : '#000000';
  const strokeWidth = Number.isFinite(item.strokeWidth)
    ? Math.max(0, Math.min(32, item.strokeWidth))
    : 4;
  const bgPaddingX = Number.isFinite(item.bgPaddingX)
    ? Math.max(0, Math.min(160, item.bgPaddingX!))
    : 24;
  const bgPaddingY = Number.isFinite(item.bgPaddingY)
    ? Math.max(0, Math.min(120, item.bgPaddingY!))
    : 14;
  const bgRadius = Number.isFinite(item.bgRadius)
    ? Math.max(0, Math.min(100, item.bgRadius!))
    : 14;
  const borderEnabled = Boolean(item.borderEnabled);
  const borderColor =
    item.borderColor && item.borderColor !== 'transparent' ? item.borderColor : '#FFFFFF';
  const borderWidth = Number.isFinite(item.borderWidth)
    ? Math.max(1, Math.min(24, item.borderWidth!))
    : 3;
  const borderStyle: TextBorderStyle =
    item.borderStyle && VALID_BORDER_STYLES.includes(item.borderStyle)
      ? item.borderStyle
      : 'solid';

  return {
    bgEnabled,
    bgColor,
    bgPaddingX,
    bgPaddingY,
    bgRadius,
    strokeEnabled,
    strokeColor,
    strokeWidth,
    borderEnabled,
    borderColor,
    borderWidth,
    borderStyle,
  };
}

export const DEFAULT_AI_DISCLOSURE: AiDisclosureConfig = {
  enabled: false,
  text: 'AI 활용 제작',
  startSec: 0,
  durationSec: 3,
  xPercent: 50,
  yPercent: 8,
  fontSize: 35,
  color: '#FFFFFF',
  bgColor: 'rgba(0,0,0,0.55)',
  bold: true,
  animation: 'fade',
  animationDurationSec: 0.45,
};

const VALID_AI_ANIMATIONS: AiDisclosureAnimation[] = [
  'none',
  'fade',
  'slide-vertical',
  'zoom',
  'slide-horizontal',
];

export function resolveAiDisclosure(timeline?: Pick<TimelineState, 'aiDisclosure'> | null): AiDisclosureConfig {
  const raw = timeline?.aiDisclosure;
  if (!raw) return { ...DEFAULT_AI_DISCLOSURE };
  const anim: AiDisclosureAnimation =
    raw.animation && VALID_AI_ANIMATIONS.includes(raw.animation)
      ? raw.animation
      : DEFAULT_AI_DISCLOSURE.animation!;
  const animDur = Number.isFinite(raw.animationDurationSec)
    ? Math.max(0.15, Math.min(1.5, raw.animationDurationSec!))
    : DEFAULT_AI_DISCLOSURE.animationDurationSec!;
  return {
    enabled: Boolean(raw.enabled),
    text: typeof raw.text === 'string' ? raw.text : DEFAULT_AI_DISCLOSURE.text,
    startSec: Number.isFinite(raw.startSec) ? Math.max(0, raw.startSec) : DEFAULT_AI_DISCLOSURE.startSec,
    durationSec: Number.isFinite(raw.durationSec)
      ? Math.max(0.5, raw.durationSec)
      : DEFAULT_AI_DISCLOSURE.durationSec,
    xPercent: Number.isFinite(raw.xPercent)
      ? Math.max(0, Math.min(100, raw.xPercent))
      : DEFAULT_AI_DISCLOSURE.xPercent,
    yPercent: Number.isFinite(raw.yPercent)
      ? Math.max(0, Math.min(100, raw.yPercent))
      : DEFAULT_AI_DISCLOSURE.yPercent,
    fontSize: Number.isFinite(raw.fontSize)
      ? Math.max(12, Math.min(160, raw.fontSize))
      : DEFAULT_AI_DISCLOSURE.fontSize,
    fontFamily:
      typeof raw.fontFamily === 'string' && raw.fontFamily.trim() ? raw.fontFamily : undefined,
    color: raw.color || DEFAULT_AI_DISCLOSURE.color,
    bgColor: raw.bgColor || DEFAULT_AI_DISCLOSURE.bgColor,
    bold: raw.bold !== undefined ? raw.bold : DEFAULT_AI_DISCLOSURE.bold,
    animation: anim,
    animationDurationSec: animDur,
    extraSpans: Array.isArray(raw.extraSpans)
      ? (() => {
          const valid = raw.extraSpans
            .filter(
              (s): s is AiDisclosureExtraSpan =>
                Boolean(s) &&
                typeof s.id === 'string' &&
                s.id.trim().length > 0 &&
                Number.isFinite(s.startSec) &&
                Number.isFinite(s.durationSec),
            )
            .map((s) => ({
              id: s.id,
              startSec: Math.max(0, s.startSec),
              durationSec: Math.max(0.5, s.durationSec),
            }));
          return valid.length > 0 ? valid : undefined;
        })()
      : undefined,
  };
}

export function getAiDisclosureSpans(ai: AiDisclosureConfig): AiDisclosureExtraSpan[] {
  return [{ id: 'primary', startSec: ai.startSec, durationSec: ai.durationSec }, ...(ai.extraSpans ?? [])];
}

export function findActiveAiDisclosureSpan(
  ai: AiDisclosureConfig,
  timeSec: number,
): AiDisclosureExtraSpan | null {
  if (!ai.enabled) return null;
  for (const span of getAiDisclosureSpans(ai)) {
    if (timeSec >= span.startSec && timeSec < span.startSec + span.durationSec) {
      return span;
    }
  }
  return null;
}

export interface AiDisclosureAnimTransform {
  visible: boolean;
  opacity: number;
  offsetX: number;
  offsetY: number;
  scale: number;
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function easeInCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped * clamped * clamped;
}

export function computeAiDisclosureAnimTransform(
  cfg: AiDisclosureConfig,
  timeSec: number,
  width: number,
  height: number,
): AiDisclosureAnimTransform {
  if (!cfg.enabled || !cfg.text.trim()) {
    return { visible: false, opacity: 0, offsetX: 0, offsetY: 0, scale: 1 };
  }
  const elapsed = timeSec - cfg.startSec;
  const remaining = cfg.startSec + cfg.durationSec - timeSec;
  if (elapsed < 0 || remaining <= 0) {
    return { visible: false, opacity: 0, offsetX: 0, offsetY: 0, scale: 1 };
  }

  const anim = cfg.animation ?? 'fade';
  if (anim === 'none') {
    return { visible: true, opacity: 1, offsetX: 0, offsetY: 0, scale: 1 };
  }

  const requestedDur = Math.max(0.15, Math.min(1.5, cfg.animationDurationSec ?? 0.45));
  const effDur = Math.min(requestedDur, cfg.durationSec * 0.45);
  const inProgress = elapsed < effDur ? Math.max(0, Math.min(1, elapsed / effDur)) : 1;
  const outProgress = remaining < effDur ? Math.max(0, Math.min(1, (effDur - remaining) / effDur)) : 0;

  // Fade In / Out intentionally uses linear opacity without velocity easing.
  if (anim === 'fade') {
    const opacity = inProgress < 1 ? inProgress : outProgress > 0 ? 1 - outProgress : 1;
    return { visible: true, opacity, offsetX: 0, offsetY: 0, scale: 1 };
  }

  const scaleFactor = Math.min(width, height) / 1080;

  if (anim === 'zoom') {
    const minScale = 0.08;
    let scale = 1;
    let opacity = 1;
    if (inProgress < 1) {
      const eased = easeOutCubic(inProgress);
      scale = minScale + (1 - minScale) * eased;
      opacity = inProgress < 0.15 ? inProgress / 0.15 : 1;
    } else if (outProgress > 0) {
      const eased = easeInCubic(outProgress);
      scale = 1 - (1 - minScale) * eased;
      opacity = outProgress > 0.85 ? (1 - outProgress) / 0.15 : 1;
    }
    return { visible: true, opacity, offsetX: 0, offsetY: 0, scale };
  }

  if (anim === 'slide-vertical') {
    const isBottom = cfg.yPercent > 50;
    const clearDist = isBottom
      ? ((100 - cfg.yPercent) / 100) * height + 110 * scaleFactor
      : (cfg.yPercent / 100) * height + 110 * scaleFactor;
    const travel = Math.min(height * 0.36, Math.max(height * 0.14, clearDist));
    const needsSoftFade = clearDist > height * 0.36;
    // Top: negative offset (from above down -> back up). Bottom: positive offset (from below up -> back down).
    const sign = isBottom ? 1 : -1;
    let offsetY = 0;
    let opacity = 1;
    if (inProgress < 1) {
      offsetY = sign * travel * (1 - easeOutCubic(inProgress));
      if (needsSoftFade && inProgress < 0.25) opacity = inProgress / 0.25;
    } else if (outProgress > 0) {
      offsetY = sign * travel * easeInCubic(outProgress);
      if (needsSoftFade && outProgress > 0.75) opacity = (1 - outProgress) / 0.25;
    }
    return { visible: true, opacity, offsetX: 0, offsetY, scale: 1 };
  }

  // 'slide-horizontal': enters from right (+X -> 0) and exits toward left (0 -> -X)
  const travelRight = Math.max(width * 0.28, ((100 - cfg.xPercent) / 100) * width + 260 * scaleFactor);
  const travelLeft = Math.max(width * 0.28, (cfg.xPercent / 100) * width + 260 * scaleFactor);
  let offsetX = 0;
  if (inProgress < 1) {
    offsetX = travelRight * (1 - easeOutCubic(inProgress));
  } else if (outProgress > 0) {
    offsetX = -travelLeft * easeInCubic(outProgress);
  }
  return { visible: true, opacity: 1, offsetX, offsetY: 0, scale: 1 };
}

export function parseRgbaColor(color: string, fallbackHex = '#000000', fallbackAlpha = 0.55): {
  hex: string;
  alpha: number;
} {
  const trimmed = (color || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return { hex: trimmed.toUpperCase(), alpha: 1 };
  }
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/i,
  );
  if (rgbaMatch) {
    const toHex = (n: string) =>
      Math.max(0, Math.min(255, Number(n) || 0))
        .toString(16)
        .padStart(2, '0');
    const hex = `#${toHex(rgbaMatch[1])}${toHex(rgbaMatch[2])}${toHex(rgbaMatch[3])}`.toUpperCase();
    const alphaRaw = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : fallbackAlpha;
    return { hex, alpha };
  }
  return { hex: fallbackHex, alpha: fallbackAlpha };
}

export function formatRgbaColor(hex: string, alpha: number): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#000000';
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const clampedAlpha = Number(Math.max(0, Math.min(1, alpha)).toFixed(2));
  return `rgba(${r},${g},${b},${clampedAlpha})`;
}

export interface ClipWindow {
  clip: VideoClip;
  index: number;
  timelineStartSec: number;
  timelineEndSec: number;
  effectiveDurationSec: number;
  transitionInSec: number;
  transitionOutSec: number;
}

export function getClipEffectiveDuration(clip: VideoClip): number {
  const raw = Math.max(0.1, clip.trimEndSec - clip.trimStartSec);
  const speed = Math.min(2.0, Math.max(0.5, clip.speed || 1));
  return raw / speed;
}

export function getEffectiveTransitionDuration(
  prevDur: number,
  nextDur: number,
  transition?: TransitionItem,
): number {
  if (!transition || transition.type === 'none' || transition.durationSec <= 0) {
    return 0;
  }
  const maxAllowed = Math.max(0, Math.min(prevDur, nextDur) * 0.45);
  return Math.min(transition.durationSec, maxAllowed);
}

export function computeClipWindows(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
): ClipWindow[] {
  const windows: ClipWindow[] = [];
  let cursor = 0;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const dur = getClipEffectiveDuration(clip);
    const prevClip = i > 0 ? clips[i - 1] : null;
    const prevDur = prevClip ? getClipEffectiveDuration(prevClip) : 0;
    const rawOverlap = prevClip
      ? getEffectiveTransitionDuration(prevDur, dur, transitions[prevClip.id])
      : 0;
    const defaultStart = Math.max(0, cursor - rawOverlap);
    const hasExplicitStart = typeof clip.startSec === 'number' && Number.isFinite(clip.startSec);
    const hasGapFromPrev = i > 0 && hasExplicitStart && clip.startSec! > cursor + 0.02;
    const start =
      i === 0
        ? hasExplicitStart
          ? Math.max(0, clip.startSec!)
          : 0
        : hasGapFromPrev
          ? Math.max(defaultStart, clip.startSec!)
          : defaultStart;
    const overlapIn = i > 0 && !hasGapFromPrev ? Math.max(0, cursor - start) : 0;
    const end = start + dur;

    if (windows.length > 0) {
      windows[windows.length - 1].transitionOutSec = overlapIn;
    }

    windows.push({
      clip,
      index: i,
      timelineStartSec: start,
      timelineEndSec: end,
      effectiveDurationSec: dur,
      transitionInSec: overlapIn,
      transitionOutSec: 0,
    });

    cursor = end;
  }

  return windows;
}

export function computeTotalVideoDuration(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
): number {
  const windows = computeClipWindows(clips, transitions);
  if (windows.length === 0) return 0;
  return windows[windows.length - 1].timelineEndSec;
}

export function getAudioClipTimelineDuration(
  clip: AudioClip,
  fallbackLoopDurationSec?: number,
): number {
  const isLoopable = clip.track === 'bgm' || clip.track === 'sfx';
  if (
    isLoopable &&
    clip.loop &&
    typeof clip.durationSec === 'number' &&
    Number.isFinite(clip.durationSec) &&
    clip.durationSec > 0
  ) {
    return Math.max(0.3, clip.durationSec);
  }
  if (
    isLoopable &&
    clip.loop &&
    typeof fallbackLoopDurationSec === 'number' &&
    Number.isFinite(fallbackLoopDurationSec)
  ) {
    return Math.max(0.3, fallbackLoopDurationSec);
  }
  const speed = Math.min(2.0, Math.max(0.5, clip.speed || 1));
  return Math.max(0.1, (clip.trimEndSec - clip.trimStartSec) / speed);
}

export function computeTotalTimelineDuration(timeline: TimelineState): number {
  const videoEnd = computeTotalVideoDuration(timeline.videoClips, timeline.transitions);
  const audioEnd = timeline.audioClips.reduce((max, a) => {
    const dur = getAudioClipTimelineDuration(a);
    return Math.max(max, a.startSec + dur);
  }, 0);
  const subEnd = timeline.subtitles.reduce((max, s) => Math.max(max, s.endSec), 0);
  const textEnd = timeline.textOverlays.reduce((max, t) => Math.max(max, t.endSec), 0);
  const pipEnd = (timeline.pipClips ?? []).reduce(
    (max, p) => Math.max(max, p.startSec + Math.max(0.2, p.durationSec)),
    0,
  );
  const ai = resolveAiDisclosure(timeline);
  const aiEnd = ai.enabled
    ? getAiDisclosureSpans(ai).reduce((max, s) => Math.max(max, s.startSec + s.durationSec), 0)
    : 0;
  return Math.max(videoEnd, audioEnd, subEnd, textEnd, pipEnd, aiEnd);
}

export function computeExportDurationSec(timeline: TimelineState): number {
  const videoEnd = computeTotalVideoDuration(timeline.videoClips, timeline.transitions);
  const nonLoopBgmAudioEnd = timeline.audioClips.reduce((max, a) => {
    const hasExplicitDur =
      typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0;
    if ((a.track === 'bgm' || a.track === 'sfx') && a.loop && !hasExplicitDur) return max;
    const dur = getAudioClipTimelineDuration(a);
    return Math.max(max, a.startSec + dur);
  }, 0);
  const subEnd = timeline.subtitles.reduce((max, s) => Math.max(max, s.endSec), 0);
  const textEnd = timeline.textOverlays.reduce((max, t) => Math.max(max, t.endSec), 0);
  const pipEnd = (timeline.pipClips ?? []).reduce(
    (max, p) => Math.max(max, p.startSec + Math.max(0.2, p.durationSec)),
    0,
  );
  const ai = resolveAiDisclosure(timeline);
  const aiEnd = ai.enabled
    ? getAiDisclosureSpans(ai).reduce((max, s) => Math.max(max, s.startSec + s.durationSec), 0)
    : 0;
  const contentEnd = Math.max(videoEnd, nonLoopBgmAudioEnd, subEnd, textEnd, pipEnd, aiEnd);
  if (contentEnd > 0) return contentEnd;
  return timeline.audioClips.reduce((max, a) => {
    const dur = getAudioClipTimelineDuration(a);
    return Math.max(max, a.startSec + dur);
  }, 0);
}

export function splitVideoClip(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
  timelineTimeSec: number,
  newIdGenerator: () => string,
): { clips: VideoClip[]; transitions: Record<string, TransitionItem>; didSplit: boolean } {
  const windows = computeClipWindows(clips, transitions);
  const win = windows.find((w) => w.clip.id === clipId);
  if (!win) return { clips, transitions, didSplit: false };

  const localTimelineOffset = timelineTimeSec - win.timelineStartSec;
  if (localTimelineOffset <= 0.15 || localTimelineOffset >= win.effectiveDurationSec - 0.15) {
    return { clips, transitions, didSplit: false };
  }

  const speed = Math.min(2.0, Math.max(0.5, win.clip.speed || 1));
  const sourceSplitPoint = win.clip.trimStartSec + localTimelineOffset * speed;

  const firstHalf: VideoClip = {
    ...win.clip,
    trimEndSec: Number(sourceSplitPoint.toFixed(3)),
  };

  const secondHalfId = newIdGenerator();
  const secondHalf: VideoClip = {
    ...win.clip,
    id: secondHalfId,
    name: `${win.clip.name} (2)`,
    startSec: undefined,
    trimStartSec: Number(sourceSplitPoint.toFixed(3)),
  };

  const nextClips = [...clips];
  nextClips.splice(win.index, 1, firstHalf, secondHalf);

  const nextTransitions = { ...transitions };
  if (nextTransitions[clipId]) {
    nextTransitions[secondHalfId] = {
      ...nextTransitions[clipId],
      afterClipId: secondHalfId,
    };
    delete nextTransitions[clipId];
  }

  return { clips: nextClips, transitions: nextTransitions, didSplit: true };
}

export function rippleDeleteVideoClip(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
): { clips: VideoClip[]; transitions: Record<string, TransitionItem> } {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return { clips, transitions };

  const nextClips = clips.filter((c) => c.id !== clipId);
  const nextTransitions = { ...transitions };
  delete nextTransitions[clipId];
  if (idx > 0 && idx === clips.length - 1) {
    // Deleted last clip, clear transition after new last clip
    delete nextTransitions[clips[idx - 1].id];
  }
  return { clips: nextClips, transitions: nextTransitions };
}

export function rippleDeleteVideoClips(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipIdsToDelete: Iterable<string>,
): { clips: VideoClip[]; transitions: Record<string, TransitionItem> } {
  const deleteSet = new Set(clipIdsToDelete);
  if (deleteSet.size === 0) return { clips, transitions };

  const nextClips = clips.filter((c) => !deleteSet.has(c.id));
  const nextTransitions: Record<string, TransitionItem> = {};
  const lastRemainingId = nextClips.length > 0 ? nextClips[nextClips.length - 1].id : null;
  for (const [afterId, tr] of Object.entries(transitions)) {
    if (deleteSet.has(afterId)) continue;
    if (afterId === lastRemainingId) continue;
    if (nextClips.some((c) => c.id === afterId)) {
      nextTransitions[afterId] = tr;
    }
  }
  return { clips: nextClips, transitions: nextTransitions };
}

export interface VideoTimelineGap {
  id: string;
  clipId: string;
  clipIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export function computeVideoTimelineGaps(windows: ClipWindow[]): VideoTimelineGap[] {
  const gaps: VideoTimelineGap[] = [];
  for (let i = 0; i < windows.length; i++) {
    const win = windows[i];
    const prevEnd = i === 0 ? 0 : windows[i - 1].timelineEndSec;
    const durationSec = Number((win.timelineStartSec - prevEnd).toFixed(3));
    if (durationSec > 0.02) {
      gaps.push({
        id: `gap:${win.clip.id}`,
        clipId: win.clip.id,
        clipIndex: i,
        startSec: prevEnd,
        endSec: win.timelineStartSec,
        durationSec,
      });
    }
  }
  return gaps;
}

export function deleteVideoTimelineGap(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  targetClipId: string,
): { clips: VideoClip[]; transitions: Record<string, TransitionItem>; deletedGapSec: number } {
  const windows = computeClipWindows(clips, transitions);
  const idx = windows.findIndex((w) => w.clip.id === targetClipId);
  if (idx === -1) return { clips, transitions, deletedGapSec: 0 };

  const prevWin = idx > 0 ? windows[idx - 1] : null;
  const prevEnd = prevWin ? prevWin.timelineEndSec : 0;
  const gapDur = windows[idx].timelineStartSec - prevEnd;
  if (gapDur <= 0.02) return { clips, transitions, deletedGapSec: 0 };

  const rawOverlap = prevWin
    ? getEffectiveTransitionDuration(
        prevWin.effectiveDurationSec,
        windows[idx].effectiveDurationSec,
        transitions[prevWin.clip.id],
      )
    : 0;
  const defaultStart = Math.max(0, prevEnd - rawOverlap);
  const shiftSec = Math.max(0, windows[idx].timelineStartSec - defaultStart);

  const nextClips = clips.map((c, i) => {
    if (i < idx) return c;
    if (i === idx) {
      return { ...c, startSec: undefined };
    }
    if (typeof c.startSec === 'number' && Number.isFinite(c.startSec)) {
      return {
        ...c,
        startSec: Math.max(0, Number((c.startSec - shiftSec).toFixed(2))),
      };
    }
    return c;
  });

  return {
    clips: nextClips,
    transitions,
    deletedGapSec: Number(shiftSec.toFixed(2)),
  };
}

export type TimelineGapTrack = 'video' | 'tts' | 'bgm' | 'sfx' | 'subtitle' | 'text';

export interface TimelineTrackGap {
  id: string;
  track: TimelineGapTrack;
  anchorId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export function computeSpanTrackGaps(
  track: Exclude<TimelineGapTrack, 'video'>,
  spans: Array<{ id: string; startSec: number; endSec: number }>,
  includeLeadingGap = false,
): TimelineTrackGap[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.startSec - b.startSec);
  const gaps: TimelineTrackGap[] = [];
  let maxEnd = 0;

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    if (i === 0) {
      if (includeLeadingGap && item.startSec > 0.02) {
        const dur = Number(item.startSec.toFixed(3));
        gaps.push({
          id: `gap:${track}:${item.id}`,
          track,
          anchorId: item.id,
          startSec: 0,
          endSec: item.startSec,
          durationSec: dur,
        });
      }
      maxEnd = Math.max(0, item.endSec);
      continue;
    }

    const dur = Number((item.startSec - maxEnd).toFixed(3));
    if (dur > 0.02) {
      gaps.push({
        id: `gap:${track}:${item.id}`,
        track,
        anchorId: item.id,
        startSec: maxEnd,
        endSec: item.startSec,
        durationSec: dur,
      });
    }
    maxEnd = Math.max(maxEnd, item.endSec);
  }

  return gaps;
}

export function deleteTimelineTrackGap(
  timeline: TimelineState,
  track: TimelineGapTrack,
  anchorId: string,
): { timeline: TimelineState; deletedGapSec: number } {
  if (track === 'video') {
    const res = deleteVideoTimelineGap(timeline.videoClips, timeline.transitions, anchorId);
    if (res.deletedGapSec <= 0) return { timeline, deletedGapSec: 0 };
    return {
      timeline: {
        ...timeline,
        videoClips: res.clips,
        transitions: res.transitions,
      },
      deletedGapSec: res.deletedGapSec,
    };
  }

  if (track === 'tts' || track === 'bgm' || track === 'sfx') {
    const fallbackEnd = Math.max(10, computeTotalTimelineDuration(timeline));
    const trackClips = timeline.audioClips.filter((ac) => ac.track === track);
    const spans = trackClips.map((ac) => ({
      id: ac.id,
      startSec: ac.startSec,
      endSec: ac.startSec + getAudioClipTimelineDuration(ac, Math.max(10, fallbackEnd - ac.startSec)),
    }));
    const gap = computeSpanTrackGaps(track, spans).find((g) => g.anchorId === anchorId);
    if (!gap) return { timeline, deletedGapSec: 0 };

    const audioClips = timeline.audioClips.map((ac) => {
      const matchesTrack = ac.track === track;
      if (!matchesTrack || ac.startSec < gap.endSec - 0.02) return ac;
      return {
        ...ac,
        startSec: Math.max(0, Number((ac.startSec - gap.durationSec).toFixed(2))),
      };
    });
    return {
      timeline: { ...timeline, audioClips },
      deletedGapSec: Number(gap.durationSec.toFixed(2)),
    };
  }

  if (track === 'subtitle') {
    const spans = timeline.subtitles.map((s) => ({
      id: s.id,
      startSec: s.startSec,
      endSec: s.endSec,
    }));
    const gap = computeSpanTrackGaps('subtitle', spans).find((g) => g.anchorId === anchorId);
    if (!gap) return { timeline, deletedGapSec: 0 };

    const subtitles = timeline.subtitles.map((sub) => {
      if (sub.startSec < gap.endSec - 0.02) return sub;
      const nextStart = Math.max(0, Number((sub.startSec - gap.durationSec).toFixed(2)));
      const nextEnd = Math.max(nextStart + 0.2, Number((sub.endSec - gap.durationSec).toFixed(2)));
      return {
        ...sub,
        startSec: nextStart,
        endSec: nextEnd,
        words: sub.words.map((w) => ({
          ...w,
          startSec: Math.max(0, Number((w.startSec - gap.durationSec).toFixed(3))),
          endSec: Math.max(0.08, Number((w.endSec - gap.durationSec).toFixed(3))),
        })),
      };
    });
    return {
      timeline: { ...timeline, subtitles },
      deletedGapSec: Number(gap.durationSec.toFixed(2)),
    };
  }

  // track === 'text'
  const spans = timeline.textOverlays.map((t) => ({
    id: t.id,
    startSec: t.startSec,
    endSec: t.endSec,
  }));
  const gap = computeSpanTrackGaps('text', spans).find((g) => g.anchorId === anchorId);
  if (!gap) return { timeline, deletedGapSec: 0 };

  const textOverlays = timeline.textOverlays.map((txt) => {
    if (txt.startSec < gap.endSec - 0.02) return txt;
    const nextStart = Math.max(0, Number((txt.startSec - gap.durationSec).toFixed(2)));
    const nextEnd = Math.max(nextStart + 0.2, Number((txt.endSec - gap.durationSec).toFixed(2)));
    return {
      ...txt,
      startSec: nextStart,
      endSec: nextEnd,
    };
  });
  return {
    timeline: { ...timeline, textOverlays },
    deletedGapSec: Number(gap.durationSec.toFixed(2)),
  };
}

export function reorderVideoClip(
  clips: VideoClip[],
  fromIndex: number,
  toIndex: number,
): VideoClip[] {
  if (
    fromIndex < 0 ||
    fromIndex >= clips.length ||
    toIndex < 0 ||
    toIndex >= clips.length ||
    fromIndex === toIndex
  ) {
    return clips;
  }
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

const KO_DISCOURSE_STARTERS = new Set([
  '그리고',
  '하지만',
  '그러나',
  '그런데',
  '그래서',
  '왜냐하면',
  '특히',
  '먼저',
  '다음으로',
  '마지막으로',
  '또한',
  '게다가',
  '결국',
  '사실',
  '실제로',
  '예를',
  '즉',
  '또는',
  '혹은',
  '만약',
  '만일',
  '일단',
  '이제',
  '그럼',
  '그러면',
  '그렇다면',
  '근데',
  '아니면',
  '대신',
]);

const EN_DISCOURSE_STARTERS = new Set([
  'and',
  'but',
  'so',
  'because',
  'however',
  'then',
  'when',
  'if',
  'or',
  'while',
  'although',
]);

const KO_TRAILING_DETERMINERS = new Set([
  '이',
  '그',
  '저',
  '이런',
  '그런',
  '저런',
  '어느',
  '어떤',
  '모든',
  '각',
  '매',
  '한',
  '두',
  '세',
  '네',
  '다섯',
  '몇',
  '여러',
  '다른',
  '새로운',
  '큰',
  '작은',
  '좋은',
  '나쁜',
  '많은',
  '적은',
  '첫',
  '첫째',
  '우리',
  '저희',
  '내',
  '제',
  '자기',
]);

const KO_TRAILING_ADVERBS = new Set([
  '매우',
  '정말',
  '진짜',
  '아주',
  '너무',
  '가장',
  '제일',
  '더',
  '덜',
  '잘',
  '못',
  '안',
  '다',
  '모두',
  '함께',
  '같이',
  '이미',
  '벌써',
  '아직',
  '계속',
  '다시',
  '바로',
  '곧',
  '꼭',
  '딱',
  '참',
  '꽤',
  '훨씬',
  '조금',
  '약간',
  '거의',
  '완전히',
  '절대',
  '전혀',
  '아마',
  '혹시',
  '과연',
  '결코',
  '갑자기',
  '천천히',
  '빨리',
  '직접',
  '스스로',
  '서로',
  '막',
  '좀',
  '되게',
  '엄청',
  '완전',
  '그냥',
  '일단',
  '먼저',
  '원래',
]);

const EN_TRAILING_FUNCTION_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'with',
  'by',
  'from',
  'and',
  'but',
  'or',
  'so',
  'if',
  'that',
  'this',
  'these',
  'those',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
  'is',
  'are',
  'was',
  'were',
  'be',
  'very',
  'really',
  'just',
  'too',
]);

const KO_ORPHAN_BOUND_OR_AUX = new Set([
  '것',
  '것이',
  '것은',
  '것을',
  '것으로',
  '거',
  '거야',
  '거예요',
  '게',
  '수',
  '수가',
  '수는',
  '수를',
  '때',
  '때문',
  '때문에',
  '줄',
  '뿐',
  '만큼',
  '대로',
  '채',
  '척',
  '듯',
  '듯이',
  '동안',
  '사이',
  '중',
  '중에',
  '중인',
  '분',
  '명',
  '개',
  '번',
  '가지',
  '정도',
  '이상',
  '이하',
  '미만',
  '초과',
  '있어요',
  '있습니다',
  '있다',
  '있는데',
  '없어요',
  '없습니다',
  '없다',
  '해요',
  '합니다',
  '한다',
  '돼요',
  '됩니다',
  '된다',
  '같아요',
  '같습니다',
  '같다',
  '보여요',
  '보세요',
  '주세요',
  '주시면',
  '볼까요',
  '할까요',
  '싶어요',
  '싶습니다',
  '마세요',
  '않아요',
  '않습니다',
  '못해요',
  '버렸어요',
  '났어요',
]);

const KO_FINAL_ENDING_RE =
  /(?:요|다|죠|네|까|니다|세요|어요|아요|해요|예요|이에요|군요|네요|래요|대요|거예요|거든요|잖아요)$/;
const KO_CONNECTIVE_ENDING_RE =
  /(?:는데|은데|ㄴ데|지만|니까|으니까|면서|으면서|어서|아서|해서|라면|이라면|으면|다면|고서|다가|도록|듯이|때문에|때문인데|고요|하고|이고)$/;

function stripTrailingPunctAndQuotes(word: string): string {
  return word.replace(/[.,!?;:·—–…"'"”’)\]]+$/g, '').replace(/^["'“‘(\[]+/g, '');
}

/**
 * Scores a candidate line/segment break between `prevWord` and `nextWord`.
 * Negative values encourage breaking here (clause boundary, pause);
 * positive values discourage breaking here (trailing modifier, orphaned bound noun).
 */
function scoreBreakBoundary(prevWord: string, nextWord: string, gapSec: number): number {
  let score = 0;

  // Strong break bonuses
  if (/[,;:·—–]["'”’)\]]*$/.test(prevWord)) {
    score -= 28;
  }
  if (gapSec >= 0.25) {
    score -= 22 * Math.min(2, gapSec / 0.25);
  } else if (gapSec >= 0.14) {
    score -= 10;
  }

  const prevBare = stripTrailingPunctAndQuotes(prevWord);
  const nextBare = stripTrailingPunctAndQuotes(nextWord);
  const prevLower = prevBare.toLowerCase();
  const nextLower = nextBare.toLowerCase();

  if (prevBare.length >= 2) {
    if (KO_FINAL_ENDING_RE.test(prevBare)) {
      score -= 20;
    } else if (KO_CONNECTIVE_ENDING_RE.test(prevBare)) {
      score -= 14;
    }
  }

  if (KO_DISCOURSE_STARTERS.has(nextBare) || EN_DISCOURSE_STARTERS.has(nextLower)) {
    score -= 22;
  }

  // Awkward break penalties
  if (KO_DISCOURSE_STARTERS.has(prevBare)) {
    score += 55;
  }
  if (KO_TRAILING_DETERMINERS.has(prevBare)) {
    score += 45;
  }
  if (KO_TRAILING_ADVERBS.has(prevBare)) {
    score += 40;
  }
  if (EN_TRAILING_FUNCTION_WORDS.has(prevLower)) {
    score += 45;
  }
  if (
    prevBare.length === 1 &&
    /[가-힣]/.test(prevBare) &&
    !/[.,!?;:·—–…]$/.test(prevWord)
  ) {
    score += 22;
  }
  if (KO_ORPHAN_BOUND_OR_AUX.has(nextBare)) {
    score += 30;
  }

  return score;
}

function segmentChunkWithDp(
  chunk: SubtitleWord[],
  opts: {
    targetChars: number;
    softMaxChars: number;
    hardMaxChars: number;
    maxDurationSec: number;
  },
): SubtitleWord[][] {
  const n = chunk.length;
  if (n === 0) return [];
  if (n === 1) return [chunk];

  // Prefix character length (sum of word lengths) for O(1) joined length
  const prefixChars = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    prefixChars[i + 1] = prefixChars[i] + chunk[i].word.length;
  }

  const dp = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
  const nextIdx = new Array<number>(n + 1).fill(-1);
  dp[n] = 0;

  for (let i = n - 1; i >= 0; i--) {
    for (let j = i; j < n; j++) {
      const wordCount = j - i + 1;
      const len = prefixChars[j + 1] - prefixChars[i] + (wordCount - 1);
      const dur = chunk[j].endSec - chunk[i].startSec;

      if (wordCount > 1 && (len > opts.hardMaxChars || dur > opts.maxDurationSec)) {
        break;
      }

      let segCost = 12;
      if (len > opts.softMaxChars) {
        segCost += (len - opts.softMaxChars) * 6;
      }
      segCost += Math.pow((len - opts.targetChars) / opts.targetChars, 2) * 10;
      if (n > 1 && len < 4) {
        segCost += 18;
      }

      if (j + 1 < n) {
        const gapSec = Math.max(0, chunk[j + 1].startSec - chunk[j].endSec);
        segCost += scoreBreakBoundary(chunk[j].word, chunk[j + 1].word, gapSec);
      }

      const candidate = segCost + dp[j + 1];
      if (candidate < dp[i]) {
        dp[i] = candidate;
        nextIdx[i] = j + 1;
      }
    }

    // Fallback safety if dp[i] remained infinite
    if (!Number.isFinite(dp[i])) {
      dp[i] = 1000 + dp[i + 1];
      nextIdx[i] = i + 1;
    }
  }

  const groups: SubtitleWord[][] = [];
  let cur = 0;
  while (cur < n) {
    const end = nextIdx[cur] > cur ? nextIdx[cur] : cur + 1;
    groups.push(chunk.slice(cur, end));
    cur = end;
  }
  return groups;
}

export function buildSubtitlesFromWords(
  words: SubtitleWord[],
  format: VideoFormat,
  presetId: SubtitleSegment['presetId'],
  idGenerator: () => string,
): SubtitleSegment[] {
  if (words.length === 0) return [];

  const normalized: SubtitleWord[] = [];
  for (const rawWord of words) {
    const w = rawWord.word.trim();
    if (!w) continue;
    const startSec = Math.max(0, rawWord.startSec);
    const endSec = Math.max(startSec + 0.08, rawWord.endSec);
    normalized.push({ word: w, startSec, endSec });
  }
  if (normalized.length === 0) return [];

  const hardGapSec = 0.55;
  const opts =
    format === 'shorts'
      ? { targetChars: 11, softMaxChars: 13, hardMaxChars: 15, maxDurationSec: 2.6 }
      : { targetChars: 19, softMaxChars: 23, hardMaxChars: 26, maxDurationSec: 4.2 };

  // Phase 1: split on hard sentence punctuation or long silence gaps
  const chunks: SubtitleWord[][] = [];
  let currentChunk: SubtitleWord[] = [];
  for (const word of normalized) {
    if (currentChunk.length > 0) {
      const prev = currentChunk[currentChunk.length - 1];
      const gap = word.startSec - prev.endSec;
      const endsSentence = /[.!?…]["')”’]?$/.test(prev.word);
      if (endsSentence || gap > hardGapSec) {
        chunks.push(currentChunk);
        currentChunk = [];
      }
    }
    currentChunk.push(word);
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  // Phase 2: phrase-aware DP segmentation per chunk
  const segments: SubtitleSegment[] = [];
  for (const chunk of chunks) {
    const groups = segmentChunkWithDp(chunk, opts);
    for (const bucket of groups) {
      segments.push({
        id: idGenerator(),
        startSec: Number(bucket[0].startSec.toFixed(3)),
        endSec: Number(
          Math.max(bucket[bucket.length - 1].endSec, bucket[0].startSec + 0.2).toFixed(3),
        ),
        text: bucket.map((w) => w.word).join(' '),
        words: bucket,
        presetId,
      });
    }
  }

  return segments;
}

export interface SpeechInterval {
  startSec: number;
  endSec: number;
}

export function parseMonoPcm16FromWavBuffer(
  bytes: Uint8Array,
): { sampleRate: number; samples: Int16Array; durationSec: number } | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readTag = (offset: number) =>
    String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') return null;

  let sampleRate = 16000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = readTag(offset);
    const size = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (id === 'fmt ' && bodyStart + 16 <= bytes.byteLength) {
      numChannels = Math.max(1, view.getUint16(bodyStart + 2, true));
      sampleRate = Math.max(1, view.getUint32(bodyStart + 4, true));
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (id === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(size, bytes.byteLength - bodyStart);
      break;
    }
    offset = bodyStart + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize < 2 || bitsPerSample !== 16) return null;
  const bytesPerFrame = 2 * numChannels;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  if (frameCount <= 0) return null;

  const samples = new Int16Array(frameCount);
  if (numChannels === 1) {
    for (let i = 0; i < frameCount; i++) {
      samples[i] = view.getInt16(dataOffset + i * 2, true);
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch++) {
        sum += view.getInt16(dataOffset + i * bytesPerFrame + ch * 2, true);
      }
      samples[i] = Math.round(sum / numChannels);
    }
  }

  return {
    sampleRate,
    samples,
    durationSec: frameCount / sampleRate,
  };
}

export function detectSpeechIntervalsFromPcm(
  samples: Int16Array,
  sampleRate: number,
): SpeechInterval[] {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const durationSec = samples.length / sampleRate;
  const frameSec = 0.02;
  const frameSize = Math.max(1, Math.round(sampleRate * frameSec));
  const frameCount = Math.ceil(samples.length / frameSize);
  if (frameCount === 0) return [];

  const rmsValues = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const norm = samples[i] / 32768;
      sumSq += norm * norm;
    }
    rmsValues[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  const sorted = Array.from(rmsValues).sort((a, b) => a - b);
  const noiseFloor = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const peakRms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  if (peakRms < 0.003) return [];

  const threshold = Math.max(0.008, noiseFloor * 2.5, peakRms * 0.08);
  const rawIntervals: SpeechInterval[] = [];
  let inSpeech = false;
  let segStart = 0;

  for (let f = 0; f < frameCount; f++) {
    const active = rmsValues[f] >= threshold;
    if (active && !inSpeech) {
      inSpeech = true;
      segStart = f * frameSec;
    } else if (!active && inSpeech) {
      inSpeech = false;
      rawIntervals.push({ startSec: segStart, endSec: Math.min(durationSec, f * frameSec) });
    }
  }
  if (inSpeech) {
    rawIntervals.push({ startSec: segStart, endSec: durationSec });
  }
  if (rawIntervals.length === 0) return [];

  // Merge brief pauses (<= 0.25s) within the same spoken phrase
  const merged: SpeechInterval[] = [];
  for (const iv of rawIntervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.startSec - prev.endSec <= 0.25) {
      prev.endSec = Math.max(prev.endSec, iv.endSec);
    } else {
      merged.push({ ...iv });
    }
  }

  const filtered = merged.filter((iv) => iv.endSec - iv.startSec >= 0.06);
  const effective = filtered.length > 0 ? filtered : merged;

  // Pad slightly so consonants/tails are not clipped, then merge any resulting overlaps
  const padded: SpeechInterval[] = [];
  for (const iv of effective) {
    const s = Math.max(0, Number((iv.startSec - 0.04).toFixed(3)));
    const e = Math.min(durationSec, Number((iv.endSec + 0.06).toFixed(3)));
    if (e <= s) continue;
    const prev = padded[padded.length - 1];
    if (prev && s <= prev.endSec) {
      prev.endSec = Math.max(prev.endSec, e);
    } else {
      padded.push({ startSec: s, endSec: e });
    }
  }

  return padded;
}

function distributeWordsAcrossIntervals(
  words: string[],
  intervals: SpeechInterval[],
  clipDurationSec: number,
): SubtitleWord[] {
  const safeIntervals =
    intervals.length > 0
      ? intervals
      : [{ startSec: 0, endSec: Math.max(0.2, clipDurationSec) }];
  const totalSpeechDur = safeIntervals.reduce(
    (acc, iv) => acc + Math.max(0.02, iv.endSec - iv.startSec),
    0,
  );
  const weights = words.map((w) => Math.max(1, w.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const mapSpeechPosToTime = (pos: number): number => {
    let rem = Math.max(0, Math.min(totalSpeechDur, pos));
    for (const iv of safeIntervals) {
      const dur = Math.max(0.02, iv.endSec - iv.startSec);
      if (rem <= dur) {
        return iv.startSec + rem;
      }
      rem -= dur;
    }
    return safeIntervals[safeIntervals.length - 1].endSec;
  };

  let accWeight = 0;
  return words.map((w, idx) => {
    const startPos = (accWeight / totalWeight) * totalSpeechDur;
    accWeight += weights[idx];
    const endPos = (accWeight / totalWeight) * totalSpeechDur;
    const startSec = mapSpeechPosToTime(startPos);
    const endSec = Math.max(startSec + 0.05, mapSpeechPosToTime(endPos));
    return {
      word: w,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(Math.min(clipDurationSec, endSec).toFixed(3)),
    };
  });
}

export function alignWordsToSpeechIntervals(
  rawWords: SubtitleWord[],
  clipDurationSec: number,
  speechIntervals: SpeechInterval[],
  options?: { remapToSpeechEnvelope?: boolean },
): SubtitleWord[] {
  const remapToSpeechEnvelope = options?.remapToSpeechEnvelope ?? true;
  const safeClipDur = Math.max(0.2, clipDurationSec);
  const cleaned = rawWords
    .map((w) => ({
      word: (w.word || '').trim(),
      startSec: Number.isFinite(w.startSec) ? w.startSec : 0,
      endSec: Number.isFinite(w.endSec) ? w.endSec : 0,
    }))
    .filter((w) => w.word.length > 0);

  if (cleaned.length === 0) return [];

  // Guard against millisecond-scaled timestamps from LLM STT
  const maxRawEnd = Math.max(...cleaned.map((w) => Math.max(w.startSec, w.endSec)));
  const scaleDivisor =
    maxRawEnd > safeClipDur * 5 && maxRawEnd / 1000 <= safeClipDur * 1.3 ? 1000 : 1;

  const scaled = cleaned.map((w) => ({
    word: w.word,
    startSec: Math.max(0, w.startSec / scaleDivisor),
    endSec: Math.max(0, w.endSec / scaleDivisor),
  }));

  const rawStart = Math.min(...scaled.map((w) => w.startSec));
  const rawEnd = Math.max(...scaled.map((w) => Math.max(w.startSec, w.endSec)));
  const rawSpan = rawEnd - rawStart;
  const hasUsableTiming =
    rawSpan >= 0.08 &&
    rawStart < safeClipDur * 0.98 &&
    rawEnd <= safeClipDur * 1.4 &&
    scaled.some((w) => w.endSec > w.startSec);

  if (!hasUsableTiming) {
    return distributeWordsAcrossIntervals(
      scaled.map((w) => w.word),
      speechIntervals,
      safeClipDur,
    );
  }

  // Normalize monotonic order before envelope alignment
  const monotonic: SubtitleWord[] = [];
  for (let i = 0; i < scaled.length; i++) {
    const prevEnd = i > 0 ? monotonic[i - 1].endSec : 0;
    let s = scaled[i].startSec;
    let e = scaled[i].endSec;
    if (s < prevEnd - 0.05) {
      s = prevEnd;
    }
    if (e <= s) {
      const nextStart = i + 1 < scaled.length ? scaled[i + 1].startSec : rawEnd;
      e = nextStart > s + 0.05 ? nextStart : s + 0.08;
    }
    monotonic.push({ word: scaled[i].word, startSec: s, endSec: e });
  }

  const monoStart = monotonic[0].startSec;
  const monoEnd = Math.max(monoStart + 0.08, monotonic[monotonic.length - 1].endSec);
  const monoSpan = monoEnd - monoStart;

  const hasSpeech = speechIntervals.length > 0;
  const targetStart = hasSpeech ? speechIntervals[0].startSec : Math.min(monoStart, safeClipDur);
  const targetEnd = hasSpeech
    ? speechIntervals[speechIntervals.length - 1].endSec
    : Math.min(monoEnd, safeClipDur);
  const targetSpan = Math.max(0.15, targetEnd - targetStart);

  const shouldRemapToEnvelope =
    remapToSpeechEnvelope &&
    hasSpeech &&
    (Math.abs(monoStart - targetStart) > 0.1 ||
      Math.abs(monoEnd - targetEnd) > 0.12 ||
      monoEnd > safeClipDur);

  const overflowScale =
    !shouldRemapToEnvelope && monoEnd > safeClipDur * 1.02
      ? safeClipDur / monoEnd
      : 1;

  // Safe silence-boundary anchoring when remapToSpeechEnvelope is false:
  // If words fall inside detected leading/trailing silence, shift/clamp them into active speech bounds.
  let anchorShift = 0;
  let anchorClampSrcStart: number | null = null;
  let anchorClampSrcEnd: number | null = null;
  let anchorClampDstStart = 0;
  let anchorClampDstEnd = 0;

  if (!shouldRemapToEnvelope && hasSpeech) {
    const firstSpeech = speechIntervals[0].startSec;
    const lastSpeech = speechIntervals[speechIntervals.length - 1].endSec;
    const baseStart = monoStart * overflowScale;
    const baseEnd = monoEnd * overflowScale;

    if (baseStart < firstSpeech - 0.12 && baseEnd < lastSpeech - 0.12) {
      anchorShift = Math.min(firstSpeech - baseStart, lastSpeech - baseEnd);
    } else if (baseEnd > lastSpeech + 0.18 && baseStart > firstSpeech + 0.18) {
      anchorShift = -Math.min(baseEnd - lastSpeech, baseStart - firstSpeech);
    }

    const shiftedStart = baseStart + anchorShift;
    const shiftedEnd = baseEnd + anchorShift;
    if (shiftedStart < firstSpeech - 0.12 || shiftedEnd > lastSpeech + 0.18) {
      const clampedDstStart = Math.max(shiftedStart, firstSpeech);
      const clampedDstEnd = Math.min(shiftedEnd, lastSpeech);
      if (clampedDstEnd - clampedDstStart >= 0.2 && shiftedEnd - shiftedStart > 0.05) {
        anchorClampSrcStart = shiftedStart;
        anchorClampSrcEnd = shiftedEnd;
        anchorClampDstStart = clampedDstStart;
        anchorClampDstEnd = clampedDstEnd;
      }
    }
  }

  const mapped = monotonic.map((w) => {
    let s = w.startSec;
    let e = w.endSec;
    if (shouldRemapToEnvelope) {
      const relS = Math.max(0, Math.min(1, (s - monoStart) / monoSpan));
      const relE = Math.max(relS, Math.min(1, (e - monoStart) / monoSpan));
      s = targetStart + relS * targetSpan;
      e = targetStart + relE * targetSpan;
    } else {
      if (overflowScale < 1) {
        s = s * overflowScale;
        e = e * overflowScale;
      }
      if (anchorShift !== 0) {
        s += anchorShift;
        e += anchorShift;
      }
      if (anchorClampSrcStart !== null && anchorClampSrcEnd !== null) {
        const srcSpan = anchorClampSrcEnd - anchorClampSrcStart;
        const dstSpan = anchorClampDstEnd - anchorClampDstStart;
        const relS = Math.max(0, Math.min(1, (s - anchorClampSrcStart) / srcSpan));
        const relE = Math.max(relS, Math.min(1, (e - anchorClampSrcStart) / srcSpan));
        s = anchorClampDstStart + relS * dstSpan;
        e = anchorClampDstStart + relE * dstSpan;
      }
    }
    s = Math.max(0, Math.min(safeClipDur - 0.05, s));
    e = Math.max(s + 0.05, Math.min(safeClipDur, e));
    return {
      word: w.word,
      startSec: Number(s.toFixed(3)),
      endSec: Number(e.toFixed(3)),
    };
  });

  // Ensure monotonic non-overlapping word bounds
  for (let i = 1; i < mapped.length; i++) {
    if (mapped[i].startSec < mapped[i - 1].startSec) {
      mapped[i].startSec = mapped[i - 1].startSec;
    }
    if (mapped[i - 1].endSec > mapped[i].startSec) {
      mapped[i - 1].endSec = Number(
        Math.max(mapped[i - 1].startSec + 0.04, mapped[i].startSec).toFixed(3),
      );
    }
    if (mapped[i].endSec < mapped[i].startSec + 0.04) {
      mapped[i].endSec = Number(Math.min(safeClipDur, mapped[i].startSec + 0.04).toFixed(3));
    }
  }

  return mapped;
}

export function finalizeClipSubtitles(
  segments: SubtitleSegment[],
  options: {
    timelineStartSec: number;
    clipDurationSec: number;
    bridgeInternalGaps: boolean;
  },
): SubtitleSegment[] {
  if (segments.length === 0) return [];
  const baseStart = Math.max(0, options.timelineStartSec);
  const maxEnd = baseStart + Math.max(0.2, options.clipDurationSec);

  const shifted = segments
    .map((seg) => {
      const startSec = Number(
        Math.max(baseStart, Math.min(maxEnd - 0.05, baseStart + seg.startSec)).toFixed(3),
      );
      const endSec = Number(
        Math.max(startSec + 0.05, Math.min(maxEnd, baseStart + seg.endSec)).toFixed(3),
      );
      const words = (seg.words || []).map((w) => {
        const ws = Number(
          Math.max(startSec, Math.min(endSec - 0.02, baseStart + w.startSec)).toFixed(3),
        );
        const we = Number(Math.max(ws + 0.02, Math.min(endSec, baseStart + w.endSec)).toFixed(3));
        return { ...w, startSec: ws, endSec: we };
      });
      return {
        ...seg,
        startSec,
        endSec,
        words,
      };
    })
    .sort((a, b) => a.startSec - b.startSec);

  for (let i = 0; i < shifted.length - 1; i++) {
    const curr = shifted[i];
    const next = shifted[i + 1];
    if (options.bridgeInternalGaps) {
      const joinTime = Number(Math.max(curr.startSec + 0.05, next.startSec).toFixed(3));
      curr.endSec = joinTime;
      if (next.startSec < joinTime) {
        next.startSec = joinTime;
        next.endSec = Number(Math.max(next.endSec, joinTime + 0.05).toFixed(3));
      }
    } else if (curr.endSec > next.startSec) {
      curr.endSec = Number(Math.max(curr.startSec + 0.05, next.startSec).toFixed(3));
    }
  }

  return shifted;
}

export function buildSubtitlesFromPlan(
  plan: ContentPlan,
  videoClips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  format: VideoFormat,
  presetId: SubtitleSegment['presetId'],
  idGenerator: () => string,
): SubtitleSegment[] {
  const sceneMap = new Map(plan.scenes.map((sc) => [sc.id, sc]));
  const entries: Array<{ narration: string; startSec: number; endSec: number }> = [];

  if (videoClips.length > 0) {
    const windows = computeClipWindows(videoClips, transitions);
    for (const win of windows) {
      const scene = win.clip.sceneId ? sceneMap.get(win.clip.sceneId) : undefined;
      const text = scene?.narration?.trim();
      if (text) {
        entries.push({
          narration: text,
          startSec: win.timelineStartSec,
          endSec: win.timelineEndSec,
        });
      }
    }
  } else {
    let cursor = 0;
    for (const scene of plan.scenes) {
      const dur = Math.max(1, scene.durationSec || 5);
      if (scene.narration.trim()) {
        entries.push({
          narration: scene.narration.trim(),
          startSec: cursor,
          endSec: cursor + dur,
        });
      }
      cursor += dur;
    }
  }

  const maxChars = format === 'shorts' ? 14 : 26;
  const segments: SubtitleSegment[] = [];

  for (const entry of entries) {
    const rawWords = entry.narration.split(/\s+/).filter(Boolean);
    if (rawWords.length === 0) continue;

    // Split into display lines preserving punctuation boundaries & maxChars
    const groups: string[][] = [];
    let current: string[] = [];
    let currentLen = 0;
    for (const w of rawWords) {
      const candidateLen = currentLen === 0 ? w.length : currentLen + 1 + w.length;
      const prevEndsSentence =
        current.length > 0 && /[.!?…]$/.test(current[current.length - 1]);
      if (current.length > 0 && (candidateLen > maxChars || prevEndsSentence)) {
        groups.push(current);
        current = [w];
        currentLen = w.length;
      } else {
        current.push(w);
        currentLen = candidateLen;
      }
    }
    if (current.length > 0) groups.push(current);

    const totalWeight = rawWords.reduce((acc, w) => acc + Math.max(1, w.length), 0);
    const padding = Math.min(0.15, (entry.endSec - entry.startSec) * 0.04);
    const usableStart = entry.startSec + padding;
    const usableEnd = Math.max(usableStart + 0.3, entry.endSec - padding);
    const usableDur = usableEnd - usableStart;

    let timeCursor = usableStart;
    for (const group of groups) {
      const words: SubtitleWord[] = [];
      for (const w of group) {
        const weight = Math.max(1, w.length);
        const wDur = usableDur * (weight / totalWeight);
        const startSec = Number(timeCursor.toFixed(3));
        const endSec = Number(Math.max(startSec + 0.08, timeCursor + wDur).toFixed(3));
        words.push({ word: w, startSec, endSec });
        timeCursor += wDur;
      }
      segments.push({
        id: idGenerator(),
        startSec: words[0].startSec,
        endSec: words[words.length - 1].endSec,
        text: group.join(' '),
        words,
        presetId,
      });
    }
  }

  return segments;
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatSmpteTimecode(sec: number, fps = 30): string {
  const safeFps = Math.max(1, Math.round(Number.isFinite(fps) && fps > 0 ? fps : 30));
  const totalFrames = Math.max(0, Math.floor(Math.max(0, sec) * safeFps + 1e-6));
  const frames = totalFrames % safeFps;
  const totalSecs = Math.floor(totalFrames / safeFps);
  const secs = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mins = totalMins % 60;
  const hours = Math.floor(totalMins / 60);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export function getActiveAudioVolumeFactor(
  clip: AudioClip,
  timeSec: number,
): number {
  const hasExplicitLoopDur =
    (clip.track === 'bgm' || clip.track === 'sfx') &&
    clip.loop &&
    typeof clip.durationSec === 'number' &&
    Number.isFinite(clip.durationSec) &&
    clip.durationSec > 0;
  const dur = hasExplicitLoopDur
    ? Math.max(0.3, clip.durationSec!)
    : Math.max(0.05, clip.trimEndSec - clip.trimStartSec);
  const unboundedLoop = clip.loop && !hasExplicitLoopDur;
  const localTime = timeSec - clip.startSec;
  if (localTime < 0 || (!unboundedLoop && localTime > dur)) return 0;

  let factor = clip.volume;
  if (clip.fadeInSec > 0 && localTime < clip.fadeInSec) {
    factor *= Math.max(0, Math.min(1, localTime / clip.fadeInSec));
  }
  if (!unboundedLoop && clip.fadeOutSec > 0 && localTime > dur - clip.fadeOutSec) {
    factor *= Math.max(0, Math.min(1, (dur - localTime) / clip.fadeOutSec));
  }
  return factor;
}

export interface BridgePromptResult {
  prompt: string;
  koreanSummary: string;
  leftSceneTitle: string;
  rightSceneTitle: string;
}

function cleanSingleLine(text: string | undefined, maxLen = 180): string {
  if (!text) return '';
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1).trim()}…` : collapsed;
}

/**
 * Synthesizes an editable scenario-aware transition prompt for connecting
 * two adjacent timeline clips (Start Frame -> End Frame) via Google Flow.
 */
export function buildBridgeTransitionPrompt(options: {
  plan: ContentPlan;
  leftClip: VideoClip;
  rightClip: VideoClip;
  allClips?: VideoClip[];
}): BridgePromptResult {
  const { plan, leftClip, rightClip, allClips } = options;
  const sceneById = new Map(plan.scenes.map((sc) => [sc.id, sc]));

  let leftScene = leftClip.sceneId ? sceneById.get(leftClip.sceneId) : undefined;
  let rightScene = rightClip.sceneId ? sceneById.get(rightClip.sceneId) : undefined;

  if (allClips && allClips.length > 0) {
    if (!leftScene) {
      const leftIdx = allClips.findIndex((c) => c.id === leftClip.id);
      for (let i = leftIdx - 1; i >= 0; i--) {
        const candidate = allClips[i].sceneId ? sceneById.get(allClips[i].sceneId!) : undefined;
        if (candidate) {
          leftScene = candidate;
          break;
        }
      }
    }
    if (!rightScene) {
      const rightIdx = allClips.findIndex((c) => c.id === rightClip.id);
      for (let i = rightIdx + 1; i < allClips.length && i >= 0; i++) {
        const candidate = allClips[i].sceneId ? sceneById.get(allClips[i].sceneId!) : undefined;
        if (candidate) {
          rightScene = candidate;
          break;
        }
      }
    }
  }

  const leftSceneTitle = leftScene ? `씬 ${leftScene.index}: ${leftScene.title}` : leftClip.name;
  const rightSceneTitle = rightScene ? `씬 ${rightScene.index}: ${rightScene.title}` : rightClip.name;

  const charIds = new Set<string>([
    ...(leftScene?.characterIds ?? []),
    ...(rightScene?.characterIds ?? []),
  ]);
  const involvedChars =
    charIds.size > 0
      ? plan.characters.filter((c) => charIds.has(c.id))
      : plan.characters.slice(0, 2);

  const charSummary = involvedChars
    .slice(0, 3)
    .map((c) => {
      const desc = cleanSingleLine(c.visualPrompt, 80);
      return desc ? `${c.name} (${desc})` : c.name;
    })
    .filter(Boolean)
    .join(', ');

  const leftAction = cleanSingleLine(
    leftScene?.videoPrompt || leftScene?.imagePrompt || leftClip.name,
    130,
  );
  const rightAction = cleanSingleLine(
    rightScene?.videoPrompt || rightScene?.imagePrompt || rightClip.name,
    130,
  );
  const leftNarr = cleanSingleLine(leftScene?.narration, 80);
  const rightNarr = cleanSingleLine(rightScene?.narration, 80);
  const cameraCue = cleanSingleLine(
    rightScene?.cameraMovement || leftScene?.cameraMovement,
    90,
  );
  const storyCue = cleanSingleLine(plan.summary || plan.selectedTitle || plan.topic, 120);
  const styleCue = cleanSingleLine(plan.artStyle, 100);
  const toneCue = cleanSingleLine(plan.tone, 60);

  const parts: string[] = [
    `Continuous physical motion and smooth camera movement bridging naturally from the start frame into the end frame at normal real-time pace.`,
  ];
  if (leftAction || rightAction) {
    parts.push(
      `The subject and environment transition smoothly from (${leftAction || leftClip.name}) into (${rightAction || rightClip.name}).`,
    );
  }
  if (storyCue) {
    parts.push(`Story context: ${storyCue}${toneCue ? ` (${toneCue})` : ''}.`);
  }
  if (leftNarr || rightNarr) {
    parts.push(`Narrative flow: "${leftNarr || leftClip.name}" -> "${rightNarr || rightClip.name}".`);
  }
  if (charSummary) {
    parts.push(`Consistent characters: ${charSummary}.`);
  }
  if (cameraCue) {
    parts.push(`Camera motion: ${cameraCue}, steady continuous glide connecting both compositions.`);
  } else {
    parts.push(`Camera motion: smooth continuous camera movement connecting both compositions.`);
  }
  if (styleCue) {
    parts.push(`Visual style: ${styleCue}.`);
  }
  parts.push(
    `Natural real-time pacing, no morphing distortion, no warped limbs or faces, no frozen stall frames, maintaining consistent characters, crisp lighting continuity, no abrupt cut, no text, no watermarks.`,
  );

  let prompt = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (prompt.length > 750) {
    prompt = `${prompt.slice(0, 746).trim()}...`;
  }

  const koreanSummary = `'${leftSceneTitle}'의 마지막 장면에서 '${rightSceneTitle}'의 첫 장면으로 시나리오 맥락(${storyCue || '전체 스토리'})에 맞춰 자연스럽게 이어지는 연결 동작을 구성했습니다.`;

  return {
    prompt,
    koreanSummary,
    leftSceneTitle,
    rightSceneTitle,
  };
}

export interface StillInfoByClipId {
  [clipId: string]: {
    durationSec: number;
    leadingStillEndSec: number;
    trailingStillStartSec: number;
  };
}

/**
 * Smooths the boundary between two selected timeline clips (or across a bridge
 * clip sitting between them) by trimming frozen/duplicate edge frames, tuning
 * sluggish AI-bridge playback speed, and applying seamless crossfade seams.
 */
export function buildSmoothConnectionPatch(options: {
  clips: VideoClip[];
  transitions: Record<string, TransitionItem>;
  clipIds: string[];
  stillByClipId: StillInfoByClipId;
  newTransitionIdGenerator: () => string;
}): {
  clips: VideoClip[];
  transitions: Record<string, TransitionItem>;
  trimmedSec: number;
  seamsSmoothed: number;
  firstSeamSec: number | null;
  errorMessage?: string;
} {
  const { clips, transitions, clipIds, stillByClipId, newTransitionIdGenerator } = options;
  const uniqueIndices = Array.from(
    new Set(clipIds.map((id) => clips.findIndex((c) => c.id === id)).filter((i) => i >= 0)),
  ).sort((a, b) => a - b);

  if (uniqueIndices.length !== 2) {
    return {
      clips,
      transitions,
      trimmedSec: 0,
      seamsSmoothed: 0,
      firstSeamSec: null,
      errorMessage: '타임라인에서 연결할 영상 클립 2개를 선택해주세요.',
    };
  }

  const [idxA, idxB] = uniqueIndices;
  if (idxB - idxA > 2) {
    return {
      clips,
      transitions,
      trimmedSec: 0,
      seamsSmoothed: 0,
      firstSeamSec: null,
      errorMessage: '바로 붙어 있거나 연결 클립 1개를 사이에 둔 두 클립을 선택해주세요.',
    };
  }

  const nextClips = clips.map((c) => ({ ...c }));
  let trimmedSec = 0;

  for (let k = idxA; k <= idxB; k++) {
    const c = nextClips[k];
    const still = stillByClipId[c.id];
    const sourceDur = still && still.durationSec > 0 ? still.durationSec : c.sourceDurationSec;
    const origStart = Math.max(0, Math.min(sourceDur, c.trimStartSec));
    const origEnd = Math.max(origStart + 0.1, Math.min(sourceDur, c.trimEndSec));

    let nextStart = origStart;
    let nextEnd = origEnd;
    const isBridgeClip = c.name.startsWith('연결:') && !c.sceneId;

    if ((k > idxA || isBridgeClip) && still && still.leadingStillEndSec > nextStart) {
      nextStart = still.leadingStillEndSec;
    }
    if ((k < idxB || isBridgeClip) && still && still.trailingStillStartSec < nextEnd) {
      nextEnd = still.trailingStillStartSec;
    }

    // Shave ~2 frames (0.08s) off AI-bridge seams to avoid duplicate start/end hold frames
    if (isBridgeClip && nextEnd - nextStart > 1.4) {
      nextStart += 0.08;
      nextEnd -= 0.08;
    } else {
      if (k > idxA && nextEnd - nextStart > 1.2 && nextStart === origStart) {
        nextStart += 0.04;
      }
      if (k < idxB && nextEnd - nextStart > 1.2 && nextEnd === origEnd) {
        nextEnd -= 0.04;
      }
    }

    if (nextEnd - nextStart < 0.8) {
      nextStart = origStart;
      nextEnd = origEnd;
    }

    let nextSpeed = c.speed || 1;
    if (isBridgeClip && nextSpeed <= 1.05 && nextEnd - nextStart > 4.2) {
      nextSpeed = 1.4;
    }

    trimmedSec += Math.max(0, (origEnd - origStart) - (nextEnd - nextStart));
    nextClips[k] = {
      ...c,
      sourceDurationSec: sourceDur,
      trimStartSec: Number(nextStart.toFixed(3)),
      trimEndSec: Number(nextEnd.toFixed(3)),
      speed: nextSpeed,
    };
  }

  const nextTransitions = { ...transitions };
  let seamsSmoothed = 0;
  for (let k = idxA; k < idxB; k++) {
    const left = nextClips[k];
    const right = nextClips[k + 1];
    const maxSafe = Math.min(getClipEffectiveDuration(left), getClipEffectiveDuration(right)) * 0.4;
    const dur = Number(Math.max(0.2, Math.min(0.4, maxSafe)).toFixed(2));
    nextTransitions[left.id] = {
      id: nextTransitions[left.id]?.id || newTransitionIdGenerator(),
      afterClipId: left.id,
      type: 'fade',
      durationSec: dur,
    };
    seamsSmoothed++;
  }

  const windows = computeClipWindows(nextClips, nextTransitions);
  const firstSeamSec =
    windows[idxA] !== undefined ? Number(Math.max(0, windows[idxA].timelineEndSec - 1.0).toFixed(2)) : null;

  return {
    clips: nextClips,
    transitions: nextTransitions,
    trimmedSec: Number(trimmedSec.toFixed(2)),
    seamsSmoothed,
    firstSeamSec,
  };
}

export interface SnapPointResult {
  valueSec: number;
  snappedToSec: number | null;
}

export function snapTimelinePoint(
  candidateSec: number,
  playheadSec: number,
  extraTargetsSec: number[],
  thresholdSec: number,
): SnapPointResult {
  const clamped = Math.max(0, candidateSec);
  if (thresholdSec <= 0) {
    return { valueSec: Number(clamped.toFixed(2)), snappedToSec: null };
  }

  if (Math.abs(clamped - playheadSec) <= thresholdSec) {
    const snapped = Math.max(0, Number(playheadSec.toFixed(2)));
    return { valueSec: snapped, snappedToSec: snapped };
  }

  const secondaryThreshold = thresholdSec * 0.9;
  let bestTarget: number | null = null;
  let bestDist = Infinity;
  for (const t of extraTargetsSec) {
    if (!Number.isFinite(t) || t < 0) continue;
    const d = Math.abs(clamped - t);
    if (d <= secondaryThreshold && d < bestDist) {
      bestDist = d;
      bestTarget = t;
    }
  }

  if (bestTarget !== null) {
    const snapped = Math.max(0, Number(bestTarget.toFixed(2)));
    return { valueSec: snapped, snappedToSec: snapped };
  }

  return { valueSec: Number(clamped.toFixed(2)), snappedToSec: null };
}

export interface SnapMoveResult {
  startSec: number;
  snappedToSec: number | null;
}

export function snapTimelineSpanMove(
  rawStartSec: number,
  durationSec: number,
  playheadSec: number,
  extraTargetsSec: number[],
  thresholdSec: number,
): SnapMoveResult {
  const clampedStart = Math.max(0, rawStartSec);
  if (thresholdSec <= 0) {
    return { startSec: Number(clampedStart.toFixed(2)), snappedToSec: null };
  }

  const safeDur = Math.max(0.1, durationSec);
  const rawEnd = clampedStart + safeDur;

  // 1) Playhead magnet: check both start edge and end edge, prefer closer edge
  const dHeadStart = Math.abs(clampedStart - playheadSec);
  const dHeadEnd = Math.abs(rawEnd - playheadSec);
  const canSnapEndToPlayhead = playheadSec - safeDur >= 0;
  if (dHeadStart <= thresholdSec || (canSnapEndToPlayhead && dHeadEnd <= thresholdSec)) {
    if (!canSnapEndToPlayhead || dHeadStart <= dHeadEnd) {
      const snapped = Math.max(0, Number(playheadSec.toFixed(2)));
      return { startSec: snapped, snappedToSec: snapped };
    }
    const targetPlayhead = Math.max(0, Number(playheadSec.toFixed(2)));
    return {
      startSec: Math.max(0, Number((targetPlayhead - safeDur).toFixed(2))),
      snappedToSec: targetPlayhead,
    };
  }

  // 2) Secondary targets (timeline start 0, all track clip left/right edges)
  const secondaryThreshold = thresholdSec * 0.9;
  let bestStart: number | null = null;
  let bestTarget: number | null = null;
  let bestDist = Infinity;

  for (const target of extraTargetsSec) {
    if (!Number.isFinite(target) || target < 0) continue;
    const ds = Math.abs(clampedStart - target);
    if (ds <= secondaryThreshold && ds < bestDist) {
      bestDist = ds;
      bestStart = Math.max(0, Number(target.toFixed(2)));
      bestTarget = bestStart;
    }
    if (target - safeDur >= 0) {
      const de = Math.abs(rawEnd - target);
      if (de <= secondaryThreshold && de < bestDist) {
        bestDist = de;
        bestStart = Math.max(0, Number((target - safeDur).toFixed(2)));
        bestTarget = Number(target.toFixed(2));
      }
    }
  }

  if (bestStart !== null && bestTarget !== null) {
    return { startSec: bestStart, snappedToSec: bestTarget };
  }

  return { startSec: Number(clampedStart.toFixed(2)), snappedToSec: null };
}

export interface SubtitleSplitResult {
  segments: SubtitleSegment[];
  createdId: string;
}

export function splitSubtitleSegmentAtCursor(
  segments: SubtitleSegment[],
  index: number,
  cursorStart: number,
  cursorEnd: number,
  newIdGenerator: () => string,
): SubtitleSplitResult | null {
  if (index < 0 || index >= segments.length) return null;
  const seg = segments[index];
  const raw = seg.text;
  const startPos = Math.max(0, Math.min(raw.length, cursorStart));
  const endPos = Math.max(startPos, Math.min(raw.length, cursorEnd));

  const leftText = raw.slice(0, startPos).trimEnd();
  const rightText = raw.slice(endPos).trimStart();
  if (!leftText || !rightText) return null;

  const dur = Math.max(0.2, seg.endSec - seg.startSec);
  const minPart = Math.min(0.25, dur * 0.35);

  const leftTokens = leftText.split(/\s+/).filter(Boolean);
  const rightTokens = rightText.split(/\s+/).filter(Boolean);
  const canUseWordTimings =
    seg.words &&
    seg.words.length === leftTokens.length + rightTokens.length &&
    leftTokens.every((t, i) => seg.words[i].word === t) &&
    rightTokens.every((t, i) => seg.words[leftTokens.length + i].word === t);

  let splitSec: number;
  let firstWords: SubtitleWord[] = [];
  let secondWords: SubtitleWord[] = [];

  if (canUseWordTimings && leftTokens.length > 0 && rightTokens.length > 0) {
    const prevWordEnd = seg.words[leftTokens.length - 1].endSec;
    const nextWordStart = seg.words[leftTokens.length].startSec;
    const rawWordMid = (prevWordEnd + nextWordStart) / 2;
    splitSec = Number(
      Math.max(seg.startSec + minPart, Math.min(seg.endSec - minPart, rawWordMid)).toFixed(2),
    );
    firstWords = seg.words.slice(0, leftTokens.length);
    secondWords = seg.words.slice(leftTokens.length);
  } else {
    const leftWeight = Math.max(1, leftText.replace(/\s+/g, '').length);
    const rightWeight = Math.max(1, rightText.replace(/\s+/g, '').length);
    const rawSplit = seg.startSec + dur * (leftWeight / (leftWeight + rightWeight));
    splitSec = Number(
      Math.max(seg.startSec + minPart, Math.min(seg.endSec - minPart, rawSplit)).toFixed(2),
    );
  }

  const firstSeg: SubtitleSegment = {
    ...seg,
    endSec: splitSec,
    text: leftText,
    words: firstWords,
  };
  const createdId = newIdGenerator();
  const secondSeg: SubtitleSegment = {
    ...seg,
    id: createdId,
    startSec: splitSec,
    text: rightText,
    words: secondWords,
  };

  const nextSegments = [...segments];
  nextSegments.splice(index, 1, firstSeg, secondSeg);
  return { segments: nextSegments, createdId };
}

export interface SubtitleMergeResult {
  segments: SubtitleSegment[];
  mergedId: string;
  cursorOffset: number;
}

export function mergeSubtitleWithPrevious(
  segments: SubtitleSegment[],
  index: number,
): SubtitleMergeResult | null {
  if (index <= 0 || index >= segments.length) return null;
  const prev = segments[index - 1];
  const curr = segments[index];

  const prevTrimmed = prev.text.trimEnd();
  const currTrimmed = curr.text.trimStart();

  let mergedText: string;
  let cursorOffset: number;
  if (prevTrimmed && currTrimmed) {
    mergedText = `${prevTrimmed} ${currTrimmed}`;
    cursorOffset = prevTrimmed.length + 1;
  } else if (prevTrimmed) {
    mergedText = prevTrimmed;
    cursorOffset = prevTrimmed.length;
  } else {
    mergedText = currTrimmed;
    cursorOffset = 0;
  }

  const mergedSeg: SubtitleSegment = {
    ...prev,
    startSec: Math.min(prev.startSec, curr.startSec),
    endSec: Math.max(prev.endSec, curr.endSec),
    text: mergedText,
    words:
      prev.words.length > 0 && curr.words.length > 0 ? [...prev.words, ...curr.words] : [],
  };

  const nextSegments = [...segments];
  nextSegments.splice(index - 1, 2, mergedSeg);
  return { segments: nextSegments, mergedId: prev.id, cursorOffset };
}

export function snapTimeToFrameBoundary(
  timeSec: number,
  fps: number,
  maxDurationSec?: number,
): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  const maxDur =
    maxDurationSec !== undefined && Number.isFinite(maxDurationSec)
      ? Math.max(0, maxDurationSec)
      : undefined;
  const clamped = maxDur !== undefined ? Math.min(maxDur, safeTime) : safeTime;
  let snapped = Math.round(clamped * safeFps) / safeFps;
  if (maxDur !== undefined && snapped > maxDur + 1e-6) {
    snapped = Math.floor(maxDur * safeFps) / safeFps;
  }
  return Number(Math.max(0, snapped).toFixed(6));
}

export function resolveRightOfPlayheadSourceTime(
  trimStartSec: number,
  trimEndSec: number,
  elapsedInClipSec: number,
  speed: number,
  fps: number,
  isPlaying: boolean,
): number {
  const safeSpeed = Math.min(4.0, Math.max(0.25, speed || 1));
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const base = trimStartSec + Math.max(0, elapsedInClipSec) * safeSpeed;
  if (isPlaying) return base;
  const rightFrameBias = Math.min(0.004, (0.15 / safeFps) * safeSpeed);
  const maxSource = Math.max(trimStartSec, trimEndSec - 0.001);
  return Math.min(maxSource, base + rightFrameBias);
}

export function stepTimelineByFrames(
  currentTimeSec: number,
  fps: number,
  deltaFrames: number,
  maxDurationSec: number,
): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const maxDur = Math.max(0, maxDurationSec);
  const clampedCur = Math.max(0, Math.min(maxDur, currentTimeSec));

  const exactFrames = clampedCur * safeFps;
  const nearest = Math.round(exactFrames);
  const onFrameGrid = Math.abs(exactFrames - nearest) < 0.02;

  let targetFrame: number;
  if (deltaFrames > 0) {
    targetFrame = (onFrameGrid ? nearest : Math.floor(exactFrames)) + deltaFrames;
  } else if (deltaFrames < 0) {
    targetFrame = (onFrameGrid ? nearest : Math.ceil(exactFrames)) + deltaFrames;
  } else {
    targetFrame = nearest;
  }

  const nextSec = Math.max(0, Math.min(maxDur, targetFrame / safeFps));
  return Number(nextSec.toFixed(6));
}

export function getTimelineClipBoundaries(timeline: TimelineState): number[] {
  const raw: number[] = [0];
  const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
  for (const w of windows) {
    raw.push(w.timelineStartSec, w.timelineEndSec);
  }
  const totalDur = computeTotalTimelineDuration(timeline);
  if (totalDur > 0) raw.push(totalDur);

  const sorted = raw
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);

  const unique: number[] = [];
  for (const pt of sorted) {
    const rounded = Number(pt.toFixed(3));
    if (unique.length === 0 || Math.abs(rounded - unique[unique.length - 1]) > 0.005) {
      unique.push(rounded);
    }
  }
  return unique;
}

export function findAdjacentClipBoundary(
  timeline: TimelineState,
  currentTimeSec: number,
  direction: 'prev' | 'next',
): number {
  const boundaries = getTimelineClipBoundaries(timeline);
  if (boundaries.length === 0) return 0;

  if (direction === 'prev') {
    for (let i = boundaries.length - 1; i >= 0; i--) {
      if (boundaries[i] < currentTimeSec - 0.005) {
        return boundaries[i];
      }
    }
    return boundaries[0];
  }

  for (let i = 0; i < boundaries.length; i++) {
    if (boundaries[i] > currentTimeSec + 0.005) {
      return boundaries[i];
    }
  }
  return boundaries[boundaries.length - 1];
}

export interface TimelineTrackLayout {
  contentDurationSec: number;
  rulerDurationSec: number;
  timelineWidthPx: number;
  hasHorizontalOverflow: boolean;
}

export function computeTimelineTrackLayout(
  timeline: TimelineState,
  timelineZoom: number,
  viewportTrackWidthPx: number,
): TimelineTrackLayout {
  const safeZoom = Math.max(5, Number.isFinite(timelineZoom) ? timelineZoom : 64);
  const safeViewport = Math.max(200, Number.isFinite(viewportTrackWidthPx) ? viewportTrackWidthPx : 600);
  const contentDurationSec = Math.max(0, computeTotalTimelineDuration(timeline));
  const contentWidthPx = contentDurationSec * safeZoom;

  // Keep track width pinned to the visible viewport whenever all content already fits,
  // preventing trailing padding from creating a scrollbar that hides clips to the left.
  if (contentWidthPx <= safeViewport - 2) {
    return {
      contentDurationSec,
      rulerDurationSec: Math.max(10, safeViewport / safeZoom),
      timelineWidthPx: safeViewport,
      hasHorizontalOverflow: false,
    };
  }

  const trailingPx = Math.max(32, 2 * safeZoom);
  const timelineWidthPx = Math.ceil(contentWidthPx + trailingPx);
  return {
    contentDurationSec,
    rulerDurationSec: timelineWidthPx / safeZoom,
    timelineWidthPx,
    hasHorizontalOverflow: true,
  };
}

export function computeFitToViewZoom(
  timeline: TimelineState,
  viewportTrackWidthPx: number,
  fillRatio = 0.85,
): number {
  const contentDur = Math.max(1, computeTotalTimelineDuration(timeline));
  const safeViewport = Math.max(200, Number.isFinite(viewportTrackWidthPx) ? viewportTrackWidthPx : 600);
  const ratio = Math.max(0.2, Math.min(1, fillRatio));
  const targetWidthPx = Math.max(150, safeViewport * ratio);
  return Math.max(5, Math.min(240, Math.floor((targetWidthPx / contentDur) * 100) / 100));
}

export function snapPlayheadToClipBoundaries(
  rawSec: number,
  timeline: TimelineState,
  thresholdSec: number,
): SnapPointResult {
  const clamped = Math.max(0, rawSec);
  if (thresholdSec <= 0) {
    return { valueSec: Number(clamped.toFixed(3)), snappedToSec: null };
  }
  const boundaries = getTimelineAllTrackBoundaries(timeline);
  let bestTarget: number | null = null;
  let bestDist = Infinity;
  for (const b of boundaries) {
    const d = Math.abs(clamped - b);
    if (d <= thresholdSec && d < bestDist) {
      bestDist = d;
      bestTarget = b;
    }
  }
  if (bestTarget !== null) {
    return { valueSec: bestTarget, snappedToSec: bestTarget };
  }
  return { valueSec: Number(clamped.toFixed(3)), snappedToSec: null };
}

export interface SnapExcludeTarget {
  kind: 'ai-disclosure' | 'text' | 'subtitle' | 'video' | 'audio' | 'pip';
  id?: string;
}

export interface SnapExcludeMulti {
  clipIds?: Set<string>;
  audioIds?: Set<string>;
  subtitleIds?: Set<string>;
  textIds?: Set<string>;
  aiDisclosure?: boolean;
}

export function getTimelineAllTrackBoundaries(
  timeline: TimelineState,
  exclude?: SnapExcludeTarget | SnapExcludeMulti,
): number[] {
  const raw: number[] = [0];
  const single = exclude && 'kind' in exclude ? exclude : undefined;
  const multi = exclude && !('kind' in exclude) ? exclude : undefined;

  // V1 video clips
  const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
  for (const w of windows) {
    if (multi?.clipIds?.has(w.clip.id)) continue;
    if (single?.kind === 'video' && single.id === w.clip.id) {
      raw.push(w.timelineStartSec);
    } else {
      raw.push(w.timelineStartSec, w.timelineEndSec);
    }
  }

  // V2 PIP clips
  for (const pip of timeline.pipClips ?? []) {
    if (single?.kind === 'pip' && single.id === pip.id) continue;
    raw.push(pip.startSec, pip.startSec + Math.max(0.2, pip.durationSec));
  }

  // AI disclosure track
  const ai = resolveAiDisclosure(timeline);
  if (ai.enabled && !multi?.aiDisclosure) {
    for (const span of getAiDisclosureSpans(ai)) {
      if (single?.kind === 'ai-disclosure' && (!single.id || single.id === span.id)) continue;
      raw.push(span.startSec, span.startSec + span.durationSec);
    }
  }

  // T2 text overlays
  for (const txt of timeline.textOverlays) {
    if (single?.kind === 'text' && single.id === txt.id) continue;
    if (multi?.textIds?.has(txt.id)) continue;
    raw.push(txt.startSec, txt.endSec);
  }

  // T1 subtitles
  for (const sub of timeline.subtitles) {
    if (single?.kind === 'subtitle' && single.id === sub.id) continue;
    if (multi?.subtitleIds?.has(sub.id)) continue;
    raw.push(sub.startSec, sub.endSec);
  }

  // A2 TTS & A3 BGM audio clips
  for (const ac of timeline.audioClips) {
    if (single?.kind === 'audio' && single.id === ac.id) continue;
    if (multi?.audioIds?.has(ac.id)) continue;
    raw.push(ac.startSec);
    const hasExplicitDur =
      typeof ac.durationSec === 'number' && Number.isFinite(ac.durationSec) && ac.durationSec > 0;
    if (!ac.loop || hasExplicitDur) {
      const dur = getAudioClipTimelineDuration(ac);
      raw.push(ac.startSec + dur);
    }
  }

  const sorted = raw
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);

  const unique: number[] = [];
  for (const pt of sorted) {
    const rounded = Number(pt.toFixed(3));
    if (unique.length === 0 || Math.abs(rounded - unique[unique.length - 1]) > 0.005) {
      unique.push(rounded);
    }
  }
  return unique;
}

export interface ResolvedTimelineFrame {
  clip: VideoClip;
  videoPath: string;
  sourceTimeSec: number;
}

export function resolveVideoSourceFrameAtTimelineTime(
  timeline: TimelineState,
  timeSec: number,
): ResolvedTimelineFrame | null {
  const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
  if (windows.length === 0) return null;

  const clampedTime = Math.max(0, timeSec);
  const playback = resolvePreviewPlaybackState(windows, timeline.transitions, clampedTime);
  let targetWin = playback.activeWindow;

  if (!targetWin) {
    if (clampedTime <= windows[0].timelineStartSec) {
      targetWin = windows[0];
    } else {
      targetWin = windows[windows.length - 1];
    }
  }

  const speed = Math.min(4.0, Math.max(0.25, targetWin.clip.speed || 1));
  const localTimelineSec = Math.max(
    0,
    Math.min(targetWin.effectiveDurationSec, clampedTime - targetWin.timelineStartSec),
  );
  const rawSourceSec = targetWin.clip.trimStartSec + localTimelineSec * speed;
  const maxSafeEnd = Math.max(targetWin.clip.trimStartSec, targetWin.clip.trimEndSec - 0.04);
  const sourceTimeSec = Number(
    Math.max(targetWin.clip.trimStartSec, Math.min(maxSafeEnd, rawSourceSec)).toFixed(4),
  );

  return {
    clip: targetWin.clip,
    videoPath: targetWin.clip.filePath,
    sourceTimeSec,
  };
}

export function computeThumbnailCharScales(
  charCount: number,
  mode: ThumbnailScaleProgression = 'none',
  intensityPercent = 35,
): number[] {
  const n = Math.max(0, Math.floor(charCount));
  if (n === 0) return [];
  if (n === 1 || mode === 'none' || intensityPercent <= 0) {
    return Array.from({ length: n }, () => 1);
  }
  const span = Math.max(0, Math.min(1.5, intensityPercent / 100));
  const minScale = Math.max(0.4, 1 - span * 0.45);
  const maxScale = 1 + span * 0.55;

  return Array.from({ length: n }, (_, idx) => {
    const t = idx / (n - 1);
    const scale =
      mode === 'grow'
        ? minScale + (maxScale - minScale) * t
        : maxScale - (maxScale - minScale) * t;
    return Number(scale.toFixed(4));
  });
}

export interface OverlayFrameSpan {
  key: string;
  sampleTimeSec: number;
  frameCount: number;
  durationSec: number;
}

/**
 * Compute a cache key representing the visual state of `timeline`'s overlay
 * at `timeSec` (`frameIndex`), matching `renderOverlayFrame()` exactly so
 * consecutive identical frames can be deduplicated into a single static image.
 */
export function computeOverlayFrameKey(
  timeline: TimelineState,
  timeSec: number,
  frameIndex: number,
): string {
  const parts: string[] = [];

  for (const item of timeline.textOverlays) {
    if (timeSec >= item.startSec && timeSec <= item.endSec) {
      const inEntryAnim = item.animation !== 'none' && timeSec - item.startSec < 0.25;
      const inFadeIn = Boolean(item.fadeInSec && item.fadeInSec > 0 && timeSec - item.startSec < item.fadeInSec);
      const inFadeOut = Boolean(item.fadeOutSec && item.fadeOutSec > 0 && item.endSec - timeSec < item.fadeOutSec);
      if (inEntryAnim || inFadeIn || inFadeOut) {
        parts.push(`text:${item.id}:f${frameIndex}`);
      } else {
        parts.push(`text:${item.id}:static`);
      }
    }
  }

  for (const seg of timeline.subtitles) {
    if (timeSec >= seg.startSec && timeSec <= seg.endSec) {
      const preset = SUBTITLE_PRESETS[seg.presetId] ?? SUBTITLE_PRESETS['shorts-karaoke'];
      const inFadeIn = Boolean(seg.fadeInSec && seg.fadeInSec > 0 && timeSec - seg.startSec < seg.fadeInSec);
      const inFadeOut = Boolean(seg.fadeOutSec && seg.fadeOutSec > 0 && seg.endSec - timeSec < seg.fadeOutSec);
      const fadeSuffix = inFadeIn || inFadeOut ? `:f${frameIndex}` : '';
      if (preset.karaoke && seg.words.length > 0) {
        const activeIndices: number[] = [];
        for (let i = 0; i < seg.words.length; i++) {
          const w = seg.words[i];
          if (timeSec >= w.startSec && timeSec <= w.endSec + 0.05) {
            activeIndices.push(i);
          }
        }
        parts.push(`sub:${seg.id}:w:${activeIndices.join(',')}${fadeSuffix}`);
      } else {
        parts.push(`sub:${seg.id}${fadeSuffix}`);
      }
    }
  }

  const ai = resolveAiDisclosure(timeline);
  const activeAi = findActiveAiDisclosureSpan(ai, timeSec);
  if (activeAi) {
    const elapsed = timeSec - activeAi.startSec;
    const remaining = activeAi.startSec + activeAi.durationSec - timeSec;
    const effDur = Math.min(ai.animationDurationSec ?? 0.45, activeAi.durationSec * 0.45);
    const aiPrefix = activeAi.id === 'primary' ? 'ai' : `ai:${activeAi.id}`;
    if (ai.animation && ai.animation !== 'none' && (elapsed < effDur || remaining < effDur)) {
      parts.push(`${aiPrefix}:f${frameIndex}`);
    } else {
      parts.push(`${aiPrefix}:static`);
    }
  }

  return parts.length === 0 ? '__empty__' : parts.join('|');
}

/**
 * Run-length encode consecutive overlay frames with identical visual states
 * into minimal `OverlayFrameSpan` segments.
 */
export function buildOverlayFrameSpans(
  timeline: TimelineState,
  totalDurationSec: number,
  fps: number,
): OverlayFrameSpan[] {
  const safeFps = Math.max(1, fps || 30);
  const totalFrames = Math.max(1, Math.ceil(Math.max(0.1, totalDurationSec) * safeFps));
  const spans: OverlayFrameSpan[] = [];

  for (let frame = 0; frame < totalFrames; frame++) {
    const timeSec = frame / safeFps;
    const key = computeOverlayFrameKey(timeline, timeSec, frame);
    const prev = spans[spans.length - 1];
    if (prev && prev.key === key) {
      prev.frameCount += 1;
      prev.durationSec = prev.frameCount / safeFps;
    } else {
      spans.push({
        key,
        sampleTimeSec: timeSec,
        frameCount: 1,
        durationSec: 1 / safeFps,
      });
    }
  }

  return spans;
}

/**
 * Compute non-overlapping timeline start times for scene-linked TTS clips,
 * aligning each TTS clip to its corresponding video clip window start when possible.
 */
export function computeAlignedSceneTtsStarts(
  scenes: Array<{ id: string; ttsAudioPath?: string; ttsDurationSec?: number; durationSec: number }>,
  windows: ClipWindow[],
  existingDurationsBySceneId?: Map<string, number>,
): Map<string, number> {
  const result = new Map<string, number>();
  let prevTtsEndSec = 0;

  for (const scene of scenes) {
    if (!scene.ttsAudioPath) continue;
    const rawDur = existingDurationsBySceneId?.get(scene.id) ?? scene.ttsDurationSec ?? 3;
    const dur = Math.max(0.2, rawDur);
    const win = windows.find((w) => w.clip.sceneId === scene.id);
    const idealStart = win ? win.timelineStartSec : prevTtsEndSec;
    const startSec = Number(Math.max(idealStart, prevTtsEndSec).toFixed(2));
    result.set(scene.id, startSec);
    prevTtsEndSec = startSec + dur;
  }

  return result;
}

export interface MarqueeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function normalizeMarqueeRect(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
): MarqueeRect {
  return {
    left: Math.min(startX, currentX),
    top: Math.min(startY, currentY),
    right: Math.max(startX, currentX),
    bottom: Math.max(startY, currentY),
  };
}

export function rectsIntersect(a: MarqueeRect, b: MarqueeRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export const DEFAULT_NARRATION_TAIL_PADDING_SEC = 0.25;

/**
 * Adjust a video clip's trimEndSec or playback speed so its effective timeline duration
 * closely matches the scene's narration (TTS) duration plus a short tail padding.
 */
export function fitVideoClipToNarrationDuration(
  clip: VideoClip,
  narrationDurationSec: number,
  paddingSec = DEFAULT_NARRATION_TAIL_PADDING_SEC,
): VideoClip {
  if (narrationDurationSec <= 0 || clip.sourceDurationSec <= 0) {
    return clip;
  }
  const targetSec = Math.max(0.5, Number((narrationDurationSec + Math.max(0, paddingSec)).toFixed(2)));
  const srcDur = Math.max(0.5, clip.sourceDurationSec);
  if (srcDur >= targetSec) {
    return {
      ...clip,
      trimStartSec: 0,
      trimEndSec: Number(Math.min(srcDur, targetSec).toFixed(2)),
      speed: 1,
    };
  }
  const speed = Number(Math.max(0.5, Math.min(1, srcDur / targetSec)).toFixed(2));
  return {
    ...clip,
    trimStartSec: 0,
    trimEndSec: Number(srcDur.toFixed(2)),
    speed,
  };
}

export interface ActivePreviewTransitionState {
  activeWindow: ClipWindow | null;
  activeIdx: number;
  prevWindow: ClipWindow | null;
  nextWindow: ClipWindow | null;
  inTransitionOverlap: boolean;
  transitionType: TransitionType;
  transitionProgress: number; // 0..1
}

export function resolvePreviewPlaybackState(
  windows: ClipWindow[],
  transitions: Record<string, TransitionItem>,
  currentTimeSec: number,
): ActivePreviewTransitionState {
  if (windows.length === 0) {
    return {
      activeWindow: null,
      activeIdx: -1,
      prevWindow: null,
      nextWindow: null,
      inTransitionOverlap: false,
      transitionType: 'none',
      transitionProgress: 1,
    };
  }

  // Prefer the later (incoming) clip during a transition overlap window,
  // probing slightly to the right (+0.5ms) of the playhead boundary so cut boundaries
  // always resolve to the frame immediately to the right of the playhead.
  const probeSec = currentTimeSec + 0.0005;
  let activeIdx = -1;
  for (let i = windows.length - 1; i >= 0; i--) {
    if (probeSec >= windows[i].timelineStartSec && probeSec < windows[i].timelineEndSec) {
      activeIdx = i;
      break;
    }
  }
  if (activeIdx === -1) {
    const nextWindow = windows.find((w) => w.timelineStartSec > currentTimeSec) ?? null;
    return {
      activeWindow: null,
      activeIdx: -1,
      prevWindow: null,
      nextWindow,
      inTransitionOverlap: false,
      transitionType: 'none',
      transitionProgress: 1,
    };
  }

  const activeWindow = windows[activeIdx];
  const intoClip = currentTimeSec - activeWindow.timelineStartSec;
  const prevCandidate = activeIdx > 0 ? windows[activeIdx - 1] : null;
  const inTransitionOverlap =
    Boolean(prevCandidate) &&
    activeWindow.transitionInSec > 0 &&
    intoClip >= 0 &&
    intoClip < activeWindow.transitionInSec;

  const prevWindow = inTransitionOverlap ? prevCandidate : null;
  const nextWindow = activeIdx >= 0 && activeIdx < windows.length - 1 ? windows[activeIdx + 1] : null;
  const transitionType: TransitionType = prevWindow
    ? transitions[prevWindow.clip.id]?.type ?? 'fade'
    : 'none';
  const transitionProgress = inTransitionOverlap
    ? Math.max(0, Math.min(1, intoClip / activeWindow.transitionInSec))
    : 1;

  return {
    activeWindow,
    activeIdx,
    prevWindow,
    nextWindow,
    inTransitionOverlap,
    transitionType,
    transitionProgress,
  };
}

export function computeFadeAlpha(
  localTimeSec: number,
  durationSec: number,
  fadeInSec?: number,
  fadeOutSec?: number,
): number {
  const safeDur = Math.max(0.05, durationSec);
  const effIn = Math.max(0, Math.min(fadeInSec ?? 0, safeDur * 0.5));
  const effOut = Math.max(0, Math.min(fadeOutSec ?? 0, safeDur * 0.5));
  let alpha = 1;
  if (effIn > 0 && localTimeSec < effIn) {
    alpha = Math.min(alpha, Math.max(0, localTimeSec / effIn));
  }
  const remaining = safeDur - localTimeSec;
  if (effOut > 0 && remaining < effOut) {
    alpha = Math.min(alpha, Math.max(0, remaining / effOut));
  }
  return Math.max(0, Math.min(1, alpha));
}

export interface MultiMoveSelection {
  clipIds?: string[];
  audioIds: string[];
  subtitleIds: string[];
  textIds: string[];
  aiDisclosure?: boolean;
}

export interface MultiMoveSnapshot {
  clipStarts?: Record<string, number>;
  audioStarts: Record<string, number>;
  subtitleRanges: Record<string, { startSec: number; endSec: number; words: SubtitleWord[] }>;
  textRanges: Record<string, { startSec: number; endSec: number }>;
  aiDisclosureStartSec?: number;
}

export function shiftSelectedTimelineItems(
  timeline: TimelineState,
  selection: MultiMoveSelection,
  snapshot: MultiMoveSnapshot,
  deltaSec: number,
): TimelineState {
  const clipSet = new Set(selection.clipIds ?? []);
  const audioSet = new Set(selection.audioIds);
  const subSet = new Set(selection.subtitleIds);
  const textSet = new Set(selection.textIds);

  const origStarts: number[] = [];
  for (const id of clipSet) {
    if (snapshot.clipStarts?.[id] !== undefined) origStarts.push(snapshot.clipStarts[id]);
  }
  for (const id of audioSet) {
    if (snapshot.audioStarts[id] !== undefined) origStarts.push(snapshot.audioStarts[id]);
  }
  for (const id of subSet) {
    if (snapshot.subtitleRanges[id]) origStarts.push(snapshot.subtitleRanges[id].startSec);
  }
  for (const id of textSet) {
    if (snapshot.textRanges[id]) origStarts.push(snapshot.textRanges[id].startSec);
  }
  if (selection.aiDisclosure && snapshot.aiDisclosureStartSec !== undefined) {
    origStarts.push(snapshot.aiDisclosureStartSec);
  }
  if (origStarts.length === 0) return timeline;

  const minStart = Math.min(...origStarts);
  const clampedDelta = Math.max(-minStart, deltaSec);

  const nextVideoClips =
    clipSet.size > 0
      ? timeline.videoClips.map((vc) => {
          const origStart = snapshot.clipStarts?.[vc.id];
          if (!clipSet.has(vc.id) || origStart === undefined) return vc;
          return {
            ...vc,
            startSec: Number(Math.max(0, origStart + clampedDelta).toFixed(2)),
          };
        })
      : timeline.videoClips;

  let nextTransitions = timeline.transitions;
  if (clipSet.size > 0 && Math.abs(clampedDelta) > 0.01) {
    const updatedTransitions = { ...timeline.transitions };
    let transChanged = false;
    for (let i = 0; i < timeline.videoClips.length - 1; i++) {
      const cur = timeline.videoClips[i];
      const nxt = timeline.videoClips[i + 1];
      if (clipSet.has(cur.id) !== clipSet.has(nxt.id) && updatedTransitions[cur.id]) {
        delete updatedTransitions[cur.id];
        transChanged = true;
      }
    }
    if (transChanged) {
      nextTransitions = updatedTransitions;
    }
  }

  const nextAudioClips =
    audioSet.size > 0
      ? timeline.audioClips.map((ac) => {
          if (!audioSet.has(ac.id) || snapshot.audioStarts[ac.id] === undefined) return ac;
          return {
            ...ac,
            startSec: Number(Math.max(0, snapshot.audioStarts[ac.id] + clampedDelta).toFixed(2)),
          };
        })
      : timeline.audioClips;

  const hasLinkedMove = clipSet.size > 0 || audioSet.size > 0;
  const nextSubtitles =
    subSet.size > 0 || hasLinkedMove
      ? timeline.subtitles.map((sub) => {
          const isExplicit = subSet.has(sub.id);
          const isLinked =
            Boolean(sub.sourceClipId) &&
            (clipSet.has(sub.sourceClipId!) || audioSet.has(sub.sourceClipId!));
          if (!isExplicit && !isLinked) return sub;
          const orig = snapshot.subtitleRanges[sub.id];
          if (!orig) return sub;
          return {
            ...sub,
            startSec: Number(Math.max(0, orig.startSec + clampedDelta).toFixed(2)),
            endSec: Number(Math.max(0.25, orig.endSec + clampedDelta).toFixed(2)),
            words: (orig.words || []).map((w) => ({
              ...w,
              startSec: Number(Math.max(0, w.startSec + clampedDelta).toFixed(2)),
              endSec: Number(Math.max(0.05, w.endSec + clampedDelta).toFixed(2)),
            })),
          };
        })
      : timeline.subtitles;

  const nextTextOverlays =
    textSet.size > 0
      ? timeline.textOverlays.map((txt) => {
          const orig = snapshot.textRanges[txt.id];
          if (!textSet.has(txt.id) || !orig) return txt;
          return {
            ...txt,
            startSec: Number(Math.max(0, orig.startSec + clampedDelta).toFixed(2)),
            endSec: Number(Math.max(0.3, orig.endSec + clampedDelta).toFixed(2)),
          };
        })
      : timeline.textOverlays;

  const nextAiDisclosure =
    selection.aiDisclosure && snapshot.aiDisclosureStartSec !== undefined
      ? {
          ...resolveAiDisclosure(timeline),
          startSec: Number(Math.max(0, snapshot.aiDisclosureStartSec + clampedDelta).toFixed(2)),
        }
      : timeline.aiDisclosure;

  return {
    ...timeline,
    videoClips: nextVideoClips,
    transitions: nextTransitions,
    audioClips: nextAudioClips,
    subtitles: nextSubtitles,
    textOverlays: nextTextOverlays,
    aiDisclosure: nextAiDisclosure,
  };
}

export function reorderVideoClipsGroup(
  clips: VideoClip[],
  selectedIds: string[],
  targetIndex: number,
): VideoClip[] {
  if (selectedIds.length === 0 || targetIndex < 0 || targetIndex >= clips.length) {
    return clips;
  }
  const selectedSet = new Set(selectedIds);
  if (selectedSet.has(clips[targetIndex].id)) {
    return clips;
  }
  const selectedClips = clips.filter((c) => selectedSet.has(c.id));
  const remainingClips = clips.filter((c) => !selectedSet.has(c.id));
  if (selectedClips.length === 0 || selectedClips.length === clips.length) {
    return clips;
  }
  const firstSelectedIdx = clips.findIndex((c) => selectedSet.has(c.id));
  const targetPosInRemaining = remainingClips.findIndex((c) => c.id === clips[targetIndex].id);
  if (targetPosInRemaining === -1) return clips;
  const insertAt = targetIndex > firstSelectedIdx ? targetPosInRemaining + 1 : targetPosInRemaining;
  const result = [...remainingClips];
  result.splice(insertAt, 0, ...selectedClips);
  return result;
}

export function snapPreviewOverlayPosition(
  rawXPercent: number,
  rawYPercent: number,
  thresholdPercent = 2.0,
): { xPercent: number; yPercent: number; snappedCenterX: boolean; snappedCenterY: boolean } {
  let x = Math.max(4, Math.min(96, rawXPercent));
  let y = Math.max(3, Math.min(97, rawYPercent));
  let snappedCenterX = false;
  let snappedCenterY = false;

  if (thresholdPercent > 0 && Math.abs(x - 50) <= thresholdPercent) {
    x = 50;
    snappedCenterX = true;
  }
  if (thresholdPercent > 0 && Math.abs(y - 50) <= thresholdPercent) {
    y = 50;
    snappedCenterY = true;
  }

  return {
    xPercent: Number(x.toFixed(1)),
    yPercent: Number(y.toFixed(1)),
    snappedCenterX,
    snappedCenterY,
  };
}

export function trimSelectedTimelineItemsAtPlayhead(
  timeline: TimelineState,
  selection: {
    clipIds: string[];
    audioIds: string[];
    subtitleIds: string[];
    textIds: string[];
    aiDisclosure?: boolean;
  },
  playheadSec: number,
  side: 'left' | 'right',
): { timeline: TimelineState; didTrim: boolean; nextPlayheadSec: number } {
  const MIN_MARGIN = 0.15;
  const clipSet = new Set(selection.clipIds);
  const audioSet = new Set(selection.audioIds);
  const subtitleSet = new Set(selection.subtitleIds);
  const textSet = new Set(selection.textIds);

  let didTrim = false;
  let trimmedVideoCount = 0;
  let trimmedNonVideoCount = 0;
  let firstTrimmedVideoWinStart: number | null = null;
  let nextPlayheadSec = playheadSec;

  const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
  const winById = new Map(windows.map((w) => [w.clip.id, w]));

  const videoClips = timeline.videoClips.map((c) => {
    if (!clipSet.has(c.id)) return c;
    const win = winById.get(c.id);
    if (!win) return c;
    if (playheadSec <= win.timelineStartSec + MIN_MARGIN || playheadSec >= win.timelineEndSec - MIN_MARGIN) {
      return c;
    }
    const speed = c.speed || 1;
    const sourceCut = c.trimStartSec + (playheadSec - win.timelineStartSec) * speed;
    didTrim = true;
    trimmedVideoCount++;
    if (firstTrimmedVideoWinStart === null) {
      firstTrimmedVideoWinStart = win.timelineStartSec;
    }
    if (side === 'left') {
      return { ...c, trimStartSec: Number(sourceCut.toFixed(3)) };
    }
    return { ...c, trimEndSec: Number(sourceCut.toFixed(3)) };
  });

  const fallbackLoopBase = Math.max(10, computeTotalTimelineDuration(timeline));
  const audioClips = timeline.audioClips.map((ac) => {
    if (!audioSet.has(ac.id)) return ac;
    const visDur = getAudioClipTimelineDuration(ac, Math.max(10, fallbackLoopBase - ac.startSec));
    const clipStart = ac.startSec;
    const clipEnd = ac.startSec + visDur;
    if (playheadSec <= clipStart + MIN_MARGIN || playheadSec >= clipEnd - MIN_MARGIN) {
      return ac;
    }
    didTrim = true;
    trimmedNonVideoCount++;
    if (ac.loop && (ac.track === 'bgm' || ac.track === 'sfx')) {
      if (side === 'left') {
        const nextStart = Number(playheadSec.toFixed(2));
        const nextDur = Number(Math.max(0.3, clipEnd - playheadSec).toFixed(2));
        const nextTrimStart = Number(
          Math.max(0, Math.min(ac.trimEndSec - 0.3, ac.trimStartSec + (playheadSec - clipStart))).toFixed(2),
        );
        return { ...ac, startSec: nextStart, durationSec: nextDur, trimStartSec: nextTrimStart };
      }
      return { ...ac, durationSec: Number(Math.max(0.3, playheadSec - clipStart).toFixed(2)) };
    }
    if (side === 'left') {
      const nextStart = Number(playheadSec.toFixed(2));
      const nextTrimStart = Number(
        Math.min(ac.trimEndSec - MIN_MARGIN, ac.trimStartSec + (playheadSec - clipStart)).toFixed(3),
      );
      return { ...ac, startSec: nextStart, trimStartSec: nextTrimStart };
    }
    const nextTrimEnd = Number(
      Math.max(ac.trimStartSec + MIN_MARGIN, ac.trimStartSec + (playheadSec - clipStart)).toFixed(3),
    );
    return { ...ac, trimEndSec: nextTrimEnd };
  });

  const subtitles = timeline.subtitles.map((sub) => {
    if (!subtitleSet.has(sub.id)) return sub;
    if (playheadSec <= sub.startSec + MIN_MARGIN || playheadSec >= sub.endSec - MIN_MARGIN) {
      return sub;
    }
    didTrim = true;
    trimmedNonVideoCount++;
    return side === 'left'
      ? { ...sub, startSec: Number(playheadSec.toFixed(2)) }
      : { ...sub, endSec: Number(playheadSec.toFixed(2)) };
  });

  const textOverlays = timeline.textOverlays.map((txt) => {
    if (!textSet.has(txt.id)) return txt;
    if (playheadSec <= txt.startSec + MIN_MARGIN || playheadSec >= txt.endSec - MIN_MARGIN) {
      return txt;
    }
    didTrim = true;
    trimmedNonVideoCount++;
    return side === 'left'
      ? { ...txt, startSec: Number(playheadSec.toFixed(2)) }
      : { ...txt, endSec: Number(playheadSec.toFixed(2)) };
  });

  let aiDisclosure = timeline.aiDisclosure;
  if (selection.aiDisclosure) {
    const ai = resolveAiDisclosure(timeline);
    const aiEnd = ai.startSec + ai.durationSec;
    if (ai.enabled && playheadSec > ai.startSec + MIN_MARGIN && playheadSec < aiEnd - MIN_MARGIN) {
      didTrim = true;
      trimmedNonVideoCount++;
      aiDisclosure =
        side === 'left'
          ? {
              ...ai,
              startSec: Number(playheadSec.toFixed(2)),
              durationSec: Number((aiEnd - playheadSec).toFixed(2)),
            }
          : {
              ...ai,
              durationSec: Number((playheadSec - ai.startSec).toFixed(2)),
            };
    }
  }

  if (side === 'left' && trimmedVideoCount > 0 && trimmedNonVideoCount === 0 && firstTrimmedVideoWinStart !== null) {
    nextPlayheadSec = firstTrimmedVideoWinStart;
  }

  if (!didTrim) {
    return { timeline, didTrim: false, nextPlayheadSec: playheadSec };
  }

  return {
    timeline: {
      ...timeline,
      videoClips,
      audioClips,
      subtitles,
      textOverlays,
      aiDisclosure,
    },
    didTrim: true,
    nextPlayheadSec,
  };
}

export function computeThumbnailLayerCenterY(
  yPercent: number,
  canvasHeight: number,
  blockHeight: number,
): number {
  const halfH = Math.max(0, blockHeight / 2);
  const safeTop = canvasHeight * 0.2;
  const safeBottom = canvasHeight * 0.7;
  const safeSpan = safeBottom - safeTop;

  if (blockHeight >= safeSpan) {
    return (yPercent / 100) * canvasHeight;
  }

  const minCenter = safeTop + halfH;
  const maxCenter = safeBottom - halfH;

  if (yPercent <= 20) {
    return halfH + (yPercent / 20) * safeTop;
  }
  if (yPercent >= 70) {
    return maxCenter + ((yPercent - 70) / 30) * (canvasHeight - safeBottom);
  }
  return minCenter + ((yPercent - 20) / 50) * (maxCenter - minCenter);
}

export type SourceTargetTrack = 'video' | 'pip' | 'tts' | 'bgm' | 'sfx';

export function getTargetTrackForSourceKind(kind: MediaSourceKind): SourceTargetTrack {
  if (kind === 'image' || kind === 'video') return 'video';
  if (kind === 'voice') return 'tts';
  return 'bgm';
}

export function isSourceAllowedOnTrack(
  kind: MediaSourceKind,
  track: SourceTargetTrack,
): boolean {
  if (kind === 'image' || kind === 'video') {
    return track === 'video' || track === 'pip';
  }
  if (kind === 'voice') return track === 'tts' || track === 'sfx';
  return track === 'bgm' || track === 'sfx';
}

export function getTargetTrackLabel(track: SourceTargetTrack): string {
  if (track === 'video') return 'V1 영상 클립';
  if (track === 'pip') return 'V2 PIP';
  if (track === 'tts') return 'A2 TTS';
  if (track === 'sfx') return 'A4 효과음';
  return 'A3 배경음악';
}

export interface OverlappingTrackItem {
  id: string;
  name: string;
  startSec: number;
  endSec: number;
}

export function findOverlappingTrackItems(
  timeline: TimelineState,
  targetTrack: SourceTargetTrack,
  startSec: number,
  durationSec: number,
): OverlappingTrackItem[] {
  const safeStart = Math.max(0, startSec);
  const safeEnd = safeStart + Math.max(0.1, durationSec);
  const eps = 0.02;

  if (targetTrack === 'video') {
    const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
    return windows
      .filter((w) => w.timelineStartSec < safeEnd - eps && w.timelineEndSec > safeStart + eps)
      .map((w) => ({
        id: w.clip.id,
        name: w.clip.name,
        startSec: w.timelineStartSec,
        endSec: w.timelineEndSec,
      }));
  }

  if (targetTrack === 'pip') {
    return (timeline.pipClips ?? [])
      .map((p) => ({
        id: p.id,
        name: p.name,
        startSec: p.startSec,
        endSec: p.startSec + Math.max(0.2, p.durationSec),
      }))
      .filter((item) => item.startSec < safeEnd - eps && item.endSec > safeStart + eps);
  }

  const totalDur = computeTotalTimelineDuration(timeline);
  const matchingClips = timeline.audioClips.filter((ac) => ac.track === targetTrack);
  return matchingClips
    .map((ac) => {
      const dur =
        targetTrack === 'bgm' || targetTrack === 'sfx'
          ? getAudioClipTimelineDuration(ac, Math.max(10, totalDur - ac.startSec))
          : Math.max(0.2, ac.trimEndSec - ac.trimStartSec);
      return {
        id: ac.id,
        name: ac.name,
        startSec: ac.startSec,
        endSec: ac.startSec + dur,
      };
    })
    .filter((item) => item.startSec < safeEnd - eps && item.endSec > safeStart + eps);
}

export function insertVideoClipAtTime(
  timeline: TimelineState,
  newClip: VideoClip,
  targetTimeSec: number,
): VideoClip[] {
  const clampedTarget = Math.max(0, Number(targetTimeSec.toFixed(2)));
  const newDur = getClipEffectiveDuration(newClip);
  const windows = computeClipWindows(timeline.videoClips, timeline.transitions);

  if (windows.length === 0) {
    return [
      {
        ...newClip,
        startSec: clampedTarget > 0.02 ? clampedTarget : undefined,
      },
    ];
  }

  let insertIdx = windows.length;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (clampedTarget <= w.timelineStartSec + 0.02) {
      insertIdx = i;
      break;
    }
    if (clampedTarget < w.timelineEndSec - 0.02) {
      const mid = (w.timelineStartSec + w.timelineEndSec) / 2;
      insertIdx = clampedTarget < mid ? i : i + 1;
      break;
    }
  }

  const nextClips = timeline.videoClips.map((c) => ({ ...c }));
  const prevWin = insertIdx > 0 ? windows[insertIdx - 1] : null;
  const nextWin = insertIdx < windows.length ? windows[insertIdx] : null;

  let placedStart: number | undefined;
  let effectivePlacedStart = clampedTarget;
  if (!prevWin) {
    placedStart = clampedTarget > 0.02 ? clampedTarget : undefined;
    effectivePlacedStart = placedStart ?? 0;
  } else if (clampedTarget > prevWin.timelineEndSec + 0.02) {
    placedStart = clampedTarget;
    effectivePlacedStart = clampedTarget;
  } else {
    placedStart = undefined;
    effectivePlacedStart = prevWin.timelineEndSec;
  }

  const clipToInsert: VideoClip = {
    ...newClip,
    startSec: placedStart,
  };

  if (nextWin) {
    const placedEnd = effectivePlacedStart + newDur;
    if (nextWin.timelineStartSec > placedEnd + 0.02) {
      nextClips[insertIdx] = {
        ...nextClips[insertIdx],
        startSec: Number(nextWin.timelineStartSec.toFixed(2)),
      };
    } else {
      nextClips[insertIdx] = {
        ...nextClips[insertIdx],
        startSec: undefined,
      };
    }
  }

  nextClips.splice(insertIdx, 0, clipToInsert);
  return nextClips;
}

/**
 * Ripple-shifts all items across every timeline track at/after `insertTimeSec`
 * to the right by `shiftSec`, splitting items that span across `insertTimeSec`
 * so a new source of length `shiftSec` can be inserted cleanly at `insertTimeSec`.
 */
export function rippleMakeRoomAtTime(
  timeline: TimelineState,
  insertTimeSec: number,
  shiftSec: number,
  idGenerator: () => string,
): TimelineState {
  const t = Math.max(0, Number(insertTimeSec.toFixed(2)));
  const delta = Math.max(0, Number(shiftSec.toFixed(2)));
  if (delta <= 0) return timeline;

  // 1. V1 videoClips & transitions
  let videoClips = timeline.videoClips.map((c) => ({ ...c }));
  let transitions: Record<string, TransitionItem> = { ...timeline.transitions };
  let windows = computeClipWindows(videoClips, transitions);

  const spanningVideo = windows.find(
    (w) => w.timelineStartSec + 0.05 < t && t < w.timelineEndSec - 0.05,
  );
  if (spanningVideo) {
    const splitRes = splitVideoClip(videoClips, transitions, spanningVideo.clip.id, t, idGenerator);
    if (splitRes.didSplit) {
      videoClips = splitRes.clips;
      transitions = { ...splitRes.transitions };
      windows = computeClipWindows(videoClips, transitions);
    }
  }

  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (w.timelineStartSec >= t - 0.02) {
      videoClips[i] = {
        ...videoClips[i],
        startSec: Number((w.timelineStartSec + delta).toFixed(2)),
      };
      if (i > 0 && windows[i - 1].timelineStartSec < t - 0.02) {
        delete transitions[windows[i - 1].clip.id];
      }
    }
  }

  // 2. V2 pipClips
  const nextPipClips: NonNullable<TimelineState['pipClips']> = [];
  for (const pip of timeline.pipClips ?? []) {
    const end = pip.startSec + pip.durationSec;
    if (pip.startSec >= t - 0.02) {
      nextPipClips.push({
        ...pip,
        startSec: Number((pip.startSec + delta).toFixed(2)),
      });
    } else if (pip.startSec + 0.05 < t && t < end - 0.05) {
      const leftDur = Number((t - pip.startSec).toFixed(2));
      const rightDur = Number((end - t).toFixed(2));
      const splitTrim =
        pip.kind === 'video'
          ? Number(Math.min(pip.sourceDurationSec, pip.trimStartSec + leftDur).toFixed(2))
          : pip.trimEndSec;
      nextPipClips.push({
        ...pip,
        durationSec: leftDur,
        trimEndSec: pip.kind === 'video' ? splitTrim : pip.trimEndSec,
        fadeOutSec: 0,
      });
      nextPipClips.push({
        ...pip,
        id: idGenerator(),
        startSec: Number((t + delta).toFixed(2)),
        durationSec: rightDur,
        trimStartSec: pip.kind === 'video' ? splitTrim : pip.trimStartSec,
        fadeInSec: 0,
      });
    } else {
      nextPipClips.push(pip);
    }
  }

  // 3. A1/A2/A3/A4 audioClips
  const nextAudioClips: AudioClip[] = [];
  for (const ac of timeline.audioClips) {
    const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
    const visDur = getAudioClipTimelineDuration(ac);
    const end = ac.startSec + visDur;
    if (ac.startSec >= t - 0.02) {
      nextAudioClips.push({
        ...ac,
        startSec: Number((ac.startSec + delta).toFixed(2)),
      });
    } else if (ac.startSec + 0.05 < t && t < end - 0.05) {
      const leftDur = Number((t - ac.startSec).toFixed(2));
      const rightDur = Number((end - t).toFixed(2));
      if (ac.loop && (ac.track === 'bgm' || ac.track === 'sfx')) {
        nextAudioClips.push({
          ...ac,
          durationSec: leftDur,
          fadeOutSec: 0,
        });
        nextAudioClips.push({
          ...ac,
          id: idGenerator(),
          startSec: Number((t + delta).toFixed(2)),
          durationSec: rightDur,
          fadeInSec: 0,
        });
      } else {
        const splitSource = Number(
          Math.min(ac.sourceDurationSec, ac.trimStartSec + leftDur * speed).toFixed(2),
        );
        nextAudioClips.push({
          ...ac,
          trimEndSec: splitSource,
          fadeOutSec: 0,
        });
        nextAudioClips.push({
          ...ac,
          id: idGenerator(),
          startSec: Number((t + delta).toFixed(2)),
          trimStartSec: splitSource,
          fadeInSec: 0,
        });
      }
    } else {
      nextAudioClips.push(ac);
    }
  }

  // 4. T1 subtitles
  const nextSubtitles = timeline.subtitles.map((sub) => {
    const shouldShift =
      sub.startSec >= t - 0.02 ||
      (sub.startSec < t && sub.endSec > t && (sub.startSec + sub.endSec) / 2 >= t);
    if (!shouldShift) return sub;
    return {
      ...sub,
      startSec: Number((sub.startSec + delta).toFixed(2)),
      endSec: Number((sub.endSec + delta).toFixed(2)),
      words: (sub.words || []).map((w) => ({
        ...w,
        startSec: Number((w.startSec + delta).toFixed(2)),
        endSec: Number((w.endSec + delta).toFixed(2)),
      })),
    };
  });

  // 5. T2 textOverlays
  const nextTextOverlays: TextOverlay[] = [];
  for (const txt of timeline.textOverlays) {
    if (txt.startSec >= t - 0.02) {
      nextTextOverlays.push({
        ...txt,
        startSec: Number((txt.startSec + delta).toFixed(2)),
        endSec: Number((txt.endSec + delta).toFixed(2)),
      });
    } else if (txt.startSec + 0.05 < t && t < txt.endSec - 0.05) {
      nextTextOverlays.push({
        ...txt,
        endSec: t,
        fadeOutSec: 0,
      });
      nextTextOverlays.push({
        ...txt,
        id: idGenerator(),
        startSec: Number((t + delta).toFixed(2)),
        endSec: Number((txt.endSec + delta).toFixed(2)),
        fadeInSec: 0,
      });
    } else {
      nextTextOverlays.push(txt);
    }
  }

  // 6. aiDisclosure
  const nextAiDisclosure =
    timeline.aiDisclosure && timeline.aiDisclosure.startSec >= t - 0.02
      ? {
          ...timeline.aiDisclosure,
          startSec: Number((timeline.aiDisclosure.startSec + delta).toFixed(2)),
        }
      : timeline.aiDisclosure;

  return {
    ...timeline,
    videoClips,
    transitions,
    pipClips: nextPipClips,
    audioClips: nextAudioClips,
    subtitles: nextSubtitles,
    textOverlays: nextTextOverlays,
    aiDisclosure: nextAiDisclosure,
  };
}

export type ResizableTimelineItemKind = 'video' | 'pip' | 'audio' | 'subtitle' | 'text';

export interface RippleResizeTarget {
  kind: ResizableTimelineItemKind;
  id: string;
  trimStartSec?: number;
  trimEndSec?: number;
  durationSec?: number;
}

/**
 * Resizes a single timeline item (by left/right trim bounds or direct total duration)
 * and ripple-shifts all items to its right across EVERY track by the duration delta.
 */
export function rippleResizeTimelineItem(
  timeline: TimelineState,
  target: RippleResizeTarget,
): { timeline: TimelineState; deltaSec: number; didChange: boolean } {
  let oldStart = 0;
  let oldEnd = 0;
  let delta = 0;

  let nextVideoClips = timeline.videoClips.map((c) => ({ ...c }));
  let nextPipClips = (timeline.pipClips ?? []).map((p) => ({ ...p }));
  let nextAudioClips = timeline.audioClips.map((a) => ({ ...a }));
  let nextSubtitles = timeline.subtitles.map((s) => ({ ...s }));
  let nextTextOverlays = timeline.textOverlays.map((t) => ({ ...t }));
  const windowsBefore = computeClipWindows(timeline.videoClips, timeline.transitions);

  if (target.kind === 'video') {
    const idx = nextVideoClips.findIndex((c) => c.id === target.id);
    if (idx < 0) return { timeline, deltaSec: 0, didChange: false };
    const win = windowsBefore[idx];
    const clip = nextVideoClips[idx];
    const speed = Math.min(2.0, Math.max(0.5, clip.speed || 1));
    const sourceDur = Math.max(0.2, clip.sourceDurationSec || clip.trimEndSec || 1);
    oldStart = win.timelineStartSec;
    oldEnd = win.timelineEndSec;
    const oldDur = win.effectiveDurationSec;

    let trimStart = target.trimStartSec !== undefined ? target.trimStartSec : clip.trimStartSec;
    let trimEnd = target.trimEndSec !== undefined ? target.trimEndSec : clip.trimEndSec;
    if (target.trimStartSec === undefined && target.trimEndSec === undefined && target.durationSec !== undefined) {
      const wantSrcDur = Math.max(0.2 * speed, Math.min(sourceDur, target.durationSec * speed));
      trimEnd = Math.min(sourceDur, trimStart + wantSrcDur);
      if (trimEnd - trimStart < wantSrcDur) {
        trimStart = Math.max(0, trimEnd - wantSrcDur);
      }
    }
    trimStart = Number(Math.max(0, Math.min(sourceDur - 0.2 * speed, trimStart)).toFixed(2));
    trimEnd = Number(Math.max(trimStart + 0.2 * speed, Math.min(sourceDur, trimEnd)).toFixed(2));

    const newDur = Math.max(0.2, (trimEnd - trimStart) / speed);
    delta = Number((newDur - oldDur).toFixed(2));
    nextVideoClips[idx] = {
      ...clip,
      trimStartSec: trimStart,
      trimEndSec: trimEnd,
    };

    // For subsequent video clips, only shift clips that have explicit startSec (gaps);
    // contiguous clips automatically flow from the resized clip's new end.
    if (Math.abs(delta) > 0.001) {
      for (let i = idx + 1; i < nextVideoClips.length; i++) {
        const w = windowsBefore[i];
        if (typeof nextVideoClips[i].startSec === 'number') {
          nextVideoClips[i] = {
            ...nextVideoClips[i],
            startSec: Number(Math.max(0, w.timelineStartSec + delta).toFixed(2)),
          };
        }
      }
    }
  } else if (target.kind === 'audio') {
    const idx = nextAudioClips.findIndex((a) => a.id === target.id);
    if (idx < 0) return { timeline, deltaSec: 0, didChange: false };
    const ac = nextAudioClips[idx];
    const isLoopable = ac.loop && (ac.track === 'bgm' || ac.track === 'sfx');
    oldStart = ac.startSec;
    const oldDur = getAudioClipTimelineDuration(ac);
    oldEnd = oldStart + oldDur;

    if (isLoopable) {
      const newDur = Math.max(0.3, Number((target.durationSec ?? oldDur).toFixed(2)));
      const trimStart =
        target.trimStartSec !== undefined
          ? Number(Math.max(0, Math.min(ac.trimEndSec - 0.2, target.trimStartSec)).toFixed(2))
          : ac.trimStartSec;
      delta = Number((newDur - oldDur).toFixed(2));
      nextAudioClips[idx] = {
        ...ac,
        trimStartSec: trimStart,
        durationSec: newDur,
      };
    } else {
      const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
      const sourceDur = Math.max(0.2, ac.sourceDurationSec || ac.trimEndSec || 1);
      let trimStart = target.trimStartSec !== undefined ? target.trimStartSec : ac.trimStartSec;
      let trimEnd = target.trimEndSec !== undefined ? target.trimEndSec : ac.trimEndSec;
      if (target.trimStartSec === undefined && target.trimEndSec === undefined && target.durationSec !== undefined) {
        const wantSrcDur = Math.max(0.2 * speed, Math.min(sourceDur, target.durationSec * speed));
        trimEnd = Math.min(sourceDur, trimStart + wantSrcDur);
        if (trimEnd - trimStart < wantSrcDur) {
          trimStart = Math.max(0, trimEnd - wantSrcDur);
        }
      }
      trimStart = Number(Math.max(0, Math.min(sourceDur - 0.2 * speed, trimStart)).toFixed(2));
      trimEnd = Number(Math.max(trimStart + 0.2 * speed, Math.min(sourceDur, trimEnd)).toFixed(2));
      const newDur = Math.max(0.2, (trimEnd - trimStart) / speed);
      delta = Number((newDur - oldDur).toFixed(2));
      nextAudioClips[idx] = {
        ...ac,
        trimStartSec: trimStart,
        trimEndSec: trimEnd,
        durationSec: undefined,
      };
    }
  } else if (target.kind === 'pip') {
    const idx = nextPipClips.findIndex((p) => p.id === target.id);
    if (idx < 0) return { timeline, deltaSec: 0, didChange: false };
    const pip = nextPipClips[idx];
    oldStart = pip.startSec;
    oldEnd = pip.startSec + pip.durationSec;
    const oldDur = pip.durationSec;

    if (pip.kind === 'video') {
      const sourceDur = Math.max(0.2, pip.sourceDurationSec || pip.trimEndSec || 1);
      let trimStart = target.trimStartSec !== undefined ? target.trimStartSec : pip.trimStartSec;
      let trimEnd = target.trimEndSec !== undefined ? target.trimEndSec : pip.trimEndSec;
      if (target.trimStartSec === undefined && target.trimEndSec === undefined && target.durationSec !== undefined) {
        const wantDur = Math.max(0.2, Math.min(sourceDur, target.durationSec));
        trimEnd = Math.min(sourceDur, trimStart + wantDur);
        if (trimEnd - trimStart < wantDur) {
          trimStart = Math.max(0, trimEnd - wantDur);
        }
      }
      trimStart = Number(Math.max(0, Math.min(sourceDur - 0.2, trimStart)).toFixed(2));
      trimEnd = Number(Math.max(trimStart + 0.2, Math.min(sourceDur, trimEnd)).toFixed(2));
      const newDur = Number(Math.max(0.2, trimEnd - trimStart).toFixed(2));
      delta = Number((newDur - oldDur).toFixed(2));
      nextPipClips[idx] = {
        ...pip,
        trimStartSec: trimStart,
        trimEndSec: trimEnd,
        durationSec: newDur,
      };
    } else {
      const newDur = Number(Math.max(0.2, target.durationSec ?? oldDur).toFixed(2));
      delta = Number((newDur - oldDur).toFixed(2));
      nextPipClips[idx] = {
        ...pip,
        durationSec: newDur,
      };
    }
  } else if (target.kind === 'subtitle') {
    const idx = nextSubtitles.findIndex((s) => s.id === target.id);
    if (idx < 0) return { timeline, deltaSec: 0, didChange: false };
    const sub = nextSubtitles[idx];
    oldStart = sub.startSec;
    oldEnd = sub.endSec;
    const oldDur = Math.max(0.25, oldEnd - oldStart);
    const newDur = Number(Math.max(0.25, target.durationSec ?? oldDur).toFixed(2));
    delta = Number((newDur - oldDur).toFixed(2));
    nextSubtitles[idx] = {
      ...sub,
      endSec: Number((oldStart + newDur).toFixed(2)),
    };
  } else if (target.kind === 'text') {
    const idx = nextTextOverlays.findIndex((t) => t.id === target.id);
    if (idx < 0) return { timeline, deltaSec: 0, didChange: false };
    const txt = nextTextOverlays[idx];
    oldStart = txt.startSec;
    oldEnd = txt.endSec;
    const oldDur = Math.max(0.25, oldEnd - oldStart);
    const newDur = Number(Math.max(0.25, target.durationSec ?? oldDur).toFixed(2));
    delta = Number((newDur - oldDur).toFixed(2));
    nextTextOverlays[idx] = {
      ...txt,
      endSec: Number((oldStart + newDur).toFixed(2)),
    };
  }

  // Ripple-shift all other tracks' items to the right of oldEnd by delta
  if (Math.abs(delta) > 0.001) {
    if (target.kind !== 'video') {
      for (let i = 0; i < windowsBefore.length; i++) {
        const w = windowsBefore[i];
        if (w.timelineStartSec >= oldEnd - 0.02) {
          nextVideoClips[i] = {
            ...nextVideoClips[i],
            startSec: Number(Math.max(0, w.timelineStartSec + delta).toFixed(2)),
          };
        }
      }
    }

    nextPipClips = nextPipClips.map((p) => {
      if (target.kind === 'pip' && p.id === target.id) return p;
      if (p.startSec >= oldEnd - 0.02) {
        return { ...p, startSec: Number(Math.max(0, p.startSec + delta).toFixed(2)) };
      }
      return p;
    });

    nextAudioClips = nextAudioClips.map((a) => {
      if (target.kind === 'audio' && a.id === target.id) return a;
      if (a.startSec >= oldEnd - 0.02) {
        return { ...a, startSec: Number(Math.max(0, a.startSec + delta).toFixed(2)) };
      }
      return a;
    });

    nextSubtitles = nextSubtitles.map((s) => {
      if (target.kind === 'subtitle' && s.id === target.id) return s;
      if (s.startSec >= oldEnd - 0.02) {
        const shift = Math.max(-s.startSec, delta);
        return {
          ...s,
          startSec: Number((s.startSec + shift).toFixed(2)),
          endSec: Number(Math.max(s.startSec + shift + 0.25, s.endSec + shift).toFixed(2)),
          words: (s.words || []).map((w) => ({
            ...w,
            startSec: Number(Math.max(0, w.startSec + shift).toFixed(2)),
            endSec: Number(Math.max(0.05, w.endSec + shift).toFixed(2)),
          })),
        };
      }
      return s;
    });

    nextTextOverlays = nextTextOverlays.map((t) => {
      if (target.kind === 'text' && t.id === target.id) return t;
      if (t.startSec >= oldEnd - 0.02) {
        const shift = Math.max(-t.startSec, delta);
        return {
          ...t,
          startSec: Number((t.startSec + shift).toFixed(2)),
          endSec: Number(Math.max(t.startSec + shift + 0.25, t.endSec + shift).toFixed(2)),
        };
      }
      return t;
    });
  }

  const nextAiDisclosure =
    Math.abs(delta) > 0.001 &&
    timeline.aiDisclosure &&
    timeline.aiDisclosure.startSec >= oldEnd - 0.02
      ? {
          ...timeline.aiDisclosure,
          startSec: Number(Math.max(0, timeline.aiDisclosure.startSec + delta).toFixed(2)),
        }
      : timeline.aiDisclosure;

  const didChange =
    Math.abs(delta) > 0.001 ||
    target.trimStartSec !== undefined ||
    target.trimEndSec !== undefined;

  return {
    timeline: {
      ...timeline,
      videoClips: nextVideoClips,
      pipClips: nextPipClips,
      audioClips: nextAudioClips,
      subtitles: nextSubtitles,
      textOverlays: nextTextOverlays,
      aiDisclosure: nextAiDisclosure,
    },
    deltaSec: delta,
    didChange,
  };
}

/**
 * Patch a VideoClip on V1 and shift all subsequent V1 clips with explicit `startSec`
 * by the target clip's timeline-end delta so every clip to the right on V1 moves together
 * without creating phantom gaps or collapsing intentional gaps.
 */
export function updateVideoClipWithRipple(
  videoClips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
  patch: Partial<VideoClip>,
): VideoClip[] {
  const idx = videoClips.findIndex((c) => c.id === clipId);
  if (idx < 0) return videoClips;

  const affectsLengthOrPosition =
    patch.trimStartSec !== undefined ||
    patch.trimEndSec !== undefined ||
    patch.speed !== undefined ||
    patch.startSec !== undefined;

  const updated = videoClips.map((c, i) => (i === idx ? { ...c, ...patch } : c));
  if (!affectsLengthOrPosition) return updated;

  const windowsBefore = computeClipWindows(videoClips, transitions);
  const windowsAfter = computeClipWindows(updated, transitions);
  const beforeWin = windowsBefore[idx];
  const afterWin = windowsAfter[idx];
  if (!beforeWin || !afterWin) return updated;

  const delta = Number((afterWin.timelineEndSec - beforeWin.timelineEndSec).toFixed(3));
  const epsilon = patch.startSec !== undefined ? 0.02 : 0.005;
  if (Math.abs(delta) <= epsilon) return updated;

  return updated.map((c, i) => {
    if (i <= idx) return c;
    if (typeof c.startSec !== 'number' || !Number.isFinite(c.startSec)) return c;
    const prevStart = windowsBefore[i]?.timelineStartSec ?? c.startSec;
    return {
      ...c,
      startSec: Number(Math.max(0, prevStart + delta).toFixed(2)),
    };
  });
}

/**
 * Patch a VideoClip on V1 without moving any other clip on V1.
 * When the target clip's right edge shrinks, pins the immediately following clip's
 * `startSec` to its pre-edit timeline start so it stays in place instead of sliding left.
 */
export function updateVideoClipWithoutRipple(
  videoClips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
  patch: Partial<VideoClip>,
): VideoClip[] {
  const idx = videoClips.findIndex((c) => c.id === clipId);
  if (idx < 0) return videoClips;

  const windowsBefore = computeClipWindows(videoClips, transitions);
  const updated = videoClips.map((c, i) => (i === idx ? { ...c, ...patch } : c));
  const nextIdx = idx + 1;
  if (nextIdx >= updated.length) return updated;

  const beforeWin = windowsBefore[idx];
  const nextBeforeWin = windowsBefore[nextIdx];
  const afterWin = computeClipWindows(updated, transitions)[idx];
  if (!beforeWin || !nextBeforeWin || !afterWin) return updated;

  if (afterWin.timelineEndSec < beforeWin.timelineEndSec - 0.005) {
    const nextClip = updated[nextIdx];
    const hasExplicitStart =
      typeof nextClip.startSec === 'number' && Number.isFinite(nextClip.startSec);
    if (!hasExplicitStart || nextClip.startSec! < nextBeforeWin.timelineStartSec - 0.01) {
      updated[nextIdx] = {
        ...nextClip,
        startSec: Number(nextBeforeWin.timelineStartSec.toFixed(2)),
      };
    }
  }

  return updated;
}

/**
 * Keep T1 subtitles in sync when a V1 clip's trim/speed/position is updated.
 * - Subtitles inside the edited clip remap with its internal trimStart/speed change.
 * - When `rippleRight` is true, subtitles to the right of the clip's old end shift by its end delta.
 */
export function syncSubtitlesForVideoClipUpdate(
  subtitles: SubtitleSegment[],
  beforeVideoClips: VideoClip[],
  afterVideoClips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
  rippleRight: boolean,
): SubtitleSegment[] {
  if (subtitles.length === 0) return subtitles;
  const idx = beforeVideoClips.findIndex((c) => c.id === clipId);
  if (idx < 0 || idx >= afterVideoClips.length) return subtitles;

  const beforeClip = beforeVideoClips[idx];
  const afterClip = afterVideoClips[idx];
  const windowsBefore = computeClipWindows(beforeVideoClips, transitions);
  const windowsAfter = computeClipWindows(afterVideoClips, transitions);
  const beforeWin = windowsBefore[idx];
  const afterWin = windowsAfter[idx];
  if (!beforeWin || !afterWin) return subtitles;

  const delta = Number((afterWin.timelineEndSec - beforeWin.timelineEndSec).toFixed(3));
  const beforeSpeed = Math.min(2.0, Math.max(0.5, beforeClip.speed || 1));
  const afterSpeed = Math.min(2.0, Math.max(0.5, afterClip.speed || 1));

  const internalChanged =
    Math.abs(beforeSpeed - afterSpeed) > 0.001 ||
    Math.abs(
      afterWin.timelineStartSec -
        beforeWin.timelineStartSec -
        (afterClip.trimStartSec - beforeClip.trimStartSec) / afterSpeed,
    ) > 0.005;

  const shouldShiftRight = rippleRight && Math.abs(delta) > 0.005;
  if (!internalChanged && !shouldShiftRight) return subtitles;

  const mapInternalTime = (t: number): number => {
    const srcT = beforeClip.trimStartSec + (t - beforeWin.timelineStartSec) * beforeSpeed;
    return afterWin.timelineStartSec + (srcT - afterClip.trimStartSec) / afterSpeed;
  };

  return subtitles.map((sub) => {
    if (sub.startSec >= beforeWin.timelineEndSec - 0.02) {
      if (!shouldShiftRight) return sub;
      const shift = Math.max(-sub.startSec, delta);
      return {
        ...sub,
        startSec: Number((sub.startSec + shift).toFixed(2)),
        endSec: Number(Math.max(sub.startSec + shift + 0.1, sub.endSec + shift).toFixed(2)),
        words: (sub.words || []).map((w) => ({
          ...w,
          startSec: Number(Math.max(0, w.startSec + shift).toFixed(2)),
          endSec: Number(Math.max(0.05, w.endSec + shift).toFixed(2)),
        })),
      };
    }

    if (internalChanged && sub.startSec >= beforeWin.timelineStartSec - 0.02) {
      const nextStart = Number(Math.max(0, mapInternalTime(sub.startSec)).toFixed(2));
      const nextEnd = Number(Math.max(nextStart + 0.1, mapInternalTime(sub.endSec)).toFixed(2));
      return {
        ...sub,
        startSec: nextStart,
        endSec: nextEnd,
        words: (sub.words || []).map((w) => {
          const ws = Number(Math.max(0, mapInternalTime(w.startSec)).toFixed(2));
          const we = Number(Math.max(ws + 0.05, mapInternalTime(w.endSec)).toFixed(2));
          return { ...w, startSec: ws, endSec: we };
        }),
      };
    }

    return sub;
  });
}

export interface SelectedTimelineItemsRef {
  clipIds?: string[];
  videoAudioClipId?: string | null;
  pipIds?: string[];
  audioIds?: string[];
  subtitleIds?: string[];
  textIds?: string[];
  aiDisclosure?: boolean;
}

export function getSelectedTimelineItemsBounds(
  timeline: TimelineState,
  selection: SelectedTimelineItemsRef,
): { startSec: number; endSec: number } | null {
  let minStart = Infinity;
  let maxEnd = -Infinity;
  const include = (start: number, end: number) => {
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    if (start < minStart) minStart = start;
    if (end > maxEnd) maxEnd = end;
  };

  const clipIdSet = new Set(selection.clipIds ?? []);
  if (selection.videoAudioClipId) clipIdSet.add(selection.videoAudioClipId);
  if (clipIdSet.size > 0) {
    const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
    for (const w of windows) {
      if (clipIdSet.has(w.clip.id)) {
        include(w.timelineStartSec, w.timelineEndSec);
      }
    }
  }

  const pipIdSet = new Set(selection.pipIds ?? []);
  if (pipIdSet.size > 0) {
    for (const pip of timeline.pipClips ?? []) {
      if (pipIdSet.has(pip.id)) {
        include(pip.startSec, pip.startSec + Math.max(0.2, pip.durationSec));
      }
    }
  }

  const audioIdSet = new Set(selection.audioIds ?? []);
  if (audioIdSet.size > 0) {
    const totalDur = computeTotalTimelineDuration(timeline);
    for (const ac of timeline.audioClips) {
      if (audioIdSet.has(ac.id)) {
        include(ac.startSec, ac.startSec + getAudioClipTimelineDuration(ac, totalDur));
      }
    }
  }

  const subIdSet = new Set(selection.subtitleIds ?? []);
  if (subIdSet.size > 0) {
    for (const sub of timeline.subtitles) {
      if (subIdSet.has(sub.id)) {
        include(sub.startSec, sub.endSec);
      }
    }
  }

  const textIdSet = new Set(selection.textIds ?? []);
  if (textIdSet.size > 0) {
    for (const txt of timeline.textOverlays) {
      if (textIdSet.has(txt.id)) {
        include(txt.startSec, txt.endSec);
      }
    }
  }

  if (selection.aiDisclosure) {
    const ai = resolveAiDisclosure(timeline);
    if (ai.enabled) {
      include(ai.startSec, ai.startSec + Math.max(0.2, ai.durationSec));
    }
  }

  if (!Number.isFinite(minStart) || !Number.isFinite(maxEnd)) return null;
  return { startSec: Math.max(0, minStart), endSec: Math.max(0, maxEnd) };
}

/**
 * Apply, update, or remove a transition after `afterClipId` and ripple-shift
 * all clips/items to the right across every track (V1, V2 PiP, audio, subtitles,
 * text overlays, AI disclosure) by the resulting overlap delta.
 */
export function applyVideoTransitionWithRipple(
  timeline: TimelineState,
  afterClipId: string,
  type: TransitionType,
  durationSec = 1,
  transitionId = 'trans',
): TimelineState {
  const nextTransitions: Record<string, TransitionItem> = { ...timeline.transitions };
  if (type === 'none') {
    delete nextTransitions[afterClipId];
  } else {
    nextTransitions[afterClipId] = {
      id: nextTransitions[afterClipId]?.id || transitionId,
      afterClipId,
      type,
      durationSec: Math.max(0.2, Math.min(1.5, durationSec)),
    };
  }

  const leftIdx = timeline.videoClips.findIndex((c) => c.id === afterClipId);
  if (leftIdx < 0 || leftIdx >= timeline.videoClips.length - 1) {
    return { ...timeline, transitions: nextTransitions };
  }

  const windowsBefore = computeClipWindows(timeline.videoClips, timeline.transitions);
  const leftWinBefore = windowsBefore[leftIdx];
  const rightWinBefore = windowsBefore[leftIdx + 1];
  if (!leftWinBefore || !rightWinBefore) {
    return { ...timeline, transitions: nextTransitions };
  }

  // If there is an intentional gap between leftClip and rightClip, transition overlap does not apply.
  if (rightWinBefore.timelineStartSec > leftWinBefore.timelineEndSec + 0.02) {
    return { ...timeline, transitions: nextTransitions };
  }

  const overlapAfter = getEffectiveTransitionDuration(
    leftWinBefore.effectiveDurationSec,
    rightWinBefore.effectiveDurationSec,
    nextTransitions[afterClipId],
  );
  const rightStartAfter = Math.max(0, leftWinBefore.timelineEndSec - overlapAfter);
  const delta = Number((rightStartAfter - rightWinBefore.timelineStartSec).toFixed(3));
  if (Math.abs(delta) <= 0.001) {
    return { ...timeline, transitions: nextTransitions };
  }

  const pivotSec = rightWinBefore.timelineStartSec;

  const nextVideoClips = timeline.videoClips.map((c, i) => {
    if (i <= leftIdx) return c;
    if (typeof c.startSec !== 'number' || !Number.isFinite(c.startSec)) return c;
    const prevStart = windowsBefore[i]?.timelineStartSec ?? c.startSec;
    return {
      ...c,
      startSec: Number(Math.max(0, prevStart + delta).toFixed(2)),
    };
  });

  const nextPipClips = (timeline.pipClips ?? []).map((p) => {
    if (p.startSec >= pivotSec - 0.02) {
      const shift = Math.max(-p.startSec, delta);
      return { ...p, startSec: Number((p.startSec + shift).toFixed(2)) };
    }
    return p;
  });

  const nextAudioClips = timeline.audioClips.map((a) => {
    if (a.startSec >= pivotSec - 0.02) {
      const shift = Math.max(-a.startSec, delta);
      return { ...a, startSec: Number((a.startSec + shift).toFixed(2)) };
    }
    return a;
  });

  const nextSubtitles = timeline.subtitles.map((s) => {
    if (s.startSec >= pivotSec - 0.02) {
      const shift = Math.max(-s.startSec, delta);
      return {
        ...s,
        startSec: Number((s.startSec + shift).toFixed(2)),
        endSec: Number(Math.max(s.startSec + shift + 0.1, s.endSec + shift).toFixed(2)),
        words: (s.words || []).map((w) => ({
          ...w,
          startSec: Number(Math.max(0, w.startSec + shift).toFixed(2)),
          endSec: Number(Math.max(0.05, w.endSec + shift).toFixed(2)),
        })),
      };
    }
    return s;
  });

  const nextTextOverlays = timeline.textOverlays.map((t) => {
    if (t.startSec >= pivotSec - 0.02) {
      const shift = Math.max(-t.startSec, delta);
      return {
        ...t,
        startSec: Number((t.startSec + shift).toFixed(2)),
        endSec: Number(Math.max(t.startSec + shift + 0.1, t.endSec + shift).toFixed(2)),
      };
    }
    return t;
  });

  const nextAiDisclosure =
    timeline.aiDisclosure && timeline.aiDisclosure.startSec >= pivotSec - 0.02
      ? {
          ...timeline.aiDisclosure,
          startSec: Number(Math.max(0, timeline.aiDisclosure.startSec + delta).toFixed(2)),
        }
      : timeline.aiDisclosure;

  return {
    ...timeline,
    videoClips: nextVideoClips,
    transitions: nextTransitions,
    pipClips: nextPipClips,
    audioClips: nextAudioClips,
    subtitles: nextSubtitles,
    textOverlays: nextTextOverlays,
    aiDisclosure: nextAiDisclosure,
  };
}

/**
 * Shift subtitles linked to video clips (`sourceClipId`) whenever those clips'
 * timeline positions change (e.g. reorder, gap delete, ripple delete, insert).
 */
export function syncLinkedSubtitlesForClipWindows(
  subtitles: SubtitleSegment[],
  beforeVideoClips: VideoClip[],
  beforeTransitions: Record<string, TransitionItem>,
  afterVideoClips: VideoClip[],
  afterTransitions: Record<string, TransitionItem>,
): SubtitleSegment[] {
  if (subtitles.length === 0) return subtitles;
  const hasLinked = subtitles.some((s) => Boolean(s.sourceClipId) && s.sourceClipKind !== 'audio');
  if (!hasLinked) return subtitles;

  const beforeWins = computeClipWindows(beforeVideoClips, beforeTransitions);
  const afterWins = computeClipWindows(afterVideoClips, afterTransitions);
  const beforeStartById = new Map<string, number>();
  for (const w of beforeWins) {
    beforeStartById.set(w.clip.id, w.timelineStartSec);
  }

  const deltaByClipId = new Map<string, number>();
  for (const w of afterWins) {
    const prevStart = beforeStartById.get(w.clip.id);
    if (prevStart === undefined) continue;
    const delta = Number((w.timelineStartSec - prevStart).toFixed(3));
    if (Math.abs(delta) > 0.001) {
      deltaByClipId.set(w.clip.id, delta);
    }
  }
  if (deltaByClipId.size === 0) return subtitles;

  return subtitles.map((sub) => {
    if (!sub.sourceClipId || sub.sourceClipKind === 'audio') return sub;
    const delta = deltaByClipId.get(sub.sourceClipId);
    if (delta === undefined) return sub;
    const shift = Math.max(-sub.startSec, delta);
    return {
      ...sub,
      startSec: Number((sub.startSec + shift).toFixed(2)),
      endSec: Number(Math.max(sub.startSec + shift + 0.1, sub.endSec + shift).toFixed(2)),
      words: (sub.words || []).map((w) => ({
        ...w,
        startSec: Number(Math.max(0, w.startSec + shift).toFixed(2)),
        endSec: Number(Math.max(0.05, w.endSec + shift).toFixed(2)),
      })),
    };
  });
}

/**
 * Re-link subtitles belonging to the second half of a split video clip
 * so moving the second half later keeps its subtitles in sync.
 */
export function relinkSubtitlesAfterVideoSplit(
  subtitles: SubtitleSegment[],
  originalClipId: string,
  secondHalfClipId: string,
  splitTimeSec: number,
): SubtitleSegment[] {
  if (subtitles.length === 0) return subtitles;
  let changed = false;
  const next = subtitles.map((sub) => {
    if (sub.sourceClipId !== originalClipId || sub.sourceClipKind === 'audio') return sub;
    const mid = (sub.startSec + sub.endSec) / 2;
    if (sub.startSec >= splitTimeSec - 0.02 || mid >= splitTimeSec) {
      changed = true;
      return { ...sub, sourceClipId: secondHalfClipId };
    }
    return sub;
  });
  return changed ? next : subtitles;
}

/**
 * Place (move/reorder) a video clip so its timeline start aligns near `targetStartSec`,
 * preserving gaps when placed past the previous clip's end.
 */
export function placeVideoClipAtTime(
  clips: VideoClip[],
  transitions: Record<string, TransitionItem>,
  clipId: string,
  targetStartSec: number,
): VideoClip[] {
  const targetClip = clips.find((c) => c.id === clipId);
  if (!targetClip) return clips;

  const others = clips.filter((c) => c.id !== clipId);
  const otherWindows = computeClipWindows(others, transitions);

  let insertIdx = otherWindows.length;
  for (let i = 0; i < otherWindows.length; i++) {
    const mid = (otherWindows[i].timelineStartSec + otherWindows[i].timelineEndSec) / 2;
    if (targetStartSec < mid) {
      insertIdx = i;
      break;
    }
  }

  const prevEnd = insertIdx > 0 ? otherWindows[insertIdx - 1].timelineEndSec : 0;
  const clampedTarget = Math.max(0, Number(targetStartSec.toFixed(2)));
  const nextStartSec =
    insertIdx === 0
      ? clampedTarget > 0.02
        ? clampedTarget
        : undefined
      : clampedTarget > prevEnd + 0.02
        ? clampedTarget
        : undefined;

  const nextClips = [...others];
  nextClips.splice(insertIdx, 0, {
    ...targetClip,
    startSec: nextStartSec,
  });
  return nextClips;
}
