import React, { useEffect, useRef } from 'react';

interface VectorCanvasRulersProps {
  viewportWidth: number;
  viewportHeight: number;
  zoom: number;
  panX: number; // screen offset of canvas center (0,0) relative to viewport center
  panY: number;
  cursorWorld: { x: number; y: number } | null;
}

const RULER_SIZE = 24;

function pickTickStep(zoom: number): { major: number; minor: number } {
  const candidates = [10, 20, 50, 100, 200, 500, 1000];
  for (const major of candidates) {
    if (major * zoom >= 64) {
      return { major, minor: major / 5 };
    }
  }
  return { major: 1000, minor: 200 };
}

export const VectorCanvasRulers: React.FC<VectorCanvasRulersProps> = ({
  viewportWidth,
  viewportHeight,
  zoom,
  panX,
  panY,
  cursorWorld,
}) => {
  const topRef = useRef<HTMLCanvasElement | null>(null);
  const leftRef = useRef<HTMLCanvasElement | null>(null);

  // Horizontal (top) ruler
  useEffect(() => {
    const canvas = topRef.current;
    if (!canvas || viewportWidth <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(viewportWidth));
    canvas.width = w * dpr;
    canvas.height = RULER_SIZE * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, w, RULER_SIZE);

    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_SIZE - 0.5);
    ctx.lineTo(w, RULER_SIZE - 0.5);
    ctx.stroke();

    const originScreenX = w / 2 + panX;
    const { major, minor } = pickTickStep(zoom);
    const minWorld = (0 - originScreenX) / zoom;
    const maxWorld = (w - originScreenX) / zoom;
    const startTick = Math.floor(minWorld / minor) * minor;

    ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'top';

    for (let wx = startTick; wx <= maxWorld + minor; wx += minor) {
      const sx = originScreenX + wx * zoom;
      if (sx < -2 || sx > w + 2) continue;
      const isZero = Math.abs(wx) < 0.001;
      const isMajor = Math.abs(Math.round(wx / major) * major - wx) < 0.001;
      const tickH = isZero ? RULER_SIZE : isMajor ? 10 : 5;

      ctx.strokeStyle = isZero ? '#818cf8' : isMajor ? '#71717a' : '#3f3f46';
      ctx.beginPath();
      ctx.moveTo(Math.round(sx) + 0.5, RULER_SIZE);
      ctx.lineTo(Math.round(sx) + 0.5, RULER_SIZE - tickH);
      ctx.stroke();

      if (isMajor) {
        ctx.fillStyle = isZero ? '#a5b4fc' : '#a1a1aa';
        ctx.fillText(String(Math.round(wx)), Math.round(sx) + 3, 3);
      }
    }

    if (cursorWorld) {
      const cx = originScreenX + cursorWorld.x * zoom;
      if (cx >= 0 && cx <= w) {
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(cx) + 0.5, 0);
        ctx.lineTo(Math.round(cx) + 0.5, RULER_SIZE);
        ctx.stroke();
      }
    }
  }, [viewportWidth, zoom, panX, cursorWorld]);

  // Vertical (left) ruler
  useEffect(() => {
    const canvas = leftRef.current;
    if (!canvas || viewportHeight <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const h = Math.max(1, Math.floor(viewportHeight));
    canvas.width = RULER_SIZE * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, RULER_SIZE, h);

    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(RULER_SIZE - 0.5, 0);
    ctx.lineTo(RULER_SIZE - 0.5, h);
    ctx.stroke();

    const originScreenY = h / 2 + panY;
    const { major, minor } = pickTickStep(zoom);
    const minWorld = (0 - originScreenY) / zoom;
    const maxWorld = (h - originScreenY) / zoom;
    const startTick = Math.floor(minWorld / minor) * minor;

    ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'top';

    for (let wy = startTick; wy <= maxWorld + minor; wy += minor) {
      const sy = originScreenY + wy * zoom;
      if (sy < -2 || sy > h + 2) continue;
      const isZero = Math.abs(wy) < 0.001;
      const isMajor = Math.abs(Math.round(wy / major) * major - wy) < 0.001;
      const tickW = isZero ? RULER_SIZE : isMajor ? 10 : 5;

      ctx.strokeStyle = isZero ? '#818cf8' : isMajor ? '#71717a' : '#3f3f46';
      ctx.beginPath();
      ctx.moveTo(RULER_SIZE, Math.round(sy) + 0.5);
      ctx.lineTo(RULER_SIZE - tickW, Math.round(sy) + 0.5);
      ctx.stroke();

      if (isMajor) {
        ctx.save();
        ctx.translate(3, Math.round(sy) + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = isZero ? '#a5b4fc' : '#a1a1aa';
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.round(wy)), 0, 0);
        ctx.restore();
      }
    }

    if (cursorWorld) {
      const cy = originScreenY + cursorWorld.y * zoom;
      if (cy >= 0 && cy <= h) {
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(cy) + 0.5);
        ctx.lineTo(RULER_SIZE, Math.round(cy) + 0.5);
        ctx.stroke();
      }
    }
  }, [viewportHeight, zoom, panY, cursorWorld]);

  return (
    <>
      {/* Top-left corner badge */}
      <div
        className="absolute top-0 left-0 z-20 bg-zinc-900 border-r border-b border-zinc-700/80 flex items-center justify-center text-[8px] font-mono text-zinc-500 select-none pointer-events-none"
        style={{ width: RULER_SIZE, height: RULER_SIZE }}
        title="중심점 (0, 0)"
      >
        px
      </div>
      {/* Top ruler */}
      <canvas
        ref={topRef}
        className="absolute top-0 z-20 pointer-events-none select-none"
        style={{
          left: RULER_SIZE,
          width: Math.max(0, viewportWidth),
          height: RULER_SIZE,
        }}
      />
      {/* Left ruler */}
      <canvas
        ref={leftRef}
        className="absolute left-0 z-20 pointer-events-none select-none"
        style={{
          top: RULER_SIZE,
          width: RULER_SIZE,
          height: Math.max(0, viewportHeight),
        }}
      />
    </>
  );
};

export const VECTOR_RULER_SIZE = RULER_SIZE;
