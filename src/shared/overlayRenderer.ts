import {
  FORMAT_SPECS,
  KOREAN_FONT_FAMILY,
  SUBTITLE_PRESETS,
  resolveThumbnailFontPreset,
} from './presets';
import {
  computeAiDisclosureAnimTransform,
  computeFadeAlpha,
  findActiveAiDisclosureSpan,
  formatRgbaColor,
  parseRgbaColor,
  resolveAiDisclosure,
  resolveTextOverlayStyle,
} from './timelineUtils';
import type {
  AiDisclosureConfig,
  SubtitleSegment,
  SubtitleStyleOverride,
  TextOverlay,
  TimelineState,
  VideoFormat,
} from './types';

export interface OverlayRenderOptions {
  showSafeZone?: boolean;
  selectedTextId?: string | null;
  selectedAiDisclosure?: boolean;
  format?: VideoFormat;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawSubtitleSegment(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  seg: SubtitleSegment,
  timeSec: number,
  format: VideoFormat,
  defaultSubtitleFontFamily?: string,
  defaultSubtitleStyle?: SubtitleStyleOverride,
) {
  const preset = SUBTITLE_PRESETS[seg.presetId] ?? SUBTITLE_PRESETS['shorts-karaoke'];
  const ov: SubtitleStyleOverride = { ...defaultSubtitleStyle, ...seg.styleOverride };
  const baseFontSize =
    ov.fontSize ?? (format === 'shorts' ? preset.fontSizeShorts : preset.fontSizeLongform);
  const scaleFactor = width / 1080;
  const fontSize = Math.round(baseFontSize * scaleFactor);
  const fontPreset = resolveThumbnailFontPreset(
    ov.fontFamily || defaultSubtitleFontFamily || preset.fontFamily,
  );
  const fontFamily = fontPreset.fontFamily;
  const fontWeight = fontPreset.fontWeight
    ? String(fontPreset.fontWeight)
    : preset.bold
      ? '800'
      : '600';
  const textColor = ov.textColor || preset.textColor;
  const highlightColor = ov.highlightColor || preset.highlightColor;
  const strokeColor = ov.strokeColor ?? preset.strokeColor;
  const strokeWidth = (ov.strokeWidth ?? preset.strokeWidth) * scaleFactor;
  const strokeStyle = ov.strokeStyle ?? 'solid';
  const bgColorRaw = ov.bgColor ?? preset.bgColor;
  const parsedBg = parseRgbaColor(bgColorRaw, '#000000', 0.8);
  const effectiveBgColor =
    bgColorRaw && bgColorRaw !== 'transparent'
      ? ov.bgOpacity !== undefined
        ? formatRgbaColor(parsedBg.hex, Math.max(0, Math.min(1, ov.bgOpacity / 100)))
        : bgColorRaw
      : 'transparent';
  const yPercent =
    ov.yPercent ?? (format === 'shorts' ? preset.yPercentShorts : preset.yPercentLongform);

  const fadeAlpha = computeFadeAlpha(
    timeSec - seg.startSec,
    Math.max(0.05, seg.endSec - seg.startSec),
    seg.fadeInSec,
    seg.fadeOutSec,
  );
  ctx.save();
  ctx.globalAlpha = fadeAlpha;
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const maxLineWidth = width * (format === 'shorts' ? 0.84 : 0.78);
  const lineHeight = fontSize * 1.32;

  // Build token lines with word timestamps if available
  const words =
    seg.words && seg.words.length > 0
      ? seg.words
      : seg.text
          .split(/\s+/)
          .filter(Boolean)
          .map((w, idx, arr) => {
            const span = (seg.endSec - seg.startSec) / Math.max(1, arr.length);
            return {
              word: w,
              startSec: seg.startSec + idx * span,
              endSec: seg.startSec + (idx + 1) * span,
            };
          });

  const tokenLines: Array<typeof words> = [];
  let currentLine: typeof words = [];
  let currentWidth = 0;
  const spaceW = ctx.measureText(' ').width;

  for (const token of words) {
    const wWidth = ctx.measureText(token.word).width;
    const needed = currentLine.length === 0 ? wWidth : currentWidth + spaceW + wWidth;
    if (needed > maxLineWidth && currentLine.length > 0) {
      tokenLines.push(currentLine);
      currentLine = [token];
      currentWidth = wWidth;
    } else {
      currentLine.push(token);
      currentWidth = needed;
    }
  }
  if (currentLine.length > 0) tokenLines.push(currentLine);
  if (tokenLines.length === 0) {
    ctx.restore();
    return;
  }

  const lineWidths = tokenLines.map((line) => {
    const wordsWidth = line.reduce((acc, w) => acc + ctx.measureText(w.word).width, 0);
    return wordsWidth + Math.max(0, line.length - 1) * spaceW;
  });
  const bgPaddingX = preset.bgPaddingX > 0 ? preset.bgPaddingX : 28;
  const bgPaddingY = preset.bgPaddingY > 0 ? preset.bgPaddingY : 14;
  const boxWidth = Math.max(...lineWidths) + bgPaddingX * 2 * scaleFactor;
  const totalHeight = tokenLines.length * lineHeight;
  const boxHeight = totalHeight + bgPaddingY * 2 * scaleFactor;
  const centerY = (yPercent / 100) * height;
  const startY = centerY - totalHeight / 2 + lineHeight / 2;

  if (effectiveBgColor && effectiveBgColor !== 'transparent') {
    ctx.save();
    ctx.fillStyle = effectiveBgColor;
    if (preset.shadowColor && preset.shadowColor !== 'transparent') {
      ctx.shadowColor = preset.shadowColor;
      ctx.shadowBlur = preset.shadowBlur * scaleFactor;
    }
    const bgRadius = (ov.bgRadius ?? (preset.bgRadius > 0 ? preset.bgRadius : 16)) * scaleFactor;
    drawRoundedRect(
      ctx,
      width / 2 - boxWidth / 2,
      centerY - boxHeight / 2,
      boxWidth,
      boxHeight,
      bgRadius,
    );
    ctx.fill();
    ctx.restore();
  }

  tokenLines.forEach((line, lineIdx) => {
    const lineW = lineWidths[lineIdx];
    let cursorX = width / 2 - lineW / 2;
    const y = startY + lineIdx * lineHeight;

    for (const token of line) {
      const tokenWidth = ctx.measureText(token.word).width;
      const isActive =
        preset.karaoke && timeSec >= token.startSec && timeSec <= token.endSec + 0.05;

      ctx.save();
      const centerX = cursorX + tokenWidth / 2;
      ctx.translate(centerX, y);
      if (isActive) {
        ctx.scale(1.1, 1.1);
      }

      if (
        preset.shadowColor &&
        preset.shadowColor !== 'transparent' &&
        effectiveBgColor === 'transparent'
      ) {
        ctx.shadowColor = preset.shadowColor;
        ctx.shadowBlur = preset.shadowBlur * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
      }

      if (strokeWidth > 0 && strokeColor !== 'transparent') {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        if (strokeStyle === 'double') {
          const outerContrast = strokeColor.toUpperCase() === '#FFFFFF' ? '#000000' : '#FFFFFF';
          ctx.strokeStyle = outerContrast;
          ctx.lineWidth = strokeWidth * 1.65;
          ctx.strokeText(token.word, -tokenWidth / 2, 0);

          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeWidth;
          ctx.strokeText(token.word, -tokenWidth / 2, 0);
        } else if (strokeStyle === 'neon') {
          ctx.shadowColor = strokeColor;
          ctx.shadowBlur = Math.max(14, strokeWidth * 2.2);
          ctx.shadowOffsetY = 0;
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeWidth * 1.15;
          ctx.strokeText(token.word, -tokenWidth / 2, 0);

          ctx.shadowBlur = Math.max(6, strokeWidth);
          ctx.lineWidth = Math.max(2, strokeWidth * 0.55);
          ctx.strokeText(token.word, -tokenWidth / 2, 0);
        } else if (strokeStyle === 'shadow3d') {
          const depthSteps = Math.max(3, Math.round(strokeWidth * 0.65));
          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          ctx.strokeStyle = strokeColor;
          ctx.fillStyle = strokeColor;
          ctx.lineWidth = Math.max(2, strokeWidth * 0.7);
          for (let step = depthSteps; step >= 1; step--) {
            const dx = step * 0.8;
            const dy = step * 0.9;
            ctx.strokeText(token.word, -tokenWidth / 2 + dx, dy);
            ctx.fillText(token.word, -tokenWidth / 2 + dx, dy);
          }
          ctx.lineWidth = strokeWidth;
          ctx.strokeText(token.word, -tokenWidth / 2, 0);
        } else {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeWidth;
          ctx.strokeText(token.word, -tokenWidth / 2, 0);
        }
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }

      ctx.fillStyle = isActive ? highlightColor : textColor;
      ctx.fillText(token.word, -tokenWidth / 2, 0);
      ctx.restore();

      cursorX += tokenWidth + spaceW;
    }
  });

  ctx.restore();
}

function drawTextOverlayItem(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: TextOverlay,
  timeSec: number,
  isSelected: boolean,
) {
  const scaleFactor = width / 1080;
  const fontSize = Math.round(item.fontSize * scaleFactor);
  const localT = timeSec - item.startSec;
  const animDur = 0.25;

  let alpha = 1;
  let scale = 1;
  let offsetY = 0;

  if (item.animation === 'fade' && localT < animDur) {
    alpha = Math.max(0, Math.min(1, localT / animDur));
  } else if (item.animation === 'pop' && localT < animDur) {
    const p = Math.max(0, Math.min(1, localT / animDur));
    scale = 0.72 + 0.28 * Math.sin(p * (Math.PI / 2));
    alpha = p;
  } else if (item.animation === 'slide-up' && localT < animDur) {
    const p = Math.max(0, Math.min(1, localT / animDur));
    offsetY = (1 - p) * 32 * scaleFactor;
    alpha = p;
  }

  const fadeAlpha = computeFadeAlpha(
    localT,
    Math.max(0.05, item.endSec - item.startSec),
    item.fadeInSec,
    item.fadeOutSec,
  );
  alpha *= fadeAlpha;

  ctx.save();
  ctx.globalAlpha = alpha;
  const textFontPreset = resolveThumbnailFontPreset(item.fontFamily);
  const fontFamily = textFontPreset.fontFamily;
  const fontWeight = textFontPreset.fontWeight
    ? String(textFontPreset.fontWeight)
    : item.bold
      ? '800'
      : '500';
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';

  const maxWidth = (item.maxWidthPercent / 100) * width;
  const lines = wrapTextLines(ctx, item.text, maxWidth);
  const lineHeight = fontSize * 1.28;
  const measuredWidths = lines.map((l) => ctx.measureText(l).width);
  const contentW = Math.max(40, ...measuredWidths);
  const contentH = Math.max(lineHeight, lines.length * lineHeight);
  const style = resolveTextOverlayStyle(item);
  const padX = style.bgPaddingX * scaleFactor;
  const padY = style.bgPaddingY * scaleFactor;
  const boxX = -contentW / 2 - padX;
  const boxY = -contentH / 2 - padY;
  const boxW = contentW + padX * 2;
  const boxH = contentH + padY * 2;
  const radius = style.bgRadius * scaleFactor;

  const cx = (item.xPercent / 100) * width;
  const cy = (item.yPercent / 100) * height + offsetY;

  ctx.translate(cx, cy);
  if (item.rotation) {
    ctx.rotate((item.rotation * Math.PI) / 180);
  }
  if (scale !== 1) {
    ctx.scale(scale, scale);
  }

  if (style.bgEnabled) {
    ctx.fillStyle = style.bgColor;
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
    ctx.fill();
  }

  if (style.borderEnabled && style.borderWidth > 0) {
    const bw = style.borderWidth * scaleFactor;
    ctx.save();
    ctx.strokeStyle = style.borderColor;
    if (style.borderStyle === 'dashed') {
      ctx.lineWidth = bw;
      ctx.lineCap = 'butt';
      ctx.setLineDash([Math.max(8 * scaleFactor, bw * 3), Math.max(6 * scaleFactor, bw * 2)]);
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.stroke();
    } else if (style.borderStyle === 'dotted') {
      ctx.lineWidth = bw;
      ctx.lineCap = 'round';
      ctx.setLineDash([0.1, Math.max(5 * scaleFactor, bw * 2.2)]);
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.stroke();
    } else if (style.borderStyle === 'double') {
      const lineW = Math.max(1 * scaleFactor, bw * 0.55);
      const inset = Math.max(3 * scaleFactor, bw * 1.15);
      ctx.lineWidth = lineW;
      ctx.setLineDash([]);
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.stroke();
      if (boxW > inset * 2 + 4 && boxH > inset * 2 + 4) {
        drawRoundedRect(
          ctx,
          boxX + inset,
          boxY + inset,
          boxW - inset * 2,
          boxH - inset * 2,
          Math.max(0, radius - inset),
        );
        ctx.stroke();
      }
    } else {
      ctx.lineWidth = bw;
      ctx.setLineDash([]);
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.textAlign = item.align;
  const startY = -contentH / 2 + lineHeight / 2;

  lines.forEach((line, idx) => {
    const y = startY + idx * lineHeight;
    const x =
      item.align === 'left' ? -contentW / 2 : item.align === 'right' ? contentW / 2 : 0;

    if (style.strokeEnabled && style.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeStyle = style.strokeColor;
      ctx.lineWidth = style.strokeWidth * scaleFactor;
      ctx.strokeText(line, x, y);
    }
    ctx.fillStyle = item.color;
    ctx.fillText(line, x, y);
  });

  if (isSelected) {
    ctx.strokeStyle = '#6366F1';
    ctx.lineWidth = 3 * scaleFactor;
    ctx.setLineDash([8 * scaleFactor, 6 * scaleFactor]);
    ctx.strokeRect(boxX - 4, boxY - 4, boxW + 8, boxH + 8);
  }

  ctx.restore();
}

function drawSafeZoneOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  format: VideoFormat,
) {
  const spec = FORMAT_SPECS[format];
  const left = (spec.safeZone.leftPercent / 100) * width;
  const right = width - (spec.safeZone.rightPercent / 100) * width;
  const top = (spec.safeZone.topPercent / 100) * height;
  const bottom = height - (spec.safeZone.bottomPercent / 100) * height;

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
  ctx.lineWidth = 3;
  ctx.setLineDash([14, 10]);
  ctx.strokeRect(left, top, right - left, bottom - top);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  // Right/bottom UI zones for Shorts only (keep guide clean without text label)
  if (format === 'shorts') {
    ctx.fillRect(right, height * 0.45, width - right, height * 0.35);
    ctx.fillRect(0, bottom, width, height - bottom);
  }
  ctx.restore();
}

function drawAiDisclosureBadge(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cfg: AiDisclosureConfig,
  timeSec: number,
  isSelected: boolean,
) {
  const trimmed = cfg.text.trim();
  if (!trimmed) return;

  const anim = computeAiDisclosureAnimTransform(cfg, timeSec, width, height);
  if (!anim.visible) return;

  const scaleFactor = Math.min(width, height) / 1080;
  const fontSize = Math.max(12, Math.round(cfg.fontSize * scaleFactor));
  const lineHeight = fontSize * 1.28;

  ctx.save();
  const aiFontPreset = resolveThumbnailFontPreset(cfg.fontFamily);
  const aiFontWeight = aiFontPreset.fontWeight
    ? String(aiFontPreset.fontWeight)
    : cfg.bold !== false
      ? '700'
      : '500';
  ctx.font = `${aiFontWeight} ${fontSize}px ${aiFontPreset.fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const maxLineWidth = width * 0.88;
  const lines = wrapTextLines(ctx, trimmed, maxLineWidth);
  const contentW = Math.max(...lines.map((l) => ctx.measureText(l).width), fontSize * 2);
  const contentH = lines.length * lineHeight;
  const padX = Math.round(fontSize * 0.5);
  const padY = Math.round(fontSize * 0.28);
  const boxW = contentW + padX * 2;
  const boxH = contentH + padY * 2;

  const rawX = (cfg.xPercent / 100) * width;
  const rawY = (cfg.yPercent / 100) * height;
  const minMargin = 4 * scaleFactor;
  const baseCx = Math.max(boxW / 2 + minMargin, Math.min(width - boxW / 2 - minMargin, rawX));
  const baseCy = Math.max(boxH / 2 + minMargin, Math.min(height - boxH / 2 - minMargin, rawY));

  const animatedCx = baseCx + anim.offsetX;
  const animatedCy = baseCy + anim.offsetY;
  const isFaintOrOffscreen =
    anim.opacity < 0.25 ||
    animatedCx + boxW / 2 < 0 ||
    animatedCx - boxW / 2 > width ||
    animatedCy + boxH / 2 < 0 ||
    animatedCy - boxH / 2 > height;

  if (isSelected && isFaintOrOffscreen) {
    ctx.save();
    ctx.translate(baseCx, baseCy);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.75)';
    ctx.lineWidth = Math.max(2, 2.5 * scaleFactor);
    ctx.setLineDash([8 * scaleFactor, 6 * scaleFactor]);
    ctx.strokeRect(-boxW / 2 - 4, -boxH / 2 - 4, boxW + 8, boxH + 8);
    ctx.restore();
  }

  ctx.globalAlpha = Math.max(0, Math.min(1, anim.opacity));
  ctx.translate(animatedCx, animatedCy);
  if (anim.scale !== 1) {
    ctx.scale(anim.scale, anim.scale);
  }

  if (cfg.bgColor && cfg.bgColor !== 'transparent') {
    ctx.fillStyle = cfg.bgColor;
    drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, Math.round(10 * scaleFactor));
    ctx.fill();
  }

  ctx.fillStyle = cfg.color || '#FFFFFF';
  const startY = -contentH / 2 + lineHeight / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, 0, startY + idx * lineHeight);
  });

  if (isSelected && !isFaintOrOffscreen) {
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = Math.max(2, 3 * scaleFactor);
    ctx.setLineDash([8 * scaleFactor, 6 * scaleFactor]);
    ctx.strokeRect(-boxW / 2 - 4, -boxH / 2 - 4, boxW + 8, boxH + 8);
  }

  ctx.restore();
}

export function renderOverlayFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeline: TimelineState,
  timeSec: number,
  options: OverlayRenderOptions = {},
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if ('textRendering' in ctx) {
    (ctx as CanvasRenderingContext2D & { textRendering?: string }).textRendering =
      'geometricPrecision';
  }
  const format = options.format ?? (height > width ? 'shorts' : 'longform');

  if (options.showSafeZone) {
    drawSafeZoneOverlay(ctx, width, height, format);
  }

  for (const item of timeline.textOverlays) {
    if (timeSec >= item.startSec && timeSec <= item.endSec) {
      drawTextOverlayItem(ctx, width, height, item, timeSec, item.id === options.selectedTextId);
    }
  }

  const activeSubs = timeline.subtitles.filter(
    (s) => timeSec >= s.startSec && timeSec <= s.endSec,
  );
  for (const seg of activeSubs) {
    drawSubtitleSegment(
      ctx,
      width,
      height,
      seg,
      timeSec,
      format,
      timeline.defaultSubtitleFontFamily,
      timeline.defaultSubtitleStyle,
    );
  }

  const ai = resolveAiDisclosure(timeline);
  const activeAiSpan = findActiveAiDisclosureSpan(ai, timeSec);
  if (activeAiSpan) {
    drawAiDisclosureBadge(
      ctx,
      width,
      height,
      { ...ai, startSec: activeAiSpan.startSec, durationSec: activeAiSpan.durationSec },
      timeSec,
      Boolean(options.selectedAiDisclosure),
    );
  }
}
