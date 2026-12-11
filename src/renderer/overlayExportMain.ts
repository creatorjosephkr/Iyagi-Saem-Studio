import { renderOverlayFrame } from '../shared/overlayRenderer';
import type { TimelineState, VideoFormat } from '../shared/types';
import { ensureFontsLoadedForText, ensureFreeFontsLoaded } from './components/FontSelector';

let activeTimeline: TimelineState | null = null;
let canvasWidth = 1080;
let canvasHeight = 1920;
let activeFormat: VideoFormat = 'shorts';

const canvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

function uint8ToBase64(bytes: Uint8ClampedArray): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

window.__flowcutInitOverlay = async (
  timeline: TimelineState,
  width: number,
  height: number,
  format: VideoFormat,
) => {
  activeTimeline = timeline;
  canvasWidth = width;
  canvasHeight = height;
  activeFormat = format;
  canvas.width = width;
  canvas.height = height;
  await ensureFreeFontsLoaded();
  const usedFonts: Array<string | undefined> = [
    timeline.defaultSubtitleFontFamily,
    ...timeline.subtitles.map((s) => s.styleOverride?.fontFamily),
    ...timeline.textOverlays.map((t) => t.fontFamily),
    timeline.aiDisclosure?.fontFamily,
  ];
  const allText = [
    ...timeline.subtitles.map((s) => s.text),
    ...timeline.textOverlays.map((t) => t.text),
    timeline.aiDisclosure?.text || '',
  ]
    .join(' ')
    .trim();
  if (allText) {
    await ensureFontsLoadedForText(usedFonts, allText);
  }
  return true;
};

window.__flowcutRenderOverlay = (timeSec: number) => {
  if (!activeTimeline) return '';
  renderOverlayFrame(ctx, canvasWidth, canvasHeight, activeTimeline, timeSec, {
    showSafeZone: false,
    selectedTextId: null,
    format: activeFormat,
  });
  const imgData = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
  return uint8ToBase64(imgData.data);
};

window.__flowcutRenderOverlayPng = (timeSec: number) => {
  if (!activeTimeline) return '';
  renderOverlayFrame(ctx, canvasWidth, canvasHeight, activeTimeline, timeSec, {
    showSafeZone: false,
    selectedTextId: null,
    format: activeFormat,
  });
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
};

window.__flowcutRenderEmptyPng = () => {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
};
