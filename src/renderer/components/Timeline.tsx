import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { v4 as uuidv4 } from 'uuid';
import {
  Scissors,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  MoveHorizontal,
  Plus,
  Music,
  Sparkles,
  ArrowLeftRight,
  Wand2,
  ShieldAlert,
  Play,
  Magnet,
  Loader2,
  Timer,
  Volume2,
  VolumeX,
  ChevronDown,
  Keyboard,
  MousePointer2,
  Hand,
  Gauge,
  ArrowLeftToLine,
  ArrowRightToLine,
  SplitSquareHorizontal,
} from 'lucide-react';
import { NARRATION_LANGUAGE_OPTIONS } from '../../shared/presets';
import { resolveSceneNarrationStyle } from '../../shared/projectUtils';
import {
  buildSmoothConnectionPatch,
  buildSubtitlesFromPlan,
  computeClipWindows,
  computeFitToViewZoom,
  computeSpanTrackGaps,
  computeTimelineTrackLayout,
  computeTotalTimelineDuration,
  computeVideoTimelineGaps,
  formatTimecode,
  getAiDisclosureSpans,
  getAudioClipTimelineDuration,
  getTargetTrackForSourceKind,
  getTimelineAllTrackBoundaries,
  isSourceAllowedOnTrack,
  normalizeMarqueeRect,
  rectsIntersect,
  resolveAiDisclosure,
  rippleResizeTimelineItem,
  snapPlayheadToClipBoundaries,
  snapTimeToFrameBoundary,
  snapTimelinePoint,
  snapTimelineSpanMove,
  type MultiMoveSnapshot,
  type ResizableTimelineItemKind,
  type RippleResizeTarget,
  type SnapExcludeTarget,
  type SourceTargetTrack,
  type StillInfoByClipId,
  type TimelineGapTrack,
  type TimelineTrackGap,
} from '../../shared/timelineUtils';
import { useAppStore } from '../store/useAppStore';
import { AudioWaveform } from './AudioWaveform';
import { AudioLevelMeter } from './AudioLevelMeter';
import { BgmGeneratorModal } from './BgmGeneratorModal';
import { SfxGeneratorModal } from './SfxGeneratorModal';
import { SttMutedClipsModal } from './SttMutedClipsModal';
import { TimelineItemDurationModal } from './TimelineItemDurationModal';
import { ClipThumbnail } from './ClipThumbnail';
import { toMediaUrl } from '../utils/mediaUrl';
import type { AudioClip, PipClip } from '../../shared/types';

const LABEL_COL_PX = 204;

