import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Sparkles,
  Plus,
  Trash2,
  ArrowRight,
  Volume2,
  UserCircle2,
  Clapperboard,
  Wand2,
  Palette,
  Image as ImageIcon,
  Check,
  Loader2,
  RotateCcw,
  Square,
  X,
  ZoomIn,
  Download,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Users,
  Languages,
  MapPin,
  Package,
} from 'lucide-react';
import {
  ART_STYLE_CATEGORIES,
  ART_STYLE_PRESETS,
  GEMINI_TTS_VOICES,
  NARRATION_LANGUAGE_OPTIONS,
  NARRATION_STYLE_OPTIONS,
  type ArtStyleCategory,
  type ArtStylePreset,
} from '../../shared/presets';
import {
  applyArtStyleChangeToPlan,
  computeDurationForSceneCount,
  estimateKoreanTtsDurationSec,
  FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
  getConsistencyAssetCategory,
  getConsistencyAssetLabel,
  MAX_PLAN_DURATION_SEC,
  MAX_SCENE_COUNT,
  MIN_PLAN_DURATION_SEC,
  MIN_SCENE_COUNT,
  resolveSceneNarrationStyle,
} from '../../shared/projectUtils';
import type {
  ConsistencyAssetCategory,
  CustomArtStyle,
  NarrationLanguage,
  NarrationStyle,
  PlanProvider,
  ProjectData,
  WebAiProvider,
} from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { useDraggableModal } from '../utils/useDraggableModal';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { EgoProfileSelector } from './EgoProfileSelector';

const CUSTOM_ART_STYLE_GRADIENTS = [
  'from-indigo-500/30 via-fuchsia-500/20 to-cyan-500/30',
  'from-emerald-500/30 via-sky-500/20 to-violet-500/30',
  'from-amber-500/30 via-rose-500/20 to-purple-500/30',
  'from-cyan-500/30 via-blue-500/20 to-indigo-500/30',
];

const CUSTOM_PREVIEW_SCENE_POOL = [
  'Wide 16:9 minimal composition of a single glowing vintage lantern resting on a mossy stone beside a calm twilight lake, clean uncluttered background',
  'Wide 16:9 simple composition of a lone wooden sailboat drifting across mirror-still water under soft morning clouds, minimal uncluttered scene',
  'Wide 16:9 clean composition of a sunlit wooden window sill with a steaming ceramic teacup and a small potted plant, gentle shadows, uncluttered interior',
  'Wide 16:9 serene composition of a single blooming cherry blossom tree on a gentle grassy hill against a wide atmospheric sky, clean focal subject',
  'Wide 16:9 minimal composition of a curious little cat sitting peacefully on a quiet stone step bathed in warm golden-hour sunlight, simple background',
  'Wide 16:9 clean composition of an old stone arch bridge over a tranquil misty river with soft autumn leaves, uncluttered landscape',
  'Wide 16:9 simple still-life composition of a glass bottle, fresh citrus fruit, and soft linen cloth on a wooden table lit by dramatic window light',
  'Wide 16:9 minimal composition of a lone traveler silhouette standing on a quiet sand dune under a vast starry twilight sky, clean open space',
];

function pickRandomCustomPreviewScene(excludePrompt?: string): string {
  const candidates = excludePrompt
    ? CUSTOM_PREVIEW_SCENE_POOL.filter((p) => p !== excludePrompt)
    : CUSTOM_PREVIEW_SCENE_POOL;
  const pool = candidates.length > 0 ? candidates : CUSTOM_PREVIEW_SCENE_POOL;
  return pool[Math.floor(Math.random() * pool.length)];
}

