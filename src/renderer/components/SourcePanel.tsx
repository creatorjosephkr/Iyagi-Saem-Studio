import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { v4 as uuidv4 } from 'uuid';
import {
  ArrowDownUp,
  Copy,
  Eye,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Mic,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  Pencil,
  CornerDownRight,
  FastForward,
  PenTool,
} from 'lucide-react';
import {
  computeTotalTimelineDuration,
  computeTotalVideoDuration,
  formatTimecode,
} from '../../shared/timelineUtils';
import type {
  MediaSourceItem,
  MediaSourceKind,
  MediaSourceOrigin,
} from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toMediaUrl } from '../utils/mediaUrl';
import { readSvgTextSafe, saveSvgTextSafe } from '../utils/vectorSvgCodec';
import { VectorEditorModal } from './VectorEditorModal';

// Icon from images/import.svg
const ImportIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M12 3v12" />
    <path d="m8 11 4 4 4-4" />
    <path d="M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4" />
  </svg>
);

function isVectorSource(item: MediaSourceItem): boolean {
  return Boolean(item.isVector || item.vectorSvgPath || /\.(svg|eps|ai)$/i.test(item.name));
}

type KindFilter = 'all' | MediaSourceKind;
type ViewMode = 'icon' | 'list';
type SortMode = 'newest' | 'name' | 'kind' | 'duration';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'eps', 'ai']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac']);

async function rasterizeSvgToPngDataUrl(srcPath: string, maxDim = 2160): Promise<string> {
  const resp = await fetch(toMediaUrl(srcPath));
  if (!resp.ok) {
    throw new Error('SVG 파일을 읽을 수 없습니다.');
  }
  const rawSvgText = await resp.text();

  // Parse SVG to extract intrinsic aspect ratio from viewBox / width / height and ensure crisp render size
  let outW = 1080;
  let outH = 1080;
  let normalizedSvg = rawSvgText;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawSvgText, 'image/svg+xml');
    const svgEl = doc.documentElement;
    if (svgEl && svgEl.tagName.toLowerCase() === 'svg') {
      if (!svgEl.getAttribute('xmlns')) {
        svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      const vb = svgEl.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
      const vbW = vb && vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : 0;
      const vbH = vb && vb.length === 4 && Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : 0;
      const attrW = parseFloat(svgEl.getAttribute('width') || '');
      const attrH = parseFloat(svgEl.getAttribute('height') || '');

      const baseW = vbW > 0 ? vbW : Number.isFinite(attrW) && attrW > 0 ? attrW : 1080;
      const baseH = vbH > 0 ? vbH : Number.isFinite(attrH) && attrH > 0 ? attrH : 1080;
      const scale = maxDim / Math.max(baseW, baseH, 1);
      outW = Math.max(2, Math.round(baseW * scale));
      outH = Math.max(2, Math.round(baseH * scale));

      if (!svgEl.getAttribute('viewBox') && baseW > 0 && baseH > 0) {
        svgEl.setAttribute('viewBox', `0 0 ${baseW} ${baseH}`);
      }
      svgEl.setAttribute('width', String(outW));
      svgEl.setAttribute('height', String(outH));
      normalizedSvg = new XMLSerializer().serializeToString(svgEl);
    }
  } catch {
    // keep rawSvgText fallback
  }

  const blob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  try {
    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const w = outW || img.naturalWidth || 1080;
        const h = outH || img.naturalHeight || 1080;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('SVG 캔버스 컨텍스트를 생성할 수 없습니다.'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        try {
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('SVG 파일을 이미지로 변환할 수 없습니다.'));
      img.src = blobUrl;
    });
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

const KIND_LABELS: Record<MediaSourceKind, string> = {
  image: '이미지',
  video: '영상',
  voice: '음성',
  music: '음악',
};

const SORT_LABELS: Record<SortMode, string> = {
  newest: '최신순',
  name: '이름순',
  kind: '종류순',
  duration: '길이순',
};

const SORT_ORDER: SortMode[] = ['newest', 'name', 'kind', 'duration'];

// Zoom levels 1..5
const ICON_MIN_WIDTH_PX = [68, 92, 118, 152, 200];
const LIST_THUMB_SIZE_PX = [28, 36, 44, 54, 66];

function detectKindFromPath(
  filePath: string,
  preferredAudioKind: 'voice' | 'music',
): MediaSourceKind | null {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return preferredAudioKind;
  return null;
}

function getSubdirForKind(kind: MediaSourceKind) {
  if (kind === 'image') return 'assets/scenes' as const;
  if (kind === 'video') return 'assets/clips' as const;
  return 'assets/audio' as const;
}

function formatShortDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Simple symmetric bar heights (0..1) for subtle audio waveform backdrop
const VOICE_WAVE_BARS = [
  0.18, 0.34, 0.24, 0.56, 0.82, 0.45, 0.28, 0.68, 0.92, 0.6,
  0.32, 0.74, 0.48, 0.22, 0.62, 0.8, 0.42, 0.26, 0.16,
];
const MUSIC_WAVE_BARS = [
  0.26, 0.48, 0.68, 0.52, 0.78, 0.9, 0.64, 0.42, 0.72, 0.88,
  0.72, 0.44, 0.66, 0.92, 0.76, 0.5, 0.64, 0.44, 0.24,
];

