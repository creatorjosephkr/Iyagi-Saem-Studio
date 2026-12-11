import React, { useEffect, useState } from 'react';
import { ArrowRight, Download, Sparkles, X } from 'lucide-react';
import type { UpdateInfo } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';
import { MarkdownContent } from './MarkdownContent';

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
}

export const UpdateModal: React.FC<{ updateInfo: UpdateInfo | null; onClose: () => void }> = ({
  updateInfo,
  onClose,
}) => {
  const open = Boolean(updateInfo);
  const { dragProps, handleBackdropClick } = useDraggableModal(open);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!updateInfo) return null;

  const published = formatDate(updateInfo.publishedAt);
  const showName =
    updateInfo.releaseName &&
    updateInfo.releaseName.replace(/^v/i, '') !== updateInfo.latestVersion;

  const handleDownload = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const state = useAppStore.getState();
      if (state.project) {
        try {
          await state.saveCurrentProject();
        } catch {
          // ignore save errors; continue to update
        }
      }
      await window.flowcut.openExternal(updateInfo.releaseUrl);
      await window.flowcut.quitApp();
    } catch {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick(() => {
        if (!busy) onClose();
      })}
    >
      <div
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div
          data-modal-drag-handle
          className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between cursor-move select-none shrink-0"
        >
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400">
              <Sparkles className="w-5 h-5" />
            </span>
            <h2 className="text-base font-bold text-white">새 업데이트가 있습니다</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="text-zinc-400 hover:text-white cursor-pointer disabled:opacity-40"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 min-h-0 flex flex-col">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-zinc-800 text-sm font-mono text-zinc-300">
              v{updateInfo.currentVersion}
            </span>
            <ArrowRight className="w-4 h-4 text-zinc-500" />
            <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/40 text-sm font-mono font-bold text-indigo-300">
              v{updateInfo.latestVersion}
            </span>
            {showName && (
              <span className="text-sm font-semibold text-zinc-200">{updateInfo.releaseName}</span>
            )}
            {published && <span className="ml-auto text-xs text-zinc-500">{published}</span>}
          </div>

          <div className="max-h-[45vh] overflow-y-auto p-4 rounded-xl bg-zinc-950 border border-zinc-800">
            {updateInfo.releaseNotes.trim() ? (
              <MarkdownContent content={updateInfo.releaseNotes} />
            ) : (
              <p className="text-sm text-zinc-500">업데이트 내역이 등록되지 않았습니다.</p>
            )}
          </div>

          <p className="text-xs text-zinc-500 shrink-0">
            다운로드를 누르면 최신 릴리즈 페이지가 열리고 앱이 종료됩니다. 작업 중인 프로젝트는 자동
            저장됩니다.
          </p>
        </div>

        <div className="px-5 py-4 border-t border-zinc-800 flex justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer disabled:opacity-40"
          >
            나중에
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-wait shadow"
          >
            <Download className="w-4 h-4" />
            {busy ? '여는 중...' : '다운로드'}
          </button>
        </div>
      </div>
    </div>
  );
};