export const Timeline: React.FC<{ onOpenShortcuts?: () => void }> = ({
  onOpenShortcuts,
}) => {
  const {
    project,
    settings,
    currentTimeSec,
    timelineZoom,
    selectedClipId,
    selectedClipIds,
    selectedVideoAudioClipId,
    selectedPipId,
    selectedPipIds,
    selectedAudioId,
    selectedAudioIds,
    selectedSubtitleId,
    selectedSubtitleIds,
    selectedTextId,
    selectedTextIds,
    selectedAiDisclosure,
    selectedAiDisclosureSpanId,
    selectedGap,
    bridgeFocusRequest,
    pastTimelines,
    futureTimelines,
    setCurrentTime,
    playRange,
    setTimelineZoom,
    selectClip,
    selectPip,
    toggleClipSelection,
    selectClipPairRange,
    focusClipBridge,
    focusFadeSettings,
    selectAudio,
    selectVideoAudioClip,
    detachVideoAudioClip,
    selectSubtitle,
    toggleSubtitleSelection,
    selectSubtitleRange,
    selectText,
    selectAiDisclosure,
    selectTimelineGap,
    setMarqueeSelection,
    clearSelection,
    splitSelectedClipAtPlayhead,
    splitTimelineItemAtTime,
    trimSelectedTimelineItemAtPlayhead,
    deleteSelectedClip,
    deleteTimelineGap,
    deleteSelectedTimelineItems,
    moveSelectedTimelineItems,
    duplicateSelectedClip,
    duplicateTimelineItemForDrag,
    moveVideoClipToTime,
    reorderClips,
    reorderSelectedClips,
    updateClip,
    addPipClip,
    updatePipClip,
    deletePipClip,
    addAudioClip,
    updateAudioClip,
    deleteAudioClip,
    setSubtitles,
    updateSubtitle,
    deleteSubtitle,
    updateTextOverlay,
    deleteTextOverlay,
    updateAiDisclosure,
    duplicateAiDisclosureSpan,
    updateAiDisclosureSpan,
    deleteAiDisclosureSpan,
    updateProject,
    undoTimeline,
    redoTimeline,
    syncGeneratedClipsToTimeline,
    matchVideoClipsToTtsDurations,
    timelineZoomNeedsAutoFit,
    setTimelineZoomNeedsAutoFit,
    audioScrubEnabled,
    setAudioScrubEnabled,
    setIsScrubbingPlayhead,
    setSettingsOpen,
    updateSettings,
    setToast,
    draggingMediaSource,
    previewFrameDrag,
    setDraggingMediaSource,
    placeMediaSourceOnTimeline,
  } = useAppStore();

  const autoFitVideoToTts = Boolean(settings?.autoFitVideoToTts);

  const timelineRootRef = useRef<HTMLDivElement | null>(null);
  const tracksRef = useRef<HTMLDivElement | null>(null);
  const tracksContentRef = useRef<HTMLDivElement | null>(null);
  const scrubCleanupRef = useRef<(() => void) | null>(null);
  const marqueeCleanupRef = useRef<(() => void) | null>(null);
  const didMarqueeDragRef = useRef(false);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const sceneClipPickerRef = useRef<HTMLDivElement | null>(null);
  const ttsSourcePickerRef = useRef<HTMLDivElement | null>(null);
  const sttSourcePickerRef = useRef<HTMLDivElement | null>(null);
  const [draggedClipIndex, setDraggedClipIndex] = useState<number | null>(null);
  const [sourceDropHover, setSourceDropHover] = useState<{
    track: SourceTargetTrack;
    timeSec: number;
    valid: boolean;
  } | null>(null);
  const [smoothConnecting, setSmoothConnecting] = useState(false);
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [sttGenerating, setSttGenerating] = useState(false);
  const [bgmModalOpen, setBgmModalOpen] = useState(false);
  const [sfxModalOpen, setSfxModalOpen] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [activeSnapSec, setActiveSnapSec] = useState<number | null>(null);
  const [tracksClientWidth, setTracksClientWidth] = useState(1044);
  const [videoAudioExpanded, setVideoAudioExpanded] = useState(false);
  const [timelineTool, setTimelineTool] = useState<'select' | 'hand' | 'rate' | 'razor'>('select');
  const [isHandPanning, setIsHandPanning] = useState(false);
  const [razorHoverSec, setRazorHoverSec] = useState<number | null>(null);
  const [toolbarTooltip, setToolbarTooltip] = useState<{
    title: string;
    desc: string;
    shortcut?: string;
    x: number;
    y: number;
  } | null>(null);

  const getToolTipHandlers = (title: string, desc: string, shortcut?: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = Math.max(124, Math.min(window.innerWidth - 124, rect.left + rect.width / 2));
      setToolbarTooltip({ title, desc, shortcut, x, y: rect.top });
    },
    onMouseLeave: () => setToolbarTooltip(null),
    onMouseDown: () => setToolbarTooltip(null),
  });
  const [audioTrackHeights, setAudioTrackHeights] = useState<{
    a1: number;
    a2: number;
    a3: number;
    a4: number;
  }>({ a1: 32, a2: 30, a3: 30, a4: 30 });
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'video' | 'pip' | 'audio' | 'subtitle' | 'text' | 'ai-disclosure' | 'gap';
    id: string;
    label: string;
    gapTrack?: TimelineGapTrack;
  } | null>(null);
  const [durationModalTarget, setDurationModalTarget] = useState<{
    kind: ResizableTimelineItemKind;
    id: string;
  } | null>(null);
  const [sceneClipPickerPos, setSceneClipPickerPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [ttsSourcePickerPos, setTtsSourcePickerPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [sttSourcePickerPos, setSttSourcePickerPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [sttMutedPromptCount, setSttMutedPromptCount] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      scrubCleanupRef.current?.();
      marqueeCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current?.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onScroll = () => setContextMenu(null);
    const el = tracksRef.current;
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    el?.addEventListener('scroll', onScroll);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!sceneClipPickerPos) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sceneClipPickerRef.current?.contains(e.target as Node)) return;
      setSceneClipPickerPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSceneClipPickerPos(null);
    };
    const onScroll = () => setSceneClipPickerPos(null);
    const el = tracksRef.current;
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    el?.addEventListener('scroll', onScroll);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [sceneClipPickerPos]);

  useEffect(() => {
    if (!ttsSourcePickerPos) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ttsSourcePickerRef.current?.contains(e.target as Node)) return;
      setTtsSourcePickerPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTtsSourcePickerPos(null);
    };
    const onScroll = () => setTtsSourcePickerPos(null);
    const el = tracksRef.current;
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    el?.addEventListener('scroll', onScroll);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [ttsSourcePickerPos]);

  useEffect(() => {
    if (!sttSourcePickerPos) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sttSourcePickerRef.current?.contains(e.target as Node)) return;
      setSttSourcePickerPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSttSourcePickerPos(null);
    };
    const onScroll = () => setSttSourcePickerPos(null);
    const el = tracksRef.current;
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    el?.addEventListener('scroll', onScroll);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [sttSourcePickerPos]);

  const openItemContextMenu = (
    e: React.MouseEvent,
    kind: 'video' | 'pip' | 'audio' | 'subtitle' | 'text' | 'ai-disclosure' | 'gap',
    id: string,
    label: string,
    gapTrack?: TimelineGapTrack,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const deletableCount =
      selectedClipIds.length +
      selectedPipIds.length +
      selectedAudioIds.length +
      selectedSubtitleIds.length +
      selectedTextIds.length;
    const totalCount = deletableCount + (selectedAiDisclosure ? 1 : 0);
    const alreadySelectedInMulti =
      totalCount > 1 &&
      ((kind === 'video' && selectedClipIds.includes(id)) ||
        (kind === 'pip' && selectedPipIds.includes(id)) ||
        (kind === 'audio' && selectedAudioIds.includes(id)) ||
        (kind === 'subtitle' && selectedSubtitleIds.includes(id)) ||
        (kind === 'text' && selectedTextIds.includes(id)) ||
        (kind === 'ai-disclosure' && selectedAiDisclosure));

    if (!alreadySelectedInMulti) {
      if (kind === 'video') {
        selectClip(id);
      } else if (kind === 'pip') {
        selectPip(id);
      } else if (kind === 'audio') {
        selectAudio(id);
      } else if (kind === 'subtitle') {
        selectSubtitle(id);
      } else if (kind === 'text') {
        selectText(id);
      } else if (kind === 'gap' && gapTrack) {
        selectTimelineGap({ track: gapTrack, anchorId: id });
      } else if (kind === 'ai-disclosure') {
        selectAiDisclosure(true);
      }
    }

    const menuWidth = 208;
    const estimatedHeight =
      kind === 'video' ? 232 : kind === 'subtitle' || kind === 'text' ? 192 : 120;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const y =
      e.clientY + estimatedHeight > window.innerHeight - 8
        ? Math.max(8, e.clientY - estimatedHeight)
        : e.clientY;
    setContextMenu({ x, y, kind, id, label, gapTrack });
  };

  const zoomTo = useCallback(
    (nextZoom: number, anchorClientX?: number) => {
      const curZoom = useAppStore.getState().timelineZoom;
      const clamped = Math.max(5, Math.min(240, Math.round(nextZoom * 10) / 10));
      const el = tracksRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const relX =
          anchorClientX !== undefined
            ? anchorClientX - rect.left - LABEL_COL_PX
            : Math.max(0, (el.clientWidth - LABEL_COL_PX) / 2);
        const anchorSec = Math.max(0, (el.scrollLeft + relX) / curZoom);
        setTimelineZoom(clamped);
        requestAnimationFrame(() => {
          if (tracksRef.current) {
            tracksRef.current.scrollLeft = Math.max(0, anchorSec * clamped - relX);
          }
        });
      } else {
        setTimelineZoom(clamped);
      }
    },
    [setTimelineZoom],
  );

  const handleZoomIn = useCallback(() => {
    const cur = useAppStore.getState().timelineZoom;
    zoomTo(Math.min(240, Math.max(cur + 6, Math.round(cur * 1.25))));
  }, [zoomTo]);

  const handleZoomOut = useCallback(() => {
    const cur = useAppStore.getState().timelineZoom;
    zoomTo(Math.max(5, Math.min(cur - 6, Math.round(cur / 1.25))));
  }, [zoomTo]);

  const handleFitToView = useCallback(() => {
    const p = useAppStore.getState().project;
    if (!p) return;
    const liveWidth = tracksRef.current?.clientWidth || tracksClientWidth;
    const viewportW = Math.max(200, liveWidth - LABEL_COL_PX);
    const fitZoom = computeFitToViewZoom(p.timeline, viewportW, 0.85);
    setTimelineZoom(fitZoom);
    requestAnimationFrame(() => {
      if (tracksRef.current) {
        tracksRef.current.scrollLeft = 0;
      }
    });
  }, [setTimelineZoom, tracksClientWidth]);

  const projectIdForAutoFit = project?.id;
  useEffect(() => {
    if (!projectIdForAutoFit || !timelineZoomNeedsAutoFit) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const p = useAppStore.getState().project;
        if (!p) return;
        const liveWidth = tracksRef.current?.clientWidth || 0;
        if (liveWidth <= 0) return;
        const viewportW = Math.max(200, liveWidth - LABEL_COL_PX);
        setTimelineZoom(computeFitToViewZoom(p.timeline, viewportW, 0.85));
        setTimelineZoomNeedsAutoFit(false);
        if (tracksRef.current) tracksRef.current.scrollLeft = 0;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [projectIdForAutoFit, timelineZoomNeedsAutoFit, setTimelineZoom, setTimelineZoomNeedsAutoFit]);

  const handleGenerateMissingTts = useCallback(async () => {
    const p = useAppStore.getState().project;
    if (!p || ttsGenerating) return;
    const narratedScenes = p.plan.scenes.filter(
      (sc) =>
        sc.narration.trim().length > 0 &&
        resolveSceneNarrationStyle(sc, p.plan) !== 'dialogue',
    );
    const missingScenes = narratedScenes.filter((sc) => !sc.ttsAudioPath);

    if (missingScenes.length === 0) {
      if (narratedScenes.some((sc) => Boolean(sc.ttsAudioPath))) {
        syncGeneratedClipsToTimeline();
        setToast('기획 단계에서 생성된 TTS를 타임라인에 반영했습니다.');
      } else {
        setToast('TTS로 생성할 설명용 내레이션 대본이 없습니다. (인물 대사는 영상에 포함됩니다)');
      }
      return;
    }

    if (!settings?.hasGeminiApiKey) {
      setToast('Gemini TTS 사용을 위해 설정에서 API 키를 입력해주세요.');
      setSettingsOpen(true, 'gemini');
      return;
    }

    setTtsGenerating(true);
    let generatedCount = 0;
    try {
      const defaultVoice = settings.ttsVoice || 'Kore';
      const narrationLangMeta =
        NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === (p.plan.narrationLanguage ?? 'ko')) ??
        NARRATION_LANGUAGE_OPTIONS[0];
      for (const sc of missingScenes) {
        const voice = sc.ttsVoice?.trim() || defaultVoice;
        const res = await window.flowcut.generateTts({
          projectId: p.id,
          text: sc.narration.trim(),
          voice,
          style: narrationLangMeta.ttsStyleHint,
          filename: `scene_${sc.index}_${Date.now()}.wav`,
        });
        updateProject((cur) => ({
          ...cur,
          plan: {
            ...cur.plan,
            scenes: cur.plan.scenes.map((item) =>
              item.id === sc.id
                ? {
                    ...item,
                    ttsAudioPath: res.audioPath,
                    ttsDurationSec: res.durationSec,
                    durationSec:
                      !item.clipPath && res.durationSec > 0
                        ? Math.max(2, Number(res.durationSec.toFixed(1)))
                        : item.durationSec,
                  }
                : item,
            ),
          },
        }));
        syncGeneratedClipsToTimeline();
        generatedCount++;
      }
      setToast(`장면 TTS ${generatedCount}개를 생성해 A2 트랙에 배치했습니다.`);
    } catch (err) {
      setToast(`TTS 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTtsGenerating(false);
    }
  }, [settings, setSettingsOpen, setToast, syncGeneratedClipsToTimeline, ttsGenerating, updateProject]);

  const handleGenerateTtsFromTrack = useCallback(
    async (source: 'subtitles' | 'text' | 'video-audio' | 'plan-all') => {
      const p = useAppStore.getState().project;
      if (!p || ttsGenerating) return;
      setTtsSourcePickerPos(null);

      if (!settings?.hasGeminiApiKey) {
        setToast('Gemini TTS 사용을 위해 설정에서 API 키를 입력해주세요.');
        setSettingsOpen(true, 'gemini');
        return;
      }

      const defaultVoice = settings.ttsVoice || 'Kore';
      const narrationLangMeta =
        NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === (p.plan.narrationLanguage ?? 'ko')) ??
        NARRATION_LANGUAGE_OPTIONS[0];

      if (source === 'plan-all') {
        const allNarratedScenes = p.plan.scenes.filter((sc) => sc.narration.trim().length > 0);
        const missingScenes = allNarratedScenes.filter((sc) => !sc.ttsAudioPath);
        if (missingScenes.length === 0) {
          if (allNarratedScenes.some((sc) => Boolean(sc.ttsAudioPath))) {
            syncGeneratedClipsToTimeline();
            setToast('기획 단계에서 생성된 TTS를 타임라인에 반영했습니다.');
          } else {
            setToast('기획 대본에 TTS로 생성할 텍스트가 없습니다.');
          }
          return;
        }
        setTtsGenerating(true);
        let generatedCount = 0;
        try {
          for (const sc of missingScenes) {
            const voice = sc.ttsVoice?.trim() || defaultVoice;
            const res = await window.flowcut.generateTts({
              projectId: p.id,
              text: sc.narration.trim(),
              voice,
              style: narrationLangMeta.ttsStyleHint,
              filename: `scene_${sc.index}_${Date.now()}.wav`,
            });
            updateProject((cur) => ({
              ...cur,
              plan: {
                ...cur.plan,
                scenes: cur.plan.scenes.map((item) =>
                  item.id === sc.id
                    ? {
                        ...item,
                        ttsAudioPath: res.audioPath,
                        ttsDurationSec: res.durationSec,
                        durationSec:
                          !item.clipPath && res.durationSec > 0
                            ? Math.max(2, Number(res.durationSec.toFixed(1)))
                            : item.durationSec,
                      }
                    : item,
                ),
              },
            }));
            syncGeneratedClipsToTimeline();
            generatedCount++;
          }
          setToast(`기획 대본 전체에서 TTS ${generatedCount}개를 생성해 A2 트랙에 배치했습니다.`);
        } catch (err) {
          setToast(`TTS 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setTtsGenerating(false);
        }
        return;
      }

      let entries: Array<{ label: string; text: string; startSec: number }> = [];
      let trackLabel = source === 'subtitles' ? 'T1 자막 트랙' : 'T2 자유 텍스트 트랙';

      setTtsGenerating(true);
      let generatedCount = 0;
      try {
        if (source === 'video-audio') {
          trackLabel = 'V1 영상 오디오';
          setToast('V1 영상 오디오에서 음성을 인식하는 중...');
          const sttRes = await window.flowcut.generateSubtitlesStt({ project: p, source: 'clips' });
          entries = [...sttRes.segments]
            .filter((s) => s.text.trim().length > 0)
            .sort((a, b) => a.startSec - b.startSec)
            .map((s) => ({
              label: s.text.trim().slice(0, 24),
              text: s.text.trim(),
              startSec: s.startSec,
            }));
          if (entries.length === 0) {
            setToast('V1 영상 오디오에서 인식된 음성이 없습니다.');
            return;
          }
        } else {
          entries =
            source === 'subtitles'
              ? [...p.timeline.subtitles]
                  .filter((s) => s.text.trim().length > 0)
                  .sort((a, b) => a.startSec - b.startSec)
                  .map((s) => ({
                    label: s.text.trim().slice(0, 24),
                    text: s.text.trim(),
                    startSec: s.startSec,
                  }))
              : [...p.timeline.textOverlays]
                  .filter((t) => t.text.trim().length > 0)
                  .sort((a, b) => a.startSec - b.startSec)
                  .map((t) => ({
                    label: t.text.trim().slice(0, 24),
                    text: t.text.trim(),
                    startSec: t.startSec,
                  }));

          if (entries.length === 0) {
            setToast('선택한 트랙에 TTS로 변환할 텍스트가 없습니다.');
            return;
          }
        }

        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const res = await window.flowcut.generateTts({
            projectId: p.id,
            text: entry.text,
            voice: defaultVoice,
            style: narrationLangMeta.ttsStyleHint,
            filename: `tts_${source}_${i + 1}_${Date.now()}.wav`,
          });
          addAudioClip({
            id: uuidv4(),
            track: 'tts',
            name: `TTS · ${entry.label}`,
            filePath: res.audioPath,
            startSec: entry.startSec,
            sourceDurationSec: res.durationSec,
            trimStartSec: 0,
            trimEndSec: res.durationSec,
            volume: 1,
            fadeInSec: 0,
            fadeOutSec: 0,
            loop: false,
          });
          generatedCount++;
        }
        setToast(`${trackLabel}에서 TTS ${generatedCount}개를 생성해 A2 트랙에 배치했습니다.`);
      } catch (err) {
        setToast(`TTS 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setTtsGenerating(false);
      }
    },
    [
      addAudioClip,
      settings,
      setSettingsOpen,
      setToast,
      syncGeneratedClipsToTimeline,
      ttsGenerating,
      updateProject,
    ],
  );

  const runSttForSource = useCallback(
    async (source: 'clips' | 'tts' | 'plan', options?: { unmuteVideoClips?: boolean }) => {
      let p = useAppStore.getState().project;
      if (!p || sttGenerating) return;
      setSttSourcePickerPos(null);

      if (source === 'plan') {
        const segs = buildSubtitlesFromPlan(
          p.plan,
          p.timeline.videoClips,
          p.timeline.transitions,
          p.format,
          p.timeline.defaultSubtitlePreset,
          uuidv4,
        );
        if (segs.length === 0) {
          setToast('기획안 장면에 내레이션 대본이 없습니다.');
          return;
        }
        setSubtitles(segs);
        setToast(`기획 대본으로 자막 ${segs.length}개를 생성했습니다.`);
        return;
      }

      if (!settings?.hasGeminiApiKey && settings?.sttProvider === 'gemini') {
        setToast('Gemini STT를 위해 설정에서 API 키를 입력해주세요.');
        setSettingsOpen(true, 'gemini');
        return;
      }

      if (source === 'clips' && options?.unmuteVideoClips) {
        updateProject(
          (cur) => ({
            ...cur,
            timeline: {
              ...cur.timeline,
              videoClips: cur.timeline.videoClips.map((c) =>
                c.hasAudio && c.muted
                  ? { ...c, muted: false, volume: c.volume > 0 ? c.volume : 1 }
                  : c,
              ),
            },
          }),
          true,
        );
        p = useAppStore.getState().project;
        if (!p) return;
      }

      setSttGenerating(true);
      setToast(
        source === 'clips'
          ? 'V1 영상 오디오에서 음성을 인식하는 중...'
          : 'A2 TTS 오디오에서 음성을 인식하는 중...',
      );
      try {
        const res = await window.flowcut.generateSubtitlesStt({
          project: p,
          source,
        });
        if (res.segments.length === 0) {
          setToast('음성이 인식되지 않았습니다. 오디오 소스를 확인하세요.');
        } else {
          setSubtitles(res.segments);
          setToast(
            res.fallbackFromGemini
              ? `Google 크레딧 부족으로 로컬 Whisper로 자동 전환하여 자막 ${res.segments.length}개를 생성했습니다.`
              : `음성 인식으로 자막 ${res.segments.length}개를 생성했습니다.`,
          );
        }
      } catch (err) {
        setToast(`자동 자막 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setSttGenerating(false);
      }
    },
    [setSettingsOpen, setSubtitles, setToast, settings, sttGenerating, updateProject],
  );

  const handleGenerateSttFromSource = useCallback(
    async (source: 'clips' | 'tts' | 'plan') => {
      const p = useAppStore.getState().project;
      if (!p || sttGenerating) return;
      setSttSourcePickerPos(null);

      if (source === 'clips') {
        if (!settings?.hasGeminiApiKey && settings?.sttProvider === 'gemini') {
          setToast('Gemini STT를 위해 설정에서 API 키를 입력해주세요.');
          setSettingsOpen(true, 'gemini');
          return;
        }
        const mutedCount = p.timeline.videoClips.filter((c) => c.hasAudio && c.muted).length;
        if (mutedCount > 0) {
          setSttMutedPromptCount(mutedCount);
          return;
        }
      }

      await runSttForSource(source);
    },
    [runSttForSource, setSettingsOpen, setToast, settings, sttGenerating],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '=' || e.key === '+') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.code === 'Backslash' || e.key === '\\' || e.key === '₩') {
        e.preventDefault();
        handleFitToView();
      } else if (!e.shiftKey && (e.code === 'KeyV' || e.key.toLowerCase() === 'v')) {
        e.preventDefault();
        setTimelineTool('select');
        setRazorHoverSec(null);
      } else if (!e.shiftKey && (e.code === 'KeyH' || e.key.toLowerCase() === 'h')) {
        e.preventDefault();
        setTimelineTool('hand');
        setRazorHoverSec(null);
      } else if (!e.shiftKey && (e.code === 'KeyR' || e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        setTimelineTool('rate');
        setRazorHoverSec(null);
      } else if (!e.shiftKey && (e.code === 'KeyC' || e.key.toLowerCase() === 'c')) {
        e.preventDefault();
        setTimelineTool('razor');
      } else if (!e.shiftKey && e.key === 'Home') {
        if (tracksRef.current) tracksRef.current.scrollLeft = 0;
      } else if (!e.shiftKey && e.key === 'End') {
        if (tracksRef.current) {
          tracksRef.current.scrollLeft = Math.max(
            0,
            tracksRef.current.scrollWidth - tracksRef.current.clientWidth,
          );
        }
      } else if (e.shiftKey && (e.key === 'Home' || e.key === 'End')) {
        requestAnimationFrame(() => {
          const el = tracksRef.current;
          if (!el) return;
          const st = useAppStore.getState();
          const playheadX = st.currentTimeSec * Math.max(5, st.timelineZoom);
          const visibleW = Math.max(0, el.clientWidth - LABEL_COL_PX);
          if (playheadX < el.scrollLeft || playheadX > el.scrollLeft + visibleW) {
            el.scrollLeft = Math.max(0, playheadX - visibleW * 0.35);
          }
        });
      } else if (e.key === 'Escape') {
        setTimelineTool((prev) => (prev !== 'select' ? 'select' : prev));
        setRazorHoverSec(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleZoomIn, handleZoomOut, handleFitToView]);

  const prevCurrentTimeRef = useRef<number>(currentTimeSec);
  useEffect(() => {
    const prev = prevCurrentTimeRef.current;
    prevCurrentTimeRef.current = currentTimeSec;
    if (currentTimeSec === 0 && prev > 0 && tracksRef.current && tracksRef.current.scrollLeft > 0) {
      tracksRef.current.scrollLeft = 0;
    }
  }, [currentTimeSec]);

  const hasProject = Boolean(project);
  useEffect(() => {
    const el = tracksRef.current;
    if (!el || !hasProject) return;
    const syncWidth = () => {
      if (el.clientWidth > 0) setTracksClientWidth(el.clientWidth);
    };
    syncWidth();
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasProject]);

  useEffect(() => {
    const el = tracksRef.current;
    if (!el || !hasProject) return;
    const onWheel = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (delta === 0) return;
        const cur = useAppStore.getState().timelineZoom;
        const factor = delta < 0 ? 1.15 : 1 / 1.15;
        zoomTo(cur * factor, e.clientX);
        return;
      }
      if (e.shiftKey) {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? el.clientWidth : 1;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          el.scrollLeft += delta * unit;
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [hasProject, zoomTo]);

  const viewportTrackWidth = Math.max(200, tracksClientWidth - LABEL_COL_PX);
  const projectTimeline = project?.timeline;
  const trackLayout = useMemo(
    () =>
      projectTimeline
        ? computeTimelineTrackLayout(projectTimeline, timelineZoom, viewportTrackWidth)
        : {
            contentDurationSec: 0,
            rulerDurationSec: 15,
            timelineWidthPx: viewportTrackWidth,
            hasHorizontalOverflow: false,
          },
    [projectTimeline, timelineZoom, viewportTrackWidth],
  );

  const fitZoom = useMemo(
    () => (projectTimeline ? computeFitToViewZoom(projectTimeline, viewportTrackWidth, 0.85) : 1),
    [projectTimeline, viewportTrackWidth],
  );
  const aiDisclosure = useMemo(
    () => (projectTimeline ? resolveAiDisclosure(projectTimeline) : null),
    [projectTimeline],
  );
  const windows = useMemo(
    () =>
      projectTimeline
        ? computeClipWindows(projectTimeline.videoClips, projectTimeline.transitions)
        : [],
    [projectTimeline],
  );
  const totalDur = trackLayout.rulerDurationSec;
  const videoGaps = useMemo<TimelineTrackGap[]>(
    () =>
      computeVideoTimelineGaps(windows).map((g) => ({
        id: g.id,
        track: 'video',
        anchorId: g.clipId,
        startSec: g.startSec,
        endSec: g.endSec,
        durationSec: g.durationSec,
      })),
    [windows],
  );
  const textGaps = useMemo(
    () =>
      projectTimeline
        ? computeSpanTrackGaps(
            'text',
            projectTimeline.textOverlays.map((t) => ({
              id: t.id,
              startSec: t.startSec,
              endSec: t.endSec,
            })),
          )
        : [],
    [projectTimeline],
  );
  const subtitleGaps = useMemo(
    () =>
      projectTimeline
        ? computeSpanTrackGaps(
            'subtitle',
            projectTimeline.subtitles.map((s) => ({
              id: s.id,
              startSec: s.startSec,
              endSec: s.endSec,
            })),
          )
        : [],
    [projectTimeline],
  );
  const ttsGaps = useMemo(
    () =>
      projectTimeline
        ? computeSpanTrackGaps(
            'tts',
            projectTimeline.audioClips
              .filter((a) => a.track === 'tts')
              .map((a) => ({
                id: a.id,
                startSec: a.startSec,
                endSec: a.startSec + Math.max(0.2, a.trimEndSec - a.trimStartSec),
              })),
          )
        : [],
    [projectTimeline],
  );
  const bgmGaps = useMemo(
    () =>
      projectTimeline
        ? computeSpanTrackGaps(
            'bgm',
            projectTimeline.audioClips
              .filter((a) => a.track === 'bgm')
              .map((a) => ({
                id: a.id,
                startSec: a.startSec,
                endSec:
                  a.startSec +
                  getAudioClipTimelineDuration(a, Math.max(10, totalDur - a.startSec)),
              })),
          )
        : [],
    [projectTimeline, totalDur],
  );
  const sfxGaps = useMemo(
    () =>
      projectTimeline
        ? computeSpanTrackGaps(
            'sfx',
            projectTimeline.audioClips
              .filter((a) => a.track === 'sfx')
              .map((a) => ({
                id: a.id,
                startSec: a.startSec,
                endSec:
                  a.startSec +
                  getAudioClipTimelineDuration(a, Math.max(10, totalDur - a.startSec)),
              })),
          )
        : [],
    [projectTimeline, totalDur],
  );

  useEffect(() => {
    const el = tracksRef.current;
    if (el && !trackLayout.hasHorizontalOverflow && el.scrollLeft !== 0) {
      el.scrollLeft = 0;
    }
  }, [trackLayout.hasHorizontalOverflow, trackLayout.timelineWidthPx]);

  useEffect(() => {
    if (!draggingMediaSource) {
      setSourceDropHover(null);
    }
  }, [draggingMediaSource]);

  if (!project || !aiDisclosure) return null;

  const { timeline } = project;
  const zoomPercent = Math.max(1, Math.round((timelineZoom / Math.max(1, fitZoom)) * 100));
  const timelineWidthPx = trackLayout.timelineWidthPx;

  const getSnapThresholdSec = () => {
    if (!snapEnabled) return 0;
    const zoom = Math.max(5, useAppStore.getState().timelineZoom);
    return 14 / zoom;
  };

  const getAllTrackSnapTargets = (exclude?: SnapExcludeTarget) =>
    getTimelineAllTrackBoundaries(timeline, exclude);

  const seekAtClientX = (clientX: number, shiftSnap = false) => {
    const el = tracksRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const zoom = Math.max(5, useAppStore.getState().timelineZoom);
    const x = clientX - rect.left + el.scrollLeft - LABEL_COL_PX;
    const rawSec = Math.max(0, Math.min(totalDur, x / zoom));
    const fps = timeline.fps || 30;
    if (shiftSnap) {
      const snap = snapPlayheadToClipBoundaries(rawSec, timeline, 14 / zoom);
      const snappedSec = snapTimeToFrameBoundary(snap.valueSec, fps, totalDur);
      setActiveSnapSec(snap.snappedToSec !== null ? snappedSec : null);
      setCurrentTime(snappedSec);
    } else {
      setActiveSnapSec(null);
      setCurrentTime(snapTimeToFrameBoundary(rawSec, fps, totalDur));
    }
  };

  const handleTracksMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (timelineTool !== 'hand' && timelineTool !== 'razor') return;
    const contentEl = tracksContentRef.current;
    const tracksEl = tracksRef.current;
    if (!contentEl || !tracksEl) return;
    const contentRect = contentEl.getBoundingClientRect();
    const localX = e.clientX - contentRect.left;
    const localY = e.clientY - contentRect.top;
    // Allow track header buttons & ruler scrubbing as usual
    if (localX < LABEL_COL_PX || localY < 20) return;

    if (timelineTool === 'hand') {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const startScrollLeft = tracksEl.scrollLeft;
      const startScrollTop = tracksEl.scrollTop;
      setIsHandPanning(true);

      const onMove = (ev: MouseEvent) => {
        tracksEl.scrollLeft = startScrollLeft - (ev.clientX - startX);
        tracksEl.scrollTop = startScrollTop - (ev.clientY - startY);
      };
      const onUp = () => {
        setIsHandPanning(false);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return;
    }

    if (timelineTool === 'razor') {
      e.preventDefault();
      e.stopPropagation();
      const zoom = Math.max(5, useAppStore.getState().timelineZoom);
      const rawSec = Math.max(0, (localX - LABEL_COL_PX) / zoom);
      const playhead = useAppStore.getState().currentTimeSec;
      const threshold = getSnapThresholdSec();
      const splitSec =
        threshold > 0 && Math.abs(rawSec - playhead) <= threshold ? playhead : rawSec;

      const itemEl = (e.target as HTMLElement | null)?.closest(
        '[data-timeline-item-kind]',
      ) as HTMLElement | null;
      if (!itemEl) return;
      const kind = itemEl.dataset.timelineItemKind;
      const id = itemEl.dataset.timelineItemId;
      if (
        id &&
        (kind === 'video' ||
          kind === 'video-audio' ||
          kind === 'pip' ||
          kind === 'audio' ||
          kind === 'subtitle' ||
          kind === 'text')
      ) {
        splitTimelineItemAtTime(kind, id, splitSec);
      }
    }
  };

  const handleTracksMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (timelineTool !== 'razor') {
      if (razorHoverSec !== null) setRazorHoverSec(null);
      return;
    }
    const contentEl = tracksContentRef.current;
    if (!contentEl) return;
    const contentRect = contentEl.getBoundingClientRect();
    const localX = e.clientX - contentRect.left;
    const localY = e.clientY - contentRect.top;
    if (localX < LABEL_COL_PX || localY < 20) {
      if (razorHoverSec !== null) setRazorHoverSec(null);
      return;
    }
    const zoom = Math.max(5, useAppStore.getState().timelineZoom);
    const rawSec = Math.max(0, (localX - LABEL_COL_PX) / zoom);
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const nextSec = threshold > 0 && Math.abs(rawSec - playhead) <= threshold ? playhead : rawSec;
    setRazorHoverSec(nextSec);
  };

  const handleTracksMouseLeave = () => {
    if (razorHoverSec !== null) setRazorHoverSec(null);
  };

  const startMarqueeSelection = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const contentEl = tracksContentRef.current;
    if (!contentEl) {
      clearSelection();
      return;
    }
    const contentRect = contentEl.getBoundingClientRect();
    if (e.clientX - contentRect.left < LABEL_COL_PX || e.clientY - contentRect.top < 28) {
      return;
    }

    marqueeCleanupRef.current?.();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const initialState = useAppStore.getState();
    const initialSelection = additive
      ? {
          clipIds: [...initialState.selectedClipIds],
          audioIds: [...initialState.selectedAudioIds],
          subtitleIds: [...initialState.selectedSubtitleIds],
          textIds: [...initialState.selectedTextIds],
          aiDisclosure: initialState.selectedAiDisclosure,
        }
      : {
          clipIds: [] as string[],
          audioIds: [] as string[],
          subtitleIds: [] as string[],
          textIds: [] as string[],
          aiDisclosure: false,
        };

    if (!additive) {
      clearSelection();
    }

    const startX = e.clientX - contentRect.left;
    const startY = e.clientY - contentRect.top;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let didDrag = false;
    didMarqueeDragRef.current = false;

    const onMove = (ev: MouseEvent) => {
      if (
        !didDrag &&
        Math.abs(ev.clientX - startClientX) < 4 &&
        Math.abs(ev.clientY - startClientY) < 4
      ) {
        return;
      }
      ev.preventDefault();
      didDrag = true;
      didMarqueeDragRef.current = true;
      const curRect = contentEl.getBoundingClientRect();
      const curX = Math.max(
        LABEL_COL_PX,
        Math.min(contentEl.scrollWidth, ev.clientX - curRect.left),
      );
      const curY = Math.max(0, Math.min(contentEl.scrollHeight, ev.clientY - curRect.top));
      const box = normalizeMarqueeRect(startX, startY, curX, curY);
      setMarqueeBox({
        left: box.left,
        top: box.top,
        width: box.right - box.left,
        height: box.bottom - box.top,
      });

      const viewportMarquee = {
        left: curRect.left + box.left,
        top: curRect.top + box.top,
        right: curRect.left + box.right,
        bottom: curRect.top + box.bottom,
      };

      const clipIds = [...initialSelection.clipIds];
      const audioIds = [...initialSelection.audioIds];
      const subtitleIds = [...initialSelection.subtitleIds];
      const textIds = [...initialSelection.textIds];
      let aiDisclosure = initialSelection.aiDisclosure;

      const items = contentEl.querySelectorAll<HTMLElement>(
        '[data-timeline-item-kind][data-timeline-item-id]',
      );
      items.forEach((el) => {
        const itemRect = el.getBoundingClientRect();
        if (!rectsIntersect(viewportMarquee, itemRect)) return;
        const kind = el.dataset.timelineItemKind;
        const id = el.dataset.timelineItemId;
        if (!kind || !id) return;
        if (kind === 'video') clipIds.push(id);
        else if (kind === 'audio') audioIds.push(id);
        else if (kind === 'subtitle') subtitleIds.push(id);
        else if (kind === 'text') textIds.push(id);
        else if (kind === 'ai-disclosure') aiDisclosure = true;
      });

      setMarqueeSelection({ clipIds, audioIds, subtitleIds, textIds, aiDisclosure });
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      marqueeCleanupRef.current = null;
      setMarqueeBox(null);
    };

    marqueeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const startAudioTrackResize = (
    e: React.MouseEvent,
    trackKey: 'a1' | 'a2' | 'a3' | 'a4',
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const origH = audioTrackHeights[trackKey];
    const onMove = (mv: MouseEvent) => {
      const nextH = Math.max(26, Math.min(180, Math.round(origH + (mv.clientY - startY))));
      setAudioTrackHeights((prev) =>
        prev[trackKey] === nextH ? prev : { ...prev, [trackKey]: nextH },
      );
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleAudioTrackExpand = (trackKey: 'a1' | 'a2' | 'a3' | 'a4') => {
    const defaultH = trackKey === 'a1' ? 32 : 30;
    setAudioTrackHeights((prev) => ({
      ...prev,
      [trackKey]: prev[trackKey] > 64 ? defaultH : 108,
    }));
  };

  const startPlayheadDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    scrubCleanupRef.current?.();
    if (useAppStore.getState().isPlaying) {
      useAppStore.getState().setIsPlaying(false);
    }
    setIsScrubbingPlayhead(true);
    let lastClientX = e.clientX;
    seekAtClientX(lastClientX, e.shiftKey);

    const onMove = (mv: MouseEvent) => {
      lastClientX = mv.clientX;
      seekAtClientX(lastClientX, mv.shiftKey);
    };
    const onModifierChange = (ke: KeyboardEvent) => {
      if (ke.key === 'Shift') {
        seekAtClientX(lastClientX, ke.shiftKey);
      }
    };
    const cleanup = () => {
      setIsScrubbingPlayhead(false);
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('keydown', onModifierChange);
      window.removeEventListener('keyup', onModifierChange);
      window.removeEventListener('mouseup', cleanup);
      if (scrubCleanupRef.current === cleanup) {
        scrubCleanupRef.current = null;
      }
    };
    scrubCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('keydown', onModifierChange);
    window.addEventListener('keyup', onModifierChange);
    window.addEventListener('mouseup', cleanup);
  };

  const computeDropTimeSec = (e: React.DragEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    let timeSec = Math.max(0, (e.clientX - rect.left) / timelineZoom);
    if (snapEnabled) {
      const thresholdSec = 10 / Math.max(10, timelineZoom);
      const snap = snapTimelinePoint(
        timeSec,
        currentTimeSec,
        getTimelineAllTrackBoundaries(timeline),
        thresholdSec,
      );
      timeSec = snap.valueSec;
    }
    return Number(timeSec.toFixed(2));
  };

  const getTrackDropHandlers = (track: SourceTargetTrack) => ({
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      if (!draggingMediaSource) return;
      const valid = isSourceAllowedOnTrack(draggingMediaSource.kind, track);
      const timeSec = computeDropTimeSec(e);
      if (valid) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      } else {
        e.dataTransfer.dropEffect = 'none';
      }
      setSourceDropHover({ track, timeSec, valid });
    },
    onDragLeave: (e: React.DragEvent<HTMLDivElement>) => {
      if (!draggingMediaSource) return;
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setSourceDropHover((prev) => (prev?.track === track ? null : prev));
      }
    },
    onDrop: (e: React.DragEvent<HTMLDivElement>) => {
      if (!draggingMediaSource) return;
      if (!isSourceAllowedOnTrack(draggingMediaSource.kind, track)) {
        setSourceDropHover(null);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const timeSec = computeDropTimeSec(e);
      const source = draggingMediaSource;
      setSourceDropHover(null);
      setDraggingMediaSource(null);
      void placeMediaSourceOnTimeline(source, timeSec, { targetTrackOverride: track });
    },
  });

  const getTrackDropHighlightClass = (track: SourceTargetTrack) => {
    if (previewFrameDrag) {
      const allowed = track === 'video' || track === 'pip';
      if (previewFrameDrag.hoverTrack === track) {
        return 'ring-2 ring-inset ring-indigo-400/80 bg-indigo-500/15';
      }
      if (allowed) {
        return 'ring-1 ring-inset ring-indigo-400/35 bg-indigo-500/5';
      }
      return '';
    }
    if (!draggingMediaSource) return '';
    const allowed = isSourceAllowedOnTrack(draggingMediaSource.kind, track);
    if (sourceDropHover?.track === track) {
      return sourceDropHover.valid
        ? 'ring-2 ring-inset ring-indigo-400/80 bg-indigo-500/15'
        : 'ring-1 ring-inset ring-rose-500/60 bg-rose-500/10';
    }
    if (allowed) {
      return 'ring-1 ring-inset ring-indigo-400/35 bg-indigo-500/5';
    }
    return '';
  };

  const handleImportPipClip = async () => {
    const picked = await window.flowcut.pickFile({
      title: 'V2 PIP 이미지/영상 가져오기',
      filters: [
        { name: '이미지/영상', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'mov', 'webm'] },
      ],
    });
    if (!picked) return;
    const ext = picked.split('.').pop()?.toLowerCase() || '';
    const isVideo = ['mp4', 'mov', 'webm'].includes(ext);
    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir: isVideo ? 'assets/clips' : 'assets/scenes',
    });
    const name = picked.split(/[\\/]/).pop() || 'PIP 클립';
    const dur = isVideo ? res.durationSec || 5 : 5;
    const newPip: PipClip = {
      id: uuidv4(),
      name,
      kind: isVideo ? 'video' : 'image',
      filePath: res.filePath,
      startSec: Math.max(0, Number(currentTimeSec.toFixed(2))),
      durationSec: dur,
      sourceDurationSec: dur,
      trimStartSec: 0,
      trimEndSec: dur,
      xPercent: 76,
      yPercent: 24,
      widthPercent: 32,
      opacity: 1,
      borderRadius: 12,
      borderEnabled: false,
      borderColor: '#FFFFFF',
      borderWidth: 4,
      rotation: 0,
      volume: 1,
      muted: isVideo,
      hasAudio: isVideo ? Boolean(res.hasAudio) : false,
      fadeInSec: 0,
      fadeOutSec: 0,
    };
    addPipClip(newPip);
    setToast(`'${name}'을(를) V2 PIP 트랙에 추가했습니다.`);
  };

  const renderSourceDropIndicator = (track: SourceTargetTrack) => {
    const dropTimeSec =
      previewFrameDrag &&
      previewFrameDrag.hoverTrack === track &&
      previewFrameDrag.hoverTimeSec !== null
        ? previewFrameDrag.hoverTimeSec
        : sourceDropHover && sourceDropHover.track === track && sourceDropHover.valid
          ? sourceDropHover.timeSec
          : null;
    if (dropTimeSec === null) {
      return null;
    }
    const leftPx = dropTimeSec * timelineZoom;
    return (
      <div
        style={{ left: `${leftPx}px` }}
        className="absolute top-0 bottom-0 w-0.5 bg-indigo-400 pointer-events-none z-30"
      >
        <div className="absolute -top-0.5 left-1 px-1 py-0.5 rounded bg-indigo-500 text-white text-[9px] font-mono whitespace-nowrap shadow">
          {formatTimecode(dropTimeSec)}
        </div>
      </div>
    );
  };

  const handleImportClip = async () => {
    const picked = await window.flowcut.pickFile({
      title: '영상 클립 가져오기',
      filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'webm'] }],
    });
    if (!picked) return;
    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir: 'assets/clips',
    });
    const name = picked.split(/[\\/]/).pop() || '가져온 클립';
    updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: [
            ...p.timeline.videoClips,
            {
              id: uuidv4(),
              name,
              filePath: res.filePath,
              sourceDurationSec: res.durationSec || 5,
              trimStartSec: 0,
              trimEndSec: res.durationSec || 5,
              speed: 1,
              volume: 1,
              muted: false,
              hasAudio: res.hasAudio,
            },
          ],
        },
      }),
      true,
    );
    setToast('영상 클립을 타임라인에 추가했습니다.');
  };

  const handleAddGeneratedSceneClip = (sceneId: string) => {
    const sc = project.plan.scenes.find((s) => s.id === sceneId);
    if (!sc || !sc.clipPath) return;
    const newId = uuidv4();
    const dur = sc.durationSec || 5;
    updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: [
            ...p.timeline.videoClips,
            {
              id: newId,
              sceneId: sc.id,
              name: `씬 ${sc.index}: ${sc.title}`,
              filePath: sc.clipPath!,
              sourceDurationSec: dur,
              trimStartSec: 0,
              trimEndSec: dur,
              speed: 1,
              volume: 1,
              muted: false,
              hasAudio: true,
            },
          ],
        },
      }),
      true,
    );
    selectClip(newId);
    setSceneClipPickerPos(null);
    setToast(`씬 ${sc.index} 영상을 타임라인에 추가했습니다.`);
  };

  const handleImportBgm = async () => {
    const picked = await window.flowcut.pickFile({
      title: '배경음악(BGM) 가져오기',
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac'] }],
    });
    if (!picked) return;
    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir: 'assets/audio',
    });
    const name = picked.split(/[\\/]/).pop() || 'BGM';
    addAudioClip({
      id: uuidv4(),
      track: 'bgm',
      name,
      filePath: res.filePath,
      sourceDurationSec: res.durationSec || 30,
      startSec: 0,
      trimStartSec: 0,
      trimEndSec: res.durationSec || 30,
      volume: 1,
      fadeInSec: 0.8,
      fadeOutSec: 1.5,
      loop: true,
    });
    setToast('배경음악이 트랙 A3에 추가되었습니다.');
  };

  const handleImportSfx = async () => {
    const picked = await window.flowcut.pickFile({
      title: '효과음(SFX) 가져오기',
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }],
    });
    if (!picked) return;
    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir: 'assets/audio',
    });
    const name = picked.split(/[\\/]/).pop() || '효과음';
    const dur = Math.max(0.3, res.durationSec || 3);
    const newId = uuidv4();
    addAudioClip({
      id: newId,
      track: 'sfx',
      name,
      filePath: res.filePath,
      sourceDurationSec: dur,
      startSec: Math.max(0, Number(currentTimeSec.toFixed(2))),
      trimStartSec: 0,
      trimEndSec: dur,
      volume: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
      loop: false,
    });
    selectAudio(newId);
    setToast('효과음이 트랙 A4에 추가되었습니다.');
  };

  const startTrimDrag = (
    e: React.MouseEvent,
    clipId: string,
    edge: 'left' | 'right',
    winTimelineStartSec: number,
    origTrimStart: number,
    origTrimEnd: number,
    sourceDur: number,
    speed: number,
    onClickWithoutDrag?: () => void,
  ) => {
    e.stopPropagation();
    const startX = e.clientX;
    let moved = false;
    let recordedUndo = false;
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getAllTrackSnapTargets({ kind: 'video', id: clipId });
    const clipIdx = windows.findIndex((w) => w.clip.id === clipId);
    const prevWin = clipIdx > 0 ? windows[clipIdx - 1] : null;
    const nextWin = clipIdx >= 0 && clipIdx < windows.length - 1 ? windows[clipIdx + 1] : null;
    const origTimelineEnd = winTimelineStartSec + (origTrimEnd - origTrimStart) / speed;
    const minTimelineStart = prevWin
      ? Math.max(0, prevWin.timelineEndSec - (windows[clipIdx]?.transitionInSec ?? 0))
      : 0;
    const maxTimelineEnd = nextWin
      ? nextWin.timelineStartSec + (windows[clipIdx]?.transitionOutSec ?? 0)
      : Infinity;

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      moved = true;
      const dxTimelineSec = pxDelta / timelineZoom;
      const dxSec = dxTimelineSec * speed;
      const shouldRecord = !recordedUndo;
      recordedUndo = true;

      if (timelineTool === 'rate') {
        const sourceSpan = Math.max(0.1, origTrimEnd - origTrimStart);
        if (edge === 'left') {
          const rawTimelineStart = Math.max(
            minTimelineStart,
            Math.min(origTimelineEnd - 0.25, winTimelineStartSec + dxTimelineSec),
          );
          const snap = snapTimelinePoint(rawTimelineStart, playhead, targets, threshold);
          setActiveSnapSec(snap.snappedToSec);
          const nextTimelineStart = Math.max(
            minTimelineStart,
            Math.min(origTimelineEnd - 0.25, snap.valueSec),
          );
          const targetDur = Math.max(0.25, origTimelineEnd - nextTimelineStart);
          const nextSpeed = Number(Math.max(0.25, Math.min(4, sourceSpan / targetDur)).toFixed(2));
          const actualStart = Math.max(minTimelineStart, origTimelineEnd - sourceSpan / nextSpeed);
          updateClip(
            clipId,
            {
              startSec: Number(actualStart.toFixed(2)),
              speed: nextSpeed,
            },
            shouldRecord,
            { ripple: false },
          );
        } else {
          const maxAllowedEnd = Number.isFinite(maxTimelineEnd)
            ? Math.max(winTimelineStartSec + 0.25, maxTimelineEnd)
            : Infinity;
          const rawTimelineEnd = Math.min(
            maxAllowedEnd,
            Math.max(winTimelineStartSec + 0.25, origTimelineEnd + dxTimelineSec),
          );
          const snap = snapTimelinePoint(rawTimelineEnd, playhead, targets, threshold);
          setActiveSnapSec(snap.snappedToSec);
          const nextTimelineEnd = Math.min(
            maxAllowedEnd,
            Math.max(winTimelineStartSec + 0.25, snap.valueSec),
          );
          const targetDur = Math.max(0.25, nextTimelineEnd - winTimelineStartSec);
          const nextSpeed = Number(Math.max(0.25, Math.min(4, sourceSpan / targetDur)).toFixed(2));
          updateClip(clipId, { speed: nextSpeed }, shouldRecord, { ripple: false });
        }
        return;
      }

      if (edge === 'left') {
        const minBySource = winTimelineStartSec - origTrimStart / speed;
        const minAllowedStart = Math.max(minTimelineStart, minBySource);
        const maxAllowedStart = origTimelineEnd - 0.3 / speed;
        const rawTimelineStart = Math.max(
          minAllowedStart,
          Math.min(maxAllowedStart, winTimelineStartSec + dxTimelineSec),
        );
        const snap = snapTimelinePoint(rawTimelineStart, playhead, targets, threshold);
        setActiveSnapSec(snap.snappedToSec);
        const nextTimelineStart = Math.max(
          minAllowedStart,
          Math.min(maxAllowedStart, snap.valueSec),
        );
        const nextTrimStart = Math.max(
          0,
          Math.min(origTrimEnd - 0.3, origTrimStart + (nextTimelineStart - winTimelineStartSec) * speed),
        );
        updateClip(
          clipId,
          {
            startSec: Number(nextTimelineStart.toFixed(2)),
            trimStartSec: Number(nextTrimStart.toFixed(2)),
          },
          shouldRecord,
          { ripple: false },
        );
      } else {
        const maxTrimEndByNext = Number.isFinite(maxTimelineEnd)
          ? Math.min(sourceDur, origTrimStart + Math.max(0.3 / speed, maxTimelineEnd - winTimelineStartSec) * speed)
          : sourceDur;
        const rawEnd = Math.min(
          maxTrimEndByNext,
          Math.max(origTrimStart + 0.3, origTrimEnd + dxSec),
        );
        const rawTimelineEnd = winTimelineStartSec + (rawEnd - origTrimStart) / speed;
        const snap = snapTimelinePoint(rawTimelineEnd, playhead, targets, threshold);
        setActiveSnapSec(snap.snappedToSec);
        const targetDur = snap.valueSec - winTimelineStartSec;
        const nextEnd =
          snap.snappedToSec !== null
            ? Math.min(
                maxTrimEndByNext,
                Math.max(origTrimStart + 0.3, origTrimStart + targetDur * speed),
              )
            : rawEnd;
        updateClip(clipId, { trimEndSec: Number(nextEnd.toFixed(2)) }, shouldRecord, {
          ripple: false,
        });
      }
    };
    const onUp = () => {
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!moved && onClickWithoutDrag) {
        onClickWithoutDrag();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleVideoFade = (
    clipId: string,
    edge: 'left' | 'right',
    currentFade: number | undefined,
  ) => {
    const isActive = Boolean(currentFade && currentFade > 0);
    const nextVal = isActive ? 0 : 1;
    updateClip(clipId, edge === 'left' ? { fadeInSec: nextVal } : { fadeOutSec: nextVal }, true);
    setToast(
      edge === 'left'
        ? isActive
          ? '영상 페이드 인을 해제했습니다.'
          : '영상 페이드 인(1초)을 적용했습니다.'
        : isActive
          ? '영상 페이드 아웃을 해제했습니다.'
          : '영상 페이드 아웃(1초)을 적용했습니다.',
    );
  };

  const toggleSubtitleFade = (
    subId: string,
    edge: 'left' | 'right',
    currentFade: number | undefined,
  ) => {
    const isActive = Boolean(currentFade && currentFade > 0);
    const nextVal = isActive ? 0 : 1;
    updateSubtitle(subId, edge === 'left' ? { fadeInSec: nextVal } : { fadeOutSec: nextVal }, true);
    setToast(
      edge === 'left'
        ? isActive
          ? '자막 페이드 인을 해제했습니다.'
          : '자막 페이드 인(1초)을 적용했습니다.'
        : isActive
          ? '자막 페이드 아웃을 해제했습니다.'
          : '자막 페이드 아웃(1초)을 적용했습니다.',
    );
  };

  const toggleTextFade = (
    textId: string,
    edge: 'left' | 'right',
    currentFade: number | undefined,
  ) => {
    const isActive = Boolean(currentFade && currentFade > 0);
    const nextVal = isActive ? 0 : 1;
    updateTextOverlay(
      textId,
      edge === 'left' ? { fadeInSec: nextVal } : { fadeOutSec: nextVal },
      true,
    );
    setToast(
      edge === 'left'
        ? isActive
          ? '글자 페이드 인을 해제했습니다.'
          : '글자 페이드 인(1초)을 적용했습니다.'
        : isActive
          ? '글자 페이드 아웃을 해제했습니다.'
          : '글자 페이드 아웃(1초)을 적용했습니다.',
    );
  };

  const isMovableMultiSelected = (
    kind: 'video' | 'audio' | 'subtitle' | 'text' | 'ai-disclosure',
    id: string,
  ): boolean => {
    const st = useAppStore.getState();
    const movableCount =
      st.selectedClipIds.length +
      st.selectedAudioIds.length +
      st.selectedSubtitleIds.length +
      st.selectedTextIds.length +
      (st.selectedAiDisclosure ? 1 : 0);
    if (movableCount < 2) return false;
    if (kind === 'video') return st.selectedClipIds.includes(id);
    if (kind === 'audio') return st.selectedAudioIds.includes(id);
    if (kind === 'subtitle') return st.selectedSubtitleIds.includes(id);
    if (kind === 'text') return st.selectedTextIds.includes(id);
    return st.selectedAiDisclosure;
  };

  const startMultiItemMoveDrag = (
    e: React.MouseEvent,
    anchorOrigStart: number,
    anchorDur: number,
    onClickWithoutDrag: () => void,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    const st = useAppStore.getState();
    const curTimeline = st.project?.timeline;
    if (!curTimeline) return;

    const clipSet = new Set(st.selectedClipIds);
    const audioSet = new Set(st.selectedAudioIds);
    const subSet = new Set(st.selectedSubtitleIds);
    const textSet = new Set(st.selectedTextIds);

    const snapshot: MultiMoveSnapshot = {
      clipStarts: {},
      audioStarts: {},
      subtitleRanges: {},
      textRanges: {},
      aiDisclosureStartSec: st.selectedAiDisclosure
        ? resolveAiDisclosure(curTimeline).startSec
        : undefined,
    };
    const origStarts: number[] = [];

    if (clipSet.size > 0) {
      const curWins = computeClipWindows(curTimeline.videoClips, curTimeline.transitions);
      for (const w of curWins) {
        if (clipSet.has(w.clip.id)) {
          snapshot.clipStarts![w.clip.id] = w.timelineStartSec;
          origStarts.push(w.timelineStartSec);
        }
      }
    }

    for (const ac of curTimeline.audioClips) {
      if (audioSet.has(ac.id)) {
        snapshot.audioStarts[ac.id] = ac.startSec;
        origStarts.push(ac.startSec);
      }
    }
    for (const sub of curTimeline.subtitles) {
      const isExplicit = subSet.has(sub.id);
      const isLinked =
        Boolean(sub.sourceClipId) &&
        (clipSet.has(sub.sourceClipId!) || audioSet.has(sub.sourceClipId!));
      if (isExplicit || isLinked) {
        snapshot.subtitleRanges[sub.id] = {
          startSec: sub.startSec,
          endSec: sub.endSec,
          words: sub.words,
        };
        if (isExplicit) {
          origStarts.push(sub.startSec);
        }
      }
    }
    for (const txt of curTimeline.textOverlays) {
      if (textSet.has(txt.id)) {
        snapshot.textRanges[txt.id] = { startSec: txt.startSec, endSec: txt.endSec };
        origStarts.push(txt.startSec);
      }
    }
    if (snapshot.aiDisclosureStartSec !== undefined) {
      origStarts.push(snapshot.aiDisclosureStartSec);
    }

    const minOrigStart = origStarts.length > 0 ? Math.min(...origStarts) : 0;
    const playhead = st.currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getTimelineAllTrackBoundaries(curTimeline, {
      clipIds: clipSet,
      audioIds: audioSet,
      subtitleIds: subSet,
      textIds: textSet,
      aiDisclosure: st.selectedAiDisclosure,
    });

    const startX = e.clientX;
    let moved = false;
    let recordedUndo = false;

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      moved = true;
      const shouldRecord = !recordedUndo;
      recordedUndo = true;

      const rawDelta = pxDelta / timelineZoom;
      const snap = snapTimelineSpanMove(
        anchorOrigStart + rawDelta,
        anchorDur,
        playhead,
        targets,
        threshold,
      );
      setActiveSnapSec(snap.snappedToSec);
      const snappedDelta = snap.startSec - anchorOrigStart;
      const clampedDelta = Math.max(-minOrigStart, snappedDelta);
      moveSelectedTimelineItems(snapshot, clampedDelta, shouldRecord);
    };

    const onUp = () => {
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!moved) {
        onClickWithoutDrag();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startRangeTrackDrag = (
    e: React.MouseEvent,
    opts: {
      mode: 'move' | 'left' | 'right';
      origStart: number;
      origEnd: number;
      minDurationSec: number;
      excludeTarget: SnapExcludeTarget;
      onSelect: () => void;
      onUpdate: (nextStart: number, nextEnd: number, recordUndo: boolean) => void;
      onAltDragDuplicate?: () => ((nextStart: number, nextEnd: number, recordUndo: boolean) => void) | null;
      onClickWithoutDrag?: () => void;
    },
  ) => {
    if (e.button !== 0) return;
    const isAltCopy = opts.mode === 'move' && e.altKey && Boolean(opts.onAltDragDuplicate);
    if (
      !isAltCopy &&
      opts.mode === 'move' &&
      opts.excludeTarget.kind !== 'video' &&
      opts.excludeTarget.kind !== 'pip' &&
      isMovableMultiSelected(
        opts.excludeTarget.kind,
        opts.excludeTarget.id ?? 'ai-disclosure',
      )
    ) {
      startMultiItemMoveDrag(
        e,
        opts.origStart,
        Math.max(opts.minDurationSec, opts.origEnd - opts.origStart),
        () => {
          opts.onSelect();
          opts.onClickWithoutDrag?.();
        },
      );
      return;
    }
    e.stopPropagation();
    if (!isAltCopy) {
      opts.onSelect();
    }
    const startX = e.clientX;
    let moved = false;
    let recordedUndo = false;
    let activeUpdater = opts.onUpdate;
    const origDur = Math.max(opts.minDurationSec, opts.origEnd - opts.origStart);
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getAllTrackSnapTargets(isAltCopy ? undefined : opts.excludeTarget);

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      if (!moved && isAltCopy && opts.onAltDragDuplicate) {
        const dupUpdater = opts.onAltDragDuplicate();
        if (!dupUpdater) return;
        activeUpdater = dupUpdater;
        recordedUndo = true;
        document.body.style.cursor = 'copy';
      }
      moved = true;
      const dxSec = pxDelta / timelineZoom;
      const shouldRecord = !recordedUndo;
      recordedUndo = true;

      if (opts.mode === 'move') {
        const snap = snapTimelineSpanMove(opts.origStart + dxSec, origDur, playhead, targets, threshold);
        setActiveSnapSec(snap.snappedToSec);
        activeUpdater(snap.startSec, Number((snap.startSec + origDur).toFixed(2)), shouldRecord);
      } else if (opts.mode === 'left') {
        const rawStart = Math.max(0, Math.min(opts.origEnd - opts.minDurationSec, opts.origStart + dxSec));
        const snap = snapTimelinePoint(rawStart, playhead, targets, threshold);
        const clampedStart = Math.max(0, Math.min(opts.origEnd - opts.minDurationSec, snap.valueSec));
        setActiveSnapSec(snap.snappedToSec);
        activeUpdater(Number(clampedStart.toFixed(2)), opts.origEnd, shouldRecord);
      } else {
        const rawEnd = Math.max(opts.origStart + opts.minDurationSec, opts.origEnd + dxSec);
        const snap = snapTimelinePoint(rawEnd, playhead, targets, threshold);
        const clampedEnd = Math.max(opts.origStart + opts.minDurationSec, snap.valueSec);
        setActiveSnapSec(snap.snappedToSec);
        activeUpdater(opts.origStart, Number(clampedEnd.toFixed(2)), shouldRecord);
      }
    };

    const onUp = () => {
      if (isAltCopy) {
        document.body.style.cursor = '';
      }
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!moved) {
        if (isAltCopy) {
          opts.onSelect();
        }
        if (opts.onClickWithoutDrag) {
          opts.onClickWithoutDrag();
        }
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAudioMoveDrag = (
    e: React.MouseEvent,
    clipId: string,
    origStart: number,
    visDur: number,
    initialRecordedUndo = false,
  ) => {
    if (e.button !== 0) return;
    const isAltCopy = e.altKey && !initialRecordedUndo;
    if (!isAltCopy && isMovableMultiSelected('audio', clipId)) {
      startMultiItemMoveDrag(e, origStart, visDur, () => selectAudio(clipId));
      return;
    }
    e.stopPropagation();
    if (!isAltCopy) {
      selectAudio(clipId);
    }
    const startX = e.clientX;
    let moved = false;
    let recordedUndo = initialRecordedUndo;
    let activeClipId = clipId;
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getAllTrackSnapTargets(isAltCopy ? undefined : { kind: 'audio', id: clipId });

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      if (!moved && isAltCopy) {
        const dupId = duplicateTimelineItemForDrag('audio', clipId);
        if (!dupId) return;
        activeClipId = dupId;
        recordedUndo = true;
        document.body.style.cursor = 'copy';
      }
      moved = true;
      const dxSec = pxDelta / timelineZoom;
      const shouldRecord = !recordedUndo;
      recordedUndo = true;

      const snap = snapTimelineSpanMove(origStart + dxSec, visDur, playhead, targets, threshold);
      setActiveSnapSec(snap.snappedToSec);
      updateAudioClip(activeClipId, { startSec: snap.startSec }, shouldRecord);
    };

    const onUp = () => {
      if (isAltCopy) {
        document.body.style.cursor = '';
      }
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!moved && isAltCopy) {
        selectAudio(clipId);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startVideoAltCopyDrag = (
    e: React.MouseEvent,
    clipId: string,
    origStart: number,
    origDur: number,
    onClickWithoutDrag: () => void,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startX = e.clientX;
    let moved = false;
    let dupClipId: string | null = null;
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getAllTrackSnapTargets();

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      if (!moved) {
        dupClipId = duplicateTimelineItemForDrag('video', clipId);
        if (!dupClipId) return;
        document.body.style.cursor = 'copy';
      }
      moved = true;
      if (!dupClipId) return;
      const dxSec = pxDelta / timelineZoom;
      const snap = snapTimelineSpanMove(origStart + dxSec, origDur, playhead, targets, threshold);
      setActiveSnapSec(snap.snappedToSec);
      moveVideoClipToTime(dupClipId, snap.startSec, false);
    };

    const onUp = () => {
      document.body.style.cursor = '';
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!moved) {
        onClickWithoutDrag();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startBgmResizeDrag = (
    e: React.MouseEvent,
    ac: AudioClip,
    edge: 'left' | 'right',
    origVisDur: number,
    initialRecordedUndo = false,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    selectAudio(ac.id);
    const startX = e.clientX;
    let moved = false;
    let recordedUndo = initialRecordedUndo;
    const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
    const origStart = ac.startSec;
    const origTrimStart = ac.trimStartSec;
    const origTrimEnd = ac.trimEndSec;
    const sourceDur = Math.max(0.3, ac.sourceDurationSec || origTrimEnd || 1);
    const origEnd = origStart + Math.max(0.3, origVisDur);
    const playhead = useAppStore.getState().currentTimeSec;
    const threshold = getSnapThresholdSec();
    const targets = getAllTrackSnapTargets({ kind: 'audio', id: ac.id });

    const onMove = (mv: MouseEvent) => {
      const pxDelta = mv.clientX - startX;
      if (!moved && Math.abs(pxDelta) < 3) return;
      moved = true;
      const dxSec = pxDelta / timelineZoom;
      const shouldRecord = !recordedUndo;
      recordedUndo = true;

      if (ac.loop) {
        if (edge === 'left') {
          const rawStart = Math.max(0, Math.min(origEnd - 0.3, origStart + dxSec));
          const snap = snapTimelinePoint(rawStart, playhead, targets, threshold);
          const nextStart = Math.max(0, Math.min(origEnd - 0.3, snap.valueSec));
          setActiveSnapSec(snap.snappedToSec);
          const nextDur = Math.max(0.3, origEnd - nextStart);
          const nextTrimStart = Math.max(
            0,
            Math.min(origTrimEnd - 0.3, origTrimStart + (nextStart - origStart)),
          );
          updateAudioClip(
            ac.id,
            {
              startSec: Number(nextStart.toFixed(2)),
              durationSec: Number(nextDur.toFixed(2)),
              trimStartSec: Number(nextTrimStart.toFixed(2)),
            },
            shouldRecord,
          );
        } else {
          const rawEnd = Math.max(origStart + 0.3, origEnd + dxSec);
          const snap = snapTimelinePoint(rawEnd, playhead, targets, threshold);
          const nextEnd = Math.max(origStart + 0.3, snap.valueSec);
          setActiveSnapSec(snap.snappedToSec);
          const nextDur = Math.max(0.3, nextEnd - origStart);
          updateAudioClip(
            ac.id,
            {
              durationSec: Number(nextDur.toFixed(2)),
            },
            shouldRecord,
          );
        }
      } else {
        if (edge === 'left') {
          const minDelta = -Math.min(origStart, origTrimStart / speed);
          const maxDelta = Math.max(0, (origTrimEnd - origTrimStart) / speed - 0.3);
          const rawDelta = Math.max(minDelta, Math.min(maxDelta, dxSec));
          const snap = snapTimelinePoint(origStart + rawDelta, playhead, targets, threshold);
          const clampedDelta = Math.max(minDelta, Math.min(maxDelta, snap.valueSec - origStart));
          setActiveSnapSec(snap.snappedToSec);
          updateAudioClip(
            ac.id,
            {
              startSec: Number((origStart + clampedDelta).toFixed(2)),
              trimStartSec: Number(Math.max(0, origTrimStart + clampedDelta * speed).toFixed(2)),
            },
            shouldRecord,
          );
        } else {
          const minEnd = origStart + 0.3;
          const maxEnd = origStart + Math.max(0.3, (sourceDur - origTrimStart) / speed);
          const rawEnd = Math.max(minEnd, Math.min(maxEnd, origEnd + dxSec));
          const snap = snapTimelinePoint(rawEnd, playhead, targets, threshold);
          const nextEnd = Math.max(minEnd, Math.min(maxEnd, snap.valueSec));
          setActiveSnapSec(snap.snappedToSec);
          const nextTrimEnd = Math.max(
            origTrimStart + 0.3 * speed,
            Math.min(sourceDur, origTrimStart + (nextEnd - origStart) * speed),
          );
          updateAudioClip(
            ac.id,
            {
              trimEndSec: Number(nextTrimEnd.toFixed(2)),
            },
            shouldRecord,
          );
        }
      }
    };

    const onUp = () => {
      setActiveSnapSec(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAiDisclosureDrag = (
    e: React.MouseEvent,
    mode: 'move' | 'left' | 'right',
    spanId: string,
    origStart: number,
    origDur: number,
  ) => {
    const origEnd = origStart + origDur;
    startRangeTrackDrag(e, {
      mode,
      origStart,
      origEnd,
      minDurationSec: 0.5,
      excludeTarget: { kind: 'ai-disclosure', id: spanId },
      onSelect: () => selectAiDisclosure(true, spanId),
      onUpdate: (nextStart, nextEnd, recordUndo) => {
        updateAiDisclosureSpan(
          spanId,
          {
            startSec: nextStart,
            durationSec: Number(Math.max(0.5, nextEnd - nextStart).toFixed(2)),
          },
          recordUndo,
        );
      },
      onAltDragDuplicate:
        mode === 'move'
          ? () => {
              const dupId = duplicateAiDisclosureSpan(spanId);
              if (!dupId) return null;
              return (nextStart, nextEnd, recordUndo) =>
                updateAiDisclosureSpan(
                  dupId,
                  {
                    startSec: nextStart,
                    durationSec: Number(Math.max(0.5, nextEnd - nextStart).toFixed(2)),
                  },
                  recordUndo,
                );
            }
          : undefined,
    });
  };

  const handleSmoothConnectSelected = async () => {
    if (selectedClipIds.length !== 2) {
      setToast('Shift 또는 Cmd/Ctrl+클릭으로 연결할 영상 클립 2개를 선택해주세요.');
      return;
    }
    const clips = project.timeline.videoClips;
    const indices = Array.from(
      new Set(selectedClipIds.map((id) => clips.findIndex((c) => c.id === id)).filter((i) => i >= 0)),
    ).sort((a, b) => a - b);
    if (indices.length !== 2 || indices[1] - indices[0] > 2) {
      setToast('바로 붙어 있거나 연결 클립 1개를 사이에 둔 두 클립을 선택해주세요.');
      return;
    }

    const spanClips = clips.slice(indices[0], indices[1] + 1);
    setSmoothConnecting(true);
    try {
      const results = await Promise.all(
        spanClips.map(async (c) => {
          try {
            const info = await window.flowcut.detectStillSegments({ videoPath: c.filePath });
            return [c.id, info] as const;
          } catch {
            return null;
          }
        }),
      );
      const stillByClipId: StillInfoByClipId = {};
      for (const r of results) {
        if (r) stillByClipId[r[0]] = r[1];
      }

      const patch = buildSmoothConnectionPatch({
        clips: project.timeline.videoClips,
        transitions: project.timeline.transitions,
        clipIds: selectedClipIds,
        stillByClipId,
        newTransitionIdGenerator: uuidv4,
      });

      if (patch.errorMessage) {
        setToast(patch.errorMessage);
        return;
      }

      updateProject(
        (p) => ({
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: patch.clips,
            transitions: patch.transitions,
          },
        }),
        true,
      );

      if (patch.firstSeamSec !== null) {
        setCurrentTime(patch.firstSeamSec);
      }

      const trimNote =
        patch.trimmedSec > 0 ? `멈춘/중복 프레임 ${patch.trimmedSec}초 정리 + ` : '';
      setToast(
        `${trimNote}${patch.seamsSmoothed}개 경계에 부드러운 연결을 적용했습니다! (Space로 미리보기)`,
      );
    } finally {
      setSmoothConnecting(false);
    }
  };

  const tickStepSec =
    timelineZoom >= 90
      ? 1
      : timelineZoom >= 45
        ? 2
        : timelineZoom >= 20
          ? 5
          : timelineZoom >= 10
            ? 10
            : 30;
  const ticks: number[] = [];
  for (let s = 0; s <= totalDur; s += tickStepSec) {
    ticks.push(s);
  }

  const deletableSelectedCount =
    selectedClipIds.length +
    (selectedVideoAudioClipId ? 1 : 0) +
    selectedAudioIds.length +
    selectedSubtitleIds.length +
    selectedTextIds.length +
    (selectedGap ? 1 : 0);
  const totalSelectedCount = deletableSelectedCount + (selectedAiDisclosure ? 1 : 0);
  const canMatchNarrationDuration =
    timeline.videoClips.some((c) => Boolean(c.sceneId)) &&
    timeline.audioClips.some((a) => a.track === 'tts' && Boolean(a.sceneId));

  const renderTrackGaps = (gaps: TimelineTrackGap[], insetClass = 'top-1.5 bottom-1.5') =>
    gaps.map((gap) => {
      const isGapSelected =
        selectedGap?.track === gap.track && selectedGap.anchorId === gap.anchorId;
      const gapLeftPx = gap.startSec * timelineZoom;
      const gapWidthPx = Math.max(8, gap.durationSec * timelineZoom);
      return (
        <div
          key={gap.id}
          onClick={(e) => {
            e.stopPropagation();
            if (didMarqueeDragRef.current) {
              didMarqueeDragRef.current = false;
              return;
            }
            selectTimelineGap({ track: gap.track, anchorId: gap.anchorId });
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            deleteTimelineGap(gap.track, gap.anchorId);
          }}
          onContextMenu={(e) =>
            openItemContextMenu(
              e,
              'gap',
              gap.anchorId,
              `빈 공간 (${gap.durationSec.toFixed(1)}s)`,
              gap.track,
            )
          }
          style={{ left: `${gapLeftPx}px`, width: `${gapWidthPx}px` }}
          title={`빈 공간 ${gap.durationSec.toFixed(1)}s — 클릭 후 Delete 또는 더블클릭으로 오른쪽 클립 당겨 채우기`}
          className={`absolute ${insetClass} rounded-lg border border-dashed cursor-pointer flex items-center justify-center transition ${
            isGapSelected
              ? 'bg-rose-500/20 border-rose-400 ring-1 ring-rose-400/60 text-rose-200 z-10'
              : 'bg-zinc-800/35 border-zinc-600/60 text-zinc-400 hover:bg-rose-500/15 hover:border-rose-400/70 hover:text-rose-200'
          }`}
        >
          {gapWidthPx >= 44 && (
            <span className="text-[11px] font-medium truncate px-1.5 pointer-events-none">
              {isGapSelected ? '삭제 (Del)' : `${gap.durationSec.toFixed(1)}s`}
            </span>
          )}
          {isGapSelected && gapWidthPx >= 24 && (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                deleteTimelineGap(gap.track, gap.anchorId);
              }}
              className="ml-0.5 p-0.5 rounded bg-rose-500/80 hover:bg-rose-500 text-white cursor-pointer shrink-0"
              title="빈 공간 삭제"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      );
    });

  const focusTimelineContainer = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
    ) {
      return;
    }
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== timelineRootRef.current
    ) {
      document.activeElement.blur();
    }
    timelineRootRef.current?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={timelineRootRef}
      tabIndex={-1}
      onMouseDownCapture={focusTimelineContainer}
      className="flex flex-col h-full bg-zinc-900/90 border border-zinc-800 rounded-2xl overflow-hidden select-none outline-none"
    >
      {/* Toolbar */}
      <div className="min-h-7 px-2 py-1 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 bg-zinc-950/60 overflow-hidden shrink-0">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {onOpenShortcuts && (
            <>
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                {...getToolTipHandlers('단축키 안내', '편집에 유용한 전체 키보드 단축키 목록을 확인합니다.')}
              >
                <Keyboard className="w-3.5 h-3.5 text-indigo-400" />
                <span>단축키 안내</span>
              </button>
              <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
            </>
          )}
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers('실행 취소', '방금 수행한 타임라인 편집 작업을 되돌립니다.', 'Ctrl/Cmd+Z')}
          >
            <button
              onClick={undoTimeline}
              disabled={pastTimelines.length === 0}
              className="p-0.5 disabled:opacity-30 text-zinc-300 hover:text-zinc-100 cursor-pointer shrink-0 transition-colors"
              aria-label="실행 취소"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          </span>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers('다시 실행', '실행 취소한 타임라인 편집 작업을 다시 적용합니다.', 'Ctrl/Cmd+Shift+Z')}
          >
            <button
              onClick={redoTimeline}
              disabled={futureTimelines.length === 0}
              className="p-0.5 disabled:opacity-30 text-zinc-300 hover:text-zinc-100 cursor-pointer shrink-0 transition-colors"
              aria-label="다시 실행"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </span>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            type="button"
            onClick={() => {
              setTimelineTool('select');
              setRazorHoverSec(null);
            }}
            className={`p-0.5 rounded cursor-pointer shrink-0 transition-colors ${
              timelineTool === 'select'
                ? 'bg-indigo-500/25 text-indigo-300 ring-1 ring-indigo-400/50'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
            aria-label="선택 도구"
            {...getToolTipHandlers('선택 도구', '클립을 선택·이동하거나 가장자리를 드래그해 길이를 조절합니다.', 'V')}
          >
            <MousePointer2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setTimelineTool('hand');
              setRazorHoverSec(null);
            }}
            className={`p-0.5 rounded cursor-pointer shrink-0 transition-colors ${
              timelineTool === 'hand'
                ? 'bg-indigo-500/25 text-indigo-300 ring-1 ring-indigo-400/50'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
            aria-label="손바닥 도구"
            {...getToolTipHandlers('손바닥 도구', '타임라인 작업영역을 드래그해 좌우·상하로 이동합니다.', 'H')}
          >
            <Hand className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setTimelineTool('rate');
              setRazorHoverSec(null);
            }}
            className={`p-0.5 rounded cursor-pointer shrink-0 transition-colors ${
              timelineTool === 'rate'
                ? 'bg-indigo-500/25 text-indigo-300 ring-1 ring-indigo-400/50'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
            aria-label="속도 조절 도구"
            {...getToolTipHandlers('속도 조절 도구', '클립의 길이를 드래그해 늘리거나 줄여 재생 속도를 조절합니다.', 'R')}
          >
            <Gauge className="w-3.5 h-3.5" />
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            type="button"
            onClick={() => trimSelectedTimelineItemAtPlayhead('left')}
            className="p-0.5 text-zinc-200 hover:text-sky-300 cursor-pointer shrink-0 transition-colors"
            aria-label="재생헤드 왼쪽 지우기"
            {...getToolTipHandlers('재생헤드 왼쪽 지우기', '선택한 클립에서 재생헤드 기준 왼쪽 앞부분을 잘라냅니다.', 'Q')}
          >
            <ArrowLeftToLine className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => trimSelectedTimelineItemAtPlayhead('right')}
            className="p-0.5 text-zinc-200 hover:text-sky-300 cursor-pointer shrink-0 transition-colors"
            aria-label="재생헤드 오른쪽 지우기"
            {...getToolTipHandlers('재생헤드 오른쪽 지우기', '선택한 클립에서 재생헤드 기준 오른쪽 뒷부분을 잘라냅니다.', 'W')}
          >
            <ArrowRightToLine className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={splitSelectedClipAtPlayhead}
            className="p-0.5 text-zinc-200 hover:text-amber-300 cursor-pointer shrink-0 transition-colors"
            aria-label="분할"
            {...getToolTipHandlers('분할', '현재 재생헤드 위치에서 클립을 두 조각으로 즉시 분할합니다.', 'Ctrl/Cmd+B')}
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5" />
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            type="button"
            onClick={() => setTimelineTool('razor')}
            className={`p-0.5 rounded cursor-pointer shrink-0 transition-colors ${
              timelineTool === 'razor'
                ? 'bg-amber-500/25 text-amber-300 ring-1 ring-amber-400/50'
                : 'text-zinc-200 hover:text-amber-300'
            }`}
            aria-label="가위 도구"
            {...getToolTipHandlers('가위 도구', '타임라인에서 원하는 클립의 분할할 위치를 직접 클릭해 자릅니다.', 'C')}
          >
            <Scissors className="w-3.5 h-3.5 text-amber-400" />
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers('클립 복제', '선택한 영상 클립을 바로 뒤에 복제해 추가합니다.')}
          >
            <button
              onClick={duplicateSelectedClip}
              disabled={!selectedClipId}
              className="p-0.5 disabled:opacity-40 text-zinc-200 hover:text-zinc-100 cursor-pointer shrink-0 transition-colors"
              aria-label="복제"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </span>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers(
              '삭제',
              deletableSelectedCount > 1
                ? `선택한 ${deletableSelectedCount}개 항목을 타임라인에서 삭제합니다.`
                : '선택한 클립이나 빈 공간을 타임라인에서 삭제합니다.',
              'Delete',
            )}
          >
            <button
              onClick={deleteSelectedTimelineItems}
              disabled={deletableSelectedCount === 0}
              className="p-0.5 disabled:opacity-40 text-zinc-200 hover:text-red-300 cursor-pointer shrink-0 flex items-center gap-1 transition-colors"
              aria-label="삭제"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deletableSelectedCount > 1 && (
                <span className="text-[11px] font-semibold leading-none">{deletableSelectedCount}</span>
              )}
            </button>
          </span>

          {totalSelectedCount >= 2 && (
            <>
              <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
              <button
                type="button"
                onClick={clearSelection}
                className="px-0.5 py-0 text-[11.5px] font-semibold text-sky-300 hover:text-sky-200 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                {...getToolTipHandlers('선택 해제', '다중 선택된 모든 타임라인 항목의 선택을 해제합니다.', 'Esc')}
              >
                {totalSelectedCount}개 선택됨
              </button>
            </>
          )}

          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers(
              '자연스럽게 연결하기',
              'Shift 또는 Cmd/Ctrl+클릭으로 클립 2개를 선택한 뒤 누르면 정지·중복 프레임을 정리하고 부드럽게 연결합니다.',
            )}
          >
            <button
              onClick={() => void handleSmoothConnectSelected()}
              disabled={selectedClipIds.length !== 2 || smoothConnecting}
              className={`flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                selectedClipIds.length === 2
                  ? 'text-indigo-300 hover:text-indigo-200 font-semibold'
                  : 'text-zinc-400 opacity-50'
              }`}
            >
              <Wand2 className={`w-3.5 h-3.5 ${smoothConnecting ? 'animate-spin' : ''}`} />
              {smoothConnecting
                ? '연결 정리 중...'
                : selectedClipIds.length === 2
                  ? '자연스럽게 연결하기 (2개)'
                  : '자연스럽게 연결하기'}
            </button>
          </span>

          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <span
            className="inline-flex shrink-0"
            {...getToolTipHandlers(
              '내레이션 길이 맞춤',
              '각 장면 영상 클립의 길이와 배속을 해당 장면 내레이션(TTS) 길이에 자동으로 맞춥니다.',
            )}
          >
            <button
              onClick={matchVideoClipsToTtsDurations}
              disabled={!canMatchNarrationDuration}
              className="flex items-center gap-1 px-0.5 py-0 disabled:opacity-40 text-[11.5px] text-zinc-200 hover:text-violet-200 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Timer className="w-3.5 h-3.5 text-violet-300" />
              내레이션 길이 맞춤
            </button>
          </span>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            type="button"
            onClick={() => void updateSettings({ autoFitVideoToTts: !autoFitVideoToTts })}
            className={`flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              autoFitVideoToTts
                ? 'text-violet-300 hover:text-violet-200 font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            {...getToolTipHandlers(
              '자동 맞춤',
              autoFitVideoToTts
                ? '켜짐: 생성된 TTS 길이에 맞춰 영상 클립 길이를 자동으로 조절합니다.'
                : '꺼짐: 생성된 TTS 길이에 맞춰 영상 클립 길이를 자동으로 조절하도록 켤 수 있습니다.',
            )}
          >
            자동 맞춤 {autoFitVideoToTts ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <button
            onClick={() => void handleImportClip()}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            {...getToolTipHandlers('클립 추가', '컴퓨터에서 영상 또는 이미지 파일을 가져와 V1 타임라인에 추가합니다.')}
          >
            <Plus className="w-3.5 h-3.5 text-sky-400" />
            클립 추가
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => void handleImportBgm()}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            {...getToolTipHandlers('BGM 추가', '컴퓨터에서 배경음악 오디오 파일을 가져와 A3 트랙에 추가합니다.')}
          >
            <Music className="w-3.5 h-3.5 text-emerald-400" />
            BGM 추가
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => void handleImportSfx()}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            {...getToolTipHandlers('효과음 추가', '컴퓨터에서 효과음 오디오 파일을 가져와 A4 트랙에 추가합니다.')}
          >
            <Volume2 className="w-3.5 h-3.5 text-amber-400" />
            효과음 추가
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setSfxModalOpen(true)}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            {...getToolTipHandlers('AI 효과음 생성', '로컬 AI(SA3 Small SFX)로 원하는 효과음을 생성해 A4 트랙에 추가합니다.')}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            AI 효과음
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setBgmModalOpen(true)}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium text-emerald-300 hover:text-emerald-200 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            {...getToolTipHandlers('AI BGM 생성', 'SA3 또는 Gemini Lyria 3.5로 영상 분위기에 맞는 배경음악을 AI로 생성합니다.')}
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
            AI BGM 생성
          </button>

          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setAudioScrubEnabled(!audioScrubEnabled)}
            className={`flex items-center gap-1 px-0.5 py-0 text-[11.5px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              audioScrubEnabled
                ? 'text-sky-300 hover:text-sky-200 font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            {...getToolTipHandlers('오디오 스크럽', '재생헤드를 드래그할 때 해당 위치의 오디오를 미리 들을지 켜거나 끕니다.')}
          >
            {audioScrubEnabled ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
            스크럽
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={() => setSnapEnabled((v) => !v)}
            className={`p-0.5 cursor-pointer transition-colors shrink-0 ${
              snapEnabled
                ? 'text-amber-300 hover:text-amber-200'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            aria-label="스냅"
            {...getToolTipHandlers('자석 스냅', '드래그 시 재생헤드와 클립 경계에 자동으로 맞춰줍니다.')}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={handleZoomOut}
              className="p-0.5 text-zinc-400 hover:text-zinc-100 cursor-pointer transition-colors"
              aria-label="축소"
              {...getToolTipHandlers('타임라인 축소', '타임라인 표시 배율을 줄여 더 긴 구간을 한눈에 봅니다.', '-')}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={5}
              max={240}
              value={timelineZoom}
              onChange={(e) => zoomTo(Number(e.target.value))}
              className="w-16 thumb-slim-range"
              {...getToolTipHandlers('배율 슬라이더', '타임라인 확대/축소 배율을 조절합니다.', 'Alt+휠')}
            />
            <button
              onClick={handleZoomIn}
              className="p-0.5 text-zinc-400 hover:text-zinc-100 cursor-pointer transition-colors"
              aria-label="확대"
              {...getToolTipHandlers('타임라인 확대', '타임라인 표시 배율을 키워 세밀하게 편집합니다.', '=')}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
          <span aria-hidden="true" className="h-3 w-px bg-zinc-700/80 shrink-0" />
          <button
            onClick={handleFitToView}
            className="flex items-center gap-1 px-0.5 py-0 text-[11.5px] tabular-nums text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            aria-label="전체보기"
            {...getToolTipHandlers('전체보기', '전체 영상 길이가 타임라인 화면에 맞도록 배율을 자동 조절합니다.', '\\')}
          >
            <MoveHorizontal className="w-3.5 h-3.5" />
            <span>{zoomPercent}%</span>
          </button>
        </div>
      </div>

      {/* Scrollable Tracks + Right Stereo Audio Level Meter */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={tracksRef}
          className="flex-1 min-w-0 overflow-auto relative overscroll-none timeline-tracks-scroll"
        >
        <div
          ref={tracksContentRef}
          style={{ width: `${timelineWidthPx + LABEL_COL_PX}px` }}
          onMouseDownCapture={handleTracksMouseDownCapture}
          onMouseMove={handleTracksMouseMove}
          onMouseLeave={handleTracksMouseLeave}
          onMouseDown={startMarqueeSelection}
          className={`relative min-h-full ${
            timelineTool === 'hand'
              ? isHandPanning
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : timelineTool === 'razor'
                ? 'cursor-crosshair'
                : ''
          }`}
        >
          {marqueeBox && (
            <div
              style={{
                left: `${marqueeBox.left}px`,
                top: `${marqueeBox.top}px`,
                width: `${marqueeBox.width}px`,
                height: `${marqueeBox.height}px`,
              }}
              className="absolute z-[45] pointer-events-none rounded border border-sky-400 bg-sky-400/15 shadow-[0_0_0_1px_rgba(56,189,248,0.25)]"
            />
          )}
          {/* Playhead line & draggable handle (sits on frame boundary; preview shows the frame to its right) */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-rose-500 z-[35] pointer-events-none"
            style={{ left: `${LABEL_COL_PX + currentTimeSec * timelineZoom}px` }}
          >
            {(() => {
              const frameWidthPx = timelineZoom / Math.max(1, timeline.fps || 30);
              if (frameWidthPx < 4) return null;
              return (
                <div
                  style={{ width: `${frameWidthPx}px` }}
                  className="absolute top-5 bottom-0 left-0.5 bg-rose-500/15 border-r border-rose-400/40 pointer-events-none"
                />
              );
            })()}
            <div
              onMouseDown={startPlayheadDrag}
              title="드래그하여 재생헤드 이동 (프레임 경계 스냅 · 오른쪽 프레임 미리보기)"
              className="w-5 h-5 -ml-[9px] flex items-start justify-center pointer-events-auto cursor-ew-resize group"
            >
              <div className="w-2.5 h-2.5 bg-rose-500 group-hover:bg-rose-400 rotate-45 -mt-0.5 shadow" />
            </div>
          </div>

          {/* Active Magnetic Snap Guide Line */}
          {activeSnapSec !== null && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-amber-300 z-[36] pointer-events-none shadow-[0_0_8px_rgba(252,211,77,0.95)]"
              style={{ left: `${LABEL_COL_PX + activeSnapSec * timelineZoom}px` }}
            />
          )}

          {/* Razor Tool Cut Preview Line */}
          {timelineTool === 'razor' && razorHoverSec !== null && (
            <div
              className="absolute top-5 bottom-0 w-px border-l border-dashed border-amber-400 z-[37] pointer-events-none"
              style={{ left: `${LABEL_COL_PX + razorHoverSec * timelineZoom}px` }}
            />
          )}

          {/* Ruler */}
          <div className="h-5 flex border-b border-zinc-700 bg-zinc-800 sticky top-0 z-30">
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-700 px-2.5 flex items-center text-[11px] font-semibold text-zinc-400 bg-zinc-800 sticky left-0 z-50"
            >
              타임라인
            </div>
            <div
              className="relative flex-1 cursor-ew-resize"
              onMouseDown={startPlayheadDrag}
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * timelineZoom}px` }}
                  className="absolute top-0 bottom-0 border-l border-zinc-700 pl-1 text-[11px] font-mono text-zinc-400 flex items-center"
                >
                  {formatTimecode(sec).slice(0, 5)}
                </div>
              ))}
            </div>
          </div>

          {/* AI 표시제 Dedicated Track */}
          <div className="h-7 flex border-b border-zinc-800/70">
            <div
              data-timeline-track-header="ai-disclosure"
              data-selected={selectedAiDisclosure ? 'true' : undefined}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => selectAiDisclosure(true)}
              className={`w-[204px] shrink-0 border-r border-zinc-800 px-2 flex items-center justify-between gap-1 sticky left-0 z-40 cursor-pointer ${
                selectedAiDisclosure ? 'bg-emerald-950' : 'bg-zinc-900'
              }`}
              title="체크하면 영상에 AI 표시 문구를 표시합니다 (클릭하여 스타일/위치 편집)"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <input
                  type="checkbox"
                  checked={aiDisclosure.enabled}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAiDisclosure({ enabled: checked });
                    selectAiDisclosure(true);
                    if (checked) {
                      const cur = useAppStore.getState().currentTimeSec;
                      if (
                        cur <= aiDisclosure.startSec + 0.1 ||
                        cur >= aiDisclosure.startSec + aiDisclosure.durationSec - 0.1
                      ) {
                        setCurrentTime(
                          Number(
                            (
                              aiDisclosure.startSec + Math.min(0.6, aiDisclosure.durationSec * 0.45)
                            ).toFixed(2),
                          ),
                        );
                      }
                    }
                  }}
                  className="w-3.5 h-3.5 rounded accent-emerald-500 cursor-pointer shrink-0"
                />
                <span className="text-[11.5px] font-medium text-emerald-300 truncate">
                  AI 표시 문구 사용
                </span>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (!aiDisclosure.enabled) {
                    updateAiDisclosure({ enabled: true });
                  }
                  selectAiDisclosure(true);
                  playRange(aiDisclosure.startSec, aiDisclosure.startSec + aiDisclosure.durationSec);
                }}
                className="p-1 rounded bg-emerald-600/25 hover:bg-emerald-500/40 border border-emerald-500/40 text-emerald-200 cursor-pointer shrink-0"
                {...getToolTipHandlers('AI 표시 문구 미리보기', 'AI 표시 문구 구간 애니메이션만 바로 재생해 확인합니다.')}
              >
                <Play className="w-3 h-3" />
              </button>
            </div>
            <div className="relative flex-1 bg-zinc-950/35">
              {aiDisclosure.enabled ? (
                getAiDisclosureSpans(aiDisclosure).map((span) => {
                  const isSpanSelected =
                    selectedAiDisclosure && (selectedAiDisclosureSpanId ?? 'primary') === span.id;
                  return (
                    <div
                      key={span.id}
                      data-timeline-item-kind="ai-disclosure"
                      data-timeline-item-id={span.id}
                      onMouseDown={(e) =>
                        startAiDisclosureDrag(e, 'move', span.id, span.startSec, span.durationSec)
                      }
                      onContextMenu={(e) =>
                        openItemContextMenu(
                          e,
                          'ai-disclosure',
                          span.id,
                          aiDisclosure.text || 'AI 활용 제작',
                        )
                      }
                      style={{
                        left: `${span.startSec * timelineZoom}px`,
                        width: `${Math.max(28, span.durationSec * timelineZoom)}px`,
                      }}
                      title="드래그하여 시작 위치 이동 / Option(Alt)+드래그: 복사 / 좌우 끝을 드래그하여 길이 조절"
                      className={`absolute top-1 bottom-1 rounded px-2.5 text-[11px] font-medium flex items-center justify-between cursor-grab active:cursor-grabbing border group ${
                        isSpanSelected
                          ? 'bg-emerald-600/50 border-emerald-300 ring-1 ring-emerald-400/60 text-white'
                          : 'bg-emerald-600/25 border-emerald-500/45 text-emerald-100 hover:border-emerald-300'
                      }`}
                    >
                      <div
                        onMouseDown={(e) =>
                          startAiDisclosureDrag(e, 'left', span.id, span.startSec, span.durationSec)
                        }
                        className="z-10 absolute left-0 top-0 bottom-0 w-2 bg-emerald-300/0 hover:bg-emerald-300/80 cursor-ew-resize rounded-l"
                        title="드래그하여 시작 시간 조절"
                      />
                      <span className="truncate pointer-events-none">
                        {aiDisclosure.text || 'AI 활용 제작'}
                      </span>
                      <span className="text-[10px] text-emerald-200 opacity-80 ml-1.5 shrink-0 pointer-events-none">
                        {span.durationSec.toFixed(1)}s
                      </span>
                      <div
                        onMouseDown={(e) =>
                          startAiDisclosureDrag(e, 'right', span.id, span.startSec, span.durationSec)
                        }
                        className="z-10 absolute right-0 top-0 bottom-0 w-2 bg-emerald-300/0 hover:bg-emerald-300/80 cursor-ew-resize rounded-r"
                        title="드래그하여 표시 길이 조절"
                      />
                    </div>
                  );
                })
              ) : (
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    updateAiDisclosure({ enabled: true });
                    selectAiDisclosure(true);
                    setCurrentTime(
                      Number(
                        (
                          aiDisclosure.startSec + Math.min(0.6, aiDisclosure.durationSec * 0.45)
                        ).toFixed(2),
                      ),
                    );
                  }}
                  style={{
                    left: `${aiDisclosure.startSec * timelineZoom}px`,
                    width: `${Math.max(150, aiDisclosure.durationSec * timelineZoom)}px`,
                  }}
                  data-timeline-item-kind="ai-disclosure-placeholder"
                  className="absolute top-1 bottom-1 rounded px-2.5 text-[11px] font-medium border border-dashed border-emerald-700/60 bg-emerald-950/20 text-emerald-300 hover:border-emerald-400 hover:text-emerald-200 truncate text-left cursor-pointer"
                  title="클릭하거나 왼쪽 'AI 표시 문구' 체크박스를 켜면 활성화됩니다"
                >
                  체크 시 "{aiDisclosure.text || 'AI 활용 제작'}" ({aiDisclosure.startSec.toFixed(1)}~
                  {(aiDisclosure.startSec + aiDisclosure.durationSec).toFixed(1)}초)
                </button>
              )}
            </div>
          </div>

          {/* T2: Free Text Overlays */}
          <div className="h-7 flex border-b border-zinc-800/70">
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2.5 flex items-center text-[11.5px] font-medium text-fuchsia-300 bg-zinc-900 sticky left-0 z-40"
            >
              T2 자유 텍스트
            </div>
            <div className="relative flex-1 bg-zinc-950/30">
              {renderTrackGaps(textGaps, 'top-1 bottom-1')}
              {timeline.textOverlays.map((txt) => {
                const txtDur = Math.max(0.3, txt.endSec - txt.startSec);
                const txtWidthPx = Math.max(24, txtDur * timelineZoom);
                const hasFadeIn = Boolean(txt.fadeInSec && txt.fadeInSec > 0);
                const hasFadeOut = Boolean(txt.fadeOutSec && txt.fadeOutSec > 0);
                return (
                <div
                  key={txt.id}
                  data-timeline-item-kind="text"
                  data-timeline-item-id={txt.id}
                  onMouseDown={(e) =>
                    startRangeTrackDrag(e, {
                      mode: 'move',
                      origStart: txt.startSec,
                      origEnd: txt.endSec,
                      minDurationSec: 0.3,
                      excludeTarget: { kind: 'text', id: txt.id },
                      onSelect: () => selectText(txt.id),
                      onUpdate: (nextStart, nextEnd, recordUndo) =>
                        updateTextOverlay(txt.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                      onAltDragDuplicate: () => {
                        const dupId = duplicateTimelineItemForDrag('text', txt.id);
                        if (!dupId) return null;
                        return (nextStart, nextEnd, recordUndo) =>
                          updateTextOverlay(dupId, { startSec: nextStart, endSec: nextEnd }, recordUndo);
                      },
                    })
                  }
                  onContextMenu={(e) => openItemContextMenu(e, 'text', txt.id, txt.text || '자유 텍스트')}
                  style={{
                    left: `${txt.startSec * timelineZoom}px`,
                    width: `${txtWidthPx}px`,
                  }}
                  title="드래그: 이동 · 좌우 끝 클릭: 페이드 인/아웃 · 좌우 끝 드래그: 길이 조절"
                  className={`absolute top-1 bottom-1 rounded px-2 text-[11px] font-medium flex items-center cursor-grab active:cursor-grabbing border overflow-hidden ${
                    selectedTextIds.includes(txt.id) || selectedTextId === txt.id
                      ? 'bg-fuchsia-600/50 border-fuchsia-300 ring-1 ring-fuchsia-400/60 text-white'
                      : 'bg-fuchsia-600/25 border-fuchsia-500/40 text-fuchsia-200'
                  }`}
                >
                  {hasFadeIn && (
                    <div
                      className="absolute left-0 top-0 bottom-0 bg-fuchsia-200/35 pointer-events-none"
                      style={{
                        width: `${Math.min(txtWidthPx * 0.48, Math.max(8, (txt.fadeInSec ?? 0) * timelineZoom))}px`,
                        clipPath: 'polygon(0 0, 100% 0, 0 100%)',
                      }}
                    />
                  )}
                  {hasFadeOut && (
                    <div
                      className="absolute right-0 top-0 bottom-0 bg-fuchsia-200/35 pointer-events-none"
                      style={{
                        width: `${Math.min(txtWidthPx * 0.48, Math.max(8, (txt.fadeOutSec ?? 0) * timelineZoom))}px`,
                        clipPath: 'polygon(0 0, 100% 0, 100% 100%)',
                      }}
                    />
                  )}
                  <div
                    onMouseDown={(e) =>
                      startRangeTrackDrag(e, {
                        mode: 'left',
                        origStart: txt.startSec,
                        origEnd: txt.endSec,
                        minDurationSec: 0.3,
                        excludeTarget: { kind: 'text', id: txt.id },
                        onSelect: () => selectText(txt.id),
                        onUpdate: (nextStart, nextEnd, recordUndo) =>
                          updateTextOverlay(txt.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                        onClickWithoutDrag: () =>
                          focusFadeSettings('text', txt.id, 'left'),
                      })
                    }
                    title="클릭: 페이드 인 속성 열기 · 드래그: 시작 시간 조절"
                    className={`z-10 absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize rounded-l ${
                      hasFadeIn
                        ? 'bg-fuchsia-300/70 hover:bg-fuchsia-200'
                        : 'bg-fuchsia-300/0 hover:bg-fuchsia-300/75'
                    }`}
                  />
                  <span className="truncate pointer-events-none">{txt.text}</span>
                  <div
                    onMouseDown={(e) =>
                      startRangeTrackDrag(e, {
                        mode: 'right',
                        origStart: txt.startSec,
                        origEnd: txt.endSec,
                        minDurationSec: 0.3,
                        excludeTarget: { kind: 'text', id: txt.id },
                        onSelect: () => selectText(txt.id),
                        onUpdate: (nextStart, nextEnd, recordUndo) =>
                          updateTextOverlay(txt.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                        onClickWithoutDrag: () =>
                          focusFadeSettings('text', txt.id, 'right'),
                      })
                    }
                    title="클릭: 페이드 아웃 속성 열기 · 드래그: 끝 시간 조절"
                    className={`z-10 absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize rounded-r ${
                      hasFadeOut
                        ? 'bg-fuchsia-300/70 hover:bg-fuchsia-200'
                        : 'bg-fuchsia-300/0 hover:bg-fuchsia-300/75'
                    }`}
                  />
                </div>
                );
              })}
            </div>
          </div>

          {/* T1: Subtitles */}
          <div className="h-7 flex border-b border-zinc-800/70">
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-amber-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="truncate">T1 자동 자막</span>
              <button
                type="button"
                disabled={sttGenerating}
                onClick={(e) => {
                  e.stopPropagation();
                  if (sttSourcePickerPos) {
                    setSttSourcePickerPos(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const menuW = 290;
                  const menuH = 210;
                  const x = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
                  const y =
                    rect.bottom + 6 + menuH > window.innerHeight - 8
                      ? Math.max(8, rect.top - menuH - 6)
                      : rect.bottom + 6;
                  setSttSourcePickerPos({ x, y });
                }}
                className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 disabled:opacity-40 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-1 cursor-pointer shrink-0"
                {...getToolTipHandlers(
                  'STT 자동 자막 생성',
                  'V1 영상 오디오, A2 TTS 오디오 또는 기획 대본을 선택해 T1 자막을 생성합니다.',
                )}
              >
                {sttGenerating ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                STT
              </button>
            </div>
            <div className="relative flex-1 bg-zinc-950/30">
              {renderTrackGaps(subtitleGaps, 'top-1 bottom-1')}
              {timeline.subtitles.map((sub) => {
                const subDur = Math.max(0.25, sub.endSec - sub.startSec);
                const subWidthPx = Math.max(20, subDur * timelineZoom);
                const hasFadeIn = Boolean(sub.fadeInSec && sub.fadeInSec > 0);
                const hasFadeOut = Boolean(sub.fadeOutSec && sub.fadeOutSec > 0);
                const isSubSelected =
                  selectedSubtitleIds.includes(sub.id) || selectedSubtitleId === sub.id;
                const isSubMultiSelected = isSubSelected && selectedSubtitleIds.length >= 2;
                return (
                <div
                  key={sub.id}
                  data-timeline-item-kind="subtitle"
                  data-timeline-item-id={sub.id}
                  onMouseDown={(e) => {
                    if (e.button === 0 && (e.metaKey || e.ctrlKey)) {
                      e.stopPropagation();
                      toggleSubtitleSelection(sub.id);
                      return;
                    }
                    if (e.button === 0 && e.shiftKey) {
                      e.stopPropagation();
                      selectSubtitleRange(sub.id);
                      return;
                    }
                    startRangeTrackDrag(e, {
                      mode: 'move',
                      origStart: sub.startSec,
                      origEnd: sub.endSec,
                      minDurationSec: 0.25,
                      excludeTarget: { kind: 'subtitle', id: sub.id },
                      onSelect: () => selectSubtitle(sub.id),
                      onUpdate: (nextStart, nextEnd, recordUndo) =>
                        updateSubtitle(sub.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                      onAltDragDuplicate: () => {
                        const dupId = duplicateTimelineItemForDrag('subtitle', sub.id);
                        if (!dupId) return null;
                        return (nextStart, nextEnd, recordUndo) =>
                          updateSubtitle(dupId, { startSec: nextStart, endSec: nextEnd }, recordUndo);
                      },
                    });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    selectSubtitle(sub.id, true);
                  }}
                  onContextMenu={(e) => openItemContextMenu(e, 'subtitle', sub.id, sub.text || '자막')}
                  style={{
                    left: `${sub.startSec * timelineZoom}px`,
                    width: `${subWidthPx}px`,
                  }}
                  title="클릭: 선택 · 빈 영역 드래그 / Cmd·Shift+클릭: 다중 선택 · 드래그: 이동 · 더블클릭: 텍스트 편집"
                  className={`absolute top-1 bottom-1 rounded px-1.5 text-[11px] flex items-center cursor-grab active:cursor-grabbing overflow-hidden ${
                    isSubSelected
                      ? 'bg-amber-500/55 border-2 border-amber-200 ring-2 ring-amber-300/80 shadow-[0_0_8px_rgba(251,191,36,0.45)] text-white z-10'
                      : 'bg-amber-500/25 border border-amber-500/40 text-amber-100'
                  }`}
                >
                  {hasFadeIn && (
                    <div
                      className="absolute left-0 top-0 bottom-0 bg-amber-200/35 pointer-events-none"
                      style={{
                        width: `${Math.min(subWidthPx * 0.48, Math.max(8, (sub.fadeInSec ?? 0) * timelineZoom))}px`,
                        clipPath: 'polygon(0 0, 100% 0, 0 100%)',
                      }}
                    />
                  )}
                  {hasFadeOut && (
                    <div
                      className="absolute right-0 top-0 bottom-0 bg-amber-200/35 pointer-events-none"
                      style={{
                        width: `${Math.min(subWidthPx * 0.48, Math.max(8, (sub.fadeOutSec ?? 0) * timelineZoom))}px`,
                        clipPath: 'polygon(0 0, 100% 0, 100% 100%)',
                      }}
                    />
                  )}
                  {!isSubMultiSelected && (
                    <div
                      onMouseDown={(e) =>
                        startRangeTrackDrag(e, {
                          mode: 'left',
                          origStart: sub.startSec,
                          origEnd: sub.endSec,
                          minDurationSec: 0.25,
                          excludeTarget: { kind: 'subtitle', id: sub.id },
                          onSelect: () => selectSubtitle(sub.id),
                          onUpdate: (nextStart, nextEnd, recordUndo) =>
                            updateSubtitle(sub.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                          onClickWithoutDrag: () =>
                            focusFadeSettings('subtitle', sub.id, 'left'),
                        })
                      }
                      title="클릭: 페이드 인 속성 열기 · 드래그: 시작 시간 조절"
                      className={`z-10 absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize rounded-l ${
                        hasFadeIn
                          ? 'bg-amber-300/70 hover:bg-amber-200'
                          : 'bg-amber-300/0 hover:bg-amber-300/75'
                      }`}
                    />
                  )}
                  <span className="truncate pointer-events-none">{sub.text}</span>
                  {!isSubMultiSelected && (
                    <div
                      onMouseDown={(e) =>
                        startRangeTrackDrag(e, {
                          mode: 'right',
                          origStart: sub.startSec,
                          origEnd: sub.endSec,
                          minDurationSec: 0.25,
                          excludeTarget: { kind: 'subtitle', id: sub.id },
                          onSelect: () => selectSubtitle(sub.id),
                          onUpdate: (nextStart, nextEnd, recordUndo) =>
                            updateSubtitle(sub.id, { startSec: nextStart, endSec: nextEnd }, recordUndo),
                          onClickWithoutDrag: () =>
                            focusFadeSettings('subtitle', sub.id, 'right'),
                        })
                      }
                      title="클릭: 페이드 아웃 속성 열기 · 드래그: 끝 시간 조절"
                      className={`z-10 absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize rounded-r ${
                        hasFadeOut
                          ? 'bg-amber-300/70 hover:bg-amber-200'
                          : 'bg-amber-300/0 hover:bg-amber-300/75'
                      }`}
                    />
                  )}
                </div>
                );
              })}
            </div>
          </div>

          {/* V2: PIP (Image / Video Overlay) */}
          <div className="h-9 flex border-b border-zinc-800/70">
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2.5 flex items-center justify-between gap-1 text-[11.5px] font-semibold text-cyan-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="whitespace-nowrap">V2 PIP</span>
              <button
                type="button"
                onClick={() => void handleImportPipClip()}
                className="px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-500/30 text-[11px] text-cyan-200 cursor-pointer shrink-0 transition"
                {...getToolTipHandlers('V2 PIP 추가', 'V2 PIP 트랙에 오버레이할 이미지나 영상 파일을 추가합니다.')}
              >
                + 추가
              </button>
            </div>
            <div
              data-timeline-drop-track="pip"
              {...getTrackDropHandlers('pip')}
              className={`relative flex-1 bg-zinc-950/35 transition-colors ${getTrackDropHighlightClass('pip')}`}
            >
              {renderSourceDropIndicator('pip')}
              {(timeline.pipClips ?? []).map((pip) => {
                const isSelected = selectedPipId === pip.id || selectedPipIds.includes(pip.id);
                const dur = Math.max(0.2, pip.durationSec);
                const leftPx = pip.startSec * timelineZoom;
                const widthPx = Math.max(32, dur * timelineZoom);

                return (
                  <div
                    key={pip.id}
                    data-timeline-item-kind="pip"
                    data-timeline-item-id={pip.id}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      startRangeTrackDrag(e, {
                        mode: 'move',
                        origStart: pip.startSec,
                        origEnd: pip.startSec + dur,
                        minDurationSec: 0.2,
                        excludeTarget: { kind: 'pip', id: pip.id },
                        onSelect: () => selectPip(pip.id),
                        onUpdate: (nextStart, _nextEnd, recordUndo) =>
                          updatePipClip(pip.id, { startSec: nextStart }, recordUndo),
                        onAltDragDuplicate: () => {
                          const dupId = duplicateTimelineItemForDrag('pip', pip.id);
                          if (!dupId) return null;
                          return (nextStart, _nextEnd, recordUndo) =>
                            updatePipClip(dupId, { startSec: nextStart }, recordUndo);
                        },
                      });
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectPip(pip.id);
                    }}
                    onContextMenu={(e) => openItemContextMenu(e, 'pip', pip.id, pip.name)}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    title={`${pip.name} (${pip.kind === 'image' ? '이미지' : '영상'} PIP) · 드래그하여 위치/길이 조절`}
                    className={`absolute top-1 bottom-1 rounded-md border overflow-hidden cursor-grab active:cursor-grabbing flex items-center gap-1.5 pl-1 pr-2 select-none ${
                      isSelected
                        ? 'bg-cyan-600/40 border-cyan-300 ring-1 ring-cyan-400/70 text-white'
                        : 'bg-cyan-950/55 border-cyan-600/50 text-cyan-100 hover:border-cyan-400'
                    }`}
                  >
                    {/* Left resize handle */}
                    <div
                      onMouseDown={(e) =>
                        startRangeTrackDrag(e, {
                          mode: 'left',
                          origStart: pip.startSec,
                          origEnd: pip.startSec + dur,
                          minDurationSec: 0.2,
                          excludeTarget: { kind: 'pip', id: pip.id },
                          onSelect: () => selectPip(pip.id),
                          onUpdate: (nextStart, nextEnd, recordUndo) => {
                            const nextDur = Math.max(0.2, Number((nextEnd - nextStart).toFixed(2)));
                            const deltaStart = nextStart - pip.startSec;
                            const nextTrimStart =
                              pip.kind === 'video'
                                ? Math.max(
                                    0,
                                    Math.min(
                                      pip.sourceDurationSec - 0.2,
                                      Number((pip.trimStartSec + deltaStart).toFixed(2)),
                                    ),
                                  )
                                : 0;
                            updatePipClip(
                              pip.id,
                              {
                                startSec: nextStart,
                                durationSec: nextDur,
                                trimStartSec: nextTrimStart,
                                trimEndSec:
                                  pip.kind === 'video'
                                    ? Math.min(pip.sourceDurationSec, nextTrimStart + nextDur)
                                    : nextDur,
                              },
                              recordUndo,
                            );
                          },
                        })
                      }
                      className="z-10 absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-cyan-300/0 hover:bg-cyan-300/75 rounded-l"
                    />
                    {/* Mini thumbnail */}
                    <div className="theme-keep-dark w-8 h-5 shrink-0 rounded-sm overflow-hidden bg-black/70 pointer-events-none">
                      {pip.kind === 'image' ? (
                        <img
                          src={toMediaUrl(pip.filePath)}
                          alt=""
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <video
                          src={`${toMediaUrl(pip.filePath)}#t=0.1`}
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      )}
                    </div>
                    <span className="text-[11px] truncate pointer-events-none">{pip.name}</span>
                    {/* Right resize handle */}
                    <div
                      onMouseDown={(e) =>
                        startRangeTrackDrag(e, {
                          mode: 'right',
                          origStart: pip.startSec,
                          origEnd: pip.startSec + dur,
                          minDurationSec: 0.2,
                          excludeTarget: { kind: 'pip', id: pip.id },
                          onSelect: () => selectPip(pip.id),
                          onUpdate: (_nextStart, nextEnd, recordUndo) => {
                            const maxVideoDur =
                              pip.kind === 'video'
                                ? Math.max(0.2, pip.sourceDurationSec - pip.trimStartSec)
                                : 3600;
                            const nextDur = Math.max(
                              0.2,
                              Math.min(maxVideoDur, Number((nextEnd - pip.startSec).toFixed(2))),
                            );
                            updatePipClip(
                              pip.id,
                              {
                                durationSec: nextDur,
                                trimEndSec:
                                  pip.kind === 'video'
                                    ? Math.min(pip.sourceDurationSec, pip.trimStartSec + nextDur)
                                    : nextDur,
                              },
                              recordUndo,
                            );
                          },
                        })
                      }
                      className="z-10 absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-cyan-300/0 hover:bg-cyan-300/75 rounded-r"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* V1: Main Video Clips */}
          <div className="h-11 flex border-b border-zinc-800/70">
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2.5 flex items-center justify-between gap-1 text-[11.5px] font-semibold text-sky-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="whitespace-nowrap">V1 영상 클립</span>
              <button
                type="button"
                onClick={() => setVideoAudioExpanded((v) => !v)}
                className={`px-1.5 py-0.5 rounded border text-[11px] font-medium flex items-center gap-0.5 cursor-pointer shrink-0 transition ${
                  videoAudioExpanded
                    ? 'bg-sky-500/25 border-sky-400/50 text-sky-100'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-sky-200'
                }`}
                {...getToolTipHandlers('영상 오디오 트랙', 'V1 영상 클립에 포함된 A1 오디오 파형 트랙을 펼치거나 접습니다.')}
              >
                <Volume2 className="w-3 h-3" />
                <span>오디오</span>
                <ChevronDown
                  className={`w-3 h-3 transition-transform ${videoAudioExpanded ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
            <div
              data-timeline-drop-track="video"
              {...getTrackDropHandlers('video')}
              className={`relative flex-1 bg-zinc-950/40 transition-colors ${getTrackDropHighlightClass('video')}`}
            >
              {renderSourceDropIndicator('video')}
              {renderTrackGaps(videoGaps)}
              {windows.map((win, idx) => {
                const selectionOrder = selectedClipIds.indexOf(win.clip.id);
                const isSelected = selectionOrder !== -1 || selectedClipId === win.clip.id;
                const widthPx = Math.max(36, win.effectiveDurationSec * timelineZoom);
                const leftPx = win.timelineStartSec * timelineZoom;
                const trans = timeline.transitions[win.clip.id];
                const linkedScene = win.clip.sceneId
                  ? project.plan.scenes.find((s) => s.id === win.clip.sceneId)
                  : undefined;
                const thumbWidthClass = project.format === 'shorts' ? 'w-8' : 'w-14';
                const inMultiMove =
                  totalSelectedCount >= 2 && selectedClipIds.includes(win.clip.id);

                return (
                  <React.Fragment key={win.clip.id}>
                    <div
                      data-timeline-item-kind="video"
                      data-timeline-item-id={win.clip.id}
                      onMouseDown={(e) => {
                        if (e.button === 0 && e.altKey) {
                          startVideoAltCopyDrag(
                            e,
                            win.clip.id,
                            win.timelineStartSec,
                            win.effectiveDurationSec,
                            () => {
                              setVideoAudioExpanded(true);
                              if (win.clip.hasAudio) {
                                selectVideoAudioClip(win.clip.id);
                              } else {
                                const detached = timeline.audioClips.find(
                                  (ac) =>
                                    ac.track === 'video' &&
                                    ac.startSec < win.timelineEndSec &&
                                    ac.startSec + getAudioClipTimelineDuration(ac) > win.timelineStartSec,
                                );
                                if (detached) {
                                  selectAudio(detached.id);
                                }
                              }
                            },
                          );
                          return;
                        }
                        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                          if (timelineTool === 'rate') {
                            selectClip(win.clip.id);
                            const rect = e.currentTarget.getBoundingClientRect();
                            const edge = e.clientX - rect.left < rect.width * 0.35 ? 'left' : 'right';
                            startTrimDrag(
                              e,
                              win.clip.id,
                              edge,
                              win.timelineStartSec,
                              win.clip.trimStartSec,
                              win.clip.trimEndSec,
                              win.clip.sourceDurationSec,
                              win.clip.speed || 1,
                            );
                            return;
                          }
                          if (!isMovableMultiSelected('video', win.clip.id)) {
                            selectClip(win.clip.id);
                          }
                          startMultiItemMoveDrag(
                            e,
                            win.timelineStartSec,
                            win.effectiveDurationSec,
                            () => selectClip(win.clip.id),
                          );
                          return;
                        }
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        if (e.altKey) {
                          e.stopPropagation();
                          return;
                        }
                        if (e.metaKey || e.ctrlKey) {
                          toggleClipSelection(win.clip.id);
                          return;
                        }
                        if (e.shiftKey) {
                          selectClipPairRange(win.clip.id);
                          return;
                        }
                        selectClip(win.clip.id);
                      }}
                      onContextMenu={(e) => openItemContextMenu(e, 'video', win.clip.id, win.clip.name)}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      className={`absolute top-1 bottom-1 rounded-md border overflow-hidden flex items-center gap-1.5 pl-1.5 pr-2 group ${
                        timelineTool === 'rate'
                          ? 'cursor-ew-resize'
                          : timelineTool === 'hand'
                            ? isHandPanning
                              ? 'cursor-grabbing'
                              : 'cursor-grab'
                            : timelineTool === 'razor'
                              ? 'cursor-crosshair'
                              : 'cursor-pointer'
                      } ${
                        isSelected
                          ? selectedClipIds.length >= 2 && selectionOrder !== -1
                            ? 'bg-indigo-600/45 border-indigo-300 ring-2 ring-indigo-400/70 text-white'
                            : 'bg-sky-600/40 border-sky-300 ring-1 ring-sky-400/50 text-white'
                          : 'bg-sky-900/40 border-sky-700/60 text-sky-100 hover:border-sky-400'
                      }`}
                    >
                      {selectedClipIds.length >= 2 && selectionOrder !== -1 && (
                        <span className="z-20 w-5 h-5 shrink-0 rounded-full bg-indigo-500 text-white text-xs font-bold flex items-center justify-center shadow">
                          {selectionOrder + 1}
                        </span>
                      )}
                      {/* Video Fade In / Out corner wedges */}
                      {Boolean(win.clip.fadeInSec && win.clip.fadeInSec > 0) && (
                        <div
                          className="absolute left-0 top-0 bottom-0 bg-sky-200/35 pointer-events-none z-[5]"
                          style={{
                            width: `${Math.min(widthPx * 0.48, Math.max(10, (win.clip.fadeInSec ?? 0) * timelineZoom))}px`,
                            clipPath: 'polygon(0 0, 100% 0, 0 100%)',
                          }}
                        />
                      )}
                      {Boolean(win.clip.fadeOutSec && win.clip.fadeOutSec > 0) && (
                        <div
                          className="absolute right-0 top-0 bottom-0 bg-sky-200/35 pointer-events-none z-[5]"
                          style={{
                            width: `${Math.min(widthPx * 0.48, Math.max(10, (win.clip.fadeOutSec ?? 0) * timelineZoom))}px`,
                            clipPath: 'polygon(0 0, 100% 0, 100% 100%)',
                          }}
                        />
                      )}
                      {/* Left trim & fade-in handle */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) =>
                          startTrimDrag(
                            e,
                            win.clip.id,
                            'left',
                            win.timelineStartSec,
                            win.clip.trimStartSec,
                            win.clip.trimEndSec,
                            win.clip.sourceDurationSec,
                            win.clip.speed || 1,
                            () =>
                              focusFadeSettings('video', win.clip.id, 'left'),
                          )
                        }
                        className={`z-10 absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize ${
                          win.clip.fadeInSec && win.clip.fadeInSec > 0
                            ? 'bg-sky-300/70 hover:bg-sky-200'
                            : 'bg-sky-300/0 hover:bg-sky-300/70'
                        }`}
                        title="클릭: 페이드 인 속성 열기 · 드래그: 시작점 자르기"
                      />
                      {widthPx >= 56 && (
                        <div
                          className={`${thumbWidthClass} h-8 shrink-0 rounded overflow-hidden border border-white/15 bg-black/60`}
                        >
                          <ClipThumbnail
                            filePath={win.clip.filePath}
                            trimStartSec={win.clip.trimStartSec}
                            fallbackImagePath={linkedScene?.imagePath}
                            alt={win.clip.name}
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 leading-tight">
                        <div className="text-[11px] font-semibold truncate">{win.clip.name}</div>
                        <div className="text-[10px] text-sky-200/70">
                          {win.effectiveDurationSec.toFixed(1)}s • {win.clip.speed}x
                        </div>
                      </div>
                      {/* Right trim & fade-out handle */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) =>
                          startTrimDrag(
                            e,
                            win.clip.id,
                            'right',
                            win.timelineStartSec,
                            win.clip.trimStartSec,
                            win.clip.trimEndSec,
                            win.clip.sourceDurationSec,
                            win.clip.speed || 1,
                            () =>
                              focusFadeSettings('video', win.clip.id, 'right'),
                          )
                        }
                        className={`z-10 absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize ${
                          win.clip.fadeOutSec && win.clip.fadeOutSec > 0
                            ? 'bg-sky-300/70 hover:bg-sky-200'
                            : 'bg-sky-300/0 hover:bg-sky-300/70'
                        }`}
                        title="클릭: 페이드 아웃 속성 열기 · 드래그: 끝점 자르기"
                      />
                    </div>

                    {/* Transition & AI bridge badge between clips */}
                    {idx < windows.length - 1 &&
                      windows[idx + 1].timelineStartSec <= win.timelineEndSec + 0.02 && (
                      <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          focusClipBridge(win.clip.id);
                        }}
                        style={{ left: `${leftPx + widthPx - 12}px` }}
                        title="클립 연결 설정 / Google Flow AI 연결 영상 만들기"
                        className={`absolute top-1/2 -translate-y-1/2 z-20 w-6 h-6 rounded-full flex items-center justify-center border text-xs cursor-pointer transition ${
                          bridgeFocusRequest?.leftClipId === win.clip.id
                            ? 'bg-amber-500 border-white text-white shadow ring-2 ring-amber-400/60'
                            : trans && trans.type !== 'none'
                              ? 'bg-indigo-500 border-white text-white shadow'
                              : 'bg-zinc-800 border-zinc-500 text-zinc-200 hover:bg-indigo-600 hover:border-white hover:text-white'
                        }`}
                      >
                        {trans && trans.type !== 'none' ? (
                          <Sparkles className="w-3 h-3" />
                        ) : (
                          <ArrowLeftRight className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
              {/* Trailing empty-space hover area to add a video clip */}
              <div
                style={{
                  left: `${
                    (windows.length > 0 ? windows[windows.length - 1].timelineEndSec : 0) *
                      timelineZoom +
                    (windows.length > 0 ? 6 : 0)
                  }px`,
                  right: 0,
                }}
                className="group/v1-add absolute top-1.5 bottom-1.5 flex items-center pl-1.5"
              >
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const menuW = 280;
                    const menuH = 260;
                    const x = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
                    const y =
                      rect.bottom + 6 + menuH > window.innerHeight - 8
                        ? Math.max(8, rect.top - menuH - 6)
                        : rect.bottom + 6;
                    setSceneClipPickerPos({ x, y });
                  }}
                  title="2단계에서 만든 영상 목록에서 추가"
                  aria-label="영상 클립 추가"
                  className={`${
                    sceneClipPickerPos ? 'opacity-100' : 'opacity-0 group-hover/v1-add:opacity-100 focus:opacity-100'
                  } transition-opacity w-7 h-7 rounded-md border border-dashed border-sky-400/60 bg-sky-500/15 hover:bg-sky-500/30 hover:border-sky-300 text-sky-200 flex items-center justify-center cursor-pointer shadow-sm`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* A1: Embedded Video Audio (expandable) */}
          {videoAudioExpanded && (
            <div
              style={{ height: `${audioTrackHeights.a1}px` }}
              className="flex border-b border-zinc-800/70 relative"
            >
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="w-[204px] shrink-0 border-r border-zinc-800 px-2.5 flex items-center justify-between gap-1 text-[11.5px] font-medium text-sky-300 bg-zinc-900 sticky left-0 z-40"
              >
                <span className="truncate">A1 영상 오디오</span>
                <button
                  type="button"
                  onClick={() => toggleAudioTrackExpand('a1')}
                  className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-500/30 text-[11px] text-sky-200 cursor-pointer shrink-0"
                  {...getToolTipHandlers('A1 트랙 높이 조절', '영상 오디오 트랙 높이를 확장하거나 축소합니다.')}
                >
                  {audioTrackHeights.a1 > 64 ? '축소' : '확장'}
                </button>
              </div>
              <div className="relative flex-1 bg-zinc-950/35">
                {windows.map((win) => {
                  if (!win.clip.hasAudio) return null;
                  const widthPx = Math.max(36, win.effectiveDurationSec * timelineZoom);
                  const leftPx = win.timelineStartSec * timelineZoom;
                  const isAudioOnlySelected = selectedVideoAudioClipId === win.clip.id;
                  const isLinkedSelected =
                    selectedClipIds.includes(win.clip.id) || selectedClipId === win.clip.id;
                  const isMuted = win.clip.muted || !win.clip.hasAudio;
                  return (
                    <div
                      key={`va_${win.clip.id}`}
                      data-timeline-item-kind="video-audio"
                      data-timeline-item-id={win.clip.id}
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        if (e.altKey) {
                          selectVideoAudioClip(win.clip.id);
                          return;
                        }
                        if (isAudioOnlySelected) {
                          const detached = detachVideoAudioClip(win.clip.id, true);
                          if (detached) {
                            startAudioMoveDrag(
                              e,
                              detached.id,
                              detached.startSec,
                              win.effectiveDurationSec,
                              true,
                            );
                          }
                          return;
                        }
                        selectClip(win.clip.id);
                      }}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      title={`${win.clip.name} 오디오 (${isMuted ? '음소거' : `볼륨 ${Math.round(win.clip.volume * 100)}%`}) · Option(Alt)+클릭: A1 오디오만 선택 (분할·길이 조절·삭제 가능)`}
                      className={`absolute top-1 bottom-1 rounded overflow-hidden border ${
                        isAudioOnlySelected
                          ? 'bg-amber-500/35 border-2 border-amber-200 ring-2 ring-amber-300/80 text-white cursor-grab active:cursor-grabbing z-10'
                          : isLinkedSelected
                            ? 'bg-sky-950/70 border-sky-300 ring-1 ring-sky-400/50 text-white cursor-pointer'
                            : 'bg-sky-950/45 border-sky-700/50 text-sky-200 hover:border-sky-400 cursor-pointer'
                      }`}
                    >
                      {isAudioOnlySelected && (
                        <>
                          <div
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              const detached = detachVideoAudioClip(win.clip.id, true);
                              if (detached) {
                                startBgmResizeDrag(
                                  e,
                                  detached,
                                  'left',
                                  win.effectiveDurationSec,
                                  true,
                                );
                              }
                            }}
                            title="드래그하여 A1 오디오 시작 길이 조절"
                            className="absolute left-0 top-0 bottom-0 w-2 z-20 cursor-ew-resize bg-amber-300/55 hover:bg-amber-200"
                          />
                          <div
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              const detached = detachVideoAudioClip(win.clip.id, true);
                              if (detached) {
                                startBgmResizeDrag(
                                  e,
                                  detached,
                                  'right',
                                  win.effectiveDurationSec,
                                  true,
                                );
                              }
                            }}
                            title="드래그하여 A1 오디오 끝 길이 조절"
                            className="absolute right-0 top-0 bottom-0 w-2 z-20 cursor-ew-resize bg-amber-300/55 hover:bg-amber-200"
                          />
                        </>
                      )}
                      <AudioWaveform
                        filePath={win.clip.filePath}
                        sourceDurationSec={win.clip.sourceDurationSec}
                        trimStartSec={win.clip.trimStartSec}
                        trimEndSec={win.clip.trimEndSec}
                        color="#38bdf8"
                        muted={isMuted}
                        volume={win.clip.volume}
                      />
                      <div className="relative z-10 px-2 py-0.5 flex items-center justify-between gap-1 text-[11px] pointer-events-none drop-shadow">
                        <span className="truncate font-medium">{win.clip.name}</span>
                        {isMuted && <VolumeX className="w-3 h-3 text-zinc-400 shrink-0" />}
                      </div>
                    </div>
                  );
                })}
                {timeline.audioClips
                  .filter((ac) => ac.track === 'video')
                  .map((ac) => {
                    const visDur = getAudioClipTimelineDuration(ac);
                    const widthPx = Math.max(24, visDur * timelineZoom);
                    const leftPx = ac.startSec * timelineZoom;
                    const isSelected =
                      selectedAudioIds.includes(ac.id) || selectedAudioId === ac.id;
                    const isMuted = ac.volume <= 0;
                    return (
                      <div
                        key={ac.id}
                        data-timeline-item-kind="audio"
                        data-timeline-item-id={ac.id}
                        onMouseDown={(e) => startAudioMoveDrag(e, ac.id, ac.startSec, visDur)}
                        onContextMenu={(e) => openItemContextMenu(e, 'audio', ac.id, ac.name)}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        title={`${ac.name} (분리된 A1 오디오 · 드래그 이동 · 양끝 길이 조절 · Cmd+B/면도칼 분할 · Delete 삭제)`}
                        className={`absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing ${
                          isSelected
                            ? 'bg-amber-500/35 border-2 border-amber-200 ring-2 ring-amber-300/80 text-white z-10'
                            : 'bg-sky-950/60 border border-sky-500/60 text-sky-100 hover:border-sky-300'
                        }`}
                      >
                        <div
                          onMouseDown={(e) => startBgmResizeDrag(e, ac, 'left', visDur)}
                          title="드래그하여 A1 오디오 시작 길이 조절"
                          className="absolute left-0 top-0 bottom-0 w-2 z-20 cursor-ew-resize bg-sky-300/0 hover:bg-amber-300/80"
                        />
                        <AudioWaveform
                          filePath={ac.filePath}
                          sourceDurationSec={ac.sourceDurationSec}
                          trimStartSec={ac.trimStartSec}
                          trimEndSec={ac.trimEndSec}
                          color="#38bdf8"
                          muted={isMuted}
                          volume={ac.volume}
                        />
                        <div className="relative z-10 px-2 py-0.5 flex items-center justify-between gap-1 text-[11px] pointer-events-none drop-shadow">
                          <span className="truncate font-medium">{ac.name}</span>
                          {isMuted && <VolumeX className="w-3 h-3 text-zinc-400 shrink-0" />}
                        </div>
                        <div
                          onMouseDown={(e) => startBgmResizeDrag(e, ac, 'right', visDur)}
                          title="드래그하여 A1 오디오 끝 길이 조절"
                          className="absolute right-0 top-0 bottom-0 w-2 z-20 cursor-ew-resize bg-sky-300/0 hover:bg-amber-300/80"
                        />
                      </div>
                    );
                  })}
              </div>
              <div
                onMouseDown={(e) => startAudioTrackResize(e, 'a1')}
                title="드래그하여 영상 오디오 트랙 높이 조절"
                className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize z-40 hover:bg-sky-400/40"
              />
            </div>
          )}

          {/* A2: TTS / Voiceover */}
          <div
            style={{ height: `${audioTrackHeights.a2}px` }}
            className="flex border-b border-zinc-800/70 relative"
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-violet-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="truncate">A2 TTS</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleAudioTrackExpand('a2')}
                  className="px-1 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/30 border border-violet-500/30 text-[11px] text-violet-200 cursor-pointer"
                  {...getToolTipHandlers('A2 트랙 높이 조절', 'TTS 트랙 높이를 확장하거나 축소합니다.')}
                >
                  {audioTrackHeights.a2 > 64 ? '축소' : '확장'}
                </button>
                <button
                  type="button"
                  disabled={ttsGenerating}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (ttsSourcePickerPos) {
                      setTtsSourcePickerPos(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const menuW = 290;
                    const menuH = 270;
                    const x = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
                    const y =
                      rect.bottom + 6 + menuH > window.innerHeight - 8
                        ? Math.max(8, rect.top - menuH - 6)
                        : rect.bottom + 6;
                    setTtsSourcePickerPos({ x, y });
                  }}
                  className="px-1.5 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/30 disabled:opacity-40 border border-violet-500/30 text-[11px] text-violet-200 flex items-center gap-1 cursor-pointer shrink-0"
                  {...getToolTipHandlers(
                    'TTS 생성',
                    '추출할 소스 트랙(V1 영상 오디오·T1 자막·T2 텍스트·기획 대본)을 선택해 A2 TTS를 생성합니다.',
                  )}
                >
                  {ttsGenerating ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  + TTS
                </button>
              </div>
            </div>
            <div
              {...getTrackDropHandlers('tts')}
              className={`relative flex-1 bg-zinc-950/30 transition-colors ${getTrackDropHighlightClass('tts')}`}
            >
              {renderSourceDropIndicator('tts')}
              {renderTrackGaps(ttsGaps)}
              {timeline.audioClips
                .filter((a) => a.track === 'tts')
                .map((ac) => {
                  const dur = Math.max(0.2, ac.trimEndSec - ac.trimStartSec);
                  return (
                    <div
                      key={ac.id}
                      data-timeline-item-kind="audio"
                      data-timeline-item-id={ac.id}
                      onMouseDown={(e) => startAudioMoveDrag(e, ac.id, ac.startSec, dur)}
                      onContextMenu={(e) => openItemContextMenu(e, 'audio', ac.id, ac.name)}
                      style={{
                        left: `${ac.startSec * timelineZoom}px`,
                        width: `${Math.max(24, dur * timelineZoom)}px`,
                      }}
                      title="드래그하여 내레이션 위치 이동 (앞/뒤 끝 드래그로 길이 조절)"
                      className={`group absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing border ${
                        selectedAudioIds.includes(ac.id) || selectedAudioId === ac.id
                          ? 'bg-violet-950/75 border-violet-300 ring-1 ring-violet-400/60 text-white'
                          : 'bg-violet-950/45 border-violet-500/40 text-violet-200'
                      }`}
                    >
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'left', dur)}
                        title="드래그하여 음성 앞부분 길이 조절"
                        className="z-20 absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-l bg-violet-300/0 hover:bg-violet-300/75"
                      />
                      <AudioWaveform
                        filePath={ac.filePath}
                        sourceDurationSec={ac.sourceDurationSec}
                        trimStartSec={ac.trimStartSec}
                        trimEndSec={ac.trimEndSec}
                        color="#c4b5fd"
                        volume={ac.volume}
                      />
                      <div className="relative z-10 px-2.5 py-0.5 text-[11px] truncate pointer-events-none drop-shadow">
                        {ac.name}
                      </div>
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'right', dur)}
                        title="드래그하여 음성 뒷부분 길이 조절"
                        className="z-20 absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-r bg-violet-300/0 hover:bg-violet-300/75"
                      />
                    </div>
                  );
                })}
            </div>
            <div
              onMouseDown={(e) => startAudioTrackResize(e, 'a2')}
              title="드래그하여 TTS 트랙 높이 조절"
              className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize z-40 hover:bg-violet-400/40"
            />
          </div>

          {/* A3: BGM */}
          <div
            style={{ height: `${audioTrackHeights.a3}px` }}
            className="flex border-b border-zinc-800/70 relative"
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-emerald-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="truncate">A3 배경음악</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleAudioTrackExpand('a3')}
                  className="px-1 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/30 text-[11px] text-emerald-200 cursor-pointer"
                  {...getToolTipHandlers('A3 트랙 높이 조절', '배경음악 트랙 높이를 확장하거나 축소합니다.')}
                >
                  {audioTrackHeights.a3 > 64 ? '축소' : '확장'}
                </button>
                <button
                  type="button"
                  onClick={() => setBgmModalOpen(true)}
                  className="px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/30 text-[11px] text-emerald-200 cursor-pointer shrink-0"
                  {...getToolTipHandlers('AI BGM 생성', 'AI로 영상에 맞는 배경음악을 생성해 A3 트랙에 추가합니다.')}
                >
                  + AI
                </button>
              </div>
            </div>
            <div
              {...getTrackDropHandlers('bgm')}
              className={`relative flex-1 bg-zinc-950/30 transition-colors ${getTrackDropHighlightClass('bgm')}`}
            >
              {renderSourceDropIndicator('bgm')}
              {renderTrackGaps(bgmGaps)}
              {timeline.audioClips
                .filter((a) => a.track === 'bgm')
                .map((ac) => {
                  const visDur = getAudioClipTimelineDuration(
                    ac,
                    Math.max(10, computeTotalTimelineDuration(timeline) - ac.startSec),
                  );
                  return (
                    <div
                      key={ac.id}
                      data-timeline-item-kind="audio"
                      data-timeline-item-id={ac.id}
                      onMouseDown={(e) => startAudioMoveDrag(e, ac.id, ac.startSec, visDur)}
                      onContextMenu={(e) => openItemContextMenu(e, 'audio', ac.id, ac.name)}
                      style={{
                        left: `${ac.startSec * timelineZoom}px`,
                        width: `${Math.max(36, visDur * timelineZoom)}px`,
                      }}
                      title="드래그하여 배경음악 시작 위치 이동 (앞/뒤 끝 드래그로 길이 조절)"
                      className={`group absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing border ${
                        selectedAudioIds.includes(ac.id) || selectedAudioId === ac.id
                          ? 'bg-emerald-950/75 border-emerald-300 ring-1 ring-emerald-400/60 text-white'
                          : 'bg-emerald-950/45 border-emerald-500/40 text-emerald-200'
                      }`}
                    >
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'left', visDur)}
                        title="드래그하여 배경음악 앞부분 길이 조절"
                        className="z-20 absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-l bg-emerald-300/0 hover:bg-emerald-300/75"
                      />
                      <AudioWaveform
                        filePath={ac.filePath}
                        sourceDurationSec={ac.sourceDurationSec}
                        trimStartSec={ac.trimStartSec}
                        trimEndSec={ac.trimEndSec}
                        color="#6ee7b7"
                        loop={ac.loop}
                        displayDurationSec={visDur}
                        volume={ac.volume}
                      />
                      <div className="relative z-10 px-2.5 py-0.5 text-[11px] truncate flex items-center justify-between pointer-events-none drop-shadow">
                        <span className="truncate">
                          ♫ {ac.name} {ac.loop ? '(반복)' : ''}
                        </span>
                        <span className="text-[10px] opacity-75 ml-2 shrink-0">
                          {visDur.toFixed(1)}s · 볼륨 {Math.round(ac.volume * 100)}%
                        </span>
                      </div>
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'right', visDur)}
                        title="드래그하여 배경음악 뒷부분 길이 조절"
                        className="z-20 absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-r bg-emerald-300/0 hover:bg-emerald-300/75"
                      />
                    </div>
                  );
                })}
            </div>
            <div
              onMouseDown={(e) => startAudioTrackResize(e, 'a3')}
              title="드래그하여 배경음악 트랙 높이 조절"
              className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize z-40 hover:bg-emerald-400/40"
            />
          </div>

          {/* A4: SFX */}
          <div
            style={{ height: `${audioTrackHeights.a4}px` }}
            className="flex relative"
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="w-[204px] shrink-0 border-r border-zinc-800 px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-amber-300 bg-zinc-900 sticky left-0 z-40"
            >
              <span className="truncate">A4 효과음</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleAudioTrackExpand('a4')}
                  className="px-1 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/30 text-[11px] text-amber-200 cursor-pointer"
                  {...getToolTipHandlers('A4 트랙 높이 조절', '효과음 트랙 높이를 확장하거나 축소합니다.')}
                >
                  {audioTrackHeights.a4 > 64 ? '축소' : '확장'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleImportSfx()}
                  className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/30 text-[11px] text-amber-200 cursor-pointer shrink-0"
                  {...getToolTipHandlers('효과음 파일 추가', '컴퓨터에서 효과음 오디오 파일을 가져와 A4 트랙에 추가합니다.')}
                >
                  + 파일
                </button>
                <button
                  type="button"
                  onClick={() => setSfxModalOpen(true)}
                  className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/30 text-[11px] text-amber-200 cursor-pointer shrink-0"
                  {...getToolTipHandlers('AI 효과음 생성', '로컬 AI(SA3 Small SFX)로 효과음을 생성해 A4 트랙에 추가합니다.')}
                >
                  + AI
                </button>
              </div>
            </div>
            <div
              {...getTrackDropHandlers('sfx')}
              className={`relative flex-1 bg-zinc-950/30 transition-colors ${getTrackDropHighlightClass('sfx')}`}
            >
              {renderSourceDropIndicator('sfx')}
              {renderTrackGaps(sfxGaps)}
              {timeline.audioClips
                .filter((a) => a.track === 'sfx')
                .map((ac) => {
                  const visDur = getAudioClipTimelineDuration(
                    ac,
                    Math.max(10, computeTotalTimelineDuration(timeline) - ac.startSec),
                  );
                  return (
                    <div
                      key={ac.id}
                      data-timeline-item-kind="audio"
                      data-timeline-item-id={ac.id}
                      onMouseDown={(e) => startAudioMoveDrag(e, ac.id, ac.startSec, visDur)}
                      onContextMenu={(e) => openItemContextMenu(e, 'audio', ac.id, ac.name)}
                      style={{
                        left: `${ac.startSec * timelineZoom}px`,
                        width: `${Math.max(24, visDur * timelineZoom)}px`,
                      }}
                      title="드래그하여 효과음 위치 이동 (앞/뒤 끝 드래그로 길이 조절)"
                      className={`group absolute top-1 bottom-1 rounded overflow-hidden cursor-grab active:cursor-grabbing border ${
                        selectedAudioIds.includes(ac.id) || selectedAudioId === ac.id
                          ? 'bg-amber-950/75 border-amber-300 ring-1 ring-amber-400/60 text-white'
                          : 'bg-amber-950/45 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'left', visDur)}
                        title="드래그하여 효과음 앞부분 길이 조절"
                        className="z-20 absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-l bg-amber-300/0 hover:bg-amber-300/75"
                      />
                      <AudioWaveform
                        filePath={ac.filePath}
                        sourceDurationSec={ac.sourceDurationSec}
                        trimStartSec={ac.trimStartSec}
                        trimEndSec={ac.trimEndSec}
                        color="#fcd34d"
                        loop={ac.loop}
                        displayDurationSec={visDur}
                        volume={ac.volume}
                      />
                      <div className="relative z-10 px-2.5 py-0.5 text-[11px] truncate flex items-center justify-between pointer-events-none drop-shadow">
                        <span className="truncate">
                          {ac.name} {ac.loop ? '(반복)' : ''}
                        </span>
                        <span className="text-[10px] opacity-75 ml-2 shrink-0">
                          {visDur.toFixed(1)}s · 볼륨 {Math.round(ac.volume * 100)}%
                        </span>
                      </div>
                      <div
                        onMouseDown={(e) => startBgmResizeDrag(e, ac, 'right', visDur)}
                        title="드래그하여 효과음 뒷부분 길이 조절"
                        className="z-20 absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-r bg-amber-300/0 hover:bg-amber-300/75"
                      />
                    </div>
                  );
                })}
            </div>
            <div
              onMouseDown={(e) => startAudioTrackResize(e, 'a4')}
              title="드래그하여 효과음 트랙 높이 조절"
              className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize z-40 hover:bg-amber-400/40"
            />
          </div>
        </div>
        </div>
        <AudioLevelMeter />
      </div>

      {/* Timeline Item Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-52 rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1 text-xs text-zinc-400 truncate border-b border-zinc-800 mb-1">
            {contextMenu.kind === 'video' &&
            selectedClipIds.length === 2 &&
            selectedClipIds.includes(contextMenu.id)
              ? '선택한 영상 클립 2개'
              : deletableSelectedCount > 1
                ? `선택한 소스 ${deletableSelectedCount}개`
                : contextMenu.label}
          </div>
          {contextMenu.kind === 'video' &&
            selectedClipIds.length === 2 &&
            selectedClipIds.includes(contextMenu.id) && (
              <button
                onClick={() => {
                  setContextMenu(null);
                  void handleSmoothConnectSelected();
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-indigo-300 hover:bg-indigo-500/20 cursor-pointer font-medium"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>자연스럽게 연결하기</span>
              </button>
            )}
          {(contextMenu.kind === 'video' ||
            contextMenu.kind === 'pip' ||
            contextMenu.kind === 'audio' ||
            contextMenu.kind === 'subtitle' ||
            contextMenu.kind === 'text') && (
            <button
              onClick={() => {
                setDurationModalTarget({
                  kind: contextMenu.kind as ResizableTimelineItemKind,
                  id: contextMenu.id,
                });
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-800 cursor-pointer text-amber-200"
            >
              <Timer className="w-3.5 h-3.5 text-amber-400" />
              <span>시간/길이 조절</span>
            </button>
          )}
          {contextMenu.kind === 'video' && (
            <button
              onClick={() => {
                duplicateSelectedClip();
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-800 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-300" />
              <span>클립 복제</span>
            </button>
          )}
          {(contextMenu.kind === 'video' ||
            contextMenu.kind === 'subtitle' ||
            contextMenu.kind === 'text') &&
            (() => {
              const targetItem =
                contextMenu.kind === 'video'
                  ? timeline.videoClips.find((c) => c.id === contextMenu.id)
                  : contextMenu.kind === 'subtitle'
                    ? timeline.subtitles.find((s) => s.id === contextMenu.id)
                    : timeline.textOverlays.find((t) => t.id === contextMenu.id);
              const hasIn = Boolean(targetItem?.fadeInSec && targetItem.fadeInSec > 0);
              const hasOut = Boolean(targetItem?.fadeOutSec && targetItem.fadeOutSec > 0);
              const toggleEdge = (edge: 'left' | 'right', curFade: number | undefined) => {
                if (contextMenu.kind === 'video') {
                  toggleVideoFade(contextMenu.id, edge, curFade);
                } else if (contextMenu.kind === 'subtitle') {
                  toggleSubtitleFade(contextMenu.id, edge, curFade);
                } else {
                  toggleTextFade(contextMenu.id, edge, curFade);
                }
                setContextMenu(null);
              };
              return (
                <>
                  <button
                    onClick={() => toggleEdge('left', targetItem?.fadeInSec)}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-800 cursor-pointer text-sky-200"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    <span>{hasIn ? '페이드 인 해제' : '페이드 인 적용 (1초)'}</span>
                  </button>
                  <button
                    onClick={() => toggleEdge('right', targetItem?.fadeOutSec)}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-800 cursor-pointer text-sky-200"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    <span>{hasOut ? '페이드 아웃 해제' : '페이드 아웃 적용 (1초)'}</span>
                  </button>
                </>
              );
            })()}
          {contextMenu.kind === 'ai-disclosure' ? (
            <button
              onClick={() => {
                deleteAiDisclosureSpan(contextMenu.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-amber-300 hover:bg-amber-500/20 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>
                  {contextMenu.id === 'primary' && !(aiDisclosure.extraSpans?.length)
                    ? 'AI 표시 문구 끄기'
                    : '이 AI 표시 문구 삭제'}
                </span>
              </span>
            </button>
          ) : (
            <button
              onClick={() => {
                if (deletableSelectedCount > 1) {
                  deleteSelectedTimelineItems();
                } else if (contextMenu.kind === 'video') {
                  deleteSelectedClip();
                } else if (contextMenu.kind === 'pip') {
                  deletePipClip(contextMenu.id);
                } else if (contextMenu.kind === 'audio') {
                  deleteAudioClip(contextMenu.id);
                } else if (contextMenu.kind === 'subtitle') {
                  deleteSubtitle(contextMenu.id);
                } else if (contextMenu.kind === 'text') {
                  deleteTextOverlay(contextMenu.id);
                } else if (contextMenu.kind === 'gap' && contextMenu.gapTrack) {
                  deleteTimelineGap(contextMenu.gapTrack, contextMenu.id);
                }
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-red-300 hover:bg-red-500/20 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {contextMenu.kind === 'gap'
                    ? '빈 공간 삭제'
                    : deletableSelectedCount > 1
                      ? `선택한 ${deletableSelectedCount}개 삭제`
                      : '삭제'}
                </span>
              </span>
              <span className="text-xs text-zinc-500">Del</span>
            </button>
          )}
        </div>
      )}

      <BgmGeneratorModal open={bgmModalOpen} onClose={() => setBgmModalOpen(false)} />
      <SfxGeneratorModal open={sfxModalOpen} onClose={() => setSfxModalOpen(false)} />
      <SttMutedClipsModal
        open={sttMutedPromptCount !== null}
        mutedCount={sttMutedPromptCount ?? 0}
        onUnmuteAndRun={() => {
          setSttMutedPromptCount(null);
          void runSttForSource('clips', { unmuteVideoClips: true });
        }}
        onRunAsIs={() => {
          setSttMutedPromptCount(null);
          void runSttForSource('clips');
        }}
        onCancel={() => setSttMutedPromptCount(null)}
      />
      <TimelineItemDurationModal
        open={Boolean(durationModalTarget)}
        timeline={timeline}
        target={durationModalTarget}
        onClose={() => setDurationModalTarget(null)}
        onApply={(resizeTarget: RippleResizeTarget) => {
          let appliedDelta = 0;
          updateProject((p) => {
            const res = rippleResizeTimelineItem(p.timeline, resizeTarget);
            appliedDelta = res.deltaSec;
            return { ...p, timeline: res.timeline };
          }, true);
          if (Math.abs(appliedDelta) > 0.001) {
            setToast(
              appliedDelta > 0
                ? `길이를 +${appliedDelta.toFixed(2)}초 늘리고 오른쪽 트랙을 이동했습니다.`
                : `길이를 ${Math.abs(appliedDelta).toFixed(2)}초 줄이고 오른쪽 트랙을 당겼습니다.`,
            );
          } else {
            setToast('소스 구간을 적용했습니다.');
          }
        }}
      />

      {sttSourcePickerPos && (
        <div
          ref={sttSourcePickerRef}
          style={{ left: `${sttSourcePickerPos.x}px`, top: `${sttSourcePickerPos.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-[290px] rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1.5 text-xs font-semibold text-amber-300 border-b border-zinc-800">
            STT 자막 추출 소스 선택
          </div>
          {(() => {
            const videoAudioCount =
              timeline.videoClips.filter((c) => c.hasAudio).length +
              timeline.audioClips.filter((a) => a.track === 'video').length;
            const ttsCount = timeline.audioClips.filter((a) => a.track === 'tts').length;
            const planCount = project.plan.scenes.filter(
              (sc) => sc.narration.trim().length > 0,
            ).length;

            const items: Array<{
              key: string;
              label: string;
              desc: string;
              count: number;
              onClick: () => void;
            }> = [
              {
                key: 'clips',
                label: 'V1 영상 오디오',
                desc: '영상 속 음성을 인식해 자막 생성',
                count: videoAudioCount,
                onClick: () => void handleGenerateSttFromSource('clips'),
              },
              {
                key: 'tts',
                label: 'A2 TTS 오디오',
                desc: '타임라인 A2 TTS 음성을 인식해 자막 생성',
                count: ttsCount,
                onClick: () => void handleGenerateSttFromSource('tts'),
              },
              {
                key: 'plan',
                label: '기획 대본 (API 불필요)',
                desc: '대본 내레이션 텍스트로 바로 자막 생성',
                count: planCount,
                onClick: () => void handleGenerateSttFromSource('plan'),
              },
            ];

            return (
              <div className="py-1">
                {items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    disabled={item.count === 0}
                    onClick={item.onClick}
                    className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-amber-500/20 disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed transition"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-100 truncate">{item.label}</div>
                      <div className="text-[11px] text-zinc-400 truncate">{item.desc}</div>
                    </div>
                    <span className="text-[11px] font-mono text-amber-300 shrink-0">
                      {item.count}개
                    </span>
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {ttsSourcePickerPos && (
        <div
          ref={ttsSourcePickerRef}
          style={{ left: `${ttsSourcePickerPos.x}px`, top: `${ttsSourcePickerPos.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-[290px] rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1.5 text-xs font-semibold text-violet-300 border-b border-zinc-800">
            TTS 추출 소스 트랙 선택
          </div>
          {(() => {
            const subCount = timeline.subtitles.filter((s) => s.text.trim().length > 0).length;
            const textCount = timeline.textOverlays.filter((t) => t.text.trim().length > 0).length;
            const videoAudioCount =
              timeline.videoClips.filter((c) => c.hasAudio).length +
              timeline.audioClips.filter((a) => a.track === 'video').length;
            const planNarrationCount = project.plan.scenes.filter(
              (sc) =>
                sc.narration.trim().length > 0 &&
                resolveSceneNarrationStyle(sc, project.plan) !== 'dialogue',
            ).length;
            const planAllCount = project.plan.scenes.filter(
              (sc) => sc.narration.trim().length > 0,
            ).length;

            const items: Array<{
              key: string;
              label: string;
              desc: string;
              count: number;
              onClick: () => void;
            }> = [
              {
                key: 'video-audio',
                label: 'V1 영상 오디오 (STT → TTS)',
                desc: '영상 속 음성을 텍스트로 추출해 TTS 생성',
                count: videoAudioCount,
                onClick: () => void handleGenerateTtsFromTrack('video-audio'),
              },
              {
                key: 'subtitles',
                label: 'T1 자막 트랙',
                desc: '자막 구간 시작 시간에 맞춰 TTS 배치',
                count: subCount,
                onClick: () => void handleGenerateTtsFromTrack('subtitles'),
              },
              {
                key: 'text',
                label: 'T2 자유 텍스트 트랙',
                desc: '텍스트 시작 시간에 맞춰 TTS 배치',
                count: textCount,
                onClick: () => void handleGenerateTtsFromTrack('text'),
              },
              {
                key: 'plan',
                label: '기획 대본 (설명용 내레이션)',
                desc: '인물 대사 제외 · 장면 내레이션 생성',
                count: planNarrationCount,
                onClick: () => {
                  setTtsSourcePickerPos(null);
                  void handleGenerateMissingTts();
                },
              },
              {
                key: 'plan-all',
                label: '기획 대본 전체 (인물 대사 포함)',
                desc: '모든 장면의 대본 텍스트로 TTS 생성',
                count: planAllCount,
                onClick: () => void handleGenerateTtsFromTrack('plan-all'),
              },
            ];

            return (
              <div className="py-1">
                {items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    disabled={item.count === 0}
                    onClick={item.onClick}
                    className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-violet-500/20 disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed transition"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-100 truncate">{item.label}</div>
                      <div className="text-[11px] text-zinc-400 truncate">{item.desc}</div>
                    </div>
                    <span className="text-[11px] font-mono text-violet-300 shrink-0">
                      {item.count}개
                    </span>
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {sceneClipPickerPos && (
        <div
          ref={sceneClipPickerRef}
          style={{ left: `${sceneClipPickerPos.x}px`, top: `${sceneClipPickerPos.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-[280px] rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1.5 text-xs font-semibold text-sky-300 border-b border-zinc-800">
            2단계 생성 영상 추가
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            {project.plan.scenes.filter((s) => Boolean(s.clipPath)).length === 0 ? (
              <div className="px-3 py-3 text-zinc-400 text-center">
                2단계에서 생성된 영상이 없습니다.
              </div>
            ) : (
              project.plan.scenes
                .filter((s) => Boolean(s.clipPath))
                .map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => handleAddGeneratedSceneClip(sc.id)}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-sky-500/20 cursor-pointer transition"
                  >
                    <div className="w-10 h-6 shrink-0 rounded overflow-hidden border border-zinc-700 bg-black/60">
                      <ClipThumbnail
                        filePath={sc.clipPath!}
                        trimStartSec={0}
                        fallbackImagePath={sc.imagePath}
                        alt={sc.title}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-zinc-100 truncate">
                        씬 {sc.index}: {sc.title}
                      </div>
                      <div className="text-[11px] text-zinc-400">{sc.durationSec}s</div>
                    </div>
                    <Plus className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  </button>
                ))
            )}
          </div>
          <div className="border-t border-zinc-800 pt-1 mt-0.5 px-1.5">
            <button
              type="button"
              onClick={() => {
                setSceneClipPickerPos(null);
                void handleImportClip();
              }}
              className="w-full px-2 py-1.5 rounded-lg text-left flex items-center gap-1.5 text-zinc-300 hover:bg-zinc-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-zinc-400" />
              <span>내 컴퓨터에서 영상 파일 가져오기...</span>
            </button>
          </div>
        </div>
      )}

      {toolbarTooltip &&
        createPortal(
          <div
            style={{ left: `${toolbarTooltip.x}px`, top: `${toolbarTooltip.y - 8}px` }}
            className="fixed z-[9999] pointer-events-none -translate-x-1/2 -translate-y-full bg-zinc-900/95 border border-zinc-700/90 rounded-lg px-2.5 py-1.5 shadow-xl max-w-[240px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-zinc-100 whitespace-nowrap">
                {toolbarTooltip.title}
              </span>
              {toolbarTooltip.shortcut && (
                <span className="text-[10px] font-mono px-1 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-300 whitespace-nowrap">
                  {toolbarTooltip.shortcut}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-300 leading-snug mt-0.5">{toolbarTooltip.desc}</p>
          </div>,
          document.body,
        )}
    </div>
  );
};
