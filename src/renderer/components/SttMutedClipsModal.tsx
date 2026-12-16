import React from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';

interface SttMutedClipsModalProps {
  open: boolean;
  mutedCount: number;
  onUnmuteAndRun: () => void;
  onRunAsIs: () => void;
  onCancel: () => void;
}

/** Confirmation modal shown when V1 STT is triggered while some V1 video clips are muted. */
export const SttMutedClipsModal: React.FC<SttMutedClipsModalProps> = ({
  open,
  mutedCount,
  onUnmuteAndRun,
  onRunAsIs,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
      className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden text-zinc-100"
      >
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
            <VolumeX className="w-4 h-4 shrink-0" />
            <span>음소거된 영상 클립 감지</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 py-4 space-y-2 text-xs leading-relaxed text-zinc-300">
          <p>
            V1 트랙에 음소거된 영상 클립{' '}
            <span className="font-semibold text-amber-300">{mutedCount}개</span>가 있습니다.
          </p>
          <p className="text-zinc-400">
            음소거 상태에서는 해당 클립의 음성이 자막 생성에서 제외됩니다. 음소거를 해제한 후
            자막을 생성할까요?
          </p>
        </div>
        <div className="px-4 py-3 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={onRunAsIs}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-medium text-zinc-100 cursor-pointer"
          >
            그냥 생성
          </button>
          <button
            type="button"
            onClick={onUnmuteAndRun}
            className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-zinc-950 flex items-center gap-1.5 cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" />
            음소거 해제 후 생성
          </button>
        </div>
      </div>
    </div>
  );
};
