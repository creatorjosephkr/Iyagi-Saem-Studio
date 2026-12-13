import React, { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { audioMeterBus } from '../utils/audioMeterBus';

const MIN_DB = -36; // Bottom of meter scale (below this = silence)
const MAX_DB = 0; // Top of meter scale (0 dB)
const TICK_STEP_DB = 3; // 0, -3, -6, -9, ... -36

function dbToRatio(db: number): number {
  if (!Number.isFinite(db) || db <= MIN_DB) return 0;
  if (db >= MAX_DB) return 1;
  return (db - MIN_DB) / (MAX_DB - MIN_DB);
}

export const AudioLevelMeter: React.FC = () => {
  const { isPlaying, isScrubbingPlayhead, audioScrubEnabled } = useAppStore(
    useShallow((s) => ({
      isPlaying: s.isPlaying,
      isScrubbingPlayhead: s.isScrubbingPlayhead,
      audioScrubEnabled: s.audioScrubEnabled,
    })),
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    leftDb: MIN_DB,
    rightDb: MIN_DB,
    leftHoldDb: MIN_DB,
    rightHoldDb: MIN_DB,
    leftHoldUntil: 0,
    rightHoldUntil: 0,
    leftClipUntil: 0,
    rightClipUntil: 0,
  });

  const active = isPlaying || (isScrubbingPlayhead && audioScrubEnabled);

  const resetClip = () => {
    stateRef.current.leftClipUntil = 0;
    stateRef.current.rightClipUntil = 0;
  };

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const drawMeter = (nowMs: number) => {
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(48, Math.floor(rect.width));
      const cssH = Math.max(80, Math.floor(rect.height));
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const st = stateRef.current;
      const padTop = 14; // Top "dB" header
      const peakH = 8; // Top Peak LED box height
      const peakGap = 4;
      const padBottom = 16; // Bottom "L R" labels
      const barTop = padTop + peakH + peakGap;
      const barBottom = cssH - padBottom;
      const barH = Math.max(24, barBottom - barTop);

      const barW = 8;
      const barGap = 3;
      const leftBarX = 6;
      const rightBarX = leftBarX + barW + barGap;
      const scaleX = rightBarX + barW + 4;

      // Header label "dB"
      ctx.fillStyle = '#71717a';
      ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('dB', (leftBarX + rightBarX + barW) / 2, 7);

      // Top Peak indicator boxes (L / R)
      const leftClipped = nowMs < st.leftClipUntil;
      const rightClipped = nowMs < st.rightClipUntil;

      const drawPeakBox = (x: number, clipped: boolean) => {
        ctx.save();
        if (clipped) {
          ctx.fillStyle = '#ef4444';
          ctx.shadowColor = 'rgba(239, 68, 68, 0.85)';
          ctx.shadowBlur = 6;
        } else {
          ctx.fillStyle = '#27272a';
        }
        ctx.fillRect(x, padTop, barW, peakH);
        ctx.restore();
        ctx.strokeStyle = clipped ? '#fca5a5' : '#3f3f46';
        ctx.lineWidth = 0.75;
        ctx.strokeRect(x + 0.5, padTop + 0.5, barW - 1, peakH - 1);
      };

      drawPeakBox(leftBarX, leftClipped);
      drawPeakBox(rightBarX, rightClipped);

      // "PK" label next to Peak boxes
      ctx.fillStyle = leftClipped || rightClipped ? '#f87171' : '#71717a';
      ctx.font = '600 8px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('PK', scaleX, padTop + peakH / 2 + 0.5);

      // Meter gradient: green (-36..-12dB) -> yellow (-12..-6dB) -> orange-red -> red (-6..0dB)
      // Since y=barTop is 0dB and y=barBottom is -36dB:
      // 0dB = 0.0, -6dB = 6/36 = 0.167, -12dB = 12/36 = 0.333, -36dB = 1.0
      const grad = ctx.createLinearGradient(0, barTop, 0, barBottom);
      grad.addColorStop(0.0, '#ef4444'); // 0 dB (red)
      grad.addColorStop(0.08, '#f97316'); // -3 dB (red-orange)
      grad.addColorStop(0.167, '#f59e0b'); // -6 dB (amber, reddens upward toward 0 dB)
      grad.addColorStop(0.333, '#84cc16'); // -12 dB (yellow-green)
      grad.addColorStop(0.65, '#22c55e'); // -24 dB (green)
      grad.addColorStop(1.0, '#16a34a'); // -36 dB (deep green)

      const drawChannelBar = (x: number, db: number, holdDb: number) => {
        // Background track
        ctx.fillStyle = '#18181b';
        ctx.fillRect(x, barTop, barW, barH);
        ctx.strokeStyle = '#27272a';
        ctx.lineWidth = 0.75;
        ctx.strokeRect(x + 0.5, barTop + 0.5, barW - 1, barH - 1);

        // Filled level
        const ratio = dbToRatio(db);
        if (ratio > 0) {
          const fillH = Math.max(1, ratio * barH);
          const fillY = barBottom - fillH;
          ctx.fillStyle = grad;
          ctx.fillRect(x + 1, fillY, barW - 2, fillH);
        }

        // Subtle horizontal segment dividers every 3 dB
        ctx.fillStyle = 'rgba(9, 9, 11, 0.45)';
        for (let d = MAX_DB - TICK_STEP_DB; d > MIN_DB; d -= TICK_STEP_DB) {
          const y = Math.round(barBottom - dbToRatio(d) * barH);
          ctx.fillRect(x + 1, y, barW - 2, 1);
        }

        // Peak hold thin bar
        const holdRatio = dbToRatio(holdDb);
        if (holdRatio > 0.01) {
          const holdY = Math.max(barTop + 1, Math.round(barBottom - holdRatio * barH));
          ctx.fillStyle = holdDb >= -3 ? '#fca5a5' : holdDb >= -6 ? '#fcd34d' : '#86efac';
          ctx.fillRect(x + 1, holdY, barW - 2, 1.5);
        }
      };

      drawChannelBar(leftBarX, st.leftDb, st.leftHoldDb);
      drawChannelBar(rightBarX, st.rightDb, st.rightHoldDb);

      // Right-side dB scale ticks (0, -3, -6, ... down to silence)
      const totalSteps = (MAX_DB - MIN_DB) / TICK_STEP_DB; // 12 steps
      const pxPerStep = barH / totalSteps;
      const labelEverySteps = pxPerStep >= 10.5 ? 1 : pxPerStep >= 5.5 ? 2 : 3;

      ctx.font = '500 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (let stepIdx = 0; stepIdx <= totalSteps; stepIdx++) {
        const dbVal = MAX_DB - stepIdx * TICK_STEP_DB;
        const y = barTop + (stepIdx / totalSteps) * barH;
        const isMajor = stepIdx % labelEverySteps === 0 || stepIdx === 0 || stepIdx === totalSteps;

        // Tick mark
        ctx.strokeStyle = dbVal >= -6 ? '#71717a' : '#3f3f46';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(scaleX - 2, Math.round(y) + 0.5);
        ctx.lineTo(scaleX + (isMajor ? 2 : 0.5), Math.round(y) + 0.5);
        ctx.stroke();

        if (isMajor) {
          ctx.fillStyle = dbVal === 0 ? '#f87171' : dbVal >= -6 ? '#fbbf24' : '#71717a';
          const label = stepIdx === totalSteps ? '-∞' : `${dbVal}`;
          ctx.fillText(label, scaleX + 4, y + 0.5);
        }
      }

      // Bottom channel labels L / R
      ctx.fillStyle = '#a1a1aa';
      ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelY = cssH - 7;
      ctx.fillText('L', leftBarX + barW / 2, labelY);
      ctx.fillText('R', rightBarX + barW / 2, labelY);
    };

    // Draw initial silent state
    drawMeter(performance.now());

    const ro = new ResizeObserver(() => drawMeter(performance.now()));
    ro.observe(container);

    let rafId = 0;
    let lastTickMs = performance.now();
    let lastDrawMs = 0;

    const tick = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastTickMs) / 1000));
      lastTickMs = nowMs;

      const st = stateRef.current;
      const sample = active
        ? audioMeterBus.readLevels()
        : { leftDb: -Infinity, rightDb: -Infinity, leftClip: false, rightClip: false };

      const targetL = Number.isFinite(sample.leftDb) ? Math.max(MIN_DB, Math.min(MAX_DB, sample.leftDb)) : MIN_DB;
      const targetR = Number.isFinite(sample.rightDb) ? Math.max(MIN_DB, Math.min(MAX_DB, sample.rightDb)) : MIN_DB;

      // Damped ballistics: gentle rise, smooth analog-like fall
      const smoothChannel = (cur: number, target: number): number => {
        if (target > cur) {
          // Moderate attack so meter doesn't jitter nervously
          const alphaUp = 1 - Math.exp(-dtSec * 10);
          return cur + (target - cur) * alphaUp;
        }
        // Smooth release (~20 dB/sec)
        return Math.max(target, cur - dtSec * 20);
      };

      st.leftDb = smoothChannel(st.leftDb, targetL);
      st.rightDb = smoothChannel(st.rightDb, targetR);

      // Peak hold bars
      if (st.leftDb >= st.leftHoldDb) {
        st.leftHoldDb = st.leftDb;
        st.leftHoldUntil = nowMs + 700;
      } else if (nowMs > st.leftHoldUntil) {
        st.leftHoldDb = Math.max(st.leftDb, st.leftHoldDb - dtSec * 14);
      }

      if (st.rightDb >= st.rightHoldDb) {
        st.rightHoldDb = st.rightDb;
        st.rightHoldUntil = nowMs + 700;
      } else if (nowMs > st.rightHoldUntil) {
        st.rightHoldDb = Math.max(st.rightDb, st.rightHoldDb - dtSec * 14);
      }

      // Clip indicator (> 0 dB)
      if (sample.leftClip || sample.leftDb >= 0) {
        st.leftClipUntil = nowMs + 2200;
      }
      if (sample.rightClip || sample.rightDb >= 0) {
        st.rightClipUntil = nowMs + 2200;
      }

      // Throttle canvas redraw to ~30fps for low CPU overhead
      if (nowMs - lastDrawMs >= 32) {
        lastDrawMs = nowMs;
        drawMeter(nowMs);
      }

      const stillAnimating =
        active ||
        st.leftDb > MIN_DB + 0.05 ||
        st.rightDb > MIN_DB + 0.05 ||
        st.leftHoldDb > MIN_DB + 0.05 ||
        st.rightHoldDb > MIN_DB + 0.05 ||
        nowMs < st.leftClipUntil ||
        nowMs < st.rightClipUntil;

      if (stillAnimating) {
        rafId = requestAnimationFrame(tick);
      } else {
        drawMeter(nowMs);
      }
    };

    const st = stateRef.current;
    const needsLoop =
      active ||
      st.leftDb > MIN_DB + 0.05 ||
      st.rightDb > MIN_DB + 0.05 ||
      st.leftHoldDb > MIN_DB + 0.05 ||
      st.rightHoldDb > MIN_DB + 0.05 ||
      performance.now() < st.leftClipUntil ||
      performance.now() < st.rightClipUntil;

    if (needsLoop) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [active]);

  return (
    <div
      ref={containerRef}
      onClick={resetClip}
      title="2채널 오디오 레벨메터 (L/R, dB) · Peak 표시 클릭 시 초기화"
      className="w-[54px] shrink-0 border-l border-zinc-800 bg-zinc-950/85 relative select-none cursor-pointer overflow-hidden"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
