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
}

const waveformCache = new Map<string, WaveformEntry>();
const inFlightRequests = new Map<string, Promise<WaveformEntry>>();

async function loadWaveform(filePath: string): Promise<WaveformEntry> {
  const cached = waveformCache.get(filePath);
  if (cached) return cached;

  const existing = inFlightRequests.get(filePath);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await window.flowcut.getAudioWaveform({ filePath, buckets: 320 });
      waveformCache.set(filePath, res);
      return res;
    } catch {
      const empty = { peaks: [], hasAudio: false };
      waveformCache.set(filePath, empty);
      return empty;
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
  const [entry, setEntry] = useState<WaveformEntry | null>(() =>
    filePath ? waveformCache.get(filePath) ?? null : null,
  );
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    if (!filePath) {
      setEntry(null);
      return;
    }
    const cached = waveformCache.get(filePath);
    if (cached) {
      setEntry(cached);
      return;
    }
    let cancelled = false;
    void loadWaveform(filePath).then((res) => {
      if (!cancelled) setEntry(res);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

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
    const totalSrc = Math.max(0.1, sourceDurationSec || trimEndSec || 1);
    const startIdx = Math.max(
      0,
      Math.min(peaks.length - 1, Math.floor((Math.max(0, trimStartSec) / totalSrc) * peaks.length)),
    );
    const endIdx = Math.max(
      startIdx + 1,
      Math.min(peaks.length, Math.ceil((Math.max(trimStartSec + 0.05, trimEndSec) / totalSrc) * peaks.length)),
    );
    const slice = peaks.slice(startIdx, endIdx);
    if (slice.length === 0) return;

    const clipDur = Math.max(0.1, trimEndSec - trimStartSec);
    const visDur = Math.max(0.1, displayDurationSec ?? clipDur);
    const repeatRatio = loop ? visDur / clipDur : Math.min(1, visDur / clipDur);

    const maxBarHalfH = Math.max(2, size.h * 0.44);
    const volScale = Math.max(0.15, Math.min(1.4, volume));
    const barStep = 2;

    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;

    for (let x = 0; x < size.w; x += barStep) {
      const progress = (x / Math.max(1, size.w)) * repeatRatio;
      const wrapped = loop ? progress - Math.floor(progress) : Math.min(0.999, progress);
      const peakIdx = Math.min(slice.length - 1, Math.floor(wrapped * slice.length));
      const amp = Math.min(1, slice[peakIdx] * volScale);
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
