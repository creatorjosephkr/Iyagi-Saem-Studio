import React, { useEffect, useState } from 'react';
import {
  Youtube,
  UploadCloud,
  CheckCircle2,
  ExternalLink,
  AlertCircle,
  FolderOpen,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { YOUTUBE_CATEGORIES } from '../../shared/presets';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';

export const UploadView: React.FC = () => {
  const {
    project,
    settings,
    uploadProgress,
    setUploadProgress,
    updateProject,
    setSettingsOpen,
    setStep,
    setToast,
  } = useAppStore();

  const [uploading, setUploading] = useState(false);
  const [videoZoom, setVideoZoom] = useState(100);
  const [videoAspect, setVideoAspect] = useState<{ w: number; h: number } | null>(null);

  const exportedVideoPath = project?.exportedVideoPath;
  useEffect(() => {
    setVideoAspect(null);
  }, [exportedVideoPath]);

  const adjustVideoZoom = (next: number) => {
    setVideoZoom(Math.max(50, Math.min(150, Math.round(next))));
  };

  if (!project) return null;

  const effectiveDims =
    videoAspect ?? (project.format === 'shorts' ? { w: 9, h: 16 } : { w: 16, h: 9 });
  const isPortraitVideo = effectiveDims.h > effectiveDims.w;
  const baseHeightPx = isPortraitVideo ? 420 : 280;
  const displayH = Math.round(baseHeightPx * (videoZoom / 100));
  const displayW = Math.round(displayH * (effectiveDims.w / effectiveDims.h));

  const { upload } = project;
  const isConnected = Boolean(settings?.youtubeConnectedChannel);

  const handleUpload = async () => {
    if (!project.exportedVideoPath) {
      setToast('먼저 3단계 편집기에서 MP4 영상을 인코딩해주세요.');
      return;
    }
    if (!isConnected) {
      setToast('먼저 설정에서 YouTube 채널을 연결해주세요.');
      setSettingsOpen(true, 'youtube');
      return;
    }
    setUploading(true);
    setUploadProgress({
      projectId: project.id,
      phase: 'uploading_video',
      percent: 1,
      message: '유튜브 업로드 준비 중...',
    });
    try {
      const res = await window.flowcut.uploadToYouTube({
        project,
        config: upload,
      });
      const channelUrl = settings?.youtubeConnectedChannel?.id
        ? `https://www.youtube.com/channel/${settings.youtubeConnectedChannel.id}`
        : undefined;
      updateProject((p) => ({
        ...p,
        upload: {
          ...p.upload,
          lastUploadedVideoId: res.videoId,
          lastUploadedUrl: res.watchUrl,
          lastStudioUrl: res.studioUrl,
          lastChannelUrl: channelUrl,
        },
      }));
      setToast(
        res.thumbnailWarning
          ? `영상 업로드 완료! 단, ${res.thumbnailWarning}`
          : res.thumbnailUploaded
            ? '유튜브 채널에 영상과 썸네일이 업로드되었습니다!'
            : '유튜브 채널에 영상이 업로드되었습니다!',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUploadProgress({
        projectId: project.id,
        phase: 'failed',
        percent: 0,
        message: msg,
      });
      setToast(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 w-full max-w-7xl mx-auto space-y-5">
      {/* Header & Channel Status */}
      <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Youtube className="w-5 h-5 text-red-500" />
            5단계. 유튜브 채널 자동 업로드
          </h2>
          <p className="text-sm text-zinc-400 mt-0.5">
            인코딩된 MP4 영상과 생성한 썸네일, 기획된 제목/설명/태그를 유튜브 채널에 바로 게시합니다.
          </p>
        </div>

        {isConnected ? (
          <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span className="text-zinc-300">연결 채널:</span>
            <span className="font-bold text-white">{settings?.youtubeConnectedChannel?.title}</span>
          </div>
        ) : (
          <button
            onClick={() => setSettingsOpen(true, 'youtube')}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            설정에서 YouTube 채널 연결하기
          </button>
        )}
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-12 gap-5">
        {/* Left: Video & Thumbnail Summary */}
        <div className="col-span-12 md:col-span-5 space-y-4">
          <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-white whitespace-nowrap">업로드 대상 영상</div>
              {project.exportedVideoPath && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => adjustVideoZoom(videoZoom - 10)}
                    disabled={videoZoom <= 50}
                    className="p-1 rounded hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 cursor-pointer"
                    title="영상 미리보기 축소"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    step={5}
                    value={videoZoom}
                    onChange={(e) => adjustVideoZoom(Number(e.target.value))}
                    className="w-20 thumb-slim-range"
                    title="영상 미리보기 보기 배율"
                  />
                  <button
                    type="button"
                    onClick={() => adjustVideoZoom(videoZoom + 10)}
                    disabled={videoZoom >= 150}
                    className="p-1 rounded hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 cursor-pointer"
                    title="영상 미리보기 확대"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-10 text-right text-xs font-mono text-zinc-300">
                    {videoZoom}%
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustVideoZoom(100)}
                    className={`px-1.5 py-0.5 rounded text-xs font-medium border cursor-pointer ${
                      videoZoom === 100
                        ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200'
                        : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700'
                    }`}
                    title="100% 기본 크기로 맞춤"
                  >
                    100%
                  </button>
                </div>
              )}
            </div>
            {project.exportedVideoPath ? (
              <div className="space-y-2">
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5 overflow-auto max-h-[560px] flex justify-center">
                  <video
                    src={toMediaUrl(project.exportedVideoPath)}
                    controls
                    onLoadedMetadata={(e) => {
                      const el = e.currentTarget;
                      if (el.videoWidth > 0 && el.videoHeight > 0) {
                        setVideoAspect({ w: el.videoWidth, h: el.videoHeight });
                      }
                    }}
                    style={{
                      width: `${displayW}px`,
                      height: `${displayH}px`,
                      maxWidth: videoZoom <= 100 ? '100%' : 'none',
                      aspectRatio: `${effectiveDims.w} / ${effectiveDims.h}`,
                    }}
                    className="rounded-lg bg-black object-contain shrink-0"
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="truncate flex-1">{project.exportedVideoPath}</span>
                  <button
                    onClick={() => void window.flowcut.showItemInFolder(project.exportedVideoPath!)}
                    className="ml-2 text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> 열기
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-200 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertCircle className="w-4 h-4 text-amber-400" />
                  인코딩된 MP4 파일이 아직 없습니다.
                </div>
                <button
                  onClick={() => setStep('editor')}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  편집기에서 MP4 인코딩하기
                </button>
              </div>
            )}
          </div>

          <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">첨부 썸네일</span>
              <button
                onClick={() => setStep('thumbnail')}
                className="text-xs text-indigo-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                썸네일 수정
              </button>
            </div>
            {upload.thumbnailPath || project.thumbnail.outputPath ? (
              <img
                src={toMediaUrl(upload.thumbnailPath || project.thumbnail.outputPath)}
                alt="썸네일"
                className="w-full max-h-48 object-contain rounded-xl bg-black border border-zinc-800"
              />
            ) : (
              <div className="text-sm text-zinc-500 py-4 text-center">
                저장된 썸네일 없음 (유튜브 자동 프레임 사용)
              </div>
            )}
          </div>
        </div>

        {/* Right: Metadata Form */}
        <div className="col-span-12 md:col-span-7 p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-zinc-300 mb-1">영상 제목 (최대 100자)</label>
            <input
              type="text"
              maxLength={100}
              value={upload.title}
              onChange={(e) =>
                updateProject((p) => ({ ...p, upload: { ...p.upload, title: e.target.value } }))
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-zinc-300 mb-1">영상 설명</label>
            <textarea
              rows={5}
              value={upload.description}
              onChange={(e) =>
                updateProject((p) => ({
                  ...p,
                  upload: { ...p.upload, description: e.target.value },
                }))
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-zinc-300 mb-1">
                태그 (쉼표로 구분)
              </label>
              <input
                type="text"
                value={upload.tags.join(', ')}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    upload: {
                      ...p.upload,
                      tags: e.target.value
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-zinc-300 mb-1">카테고리</label>
              <select
                value={upload.categoryId}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    upload: { ...p.upload, categoryId: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
              >
                {YOUTUBE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold text-zinc-300 mb-1">공개 상태</label>
              <select
                value={upload.privacyStatus}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    upload: {
                      ...p.upload,
                      privacyStatus: e.target.value as 'private' | 'unlisted' | 'public',
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
              >
                <option value="private">비공개 (Private - 권장)</option>
                <option value="unlisted">일부 공개 (Unlisted)</option>
                <option value="public">공개 (Public)</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-zinc-300 mb-1">예약 게시 (선택)</label>
              <input
                type="datetime-local"
                value={upload.scheduledAt || ''}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    upload: { ...p.upload, scheduledAt: e.target.value || undefined },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-sm text-zinc-300 pt-1">
            {project.format === 'shorts' && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={upload.autoAppendShortsTag}
                  onChange={(e) =>
                    updateProject((p) => ({
                      ...p,
                      upload: { ...p.upload, autoAppendShortsTag: e.target.checked },
                    }))
                  }
                />
                설명/태그에 #Shorts 자동 추가
              </label>
            )}
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={upload.madeForKids}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    upload: { ...p.upload, madeForKids: e.target.checked },
                  }))
                }
              />
              아동용 콘텐츠 여부
            </label>
          </div>

          <div className="text-xs text-zinc-500 bg-zinc-950 p-3 rounded-xl border border-zinc-800">
            참고: Google Cloud OAuth 앱이 내부 테스트 상태일 경우 YouTube API 정책상 업로드된 영상이 비공개(Private)로 올라갈 수 있으며, YouTube Studio에서 바로 공개로 전환할 수 있습니다.
          </div>

          {uploadProgress && (
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div className="flex justify-between text-sm">
                <span
                  className={
                    uploadProgress.phase === 'failed'
                      ? 'text-red-400'
                      : uploadProgress.phase === 'completed'
                        ? 'text-emerald-400 font-semibold'
                        : 'text-indigo-300'
                  }
                >
                  {uploadProgress.message}
                </span>
                <span className="font-mono text-zinc-300">{uploadProgress.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    uploadProgress.phase === 'failed'
                      ? 'bg-red-500'
                      : uploadProgress.phase === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-red-500'
                  }`}
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {upload.lastUploadedUrl && (
            <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-between gap-3">
              <div className="text-sm text-emerald-200 font-semibold min-w-0 truncate">
                업로드 완료 (ID: {upload.lastUploadedVideoId})
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    const channelUrl =
                      upload.lastChannelUrl ||
                      (settings?.youtubeConnectedChannel?.id
                        ? `https://www.youtube.com/channel/${settings.youtubeConnectedChannel.id}`
                        : upload.lastUploadedUrl!);
                    void window.flowcut.openExternal(channelUrl);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  내 채널 열기 <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
                {upload.lastStudioUrl && (
                  <button
                    onClick={() => void window.flowcut.openExternal(upload.lastStudioUrl!)}
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    YouTube Studio <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            onClick={() => void handleUpload()}
            disabled={uploading || !project.exportedVideoPath}
            className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-base font-bold text-white flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-lg shadow-indigo-500/20"
          >
            <UploadCloud className="w-4 h-4" />
            {uploading ? '유튜브 업로드 중...' : '유튜브 채널에 자동 업로드'}
          </button>
        </div>
      </div>
    </div>
  );
};
