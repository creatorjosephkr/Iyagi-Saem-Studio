import React, { useEffect, useState } from 'react';
import { toMediaUrl } from '../utils/mediaUrl';

const thumbnailCache = new Map<string, string>();
const inFlightExtractions = new Map<string, Promise<string | null>>();

function extractClipFirstFrame(filePath: string, trimStartSec: number): Promise<string | null> {
  const key = `${filePath}@${trimStartSec.toFixed(2)}`;
  const cached = thumbnailCache.get(key);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightExtractions.get(key);
  if (pending) return pending;

  const task = new Promise<string | null>((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    const cleanup = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(result);
    };

    const timer = window.setTimeout(() => cleanup(null), 6000);

    video.onerror = () => cleanup(null);
    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const targetSec = Math.max(
        0.05,
        dur > 0.1 ? Math.min(dur - 0.05, trimStartSec) : trimStartSec,
      );
      try {
        video.currentTime = targetSec;
      } catch {
        cleanup(null);
      }
    };

    video.onseeked = () => {
      try {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        if (vw <= 0 || vh <= 0) {
          cleanup(null);
          return;
        }
        const targetH = Math.min(96, vh);
        const targetW = Math.max(16, Math.round((vw / vh) * targetH));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup(null);
          return;
        }
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        thumbnailCache.set(key, dataUrl);
        cleanup(dataUrl);
      } catch {
        cleanup(null);
      }
    };

    video.src = toMediaUrl(filePath);
  }).finally(() => {
    inFlightExtractions.delete(key);
  });

  inFlightExtractions.set(key, task);
  return task;
}

export interface ClipThumbnailProps {
  filePath: string;
  trimStartSec?: number;
  fallbackImagePath?: string;
  alt: string;
  className?: string;
}

/** Displays a cached first-frame JPEG thumbnail extracted from a video clip, with instant fallback. */
export const ClipThumbnail: React.FC<ClipThumbnailProps> = ({
  filePath,
  trimStartSec = 0,
  fallbackImagePath,
  alt,
  className = '',
}) => {
  const cacheKey = `${filePath}@${trimStartSec.toFixed(2)}`;
  const [dataUrl, setDataUrl] = useState<string | null>(() => thumbnailCache.get(cacheKey) ?? null);

  useEffect(() => {
    const cached = thumbnailCache.get(cacheKey) ?? null;
    setDataUrl(cached);
    if (cached || !filePath) return;

    let cancelled = false;
    void extractClipFirstFrame(filePath, trimStartSec).then((res) => {
      if (!cancelled && res) {
        setDataUrl(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, filePath, trimStartSec]);

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt={alt}
        draggable={false}
        className={`w-full h-full object-cover pointer-events-none ${className}`}
      />
    );
  }

  if (fallbackImagePath) {
    return (
      <img
        src={toMediaUrl(fallbackImagePath)}
        alt={alt}
        draggable={false}
        className={`w-full h-full object-cover pointer-events-none ${className}`}
      />
    );
  }

  const seekSec = Math.max(0.05, trimStartSec).toFixed(2);
  return (
    <video
      src={`${toMediaUrl(filePath)}#t=${seekSec}`}
      muted
      playsInline
      preload="metadata"
      className={`w-full h-full object-cover pointer-events-none ${className}`}
    />
  );
};
