import React, { useEffect, useState } from 'react';
import {
  Play,
  RotateCcw,
  Square,
  Upload,
  Globe,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  XCircle,
  Terminal,
  Download,
  Copy,
  Sparkles,
  Maximize2,
  X,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  FlowImageModel,
  FlowVideoModel,
  FlowVideoResolution,
  ImageGenerationProvider,
  MediaFileMetadata,
  VideoGenerationProvider,
  WebAiProvider,
} from '../../shared/types';
import {
  FLOW_IMAGE_MODELS,
  FLOW_VIDEO_DURATIONS,
  FLOW_VIDEO_MODELS,
  FLOW_VIDEO_RESOLUTIONS,
} from '../../shared/presets';
import {
  buildAssetFilename,
  buildGenerationModelTag,
  getConsistencyAssetCategory,
  getConsistencyAssetLabel,
} from '../../shared/projectUtils';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { useDraggableModal } from '../utils/useDraggableModal';
import { EgoProfileSelector } from './EgoProfileSelector';

function toWebProviderFromImage(p: ImageGenerationProvider): WebAiProvider {
  return p === 'browser-muse' ? 'muse-ai' : 'google-flow';
}

function toWebProviderFromVideo(p: VideoGenerationProvider): WebAiProvider {
  return p === 'browser-muse' ? 'muse-ai' : 'google-flow';
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatBitrate(bps?: number): string {
  if (!bps || bps <= 0) return '-';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} kbps`;
  return `${bps} bps`;
}

function formatRuntime(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '-';
  if (sec < 60) return `${sec.toFixed(2)}초`;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}분 ${s}초`;
}

