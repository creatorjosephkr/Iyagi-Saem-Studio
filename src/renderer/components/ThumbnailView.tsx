import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Image as ImageIcon,
  Wand2,
  Camera,
  Upload,
  Plus,
  Trash2,
  Save,
  ArrowRight,
  Download,
  RotateCcw,
  AlignLeft,
  AlignCenter,
  AlignRight,
  ZoomIn,
  ZoomOut,
  FolderOpen,
  Languages,
  Loader2,
} from 'lucide-react';
import {
  DEFAULT_THUMBNAIL_COLOR_GRADING,
  DEFAULT_THUMBNAIL_FONT_FAMILY,
  FORMAT_SPECS,
  THUMBNAIL_TEXT_STYLE_PRESETS,
  resolveThumbnailFontPreset,
  type ThumbnailBgGradingPreset,
} from '../../shared/presets';
import {
  computeThumbnailCharScales,
  computeThumbnailLayerCenterY,
  formatRgbaColor,
  parseRgbaColor,
} from '../../shared/timelineUtils';
import type {
  ThumbnailGenerationProvider,
  ThumbnailScaleProgression,
  ThumbnailStrokeStyle,
  ThumbnailTextLayer,
  WebAiProvider,
} from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { FontSelector, ensureFreeFontsLoaded } from './FontSelector';
import { EgoProfileSelector } from './EgoProfileSelector';

const THUMBNAIL_BG_DEFAULT_STORAGE_KEY = 'iyagi:thumbnailBgDefault';
const THUMBNAIL_SAVE_DIR_STORAGE_KEY = 'iyagi:thumbnailSaveDir';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function estimateDataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function encodeThumbnailJpgUnderLimit(
  canvas: HTMLCanvasElement,
  maxBytes = 1_950_000,
): { dataUrl: string; byteLength: number; quality: number } {
  const qualities = [0.92, 0.86, 0.8, 0.72, 0.64, 0.55];
  let bestUrl = canvas.toDataURL('image/jpeg', qualities[0]);
  let bestBytes = estimateDataUrlBytes(bestUrl);
  let usedQuality = qualities[0];

  for (let i = 1; i < qualities.length && bestBytes > maxBytes; i++) {
    usedQuality = qualities[i];
    bestUrl = canvas.toDataURL('image/jpeg', usedQuality);
    bestBytes = estimateDataUrlBytes(bestUrl);
  }
  return { dataUrl: bestUrl, byteLength: bestBytes, quality: usedQuality };
}

function loadSavedThumbnailBgDefault(): ThumbnailBgGradingPreset {
  try {
    const raw = localStorage.getItem(THUMBNAIL_BG_DEFAULT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THUMBNAIL_COLOR_GRADING };
    const parsed = JSON.parse(raw) as Partial<ThumbnailBgGradingPreset>;
    return {
      brightness: Number.isFinite(parsed.brightness)
        ? Math.max(60, Math.min(140, parsed.brightness!))
        : DEFAULT_THUMBNAIL_COLOR_GRADING.brightness,
      contrast: Number.isFinite(parsed.contrast)
        ? Math.max(70, Math.min(150, parsed.contrast!))
        : DEFAULT_THUMBNAIL_COLOR_GRADING.contrast,
      saturation: Number.isFinite(parsed.saturation)
        ? Math.max(50, Math.min(160, parsed.saturation!))
        : DEFAULT_THUMBNAIL_COLOR_GRADING.saturation,
    };
  } catch {
    return { ...DEFAULT_THUMBNAIL_COLOR_GRADING };
  }
}

const THUMBNAIL_BG_PROVIDER_KEY = 'flowcut_thumbnail_bg_provider_v1';
const VALID_THUMBNAIL_PROVIDERS: ReadonlyArray<ThumbnailGenerationProvider> = [
  'browser-flow',
  'browser-muse',
  'cli-muse',
  'gemini-api',
  'browser-gemini',
  'browser-chatgpt',
];

