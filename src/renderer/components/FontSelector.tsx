import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import {
  THUMBNAIL_FONT_PRESETS,
  buildThumbnailFontsStylesheetUrl,
  resolveThumbnailFontPreset,
  type ThumbnailFontPreset,
} from '../../shared/presets';

export const FONT_PREVIEW_SAMPLE = '한글字gil01234';

let freeFontsLoadPromise: Promise<void> | null = null;

/**
 * 상업적 무료 한국어 웹폰트(Google Fonts SIL OFL 1.1 및 로컬 등록 폰트)를 1회 로드하고,
 * 오프라인 환경에서도 멈추지 않도록 3초 타임아웃을 적용합니다.
 */
export function ensureFreeFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (!freeFontsLoadPromise) {
    freeFontsLoadPromise = (async () => {
      try {
        const stylesheetUrl = buildThumbnailFontsStylesheetUrl();
        if (stylesheetUrl && !document.getElementById('iyagi-thumbnail-fonts-css')) {
          const link = document.createElement('link');
          link.id = 'iyagi-thumbnail-fonts-css';
          link.rel = 'stylesheet';
          link.href = stylesheetUrl;
          document.head.appendChild(link);
        }

        if ('fonts' in document) {
          const localPromises = THUMBNAIL_FONT_PRESETS.filter((p) => p.localFontUrl).map(
            async (p) => {
              const primaryName = p.fontFamily.split(',')[0].replace(/["']/g, '').trim();
              if (!primaryName || !p.localFontUrl) return;
              const face = new FontFace(primaryName, `url("${encodeURI(p.localFontUrl)}")`, {
                weight: p.fontWeightRange ?? (p.fontWeight ? String(p.fontWeight) : 'normal'),
              });
              const loaded = await face.load();
              document.fonts.add(loaded);
            },
          );

          const webLoadPromises = THUMBNAIL_FONT_PRESETS.filter((p) => p.googleFontsFamily).map(
            (p) => {
              const primaryName = p.fontFamily.split(',')[0].replace(/["']/g, '').trim();
              const weight = p.fontWeight ?? 700;
              return document.fonts.load(`${weight} 48px "${primaryName}"`, FONT_PREVIEW_SAMPLE);
            },
          );

          const timeoutPromise = new Promise<void>((resolve) => {
            setTimeout(resolve, 3000);
          });

          await Promise.race([
            Promise.allSettled([...localPromises, ...webLoadPromises]).then(() =>
              document.fonts.ready.catch(() => undefined),
            ),
            timeoutPromise,
          ]);
        }
      } catch {
        // Ignore font-loading errors so rendering/export never fails offline
      }
    })();
  }
  return freeFontsLoadPromise;
}

/**
 * 실제 렌더링할 텍스트(한글 음절 등 unicode-range 서브셋)에 필요한 웹폰트 조각을 미리 로드합니다.
 */
export async function ensureFontsLoadedForText(
  fontFamilies: Array<string | undefined>,
  text: string,
): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  await ensureFreeFontsLoaded();

  const sampleText = text.trim() || FONT_PREVIEW_SAMPLE;
  const uniquePresets = new Map<string, ReturnType<typeof resolveThumbnailFontPreset>>();
  for (const ff of fontFamilies) {
    const preset = resolveThumbnailFontPreset(ff);
    uniquePresets.set(preset.id, preset);
  }

  const loadPromises = Array.from(uniquePresets.values()).map((p) => {
    const primaryName = p.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    const weight = p.fontWeight ?? 700;
    return document.fonts.load(`${weight} 48px "${primaryName}"`, sampleText);
  });

  const timeoutPromise = new Promise<void>((resolve) => {
    setTimeout(resolve, 3000);
  });

  await Promise.race([
    Promise.allSettled(loadPromises).then(() => document.fonts.ready.catch(() => undefined)),
    timeoutPromise,
  ]).catch(() => undefined);
}

export interface FontSelectorProps {
  value?: string;
  onChange: (fontFamily: string) => void;
  className?: string;
}

/**
 * 폰트 이름(좌) + 한글/한자/영문/숫자 미리보기(우) 2등분 커스텀 폰트 선택 드롭다운.
 */
export const FontSelector: React.FC<FontSelectorProps> = ({ value, onChange, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [fontsVersion, setFontsVersion] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updateMenuPosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const margin = 10;
    const gap = 4;
    const preferredMaxH = 340;
    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const width = Math.min(rect.width, viewportW - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, viewportW - width - margin));

    if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      setMenuStyle({
        position: 'fixed',
        left,
        top: rect.bottom + gap,
        width,
        maxHeight: Math.max(160, Math.min(preferredMaxH, spaceBelow)),
        zIndex: 9999,
      });
    } else {
      setMenuStyle({
        position: 'fixed',
        left,
        bottom: viewportH - rect.top + gap,
        width,
        maxHeight: Math.max(160, Math.min(preferredMaxH, spaceAbove)),
        zIndex: 9999,
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void ensureFreeFontsLoaded().then(() => {
      if (!cancelled) {
        setFontsVersion((v) => v + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updateMenuPosition();
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, updateMenuPosition]);

  const currentFontPreset = resolveThumbnailFontPreset(value);
  const selectedFontFamily = currentFontPreset.fontFamily;

  const groupedFonts: Array<{ category: string; items: ThumbnailFontPreset[] }> = [];
  const categoryMap = new Map<string, ThumbnailFontPreset[]>();
  for (const preset of THUMBNAIL_FONT_PRESETS) {
    const cat = preset.category || '기타';
    let list = categoryMap.get(cat);
    if (!list) {
      list = [];
      categoryMap.set(cat, list);
      groupedFonts.push({ category: cat, items: list });
    }
    list.push(preset);
  }

  return (
    <div
      ref={containerRef}
      className={`relative ${className}`}
      data-fonts-v={fontsVersion}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 hover:border-zinc-500 text-xs text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
      >
        <div className="grid grid-cols-2 items-center gap-3 min-w-0 flex-1 text-left">
          <span className="truncate text-zinc-200">{currentFontPreset.label}</span>
          <span
            className="truncate text-left text-white pl-3 border-l border-zinc-800"
            style={{
              fontFamily: currentFontPreset.fontFamily,
              fontWeight: currentFontPreset.fontWeight ?? 700,
            }}
          >
            {FONT_PREVIEW_SAMPLE}
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 shrink-0 text-zinc-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={menuStyle}
            className="overflow-y-auto rounded-lg bg-zinc-950 border border-zinc-700 shadow-2xl py-1"
          >
            {groupedFonts.map((group) => (
              <div key={group.category}>
                <div className="px-2.5 py-1 text-[11px] font-semibold text-indigo-300 bg-zinc-900/95 border-y border-zinc-800/80 sticky top-0 z-10">
                  {group.category}
                </div>
                {group.items.map((f) => {
                  const active = f.fontFamily === selectedFontFamily;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(f.fontFamily);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs cursor-pointer transition ${
                        active
                          ? 'bg-indigo-600/25 text-white'
                          : 'text-zinc-300 hover:bg-zinc-800/80'
                      }`}
                    >
                      <div className="grid grid-cols-2 items-center gap-3 min-w-0 flex-1 text-left">
                        <span className="truncate text-zinc-300 text-left">{f.label}</span>
                        <span
                          className="truncate text-sm text-white text-left pl-3 border-l border-zinc-800"
                          style={{
                            fontFamily: f.fontFamily,
                            fontWeight: f.fontWeight ?? 700,
                          }}
                        >
                          {FONT_PREVIEW_SAMPLE}
                        </span>
                      </div>
                      <span className="w-4 shrink-0 flex items-center justify-center">
                        {active && <Check className="w-3.5 h-3.5 text-indigo-400" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="px-2.5 py-1.5 mt-1 border-t border-zinc-800 text-[11px] text-zinc-500">
              {currentFontPreset.license} · 시스템 폰트 미사용
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
