import React, { useState } from 'react';
import { X, Film, CheckCircle2, FolderOpen, ArrowRight } from 'lucide-react';
import { FORMAT_SPECS } from '../../shared/presets';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';

export const ExportModal: React.FC = () => {
  const {
    project,
    diagnostics,
    exportModalOpen,
    exportProgress,
    setExportModalOpen,
    setExportProgress,
    updateProject,
    setStep,
    setToast,
  } = useAppStore();

  const [forceSoftware, setForceSoftware] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { dragProps, isDragging } = useDraggableModal(exportModalOpen);

  if (!exportModalOpen || !project) return null;

  const spec = FORMAT_SPECS[project.format];

  const handleStartExport = async () => {
    setExporting(true);
    setExportProgress({
      projectId: project.id,
      phase: 'preparing',
      percent: 1,
      message: '인코딩 준비 중...',
    });
    try {
      const outputPath = await window.flowcut.exportVideo({
        project,
        forceSoftware,
      });
      updateProject((p) => ({ ...p, exportedVideoPath: outputPath }));
      setToast('MP4 인코딩이 완료되었습니다!');
    } catch (err) {
      setExportProgress({
        projectId: project.id,
        phase: 'failed',
        percent: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
  };

  const handleCancel = async () => {
    await window.flowcut.cancelExport();
    setExporting(false);
  };

  const handleClose = () => {
    if (exporting) return;
    if (exportProgress?.phase === 'completed') {
      setExportProgress(null);
    }
    setExportModalOpen(false);
  };

  const isCompleted = exportProgress?.phase === 'completed';

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        {...dragProps}
        className={`w-full max-w-xl bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Film className="w-5 h-5 text-indigo-400" />
            영상 인코딩 (MP4 내보내기)
          </h3>
          <button
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm space-y-1.5">
            <div className="flex justify-between">
              <span className="text-zinc-400">해상도 / 포맷</span>
              <span className="text-white font-semibold">
                {spec.label} ({spec.width}×{spec.height}, {project.timeline.fps || 30}fps)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">하드웨어 인코더</span>
              <span className="text-emerald-400 font-mono">
                {forceSoftware ? 'libx264 (CPU)' : diagnostics?.ffmpeg.hwEncoder || 'libx264'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">자막 / 텍스트 오버레이</span>
              <span className="text-zinc-200">
                자막 {project.timeline.subtitles.length}개 · 텍스트 {project.timeline.textOverlays.length}개 (WYSIWYG 합성)
              </span>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={forceSoftware}
              disabled={exporting}
              onChange={(e) => setForceSoftware(e.target.checked)}
            />
            소프트웨어 인코딩(libx264) 강제 사용 (하드웨어 가속 호환 문제 시 체크)
          </label>

          {exportProgress && (
            <div className="space-y-2 p-3.5 rounded-xl bg-zinc-950 border border-zinc-800">
              <div className="flex justify-between text-sm">
                <span
                  className={
                    exportProgress.phase === 'failed'
                      ? 'text-red-400'
                      : exportProgress.phase === 'completed'
                        ? 'text-emerald-400 font-semibold'
                        : 'text-indigo-300'
                  }
                >
                  {exportProgress.message}
                </span>
                <span className="font-mono text-zinc-300">{exportProgress.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    exportProgress.phase === 'failed'
                      ? 'bg-red-500'
                      : exportProgress.phase === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-indigo-500'
                  }`}
                  style={{ width: `${exportProgress.percent}%` }}
                />
              </div>

              {exportProgress.phase === 'completed' && exportProgress.outputPath && (
                <div className="pt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm text-emerald-400 truncate">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">{exportProgress.outputPath}</span>
                  </div>
                  <button
                    onClick={() => void window.flowcut.showItemInFolder(exportProgress.outputPath!)}
                    className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-white shrink-0 flex items-center gap-1 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> 폴더 열기
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-950/60 flex justify-between items-center gap-3">
          {isCompleted ? (
            <button
              onClick={() => {
                handleClose();
                setStep('thumbnail');
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              4단계: 썸네일 생성으로 이동 <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2 shrink-0">
            {exporting ? (
              <button
                onClick={() => void handleCancel()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-sm font-bold text-white whitespace-nowrap cursor-pointer"
              >
                인코딩 중지
              </button>
            ) : (
              <>
                <button
                  onClick={handleClose}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 whitespace-nowrap cursor-pointer"
                >
                  닫기
                </button>
                {!isCompleted && (
                  <button
                    onClick={() => void handleStartExport()}
                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white whitespace-nowrap cursor-pointer"
                  >
                    MP4 인코딩 시작
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
