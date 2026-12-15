import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, RotateCcw, X } from 'lucide-react';
import {
  computeClipWindows,
  formatTimecode,
  getAudioClipTimelineDuration,
  type ResizableTimelineItemKind,
  type RippleResizeTarget,
} from '../../shared/timelineUtils';
import type { TimelineState } from '../../shared/types';
import { useDraggableModal } from '../utils/useDraggableModal';
import { AudioWaveform } from './AudioWaveform';

interface TimelineItemDurationModalProps {
  open: boolean;
  timeline: TimelineState;
  target: { kind: ResizableTimelineItemKind; id: string } | null;
  onClose: () => void;
  onApply: (resizeTarget: RippleResizeTarget) => void;
}

interface ResolvedItemInfo {
  label: string;
  badge: string;
  accentClass: string;
  barBgClass: string;
  barBorderClass: string;
  timelineStartSec: number;
  origDurationSec: number;
  minDurationSec: number;
  hasSourceBounds: boolean;
  sourceDurationSec: number;
  speed: number;
  origTrimStartSec: number;
  origTrimEndSec: number;
  audioFilePath?: string;
  audioVolume?: number;
  audioLoop?: boolean;
}

function resolveItemInfo(
  timeline: TimelineState,
  target: { kind: ResizableTimelineItemKind; id: string } | null,
): ResolvedItemInfo | null {
  if (!target) return null;

  if (target.kind === 'video') {
    const windows = computeClipWindows(timeline.videoClips, timeline.transitions);
    const win = windows.find((w) => w.clip.id === target.id);
    if (!win) return null;
    const speed = Math.min(2.0, Math.max(0.5, win.clip.speed || 1));
    const sourceDur = Math.max(0.2, win.clip.sourceDurationSec || win.clip.trimEndSec || 1);
    return {
      label: win.clip.name,
      badge: 'V1 영상',
      accentClass: 'text-sky-300',
      barBgClass: 'bg-sky-600/45',
      barBorderClass: 'border-sky-300',
      timelineStartSec: win.timelineStartSec,
      origDurationSec: Number(win.effectiveDurationSec.toFixed(2)),
      minDurationSec: 0.2,
      hasSourceBounds: true,
      sourceDurationSec: sourceDur,
      speed,
      origTrimStartSec: win.clip.trimStartSec,
      origTrimEndSec: win.clip.trimEndSec,
    };
  }

  if (target.kind === 'audio') {
    const ac = timeline.audioClips.find((a) => a.id === target.id);
    if (!ac) return null;
    const isLoopable = ac.loop && (ac.track === 'bgm' || ac.track === 'sfx');
    const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
    const origDur = Number(getAudioClipTimelineDuration(ac).toFixed(2));
    const trackBadge =
      ac.track === 'video'
        ? 'A1 영상 오디오'
        : ac.track === 'tts'
          ? 'A2 TTS'
          : ac.track === 'bgm'
            ? 'A3 배경음악'
            : 'A4 효과음';
    return {
      label: ac.name,
      badge: trackBadge,
      accentClass: 'text-emerald-300',
      barBgClass: 'bg-emerald-700/45',
      barBorderClass: 'border-emerald-300',
      timelineStartSec: ac.startSec,
      origDurationSec: origDur,
      minDurationSec: isLoopable ? 0.3 : 0.2,
      hasSourceBounds: !isLoopable,
      sourceDurationSec: Math.max(0.2, ac.sourceDurationSec || ac.trimEndSec || 1),
      speed,
      origTrimStartSec: ac.trimStartSec,
      origTrimEndSec: ac.trimEndSec,
      audioFilePath: ac.filePath,
      audioVolume: ac.volume,
      audioLoop: ac.loop,
    };
  }

  if (target.kind === 'pip') {
    const pip = (timeline.pipClips ?? []).find((p) => p.id === target.id);
    if (!pip) return null;
    const isVideo = pip.kind === 'video';
    return {
      label: pip.name,
      badge: 'V2 PIP',
      accentClass: 'text-fuchsia-300',
      barBgClass: 'bg-fuchsia-600/45',
      barBorderClass: 'border-fuchsia-300',
      timelineStartSec: pip.startSec,
      origDurationSec: Number(pip.durationSec.toFixed(2)),
      minDurationSec: 0.2,
      hasSourceBounds: isVideo,
      sourceDurationSec: Math.max(0.2, pip.sourceDurationSec || pip.trimEndSec || 1),
      speed: 1,
      origTrimStartSec: pip.trimStartSec,
      origTrimEndSec: pip.trimEndSec,
    };
  }

  if (target.kind === 'subtitle') {
    const sub = timeline.subtitles.find((s) => s.id === target.id);
    if (!sub) return null;
    const origDur = Number(Math.max(0.25, sub.endSec - sub.startSec).toFixed(2));
    return {
      label: sub.text || '자막',
      badge: 'T1 자막',
      accentClass: 'text-amber-300',
      barBgClass: 'bg-amber-500/45',
      barBorderClass: 'border-amber-200',
      timelineStartSec: sub.startSec,
      origDurationSec: origDur,
      minDurationSec: 0.25,
      hasSourceBounds: false,
      sourceDurationSec: origDur,
      speed: 1,
      origTrimStartSec: 0,
      origTrimEndSec: origDur,
    };
  }

  const txt = timeline.textOverlays.find((t) => t.id === target.id);
  if (!txt) return null;
  const origDur = Number(Math.max(0.25, txt.endSec - txt.startSec).toFixed(2));
  return {
    label: txt.text || '글자',
    badge: 'T2 글자',
    accentClass: 'text-cyan-300',
    barBgClass: 'bg-cyan-600/45',
    barBorderClass: 'border-cyan-200',
    timelineStartSec: txt.startSec,
    origDurationSec: origDur,
    minDurationSec: 0.25,
    hasSourceBounds: false,
    sourceDurationSec: origDur,
    speed: 1,
    origTrimStartSec: 0,
    origTrimEndSec: origDur,
  };
}

