import React, { useEffect, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  X,
  Volume2,
  Sparkles,
  Loader2,
  Cpu,
  Clock,
  AlertTriangle,
  Download,
} from 'lucide-react';
import { SFX_STYLE_PRESETS } from '../../shared/presets';
import { buildSfxPrompt } from '../../shared/projectUtils';
import { formatTimecode } from '../../shared/timelineUtils';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';

interface SfxGeneratorModalProps {
  open: boolean;
  onClose: () => void;
}

const QUICK_DURATIONS = [2, 3, 5, 8, 10];

export const SfxGeneratorModal: React.FC<SfxGeneratorModalProps> = ({ open, onClose }) => {
  const {
    project,
    currentTimeSec,
    diagnostics,
    sa3InstallProgress,
    addAudioClip,
    selectAudio,
    refreshDiagnostics,
    setSa3InstallProgress,
    setToast,
  } = useAppStore();

  const [selectedPresetId, setSelectedPresetId] = useState<string>(SFX_STYLE_PRESETS[0].id);
  const [customPrompt, setCustomPrompt] = useState('');
  const [durationDraft, setDurationDraft] = useState(
    String(SFX_STYLE_PRESETS[0].defaultDurationSec),
  );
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
    setErrorMsg(null);
  }, [open]);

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

  const selectedPreset =
    SFX_STYLE_PRESETS.find((p) => p.id === selectedPresetId) ?? SFX_STYLE_PRESETS[0];

  const parsedDur = Number.parseInt(durationDraft.trim(), 10);
  const effectiveDurationSec = Number.isNaN(parsedDur)
    ? selectedPreset.defaultDurationSec
    : Math.max(1, Math.min(30, parsedDur));

  const finalPrompt = buildSfxPrompt({
    presetPrompt: selectedPreset.prompt,
    customPrompt,
    durationSec: effectiveDurationSec,
  });

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const found = SFX_STYLE_PRESETS.find((p) => p.id === presetId);
    if (found) {
      setDurationDraft(String(found.defaultDurationSec));
    }
  };

  const handleInstallSfxModel = async () => {
    if (isInstallingSa3 || generating) return;
    setErrorMsg(null);
    setSa3InstallProgress({
      phase: 'checking',
      percent: 1,
      message: 'SA3 Small SFX 모델 설치 준비 중...',
      variant: 'small-sfx',
    });
    try {
      await window.flowcut.installSa3({ variant: 'small-sfx' });
      await refreshDiagnostics();
      setToast('SA3 Small SFX (효과음) 모델 설치가 완료되었습니다!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setToast(msg);
    }
  };

  const handleGenerate = async () => {
    if (generating || isInstallingSa3) return;
    setDurationDraft(String(effectiveDurationSec));
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await window.flowcut.generateBgm({
        projectId: project.id,
        provider: 'sa3-local',
        prompt: finalPrompt,
        durationSec: effectiveDurationSec,
        sa3Model: 'small-sfx',
      });
      await refreshDiagnostics();

      const clipLabel = customPrompt.trim()
        ? `AI 효과음 (${customPrompt.trim().slice(0, 18)})`
        : `AI 효과음 (${selectedPreset.name})`;
      const actualDur = Math.max(0.3, res.durationSec || effectiveDurationSec);
      const startSec = Math.max(0, Number(currentTimeSec.toFixed(2)));
      const newId = uuidv4();

      addAudioClip({
        id: newId,
        track: 'sfx',
        name: clipLabel,
        filePath: res.audioPath,
        sourceDurationSec: actualDur,
        startSec,
        trimStartSec: 0,
        trimEndSec: Math.min(actualDur, effectiveDurationSec),
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      });
      selectAudio(newId);

      setToast(`"${clipLabel}" 효과음이 트랙 A4(${formatTimecode(startSec)})에 추가되었습니다!`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setToast(`효과음 생성 실패: ${msg}`);
    } finally {
      setGenerating(false);
    }
  };

  const sa3Found = Boolean(diagnostics?.sa3Cli?.found);
  const installedModels = diagnostics?.sa3Cli?.installedModels ?? [];
  const sfxModelInstalled = installedModels.includes('small-sfx');
  const sa3Ready = sa3Found && sfxModelInstalled;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !generating && !isInstallingSa3) onClose();
      }}
    >
      <div
        style={dragProps.style}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div
          onPointerDown={dragProps.onPointerDown}
          className={`flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/60 select-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <Volume2 className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-bold text-white">로컬 AI 효과음 생성 (트랙 A4)</h2>
          </div>
          <button
            type="button"
            onClick={() => !generating && !isInstallingSa3 && onClose()}
            disabled={generating || isInstallingSa3}
            className="text-zinc-400 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Local SA3 Small SFX Engine Card */}
          <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-amber-300" />
                <span className="text-xs font-bold text-white">
                  로컬 SA3 Small SFX (Stable Audio 3 효과음 전용 모델)
                </span>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 font-semibold">
                무료 · 로컬 실행
              </span>
            </div>
            <p className="text-[11px] text-zinc-300 leading-relaxed">
              API 키 없이 내 PC에서 효과음(폴리·전환음·알림음·환경음 등)을 직접 생성하여 현재 재생헤드(
              <span className="font-mono text-amber-200">{formatTimecode(currentTimeSec)}</span>
              ) 위치의 <span className="font-semibold text-amber-200">A4 효과음</span> 트랙에 배치합니다.
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {sa3Ready ? (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  ✓ SA3 Small SFX 준비됨
                </span>
              ) : (
                <>
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    {!sa3Found
                      ? 'SA3 미설치 (생성 시 자동 설치됨)'
                      : 'SA3 Small SFX 모델 미설치 (생성 시 자동 다운로드)'}
                  </span>
                  <button
                    type="button"
                    disabled={isInstallingSa3 || generating}
                    onClick={() => void handleInstallSfxModel()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
                  >
                    {isInstallingSa3 ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    효과음 모델 지금 설치
                  </button>
                </>
              )}
            </div>

            {sa3InstallProgress && isInstallingSa3 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] text-amber-200">
                  <span className="truncate">{sa3InstallProgress.message}</span>
                  <span className="font-mono shrink-0 ml-2">{sa3InstallProgress.percent}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-200"
                    style={{ width: `${Math.max(3, Math.min(100, sa3InstallProgress.percent))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Preset Selection */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-zinc-300">효과음 프리셋</label>
            <div className="grid grid-cols-2 gap-2">
              {SFX_STYLE_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id && !customPrompt.trim();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      handleSelectPreset(preset.id);
                      setCustomPrompt('');
                    }}
                    className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                      active
                        ? 'border-amber-400 bg-amber-500/10 text-white'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{preset.name}</span>
                      <span className="text-[10px] font-mono text-amber-300/80 shrink-0">
                        {preset.defaultDurationSec}초
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 line-clamp-1">
                      {preset.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Prompt */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">
              직접 효과음 설명 입력 (선택 — 입력 시 프리셋 대신 우선 적용)
            </label>
            <textarea
              rows={2}
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="예: 자전거 벨 따르릉 소리, 종이 넘기는 소리, 문 닫히는 소리, wooden door creak and close..."
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white placeholder-zinc-500 focus:border-amber-500 outline-none resize-none"
            />
          </div>

          {/* Duration */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="flex items-center gap-2 text-xs text-zinc-300">
              <Clock className="w-4 h-4 text-amber-400" />
              <span>생성 길이 (1~30초)</span>
            </div>
            <div className="flex items-center gap-1.5">
              {QUICK_DURATIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationDraft(String(sec))}
                  className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer transition ${
                    effectiveDurationSec === sec
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sec}초
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={30}
                value={durationDraft}
                onChange={(e) => setDurationDraft(e.target.value)}
                onBlur={() => setDurationDraft(String(effectiveDurationSec))}
                className="w-16 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white text-right font-mono"
              />
              <span className="text-xs text-zinc-400">초</span>
            </div>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-xs text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="whitespace-pre-wrap break-words">{errorMsg}</div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60">
          <div className="text-[11px] text-zinc-400">
            생성 후 A4 트랙에서 길이 조절·분할·이동·볼륨·페이드 편집이 가능합니다.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={generating || isInstallingSa3}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
            >
              취소
            </button>
            <button
              type="button"
              disabled={generating || isInstallingSa3}
              onClick={() => void handleGenerate()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
            >
              {generating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  효과음 생성 중...
                </>
              ) : isInstallingSa3 ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  모델 설치 중...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  {!sa3Ready ? 'SA3 설치 후 효과음 생성' : 'AI 효과음 생성'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
