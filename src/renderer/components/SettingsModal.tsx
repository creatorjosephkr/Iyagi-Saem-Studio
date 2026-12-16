import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Key,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Youtube,
  Wrench,
  FolderOpen,
  Globe,
  Download,
  Sun,
  Moon,
  Volume2,
  Square,
  Loader2,
  Trash2,
} from 'lucide-react';
import { GEMINI_TTS_VOICES } from '../../shared/presets';
import type {
  ImageGenerationProvider,
  PlanProvider,
  ThemeMode,
  VideoGenerationProvider,
} from '../../shared/types';
import { useAppStore, type SettingsTabId } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { useDraggableModal } from '../utils/useDraggableModal';
import { EgoProfileSelector } from './EgoProfileSelector';

const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string }> = [
  { id: 'general', label: '기본 · 환경 진단' },
  { id: 'ai', label: 'AI 생성 · Muse CLI' },
  { id: 'gemini', label: 'Gemini API · 음성' },
  { id: 'youtube', label: '유튜브 연동' },
  { id: 'tools', label: '고급 경로 · BGM 도구' },
];

export const SettingsModal: React.FC = () => {
  const {
    project,
    settingsOpen,
    settingsInitialTab,
    setSettingsOpen,
    settings,
    diagnostics,
    sa3InstallProgress,
    sa3Installing,
    whisperInstallProgress,
    whisperInstalling,
    ffmpegInstallProgress,
    ffmpegInstalling,
    museCliInstallProgress,
    museCliInstalling,
    updateSettings,
    refreshDiagnostics,
    refreshEgoProfiles,
    installFfmpeg,
    cancelFfmpegInstall,
    installMuseCli,
    cancelMuseCliInstall,
    installWhisper,
    cancelWhisperInstall,
    installSa3,
    cancelSa3Install,
    autoInstallMissingDependencies,
    setToast,
  } = useAppStore();

  const [geminiKey, setGeminiKey] = useState('');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [planProvider, setPlanProvider] = useState<PlanProvider>('browser-gemini');
  const [imageProvider, setImageProvider] = useState<ImageGenerationProvider>('browser-flow');
  const [videoProvider, setVideoProvider] = useState<VideoGenerationProvider>('browser-flow');
  const [egoBrowserProfileId, setEgoBrowserProfileId] = useState('');
  const [planningModel, setPlanningModel] = useState<'gemini-4-hydrogen' | 'gemini-3.5-flash-lite' | 'gemini-4-neon'>('gemini-4-hydrogen');
  const [ttsModel, setTtsModel] = useState<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'>('gemini-3.8-flash-tts');
  const [ttsVoice, setTtsVoice] = useState('Kore');
  const [autoFitVideoToTts, setAutoFitVideoToTts] = useState(false);
  const [sttProvider, setSttProvider] = useState<'gemini' | 'whisper-local'>('gemini');
  const [ffmpegPath, setFfmpegPath] = useState('');
  const [egoPath, setEgoPath] = useState('');
  const [whisperPath, setWhisperPath] = useState('');
  const [sa3Path, setSa3Path] = useState('');
  const [museCliPath, setMuseCliPath] = useState('');
  const [museCliTempDir, setMuseCliTempDir] = useState('');
  const [museCookieDraft, setMuseCookieDraft] = useState('');
  const [syncingMuseCookies, setSyncingMuseCookies] = useState(false);
  const [museSyncNotice, setMuseSyncNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const [projectsDir, setProjectsDir] = useState('');
  const [managedToolsDir, setManagedToolsDir] = useState('');
  const [migratingToolsDir, setMigratingToolsDir] = useState<'move' | 'delete_and_reinstall' | null>(null);
  const [ytClientId, setYtClientId] = useState('');
  const [ytClientSecret, setYtClientSecret] = useState('');
  const [flowUrl, setFlowUrl] = useState('');
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(false);
  const [connectingYt, setConnectingYt] = useState(false);
  const [previewingTts, setPreviewingTts] = useState(false);
  const [playingTts, setPlayingTts] = useState(false);
  const [uninstallingTools, setUninstallingTools] = useState(false);
  const [confirmUninstallTools, setConfirmUninstallTools] = useState(false);
  const [checkingDiagIdx, setCheckingDiagIdx] = useState<number | null>(null);
  const [diagRecheckDone, setDiagRecheckDone] = useState(false);
  const diagCheckRunIdRef = useRef(0);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const { dragProps, isDragging } = useDraggableModal(settingsOpen);

  useEffect(() => {
    if (settingsOpen) {
      setActiveTab(settingsInitialTab);
      setDiagRecheckDone(false);
    } else {
      setConfirmUninstallTools(false);
      diagCheckRunIdRef.current += 1;
      setCheckingDiagIdx(null);
      setDiagRecheckDone(false);
    }
    return () => {
      diagCheckRunIdRef.current += 1;
    };
  }, [settingsOpen, settingsInitialTab]);

  useEffect(() => {
    if (settings && settingsOpen) {
      setTheme(settings.theme === 'light' ? 'light' : 'dark');
      setPlanProvider(settings.planProvider || 'browser-gemini');
      setImageProvider(
        settings.imageProvider === 'gemini-api' ||
          settings.imageProvider === 'browser-muse' ||
          settings.imageProvider === 'cli-muse'
          ? settings.imageProvider
          : 'browser-flow',
      );
      setVideoProvider(
        settings.videoProvider === 'ken-burns-local' ||
          settings.videoProvider === 'gemini-api' ||
          settings.videoProvider === 'browser-muse' ||
          settings.videoProvider === 'cli-muse'
          ? settings.videoProvider
          : 'browser-flow',
      );
      setPlanningModel(settings.planningModel);
      setTtsModel(settings.ttsModel);
      setTtsVoice(settings.ttsVoice);
      setAutoFitVideoToTts(Boolean(settings.autoFitVideoToTts));
      setSttProvider(settings.sttProvider);
      setFfmpegPath(settings.customFfmpegPath);
      setEgoPath(settings.customEgoBrowserPath);
      setEgoBrowserProfileId(settings.egoBrowserProfileId || '');
      setWhisperPath(settings.customWhisperPath);
      setSa3Path(settings.customSa3Path || '');
      setMuseCliPath(settings.customMuseCliPath || '');
      setMuseCliTempDir(settings.museCliTempDir || '');
      setMuseSyncNotice(null);
      setProjectsDir(settings.projectsRootDir);
      setManagedToolsDir(settings.managedToolsRootDir || '');
      setMigratingToolsDir(null);
      setYtClientId(settings.youtubeClientId);
      setFlowUrl(settings.flowSelectors.url);
      setGeminiKey('');
      setYtClientSecret('');
      setKeyTestResult(null);
      setConfirmDeleteKey(false);
      void refreshDiagnostics();
      void refreshEgoProfiles();
    }
  }, [settings, settingsOpen, refreshDiagnostics, refreshEgoProfiles]);

  const stopTtsPreviewAudio = () => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.currentTime = 0;
      ttsAudioRef.current = null;
    }
    setPlayingTts(false);
  };

  useEffect(() => {
    if (!settingsOpen) return;
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(theme);
    document.documentElement.style.colorScheme = theme;
    return () => {
      const savedTheme = useAppStore.getState().settings?.theme === 'light' ? 'light' : 'dark';
      document.documentElement.classList.remove('dark', 'light');
      document.documentElement.classList.add(savedTheme);
      document.documentElement.style.colorScheme = savedTheme;
    };
  }, [settingsOpen, theme]);

  useEffect(() => {
    if (!settingsOpen) {
      stopTtsPreviewAudio();
    }
    return () => {
      stopTtsPreviewAudio();
    };
  }, [settingsOpen]);

  const handlePreviewTtsVoice = async () => {
    if (playingTts) {
      stopTtsPreviewAudio();
      return;
    }
    if (!settings?.hasGeminiApiKey && !geminiKey.trim()) {
      setToast('TTS 음성 미리듣기를 사용하려면 Gemini API 키를 먼저 입력해주세요.');
      return;
    }
    setPreviewingTts(true);
    try {
      let audioPath: string;
      try {
        const res = await window.flowcut.previewTtsVoice({
          voice: ttsVoice,
          ttsModel,
          apiKeyOverride: geminiKey.trim() || undefined,
        });
        audioPath = res.audioPath;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('No handler registered') && project) {
          const fallback = await window.flowcut.generateTts({
            projectId: project.id,
            text: '안녕하세요, 이야기샘 스튜디오 기본 음성 미리듣기입니다.',
            voice: ttsVoice,
            filename: `preview_${ttsVoice}.wav`,
          });
          audioPath = fallback.audioPath;
        } else if (msg.includes('No handler registered')) {
          throw new Error('새 음성 미리듣기 기능을 적용하려면 앱(npm run dev)을 한 번 재시작해주세요.');
        } else {
          throw err;
        }
      }
      stopTtsPreviewAudio();
      const audio = new Audio(toMediaUrl(audioPath));
      ttsAudioRef.current = audio;
      audio.onended = () => {
        if (ttsAudioRef.current === audio) {
          ttsAudioRef.current = null;
        }
        setPlayingTts(false);
      };
      audio.onerror = () => {
        if (ttsAudioRef.current === audio) {
          ttsAudioRef.current = null;
        }
        setPlayingTts(false);
        setToast('음성 미리듣기 재생에 실패했습니다.');
      };
      setPlayingTts(true);
      await audio.play();
    } catch (err) {
      setPlayingTts(false);
      setToast(`음성 미리듣기 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPreviewingTts(false);
    }
  };

  if (!settingsOpen || !settings) return null;

  const handleSave = async () => {
    const patch: Record<string, unknown> = {
      theme,
      planProvider,
      imageProvider,
      videoProvider,
      planningModel,
      ttsModel,
      ttsVoice,
      autoFitVideoToTts,
      sttProvider,
      customFfmpegPath: ffmpegPath,
      customEgoBrowserPath: egoPath,
      egoBrowserProfileId,
      customWhisperPath: whisperPath,
      customSa3Path: sa3Path,
      customMuseCliPath: museCliPath,
      museCliTempDir,
      projectsRootDir: projectsDir,
      youtubeClientId: ytClientId,
      flowSelectors: { ...settings.flowSelectors, url: flowUrl },
    };
    if (geminiKey.trim()) patch.geminiApiKey = geminiKey.trim();
    if (ytClientSecret.trim()) patch.youtubeClientSecret = ytClientSecret.trim();
    await updateSettings(patch);
    if (geminiKey.trim()) setGeminiKey('');
    if (ytClientSecret.trim()) setYtClientSecret('');
    setToast('설정이 저장되었습니다.');
  };

  const handleTestKey = async () => {
    setTestingKey(true);
    try {
      const res = await window.flowcut.testGeminiKey(geminiKey.trim());
      setKeyTestResult(res);
    } finally {
      setTestingKey(false);
    }
  };

  const handleDeleteKey = async () => {
    if (!settings.hasGeminiApiKey || deletingKey) return;
    setDeletingKey(true);
    try {
      await updateSettings({ geminiApiKey: '' });
      setGeminiKey('');
      setKeyTestResult(null);
      setConfirmDeleteKey(false);
      setToast('저장된 Gemini API 키가 삭제되었습니다.');
    } catch (err) {
      setToast(`Gemini API 키 삭제 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeletingKey(false);
    }
  };

  const handleConnectYouTube = async () => {
    setConnectingYt(true);
    try {
      await handleSavePartialForOAuth();
      const ch = await window.flowcut.connectYouTube();
      const updated = await window.flowcut.getSettings();
      useAppStore.setState({ settings: updated });
      setToast(`YouTube 채널 "${ch?.title}" 연결 완료!`);
    } catch (err) {
      setToast(`YouTube 연결 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setConnectingYt(false);
    }
  };

  const handleSavePartialForOAuth = async () => {
    const patch: Record<string, unknown> = { youtubeClientId: ytClientId };
    if (ytClientSecret.trim()) patch.youtubeClientSecret = ytClientSecret.trim();
    await updateSettings(patch);
  };

  const handleDisconnectYouTube = async () => {
    await window.flowcut.disconnectYouTube();
    const updated = await window.flowcut.getSettings();
    useAppStore.setState({ settings: updated });
    setToast('YouTube 연결이 해제되었습니다.');
  };

  const handleUninstallAllManagedTools = async () => {
    setUninstallingTools(true);
    try {
      const res = await window.flowcut.uninstallAllManagedTools();
      await refreshDiagnostics();
      setToast(res.message);
    } catch (err) {
      setToast(`추가 설치 제거 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUninstallingTools(false);
      setConfirmUninstallTools(false);
    }
  };

  const handleChangeManagedToolsRootDir = async (mode: 'move' | 'delete_and_reinstall') => {
    const targetDir = managedToolsDir.trim();
    if (!targetDir) {
      setToast('저장 경로를 선택해주세요.');
      return;
    }
    setMigratingToolsDir(mode);
    try {
      const res = await window.flowcut.changeManagedToolsRootDir({ targetDir, mode });
      if (!res.ok) {
        setToast(res.message);
        return;
      }
      const updated = await window.flowcut.getSettings();
      useAppStore.setState({ settings: updated });
      setManagedToolsDir(updated.managedToolsRootDir);
      await refreshDiagnostics();
      setToast(res.message);
      if (mode === 'delete_and_reinstall' && res.changed) {
        void autoInstallMissingDependencies();
      }
    } catch (err) {
      setToast(`저장 경로 변경 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMigratingToolsDir(null);
    }
  };

  const installedSa3BgmModels = (diagnostics?.sa3Cli?.installedModels ?? []).filter(
    (m) => m !== 'small-sfx',
  );
  const hasSa3SfxModel = (diagnostics?.sa3Cli?.installedModels ?? []).includes('small-sfx');

  const formatBytes = (bytes?: number): string | null => {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
    if (bytes >= 1024 * 1024 * 1024) {
      const gb = bytes / (1024 * 1024 * 1024);
      return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
      return `${Math.round(bytes / 1024)} KB`;
    }
    return `${bytes} B`;
  };

  const renderDiagnosticPath = (label: string, targetPath?: string, sizeBytes?: number) => {
    if (!targetPath) return null;
    const sizeText = formatBytes(sizeBytes);
    return (
      <button
        type="button"
        onClick={() => void window.flowcut.showItemInFolder(targetPath)}
        title={`${targetPath} (클릭하여 폴더에서 보기)`}
        className="mt-1 w-full text-left flex items-start gap-1 text-[11px] leading-snug text-zinc-400 hover:text-indigo-400 transition-colors cursor-pointer group"
      >
        <span className="shrink-0 text-zinc-500">
          {label}
          {sizeText ? ` (${sizeText})` : ''}:
        </span>
        <span className="font-mono break-all line-clamp-2 group-hover:underline">{targetPath}</span>
      </button>
    );
  };

  const renderSizeBadge = (bytes?: number) => {
    const sizeText = formatBytes(bytes);
    if (!sizeText) return null;
    return <span className="text-[11px] font-mono text-zinc-400 shrink-0">{sizeText}</span>;
  };

  const handleRecheckDiagnostics = async () => {
    if (checkingDiagIdx !== null) return;
    const runId = ++diagCheckRunIdRef.current;
    setDiagRecheckDone(false);
    const refreshPromise = refreshDiagnostics();
    for (let i = 0; i < 6; i++) {
      if (diagCheckRunIdRef.current !== runId) return;
      setCheckingDiagIdx(i);
      await new Promise((r) => setTimeout(r, 130));
    }
    await refreshPromise;
    if (diagCheckRunIdRef.current !== runId) return;
    setCheckingDiagIdx(null);
    setDiagRecheckDone(true);
  };

  const getDiagCardClass = (idx: number) => {
    const base = 'p-2.5 rounded-lg flex flex-col justify-between gap-2 transition-all duration-150';
    if (checkingDiagIdx === idx) {
      return `${base} bg-indigo-500/5 border border-indigo-500 ring-1 ring-indigo-500/40`;
    }
    if (checkingDiagIdx !== null && idx > checkingDiagIdx) {
      return `${base} bg-zinc-900 border border-zinc-800 opacity-60`;
    }
    return `${base} bg-zinc-900 border border-zinc-800`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2.5">
      <div
        {...dragProps}
        className={`settings-modal-compact w-[97vw] max-w-[1440px] max-h-[95vh] bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        <div className="px-5 py-2.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">환경 설정 & API / 도구 연동</h2>
          <button
            onClick={() => setSettingsOpen(false)}
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2 border-b border-zinc-800 bg-zinc-950/60 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {SETTINGS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap transition cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/70'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
          {activeTab === 'general' && (
            <>
              {/* Theme */}
              <section className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-zinc-200">앱 실행 기본 색상 테마</div>
            <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-1 gap-1">
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                다크
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  theme === 'light'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                라이트
              </button>
            </div>
          </section>

          {/* Diagnostics */}
          <section className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                <Wrench className="w-4 h-4 text-indigo-400" />
                시스템 환경 진단 ({diagnostics?.platform} / {diagnostics?.arch})
              </div>
              <div className="flex items-center gap-3">
                {diagnostics &&
                  (!diagnostics.ffmpeg.found ||
                    !diagnostics.ffprobe.found ||
                    !diagnostics.museCli?.found ||
                    !diagnostics.whisperCli.found ||
                    !diagnostics.whisperCli.hasModel ||
                    !diagnostics.sa3Cli?.found ||
                    !(diagnostics.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx') ||
                    !(diagnostics.sa3Cli.installedModels ?? []).includes('small-sfx')) && (
                    <button
                      type="button"
                      disabled={ffmpegInstalling || museCliInstalling || whisperInstalling || sa3Installing}
                      onClick={() => void autoInstallMissingDependencies()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      미설치 항목 자동 설치
                    </button>
                  )}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={checkingDiagIdx !== null}
                    onClick={() => void handleRecheckDiagnostics()}
                    className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:underline disabled:opacity-60 cursor-pointer"
                  >
                    {checkingDiagIdx !== null && <Loader2 className="w-3 h-3 animate-spin" />}
                    {checkingDiagIdx !== null ? '검사 중...' : '다시 검사'}
                  </button>
                  {diagRecheckDone && checkingDiagIdx === null && (
                    <span className="text-xs font-semibold text-red-400">(검사 완료)</span>
                  )}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 text-sm">
              <div className={getDiagCardClass(0)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">FFmpeg & HW 인코더</div>
                    {renderSizeBadge(diagnostics?.ffmpeg.sizeBytes)}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 0 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.ffmpeg.found && diagnostics?.ffprobe.found ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : ffmpegInstalling ? (
                          <Loader2 className="w-4 h-4 text-emerald-400 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.ffmpeg.found && diagnostics?.ffprobe.found
                            ? diagnostics.ffmpeg.hwEncoder
                            : ffmpegInstalling
                              ? `설치 중 (${ffmpegInstallProgress?.percent ?? 0}%)`
                              : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath('경로', diagnostics?.ffmpeg.path)}
                </div>
                {ffmpegInstalling ? (
                  <button
                    type="button"
                    onClick={() => void cancelFfmpegInstall()}
                    className="w-full py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-red-300 cursor-pointer"
                  >
                    설치 취소
                  </button>
                ) : !(diagnostics?.ffmpeg.found && diagnostics?.ffprobe.found) ? (
                  <button
                    type="button"
                    onClick={() => void installFfmpeg()}
                    className="w-full py-1 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    FFmpeg 설치하기
                  </button>
                ) : null}
              </div>

              <div className={getDiagCardClass(1)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">ego-browser</div>
                    {renderSizeBadge(diagnostics?.egoBrowser.sizeBytes)}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 1 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.egoBrowser.found ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.egoBrowser.found ? diagnostics.egoBrowser.version || '설치됨' : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath('경로', diagnostics?.egoBrowser.path)}
                </div>
                {!diagnostics?.egoBrowser.found && (
                  <button
                    type="button"
                    onClick={() => void window.flowcut.openExternal('https://lite.ego.app/ko')}
                    className="w-full py-1 px-2 rounded bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    다운로드
                  </button>
                )}
              </div>

              <div className={getDiagCardClass(2)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">whisper-cli (옵션)</div>
                    {renderSizeBadge(
                      diagnostics?.whisperCli.modelSizeBytes ?? diagnostics?.whisperCli.sizeBytes,
                    )}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 2 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.whisperCli.found && diagnostics?.whisperCli.hasModel ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : whisperInstalling ? (
                          <Loader2 className="w-4 h-4 text-emerald-400 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.whisperCli.found
                            ? diagnostics.whisperCli.hasModel
                              ? '설치됨 (모델 준비됨)'
                              : whisperInstalling
                                ? `설치 중 (${whisperInstallProgress?.percent ?? 0}%)`
                                : '설치됨 (모델 필요)'
                            : whisperInstalling
                              ? `설치 중 (${whisperInstallProgress?.percent ?? 0}%)`
                              : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath(
                    'CLI',
                    diagnostics?.whisperCli.path,
                    diagnostics?.whisperCli.sizeBytes,
                  )}
                  {renderDiagnosticPath(
                    '모델',
                    diagnostics?.whisperCli.modelPath,
                    diagnostics?.whisperCli.modelSizeBytes,
                  )}
                </div>
                {whisperInstalling ? (
                  <button
                    type="button"
                    onClick={() => void cancelWhisperInstall()}
                    className="w-full py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-red-300 cursor-pointer"
                  >
                    설치 취소
                  </button>
                ) : !(diagnostics?.whisperCli.found && diagnostics?.whisperCli.hasModel) ? (
                  <button
                    type="button"
                    onClick={() => void installWhisper()}
                    className="w-full py-1 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Whisper 설치하기
                  </button>
                ) : null}
              </div>

              <div className={getDiagCardClass(3)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">Muse CLI (옵션)</div>
                    {renderSizeBadge(diagnostics?.museCli?.sizeBytes)}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 3 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.museCli?.found ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : museCliInstalling ? (
                          <Loader2 className="w-4 h-4 text-emerald-400 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.museCli?.found
                            ? diagnostics.museCli.hasCookies
                              ? '설치됨 · 쿠키 연동'
                              : '설치됨 · 쿠키 필요'
                            : museCliInstalling
                              ? `설치 중 (${museCliInstallProgress?.percent ?? 0}%)`
                              : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath('경로', diagnostics?.museCli?.path)}
                </div>
                {museCliInstalling ? (
                  <button
                    type="button"
                    onClick={() => void cancelMuseCliInstall()}
                    className="w-full py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-red-300 cursor-pointer"
                  >
                    설치 취소
                  </button>
                ) : !diagnostics?.museCli?.found ? (
                  <button
                    type="button"
                    onClick={() => void installMuseCli()}
                    className="w-full py-1 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Muse CLI 설치하기
                  </button>
                ) : null}
              </div>

              <div className={getDiagCardClass(4)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">SA3 CLI (로컬 BGM)</div>
                    {renderSizeBadge(diagnostics?.sa3Cli?.bgmModelsSizeBytes)}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 4 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.sa3Cli?.found &&
                        (diagnostics.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx') ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : sa3Installing && sa3InstallProgress?.variant !== 'small-sfx' ? (
                          <Loader2 className="w-4 h-4 text-emerald-400 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.sa3Cli?.found && installedSa3BgmModels.length > 0
                            ? `설치됨 (${installedSa3BgmModels.join(', ')})`
                            : sa3Installing && sa3InstallProgress?.variant !== 'small-sfx'
                              ? `설치 중 (${sa3InstallProgress?.percent ?? 0}%)`
                              : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath(
                    'CLI',
                    diagnostics?.sa3Cli?.path,
                    diagnostics?.sa3Cli?.sizeBytes,
                  )}
                  {installedSa3BgmModels.length > 0 &&
                    renderDiagnosticPath(
                      '모델',
                      diagnostics?.sa3Cli?.modelsDir,
                      diagnostics?.sa3Cli?.bgmModelsSizeBytes,
                    )}
                </div>
                {sa3Installing && sa3InstallProgress?.variant !== 'small-sfx' ? (
                  <button
                    type="button"
                    onClick={() => void cancelSa3Install()}
                    className="w-full py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-red-300 cursor-pointer"
                  >
                    설치 취소
                  </button>
                ) : !(
                    diagnostics?.sa3Cli?.found &&
                    (diagnostics.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx')
                  ) ? (
                  <button
                    type="button"
                    disabled={sa3Installing}
                    onClick={() =>
                      void installSa3(
                        settings.sa3Model && settings.sa3Model !== 'small-sfx'
                          ? settings.sa3Model
                          : 'small-music',
                      )
                    }
                    className="w-full py-1 px-2 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    SA3 BGM 설치하기
                  </button>
                ) : null}
              </div>

              <div className={getDiagCardClass(5)}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-zinc-400 text-xs">SA3 CLI (로컬 효과음)</div>
                    {renderSizeBadge(diagnostics?.sa3Cli?.sfxModelSizeBytes)}
                  </div>
                  <div className="mt-1 font-medium flex items-center gap-1.5">
                    {checkingDiagIdx === 5 ? (
                      <>
                        <Loader2 className="w-4 h-4 text-indigo-400 shrink-0 animate-spin" />
                        <span className="truncate text-indigo-300">검사 중...</span>
                      </>
                    ) : (
                      <>
                        {diagnostics?.sa3Cli?.found &&
                        (diagnostics.sa3Cli.installedModels ?? []).includes('small-sfx') ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : sa3Installing && sa3InstallProgress?.variant === 'small-sfx' ? (
                          <Loader2 className="w-4 h-4 text-amber-400 shrink-0 animate-spin" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {diagnostics?.sa3Cli?.found && hasSa3SfxModel
                            ? '설치됨 (small-sfx)'
                            : sa3Installing && sa3InstallProgress?.variant === 'small-sfx'
                              ? `설치 중 (${sa3InstallProgress?.percent ?? 0}%)`
                              : '미설치'}
                        </span>
                      </>
                    )}
                  </div>
                  {renderDiagnosticPath(
                    'CLI',
                    diagnostics?.sa3Cli?.path,
                    diagnostics?.sa3Cli?.sizeBytes,
                  )}
                  {hasSa3SfxModel &&
                    renderDiagnosticPath(
                      '모델',
                      diagnostics?.sa3Cli?.modelsDir,
                      diagnostics?.sa3Cli?.sfxModelSizeBytes,
                    )}
                </div>
                {sa3Installing && sa3InstallProgress?.variant === 'small-sfx' ? (
                  <button
                    type="button"
                    onClick={() => void cancelSa3Install()}
                    className="w-full py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-red-300 cursor-pointer"
                  >
                    설치 취소
                  </button>
                ) : !(
                    diagnostics?.sa3Cli?.found &&
                    (diagnostics.sa3Cli.installedModels ?? []).includes('small-sfx')
                  ) ? (
                  <button
                    type="button"
                    disabled={sa3Installing}
                    onClick={() => void installSa3('small-sfx')}
                    className="w-full py-1 px-2 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    SA3 효과음 설치하기
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {/* Managed local AI models & tools storage path */}
          <section className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                <FolderOpen className="w-4 h-4 text-indigo-400 shrink-0" />
                로컬 모델 · 도구 저장 경로 (FFmpeg · Whisper · SA3)
              </div>
              <p className="text-xs text-zinc-400">
                앱이 자동 설치하는 로컬 AI 모델과 도구 저장 위치입니다. 외장 드라이브나 다른 디스크로 변경해 메인 드라이브 용량을 절약할 수 있습니다.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={managedToolsDir}
                onChange={(e) => setManagedToolsDir(e.target.value)}
                disabled={Boolean(migratingToolsDir)}
                placeholder="로컬 모델·도구 저장 폴더 경로"
                className="flex-1 min-w-[260px] px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-white disabled:opacity-60"
              />
              <button
                type="button"
                disabled={Boolean(migratingToolsDir)}
                onClick={async () => {
                  const picked = await window.flowcut.pickDirectory('로컬 모델·도구 저장 폴더 선택');
                  if (picked) setManagedToolsDir(picked);
                }}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                폴더 선택
              </button>
              <button
                type="button"
                disabled={!settings.managedToolsRootDir}
                onClick={() => void window.flowcut.showItemInFolder(settings.managedToolsRootDir)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs text-zinc-300 cursor-pointer shrink-0"
              >
                현재 폴더 열기
              </button>
            </div>
            {managedToolsDir.trim() &&
              managedToolsDir.trim() !== (settings.managedToolsRootDir || '').trim() && (
                <div className="p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/30 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-indigo-200">
                    저장 경로를 변경하면 기존에 설치된 모델·도구 처리 방식을 선택하세요.
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        Boolean(migratingToolsDir) ||
                        ffmpegInstalling ||
                        whisperInstalling ||
                        sa3Installing
                      }
                      onClick={() => void handleChangeManagedToolsRootDir('move')}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      {migratingToolsDir === 'move' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          이동 중...
                        </>
                      ) : (
                        '기존 파일 이동 후 적용'
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={
                        Boolean(migratingToolsDir) ||
                        ffmpegInstalling ||
                        whisperInstalling ||
                        sa3Installing
                      }
                      onClick={() => void handleChangeManagedToolsRootDir('delete_and_reinstall')}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      {migratingToolsDir === 'delete_and_reinstall' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          삭제 후 재설치 중...
                        </>
                      ) : (
                        '기존 파일 삭제 후 재설치'
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(migratingToolsDir)}
                      onClick={() => setManagedToolsDir(settings.managedToolsRootDir || '')}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs text-zinc-300 cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                </div>
              )}
          </section>

          {/* Uninstall all app-managed optional dependencies */}
          <section className="p-3 rounded-xl bg-red-500/5 border border-red-500/25 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-red-200">
                  <Trash2 className="w-4 h-4 text-red-400 shrink-0" />
                  추가 설치 항목 모두 제거
                </div>
                <p className="text-xs text-zinc-400">
                  앱에서 설치한 FFmpeg · Whisper · Muse CLI · SA3 런타임과 모델 파일을 모두 삭제합니다. (프로젝트 파일과 설정은 유지되며, 시스템에 별도 설치된 도구는 삭제하지 않습니다.)
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {confirmUninstallTools ? (
                  <>
                    <button
                      type="button"
                      disabled={uninstallingTools}
                      onClick={() => setConfirmUninstallTools(false)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer disabled:opacity-50"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={uninstallingTools}
                      onClick={() => void handleUninstallAllManagedTools()}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {uninstallingTools ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          제거 중...
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          정말 모두 제거
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={uninstallingTools}
                    onClick={() => setConfirmUninstallTools(true)}
                    className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-xs font-semibold text-red-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    추가 설치 모두 제거
                  </button>
                )}
              </div>
            </div>
          </section>
            </>
          )}

          {activeTab === 'ai' && (
            <>
          {/* AI Service Provider Modes (Free Web Account Default vs Optional Paid API) */}
          <section className="p-3 rounded-xl bg-indigo-500/5 border border-indigo-500/25 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-semibold text-white">
                <Globe className="w-4 h-4 text-sky-400" />
                AI 생성 서비스 선택 (무료 웹 계정 기본 · 유료 API 선택)
              </div>
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-semibold">
                초보자 무료 체험 권장
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              유료 API 키 없이도 Ego 브라우저로 ChatGPT · Gemini 웹 · Google Flow 무료 계정에 로그인해 기획·이미지·영상을 만들 수 있습니다.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-zinc-300 mb-1 font-medium">1) 기획·대본 생성 방식</label>
                <select
                  value={planProvider}
                  onChange={(e) => setPlanProvider(e.target.value as PlanProvider)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="browser-gemini">Gemini 웹 (무료 브라우저)</option>
                  <option value="browser-chatgpt">ChatGPT 웹 (무료 브라우저)</option>
                  <option value="gemini-api">Gemini API (유료)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-300 mb-1 font-medium">2) 이미지 생성 방식</label>
                <select
                  value={imageProvider}
                  onChange={(e) => setImageProvider(e.target.value as ImageGenerationProvider)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="browser-flow">Google Flow (무료/유료)</option>
                  <option value="browser-muse">Muse AI (Ego 브라우저)</option>
                  <option value="cli-muse">Muse CLI (고속·브라우저 없음)</option>
                  <option value="gemini-api">Google API (유료)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-300 mb-1 font-medium">3) 영상 클립 생성 방식</label>
                <select
                  value={videoProvider}
                  onChange={(e) => setVideoProvider(e.target.value as VideoGenerationProvider)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="browser-flow">Google Flow (무료/유료)</option>
                  <option value="browser-muse">Muse AI (Ego 브라우저)</option>
                  <option value="cli-muse">Muse CLI (고속·브라우저 없음)</option>
                  <option value="ken-burns-local">모션그래픽 (무료)</option>
                  <option value="gemini-api">Google API (유료)</option>
                </select>
              </div>
            </div>
            <div className="pt-2 border-t border-indigo-500/20">
              <EgoProfileSelector
                layout="stacked"
                label="4) Ego 브라우저 프로필 (다중 Google · ChatGPT 계정 전환)"
                value={egoBrowserProfileId}
                onChange={setEgoBrowserProfileId}
              />
              <p className="text-[11px] text-zinc-400 mt-1">
                Ego 브라우저에 여러 프로필을 만들어 두면 ChatGPT·Gemini·Google Flow 작업 시 원하는 프로필(계정)로 바로 전환할 수 있습니다.
              </p>
            </div>
          </section>

          <section className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-zinc-200">
                <span className="font-semibold text-white">Muse CLI:</span>{' '}
                {diagnostics?.museCli?.found
                  ? `설치됨 (${diagnostics.museCli.version || 'OK'})`
                  : museCliInstalling
                    ? `설치 중... (${museCliInstallProgress?.percent ?? 0}%)`
                    : '미설치'}
                {' · '}
                <span className={diagnostics?.museCli?.hasCookies ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {diagnostics?.museCli?.hasCookies ? '쿠키 연동됨' : '쿠키 필요'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={museCliInstalling}
                  onClick={async () => {
                    await installMuseCli();
                    const latestProgress = useAppStore.getState().museCliInstallProgress;
                    if (latestProgress?.message) {
                      setToast(latestProgress.message);
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg disabled:opacity-50 text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                    diagnostics?.museCli?.found
                      ? 'bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {museCliInstalling ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Muse CLI 설치 중...
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      {diagnostics?.museCli?.found ? 'Muse CLI 업데이트' : 'Muse CLI 설치하기'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={syncingMuseCookies}
                  onClick={async () => {
                    setSyncingMuseCookies(true);
                    setMuseSyncNotice(null);
                    try {
                      const res = await window.flowcut.syncMuseCliCookies();
                      setMuseSyncNotice(res);
                      setToast(res.message);
                      await refreshDiagnostics();
                    } finally {
                      setSyncingMuseCookies(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium text-white cursor-pointer"
                >
                  {syncingMuseCookies ? '가져오는 중...' : '브라우저에서 로그인 가져오기'}
                </button>
              </div>
            </div>
            {museCliInstallProgress &&
              (museCliInstalling ||
                museCliInstallProgress.phase === 'failed' ||
                museCliInstallProgress.phase === 'cancelled') && (
                <div className="space-y-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 px-3 py-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`truncate ${
                        museCliInstallProgress.phase === 'failed'
                          ? 'text-red-300'
                          : museCliInstallProgress.phase === 'cancelled'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {museCliInstallProgress.message}
                      {museCliInstalling ? ` (${museCliInstallProgress.percent}%)` : ''}
                    </span>
                    {museCliInstalling && (
                      <button
                        type="button"
                        onClick={() => void cancelMuseCliInstall()}
                        className="text-red-300 hover:underline shrink-0 cursor-pointer"
                      >
                        취소
                      </button>
                    )}
                  </div>
                  {museCliInstalling && (
                    <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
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
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={museCookieDraft}
                onChange={(e) => setMuseCookieDraft(e.target.value)}
                placeholder="hatch_sess 쿠키 값 붙여넣기 (또는 hatch_sess=...)"
                className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
              />
              <button
                type="button"
                disabled={!museCookieDraft.trim()}
                onClick={async () => {
                  const res = await window.flowcut.saveMuseCliCookies(museCookieDraft);
                  setMuseSyncNotice(res);
                  setToast(res.message);
                  if (res.ok) {
                    setMuseCookieDraft('');
                    await refreshDiagnostics();
                  }
                }}
                className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-sm font-medium text-zinc-200 cursor-pointer shrink-0"
              >
                쿠키 저장
              </button>
            </div>
            {museSyncNotice && (
              <p
                className={`text-sm leading-relaxed rounded-lg px-3 py-2 border ${
                  museSyncNotice.ok
                    ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
                    : 'text-amber-300 bg-amber-500/10 border-amber-500/30'
                }`}
              >
                {museSyncNotice.message}
              </p>
            )}
            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 px-3 py-2.5 text-sm leading-relaxed text-zinc-300 space-y-1">
              <div className="font-semibold text-zinc-100">Muse CLI 로그인 쿠키 설정 안내</div>
              <div>
                <span className="font-medium text-indigo-300">방법 1 (자동 연동 · 추천):</span>{' '}
                위 <span className="font-bold text-zinc-100">[브라우저에서 로그인 가져오기]</span>를 누르세요.
                macOS에서는 크롬·파이어폭스에서 자동으로 가져오며,{' '}
                <span className="text-zinc-100">Windows에서는 크롬 보안 암호화 정책상 전용 Muse.ai 로그인 창이 자동으로 열립니다</span>
                (창에서 로그인을 마치면 쿠키가 자동 저장되고 창이 닫힙니다).
              </div>
              <div>
                <span className="font-medium text-amber-300">방법 2 (직접 쿠키 입력):</span>{' '}
                브라우저의 <span className="text-zinc-100">muse.ai</span> 탭에서 개발자도구(Mac{' '}
                <span className="text-zinc-100">Cmd+Option+I</span> / Windows{' '}
                <span className="text-zinc-100">F12</span>) → <span className="text-zinc-100">Application</span> →{' '}
                <span className="text-zinc-100">Cookies</span> → <span className="text-zinc-100">https://muse.ai</span>에서{' '}
                <span className="text-zinc-100">hatch_sess</span> 값을 복사해 위 입력칸에 붙여넣고{' '}
                <span className="text-zinc-100">[쿠키 저장]</span>을 누르세요.
              </div>
            </div>
            <input
              type="text"
              value={museCliPath}
              onChange={(e) => setMuseCliPath(e.target.value)}
              placeholder="Muse CLI 경로 (옵션, 예: ~/.local/bin/muse-cli)"
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
            <div className="space-y-1.5 pt-1">
              <label className="block text-xs font-medium text-zinc-300">
                Muse CLI 임시 작업 폴더 (이미지·영상 생성용)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={museCliTempDir}
                  onChange={(e) => setMuseCliTempDir(e.target.value)}
                  placeholder="비워두면 시스템 기본 임시 폴더 사용 (예: /Volumes/work/tmp)"
                  className="flex-1 min-w-[240px] px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.flowcut.pickDirectory('Muse CLI 임시 작업 폴더 선택');
                    if (picked) setMuseCliTempDir(picked);
                  }}
                  className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  폴더 선택
                </button>
                {museCliTempDir.trim() && (
                  <>
                    <button
                      type="button"
                      onClick={() => void window.flowcut.showItemInFolder(museCliTempDir.trim())}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer shrink-0"
                    >
                      열기
                    </button>
                    <button
                      type="button"
                      onClick={() => setMuseCliTempDir('')}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-400 cursor-pointer shrink-0"
                    >
                      기본값
                    </button>
                  </>
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                이미지·영상 생성 중 내려받는 임시 파일을 지정한 볼륨에 저장하고 생성 완료 후 자동 삭제합니다.
              </p>
            </div>
          </section>
            </>
          )}

          {activeTab === 'gemini' && (
            <>
          {/* Gemini API */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-base font-semibold text-white">
                <Key className="w-4 h-4 text-amber-400" />
                Gemini API 설정 (선택 · 자체 TTS · STT · 유료 이미지용)
              </div>
              <button
                onClick={() => void window.flowcut.openExternal('https://aistudio.google.com/apikey')}
                className="flex items-center gap-1 text-sm text-indigo-400 hover:underline cursor-pointer"
              >
                Google AI Studio 무료 키 발급 <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder={
                  settings.hasGeminiApiKey
                    ? `저장됨: ${settings.maskedGeminiApiKey} (변경 시에만 새 키 입력)`
                    : 'AIza... Gemini API 키 입력'
                }
                className="flex-1 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={() => void handleTestKey()}
                disabled={testingKey || !geminiKey.trim()}
                className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-sm font-medium text-white cursor-pointer"
              >
                {testingKey ? '테스트 중...' : '연결 테스트'}
              </button>
              {settings.hasGeminiApiKey &&
                (confirmDeleteKey ? (
                  <>
                    <button
                      type="button"
                      disabled={deletingKey}
                      onClick={() => setConfirmDeleteKey(false)}
                      className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={deletingKey}
                      onClick={() => void handleDeleteKey()}
                      className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {deletingKey ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          삭제 중...
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          삭제 확인
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteKey(true)}
                    className="px-3.5 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-sm font-medium text-red-300 flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    키 삭제
                  </button>
                ))}
            </div>
            {keyTestResult && (
              <div
                className={`text-sm px-3 py-2 rounded-lg ${
                  keyTestResult.ok
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-red-500/15 text-red-300 border border-red-500/30'
                }`}
              >
                {keyTestResult.message}
              </div>
            )}
            <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 text-sm leading-relaxed text-zinc-300 space-y-2">
              <div className="font-semibold text-white">Gemini API 요금제 · 무료 사용 범위 안내</div>
              <div>
                <span className="font-semibold text-amber-300">유료 요금제(결제 계정 연결) 필요 항목:</span>{' '}
                Gemini API를 통한 <span className="text-zinc-100">이미지 생성</span>,{' '}
                <span className="text-zinc-100">영상 생성(Veo)</span>,{' '}
                <span className="text-zinc-100">BGM 생성(Lyria)</span> 및 대량·연속 TTS/STT 호출은 Google AI Studio 유료 결제 연결이 필요합니다.
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-emerald-300">무료로 이용 가능한 항목과 범위:</div>
                <ul className="list-disc list-inside space-y-0.5 text-zinc-300">
                  <li>
                    <span className="font-medium text-zinc-100">Gemini API 무료 티어:</span>{' '}
                    텍스트 기획·대본 작성, 프롬프트 번역, 소량 테스트용 TTS·STT(일일·분당 무료 할당량 범위 내, 초과 시 429 제한 발생)
                  </li>
                  <li>
                    <span className="font-medium text-zinc-100">API 키 없이 100% 무료 사용:</span>{' '}
                    기획(Gemini 웹·ChatGPT 웹), 이미지·영상(Google Flow·Muse AI·로컬 모션그래픽), 자막 STT(로컬 Whisper CLI), BGM(로컬 SA3)
                  </li>
                </ul>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">기획 생성 모델 (무료 티어 권장)</label>
                <select
                  value={planningModel}
                  onChange={(e) => setPlanningModel(e.target.value as typeof planningModel)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (균형/추천)</option>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (초고속/저비용)</option>
                  <option value="gemini-4-neon">gemini-4-neon (고지능 기획)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">자체 TTS 모델 & 기본 음성</label>
                <div className="flex gap-2">
                  <select
                    value={ttsModel}
                    onChange={(e) => {
                      stopTtsPreviewAudio();
                      setTtsModel(e.target.value as typeof ttsModel);
                    }}
                    className="flex-1 min-w-0 px-2 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                  >
                    <option value="gemini-3.8-flash-tts">3.8 Flash TTS</option>
                    <option value="gemini-3.8-flash-lite-tts">3.8 Lite TTS</option>
                  </select>
                  <select
                    value={ttsVoice}
                    onChange={(e) => {
                      stopTtsPreviewAudio();
                      setTtsVoice(e.target.value);
                    }}
                    className="flex-1 min-w-0 px-2 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                  >
                    {GEMINI_TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.id}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={previewingTts}
                    onClick={() => void handlePreviewTtsVoice()}
                    title={playingTts ? '미리듣기 중지' : '선택한 기본 음성 미리듣기'}
                    className="shrink-0 px-2.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-semibold text-zinc-200 flex items-center gap-1 cursor-pointer"
                  >
                    {previewingTts ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        생성 중
                      </>
                    ) : playingTts ? (
                      <>
                        <Square className="w-3.5 h-3.5 text-red-400" />
                        중지
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-indigo-400" />
                        미리듣기
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoFitVideoToTts}
                onChange={(e) => setAutoFitVideoToTts(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-violet-500 cursor-pointer"
              />
              <span>생성된 TTS 길이에 맞춰 영상 클립 길이 자동 조절</span>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">음성 인식(STT) 엔진</label>
                <select
                  value={sttProvider}
                  onChange={(e) => setSttProvider(e.target.value as typeof sttProvider)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                >
                  <option value="gemini">Gemini 멀티모달 STT (기본/정확한 한국어)</option>
                  <option value="whisper-local">로컬 whisper.cpp CLI (오프라인)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">프로젝트 저장 폴더</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={projectsDir}
                    onChange={(e) => setProjectsDir(e.target.value)}
                    className="flex-1 px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
                  />
                  <button
                    onClick={async () => {
                      const d = await window.flowcut.pickDirectory('프로젝트 저장 폴더 선택');
                      if (d) setProjectsDir(d);
                    }}
                    className="px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </section>
            </>
          )}

          {activeTab === 'youtube' && (
            <>
          {/* YouTube OAuth */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-semibold text-white whitespace-nowrap">
                <Youtube className="w-4 h-4 text-red-500 shrink-0" />
                유튜브 자동 업로드 OAuth 2.0 설정 (내부용 데스크톱 앱)
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  onClick={() =>
                    void window.flowcut.openExternal(
                      'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
                    )
                  }
                  className="flex items-center gap-1 text-sm text-indigo-400 hover:underline cursor-pointer whitespace-nowrap"
                >
                  YouTube Data API v3 활성화 <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
                <button
                  onClick={() =>
                    void window.flowcut.openExternal(
                      'https://console.cloud.google.com/apis/credentials',
                    )
                  }
                  className="flex items-center gap-1 text-sm text-indigo-400 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Google Cloud Console <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={ytClientId}
                onChange={(e) => setYtClientId(e.target.value)}
                placeholder="OAuth Client ID (데스크톱 앱 유형)"
                className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
              />
              <input
                type="password"
                value={ytClientSecret}
                onChange={(e) => setYtClientSecret(e.target.value)}
                placeholder={
                  settings.hasYoutubeClientConfig
                    ? 'Client Secret 저장됨 (변경 시에만 입력)'
                    : 'OAuth Client Secret'
                }
                className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white"
              />
            </div>

            <div className="flex items-center justify-between p-3 rounded-lg bg-zinc-950 border border-zinc-800">
              {settings.youtubeConnectedChannel ? (
                <>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <div className="text-sm">
                      <span className="text-zinc-400">연결된 채널: </span>
                      <span className="font-semibold text-white">
                        {settings.youtubeConnectedChannel.title}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => void handleDisconnectYouTube()}
                    className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-red-500/20 text-sm text-zinc-300 hover:text-red-300 cursor-pointer"
                  >
                    연결 해제
                  </button>
                </>
              ) : (
                <>
                  <div className="text-sm text-zinc-400">
                    Client ID/Secret 입력 후 버튼을 누르면 브라우저에서 Google 로그인으로 채널을 연결합니다.
                  </div>
                  <button
                    onClick={() => void handleConnectYouTube()}
                    disabled={connectingYt || !ytClientId.trim()}
                    className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-sm font-semibold text-white cursor-pointer"
                  >
                    {connectingYt ? '인증 대기 중...' : 'YouTube 채널 연결'}
                  </button>
                </>
              )}
            </div>
            <div className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-2.5 text-sm leading-relaxed text-zinc-300">
              <div className="font-semibold text-white">
                유튜브 OAuth 2.0 설정 방법 안내 (개인 Google 계정 기준)
              </div>
              <ol className="grid grid-cols-1 md:grid-cols-2 gap-3 list-decimal list-inside">
                <li className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800">
                  <span className="font-semibold text-white">YouTube Data API v3 활성화</span>
                  <p className="text-sm text-zinc-300 mt-1">
                    Google Cloud 프로젝트에서 <strong>YouTube Data API v3</strong>를 검색해 사용 설정(Enable)합니다.
                  </p>
                </li>
                <li className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800">
                  <span className="font-semibold text-white">
                    OAuth 동의 화면 / 대상 설정 (외부 선택 &amp; 테스트 사용자 추가)
                  </span>
                  <div className="text-sm text-zinc-300 mt-1 space-y-1">
                    <p>
                      • 대상(Audience) 단계에서 <strong>외부(External)</strong>를 선택하고 만들기까지 완료합니다.
                      (앱 심사·프로덕션 게시는 하지 않아도 됩니다.)
                    </p>
                    <p>
                      • 완료 후 왼쪽 메뉴 <strong>대상(Audience)</strong> → <strong>테스트 사용자(Test users)</strong>에서{' '}
                      <strong>사용자 추가</strong>를 눌러 업로드에 사용할 본인 Google 이메일을 반드시 등록하세요.
                    </p>
                  </div>
                </li>
                <li className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800">
                  <span className="font-semibold text-white">데스크톱 앱 OAuth 클라이언트 생성</span>
                  <p className="text-sm text-zinc-300 mt-1">
                    <strong>클라이언트(Clients)</strong>(또는 사용자 인증 정보) → <strong>클라이언트 만들기</strong> →
                    애플리케이션 유형을 <strong>데스크톱 앱(Desktop app)</strong>으로 선택해 발급된{' '}
                    <strong>Client ID</strong>와 <strong>Client Secret</strong>을 설정 창에 입력합니다.
                  </p>
                </li>
                <li className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800">
                  <span className="font-semibold text-white">유튜브 채널 연결 시 보안 경고 통과</span>
                  <p className="text-sm text-zinc-300 mt-1">
                    테스트 모드에서는 로그인 시 <em>&ldquo;Google에서 확인하지 않은 앱&rdquo;</em> 화면이 나올 수 있습니다.
                    이때 <strong>고급 → (앱 이름)(안전하지 않음)(으)로 이동</strong>을 눌러 허용하면 정상 연결됩니다.
                  </p>
                </li>
              </ol>
            </div>
          </section>
            </>
          )}

          {activeTab === 'tools' && (
            <>
          {/* Binary Paths */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-zinc-300">
                고급 경로 설정 (자동 감지 실패 시에만 입력)
              </div>
              <button
                onClick={() => void window.flowcut.openExternal('https://ffmpeg.org/download.html')}
                className="flex items-center gap-1 text-sm text-indigo-400 hover:underline cursor-pointer"
              >
                FFmpeg 다운로드 <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={ffmpegPath}
                onChange={(e) => setFfmpegPath(e.target.value)}
                placeholder="FFmpeg 경로 (옵션)"
                className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
              />
              <input
                type="text"
                value={egoPath}
                onChange={(e) => setEgoPath(e.target.value)}
                placeholder="ego-browser 경로 (옵션)"
                className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
              />
              <input
                type="text"
                value={flowUrl}
                onChange={(e) => setFlowUrl(e.target.value)}
                placeholder="Google Flow URL"
                className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
              />
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={whisperPath}
                  onChange={(e) => setWhisperPath(e.target.value)}
                  placeholder="로컬 Whisper CLI 경로 (whisper-cli, 옵션)"
                  className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.flowcut.pickFile({
                      title: '로컬 Whisper CLI 실행 파일 선택 (whisper-cli)',
                    });
                    if (picked) setWhisperPath(picked);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  찾기
                </button>
                {(() => {
                  const isWhisperInstalled = Boolean(
                    diagnostics?.whisperCli?.found && diagnostics?.whisperCli?.hasModel,
                  );
                  const isWhisperBusy = Boolean(
                    whisperInstalling ||
                      (whisperInstallProgress &&
                        ['checking', 'installing_binary', 'downloading_model'].includes(
                          whisperInstallProgress.phase,
                        )),
                  );
                  return (
                    <button
                      type="button"
                      disabled={isWhisperBusy}
                      onClick={async () => {
                        await installWhisper();
                        const latest = useAppStore.getState().whisperInstallProgress;
                        if (latest?.message) setToast(latest.message);
                      }}
                      className={`px-3 py-1.5 rounded-lg disabled:opacity-50 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition ${
                        isWhisperInstalled
                          ? 'bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-400'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Whisper 자동 설치 ({isWhisperInstalled ? '설치됨' : '미설치'})
                    </button>
                  );
                })()}
              </div>
              {whisperInstallProgress &&
                ['checking', 'installing_binary', 'downloading_model'].includes(
                  whisperInstallProgress.phase,
                ) && (
                  <div className="text-xs text-emerald-300 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {whisperInstallProgress.message} ({whisperInstallProgress.percent}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => void window.flowcut.cancelWhisperInstall()}
                      className="text-red-300 hover:underline shrink-0 cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                )}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={sa3Path}
                  onChange={(e) => setSa3Path(e.target.value)}
                  placeholder="로컬 SA3 CLI 경로 (sa3-generate, 옵션)"
                  className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.flowcut.pickFile({
                      title: '로컬 SA3 CLI 실행 파일 선택 (sa3-generate)',
                    });
                    if (picked) setSa3Path(picked);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  찾기
                </button>
                {(() => {
                  const isSa3Installed = Boolean(
                    diagnostics?.sa3Cli?.found &&
                      (diagnostics.sa3Cli.installedModels?.length ?? 0) > 0,
                  );
                  return (
                    <button
                      type="button"
                      disabled={Boolean(
                        sa3Installing ||
                          (sa3InstallProgress &&
                            ['checking', 'downloading_binary', 'extracting', 'downloading_model'].includes(
                              sa3InstallProgress.phase,
                            )),
                      )}
                      onClick={async () => {
                        const targetVariant = settings.sa3Model ?? 'small-music';
                        await installSa3(targetVariant);
                        const latest = useAppStore.getState().sa3InstallProgress;
                        if (latest?.message) setToast(latest.message);
                      }}
                      className={`px-3 py-1.5 rounded-lg disabled:opacity-50 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition ${
                        isSa3Installed
                          ? 'bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-400'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      SA3 자동 설치 ({isSa3Installed ? '설치됨' : '미설치'})
                    </button>
                  );
                })()}
              </div>
              {sa3InstallProgress &&
                ['checking', 'downloading_binary', 'extracting', 'downloading_model'].includes(
                  sa3InstallProgress.phase,
                ) && (
                  <div className="text-xs text-emerald-300 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {sa3InstallProgress.message} ({sa3InstallProgress.percent}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => void window.flowcut.cancelSa3Install()}
                      className="text-red-300 hover:underline shrink-0 cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                )}
            </div>
          </section>
            </>
          )}
        </div>

        <div className="px-5 py-2.5 border-t border-zinc-800 flex justify-end gap-2 bg-zinc-950/60">
          <button
            onClick={() => setSettingsOpen(false)}
            className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium text-zinc-200 cursor-pointer"
          >
            닫기
          </button>
          <button
            onClick={() => void handleSave()}
            className="px-5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white cursor-pointer"
          >
            설정 저장
          </button>
        </div>
      </div>
    </div>
  );
};