export const GeneratorView: React.FC = () => {
  const {
    project,
    settings,
    diagnostics,
    flowRunning,
    flowPausedForUser,
    flowStatusText,
    flowLogs,
    flowLivePreview,
    setFlowRunning,
    clearFlowLogs,
    syncGeneratedClipsToTimeline,
    syncProjectMediaSources,
    updateProject,
    updateSettings,
    setSettingsOpen,
    setStep,
    setToast,
  } = useAppStore();

  const [pausedInfo, setPausedInfo] = useState<{
    stage: 'characters' | 'scenes' | 'videos';
    targetIds?: string[];
    revisionPrompt?: string;
    useCurrentImageAsRef?: boolean;
  } | null>(null);
  const [revisionTarget, setRevisionTarget] = useState<{
    stage: 'characters' | 'scenes';
    itemId: string;
  } | null>(null);
  const [revisionPromptDraft, setRevisionPromptDraft] = useState('');
  const [revisionUseCurrentRef, setRevisionUseCurrentRef] = useState(true);
  const [flowBlockedMessage, setFlowBlockedMessage] = useState<string | null>(null);
  const [pendingFlowPick, setPendingFlowPick] = useState<{
    kind: 'character' | 'scene' | 'video';
    itemId: string;
    label: string;
  } | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [previewMedia, setPreviewMedia] = useState<{
    kind: 'image' | 'video';
    src: string;
    filePath?: string;
    title: string;
    subtitle?: string;
    liveTarget?: { stage: 'characters' | 'scenes' | 'videos'; itemId: string };
  } | null>(null);
  const [previewMetadata, setPreviewMetadata] = useState<MediaFileMetadata | null>(null);
  const [previewMetaLoading, setPreviewMetaLoading] = useState(false);
  const [fallbackDims, setFallbackDims] = useState<{ width: number; height: number } | null>(null);
  const [brokenVideoMap, setBrokenVideoMap] = useState<Record<string, string>>({});
  const { dragProps, isDragging, handleBackdropClick } = useDraggableModal(Boolean(previewMedia));

  useEffect(() => {
    if (!previewMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewMedia(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewMedia]);

  useEffect(() => {
    setPreviewMetadata(null);
    setFallbackDims(null);
    const fp = previewMedia?.filePath;
    if (!fp || previewMedia?.liveTarget) {
      setPreviewMetaLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewMetaLoading(true);
    window.flowcut
      .inspectMedia(fp)
      .then((meta) => {
        if (!cancelled) setPreviewMetadata(meta);
      })
      .catch(() => {
        if (!cancelled) setPreviewMetadata(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewMetaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewMedia?.filePath, previewMedia?.liveTarget]);

  if (!project) return null;

  const imageProvider: ImageGenerationProvider = settings?.imageProvider ?? 'browser-flow';
  const videoProvider: VideoGenerationProvider = settings?.videoProvider ?? 'browser-flow';
  const missingSceneImageIds = project.plan.scenes
    .filter((sc) => !sc.imagePath)
    .map((sc) => sc.id);
  const missingSceneVideoIds = project.plan.scenes
    .filter((sc) => !sc.clipPath)
    .map((sc) => sc.id);

  const clearStaleRunningStatuses = () => {
    updateProject((p) => {
      const hasRunning =
        p.plan.characters.some((c) => c.status === 'running') ||
        p.plan.scenes.some((sc) => sc.imageStatus === 'running' || sc.videoStatus === 'running');
      if (!hasRunning) return p;
      return {
        ...p,
        plan: {
          ...p.plan,
          characters: p.plan.characters.map((c) =>
            c.status === 'running'
              ? { ...c, status: c.assetPath ? 'completed' : 'pending' }
              : c,
          ),
          scenes: p.plan.scenes.map((sc) => ({
            ...sc,
            imageStatus:
              sc.imageStatus === 'running'
                ? sc.imagePath
                  ? 'completed'
                  : 'pending'
                : sc.imageStatus,
            videoStatus:
              sc.videoStatus === 'running'
                ? sc.clipPath
                  ? 'completed'
                  : 'pending'
                : sc.videoStatus,
          })),
        },
      };
    });
  };

  const runStage = async (
    stage: 'characters' | 'scenes' | 'videos',
    targetIds?: string[],
    resumeFromUser = false,
    revisionOptions?: { revisionPrompt?: string; useCurrentImageAsRef?: boolean },
  ) => {
    const usesBrowser =
      stage === 'videos'
        ? videoProvider === 'browser-flow' || videoProvider === 'browser-muse'
        : imageProvider === 'browser-flow' || imageProvider === 'browser-muse';

    if (usesBrowser && !diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 환경 설정에서 경로를 확인해주세요.');
      return;
    }

    const usesMuseCli =
      stage === 'videos' ? videoProvider === 'cli-muse' : imageProvider === 'cli-muse';
    if (usesMuseCli) {
      if (!diagnostics?.museCli?.found) {
        setToast('muse-cli가 감지되지 않았습니다. 환경 설정에서 Muse CLI 상태를 확인해주세요.');
        setSettingsOpen(true);
        return;
      }
      if (!diagnostics?.museCli?.hasCookies) {
        setToast(
          'Muse CLI 로그인 쿠키가 없습니다. 설정에서 [브라우저에서 로그인 가져오기] 또는 hatch_sess 쿠키를 입력해주세요.',
        );
        setSettingsOpen(true);
        return;
      }
    }

    if (
      ((stage !== 'videos' && imageProvider === 'gemini-api') ||
        (stage === 'videos' && videoProvider === 'gemini-api')) &&
      !settings?.hasGeminiApiKey
    ) {
      setToast('유료 Google API 키를 입력하거나 Google Flow를 선택하세요.');
      setSettingsOpen(true);
      return;
    }

    setPausedInfo({
      stage,
      targetIds,
      revisionPrompt: revisionOptions?.revisionPrompt,
      useCurrentImageAsRef: revisionOptions?.useCurrentImageAsRef,
    });
    setFlowBlockedMessage(null);
    if (usesMuseCli) {
      clearFlowLogs();
    }
    setFlowRunning(true, false, usesMuseCli ? 'Muse CLI로 생성 중...' : '작업 준비 중...');
    try {
      const res = await window.flowcut.runWebAiStage({
        project,
        stage,
        targetIds,
        imageProvider,
        videoProvider,
        resumeFromUser,
        revisionPrompt: revisionOptions?.revisionPrompt,
        useCurrentImageAsRef: revisionOptions?.useCurrentImageAsRef,
      });

      if (
        (typeof res.taskSpaceId === 'number' && res.provider) ||
        res.flowProjectUrl ||
        res.museChatUrl ||
        res.museCliThreadId
      ) {
        const tsId = res.taskSpaceId;
        const prov = res.provider;
        const nextFlowProjectUrl = res.flowProjectUrl;
        const nextMuseChatUrl = res.museChatUrl;
        const nextMuseCliThreadId = res.museCliThreadId;
        updateProject((p) => ({
          ...p,
          flowTaskSpaceId: prov === 'google-flow' && typeof tsId === 'number' ? tsId : p.flowTaskSpaceId,
          flowProjectUrl: nextFlowProjectUrl ?? p.flowProjectUrl,
          museChatUrl: nextMuseChatUrl ?? p.museChatUrl,
          museCliThreadId: nextMuseCliThreadId ?? p.museCliThreadId,
          providerTaskSpaceIds:
            prov && typeof tsId === 'number'
              ? { ...(p.providerTaskSpaceIds ?? {}), [prov]: tsId }
              : p.providerTaskSpaceIds,
        }));
      }

      if (res.errorCode === 'flow_activity_blocked') {
        const msg =
          res.errorMessage ||
          'Google Flow에서 연속 생성 시도로 인해 생성이 거부되었으나 안심하시고 잠시 후 다시 시도하여 보세요.';
        clearStaleRunningStatuses();
        setFlowRunning(false, false, msg);
        setFlowBlockedMessage(msg);
        setPausedInfo(null);
        setToast(msg);
        return false;
      }

      if (!res.pausedForUser) {
        clearStaleRunningStatuses();
        setFlowRunning(false, false, '작업이 완료되었습니다.');
        setPausedInfo(null);
      }
      return !res.pausedForUser;
    } catch (err) {
      clearStaleRunningStatuses();
      setFlowRunning(false, false, err instanceof Error ? err.message : String(err));
      setToast(`실행 오류: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  const runFullPipeline = async () => {
    if (project.plan.characters.length > 0) {
      const okChars = await runStage('characters');
      if (!okChars || useAppStore.getState().flowPausedForUser) return;
    }
    const okScenes = await runStage('scenes');
    if (!okScenes || useAppStore.getState().flowPausedForUser) return;
    const okVideos = await runStage('videos');
    if (!okVideos) return;
    syncGeneratedClipsToTimeline();
  };

  const handleOpenWebAi = async (provider: WebAiProvider) => {
    if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 설정에서 경로를 확인해주세요.');
      return;
    }
    try {
      setFlowRunning(true, false, 'Ego 브라우저 여는 중...');
      const spaceId = await window.flowcut.openWebAiWorkspace({ project, provider });
      if (typeof spaceId === 'number') {
        updateProject((p) => ({
          ...p,
          flowTaskSpaceId: provider === 'google-flow' ? spaceId : p.flowTaskSpaceId,
          providerTaskSpaceIds: { ...(p.providerTaskSpaceIds ?? {}), [provider]: spaceId },
        }));
      }
      setFlowRunning(false, false, '브라우저 창이 열렸습니다. 로그인 후 생성 화면을 준비해 주세요.');
    } catch (err) {
      setFlowRunning(false, false, '');
      setToast(`브라우저 열기 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSwitchGoogleAccount = async (provider: 'google-flow' | 'gemini-web') => {
    if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다. 설정에서 경로를 확인해주세요.');
      return;
    }
    try {
      setFlowRunning(true, false, 'Google 계정 선택 화면 여는 중...');
      const spaceId = await window.flowcut.openWebAiWorkspace({
        project,
        provider,
        switchAccount: true,
      });
      updateProject((p) => ({
        ...p,
        flowTaskSpaceId:
          provider === 'google-flow' && typeof spaceId === 'number' ? spaceId : p.flowTaskSpaceId,
        flowProjectUrl: provider === 'google-flow' ? undefined : p.flowProjectUrl,
        providerTaskSpaceIds:
          typeof spaceId === 'number'
            ? { ...(p.providerTaskSpaceIds ?? {}), [provider]: spaceId }
            : p.providerTaskSpaceIds,
      }));
      setFlowBlockedMessage(null);
      setFlowRunning(
        false,
        false,
        'Ego 브라우저에서 사용할 Google 계정을 선택해 주세요. 계정 전환 후 다시 생성을 진행할 수 있습니다.',
      );
      setToast('Ego 브라우저에서 사용할 Google 계정을 선택해 주세요.');
    } catch (err) {
      setFlowRunning(false, false, '');
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('EGO_RESTART_CANCELLED')) {
        setToast('Google 계정 변경을 취소했습니다.');
      } else {
        setToast(`계정 변경 창 열기 실패: ${msg}`);
      }
    }
  };

  const handleResume = async () => {
    if (pausedInfo) {
      await runStage(pausedInfo.stage, pausedInfo.targetIds, true, {
        revisionPrompt: pausedInfo.revisionPrompt,
        useCurrentImageAsRef: pausedInfo.useCurrentImageAsRef,
      });
    } else {
      await window.flowcut.resumeFlowAfterUser(project);
      setFlowRunning(false, false, '계속할 준비가 되었습니다.');
    }
  };

  const openMiniRevisionPrompt = (stage: 'characters' | 'scenes', itemId: string) => {
    if (revisionTarget?.stage === stage && revisionTarget.itemId === itemId) {
      setRevisionTarget(null);
      return;
    }
    setRevisionTarget({ stage, itemId });
    setRevisionPromptDraft('');
    setRevisionUseCurrentRef(true);
  };

  const submitMiniRevisionPrompt = async (stage: 'characters' | 'scenes', itemId: string) => {
    const trimmed = revisionPromptDraft.trim();
    const useRef = revisionUseCurrentRef;
    setRevisionTarget(null);
    setRevisionPromptDraft('');
    await runStage(stage, [itemId], false, {
      revisionPrompt: trimmed || undefined,
      useCurrentImageAsRef: useRef,
    });
  };

  const renderMiniRevisionPromptBox = (stage: 'characters' | 'scenes', itemId: string) => {
    if (revisionTarget?.stage !== stage || revisionTarget.itemId !== itemId) {
      return null;
    }
    const hasRevision = revisionPromptDraft.trim().length > 0;
    return (
      <div className="mt-2 p-2.5 rounded-lg bg-zinc-900/95 border border-indigo-500/45 space-y-2 shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-indigo-300">
            수정안 프롬프트 (선택)
          </span>
          <button
            type="button"
            onClick={() => setRevisionTarget(null)}
            className="p-0.5 rounded text-zinc-400 hover:text-white cursor-pointer"
            title="닫기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <textarea
          rows={2}
          autoFocus
          value={revisionPromptDraft}
          onChange={(e) => setRevisionPromptDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void submitMiniRevisionPrompt(stage, itemId);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setRevisionTarget(null);
            }
          }}
          placeholder="수정할 내용을 입력하세요 (예: 표정을 더 밝게, 배경을 노을빛으로... 비워두면 기존 프롬프트로 재생성)"
          className="w-full px-2.5 py-1.5 rounded-md bg-zinc-950 border border-zinc-700 focus:border-indigo-500 focus:outline-none text-xs text-white resize-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={revisionUseCurrentRef}
              onChange={(e) => setRevisionUseCurrentRef(e.target.checked)}
              className="rounded border-zinc-600 bg-zinc-950 text-indigo-500"
            />
            현재 이미지 참조해 수정
          </label>
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => setRevisionTarget(null)}
              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-300 cursor-pointer"
            >
              취소
            </button>
            <button
              type="button"
              disabled={flowRunning || busyItemId === itemId}
              onClick={() => void submitMiniRevisionPrompt(stage, itemId)}
              className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              {hasRevision ? '수정안 반영해 재생성' : '그대로 재생성'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const handleCancel = async () => {
    await window.flowcut.cancelWebAi();
    clearStaleRunningStatuses();
    setFlowRunning(false, false, '사용자에 의해 중지됨');
  };

  const getPickTargetLabel = (kind: 'character' | 'scene' | 'video', itemId: string): string => {
    if (kind === 'character') {
      const c = project.plan.characters.find((x) => x.id === itemId);
      const label = getConsistencyAssetLabel(getConsistencyAssetCategory(c));
      return c ? `${label} '${c.name}' 이미지` : '에셋 이미지';
    }
    const sc = project.plan.scenes.find((x) => x.id === itemId);
    if (!sc) return kind === 'video' ? '장면 영상' : '장면 이미지';
    return kind === 'video' ? `씬 ${sc.index} 영상 클립` : `씬 ${sc.index} 이미지`;
  };

  const buildTargetAssetName = (
    kind: 'character' | 'scene' | 'video',
    itemId: string,
  ): string => {
    if (kind === 'character') {
      const idx = project.plan.characters.findIndex((x) => x.id === itemId);
      const c = idx >= 0 ? project.plan.characters[idx] : undefined;
      return buildAssetFilename({
        kind: 'character',
        index: idx >= 0 ? idx + 1 : undefined,
        label: c?.name,
        ext: 'png',
        modelTag: buildGenerationModelTag('image', imageProvider, settings?.flowImageModel),
      });
    }
    const sc = project.plan.scenes.find((x) => x.id === itemId);
    return buildAssetFilename({
      kind: kind === 'video' ? 'scene_video' : 'scene_image',
      index: sc?.index,
      label: sc?.title,
      ext: kind === 'video' ? 'mp4' : 'png',
      modelTag:
        kind === 'video'
          ? buildGenerationModelTag('video', videoProvider, settings?.flowVideoModel)
          : buildGenerationModelTag('image', imageProvider, settings?.flowImageModel),
    });
  };

  const handleGrabLatest = async (
    kind: 'character' | 'scene' | 'video',
    itemId: string,
    confirmPick = false,
  ) => {
    if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 설치되어 있어야 가져올 수 있습니다.');
      return;
    }

    const provider: WebAiProvider =
      kind === 'video'
        ? toWebProviderFromVideo(videoProvider)
        : toWebProviderFromImage(imageProvider);
    const mode = kind === 'video' ? 'video' : 'image';
    const subdir =
      kind === 'character'
        ? 'assets/characters'
        : kind === 'scene'
          ? 'assets/scenes'
          : 'assets/clips';

    setBusyItemId(itemId);
    try {
      const flowPickStep =
        provider === 'google-flow' ? (confirmPick ? 'confirm' : 'open') : undefined;
      const res = await window.flowcut.grabLatestWebAiMedia({
        project,
        provider,
        mode,
        subdir,
        targetName: buildTargetAssetName(kind, itemId),
        flowPickStep,
      });
      if (typeof res.taskSpaceId === 'number' || res.flowProjectUrl || res.museChatUrl) {
        const tsId = res.taskSpaceId;
        const nextUrl = res.flowProjectUrl;
        const nextMuseUrl = res.museChatUrl;
        updateProject((p) => ({
          ...p,
          flowTaskSpaceId:
            provider === 'google-flow' && typeof tsId === 'number' ? tsId : p.flowTaskSpaceId,
          flowProjectUrl: nextUrl ?? p.flowProjectUrl,
          museChatUrl: nextMuseUrl ?? p.museChatUrl,
          providerTaskSpaceIds:
            typeof tsId === 'number'
              ? { ...(p.providerTaskSpaceIds ?? {}), [provider]: tsId }
              : p.providerTaskSpaceIds,
        }));
      }
      if (provider === 'google-flow' && !confirmPick && res.status === 'needs_user_action') {
        setPendingFlowPick({
          kind,
          itemId,
          label: getPickTargetLabel(kind, itemId),
        });
        setToast(res.message);
        return;
      }
      if (res.status !== 'ok' || !res.filePath) {
        setToast(res.message);
        return;
      }

      setPendingFlowPick(null);
      const savedPath = res.filePath;
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          characters:
            kind === 'character'
              ? p.plan.characters.map((c) =>
                  c.id === itemId ? { ...c, assetPath: savedPath, status: 'completed', error: undefined } : c,
                )
              : p.plan.characters,
          scenes:
            kind === 'scene'
              ? p.plan.scenes.map((sc) =>
                  sc.id === itemId ? { ...sc, imagePath: savedPath, imageStatus: 'completed', error: undefined } : sc,
                )
              : kind === 'video'
                ? p.plan.scenes.map((sc) =>
                    sc.id === itemId
                      ? {
                          ...sc,
                          clipPath: savedPath,
                          durationSec: res.durationSec || sc.durationSec,
                          videoStatus: 'completed',
                          error: undefined,
                        }
                      : sc,
                  )
                : p.plan.scenes,
        },
      }));
      if (kind === 'video') syncGeneratedClipsToTimeline();
      syncProjectMediaSources();
      setToast(res.message);
    } finally {
      setBusyItemId(null);
    }
  };

  const handleCopyPrompt = async (text: string, label: string) => {
    await window.flowcut.copyText(text);
    setToast(`${label} 프롬프트를 복사했습니다. 브라우저에 붙여넣어 보세요!`);
  };

  const handleManualImport = async (
    kind: 'character' | 'scene' | 'video',
    itemId: string,
  ) => {
    const isVideo = kind === 'video';
    const picked = await window.flowcut.pickFile({
      title: isVideo ? '영상 클립 선택 (MP4/MOV)' : '이미지 선택 (PNG/JPG)',
      filters: isVideo
        ? [{ name: 'Video', extensions: ['mp4', 'mov', 'webm'] }]
        : [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (!picked) return;

    const subdir =
      kind === 'character'
        ? 'assets/characters'
        : kind === 'scene'
          ? 'assets/scenes'
          : 'assets/clips';

    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir,
      targetName: buildTargetAssetName(kind, itemId),
    });

    updateProject((p) => ({
      ...p,
      plan: {
        ...p.plan,
        characters:
          kind === 'character'
            ? p.plan.characters.map((c) =>
                c.id === itemId ? { ...c, assetPath: res.filePath, status: 'completed', error: undefined } : c,
              )
            : p.plan.characters,
        scenes:
          kind === 'scene'
            ? p.plan.scenes.map((sc) =>
                sc.id === itemId ? { ...sc, imagePath: res.filePath, imageStatus: 'completed', error: undefined } : sc,
              )
            : kind === 'video'
              ? p.plan.scenes.map((sc) =>
                  sc.id === itemId
                    ? {
                        ...sc,
                        clipPath: res.filePath,
                        durationSec: res.durationSec || sc.durationSec,
                        videoStatus: 'completed',
                        error: undefined,
                      }
                    : sc,
                )
              : p.plan.scenes,
      },
    }));

    if (kind === 'video') syncGeneratedClipsToTimeline();
    syncProjectMediaSources();
    setToast('내 컴퓨터의 파일을 프로젝트에 적용했습니다.');
  };

  const handleDeleteAsset = (kind: 'character' | 'scene' | 'video', itemId: string) => {
    updateProject((p) => ({
      ...p,
      plan: {
        ...p.plan,
        characters:
          kind === 'character'
            ? p.plan.characters.map((c) =>
                c.id === itemId ? { ...c, assetPath: undefined, status: 'pending', error: undefined } : c,
              )
            : p.plan.characters,
        scenes:
          kind === 'scene'
            ? p.plan.scenes.map((sc) =>
                sc.id === itemId
                  ? { ...sc, imagePath: undefined, imageStatus: 'pending', error: undefined }
                  : sc,
              )
            : kind === 'video'
              ? p.plan.scenes.map((sc) =>
                  sc.id === itemId
                    ? { ...sc, clipPath: undefined, videoStatus: 'pending', error: undefined }
                    : sc,
                )
              : p.plan.scenes,
      },
    }));
    if (kind === 'video') syncGeneratedClipsToTimeline();
    syncProjectMediaSources();
    if (pendingFlowPick?.kind === kind && pendingFlowPick.itemId === itemId) {
      setPendingFlowPick(null);
    }
    setPreviewMedia((prev) => {
      if (!prev) return null;
      if (prev.liveTarget?.itemId === itemId) return null;
      return prev;
    });
    const label =
      kind === 'character'
        ? '에셋 이미지를'
        : kind === 'scene'
          ? '장면 이미지를'
          : '영상 클립을';
    setToast(`${label} 삭제했습니다. 다시 생성할 수 있습니다.`);
  };

  const renderBadge = (status: string) => {
    if (status === 'completed')
      return (
        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
          <CheckCircle2 className="w-3 h-3" /> 완료
        </span>
      );
    if (status === 'running')
      return (
        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
          <Loader2 className="w-3 h-3 animate-spin" /> 생성 중
        </span>
      );
    if (status === 'failed')
      return (
        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-red-500/20 text-red-300">
          <XCircle className="w-3 h-3" /> 실패
        </span>
      );
    return (
      <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">대기</span>
    );
  };

  const renderLivePreviewSlot = (
    stage: 'characters' | 'scenes' | 'videos',
    itemId: string,
    title: string,
    subtitle?: string,
  ) => {
    const isMuseCliStage =
      stage === 'videos' ? videoProvider === 'cli-muse' : imageProvider === 'cli-muse';
    if (isMuseCliStage) {
      const recentLogs = flowLogs.slice(-8);
      return (
        <div className="theme-keep-dark w-full h-full bg-[#09090b] text-left flex flex-col overflow-hidden p-2.5 font-mono">
          <div className="flex items-center gap-1.5 pb-1.5 mb-1.5 border-b border-[#27272a] text-xs font-semibold text-emerald-300 shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">Muse CLI로 생성 중</span>
            <Loader2 className="w-3 h-3 animate-spin text-emerald-400 ml-auto shrink-0" />
          </div>
          <div className="flex-1 overflow-y-auto space-y-1 text-[11px] leading-snug text-emerald-300/90">
            {recentLogs.length === 0 ? (
              <div className="text-zinc-400">$ muse-cli 명령 준비 중...</div>
            ) : (
              recentLogs.map((line, idx) => (
                <div key={idx} className="break-all whitespace-pre-wrap">
                  {line}
                </div>
              ))
            )}
          </div>
        </div>
      );
    }

    if (
      flowLivePreview &&
      flowLivePreview.stage === stage &&
      flowLivePreview.itemId === itemId
    ) {
      const liveSrc = `${toMediaUrl(flowLivePreview.path)}&v=${flowLivePreview.ts}`;
      return (
        <button
          type="button"
          onClick={() =>
            setPreviewMedia({
              kind: 'image',
              src: liveSrc,
              title: `${title} (브라우저 진행 화면)`,
              subtitle,
              liveTarget: { stage, itemId },
            })
          }
          className="relative group w-full h-full flex items-center justify-center cursor-zoom-in"
          title="클릭해서 실시간 브라우저 화면 크게 보기"
        >
          <img
            src={liveSrc}
            alt={`${title} 실시간 브라우저 화면`}
            className="w-full h-full object-cover"
          />
          <span className="ego-holo-aura" aria-hidden="true" />
          <span className="ego-holo-sheen" aria-hidden="true" />
          <span className="z-30 absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 pointer-events-none">
            <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
            브라우저 실시간
          </span>
          <span className="z-30 opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1 pointer-events-none">
            <Maximize2 className="w-3.5 h-3.5" /> 크게 보기
          </span>
        </button>
      );
    }

    return (
      <div className="relative w-full h-full flex flex-col items-center justify-center gap-1 text-xs text-zinc-200 overflow-hidden">
        <span className="ego-holo-aura" aria-hidden="true" />
        <span className="ego-holo-sheen" aria-hidden="true" />
        <Loader2 className="relative z-30 w-4 h-4 animate-spin text-sky-400" />
        <span className="relative z-30">브라우저 준비 중...</span>
      </div>
    );
  };

  const isLiveModalActive = Boolean(
    previewMedia?.liveTarget &&
      flowLivePreview &&
      flowLivePreview.stage === previewMedia.liveTarget.stage &&
      flowLivePreview.itemId === previewMedia.liveTarget.itemId,
  );

  const activeModalMedia = (() => {
    if (!previewMedia) return null;
    if (isLiveModalActive && flowLivePreview) {
      return {
        kind: 'image' as const,
        src: `${toMediaUrl(flowLivePreview.path)}&v=${flowLivePreview.ts}`,
      };
    }
    return { kind: previewMedia.kind, src: previewMedia.src };
  })();

  return (
    <div className="h-full overflow-y-auto p-6 space-y-5">
      {/* Top Action & Provider Control Bar */}
      <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-sky-400" />
              2단계. AI 이미지 & 영상 만들기 (무료 웹 계정 지원)
            </h2>
            <p className="text-sm text-zinc-400 mt-0.5">
              Ego 브라우저에서 ChatGPT · Gemini · Google Flow 무료 계정으로 그림과 영상을 생성·다운로드하거나, 만든 그림을 무료로 움직이는 영상으로 바꿉니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!flowRunning ? (
              <button
                onClick={() => void runFullPipeline()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-indigo-500/20"
              >
                <Play className="w-4 h-4" />
                전체 일괄 생성
              </button>
            ) : (
              <button
                onClick={() => void handleCancel()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-4 h-4" />
                실행 중지
              </button>
            )}

            <button
              onClick={() => setShowLogs((v) => !v)}
              className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Terminal className="w-4 h-4" />
              로그 ({flowLogs.length})
            </button>
          </div>
        </div>

        {/* Simple Provider Selection & Quick Login Row */}
        <div className="pt-3 border-t border-zinc-800 flex flex-wrap items-end gap-2">
          <div className="w-full sm:w-[232px] shrink-0">
            <label className="block text-[11px] font-semibold text-zinc-300 mb-1 truncate">
              이미지 생성 서비스 (캐릭터 · 장면)
            </label>
            <select
              value={imageProvider}
              onChange={(e) =>
                void updateSettings({ imageProvider: e.target.value as ImageGenerationProvider })
              }
              className="w-full px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
            >
              <option value="browser-flow">Google Flow (무료/유료)</option>
              <option value="browser-muse">Muse AI (Ego 브라우저)</option>
              <option value="cli-muse">Muse CLI (고속·브라우저 없음)</option>
              <option value="gemini-api">Google API (유료)</option>
            </select>
          </div>

          <div className="w-full sm:w-[232px] shrink-0">
            <label className="block text-[11px] font-semibold text-zinc-300 mb-1 truncate">
              영상 클립 만들기 방식
            </label>
            <select
              value={videoProvider}
              onChange={(e) =>
                void updateSettings({ videoProvider: e.target.value as VideoGenerationProvider })
              }
              className="w-full px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
            >
              <option value="browser-flow">Google Flow (무료/유료)</option>
              <option value="browser-muse">Muse AI (Ego 브라우저)</option>
              <option value="cli-muse">Muse CLI (고속·브라우저 없음)</option>
              <option value="ken-burns-local">모션그래픽 (무료)</option>
              <option value="gemini-api">Google API (유료)</option>
            </select>
          </div>

          <EgoProfileSelector
            layout="stacked"
            compact
            label="Ego 브라우저 프로필"
            disabled={flowRunning}
            className="w-full sm:w-[195px] shrink-0"
          />

          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            <button
              type="button"
              disabled={flowRunning}
              onClick={() => void handleOpenWebAi('gemini-web')}
              className="px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-sky-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              Gemini 웹 열기
            </button>
            <button
              type="button"
              disabled={flowRunning}
              onClick={() => void handleOpenWebAi('chatgpt')}
              className="px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-emerald-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              ChatGPT 열기
            </button>
            <button
              type="button"
              disabled={flowRunning}
              onClick={() => void handleOpenWebAi('google-flow')}
              className="px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-indigo-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              Google Flow 열기
            </button>
            <button
              type="button"
              disabled={flowRunning}
              onClick={() => void handleOpenWebAi('muse-ai')}
              className="px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-fuchsia-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              Muse AI 열기
            </button>
            <button
              type="button"
              disabled={flowRunning}
              onClick={() =>
                void handleSwitchGoogleAccount(
                  imageProvider === 'browser-flow' || videoProvider === 'browser-flow'
                    ? 'google-flow'
                    : 'gemini-web',
                )
              }
              title="다른 Google 무료 계정으로 전환"
              className="px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-amber-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              Google 계정 변경
            </button>
          </div>
        </div>

        {(imageProvider === 'browser-flow' || videoProvider === 'browser-flow') && (
          <div className="bg-zinc-950/70 border border-indigo-500/30 rounded-xl px-3.5 py-2.5 space-y-2">
            <div className="text-xs font-semibold text-indigo-300">
              Google Flow 자동 기본 설정
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200">
                비율: {project.format === 'shorts' ? '9:16 (쇼츠)' : '16:9 (롱폼)'}
              </span>

              {imageProvider === 'browser-flow' && (
                <div className="flex items-center gap-1.5">
                  <label className="text-xs text-zinc-400">이미지 모델</label>
                  <select
                    value={settings?.flowImageModel ?? 'Nano Banana 2.1'}
                    onChange={(e) =>
                      void updateSettings({ flowImageModel: e.target.value as FlowImageModel })
                    }
                    className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                  >
                    {FLOW_IMAGE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {videoProvider === 'browser-flow' && (
                <>
                  <div className="flex items-center gap-1.5">
                    <label className="text-xs text-zinc-400">영상 모델</label>
                    <select
                      value={settings?.flowVideoModel ?? 'Veo 3.1 - Lite'}
                      onChange={(e) =>
                        void updateSettings({ flowVideoModel: e.target.value as FlowVideoModel })
                      }
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    >
                      {FLOW_VIDEO_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(settings?.flowVideoModel ?? 'Veo 3.1 - Lite') === 'Omni 1.2 Flash' && (
                    <div className="flex items-center gap-1.5">
                      <label className="text-xs text-zinc-400">영상 규격</label>
                      <select
                        value={settings?.flowVideoResolution ?? '360p'}
                        onChange={(e) =>
                          void updateSettings({
                            flowVideoResolution: e.target.value as FlowVideoResolution,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                      >
                        {FLOW_VIDEO_RESOLUTIONS.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      {(settings?.flowVideoResolution ?? '360p') === '360p' && (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-xs font-medium text-emerald-300">
                          크레딧 절약 모드
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <label className="text-xs text-zinc-400">영상 길이</label>
                    <select
                      value={settings?.flowVideoDurationSec ?? 0}
                      onChange={(e) =>
                        void updateSettings({
                          flowVideoDurationSec: Number(e.target.value),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    >
                      {FLOW_VIDEO_DURATIONS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div className="flex items-center gap-1.5">
                <label className="text-xs text-zinc-400">생성 개수</label>
                <select
                  value={settings?.flowOutputCount ?? 1}
                  onChange={(e) =>
                    void updateSettings({
                      flowOutputCount: Number(e.target.value) as 1 | 2 | 3 | 4,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                >
                  <option value={1}>1개 (x1 · 추천)</option>
                  <option value={2}>2개 (x2)</option>
                  <option value={3}>3개 (x3)</option>
                  <option value={4}>4개 (x4)</option>
                </select>
              </div>

              <label
                className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-zinc-900/70 border border-zinc-700/80 hover:border-zinc-600"
                title="Google Flow 미성년자 정책 오탐을 줄이기 위해 girl/chibi/hugging 등 유발 표현을 성인·중립 표현으로 자동 순화해 전송합니다."
              >
                <input
                  type="checkbox"
                  checked={settings?.flowPromptSafetySanitize !== false}
                  onChange={(e) =>
                    void updateSettings({
                      flowPromptSafetySanitize: e.target.checked,
                    })
                  }
                  className="accent-indigo-500 rounded"
                />
                <span>오탐 방지 순화</span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* User Handoff Banner */}
      {flowBlockedMessage && (
        <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/40 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
            <div>
              <div className="text-base font-bold text-red-200">
                Google Flow 생성이 잠시 중단되었습니다
              </div>
              <div className="text-sm text-red-300/90 mt-0.5">{flowBlockedMessage}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={flowRunning}
              onClick={() => void handleSwitchGoogleAccount('google-flow')}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              Google 계정 변경
            </button>
            <button
              type="button"
              onClick={() => setFlowBlockedMessage(null)}
              className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {pendingFlowPick && (
        <div className="p-4 rounded-xl bg-sky-500/15 border border-sky-500/40 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Download className="w-5 h-5 text-sky-400 shrink-0" />
            <div>
              <div className="text-base font-bold text-sky-200">
                Google Flow에서 &lsquo;{pendingFlowPick.label}&rsquo; 선택 대기 중
              </div>
              <div className="text-sm text-sky-300/90 mt-0.5">
                열린 Google Flow 창에서 가져올 클립이나 이미지를 클릭해 열어둔 뒤 아래 버튼을 눌러주세요.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyItemId === pendingFlowPick.itemId}
              onClick={() =>
                void handleGrabLatest(pendingFlowPick.kind, pendingFlowPick.itemId, true)
              }
              className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 text-sm font-bold cursor-pointer"
            >
              선택한 항목 가져오기
            </button>
            <button
              type="button"
              onClick={() => setPendingFlowPick(null)}
              className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              취소
            </button>
          </div>
        </div>
      )}

      {flowPausedForUser && (
        <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/40 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <div className="text-base font-bold text-amber-200">
                Ego 브라우저 창에서 확인이 필요합니다
              </div>
              <div className="text-sm text-amber-300/90 mt-0.5">{flowStatusText}</div>
            </div>
          </div>
          <button
            onClick={() => void handleResume()}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold shrink-0 cursor-pointer"
          >
            완료 후 계속하기
          </button>
        </div>
      )}

      {flowStatusText && !flowPausedForUser && (
        <div className="px-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-zinc-300 flex items-center justify-between">
          <span>상태: {flowStatusText}</span>
        </div>
      )}

      {showLogs && (
        <div className="p-3 rounded-xl bg-black border border-zinc-800 font-mono text-xs text-zinc-300 max-h-44 overflow-y-auto space-y-0.5">
          <div className="flex justify-between text-zinc-500 mb-1">
            <span>ego-browser 실행 로그</span>
            <button onClick={clearFlowLogs} className="hover:text-white cursor-pointer">
              지우기
            </button>
          </div>
          {flowLogs.length === 0 ? (
            <div className="text-zinc-600">로그가 없습니다.</div>
          ) : (
            flowLogs.map((l, i) => <div key={i}>{l}</div>)
          )}
        </div>
      )}

      {/* Stage 1: Consistency Asset Sheets (Characters / Locations / Props) */}
      <section className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-white">
            1) 일관성 에셋 이미지 — 캐릭터 · 공간 · 소품 ({project.plan.characters.length})
          </h3>
          <button
            onClick={() => void runStage('characters')}
            disabled={flowRunning || project.plan.characters.length === 0}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-indigo-600 disabled:opacity-40 text-sm font-medium text-white cursor-pointer"
          >
            에셋 일괄 생성
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {project.plan.characters.map((c) => {
            const assetCategory = getConsistencyAssetCategory(c);
            const assetLabel = getConsistencyAssetLabel(assetCategory);
            const badgeClass =
              assetCategory === 'location'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : assetCategory === 'prop'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-pink-500/15 border-pink-500/40 text-pink-300';
            const isRevisionOpen =
              revisionTarget?.stage === 'characters' && revisionTarget.itemId === c.id;
            return (
              <div key={c.id} className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded border text-[11px] font-semibold ${badgeClass}`}
                    >
                      {assetLabel}
                    </span>
                    <span className="text-sm font-semibold text-white truncate">{c.name}</span>
                  </div>
                  {renderBadge(c.status)}
                </div>
                <div
                  className={`aspect-video rounded-lg bg-zinc-900 border overflow-hidden flex items-center justify-center ${
                    c.status === 'running' ? 'ego-holo-box' : 'border-zinc-800'
                  }`}
                >
                  {c.status === 'running' ? (
                    renderLivePreviewSlot('characters', c.id, c.name, c.description)
                  ) : c.assetPath ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewMedia({
                          kind: 'image',
                          src: toMediaUrl(c.assetPath!),
                          filePath: c.assetPath!,
                          title: `[${assetLabel}] ${c.name}`,
                          subtitle: c.description,
                        })
                      }
                      className="relative group w-full h-full flex items-center justify-center cursor-zoom-in"
                      title="클릭해서 크게 보기"
                    >
                      <img
                        src={toMediaUrl(c.assetPath)}
                        alt={c.name}
                        className="w-full h-full object-contain"
                      />
                      <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-2 right-2 px-2 py-1 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1 pointer-events-none">
                        <Maximize2 className="w-3.5 h-3.5" /> 크게 보기
                      </span>
                    </button>
                  ) : (
                    <span className="text-xs text-zinc-600">이미지 미생성</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() =>
                      c.assetPath
                        ? openMiniRevisionPrompt('characters', c.id)
                        : void runStage('characters', [c.id])
                    }
                    disabled={flowRunning || busyItemId === c.id}
                    className={`flex-1 py-1.5 px-2 rounded-lg disabled:opacity-40 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer ${
                      isRevisionOpen
                        ? 'bg-indigo-500 ring-1 ring-indigo-300'
                        : 'bg-indigo-600/80 hover:bg-indigo-600'
                    }`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> {c.assetPath ? '다시 생성' : '개별 생성'}
                  </button>
                  {imageProvider !== 'gemini-api' && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleGrabLatest(
                          'character',
                          c.id,
                          pendingFlowPick?.kind === 'character' && pendingFlowPick.itemId === c.id,
                        )
                      }
                      disabled={flowRunning || busyItemId === c.id}
                      className={`px-2.5 py-1.5 rounded-lg disabled:opacity-40 text-xs flex items-center gap-1 cursor-pointer ${
                        pendingFlowPick?.kind === 'character' && pendingFlowPick.itemId === c.id
                          ? 'bg-sky-500 hover:bg-sky-400 text-zinc-950 font-bold'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-sky-300'
                      }`}
                      title="열린 브라우저에서 이미지 가져오기"
                    >
                      <Download className="w-3.5 h-3.5" />{' '}
                      {pendingFlowPick?.kind === 'character' && pendingFlowPick.itemId === c.id
                        ? '선택 가져오기'
                        : '가져오기'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt(c.visualPrompt, c.name)}
                    className="px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                    title="프롬프트 복사"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void handleManualImport('character', c.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 flex items-center gap-1 cursor-pointer"
                    title="내 컴퓨터에서 이미지 선택"
                  >
                    <Upload className="w-3.5 h-3.5" /> 파일
                  </button>
                  {c.assetPath && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset('character', c.id)}
                      disabled={flowRunning || busyItemId === c.id}
                      className="px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-red-600/80 disabled:opacity-40 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      title={`${assetLabel} 이미지 삭제`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {renderMiniRevisionPromptBox('characters', c.id)}
              </div>
            );
          })}
        </div>
      </section>

      {/* Stage 2 & 3: Scene Images & Video Clips */}
      <section className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-base font-bold text-white">
              2) 장면 이미지 & 3) 영상 클립 ({project.plan.scenes.length}씬)
            </h3>
            <p className="text-xs text-zinc-400">
              영상 생성 후 화면이 보이지 않으면 삭제(휴지통) 후 다시 생성해 주세요.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {missingSceneImageIds.length > 0 &&
              missingSceneImageIds.length < project.plan.scenes.length && (
                <button
                  onClick={() => void runStage('scenes', missingSceneImageIds)}
                  disabled={flowRunning}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 disabled:opacity-40 text-sm font-medium text-emerald-200 cursor-pointer"
                >
                  미생성 이미지만 생성 ({missingSceneImageIds.length})
                </button>
              )}
            <button
              onClick={() => void runStage('scenes')}
              disabled={flowRunning || project.plan.scenes.length === 0}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-emerald-600 disabled:opacity-40 text-sm font-medium text-white cursor-pointer"
            >
              장면 이미지 일괄 생성
            </button>
            {missingSceneVideoIds.length > 0 &&
              missingSceneVideoIds.length < project.plan.scenes.length && (
                <button
                  onClick={() => void runStage('videos', missingSceneVideoIds)}
                  disabled={flowRunning}
                  className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 disabled:opacity-40 text-sm font-medium text-sky-200 cursor-pointer"
                >
                  미생성 영상만 생성 ({missingSceneVideoIds.length})
                </button>
              )}
            <button
              onClick={() => void runStage('videos')}
              disabled={flowRunning || project.plan.scenes.length === 0}
              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-sky-600 disabled:opacity-40 text-sm font-medium text-white cursor-pointer"
            >
              영상 클립 일괄 생성
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {project.plan.scenes.map((sc) => (
            <div
              key={sc.id}
              className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
            >
              <div className="lg:col-span-4 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-xs font-bold">
                    씬 {sc.index}
                  </span>
                  <span className="text-sm font-semibold text-white truncate">{sc.title}</span>
                </div>
                <p className="text-sm text-zinc-400 line-clamp-2">{sc.narration || '(내레이션 없음)'}</p>
                {sc.characterIds.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {sc.characterIds
                      .map((cid) => project.plan.characters.find((a) => a.id === cid))
                      .filter((a): a is NonNullable<typeof a> => Boolean(a))
                      .map((asset) => {
                        const cat = getConsistencyAssetCategory(asset);
                        return (
                          <span
                            key={asset.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300"
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                asset.assetPath ? 'bg-emerald-400' : 'bg-zinc-600'
                              }`}
                            />
                            <span className="text-zinc-500">{getConsistencyAssetLabel(cat)}</span>
                            <span>{asset.name}</span>
                          </span>
                        );
                      })}
                  </div>
                )}
                {sc.error && <p className="text-xs text-red-400">{sc.error}</p>}
              </div>

              {/* Scene Image */}
              <div className="lg:col-span-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400">장면 이미지</span>
                  {renderBadge(sc.imageStatus)}
                </div>
                <div
                  className={`aspect-video w-full rounded-lg bg-zinc-900 border overflow-hidden flex items-center justify-center ${
                    sc.imageStatus === 'running' ? 'ego-holo-box' : 'border-zinc-800'
                  }`}
                >
                  {sc.imageStatus === 'running' ? (
                    renderLivePreviewSlot('scenes', sc.id, `씬 ${sc.index}. ${sc.title}`, sc.narration)
                  ) : sc.imagePath ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewMedia({
                          kind: 'image',
                          src: toMediaUrl(sc.imagePath!),
                          filePath: sc.imagePath!,
                          title: `씬 ${sc.index}. ${sc.title}`,
                          subtitle: sc.narration,
                        })
                      }
                      className="relative group w-full h-full flex items-center justify-center cursor-zoom-in"
                      title="클릭해서 크게 보기"
                    >
                      <img
                        src={toMediaUrl(sc.imagePath)}
                        alt={sc.title}
                        className="w-full h-full object-contain"
                      />
                      <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1 pointer-events-none">
                        <Maximize2 className="w-3.5 h-3.5" /> 크게 보기
                      </span>
                    </button>
                  ) : (
                    <span className="text-xs text-zinc-600">미생성</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() =>
                      sc.imagePath
                        ? openMiniRevisionPrompt('scenes', sc.id)
                        : void runStage('scenes', [sc.id])
                    }
                    disabled={flowRunning || busyItemId === sc.id}
                    className={`flex-1 py-1.5 px-2 rounded disabled:opacity-40 text-xs font-medium text-zinc-100 flex items-center justify-center gap-1 cursor-pointer ${
                      revisionTarget?.stage === 'scenes' && revisionTarget.itemId === sc.id
                        ? 'bg-indigo-500 ring-1 ring-indigo-300'
                        : 'bg-zinc-800 hover:bg-indigo-600'
                    }`}
                  >
                    {sc.imagePath && <RotateCcw className="w-3.5 h-3.5" />}
                    {sc.imagePath ? '다시 생성' : '이미지 생성'}
                  </button>
                  {imageProvider !== 'gemini-api' && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleGrabLatest(
                          'scene',
                          sc.id,
                          pendingFlowPick?.kind === 'scene' && pendingFlowPick.itemId === sc.id,
                        )
                      }
                      disabled={flowRunning || busyItemId === sc.id}
                      className={`px-2 py-1.5 rounded disabled:opacity-40 text-xs cursor-pointer ${
                        pendingFlowPick?.kind === 'scene' && pendingFlowPick.itemId === sc.id
                          ? 'bg-sky-500 hover:bg-sky-400 text-zinc-950 font-bold'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-sky-300'
                      }`}
                      title="브라우저에서 이미지 가져오기"
                    >
                      {pendingFlowPick?.kind === 'scene' && pendingFlowPick.itemId === sc.id
                        ? '선택 가져오기'
                        : '가져오기'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt(sc.imagePrompt, `씬 ${sc.index} 이미지`)}
                    className="px-2 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                    title="프롬프트 복사"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void handleManualImport('scene', sc.id)}
                    className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                  >
                    파일
                  </button>
                  {sc.imagePath && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset('scene', sc.id)}
                      disabled={flowRunning || busyItemId === sc.id}
                      className="px-2 py-1.5 rounded bg-zinc-800 hover:bg-red-600/80 disabled:opacity-40 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      title="장면 이미지 삭제"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {renderMiniRevisionPromptBox('scenes', sc.id)}
              </div>

              {/* Scene Video Clip */}
              <div className="lg:col-span-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400">영상 클립</span>
                  {renderBadge(sc.videoStatus)}
                </div>
                <div
                  className={`aspect-video w-full rounded-lg bg-zinc-900 border overflow-hidden flex items-center justify-center ${
                    sc.videoStatus === 'running' ? 'ego-holo-box' : 'border-zinc-800'
                  }`}
                >
                  {sc.videoStatus === 'running' ? (
                    renderLivePreviewSlot('videos', sc.id, `씬 ${sc.index}. ${sc.title} (영상)`, sc.narration)
                  ) : sc.clipPath && brokenVideoMap[sc.id] === sc.clipPath ? (
                    <div className="px-3 text-center space-y-1">
                      <p className="text-xs font-medium text-amber-300">영상이 보이지 않습니다</p>
                      <p className="text-[11px] text-zinc-400">
                        삭제(휴지통) 후 다시 생성해 주세요.
                      </p>
                    </div>
                  ) : sc.clipPath ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewMedia({
                          kind: 'video',
                          src: toMediaUrl(sc.clipPath!),
                          filePath: sc.clipPath!,
                          title: `씬 ${sc.index}. ${sc.title} (영상)`,
                          subtitle: sc.narration,
                        })
                      }
                      className="relative group w-full h-full flex items-center justify-center cursor-zoom-in"
                      title="클릭해서 큰 화면으로 재생"
                    >
                      <video
                        key={`${sc.id}-${sc.clipPath}`}
                        src={toMediaUrl(sc.clipPath)}
                        muted
                        playsInline
                        preload="metadata"
                        onLoadedData={() =>
                          setBrokenVideoMap((prev) => {
                            if (!prev[sc.id]) return prev;
                            const next = { ...prev };
                            delete next[sc.id];
                            return next;
                          })
                        }
                        onError={() =>
                          setBrokenVideoMap((prev) => ({ ...prev, [sc.id]: sc.clipPath! }))
                        }
                        className="w-full h-full object-contain pointer-events-none"
                      />
                      <span className="opacity-85 group-hover:opacity-100 transition-opacity absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 text-xs font-medium text-white flex items-center gap-1 pointer-events-none">
                        <Play className="w-3.5 h-3.5 fill-current" /> 크게 재생
                      </span>
                    </button>
                  ) : sc.videoStatus === 'failed' ? (
                    <div className="px-3 text-center space-y-1">
                      <p className="text-xs font-medium text-rose-300">영상을 가져오지 못했습니다</p>
                      <p className="text-[11px] text-zinc-400">다시 생성해 주세요.</p>
                    </div>
                  ) : (
                    <span className="text-xs text-zinc-600">클립 미생성</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => void runStage('videos', [sc.id])}
                    disabled={flowRunning || busyItemId === sc.id}
                    className="flex-1 py-1.5 px-2 rounded bg-zinc-800 hover:bg-sky-600 disabled:opacity-40 text-xs font-medium text-zinc-100 cursor-pointer"
                  >
                    영상으로 변환하기
                  </button>
                  {videoProvider === 'browser-flow' && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleGrabLatest(
                          'video',
                          sc.id,
                          pendingFlowPick?.kind === 'video' && pendingFlowPick.itemId === sc.id,
                        )
                      }
                      disabled={flowRunning || busyItemId === sc.id}
                      className={`px-2 py-1.5 rounded disabled:opacity-40 text-xs cursor-pointer ${
                        pendingFlowPick?.kind === 'video' && pendingFlowPick.itemId === sc.id
                          ? 'bg-sky-500 hover:bg-sky-400 text-zinc-950 font-bold'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-sky-300'
                      }`}
                      title="브라우저에서 영상 가져오기"
                    >
                      {pendingFlowPick?.kind === 'video' && pendingFlowPick.itemId === sc.id
                        ? '선택 가져오기'
                        : '가져오기'}
                    </button>
                  )}
                  <button
                    onClick={() => void handleManualImport('video', sc.id)}
                    className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                  >
                    파일
                  </button>
                  {sc.clipPath && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset('video', sc.id)}
                      disabled={flowRunning || busyItemId === sc.id}
                      className="px-2 py-1.5 rounded bg-zinc-800 hover:bg-red-600/80 disabled:opacity-40 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      title="영상 클립 삭제"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex justify-end gap-3 pb-4">
        <button
          onClick={() => {
            syncGeneratedClipsToTimeline();
            syncProjectMediaSources();
            setStep('editor');
          }}
          className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-base font-bold text-white flex items-center gap-2 cursor-pointer shadow-lg shadow-indigo-500/20"
        >
          생성된 클립 타임라인 배치 & 3단계 편집기로 이동
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {previewMedia && activeModalMedia && (
        <div
          onClick={handleBackdropClick(() => setPreviewMedia(null))}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
        >
          <div
            {...dragProps}
            onClick={(e) => e.stopPropagation()}
            className={`max-w-5xl max-h-[92vh] w-full flex flex-col bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl ${
              isDragging ? 'select-none cursor-grabbing' : ''
            }`}
          >
            <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h4 className="text-base font-bold text-white truncate">{previewMedia.title}</h4>
                  {isLiveModalActive && (
                    <span className="shrink-0 px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-xs font-semibold text-sky-200 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
                      브라우저 실시간
                    </span>
                  )}
                </div>
                {previewMedia.subtitle && (
                  <p className="text-xs text-zinc-400 line-clamp-1 mt-0.5">{previewMedia.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewMedia(null)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" /> 닫기
              </button>
            </div>
            <div className="flex-1 min-h-0 bg-black/80 flex flex-col sm:flex-row overflow-hidden">
              <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center p-4">
                {activeModalMedia.kind === 'image' ? (
                  isLiveModalActive ? (
                    <div className="relative rounded-lg overflow-hidden ego-holo-box flex items-center justify-center">
                      <img
                        src={activeModalMedia.src}
                        alt={previewMedia.title}
                        className="max-h-[78vh] max-w-full object-contain rounded-lg"
                      />
                      <span className="ego-holo-aura" aria-hidden="true" />
                      <span className="ego-holo-sheen" aria-hidden="true" />
                    </div>
                  ) : (
                    <img
                      src={activeModalMedia.src}
                      alt={previewMedia.title}
                      onLoad={(e) => {
                        const el = e.currentTarget;
                        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                          setFallbackDims({ width: el.naturalWidth, height: el.naturalHeight });
                        }
                      }}
                      className="max-h-[78vh] max-w-full object-contain rounded-lg"
                    />
                  )
                ) : (
                  <video
                    src={activeModalMedia.src}
                    controls
                    autoPlay
                    playsInline
                    onLoadedMetadata={(e) => {
                      const el = e.currentTarget;
                      if (el.videoWidth > 0 && el.videoHeight > 0) {
                        setFallbackDims({ width: el.videoWidth, height: el.videoHeight });
                      }
                    }}
                    className="max-h-[78vh] max-w-full object-contain rounded-lg bg-black"
                  />
                )}
              </div>

              {!isLiveModalActive && previewMedia.filePath && (
                <aside className="w-full sm:w-56 shrink-0 border-t sm:border-t-0 sm:border-l border-zinc-800/80 bg-zinc-950/90 px-3.5 py-3 overflow-y-auto text-[11px] leading-relaxed text-zinc-300">
                  <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider pb-2 mb-2 border-b border-zinc-800/80">
                    {activeModalMedia.kind === 'video' ? '영상 정보' : '이미지 정보'}
                  </div>
                  {previewMetaLoading && !previewMetadata ? (
                    <div className="flex items-center gap-1.5 text-zinc-500 py-2">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      정보 읽는 중...
                    </div>
                  ) : (
                    (() => {
                      const w = previewMetadata?.width || fallbackDims?.width || 0;
                      const h = previewMetadata?.height || fallbackDims?.height || 0;
                      const dimsText = w > 0 && h > 0 ? `${w} × ${h} px` : '-';
                      const rows: Array<{ label: string; value: string }> =
                        activeModalMedia.kind === 'video'
                          ? [
                              { label: '해상도', value: dimsText },
                              { label: '러닝타임', value: formatRuntime(previewMetadata?.durationSec) },
                              {
                                label: '프레임레이트',
                                value: previewMetadata?.fps ? `${previewMetadata.fps} fps` : '-',
                              },
                              { label: '비트레이트', value: formatBitrate(previewMetadata?.bitrateBps) },
                              { label: '코덱', value: previewMetadata?.codec || '-' },
                              { label: '용량', value: formatFileSize(previewMetadata?.fileSizeBytes) },
                              { label: '파일 형식', value: previewMetadata?.format || '-' },
                              {
                                label: '영상 생성 모델',
                                value: previewMetadata?.generationModel || '정보 없음',
                              },
                            ]
                          : [
                              { label: '해상도', value: dimsText },
                              { label: '이미지 형식', value: previewMetadata?.format || '-' },
                              { label: '용량', value: formatFileSize(previewMetadata?.fileSizeBytes) },
                              {
                                label: '이미지 생성 모델',
                                value: previewMetadata?.generationModel || '정보 없음',
                              },
                            ];
                      return (
                        <dl className="space-y-2">
                          {rows.map((row) => (
                            <div key={row.label} className="space-y-0.5">
                              <dt className="text-[10px] text-zinc-500">{row.label}</dt>
                              <dd className="text-[11px] font-medium text-zinc-200 break-words">
                                {row.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      );
                    })()
                  )}
                </aside>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
