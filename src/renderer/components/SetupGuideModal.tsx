import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Globe,
  Key,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  X,
  Youtube,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';

const EGO_BROWSER_DOWNLOAD_URL = 'https://lite.ego.app/ko';

export const SetupGuideModal: React.FC = () => {
  const {
    setupGuideOpen,
    settingsOpen,
    settings,
    diagnostics,
    ffmpegInstalling,
    ffmpegInstallProgress,
    museCliInstalling,
    museCliInstallProgress,
    setSetupGuideOpen,
    setSettingsOpen,
    refreshDiagnostics,
    installFfmpeg,
    cancelFfmpegInstall,
    installMuseCli,
    cancelMuseCliInstall,
  } = useAppStore();

  const { dragProps, isDragging } = useDraggableModal(setupGuideOpen && !settingsOpen);

  if (!setupGuideOpen || settingsOpen || !settings || !diagnostics) return null;

  const isMac = diagnostics.platform === 'darwin';

  const openSettings = () => {
    setSetupGuideOpen(false);
    setSettingsOpen(true);
  };

  const items = [
    {
      id: 'ego-browser',
      required: true,
      ok: diagnostics.egoBrowser.found,
      icon: Globe,
      iconColor: 'text-sky-400',
      title: 'ego-browser 무료 웹 AI 연동 (ChatGPT · Gemini · Google Flow)',
      statusText: diagnostics.egoBrowser.found
        ? `준비됨 (${diagnostics.egoBrowser.version || diagnostics.egoBrowser.path})`
        : '미설치 — 무료 웹 계정으로 이미지·영상 자동 생성 및 다운로드에 필요',
      description: diagnostics.egoBrowser.found
        ? '유료 API 키 없이도 ChatGPT, Gemini 웹, Google Flow에 무료 계정으로 로그인하면 앱이 대신 그림과 영상을 만들어 내려받습니다.'
        : '먼저 ego-browser를 다운로드해 설치한 뒤 아래 "다시 검사"를 눌러주세요. 설치 후 무료 계정으로 로그인하면 유료 API 키 없이 바로 사용할 수 있습니다.',
      primaryDownload: !diagnostics.egoBrowser.found
        ? { label: 'ego-browser 다운로드', url: EGO_BROWSER_DOWNLOAD_URL }
        : null,
      links: [
        { label: 'Gemini 웹 (무료)', url: 'https://gemini.google.com/app' },
        { label: 'ChatGPT 웹 (무료)', url: 'https://chatgpt.com' },
        { label: 'Google Flow (무료)', url: settings.flowSelectors.url || 'https://flow.google.com/' },
      ],
    },
    {
      id: 'ffmpeg',
      required: true,
      ok: diagnostics.ffmpeg.found,
      icon: Film,
      iconColor: 'text-emerald-400',
      title: 'FFmpeg 영상 인코딩 & 이미지 모션 변환 엔진',
      statusText: diagnostics.ffmpeg.found
        ? `감지됨 (${diagnostics.ffmpeg.hwEncoder})`
        : ffmpegInstalling
          ? `자동 설치 중... (${ffmpegInstallProgress?.percent ?? 0}%)`
          : ffmpegInstallProgress?.phase === 'failed'
            ? '자동 설치 실패 — 아래 버튼으로 다시 시도하거나 직접 경로를 지정하세요'
            : '미감지 — MP4 완성, 이미지→영상 무료 변환, 자막 합성에 필요',
      description: diagnostics.ffmpeg.found
        ? '영상 합성과 이미지 모션 변환 준비가 완료되었습니다.'
        : isMac
          ? '앱 실행 시 FFmpeg가 자동으로 다운로드·설치됩니다. 필요하면 macOS 터미널에서 `brew install ffmpeg` 로 설치하거나 환경 설정에서 경로를 지정할 수도 있습니다.'
          : '앱 실행 시 FFmpeg가 자동으로 다운로드·설치됩니다. 필요하면 Windows 터미널에서 `winget install Gyan.FFmpeg` 로 설치하거나 환경 설정에서 경로를 지정할 수도 있습니다.',
      primaryDownload: null,
      links: [{ label: 'FFmpeg 공식 다운로드', url: 'https://ffmpeg.org/download.html' }],
    },
    {
      id: 'muse-cli',
      required: false,
      ok: Boolean(diagnostics.museCli?.found),
      icon: Sparkles,
      iconColor: 'text-indigo-400',
      title: 'Muse CLI (선택 · 고속 브라우저 없는 이미지/영상 생성)',
      statusText: diagnostics.museCli?.found
        ? `감지됨 (${diagnostics.museCli.version || '설치됨'})`
        : museCliInstalling
          ? `자동 설치 중... (${museCliInstallProgress?.percent ?? 0}%)`
          : museCliInstallProgress?.phase === 'failed'
            ? '자동 설치 실패 — 아래 버튼으로 다시 시도하세요'
            : '미설치 — 앱 실행 시 자동 설치됩니다',
      description: diagnostics.museCli?.found
        ? 'Muse CLI가 준비되었습니다. 환경 설정에서 Muse AI 로그인 쿠키를 연동해 바로 사용할 수 있습니다.'
        : '브라우저 없이 고속으로 Muse AI 이미지·영상을 생성할 수 있는 CLI 도구입니다. 앱 실행 시 자동으로 설치됩니다.',
      primaryDownload: null,
      links: [],
    },
    {
      id: 'gemini',
      required: false,
      ok: settings.hasGeminiApiKey,
      icon: Key,
      iconColor: 'text-amber-400',
      title: 'Gemini API 키 설정 (선택 · 음성 TTS/자동 자막)',
      statusText: settings.hasGeminiApiKey
        ? `연결됨 (${settings.maskedGeminiApiKey})`
        : '미설정 — 없어도 무료 웹 AI로 체험 가능 (음성 TTS/유료 이미지 원할 때만 입력)',
      description:
        '무료 체험만 하실 때는 비워두셔도 됩니다. 한국어 AI 성우 내레이션이나 유료 초고속 이미지 API를 추가로 쓰고 싶을 때만 입력하세요.',
      primaryDownload: null,
      links: [
        { label: 'Google AI Studio 무료 키 발급', url: 'https://aistudio.google.com/apikey' },
      ],
    },
    {
      id: 'youtube',
      required: false,
      ok: Boolean(settings.youtubeConnectedChannel),
      icon: Youtube,
      iconColor: 'text-red-500',
      title: 'YouTube 채널 자동 업로드 (선택)',
      statusText: settings.youtubeConnectedChannel
        ? `연결됨 (${settings.youtubeConnectedChannel.title})`
        : '미연결 — 완성된 MP4를 컴퓨터에 저장해 직접 올리거나, 나중에 연결 가능',
      description:
        '원클릭 유튜브 업로드가 필요할 때만 Google Cloud Console에서 OAuth Client ID/Secret을 발급받아 연결하세요.',
      primaryDownload: null,
      links: [
        {
          label: 'YouTube Data API v3 활성화',
          url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
        },
        {
          label: 'OAuth 사용자 인증 정보 발급',
          url: 'https://console.cloud.google.com/apis/credentials',
        },
      ],
    },
  ];

  const requiredMissingCount = items.filter((i) => i.required && !i.ok).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        {...dragProps}
        className={`w-full max-w-4xl max-h-[88vh] bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-950/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-indigo-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">초기 환경 설정 안내</h2>
              <p className="text-sm text-zinc-400">
                {requiredMissingCount > 0
                  ? `무료 체험 시작을 위해 필수 항목 ${requiredMissingCount}가지를 확인해주세요. (API 키 없이 무료 계정으로 바로 시작 가능)`
                  : '무료 웹 AI 체험 준비가 모두 끝났습니다! 아래 선택 항목은 필요할 때만 설정하세요.'}
              </p>
            </div>
          </div>
          <button
            onClick={() => setSetupGuideOpen(false)}
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
            title="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {items.map((item) => {
            const Icon = item.icon;
            const isFfmpegCard = item.id === 'ffmpeg';
            const isMuseCliCard = item.id === 'muse-cli';
            const cardStyle = item.required
              ? item.ok
                ? 'bg-emerald-500/10 border-2 border-emerald-500/50'
                : 'bg-amber-500/15 border-2 border-amber-400/80 shadow-md shadow-amber-500/10'
              : 'bg-zinc-950/60 border border-zinc-800';
            const iconBoxStyle = item.required
              ? item.ok
                ? 'bg-emerald-500/20 border-emerald-500/40'
                : 'bg-amber-500/20 border-amber-400/50'
              : 'bg-zinc-900 border-zinc-800';

            return (
              <div key={item.id} className={`p-4 rounded-xl transition ${cardStyle}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 w-full">
                    <div className={`mt-0.5 p-2 rounded-lg border ${iconBoxStyle}`}>
                      <Icon className={`w-4 h-4 ${item.iconColor}`} />
                    </div>
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base font-bold text-white">{item.title}</span>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-md font-bold ${
                            item.required
                              ? item.ok
                                ? 'bg-emerald-600 text-white'
                                : 'bg-red-600 text-white shadow-sm'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {item.required ? '필수' : '선택'}
                        </span>
                      </div>
                      <div
                        className={`text-sm font-semibold flex items-center gap-1.5 ${
                          item.ok
                            ? 'text-emerald-300'
                            : item.required
                              ? 'text-amber-200'
                              : 'text-zinc-400'
                        }`}
                      >
                        {item.ok ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        ) : (isFfmpegCard && ffmpegInstalling) || (isMuseCliCard && museCliInstalling) ? (
                          <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                        )}
                        <span>{item.statusText}</span>
                      </div>
                      <p
                        className={`text-sm leading-relaxed ${
                          item.required ? 'text-zinc-200' : 'text-zinc-400'
                        }`}
                      >
                        {item.description}
                      </p>

                      {isFfmpegCard && !item.ok && ffmpegInstallProgress && (
                        <div className="pt-1 space-y-1.5">
                          <div className="flex items-center justify-between text-xs text-zinc-200">
                            <span className="truncate">{ffmpegInstallProgress.message}</span>
                            {ffmpegInstalling && (
                              <span className="font-semibold shrink-0 ml-2">
                                {ffmpegInstallProgress.percent}%
                              </span>
                            )}
                          </div>
                          {ffmpegInstalling && (
                            <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 transition-all duration-200"
                                style={{
                                  width: `${Math.max(4, Math.min(100, ffmpegInstallProgress.percent))}%`,
                                }}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {isMuseCliCard && !item.ok && museCliInstallProgress && (
                        <div className="pt-1 space-y-1.5">
                          <div className="flex items-center justify-between text-xs text-zinc-200">
                            <span className="truncate">{museCliInstallProgress.message}</span>
                            {museCliInstalling && (
                              <span className="font-semibold shrink-0 ml-2">
                                {museCliInstallProgress.percent}%
                              </span>
                            )}
                          </div>
                          {museCliInstalling && (
                            <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 transition-all duration-200"
                                style={{
                                  width: `${Math.max(4, Math.min(100, museCliInstallProgress.percent))}%`,
                                }}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex flex-nowrap items-center gap-2 pt-1.5 overflow-x-auto">
                        {item.primaryDownload && (
                          <button
                            onClick={() =>
                              void window.flowcut.openExternal(item.primaryDownload!.url)
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {item.primaryDownload.label}
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {isFfmpegCard && !item.ok && (
                          ffmpegInstalling ? (
                            <button
                              onClick={() => void cancelFfmpegInstall()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              설치 취소
                            </button>
                          ) : (
                            <button
                              onClick={() => void installFfmpeg()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              FFmpeg 자동 설치
                            </button>
                          )
                        )}

                        {isMuseCliCard && !item.ok && (
                          museCliInstalling ? (
                            <button
                              onClick={() => void cancelMuseCliInstall()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              설치 취소
                            </button>
                          ) : (
                            <button
                              onClick={() => void installMuseCli()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Muse CLI 설치하기
                            </button>
                          )
                        )}

                        {item.links.map((link) => (
                          <button
                            key={link.url}
                            onClick={() => void window.flowcut.openExternal(link.url)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-indigo-300 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {link.label}
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-between gap-3">
          <button
            onClick={() => void refreshDiagnostics()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            다시 검사
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setSetupGuideOpen(false)}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-300 cursor-pointer"
            >
              나중에 하기
            </button>
            <button
              onClick={openSettings}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white cursor-pointer shadow-lg shadow-indigo-500/20"
            >
              <Settings className="w-4 h-4" />
              환경 설정 바로 열기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
