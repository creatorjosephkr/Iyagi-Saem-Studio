import React, { useEffect, useMemo, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  X,
  Music,
  Sparkles,
  Loader2,
  Cpu,
  Key,
  Clock,
  Settings as SettingsIcon,
  AlertTriangle,
  Download,
} from 'lucide-react';
import { BGM_STYLE_PRESETS } from '../../shared/presets';
import { buildVideoMatchedBgmPrompt } from '../../shared/projectUtils';
import { computeTotalVideoDuration } from '../../shared/timelineUtils';
import type { BgmProvider, Sa3ModelVariant } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';

interface BgmGeneratorModalProps {
  open: boolean;
  onClose: () => void;
}

export const BgmGeneratorModal: React.FC<BgmGeneratorModalProps> = ({ open, onClose }) => {
  const {
    project,
    settings,
    diagnostics,
    sa3InstallProgress,
    addAudioClip,
    updateSettings,
    refreshDiagnostics,
    setSa3InstallProgress,
    setSettingsOpen,
    setToast,
  } = useAppStore();

  const videoDurationSec = useMemo(() => {
    if (!project) return 30;
    const timelineDur = computeTotalVideoDuration(
      project.timeline.videoClips,
      project.timeline.transitions,
    );
    const raw = timelineDur > 0 ? timelineDur : project.plan.targetDurationSec || 30;
    return Math.max(5, Math.min(300, Math.round(raw)));
  }, [project]);

  const [provider, setProvider] = useState<BgmProvider>(settings?.bgmProvider ?? 'sa3-local');
  const [sa3Model, setSa3Model] = useState<Sa3ModelVariant>(settings?.sa3Model ?? 'small-music');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>('auto-video');
  const [customPrompt, setCustomPrompt] = useState('');
  const [durationDraft, setDurationDraft] = useState(String(videoDurationSec));
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { dragProps, isDragging } = useDraggableModal(open);

  const isInstallingSa3 = Boolean(
    sa3InstallProgress &&
      ['checking', 'downloading_binary', 'extracting', 'downloading_model'].includes(
        sa3InstallProgress.phase,
      ),
  );

  useEffect(() => {
    if (!open) return;
    setProvider(settings?.bgmProvider ?? 'sa3-local');
    setSa3Model(settings?.sa3Model ?? 'small-music');
    setDurationDraft(String(videoDurationSec));
    setErrorMsg(null);
  }, [open, settings?.bgmProvider, settings?.sa3Model, videoDurationSec]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !generating && !isInstallingSa3) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, generating, isInstallingSa3, onClose]);

  if (!open || !project) return null;

  const sceneMoods = project.plan.scenes.map((s) => s.bgmMood).filter(Boolean);
  const selectedPreset = selectedPresetId
    ? BGM_STYLE_PRESETS.find((p) => p.id === selectedPresetId) ?? null
    : null;

  const parsedDur = Number.parseInt(durationDraft.trim(), 10);
  const effectiveDurationSec = Number.isNaN(parsedDur)
    ? videoDurationSec
    : Math.max(5, Math.min(300, parsedDur));

  const finalPrompt = buildVideoMatchedBgmPrompt({
    topic: project.plan.topic,
    tone: project.plan.tone,
    sceneMoods,
    format: project.format,
    presetPrompt: selectedPreset?.prompt,
    customPrompt,
    durationSec: effectiveDurationSec,
  });

  const handleSelectProvider = (next: BgmProvider) => {
    setProvider(next);
    setErrorMsg(null);
    void updateSettings({ bgmProvider: next });
  };

  const handleSelectSa3Model = (next: Sa3ModelVariant) => {
    setSa3Model(next);
    void updateSettings({ sa3Model: next });
  };

  const handleInstallSa3 = async () => {
    if (isInstallingSa3 || generating) return;
    setErrorMsg(null);
    setSa3InstallProgress({
      phase: 'checking',
      percent: 1,
      message: 'SA3 설치 준비 중...',
      variant: sa3Model,
    });
    try {
      await window.flowcut.installSa3({ variant: sa3Model });
      await refreshDiagnostics();
      setToast(`SA3 (${sa3Model}) 자동 설치가 완료되었습니다!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setToast(msg);
    }
  };

  const handleGenerate = async () => {
    if (generating || isInstallingSa3) return;
    if (provider === 'gemini-lyria' && !settings?.hasGeminiApiKey) {
      setToast('Gemini Lyria 3.5를 사용하려면 환경 설정에서 Gemini API 키를 입력해주세요.');
      setSettingsOpen(true);
      return;
    }

    setDurationDraft(String(effectiveDurationSec));
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await window.flowcut.generateBgm({
        projectId: project.id,
        provider,
        prompt: finalPrompt,
        durationSec: effectiveDurationSec,
        sa3Model,
      });
      await refreshDiagnostics();

      const clipLabel = customPrompt.trim()
        ? `AI BGM (${customPrompt.trim().slice(0, 18)})`
        : `AI BGM (${selectedPreset?.name ?? '영상 맞춤'})`;
      const actualDur = Math.max(1, res.durationSec || effectiveDurationSec);

      addAudioClip({
        id: uuidv4(),
        track: 'bgm',
        name: clipLabel,
        filePath: res.audioPath,
        sourceDurationSec: actualDur,
        startSec: 0,
        trimStartSec: 0,
        trimEndSec: Math.min(actualDur, effectiveDurationSec),
        volume: 1,
        fadeInSec: 0.8,
        fadeOutSec: 1.5,
        loop: true,
      });

      setToast(`"${clipLabel}" 배경음악이 트랙 A3에 추가되었습니다!`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setToast(`배경음악 생성 실패: ${msg}`);
    } finally {
      setGenerating(false);
    }
  };

  const sa3Found = Boolean(diagnostics?.sa3Cli?.found);
  const sa3ModelInstalled = Boolean(diagnostics?.sa3Cli?.installedModels?.includes(sa3Model));
  const sa3Ready = sa3Found && sa3ModelInstalled;
  const hasGeminiKey = Boolean(settings?.hasGeminiApiKey);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        {...dragProps}
        className={`w-full max-w-5xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        <div className="px-5 py-3 border-b border-zinc-800 flex items-center justify-between shrink-0">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Music className="w-4.5 h-4.5 text-emerald-400" />
            AI 배경음악(BGM) 생성
          </h3>
          <button
            type="button"
            disabled={generating || isInstallingSa3}
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* 1. Engine Selection */}
          <section className="space-y-1.5">
            <div className="text-xs font-semibold text-zinc-200">1. 생성 엔진 선택</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div
                onClick={() => handleSelectProvider('sa3-local')}
                className={`p-2.5 rounded-xl border cursor-pointer transition space-y-1 ${
                  provider === 'sa3-local'
                    ? 'bg-emerald-500/15 border-emerald-500 ring-1 ring-emerald-500/40'
                    : 'bg-zinc-950 border-zinc-800 hover:border-zinc-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-emerald-400" />
                    로컬 SA3 (Stable Audio 3)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-medium shrink-0 ${
                      sa3Ready
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {sa3Ready ? '준비됨' : '자동 설치 필요'}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  내 컴퓨터에서 무료·오프라인으로 생성합니다. 미설치 시 자동 설치 버튼을 누르거나
                  바로 생성을 눌러도 자동으로 설치됩니다.
                </p>
                {provider === 'sa3-local' && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-1 flex flex-wrap items-center justify-between gap-2"
                  >
                    <select
                      value={sa3Model}
                      disabled={isInstallingSa3 || generating}
                      onChange={(e) => handleSelectSa3Model(e.target.value as Sa3ModelVariant)}
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    >
                      <option value="small-music">SA3 Small Music (빠름 · 추천)</option>
                      <option value="medium">SA3 Medium (고품질)</option>
                      <option value="small-sfx">SA3 Small SFX (효과음)</option>
                    </select>
                    {!sa3Ready && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isInstallingSa3 || generating}
                          onClick={() => void handleInstallSa3()}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          SA3 자동 설치
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            setSettingsOpen(true);
                          }}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                          title="환경 설정에서 경로 직접 지정"
                        >
                          <SettingsIcon className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div
                onClick={() => handleSelectProvider('gemini-lyria')}
                className={`p-2.5 rounded-xl border cursor-pointer transition space-y-1 ${
                  provider === 'gemini-lyria'
                    ? 'bg-indigo-500/15 border-indigo-500 ring-1 ring-indigo-500/40'
                    : 'bg-zinc-950 border-zinc-800 hover:border-zinc-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white flex items-center gap-1.5">
                    <Key className="w-4 h-4 text-indigo-400" />
                    Gemini Lyria 3.5
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      hasGeminiKey
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {hasGeminiKey ? 'API 키 연결됨' : '미설정'}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Google Gemini API 키로 44.1kHz 스테레오 배경음악을 클라우드에서 생성합니다.
                </p>
              </div>
            </div>
          </section>

          {/* 2. Style Preset */}
          <section className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-200">2. 배경음악 스타일 프리셋</span>
              {selectedPresetId === 'auto-video' && (
                <span className="text-xs text-emerald-300 truncate max-w-md">
                  감지된 영상 정보:{' '}
                  {[project.plan.topic, ...Array.from(new Set(sceneMoods)).slice(0, 2)]
                    .filter(Boolean)
                    .join(' · ') || (project.format === 'shorts' ? '쇼츠 기본 스타일' : '롱폼 기본 스타일')}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {BGM_STYLE_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSelectedPresetId(preset.id);
                      if (customPrompt) setCustomPrompt('');
                    }}
                    className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500 text-white'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <div className="text-xs font-bold truncate">{preset.name}</div>
                    <div className="text-[11px] text-zinc-400 line-clamp-1 mt-0.5">
                      {preset.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Custom Prompt & Duration */}
          <section className="space-y-2">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
              <div className="md:col-span-9">
                <label className="block text-xs font-semibold text-zinc-200 mb-1">
                  3. 직접 프롬프트 입력 (선택 · 비워 두면 프리셋/영상 맞춤 자동 적용)
                </label>
                <textarea
                  rows={4}
                  value={customPrompt}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomPrompt(val);
                    if (val.trim().length > 0 && selectedPresetId !== null) {
                      setSelectedPresetId(null);
                    }
                  }}
                  placeholder="예: 따뜻한 어쿠스틱 기타와 잔잔한 피아노가 어우러진 브이로그 배경음악, 보컬 없음"
                  className="w-full min-h-[108px] px-3.5 py-2.5 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white leading-relaxed resize-y focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-zinc-200 mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  음악 길이 (기본 {videoDurationSec}초)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={durationDraft}
                    onChange={(e) => setDurationDraft(e.target.value.replace(/[^0-9]/g, ''))}
                    onBlur={() => setDurationDraft(String(effectiveDurationSec))}
                    className="w-20 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setDurationDraft(String(videoDurationSec))}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap"
                  >
                    영상 맞춤 ({videoDurationSec}초)
                  </button>
                </div>
              </div>
            </div>

            <div className="px-3 py-2 rounded-lg bg-zinc-950/70 border border-zinc-800 text-xs text-zinc-400 leading-relaxed whitespace-pre-wrap break-words">
              <span className="font-semibold text-zinc-300">적용될 생성 프롬프트: </span>
              {finalPrompt}
            </div>
          </section>

          {isInstallingSa3 && sa3InstallProgress && (
            <div className="p-3.5 rounded-xl bg-zinc-950 border border-emerald-500/40 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-emerald-300 font-medium truncate">
                  {sa3InstallProgress.message}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-zinc-300">{sa3InstallProgress.percent}%</span>
                  <button
                    type="button"
                    onClick={() => void window.flowcut.cancelSa3Install()}
                    className="px-2 py-0.5 rounded bg-red-600/80 hover:bg-red-500 text-white text-xs cursor-pointer"
                  >
                    설치 취소
                  </button>
                </div>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${sa3InstallProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={generating || isInstallingSa3}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
          >
            닫기
          </button>
          <button
            type="button"
            disabled={generating || isInstallingSa3}
            onClick={() => void handleGenerate()}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            {isInstallingSa3 ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                SA3 자동 설치 중...
              </>
            ) : generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                배경음악 생성 중...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {provider === 'sa3-local' && !sa3Ready
                  ? 'SA3 설치 후 배경음악 생성'
                  : '배경음악 생성하기'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
