import React, { useEffect, useState } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useDraggableModal } from '../utils/useDraggableModal';

export type ShortcutOs = 'mac' | 'windows';

export interface ShortcutItem {
  category: '재생 / 탐색' | '편집 / 선택' | '타임라인 배율';
  keys: string[];
  description: string;
}

export function detectShortcutOs(platform?: string): ShortcutOs {
  const raw = (platform || (typeof navigator !== 'undefined' ? navigator.platform : '') || '').toLowerCase();
  if (raw.includes('darwin') || raw.includes('mac')) return 'mac';
  return 'windows';
}

export function getEditorShortcuts(os: ShortcutOs): ShortcutItem[] {
  const isMac = os === 'mac';
  const mod = isMac ? '⌘ Cmd' : 'Ctrl';
  const alt = isMac ? '⌥ Option' : 'Alt';

  return [
    {
      category: '재생 / 탐색',
      keys: ['Space'],
      description: '미리보기 재생 / 일시정지',
    },
    {
      category: '재생 / 탐색',
      keys: ['Home', '/', 'End'],
      description: '재생헤드를 타임라인 시작 / 끝으로 이동',
    },
    {
      category: '재생 / 탐색',
      keys: ['Shift', '+', 'Home', '/', 'End'],
      description: '재생헤드를 선택한 소스의 시작 / 끝으로 이동',
    },
    {
      category: '재생 / 탐색',
      keys: ['←', '/', '→'],
      description: '재생헤드를 1프레임씩 앞/뒤로 이동',
    },
    {
      category: '재생 / 탐색',
      keys: ['↑', '/', '↓'],
      description: '이전 / 다음 클립 경계(앞 · 뒤 · 연결부분)로 이동',
    },
    {
      category: '재생 / 탐색',
      keys: ['Shift', '+', '재생헤드 드래그'],
      description: '모든 트랙 소스의 앞 · 뒤 · 연결 부분에 자석처럼 맞춰 이동',
    },
    {
      category: '재생 / 탐색',
      keys: ['마우스 휠'],
      description: '타임라인 상하 스크롤',
    },
    {
      category: '재생 / 탐색',
      keys: ['Shift', '+', '마우스 휠'],
      description: '타임라인 좌우 스크롤',
    },
    {
      category: '편집 / 선택',
      keys: [mod, '+', 'A'],
      description: '타임라인의 모든 클립 전체 선택',
    },
    {
      category: '편집 / 선택',
      keys: [mod, '+', 'S'],
      description: '현재 프로젝트 저장',
    },
    {
      category: '편집 / 선택',
      keys: [mod, '+', 'B'],
      description: '재생 헤드 위치에서 클립 분할',
    },
    {
      category: '편집 / 선택',
      keys: ['Q'],
      description: '재생 헤드 기준 선택 클립의 왼쪽 부분 잘라내기',
    },
    {
      category: '편집 / 선택',
      keys: ['W'],
      description: '재생 헤드 기준 선택 클립의 오른쪽 부분 잘라내기',
    },
    {
      category: '편집 / 선택',
      keys: isMac ? ['Delete (⌫)'] : ['Delete', '/', 'Backspace'],
      description: '선택한 클립 · 자막 · 텍스트 · 오디오 삭제',
    },
    {
      category: '편집 / 선택',
      keys: ['Shift + 클릭', '/', `${mod} + 클릭`],
      description: '영상 클립 2개 선택 (자연스럽게 연결하기)',
    },
    {
      category: '편집 / 선택',
      keys: ['마우스 우클릭'],
      description: '타임라인 항목 메뉴 열기 (복제 / 삭제 / 연결)',
    },
    {
      category: '편집 / 선택',
      keys: [mod, '+', 'Z'],
      description: '작업 실행 취소 (타임라인 · 썸네일 · 설정 전체)',
    },
    {
      category: '편집 / 선택',
      keys: [mod, '+', 'Shift', '+', 'Z'],
      description: '작업 다시 실행 (타임라인 · 썸네일 · 설정 전체)',
    },
    {
      category: '타임라인 배율',
      keys: ['=', '/', '-'],
      description: '타임라인 확대 / 축소',
    },
    {
      category: '타임라인 배율',
      keys: ['\\'],
      description: '타임라인 전체 길이를 보기 배율 85%에 맞추기',
    },
    {
      category: '타임라인 배율',
      keys: [alt, '+', '마우스 휠'],
      description: '마우스 커서 위치 기준으로 타임라인 배율 조절',
    },
  ];
}

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  platform?: string;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose, platform }) => {
  const detectedOs = detectShortcutOs(platform);
  const [viewOs, setViewOs] = useState<ShortcutOs>(detectedOs);
  const { dragProps, isDragging, handleBackdropClick } = useDraggableModal(open);

  useEffect(() => {
    if (open) {
      setViewOs(detectShortcutOs(platform));
    }
  }, [open, platform]);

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

  const shortcuts = getEditorShortcuts(viewOs);
  const leftCategories: ShortcutItem['category'][] = ['재생 / 탐색', '타임라인 배율'];
  const rightCategories: ShortcutItem['category'][] = ['편집 / 선택'];

  const renderCategory = (cat: ShortcutItem['category']) => {
    const items = shortcuts.filter((s) => s.category === cat);
    return (
      <div key={cat} className="space-y-2">
        <div className="text-xs font-semibold text-zinc-400 px-0.5">{cat}</div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 divide-y divide-zinc-800/70">
          {items.map((item) => (
            <div
              key={item.description}
              className="px-3.5 py-2.5 flex items-center justify-between gap-4"
            >
              <span className="text-[13px] text-zinc-200 whitespace-nowrap">{item.description}</span>
              <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
                {item.keys.map((k, idx) =>
                  k === '/' || k === '+' ? (
                    <span key={idx} className="text-xs text-zinc-500 px-0.5">
                      {k}
                    </span>
                  ) : (
                    <kbd
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-xs font-mono text-zinc-100 shadow-sm"
                    >
                      {k}
                    </kbd>
                  ),
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div
      onClick={handleBackdropClick(onClose)}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        className={`w-[92vw] max-w-[1320px] rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden ${
          isDragging ? 'select-none cursor-grabbing' : ''
        }`}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 bg-zinc-950/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">편집기 단축키 안내</h3>
              <p className="text-xs text-zinc-400">
                현재 시스템: {detectedOs === 'mac' ? 'macOS' : 'Windows'} 기준 자동 적용됨
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-zinc-800 p-0.5 border border-zinc-700">
              <button
                onClick={() => setViewOs('mac')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                  viewOs === 'mac' ? 'bg-indigo-600 text-white' : 'text-zinc-300 hover:text-white'
                }`}
              >
                macOS
              </button>
              <button
                onClick={() => setViewOs('windows')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                  viewOs === 'windows' ? 'bg-indigo-600 text-white' : 'text-zinc-300 hover:text-white'
                }`}
              >
                Windows
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
              aria-label="단축키 안내 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Shortcut Groups */}
        <div className="p-5 max-h-[82vh] overflow-y-auto grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="space-y-4">{leftCategories.map(renderCategory)}</div>
          <div className="space-y-4">{rightCategories.map(renderCategory)}</div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-800 bg-zinc-950/50 flex items-center justify-between">
          <span className="text-xs text-zinc-500">
            입력창(텍스트·자막 편집 중)에서는 단축키가 동작하지 않습니다.
          </span>
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer"
          >
            닫기 (Esc)
          </button>
        </div>
      </div>
    </div>
  );
};
