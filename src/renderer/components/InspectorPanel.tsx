import React, { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Sliders,
  Captions,
  Type,
  Music,
  Plus,
  Trash2,
  Wand2,
  Volume2,
  Sparkles,
  RefreshCw,
  Download,
  Play,
  ShieldAlert,
  RotateCcw,
  ChevronDown,
} from 'lucide-react';
import {
  DEFAULT_THUMBNAIL_FONT_FAMILY,
  GEMINI_TTS_VOICES,
  SUBTITLE_PRESETS,
  TRANSITION_PRESETS,
  resolveThumbnailFontPreset,
} from '../../shared/presets';
import {
  buildBridgeTransitionPrompt,
  buildSubtitlesFromPlan,
  computeTotalTimelineDuration,
  DEFAULT_AI_DISCLOSURE,
  formatRgbaColor,
  mergeSubtitleWithPrevious,
  parseRgbaColor,
  resolveAiDisclosure,
  resolveTextOverlayStyle,
  splitSubtitleSegmentAtCursor,
} from '../../shared/timelineUtils';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { FontSelector } from './FontSelector';
import type {
  AiDisclosureAnimation,
  SubtitlePresetId,
  TextAnimation,
  TextBorderStyle,
  ThumbnailStrokeStyle,
  TransitionType,
  VideoClip,
} from '../../shared/types';

type InspectorTab = 'clip' | 'subtitle' | 'text' | 'audio' | 'ai-disclosure';

