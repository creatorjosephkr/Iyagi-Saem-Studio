import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  Play,
  Pause,
  SkipBack,
  Film,
  Camera,
  ImagePlus,
} from 'lucide-react';
import { FORMAT_SPECS } from '../../shared/presets';
import { renderOverlayFrame } from '../../shared/overlayRenderer';
import {
  type ClipWindow,
  type SourceTargetTrack,
  computeClipWindows,
  computeFadeAlpha,
  computeTotalTimelineDuration,
  formatSmpteTimecode,
  formatTimecode,
  getActiveAudioVolumeFactor,
  getTargetTrackForSourceKind,
  getTargetTrackLabel,
  getTimelineAllTrackBoundaries,
  resolveAiDisclosure,
  resolvePreviewPlaybackState,
  resolveRightOfPlayheadSourceTime,
  snapPreviewOverlayPosition,
  snapTimelinePoint,
} from '../../shared/timelineUtils';
import { computePipAnimationFrame } from '../../shared/pipAnimation';
import type { MediaSourceItem, PipClip, TimelineState, TransitionType } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { audioMeterBus } from '../utils/audioMeterBus';
import { ensureFontsLoadedForText, ensureFreeFontsLoaded } from './FontSelector';
import { resolveThumbnailFontPreset } from '../../shared/presets';

// Icon from images/area.svg
const AreaIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M5 3a2 2 0 0 0-2 2" />
    <path d="M19 3a2 2 0 0 1 2 2" />
    <path d="M21 19a2 2 0 0 1-2 2" />
    <path d="M5 21a2 2 0 0 1-2-2" />
    <path d="M9 3h1" />
    <path d="M9 21h1" />
    <path d="M14 3h1" />
    <path d="M14 21h1" />
    <path d="M3 9v1" />
    <path d="M21 9v1" />
    <path d="M3 14v1" />
    <path d="M21 14v1" />
  </svg>
);

type PreviewQuality = '100' | '85' | '60';
const PREVIEW_QUALITY_KEY = 'iyagi_preview_quality';

function loadSavedPreviewQuality(): PreviewQuality {
  try {
    const v = localStorage.getItem(PREVIEW_QUALITY_KEY);
    if (v === '100' || v === '85' || v === '60') return v;
    if (v === 'half') return '85';
    if (v === 'quarter') return '60';
  } catch {
    // ignore
  }
  return '100';
}