const SimpleAudioWaveformBg: React.FC<{ kind: 'voice' | 'music' }> = ({ kind }) => {
  const bars = kind === 'voice' ? VOICE_WAVE_BARS : MUSIC_WAVE_BARS;
  const viewW = 120;
  const viewH = 60;
  const gap = viewW / (bars.length + 1);
  const barW = 2.6;
  const maxBarH = 40;

  return (
    <svg
      viewBox={`0 0 ${viewW} ${viewH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`absolute inset-0 w-full h-full pointer-events-none ${
        kind === 'voice' ? 'text-violet-300/30' : 'text-emerald-300/30'
      }`}
    >
      <line
        x1={0}
        y1={viewH / 2}
        x2={viewW}
        y2={viewH / 2}
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="0.8"
      />
      {bars.map((amp, i) => {
        const h = Math.max(4, amp * maxBarH);
        const x = gap * (i + 1) - barW / 2;
        const y = (viewH - h) / 2;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={barW}
            height={h}
            rx={barW / 2}
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
};

export const SourcePanel: React.FC = () => {
  const {
    project,
    placingMediaSourceId,
    syncProjectMediaSources,
    addMediaSources,
    updateMediaSourceFile,
    renameMediaSource,
    deleteMediaSources,
    placeMediaSourceOnTimeline,
    setDraggingMediaSource,
    clearSelection,
    setToast,
  } = useAppStore(
    useShallow((s) => ({
      project: s.project,
      placingMediaSourceId: s.placingMediaSourceId,
      syncProjectMediaSources: s.syncProjectMediaSources,
      addMediaSources: s.addMediaSources,
      updateMediaSourceFile: s.updateMediaSourceFile,
      renameMediaSource: s.renameMediaSource,
      deleteMediaSources: s.deleteMediaSources,
      placeMediaSourceOnTimeline: s.placeMediaSourceOnTimeline,
      setDraggingMediaSource: s.setDraggingMediaSource,
      clearSelection: s.clearSelection,
      setToast: s.setToast,
    })),
  );

  const [originTab, setOriginTab] = useState<MediaSourceOrigin>('ai');
  const [kindTab, setKindTab] = useState<KindFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('icon');
  const [zoomLevel, setZoomLevel] = useState<number>(3); // 1..5
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    visible: boolean;
    fileName: string;
    currentIndex: number;
    totalCount: number;
    stage: string;
    stepPercent: number;
    elapsedSec: number;
  } | null>(null);
  const [externalDragOver, setExternalDragOver] = useState(false);

  // Selection & Rename
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectionAnchorIdRef = useRef<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const suppressNextClickRef = useRef(false);
  const copiedSourcesRef = useRef<MediaSourceItem[]>([]);
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  // Context menu (item is undefined when right-clicking empty space in the source panel)
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item?: MediaSourceItem;
  } | null>(null);
  const [placeChoiceMenu, setPlaceChoiceMenu] = useState<{
    x: number;
    y: number;
    item: MediaSourceItem;
  } | null>(null);

  // Delete confirmation modal
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);

  // Preview modal (image / video) & inline audio audition
  const [previewItem, setPreviewItem] = useState<MediaSourceItem | null>(null);
  const [editingVectorItem, setEditingVectorItem] = useState<MediaSourceItem | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const sceneAssetSignature = useMemo(() => {
    if (!project) return '';
    return [
      ...project.plan.characters.map((c) => `${c.id}:${c.assetPath || ''}`),
      ...project.plan.scenes.map(
        (s) => `${s.id}:${s.imagePath || ''}:${s.clipPath || ''}:${s.ttsAudioPath || ''}`,
      ),
    ].join('|');
  }, [project]);

  // Sync AI assets from project into mediaSources whenever project or Step-2 assets change
  useEffect(() => {
    if (project?.id) {
      syncProjectMediaSources();
    }
  }, [
    project?.id,
    sceneAssetSignature,
    project?.timeline.videoClips.length,
    project?.timeline.audioClips.length,
    project?.thumbnail.baseImagePath,
    syncProjectMediaSources,
  ]);

  // Cleanup audio element on unmount
  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  // Close context menu / placement choice menu on outside click / scroll / escape
  useEffect(() => {
    if (!contextMenu && !placeChoiceMenu) return;
    const close = () => {
      setContextMenu(null);
      setPlaceChoiceMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('wheel', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu, placeChoiceMenu]);

  // Auto-focus rename input
  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingId]);

  const allSources = project?.mediaSources ?? [];

  // Map filePath -> count of usage on timeline
  const timelineUsageMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!project) return map;
    for (const vc of project.timeline.videoClips) {
      if (vc.filePath) map.set(vc.filePath, (map.get(vc.filePath) ?? 0) + 1);
    }
    for (const pc of project.timeline.pipClips ?? []) {
      if (pc.filePath) map.set(pc.filePath, (map.get(pc.filePath) ?? 0) + 1);
    }
    for (const ac of project.timeline.audioClips) {
      if (ac.filePath) map.set(ac.filePath, (map.get(ac.filePath) ?? 0) + 1);
    }
    return map;
  }, [project]);

  const countsByOrigin = useMemo(() => {
    let ai = 0;
    let user = 0;
    for (const s of allSources) {
      if (s.origin === 'ai') ai++;
      else user++;
    }
    return { ai, user };
  }, [allSources]);

  const originSources = useMemo(
    () => allSources.filter((s) => s.origin === originTab),
    [allSources, originTab],
  );

  const countsByKind = useMemo(() => {
    const counts: Record<KindFilter, number> = {
      all: originSources.length,
      image: 0,
      video: 0,
      voice: 0,
      music: 0,
    };
    for (const s of originSources) {
      counts[s.kind]++;
    }
    return counts;
  }, [originSources]);

  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = originSources.filter((s) => {
      if (kindTab !== 'all' && s.kind !== kindTab) return false;
      if (q && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const kindRank: Record<MediaSourceKind, number> = {
      image: 0,
      video: 1,
      voice: 2,
      music: 3,
    };
    list = [...list].sort((a, b) => {
      if (sortMode === 'name') return a.name.localeCompare(b.name, 'ko');
      if (sortMode === 'kind') {
        const diff = kindRank[a.kind] - kindRank[b.kind];
        return diff !== 0 ? diff : a.name.localeCompare(b.name, 'ko');
      }
      if (sortMode === 'duration') {
        return (b.durationSec ?? 0) - (a.durationSec ?? 0);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
    return list;
  }, [originSources, kindTab, searchQuery, sortMode]);

  // Keep selectedIds valid when sources change
  useEffect(() => {
    const valid = new Set(allSources.map((s) => s.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [allSources]);

  const duplicateSourcesByItems = useCallback(
    (items: MediaSourceItem[]) => {
      if (items.length === 0) return;
      const copies: MediaSourceItem[] = items.map((item) => ({
        ...item,
        id: uuidv4(),
        name: `${item.name} 사본`,
        linkedKey: undefined,
        createdAt: new Date().toISOString(),
      }));
      addMediaSources(copies);
      setSelectedIds(copies.map((c) => c.id));
      setContextMenu(null);
      setToast(
        copies.length === 1
          ? `'${items[0].name}'을(를) 목록에 복사했습니다.`
          : `${copies.length}개의 소스를 목록에 복사했습니다.`,
      );
    },
    [addMediaSources, setToast],
  );

  const requestDeleteSources = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const targets = allSources.filter((s) => ids.includes(s.id));
      const isDeletable = (s: MediaSourceItem) => s.origin !== 'ai' || s.kind === 'voice';
      const hasBlockedAi = targets.some((s) => !isDeletable(s));
      const deletableIds = targets.filter(isDeletable).map((s) => s.id);
      if (hasBlockedAi) {
        setToast(
          'AI 이미지·영상·음악 소스는 삭제할 수 없습니다. 장면 이미지와 영상을 변경하려면 2단계에서 다시 생성하세요.',
        );
      }
      if (deletableIds.length > 0) {
        setDeleteConfirmIds(deletableIds);
      }
    },
    [allSources, setToast],
  );

  // Keyboard shortcuts for Source Panel (Delete / Backspace / F2 / Cmd+C / Cmd+V / Cmd+D / Cmd+A)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (renamingId || deleteConfirmIds || previewItem || editingVectorItem) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }

      const isMod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // Paste copied sources (Cmd/Ctrl+V)
      if (isMod && !e.altKey && key === 'v' && copiedSourcesRef.current.length > 0) {
        const insidePanel =
          selectedIds.length > 0 || (target && panelRef.current?.contains(target));
        if (insidePanel) {
          e.preventDefault();
          e.stopImmediatePropagation();
          duplicateSourcesByItems(copiedSourcesRef.current);
          return;
        }
      }

      // Select all filtered sources (Cmd/Ctrl+A) when source panel is active
      if (isMod && !e.altKey && key === 'a') {
        const insidePanel =
          selectedIds.length > 0 || (target && panelRef.current?.contains(target));
        if (insidePanel && filteredSources.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setSelectedIds(filteredSources.map((s) => s.id));
          return;
        }
      }

      if (selectedIds.length === 0) return;

      if (isMod && !e.altKey && key === 'c') {
        const items = allSources.filter((s) => selectedIds.includes(s.id));
        if (items.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          copiedSourcesRef.current = items;
          setToast(
            items.length === 1
              ? `'${items[0].name}' 복사됨 (Cmd/Ctrl+V로 붙여넣기)`
              : `${items.length}개 소스 복사됨 (Cmd/Ctrl+V로 붙여넣기)`,
          );
        }
      } else if (isMod && !e.altKey && key === 'd') {
        const items = allSources.filter((s) => selectedIds.includes(s.id));
        if (items.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          duplicateSourcesByItems(items);
        }
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        requestDeleteSources([...selectedIds]);
      } else if (e.key === 'F2' && selectedIds.length === 1) {
        e.preventDefault();
        const item = allSources.find((s) => s.id === selectedIds[0]);
        if (item) {
          setRenamingId(item.id);
          setRenameDraft(item.name);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    selectedIds,
    renamingId,
    deleteConfirmIds,
    previewItem,
    editingVectorItem,
    allSources,
    filteredSources,
    duplicateSourcesByItems,
    requestDeleteSources,
    setToast,
  ]);

  const toggleAudioAudition = useCallback(
    (item: MediaSourceItem) => {
      if (playingAudioId === item.id) {
        audioElRef.current?.pause();
        setPlayingAudioId(null);
        return;
      }
      if (audioElRef.current) {
        audioElRef.current.pause();
      }
      const audio = new Audio(toMediaUrl(item.filePath));
      audio.onended = () => setPlayingAudioId(null);
      audio.onerror = () => {
        setPlayingAudioId(null);
        setToast('오디오를 재생할 수 없습니다.');
      };
      audioElRef.current = audio;
      setPlayingAudioId(item.id);
      void audio.play().catch(() => {
        setPlayingAudioId(null);
      });
    },
    [playingAudioId, setToast],
  );

  const importLocalFiles = useCallback(
    async (filePaths: string[]) => {
      if (!project || filePaths.length === 0) return;
      setImporting(true);
      const preferredAudioKind: 'voice' | 'music' = kindTab === 'voice' ? 'voice' : 'music';
      const created: MediaSourceItem[] = [];
      let skipped = 0;

      const startedAt = Date.now();
      const firstFileName = filePaths[0]?.split(/[\\/]/).pop() || '파일';
      setImportProgress({
        visible: false,
        fileName: firstFileName,
        currentIndex: 1,
        totalCount: filePaths.length,
        stage: '파일 준비 중...',
        stepPercent: 10,
        elapsedSec: 0,
      });

      const showTimer = window.setTimeout(() => {
        setImportProgress((prev) =>
          prev
            ? {
                ...prev,
                visible: true,
                elapsedSec: Math.max(3, Math.floor((Date.now() - startedAt) / 1000)),
              }
            : null,
        );
      }, 3000);

      const tickInterval = window.setInterval(() => {
        setImportProgress((prev) =>
          prev && prev.visible
            ? { ...prev, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) }
            : prev,
        );
      }, 1000);

      const updateStage = (
        fileName: string,
        currentIndex: number,
        stage: string,
        stepPercent: number,
      ) => {
        setImportProgress((prev) =>
          prev
            ? {
                ...prev,
                fileName,
                currentIndex,
                stage,
                stepPercent,
                elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
              }
            : null,
        );
      };

      try {
        for (let idx = 0; idx < filePaths.length; idx++) {
          const srcPath = filePaths[idx];
          const kind = detectKindFromPath(srcPath, preferredAudioKind);
          if (!kind) {
            skipped++;
            continue;
          }
          const rawName = srcPath.split(/[\\/]/).pop() || '가져온 소스';
          const ext = rawName.split('.').pop()?.toLowerCase() || '';
          let importedFilePath = '';
          let vectorSvgPath: string | undefined;
          let isVector = false;
          let durationSec = 5;
          let hasAudio = false;

          if (ext === 'svg') {
            isVector = true;
            updateStage(rawName, idx + 1, 'SVG 벡터 파일 읽는 중...', 25);
            const rawSvgText = await readSvgTextSafe(srcPath);
            updateStage(rawName, idx + 1, '고해상도 미리보기 이미지 생성 중...', 60);
            const dataUrl = await rasterizeSvgToPngDataUrl(srcPath);
            updateStage(rawName, idx + 1, '프로젝트에 벡터 및 이미지 저장 중...', 88);
            const base = rawName.replace(/\.svg$/i, '').replace(/[<>:"/\\|?*]/g, '_');
            const ts = Date.now();
            [importedFilePath, vectorSvgPath] = await Promise.all([
              window.flowcut.saveDataUrlAsset({
                projectId: project.id,
                subdir: 'assets/scenes',
                filename: `${base}_${ts}.png`,
                dataUrl,
              }),
              saveSvgTextSafe(project.id, `${base}_${ts}.svg`, rawSvgText),
            ]);
          } else {
            const isVec = ext === 'eps' || ext === 'ai';
            updateStage(
              rawName,
              idx + 1,
              isVec
                ? '대용량 벡터 경로 분석 및 SVG 변환 중...'
                : kind === 'video'
                  ? '동영상 파일 복사 및 메타데이터 분석 중...'
                  : '미디어 파일 가져오는 중...',
              35,
            );
            const res = await window.flowcut.importAsset({
              projectId: project.id,
              sourcePath: srcPath,
              subdir: getSubdirForKind(kind),
            });
            importedFilePath = res.filePath;
            if (isVec) {
              isVector = true;
              vectorSvgPath = res.vectorSvgPath;
              if (!importedFilePath && vectorSvgPath) {
                updateStage(rawName, idx + 1, '벡터 미리보기 PNG 렌더링 중...', 75);
                const dataUrl = await rasterizeSvgToPngDataUrl(vectorSvgPath);
                updateStage(rawName, idx + 1, '프로젝트에 저장 중...', 92);
                const base = rawName.replace(/\.(eps|ai)$/i, '').replace(/[<>:"/\\|?*]/g, '_');
                importedFilePath = await window.flowcut.saveDataUrlAsset({
                  projectId: project.id,
                  subdir: 'assets/scenes',
                  filename: `${base}_${Date.now()}.png`,
                  dataUrl,
                });
              }
            }
            durationSec = kind === 'image' ? 5 : res.durationSec || 5;
            hasAudio = kind === 'image' ? false : res.hasAudio;
          }

          created.push({
            id: uuidv4(),
            name: rawName,
            origin: 'user',
            kind,
            filePath: importedFilePath,
            ...(isVector ? { isVector: true } : {}),
            ...(vectorSvgPath ? { vectorSvgPath } : {}),
            durationSec,
            hasAudio,
            createdAt: new Date().toISOString(),
          });
        }

        if (created.length > 0) {
          addMediaSources(created);
          setOriginTab('user');
          if (kindTab !== 'all' && created.every((c) => c.kind !== kindTab)) {
            setKindTab(created[0].kind);
          }
          setSelectedIds([created[0].id]);
          setToast(
            `${created.length}개의 소스를 사용자 소스에 가져왔습니다.${
              skipped > 0 ? ` (지원하지 않는 파일 ${skipped}개 제외)` : ''
            }`,
          );
        } else if (skipped > 0) {
          setToast('지원하지 않는 파일 형식입니다. (이미지, 영상, 오디오만 가능)');
        }
      } catch (err) {
        setToast(`가져오기 실패: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        window.clearTimeout(showTimer);
        window.clearInterval(tickInterval);
        setImportProgress(null);
        setImporting(false);
      }
    },
    [project, kindTab, addMediaSources, setToast],
  );

  const handleImportClick = async () => {
    if (!project || importing) return;
    const picked = await window.flowcut.pickFiles({
      title: '미디어 소스 가져오기',
      filters: [
        {
          name: '모든 미디어',
          extensions: [
            'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'eps', 'ai',
            'mp4', 'mov', 'webm', 'mkv',
            'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac',
          ],
        },
        { name: '이미지 · 벡터', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'eps', 'ai'] },
        { name: '벡터 (SVG · EPS · AI)', extensions: ['svg', 'eps', 'ai'] },
        { name: '영상', extensions: ['mp4', 'mov', 'webm', 'mkv'] },
        { name: '오디오', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] },
      ],
    });
    if (picked && picked.length > 0) {
      await importLocalFiles(picked);
    }
  };

  const handleItemClick = (e: React.MouseEvent, item: MediaSourceItem, index: number) => {
    e.stopPropagation();
    clearSelection(); // clear timeline selection so Delete/Backspace targets source bin
    const isMod = e.metaKey || e.ctrlKey;
    if (e.shiftKey) {
      const anchorId = selectionAnchorIdRef.current ?? selectedIds[0] ?? null;
      const anchorIdx = anchorId ? filteredSources.findIndex((s) => s.id === anchorId) : -1;
      if (anchorIdx !== -1) {
        const [start, end] = anchorIdx < index ? [anchorIdx, index] : [index, anchorIdx];
        const rangeIds = filteredSources.slice(start, end + 1).map((s) => s.id);
        if (isMod) {
          setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        } else {
          setSelectedIds(rangeIds);
        }
        return;
      }
    }
    if (isMod) {
      selectionAnchorIdRef.current = item.id;
      setSelectedIds((prev) =>
        prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id],
      );
      return;
    }
    selectionAnchorIdRef.current = item.id;
    setSelectedIds([item.id]);
  };

  const startRename = (item: MediaSourceItem) => {
    setRenamingId(item.id);
    setRenameDraft(item.name);
    setContextMenu(null);
  };

  const commitRename = () => {
    if (renamingId && renameDraft.trim()) {
      renameMediaSource(renamingId, renameDraft.trim());
    }
    setRenamingId(null);
  };

  const handleConfirmDelete = () => {
    if (!deleteConfirmIds || deleteConfirmIds.length === 0) return;
    if (playingAudioId && deleteConfirmIds.includes(playingAudioId)) {
      audioElRef.current?.pause();
      setPlayingAudioId(null);
    }
    deleteMediaSources(deleteConfirmIds);
    setSelectedIds((prev) => prev.filter((id) => !deleteConfirmIds.includes(id)));
    setToast(`${deleteConfirmIds.length}개의 소스를 목록에서 삭제했습니다.`);
    setDeleteConfirmIds(null);
  };

  const handleDuplicateSource = (item: MediaSourceItem) => {
    const targets = selectedIds.includes(item.id)
      ? allSources.filter((s) => selectedIds.includes(s.id))
      : [item];
    duplicateSourcesByItems(targets);
  };

  const handleMarqueeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || renamingId) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // Do not start marquee when clicking directly on an item card/row or interactive control
    if (target.closest('[data-source-id]') || target.closest('button, input, textarea, select')) {
      return;
    }
    const container = listContainerRef.current;
    if (!container) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const baseSelected = additive ? [...selectedIds] : [];
    let dragged = false;

    const updateMarquee = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const x1 = startClientX - rect.left + container.scrollLeft;
      const y1 = startClientY - rect.top + container.scrollTop;
      const x2 = clientX - rect.left + container.scrollLeft;
      const y2 = clientY - rect.top + container.scrollTop;

      setMarqueeBox({
        left: Math.min(x1, x2),
        top: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
      });

      const selLeft = Math.min(startClientX, clientX);
      const selRight = Math.max(startClientX, clientX);
      const selTop = Math.min(startClientY, clientY);
      const selBottom = Math.max(startClientY, clientY);

      const hitIds: string[] = [];
      const nodes = container.querySelectorAll<HTMLElement>('[data-source-id]');
      nodes.forEach((el) => {
        const r = el.getBoundingClientRect();
        const intersects =
          r.right >= selLeft && r.left <= selRight && r.bottom >= selTop && r.top <= selBottom;
        if (intersects) {
          const id = el.dataset.sourceId;
          if (id) hitIds.push(id);
        }
      });

      const nextIds = additive ? Array.from(new Set([...baseSelected, ...hitIds])) : hitIds;
      setSelectedIds(nextIds);
    };

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!dragged && Math.hypot(moveEvent.clientX - startClientX, moveEvent.clientY - startClientY) < 4) {
        return;
      }
      if (!dragged) {
        dragged = true;
        clearSelection();
      }
      updateMarquee(moveEvent.clientX, moveEvent.clientY);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      setMarqueeBox(null);
      if (dragged) {
        suppressNextClickRef.current = true;
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handlePlaceAtPlayhead = (e: React.MouseEvent, item: MediaSourceItem) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu(null);
    setPlaceChoiceMenu({
      x: rect.left + rect.width / 2,
      y: rect.bottom + 6,
      item,
    });
  };

  const handleInsertAtPlayhead = (item: MediaSourceItem) => {
    setContextMenu(null);
    setPlaceChoiceMenu(null);
    void placeMediaSourceOnTimeline(item, useAppStore.getState().currentTimeSec, {
      rippleInsert: true,
    });
  };

  const handlePlaceAtEnd = (item: MediaSourceItem) => {
    if (!project) return;
    const endSec =
      item.kind === 'video'
        ? computeTotalVideoDuration(project.timeline.videoClips, project.timeline.transitions)
        : computeTotalTimelineDuration(project.timeline);
    setContextMenu(null);
    setPlaceChoiceMenu(null);
    void placeMediaSourceOnTimeline(item, endSec);
  };

  const handleItemDragStart = (e: React.DragEvent, item: MediaSourceItem) => {
    if (renamingId === item.id) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(
      'application/x-flowcut-source',
      JSON.stringify({ id: item.id, kind: item.kind }),
    );
    setDraggingMediaSource(item);
  };

  const handleItemDragEnd = () => {
    setDraggingMediaSource(null);
  };

  const handleExternalDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setExternalDragOver(false);
    if (e.dataTransfer.types.includes('application/x-flowcut-source')) return;
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files
      .map((f) => {
        try {
          return window.flowcut.getPathForFile?.(f) || (f as File & { path?: string }).path || '';
        } catch {
          return (f as File & { path?: string }).path || '';
        }
      })
      .filter((p): p is string => Boolean(p));
    if (paths.length > 0) {
      await importLocalFiles(paths);
    }
  };

  const renderKindIcon = (kind: MediaSourceKind, className = 'w-4 h-4') => {
    if (kind === 'image') return <ImageIcon className={`${className} text-amber-300`} />;
    if (kind === 'video') return <Film className={`${className} text-sky-300`} />;
    if (kind === 'voice') return <Mic className={`${className} text-violet-300`} />;
    return <Music className={`${className} text-emerald-300`} />;
  };

  const renderThumbnail = (item: MediaSourceItem, compact = false) => {
    const isAudio = item.kind === 'voice' || item.kind === 'music';
    const isPlaying = playingAudioId === item.id;

    if (item.kind === 'image') {
      return (
        <img
          src={toMediaUrl(item.filePath)}
          alt={item.name}
          draggable={false}
          className="w-full h-full object-contain select-none"
        />
      );
    }
    if (item.kind === 'video') {
      return (
        <video
          src={`${toMediaUrl(item.filePath)}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-contain pointer-events-none select-none"
        />
      );
    }
    return (
      <div
        className={`w-full h-full flex items-center justify-center relative overflow-hidden ${
          item.kind === 'voice'
            ? 'bg-gradient-to-br from-violet-950/80 to-indigo-950/80'
            : 'bg-gradient-to-br from-emerald-950/80 to-teal-950/80'
        }`}
      >
        <SimpleAudioWaveformBg kind={item.kind === 'voice' ? 'voice' : 'music'} />
        {isAudio && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleAudioAudition(item);
            }}
            title={isPlaying ? '정지' : '미리듣기'}
            className={`relative z-10 rounded-full flex items-center justify-center transition cursor-pointer ${
              compact ? 'w-6 h-6' : 'w-8 h-8'
            } ${
              isPlaying
                ? 'bg-indigo-500 text-white shadow'
                : 'bg-black/55 text-white hover:bg-black/80'
            }`}
          >
            {isPlaying ? (
              <Pause className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            ) : (
              <Play className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} ml-0.5`} />
            )}
          </button>
        )}
      </div>
    );
  };

  if (!project) return null;

  const iconMinWidth = ICON_MIN_WIDTH_PX[zoomLevel - 1] ?? 118;
  const listThumbSize = LIST_THUMB_SIZE_PX[zoomLevel - 1] ?? 44;
  const deleteConfirmItems = deleteConfirmIds
    ? allSources.filter((s) => deleteConfirmIds.includes(s.id))
    : [];

  return (
    <div
      ref={panelRef}
      onClick={() => {
        if (suppressNextClickRef.current) {
          suppressNextClickRef.current = false;
          return;
        }
        setSelectedIds([]);
      }}
      onDragOver={(e) => {
        if (
          !e.dataTransfer.types.includes('application/x-flowcut-source') &&
          e.dataTransfer.types.includes('Files')
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setExternalDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!panelRef.current?.contains(e.relatedTarget as Node | null)) {
          setExternalDragOver(false);
        }
      }}
      onDrop={(e) => void handleExternalDrop(e)}
      className={`flex flex-col h-full min-h-0 relative select-none ${
        externalDragOver ? 'ring-2 ring-inset ring-indigo-400/80 bg-indigo-500/10' : ''
      }`}
    >
      {externalDragOver && (
        <div className="pointer-events-none absolute inset-2 z-30 rounded-lg border-2 border-dashed border-indigo-400 bg-zinc-950/70 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1.5">
          <ImportIcon className="w-6 h-6 text-indigo-300" />
          <div className="text-xs font-semibold text-white">여기에 놓아 소스 가져오기</div>
          <div className="text-[11px] text-zinc-400">이미지 · 벡터(SVG/EPS/AI) · 영상 · 오디오</div>
        </div>
      )}
      {/* Top: Origin tabs (AI 소스 / 사용자 소스) + Search & Sort */}
      <div className="px-3 pt-2.5 pb-1.5 border-b border-zinc-800/80 space-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {(
              [
                { id: 'ai' as const, label: 'AI 소스', count: countsByOrigin.ai },
                { id: 'user' as const, label: '사용자 소스', count: countsByOrigin.user },
              ] as const
            ).map((t) => {
              const active = originTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOriginTab(t.id);
                    setSelectedIds([]);
                  }}
                  className={`pb-1 text-[11.5px] font-medium bg-transparent border-0 transition cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'text-white border-b-2 border-indigo-400'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>{t.label}</span>
                  <span className="text-[10px] text-zinc-500">{t.count}</span>
                </button>
              );
            })}
          </div>

          {/* Sort button (borderless, no background) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const nextIdx = (SORT_ORDER.indexOf(sortMode) + 1) % SORT_ORDER.length;
              setSortMode(SORT_ORDER[nextIdx]);
            }}
            title="정렬 기준 변경"
            className="flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-zinc-100 bg-transparent border-0 cursor-pointer transition"
          >
            <ArrowDownUp className="w-3 h-3" />
            <span>{SORT_LABELS[sortMode]}</span>
          </button>
        </div>

        {/* Sub-tabs: 전체 / 이미지 / 영상 / 음성 / 음악 */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all' as const, label: '전체' },
                { id: 'image' as const, label: '이미지' },
                { id: 'video' as const, label: '영상' },
                { id: 'voice' as const, label: '음성' },
                { id: 'music' as const, label: '음악' },
              ] as const
            ).map((k) => {
              const active = kindTab === k.id;
              const cnt = countsByKind[k.id];
              return (
                <button
                  key={k.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setKindTab(k.id);
                    setSelectedIds([]);
                  }}
                  className={`py-0.5 text-[11.5px] bg-transparent border-0 transition cursor-pointer whitespace-nowrap flex items-center gap-0.5 ${
                    active ? 'text-indigo-300 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>{k.label}</span>
                  {cnt > 0 && <span className="text-[10px] text-zinc-500">{cnt}</span>}
                </button>
              );
            })}
          </div>

          {/* Compact Search */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex items-center w-28 shrink-0"
          >
            <Search className="w-3 h-3 text-zinc-500 absolute left-1.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="검색"
              className="w-full bg-zinc-950/60 border border-zinc-800/80 rounded px-5 py-0.5 text-[11.5px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 text-zinc-500 hover:text-zinc-200 bg-transparent border-0 cursor-pointer"
                aria-label="검색어 지우기"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area: Icon Grid or List View */}
      <div
        ref={listContainerRef}
        onMouseDown={handleMarqueeMouseDown}
        onDoubleClick={() => void handleImportClick()}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY });
        }}
        className="flex-1 min-h-0 overflow-y-auto p-2.5 relative"
      >
        {marqueeBox && (
          <div
            style={{
              left: `${marqueeBox.left}px`,
              top: `${marqueeBox.top}px`,
              width: `${marqueeBox.width}px`,
              height: `${marqueeBox.height}px`,
            }}
            className="pointer-events-none absolute z-20 rounded-sm border border-indigo-400 bg-indigo-500/20"
          />
        )}
        {filteredSources.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 gap-2 text-zinc-500">
            <FolderOpen className="w-7 h-7 text-zinc-700" />
            <div className="text-[11.5px]">
              {searchQuery
                ? '검색 결과가 없습니다.'
                : originTab === 'ai'
                  ? '생성된 AI 소스가 없습니다.'
                  : '가져온 사용자 소스가 없습니다.'}
            </div>
            {originTab === 'user' && !searchQuery && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleImportClick();
                }}
                className="text-[11.5px] text-indigo-400 hover:text-indigo-300 bg-transparent border-0 cursor-pointer"
              >
                + 파일 가져오기 (또는 여기에 드래그)
              </button>
            )}
          </div>
        ) : viewMode === 'icon' ? (
          <div
            className="grid gap-2"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${iconMinWidth}px, 1fr))`,
            }}
          >
            {filteredSources.map((item, idx) => {
              const isSelected = selectedIds.includes(item.id);
              const isRenaming = renamingId === item.id;
              const isPlacing = placingMediaSourceId === item.id;
              const usageCount = timelineUsageMap.get(item.filePath) ?? 0;

              return (
                <div
                  key={item.id}
                  data-source-id={item.id}
                  draggable={!isRenaming}
                  onDragStart={(e) => handleItemDragStart(e, item)}
                  onDragEnd={handleItemDragEnd}
                  onClick={(e) => handleItemClick(e, item, idx)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (item.kind === 'voice' || item.kind === 'music') {
                      toggleAudioAudition(item);
                    } else {
                      setPreviewItem(item);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.ctrlKey && e.button === 0) {
                      handleItemClick(e, item, idx);
                      return;
                    }
                    if (!selectedIds.includes(item.id)) {
                      selectionAnchorIdRef.current = item.id;
                      setSelectedIds([item.id]);
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, item });
                  }}
                  className={`group rounded-lg overflow-hidden transition cursor-pointer select-none flex flex-col ${
                    isSelected
                      ? 'ring-2 ring-indigo-400 bg-indigo-500/15'
                      : 'bg-zinc-950/60 hover:bg-zinc-800/60 ring-1 ring-zinc-800/80'
                  }`}
                >
                  {/* Thumbnail area */}
                  <div className="theme-keep-dark relative aspect-video bg-black/60 overflow-hidden">
                    {renderThumbnail(item)}

                    {/* Top-left kind icon + vector badge */}
                    <div className="absolute top-1 left-1 flex items-center gap-1 pointer-events-none">
                      <div className="w-4 h-4 rounded bg-black/65 flex items-center justify-center">
                        {renderKindIcon(item.kind, 'w-2.5 h-2.5')}
                      </div>
                      {isVectorSource(item) && (
                        <span className="px-1 py-0.2 rounded bg-indigo-600/90 text-[8px] font-bold text-white leading-tight tracking-wide">
                          SVG
                        </span>
                      )}
                    </div>

                    {/* Vector Edit button when selected */}
                    {isSelected && selectedIds.length === 1 && isVectorSource(item) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingVectorItem(item);
                        }}
                        title="벡터 편집기 열기"
                        className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-semibold flex items-center gap-0.5 shadow-lg border-0 cursor-pointer z-20 transition"
                      >
                        <PenTool className="w-2.5 h-2.5" />
                        <span>편집</span>
                      </button>
                    )}

                    {/* Top-right usage indicator + duration */}
                    <div className="absolute top-1 right-1 flex items-center gap-1 pointer-events-none">
                      {usageCount > 0 && (
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-400 shadow"
                          title={`타임라인에서 ${usageCount}회 사용 중`}
                        />
                      )}
                      {item.durationSec ? (
                        <span className="px-1 rounded bg-black/75 text-[9px] text-white font-mono leading-tight">
                          {formatShortDuration(item.durationSec)}
                        </span>
                      ) : null}
                    </div>

                    {/* Bottom-center '+' hover button to place at playhead */}
                    <button
                      type="button"
                      disabled={isPlacing}
                      onClick={(e) => handlePlaceAtPlayhead(e, item)}
                      title="타임라인에 배치 (끼워 넣기 / 재생헤드 / 끝 선택)"
                      className="absolute bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-indigo-500/95 hover:bg-indigo-400 text-white flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer z-10"
                    >
                      {isPlacing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      )}
                    </button>
                  </div>

                  {/* Name area (click when selected to rename) */}
                  <div className="px-1.5 py-1 min-h-[24px] flex items-center">
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="w-full bg-zinc-900 border border-indigo-400 rounded px-1 py-0 text-[11.5px] text-white focus:outline-none"
                      />
                    ) : (
                      <div
                        onClick={(e) => {
                          if (!e.shiftKey && !e.ctrlKey && !e.metaKey && isSelected && selectedIds.length === 1) {
                            e.stopPropagation();
                            startRename(item);
                          }
                        }}
                        title={
                          isSelected && selectedIds.length === 1
                            ? `${item.name} (클릭하여 이름 변경)`
                            : item.name
                        }
                        className="text-[11.5px] text-zinc-200 truncate w-full leading-tight hover:text-white"
                      >
                        {item.name}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* List View */
          <div className="space-y-1">
            {filteredSources.map((item, idx) => {
              const isSelected = selectedIds.includes(item.id);
              const isRenaming = renamingId === item.id;
              const isPlacing = placingMediaSourceId === item.id;
              const usageCount = timelineUsageMap.get(item.filePath) ?? 0;

              return (
                <div
                  key={item.id}
                  data-source-id={item.id}
                  draggable={!isRenaming}
                  onDragStart={(e) => handleItemDragStart(e, item)}
                  onDragEnd={handleItemDragEnd}
                  onClick={(e) => handleItemClick(e, item, idx)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (item.kind === 'voice' || item.kind === 'music') {
                      toggleAudioAudition(item);
                    } else {
                      setPreviewItem(item);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.ctrlKey && e.button === 0) {
                      handleItemClick(e, item, idx);
                      return;
                    }
                    if (!selectedIds.includes(item.id)) {
                      selectionAnchorIdRef.current = item.id;
                      setSelectedIds([item.id]);
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, item });
                  }}
                  className={`group relative flex items-center gap-2 px-1.5 py-1 rounded-md transition cursor-pointer select-none ${
                    isSelected
                      ? 'bg-indigo-500/20 ring-1 ring-indigo-400'
                      : 'hover:bg-zinc-800/60'
                  }`}
                >
                  {/* Thumbnail */}
                  <div
                    style={{
                      width: `${Math.round((listThumbSize * 16) / 9)}px`,
                      height: `${listThumbSize}px`,
                    }}
                    className="theme-keep-dark relative shrink-0 rounded overflow-hidden bg-black/60"
                  >
                    {renderThumbnail(item, true)}
                  </div>

                  {/* Info (left-middle: name + usage/ext) */}
                  <div className="flex-1 min-w-0">
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="w-full bg-zinc-900 border border-indigo-400 rounded px-1 py-0.5 text-[11.5px] text-white focus:outline-none"
                      />
                    ) : (
                      <div
                        onClick={(e) => {
                          if (!e.shiftKey && !e.ctrlKey && !e.metaKey && isSelected && selectedIds.length === 1) {
                            e.stopPropagation();
                            startRename(item);
                          }
                        }}
                        title={
                          isSelected && selectedIds.length === 1
                            ? `${item.name} (클릭하여 이름 변경)`
                            : item.name
                        }
                        className="text-[11.5px] font-medium text-zinc-200 truncate hover:text-white"
                      >
                        {item.name}
                      </div>
                    )}
                    <div className="flex items-center gap-2 text-[10px] text-zinc-500 mt-0.5">
                      <span className="uppercase font-mono">
                        {isVectorSource(item) ? 'SVG' : item.filePath.split('.').pop() || ''}
                      </span>
                      {usageCount > 0 && (
                        <span className="text-emerald-400">사용 중 ({usageCount})</span>
                      )}
                    </div>
                  </div>

                  {/* Vector Edit button in List View when selected */}
                  {isSelected && selectedIds.length === 1 && isVectorSource(item) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingVectorItem(item);
                      }}
                      title="벡터 편집기 열기"
                      className="shrink-0 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-semibold flex items-center gap-1 border-0 cursor-pointer transition"
                    >
                      <PenTool className="w-3 h-3" />
                      <span>편집</span>
                    </button>
                  )}

                  {/* Right 2-line metadata: left-aligned with subtle vertical divider */}
                  <div className="shrink-0 w-24 border-l border-zinc-800/70 pl-3 pr-1 flex flex-col items-start justify-center gap-0.5 text-left">
                    <div className="flex items-center gap-1 text-[11.5px] text-zinc-300">
                      {renderKindIcon(item.kind, 'w-3 h-3')}
                      <span>{KIND_LABELS[item.kind]}</span>
                      <span className="text-[10px] text-zinc-500 font-mono">
                        {item.kind === 'image' || item.kind === 'video'
                          ? 'V1'
                          : item.kind === 'voice'
                            ? 'A2'
                            : 'A3'}
                      </span>
                    </div>
                    <div className="text-[11.5px] font-mono text-zinc-400 tabular-nums">
                      {item.durationSec
                        ? formatShortDuration(item.durationSec)
                        : item.kind === 'image'
                          ? '정지 이미지'
                          : '—'}
                    </div>
                  </div>

                  {/* Bottom-center '+' hover button */}
                  <button
                    type="button"
                    disabled={isPlacing}
                    onClick={(e) => handlePlaceAtPlayhead(e, item)}
                    title="타임라인에 배치 (끼워 넣기 / 재생헤드 / 끝 선택)"
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-indigo-500/95 hover:bg-indigo-400 text-white flex items-center justify-center shadow opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer z-10"
                  >
                    {isPlacing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Plus className="w-3 h-3 stroke-[2.5]" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Toolbar:
          Leftmost: 가져오기 (text button, no bg/border)
          Next: List / Icon toggle
          Middle: Zoom slider with - and + buttons
          Rightmost: Delete button */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="h-7 px-2.5 border-t border-zinc-800 bg-zinc-950/70 flex items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {/* 가져오기 (leftmost, borderless & backgroundless text button) */}
          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportClick()}
            className="flex items-center gap-1 text-[11.5px] font-medium text-indigo-300 hover:text-indigo-200 disabled:opacity-40 bg-transparent border-0 cursor-pointer whitespace-nowrap transition"
            title="로컬 파일 가져오기 (이미지, 영상, 음성, 음악)"
          >
            {importing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ImportIcon className="w-3.5 h-3.5" />
            )}
            <span>가져오기</span>
          </button>

          <div className="w-px h-3.5 bg-zinc-800 shrink-0" />

          {/* List / Icon view toggle */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              title="목록 보기 (List)"
              className={`p-0.5 rounded bg-transparent border-0 cursor-pointer transition ${
                viewMode === 'list' ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('icon')}
              title="아이콘 보기 (Icon)"
              className={`p-0.5 rounded bg-transparent border-0 cursor-pointer transition ${
                viewMode === 'icon' ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="w-px h-3.5 bg-zinc-800 shrink-0" />

          {/* Zoom slider with - and + buttons */}
          <div className="flex items-center gap-1 shrink-0" title="보기 배율 설정">
            <button
              type="button"
              disabled={zoomLevel <= 1}
              onClick={() => setZoomLevel((z) => Math.max(1, z - 1))}
              className="p-0.5 text-zinc-400 hover:text-white disabled:opacity-30 bg-transparent border-0 cursor-pointer transition"
              aria-label="보기 배율 축소"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={zoomLevel}
              onChange={(e) => setZoomLevel(Number(e.target.value))}
              className="w-16 h-1 accent-indigo-400 cursor-pointer"
              aria-label="보기 배율"
            />
            <button
              type="button"
              disabled={zoomLevel >= 5}
              onClick={() => setZoomLevel((z) => Math.min(5, z + 1))}
              className="p-0.5 text-zinc-400 hover:text-white disabled:opacity-30 bg-transparent border-0 cursor-pointer transition"
              aria-label="보기 배율 확대"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Rightmost: Vector Edit (when 1 vector selected) + Delete button */}
        <div className="flex items-center gap-2.5 shrink-0">
          {selectedIds.length === 1 && (() => {
            const sel = allSources.find((s) => s.id === selectedIds[0]);
            if (!sel || !isVectorSource(sel)) return null;
            return (
              <button
                type="button"
                onClick={() => setEditingVectorItem(sel)}
                title="선택한 벡터 소스 편집"
                className="flex items-center gap-1 text-[11.5px] font-medium text-indigo-300 hover:text-indigo-200 bg-transparent border-0 cursor-pointer shrink-0 transition"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>편집</span>
              </button>
            );
          })()}
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => {
              const items = allSources.filter((s) => selectedIds.includes(s.id));
              duplicateSourcesByItems(items);
            }}
            title={
              selectedIds.length > 0
                ? `선택한 소스 ${selectedIds.length}개 복사 (Cmd/Ctrl+D)`
                : '복사할 소스를 선택하세요'
            }
            className="flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-indigo-300 disabled:opacity-30 bg-transparent border-0 cursor-pointer shrink-0 transition"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{selectedIds.length > 1 ? `복사(${selectedIds.length})` : '복사'}</span>
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => requestDeleteSources([...selectedIds])}
            title={
              selectedIds.length > 0
                ? `선택한 소스 ${selectedIds.length}개 삭제 (Delete / Backspace)`
                : '삭제할 소스를 선택하세요'
            }
            className="flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-rose-400 disabled:opacity-30 bg-transparent border-0 cursor-pointer shrink-0 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{selectedIds.length > 1 ? `삭제(${selectedIds.length})` : '삭제'}</span>
          </button>
        </div>
      </div>

      {/* Placement choice popover for '+' button */}
      {placeChoiceMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: `${Math.max(8, Math.min(placeChoiceMenu.x - 112, window.innerWidth - 232))}px`,
            top: `${Math.max(8, Math.min(placeChoiceMenu.y, window.innerHeight - 132))}px`,
          }}
          className="fixed z-[125] w-56 rounded-lg bg-zinc-900 border border-zinc-700/90 shadow-2xl py-1 text-xs text-zinc-200"
        >
          <div className="px-3 py-1 text-[10.5px] font-medium text-zinc-400 border-b border-zinc-800">
            배치 방식 선택
          </div>
          <button
            type="button"
            onClick={() => handleInsertAtPlayhead(placeChoiceMenu.item)}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 bg-transparent border-0 text-zinc-200 hover:bg-zinc-800/80 hover:text-amber-300 cursor-pointer"
            title="재생헤드 위치에 끼워 넣고 오른쪽 모든 트랙을 소스 길이만큼 뒤로 밀기"
          >
            <span className="flex items-center gap-2">
              <Plus className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>끼워 넣기 (Insert)</span>
            </span>
            <span className="text-[10px] font-mono text-zinc-400">
              {formatTimecode(useAppStore.getState().currentTimeSec)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              const targetItem = placeChoiceMenu.item;
              setPlaceChoiceMenu(null);
              void placeMediaSourceOnTimeline(targetItem, useAppStore.getState().currentTimeSec);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 bg-transparent border-0 text-zinc-200 hover:bg-zinc-800/80 hover:text-indigo-300 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <CornerDownRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>재생헤드 위치에 배치</span>
            </span>
            <span className="text-[10px] font-mono text-zinc-400">
              {formatTimecode(useAppStore.getState().currentTimeSec)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => handlePlaceAtEnd(placeChoiceMenu.item)}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 bg-transparent border-0 text-zinc-200 hover:bg-zinc-800/80 hover:text-indigo-300 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <FastForward className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>타임라인 끝에 자동 배치</span>
            </span>
          </button>
        </div>
      )}

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: `${Math.min(contextMenu.x, window.innerWidth - 190)}px`,
            top: `${Math.min(contextMenu.y, window.innerHeight - (contextMenu.item ? 300 : 60))}px`,
          }}
          className="fixed z-[120] w-48 rounded-lg bg-zinc-900 border border-zinc-700/90 shadow-2xl py-1 text-xs text-zinc-200"
        >
          {contextMenu.item ? (
            <>
              <button
                type="button"
                onClick={() => handleInsertAtPlayhead(contextMenu.item!)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-amber-300 cursor-pointer"
                title="재생헤드 위치에 끼워 넣고 오른쪽 모든 트랙을 소스 길이만큼 뒤로 밀기"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                <span>끼워 넣기 (Insert)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const item = contextMenu.item!;
                  setContextMenu(null);
                  void placeMediaSourceOnTimeline(item, useAppStore.getState().currentTimeSec);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-indigo-300 cursor-pointer"
              >
                <CornerDownRight className="w-3.5 h-3.5 text-indigo-400" />
                <span>재생헤드에 배치</span>
              </button>
              <button
                type="button"
                onClick={() => handlePlaceAtEnd(contextMenu.item!)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-indigo-300 cursor-pointer"
              >
                <FastForward className="w-3.5 h-3.5 text-zinc-400" />
                <span>타임라인 끝에 추가</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const item = contextMenu.item!;
                  setContextMenu(null);
                  if (item.kind === 'voice' || item.kind === 'music') {
                    toggleAudioAudition(item);
                  } else {
                    setPreviewItem(item);
                  }
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-white cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-zinc-400" />
                <span>
                  {contextMenu.item.kind === 'voice' || contextMenu.item.kind === 'music'
                    ? '미리듣기'
                    : '미리보기'}
                </span>
              </button>
              {selectedIds.length <= 1 && isVectorSource(contextMenu.item) && (
                <button
                  type="button"
                  onClick={() => {
                    const item = contextMenu.item!;
                    setContextMenu(null);
                    setEditingVectorItem(item);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-indigo-300 hover:text-indigo-200 cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5 text-indigo-400" />
                  <span>벡터 편집</span>
                </button>
              )}
              <div className="my-1 border-t border-zinc-800" />
              <button
                type="button"
                onClick={() => startRename(contextMenu.item!)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-white cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-zinc-400" />
                <span>이름 변경</span>
              </button>
              <button
                type="button"
                onClick={() => handleDuplicateSource(contextMenu.item!)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-white cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-zinc-400" />
                <span>
                  {selectedIds.includes(contextMenu.item.id) && selectedIds.length > 1
                    ? `복사 (${selectedIds.length}개)`
                    : '복사'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = contextMenu.item!.filePath;
                  setContextMenu(null);
                  void window.flowcut.showItemInFolder(p);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-zinc-200 hover:text-white cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                <span>폴더에서 보기</span>
              </button>
              <div className="my-1 border-t border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  void handleImportClick();
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-indigo-300 hover:text-indigo-200 cursor-pointer"
              >
                <ImportIcon className="w-3.5 h-3.5 text-indigo-400" />
                <span>파일 가져오기</span>
              </button>
              <div className="my-1 border-t border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  const item = contextMenu.item!;
                  const targets = selectedIds.includes(item.id)
                    ? [...selectedIds]
                    : [item.id];
                  setContextMenu(null);
                  requestDeleteSources(targets);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {selectedIds.includes(contextMenu.item.id) && selectedIds.length > 1
                    ? `삭제 (${selectedIds.length}개)`
                    : '삭제'}
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                void handleImportClick();
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 bg-transparent border-0 text-indigo-300 hover:text-indigo-200 cursor-pointer"
            >
              <ImportIcon className="w-3.5 h-3.5 text-indigo-400" />
              <span>파일 가져오기</span>
            </button>
          )}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmIds && deleteConfirmIds.length > 0 && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setDeleteConfirmIds(null);
          }}
          className="fixed inset-0 z-[130] bg-black/65 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl p-5 space-y-4"
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-white">소스 삭제 확인</h3>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {deleteConfirmItems.length === 1
                  ? `'${deleteConfirmItems[0].name}' 소스를 목록에서 삭제하시겠습니까?`
                  : `선택한 ${deleteConfirmItems.length}개의 소스를 목록에서 삭제하시겠습니까?`}
              </p>
              <p className="text-[11px] text-zinc-500">
                이미 타임라인에 배치된 클립은 유지됩니다.
              </p>
            </div>
            <div className="flex items-center justify-end gap-4 pt-1">
              <button
                type="button"
                onClick={() => setDeleteConfirmIds(null)}
                className="text-xs text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="text-xs font-semibold text-rose-400 hover:text-rose-300 bg-transparent border-0 cursor-pointer"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image / Video Preview Lightbox Modal */}
      {previewItem && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setPreviewItem(null);
          }}
          className="fixed inset-0 z-[130] bg-black/80 flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-2xl w-full rounded-xl bg-zinc-900 border border-zinc-700 overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="px-4 py-2.5 border-b border-zinc-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {renderKindIcon(previewItem.kind, 'w-4 h-4')}
                <span className="text-xs font-medium text-white truncate">
                  {previewItem.name}
                </span>
                {previewItem.durationSec ? (
                  <span className="text-[11px] text-zinc-400 font-mono">
                    {formatTimecode(previewItem.durationSec)}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[65vh]">
              {previewItem.kind === 'image' ? (
                <img
                  src={toMediaUrl(previewItem.filePath)}
                  alt={previewItem.name}
                  className="max-h-[65vh] max-w-full object-contain"
                />
              ) : (
                <video
                  src={toMediaUrl(previewItem.filePath)}
                  controls
                  autoPlay
                  className="max-h-[65vh] max-w-full"
                />
              )}
            </div>
            <div className="px-4 py-2.5 border-t border-zinc-800 flex items-center justify-end gap-4">
              {isVectorSource(previewItem) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = previewItem;
                    setPreviewItem(null);
                    setEditingVectorItem(target);
                  }}
                  className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 border-0 cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>편집</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = previewItem;
                  setPreviewItem(null);
                  void placeMediaSourceOnTimeline(target, useAppStore.getState().currentTimeSec);
                }}
                className="text-xs font-medium text-indigo-300 hover:text-indigo-200 bg-transparent border-0 cursor-pointer"
              >
                재생헤드 위치에 배치
              </button>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="text-xs text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Long-running Import Progress Modal (appears automatically after 3 seconds) */}
      {importProgress?.visible &&
        createPortal(
          <div
            className="theme-keep-dark fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}
          >
            <div
              className="w-full max-w-sm rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl space-y-3.5"
              style={{ backgroundColor: '#18181b', color: '#f4f4f5' }}
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-indigo-500/20 flex items-center justify-center shrink-0">
                  <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white">소스 가져오는 중...</div>
                  <div className="text-xs text-zinc-400 truncate" title={importProgress.fileName}>
                    {importProgress.fileName}
                    {importProgress.totalCount > 1
                      ? ` (${importProgress.currentIndex}/${importProgress.totalCount})`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-indigo-300 font-medium">{importProgress.stage}</span>
                  <span className="text-zinc-400 font-mono tabular-nums">
                    {importProgress.elapsedSec}초
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(10, Math.min(96, importProgress.stepPercent))}%` }}
                  />
                </div>
              </div>

              <div className="text-[11px] text-zinc-400 leading-relaxed">
                용량이 큰 파일은 변환 및 분석에 시간이 조금 더 걸릴 수 있습니다. 완료될 때까지 잠시만 기다려주세요.
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Vector Editor Modal */}
      {editingVectorItem && project && (
        <VectorEditorModal
          projectId={project.id}
          source={editingVectorItem}
          onClose={() => setEditingVectorItem(null)}
          onSaveOverwrite={({ filePath, vectorSvgPath }) => {
            updateMediaSourceFile(editingVectorItem.id, {
              filePath,
              vectorSvgPath,
              isVector: true,
            });
            setEditingVectorItem((prev) =>
              prev ? { ...prev, filePath, vectorSvgPath, isVector: true } : null,
            );
            setToast(`'${editingVectorItem.name}' 벡터 소스에 저장했습니다.`);
          }}
          onSaveAsNew={({ name, filePath, vectorSvgPath }) => {
            const newItem: MediaSourceItem = {
              id: uuidv4(),
              name,
              origin: 'user',
              kind: 'image',
              filePath,
              isVector: true,
              vectorSvgPath,
              durationSec: 5,
              hasAudio: false,
              createdAt: new Date().toISOString(),
            };
            addMediaSources([newItem]);
            setOriginTab('user');
            setSelectedIds([newItem.id]);
            setToast(`'${name}'을(를) 새 벡터 소스로 가져왔습니다.`);
          }}
        />
      )}
    </div>
  );
};
