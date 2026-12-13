import React, { useEffect, useRef, useState } from 'react';

interface AudioWaveformProps {
  filePath: string;
  sourceDurationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  color: string;
  muted?: boolean;
  loop?: boolean;
  displayDurationSec?: number;
  volume?: number;
}

interface WaveformEntry {
  peaks: number[];
  hasAudio: boolean;
  durationSec?: number;
}

const inFlightRequests = new Map<string, Promise<WaveformEntry>>();

async function loadWaveform(filePath: string): Promise<WaveformEntry> {
  const existing = inFlightRequests.get(filePath);
  if (existing) return existing;

  // Main process caches by (filePath + file mtimeMs), so regenerated files at the same path
  // automatically return fresh peaks without stale renderer-side caching.
  const promise = (async () => {
    try {
      return await window.flowcut.getAudioWaveform({ filePath, buckets: 480 });
    } catch {
      return { peaks: [], hasAudio: false, durationSec: 0 };
    } finally {
      inFlightRequests.delete(filePath);
    }
  })();

  inFlightRequests.set(filePath, promise);
  return promise;
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({
  filePath,
  sourceDurationSec,
  trimStartSec,
  trimEndSec,
  color,
  muted = false,
  loop = false,
  displayDurationSec,
  volume = 1,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [entry, setEntry] = useState<WaveformEntry | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    if (!filePath) {
      setEntry(null);
      return;
    }
    let cancelled = false;
    void loadWaveform(filePath).then((res) => {
      if (!cancelled) setEntry(res);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath, sourceDurationSec]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(0, Math.floor(el.clientWidth));
      const h = Math.max(0, Math.floor(el.clientHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w <= 0 || size.h <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const midY = size.h / 2;

    // Subtle center baseline
    ctx.strokeStyle = color;
    ctx.globalAlpha = muted ? 0.2 : 0.28;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(size.w, midY);
    ctx.stroke();

    if (muted || !entry || !entry.hasAudio || entry.peaks.length === 0) {
      return;
    }

    const peaks = entry.peaks;
    const actualSrcDur =
      entry.durationSec && entry.durationSec > 0
        ? entry.durationSec
        : Math.max(0.1, sourceDurationSec || trimEndSec || 1);

    const safeTrimStart = Math.max(0, trimStartSec);
    const clipDur = Math.max(0.1, trimEndSec - safeTrimStart);
    const visDur = Math.max(0.1, displayDurationSec ?? clipDur);

    const maxBarHalfH = Math.max(2, size.h * 0.44);
    const volScale = Math.max(0.15, Math.min(1.4, volume));
    const barStep = 2;

    ctx.fillStyle = color;
    ctx.globalAlpha = 0.78;

    for (let x = 0; x < size.w; x += barStep) {
      const t0 = (x / Math.max(1, size.w)) * visDur;
      const t1 = ((x + barStep) / Math.max(1, size.w)) * visDur;

      const srcT0 = safeTrimStart + (loop ? t0 % clipDur : t0);
      const srcT1 = safeTrimStart + (loop ? t1 % clipDur : t1);

      if (!loop && srcT0 >= actualSrcDur) continue;

      const idx0 = Math.max(0, Math.min(peaks.length - 1, Math.floor((srcT0 / actualSrcDur) * peaks.length)));
      const idx1Raw =
        srcT1 >= srcT0
          ? Math.ceil((Math.min(actualSrcDur, srcT1) / actualSrcDur) * peaks.length)
          : idx0 + 1;
      const idx1 = Math.max(idx0 + 1, Math.min(peaks.length, idx1Raw));

      let peakVal = 0;
      for (let i = idx0; i < idx1; i++) {
        if (peaks[i] > peakVal) peakVal = peaks[i];
      }
      if (peakVal <= 0.002) continue;

      const amp = Math.min(1, peakVal * volScale);
      const halfH = Math.max(1, amp * maxBarHalfH);
      ctx.fillRect(x, midY - halfH, 1.5, halfH * 2);
    }
  }, [entry, size, sourceDurationSec, trimStartSec, trimEndSec, color, muted, loop, displayDurationSec, volume]);

  return (
    <div ref={containerRef} className="absolute inset-0 pointer-events-none overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
};