export const PreviewPlayer: React.FC = () => {
  const {
    project,
    currentTimeSec,
    isPlaying,
    audioScrubEnabled,
    isScrubbingPlayhead,
    showSafeZone,
    selectedPipId,
    selectedTextId,
    selectedAiDisclosure,
    setCurrentTime,
    setIsPlaying,
    setShowSafeZone,
    updatePipClip,
    updateTextOverlay,
    updateAiDisclosure,
    selectPip,
    selectText,
    selectAiDisclosure,
    draggingMediaSource,
    setDraggingMediaSource,
    setPreviewFrameDrag,
    placeMediaSourceOnTimeline,
    setToast,
    capturingThumbnailFrame,
    capturePlayheadAsThumbnailBg,
    capturingFrameAsSource,
    capturePlayheadAsMediaSource,
  } = useAppStore(
    useShallow((s) => ({
      project: s.project,
      currentTimeSec: s.currentTimeSec,
      isPlaying: s.isPlaying,
      audioScrubEnabled: s.audioScrubEnabled,
      isScrubbingPlayhead: s.isScrubbingPlayhead,
      showSafeZone: s.showSafeZone,
      selectedPipId: s.selectedPipId,
      selectedTextId: s.selectedTextId,
      selectedAiDisclosure: s.selectedAiDisclosure,
      setCurrentTime: s.setCurrentTime,
      setIsPlaying: s.setIsPlaying,
      setShowSafeZone: s.setShowSafeZone,
      updatePipClip: s.updatePipClip,
      updateTextOverlay: s.updateTextOverlay,
      updateAiDisclosure: s.updateAiDisclosure,
      selectPip: s.selectPip,
      selectText: s.selectText,
      selectAiDisclosure: s.selectAiDisclosure,
      draggingMediaSource: s.draggingMediaSource,
      setDraggingMediaSource: s.setDraggingMediaSource,
      setPreviewFrameDrag: s.setPreviewFrameDrag,
      placeMediaSourceOnTimeline: s.placeMediaSourceOnTimeline,
      setToast: s.setToast,
      capturingThumbnailFrame: s.capturingThumbnailFrame,
      capturePlayheadAsThumbnailBg: s.capturePlayheadAsThumbnailBg,
      capturingFrameAsSource: s.capturingFrameAsSource,
      capturePlayheadAsMediaSource: s.capturePlayheadAsMediaSource,
    })),
  );

  const [frameDragGhost, setFrameDragGhost] = useState<{
    dataUrl: string;
    capturedAtSec: number;
    x: number;
    y: number;
    hoverTrack: 'video' | 'pip' | null;
    hoverTimeSec: number | null;
  } | null>(null);

  const [previewQuality, setPreviewQuality] = useState<PreviewQuality>(loadSavedPreviewQuality);
  const qualityScale = previewQuality === '100' ? 1 : previewQuality === '85' ? 0.85 : 0.6;
  const lastCheckedFontKeyRef = useRef<string>('');
  const lastOverlayKeyRef = useRef<string>('');
  const lastTimelineRef = useRef<TimelineState | null>(null);
  const activePlaybackRef = useRef<{
    slot: number;
    win: ClipWindow | null;
    inOverlap: boolean;
  }>({ slot: -1, win: null, inOverlap: false });

  useEffect(() => {
    try {
      localStorage.setItem(PREVIEW_QUALITY_KEY, previewQuality);
    } catch {
      // ignore
    }
  }, [previewQuality]);

  // Double-buffered video slots: tracked by clipId so adjacent split/duplicated clips
  // sharing the same filePath still occupy separate <video> slots during transitions.
  const videoRefs = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null]);
  const [slotClips, setSlotClips] = useState<
    [{ clipId: string; filePath: string } | null, { clipId: string; filePath: string } | null]
  >([null, null]);
  const [slotReady, setSlotReady] = useState<[string, string]>(['', '']);
  const lastDisplaySlotRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasPixelSize, setCanvasPixelSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [fontsReadyVersion, setFontsReadyVersion] = useState(0);
  const [, setPipLayoutVersion] = useState(0);
  const [centerSnapGuides, setCenterSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const [sourceDropActive, setSourceDropActive] = useState(false);
  const [pendingPreviewDrop, setPendingPreviewDrop] = useState<{
    source: MediaSourceItem;
    timeSec: number;
    pipPosition?: { xPercent: number; yPercent: number };
  } | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});
  const pipVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const pipBoxRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const lastVideoScrubSeekMsRef = useRef<number>(0);
  const lastAudioScrubSeekMsRef = useRef<number>(0);
  const dragStateRef = useRef<{
    kind: 'text' | 'ai-disclosure' | 'pip';
    textId?: string;
    pipId?: string;
    startClientX: number;
    startClientY: number;
    origXPercent: number;
    origYPercent: number;
    recordedUndo: boolean;
  } | null>(null);

  const spec = project ? FORMAT_SPECS[project.format] : FORMAT_SPECS.shorts;
  const projectTimeline = project?.timeline;
  const totalDur = useMemo(
    () => (projectTimeline ? computeTotalTimelineDuration(projectTimeline) : 0),
    [projectTimeline],
  );
  const windows = useMemo(
    () =>
      projectTimeline
        ? computeClipWindows(projectTimeline.videoClips, projectTimeline.transitions)
        : [],
    [projectTimeline],
  );

  const {
    activeWindow,
    prevWindow,
    nextWindow,
    inTransitionOverlap,
    transitionType,
    transitionProgress,
  } = resolvePreviewPlaybackState(windows, project?.timeline.transitions ?? {}, currentTimeSec);

  // Secondary slot: previous clip during a transition overlap, otherwise preload the upcoming clip
  const secondaryWindow = prevWindow ?? nextWindow;
  const activeClipId = activeWindow?.clip.id ?? '';
  const activePath = activeWindow?.clip.filePath ?? '';
  const secondaryClipId =
    secondaryWindow && secondaryWindow.clip.id !== activeClipId ? secondaryWindow.clip.id : '';
  const secondaryPath = secondaryClipId ? secondaryWindow?.clip.filePath ?? '' : '';

  // Decide which slot is displayed
  const activeSlot = activeClipId ? slotClips.findIndex((s) => s?.clipId === activeClipId) : -1;
  const activeReady = activeSlot >= 0 && slotReady[activeSlot] === activePath;
  const prevSlot =
    prevWindow && secondaryClipId ? slotClips.findIndex((s) => s?.clipId === secondaryClipId) : -1;
  const prevReady = prevSlot >= 0 && slotReady[prevSlot] === secondaryPath;
  const displaySlot = activeReady ? activeSlot : lastDisplaySlotRef.current;

  const computeTransitionStyles = (
    type: TransitionType,
    p: number,
  ): {
    incoming: React.CSSProperties;
    outgoing: React.CSSProperties;
    flashOverlay?: React.CSSProperties;
  } => {
    switch (type) {
      case 'fadeblack':
        return p < 0.5
          ? {
              outgoing: { opacity: Math.max(0, 1 - p * 2), zIndex: 2 },
              incoming: { opacity: 0, zIndex: 1 },
            }
          : {
              outgoing: { opacity: 0, zIndex: 1 },
              incoming: { opacity: Math.min(1, (p - 0.5) * 2), zIndex: 2 },
            };
      case 'fadewhite':
        return {
          ...(p < 0.5
            ? {
                outgoing: { opacity: Math.max(0, 1 - p * 2), zIndex: 2 },
                incoming: { opacity: 0, zIndex: 1 },
              }
            : {
                outgoing: { opacity: 0, zIndex: 1 },
                incoming: { opacity: Math.min(1, (p - 0.5) * 2), zIndex: 2 },
              }),
          flashOverlay: {
            backgroundColor: '#ffffff',
            opacity: p < 0.5 ? p * 2 : (1 - p) * 2,
            zIndex: 3,
          },
        };
      case 'slideleft':
        return {
          outgoing: { opacity: 1, transform: `translateX(${(-p * 100).toFixed(2)}%)`, zIndex: 1 },
          incoming: { opacity: 1, transform: `translateX(${((1 - p) * 100).toFixed(2)}%)`, zIndex: 2 },
        };
      case 'slideright':
        return {
          outgoing: { opacity: 1, transform: `translateX(${(p * 100).toFixed(2)}%)`, zIndex: 1 },
          incoming: { opacity: 1, transform: `translateX(${(-(1 - p) * 100).toFixed(2)}%)`, zIndex: 2 },
        };
      case 'wipeleft':
        return {
          outgoing: { opacity: 1, zIndex: 1 },
          incoming: {
            opacity: 1,
            clipPath: `inset(0 0 0 ${((1 - p) * 100).toFixed(2)}%)`,
            zIndex: 2,
          },
        };
      case 'zoomin':
        return {
          outgoing: {
            opacity: 1 - p,
            transform: `scale(${(1 + p * 0.25).toFixed(3)})`,
            zIndex: 1,
          },
          incoming: {
            opacity: p,
            transform: `scale(${(1.12 - p * 0.12).toFixed(3)})`,
            zIndex: 2,
          },
        };
      case 'fade':
      case 'dissolve':
      case 'none':
      default:
        return {
          outgoing: { opacity: 1, zIndex: 1 },
          incoming: { opacity: p, zIndex: 2 },
        };
    }
  };

  const activeTransitionStyles =
    inTransitionOverlap && activeReady
      ? computeTransitionStyles(transitionType, transitionProgress)
      : null;

  const activeClipFadeAlpha = activeWindow
    ? computeFadeAlpha(
        currentTimeSec - activeWindow.timelineStartSec,
        activeWindow.effectiveDurationSec,
        activeWindow.clip.fadeInSec,
        activeWindow.clip.fadeOutSec,
      )
    : 1;
  const prevClipFadeAlpha = prevWindow
    ? computeFadeAlpha(
        currentTimeSec - prevWindow.timelineStartSec,
        prevWindow.effectiveDurationSec,
        prevWindow.clip.fadeInSec,
        prevWindow.clip.fadeOutSec,
      )
    : 1;

  const slotStyle = (idx: number): React.CSSProperties => {
    if (idx === displaySlot) {
      if (activeReady && inTransitionOverlap && activeTransitionStyles) {
        if (prevReady) {
          const baseOpacity = Number(activeTransitionStyles.incoming.opacity ?? 1);
          return {
            ...activeTransitionStyles.incoming,
            opacity: baseOpacity * activeClipFadeAlpha,
          };
        }
        return { opacity: Math.max(0.2, transitionProgress) * activeClipFadeAlpha, zIndex: 2 };
      }
      return { opacity: activeClipFadeAlpha, zIndex: 2 };
    }
    if (idx === prevSlot && prevReady && activeReady && inTransitionOverlap && activeTransitionStyles) {
      const baseOpacity = Number(activeTransitionStyles.outgoing.opacity ?? 1);
      return {
        ...activeTransitionStyles.outgoing,
        opacity: baseOpacity * prevClipFadeAlpha,
      };
    }
    return { opacity: 0, zIndex: 0 };
  };

  useEffect(() => {
    lastDisplaySlotRef.current = displaySlot;
  }, [displaySlot]);

  activePlaybackRef.current = {
    slot: activeSlot,
    win: activeWindow,
    inOverlap: inTransitionOverlap,
  };

  // Assign clip sources to the two slots by clipId (keep existing assignments stable)
  useEffect(() => {
    setSlotClips((prev) => {
      const next: [
        { clipId: string; filePath: string } | null,
        { clipId: string; filePath: string } | null,
      ] = [prev[0], prev[1]];

      if (activeClipId && activePath) {
        const existingIdx = next.findIndex((s) => s?.clipId === activeClipId);
        if (existingIdx !== -1) {
          if (next[existingIdx]?.filePath !== activePath) {
            next[existingIdx] = { clipId: activeClipId, filePath: activePath };
          }
        } else {
          const empty = [0, 1].find((i) => !next[i]);
          const notSecondary = [0, 1].filter(
            (i) => !secondaryClipId || next[i]?.clipId !== secondaryClipId,
          );
          const target =
            empty ??
            notSecondary.find((i) => i !== lastDisplaySlotRef.current) ??
            notSecondary[0] ??
            1 - lastDisplaySlotRef.current;
          next[target] = { clipId: activeClipId, filePath: activePath };
        }
      }

      if (secondaryClipId && secondaryPath) {
        const existingSecIdx = next.findIndex((s) => s?.clipId === secondaryClipId);
        if (existingSecIdx !== -1) {
          if (next[existingSecIdx]?.filePath !== secondaryPath) {
            next[existingSecIdx] = { clipId: secondaryClipId, filePath: secondaryPath };
          }
        } else {
          const target = next[0]?.clipId === activeClipId ? 1 : 0;
          if (next[target]?.clipId !== activeClipId) {
            next[target] = { clipId: secondaryClipId, filePath: secondaryPath };
          }
        }
      }

      const same0 =
        prev[0]?.clipId === next[0]?.clipId && prev[0]?.filePath === next[0]?.filePath;
      const same1 =
        prev[1]?.clipId === next[1]?.clipId && prev[1]?.filePath === next[1]?.filePath;
      return same0 && same1 ? prev : next;
    });
  }, [activeClipId, activePath, secondaryClipId, secondaryPath]);

  // Load sources & track readiness per slot
  useEffect(() => {
    slotClips.forEach((slot, idx) => {
      const el = videoRefs.current[idx];
      if (!el || !slot?.filePath) return;
      if (el.dataset.srcPath !== slot.filePath) {
        el.dataset.srcPath = slot.filePath;
        el.src = toMediaUrl(slot.filePath);
        el.load();
        setSlotReady((prev) => {
          if (prev[idx] === '') return prev;
          const n: [string, string] = [prev[0], prev[1]];
          n[idx] = '';
          return n;
        });
      }
    });
  }, [slotClips]);

  useEffect(() => {
    const cleanups: Array<() => void> = [];
    videoRefs.current.forEach((el, idx) => {
      if (!el) return;
      const markReady = () => {
        if (el.readyState < 2 || el.seeking) return;
        const p = el.dataset.srcPath || '';
        setSlotReady((prev) => {
          if (prev[idx] === p) return prev;
          const n: [string, string] = [prev[0], prev[1]];
          n[idx] = p;
          return n;
        });
      };
      const onMeta = () => {
        const pending = Number(el.dataset.pendingSeek);
        if (Number.isFinite(pending) && pending > 0) {
          try {
            el.currentTime = pending;
          } catch {
            // ignore
          }
        }
      };
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('loadeddata', markReady);
      el.addEventListener('seeked', markReady);
      el.addEventListener('canplay', markReady);
      cleanups.push(() => {
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('loadeddata', markReady);
        el.removeEventListener('seeked', markReady);
        el.removeEventListener('canplay', markReady);
      });
    });
    return () => cleanups.forEach((fn) => fn());
  }, [activeWindow !== null]);

  // Master playback loop: prefers active HTMLVideoElement hardware clock to eliminate audio/video re-seek stutter
  useEffect(() => {
    if (!isPlaying || !project) return;
    let rafId = 0;
    let lastTs = performance.now();
    let accDt = 0;
    const minIntervalSec =
      previewQuality === '60' ? 1 / 18 : previewQuality === '85' ? 1 / 24 : 1 / 30;
    const maxDur = computeTotalTimelineDuration(project.timeline);

    const tick = (now: number) => {
      const dt = Math.min(0.25, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      accDt += dt;
      if (accDt < minIntervalSec) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      const stepDt = accDt;
      accDt = 0;
      const st = useAppStore.getState();
      const cur = st.currentTimeSec;
      const stopAt = st.playbackStopAtSec;

      let next = cur + stepDt;
      const ap = activePlaybackRef.current;
      if (ap.slot >= 0 && ap.win && !ap.inOverlap) {
        const vid = videoRefs.current[ap.slot];
        if (vid && !vid.paused && !vid.seeking && vid.readyState >= 2) {
          const spd = Math.min(4.0, Math.max(0.25, ap.win.clip.speed || 1));
          const mediaSec = ap.win.timelineStartSec + (vid.currentTime - ap.win.clip.trimStartSec) / spd;
          if (
            Number.isFinite(mediaSec) &&
            mediaSec >= cur &&
            mediaSec - cur <= 0.35 &&
            mediaSec <= ap.win.timelineEndSec + 0.05
          ) {
            next = mediaSec;
          }
        }
      }

      if (stopAt !== null && next >= stopAt) {
        setCurrentTime(stopAt);
        setIsPlaying(false);
        return;
      }
      if (maxDur > 0 && next >= maxDur) {
        setCurrentTime(0);
        setIsPlaying(false);
        return;
      }
      setCurrentTime(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, project, previewQuality, setCurrentTime, setIsPlaying]);

  const scrubAudioActive = isScrubbingPlayhead && audioScrubEnabled && !isPlaying;

  // Sync both HTML5 video slots (active clip + previous-clip transition or next-clip preload)
  useEffect(() => {
    if (!project) return;
    slotClips.forEach((slot, idx) => {
      const video = videoRefs.current[idx];
      if (!video) return;

      let win: ClipWindow | null = null;
      let role: 'active' | 'prev' | 'preload' | 'idle' = 'idle';
      if (slot && slot.clipId === activeClipId && activeWindow) {
        win = activeWindow;
        role = 'active';
      } else if (slot && slot.clipId === secondaryClipId && secondaryWindow) {
        win = secondaryWindow;
        role = prevWindow ? 'prev' : 'preload';
      }

      if (!win || role === 'idle') {
        if (!video.paused) video.pause();
        return;
      }

      const speed = Math.min(4.0, Math.max(0.25, win.clip.speed || 1));
      if (Math.abs(video.playbackRate - speed) > 0.001) {
        video.playbackRate = speed;
      }

      const clipVol = win.clip.muted
        ? 0
        : Math.min(1, Math.max(0, win.clip.volume * project.timeline.audioMix.clipMasterVolume));
      const desiredVol =
        role === 'active'
          ? clipVol * (inTransitionOverlap ? transitionProgress : 1) * activeClipFadeAlpha
          : role === 'prev' && !scrubAudioActive
            ? clipVol * (1 - transitionProgress) * prevClipFadeAlpha
            : 0;
      const clampedVol = Math.min(1, Math.max(0, desiredVol));
      if (Math.abs(video.volume - clampedVol) > 0.005) {
        video.volume = clampedVol;
      }
      const nextMuted = clampedVol <= 0;
      if (video.muted !== nextMuted) {
        video.muted = nextMuted;
      }

      const canScrubAudio =
        scrubAudioActive &&
        role === 'active' &&
        desiredVol > 0 &&
        win.clip.hasAudio &&
        !win.clip.muted;
      const shouldPlay = (isPlaying && role !== 'preload') || canScrubAudio;
      const timelineFps = project.timeline.fps || 30;
      const localTime =
        role === 'preload'
          ? resolveRightOfPlayheadSourceTime(
              win.clip.trimStartSec,
              win.clip.trimEndSec,
              0,
              speed,
              timelineFps,
              false,
            )
          : resolveRightOfPlayheadSourceTime(
              win.clip.trimStartSec,
              win.clip.trimEndSec,
              Math.max(0, currentTimeSec - win.timelineStartSec),
              speed,
              timelineFps,
              shouldPlay,
            );
      video.dataset.pendingSeek = String(localTime);

      const nowMs = performance.now();
      const canSeekScrub = !scrubAudioActive || nowMs - lastVideoScrubSeekMsRef.current >= 75;
      const tolerance = scrubAudioActive
        ? 0.06
        : shouldPlay
          ? video.paused
            ? 0.08
            : 0.75
          : 0.002;
      if (
        !video.seeking &&
        video.readyState >= 1 &&
        Math.abs(video.currentTime - localTime) > tolerance &&
        canSeekScrub
      ) {
        try {
          video.currentTime = localTime;
          if (scrubAudioActive && role === 'active') {
            lastVideoScrubSeekMsRef.current = nowMs;
          }
        } catch {
          // ignore seek before metadata
        }
      }

      if (shouldPlay && video.paused) {
        if (!scrubAudioActive || canSeekScrub) {
          audioMeterBus.connectElement(video);
          audioMeterBus.resume();
          void video.play().catch(() => {});
        }
      } else if (!shouldPlay && !video.paused) {
        video.pause();
      }
    });
  }, [
    slotClips,
    activeClipId,
    secondaryClipId,
    activeWindow,
    secondaryWindow,
    prevWindow,
    inTransitionOverlap,
    transitionProgress,
    activeClipFadeAlpha,
    prevClipFadeAlpha,
    currentTimeSec,
    isPlaying,
    scrubAudioActive,
    project,
  ]);

  // Sync TTS & BGM HTMLAudioElements with auto-ducking preview
  useEffect(() => {
    if (!project) return;
    const activeClipIds = new Set(project.timeline.audioClips.map((a) => a.id));

    for (const [id, el] of Object.entries(audioRefs.current)) {
      if (!activeClipIds.has(id)) {
        el.pause();
        delete audioRefs.current[id];
      }
    }

    const hasActiveVoice =
      project.timeline.audioMix.autoDucking &&
      ((activeWindow && !activeWindow.clip.muted && activeWindow.clip.hasAudio) ||
        project.timeline.audioClips.some(
          (a) =>
            (a.track === 'tts' || a.track === 'video') &&
            currentTimeSec >= a.startSec &&
            currentTimeSec <=
              a.startSec + (a.trimEndSec - a.trimStartSec) / Math.max(0.5, a.speed || 1),
        ));

    const nowMs = performance.now();
    const canScrubSeekAudio = !scrubAudioActive || nowMs - lastAudioScrubSeekMsRef.current >= 75;
    let didAudioScrubSeek = false;

    for (const ac of project.timeline.audioClips) {
      let el = audioRefs.current[ac.id];
      if (!el) {
        el = new Audio();
        el.crossOrigin = 'anonymous';
        el.src = toMediaUrl(ac.filePath);
        audioRefs.current[ac.id] = el;
        audioMeterBus.connectElement(el);
      } else if (el.dataset.srcPath !== ac.filePath) {
        el.crossOrigin = 'anonymous';
        el.src = toMediaUrl(ac.filePath);
      }
      el.dataset.srcPath = ac.filePath;
      const isLoopableTrack = ac.track === 'bgm' || ac.track === 'sfx';
      el.loop = ac.loop && isLoopableTrack;

      const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
      const sourceSegDur = Math.max(0.1, (ac.trimEndSec - ac.trimStartSec) / speed);
      const hasExplicitLoopDur =
        isLoopableTrack &&
        ac.loop &&
        typeof ac.durationSec === 'number' &&
        Number.isFinite(ac.durationSec) &&
        ac.durationSec > 0;
      const playbackDur = hasExplicitLoopDur ? Math.max(0.3, ac.durationSec!) : sourceSegDur;
      const unboundedLoop = ac.loop && isLoopableTrack && !hasExplicitLoopDur;
      const local = currentTimeSec - ac.startSec;
      const inRange = local >= 0 && (unboundedLoop || local <= playbackDur);

      if ((isPlaying || scrubAudioActive) && inRange) {
        if (Math.abs(el.playbackRate - speed) > 0.01) {
          el.playbackRate = speed;
        }
        const master =
          ac.track === 'bgm'
            ? project.timeline.audioMix.bgmMasterVolume
            : ac.track === 'sfx'
              ? (project.timeline.audioMix.sfxMasterVolume ?? 1)
              : ac.track === 'video'
                ? project.timeline.audioMix.clipMasterVolume
                : project.timeline.audioMix.ttsMasterVolume;
        let vol = getActiveAudioVolumeFactor(ac, currentTimeSec) * master;
        if (ac.track === 'bgm' && hasActiveVoice) {
          const duckLinear = Math.pow(10, (project.timeline.audioMix.duckingAmountDb || -12) / 20);
          vol *= duckLinear;
        }
        const clampedAudioVol = Math.min(1, Math.max(0, vol));
        if (Math.abs(el.volume - clampedAudioVol) > 0.005) {
          el.volume = clampedAudioVol;
        }

        const targetOffset = ac.trimStartSec + (ac.loop ? (local % sourceSegDur) * speed : local * speed);
        const audioTolerance = scrubAudioActive ? 0.08 : el.paused ? 0.08 : 0.65;
        if (
          !el.seeking &&
          Math.abs(el.currentTime - targetOffset) > audioTolerance &&
          canScrubSeekAudio
        ) {
          try {
            el.currentTime = targetOffset;
            didAudioScrubSeek = true;
          } catch {
            // ignore
          }
        }
        if (el.paused && (!scrubAudioActive || canScrubSeekAudio)) {
          audioMeterBus.connectElement(el);
          audioMeterBus.resume();
          void el.play().catch(() => {});
        }
      } else {
        if (!el.paused) el.pause();
      }
    }
    if (scrubAudioActive && didAudioScrubSeek) {
      lastAudioScrubSeekMsRef.current = nowMs;
    }
  }, [project, currentTimeSec, isPlaying, scrubAudioActive, activeWindow]);

  // Pause scrub audio shortly after pointer stops moving while holding the playhead
  useEffect(() => {
    if (!scrubAudioActive) {
      lastVideoScrubSeekMsRef.current = 0;
      lastAudioScrubSeekMsRef.current = 0;
      return;
    }
    const timer = setTimeout(() => {
      videoRefs.current.forEach((v) => {
        if (v && !v.paused) v.pause();
      });
      for (const el of Object.values(audioRefs.current)) {
        if (!el.paused) el.pause();
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [scrubAudioActive, currentTimeSec]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      for (const el of Object.values(audioRefs.current)) {
        el.pause();
      }
      audioRefs.current = {};
    };
  }, []);

  // Preload free fonts and re-render immediately whenever unicode-range subsets finish loading
  useEffect(() => {
    let cancelled = false;
    void ensureFreeFontsLoaded().then(() => {
      if (!cancelled) {
        setFontsReadyVersion((v) => v + 1);
      }
    });
    const onFontsLoaded = () => {
      if (!cancelled) {
        setFontsReadyVersion((v) => v + 1);
      }
    };
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.addEventListener('loadingdone', onFontsLoaded);
    }
    return () => {
      cancelled = true;
      if (typeof document !== 'undefined' && 'fonts' in document) {
        document.fonts.removeEventListener('loadingdone', onFontsLoaded);
      }
    };
  }, []);

  const projectIdForCanvas = project?.id;
  const projectFormatForCanvas = project?.format;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !projectIdForCanvas) return;
    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const baseDpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const effectiveScale = previewQuality === '100' ? baseDpr : qualityScale;
      const width = Math.max(1, Math.round(rect.width * effectiveScale));
      const height = Math.max(1, Math.round(rect.height * effectiveScale));
      setCanvasPixelSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    window.addEventListener('resize', syncSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, [projectIdForCanvas, projectFormatForCanvas, previewQuality, qualityScale]);

  // Draw live WYSIWYG overlay canvas (skip static duplicate frames during playback)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !project) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const activeSubs = project.timeline.subtitles.filter(
      (s) => currentTimeSec >= s.startSec && currentTimeSec <= s.endSec,
    );
    const activeTexts = project.timeline.textOverlays.filter(
      (t) => currentTimeSec >= t.startSec && currentTimeSec <= t.endSec,
    );
    const aiCfg = resolveAiDisclosure(project.timeline);
    const aiActive =
      aiCfg.enabled &&
      currentTimeSec >= aiCfg.startSec &&
      currentTimeSec < aiCfg.startSec + aiCfg.durationSec;
    const activeAiText = aiActive ? aiCfg.text : '';

    const hasTimeVaryingOverlay =
      aiActive ||
      activeSubs.some((s) => (s.words && s.words.length > 0) || Boolean(s.fadeInSec) || Boolean(s.fadeOutSec)) ||
      activeTexts.some((t) => Boolean(t.fadeInSec) || Boolean(t.fadeOutSec));

    const baseOverlayKey = [
      project.id,
      project.updatedAt,
      canvas.width,
      canvas.height,
      showSafeZone ? 1 : 0,
      selectedTextId ?? '',
      selectedAiDisclosure ? 1 : 0,
      fontsReadyVersion,
      aiActive ? JSON.stringify(aiCfg) : '',
      project.timeline.defaultSubtitlePreset,
      project.timeline.defaultSubtitleFontFamily ?? '',
      JSON.stringify(project.timeline.defaultSubtitleStyle ?? null),
      activeSubs.map((s) => JSON.stringify(s)).join(','),
      activeTexts.map((t) => JSON.stringify(t)).join(','),
    ].join('|');

    const staticOverlayKey = hasTimeVaryingOverlay
      ? `dyn:${currentTimeSec}|${baseOverlayKey}`
      : baseOverlayKey;

    const drawOverlay = () => {
      const backingW = canvas.width || spec.width;
      const backingH = canvas.height || spec.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, backingW, backingH);
      ctx.setTransform(backingW / spec.width, 0, 0, backingH / spec.height, 0, 0);
      renderOverlayFrame(ctx, spec.width, spec.height, project.timeline, currentTimeSec, {
        showSafeZone,
        selectedTextId,
        selectedAiDisclosure,
        format: project.format,
      });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const timelineChanged = lastTimelineRef.current !== project.timeline;
    if (timelineChanged || lastOverlayKeyRef.current !== staticOverlayKey) {
      lastTimelineRef.current = project.timeline;
      lastOverlayKeyRef.current = staticOverlayKey;
      drawOverlay();
    }

    const usedFonts: Array<string | undefined> = [
      project.timeline.defaultSubtitleFontFamily,
      ...activeSubs.map((s) => s.styleOverride?.fontFamily),
      ...activeTexts.map((t) => t.fontFamily),
      aiCfg.enabled ? aiCfg.fontFamily : undefined,
    ];
    const combinedText = [
      ...activeSubs.map((s) => s.text),
      ...activeTexts.map((t) => t.text),
      activeAiText,
    ]
      .join(' ')
      .trim();

    if (!combinedText || typeof document === 'undefined' || !('fonts' in document)) return;

    const fontCheckKey = `${usedFonts.join('|')}::${combinedText}`;
    if (lastCheckedFontKeyRef.current === fontCheckKey) return;

    const allSubsetsReady = usedFonts.every((ff) => {
      const p = resolveThumbnailFontPreset(ff);
      const primary = p.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      const weight = p.fontWeight ?? 700;
      return document.fonts.check(`${weight} 48px "${primary}"`, combinedText);
    });
    if (allSubsetsReady) {
      lastCheckedFontKeyRef.current = fontCheckKey;
      return;
    }

    let cancelled = false;
    void ensureFontsLoadedForText(usedFonts, combinedText).then(() => {
      if (cancelled) return;
      drawOverlay();
    });
    return () => {
      cancelled = true;
    };
  }, [
    project,
    currentTimeSec,
    showSafeZone,
    selectedTextId,
    selectedAiDisclosure,
    spec.width,
    spec.height,
    canvasPixelSize,
    fontsReadyVersion,
  ]);

  // Sync V2 PIP <video> playback & currentTime with timeline playhead
  useEffect(() => {
    if (!project) return;
    const pips = project.timeline.pipClips ?? [];
    for (const pip of pips) {
      if (pip.kind !== 'video') continue;
      const vid = pipVideoRefs.current[pip.id];
      if (!vid) continue;
      const isActive =
        currentTimeSec >= pip.startSec &&
        currentTimeSec < pip.startSec + Math.max(0.2, pip.durationSec);
      if (!isActive) {
        if (!vid.paused) vid.pause();
        continue;
      }
      const targetSrcTime = resolveRightOfPlayheadSourceTime(
        pip.trimStartSec,
        pip.trimEndSec,
        Math.max(0, currentTimeSec - pip.startSec),
        1,
        project.timeline.fps || 30,
        isPlaying,
      );
      vid.muted = pip.muted !== false;
      vid.volume = Math.max(0, Math.min(1, pip.volume ?? 1));
      if (Math.abs(vid.currentTime - targetSrcTime) > (isPlaying ? 0.3 : 0.002)) {
        try {
          vid.currentTime = targetSrcTime;
        } catch {
          // ignore while metadata loading
        }
      }
      if (isPlaying) {
        if (vid.paused) void vid.play().catch(() => {});
      } else {
        if (!vid.paused) vid.pause();
      }
    }
  }, [project, currentTimeSec, isPlaying]);

  if (!project) return null;

  const commitPreviewFrameDrop = async (
    capturedAtSec: number,
    track: 'video' | 'pip',
    dropTimeSec: number,
  ) => {
    const newSource = await capturePlayheadAsMediaSource({
      timeSec: capturedAtSec,
      silentToast: true,
    });
    if (!newSource) return;
    const result = await placeMediaSourceOnTimeline(newSource, dropTimeSec, {
      targetTrackOverride: track,
    });
    if (result === 'needs_confirm') {
      setToast(`'${newSource.name}' 이미지를 소스에 추가했습니다. 배치 방식을 선택하세요.`);
    }
  };

  const startPreviewFrameDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    const capturedAtSec = currentTimeSec;
    let lastHoverTrack: 'video' | 'pip' | null = null;
    let lastHoverTimeSec: number | null = null;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onCancel);
      setPreviewFrameDrag(null);
      setFrameDragGhost(null);
    };

    const resolveDropHover = (clientX: number, clientY: number, disableSnap: boolean) => {
      const els = document.elementsFromPoint(clientX, clientY);
      const trackEl = els.find((el) => {
        const attr = el.getAttribute('data-timeline-drop-track');
        return attr === 'video' || attr === 'pip';
      }) as HTMLElement | undefined;
      if (!trackEl) {
        return { track: null as 'video' | 'pip' | null, timeSec: null as number | null };
      }
      const track = trackEl.getAttribute('data-timeline-drop-track') as 'video' | 'pip';
      const rect = trackEl.getBoundingClientRect();
      const store = useAppStore.getState();
      const zoom = Math.max(10, store.timelineZoom || 60);
      let timeSec = Math.max(0, (clientX - rect.left) / zoom);
      if (!disableSnap && store.project) {
        const thresholdSec = 10 / zoom;
        const snap = snapTimelinePoint(
          timeSec,
          store.currentTimeSec,
          getTimelineAllTrackBoundaries(store.project.timeline),
          thresholdSec,
        );
        timeSec = snap.valueSec;
      }
      return { track, timeSec: Number(timeSec.toFixed(2)) };
    };

    const onMove = (ev: PointerEvent) => {
      if ((ev.buttons & 1) === 0) {
        onUp();
        return;
      }
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
        active = true;
      }
      const { track, timeSec } = resolveDropHover(ev.clientX, ev.clientY, ev.altKey);
      lastHoverTrack = track;
      lastHoverTimeSec = timeSec;
      setPreviewFrameDrag({
        dataUrl: '',
        capturedAtSec,
        hoverTrack: track,
        hoverTimeSec: timeSec,
      });
      setFrameDragGhost({
        dataUrl: '',
        capturedAtSec,
        x: ev.clientX,
        y: ev.clientY,
        hoverTrack: track,
        hoverTimeSec: timeSec,
      });
    };

    const onUp = () => {
      const shouldCommit = active && lastHoverTrack !== null && lastHoverTimeSec !== null;
      const track = lastHoverTrack;
      const timeSec = lastHoverTimeSec;
      cleanup();
      if (shouldCommit && track && timeSec !== null) {
        void commitPreviewFrameDrop(capturedAtSec, track, timeSec);
      }
    };

    const onCancel = () => {
      cleanup();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        cleanup();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onCancel);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;

    // 1) Hit-test active AI disclosure badge (drawn on top layer)
    const ai = resolveAiDisclosure(project.timeline);
    const aiVisible =
      ai.enabled &&
      ai.text.trim().length > 0 &&
      currentTimeSec >= ai.startSec &&
      currentTimeSec < ai.startSec + ai.durationSec;
    if (aiVisible && Math.abs(ai.xPercent - xPct) < 25 && Math.abs(ai.yPercent - yPct) < 10) {
      selectAiDisclosure(true);
      dragStateRef.current = {
        kind: 'ai-disclosure',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origXPercent: ai.xPercent,
        origYPercent: ai.yPercent,
        recordedUndo: false,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // 2) Hit-test nearest active free text overlay
    const visibleTexts = project.timeline.textOverlays.filter(
      (t) => currentTimeSec >= t.startSec && currentTimeSec <= t.endSec,
    );
    const hit = [...visibleTexts]
      .reverse()
      .find((t) => Math.abs(t.xPercent - xPct) < 22 && Math.abs(t.yPercent - yPct) < 12);

    if (hit) {
      selectText(hit.id);
      dragStateRef.current = {
        kind: 'text',
        textId: hit.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origXPercent: hit.xPercent,
        origYPercent: hit.yPercent,
        recordedUndo: false,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // 3) Hit-test active V2 PIP clips (top-most first)
    const activePips = (project.timeline.pipClips ?? []).filter(
      (p) => currentTimeSec >= p.startSec && currentTimeSec < p.startSec + Math.max(0.2, p.durationSec),
    );
    const hitPip = [...activePips].reverse().find((p) => {
      const box = pipBoxRefs.current[p.id];
      if (box) {
        const br = box.getBoundingClientRect();
        return (
          e.clientX >= br.left &&
          e.clientX <= br.right &&
          e.clientY >= br.top &&
          e.clientY <= br.bottom
        );
      }
      return Math.abs(p.xPercent - xPct) < p.widthPercent / 2 && Math.abs(p.yPercent - yPct) < 18;
    });

    if (hitPip) {
      startPipMoveDrag(e, hitPip);
    } else {
      selectText(null);
      selectAiDisclosure(false);
      selectPip(null);
      if (e.button === 0) {
        startPreviewFrameDrag(e);
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    if ((e.buttons & 1) === 0) {
      handleCanvasPointerUp();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const dxPct = ((e.clientX - drag.startClientX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startClientY) / rect.height) * 100;
    const snapped = snapPreviewOverlayPosition(
      drag.origXPercent + dxPct,
      drag.origYPercent + dyPct,
      e.altKey ? 0 : 2.0,
    );
    setCenterSnapGuides((prev) =>
      prev.x === snapped.snappedCenterX && prev.y === snapped.snappedCenterY
        ? prev
        : { x: snapped.snappedCenterX, y: snapped.snappedCenterY },
    );
    const nextPos = {
      xPercent: snapped.xPercent,
      yPercent: snapped.yPercent,
    };
    const shouldRecord = !drag.recordedUndo;
    drag.recordedUndo = true;
    if (drag.kind === 'ai-disclosure') {
      updateAiDisclosure(nextPos, shouldRecord);
    } else if (drag.kind === 'pip' && drag.pipId) {
      updatePipClip(drag.pipId, nextPos, shouldRecord);
    } else if (drag.textId) {
      updateTextOverlay(drag.textId, nextPos, shouldRecord);
    }
  };

  const startPipResizeDrag = (
    e: React.PointerEvent<HTMLElement>,
    pip: PipClip,
    handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const stage = stageBoxRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origWidth = pip.widthPercent;
    let recordedUndo = false;

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if ((ev.buttons & 1) === 0) {
        onUp();
        return;
      }
      const dxPct = ((ev.clientX - startClientX) / stageRect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / stageRect.height) * 100;
      let deltaWidth = 0;
      if (handle === 'e' || handle === 'ne' || handle === 'se') {
        deltaWidth = dxPct * 2;
      } else if (handle === 'w' || handle === 'nw' || handle === 'sw') {
        deltaWidth = -dxPct * 2;
      } else if (handle === 's') {
        deltaWidth = dyPct * 2;
      } else if (handle === 'n') {
        deltaWidth = -dyPct * 2;
      }
      const nextWidth = Math.max(5, Math.min(100, Number((origWidth + deltaWidth).toFixed(1))));
      const shouldRecord = !recordedUndo;
      recordedUndo = true;
      updatePipClip(pip.id, { widthPercent: nextWidth }, shouldRecord);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  };

  const startPipMoveDrag = (e: React.PointerEvent<HTMLElement>, pip: PipClip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const stage = stageBoxRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    selectPip(pip.id);
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = pip.xPercent;
    const origY = pip.yPercent;
    let moved = false;
    let recordedUndo = false;

    const onUp = () => {
      setCenterSnapGuides({ x: false, y: false });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if ((ev.buttons & 1) === 0) {
        onUp();
        return;
      }
      if (!moved && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 3) {
        return;
      }
      moved = true;
      const dxPct = ((ev.clientX - startClientX) / stageRect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / stageRect.height) * 100;
      const snapped = snapPreviewOverlayPosition(
        origX + dxPct,
        origY + dyPct,
        ev.altKey ? 0 : 2.0,
      );
      setCenterSnapGuides((prev) =>
        prev.x === snapped.snappedCenterX && prev.y === snapped.snappedCenterY
          ? prev
          : { x: snapped.snappedCenterX, y: snapped.snappedCenterY },
      );
      const shouldRecord = !recordedUndo;
      recordedUndo = true;
      updatePipClip(pip.id, { xPercent: snapped.xPercent, yPercent: snapped.yPercent }, shouldRecord);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  };

  const handleCanvasPointerUp = () => {
    dragStateRef.current = null;
    setCenterSnapGuides({ x: false, y: false });
  };

  useEffect(() => {
    if (!draggingMediaSource) {
      setSourceDropActive(false);
    }
  }, [draggingMediaSource]);

  const confirmPreviewDropTrack = (track: 'video' | 'pip') => {
    if (!pendingPreviewDrop) return;
    const { source, timeSec, pipPosition } = pendingPreviewDrop;
    setPendingPreviewDrop(null);
    void placeMediaSourceOnTimeline(source, timeSec, {
      targetTrackOverride: track,
      pipPosition: track === 'pip' ? pipPosition : undefined,
    });
  };

  useEffect(() => {
    if (!pendingPreviewDrop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPendingPreviewDrop(null);
      } else if (e.key === '1') {
        e.preventDefault();
        confirmPreviewDropTrack('video');
      } else if (e.key === '2') {
        e.preventDefault();
        confirmPreviewDropTrack('pip');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pendingPreviewDrop]);

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!draggingMediaSource) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!sourceDropActive) setSourceDropActive(true);
  };

  const handleStageDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!draggingMediaSource) return;
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setSourceDropActive(false);
    }
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!draggingMediaSource) return;
    e.preventDefault();
    e.stopPropagation();
    const source = draggingMediaSource;
    setSourceDropActive(false);
    setDraggingMediaSource(null);

    if (source.kind === 'image' || source.kind === 'video') {
      let pipPosition: { xPercent: number; yPercent: number } | undefined;
      if (stageBoxRef.current) {
        const rect = stageBoxRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          pipPosition = {
            xPercent: Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100)),
            yPercent: Math.max(8, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100)),
          };
        }
      }
      setPendingPreviewDrop({
        source,
        timeSec: currentTimeSec,
        pipPosition,
      });
      return;
    }

    const audioTrack: SourceTargetTrack = getTargetTrackForSourceKind(source.kind);
    void placeMediaSourceOnTimeline(source, currentTimeSec, {
      targetTrackOverride: audioTrack,
    });
  };

  const previewDropHintLabel = draggingMediaSource
    ? draggingMediaSource.kind === 'image' || draggingMediaSource.kind === 'video'
      ? `놓아서 V1 / V2 트랙 선택 (${formatTimecode(currentTimeSec)})`
      : `${getTargetTrackLabel(getTargetTrackForSourceKind(draggingMediaSource.kind))}에 배치 (${formatTimecode(currentTimeSec)})`
    : null;

  return (
    <div
      className="flex flex-col h-full bg-zinc-950 rounded-2xl border border-zinc-800 overflow-hidden"
      onDragOver={handleStageDragOver}
      onDragLeave={handleStageDragLeave}
      onDrop={handleStageDrop}
    >
      {/* Stage */}
      <div className="preview-dot-bg flex-1 min-h-0 flex items-center justify-center p-1 relative">
        {sourceDropActive && draggingMediaSource && previewDropHintLabel && (
          <div className="pointer-events-none absolute inset-2 z-40 rounded-xl border-2 border-dashed border-indigo-400 bg-indigo-500/10 flex items-center justify-center">
            <div className="theme-keep-dark px-3.5 py-2 rounded-lg bg-zinc-950/90 border border-indigo-400/70 text-xs font-semibold text-white shadow-xl">
              {previewDropHintLabel}
            </div>
          </div>
        )}
        {pendingPreviewDrop && (
          <div
            onClick={() => setPendingPreviewDrop(null)}
            className="absolute inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="theme-keep-dark w-full max-w-[300px] rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl p-4 space-y-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-white">배치할 트랙 선택</div>
                <div className="text-[11px] text-zinc-400 truncate">
                  {pendingPreviewDrop.source.name} · {formatTimecode(pendingPreviewDrop.timeSec)}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => confirmPreviewDropTrack('video')}
                  className="px-3 py-2.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/50 text-left transition cursor-pointer"
                >
                  <div className="text-xs font-bold text-sky-300">V1 메인</div>
                  <div className="text-[10px] text-zinc-300 mt-0.5">배경·메인 트랙</div>
                </button>
                <button
                  type="button"
                  onClick={() => confirmPreviewDropTrack('pip')}
                  className="px-3 py-2.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/60 text-left transition cursor-pointer"
                >
                  <div className="text-xs font-bold text-indigo-300">V2 PIP</div>
                  <div className="text-[10px] text-zinc-300 mt-0.5">드롭 위치 오버레이</div>
                </button>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPendingPreviewDrop(null)}
                  className="text-[11px] text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
                >
                  취소 (Esc)
                </button>
              </div>
            </div>
          </div>
        )}
        <div
          ref={stageBoxRef}
          className="relative bg-black rounded-xl overflow-hidden shadow-2xl border border-zinc-800"
          style={{
            aspectRatio: `${spec.width} / ${spec.height}`,
            height: project.format === 'shorts' ? '100%' : 'auto',
            width: project.format === 'longform' ? '100%' : 'auto',
            maxHeight: '100%',
            maxWidth: '100%',
          }}
        >
          {project.timeline.videoClips.length > 0 ? (
            <div
              className="absolute inset-0 overflow-hidden"
              style={
                qualityScale < 1
                  ? {
                      width: `${qualityScale * 100}%`,
                      height: `${qualityScale * 100}%`,
                      transform: `scale(${1 / qualityScale})`,
                      transformOrigin: 'top left',
                      willChange: 'transform',
                    }
                  : undefined
              }
            >
              {[0, 1].map((idx) => (
                <video
                  key={idx}
                  ref={(el) => {
                    videoRefs.current[idx] = el;
                  }}
                  crossOrigin="anonymous"
                  playsInline
                  preload="auto"
                  className="absolute inset-0 w-full h-full object-contain"
                  style={activeWindow ? slotStyle(idx) : { opacity: 0, zIndex: 0 }}
                />
              ))}
              {activeWindow && activeTransitionStyles?.flashOverlay && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={activeTransitionStyles.flashOverlay}
                />
              )}
            </div>
          ) : totalDur > 0 ? null : (
            <div className="w-full h-full flex flex-col items-center justify-center text-zinc-500 text-sm gap-2 p-6 text-center">
              <Film className="w-8 h-8 text-zinc-700" />
              <span>타임라인에 영상 클립이 없습니다.</span>
              <span className="text-xs text-zinc-600">
                2단계에서 클립을 생성하거나 아래 [+ 클립 추가]로 MP4를 불러오세요.
              </span>
            </div>
          )}

          {/* V2 PIP Clips Layer */}
          {(project.timeline.pipClips ?? [])
            .filter(
              (pip) =>
                currentTimeSec >= pip.startSec &&
                currentTimeSec < pip.startSec + Math.max(0.2, pip.durationSec),
            )
            .map((pip) => {
              const elapsed = currentTimeSec - pip.startSec;
              const fadeAlpha = computeFadeAlpha(
                elapsed,
                Math.max(0.2, pip.durationSec),
                pip.fadeInSec ?? 0,
                pip.fadeOutSec ?? 0,
              );
              const stageWidth = stageBoxRef.current?.clientWidth || spec.width;
              const stageHeight = stageBoxRef.current?.clientHeight || spec.height;
              const stageScale = stageWidth / 1080;
              const anim = computePipAnimationFrame(pip, elapsed, stageWidth, stageHeight);
              const totalRot = (pip.rotation ?? 0) + anim.rotationDeg;
              const radiusPx = Math.max(0, (pip.borderRadius ?? 0) * stageScale);
              const borderPx = pip.borderEnabled
                ? Math.max(1, (pip.borderWidth ?? 4) * stageScale)
                : 0;

              return (
                <div
                  key={pip.id}
                  ref={(el) => {
                    pipBoxRefs.current[pip.id] = el;
                  }}
                  style={{
                    left: `${pip.xPercent}%`,
                    top: `${pip.yPercent}%`,
                    width: `${pip.widthPercent}%`,
                    transform: `translate(-50%, -50%) translate(${anim.offsetXPx.toFixed(2)}px, ${anim.offsetYPx.toFixed(2)}px) rotate(${totalRot.toFixed(2)}deg) scale(${anim.scale.toFixed(4)})`,
                    opacity: Math.max(
                      0,
                      Math.min(1, (pip.opacity ?? 1) * fadeAlpha * anim.opacityMultiplier),
                    ),
                    borderRadius: `${radiusPx}px`,
                    border: borderPx > 0 ? `${borderPx}px solid ${pip.borderColor || '#FFFFFF'}` : undefined,
                  }}
                  className="absolute z-[5] overflow-hidden shadow-lg pointer-events-none"
                >
                  {pip.kind === 'image' ? (
                    <img
                      src={toMediaUrl(pip.filePath)}
                      alt={pip.name}
                      crossOrigin="anonymous"
                      draggable={false}
                      onLoad={() => setPipLayoutVersion((v) => v + 1)}
                      className="w-full h-auto block select-none"
                    />
                  ) : (
                    <video
                      ref={(el) => {
                        pipVideoRefs.current[pip.id] = el;
                        if (el) audioMeterBus.connectElement(el);
                      }}
                      crossOrigin="anonymous"
                      src={toMediaUrl(pip.filePath)}
                      playsInline
                      preload="auto"
                      muted={pip.muted !== false}
                      onLoadedMetadata={() => setPipLayoutVersion((v) => v + 1)}
                      className="w-full h-auto block select-none"
                    />
                  )}
                </div>
              );
            })}

          <canvas
            ref={canvasRef}
            width={canvasPixelSize?.width ?? spec.width}
            height={canvasPixelSize?.height ?? spec.height}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            className="absolute inset-0 z-10 w-full h-full cursor-move"
          />

          {/* Selected V2 PIP Interactive Move & Resize Handles */}
          {(() => {
            const activeSelectedPip = (project.timeline.pipClips ?? []).find(
              (pip) =>
                pip.id === selectedPipId &&
                currentTimeSec >= pip.startSec &&
                currentTimeSec < pip.startSec + Math.max(0.2, pip.durationSec),
            );
            if (!activeSelectedPip) return null;
            const box = pipBoxRefs.current[activeSelectedPip.id];
            const stage = stageBoxRef.current;
            const heightPct =
              box && stage && stage.clientHeight > 0
                ? (box.offsetHeight / stage.clientHeight) * 100
                : undefined;

            const handles: Array<{
              id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
              className: string;
            }> = [
              { id: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize' },
              { id: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
              { id: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize' },
              { id: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
              { id: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
              { id: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
              { id: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
              { id: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
            ];

            return (
              <div
                onPointerDown={(e) => startPipMoveDrag(e, activeSelectedPip)}
                style={{
                  left: `${activeSelectedPip.xPercent}%`,
                  top: `${activeSelectedPip.yPercent}%`,
                  width: `${activeSelectedPip.widthPercent}%`,
                  height: heightPct ? `${heightPct}%` : undefined,
                  aspectRatio: heightPct ? undefined : '16 / 9',
                  transform: `translate(-50%, -50%) rotate(${activeSelectedPip.rotation ?? 0}deg)`,
                }}
                className="absolute z-20 border-2 border-cyan-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
              >
                {handles.map((h) => (
                  <div
                    key={h.id}
                    onPointerDown={(e) => startPipResizeDrag(e, activeSelectedPip, h.id)}
                    className={`absolute w-2.5 h-2.5 bg-white border-2 border-cyan-500 rounded-sm shadow ${h.className}`}
                  />
                ))}
              </div>
            );
          })()}

          {centerSnapGuides.x && (
            <div
              aria-hidden="true"
              className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-sky-400/90 z-20 pointer-events-none shadow-[0_0_8px_rgba(56,189,248,0.85)]"
            />
          )}
          {centerSnapGuides.y && (
            <div
              aria-hidden="true"
              className="absolute left-0 right-0 top-1/2 -translate-y-1/2 border-t-2 border-dashed border-sky-400/90 z-20 pointer-events-none shadow-[0_0_8px_rgba(56,189,248,0.85)]"
            />
          )}
        </div>
      </div>

      {/* Transport Bar */}
      <div className="h-7 px-2.5 border-t border-zinc-800 bg-zinc-900/90 grid grid-cols-[1fr_auto_1fr] items-center gap-2 shrink-0">
        {/* Left: Timecode + Preview Quality */}
        <div className="justify-self-start flex items-center gap-2 whitespace-nowrap">
          <div className="text-[11.5px] font-mono tabular-nums text-zinc-300">
            {formatSmpteTimecode(currentTimeSec, project.timeline.fps)}{' '}
            <span className="text-zinc-600">/</span>{' '}
            <span className="text-zinc-400">
              {formatSmpteTimecode(totalDur, project.timeline.fps)}
            </span>
          </div>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <label className="flex items-center gap-1.5 text-[11.5px] text-zinc-400">
            <span>재생품질</span>
            <select
              value={previewQuality}
              onChange={(e) => setPreviewQuality(e.target.value as PreviewQuality)}
              title="미리보기 품질 (저사양 PC에서는 85% 또는 60%로 낮추면 재생이 부드러워집니다)"
              aria-label="재생품질"
              className="h-5 px-1.5 rounded bg-zinc-800/80 hover:bg-zinc-700/80 border border-zinc-700/80 text-[11px] font-medium text-zinc-200 focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="100">100%</option>
              <option value="85">85%</option>
              <option value="60">60%</option>
            </select>
          </label>
        </div>

        {/* Center: Playback Controls */}
        <div className="justify-self-center flex items-center gap-2">
          <button
            onClick={() => {
              setIsPlaying(false);
              setCurrentTime(0);
            }}
            className="p-0.5 text-zinc-300 hover:text-zinc-100 cursor-pointer transition-colors"
            title="처음으로"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className={`p-0.5 flex items-center justify-center cursor-pointer transition-colors ${
              isPlaying
                ? 'text-rose-400 hover:text-rose-300'
                : 'text-zinc-200 hover:text-zinc-100'
            }`}
            title="재생/일시정지 (Space)"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
        </div>

        {/* Right: Add as Source, Thumbnail Bg, Safe Zone, Video Spec */}
        <div className="justify-self-end flex items-center gap-1.5 whitespace-nowrap">
          <button
            onClick={() => void capturePlayheadAsMediaSource()}
            disabled={!activeWindow || capturingFrameAsSource}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium text-zinc-200 hover:text-indigo-200 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
            title="현재 재생헤드 위치의 프레임을 이미지로 캡처하여 사용자 소스에 추가"
          >
            <ImagePlus
              className={`w-3.5 h-3.5 text-indigo-400 ${capturingFrameAsSource ? 'animate-pulse' : ''}`}
            />
            {capturingFrameAsSource ? '추가 중...' : '소스로 추가'}
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => void capturePlayheadAsThumbnailBg()}
            disabled={!activeWindow || capturingThumbnailFrame}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium text-zinc-200 hover:text-amber-200 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
            title="현재 재생헤드 위치의 프레임을 썸네일 배경으로 지정"
          >
            <Camera className={`w-3.5 h-3.5 text-amber-400 ${capturingThumbnailFrame ? 'animate-pulse' : ''}`} />
            {capturingThumbnailFrame ? '지정 중...' : '썸네일 배경'}
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setShowSafeZone(!showSafeZone)}
            className={`flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              showSafeZone
                ? 'text-sky-300 hover:text-sky-200 font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <AreaIcon className="w-3.5 h-3.5" />
            {project.format === 'shorts' ? '쇼츠 세이프존' : '세이프존'}
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span className="text-[11.5px] text-zinc-500">
            {spec.width}×{spec.height} · {project.timeline.fps || 30}fps
          </span>
        </div>
      </div>

      {frameDragGhost && (
        <div
          style={{
            left: `${frameDragGhost.x + 14}px`,
            top: `${frameDragGhost.y + 14}px`,
          }}
          className="fixed z-[9999] pointer-events-none flex items-center gap-2 p-1.5 rounded-lg bg-zinc-900/95 border border-indigo-400/80 shadow-2xl backdrop-blur-sm"
        >
          {frameDragGhost.dataUrl ? (
            <img
              src={frameDragGhost.dataUrl}
              alt="프레임 캡처 미리보기"
              className={`${
                project.format === 'shorts' ? 'w-9 h-16' : 'w-16 h-9'
              } rounded object-cover border border-zinc-700 bg-black shrink-0`}
            />
          ) : (
            <div
              className={`${
                project.format === 'shorts' ? 'w-9 h-16' : 'w-16 h-9'
              } rounded border border-zinc-700 bg-zinc-800 flex items-center justify-center shrink-0`}
            >
              <Camera className="w-4 h-4 text-indigo-300 animate-pulse" />
            </div>
          )}
          <div className="pr-1.5 space-y-0.5">
            <div className="text-[11px] font-semibold text-zinc-100 whitespace-nowrap">
              프레임 캡처 ({formatTimecode(frameDragGhost.capturedAtSec)})
            </div>
            <div
              className={`text-[10px] font-medium whitespace-nowrap ${
                frameDragGhost.hoverTrack ? 'text-indigo-300' : 'text-zinc-400'
              }`}
            >
              {frameDragGhost.hoverTrack === 'video'
                ? `V1 영상 트랙 (${formatTimecode(frameDragGhost.hoverTimeSec ?? 0)})에 놓기`
                : frameDragGhost.hoverTrack === 'pip'
                  ? `V2 PIP 트랙 (${formatTimecode(frameDragGhost.hoverTimeSec ?? 0)})에 놓기`
                  : 'V1 또는 V2 타임라인으로 드래그'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
