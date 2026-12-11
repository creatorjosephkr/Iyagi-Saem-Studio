import React, { useEffect } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useDraggableModal } from '../utils/useDraggableModal';

export const PrivacyPolicyModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { dragProps, handleBackdropClick } = useDraggableModal(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick(onClose)}
    >
      <div
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
      >
        <div
          data-modal-drag-handle
          className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between cursor-move select-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <h2 className="text-base font-bold text-white">개인정보처리방침</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-sm font-semibold text-emerald-300">
            이야기샘 스튜디오는 사용자의 어떠한 개인정보도 수집하지 않습니다.
          </div>

          <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-sm text-zinc-300 leading-relaxed">
            <p>
              본 프로그램은 사용자의 개인정보나 작업 데이터 등 어떠한 정보도 수집하지 않으며,
              외부 서버로 전송·저장되는 데이터가 없습니다.
            </p>
            <p>
              모든 프로젝트, 미디어 파일 및 환경 설정은 사용자의 컴퓨터(로컬 저장소)에만 저장됩니다.
            </p>
            <p className="text-zinc-200 font-medium">
              수집하거나 서버로 전송하는 데이터가 없으므로 세부적인 개인정보처리방침에 대한 내용은
              별도로 고지하지 않습니다.
            </p>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            ※ 사용자가 직접 연동하거나 이용하는 외부 서비스(Gemini, Google Flow, ChatGPT, YouTube
            등)는 각 서비스 제공자의 정책을 따릅니다.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white cursor-pointer"
          >
            확인
          </button>
        </div>
      </div>
    </div>
  );
};