function loadSavedThumbnailBgProvider(
  fallback: ThumbnailGenerationProvider,
): ThumbnailGenerationProvider {
  try {
    const raw = localStorage.getItem(THUMBNAIL_BG_PROVIDER_KEY) as ThumbnailGenerationProvider | null;
    if (raw && VALID_THUMBNAIL_PROVIDERS.includes(raw)) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

const UNIFIED_AI_THUMB_HEADER = '너는 유튜브 쇼츠 썸네일 기획/디자인 전문가야.';

function buildUnifiedAiThumbPromptKo(topic?: string): string {
  const cleanTopic = (topic || '').trim();
  return [
    UNIFIED_AI_THUMB_HEADER,
    '첨부한 레퍼런스 이미지를 변형하지 말고 그대로 사용하면서 아래 주제를 잘 전달할 수 있는 한글 문구를 정하고 디자인 해서 썸네일 이미지를 만들어 줘.',
    '* 텍스트 위치: 반드시 화면의 세로 위치 20% 에서 70% 사이에 배치한다.',
    '* 주의 사항: 텍스트가 인물과 캐릭터의 얼굴을 가리지 않아야 한다.',
    `* 영상 주제: ${cleanTopic}`,
  ].join('\n');
}

function resolveInitialAiThumbPromptKo(
  savedPromptKo: string | undefined,
  topic: string | undefined,
): string {
  const trimmed = (savedPromptKo || '').trim();
  if (trimmed.startsWith(UNIFIED_AI_THUMB_HEADER)) {
    return trimmed;
  }
  return buildUnifiedAiThumbPromptKo(topic);
}

export const ThumbnailView: React.FC = () => {
  const {
    project,
    settings,
    diagnostics,
    currentTimeSec,
    updateProject,
    setStep,
    setSettingsOpen,
    capturePlayheadAsThumbnailBg,
    setToast,
  } = useAppStore();

  const [showSafeZone, setShowSafeZone] = useState(true);
  const [modeTab, setModeTab] = useState<'ai' | 'manual'>('ai');
  const [aiShowTextLayers, setAiShowTextLayers] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [aiPromptKo, setAiPromptKo] = useState(() =>
    resolveInitialAiThumbPromptKo(
      project?.plan.thumbnailPlan.visualPromptKo,
      project?.plan.topic || project?.name,
    ),
  );
  const [aiPrompt, setAiPrompt] = useState(() => {
    const savedKo = (project?.plan.thumbnailPlan.visualPromptKo || '').trim();
    return savedKo.startsWith(UNIFIED_AI_THUMB_HEADER)
      ? project?.plan.thumbnailPlan.visualPrompt || ''
      : '';
  });
  const [isPromptKoDirty, setIsPromptKoDirty] = useState(false);
  const [translatingPrompt, setTranslatingPrompt] = useState(false);
  const [generatingBg, setGeneratingBg] = useState(false);
  const [bgProvider, setBgProvider] = useState<ThumbnailGenerationProvider>(() =>
    loadSavedThumbnailBgProvider(settings?.imageProvider ?? 'browser-flow'),
  );

  useEffect(() => {
    try {
      localStorage.setItem(THUMBNAIL_BG_PROVIDER_KEY, bgProvider);
    } catch {
      // ignore storage errors
    }
  }, [bgProvider]);
  const [aiAspectRatio, setAiAspectRatio] = useState<'9:16' | '16:9'>(
    project?.format === 'shorts' ? '9:16' : '16:9',
  );
  const [pausedMsg, setPausedMsg] = useState<string | null>(null);
  const [previewThumbDataUrl, setPreviewThumbDataUrl] = useState<string>('');
  const [previewZoom, setPreviewZoom] = useState<number>(100);
  const [stageWidth, setStageWidth] = useState<number>(640);
  const [savedBgDefault, setSavedBgDefault] = useState<ThumbnailBgGradingPreset>(() =>
    loadSavedThumbnailBgDefault(),
  );
  const [fontsReadyVersion, setFontsReadyVersion] = useState(0);
  const loadedImageRef = useRef<{ path: string; img: HTMLImageElement } | null>(null);

  const thumb = project?.thumbnail;
  const spec = project ? FORMAT_SPECS[project.format] : FORMAT_SPECS.shorts;
  const width = spec.thumbnailWidth;
  const height = spec.thumbnailHeight;

  const syncedProjectIdRef = useRef<string | null>(project?.id ?? null);

  useEffect(() => {
    if (!project) return;
    if (syncedProjectIdRef.current !== project.id) {
      syncedProjectIdRef.current = project.id;
      const savedKo = (project.plan.thumbnailPlan.visualPromptKo || '').trim();
      setAiPromptKo(
        resolveInitialAiThumbPromptKo(
          project.plan.thumbnailPlan.visualPromptKo,
          project.plan.topic || project.name,
        ),
      );
      setAiPrompt(
        savedKo.startsWith(UNIFIED_AI_THUMB_HEADER) ? project.plan.thumbnailPlan.visualPrompt || '' : '',
      );
      setAiAspectRatio(project.format === 'shorts' ? '9:16' : '16:9');
      setIsPromptKoDirty(false);
    }
  }, [project]);

  useEffect(() => {
    if (!thumb) return;
    if (!selectedLayerId && thumb.layers[0]) {
      setSelectedLayerId(thumb.layers[0].id);
    }
  }, [thumb, selectedLayerId]);

  const drawThumbnail = (imgEl: HTMLImageElement | null) => {
    const canvas = canvasRef.current;
    if (!canvas || !thumb) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    if (imgEl) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      ctx.save();
      ctx.filter = `brightness(${thumb.brightness}%) contrast(${thumb.contrast}%) saturate(${thumb.saturation}%)`;
      const scale = Math.max(width / imgEl.width, height / imgEl.height);
      const dw = imgEl.width * scale;
      const dh = imgEl.height * scale;
      ctx.drawImage(imgEl, (width - dw) / 2, (height - dh) / 2, dw, dh);
      ctx.restore();
    } else {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#1e1b4b');
      grad.addColorStop(1, '#312e81');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // Subtle bottom vignette for pop
    const vig = ctx.createLinearGradient(0, height * 0.45, 0, height);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    const showOverlayText =
      modeTab === 'ai' ? aiShowTextLayers : thumb.showTextLayers !== false;
    if (showOverlayText) {
    for (const layer of thumb.layers) {
      ctx.save();
      const lines = layer.text.split(/\r?\n/);
      const italicDeg = layer.italicDeg ?? 0;
      const shear = italicDeg !== 0 ? -Math.tan((italicDeg * Math.PI) / 180) : 0;
      const progression = layer.scaleProgression ?? 'none';
      const stepPercent = layer.scaleStepPercent ?? 35;
      const fontPreset = resolveThumbnailFontPreset(layer.fontFamily);
      const weight = fontPreset.fontWeight
        ? String(fontPreset.fontWeight)
        : layer.bold
          ? '900'
          : '600';
      const layerFont = fontPreset.fontFamily;

      const lineMetrics = lines.map((lineText) => {
        const chars = Array.from(lineText);
        const scales = computeThumbnailCharScales(chars.length, progression, stepPercent);
        const glyphs = chars.map((ch, idx) => {
          const s = scales[idx] ?? 1;
          const charFontSize = Math.max(14, Math.round(layer.fontSize * s));
          ctx.font = `${weight} ${charFontSize}px ${layerFont}`;
          const charWidth = ctx.measureText(ch).width;
          return { ch, scale: s, fontSize: charFontSize, width: charWidth };
        });
        const totalWidth = glyphs.reduce((acc, g) => acc + g.width, 0);
        const maxCharFont = glyphs.reduce((mx, g) => Math.max(mx, g.fontSize), layer.fontSize);
        const lineHeight = maxCharFont * 1.18;
        return { glyphs, totalWidth, lineHeight, maxCharFont };
      });

      const slantExtraW = Math.abs(shear) * layer.fontSize * 0.45;
      const maxLineTextW = Math.max(0, ...lineMetrics.map((m) => m.totalWidth));
      const totalContentH = lineMetrics.reduce((acc, m) => acc + m.lineHeight, 0);
      const hasBg = Boolean(layer.bgColor && layer.bgColor !== 'transparent');
      const strokePad =
        layer.strokeColor && layer.strokeColor !== 'transparent' ? layer.strokeWidth : 0;
      const blockH = hasBg ? totalContentH + 24 : totalContentH + strokePad;

      const cx = (layer.xPercent / 100) * width;
      const cy = computeThumbnailLayerCenterY(layer.yPercent, height, blockH);
      ctx.translate(cx, cy);
      ctx.rotate((layer.rotation * Math.PI) / 180);

      if (layer.bgColor && layer.bgColor !== 'transparent') {
        const maxW = Math.max(80, maxLineTextW) + slantExtraW;
        const boxW = maxW + 44;
        const boxH = totalContentH + 24;
        const parsedBg = parseRgbaColor(layer.bgColor, '#000000', 1);
        const alpha =
          layer.bgOpacity !== undefined
            ? Math.max(0, Math.min(1, layer.bgOpacity / 100))
            : parsedBg.alpha;
        ctx.fillStyle = formatRgbaColor(parsedBg.hex, alpha);
        const radius = Math.max(0, layer.bgRadius ?? 0);
        if (radius > 0) {
          drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, radius);
          ctx.fill();
        } else {
          ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
        }
      }

      const align = layer.align ?? 'center';
      let cursorTopY = -totalContentH / 2;
      for (const line of lineMetrics) {
        const lineCenterY = cursorTopY + line.lineHeight / 2;
        cursorTopY += line.lineHeight;

        let cursorX =
          align === 'left'
            ? -maxLineTextW / 2
            : align === 'right'
              ? maxLineTextW / 2 - line.totalWidth
              : -line.totalWidth / 2;
        for (const glyph of line.glyphs) {
          const glyphCenterX = cursorX + glyph.width / 2;
          cursorX += glyph.width;

          ctx.save();
          ctx.translate(glyphCenterX, lineCenterY);
          if (shear !== 0) {
            ctx.transform(1, 0, shear, 1, 0, 0);
          }
          ctx.font = `${weight} ${glyph.fontSize}px ${layerFont}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const shadowEnabled = layer.shadowEnabled ?? true;
          const shadowColorHex = parseRgbaColor(layer.shadowColor ?? '#000000', '#000000', 1).hex;
          const shadowOpacity = Math.max(0, Math.min(100, layer.shadowOpacity ?? 85));
          const shadowBlur = Math.max(0, layer.shadowBlur ?? 16);
          const shadowOffsetX = layer.shadowOffsetX ?? 0;
          const shadowOffsetY = layer.shadowOffsetY ?? 6;
          const userShadowRgba = formatRgbaColor(shadowColorHex, shadowOpacity / 100);
          const applyUserShadow = () => {
            ctx.shadowColor = shadowEnabled ? userShadowRgba : 'transparent';
            ctx.shadowBlur = shadowEnabled ? shadowBlur : 0;
            ctx.shadowOffsetX = shadowEnabled ? shadowOffsetX : 0;
            ctx.shadowOffsetY = shadowEnabled ? shadowOffsetY : 0;
          };
          const clearShadow = () => {
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 0;
          };

          const scaledStrokeW = layer.strokeWidth * glyph.scale;
          const strokeStyle = layer.strokeStyle ?? 'solid';
          const hasStroke = scaledStrokeW > 0 && layer.strokeColor !== 'transparent';

          if (hasStroke) {
            ctx.lineJoin = 'round';
            ctx.miterLimit = 2;

            if (strokeStyle === 'double') {
              const outerContrast =
                layer.strokeColor.toUpperCase() === '#FFFFFF' ? '#000000' : '#FFFFFF';
              applyUserShadow();
              ctx.strokeStyle = outerContrast;
              ctx.lineWidth = scaledStrokeW * 1.65;
              ctx.strokeText(glyph.ch, 0, 0);

              clearShadow();
              ctx.strokeStyle = layer.strokeColor;
              ctx.lineWidth = scaledStrokeW;
              ctx.strokeText(glyph.ch, 0, 0);
            } else if (strokeStyle === 'neon') {
              // First render user drop shadow behind the full glyph+stroke silhouette
              if (shadowEnabled) {
                applyUserShadow();
                ctx.strokeStyle = layer.strokeColor;
                ctx.lineWidth = scaledStrokeW * 1.15;
                ctx.strokeText(glyph.ch, 0, 0);
              }
              // Then render neon outer glow & core stroke on top
              ctx.shadowColor = layer.strokeColor;
              ctx.shadowBlur = Math.max(18, scaledStrokeW * 2.2);
              ctx.shadowOffsetX = 0;
              ctx.shadowOffsetY = 0;
              ctx.strokeStyle = layer.strokeColor;
              ctx.lineWidth = scaledStrokeW * 1.15;
              ctx.strokeText(glyph.ch, 0, 0);

              ctx.shadowBlur = Math.max(8, scaledStrokeW);
              ctx.lineWidth = Math.max(2, scaledStrokeW * 0.55);
              ctx.strokeText(glyph.ch, 0, 0);
            } else if (strokeStyle === 'shadow3d') {
              const depthSteps = Math.max(4, Math.round(scaledStrokeW * 0.65));
              ctx.strokeStyle = layer.strokeColor;
              ctx.fillStyle = layer.strokeColor;
              ctx.lineWidth = Math.max(2, scaledStrokeW * 0.7);
              for (let step = depthSteps; step >= 1; step--) {
                // Cast user drop shadow from the deepest 3D extrusion layer
                if (step === depthSteps) {
                  applyUserShadow();
                } else {
                  clearShadow();
                }
                const dx = step * 0.8;
                const dy = step * 0.9;
                ctx.strokeText(glyph.ch, dx, dy);
                ctx.fillText(glyph.ch, dx, dy);
              }
              clearShadow();
              ctx.lineWidth = scaledStrokeW;
              ctx.strokeText(glyph.ch, 0, 0);
            } else {
              applyUserShadow();
              ctx.strokeStyle = layer.strokeColor;
              ctx.lineWidth = scaledStrokeW;
              ctx.strokeText(glyph.ch, 0, 0);
            }
            clearShadow();
            ctx.fillStyle = layer.color;
            ctx.fillText(glyph.ch, 0, 0);
          } else {
            applyUserShadow();
            ctx.fillStyle = layer.color;
            ctx.fillText(glyph.ch, 0, 0);
          }
          ctx.restore();
        }
      }
      ctx.restore();
    }
    }

    setPreviewThumbDataUrl(canvas.toDataURL('image/jpeg', 0.82));
  };

  const [bgImageVersion, setBgImageVersion] = useState(0);

  useEffect(() => {
    if (!thumb) return;
    const basePath = thumb.baseImagePath;
    if (!basePath) {
      loadedImageRef.current = null;
      drawThumbnail(null);
      return;
    }
    if (loadedImageRef.current?.path === basePath) {
      drawThumbnail(loadedImageRef.current.img);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = { path: basePath, img };
      drawThumbnail(img);
      setBgImageVersion((v) => v + 1);
    };
    img.onerror = () => {
      if (cancelled) return;
      loadedImageRef.current = null;
      drawThumbnail(null);
    };
    img.src = toMediaUrl(basePath);
    return () => {
      cancelled = true;
    };
  }, [thumb, width, height, fontsReadyVersion, bgImageVersion, modeTab, aiShowTextLayers]);

  useEffect(() => {
    let cancelled = false;
    void ensureFreeFontsLoaded().then(() => {
      if (!cancelled) {
        setFontsReadyVersion((v) => v + 1);
      }
    });
    const onFontsLoaded = () => {
      if (!cancelled) {
        setFontsReadyVersion((v) => v + 1);
      }
    };
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.addEventListener('loadingdone', onFontsLoaded);
    }
    return () => {
      cancelled = true;
      if (typeof document !== 'undefined' && 'fonts' in document) {
        document.fonts.removeEventListener('loadingdone', onFontsLoaded);
      }
    };
  }, []);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const sync = () => {
      if (el.clientWidth > 0) {
        setStageWidth(el.clientWidth);
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!project || !thumb) return null;

  const availStageW = Math.max(200, stageWidth - 32);
  const baseStageH = 460;
  const fitStageScale = Math.min(availStageW / width, baseStageH / height);
  const displayCanvasW = Math.max(80, Math.round(width * fitStageScale * (previewZoom / 100)));
  const displayCanvasH = Math.max(80, Math.round(height * fitStageScale * (previewZoom / 100)));
  const stageBoxHeightPx = Math.max(160, displayCanvasH + 32);

  const adjustPreviewZoom = (nextPercent: number) => {
    setPreviewZoom(Math.max(25, Math.min(300, Math.round(nextPercent))));
  };

  const selectedLayer = thumb.layers.find((l) => l.id === selectedLayerId) || null;

  const updateSelectedLayer = (patch: Partial<ThumbnailTextLayer>) => {
    if (!selectedLayer) return;
    updateProject((p) => ({
      ...p,
      thumbnail: {
        ...p.thumbnail,
        layers: p.thumbnail.layers.map((l) =>
          l.id === selectedLayer.id ? { ...l, ...patch } : l,
        ),
      },
    }));
  };

  const handleSaveCurrentBgAsDefault = () => {
    const nextDefault: ThumbnailBgGradingPreset = {
      brightness: thumb.brightness,
      contrast: thumb.contrast,
      saturation: thumb.saturation,
    };
    try {
      localStorage.setItem(THUMBNAIL_BG_DEFAULT_STORAGE_KEY, JSON.stringify(nextDefault));
    } catch {
      // ignore storage quota errors
    }
    setSavedBgDefault(nextDefault);
    setToast(
      `현재 배경 보정값(밝기 ${nextDefault.brightness}%, 대비 ${nextDefault.contrast}%, 채도 ${nextDefault.saturation}%)을 기본값으로 저장했습니다.`,
    );
  };

  const handleTranslateThumbnailPrompt = async (): Promise<string | null> => {
    const trimmed = aiPromptKo.trim();
    if (!trimmed) {
      setToast('먼저 번역할 한글 프롬프트를 입력해주세요.');
      return null;
    }
    setTranslatingPrompt(true);
    try {
      const res = await window.flowcut.translatePrompt({
        koreanText: trimmed,
        kind: 'thumbnail',
        format: project.format,
      });
      setAiPrompt(res.englishPrompt);
      setIsPromptKoDirty(false);
      updateProject((p) => ({
        ...p,
        plan: {
          ...p.plan,
          thumbnailPlan: {
            ...p.plan.thumbnailPlan,
            visualPromptKo: trimmed,
            visualPrompt: res.englishPrompt,
          },
        },
      }));
      setToast('한글 프롬프트를 영문 프롬프트로 번역해 반영했습니다.');
      return res.englishPrompt;
    } catch (err) {
      setToast(`영문 번역 실패: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    } finally {
      setTranslatingPrompt(false);
    }
  };

  const handleGenerateAiBg = async (resumeFromUser = false) => {
    if (bgProvider === 'gemini-api') {
      if (!settings?.hasGeminiApiKey) {
        setToast('유료 Google API 키를 입력하거나 Google Flow를 선택해주세요.');
        setSettingsOpen(true);
        return;
      }
    } else if (bgProvider === 'cli-muse') {
      if (!diagnostics?.museCli?.found) {
        setToast('Muse CLI가 설치되어 있지 않습니다. 환경 설정에서 설치해주세요.');
        setSettingsOpen(true);
        return;
      }
      if (!diagnostics?.museCli?.hasCookies) {
        setToast('Muse CLI 로그인 쿠키가 필요합니다. 환경 설정에서 쿠키를 연동해주세요.');
        setSettingsOpen(true);
        return;
      }
    } else if (!diagnostics?.egoBrowser.found) {
      setToast('ego-browser가 감지되지 않았습니다.');
      return;
    }

    const finalPrompt = (
      (!isPromptKoDirty && aiPrompt.trim()) ||
      aiPromptKo.trim() ||
      buildUnifiedAiThumbPromptKo(project.plan.topic || project.name)
    ).trim();

    setGeneratingBg(true);
    setPausedMsg(null);
    try {
      const res = await window.flowcut.generateThumbnailBgUnified({
        project,
        prompt: finalPrompt,
        provider: bgProvider,
        aspectRatio: aiAspectRatio,
        referenceImagePath: thumb.baseImagePath,
        includeText: true,
        egoProfileId: settings?.egoBrowserProfileId,
        resumeFromUser,
      });
      if (typeof res.taskSpaceId === 'number' && bgProvider !== 'gemini-api') {
        const webP: WebAiProvider =
          bgProvider === 'browser-muse'
            ? 'muse-ai'
            : bgProvider === 'browser-gemini'
              ? 'gemini-web'
              : bgProvider === 'browser-chatgpt'
                ? 'chatgpt'
                : 'google-flow';
        const ts = res.taskSpaceId;
        updateProject((p) => ({
          ...p,
          providerTaskSpaceIds: { ...(p.providerTaskSpaceIds ?? {}), [webP]: ts },
        }));
      }
      if (res.status === 'needs_user_action') {
        setPausedMsg(res.message);
        return;
      }
      if (res.status === 'ok' && res.filePath) {
        const savedPath = res.filePath;
        updateProject((p) => ({
          ...p,
          thumbnail: { ...p.thumbnail, baseImagePath: savedPath, showTextLayers: false },
        }));
        setToast('AI 썸네일이 생성되었습니다! (중복 방지를 위해 문구 오버레이가 꺼졌습니다)');
      } else {
        setToast(`썸네일 생성 실패: ${res.message}`);
      }
    } catch (err) {
      setToast(`썸네일 생성 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGeneratingBg(false);
    }
  };

  const handleGrabBrowserBg = async () => {
    if (bgProvider === 'gemini-api' || bgProvider === 'cli-muse') {
      setToast('웹 브라우저 기반 AI 서비스를 선택한 뒤 눌러주세요.');
      return;
    }
    const webP: WebAiProvider =
      bgProvider === 'browser-muse'
        ? 'muse-ai'
        : bgProvider === 'browser-gemini'
          ? 'gemini-web'
          : bgProvider === 'browser-chatgpt'
            ? 'chatgpt'
            : 'google-flow';
    setGeneratingBg(true);
    try {
      const res = await window.flowcut.grabLatestWebAiMedia({
        project,
        provider: webP,
        mode: 'image',
        subdir: 'assets/thumbnails',
        targetName: `thumb_grab_${Date.now()}.png`,
      });
      if (res.status === 'ok' && res.filePath) {
        const savedPath = res.filePath;
        updateProject((p) => ({
          ...p,
          thumbnail: { ...p.thumbnail, baseImagePath: savedPath },
        }));
        setPausedMsg(null);
        setToast('브라우저의 최신 이미지를 썸네일 배경으로 적용했습니다!');
      } else {
        setToast(res.message);
      }
    } finally {
      setGeneratingBg(false);
    }
  };

  const handleCaptureFrame = async () => {
    await capturePlayheadAsThumbnailBg();
  };

  const handleUploadBg = async () => {
    const picked = await window.flowcut.pickFile({
      title: '썸네일 배경 이미지 선택',
      filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (!picked) return;
    const res = await window.flowcut.importAsset({
      projectId: project.id,
      sourcePath: picked,
      subdir: 'assets/thumbnails',
    });
    updateProject((p) => ({
      ...p,
      thumbnail: { ...p.thumbnail, baseImagePath: res.filePath },
    }));
  };

  const handleSaveThumbnail = async (): Promise<boolean> => {
    const canvas = canvasRef.current;
    if (!canvas) return false;

    const projectDir = settings?.projectsRootDir
      ? `${settings.projectsRootDir.replace(/[\\/]+$/, '')}/${project.id}`
      : undefined;
    let defaultDir: string | undefined = projectDir;
    if (!defaultDir) {
      try {
        defaultDir = localStorage.getItem(THUMBNAIL_SAVE_DIR_STORAGE_KEY) || undefined;
      } catch {
        defaultDir = undefined;
      }
    }

    const baseTitle = (project.name || 'image')
      .replace(/[<>:"/\\|?*]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 40);
    const defaultFilename = `Thumbnail_${baseTitle || 'image'}.jpg`;
    const defaultPath = defaultDir
      ? `${defaultDir.replace(/[\\/]+$/, '')}/${defaultFilename}`
      : defaultFilename;

    try {
      const pickedPath = await window.flowcut.pickSaveFile({
        title: '썸네일 JPG 저장',
        projectId: project.id,
        defaultFileName: defaultFilename,
        defaultPath,
        filters: [{ name: 'JPEG 이미지', extensions: ['jpg', 'jpeg'] }],
      });
      if (!pickedPath) {
        return false;
      }

      const lastSep = Math.max(pickedPath.lastIndexOf('/'), pickedPath.lastIndexOf('\\'));
      const targetDir = lastSep > 0 ? pickedPath.slice(0, lastSep) : defaultDir || '.';
      const rawName = (lastSep >= 0 ? pickedPath.slice(lastSep + 1) : pickedPath)
        .replace(/[<>:"/\\|?*]/g, '_')
        .trim();
      const prefixedName = rawName.startsWith('Thumbnail_')
        ? rawName
        : `Thumbnail_${rawName || 'image'}`;
      const finalFilename = /\.(jpe?g)$/i.test(prefixedName)
        ? prefixedName
        : `${prefixedName}.jpg`;

      try {
        localStorage.setItem(THUMBNAIL_SAVE_DIR_STORAGE_KEY, targetDir);
      } catch {
        // ignore storage errors
      }

      const { dataUrl, byteLength } = encodeThumbnailJpgUnderLimit(canvas);
      const savedPath = await window.flowcut.saveDataUrlToDirectory({
        directory: targetDir,
        filename: finalFilename,
        dataUrl,
      });
      updateProject((p) => ({
        ...p,
        thumbnail: { ...p.thumbnail, outputPath: savedPath },
        upload: { ...p.upload, thumbnailPath: savedPath },
      }));
      const sizeLabel =
        byteLength >= 1024 * 1024
          ? `${(byteLength / (1024 * 1024)).toFixed(2)}MB`
          : `${Math.round(byteLength / 1024)}KB`;
      setToast(
        `"${finalFilename}" (${sizeLabel}) 파일이 저장되었으며 유튜브 업로드에 연결되었습니다!`,
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Title must be a string') || msg.includes('No handler registered')) {
        setToast('업데이트된 저장 기능을 적용하려면 실행 중인 앱을 종료 후 다시 실행해주세요.');
      } else {
        setToast(`썸네일 저장 실패: ${msg}`);
      }
      return false;
    }
  };

  const sceneImages = project.plan.scenes.filter((s) => s.imagePath);

  return (
    <div className="h-full overflow-y-auto p-6 grid grid-cols-12 gap-6">
      {/* Left Canvas & Mobile Feed Preview */}
      <div className="col-span-12 lg:col-span-7 flex flex-col gap-4">
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <ImageIcon className="w-5 h-5 text-pink-400" />
              4단계. 유튜브 썸네일 스튜디오 ({width}×{height})
            </h2>
            <p className="text-sm text-zinc-400">
              장면 이미지, 프레임 캡처 또는 AI 이미지 생성으로 클릭률 높은 썸네일을 만듭니다.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {thumb.outputPath && (
              <button
                type="button"
                onClick={() => void window.flowcut.showItemInFolder(thumb.outputPath!)}
                className="p-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-amber-400 hover:text-amber-300 cursor-pointer shrink-0"
                title={`저장 폴더 열기 (${thumb.outputPath})`}
                aria-label="저장 폴더 열기"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => void handleSaveThumbnail()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
            >
              <Save className="w-4 h-4" />
              썸네일 저장
            </button>
          </div>
        </div>

        <div className="shrink-0 rounded-2xl bg-zinc-950 border border-zinc-800 flex flex-col overflow-hidden">
          <div className="px-4 py-2 border-b border-zinc-800 bg-zinc-900/70 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-400">
              미리보기 ({width}×{height})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSafeZone(!showSafeZone)}
                className={`px-2 py-0.5 rounded text-xs font-medium border whitespace-nowrap cursor-pointer ${
                  showSafeZone
                    ? 'bg-emerald-600/25 border-emerald-400/70 text-emerald-200'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:bg-zinc-700'
                }`}
                title="글자 안전영역 표시 (Y 20% ~ 70%, 저장 파일에는 포함되지 않음)"
              >
                안전영역
              </button>
              <button
                type="button"
                onClick={() => adjustPreviewZoom(previewZoom - 15)}
                disabled={previewZoom <= 25}
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 cursor-pointer"
                title="축소"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={25}
                max={300}
                step={5}
                value={previewZoom}
                onChange={(e) => adjustPreviewZoom(Number(e.target.value))}
                className="w-24 thumb-slim-range"
                title="미리보기 보기 배율 (Alt/Ctrl + 마우스 휠)"
              />
              <button
                type="button"
                onClick={() => adjustPreviewZoom(previewZoom + 15)}
                disabled={previewZoom >= 300}
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 cursor-pointer"
                title="확대"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span className="w-11 text-right text-xs font-mono text-zinc-300">
                {previewZoom}%
              </span>
              <button
                type="button"
                onClick={() => adjustPreviewZoom(100)}
                className={`px-2 py-0.5 rounded text-xs font-medium border cursor-pointer ${
                  previewZoom === 100
                    ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700'
                }`}
                title="100% 기본 크기로 맞춤"
              >
                100%
              </button>
            </div>
          </div>
          <div
            ref={stageContainerRef}
            onWheel={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.altKey) return;
              e.preventDefault();
              const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
              if (delta === 0) return;
              adjustPreviewZoom(previewZoom + (delta < 0 ? 10 : -10));
            }}
            style={{ height: `${stageBoxHeightPx}px` }}
            className="overflow-x-auto overflow-y-hidden p-4 flex transition-[height] duration-150"
          >
            <div className="m-auto relative">
              <canvas
                ref={canvasRef}
                width={width}
                height={height}
                className="block rounded-xl shadow-2xl border border-zinc-800"
                style={{
                  width: `${displayCanvasW}px`,
                  height: `${displayCanvasH}px`,
                }}
              />
              {showSafeZone && (
                <div className="pointer-events-none absolute inset-0 rounded-xl overflow-hidden">
                  <div
                    className="absolute left-0 right-0 top-0 bg-amber-500/12 flex items-end p-1.5"
                    style={{ height: '20%' }}
                  >
                    <span
                      className="theme-keep-dark inline-block px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-400/50 text-[10px] font-semibold text-white"
                      style={{ color: '#ffffff' }}
                    >
                      안전영역 (Y 20%~70%)
                    </span>
                  </div>
                  <div
                    className="absolute left-0 right-0 border-y-2 border-dashed border-emerald-400/85"
                    style={{ top: '20%', height: '50%' }}
                  />
                  <div
                    className="absolute left-0 right-0 bottom-0 bg-amber-500/12"
                    style={{ top: '70%' }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* YouTube Feed Small Preview */}
        <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-4">
          <div className="w-40 shrink-0 rounded-lg overflow-hidden bg-zinc-950 border border-zinc-800">
            {previewThumbDataUrl && <img src={previewThumbDataUrl} alt="미리보기" className="w-full" />}
          </div>
          <div className="text-sm space-y-1">
            <div className="font-bold text-zinc-200">모바일 피드 가독성 미리보기</div>
            <div className="text-zinc-400 line-clamp-2">{project.upload.title || project.name}</div>
            <div className="text-xs text-zinc-500">
              작은 화면에서도 글자가 선명하게 읽히는지 바로 확인하세요.
            </div>
          </div>
        </div>
      </div>

      {/* Right Controls */}
      <div className="col-span-12 lg:col-span-5 space-y-4">
        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
          <button
            type="button"
            onClick={() => setModeTab('ai')}
            className={`py-2 px-3 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
              modeTab === 'ai'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
            }`}
          >
            <Wand2 className="w-4 h-4" />
            AI로 생성하기
          </button>
          <button
            type="button"
            onClick={() => setModeTab('manual')}
            className={`py-2 px-3 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
              modeTab === 'manual'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
            직접 만들기
          </button>
        </div>

        {/* Background / Reference Sources */}
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
          <div className="text-sm font-bold text-white">
            {modeTab === 'ai' ? '레퍼런스 이미지 선택 (선택)' : '배경 이미지 선택'}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => void handleCaptureFrame()}
              className="flex-1 py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-sky-400" />
              영상 프레임 캡처
            </button>
            <button
              onClick={() => void handleUploadBg()}
              className="flex-1 py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-emerald-400" />
              이미지 업로드
            </button>
          </div>

          {thumb.baseImagePath && (
            <div className="flex items-center gap-2.5 p-2 rounded-lg bg-zinc-950/90 border border-emerald-500/40">
              <img
                src={toMediaUrl(thumb.baseImagePath)}
                alt="현재 지정된 배경"
                className="w-12 h-12 rounded-md object-cover border border-zinc-700 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-emerald-300">
                  현재 적용된 {modeTab === 'ai' ? '레퍼런스' : '배경'} 이미지
                </div>
                <div className="text-[11px] text-zinc-400 truncate">
                  {thumb.baseImagePath.split(/[\\/]/).pop()}
                </div>
              </div>
            </div>
          )}

          {sceneImages.length > 0 && (
            <div>
              <div className="text-xs text-zinc-400 mb-1.5">생성된 씬 이미지에서 선택</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {sceneImages.map((sc) => (
                  <button
                    key={sc.id}
                    onClick={() =>
                      updateProject((p) => ({
                        ...p,
                        thumbnail: { ...p.thumbnail, baseImagePath: sc.imagePath },
                      }))
                    }
                    className={`w-16 h-16 rounded-lg overflow-hidden border shrink-0 cursor-pointer ${
                      thumb.baseImagePath === sc.imagePath
                        ? 'border-indigo-400 ring-2 ring-indigo-400/60'
                        : 'border-zinc-700 hover:border-indigo-400'
                    }`}
                  >
                    <img src={toMediaUrl(sc.imagePath)} alt={sc.title} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {modeTab === 'ai' && (
          <div className="pt-2 border-t border-zinc-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">AI 썸네일 생성 서비스</span>
              <select
                value={bgProvider}
                onChange={(e) => setBgProvider(e.target.value as ThumbnailGenerationProvider)}
                className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
              >
                <option value="browser-flow">Google Flow (무료/유료)</option>
                <option value="browser-gemini">Gemini 웹 (무료 Google 계정)</option>
                <option value="browser-chatgpt">ChatGPT 웹 (무료 OpenAI 계정)</option>
                <option value="browser-muse">Muse AI (Ego 브라우저)</option>
                <option value="cli-muse">Muse CLI (고속·브라우저 없음)</option>
                <option value="gemini-api">Google API (유료)</option>
              </select>
            </div>
            {bgProvider !== 'gemini-api' && bgProvider !== 'cli-muse' && (
              <EgoProfileSelector
                layout="row"
                label="Ego 브라우저 프로필"
                disabled={generatingBg}
              />
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">화면 비율</span>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { value: '9:16', label: '9:16 세로 (쇼츠)' },
                    { value: '16:9', label: '16:9 가로 (롱폼)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAiAspectRatio(opt.value)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                      aiAspectRatio === opt.value
                        ? 'bg-indigo-600 border-indigo-400 text-white'
                        : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">텍스트 오버레이</span>
              <button
                type="button"
                onClick={() => setAiShowTextLayers((v) => !v)}
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border cursor-pointer transition ${
                  aiShowTextLayers
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                }`}
                title="AI 썸네일 위 문구 오버레이 표시 켜기/끄기 (기본 꺼짐)"
              >
                {aiShowTextLayers ? '켜짐' : '꺼짐'}
              </button>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-zinc-400">썸네일 프롬프트 (한글)</label>
                <button
                  type="button"
                  disabled={translatingPrompt || generatingBg || !aiPromptKo.trim()}
                  onClick={() => void handleTranslateThumbnailPrompt()}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium cursor-pointer disabled:opacity-40 transition ${
                    isPromptKoDirty
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                  }`}
                >
                  {translatingPrompt ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      번역 중...
                    </>
                  ) : (
                    <>
                      <Languages className="w-3 h-3" />
                      {isPromptKoDirty ? '완료 · 영문 번역' : '영문 번역'}
                    </>
                  )}
                </button>
              </div>
              <textarea
                rows={7}
                value={aiPromptKo}
                onChange={(e) => {
                  const val = e.target.value;
                  setAiPromptKo(val);
                  setAiPrompt('');
                  setIsPromptKoDirty(true);
                  updateProject((p) => ({
                    ...p,
                    plan: {
                      ...p.plan,
                      thumbnailPlan: {
                        ...p.plan.thumbnailPlan,
                        visualPromptKo: val,
                        visualPrompt: '',
                      },
                    },
                  }));
                }}
                placeholder="한글로 썸네일 설명을 입력한 뒤 [완료 · 영문 번역] 버튼을 누르면 아래 영문 프롬프트에 반영됩니다..."
                className="w-full min-h-[144px] resize-y px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white leading-relaxed"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">썸네일 프롬프트 (영문)</label>
              <textarea
                rows={7}
                value={aiPrompt}
                onChange={(e) => {
                  const val = e.target.value;
                  setAiPrompt(val);
                  updateProject((p) => ({
                    ...p,
                    plan: {
                      ...p.plan,
                      thumbnailPlan: { ...p.plan.thumbnailPlan, visualPrompt: val },
                    },
                  }));
                }}
                placeholder="AI로 생성할 썸네일 영문 프롬프트 (문구·배경·분위기 포함)..."
                className="w-full min-h-[144px] resize-y px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white leading-relaxed"
              />
            </div>
            {thumb.baseImagePath && (
              <div className="text-[11px] text-emerald-300">
                ✓ 현재 선택된 이미지를 레퍼런스로 전달하여 텍스트 포함 전체 썸네일을 생성합니다.
              </div>
            )}
            {pausedMsg && (
              <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 space-y-2">
                <div>{pausedMsg}</div>
                <button
                  type="button"
                  onClick={() => void handleGenerateAiBg(true)}
                  className="px-3 py-1 rounded bg-amber-500 text-zinc-950 font-bold cursor-pointer"
                >
                  로그인 완료 · 계속하기
                </button>
              </div>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => void handleGenerateAiBg(false)}
                disabled={generatingBg}
                className={`flex-1 py-2 rounded-lg text-sm font-bold text-white flex items-center justify-center transition ${
                  generatingBg
                    ? 'aurora-btn-generating cursor-wait'
                    : 'bg-indigo-600 hover:bg-indigo-500 cursor-pointer'
                }`}
              >
                <span className="relative z-10 flex items-center justify-center gap-1.5">
                  <Wand2 className={`w-4 h-4 ${generatingBg ? 'animate-pulse' : ''}`} />
                  {generatingBg ? 'AI로 생성 중...' : 'AI로 생성하기'}
                </span>
              </button>
              {bgProvider !== 'gemini-api' && bgProvider !== 'cli-muse' && (
                <button
                  type="button"
                  disabled={generatingBg}
                  onClick={() => void handleGrabBrowserBg()}
                  className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs font-semibold text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  브라우저에서 가져오기
                </button>
              )}
            </div>
          </div>
          )}
        </div>

        {modeTab === 'manual' && (
        <>
        {/* Color Grading */}
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-sm font-bold text-white">배경 보정</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updateProject((p) => ({
                    ...p,
                    thumbnail: {
                      ...p.thumbnail,
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                    },
                  }))
                }
                className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 cursor-pointer"
                title="밝기 100% / 대비 100% / 채도 100% 원본으로 되돌리기"
              >
                원본(100%)
              </button>
              <button
                type="button"
                onClick={() => {
                  updateProject((p) => ({
                    ...p,
                    thumbnail: {
                      ...p.thumbnail,
                      brightness: savedBgDefault.brightness,
                      contrast: savedBgDefault.contrast,
                      saturation: savedBgDefault.saturation,
                    },
                  }));
                  setToast('저장된 배경 보정 기본값을 적용했습니다.');
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
                title={`저장된 기본값(${savedBgDefault.brightness}%/${savedBgDefault.contrast}%/${savedBgDefault.saturation}%) 적용`}
              >
                <RotateCcw className="w-3 h-3" />
                기본값 적용
              </button>
              <button
                type="button"
                onClick={handleSaveCurrentBgAsDefault}
                className="px-2 py-1 rounded bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-xs text-indigo-200 cursor-pointer"
                title="현재 밝기/대비/채도 값을 내 기본값으로 저장"
              >
                기본값으로 저장
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs text-zinc-300">
            <label>
              밝기 ({thumb.brightness}%)
              <input
                type="range"
                min={60}
                max={140}
                value={thumb.brightness}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    thumbnail: { ...p.thumbnail, brightness: Number(e.target.value) },
                  }))
                }
                className="w-full thumb-slim-range"
              />
            </label>
            <label>
              대비 ({thumb.contrast}%)
              <input
                type="range"
                min={70}
                max={150}
                value={thumb.contrast}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    thumbnail: { ...p.thumbnail, contrast: Number(e.target.value) },
                  }))
                }
                className="w-full thumb-slim-range"
              />
            </label>
            <label>
              채도 ({thumb.saturation}%)
              <input
                type="range"
                min={50}
                max={160}
                value={thumb.saturation}
                onChange={(e) =>
                  updateProject((p) => ({
                    ...p,
                    thumbnail: { ...p.thumbnail, saturation: Number(e.target.value) },
                  }))
                }
                className="w-full thumb-slim-range"
              />
            </label>
          </div>
        </div>

        {/* Text Layers */}
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">썸네일 문구 설정</span>
              <button
                type="button"
                onClick={() =>
                  updateProject((p) => ({
                    ...p,
                    thumbnail: {
                      ...p.thumbnail,
                      showTextLayers: p.thumbnail.showTextLayers === false,
                    },
                  }))
                }
                className={`px-2 py-0.5 rounded-full text-xs font-semibold border cursor-pointer transition ${
                  thumb.showTextLayers !== false
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                }`}
                title="썸네일 위 문구 오버레이 표시 켜기/끄기"
              >
                {thumb.showTextLayers !== false ? '켜짐' : '꺼짐'}
              </button>
            </div>
            {thumb.showTextLayers !== false && (
              <button
                onClick={() => {
                  const newId = uuidv4();
                  updateProject((p) => ({
                    ...p,
                    thumbnail: {
                      ...p.thumbnail,
                      layers: [
                        ...p.thumbnail.layers,
                        {
                          id: newId,
                          text: '새 문구',
                          xPercent: 50,
                          yPercent: 60,
                          fontSize: 82,
                          color: '#FFFFFF',
                          strokeColor: '#000000',
                          strokeWidth: 14,
                          strokeStyle: 'solid',
                          bgColor: 'transparent',
                          bgOpacity: 80,
                          bgRadius: 16,
                          fontFamily: DEFAULT_THUMBNAIL_FONT_FAMILY,
                          rotation: 0,
                          italicDeg: 0,
                          scaleProgression: 'none',
                          scaleStepPercent: 35,
                          align: 'center',
                          bold: true,
                        },
                      ],
                    },
                  }));
                  setSelectedLayerId(newId);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> 문구 추가
              </button>
            )}
          </div>

          {thumb.showTextLayers === false ? (
            <p className="text-xs text-zinc-400">
              썸네일 문구 오버레이가 꺼져 있습니다. AI가 생성한 썸네일을 그대로 저장하거나, 위{' '}
              <span className="font-semibold text-zinc-200">꺼짐</span> 버튼을 눌러 직접 문구를 얹을 수 있습니다.
            </p>
          ) : (
            <>
          <div className="flex flex-wrap gap-1.5">
            {thumb.layers.map((l, i) => (
              <button
                key={l.id}
                onClick={() => setSelectedLayerId(l.id)}
                className={`px-2.5 py-1 rounded-lg text-sm border cursor-pointer ${
                  selectedLayerId === l.id
                    ? 'bg-indigo-500/25 border-indigo-400 text-white'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                }`}
              >
                #{i + 1} {l.text.slice(0, 10)}
              </button>
            ))}
          </div>

          {selectedLayer && (
            <div className="space-y-3 pt-2 border-t border-zinc-800">
              {/* 1. Text Input */}
              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={selectedLayer.text}
                  onChange={(e) => updateSelectedLayer({ text: e.target.value })}
                  className="flex-1 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-700 text-sm text-white"
                />
                <button
                  onClick={() =>
                    updateProject((p) => ({
                      ...p,
                      thumbnail: {
                        ...p.thumbnail,
                        layers: p.thumbnail.layers.filter((l) => l.id !== selectedLayer.id),
                      },
                    }))
                  }
                  className="p-2 rounded bg-zinc-950 border border-zinc-800 text-zinc-500 hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* 2~5. Presets, Font, Typography, and Alignment */}
              <div className="space-y-2.5 text-xs text-zinc-300">
                <div className="flex items-start gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap font-semibold text-zinc-300 pt-1.5">
                    문구 사전 설정
                  </span>
                  <div className="flex-1 min-w-0 grid grid-cols-3 gap-1.5">
                    {THUMBNAIL_TEXT_STYLE_PRESETS.map((preset) => {
                      const layerBgIsTransparent =
                        !selectedLayer.bgColor || selectedLayer.bgColor === 'transparent';
                      const presetBgIsTransparent = preset.bgColor === 'transparent';
                      const bgMatches =
                        layerBgIsTransparent && presetBgIsTransparent
                          ? true
                          : !layerBgIsTransparent && !presetBgIsTransparent
                            ? parseRgbaColor(selectedLayer.bgColor, '#000000', 1).hex ===
                              parseRgbaColor(preset.bgColor, '#000000', 1).hex
                            : false;
                      const layerNoStroke =
                        !selectedLayer.strokeColor ||
                        selectedLayer.strokeColor === 'transparent' ||
                        selectedLayer.strokeWidth <= 0;
                      const presetNoStroke =
                        preset.strokeColor === 'transparent' || preset.strokeWidth <= 0;
                      const strokeMatches =
                        layerNoStroke && presetNoStroke
                          ? true
                          : !layerNoStroke && !presetNoStroke
                            ? selectedLayer.strokeColor.toUpperCase() ===
                                preset.strokeColor.toUpperCase() &&
                              selectedLayer.strokeWidth === preset.strokeWidth
                            : false;
                      const isMatch =
                        selectedLayer.color.toUpperCase() === preset.color.toUpperCase() &&
                        strokeMatches &&
                        bgMatches &&
                        (selectedLayer.shadowEnabled ?? true) === (preset.shadowEnabled ?? true) &&
                        (selectedLayer.scaleProgression ?? 'none') === preset.scaleProgression;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            if (preset.bgColor === 'transparent') {
                              updateSelectedLayer({
                                color: preset.color,
                                strokeColor: preset.strokeColor,
                                strokeWidth: preset.strokeWidth,
                                bgColor: 'transparent',
                                italicDeg: preset.italicDeg,
                                scaleProgression: preset.scaleProgression,
                                scaleStepPercent: preset.scaleStepPercent || 35,
                                bold: preset.bold,
                                shadowEnabled: preset.shadowEnabled ?? true,
                              });
                            } else {
                              const parsedBg = parseRgbaColor(preset.bgColor, '#000000', 1);
                              updateSelectedLayer({
                                color: preset.color,
                                strokeColor: preset.strokeColor,
                                strokeWidth: preset.strokeWidth,
                                bgColor: parsedBg.hex,
                                bgOpacity: Math.round(parsedBg.alpha * 100),
                                italicDeg: preset.italicDeg,
                                scaleProgression: preset.scaleProgression,
                                scaleStepPercent: preset.scaleStepPercent || 35,
                                bold: preset.bold,
                                shadowEnabled: preset.shadowEnabled ?? true,
                              });
                            }
                          }}
                          title={preset.description}
                          className={`px-2 py-1.5 rounded-lg border text-left transition cursor-pointer ${
                            isMatch
                              ? 'bg-indigo-600/25 border-indigo-400 text-white'
                              : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-3 h-3 rounded-sm shrink-0 border"
                              style={{
                                backgroundColor:
                                  preset.bgColor !== 'transparent' ? preset.bgColor : preset.color,
                                borderColor:
                                  preset.strokeColor !== 'transparent'
                                    ? preset.strokeColor
                                    : '#52525b',
                              }}
                            />
                            <span className="text-xs font-semibold truncate">{preset.name}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-3" data-fonts-v={fontsReadyVersion}>
                  <label className="w-24 shrink-0 whitespace-nowrap font-semibold text-zinc-300">
                    폰트 선택
                  </label>
                  <FontSelector
                    value={selectedLayer.fontFamily}
                    onChange={(fontFamily) => updateSelectedLayer({ fontFamily })}
                    className="flex-1 min-w-0"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap text-zinc-400">글자색</span>
                  <div className="flex-1 min-w-0 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(selectedLayer.color) ? selectedLayer.color : '#FFFFFF'}
                        onChange={(e) => updateSelectedLayer({ color: e.target.value })}
                        className="w-14 h-8 rounded bg-zinc-950 cursor-pointer shrink-0"
                      />
                      <span className="font-mono text-zinc-400 uppercase">
                        {/^#[0-9a-fA-F]{6}$/.test(selectedLayer.color) ? selectedLayer.color : '#FFFFFF'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="whitespace-nowrap text-zinc-400">글자 정렬</span>
                      <div className="inline-flex rounded-lg bg-zinc-950 p-0.5 border border-zinc-800">
                        {(
                          [
                            { id: 'left', label: '좌측 정렬', icon: AlignLeft },
                            { id: 'center', label: '가운데 정렬', icon: AlignCenter },
                            { id: 'right', label: '우측 정렬', icon: AlignRight },
                          ] as const
                        ).map((opt) => {
                          const Icon = opt.icon;
                          const active = (selectedLayer.align ?? 'center') === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              title={opt.label}
                              aria-label={opt.label}
                              onClick={() => updateSelectedLayer({ align: opt.id })}
                              className={`p-1.5 rounded-md cursor-pointer transition ${
                                active
                                  ? 'bg-indigo-600 text-white'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap text-zinc-400">글자 크기</span>
                  <input
                    type="range"
                    min={36}
                    max={180}
                    value={selectedLayer.fontSize}
                    onChange={(e) => updateSelectedLayer({ fontSize: Number(e.target.value) })}
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                    {selectedLayer.fontSize}px
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap text-zinc-400">글자 기울기</span>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={selectedLayer.italicDeg ?? 0}
                    onChange={(e) => updateSelectedLayer({ italicDeg: Number(e.target.value) })}
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                    {selectedLayer.italicDeg ?? 0}°
                  </span>
                </div>
              </div>

              {/* 6. Position & Rotation (single-line horizontal rows) */}
              <div className="space-y-2.5 text-xs text-zinc-400">
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">X 위치</span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    value={selectedLayer.xPercent}
                    onChange={(e) => updateSelectedLayer({ xPercent: Number(e.target.value) })}
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                    {selectedLayer.xPercent}%
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">Y 위치</span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    value={selectedLayer.yPercent}
                    onChange={(e) => updateSelectedLayer({ yPercent: Number(e.target.value) })}
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                    {selectedLayer.yPercent}%
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 whitespace-nowrap">문구 회전</span>
                  <input
                    type="range"
                    min={-20}
                    max={20}
                    step={1}
                    value={selectedLayer.rotation}
                    onChange={(e) => updateSelectedLayer({ rotation: Number(e.target.value) })}
                    className="flex-1 thumb-slim-range"
                  />
                  <span className="w-14 text-right font-mono text-zinc-400 shrink-0">
                    {selectedLayer.rotation}°
                  </span>
                </div>
              </div>

              {/* 7. Stroke Settings (matches Background Box card format) */}
              {(() => {
                const strokeEnabled = Boolean(
                  selectedLayer.strokeColor &&
                    selectedLayer.strokeColor !== 'transparent' &&
                    selectedLayer.strokeWidth > 0,
                );
                const strokeHex =
                  selectedLayer.strokeColor &&
                  /^#[0-9a-fA-F]{6}$/.test(selectedLayer.strokeColor)
                    ? selectedLayer.strokeColor
                    : '#000000';
                const effectiveStrokeStyle: ThumbnailStrokeStyle =
                  selectedLayer.strokeStyle ?? 'solid';

                return (
                  <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
                    <div className="flex items-center gap-3">
                      <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={strokeEnabled}
                          onChange={(e) =>
                            updateSelectedLayer({
                              strokeColor: e.target.checked ? strokeHex : 'transparent',
                              strokeWidth: e.target.checked
                                ? selectedLayer.strokeWidth > 0
                                  ? selectedLayer.strokeWidth
                                  : 14
                                : selectedLayer.strokeWidth,
                              strokeStyle: effectiveStrokeStyle,
                            })
                          }
                          className="accent-indigo-500 cursor-pointer"
                        />
                        <span>테두리</span>
                      </label>
                      <div className="flex-1 flex items-center gap-2.5">
                        <input
                          type="color"
                          disabled={!strokeEnabled}
                          value={strokeEnabled ? strokeHex : '#000000'}
                          onChange={(e) => updateSelectedLayer({ strokeColor: e.target.value })}
                          className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                        />
                        <span
                          className={`font-mono uppercase ${!strokeEnabled ? 'opacity-40' : ''}`}
                        >
                          {strokeEnabled ? strokeHex : '끄기'}
                        </span>
                      </div>
                    </div>

                    <div className={`flex items-center gap-3 ${!strokeEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">테두리 스타일</span>
                      <div className="flex-1 grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'solid', label: '기본' },
                            { id: 'double', label: '이중' },
                            { id: 'neon', label: '네온' },
                            { id: 'shadow3d', label: '입체' },
                          ] as const
                        ).map((opt) => {
                          const active = effectiveStrokeStyle === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!strokeEnabled}
                              onClick={() => updateSelectedLayer({ strokeStyle: opt.id })}
                              className={`py-1 rounded-md text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed ${
                                active
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className={`flex items-center gap-3 ${!strokeEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">테두리 두께</span>
                      <input
                        type="range"
                        min={1}
                        max={36}
                        step={1}
                        disabled={!strokeEnabled}
                        value={selectedLayer.strokeWidth}
                        onChange={(e) =>
                          updateSelectedLayer({ strokeWidth: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {selectedLayer.strokeWidth}px
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* 7.5. Shadow Settings */}
              {(() => {
                const shadowEnabled = selectedLayer.shadowEnabled ?? true;
                const shadowHex =
                  selectedLayer.shadowColor &&
                  /^#[0-9a-fA-F]{6}$/.test(selectedLayer.shadowColor)
                    ? selectedLayer.shadowColor
                    : '#000000';
                const shadowOpacity = selectedLayer.shadowOpacity ?? 85;
                const shadowBlur = selectedLayer.shadowBlur ?? 16;
                const shadowOffsetX = selectedLayer.shadowOffsetX ?? 0;
                const shadowOffsetY = selectedLayer.shadowOffsetY ?? 6;

                return (
                  <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
                    <div className="flex items-center gap-3">
                      <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={shadowEnabled}
                          onChange={(e) =>
                            updateSelectedLayer({
                              shadowEnabled: e.target.checked,
                              shadowColor: shadowHex,
                              shadowOpacity,
                              shadowBlur,
                              shadowOffsetX,
                              shadowOffsetY,
                            })
                          }
                          className="accent-indigo-500 cursor-pointer"
                        />
                        <span>그림자</span>
                      </label>
                      <div className="flex-1 flex items-center gap-2.5">
                        <input
                          type="color"
                          disabled={!shadowEnabled}
                          value={shadowEnabled ? shadowHex : '#000000'}
                          onChange={(e) => updateSelectedLayer({ shadowColor: e.target.value })}
                          className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                        />
                        <span
                          className={`font-mono uppercase ${!shadowEnabled ? 'opacity-40' : ''}`}
                        >
                          {shadowEnabled ? shadowHex : '끄기'}
                        </span>
                      </div>
                    </div>

                    <div className={`flex items-center gap-3 ${!shadowEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">그림자 투명도</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!shadowEnabled}
                        value={shadowOpacity}
                        onChange={(e) =>
                          updateSelectedLayer({ shadowOpacity: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {shadowOpacity}%
                      </span>
                    </div>

                    <div className={`flex items-center gap-3 ${!shadowEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">그림자 흐림</span>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        step={1}
                        disabled={!shadowEnabled}
                        value={shadowBlur}
                        onChange={(e) =>
                          updateSelectedLayer({ shadowBlur: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {shadowBlur}px
                      </span>
                    </div>

                    <div className={`flex items-center gap-3 ${!shadowEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">가로 위치 (X)</span>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        step={1}
                        disabled={!shadowEnabled}
                        value={shadowOffsetX}
                        onChange={(e) =>
                          updateSelectedLayer({ shadowOffsetX: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {shadowOffsetX}px
                      </span>
                    </div>

                    <div className={`flex items-center gap-3 ${!shadowEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">세로 위치 (Y)</span>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        step={1}
                        disabled={!shadowEnabled}
                        value={shadowOffsetY}
                        onChange={(e) =>
                          updateSelectedLayer({ shadowOffsetY: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {shadowOffsetY}px
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* 8. Background Box Settings (single-line horizontal rows) */}
              {(() => {
                const bgEnabled = Boolean(
                  selectedLayer.bgColor && selectedLayer.bgColor !== 'transparent',
                );
                const parsedBg = parseRgbaColor(selectedLayer.bgColor, '#000000', 0.8);
                const effectiveBgOpacity =
                  selectedLayer.bgOpacity !== undefined
                    ? selectedLayer.bgOpacity
                    : bgEnabled
                      ? Math.round(parsedBg.alpha * 100)
                      : 80;
                const effectiveBgRadius = selectedLayer.bgRadius ?? 0;

                return (
                  <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs text-zinc-400">
                    <div className="flex items-center gap-3">
                      <label className="w-24 shrink-0 whitespace-nowrap flex items-center gap-2 text-zinc-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={bgEnabled}
                          onChange={(e) =>
                            updateSelectedLayer({
                              bgColor: e.target.checked ? '#000000' : 'transparent',
                              bgOpacity: selectedLayer.bgOpacity ?? 80,
                              bgRadius: selectedLayer.bgRadius ?? 16,
                            })
                          }
                          className="accent-indigo-500 cursor-pointer"
                        />
                        <span>배경 박스</span>
                      </label>
                      <div className="flex-1 flex items-center gap-2.5">
                        <input
                          type="color"
                          disabled={!bgEnabled}
                          value={bgEnabled ? parsedBg.hex : '#000000'}
                          onChange={(e) => updateSelectedLayer({ bgColor: e.target.value })}
                          className="w-14 h-7 rounded bg-zinc-900 disabled:opacity-40 cursor-pointer shrink-0"
                        />
                        <span className={`font-mono uppercase ${!bgEnabled ? 'opacity-40' : ''}`}>
                          {bgEnabled ? parsedBg.hex : '끄기'}
                        </span>
                      </div>
                    </div>

                    <div className={`flex items-center gap-3 ${!bgEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">배경 투명도</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!bgEnabled}
                        value={effectiveBgOpacity}
                        onChange={(e) =>
                          updateSelectedLayer({ bgOpacity: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {effectiveBgOpacity}%
                      </span>
                    </div>

                    <div className={`flex items-center gap-3 ${!bgEnabled ? 'opacity-40' : ''}`}>
                      <span className="w-24 shrink-0 whitespace-nowrap">모서리 라운드</span>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        step={2}
                        disabled={!bgEnabled}
                        value={effectiveBgRadius}
                        onChange={(e) =>
                          updateSelectedLayer({ bgRadius: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <span className="w-14 text-right font-mono shrink-0">
                        {effectiveBgRadius}px
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* 9. Progressive Character Size Effect (점점 크게 / 점점 작게) */}
              <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-300">글자 크기 점진 변화 효과</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { id: 'none', label: '없음' },
                        { id: 'grow', label: '점점 커지게' },
                        { id: 'shrink', label: '점점 작아지게' },
                      ] as Array<{ id: ThumbnailScaleProgression; label: string }>
                    ).map((opt) => {
                      const active = (selectedLayer.scaleProgression ?? 'none') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateSelectedLayer({
                              scaleProgression: opt.id,
                              scaleStepPercent: selectedLayer.scaleStepPercent || 35,
                            })
                          }
                          className={`px-2 py-1 rounded text-xs cursor-pointer border ${
                            active
                              ? 'bg-indigo-600/30 border-indigo-400 text-white'
                              : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {(selectedLayer.scaleProgression ?? 'none') !== 'none' && (
                  <div>
                    <div className="flex justify-between text-xs text-zinc-400 mb-1">
                      <span>크기 변화 폭</span>
                      <span>{selectedLayer.scaleStepPercent ?? 35}%</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={5}
                        max={100}
                        step={5}
                        value={selectedLayer.scaleStepPercent ?? 35}
                        onChange={(e) =>
                          updateSelectedLayer({ scaleStepPercent: Number(e.target.value) })
                        }
                        className="flex-1 thumb-slim-range"
                      />
                      <input
                        type="number"
                        min={5}
                        max={120}
                        value={selectedLayer.scaleStepPercent ?? 35}
                        onChange={(e) =>
                          updateSelectedLayer({
                            scaleStepPercent: Math.max(5, Math.min(120, Number(e.target.value) || 35)),
                          })
                        }
                        className="w-16 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-xs text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
            </>
          )}
        </div>
        </>
        )}

        <button
          onClick={async () => {
            const saved = await handleSaveThumbnail();
            if (saved) setStep('upload');
          }}
          className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-base font-bold text-white flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-indigo-500/20"
        >
          썸네일 저장 & 5단계 유튜브 업로드로 이동
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