export const InspectorPanel: React.FC = () => {
  const {
    project,
    settings,
    currentTimeSec,
    selectedClipId,
    selectedAudioId,
    selectedSubtitleId,
    selectedTextId,
    selectedAiDisclosure,
    selectionNonce,
    bridgeFocusRequest,
    subtitleFocusRequest,
    fadeFocusRequest,
    flowLivePreview,
    updateClip,
    setTransition,
    insertBridgeClipBetween,
    setSubtitles,
    updateSubtitle,
    deleteSubtitle,
    selectSubtitle,
    applyPresetToAllSubtitles,
    applyFontToAllSubtitles,
    applyStyleToAllSubtitles,
    addTextOverlay,
    updateTextOverlay,
    deleteTextOverlay,
    updateAiDisclosure,
    setCurrentTime,
    playRange,
    addAudioClip,
    updateAudioClip,
    deleteAudioClip,
    updateAudioMix,
    setSettingsOpen,
    setToast,
  } = useAppStore();

  const [tab, setTab] = useState<InspectorTab>('clip');
  const [sttSource, setSttSource] = useState<'clips' | 'tts'>('clips');
  const [sttLoading, setSttLoading] = useState(false);
  const [ttsText, setTtsText] = useState('');
  const [ttsVoice, setTtsVoice] = useState(settings?.ttsVoice || 'Kore');
  const [ttsLoading, setTtsLoading] = useState(false);
  const subtitleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Stage 3 AI Bridge Clip (Start + End Frame via Google Flow)
  const bridgeSectionRef = useRef<HTMLDivElement | null>(null);
  const lastBridgeNonceRef = useRef<number>(0);
  const fadeSectionRef = useRef<HTMLDivElement | null>(null);
  const lastFadeNonceRef = useRef<number>(0);
  const selectedAudioSectionRef = useRef<HTMLDivElement | null>(null);
  const [bridgeStartFramePath, setBridgeStartFramePath] = useState<string | null>(null);
  const [bridgeEndFramePath, setBridgeEndFramePath] = useState<string | null>(null);
  const [bridgeExtracting, setBridgeExtracting] = useState(false);
  const [bridgeExtractError, setBridgeExtractError] = useState<string | null>(null);
  const [bridgePrompt, setBridgePrompt] = useState('');
  const [bridgeKoreanSummary, setBridgeKoreanSummary] = useState('');
  const [bridgeGenerating, setBridgeGenerating] = useState(false);
  const [bridgePausedForUser, setBridgePausedForUser] = useState(false);
  const [bridgeStatusMsg, setBridgeStatusMsg] = useState<string | null>(null);
  const [bridgeExpanded, setBridgeExpanded] = useState(false);
  const [stillTrimLoading, setStillTrimLoading] = useState(false);

  const projectId = project?.id;
  const selectedClip = project?.timeline.videoClips.find((c) => c.id === selectedClipId) || null;
  const clipIndex =
    project && selectedClip
      ? project.timeline.videoClips.findIndex((c) => c.id === selectedClip.id)
      : -1;
  const hasNextClip = Boolean(
    project && clipIndex >= 0 && clipIndex < project.timeline.videoClips.length - 1,
  );
  const nextClip =
    project && hasNextClip ? project.timeline.videoClips[clipIndex + 1] : null;
  const currentTransition =
    project && selectedClip ? project.timeline.transitions[selectedClip.id] : undefined;

  const extractFramesForPair = useCallback(
    async (leftClip: VideoClip, rightClip: VideoClip) => {
      if (!projectId) return null;
      setBridgeExtracting(true);
      setBridgeExtractError(null);
      try {
        const [leftStill, rightStill] = await Promise.all([
          window.flowcut.detectStillSegments({ videoPath: leftClip.filePath }).catch(() => null),
          window.flowcut.detectStillSegments({ videoPath: rightClip.filePath }).catch(() => null),
        ]);
        const activeLeftEnd = leftStill
          ? Math.min(leftClip.trimEndSec, leftStill.trailingStillStartSec)
          : leftClip.trimEndSec;
        const leftTimeSec = Math.max(leftClip.trimStartSec, activeLeftEnd - 0.04);

        const activeRightStart = rightStill
          ? Math.max(rightClip.trimStartSec, rightStill.leadingStillEndSec)
          : rightClip.trimStartSec;
        const rightTimeSec = Math.min(
          Math.max(rightClip.trimStartSec, rightClip.trimEndSec - 0.05),
          activeRightStart + 0.02,
        );

        const res = await window.flowcut.extractBridgeFrames({
          projectId,
          leftClipPath: leftClip.filePath,
          leftTimeSec,
          rightClipPath: rightClip.filePath,
          rightTimeSec,
        });
        setBridgeStartFramePath(res.startFramePath);
        setBridgeEndFramePath(res.endFramePath);
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setBridgeExtractError(`프레임 추출 실패: ${msg}`);
        return null;
      } finally {
        setBridgeExtracting(false);
      }
    },
    [projectId],
  );

  const bridgePairKey =
    projectId && selectedClip && nextClip
      ? `${projectId}|${selectedClip.id}@${selectedClip.trimEndSec}|${nextClip.id}@${nextClip.trimStartSec}`
      : '';

  // Refresh scenario-aware bridge prompt & reset frames only when the adjacent clip pair or boundary trims change
  useEffect(() => {
    setBridgeExpanded(false);
    setBridgeStartFramePath(null);
    setBridgeEndFramePath(null);
    setBridgeExtractError(null);
    setBridgePausedForUser(false);
    setBridgeStatusMsg(null);
    if (!bridgePairKey) {
      setBridgePrompt('');
      setBridgeKoreanSummary('');
      return;
    }
    const curProject = useAppStore.getState().project;
    if (!curProject) return;
    const clips = curProject.timeline.videoClips;
    const curSelectedId = useAppStore.getState().selectedClipId;
    const leftIdx = clips.findIndex((c) => c.id === curSelectedId);
    if (leftIdx < 0 || leftIdx >= clips.length - 1) {
      setBridgePrompt('');
      setBridgeKoreanSummary('');
      return;
    }
    const built = buildBridgeTransitionPrompt({
      plan: curProject.plan,
      leftClip: clips[leftIdx],
      rightClip: clips[leftIdx + 1],
      allClips: clips,
    });
    setBridgePrompt(built.prompt);
    setBridgeKoreanSummary(built.koreanSummary);
  }, [bridgePairKey]);

  // Auto-open Clip tab and scroll to connection/transition section when connection badge is clicked
  useEffect(() => {
    if (!bridgeFocusRequest || bridgeFocusRequest.nonce === lastBridgeNonceRef.current) return;
    const curProject = useAppStore.getState().project;
    if (!curProject) return;
    const clips = curProject.timeline.videoClips;
    const leftIdx = clips.findIndex((c) => c.id === bridgeFocusRequest.leftClipId);
    if (leftIdx < 0 || leftIdx >= clips.length - 1) return;

    lastBridgeNonceRef.current = bridgeFocusRequest.nonce;

    setTab('clip');
    setBridgeExpanded(false);
    requestAnimationFrame(() => {
      bridgeSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, [bridgeFocusRequest]);

  useEffect(() => {
    if (!fadeFocusRequest || fadeFocusRequest.nonce === lastFadeNonceRef.current) return;
    lastFadeNonceRef.current = fadeFocusRequest.nonce;
    setTab(
      fadeFocusRequest.kind === 'video'
        ? 'clip'
        : fadeFocusRequest.kind === 'subtitle'
          ? 'subtitle'
          : 'text',
    );
    requestAnimationFrame(() => {
      fadeSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, [fadeFocusRequest]);

  useEffect(() => {
    if (selectedAudioId) {
      setTab('audio');
      requestAnimationFrame(() => {
        selectedAudioSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } else if (selectedTextId) {
      setTab('text');
    } else if (selectedSubtitleId) {
      setTab('subtitle');
    } else if (selectedAiDisclosure) {
      setTab('ai-disclosure');
    } else if (selectedClipId) {
      setTab('clip');
    }
  }, [
    selectionNonce,
    selectedClipId,
    selectedAudioId,
    selectedSubtitleId,
    selectedTextId,
    selectedAiDisclosure,
  ]);

  useEffect(() => {
    if (!subtitleFocusRequest) return;
    setTab('subtitle');
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = subtitleInputRefs.current[subtitleFocusRequest.id];
        if (el) {
          el.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          if (document.activeElement !== el) {
            el.focus();
            const len = el.value.length;
            el.setSelectionRange(len, len);
          }
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [subtitleFocusRequest]);

  if (!project) return null;

  const selectedAudio = project.timeline.audioClips.find((a) => a.id === selectedAudioId) || null;
  const selectedSub = project.timeline.subtitles.find((s) => s.id === selectedSubtitleId) || null;
  const selectedText = project.timeline.textOverlays.find((t) => t.id === selectedTextId) || null;
  const selectedTextStyle = selectedText ? resolveTextOverlayStyle(selectedText) : null;
  const selectedTextBgParsed = selectedTextStyle
    ? parseRgbaColor(selectedTextStyle.bgColor, '#000000', 0.65)
    : { hex: '#000000', alpha: 0.65 };
  const aiDisclosure = resolveAiDisclosure(project.timeline);
  const aiBgParsed = parseRgbaColor(aiDisclosure.bgColor, '#000000', 0.55);
  const totalTimelineDur = computeTotalTimelineDuration(project.timeline);

  const handleRebuildBridgePrompt = () => {
    if (!selectedClip || !nextClip) return;
    const built = buildBridgeTransitionPrompt({
      plan: project.plan,
      leftClip: selectedClip,
      rightClip: nextClip,
      allClips: project.timeline.videoClips,
    });
    setBridgePrompt(built.prompt);
    setBridgeKoreanSummary(built.koreanSummary);
    setToast('시나리오를 참고하여 연결 장면 프롬프트를 다시 작성했습니다.');
  };

  const computeStillTrim = async (filePath: string, fallbackDur: number) => {
    try {
      const info = await window.flowcut.detectStillSegments({ videoPath: filePath });
      const dur = info.durationSec > 0 ? info.durationSec : fallbackDur;
      const frame = 1 / 24;
      let trimStartSec = info.leadingStillEndSec > 0.15 ? Math.max(0, info.leadingStillEndSec - frame) : 0;
      let trimEndSec =
        info.trailingStillStartSec < dur - 0.15 ? Math.min(dur, info.trailingStillStartSec + frame) : dur;
      if (trimEndSec - trimStartSec < 1.0) {
        trimStartSec = 0;
        trimEndSec = dur;
      }
      return {
        durationSec: dur,
        trimStartSec: Number(trimStartSec.toFixed(3)),
        trimEndSec: Number(trimEndSec.toFixed(3)),
        removedSec: Number((dur - (trimEndSec - trimStartSec)).toFixed(2)),
      };
    } catch {
      return { durationSec: fallbackDur, trimStartSec: 0, trimEndSec: fallbackDur, removedSec: 0 };
    }
  };

  const handleTrimStillFrames = async () => {
    if (!selectedClip) return;
    setStillTrimLoading(true);
    try {
      const trim = await computeStillTrim(selectedClip.filePath, selectedClip.sourceDurationSec);
      if (trim.removedSec <= 0) {
        setToast('이 클립에는 앞뒤로 멈춘 화면 구간이 없습니다.');
        return;
      }
      updateClip(selectedClip.id, {
        sourceDurationSec: trim.durationSec,
        trimStartSec: trim.trimStartSec,
        trimEndSec: trim.trimEndSec,
      });
      setToast(`앞뒤 멈춘 화면 ${trim.removedSec}초를 잘랐습니다. (되돌리기: Ctrl/Cmd+Z)`);
    } finally {
      setStillTrimLoading(false);
    }
  };

  const makeBridgeClipName = (leftClip: VideoClip, rightClip: VideoClip) => {
    const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 12);
    return `연결: ${clean(leftClip.name)} → ${clean(rightClip.name)}`;
  };

  const handleGenerateBridge = async (resumeFromUser = false) => {
    if (!selectedClip || !nextClip) return;
    setBridgeGenerating(true);
    setBridgePausedForUser(false);
    setBridgeStatusMsg('시작/종료 프레임을 준비하는 중...');
    try {
      let startPath = bridgeStartFramePath;
      let endPath = bridgeEndFramePath;
      if (!startPath || !endPath) {
        const extracted = await extractFramesForPair(selectedClip, nextClip);
        if (!extracted) {
          setBridgeStatusMsg('시작 또는 종료 프레임을 추출하지 못했습니다.');
          return;
        }
        startPath = extracted.startFramePath;
        endPath = extracted.endFramePath;
      }

      const finalPrompt =
        bridgePrompt.trim() ||
        buildBridgeTransitionPrompt({
          plan: project.plan,
          leftClip: selectedClip,
          rightClip: nextClip,
          allClips: project.timeline.videoClips,
        }).prompt;

      setBridgeStatusMsg('Google Flow에 시작·종료 프레임 등록 후 연결 영상 생성 중...');
      const res = await window.flowcut.generateBridgeClip({
        project,
        leftClipId: selectedClip.id,
        rightClipId: nextClip.id,
        startFramePath: startPath,
        endFramePath: endPath,
        prompt: finalPrompt,
        resumeFromUser,
      });

      if (res.status === 'needs_user_action') {
        setBridgePausedForUser(true);
        setBridgeStatusMsg(res.message);
        setToast(res.message);
        return;
      }

      if (res.status === 'ok' && res.filePath) {
        const dur = res.durationSec && res.durationSec > 0 ? res.durationSec : 5;
        setBridgeStatusMsg('연결 영상 앞뒤의 멈춘 화면을 확인하는 중...');
        const trim = await computeStillTrim(res.filePath, dur);
        const newClip: VideoClip = {
          id: uuidv4(),
          name: makeBridgeClipName(selectedClip, nextClip),
          filePath: res.filePath,
          sourceDurationSec: trim.durationSec,
          trimStartSec: trim.trimStartSec,
          trimEndSec: trim.trimEndSec,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: res.hasAudio ?? true,
        };
        insertBridgeClipBetween(selectedClip.id, newClip);
        setBridgeStatusMsg(null);
        setToast(
          trim.removedSec > 0
            ? `연결 영상을 삽입했습니다! 앞뒤 멈춘 화면 ${trim.removedSec}초를 자동으로 잘랐습니다.`
            : 'Google Flow 연결 영상이 두 클립 사이에 삽입되었습니다!',
        );
      } else {
        setBridgeStatusMsg(res.message);
        setToast(`연결 영상 생성 실패: ${res.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBridgeStatusMsg(msg);
      setToast(`연결 영상 생성 오류: ${msg}`);
    } finally {
      setBridgeGenerating(false);
    }
  };

  const handleGrabBridgeFromBrowser = async () => {
    if (!selectedClip || !nextClip) return;
    setBridgeGenerating(true);
    setBridgeStatusMsg('Google Flow 브라우저에서 생성된 연결 영상을 가져오는 중...');
    try {
      const res = await window.flowcut.grabLatestWebAiMedia({
        project,
        provider: 'google-flow',
        mode: 'video',
        subdir: 'assets/clips',
        targetName: `bridge_${Date.now()}.mp4`,
      });
      if (res.status === 'ok' && res.filePath) {
        const dur = res.durationSec && res.durationSec > 0 ? res.durationSec : 5;
        const trim = await computeStillTrim(res.filePath, dur);
        const newClip: VideoClip = {
          id: uuidv4(),
          name: makeBridgeClipName(selectedClip, nextClip),
          filePath: res.filePath,
          sourceDurationSec: trim.durationSec,
          trimStartSec: trim.trimStartSec,
          trimEndSec: trim.trimEndSec,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        };
        insertBridgeClipBetween(selectedClip.id, newClip);
        setBridgeStatusMsg(null);
        setBridgePausedForUser(false);
        setToast('Flow 브라우저에서 연결 영상을 가져와 두 클립 사이에 삽입했습니다!');
      } else {
        setBridgeStatusMsg(res.message);
        setToast(res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBridgeStatusMsg(msg);
      setToast(`가져오기 실패: ${msg}`);
    } finally {
      setBridgeGenerating(false);
    }
  };

  const handleBuildSubtitlesFromScript = () => {
    const segs = buildSubtitlesFromPlan(
      project.plan,
      project.timeline.videoClips,
      project.timeline.transitions,
      project.format,
      project.timeline.defaultSubtitlePreset,
      uuidv4,
    );
    if (segs.length === 0) {
      setToast('기획안 장면에 한국어 대사(내레이션)가 없습니다.');
      return;
    }
    setSubtitles(segs);
    setToast(`API 키 없이 대본으로 자막 ${segs.length}개를 바로 만들었습니다!`);
  };

  const handleRunStt = async () => {
    if (!settings?.hasGeminiApiKey && settings?.sttProvider === 'gemini') {
      setToast('Gemini STT를 위해 설정에서 API 키를 입력해주세요.');
      setSettingsOpen(true);
      return;
    }
    setSttLoading(true);
    try {
      const res = await window.flowcut.generateSubtitlesStt({
        project,
        source: sttSource,
      });
      if (res.segments.length === 0) {
        setToast('음성이 인식되지 않았습니다. 수동 자막을 추가하거나 오디오 소스를 확인하세요.');
      } else {
        setSubtitles(res.segments);
        setToast(`음성 인식으로 자막 ${res.segments.length}개가 자동 생성되었습니다!`);
      }
    } catch (err) {
      setToast(`자동 자막 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSttLoading(false);
    }
  };

  const handleGenerateCustomTts = async () => {
    if (!ttsText.trim()) return;
    if (!settings?.hasGeminiApiKey) {
      setToast('TTS 생성을 위해 Gemini API 키를 설정해주세요.');
      setSettingsOpen(true, 'gemini');
      return;
    }
    setTtsLoading(true);
    try {
      const res = await window.flowcut.generateTts({
        projectId: project.id,
        text: ttsText.trim(),
        voice: ttsVoice,
      });
      addAudioClip({
        id: uuidv4(),
        track: 'tts',
        name: `TTS: ${ttsText.trim().slice(0, 14)}`,
        filePath: res.audioPath,
        sourceDurationSec: res.durationSec,
        startSec: Number(currentTimeSec.toFixed(2)),
        trimStartSec: 0,
        trimEndSec: res.durationSec,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      });
      setTtsText('');
      setToast('TTS 내레이션이 A2 트랙에 추가되었습니다.');
    } catch (err) {
      setToast(`TTS 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTtsLoading(false);
    }
  };

  const handleAddTextPreset = (kind: 'plain' | 'top-title' | 'badge' | 'cta') => {
    const start = Number(currentTimeSec.toFixed(2));
    const end = Number((start + 4).toFixed(2));
    if (kind === 'plain') {
      addTextOverlay({
        id: uuidv4(),
        text: '텍스트 입력',
        startSec: start,
        endSec: end,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: DEFAULT_THUMBNAIL_FONT_FAMILY,
        color: '#FFFFFF',
        bgColor: 'rgba(0,0,0,0)',
        bgEnabled: false,
        bgPaddingX: 0,
        bgPaddingY: 0,
        bgRadius: 0,
        strokeEnabled: false,
        strokeColor: '#000000',
        strokeWidth: 0,
        borderEnabled: false,
        borderColor: '#FFFFFF',
        borderWidth: 0,
        borderStyle: 'solid',
        rotation: 0,
        animation: 'none',
        bold: false,
        align: 'center',
      });
    } else if (kind === 'top-title') {
      addTextOverlay({
        id: uuidv4(),
        text: project.plan.selectedTitle || '시선 집중 타이틀',
        startSec: start,
        endSec: end,
        xPercent: 50,
        yPercent: project.format === 'shorts' ? 16 : 14,
        maxWidthPercent: 86,
        fontSize: 64,
        fontFamily: DEFAULT_THUMBNAIL_FONT_FAMILY,
        color: '#FFE600',
        bgColor: 'rgba(0,0,0,0.65)',
        bgEnabled: true,
        bgPaddingX: 24,
        bgPaddingY: 14,
        bgRadius: 14,
        strokeEnabled: true,
        strokeColor: '#000000',
        strokeWidth: 8,
        borderEnabled: false,
        borderColor: '#FFFFFF',
        borderWidth: 3,
        borderStyle: 'solid',
        rotation: 0,
        animation: 'pop',
        bold: true,
        align: 'center',
      });
    } else if (kind === 'badge') {
      addTextOverlay({
        id: uuidv4(),
        text: '핵심 포인트!',
        startSec: start,
        endSec: end,
        xPercent: 50,
        yPercent: 26,
        maxWidthPercent: 70,
        fontSize: 48,
        fontFamily: DEFAULT_THUMBNAIL_FONT_FAMILY,
        color: '#FFFFFF',
        bgColor: '#E11D48',
        bgEnabled: true,
        bgPaddingX: 28,
        bgPaddingY: 14,
        bgRadius: 24,
        strokeEnabled: false,
        strokeColor: '#000000',
        strokeWidth: 4,
        borderEnabled: false,
        borderColor: '#FFFFFF',
        borderWidth: 3,
        borderStyle: 'solid',
        rotation: -2,
        animation: 'slide-up',
        bold: true,
        align: 'center',
      });
    } else {
      addTextOverlay({
        id: uuidv4(),
        text: '구독과 좋아요 부탁드려요!',
        startSec: start,
        endSec: end,
        xPercent: 50,
        yPercent: 80,
        maxWidthPercent: 80,
        fontSize: 44,
        fontFamily: DEFAULT_THUMBNAIL_FONT_FAMILY,
        color: '#FFFFFF',
        bgColor: 'rgba(79,70,229,0.9)',
        bgEnabled: true,
        bgPaddingX: 26,
        bgPaddingY: 14,
        bgRadius: 18,
        strokeEnabled: true,
        strokeColor: '#000000',
        strokeWidth: 4,
        borderEnabled: false,
        borderColor: '#FFFFFF',
        borderWidth: 3,
        borderStyle: 'solid',
        rotation: 0,
        animation: 'fade',
        bold: true,
        align: 'center',
      });
    }
    setTab('text');
  };

  return (
    <div className="flex flex-col h-full bg-zinc-900/90 border border-zinc-800 rounded-2xl overflow-hidden">
      {/* Tabs */}
      <div className="grid grid-cols-5 border-b border-zinc-800 bg-zinc-950/60">
        {[
          { id: 'clip' as const, label: '클립/전환', icon: Sliders },
          { id: 'subtitle' as const, label: '자막/STT', icon: Captions },
          { id: 'text' as const, label: '자유텍스트', icon: Type },
          { id: 'audio' as const, label: 'BGM/TTS', icon: Music },
          { id: 'ai-disclosure' as const, label: 'AI 표시제', icon: ShieldAlert },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`py-2.5 flex flex-col items-center gap-1 text-xs font-medium border-b-2 transition cursor-pointer ${
                active
                  ? 'border-indigo-500 text-white bg-zinc-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* TAB 1: CLIP & TRANSITION */}
        {tab === 'clip' && (
          <>
            {!selectedClip ? (
              <div className="text-sm text-zinc-500 py-8 text-center">
                타임라인 V1에서 영상 클립을 클릭하면 트리밍, 배속, 볼륨, 전환 효과를 편집할 수 있습니다.
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="text-sm font-bold text-white mb-1">{selectedClip.name}</div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-zinc-500">
                      원본 길이: {selectedClip.sourceDurationSec.toFixed(2)}초
                    </div>
                    <button
                      onClick={() => void handleTrimStillFrames()}
                      disabled={stillTrimLoading}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs text-amber-300 cursor-pointer"
                      title="클립 앞뒤의 멈춘(정지) 화면 구간을 찾아 자동으로 잘라냅니다"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {stillTrimLoading ? '분석 중...' : '멈춘 화면 자르기'}
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs text-zinc-400">
                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">시작 자르기</span>
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        max={selectedClip.trimEndSec - 0.2}
                        value={selectedClip.trimStartSec}
                        onChange={(e) =>
                          updateClip(selectedClip.id, { trimStartSec: Number(e.target.value) || 0 })
                        }
                        className="flex-1 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-700 text-xs text-white"
                      />
                      <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">끝 자르기</span>
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="number"
                        step={0.1}
                        min={selectedClip.trimStartSec + 0.2}
                        max={selectedClip.sourceDurationSec}
                        value={selectedClip.trimEndSec}
                        onChange={(e) =>
                          updateClip(selectedClip.id, {
                            trimEndSec: Math.min(
                              selectedClip.sourceDurationSec,
                              Number(e.target.value) || selectedClip.sourceDurationSec,
                            ),
                          })
                        }
                        className="flex-1 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-700 text-xs text-white"
                      />
                      <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">재생 속도</span>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={selectedClip.speed}
                      onChange={(e) => updateClip(selectedClip.id, { speed: Number(e.target.value) })}
                      className="flex-1 thumb-slim-range"
                    />
                    <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                      {selectedClip.speed}x
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">클립 볼륨</span>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      disabled={selectedClip.muted}
                      value={selectedClip.volume}
                      onChange={(e) =>
                        updateClip(selectedClip.id, { volume: Number(e.target.value) })
                      }
                      className="flex-1 thumb-slim-range disabled:opacity-40"
                    />
                    <label className="w-16 shrink-0 flex items-center justify-end gap-1.5 text-zinc-300 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={selectedClip.muted}
                        onChange={(e) => updateClip(selectedClip.id, { muted: e.target.checked })}
                        className="accent-indigo-500 cursor-pointer"
                      />
                      음소거
                    </label>
                  </div>
                </div>

                {/* Clip Fade In / Fade Out */}
                <div
                  ref={fadeFocusRequest?.kind === 'video' ? fadeSectionRef : undefined}
                  className="pt-3 border-t border-zinc-800 space-y-2.5 text-xs text-zinc-400"
                >
                  <div className="text-sm font-semibold text-sky-300">
                    페이드 인 / 페이드 아웃
                  </div>
                  {(['left', 'right'] as const).map((edge) => {
                    const isLeft = edge === 'left';
                    const val = isLeft ? selectedClip.fadeInSec ?? 0 : selectedClip.fadeOutSec ?? 0;
                    const enabled = val > 0;
                    const highlighted =
                      fadeFocusRequest?.kind === 'video' &&
                      fadeFocusRequest.id === selectedClip.id &&
                      fadeFocusRequest.edge === edge;
                    return (
                      <div
                        key={edge}
                        className={`flex items-center gap-3 rounded-lg px-1.5 py-1 transition ${
                          highlighted ? 'bg-sky-500/15 ring-1 ring-sky-400/50' : ''
                        }`}
                      >
                        <label className="w-24 shrink-0 flex items-center gap-1.5 text-zinc-200 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => {
                              const next = e.target.checked ? 1 : 0;
                              updateClip(
                                selectedClip.id,
                                isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                              );
                            }}
                            className="accent-sky-500 cursor-pointer"
                          />
                          {isLeft ? '페이드 인' : '페이드 아웃'}
                        </label>
                        <input
                          type="range"
                          min={0.2}
                          max={2.0}
                          step={0.1}
                          disabled={!enabled}
                          value={enabled ? val : 1}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            updateClip(
                              selectedClip.id,
                              isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                            );
                          }}
                          className="flex-1 thumb-slim-range disabled:opacity-40"
                        />
                        <span className="w-12 text-right font-mono text-zinc-400 shrink-0">
                          {enabled ? `${val.toFixed(1)}초` : '끄기'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {hasNextClip && nextClip && (
                  <div
                    ref={bridgeSectionRef}
                    className="pt-3 border-t border-zinc-800 space-y-4"
                  >
                    {/* Standard FFmpeg xfade transition */}
                    <div className="space-y-2.5 text-xs text-zinc-400">
                      <div className="text-sm font-semibold text-indigo-300">
                        다음 클립과의 기본 전환 효과
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-24 shrink-0 whitespace-nowrap">전환 효과</span>
                        <select
                          value={currentTransition?.type || 'none'}
                          onChange={(e) =>
                            setTransition(
                              selectedClip.id,
                              e.target.value as TransitionType,
                              currentTransition?.durationSec || 1,
                            )
                          }
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
                        >
                          {TRANSITION_PRESETS.map((tr) => (
                            <option key={tr.id} value={tr.id}>
                              {tr.label} — {tr.description}
                            </option>
                          ))}
                        </select>
                      </div>
                      {currentTransition && currentTransition.type !== 'none' && (
                        <div className="flex items-center gap-3">
                          <span className="w-24 shrink-0 whitespace-nowrap">전환 길이</span>
                          <input
                            type="range"
                            min={0.2}
                            max={1.5}
                            step={0.1}
                            value={currentTransition.durationSec}
                            onChange={(e) =>
                              setTransition(
                                selectedClip.id,
                                currentTransition.type,
                                Number(e.target.value),
                              )
                            }
                            className="flex-1 thumb-slim-range"
                          />
                          <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                            {currentTransition.durationSec}초
                          </span>
                        </div>
                      )}
                    </div>

                    {/* AI Bridge Clip Section (Google Flow Start -> End Frame) */}
                    <div className="rounded-xl border border-indigo-500/35 bg-indigo-950/20 p-3 space-y-3">
                      <button
                        type="button"
                        onClick={() => {
                          const nextExpanded = !bridgeExpanded;
                          setBridgeExpanded(nextExpanded);
                          if (
                            nextExpanded &&
                            !bridgeStartFramePath &&
                            !bridgeEndFramePath &&
                            !bridgeExtracting
                          ) {
                            void extractFramesForPair(selectedClip, nextClip);
                          }
                        }}
                        aria-expanded={bridgeExpanded}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-indigo-200">
                          <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>AI 연결 영상 만들기 (Google Flow)</span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 text-indigo-300 transition-transform ${
                            bridgeExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {bridgeExpanded && (
                        <div className="space-y-3 pt-1 border-t border-indigo-500/20">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-zinc-400">
                              왼쪽 끝 프레임 → 오른쪽 첫 프레임으로 이어지는 장면을 만듭니다.
                            </p>
                            <button
                              type="button"
                              onClick={() => void extractFramesForPair(selectedClip, nextClip)}
                              disabled={bridgeExtracting || bridgeGenerating}
                              className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs text-zinc-200 cursor-pointer"
                              title="왼쪽 마지막 프레임과 오른쪽 첫 프레임 다시 추출"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${bridgeExtracting ? 'animate-spin' : ''}`}
                              />
                              프레임 추출
                            </button>
                          </div>

                          {bridgeExtractError && (
                            <div className="p-2 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">
                              {bridgeExtractError}
                            </div>
                          )}

                          {/* Side-by-side Start & End Frame thumbnails */}
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="text-xs font-medium text-sky-300">
                                시작 프레임 (왼쪽 끝)
                              </div>
                              <div className="aspect-video w-full rounded-lg overflow-hidden border border-zinc-700 bg-black flex items-center justify-center">
                                {bridgeStartFramePath ? (
                                  <img
                                    src={toMediaUrl(bridgeStartFramePath)}
                                    alt="시작 프레임"
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <span className="text-xs text-zinc-500 px-2 text-center">
                                    {bridgeExtracting ? '추출 중...' : '연결 배지 또는 추출 클릭'}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="text-xs font-medium text-emerald-300">
                                종료 프레임 (오른쪽 첫)
                              </div>
                              <div className="aspect-video w-full rounded-lg overflow-hidden border border-zinc-700 bg-black flex items-center justify-center">
                                {bridgeEndFramePath ? (
                                  <img
                                    src={toMediaUrl(bridgeEndFramePath)}
                                    alt="종료 프레임"
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <span className="text-xs text-zinc-500 px-2 text-center">
                                    {bridgeExtracting ? '추출 중...' : '연결 배지 또는 추출 클릭'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Live Ego Browser holographic preview while generating */}
                          {bridgeGenerating && (
                            <div className="ego-holo-box relative aspect-video w-full rounded-lg overflow-hidden border bg-zinc-900">
                              <div className="ego-holo-aura" />
                              {flowLivePreview?.stage === 'bridge' &&
                              flowLivePreview.itemId === `${selectedClip.id}__${nextClip.id}` ? (
                                <img
                                  src={`${toMediaUrl(flowLivePreview.path)}&t=${flowLivePreview.ts}`}
                                  alt="Ego Browser 실시간 화면"
                                  className="relative z-10 w-full h-full object-cover"
                                />
                              ) : (
                                <div className="relative z-10 w-full h-full flex flex-col items-center justify-center text-xs text-indigo-100 gap-1.5 px-3 text-center">
                                  <Sparkles className="w-5 h-5 text-cyan-300 animate-pulse" />
                                  <span>브라우저에서 시작·종료 프레임 연결 중...</span>
                                </div>
                              )}
                              <div className="ego-holo-sheen" />
                            </div>
                          )}

                          {/* Scenario-aware Korean explanation */}
                          {bridgeKoreanSummary && (
                            <div className="p-2 rounded-lg bg-zinc-950/70 border border-zinc-800 text-xs text-zinc-300 leading-relaxed">
                              {bridgeKoreanSummary}
                            </div>
                          )}

                          {/* Editable bridge prompt */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-medium text-zinc-300">
                                시나리오 기반 연결 장면 프롬프트
                              </label>
                              <button
                                onClick={handleRebuildBridgePrompt}
                                disabled={bridgeGenerating}
                                className="text-xs text-indigo-300 hover:text-indigo-200 underline cursor-pointer disabled:opacity-50"
                              >
                                시나리오로 다시 작성
                              </button>
                            </div>
                            <textarea
                              rows={4}
                              value={bridgePrompt}
                              onChange={(e) => setBridgePrompt(e.target.value)}
                              disabled={bridgeGenerating}
                              placeholder="시나리오를 바탕으로 연결 동작 프롬프트가 자동 생성됩니다."
                              className="w-full px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-zinc-100 leading-relaxed resize-y"
                            />
                          </div>

                          {bridgeStatusMsg && (
                            <div
                              className={`p-2 rounded-lg text-xs border ${
                                bridgePausedForUser
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                  : 'bg-zinc-950/80 border-zinc-700 text-zinc-200'
                              }`}
                            >
                              {bridgeStatusMsg}
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            {bridgePausedForUser ? (
                              <button
                                onClick={() => void handleGenerateBridge(true)}
                                disabled={bridgeGenerating}
                                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs cursor-pointer disabled:opacity-50"
                              >
                                <Play className="w-3.5 h-3.5" />
                                완료 후 계속하기
                              </button>
                            ) : (
                              <button
                                onClick={() => void handleGenerateBridge(false)}
                                disabled={bridgeGenerating || bridgeExtracting}
                                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                {bridgeGenerating ? '연결 영상 생성 중...' : 'Google Flow로 연결 영상 만들기'}
                              </button>
                            )}
                            <button
                              onClick={() => void handleGrabBridgeFromBrowser()}
                              disabled={bridgeGenerating}
                              className="shrink-0 flex items-center gap-1 px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-sky-300 cursor-pointer disabled:opacity-50"
                              title="Google Flow 브라우저에 이미 완성된 영상을 가져와 두 클립 사이에 넣기"
                            >
                              <Download className="w-3.5 h-3.5" />
                              가져오기
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: SUBTITLES & STT */}
        {tab === 'subtitle' && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
              <div className="text-sm font-bold text-white flex items-center gap-1.5">
                <Wand2 className="w-4 h-4 text-emerald-400" />
                대본으로 자막 자동 채우기 (무료 · API 불필요)
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                1단계에서 만든 각 장면의 한국어 내레이션을 영상 길이에 맞춰 자막으로 바로 배치합니다.
              </p>
              <button
                type="button"
                onClick={handleBuildSubtitlesFromScript}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white cursor-pointer"
              >
                대본으로 자막 바로 만들기 (무료)
              </button>
            </div>

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
              <div className="text-sm font-bold text-white flex items-center gap-1.5">
                <Wand2 className="w-4 h-4 text-amber-400" />
                음성 인식(STT) 자동 자막 생성 (선택)
              </div>
              <div className="flex items-center gap-3 text-xs text-zinc-400">
                <span className="w-24 shrink-0 whitespace-nowrap">추출 소스</span>
                <select
                  value={sttSource}
                  onChange={(e) => setSttSource(e.target.value as 'clips' | 'tts')}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                >
                  <option value="clips">영상 클립 원본 오디오에서 추출</option>
                  <option value="tts">A2 TTS 내레이션 트랙에서 추출</option>
                </select>
              </div>
              <button
                onClick={() => void handleRunStt()}
                disabled={sttLoading}
                className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-sm font-bold cursor-pointer"
              >
                {sttLoading ? '음성 분석 및 자막 생성 중...' : '원클릭 자동 자막 만들기'}
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-300">
                전체 자막 스타일 프리셋
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                {Object.values(SUBTITLE_PRESETS).map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => applyPresetToAllSubtitles(preset.id as SubtitlePresetId)}
                    className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                      project.timeline.defaultSubtitlePreset === preset.id
                        ? 'bg-indigo-500/20 border-indigo-500 text-white'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-sm font-semibold">{preset.name}</div>
                    <div className="text-xs text-zinc-400">{preset.description}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs text-zinc-300">
              <span className="w-24 shrink-0 whitespace-nowrap font-semibold text-zinc-300">
                자막 폰트
              </span>
              <FontSelector
                value={project.timeline.defaultSubtitleFontFamily}
                onChange={applyFontToAllSubtitles}
                className="flex-1 min-w-0"
              />
            </div>

            {(() => {
              const basePreset =
                SUBTITLE_PRESETS[project.timeline.defaultSubtitlePreset] ??
                SUBTITLE_PRESETS['shorts-karaoke'];
              const subOv = {
                ...project.timeline.defaultSubtitleStyle,
                ...project.timeline.subtitles[0]?.styleOverride,
              };
              const defaultBaseSize =
                project.format === 'shorts' ? basePreset.fontSizeShorts : basePreset.fontSizeLongform;
              const effectiveFontSize = subOv.fontSize ?? defaultBaseSize;
              const defaultBaseY =
                project.format === 'shorts' ? basePreset.yPercentShorts : basePreset.yPercentLongform;
              const effectiveYPercent = subOv.yPercent ?? defaultBaseY;
              const effectiveTextColor = subOv.textColor || basePreset.textColor;

              const rawStrokeColor = subOv.strokeColor ?? basePreset.strokeColor;
              const rawStrokeWidth = subOv.strokeWidth ?? basePreset.strokeWidth;
              const strokeEnabled = Boolean(
                rawStrokeColor && rawStrokeColor !== 'transparent' && rawStrokeWidth > 0,
              );
              const strokeHex =
                rawStrokeColor && /^#[0-9a-fA-F]{6}$/.test(rawStrokeColor)
                  ? rawStrokeColor
                  : '#000000';
              const effectiveStrokeStyle: ThumbnailStrokeStyle = subOv.strokeStyle ?? 'solid';
              const effectiveStrokeWidth = rawStrokeWidth > 0 ? rawStrokeWidth : 8;

              const rawBgColor = subOv.bgColor ?? basePreset.bgColor;
              const bgEnabled = Boolean(rawBgColor && rawBgColor !== 'transparent');
              const parsedSubBg = parseRgbaColor(rawBgColor, '#000000', 0.8);
              const effectiveBgOpacity =
                subOv.bgOpacity !== undefined
                  ? subOv.bgOpacity
                  : bgEnabled
                    ? Math.round(parsedSubBg.alpha * 100)
                    : 80;
              const effectiveBgRadius =
                subOv.bgRadius ?? (basePreset.bgRadius > 0 ? basePreset.bgRadius : 16);

              return (
                <div className="space-y-3 text-xs text-zinc-400">
                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">글자 크기</span>
                    <input
                      type="range"
                      min={24}
                      max={120}
                      step={2}
                      value={effectiveFontSize}
                      onChange={(e) =>
                        applyStyleToAllSubtitles({ fontSize: Number(e.target.value) })
                      }
                      className="flex-1 thumb-slim-range"
                    />
                    <span className="w-14 text-right font-mono shrink-0">
                      {effectiveFontSize}px
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">세로 위치</span>
                    <input
                      type="range"
                      min={10}
                      max={90}
                      step={1}
                      value={effectiveYPercent}
                      onChange={(e) =>
                        applyStyleToAllSubtitles({ yPercent: Number(e.target.value) })
                      }
                      className="flex-1 thumb-slim-range"
                    />
                    <span className="w-14 text-right font-mono shrink-0">
                      {Math.round(effectiveYPercent)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-24 shrink-0 whitespace-nowrap">글자 색상</span>
                    <div className="flex-1 flex items-center gap-2.5">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(effectiveTextColor) ? effectiveTextColor : '#FFFFFF'}
                        onChange={(e) =>
                          applyStyleToAllSubtitles({ textColor: e.target.value.toUpperCase() })
                        }
                        className="w-14 h-7 rounded bg-zinc-950 cursor-pointer shrink-0"
                      />
                      <span className="font-mono uppercase">
                        {/^#[0-9a-fA-F]{6}$/.test(effectiveTextColor)
                          ? effectiveTextColor
                          : '#FFFFFF'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-300">스타일 수동 설정</span>
                      <button
                        type="button"
                        onClick={() =>
                          applyPresetToAllSubtitles(project.timeline.defaultSubtitlePreset)
                        }
                        className="flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        기본값 복원
                      </button>
                    </div>

                    {/* Subtitle Stroke Card */}
                    <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
                      <div className="flex items-center gap-3">
                        <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={strokeEnabled}
                            onChange={(e) =>
                              applyStyleToAllSubtitles({
                                strokeColor: e.target.checked ? strokeHex : 'transparent',
                                strokeWidth: e.target.checked
                                  ? rawStrokeWidth > 0
                                    ? rawStrokeWidth
                                    : 8
                                  : rawStrokeWidth,
                                strokeStyle: effectiveStrokeStyle,
                              })
                            }
                            className="accent-indigo-500 cursor-pointer"
                          />
                          <span>테두리</span>
                        </label>
                        <div className="flex-1 flex items-center gap-2.5">
                          <input
                            type="color"
                            disabled={!strokeEnabled}
                            value={strokeEnabled ? strokeHex : '#000000'}
                            onChange={(e) =>
                              applyStyleToAllSubtitles({ strokeColor: e.target.value.toUpperCase() })
                            }
                            className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                          />
                          <span
                            className={`font-mono uppercase ${!strokeEnabled ? 'opacity-40' : ''}`}
                          >
                            {strokeEnabled ? strokeHex : '끄기'}
                          </span>
                        </div>
                      </div>

                      <div className={`flex items-center gap-3 ${!strokeEnabled ? 'opacity-40' : ''}`}>
                        <span className="w-24 shrink-0 whitespace-nowrap">테두리 스타일</span>
                        <div className="flex-1 grid grid-cols-4 gap-1">
                          {(
                            [
                              { id: 'solid', label: '기본' },
                              { id: 'double', label: '이중' },
                              { id: 'neon', label: '네온' },
                              { id: 'shadow3d', label: '입체' },
                            ] as const
                          ).map((opt) => {
                            const active = effectiveStrokeStyle === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={!strokeEnabled}
                                onClick={() => applyStyleToAllSubtitles({ strokeStyle: opt.id })}
                                className={`py-1 rounded-md text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed ${
                                  active
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className={`flex items-center gap-3 ${!strokeEnabled ? 'opacity-40' : ''}`}>
                        <span className="w-24 shrink-0 whitespace-nowrap">테두리 두께</span>
                        <input
                          type="range"
                          min={1}
                          max={28}
                          step={1}
                          disabled={!strokeEnabled}
                          value={effectiveStrokeWidth}
                          onChange={(e) =>
                            applyStyleToAllSubtitles({ strokeWidth: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {effectiveStrokeWidth}px
                        </span>
                      </div>
                    </div>

                    {/* Subtitle Background Box Card */}
                    <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
                      <div className="flex items-center gap-3">
                        <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={bgEnabled}
                            onChange={(e) =>
                              applyStyleToAllSubtitles({
                                bgColor: e.target.checked
                                  ? parsedSubBg.hex || '#000000'
                                  : 'transparent',
                                bgOpacity: effectiveBgOpacity,
                                bgRadius: effectiveBgRadius,
                              })
                            }
                            className="accent-indigo-500 cursor-pointer"
                          />
                          <span>배경 박스</span>
                        </label>
                        <div className="flex-1 flex items-center gap-2.5">
                          <input
                            type="color"
                            disabled={!bgEnabled}
                            value={bgEnabled ? parsedSubBg.hex : '#000000'}
                            onChange={(e) =>
                              applyStyleToAllSubtitles({ bgColor: e.target.value.toUpperCase() })
                            }
                            className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                          />
                          <span className={`font-mono uppercase ${!bgEnabled ? 'opacity-40' : ''}`}>
                            {bgEnabled ? parsedSubBg.hex : '끄기'}
                          </span>
                        </div>
                      </div>

                      <div className={`flex items-center gap-3 ${!bgEnabled ? 'opacity-40' : ''}`}>
                        <span className="w-24 shrink-0 whitespace-nowrap">배경 투명도</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          disabled={!bgEnabled}
                          value={effectiveBgOpacity}
                          onChange={(e) =>
                            applyStyleToAllSubtitles({ bgOpacity: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {effectiveBgOpacity}%
                        </span>
                      </div>

                      <div className={`flex items-center gap-3 ${!bgEnabled ? 'opacity-40' : ''}`}>
                        <span className="w-24 shrink-0 whitespace-nowrap">모서리 라운드</span>
                        <input
                          type="range"
                          min={0}
                          max={60}
                          step={2}
                          disabled={!bgEnabled}
                          value={effectiveBgRadius}
                          onChange={(e) =>
                            applyStyleToAllSubtitles({ bgRadius: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {effectiveBgRadius}px
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="pt-2 border-t border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-zinc-200">
                  자막 목록 ({project.timeline.subtitles.length})
                </span>
                <button
                  onClick={() =>
                    setSubtitles([
                      ...project.timeline.subtitles,
                      {
                        id: uuidv4(),
                        startSec: Number(currentTimeSec.toFixed(2)),
                        endSec: Number((currentTimeSec + 2).toFixed(2)),
                        text: '새 자막을 입력하세요',
                        words: [],
                        presetId: project.timeline.defaultSubtitlePreset,
                        styleOverride:
                          project.timeline.defaultSubtitleStyle ||
                          project.timeline.defaultSubtitleFontFamily
                            ? {
                                ...project.timeline.defaultSubtitleStyle,
                                ...(project.timeline.defaultSubtitleFontFamily
                                  ? { fontFamily: project.timeline.defaultSubtitleFontFamily }
                                  : {}),
                              }
                            : undefined,
                      },
                    ])
                  }
                  className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> 수동 추가
                </button>
              </div>
              <p className="text-xs text-zinc-500">
                팁: 문장 사이에서 <kbd className="px-1 py-0.5 rounded bg-zinc-800 text-zinc-300">Enter</kbd> 자막 분리 · 문장 맨 앞에서 <kbd className="px-1 py-0.5 rounded bg-zinc-800 text-zinc-300">Backspace</kbd> 위 자막과 합치기
              </p>

              {selectedSub && (
                <div
                  ref={fadeFocusRequest?.kind === 'subtitle' ? fadeSectionRef : undefined}
                  className="p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-2 text-xs text-zinc-400"
                >
                  <div className="text-xs font-semibold text-amber-300">
                    선택한 자막 페이드 인 / 아웃
                  </div>
                  {(['left', 'right'] as const).map((edge) => {
                    const isLeft = edge === 'left';
                    const val = isLeft ? selectedSub.fadeInSec ?? 0 : selectedSub.fadeOutSec ?? 0;
                    const enabled = val > 0;
                    const highlighted =
                      fadeFocusRequest?.kind === 'subtitle' &&
                      fadeFocusRequest.id === selectedSub.id &&
                      fadeFocusRequest.edge === edge;
                    return (
                      <div
                        key={edge}
                        className={`flex items-center gap-3 rounded px-1.5 py-0.5 transition ${
                          highlighted ? 'bg-amber-500/15 ring-1 ring-amber-400/50' : ''
                        }`}
                      >
                        <label className="w-24 shrink-0 flex items-center gap-1.5 text-zinc-200 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => {
                              const next = e.target.checked ? 1 : 0;
                              updateSubtitle(
                                selectedSub.id,
                                isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                              );
                            }}
                            className="accent-amber-500 cursor-pointer"
                          />
                          {isLeft ? '페이드 인' : '페이드 아웃'}
                        </label>
                        <input
                          type="range"
                          min={0.2}
                          max={2.0}
                          step={0.1}
                          disabled={!enabled}
                          value={enabled ? val : 1}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            updateSubtitle(
                              selectedSub.id,
                              isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                            );
                          }}
                          className="flex-1 thumb-slim-range disabled:opacity-40"
                        />
                        <span className="w-12 text-right font-mono text-zinc-400 shrink-0">
                          {enabled ? `${val.toFixed(1)}초` : '끄기'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {project.timeline.subtitles.map((seg, idx) => (
                  <div
                    key={seg.id}
                    className={`p-2 rounded-lg border space-y-1.5 ${
                      selectedSub?.id === seg.id
                        ? 'bg-zinc-800 border-amber-400'
                        : 'bg-zinc-950 border-zinc-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 text-xs text-zinc-400">
                        <input
                          type="number"
                          step={0.1}
                          value={seg.startSec}
                          onChange={(e) =>
                            updateSubtitle(seg.id, { startSec: Number(e.target.value) || 0 })
                          }
                          className="w-16 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-white"
                        />
                        <span>~</span>
                        <input
                          type="number"
                          step={0.1}
                          value={seg.endSec}
                          onChange={(e) =>
                            updateSubtitle(seg.id, { endSec: Number(e.target.value) || 0 })
                          }
                          className="w-16 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-white"
                        />
                      </div>
                      <button
                        onClick={() => deleteSubtitle(seg.id)}
                        className="text-zinc-500 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      ref={(el) => {
                        if (el) {
                          subtitleInputRefs.current[seg.id] = el;
                        } else {
                          delete subtitleInputRefs.current[seg.id];
                        }
                      }}
                      type="text"
                      value={seg.text}
                      onFocus={() => selectSubtitle(seg.id)}
                      onChange={(e) =>
                        updateSubtitle(seg.id, { text: e.target.value, words: [] })
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        const input = e.currentTarget;
                        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                          const start = input.selectionStart ?? seg.text.length;
                          const end = input.selectionEnd ?? start;
                          const res = splitSubtitleSegmentAtCursor(
                            project.timeline.subtitles,
                            idx,
                            start,
                            end,
                            uuidv4,
                          );
                          if (!res) return;
                          e.preventDefault();
                          setSubtitles(res.segments);
                          selectSubtitle(res.createdId);
                          requestAnimationFrame(() => {
                            const nextEl = subtitleInputRefs.current[res.createdId];
                            if (nextEl) {
                              nextEl.focus();
                              nextEl.setSelectionRange(0, 0);
                            }
                          });
                        } else if (
                          e.key === 'Backspace' &&
                          !e.metaKey &&
                          !e.ctrlKey &&
                          !e.altKey &&
                          !e.shiftKey &&
                          idx > 0 &&
                          input.selectionStart === 0 &&
                          input.selectionEnd === 0
                        ) {
                          const res = mergeSubtitleWithPrevious(project.timeline.subtitles, idx);
                          if (!res) return;
                          e.preventDefault();
                          setSubtitles(res.segments);
                          selectSubtitle(res.mergedId);
                          requestAnimationFrame(() => {
                            const prevEl = subtitleInputRefs.current[res.mergedId];
                            if (prevEl) {
                              prevEl.focus();
                              prevEl.setSelectionRange(res.cursorOffset, res.cursorOffset);
                            }
                          });
                        }
                      }}
                      className="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-sm text-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: FREE TEXT OVERLAYS */}
        {tab === 'text' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="text-sm font-semibold text-zinc-300">자유 텍스트 빠른 추가</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => handleAddTextPreset('plain')}
                  className="py-1.5 px-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
                >
                  + 스타일 없음
                </button>
                <button
                  onClick={() => handleAddTextPreset('top-title')}
                  className="py-1.5 px-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
                >
                  + 상단 타이틀
                </button>
                <button
                  onClick={() => handleAddTextPreset('badge')}
                  className="py-1.5 px-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
                >
                  + 강조 배지
                </button>
                <button
                  onClick={() => handleAddTextPreset('cta')}
                  className="py-1.5 px-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
                >
                  + 구독 CTA
                </button>
              </div>
            </div>

            {selectedText && selectedTextStyle ? (
              <div className="space-y-3">
                {/* Basic Text & Timing */}
                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-fuchsia-300">선택된 텍스트 편집</span>
                    <button
                      onClick={() => deleteTextOverlay(selectedText.id)}
                      className="text-sm text-red-400 hover:underline cursor-pointer"
                    >
                      삭제
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={selectedText.text}
                    onChange={(e) => updateTextOverlay(selectedText.id, { text: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-sm text-white"
                  />
                  <div className="space-y-2.5 text-xs text-zinc-400">
                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap font-semibold text-zinc-300">
                        폰트 선택
                      </span>
                      <FontSelector
                        value={selectedText.fontFamily}
                        onChange={(fontFamily) =>
                          updateTextOverlay(selectedText.id, { fontFamily })
                        }
                        className="flex-1 min-w-0"
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap">글자색</span>
                      <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(selectedText.color) ? selectedText.color : '#FFFFFF'}
                            onChange={(e) => updateTextOverlay(selectedText.id, { color: e.target.value })}
                            className="w-14 h-8 rounded bg-zinc-900 cursor-pointer shrink-0"
                          />
                          <span className="font-mono text-zinc-400 uppercase">
                            {/^#[0-9a-fA-F]{6}$/.test(selectedText.color) ? selectedText.color : '#FFFFFF'}
                          </span>
                        </div>
                        <label className="flex items-center gap-1.5 text-zinc-200 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={selectedText.bold}
                            onChange={(e) => updateTextOverlay(selectedText.id, { bold: e.target.checked })}
                            className="accent-fuchsia-500 cursor-pointer"
                          />
                          <span>굵게</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap">표시 시간</span>
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="number"
                          step={0.1}
                          value={selectedText.startSec}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, {
                              startSec: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                        />
                        <span className="text-zinc-500 shrink-0">~</span>
                        <input
                          type="number"
                          step={0.1}
                          value={selectedText.endSec}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, {
                              endSec: Math.max(0.3, Number(e.target.value) || 1),
                            })
                          }
                          className="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                        />
                        <span className="text-zinc-400 shrink-0">초</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap">글자 크기</span>
                      <input
                        type="range"
                        min={18}
                        max={160}
                        step={1}
                        value={selectedText.fontSize}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, { fontSize: Number(e.target.value) || 48 })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                        {selectedText.fontSize}px
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap">회전</span>
                      <input
                        type="range"
                        min={-45}
                        max={45}
                        step={1}
                        value={selectedText.rotation}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, { rotation: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                        {selectedText.rotation}°
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 whitespace-nowrap">등장 효과</span>
                      <select
                        value={selectedText.animation}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, {
                            animation: e.target.value as TextAnimation,
                          })
                        }
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                      >
                        <option value="none">없음</option>
                        <option value="fade">페이드 인</option>
                        <option value="pop">팝 효과</option>
                        <option value="slide-up">슬라이드 업</option>
                      </select>
                    </div>

                    <div
                      ref={fadeFocusRequest?.kind === 'text' ? fadeSectionRef : undefined}
                      className="pt-2 border-t border-zinc-800/80 space-y-2"
                    >
                      {(['left', 'right'] as const).map((edge) => {
                        const isLeft = edge === 'left';
                        const val = isLeft
                          ? selectedText.fadeInSec ?? 0
                          : selectedText.fadeOutSec ?? 0;
                        const enabled = val > 0;
                        const highlighted =
                          fadeFocusRequest?.kind === 'text' &&
                          fadeFocusRequest.id === selectedText.id &&
                          fadeFocusRequest.edge === edge;
                        return (
                          <div
                            key={edge}
                            className={`flex items-center gap-3 rounded px-1.5 py-0.5 transition ${
                              highlighted ? 'bg-fuchsia-500/15 ring-1 ring-fuchsia-400/50' : ''
                            }`}
                          >
                            <label className="w-24 shrink-0 flex items-center gap-1.5 text-zinc-200 cursor-pointer whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={(e) => {
                                  const next = e.target.checked ? 1 : 0;
                                  updateTextOverlay(
                                    selectedText.id,
                                    isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                                  );
                                }}
                                className="accent-fuchsia-500 cursor-pointer"
                              />
                              {isLeft ? '페이드 인' : '페이드 아웃'}
                            </label>
                            <input
                              type="range"
                              min={0.2}
                              max={2.0}
                              step={0.1}
                              disabled={!enabled}
                              value={enabled ? val : 1}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                updateTextOverlay(
                                  selectedText.id,
                                  isLeft ? { fadeInSec: next } : { fadeOutSec: next },
                                );
                              }}
                              className="flex-1 thumb-slim-range disabled:opacity-40"
                            />
                            <span className="w-12 text-right font-mono text-zinc-400 shrink-0">
                              {enabled ? `${val.toFixed(1)}초` : '끄기'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Text Outline (Stroke) */}
                <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
                  <div className="flex items-center gap-3">
                    <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedTextStyle.strokeEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateTextOverlay(selectedText.id, {
                            strokeEnabled: checked,
                            strokeColor:
                              checked && selectedText.strokeColor === 'transparent'
                                ? '#000000'
                                : selectedTextStyle.strokeColor,
                            strokeWidth:
                              checked && selectedText.strokeWidth <= 0
                                ? 4
                                : selectedTextStyle.strokeWidth,
                          });
                        }}
                        className="accent-fuchsia-500 cursor-pointer"
                      />
                      <span>글자 외곽선</span>
                    </label>
                    <div className="flex-1 flex items-center gap-2.5">
                      <input
                        type="color"
                        disabled={!selectedTextStyle.strokeEnabled}
                        value={selectedTextStyle.strokeColor}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, {
                            strokeEnabled: true,
                            strokeColor: e.target.value,
                          })
                        }
                        className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                      />
                      <span
                        className={`font-mono uppercase ${!selectedTextStyle.strokeEnabled ? 'opacity-40' : ''}`}
                      >
                        {selectedTextStyle.strokeEnabled ? selectedTextStyle.strokeColor : '끄기'}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`flex items-center gap-3 ${!selectedTextStyle.strokeEnabled ? 'opacity-40' : ''}`}
                  >
                    <span className="w-24 shrink-0 whitespace-nowrap">외곽선 두께</span>
                    <input
                      type="range"
                      min={1}
                      max={24}
                      step={1}
                      disabled={!selectedTextStyle.strokeEnabled}
                      value={Math.max(1, selectedTextStyle.strokeWidth)}
                      onChange={(e) =>
                        updateTextOverlay(selectedText.id, {
                          strokeEnabled: true,
                          strokeWidth: Number(e.target.value),
                        })
                      }
                      className="flex-1 thumb-slim-range"
                    />
                    <span className="w-14 text-right font-mono shrink-0">
                      {Math.max(1, selectedTextStyle.strokeWidth)}px
                    </span>
                  </div>
                </div>

                {/* Background Box & Border */}
                <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
                  <div className="flex items-center gap-3">
                    <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedTextStyle.bgEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateTextOverlay(selectedText.id, {
                            bgEnabled: checked,
                            bgColor:
                              checked && selectedText.bgColor === 'transparent'
                                ? 'rgba(0,0,0,0.65)'
                                : selectedTextStyle.bgColor,
                          });
                        }}
                        className="accent-fuchsia-500 cursor-pointer"
                      />
                      <span>배경 박스</span>
                    </label>
                    <div className="flex-1 flex items-center gap-2.5">
                      <input
                        type="color"
                        disabled={!selectedTextStyle.bgEnabled}
                        value={selectedTextBgParsed.hex}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, {
                            bgEnabled: true,
                            bgColor: formatRgbaColor(e.target.value, selectedTextBgParsed.alpha),
                          })
                        }
                        className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                      />
                      <span
                        className={`font-mono uppercase ${!selectedTextStyle.bgEnabled ? 'opacity-40' : ''}`}
                      >
                        {selectedTextStyle.bgEnabled ? selectedTextBgParsed.hex : '끄기'}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`flex items-center gap-3 ${!selectedTextStyle.bgEnabled ? 'opacity-40' : ''}`}
                  >
                    <span className="w-24 shrink-0 whitespace-nowrap">배경 투명도</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      disabled={!selectedTextStyle.bgEnabled}
                      value={Math.round(selectedTextBgParsed.alpha * 100)}
                      onChange={(e) =>
                        updateTextOverlay(selectedText.id, {
                          bgEnabled: true,
                          bgColor: formatRgbaColor(
                            selectedTextBgParsed.hex,
                            Number(e.target.value) / 100,
                          ),
                        })
                      }
                      className="flex-1 thumb-slim-range"
                    />
                    <span className="w-14 text-right font-mono shrink-0">
                      {Math.round(selectedTextBgParsed.alpha * 100)}%
                    </span>
                  </div>

                  {(selectedTextStyle.bgEnabled || selectedTextStyle.borderEnabled) && (
                    <div className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                      <div className="flex items-center gap-3">
                        <span className="w-24 shrink-0 whitespace-nowrap">가로 여백</span>
                        <input
                          type="range"
                          min={0}
                          max={120}
                          step={2}
                          value={selectedTextStyle.bgPaddingX}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, { bgPaddingX: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {selectedTextStyle.bgPaddingX}px
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-24 shrink-0 whitespace-nowrap">세로 여백</span>
                        <input
                          type="range"
                          min={0}
                          max={80}
                          step={2}
                          value={selectedTextStyle.bgPaddingY}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, { bgPaddingY: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {selectedTextStyle.bgPaddingY}px
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-24 shrink-0 whitespace-nowrap">모서리 라운드</span>
                        <input
                          type="range"
                          min={0}
                          max={80}
                          step={2}
                          value={selectedTextStyle.bgRadius}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, { bgRadius: Number(e.target.value) })
                          }
                          className="flex-1 thumb-slim-range"
                        />
                        <span className="w-14 text-right font-mono shrink-0">
                          {selectedTextStyle.bgRadius}px
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Background Box Border */}
                  <div className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                    <div className="flex items-center gap-3">
                      <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedTextStyle.borderEnabled}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, { borderEnabled: e.target.checked })
                          }
                          className="accent-fuchsia-500 cursor-pointer"
                        />
                        <span>배경 테두리</span>
                      </label>
                      <div className="flex-1 flex items-center gap-2.5">
                        <input
                          type="color"
                          disabled={!selectedTextStyle.borderEnabled}
                          value={selectedTextStyle.borderColor}
                          onChange={(e) =>
                            updateTextOverlay(selectedText.id, {
                              borderEnabled: true,
                              borderColor: e.target.value,
                            })
                          }
                          className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                        />
                        <span
                          className={`font-mono uppercase ${!selectedTextStyle.borderEnabled ? 'opacity-40' : ''}`}
                        >
                          {selectedTextStyle.borderEnabled ? selectedTextStyle.borderColor : '끄기'}
                        </span>
                      </div>
                    </div>

                    <div
                      className={`flex items-center gap-3 ${!selectedTextStyle.borderEnabled ? 'opacity-40' : ''}`}
                    >
                      <span className="w-24 shrink-0 whitespace-nowrap">선 유형</span>
                      <select
                        disabled={!selectedTextStyle.borderEnabled}
                        value={selectedTextStyle.borderStyle}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, {
                            borderEnabled: true,
                            borderStyle: e.target.value as TextBorderStyle,
                          })
                        }
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                      >
                        <option value="solid">실선 (Solid)</option>
                        <option value="dashed">점선 (Dashed)</option>
                        <option value="dotted">도트 (Dotted)</option>
                        <option value="double">이중선 (Double)</option>
                      </select>
                    </div>

                    <div
                      className={`flex items-center gap-3 ${!selectedTextStyle.borderEnabled ? 'opacity-40' : ''}`}
                    >
                      <span className="w-24 shrink-0 whitespace-nowrap">선 두께</span>
                      <input
                        type="range"
                        min={1}
                        max={20}
                        step={1}
                        disabled={!selectedTextStyle.borderEnabled}
                        value={selectedTextStyle.borderWidth}
                        onChange={(e) =>
                          updateTextOverlay(selectedText.id, {
                            borderEnabled: true,
                            borderWidth: Number(e.target.value),
                          })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {selectedTextStyle.borderWidth}px
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-500">
                    팁: 왼쪽 미리보기 화면에서 텍스트를 직접 마우스로 드래그해 위치를 옮길 수 있습니다.
                  </p>
                </div>
              </div>
            ) : (
              <div className="text-sm text-zinc-500 text-center py-4">
                텍스트를 추가하거나 타임라인/미리보기에서 텍스트를 선택하세요.
              </div>
            )}
          </div>
        )}

        {/* TAB 4: AUDIO / BGM / BUILT-IN TTS */}
        {tab === 'audio' && (
          <div className="space-y-4">
            {/* Master Mix */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
              <div className="text-sm font-bold text-white">마스터 오디오 믹스</div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">클립 볼륨</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={project.timeline.audioMix.clipMasterVolume}
                  onChange={(e) => updateAudioMix({ clipMasterVolume: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {Math.round(project.timeline.audioMix.clipMasterVolume * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">TTS 볼륨</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={project.timeline.audioMix.ttsMasterVolume}
                  onChange={(e) => updateAudioMix({ ttsMasterVolume: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {Math.round(project.timeline.audioMix.ttsMasterVolume * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">BGM 볼륨</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={project.timeline.audioMix.bgmMasterVolume}
                  onChange={(e) => updateAudioMix({ bgmMasterVolume: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {Math.round(project.timeline.audioMix.bgmMasterVolume * 100)}%
                </span>
              </div>

              <label className="flex items-center justify-between pt-1 text-xs text-zinc-200 cursor-pointer">
                <span>대사/내레이션 시 BGM 자동 줄임 (오토 덕킹)</span>
                <input
                  type="checkbox"
                  checked={project.timeline.audioMix.autoDucking}
                  onChange={(e) => updateAudioMix({ autoDucking: e.target.checked })}
                  className="accent-emerald-500 cursor-pointer"
                />
              </label>
            </div>

            {/* Selected Audio Clip Controls */}
            {selectedAudio && (
              <div
                ref={selectedAudioSectionRef}
                className="p-3 rounded-xl bg-zinc-950 border border-emerald-500/40 space-y-2.5 text-xs text-zinc-400"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-emerald-300 truncate">
                    {selectedAudio.name}
                  </span>
                  <button
                    onClick={() => deleteAudioClip(selectedAudio.id)}
                    className="text-sm text-red-400 hover:underline cursor-pointer"
                  >
                    삭제
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">개별 볼륨</span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={selectedAudio.volume}
                    onChange={(e) =>
                      updateAudioClip(selectedAudio.id, { volume: Number(e.target.value) })
                    }
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono shrink-0">
                    {Math.round(selectedAudio.volume * 100)}%
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">페이드 인</span>
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="number"
                      step={0.2}
                      min={0}
                      max={10}
                      value={selectedAudio.fadeInSec}
                      onChange={(e) =>
                        updateAudioClip(selectedAudio.id, {
                          fadeInSec: Number(e.target.value) || 0,
                        })
                      }
                      className="flex-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">페이드 아웃</span>
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="number"
                      step={0.2}
                      min={0}
                      max={10}
                      value={selectedAudio.fadeOutSec}
                      onChange={(e) =>
                        updateAudioClip(selectedAudio.id, {
                          fadeOutSec: Number(e.target.value) || 0,
                        })
                      }
                      className="flex-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                  </div>
                </div>
              </div>
            )}

            {/* Built-in Gemini TTS */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
              <div className="text-sm font-bold text-violet-300 flex items-center gap-1.5">
                <Volume2 className="w-4 h-4" />
                자체 Gemini TTS 내레이션 추가 (A2)
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">목소리</span>
                <select
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value)}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                >
                  {GEMINI_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder="현재 재생 헤드 위치에 삽입할 한국어 내레이션을 입력하세요..."
                className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-sm text-white"
              />
              <button
                onClick={() => void handleGenerateCustomTts()}
                disabled={ttsLoading || !ttsText.trim()}
                className="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-sm font-bold text-white cursor-pointer"
              >
                {ttsLoading ? '음성 합성 중...' : '현재 위치에 TTS 생성 & 삽입'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 5: KOREAN AI DISCLOSURE TRACK */}
        {tab === 'ai-disclosure' && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-zinc-950 border border-emerald-500/35 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiDisclosure.enabled}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      updateAiDisclosure({ enabled: checked });
                      if (checked) {
                        setCurrentTime(
                          Number(
                            (
                              aiDisclosure.startSec +
                              Math.min(0.6, aiDisclosure.durationSec * 0.45)
                            ).toFixed(2),
                          ),
                        );
                      }
                    }}
                    className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                  />
                  <span className="text-sm font-bold text-white">AI 표시 문구 사용</span>
                </label>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                    aiDisclosure.enabled
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                  }`}
                >
                  {aiDisclosure.enabled ? '활성화됨' : '비활성'}
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                한국 AI 기본법(AI 생성물 표시제)에 맞춰 영상에 표시할 고지 문구와 시간·위치·스타일을 설정합니다. 체크하면 미리보기와 최종 MP4 내보내기에 반영됩니다.
              </p>
            </div>

            {/* Text Content */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">표시 문구</span>
                <button
                  onClick={() => updateAiDisclosure({ text: DEFAULT_AI_DISCLOSURE.text })}
                  className="text-xs text-emerald-400 hover:underline cursor-pointer"
                >
                  기본 문구
                </button>
              </div>
              <input
                type="text"
                value={aiDisclosure.text}
                onChange={(e) => updateAiDisclosure({ text: e.target.value })}
                placeholder="AI 활용 제작"
                className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-sm text-white"
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {['AI 활용 제작', 'AI 생성 콘텐츠', '본 영상에는 AI가 활용되었습니다'].map((presetText) => (
                  <button
                    key={presetText}
                    onClick={() => updateAiDisclosure({ text: presetText })}
                    className={`px-2 py-1 rounded text-xs cursor-pointer border ${
                      aiDisclosure.text === presetText
                        ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {presetText}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 pt-1 text-xs text-zinc-400">
                <span className="w-24 shrink-0 whitespace-nowrap font-semibold text-zinc-300">
                  폰트 선택
                </span>
                <FontSelector
                  value={aiDisclosure.fontFamily}
                  onChange={(fontFamily) => updateAiDisclosure({ fontFamily })}
                  className="flex-1 min-w-0"
                />
              </div>
            </div>

            {/* Timing & Duration */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">표기 시간 및 길이 (타임라인 드래그 가능)</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">시작 시간</span>
                <div className="flex-1 flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={aiDisclosure.startSec}
                    onChange={(e) =>
                      updateAiDisclosure({ startSec: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="flex-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                  />
                  <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">표시 길이</span>
                <div className="flex-1 flex items-center gap-2">
                  <input
                    type="number"
                    min={0.5}
                    step={0.1}
                    value={aiDisclosure.durationSec}
                    onChange={(e) =>
                      updateAiDisclosure({ durationSec: Math.max(0.5, Number(e.target.value) || 3) })
                    }
                    className="flex-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                  />
                  <span className="w-10 text-right text-zinc-400 shrink-0">초</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => {
                    updateAiDisclosure({ startSec: 0, durationSec: 3 });
                    setCurrentTime(0.6);
                  }}
                  className="py-1.5 px-2 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 cursor-pointer"
                >
                  영상 시작 3초 (기본)
                </button>
                <button
                  onClick={() => {
                    updateAiDisclosure({
                      startSec: 0,
                      durationSec: Math.max(3, Number(totalTimelineDur.toFixed(1))),
                    });
                    setCurrentTime(0.6);
                  }}
                  className="py-1.5 px-2 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 cursor-pointer"
                >
                  영상 전체 기간
                </button>
              </div>
            </div>

            {/* Entry & Exit Animations */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300">시작/끝 애니메이션</span>
                <button
                  onClick={() => {
                    if (!aiDisclosure.enabled) {
                      updateAiDisclosure({ enabled: true });
                    }
                    playRange(aiDisclosure.startSec, aiDisclosure.startSec + aiDisclosure.durationSec);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-xs font-medium text-emerald-200 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  애니메이션 미리보기
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  [
                    {
                      id: 'fade',
                      label: '페이드 인 / 아웃',
                      desc: '일정한 속도로 부드럽게 나타나고 사라짐',
                    },
                    {
                      id: 'slide-vertical',
                      label:
                        aiDisclosure.yPercent > 50
                          ? '아래 → 위 슬라이드 (하단 자동 적용)'
                          : '위 → 아래 슬라이드 (상단 자동 적용)',
                      desc:
                        aiDisclosure.yPercent > 50
                          ? '아래에서 위로 올라왔다가 다시 아래로 내려감 (가감속)'
                          : '위에서 아래로 떨어졌다가 다시 위로 올라감 (가감속)',
                    },
                    {
                      id: 'zoom',
                      label: '줌 인 / 줌 아웃',
                      desc: '크기가 커지며 등장하고 작아지며 퇴장 (가감속)',
                    },
                    {
                      id: 'slide-horizontal',
                      label: '오른쪽 → 왼쪽 슬라이드',
                      desc: '오른쪽에서 들어왔다가 왼쪽으로 빠져나감 (가감속)',
                    },
                    {
                      id: 'none',
                      label: '애니메이션 없음',
                      desc: '지정 시간 동안 즉시 표시/해제',
                    },
                  ] as Array<{ id: AiDisclosureAnimation; label: string; desc: string }>
                ).map((opt) => {
                  const active = (aiDisclosure.animation ?? 'fade') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => updateAiDisclosure({ animation: opt.id })}
                      className={`p-2 rounded-lg text-left border transition cursor-pointer ${
                        active
                          ? 'bg-emerald-600/20 border-emerald-400 text-white'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-xs text-zinc-400 mt-0.5">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
              {(aiDisclosure.animation ?? 'fade') !== 'none' && (
                <div className="flex items-center gap-3 text-xs text-zinc-400">
                  <span className="w-24 shrink-0 whitespace-nowrap">효과 길이</span>
                  <input
                    type="range"
                    min={0.15}
                    max={1.2}
                    step={0.05}
                    value={aiDisclosure.animationDurationSec ?? 0.45}
                    onChange={(e) =>
                      updateAiDisclosure({ animationDurationSec: Number(e.target.value) })
                    }
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono shrink-0">
                    {(aiDisclosure.animationDurationSec ?? 0.45).toFixed(2)}초
                  </span>
                </div>
              )}
            </div>

            {/* Position */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
              <div className="text-xs font-semibold text-zinc-300">화면 표시 위치</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { label: '상단 가운데 (기본)', x: 50, y: 8 },
                  { label: '좌상단', x: 18, y: 8 },
                  { label: '우상단', x: 82, y: 8 },
                  { label: '하단 가운데', x: 50, y: 90 },
                ].map((pos) => (
                  <button
                    key={pos.label}
                    onClick={() => updateAiDisclosure({ xPercent: pos.x, yPercent: pos.y })}
                    className={`py-1.5 px-2 rounded text-xs border cursor-pointer ${
                      Math.abs(aiDisclosure.xPercent - pos.x) <= 2 &&
                      Math.abs(aiDisclosure.yPercent - pos.y) <= 2
                        ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">X 위치</span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  step={1}
                  value={aiDisclosure.xPercent}
                  onChange={(e) => updateAiDisclosure({ xPercent: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {aiDisclosure.xPercent.toFixed(0)}%
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">Y 위치</span>
                <input
                  type="range"
                  min={4}
                  max={96}
                  step={1}
                  value={aiDisclosure.yPercent}
                  onChange={(e) => updateAiDisclosure({ yPercent: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {aiDisclosure.yPercent.toFixed(0)}%
                </span>
              </div>
              <p className="text-xs text-zinc-500">
                팁: 왼쪽 미리보기 화면에서 AI 표시 문구를 직접 드래그해도 위치가 조절됩니다.
              </p>
            </div>

            {/* Typography & Background Style */}
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">텍스트 및 배경 스타일</span>
                <button
                  onClick={() =>
                    updateAiDisclosure({
                      text: DEFAULT_AI_DISCLOSURE.text,
                      startSec: DEFAULT_AI_DISCLOSURE.startSec,
                      durationSec: DEFAULT_AI_DISCLOSURE.durationSec,
                      xPercent: DEFAULT_AI_DISCLOSURE.xPercent,
                      yPercent: DEFAULT_AI_DISCLOSURE.yPercent,
                      fontSize: DEFAULT_AI_DISCLOSURE.fontSize,
                      color: DEFAULT_AI_DISCLOSURE.color,
                      bgColor: DEFAULT_AI_DISCLOSURE.bgColor,
                      bold: DEFAULT_AI_DISCLOSURE.bold,
                      animation: DEFAULT_AI_DISCLOSURE.animation,
                      animationDurationSec: DEFAULT_AI_DISCLOSURE.animationDurationSec,
                    })
                  }
                  className="flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  기본값 복원
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">글자 크기</span>
                <input
                  type="range"
                  min={16}
                  max={96}
                  step={1}
                  value={aiDisclosure.fontSize}
                  onChange={(e) => updateAiDisclosure({ fontSize: Number(e.target.value) })}
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {aiDisclosure.fontSize}px
                </span>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">글자 색상</span>
                <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(aiDisclosure.color) ? aiDisclosure.color : '#FFFFFF'
                      }
                      onChange={(e) => updateAiDisclosure({ color: e.target.value.toUpperCase() })}
                      className="w-14 h-8 rounded bg-zinc-900 cursor-pointer shrink-0"
                    />
                    <span className="font-mono uppercase">
                      {/^#[0-9a-fA-F]{6}$/.test(aiDisclosure.color) ? aiDisclosure.color : '#FFFFFF'}
                    </span>
                  </div>
                  <label className="flex items-center gap-1.5 text-zinc-200 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={aiDisclosure.bold !== false}
                      onChange={(e) => updateAiDisclosure({ bold: e.target.checked })}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>굵게</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">배경 색상</span>
                <div className="flex-1 flex items-center gap-2.5">
                  <input
                    type="color"
                    value={aiBgParsed.hex}
                    onChange={(e) =>
                      updateAiDisclosure({
                        bgColor: formatRgbaColor(e.target.value, aiBgParsed.alpha),
                      })
                    }
                    className="w-14 h-7 rounded bg-zinc-900 cursor-pointer shrink-0"
                  />
                  <span className="font-mono uppercase">{aiBgParsed.hex}</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 whitespace-nowrap">배경 투명도</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(aiBgParsed.alpha * 100)}
                  onChange={(e) =>
                    updateAiDisclosure({
                      bgColor: formatRgbaColor(aiBgParsed.hex, Number(e.target.value) / 100),
                    })
                  }
                  className="flex-1 thumb-slim-range"
                />
                <span className="w-14 text-right font-mono shrink-0">
                  {Math.round(aiBgParsed.alpha * 100)}%
                </span>
              </div>

              {/* Style Preview Pill */}
              <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center">
                <span
                  style={{
                    color: aiDisclosure.color,
                    backgroundColor: aiDisclosure.bgColor,
                    fontFamily: resolveThumbnailFontPreset(aiDisclosure.fontFamily).fontFamily,
                    fontWeight: aiDisclosure.bold !== false ? 700 : 500,
                  }}
                  className="px-3 py-1 rounded-md text-sm"
                >
                  {aiDisclosure.text || 'AI 활용 제작'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