export const TimelineItemDurationModal: React.FC<TimelineItemDurationModalProps> = ({
  open,
  timeline,
  target,
  onClose,
  onApply,
}) => {
  const info = useMemo(() => resolveItemInfo(timeline, target), [timeline, target]);
  const { dragProps, isDragging } = useDraggableModal(open);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(1);
  const [durationSec, setDurationSec] = useState(1);
  const [durationDraft, setDurationDraft] = useState('1.00');
  const [activeEdge, setActiveEdge] = useState<'left' | 'right'>('right');

  useEffect(() => {
    if (!open || !info) return;
    setTrimStartSec(info.origTrimStartSec);
    setTrimEndSec(info.origTrimEndSec);
    setDurationSec(info.origDurationSec);
    setDurationDraft(info.origDurationSec.toFixed(2));
    setActiveEdge('right');
  }, [open, target?.kind, target?.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !target || !info) return null;

  const maxTimelineDur = info.hasSourceBounds
    ? Number((info.sourceDurationSec / info.speed).toFixed(2))
    : Math.max(600, info.origDurationSec * 4);

  const viewSpanSec = info.hasSourceBounds
    ? Math.max(0.5, info.sourceDurationSec / info.speed)
    : Math.max(4, durationSec * 1.35, info.origDurationSec * 1.35);

  const applyTrimBounds = (nextStart: number, nextEnd: number) => {
    const minSrcSpan = info.minDurationSec * info.speed;
    const clampedStart = Number(
      Math.max(0, Math.min(info.sourceDurationSec - minSrcSpan, nextStart)).toFixed(2),
    );
    const clampedEnd = Number(
      Math.max(clampedStart + minSrcSpan, Math.min(info.sourceDurationSec, nextEnd)).toFixed(2),
    );
    const nextDur = Number(Math.max(info.minDurationSec, (clampedEnd - clampedStart) / info.speed).toFixed(2));
    setTrimStartSec(clampedStart);
    setTrimEndSec(clampedEnd);
    setDurationSec(nextDur);
    setDurationDraft(nextDur.toFixed(2));
  };

  const applyTotalDuration = (rawDur: number) => {
    const clamped = Number(
      Math.max(info.minDurationSec, Math.min(maxTimelineDur, rawDur)).toFixed(2),
    );
    if (info.hasSourceBounds) {
      const wantSrcDur = clamped * info.speed;
      let nextEnd = Math.min(info.sourceDurationSec, trimStartSec + wantSrcDur);
      let nextStart = trimStartSec;
      if (nextEnd - nextStart < wantSrcDur - 0.001) {
        nextStart = Math.max(0, nextEnd - wantSrcDur);
      }
      setTrimStartSec(Number(nextStart.toFixed(2)));
      setTrimEndSec(Number(nextEnd.toFixed(2)));
    }
    setDurationSec(clamped);
    setDurationDraft(clamped.toFixed(2));
  };

  const nudgeActiveEdge = (deltaSec: number) => {
    if (info.hasSourceBounds) {
      if (activeEdge === 'left') {
        applyTrimBounds(trimStartSec + deltaSec * info.speed, trimEndSec);
      } else {
        applyTrimBounds(trimStartSec, trimEndSec + deltaSec * info.speed);
      }
    } else {
      // For unbounded items (subtitle, text, image pip, looping bgm/sfx):
      // Left handle inward (+delta) shortens, outward (-delta) lengthens;
      // Right handle outward (+delta) lengthens, inward (-delta) shortens.
      const durDelta = activeEdge === 'left' ? -deltaSec : deltaSec;
      applyTotalDuration(durationSec + durDelta);
    }
  };

  const startEdgeDrag = (e: React.MouseEvent, edge: 'left' | 'right') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setActiveEdge(edge);

    const trackEl = trackRef.current;
    if (!trackEl) return;
    const trackWidth = Math.max(120, trackEl.getBoundingClientRect().width);
    const startX = e.clientX;
    const origStart = trimStartSec;
    const origEnd = trimEndSec;
    const origDur = durationSec;
    const spanAtDragStart = viewSpanSec;

    const onMove = (mv: MouseEvent) => {
      const dxPx = mv.clientX - startX;
      const dxSec = (dxPx / trackWidth) * spanAtDragStart;
      if (info.hasSourceBounds) {
        if (edge === 'left') {
          applyTrimBounds(origStart + dxSec * info.speed, origEnd);
        } else {
          applyTrimBounds(origStart, origEnd + dxSec * info.speed);
        }
      } else {
        const durDelta = edge === 'left' ? -dxSec : dxSec;
        applyTotalDuration(origDur + durDelta);
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const leftPct = info.hasSourceBounds
    ? Math.max(0, Math.min(100, ((trimStartSec / info.speed) / viewSpanSec) * 100))
    : 0;
  const widthPct = info.hasSourceBounds
    ? Math.max(2, Math.min(100 - leftPct, (durationSec / viewSpanSec) * 100))
    : Math.max(4, Math.min(100, (durationSec / viewSpanSec) * 100));

  const deltaSec = Number((durationSec - info.origDurationSec).toFixed(2));

  const tickCount = 5;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => (viewSpanSec * i) / tickCount);

  const handleSubmit = () => {
    const parsed = Number.parseFloat(durationDraft.trim());
    let finalTrimStart = trimStartSec;
    let finalTrimEnd = trimEndSec;
    let finalDur = durationSec;
    if (Number.isFinite(parsed) && Math.abs(parsed - durationSec) > 0.005) {
      finalDur = Number(Math.max(info.minDurationSec, Math.min(maxTimelineDur, parsed)).toFixed(2));
      if (info.hasSourceBounds) {
        const wantSrc = finalDur * info.speed;
        finalTrimEnd = Math.min(info.sourceDurationSec, finalTrimStart + wantSrc);
        if (finalTrimEnd - finalTrimStart < wantSrc - 0.001) {
          finalTrimStart = Math.max(0, finalTrimEnd - wantSrc);
        }
      }
    }

    onApply({
      kind: target.kind,
      id: target.id,
      ...(info.hasSourceBounds
        ? {
            trimStartSec: Number(finalTrimStart.toFixed(2)),
            trimEndSec: Number(finalTrimEnd.toFixed(2)),
            durationSec: finalDur,
          }
        : {
            durationSec: finalDur,
          }),
    });
    onClose();
  };

  return (
    <div
      onMouseDown={onClose}
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        {...dragProps}
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className={`w-4 h-4 shrink-0 ${info.accentClass}`} />
            <h3 className="text-sm font-bold text-white truncate">시간 / 길이 조절</h3>
            <span className="px-2 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-300 shrink-0">
              {info.badge}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-200 truncate">{info.label}</span>
            <span className="text-zinc-400 font-mono shrink-0">
              타임라인 위치: {formatTimecode(info.timelineStartSec)} ~{' '}
              {formatTimecode(info.timelineStartSec + durationSec)}
            </span>
          </div>

          {/* Single-item Mini Timeline Preview */}
          <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3.5 space-y-2">
            {/* Mini Ruler */}
            <div className="relative h-4 flex items-center justify-between text-[10px] font-mono text-zinc-500 select-none">
              {ticks.map((sec, idx) => (
                <span key={idx}>{sec.toFixed(1)}s</span>
              ))}
            </div>

            {/* Track Bar */}
            <div
              ref={trackRef}
              className="relative h-14 rounded-lg bg-zinc-900/90 border border-zinc-800 overflow-hidden select-none"
            >
              {/* Full source range background */}
              {info.hasSourceBounds && (
                <div className="absolute inset-y-1 left-0 right-0 rounded bg-zinc-800/45 border border-dashed border-zinc-700/60 pointer-events-none" />
              )}

              {/* Active trimmed bar */}
              <div
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className={`absolute top-1 bottom-1 rounded-md border-2 ${info.barBgClass} ${info.barBorderClass} flex items-center justify-center overflow-hidden shadow-md`}
              >
                {info.audioFilePath && (
                  <AudioWaveform
                    filePath={info.audioFilePath}
                    sourceDurationSec={info.sourceDurationSec}
                    trimStartSec={trimStartSec}
                    trimEndSec={trimEndSec}
                    color="#6ee7b7"
                    loop={info.audioLoop}
                    displayDurationSec={durationSec}
                    volume={info.audioVolume ?? 1}
                  />
                )}

                {/* Left Edge Handle */}
                <button
                  type="button"
                  onMouseDown={(e) => startEdgeDrag(e, 'left')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveEdge('left');
                  }}
                  title="좌측 끝 클릭(선택) 또는 드래그하여 시작 길이 조절"
                  className={`absolute left-0 top-0 bottom-0 w-3 z-20 cursor-ew-resize flex items-center justify-center transition ${
                    activeEdge === 'left'
                      ? 'bg-amber-300 text-zinc-950'
                      : 'bg-white/25 hover:bg-amber-300/85 text-zinc-950'
                  }`}
                >
                  <span className="w-0.5 h-5 rounded-full bg-current opacity-80" />
                </button>

                <span className="relative z-10 px-4 text-xs font-bold text-white truncate drop-shadow pointer-events-none">
                  {durationSec.toFixed(2)}s
                </span>

                {/* Right Edge Handle */}
                <button
                  type="button"
                  onMouseDown={(e) => startEdgeDrag(e, 'right')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveEdge('right');
                  }}
                  title="우측 끝 클릭(선택) 또는 드래그하여 끝 길이 조절"
                  className={`absolute right-0 top-0 bottom-0 w-3 z-20 cursor-ew-resize flex items-center justify-center transition ${
                    activeEdge === 'right'
                      ? 'bg-amber-300 text-zinc-950'
                      : 'bg-white/25 hover:bg-amber-300/85 text-zinc-950'
                  }`}
                >
                  <span className="w-0.5 h-5 rounded-full bg-current opacity-80" />
                </button>
              </div>
            </div>

            {/* Active Edge Quick Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span>선택된 끝:</span>
                <button
                  type="button"
                  onClick={() => setActiveEdge('left')}
                  className={`px-2 py-0.5 rounded border cursor-pointer transition ${
                    activeEdge === 'left'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-semibold'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  좌측 끝 {info.hasSourceBounds ? `(${trimStartSec.toFixed(2)}s)` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveEdge('right')}
                  className={`px-2 py-0.5 rounded border cursor-pointer transition ${
                    activeEdge === 'right'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-semibold'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  우측 끝 {info.hasSourceBounds ? `(${trimEndSec.toFixed(2)}s)` : ''}
                </button>
              </div>

              <div className="flex items-center gap-1">
                {[-1, -0.5, -0.1, 0.1, 0.5, 1].map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => nudgeActiveEdge(step)}
                    className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-mono text-zinc-200 cursor-pointer"
                  >
                    {step > 0 ? `+${step}s` : `${step}s`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Direct Duration Input & Ripple Impact */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-200">
                전체 시간 직접 입력 (초)
                {info.hasSourceBounds && (
                  <span className="ml-1.5 text-[11px] font-normal text-zinc-400">
                    (최대 {maxTimelineDur.toFixed(2)}초)
                  </span>
                )}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min={info.minDurationSec}
                  max={maxTimelineDur}
                  value={durationDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDurationDraft(val);
                    const parsed = Number.parseFloat(val);
                    if (Number.isFinite(parsed) && parsed >= info.minDurationSec) {
                      const clamped = Number(
                        Math.max(info.minDurationSec, Math.min(maxTimelineDur, parsed)).toFixed(2),
                      );
                      if (info.hasSourceBounds) {
                        const wantSrc = clamped * info.speed;
                        let nextEnd = Math.min(info.sourceDurationSec, trimStartSec + wantSrc);
                        let nextStart = trimStartSec;
                        if (nextEnd - nextStart < wantSrc - 0.001) {
                          nextStart = Math.max(0, nextEnd - wantSrc);
                        }
                        setTrimStartSec(Number(nextStart.toFixed(2)));
                        setTrimEndSec(Number(nextEnd.toFixed(2)));
                      }
                      setDurationSec(clamped);
                    }
                  }}
                  onBlur={() => setDurationDraft(durationSec.toFixed(2))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmit();
                    }
                  }}
                  className="w-28 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs font-mono text-white focus:outline-none focus:border-indigo-400"
                />
                <span className="text-xs text-zinc-400">초</span>
                <button
                  type="button"
                  onClick={() => {
                    setTrimStartSec(info.origTrimStartSec);
                    setTrimEndSec(info.origTrimEndSec);
                    setDurationSec(info.origDurationSec);
                    setDurationDraft(info.origDurationSec.toFixed(2));
                  }}
                  className="px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 flex items-center gap-1 cursor-pointer"
                  title="원래 길이로 되돌리기"
                >
                  <RotateCcw className="w-3 h-3" />
                  원래대로
                </button>
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-xs space-y-0.5">
              <div className="text-zinc-400">
                기존 <span className="font-mono text-zinc-200">{info.origDurationSec.toFixed(2)}s</span>{' '}
                → 변경 <span className="font-mono font-bold text-white">{durationSec.toFixed(2)}s</span>
              </div>
              <div
                className={
                  deltaSec > 0
                    ? 'text-emerald-300 font-medium'
                    : deltaSec < 0
                      ? 'text-amber-300 font-medium'
                      : 'text-zinc-500'
                }
              >
                {deltaSec > 0
                  ? `오른쪽 모든 트랙이 +${deltaSec.toFixed(2)}초 뒤로 이동합니다.`
                  : deltaSec < 0
                    ? `오른쪽 모든 트랙이 ${Math.abs(deltaSec).toFixed(2)}초 앞으로 당겨집니다.`
                    : '길이 변화가 없습니다.'}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white cursor-pointer"
          >
            적용하기
          </button>
        </div>
      </div>
    </div>
  );
};
