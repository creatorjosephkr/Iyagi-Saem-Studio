import React, { useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { playToastChime } from '../utils/notificationSound';

const WARNING_PATTERN = /실패|오류|거부|중단|필요|없습니다|부족/;

export const ToastNotification: React.FC = () => {
  const { toastMessage, toastId, setToast } = useAppStore();
  const [renderedMsg, setRenderedMsg] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (toastMessage) {
      setRenderedMsg(toastMessage);
      setVisible(false);
      playToastChime();
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = requestAnimationFrame(() => {
          setVisible(true);
        });
      });
    } else if (renderedMsg) {
      setVisible(false);
      hideTimerRef.current = setTimeout(() => {
        setRenderedMsg(null);
      }, 300);
    }

    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [toastMessage, toastId]);

  if (!renderedMsg) return null;

  const isWarning = WARNING_PATTERN.test(renderedMsg);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-20 right-6 z-[100] min-w-[300px] max-w-[440px] theme-keep-dark rounded-2xl bg-slate-900/95 backdrop-blur-md px-4 py-3.5 text-white transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        visible ? 'translate-x-0 opacity-100' : 'translate-x-[calc(100%+2rem)] opacity-0 pointer-events-none'
      } ${
        isWarning
          ? 'border-2 border-amber-400 ring-4 ring-amber-400/20 shadow-[0_14px_38px_rgba(245,158,11,0.32)]'
          : 'border-2 border-sky-400 ring-4 ring-sky-400/20 shadow-[0_14px_38px_rgba(56,189,248,0.32)]'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
            isWarning
              ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
              : 'bg-sky-400/20 border-sky-400/50 text-sky-300'
          }`}
        >
          <BellRing className="w-4 h-4" />
        </div>

        <div className="flex-1 min-w-0">
          <div
            className={`text-xs font-bold tracking-wide ${
              isWarning ? 'text-amber-300' : 'text-sky-300'
            }`}
          >
            알림
          </div>
          <div className="text-sm font-semibold text-white leading-snug mt-0.5 break-words">
            {renderedMsg}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setToast(null)}
          className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer shrink-0"
          aria-label="알림 닫기"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