export const PlannerView: React.FC = () => {
  const {
    project,
    settings,
    diagnostics,
    artStylePreviews,
    flowLivePreview,
    setArtStylePreview,
    updateProject,
    updateSettings,
    setStep,
    setSettingsOpen,
    setToast,
    syncGeneratedClipsToTimeline,
  } = useAppStore();
  const [generating, setGenerating] = useState(false);
  const [planErrorMsg, setPlanErrorMsg] = useState<string | null>(null);
  const [planPausedInfo, setPlanPausedInfo] = useState<{
    message: string;
    provider: WebAiProvider;
  } | null>(null);
  const [stylePausedInfo, setStylePausedInfo] = useState<{
    message: string;
    preset: ArtStylePreset;
  } | null>(null);
  const [styleSpaceId, setStyleSpaceId] = useState<number | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [ttsLoadingSceneId, setTtsLoadingSceneId] = useState<string | null>(null);
  const [translatingKey, setTranslatingKey] = useState<string | null>(null);
  const [dirtyPromptKeys, setDirtyPromptKeys] = useState<Record<string, boolean>>({});
  const [previewLoadingStyleId, setPreviewLoadingStyleId] = useState<string | null>(null);
  const lastCustomPreviewSceneRef = useRef<Record<string, string>>({});
  const [zoomedStyle, setZoomedStyle] = useState<ArtStylePreset | null>(null);
  const {
    dragProps: zoomedModalDragProps,
    isDragging: isZoomedModalDragging,
    handleBackdropClick: handleZoomedBackdropClick,
  } = useDraggableModal(Boolean(zoomedStyle));
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<Record<string, boolean>>({});
  const [artStyleListExpanded, setArtStyleListExpanded] = useState<boolean>(
    () => !project?.plan.artStyle?.trim(),
  );
  const [artStyleTab, setArtStyleTab] = useState<'default' | 'custom'>('default');
  const [artStyleCategory, setArtStyleCategory] = useState<'all' | ArtStyleCategory>('all');
  const selectArtStyleTab = (tab: 'default' | 'custom') => {
    setArtStyleTab(tab);
    setArtStyleListExpanded(true);
    setExpandedPreviewIds({});
  };
  const selectArtStyleCategory = (category: 'all' | ArtStyleCategory) => {
    setArtStyleCategory(category);
    setExpandedPreviewIds({});
  };
  const [registerFormOpen, setRegisterFormOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [manualCustomStyleFormOpen, setManualCustomStyleFormOpen] = useState(false);
  const [customStyleNameDraft, setCustomStyleNameDraft] = useState('');
  const [customStyleDescDraft, setCustomStyleDescDraft] = useState('');
  const [customStylePromptDraft, setCustomStylePromptDraft] = useState('');
  const [dismissedCustomPrompt, setDismissedCustomPrompt] = useState<string | null>(null);
  const [artStyleEditedByUser, setArtStyleEditedByUser] = useState(false);
  const prevAppliedArtStyleRef = useRef<string>(project?.plan.artStyle ?? '');
  const [selectedVoice, setSelectedVoice] = useState(settings?.ttsVoice || 'Kore');
  const [durationDraft, setDurationDraft] = useState(
    String(project?.plan.targetDurationSec ?? 45),
  );
  const [sceneCountDraft, setSceneCountDraft] = useState(
    project?.plan.targetSceneCount !== undefined ? String(project.plan.targetSceneCount) : '',
  );

  useEffect(() => {
    if (project?.plan.targetDurationSec !== undefined) {
      setDurationDraft(String(project.plan.targetDurationSec));
    }
  }, [project?.id, project?.plan.targetDurationSec]);

  useEffect(() => {
    setSceneCountDraft(
      project?.plan.targetSceneCount !== undefined ? String(project.plan.targetSceneCount) : '',
    );
  }, [project?.id, project?.plan.targetSceneCount]);

  useEffect(() => {
    setDirtyPromptKeys({});
    setArtStyleEditedByUser(false);
    setRegisterFormOpen(false);
    prevAppliedArtStyleRef.current = project?.plan.artStyle ?? '';
    const hasSelectedArtStyle = Boolean(project?.plan.artStyle?.trim());
    setArtStyleListExpanded(!hasSelectedArtStyle);
    setExpandedPreviewIds({});
    if (!hasSelectedArtStyle) {
      setArtStyleTab('default');
      setArtStyleCategory('all');
    }
  }, [project?.id]);

  const activePlanProvider: PlanProvider = settings?.planProvider ?? 'browser-gemini';
  const isFreeAccountMode = activePlanProvider !== 'gemini-api';
  const freeDefaultAppliedProjectRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      project &&
      isFreeAccountMode &&
      project.plan.targetSceneCount === undefined &&
      project.plan.scenes.length === 0 &&
      freeDefaultAppliedProjectRef.current !== project.id
    ) {
      freeDefaultAppliedProjectRef.current = project.id;
      const nextDuration = computeDurationForSceneCount(
        FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
        project.format,
      );
      setSceneCountDraft(String(FREE_ACCOUNT_DEFAULT_SCENE_COUNT));
      setDurationDraft(String(nextDuration));
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          targetSceneCount: FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
          targetDurationSec: nextDuration,
        },
      }));
    }
  }, [
    project?.id,
    project?.format,
    project?.plan.targetSceneCount,
    project?.plan.scenes.length,
    isFreeAccountMode,
    project,
    updateProject,
  ]);

  useEffect(() => {
    if (!zoomedStyle && !resetConfirmOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (resetConfirmOpen) setResetConfirmOpen(false);
        else if (zoomedStyle) setZoomedStyle(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedStyle, resetConfirmOpen]);

  const customArtStyles: CustomArtStyle[] = settings?.customArtStyles ?? [];
  const allArtStyles: ArtStylePreset[] = [...ART_STYLE_PRESETS, ...customArtStyles];
  const filteredDefaultArtStyles: ArtStylePreset[] =
    artStyleCategory === 'all'
      ? ART_STYLE_PRESETS
      : ART_STYLE_PRESETS.filter((preset) => preset.category === artStyleCategory);
  const displayedArtStyles: ArtStylePreset[] =
    artStyleTab === 'default' ? filteredDefaultArtStyles : customArtStyles;

  if (!project) return null;
  const { plan } = project;
  const includeNarration = plan.includeNarration !== false;
  const narrationStyle: NarrationStyle = plan.narrationStyle ?? 'voiceover';
  const narrationLanguage: NarrationLanguage = plan.narrationLanguage ?? 'ko';
  const narrationLanguageMeta =
    NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === narrationLanguage) ??
    NARRATION_LANGUAGE_OPTIONS[0];
  const trimmedArtStyle = plan.artStyle.trim();
  const selectedArtStylePreset = allArtStyles.find(
    (preset) => trimmedArtStyle === preset.prompt.trim(),
  );
  const selectedArtStyleCategoryLabel = selectedArtStylePreset
    ? selectedArtStylePreset.category
      ? (ART_STYLE_CATEGORIES.find((c) => c.id === selectedArtStylePreset.category)?.label ?? '기본 화풍')
      : '사용자 등록 화풍'
    : null;
  const isCustomUnregisteredPrompt = Boolean(trimmedArtStyle) && !selectedArtStylePreset;
  const shouldAskToRegister =
    artStyleEditedByUser &&
    isCustomUnregisteredPrompt &&
    !registerFormOpen &&
    dismissedCustomPrompt !== trimmedArtStyle;

  const commitTargetDuration = (raw: string): number => {
    const trimmed = raw.trim();
    const parsed = Number.parseInt(trimmed, 10);
    if (!trimmed || Number.isNaN(parsed)) {
      setDurationDraft(String(plan.targetDurationSec));
      return plan.targetDurationSec;
    }
    const clamped = Math.max(MIN_PLAN_DURATION_SEC, Math.min(MAX_PLAN_DURATION_SEC, parsed));
    setDurationDraft(String(clamped));
    if (clamped !== plan.targetDurationSec) {
      updateProject((p) => ({
        ...p,
        plan: { ...p.plan, targetDurationSec: clamped },
      }));
    }
    return clamped;
  };

  const commitTargetSceneCount = (
    raw: string,
  ): { sceneCount: number | undefined; durationSec: number } => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setSceneCountDraft('');
      if (plan.targetSceneCount !== undefined) {
        updateProject((p) => ({
          ...p,
          plan: { ...p.plan, targetSceneCount: undefined },
        }));
      }
      return { sceneCount: undefined, durationSec: plan.targetDurationSec };
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) {
      setSceneCountDraft(
        plan.targetSceneCount !== undefined ? String(plan.targetSceneCount) : '',
      );
      return { sceneCount: plan.targetSceneCount, durationSec: plan.targetDurationSec };
    }
    const clamped = Math.max(MIN_SCENE_COUNT, Math.min(MAX_SCENE_COUNT, parsed));
    setSceneCountDraft(String(clamped));
    if (clamped !== plan.targetSceneCount) {
      const nextDuration = computeDurationForSceneCount(
        clamped,
        project.format,
        plan.targetSceneCount,
        plan.targetDurationSec,
      );
      setDurationDraft(String(nextDuration));
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          targetSceneCount: clamped,
          targetDurationSec: nextDuration,
        },
      }));
      return { sceneCount: clamped, durationSec: nextDuration };
    }
    return { sceneCount: clamped, durationSec: plan.targetDurationSec };
  };

  const applySelectedArtStyle = (nextStylePrompt: string, showToastOnSync = true) => {
    const prevStyle = prevAppliedArtStyleRef.current;
    const knownPrompts = allArtStyles.map((s) => s.prompt);
    const hasExistingItems = plan.characters.length > 0 || plan.scenes.length > 0;
    updateProject((p) => ({
      ...p,
      plan: applyArtStyleChangeToPlan(p.plan, nextStylePrompt, knownPrompts, prevStyle),
    }));
    prevAppliedArtStyleRef.current = nextStylePrompt;
    if (showToastOnSync && hasExistingItems && nextStylePrompt.trim() && prevStyle.trim() !== nextStylePrompt.trim()) {
      setToast('화풍을 변경해 기존 에셋·장면 프롬프트에도 자동 반영했습니다.');
    }
  };

  const hasPlanContentToReset = Boolean(
    plan.titleCandidates.length > 0 ||
      plan.hook.trim() ||
      plan.summary.trim() ||
      plan.characters.length > 0 ||
      plan.scenes.length > 0 ||
      plan.thumbnailPlan.copyText.trim() ||
      plan.thumbnailPlan.subText.trim() ||
      plan.thumbnailPlan.visualPrompt.trim() ||
      plan.youtubeMeta.description.trim(),
  );

  const handleResetPlan = () => {
    if (generating || !hasPlanContentToReset) return;
    setResetConfirmOpen(true);
  };

  const confirmResetPlan = () => {
    setResetConfirmOpen(false);
    const isShorts = project.format === 'shorts';

    updateProject((p) => ({
      ...p,
      plan: {
        ...p.plan,
        titleCandidates: [],
        selectedTitle: p.name,
        hook: '',
        summary: '',
        characters: [],
        scenes: [],
        thumbnailPlan: {
          copyText: '',
          subText: '',
          visualPrompt: '',
          visualPromptKo: '',
        },
        youtubeMeta: {
          title: p.name,
          description: '',
          tags: isShorts ? ['Shorts', '유튜브쇼츠'] : ['유튜브'],
          categoryId: '24',
        },
      },
    }));
    setDirtyPromptKeys({});
    setPlanErrorMsg(null);
    setPlanPausedInfo(null);
    setToast('주제와 설정을 유지한 채 기획된 내용만 초기화했습니다.');
  };

  const applyGeneratedPlan = (generated: ProjectData['plan'], toastMsg: string) => {
    prevAppliedArtStyleRef.current = generated.artStyle;
    updateProject((p) => ({
      ...p,
      plan: generated,
      thumbnail: {
        ...p.thumbnail,
        layers: p.thumbnail.layers.map((l, idx) =>
          idx === 0 && generated.thumbnailPlan.copyText
            ? { ...l, text: generated.thumbnailPlan.copyText }
            : l,
        ),
      },
      upload: {
        ...p.upload,
        title: generated.youtubeMeta.title || generated.selectedTitle,
        description: generated.youtubeMeta.description,
        tags: generated.youtubeMeta.tags,
        categoryId: generated.youtubeMeta.categoryId || '24',
      },
    }));
    setPlanErrorMsg(null);
    setPlanPausedInfo(null);
    setDirtyPromptKeys({});
    setToast(toastMsg);
  };

  const handleGeneratePlan = async (
    resumeFromUser = false,
    providerOverride?: PlanProvider,
  ) => {
    if (!plan.topic.trim()) {
      setToast('먼저 만들고 싶은 영상 주제를 입력해주세요.');
      return;
    }
    if (!trimmedArtStyle) {
      setArtStyleListExpanded(true);
      setToast('화풍을 선택하거나 직접 입력해주세요.');
      return;
    }
    const targetProvider = providerOverride ?? activePlanProvider;
    if (providerOverride && providerOverride !== activePlanProvider) {
      await updateSettings({ planProvider: providerOverride });
    }

    if (targetProvider === 'gemini-api') {
      if (!settings?.hasGeminiApiKey) {
        setToast('Gemini API 키가 필요합니다. 무료 웹 계정을 쓰시려면 Gemini 웹 또는 ChatGPT 웹을 선택하세요.');
        setSettingsOpen(true);
        return;
      }
    } else if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 환경 설정에서 경로를 확인해주세요.');
      return;
    }

    const sceneResult = commitTargetSceneCount(sceneCountDraft);
    const effectiveSceneCount = sceneResult.sceneCount;
    const effectiveDurationSec =
      sceneResult.sceneCount !== plan.targetSceneCount
        ? sceneResult.durationSec
        : commitTargetDuration(durationDraft);
    setGenerating(true);
    setPlanPausedInfo(null);
    setPlanErrorMsg(null);
    try {
      const res = await window.flowcut.generatePlanUnified({
        project,
        provider: targetProvider,
        resumeFromUser,
        input: {
          topic: plan.topic,
          format: project.format,
          targetDurationSec: effectiveDurationSec,
          sceneCount: effectiveSceneCount,
          tone: plan.tone,
          artStyle: plan.artStyle,
          includeNarration,
          narrationStyle,
          narrationLanguage,
          additionalPrompt: plan.additionalPrompt?.trim() || undefined,
        },
      });

      if (typeof res.taskSpaceId === 'number' && res.provider) {
        const tsId = res.taskSpaceId;
        const prov = res.provider;
        updateProject((p) => ({
          ...p,
          providerTaskSpaceIds: { ...(p.providerTaskSpaceIds ?? {}), [prov]: tsId },
        }));
      }

      if (res.status === 'needs_user_action') {
        setPlanPausedInfo({
          message: res.message,
          provider: res.provider ?? 'gemini-web',
        });
        return;
      }

      if (res.status !== 'ok' || !res.plan) {
        setPlanErrorMsg(res.message);
        setToast(`기획 생성 실패: ${res.message}`);
        return;
      }

      applyGeneratedPlan(
        res.plan,
        res.message || 'AI 기획안, 캐릭터 시트, 씬 스토리보드가 생성되었습니다!',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPlanErrorMsg(msg);
      setToast(`기획 생성 실패: ${msg}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleGrabLatestPlan = async () => {
    if (activePlanProvider === 'gemini-api') {
      setToast('무료 웹 AI(Gemini 웹 또는 ChatGPT 웹)를 사용할 때만 가져올 수 있습니다.');
      return;
    }
    const sceneResult = commitTargetSceneCount(sceneCountDraft);
    const effectiveSceneCount = sceneResult.sceneCount;
    const effectiveDurationSec =
      sceneResult.sceneCount !== plan.targetSceneCount
        ? sceneResult.durationSec
        : commitTargetDuration(durationDraft);
    setGenerating(true);
    try {
      const res = await window.flowcut.grabLatestPlanUnified({
        project,
        provider: activePlanProvider,
        input: {
          topic: plan.topic,
          format: project.format,
          targetDurationSec: effectiveDurationSec,
          sceneCount: effectiveSceneCount,
          tone: plan.tone,
          artStyle: plan.artStyle,
          includeNarration,
          narrationStyle,
          narrationLanguage,
          additionalPrompt: plan.additionalPrompt?.trim() || undefined,
        },
      });
      if (res.status !== 'ok' || !res.plan) {
        setPlanErrorMsg(res.message);
        setToast(res.message);
        return;
      }
      applyGeneratedPlan(res.plan, res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPlanErrorMsg(msg);
      setToast(`가져오기 실패: ${msg}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleTranslatePrompt = async (params: {
    key: string;
    koreanText: string;
    currentEnglishPrompt: string;
    kind: 'character' | 'location' | 'prop' | 'scene_image' | 'scene_video';
    targetId: string;
  }) => {
    const trimmed = params.koreanText.trim();
    if (!trimmed) {
      setToast('먼저 번역할 한글 프롬프트를 입력해주세요.');
      return;
    }
    setTranslatingKey(params.key);
    try {
      const res = await window.flowcut.translatePrompt({
        koreanText: trimmed,
        currentEnglishPrompt: params.currentEnglishPrompt,
        artStyle: plan.artStyle,
        kind: params.kind,
        format: project.format,
      });
      const isAssetKind =
        params.kind === 'character' || params.kind === 'location' || params.kind === 'prop';
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          characters: isAssetKind
            ? p.plan.characters.map((c) =>
                c.id === params.targetId ? { ...c, visualPrompt: res.englishPrompt } : c,
              )
            : p.plan.characters,
          scenes: !isAssetKind
            ? p.plan.scenes.map((sc) =>
                sc.id === params.targetId
                  ? params.kind === 'scene_image'
                    ? { ...sc, imagePrompt: res.englishPrompt }
                    : { ...sc, videoPrompt: res.englishPrompt }
                  : sc,
              )
            : p.plan.scenes,
        },
      }));
      setDirtyPromptKeys((prev) => {
        if (!prev[params.key]) return prev;
        const next = { ...prev };
        delete next[params.key];
        return next;
      });
      setToast('수정된 한글 프롬프트를 영문 프롬프트에 적용했습니다.');
    } catch (err) {
      setToast(`영문 번역 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTranslatingKey((cur) => (cur === params.key ? null : cur));
    }
  };

  const handleGenerateSceneTts = async (
    sceneId: string,
    text: string,
    idx: number,
    sceneVoice?: string,
  ) => {
    if (!text.trim()) return;
    if (!settings?.hasGeminiApiKey) {
      setToast('Gemini TTS 사용을 위해 설정에서 API 키를 입력해주세요.');
      setSettingsOpen(true, 'gemini');
      return;
    }
    const voice = sceneVoice?.trim() || selectedVoice || settings.ttsVoice || 'Kore';
    setTtsLoadingSceneId(sceneId);
    try {
      const res = await window.flowcut.generateTts({
        projectId: project.id,
        text,
        voice,
        style: narrationLanguageMeta.ttsStyleHint,
        filename: `scene_${idx}_${Date.now()}.wav`,
      });
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          scenes: p.plan.scenes.map((sc) =>
            sc.id === sceneId
              ? {
                  ...sc,
                  ttsAudioPath: res.audioPath,
                  ttsDurationSec: res.durationSec,
                  durationSec:
                    !sc.clipPath && res.durationSec > 0
                      ? Math.max(2, Number(res.durationSec.toFixed(1)))
                      : sc.durationSec,
                }
              : sc,
          ),
        },
      }));
      syncGeneratedClipsToTimeline();
      setToast(`씬 ${idx} TTS 내레이션(${voice})이 생성되어 타임라인에 반영되었습니다.`);
    } catch (err) {
      setToast(`TTS 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTtsLoadingSceneId(null);
    }
  };

  const getPreviewScenePromptForPreset = (preset: ArtStylePreset, isRegenerating: boolean): string => {
    const isCustom =
      preset.id.startsWith('custom-') || customArtStyles.some((s) => s.id === preset.id);
    if (!isCustom) return preset.previewScenePrompt;
    if (!isRegenerating && preset.previewScenePrompt && !lastCustomPreviewSceneRef.current[preset.id]) {
      lastCustomPreviewSceneRef.current[preset.id] = preset.previewScenePrompt;
      return preset.previewScenePrompt;
    }
    const prev = lastCustomPreviewSceneRef.current[preset.id] || preset.previewScenePrompt;
    const picked = pickRandomCustomPreviewScene(prev);
    lastCustomPreviewSceneRef.current[preset.id] = picked;
    return picked;
  };

  const handleSwitchStyleGoogleAccount = async () => {
    if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 환경 설정을 확인해주세요.');
      return;
    }
    const targetProvider = 'google-flow' as const;
    setSwitchingAccount(true);
    try {
      const spaceId = await window.flowcut.openWebAiWorkspace({
        project,
        provider: targetProvider,
        switchAccount: true,
      });
      if (typeof spaceId === 'number') {
        setStyleSpaceId(spaceId);
        updateProject((p) => ({
          ...p,
          flowTaskSpaceId: targetProvider === 'google-flow' ? spaceId : p.flowTaskSpaceId,
          providerTaskSpaceIds: { ...(p.providerTaskSpaceIds ?? {}), [targetProvider]: spaceId },
        }));
      }
      setToast('Ego 브라우저에서 사용할 Google 계정을 선택해 주세요.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('EGO_RESTART_CANCELLED')) {
        setToast('Google 계정 변경을 취소했습니다.');
      } else {
        setToast(`계정 변경 창 열기 실패: ${msg}`);
      }
    } finally {
      setSwitchingAccount(false);
    }
  };

  const handleGenerateStylePreview = async (preset: ArtStylePreset, resumeFromUser = false) => {
    if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 환경 설정을 확인해주세요.');
      return;
    }

    const previewScenePrompt = resumeFromUser
      ? lastCustomPreviewSceneRef.current[preset.id] || preset.previewScenePrompt
      : getPreviewScenePromptForPreset(preset, Boolean(artStylePreviews[preset.id]));

    setPreviewLoadingStyleId(preset.id);
    setStylePausedInfo(null);
    try {
      const res = await window.flowcut.generateStylePreviewUnified({
        styleId: preset.id,
        stylePrompt: preset.prompt,
        previewScenePrompt,
        provider: 'browser-flow',
        spaceId: styleSpaceId,
        resumeFromUser,
      });
      if (typeof res.taskSpaceId === 'number') {
        setStyleSpaceId(res.taskSpaceId);
      }
      if (res.status === 'needs_user_action') {
        setStylePausedInfo({ message: res.message, preset });
        return;
      }
      if (res.status === 'ok' && res.filePath) {
        setArtStylePreview(preset.id, res.filePath);
      } else {
        setToast(`화풍 미리보기 생성 실패: ${res.message}`);
      }
    } catch (err) {
      setToast(`화풍 미리보기 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPreviewLoadingStyleId((cur) => (cur === preset.id ? null : cur));
    }
  };

  const handleImportStylePreview = async (preset: ArtStylePreset) => {
    const picked = await window.flowcut.pickFile({
      title: `${preset.name} 미리보기 이미지 선택`,
      filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (!picked) return;
    const saved = await window.flowcut.importStylePreview({
      styleId: preset.id,
      sourcePath: picked,
    });
    setArtStylePreview(preset.id, saved);
    setStylePausedInfo((cur) => (cur?.preset.id === preset.id ? null : cur));
    setToast(`${preset.name} 미리보기 이미지를 등록했습니다.`);
  };

  const saveCustomArtStyle = async (rawName: string, rawDesc: string, rawPrompt: string) => {
    const name = rawName.trim();
    const prompt = rawPrompt.trim();
    if (!name || !prompt) return;
    const newStyle: CustomArtStyle = {
      id: `custom-${uuidv4().slice(0, 8)}`,
      name,
      description: rawDesc.trim() || '사용자 등록 화풍',
      accentGradient:
        CUSTOM_ART_STYLE_GRADIENTS[customArtStyles.length % CUSTOM_ART_STYLE_GRADIENTS.length],
      prompt,
      previewScenePrompt: pickRandomCustomPreviewScene(),
    };
    const shouldExpandNewStyle =
      allDisplayedExpanded ||
      (customArtStyles.length > 0 && customArtStyles.every((s) => Boolean(expandedPreviewIds[s.id])));
    await updateSettings({ customArtStyles: [...customArtStyles, newStyle] });
    if (shouldExpandNewStyle) {
      setExpandedPreviewIds((prev) => ({ ...prev, [newStyle.id]: true }));
    }
    applySelectedArtStyle(newStyle.prompt, false);
    setCustomStyleNameDraft('');
    setCustomStyleDescDraft('');
    setCustomStylePromptDraft('');
    setRegisterFormOpen(false);
    setManualCustomStyleFormOpen(false);
    setDismissedCustomPrompt(null);
    setArtStyleEditedByUser(false);
    setArtStyleTab('custom');
    setToast(`'${name}' 화풍을 사용자 등록 화풍에 추가했습니다.`);
  };

  const handleRegisterCustomArtStyle = async () => {
    await saveCustomArtStyle(customStyleNameDraft, customStyleDescDraft, plan.artStyle);
  };

  const handleManualRegisterCustomArtStyle = async () => {
    await saveCustomArtStyle(customStyleNameDraft, customStyleDescDraft, customStylePromptDraft);
  };

  const handleDeleteCustomArtStyle = async (style: ArtStylePreset) => {
    const nextStyles = customArtStyles.filter((s) => s.id !== style.id);
    await updateSettings({ customArtStyles: nextStyles });
    setExpandedPreviewIds((prev) => {
      if (!(style.id in prev)) return prev;
      const next = { ...prev };
      delete next[style.id];
      return next;
    });
    setZoomedStyle((prev) => (prev?.id === style.id ? null : prev));
    setToast(`'${style.name}' 사용자 화풍을 삭제했습니다.`);
  };

  const allDisplayedExpanded =
    artStyleListExpanded &&
    displayedArtStyles.length > 0 &&
    displayedArtStyles.every((p) => Boolean(expandedPreviewIds[p.id]));

  const handleToggleAllDisplayedPreviews = () => {
    const nextValue = !allDisplayedExpanded;
    if (nextValue && !artStyleListExpanded) {
      setArtStyleListExpanded(true);
    }
    setExpandedPreviewIds((prev) => {
      const next = { ...prev };
      for (const preset of displayedArtStyles) {
        next[preset.id] = nextValue;
      }
      return next;
    });
  };

  const renderStylePreviewBox = (preset: ArtStylePreset) => {
    const previewPath = artStylePreviews[preset.id];
    const isLoadingPreview = previewLoadingStyleId === preset.id;
    const livePreviewSrc =
      isLoadingPreview &&
      flowLivePreview &&
      flowLivePreview.stage === 'style-preview' &&
      flowLivePreview.itemId === preset.id
        ? `${toMediaUrl(flowLivePreview.path)}&v=${flowLivePreview.ts}`
        : null;

    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (previewPath || livePreviewSrc) {
            setZoomedStyle(preset);
          } else if (!isLoadingPreview) {
            void handleGenerateStylePreview(preset);
          }
        }}
        className={`relative aspect-video w-full overflow-hidden border-y border-zinc-800/80 bg-gradient-to-br ${preset.accentGradient} flex items-center justify-center ${
          previewPath || livePreviewSrc ? 'cursor-zoom-in' : 'cursor-pointer'
        }`}
      >
        {livePreviewSrc ? (
          <>
            <img
              src={livePreviewSrc}
              alt={`${preset.name} 실시간 브라우저 화면`}
              className="w-full h-full object-cover"
            />
            <span className="ego-holo-aura" aria-hidden="true" />
            <span className="ego-holo-sheen" aria-hidden="true" />
            <span className="z-30 absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 pointer-events-none">
              <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
              브라우저 실시간
            </span>
            <span className="z-30 opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1 pointer-events-none">
              <ZoomIn className="w-3.5 h-3.5" />
              확대
            </span>
          </>
        ) : isLoadingPreview ? (
          <div className="flex flex-col items-center gap-1.5 text-xs font-medium text-indigo-200">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
            <span>샘플 생성 중...</span>
          </div>
        ) : previewPath ? (
          <>
            <img
              src={toMediaUrl(previewPath)}
              alt={preset.name}
              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
            <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-2 right-2 px-2 py-1 rounded-md bg-zinc-900/90 border border-zinc-700 text-xs font-medium text-zinc-100 shadow-sm flex items-center gap-1">
              <ZoomIn className="w-3.5 h-3.5" />
              확대
            </span>
            <button
              type="button"
              disabled={isLoadingPreview}
              onClick={(e) => {
                e.stopPropagation();
                void handleGenerateStylePreview(preset);
              }}
              className="absolute bottom-2 right-2 px-2 py-1 rounded-md bg-zinc-900/90 hover:bg-zinc-900 border border-zinc-700 text-xs font-medium text-zinc-100 shadow-sm flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              재생성
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleGenerateStylePreview(preset);
            }}
            className="flex flex-col items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900/85 hover:bg-zinc-900 border border-zinc-700/80 text-xs font-medium text-zinc-100 shadow-sm transition cursor-pointer"
          >
            <ImageIcon className="w-4 h-4 text-indigo-300" />
            <span>미리보기 생성</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      {/* Topic Input Card */}
      <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-400" />
              1단계. 주제 입력 & AI 콘텐츠 기획
            </h2>
            <button
              type="button"
              disabled={generating || !hasPlanContentToReset}
              onClick={handleResetPlan}
              title="주제·화풍·설정은 유지하고 기획된 내용만 초기화"
              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-red-600/80 disabled:opacity-40 disabled:cursor-not-allowed border border-zinc-700 hover:border-red-500/60 text-xs font-medium text-zinc-300 hover:text-white flex items-center gap-1 cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              기획 초기화
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'browser-gemini' as const, label: 'Gemini 웹 (무료)' },
                { id: 'browser-chatgpt' as const, label: 'ChatGPT 웹 (무료)' },
                { id: 'gemini-api' as const, label: 'Gemini API (유료)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  void updateSettings({ planProvider: opt.id });
                  if (opt.id !== 'gemini-api' && plan.targetSceneCount === undefined) {
                    const nextDuration = computeDurationForSceneCount(
                      FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
                      project.format,
                    );
                    setSceneCountDraft(String(FREE_ACCOUNT_DEFAULT_SCENE_COUNT));
                    setDurationDraft(String(nextDuration));
                    updateProject((p) => ({
                      ...p,
                      plan: {
                        ...p.plan,
                        targetSceneCount: FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
                        targetDurationSec: nextDuration,
                      },
                    }));
                  }
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                  activePlanProvider === opt.id
                    ? 'bg-indigo-600 border-indigo-400 text-white'
                    : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
            {activePlanProvider !== 'gemini-api' && (
              <EgoProfileSelector
                layout="inline"
                label="프로필"
                disabled={generating}
                className="ml-1"
              />
            )}
          </div>
        </div>

        {generating && activePlanProvider !== 'gemini-api' && (
          <div className="p-3.5 rounded-xl bg-indigo-500/15 border border-indigo-500/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-indigo-100">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-300 shrink-0" />
              <span>
                {activePlanProvider === 'browser-gemini' ? 'Gemini 웹' : 'ChatGPT 웹'}에서 기획을 작성 중입니다. AI가 생각 중일 때는 최대 3~4분까지 자동으로 기다립니다.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void window.flowcut.cancelWebAi()}
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              중지
            </button>
          </div>
        )}

        {planPausedInfo && (
          <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-amber-200">{planPausedInfo.message}</div>
            <button
              type="button"
              onClick={() => void handleGeneratePlan(true)}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold cursor-pointer"
            >
              확인 완료 · 기획 계속하기
            </button>
          </div>
        )}

        {planErrorMsg && !generating && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/35 space-y-3">
            <div className="flex items-start gap-2.5 text-sm text-red-200">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>{planErrorMsg}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleGeneratePlan(false)}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                다시 시도
              </button>
              {activePlanProvider !== 'gemini-api' && (
                <button
                  type="button"
                  onClick={() => void handleGrabLatestPlan()}
                  className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-sky-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  브라우저에서 완성된 기획 가져오기
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  void handleGeneratePlan(
                    false,
                    activePlanProvider === 'browser-gemini' ? 'browser-chatgpt' : 'browser-gemini',
                  )
                }
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white cursor-pointer"
              >
                {activePlanProvider === 'browser-gemini'
                  ? 'ChatGPT 웹(무료)으로 바로 시도'
                  : 'Gemini 웹(무료)으로 바로 시도'}
              </button>
              {settings?.hasGeminiApiKey && activePlanProvider !== 'gemini-api' && (
                <button
                  type="button"
                  onClick={() => void handleGeneratePlan(false, 'gemini-api')}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
                >
                  Gemini API(무료 티어)로 즉시 생성
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-12 md:col-span-4 flex flex-col">
            <label className="block text-sm font-medium text-zinc-300 mb-1">콘텐츠 주제 / 아이디어</label>
            <textarea
              rows={2}
              value={plan.topic}
              onChange={(e) =>
                updateProject((p) => ({ ...p, plan: { ...p.plan, topic: e.target.value } }))
              }
              placeholder="예: 고양이가 새벽마다 우다다하는 이유와 15분 해결법"
              className="w-full flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white leading-relaxed focus:outline-none focus:border-indigo-500 resize-none"
            />
          </div>
          <div className="col-span-12 md:col-span-6 flex flex-col gap-3">
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-12 sm:col-span-4">
                <label className="block text-sm font-medium text-zinc-300 mb-1">영상 포맷</label>
                <select
                  value={project.format}
                  onChange={(e) => {
                    const fmt = e.target.value as 'shorts' | 'longform';
                    const nextDuration =
                      plan.targetSceneCount !== undefined
                        ? computeDurationForSceneCount(plan.targetSceneCount, fmt)
                        : fmt === 'shorts'
                          ? 45
                          : 180;
                    setDurationDraft(String(nextDuration));
                    updateProject((p) => ({
                      ...p,
                      format: fmt,
                      plan: {
                        ...p.plan,
                        format: fmt,
                        targetDurationSec: nextDuration,
                      },
                      thumbnail: { ...p.thumbnail, format: fmt },
                      upload: { ...p.upload, autoAppendShortsTag: fmt === 'shorts' },
                    }));
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="shorts">9:16 쇼츠 (우선)</option>
                  <option value="longform">16:9 롱폼</option>
                </select>
              </div>
              <div className="col-span-6 sm:col-span-4">
                <label className="block text-sm font-medium text-zinc-300 mb-1">목표 길이 (초)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={durationDraft}
                  onChange={(e) => setDurationDraft(e.target.value.replace(/[^0-9]/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitTargetDuration(durationDraft);
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={() => commitTargetDuration(durationDraft)}
                  placeholder="예: 30"
                  className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="col-span-6 sm:col-span-4">
                <label className="block text-sm font-medium text-zinc-300 mb-1">장면 개수</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={sceneCountDraft}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '');
                    setSceneCountDraft(digits);
                    const parsed = Number.parseInt(digits, 10);
                    if (digits && !Number.isNaN(parsed) && parsed > 0) {
                      const previewDuration = computeDurationForSceneCount(
                        parsed,
                        project.format,
                        plan.targetSceneCount,
                        plan.targetDurationSec,
                      );
                      setDurationDraft(String(previewDuration));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitTargetSceneCount(sceneCountDraft);
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={() => commitTargetSceneCount(sceneCountDraft)}
                  placeholder={
                    isFreeAccountMode
                      ? `자동 (무료 권장: ${FREE_ACCOUNT_DEFAULT_SCENE_COUNT})`
                      : `자동 (예: ${
                          project.format === 'shorts'
                            ? Math.max(4, Math.min(8, Math.round(plan.targetDurationSec / 6)))
                            : 8
                        })`
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="grid grid-cols-12 gap-3 items-end">
              <div className={includeNarration ? 'col-span-12 sm:col-span-6' : 'col-span-12 sm:col-span-8'}>
                <label className="block text-sm font-medium text-zinc-300 mb-1">톤앤매너</label>
                <input
                  type="text"
                  value={plan.tone}
                  placeholder={
                    project.format === 'shorts'
                      ? '예: 빠르고 몰입감 있는 스토리텔링 (비워두면 주제에 맞게 자동 설정)'
                      : '예: 차분하고 흥미로운 정보 전달 (비워두면 주제에 맞게 자동 설정)'
                  }
                  onChange={(e) =>
                    updateProject((p) => ({ ...p, plan: { ...p.plan, tone: e.target.value } }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className={includeNarration ? 'col-span-6 sm:col-span-3' : 'col-span-12 sm:col-span-4'}>
                <label className="block text-sm font-medium text-zinc-300 mb-1">내레이션</label>
                <div className="grid grid-cols-2 rounded-xl bg-zinc-950 border border-zinc-700 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          includeNarration: true,
                          narrationStyle: p.plan.narrationStyle ?? 'voiceover',
                          narrationLanguage: p.plan.narrationLanguage ?? 'ko',
                        },
                      }))
                    }
                    className={`py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      includeNarration
                        ? 'bg-indigo-600 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    포함
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        plan: { ...p.plan, includeNarration: false },
                      }))
                    }
                    className={`py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      !includeNarration
                        ? 'bg-zinc-700 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    미포함
                  </button>
                </div>
              </div>
              {includeNarration && (
                <div className="col-span-6 sm:col-span-3">
                  <label className="block text-sm font-medium text-zinc-300 mb-1">
                    내레이션 언어
                  </label>
                  <select
                    value={narrationLanguage}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          narrationLanguage: e.target.value as NarrationLanguage,
                        },
                      }))
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                  >
                    {NARRATION_LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {includeNarration && (
              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-1">
                  내레이션 종류
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {NARRATION_STYLE_OPTIONS.map((opt, idx) => {
                    const isSelected = narrationStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          updateProject((p) => ({
                            ...p,
                            plan: {
                              ...p.plan,
                              narrationStyle: opt.id,
                            },
                          }))
                        }
                        className={`text-left px-3 py-2 rounded-xl border transition cursor-pointer ${
                          isSelected
                            ? opt.id === 'dialogue'
                              ? 'bg-violet-600/20 border-violet-400 text-white'
                              : 'bg-indigo-600/20 border-indigo-400 text-white'
                            : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:border-zinc-500'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">
                            스타일 {idx + 1}. {opt.label}
                          </span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="col-span-12 md:col-span-2 flex flex-col">
            <div
              className="hidden md:block text-sm font-medium mb-1 select-none invisible"
              aria-hidden="true"
            >
              실행
            </div>
            <button
              onClick={() => void handleGeneratePlan()}
              disabled={generating || !trimmedArtStyle}
              title={!trimmedArtStyle ? '화풍을 선택하거나 직접 입력해주세요.' : undefined}
              className="w-full flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold text-white flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/20 whitespace-nowrap cursor-pointer transition"
            >
              <Wand2 className="w-4 h-4" />
              {generating ? '기획 중...' : 'AI 기획 생성'}
            </button>
          </div>
        </div>
        {!trimmedArtStyle && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
            화풍을 선택하거나 직접 입력해야 AI 기획을 생성할 수 있습니다.
          </p>
        )}

        <div>
          <label className="block text-sm font-medium text-zinc-300 mb-1">
            추가 기획 요청 (선택 · 성별/연령대/외형/배경 등)
          </label>
          <AutoResizeTextarea
            minRows={2}
            value={plan.additionalPrompt ?? ''}
            onChange={(e) =>
              updateProject((p) => ({
                ...p,
                plan: { ...p.plan, additionalPrompt: e.target.value },
              }))
            }
            placeholder="예: 주인공은 30대 초반 한국인 여성 직장인, 단발머리, 따뜻한 분위기. 비워두면 국적은 한국인으로, 성별·연령대는 주제와 상황에 맞게 자동 설정됩니다."
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="space-y-4">
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Category Tabs: 기본 화풍 / 사용자 등록 화풍 + 전체 펼치기/닫기 */}
              <div className="inline-flex items-center rounded-lg bg-zinc-950 border border-zinc-800 p-0.5">
                <button
                  type="button"
                  onClick={() => selectArtStyleTab('default')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    artStyleTab === 'default'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  기본 화풍 ({ART_STYLE_PRESETS.length})
                </button>
                <div
                  className={`inline-flex items-center rounded-md transition ${
                    artStyleTab === 'custom'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectArtStyleTab('custom')}
                    className="pl-3 pr-1.5 py-1 text-xs font-semibold cursor-pointer"
                  >
                    사용자 등록 화풍 ({customArtStyles.length})
                  </button>
                  <button
                    type="button"
                    title="새 사용자 화풍 등록"
                    aria-label="새 사용자 화풍 등록"
                    onClick={() => {
                      selectArtStyleTab('custom');
                      setCustomStylePromptDraft(isCustomUnregisteredPrompt ? trimmedArtStyle : '');
                      setManualCustomStyleFormOpen((prev) => !prev);
                    }}
                    className={`mr-1 p-0.5 rounded transition cursor-pointer ${
                      artStyleTab === 'custom'
                        ? 'hover:bg-black/15'
                        : 'hover:bg-zinc-800 hover:text-white'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {displayedArtStyles.length > 0 && (
                  <>
                    <span className="w-px h-4 bg-zinc-800 mx-1" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => setArtStyleListExpanded((prev) => !prev)}
                      title={artStyleListExpanded ? '화풍 목록 닫기' : '화풍 목록 펼치기'}
                      className="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-1 transition cursor-pointer"
                    >
                      {artStyleListExpanded ? (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          목록 닫기
                        </>
                      ) : (
                        <>
                          <ChevronRight className="w-3.5 h-3.5" />
                          목록 펼치기
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleAllDisplayedPreviews}
                      title={
                        allDisplayedExpanded
                          ? '현재 카테고리의 모든 미리보기 닫기'
                          : '현재 카테고리의 모든 미리보기 펼치기'
                      }
                      className="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-1 transition cursor-pointer"
                    >
                      {allDisplayedExpanded ? (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          전체 미리보기 닫기
                        </>
                      ) : (
                        <>
                          <ChevronRight className="w-3.5 h-3.5" />
                          전체 미리보기
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Palette className="w-4 h-4 text-fuchsia-400" />
                  화풍 / 비주얼 스타일 선택
                </label>
                <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-medium text-zinc-200">
                  Google Flow (무료 Google 계정)
                </span>
                <button
                  type="button"
                  disabled={switchingAccount || previewLoadingStyleId !== null}
                  onClick={() => void handleSwitchStyleGoogleAccount()}
                  title="다른 Google 무료 계정으로 전환"
                  className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-amber-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  Google 계정 변경
                </button>
              </div>
            </div>

            {artStyleListExpanded && artStyleTab === 'default' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectArtStyleCategory('all')}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                    artStyleCategory === 'all'
                      ? 'bg-indigo-500/20 border-indigo-500/60 text-indigo-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  전체 ({ART_STYLE_PRESETS.length})
                </button>
                {ART_STYLE_CATEGORIES.map((cat) => {
                  const count = ART_STYLE_PRESETS.filter((p) => p.category === cat.id).length;
                  const isActive = artStyleCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      title={cat.description}
                      onClick={() => selectArtStyleCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                        isActive
                          ? 'bg-indigo-500/20 border-indigo-500/60 text-indigo-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      {cat.label} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {stylePausedInfo && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm text-amber-200 flex-1 min-w-[200px]">
                  {stylePausedInfo.message}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleGenerateStylePreview(stylePausedInfo.preset, true)}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    브라우저에서 가져오기
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImportStylePreview(stylePausedInfo.preset)}
                    className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    파일
                  </button>
                </div>
              </div>
            )}

            {artStyleListExpanded && manualCustomStyleFormOpen && (
              <div className="rounded-xl bg-zinc-950 border border-indigo-500/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">새 사용자 화풍 등록</span>
                  <button
                    type="button"
                    onClick={() => setManualCustomStyleFormOpen(false)}
                    className="p-1 rounded text-zinc-400 hover:text-white cursor-pointer"
                    aria-label="닫기"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">화풍 이름</label>
                    <input
                      type="text"
                      autoFocus
                      value={customStyleNameDraft}
                      onChange={(e) => setCustomStyleNameDraft(e.target.value)}
                      placeholder="예: 모던 라인아트 일러스트"
                      className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">화풍 설명 (선택)</label>
                    <input
                      type="text"
                      value={customStyleDescDraft}
                      onChange={(e) => setCustomStyleDescDraft(e.target.value)}
                      placeholder="예: 깔끔한 흑백 펜선과 포인트 컬러"
                      className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">화풍 프롬프트 (영문)</label>
                  <AutoResizeTextarea
                    minRows={2}
                    value={customStylePromptDraft}
                    onChange={(e) => setCustomStylePromptDraft(e.target.value)}
                    placeholder="예: Clean modern ink lineart illustration with subtle pastel spot colors, crisp studio lighting"
                    className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setManualCustomStyleFormOpen(false)}
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={!customStyleNameDraft.trim() || !customStylePromptDraft.trim()}
                    onClick={() => void handleManualRegisterCustomArtStyle()}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                  >
                    등록
                  </button>
                </div>
              </div>
            )}

            {artStyleListExpanded &&
              (artStyleTab === 'custom' && customArtStyles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-4 py-6 text-center text-xs text-zinc-400">
                  아직 등록된 사용자 화풍이 없습니다. 아래 화풍 프롬프트 입력란에 새로운 화풍을
                  직접 입력하면 사용자 등록 화풍에 추가할 수 있습니다.
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 items-start">
                  {displayedArtStyles.map((preset) => {
                    const isSelected = trimmedArtStyle === preset.prompt.trim();
                    const isPreviewExpanded = Boolean(expandedPreviewIds[preset.id]);

                    return (
                      <div
                        key={preset.id}
                        onClick={() => {
                          setArtStyleEditedByUser(false);
                          applySelectedArtStyle(preset.prompt);
                        }}
                        className={`group rounded-xl border overflow-hidden cursor-pointer transition flex flex-col ${
                          isSelected
                            ? 'bg-indigo-500/15 border-indigo-500 ring-1 ring-indigo-500/50'
                            : 'bg-zinc-950 border-zinc-800 hover:border-zinc-600'
                        }`}
                      >
                        {/* Header Row: Toggle Icon + Name + Selected Badge / Delete */}
                        <div className="px-2.5 pt-2.5 pb-1.5 flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <button
                              type="button"
                              aria-expanded={isPreviewExpanded}
                              aria-label={
                                isPreviewExpanded
                                  ? `${preset.name} 미리보기 접기`
                                  : `${preset.name} 미리보기 펼치기`
                              }
                              title={isPreviewExpanded ? '미리보기 접기' : '미리보기 펼치기'}
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedPreviewIds((prev) => ({
                                  ...prev,
                                  [preset.id]: !prev[preset.id],
                                }));
                              }}
                              className="shrink-0 w-5 h-5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center transition cursor-pointer"
                            >
                              {isPreviewExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <div
                              title={preset.name}
                              className={`text-sm font-bold truncate ${
                                isSelected ? 'text-zinc-100' : 'text-zinc-300'
                              }`}
                            >
                              {preset.name}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isSelected && (
                              <span
                                title="선택됨"
                                aria-label="선택됨"
                                className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center"
                              >
                                <Check className="w-3 h-3" />
                              </span>
                            )}
                            {artStyleTab === 'custom' && (
                              <button
                                type="button"
                                title="사용자 화풍 삭제"
                                aria-label={`${preset.name} 삭제`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteCustomArtStyle(preset);
                                }}
                                className="p-1 rounded-md text-zinc-500 hover:text-red-400 hover:bg-zinc-900 transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Thumbnail Area: hidden by default, expands between name and description */}
                        {isPreviewExpanded && renderStylePreviewBox(preset)}

                        {/* Description Area */}
                        <div className={`px-2.5 pb-2.5 ${isPreviewExpanded ? 'pt-2' : ''}`}>
                          <div className="text-xs text-zinc-400 line-clamp-2 leading-4 h-8">
                            {preset.description}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

            <div
              className={
                !artStyleListExpanded && selectedArtStylePreset
                  ? 'grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-3 items-start'
                  : ''
              }
            >
              {!artStyleListExpanded && selectedArtStylePreset && (
                <div className="group rounded-xl border bg-indigo-500/15 border-indigo-500 ring-1 ring-indigo-500/50 overflow-hidden flex flex-col">
                  <div className="px-2.5 pt-2.5 pb-1.5 flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {selectedArtStyleCategoryLabel && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/40 text-[11px] font-semibold text-indigo-200">
                          {selectedArtStyleCategoryLabel}
                        </span>
                      )}
                      <div
                        title={selectedArtStylePreset.name}
                        className="text-sm font-bold truncate text-zinc-100"
                      >
                        {selectedArtStylePreset.name}
                      </div>
                    </div>
                    <span
                      title="선택됨"
                      aria-label="선택됨"
                      className="shrink-0 w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center"
                    >
                      <Check className="w-3 h-3" />
                    </span>
                  </div>
                  {renderStylePreviewBox(selectedArtStylePreset)}
                  <div className="px-2.5 pt-2 pb-2.5">
                    <div className="text-xs text-zinc-400 line-clamp-2 leading-4">
                      {selectedArtStylePreset.description}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs text-zinc-400">
                  선택된 화풍 프롬프트 (직접 수정 가능)
                </label>
                <div className="flex items-center gap-2">
                  {(plan.characters.length > 0 || plan.scenes.length > 0) && trimmedArtStyle && (
                    <button
                      type="button"
                      onClick={() => {
                        const prevStyle = prevAppliedArtStyleRef.current;
                        const knownPrompts = allArtStyles.map((s) => s.prompt);
                        updateProject((p) => ({
                          ...p,
                          plan: applyArtStyleChangeToPlan(
                            p.plan,
                            p.plan.artStyle,
                            knownPrompts,
                            prevStyle,
                          ),
                        }));
                        prevAppliedArtStyleRef.current = plan.artStyle;
                        setToast('현재 화풍을 모든 에셋·장면 프롬프트에 반영했습니다.');
                      }}
                      className="px-2.5 py-0.5 rounded-md bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-xs font-medium text-indigo-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Palette className="w-3 h-3" />
                      기존 프롬프트에 화풍 반영
                    </button>
                  )}
                  {isCustomUnregisteredPrompt &&
                    !registerFormOpen &&
                    dismissedCustomPrompt === trimmedArtStyle && (
                      <button
                        type="button"
                        onClick={() => setRegisterFormOpen(true)}
                        className="text-xs font-medium text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        사용자 화풍으로 등록
                      </button>
                    )}
                </div>
              </div>
              <AutoResizeTextarea
                minRows={1}
                value={plan.artStyle}
                placeholder="위 화풍 목록에서 선택하거나 새로운 화풍 프롬프트를 직접 입력하세요."
                onChange={(e) => {
                  setArtStyleEditedByUser(true);
                  updateProject((p) => ({ ...p, plan: { ...p.plan, artStyle: e.target.value } }));
                }}
                onBlur={() => {
                  if (
                    plan.artStyle.trim() &&
                    plan.artStyle.trim() !== prevAppliedArtStyleRef.current.trim()
                  ) {
                    applySelectedArtStyle(plan.artStyle);
                  }
                }}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white font-mono"
              />

              {shouldAskToRegister && (
                <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-indigo-200">
                    새로운 화풍이 입력되었습니다. &lsquo;사용자 등록 화풍&rsquo; 목록에 등록할까요?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRegisterFormOpen(true)}
                      className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      화풍 등록하기
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedCustomPrompt(trimmedArtStyle)}
                      className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
                    >
                      이번만 사용
                    </button>
                  </div>
                </div>
              )}

              {isCustomUnregisteredPrompt && registerFormOpen && (
                <div className="rounded-xl bg-zinc-950 border border-indigo-500/40 p-3 space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">화풍 이름</label>
                      <input
                        type="text"
                        autoFocus
                        value={customStyleNameDraft}
                        onChange={(e) => setCustomStyleNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && customStyleNameDraft.trim()) {
                            e.preventDefault();
                            void handleRegisterCustomArtStyle();
                          }
                        }}
                        placeholder="예: 모던 라인아트 일러스트"
                        className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">화풍 설명 (선택)</label>
                      <input
                        type="text"
                        value={customStyleDescDraft}
                        onChange={(e) => setCustomStyleDescDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && customStyleNameDraft.trim()) {
                            e.preventDefault();
                            void handleRegisterCustomArtStyle();
                          }
                        }}
                        placeholder="예: 깔끔한 흑백 펜선과 포인트 컬러"
                        className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRegisterFormOpen(false)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={!customStyleNameDraft.trim()}
                      onClick={() => void handleRegisterCustomArtStyle()}
                      className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                    >
                      등록
                    </button>
                  </div>
                </div>
              )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Overview & Title */}
      {plan.scenes.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-3">
            <div className="text-sm font-semibold text-zinc-300">기획 요약 & 오프닝 훅</div>
            <input
              type="text"
              value={plan.selectedTitle}
              onChange={(e) =>
                updateProject((p) => ({
                  ...p,
                  plan: { ...p.plan, selectedTitle: e.target.value },
                  upload: { ...p.upload, title: e.target.value },
                }))
              }
              placeholder="선택된 제목"
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm font-semibold text-white"
            />
            {plan.titleCandidates.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {plan.titleCandidates.map((cand, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        plan: { ...p.plan, selectedTitle: cand },
                        upload: { ...p.upload, title: cand },
                      }))
                    }
                    className={`px-2.5 py-1 rounded-full text-xs border cursor-pointer ${
                      plan.selectedTitle === cand
                        ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {cand}
                  </button>
                ))}
              </div>
            )}
            <div className="text-sm text-zinc-200 bg-zinc-950 p-3 rounded-lg border border-zinc-800/80">
              <span className="text-amber-400 font-semibold">훅(Hook): </span>
              {plan.hook || '미지정'}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
            <div className="text-sm font-semibold text-zinc-300">기본 TTS 보이스 (선택)</div>
            <select
              value={selectedVoice}
              onChange={(e) => setSelectedVoice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
            >
              {GEMINI_TTS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-zinc-500 leading-relaxed">
              전체 씬의 기본 TTS 음성이며, 아래 각 씬에서 씬별로 다른 보이스를 개별 지정해 생성할 수도 있습니다.
            </p>
          </div>
        </div>
      )}

      {/* Consistency Asset Sheets (Characters / Locations / Props) */}
      <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <UserCircle2 className="w-4 h-4 text-pink-400" />
              일관성 에셋 시트 — 캐릭터 · 공간 · 소품 ({plan.characters.length})
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              캐릭터·주요 공간·핵심 소품 시트를 먼저 생성해 두면, 각 장면 이미지 생성 시 참조 이미지로 자동 연결되어 일관성이 크게 높아집니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  category: 'character' as ConsistencyAssetCategory,
                  label: '캐릭터 추가',
                  defaultName: '캐릭터',
                  defaultPrompt:
                    'character turnaround reference sheet showing only the character from multiple angles (front, side, three-quarter, back views) with varied facial expressions and poses, isolated on plain solid white background, no background, no scenery',
                  icon: <UserCircle2 className="w-3.5 h-3.5 text-pink-300" />,
                },
                {
                  category: 'location' as ConsistencyAssetCategory,
                  label: '공간 추가',
                  defaultName: '주요 공간',
                  defaultPrompt: 'establishing environment reference sheet, empty scene without people',
                  icon: <MapPin className="w-3.5 h-3.5 text-emerald-300" />,
                },
                {
                  category: 'prop' as ConsistencyAssetCategory,
                  label: '소품 추가',
                  defaultName: '핵심 소품',
                  defaultPrompt:
                    'isolated prop design turnaround sheet showing only the object from multiple angles (front, side, three-quarter, detail views) on plain solid white background, no background, no scenery, no people',
                  icon: <Package className="w-3.5 h-3.5 text-amber-300" />,
                },
              ]
            ).map((btn) => (
              <button
                key={btn.category}
                type="button"
                onClick={() =>
                  updateProject((p) => {
                    const countInCategory =
                      p.plan.characters.filter(
                        (item) => getConsistencyAssetCategory(item) === btn.category,
                      ).length + 1;
                    return {
                      ...p,
                      plan: {
                        ...p.plan,
                        characters: [
                          ...p.plan.characters,
                          {
                            id: uuidv4(),
                            category: btn.category,
                            name: `${btn.defaultName} ${countInCategory}`,
                            description: '',
                            visualPrompt: p.plan.artStyle.trim()
                              ? `${p.plan.artStyle.trim()}, ${btn.defaultPrompt}`
                              : btn.defaultPrompt,
                            visualPromptKo: '',
                            status: 'pending',
                          },
                        ],
                      },
                    };
                  })
                }
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {btn.icon}
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {plan.characters.map((char) => {
            const assetCategory = getConsistencyAssetCategory(char);
            const assetLabel = getConsistencyAssetLabel(assetCategory);
            const badgeClass =
              assetCategory === 'location'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : assetCategory === 'prop'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-pink-500/15 border-pink-500/40 text-pink-300';
            return (
              <div
                key={char.id}
                className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={assetCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value as ConsistencyAssetCategory;
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          characters: p.plan.characters.map((c) =>
                            c.id === char.id ? { ...c, category: nextCat } : c,
                          ),
                        },
                      }));
                    }}
                    title="에셋 종류"
                    className={`px-2 py-1 rounded-md border text-xs font-semibold cursor-pointer shrink-0 ${badgeClass}`}
                  >
                    <option value="character">캐릭터</option>
                    <option value="location">공간</option>
                    <option value="prop">소품</option>
                  </select>
                  <input
                    type="text"
                    value={char.name}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          characters: p.plan.characters.map((c) =>
                            c.id === char.id ? { ...c, name: e.target.value } : c,
                          ),
                        },
                      }))
                    }
                    className="flex-1 min-w-0 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 text-sm font-semibold text-white"
                  />
                  <button
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          characters: p.plan.characters.filter((c) => c.id !== char.id),
                          scenes: p.plan.scenes.map((sc) => ({
                            ...sc,
                            characterIds: sc.characterIds.filter((id) => id !== char.id),
                          })),
                        },
                      }))
                    }
                    className="p-1 text-zinc-500 hover:text-red-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <AutoResizeTextarea
                  minRows={1}
                  value={char.description}
                  onChange={(e) =>
                    updateProject((p) => ({
                      ...p,
                      plan: {
                        ...p.plan,
                        characters: p.plan.characters.map((c) =>
                          c.id === char.id ? { ...c, description: e.target.value } : c,
                        ),
                      },
                    }))
                  }
                  placeholder={`${assetLabel} 설명 (한국어)`}
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-sm text-zinc-300"
                />
                {(() => {
                  const charKey = `char:${char.id}`;
                  const isTranslating = translatingKey === charKey;
                  const isDirty = Boolean(dirtyPromptKeys[charKey]);
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs text-zinc-400">
                          {assetLabel} 시트 프롬프트 (한글)
                        </label>
                        <button
                          type="button"
                          disabled={isTranslating || !(char.visualPromptKo ?? '').trim()}
                          onClick={() =>
                            void handleTranslatePrompt({
                              key: charKey,
                              koreanText: char.visualPromptKo ?? '',
                              currentEnglishPrompt: char.visualPrompt,
                              kind: assetCategory,
                              targetId: char.id,
                            })
                          }
                          className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium cursor-pointer disabled:opacity-40 transition ${
                            isDirty
                              ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                              : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                          }`}
                        >
                          {isTranslating ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              번역 중...
                            </>
                          ) : (
                            <>
                              <Languages className="w-3 h-3" />
                              {isDirty ? '완료 · 영문 번역' : '영문 번역'}
                            </>
                          )}
                        </button>
                      </div>
                      <AutoResizeTextarea
                        minRows={2}
                        value={char.visualPromptKo ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDirtyPromptKeys((prev) => ({ ...prev, [charKey]: true }));
                          updateProject((p) => ({
                            ...p,
                            plan: {
                              ...p.plan,
                              characters: p.plan.characters.map((c) =>
                                c.id === char.id ? { ...c, visualPromptKo: val } : c,
                              ),
                            },
                          }));
                        }}
                        placeholder={`${assetLabel} 시트 한글 프롬프트 (수정 후 완료 · 영문 번역 버튼을 누르면 아래 영문 프롬프트에 반영됩니다)`}
                        className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
                      />
                    </div>
                  );
                })()}
                <div className="space-y-1">
                  <label className="block text-xs text-zinc-500">
                    {assetLabel} 시트 프롬프트 (영문)
                  </label>
                  <AutoResizeTextarea
                    minRows={3}
                    value={char.visualPrompt}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          characters: p.plan.characters.map((c) =>
                            c.id === char.id ? { ...c, visualPrompt: e.target.value } : c,
                          ),
                        },
                      }))
                    }
                    placeholder={`${assetLabel} 시트 영문 프롬프트`}
                    className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-indigo-200 font-mono"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scene Storyboard */}
      <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Clapperboard className="w-4 h-4 text-emerald-400" />
            씬별 스토리보드 ({plan.scenes.length}개 장면)
          </h3>
          <button
            onClick={() =>
              updateProject((p) => ({
                ...p,
                plan: {
                  ...p.plan,
                  scenes: [
                    ...p.plan.scenes,
                    {
                      id: uuidv4(),
                      index: p.plan.scenes.length + 1,
                      title: `새 장면 ${p.plan.scenes.length + 1}`,
                      narration: '',
                      cameraMovement: 'Smooth slow push-in',
                      durationSec: 5,
                      characterIds: p.plan.characters[0] ? [p.plan.characters[0].id] : [],
                      imagePrompt: `${p.plan.artStyle}, cinematic scene`,
                      imagePromptKo: '',
                      videoPrompt: 'Natural subtle motion and camera push-in',
                      videoPromptKo: '',
                      bgmMood: 'Upbeat',
                      imageStatus: 'pending',
                      videoStatus: 'pending',
                    },
                  ],
                },
              }))
            }
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
          >
            <Plus className="w-4 h-4" />씬 추가
          </button>
        </div>

        <div className="space-y-3">
          {plan.scenes.map((scene) => {
            const sceneNarrationStyle = resolveSceneNarrationStyle(scene, plan);
            const isSceneDialogue = includeNarration && sceneNarrationStyle === 'dialogue';
            return (
            <div
              key={scene.id}
              className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1">
                  <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-sm font-bold">
                    씬 {scene.index}
                  </span>
                  <input
                    type="text"
                    value={scene.title}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          scenes: p.plan.scenes.map((sc) =>
                            sc.id === scene.id ? { ...sc, title: e.target.value } : sc,
                          ),
                        },
                      }))
                    }
                    className="flex-1 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 text-sm font-semibold text-white"
                  />
                  <input
                    type="number"
                    min={2}
                    max={15}
                    value={scene.durationSec}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          scenes: p.plan.scenes.map((sc) =>
                            sc.id === scene.id
                              ? { ...sc, durationSec: Number(e.target.value) || 5 }
                              : sc,
                          ),
                        },
                      }))
                    }
                    className="w-16 px-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-sm text-center text-white"
                    title="예상 길이(초)"
                  />
                  <span className="text-xs text-zinc-500">초</span>
                </div>

                <div className="flex items-center gap-2">
                  {includeNarration && (
                    <div
                      className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 shrink-0"
                      title="장면별 내레이션 종류 선택"
                    >
                      {NARRATION_STYLE_OPTIONS.map((opt) => {
                        const active = sceneNarrationStyle === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              updateProject((p) => ({
                                ...p,
                                plan: {
                                  ...p.plan,
                                  scenes: p.plan.scenes.map((sc) =>
                                    sc.id === scene.id
                                      ? { ...sc, narrationStyle: opt.id }
                                      : sc,
                                  ),
                                },
                              }))
                            }
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                              active
                                ? opt.id === 'dialogue'
                                  ? 'bg-violet-600 text-white'
                                  : 'bg-indigo-600 text-white'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {opt.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {isSceneDialogue ? (
                    <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/35 text-xs font-medium text-violet-200 shrink-0">
                      영상 변환 프롬프트에 대사 포함
                    </span>
                  ) : (
                    <>
                      <select
                        value={scene.ttsVoice || ''}
                        onChange={(e) => {
                          const nextVoice = e.target.value || undefined;
                          updateProject((p) => ({
                            ...p,
                            plan: {
                              ...p.plan,
                              scenes: p.plan.scenes.map((sc) =>
                                sc.id === scene.id ? { ...sc, ttsVoice: nextVoice } : sc,
                              ),
                            },
                          }));
                        }}
                        title="씬별 TTS 보이스 선택"
                        className={`max-w-[175px] px-2 py-1 rounded-lg bg-zinc-900 border text-xs cursor-pointer truncate ${
                          scene.ttsVoice
                            ? 'border-indigo-500/60 text-indigo-200'
                            : 'border-zinc-700 text-zinc-300'
                        }`}
                      >
                        <option value="">기본 ({selectedVoice})</option>
                        {GEMINI_TTS_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() =>
                          void handleGenerateSceneTts(
                            scene.id,
                            scene.narration,
                            scene.index,
                            scene.ttsVoice,
                          )
                        }
                        disabled={ttsLoadingSceneId === scene.id || !scene.narration.trim()}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-indigo-600/40 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer shrink-0"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        {ttsLoadingSceneId === scene.id ? 'TTS 생성 중...' : '자체 TTS 생성'}
                      </button>
                    </>
                  )}
                  <button
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          scenes: p.plan.scenes
                            .filter((sc) => sc.id !== scene.id)
                            .map((sc, i) => ({ ...sc, index: i + 1 })),
                        },
                      }))
                    }
                    className="p-1 text-zinc-500 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {plan.characters.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-medium text-zinc-500 mr-1">
                    참조 에셋:
                  </span>
                  {plan.characters.map((asset) => {
                    const cat = getConsistencyAssetCategory(asset);
                    const isLinked = scene.characterIds.includes(asset.id);
                    const activeColor =
                      cat === 'location'
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                        : cat === 'prop'
                          ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                          : 'bg-pink-500/20 border-pink-500/50 text-pink-200';
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          updateProject((p) => ({
                            ...p,
                            plan: {
                              ...p.plan,
                              scenes: p.plan.scenes.map((sc) =>
                                sc.id === scene.id
                                  ? {
                                      ...sc,
                                      characterIds: isLinked
                                        ? sc.characterIds.filter((id) => id !== asset.id)
                                        : [...sc.characterIds, asset.id],
                                    }
                                  : sc,
                              ),
                            },
                          }))
                        }
                        className={`px-2 py-0.5 rounded-full text-[11px] border transition cursor-pointer flex items-center gap-1 ${
                          isLinked
                            ? activeColor
                            : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300'
                        }`}
                      >
                        <span className="opacity-75">[{getConsistencyAssetLabel(cat)}]</span>
                        <span>{asset.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs text-zinc-500">
                      {includeNarration
                        ? isSceneDialogue
                          ? `인물 대사 (${narrationLanguageMeta.label}) · 영상 포함`
                          : `설명용 내레이션 (${narrationLanguageMeta.label}) · TTS`
                        : '대사 / 내레이션 (미포함 설정)'}
                    </label>
                    {(scene.ttsDurationSec || scene.narration.trim()) && (
                      <span
                        className={`text-xs font-mono ${
                          (scene.ttsDurationSec ?? estimateKoreanTtsDurationSec(scene.narration)) >
                          scene.durationSec + 0.5
                            ? 'text-amber-400'
                            : 'text-zinc-400'
                        }`}
                      >
                        {scene.ttsDurationSec
                          ? `TTS ${scene.ttsDurationSec.toFixed(1)}초`
                          : `예상 ${estimateKoreanTtsDurationSec(scene.narration).toFixed(1)}초`}{' '}
                        / 장면 {scene.durationSec}초
                      </span>
                    )}
                  </div>
                  <AutoResizeTextarea
                    minRows={3}
                    value={scene.narration}
                    onChange={(e) =>
                      updateProject((p) => ({
                        ...p,
                        plan: {
                          ...p.plan,
                          scenes: p.plan.scenes.map((sc) =>
                            sc.id === scene.id ? { ...sc, narration: e.target.value } : sc,
                          ),
                        },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-sm text-white"
                  />
                  {scene.ttsAudioPath && (
                    <audio
                      controls
                      src={toMediaUrl(scene.ttsAudioPath)}
                      className="w-full h-7 mt-1"
                    />
                  )}
                </div>
                <div className="space-y-1.5">
                  {(() => {
                    const imgKey = `scene-img:${scene.id}`;
                    const isTranslating = translatingKey === imgKey;
                    const isDirty = Boolean(dirtyPromptKeys[imgKey]);
                    return (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs text-zinc-400">
                            장면 키프레임 프롬프트 (한글)
                          </label>
                          <button
                            type="button"
                            disabled={isTranslating || !(scene.imagePromptKo ?? '').trim()}
                            onClick={() =>
                              void handleTranslatePrompt({
                                key: imgKey,
                                koreanText: scene.imagePromptKo ?? '',
                                currentEnglishPrompt: scene.imagePrompt,
                                kind: 'scene_image',
                                targetId: scene.id,
                              })
                            }
                            className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium cursor-pointer disabled:opacity-40 transition ${
                              isDirty
                                ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                                : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                            }`}
                          >
                            {isTranslating ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                번역 중...
                              </>
                            ) : (
                              <>
                                <Languages className="w-3 h-3" />
                                {isDirty ? '완료 · 영문 번역' : '영문 번역'}
                              </>
                            )}
                          </button>
                        </div>
                        <AutoResizeTextarea
                          minRows={2}
                          value={scene.imagePromptKo ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDirtyPromptKeys((prev) => ({ ...prev, [imgKey]: true }));
                            updateProject((p) => ({
                              ...p,
                              plan: {
                                ...p.plan,
                                scenes: p.plan.scenes.map((sc) =>
                                  sc.id === scene.id ? { ...sc, imagePromptKo: val } : sc,
                                ),
                              },
                            }));
                          }}
                          placeholder="장면 키프레임 한글 프롬프트"
                          className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
                        />
                      </div>
                    );
                  })()}
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">
                      장면 키프레임 프롬프트 (영문)
                    </label>
                    <AutoResizeTextarea
                      minRows={3}
                      value={scene.imagePrompt}
                      onChange={(e) =>
                        updateProject((p) => ({
                          ...p,
                          plan: {
                            ...p.plan,
                            scenes: p.plan.scenes.map((sc) =>
                              sc.id === scene.id ? { ...sc, imagePrompt: e.target.value } : sc,
                            ),
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-emerald-200 font-mono"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  {(() => {
                    const vidKey = `scene-vid:${scene.id}`;
                    const isTranslating = translatingKey === vidKey;
                    const isDirty = Boolean(dirtyPromptKeys[vidKey]);
                    return (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs text-zinc-400">
                            영상 모션 프롬프트 (한글)
                          </label>
                          <button
                            type="button"
                            disabled={isTranslating || !(scene.videoPromptKo ?? '').trim()}
                            onClick={() =>
                              void handleTranslatePrompt({
                                key: vidKey,
                                koreanText: scene.videoPromptKo ?? '',
                                currentEnglishPrompt: scene.videoPrompt,
                                kind: 'scene_video',
                                targetId: scene.id,
                              })
                            }
                            className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium cursor-pointer disabled:opacity-40 transition ${
                              isDirty
                                ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                                : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                            }`}
                          >
                            {isTranslating ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                번역 중...
                              </>
                            ) : (
                              <>
                                <Languages className="w-3 h-3" />
                                {isDirty ? '완료 · 영문 번역' : '영문 번역'}
                              </>
                            )}
                          </button>
                        </div>
                        <AutoResizeTextarea
                          minRows={2}
                          value={scene.videoPromptKo ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDirtyPromptKeys((prev) => ({ ...prev, [vidKey]: true }));
                            updateProject((p) => ({
                              ...p,
                              plan: {
                                ...p.plan,
                                scenes: p.plan.scenes.map((sc) =>
                                  sc.id === scene.id ? { ...sc, videoPromptKo: val } : sc,
                                ),
                              },
                            }));
                          }}
                          placeholder="영상 모션 한글 프롬프트"
                          className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
                        />
                      </div>
                    );
                  })()}
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">
                      영상 모션 프롬프트 (영문)
                    </label>
                    <AutoResizeTextarea
                      minRows={3}
                      value={scene.videoPrompt}
                      onChange={(e) =>
                        updateProject((p) => ({
                          ...p,
                          plan: {
                            ...p.plan,
                            scenes: p.plan.scenes.map((sc) =>
                              sc.id === scene.id ? { ...sc, videoPrompt: e.target.value } : sc,
                            ),
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-sky-200 font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      </div>

      {/* Footer Next */}
      <div className="flex justify-end pb-4">
        <button
          onClick={() => setStep('generator')}
          className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-base font-bold text-white flex items-center gap-2 cursor-pointer shadow-lg shadow-indigo-500/20"
        >
          2단계: AI 이미지 & 영상 생성으로 이동
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Enlarged Art Style Preview Lightbox */}
      {resetConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setResetConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-plan-modal-title"
        >
          <div
            className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3 border-b border-zinc-800/90">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0 mt-0.5">
                  <RotateCcw className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h3
                    id="reset-plan-modal-title"
                    className="text-base font-bold text-white"
                  >
                    기획 내용을 초기화할까요?
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    입력한 설정은 그대로 두고, 생성된 기획 결과만 깔끔하게 비웁니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                aria-label="닫기"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-4 space-y-3">
              <div className="p-3.5 rounded-xl bg-emerald-500/8 border border-emerald-500/25 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <Check className="w-3.5 h-3.5" />
                  그대로 유지되는 항목
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  주제 · 화풍 · 영상 길이 · 장면 수 · 톤앤매너 · 내레이션 설정 · 추가 기획 요청
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-500/8 border border-rose-500/25 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
                  <Trash2 className="w-3.5 h-3.5" />
                  초기화되는 기획 내용
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <span className="px-2 py-0.5 rounded-md bg-zinc-950/70 border border-rose-500/20 text-[11px] text-zinc-300">
                    제목 · 후킹 · 요약
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-zinc-950/70 border border-rose-500/20 text-[11px] text-zinc-300">
                    에셋 시트{plan.characters.length > 0 ? ` (${plan.characters.length}개)` : ''}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-zinc-950/70 border border-rose-500/20 text-[11px] text-zinc-300">
                    씬 스토리보드{plan.scenes.length > 0 ? ` (${plan.scenes.length}개)` : ''}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-zinc-950/70 border border-rose-500/20 text-[11px] text-zinc-300">
                    썸네일 기획 · 유튜브 메타
                  </span>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-zinc-950/60 border-t border-zinc-800/90 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200 cursor-pointer transition"
              >
                취소
              </button>
              <button
                type="button"
                onClick={confirmResetPlan}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-bold text-white flex items-center gap-1.5 shadow-lg shadow-rose-600/20 cursor-pointer transition"
              >
                <RotateCcw className="w-4 h-4" />
                기획 초기화
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomedStyle && (
        <div
          onClick={handleZoomedBackdropClick(() => setZoomedStyle(null))}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div
            {...zoomedModalDragProps}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-5xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col ${
              isZoomedModalDragging ? 'select-none cursor-grabbing' : ''
            }`}
          >
            <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-white">{zoomedStyle.name}</h3>
                <p className="text-sm text-zinc-400">{zoomedStyle.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setZoomedStyle(null)}
                className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                title="닫기 (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative bg-black flex items-center justify-center p-4 min-h-[320px]">
              {previewLoadingStyleId === zoomedStyle.id &&
              flowLivePreview &&
              flowLivePreview.stage === 'style-preview' &&
              flowLivePreview.itemId === zoomedStyle.id ? (
                <div className="relative w-full flex items-center justify-center">
                  <img
                    src={`${toMediaUrl(flowLivePreview.path)}&v=${flowLivePreview.ts}`}
                    alt={`${zoomedStyle.name} 실시간 브라우저 화면`}
                    className="max-h-[72vh] w-full object-contain rounded-lg"
                  />
                  <span className="z-30 absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 pointer-events-none">
                    <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
                    브라우저 실시간
                  </span>
                </div>
              ) : previewLoadingStyleId === zoomedStyle.id ? (
                <div className="flex flex-col items-center gap-2 text-sm text-indigo-200 py-24">
                  <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
                  <span>화풍 미리보기 이미지 다시 생성 중...</span>
                </div>
              ) : artStylePreviews[zoomedStyle.id] ? (
                <img
                  src={toMediaUrl(artStylePreviews[zoomedStyle.id])}
                  alt={zoomedStyle.name}
                  className="max-h-[72vh] w-full object-contain rounded-lg"
                />
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-950/70 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-zinc-400 font-mono flex-1 min-w-[200px] truncate">
                {zoomedStyle.prompt}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleImportStylePreview(zoomedStyle)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200 cursor-pointer"
                >
                  내 파일 등록
                </button>
                <button
                  type="button"
                  disabled={previewLoadingStyleId === zoomedStyle.id}
                  onClick={() => void handleGenerateStylePreview(zoomedStyle)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-sm font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  재생성
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setArtStyleEditedByUser(false);
                    applySelectedArtStyle(zoomedStyle.prompt);
                    setZoomedStyle(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  이 화풍 선택
                </button>
                <button
                  type="button"
                  onClick={() => setZoomedStyle(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-300 cursor-pointer"
                >
                  닫기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
