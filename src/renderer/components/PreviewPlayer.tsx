import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  ShieldCheck,
  Film,
  Camera,
} from 'lucide-react';
import { FORMAT_SPECS } from '../../shared/presets';
import { renderOverlayFrame } from '../../shared/overlayRenderer';
import {
  type ClipWindow,
  computeClipWindows,
  computeFadeAlpha,
  computeTotalTimelineDuration,
  formatTimecode,
  getActiveAudioVolumeFactor,
  resolveAiDisclosure,
  resolvePreviewPlaybackState,
  snapPreviewOverlayPosition,
} from '../../shared/timelineUtils';
import type { TransitionType } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { ensureFontsLoadedForText, ensureFreeFontsLoaded } from './FontSelector';
import { resolveThumbnailFontPreset } from '../../shared/presets';

export const PreviewPlayer: React.FC = () => {
  const {
    project,
    currentTimeSec,
    isPlaying,
    audioScrubEnabled,
    isScrubbingPlayhead,
    showSafeZone,
    selectedTextId,
    selectedAiDisclosure,
    setCurrentTime,
    setIsPlaying,
    setShowSafeZone,
    updateTextOverlay,
    updateAiDisclosure,
    selectText,
    selectAiDisclosure,
    capturingThumbnailFrame,
    capturePlayheadAsThumbnailBg,
  } = useAppStore();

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
  const [centerSnapGuides, setCenterSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});
  const lastVideoScrubSeekMsRef = useRef<number>(0);
  const lastAudioScrubSeekMsRef = useRef<number>(0);
  const dragStateRef = useRef<{
    kind: 'text' | 'ai-disclosure';
    textId?: string;
    startClientX: number;
    startClientY: number;
    origXPercent: number;
    origYPercent: number;
    recordedUndo: boolean;
  } | null>(null);

  const spec = project ? FORMAT_SPECS[project.format] : FORMAT_SPECS.shorts;
  const totalDur = project ? computeTotalTimelineDuration(project.timeline) : 0;
  const windows = project
    ? computeClipWindows(project.timeline.videoClips, project.timeline.transitions)
    : [];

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

  // Master playback loop
  useEffect(() => {
    if (!isPlaying || !project) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      const st = useAppStore.getState();
      const cur = st.currentTimeSec;
      const stopAt = st.playbackStopAtSec;
      const maxDur = computeTotalTimelineDuration(project.timeline);
      const next = cur + dt;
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
  }, [isPlaying, project, setCurrentTime, setIsPlaying]);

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

      const speed = Math.min(2.0, Math.max(0.5, win.clip.speed || 1));
      video.playbackRate = speed;

      const clipVol = win.clip.muted
        ? 0
        : Math.min(1, Math.max(0, win.clip.volume * project.timeline.audioMix.clipMasterVolume));
      const desiredVol =
        role === 'active'
          ? clipVol * (inTransitionOverlap ? transitionProgress : 1) * activeClipFadeAlpha
          : role === 'prev' && !scrubAudioActive
            ? clipVol * (1 - transitionProgress) * prevClipFadeAlpha
            : 0;
      video.volume = Math.min(1, Math.max(0, desiredVol));
      video.muted = desiredVol <= 0;

      const localTime =
        role === 'preload'
          ? win.clip.trimStartSec
          : win.clip.trimStartSec + Math.max(0, currentTimeSec - win.timelineStartSec) * speed;
      video.dataset.pendingSeek = String(localTime);

      const canScrubAudio =
        scrubAudioActive &&
        role === 'active' &&
        desiredVol > 0 &&
        win.clip.hasAudio &&
        !win.clip.muted;
      const shouldPlay = (isPlaying && role !== 'preload') || canScrubAudio;
      const nowMs = performance.now();
      const canSeekScrub = !scrubAudioActive || nowMs - lastVideoScrubSeekMsRef.current >= 75;
      const tolerance = scrubAudioActive ? 0.06 : shouldPlay ? 0.25 : 0.05;
      if (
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
            a.track !== 'bgm' &&
            currentTimeSec >= a.startSec &&
            currentTimeSec <= a.startSec + (a.trimEndSec - a.trimStartSec),
        ));

    const nowMs = performance.now();
    const canScrubSeekAudio = !scrubAudioActive || nowMs - lastAudioScrubSeekMsRef.current >= 75;
    let didAudioScrubSeek = false;

    for (const ac of project.timeline.audioClips) {
      let el = audioRefs.current[ac.id];
      if (!el) {
        el = new Audio(toMediaUrl(ac.filePath));
        audioRefs.current[ac.id] = el;
      } else if (el.dataset.srcPath !== ac.filePath) {
        el.src = toMediaUrl(ac.filePath);
      }
      el.dataset.srcPath = ac.filePath;
      el.loop = ac.loop && ac.track === 'bgm';

      const sourceSegDur = Math.max(0.1, ac.trimEndSec - ac.trimStartSec);
      const hasExplicitLoopDur =
        ac.track === 'bgm' &&
        ac.loop &&
        typeof ac.durationSec === 'number' &&
        Number.isFinite(ac.durationSec) &&
        ac.durationSec > 0;
      const playbackDur = hasExplicitLoopDur ? Math.max(0.3, ac.durationSec!) : sourceSegDur;
      const unboundedLoop = ac.loop && !hasExplicitLoopDur;
      const local = currentTimeSec - ac.startSec;
      const inRange = local >= 0 && (unboundedLoop || local <= playbackDur);

      if ((isPlaying || scrubAudioActive) && inRange) {
        const master =
          ac.track === 'bgm'
            ? project.timeline.audioMix.bgmMasterVolume
            : project.timeline.audioMix.ttsMasterVolume;
        let vol = getActiveAudioVolumeFactor(ac, currentTimeSec) * master;
        if (ac.track === 'bgm' && hasActiveVoice) {
          const duckLinear = Math.pow(10, (project.timeline.audioMix.duckingAmountDb || -12) / 20);
          vol *= duckLinear;
        }
        el.volume = Math.min(1, Math.max(0, vol));

        const targetOffset = ac.trimStartSec + (ac.loop ? local % sourceSegDur : local);
        const audioTolerance = scrubAudioActive ? 0.08 : 0.3;
        if (Math.abs(el.currentTime - targetOffset) > audioTolerance && canScrubSeekAudio) {
          try {
            el.currentTime = targetOffset;
            didAudioScrubSeek = true;
          } catch {
            // ignore
          }
        }
        if (el.paused && (!scrubAudioActive || canScrubSeekAudio)) {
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
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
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
  }, [projectIdForCanvas, projectFormatForCanvas]);

  // Draw live WYSIWYG overlay canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !project) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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

    drawOverlay();

    const activeSubs = project.timeline.subtitles.filter(
      (s) => currentTimeSec >= s.startSec && currentTimeSec <= s.endSec,
    );
    const activeTexts = project.timeline.textOverlays.filter(
      (t) => currentTimeSec >= t.startSec && currentTimeSec <= t.endSec,
    );
    const aiCfg = resolveAiDisclosure(project.timeline);
    const activeAiText =
      aiCfg.enabled &&
      currentTimeSec >= aiCfg.startSec &&
      currentTimeSec < aiCfg.startSec + aiCfg.durationSec
        ? aiCfg.text
        : '';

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

    const allSubsetsReady = usedFonts.every((ff) => {
      const p = resolveThumbnailFontPreset(ff);
      const primary = p.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      const weight = p.fontWeight ?? 700;
      return document.fonts.check(`${weight} 48px "${primary}"`, combinedText);
    });
    if (allSubsetsReady) return;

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

  if (!project) return null;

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
    } else {
      selectText(null);
      selectAiDisclosure(false);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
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
    } else if (drag.textId) {
      updateTextOverlay(drag.textId, nextPos, shouldRecord);
    }
  };

  const handleCanvasPointerUp = () => {
    dragStateRef.current = null;
    setCenterSnapGuides({ x: false, y: false });
  };

  return (
    <div className="flex flex-col h-full bg-zinc-950 rounded-2xl border border-zinc-800 overflow-hidden">
      {/* Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-1 bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:16px_16px]">
        <div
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
            <>
              {[0, 1].map((idx) => (
                <video
                  key={idx}
                  ref={(el) => {
                    videoRefs.current[idx] = el;
                  }}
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
            </>
          ) : totalDur > 0 ? null : (
            <div className="w-full h-full flex flex-col items-center justify-center text-zinc-500 text-sm gap-2 p-6 text-center">
              <Film className="w-8 h-8 text-zinc-700" />
              <span>타임라인에 영상 클립이 없습니다.</span>
              <span className="text-xs text-zinc-600">
                2단계에서 클립을 생성하거나 아래 [+ 클립 추가]로 MP4를 불러오세요.
              </span>
            </div>
          )}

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
      <div className="h-7 px-2.5 border-t border-zinc-800 bg-zinc-900/90 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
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
          <div className="text-xs font-mono text-zinc-300 ml-1">
            {formatTimecode(currentTimeSec)} <span className="text-zinc-600">/</span>{' '}
            <span className="text-zinc-400">{formatTimecode(totalDur)}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void capturePlayheadAsThumbnailBg()}
            disabled={!activeWindow || capturingThumbnailFrame}
            className="flex items-center gap-1 px-0.5 py-0 text-xs font-medium text-zinc-200 hover:text-amber-200 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
            title="현재 재생헤드 위치의 프레임을 썸네일 배경으로 지정"
          >
            <Camera className={`w-3.5 h-3.5 text-amber-400 ${capturingThumbnailFrame ? 'animate-pulse' : ''}`} />
            {capturingThumbnailFrame ? '지정 중...' : '썸네일 배경'}
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setShowSafeZone(!showSafeZone)}
            className={`flex items-center gap-1 px-0.5 py-0 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              showSafeZone
                ? 'text-sky-300 hover:text-sky-200 font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {project.format === 'shorts' ? '쇼츠 세이프존' : '세이프존'}
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span className="text-xs text-zinc-500">
            {spec.width}×{spec.height}
          </span>
        </div>
      </div>
    </div>
  );
};
