import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { v4 as uuidv4 } from 'uuid';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Circle,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Grid,
  Group,
  Hand,
  HelpCircle,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minus,
  MousePointer2,
  Pentagon,
  Plus,
  Redo2,
  Save,
  SaveAll,
  Scissors,
  Slash,
  Square,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Unlock,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaSourceItem } from '../../shared/types';
import type {
  VectorBBox,
  VectorDocument,
  VectorNode,
  VectorStrokeStyle,
  VectorTool,
} from '../utils/vectorEditorTypes';
import {
  buildPolygonPoints,
  getCombinedBounds,
  getNodeLocalBounds,
  getNodeTransformCss,
  getNodeWorldBounds,
  measureTextSize,
  parseSvgToVectorDoc,
  rasterizeSvgStringToPngDataUrl,
  readSvgTextSafe,
  saveSvgTextSafe,
  serializeVectorDocToSvg,
  strokeStyleToDasharray,
  vectorizeTextNodeToPath,
} from '../utils/vectorSvgCodec';
import {
  alignSelectedNodes,
  applyStylePatchToNode,
  cloneNodeWithNewIds,
  groupSelectedNodes,
  makeClippingMaskFromSelection,
  releaseClippingMaskFromSelection,
  reorderSelectedNodes,
  ungroupSelectedNodes,
} from '../utils/vectorEditorOps';
import { VECTOR_RULER_SIZE, VectorCanvasRulers } from './VectorCanvasRulers';

interface VectorEditorModalProps {
  projectId: string;
  source: MediaSourceItem;
  onClose: () => void;
  onSaveOverwrite: (payload: { filePath: string; vectorSvgPath: string }) => void;
  onSaveAsNew: (payload: { name: string; filePath: string; vectorSvgPath: string }) => void;
}

const SWATCH_COLORS = [
  '#ffffff',
  '#000000',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#71717a',
];

const FONT_OPTIONS = [
  'Noto Sans KR, sans-serif',
  'Apple SD Gothic Neo, sans-serif',
  'Malgun Gothic, sans-serif',
  'Arial, sans-serif',
  'Georgia, serif',
  'Courier New, monospace',
];

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface DragInteraction {
  mode: 'pan' | 'move' | 'marquee' | 'resize' | 'rotate' | 'draw';
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  startPanX: number;
  startPanY: number;
  initialNodes: VectorNode[];
  initialBBox?: VectorBBox;
  handle?: ResizeHandle;
  drawTool?: Exclude<VectorTool, 'select' | 'hand' | 'text'>;
  moved?: boolean;
}

function renderSvgNodeElement(
  node: VectorNode,
  clipPrefix: string,
  onNodePointerDown?: (e: React.PointerEvent, node: VectorNode) => void,
  onNodeDoubleClick?: (e: React.MouseEvent, node: VectorNode) => void,
): React.ReactNode {
  if (!node.visible) return null;

  const tf = getNodeTransformCss(node);
  const dash = strokeStyleToDasharray(node.strokeStyle, node.strokeWidth);
  const commonProps = {
    transform: tf || undefined,
    opacity: node.opacity,
    fill: node.fill,
    stroke: node.stroke,
    strokeWidth: node.strokeWidth,
    strokeDasharray: dash,
    fillRule: node.fillRule,
    onPointerDown: onNodePointerDown
      ? (e: React.PointerEvent) => onNodePointerDown(e, node)
      : undefined,
    onDoubleClick: onNodeDoubleClick
      ? (e: React.MouseEvent) => onNodeDoubleClick(e, node)
      : undefined,
    style: {
      cursor: node.locked ? 'not-allowed' : undefined,
      pointerEvents: 'all' as const,
    },
  };

  switch (node.type) {
    case 'rect':
      return (
        <rect
          key={node.id}
          x={0}
          y={0}
          width={node.width}
          height={node.height}
          rx={node.rx}
          ry={node.rx}
          {...commonProps}
        />
      );
    case 'ellipse':
      return (
        <ellipse
          key={node.id}
          cx={node.width / 2}
          cy={node.height / 2}
          rx={node.width / 2}
          ry={node.height / 2}
          {...commonProps}
        />
      );
    case 'line':
      return (
        <line
          key={node.id}
          x1={0}
          y1={0}
          x2={node.x2}
          y2={node.y2}
          strokeLinecap="round"
          {...commonProps}
        />
      );
    case 'polygon':
      return (
        <polygon
          key={node.id}
          points={buildPolygonPoints(node.width, node.height, node.sides, node.isStar)}
          {...commonProps}
        />
      );
    case 'path':
      return <path key={node.id} d={node.d} {...commonProps} />;
    case 'text': {
      const lines = (node.text || '').split('\n');
      return (
        <text
          key={node.id}
          x={0}
          y={node.fontSize * 0.9}
          fontSize={node.fontSize}
          fontFamily={node.fontFamily}
          fontWeight={node.fontWeight}
          className="select-none"
          {...commonProps}
        >
          {lines.map((line, i) => (
            <tspan key={i} x={0} dy={i === 0 ? 0 : node.fontSize * 1.25}>
              {line || ' '}
            </tspan>
          ))}
        </text>
      );
    }
    case 'image':
      return (
        <image
          key={node.id}
          x={0}
          y={0}
          width={node.width}
          height={node.height}
          href={node.href}
          preserveAspectRatio="none"
          transform={tf || undefined}
          opacity={node.opacity}
          onPointerDown={commonProps.onPointerDown}
          onDoubleClick={commonProps.onDoubleClick}
        />
      );
    case 'group': {
      const clipId = node.clipMask ? `${clipPrefix}_${node.id.slice(0, 10)}` : undefined;
      return (
        <g
          key={node.id}
          transform={tf || undefined}
          opacity={node.opacity}
          clipPath={clipId ? `url(#${clipId})` : undefined}
          onPointerDown={commonProps.onPointerDown}
          onDoubleClick={commonProps.onDoubleClick}
        >
          {node.clipMask && clipId && (
            <defs>
              <clipPath id={clipId}>
                {renderSvgNodeElement(node.clipMask, `${clipPrefix}_m`)}
              </clipPath>
            </defs>
          )}
          {node.children.map((child) => renderSvgNodeElement(child, clipPrefix))}
        </g>
      );
    }
  }
}

export const VectorEditorModal: React.FC<VectorEditorModalProps> = ({
  projectId,
  source,
  onClose,
  onSaveOverwrite,
  onSaveAsNew,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRasterFallback, setIsRasterFallback] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [doc, setDoc] = useState<VectorDocument>({
    width: 1080,
    height: 1080,
    defsHtml: '',
    nodes: [],
  });
  const [history, setHistory] = useState<VectorNode[][]>([]);
  const [redoStack, setRedoStack] = useState<VectorNode[][]>([]);
  const [isDirty, setIsDirty] = useState(false);

  // Default tool is ALWAYS 'select' (개체 선택 도구)
  const [tool, setTool] = useState<VectorTool>('select');
  const [spacePressed, setSpacePressed] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<VectorNode[]>([]);

  // Default draw styling
  const [defaultFill, setDefaultFill] = useState('#6366f1');
  const [defaultStroke, setDefaultStroke] = useState('#ffffff');
  const [defaultStrokeWidth, setDefaultStrokeWidth] = useState(0);

  // Viewport transform: zoom + pan relative to viewport center
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 600 });
  const [zoom, setZoom] = useState(0.55);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showCheckerboard, setShowCheckerboard] = useState(false);
  const [canvasWInput, setCanvasWInput] = useState('1080');
  const [canvasHInput, setCanvasHInput] = useState('1080');
  const [lockCanvasRatio, setLockCanvasRatio] = useState(false);
  const canvasWInputRef = useRef<HTMLInputElement | null>(null);
  const [showCenterGuides, setShowCenterGuides] = useState(true);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);

  // Dragging & preview state
  const dragRef = useRef<DragInteraction | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<VectorBBox | null>(null);
  const [drawPreviewNode, setDrawPreviewNode] = useState<VectorNode | null>(null);

  // UI overlays & save flow
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showSaveAsDialog, setShowSaveAsDialog] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const showTempStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const t = setTimeout(() => setStatusMessage(null), 2600);
    return () => clearTimeout(t);
  }, [statusMessage]);

  // Measure viewport container
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setViewportSize({
        width: Math.max(100, rect.width - VECTOR_RULER_SIZE),
        height: Math.max(100, rect.height - VECTOR_RULER_SIZE),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitToArtboard = useCallback(
    (targetDoc?: VectorDocument) => {
      const d = targetDoc ?? doc;
      const availW = Math.max(120, viewportSize.width - 80);
      const availH = Math.max(120, viewportSize.height - 80);
      const nextZoom = Math.max(0.05, Math.min(8, Math.min(availW / d.width, availH / d.height)));
      setZoom(Number(nextZoom.toFixed(3)));
      setPan({ x: 0, y: 0 });
    },
    [doc, viewportSize.width, viewportSize.height],
  );

  useEffect(() => {
    setCanvasWInput(String(Math.round(doc.width)));
    setCanvasHInput(String(Math.round(doc.height)));
  }, [doc.width, doc.height]);

  const applyCanvasSize = useCallback(
    (rawW: number, rawH: number, refit = false) => {
      const nextW = Math.max(64, Math.min(8192, Math.round(rawW)));
      const nextH = Math.max(64, Math.min(8192, Math.round(rawH)));
      if (!Number.isFinite(nextW) || !Number.isFinite(nextH)) return;
      if (nextW === doc.width && nextH === doc.height) {
        setCanvasWInput(String(nextW));
        setCanvasHInput(String(nextH));
        return;
      }
      const nextDoc: VectorDocument = { ...doc, width: nextW, height: nextH };
      setDoc(nextDoc);
      setIsDirty(true);
      if (refit) {
        fitToArtboard(nextDoc);
      }
      showTempStatus(`캔버스 크기: ${nextW} × ${nextH}`);
    },
    [doc, fitToArtboard, showTempStatus],
  );

  const handleFitCanvasToContent = useCallback(() => {
    const bb = getCombinedBounds(doc.nodes);
    if (!bb || bb.width <= 0 || bb.height <= 0) return;
    const pad = Math.round(Math.max(24, Math.min(120, Math.max(bb.width, bb.height) * 0.08)));
    const nextW = Math.max(64, Math.min(8192, Math.ceil(bb.width + pad * 2)));
    const nextH = Math.max(64, Math.min(8192, Math.ceil(bb.height + pad * 2)));
    const cx = bb.x + bb.width / 2;
    const cy = bb.y + bb.height / 2;
    const shiftedNodes = doc.nodes.map((n) => ({ ...n, x: n.x - cx, y: n.y - cy }));
    setHistory((h) => [...h.slice(-49), doc.nodes]);
    setRedoStack([]);
    const nextDoc: VectorDocument = { ...doc, width: nextW, height: nextH, nodes: shiftedNodes };
    setDoc(nextDoc);
    setIsDirty(true);
    fitToArtboard(nextDoc);
    showTempStatus(`개체에 맞춤: ${nextW} × ${nextH}`);
  }, [doc, fitToArtboard, showTempStatus]);

  // Load SVG document on open
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        let loadedDoc: VectorDocument | null = null;
        const svgPath =
          source.vectorSvgPath ||
          (source.filePath.toLowerCase().endsWith('.svg') ? source.filePath : undefined);

        if (svgPath) {
          try {
            const rawSvg = await readSvgTextSafe(svgPath);
            if (rawSvg && rawSvg.includes('<svg')) {
              loadedDoc = parseSvgToVectorDoc(rawSvg);
            }
          } catch {
            // fallback to raster wrapper below
          }
        }

        const usedFallback = !loadedDoc;
        if (!loadedDoc) {
          const dataUrl = await window.flowcut.readImageDataUrl(source.filePath);
          const dims = await new Promise<{ w: number; h: number }>((resolve) => {
            const img = new Image();
            img.onload = () =>
              resolve({
                w: Math.min(1920, Math.max(256, img.naturalWidth || 1080)),
                h: Math.min(1920, Math.max(256, img.naturalHeight || 1080)),
              });
            img.onerror = () => resolve({ w: 1080, h: 1080 });
            img.src = dataUrl;
          });
          loadedDoc = {
            width: dims.w,
            height: dims.h,
            defsHtml: '',
            nodes: [
              {
                id: uuidv4(),
                type: 'image',
                name: source.name,
                visible: true,
                locked: false,
                x: -dims.w / 2,
                y: -dims.h / 2,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
                opacity: 1,
                fill: 'none',
                stroke: 'none',
                strokeWidth: 0,
                strokeStyle: 'solid',
                href: dataUrl,
                width: dims.w,
                height: dims.h,
              },
            ],
          };
        }

        if (!cancelled) {
          setDoc(loadedDoc);
          setIsRasterFallback(usedFallback);
          setBannerDismissed(false);
          setIsDirty(false);
          setHistory([]);
          setRedoStack([]);
          setSelectedIds([]);
          setTool('select');
          // Fit artboard after initial layout
          setTimeout(() => {
            if (!cancelled && loadedDoc) {
              const el = viewportRef.current;
              const vw = el ? Math.max(120, el.clientWidth - VECTOR_RULER_SIZE - 80) : 720;
              const vh = el ? Math.max(120, el.clientHeight - VECTOR_RULER_SIZE - 80) : 520;
              const z = Math.max(0.05, Math.min(4, Math.min(vw / loadedDoc.width, vh / loadedDoc.height)));
              setZoom(Number(z.toFixed(3)));
              setPan({ x: 0, y: 0 });
            }
          }, 20);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [source]);

  // History-aware node mutation (NEVER auto-saves!)
  const commitNodes = useCallback(
    (updater: (prev: VectorNode[]) => VectorNode[], pushHistory = true) => {
      setDoc((prevDoc) => {
        const nextNodes = updater(prevDoc.nodes);
        if (nextNodes === prevDoc.nodes) return prevDoc;
        if (pushHistory) {
          setHistory((h) => [...h.slice(-49), prevDoc.nodes]);
          setRedoStack([]);
        }
        setIsDirty(true);
        return { ...prevDoc, nodes: nextNodes };
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setDoc((cur) => {
        setRedoStack((r) => [...r.slice(-49), cur.nodes]);
        return { ...cur, nodes: previous };
      });
      setIsDirty(true);
      return h.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setDoc((cur) => {
        setHistory((h) => [...h.slice(-49), cur.nodes]);
        return { ...cur, nodes: next };
      });
      setIsDirty(true);
      return r.slice(0, -1);
    });
  }, []);

  const selectedNodes = useMemo(
    () => doc.nodes.filter((n) => selectedIds.includes(n.id)),
    [doc.nodes, selectedIds],
  );

  const selectionBBox = useMemo(() => getCombinedBounds(selectedNodes), [selectedNodes]);

  const singleSelected = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const canGroup = selectedNodes.length >= 2;
  const canUngroup = selectedNodes.some((n) => n.type === 'group' && !n.clipMask);
  const canMakeClip = selectedNodes.length >= 2;
  const canReleaseClip = selectedNodes.some((n) => n.type === 'group' && Boolean(n.clipMask));
  const hasSelectedText = selectedNodes.some((n) => n.type === 'text');

  // Viewport zoom helpers
  const zoomBy = useCallback((factor: number) => {
    setZoom((z) => Number(Math.max(0.05, Math.min(16, z * factor)).toFixed(3)));
  }, []);

  const fitToSelection = useCallback(() => {
    if (!selectionBBox) {
      fitToArtboard();
      return;
    }
    const availW = Math.max(120, viewportSize.width - 96);
    const availH = Math.max(120, viewportSize.height - 96);
    const nextZoom = Math.max(
      0.05,
      Math.min(16, Math.min(availW / selectionBBox.width, availH / selectionBBox.height)),
    );
    const cx = selectionBBox.x + selectionBBox.width / 2;
    const cy = selectionBBox.y + selectionBBox.height / 2;
    setZoom(Number(nextZoom.toFixed(3)));
    setPan({ x: -cx * nextZoom, y: -cy * nextZoom });
  }, [selectionBBox, viewportSize.width, viewportSize.height, fitToArtboard]);

  const centerCanvas = useCallback(() => {
    setPan({ x: 0, y: 0 });
  }, []);

  // Coordinate conversions
  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const el = viewportRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      const sx = clientX - rect.left - VECTOR_RULER_SIZE;
      const sy = clientY - rect.top - VECTOR_RULER_SIZE;
      const wx = (sx - viewportSize.width / 2 - pan.x) / zoom;
      const wy = (sy - viewportSize.height / 2 - pan.y) / zoom;
      return { x: wx, y: wy };
    },
    [viewportSize.width, viewportSize.height, pan.x, pan.y, zoom],
  );

  // Actions: Group, Ungroup, Clipping Mask, Vectorize Text, Delete, Duplicate
  const handleGroup = useCallback(() => {
    const res = groupSelectedNodes(doc.nodes, selectedIds);
    if (!res) return;
    commitNodes(() => res.nodes);
    setSelectedIds(res.newSelectedIds);
    showTempStatus('선택한 개체를 그룹으로 묶었습니다.');
  }, [doc.nodes, selectedIds, commitNodes, showTempStatus]);

  const handleUngroup = useCallback(() => {
    const res = ungroupSelectedNodes(doc.nodes, selectedIds);
    if (!res) return;
    commitNodes(() => res.nodes);
    setSelectedIds(res.newSelectedIds);
    showTempStatus('그룹을 해제했습니다.');
  }, [doc.nodes, selectedIds, commitNodes, showTempStatus]);

  const handleMakeClip = useCallback(() => {
    const res = makeClippingMaskFromSelection(doc.nodes, selectedIds);
    if (!res) return;
    commitNodes(() => res.nodes);
    setSelectedIds(res.newSelectedIds);
    showTempStatus('최상위 개체로 클리핑 마스크를 설정했습니다.');
  }, [doc.nodes, selectedIds, commitNodes, showTempStatus]);

  const handleReleaseClip = useCallback(() => {
    const res = releaseClippingMaskFromSelection(doc.nodes, selectedIds);
    if (!res) return;
    commitNodes(() => res.nodes);
    setSelectedIds(res.newSelectedIds);
    showTempStatus('클리핑 마스크를 해제했습니다.');
  }, [doc.nodes, selectedIds, commitNodes, showTempStatus]);

  const handleVectorizeText = useCallback(() => {
    const textTargets = selectedNodes.filter((n) => n.type === 'text');
    if (textTargets.length === 0) return;
    try {
      const idMap = new Map<string, VectorNode>();
      for (const tn of textTargets) {
        if (tn.type === 'text') {
          idMap.set(tn.id, vectorizeTextNodeToPath(tn));
        }
      }
      commitNodes((prev) => prev.map((n) => idMap.get(n.id) ?? n));
      setSelectedIds(Array.from(idMap.values()).map((n) => n.id));
      showTempStatus(`글자 ${textTargets.length}개를 외곽선 벡터 패스로 변환했습니다.`);
    } catch (err) {
      showTempStatus(`외곽선 변환 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [selectedNodes, commitNodes, showTempStatus]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    commitNodes((prev) => prev.filter((n) => !selSet.has(n.id) || n.locked));
    setSelectedIds([]);
  }, [selectedIds, commitNodes]);

  const handleDuplicateSelected = useCallback(() => {
    if (selectedNodes.length === 0) return;
    const copies = selectedNodes.map((n) => cloneNodeWithNewIds(n, 24, 24));
    commitNodes((prev) => [...prev, ...copies]);
    setSelectedIds(copies.map((c) => c.id));
  }, [selectedNodes, commitNodes]);

  // Save & Save As
  const performSaveOverwrite = useCallback(async (): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    try {
      const svgText = serializeVectorDocToSvg(doc);
      const pngDataUrl = await rasterizeSvgStringToPngDataUrl(svgText, doc.width, doc.height, 2160);
      const base = source.name
        .replace(/\.(svg|eps|ai|png|jpg|jpeg|webp)$/i, '')
        .replace(/[<>:"/\\|?*]/g, '_');
      const ts = Date.now();
      const [svgPath, pngPath] = await Promise.all([
        saveSvgTextSafe(projectId, `${base}_${ts}.svg`, svgText),
        window.flowcut.saveDataUrlAsset({
          projectId,
          subdir: 'assets/scenes',
          filename: `${base}_${ts}.png`,
          dataUrl: pngDataUrl,
        }),
      ]);
      onSaveOverwrite({ filePath: pngPath, vectorSvgPath: svgPath });
      setIsDirty(false);
      showTempStatus('소스에 저장했습니다.');
      return true;
    } catch (err) {
      showTempStatus(`저장 실패: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setSaving(false);
    }
  }, [saving, doc, source.name, projectId, onSaveOverwrite, showTempStatus]);

  const openSaveAsPrompt = useCallback(() => {
    const base = source.name.replace(/\.(svg|eps|ai|png)$/i, '');
    setSaveAsName(`${base}_편집.svg`);
    setShowSaveAsDialog(true);
  }, [source.name]);

  const performSaveAsNew = useCallback(async () => {
    const trimmed = saveAsName.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const finalName = /\.svg$/i.test(trimmed) ? trimmed : `${trimmed}.svg`;
      const svgText = serializeVectorDocToSvg(doc);
      const pngDataUrl = await rasterizeSvgStringToPngDataUrl(svgText, doc.width, doc.height, 2160);
      const safeBase = finalName.replace(/\.svg$/i, '').replace(/[<>:"/\\|?*]/g, '_');
      const ts = Date.now();
      const [svgPath, pngPath] = await Promise.all([
        saveSvgTextSafe(projectId, `${safeBase}_${ts}.svg`, svgText),
        window.flowcut.saveDataUrlAsset({
          projectId,
          subdir: 'assets/scenes',
          filename: `${safeBase}_${ts}.png`,
          dataUrl: pngDataUrl,
        }),
      ]);
      onSaveAsNew({ name: finalName, filePath: pngPath, vectorSvgPath: svgPath });
      setShowSaveAsDialog(false);
      setIsDirty(false);
      showTempStatus(`'${finalName}'(으)로 새 소스를 추가했습니다.`);
    } catch (err) {
      showTempStatus(`다른 이름으로 저장 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  }, [saveAsName, saving, doc, projectId, onSaveAsNew, showTempStatus]);

  const requestClose = useCallback(() => {
    if (isDirty) {
      setShowCloseConfirm(true);
    } else {
      onClose();
    }
  }, [isDirty, onClose]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showSaveAsDialog || showCloseConfirm) {
        if (e.key === 'Escape') {
          setShowSaveAsDialog(false);
          setShowCloseConfirm(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;

      // Save / Save As always work
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) openSaveAsPrompt();
        else void performSaveOverwrite();
        return;
      }

      if (isEditingInput) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (selectedIds.length > 0) {
          setSelectedIds([]);
        } else {
          requestClose();
        }
        return;
      }

      // Undo / Redo
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Select All
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(doc.nodes.filter((n) => n.visible && !n.locked).map((n) => n.id));
        return;
      }

      // Copy / Paste / Duplicate
      if (mod && e.key.toLowerCase() === 'c' && selectedNodes.length > 0) {
        e.preventDefault();
        setClipboard(selectedNodes.map((n) => cloneNodeWithNewIds(n, 0, 0)));
        showTempStatus(`${selectedNodes.length}개 개체를 복사했습니다.`);
        return;
      }
      if (mod && e.key.toLowerCase() === 'v' && clipboard.length > 0) {
        e.preventDefault();
        const pasted = clipboard.map((n) => cloneNodeWithNewIds(n, 24, 24));
        commitNodes((prev) => [...prev, ...pasted]);
        setSelectedIds(pasted.map((p) => p.id));
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      // Group / Ungroup
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) handleUngroup();
        else handleGroup();
        return;
      }

      // Clipping Mask (Cmd/Ctrl+7, Cmd/Ctrl+Alt+7)
      if (mod && e.key === '7') {
        e.preventDefault();
        if (e.altKey || e.shiftKey) handleReleaseClip();
        else handleMakeClip();
        return;
      }

      // Delete
      if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      // Arrow nudge
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && selectedIds.length > 0) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const selSet = new Set(selectedIds);
        commitNodes((prev) =>
          prev.map((n) => (selSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
        );
        return;
      }

      // View shortcuts: -, +/=, \, Shift+\, Home
      if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomBy(1 / 1.2);
        return;
      }
      if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomBy(1.2);
        return;
      }
      if (e.code === 'Backslash' || e.key === '\\' || e.key === '|') {
        e.preventDefault();
        if (e.shiftKey || e.key === '|') {
          fitToSelection();
        } else {
          fitToArtboard();
        }
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        centerCanvas();
        return;
      }

      // Tool shortcuts
      if (!mod) {
        const k = e.key.toLowerCase();
        if (k === 'v') setTool('select');
        else if (k === 'h') setTool('hand');
        else if (k === 'r') setTool('rect');
        else if (k === 'o') setTool('ellipse');
        else if (k === 'l') setTool('line');
        else if (k === 'p') setTool('polygon');
        else if (k === 't') setTool('text');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [
    showSaveAsDialog,
    showCloseConfirm,
    selectedIds,
    selectedNodes,
    clipboard,
    doc.nodes,
    openSaveAsPrompt,
    performSaveOverwrite,
    requestClose,
    handleUndo,
    handleRedo,
    handleDuplicateSelected,
    handleGroup,
    handleUngroup,
    handleMakeClip,
    handleReleaseClip,
    handleDeleteSelected,
    commitNodes,
    zoomBy,
    fitToSelection,
    fitToArtboard,
    centerCanvas,
    showTempStatus,
  ]);

  // Wheel handler: Shift + Wheel = Zoom toward pointer; regular Wheel = Pan
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const factor = delta < 0 ? 1.12 : 1 / 1.12;
        const el = viewportRef.current;
        if (!el) {
          zoomBy(factor);
          return;
        }
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left - VECTOR_RULER_SIZE;
        const sy = e.clientY - rect.top - VECTOR_RULER_SIZE;
        const worldBeforeX = (sx - viewportSize.width / 2 - pan.x) / zoom;
        const worldBeforeY = (sy - viewportSize.height / 2 - pan.y) / zoom;
        const nextZoom = Number(Math.max(0.05, Math.min(16, zoom * factor)).toFixed(3));
        const nextPanX = sx - viewportSize.width / 2 - worldBeforeX * nextZoom;
        const nextPanY = sy - viewportSize.height / 2 - worldBeforeY * nextZoom;
        setZoom(nextZoom);
        setPan({ x: nextPanX, y: nextPanY });
      } else {
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
      }
    },
    [viewportSize.width, viewportSize.height, pan.x, pan.y, zoom, zoomBy],
  );

  // Canvas pointer interactions
  const handleNodePointerDown = useCallback(
    (e: React.PointerEvent, node: VectorNode) => {
      if (e.button !== 0) return;
      if (tool !== 'select' || spacePressed) return;
      e.stopPropagation();
      if (node.locked) return;

      const world = clientToWorld(e.clientX, e.clientY);
      let nextSelected = selectedIds;
      if (e.shiftKey) {
        nextSelected = selectedIds.includes(node.id)
          ? selectedIds.filter((id) => id !== node.id)
          : [...selectedIds, node.id];
        setSelectedIds(nextSelected);
      } else if (!selectedIds.includes(node.id)) {
        nextSelected = [node.id];
        setSelectedIds(nextSelected);
      }

      dragRef.current = {
        mode: 'move',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startPanX: pan.x,
        startPanY: pan.y,
        initialNodes: doc.nodes,
        moved: false,
      };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    },
    [tool, spacePressed, clientToWorld, selectedIds, pan.x, pan.y, doc.nodes],
  );

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const world = clientToWorld(e.clientX, e.clientY);

      // Middle mouse or Hand tool or Spacebar => Pan
      if (e.button === 1 || tool === 'hand' || spacePressed) {
        e.preventDefault();
        dragRef.current = {
          mode: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX: world.x,
          startWorldY: world.y,
          startPanX: pan.x,
          startPanY: pan.y,
          initialNodes: doc.nodes,
        };
        return;
      }

      if (e.button !== 0) return;

      if (tool === 'select') {
        if (!e.shiftKey) setSelectedIds([]);
        dragRef.current = {
          mode: 'marquee',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX: world.x,
          startWorldY: world.y,
          startPanX: pan.x,
          startPanY: pan.y,
          initialNodes: doc.nodes,
        };
        setMarqueeRect({ x: world.x, y: world.y, width: 0, height: 0 });
        return;
      }

      if (tool === 'text') {
        const fontSize = 64;
        const fontFamily = FONT_OPTIONS[0];
        const text = '새 텍스트';
        const measured = measureTextSize(text, fontSize, fontFamily, 'bold');
        const newNode: VectorNode = {
          id: uuidv4(),
          type: 'text',
          name: '텍스트',
          visible: true,
          locked: false,
          x: world.x - measured.width / 2,
          y: world.y - measured.height / 2,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          opacity: 1,
          fill: defaultFill === 'none' ? '#ffffff' : defaultFill,
          stroke: defaultStrokeWidth > 0 ? defaultStroke : 'none',
          strokeWidth: defaultStrokeWidth,
          strokeStyle: 'solid',
          text,
          fontSize,
          fontFamily,
          fontWeight: 'bold',
          width: measured.width,
          height: measured.height,
        };
        commitNodes((prev) => [...prev, newNode]);
        setSelectedIds([newNode.id]);
        setTool('select');
        setTimeout(() => {
          textInputRef.current?.focus();
          textInputRef.current?.select();
        }, 30);
        return;
      }

      // Shape drawing tools: rect, ellipse, line, polygon
      dragRef.current = {
        mode: 'draw',
        drawTool: tool,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startPanX: pan.x,
        startPanY: pan.y,
        initialNodes: doc.nodes,
        moved: false,
      };
    },
    [
      clientToWorld,
      tool,
      spacePressed,
      pan.x,
      pan.y,
      doc.nodes,
      defaultFill,
      defaultStroke,
      defaultStrokeWidth,
      commitNodes,
    ],
  );

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent, handle: ResizeHandle) => {
      e.stopPropagation();
      if (!selectionBBox) return;
      const world = clientToWorld(e.clientX, e.clientY);
      dragRef.current = {
        mode: 'resize',
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startPanX: pan.x,
        startPanY: pan.y,
        initialNodes: doc.nodes,
        initialBBox: selectionBBox,
        moved: false,
      };
    },
    [selectionBBox, clientToWorld, pan.x, pan.y, doc.nodes],
  );

  const handleRotatePointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      if (!selectionBBox) return;
      const world = clientToWorld(e.clientX, e.clientY);
      dragRef.current = {
        mode: 'rotate',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startPanX: pan.x,
        startPanY: pan.y,
        initialNodes: doc.nodes,
        initialBBox: selectionBBox,
        moved: false,
      };
    },
    [selectionBBox, clientToWorld, pan.x, pan.y, doc.nodes],
  );

  const handleViewportPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const world = clientToWorld(e.clientX, e.clientY);
      setCursorWorld(world);

      const drag = dragRef.current;
      if (!drag) return;

      if (drag.mode === 'pan') {
        const dx = e.clientX - drag.startClientX;
        const dy = e.clientY - drag.startClientY;
        setPan({ x: drag.startPanX + dx, y: drag.startPanY + dy });
        return;
      }

      if (drag.mode === 'marquee') {
        const x = Math.min(drag.startWorldX, world.x);
        const y = Math.min(drag.startWorldY, world.y);
        const w = Math.abs(world.x - drag.startWorldX);
        const h = Math.abs(world.y - drag.startWorldY);
        setMarqueeRect({ x, y, width: w, height: h });
        return;
      }

      if (drag.mode === 'move') {
        const dx = world.x - drag.startWorldX;
        const dy = world.y - drag.startWorldY;
        if (Math.hypot(dx, dy) > 0.5) drag.moved = true;
        const selSet = new Set(selectedIds);
        setDoc((prev) => ({
          ...prev,
          nodes: drag.initialNodes.map((n) =>
            selSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n,
          ),
        }));
        return;
      }

      if (drag.mode === 'resize' && drag.initialBBox && drag.handle) {
        const bb = drag.initialBBox;
        const dx = world.x - drag.startWorldX;
        const dy = world.y - drag.startWorldY;
        if (Math.hypot(dx, dy) > 0.5) drag.moved = true;

        let newX = bb.x;
        let newY = bb.y;
        let newW = bb.width;
        let newH = bb.height;
        const h = drag.handle;
        const isCorner = h.length === 2;

        if (h.includes('e')) newW = Math.max(8, bb.width + dx);
        if (h.includes('s')) newH = Math.max(8, bb.height + dy);
        if (h.includes('w')) {
          newW = Math.max(8, bb.width - dx);
          newX = bb.x + (bb.width - newW);
        }
        if (h.includes('n')) {
          newH = Math.max(8, bb.height - dy);
          newY = bb.y + (bb.height - newH);
        }

        // Corner handles preserve aspect ratio by default; hold Shift to resize freely
        const keepAspect = isCorner ? !e.shiftKey : e.shiftKey;
        if (keepAspect && bb.width > 0 && bb.height > 0) {
          const minRatio = Math.max(8 / bb.width, 8 / bb.height);
          const rx = newW / bb.width;
          const ry = newH / bb.height;
          const dominant = Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry;
          const ratio = Math.max(minRatio, dominant);
          newW = bb.width * ratio;
          newH = bb.height * ratio;
          if (h.includes('w')) newX = bb.x + (bb.width - newW);
          if (h.includes('n')) newY = bb.y + (bb.height - newH);
        }

        const sx = newW / Math.max(1, bb.width);
        const sy = newH / Math.max(1, bb.height);
        const selSet = new Set(selectedIds);

        setDoc((prev) => ({
          ...prev,
          nodes: drag.initialNodes.map((n) => {
            if (!selSet.has(n.id) || n.locked) return n;
            const nb = getNodeWorldBounds(n);
            const relX = nb.x - bb.x;
            const relY = nb.y - bb.y;
            const targetX = newX + relX * sx;
            const targetY = newY + relY * sy;
            const deltaX = targetX - nb.x;
            const deltaY = targetY - nb.y;

            // For rect/ellipse/polygon with no rotation and single selection, resize width/height directly for crisp rx/stroke
            if (
              selectedIds.length === 1 &&
              n.rotation === 0 &&
              (n.type === 'rect' || n.type === 'ellipse' || n.type === 'polygon' || n.type === 'image')
            ) {
              return {
                ...n,
                x: n.x + deltaX,
                y: n.y + deltaY,
                width: Math.max(4, n.width * sx),
                height: Math.max(4, n.height * sy),
              };
            }
            return {
              ...n,
              x: n.x + deltaX,
              y: n.y + deltaY,
              scaleX: n.scaleX * sx,
              scaleY: n.scaleY * sy,
            };
          }),
        }));
        return;
      }

      if (drag.mode === 'rotate' && drag.initialBBox) {
        const cx = drag.initialBBox.x + drag.initialBBox.width / 2;
        const cy = drag.initialBBox.y + drag.initialBBox.height / 2;
        const startAng = Math.atan2(drag.startWorldY - cy, drag.startWorldX - cx);
        const curAng = Math.atan2(world.y - cy, world.x - cx);
        let deg = ((curAng - startAng) * 180) / Math.PI;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        drag.moved = true;
        const selSet = new Set(selectedIds);
        setDoc((prev) => ({
          ...prev,
          nodes: drag.initialNodes.map((n) =>
            selSet.has(n.id) && !n.locked ? { ...n, rotation: Math.round((n.rotation + deg) * 10) / 10 } : n,
          ),
        }));
        return;
      }

      if (drag.mode === 'draw' && drag.drawTool) {
        let dx = world.x - drag.startWorldX;
        let dy = world.y - drag.startWorldY;
        if (Math.hypot(dx, dy) > 2) drag.moved = true;

        if (drag.drawTool === 'line') {
          if (e.shiftKey) {
            const ang = Math.atan2(dy, dx);
            const snapped = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(dx, dy);
            dx = Math.cos(snapped) * len;
            dy = Math.sin(snapped) * len;
          }
          setDrawPreviewNode({
            id: '__preview__',
            type: 'line',
            name: '선',
            visible: true,
            locked: false,
            x: drag.startWorldX,
            y: drag.startWorldY,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            opacity: 1,
            fill: 'none',
            stroke: defaultStroke === 'none' ? '#ffffff' : defaultStroke,
            strokeWidth: Math.max(4, defaultStrokeWidth || 6),
            strokeStyle: 'solid',
            x2: dx,
            y2: dy,
          });
          return;
        }

        if (e.shiftKey) {
          const size = Math.max(Math.abs(dx), Math.abs(dy));
          dx = Math.sign(dx || 1) * size;
          dy = Math.sign(dy || 1) * size;
        }
        const x = dx >= 0 ? drag.startWorldX : drag.startWorldX + dx;
        const y = dy >= 0 ? drag.startWorldY : drag.startWorldY + dy;
        const w = Math.max(4, Math.abs(dx));
        const h = Math.max(4, Math.abs(dy));

        const common = {
          id: '__preview__',
          visible: true,
          locked: false,
          x,
          y,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          opacity: 1,
          fill: defaultFill,
          stroke: defaultStrokeWidth > 0 ? defaultStroke : 'none',
          strokeWidth: defaultStrokeWidth,
          strokeStyle: 'solid' as const,
        };

        if (drag.drawTool === 'rect') {
          setDrawPreviewNode({ ...common, type: 'rect', name: '사각형', width: w, height: h, rx: 0 });
        } else if (drag.drawTool === 'ellipse') {
          setDrawPreviewNode({ ...common, type: 'ellipse', name: '원', width: w, height: h });
        } else if (drag.drawTool === 'polygon') {
          setDrawPreviewNode({
            ...common,
            type: 'polygon',
            name: '다각형',
            width: w,
            height: h,
            sides: 5,
            isStar: false,
          });
        }
      }
    },
    [clientToWorld, selectedIds, defaultFill, defaultStroke, defaultStrokeWidth],
  );

  const handleViewportPointerUp = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;

    if (drag.mode === 'marquee' && marqueeRect) {
      if (marqueeRect.width > 3 || marqueeRect.height > 3) {
        const hitIds = doc.nodes
          .filter((n) => {
            if (!n.visible || n.locked) return false;
            const b = getNodeWorldBounds(n);
            return !(
              b.x + b.width < marqueeRect.x ||
              b.x > marqueeRect.x + marqueeRect.width ||
              b.y + b.height < marqueeRect.y ||
              b.y > marqueeRect.y + marqueeRect.height
            );
          })
          .map((n) => n.id);
        setSelectedIds(hitIds);
      }
      setMarqueeRect(null);
      return;
    }

    if ((drag.mode === 'move' || drag.mode === 'resize' || drag.mode === 'rotate') && drag.moved) {
      setHistory((h) => [...h.slice(-49), drag.initialNodes]);
      setRedoStack([]);
      setIsDirty(true);
      return;
    }

    if (drag.mode === 'draw' && drag.drawTool) {
      let created: VectorNode | null = null;
      if (drawPreviewNode && drag.moved) {
        created = { ...drawPreviewNode, id: uuidv4() };
      } else {
        // Click without drag => create default 220x220 shape centered at click
        const size = 220;
        const common = {
          id: uuidv4(),
          visible: true,
          locked: false,
          x: drag.startWorldX - size / 2,
          y: drag.startWorldY - size / 2,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          opacity: 1,
          fill: defaultFill,
          stroke: defaultStrokeWidth > 0 ? defaultStroke : 'none',
          strokeWidth: defaultStrokeWidth,
          strokeStyle: 'solid' as const,
        };
        if (drag.drawTool === 'rect') {
          created = { ...common, type: 'rect', name: '사각형', width: size, height: size, rx: 0 };
        } else if (drag.drawTool === 'ellipse') {
          created = { ...common, type: 'ellipse', name: '원', width: size, height: size };
        } else if (drag.drawTool === 'polygon') {
          created = {
            ...common,
            type: 'polygon',
            name: '다각형',
            width: size,
            height: size,
            sides: 5,
            isStar: false,
          };
        } else if (drag.drawTool === 'line') {
          created = {
            ...common,
            type: 'line',
            name: '선',
            fill: 'none',
            stroke: defaultStroke === 'none' ? '#ffffff' : defaultStroke,
            strokeWidth: Math.max(4, defaultStrokeWidth || 6),
            x: drag.startWorldX - 110,
            y: drag.startWorldY,
            x2: 220,
            y2: 0,
          };
        }
      }
      setDrawPreviewNode(null);
      if (created) {
        commitNodes((prev) => [...prev, created!]);
        setSelectedIds([created.id]);
        setTool('select');
      }
    }
  }, [
    marqueeRect,
    doc.nodes,
    drawPreviewNode,
    defaultFill,
    defaultStroke,
    defaultStrokeWidth,
    commitNodes,
  ]);

  // Style property updaters (apply to all selected nodes)
  const updateSelectedStyle = useCallback(
    (patch: Partial<Pick<VectorNode, 'fill' | 'stroke' | 'strokeWidth' | 'strokeStyle' | 'opacity'>>) => {
      if (patch.fill !== undefined) setDefaultFill(patch.fill);
      if (patch.stroke !== undefined) setDefaultStroke(patch.stroke);
      if (patch.strokeWidth !== undefined) setDefaultStrokeWidth(patch.strokeWidth);
      if (selectedIds.length === 0) return;
      const selSet = new Set(selectedIds);
      commitNodes((prev) =>
        prev.map((n) => (selSet.has(n.id) ? applyStylePatchToNode(n, patch) : n)),
      );
    },
    [selectedIds, commitNodes],
  );

  const updateSingleNode = useCallback(
    (updater: (node: VectorNode) => VectorNode) => {
      if (!singleSelected) return;
      commitNodes((prev) => prev.map((n) => (n.id === singleSelected.id ? updater(n) : n)));
    },
    [singleSelected, commitNodes],
  );

  // Determine current displayed fill/stroke from selection or defaults
  const activeFill = singleSelected
    ? singleSelected.type === 'group' && singleSelected.children[0]
      ? singleSelected.children[0].fill
      : singleSelected.fill
    : selectedNodes[0]?.fill ?? defaultFill;
  const activeStroke = singleSelected
    ? singleSelected.type === 'group' && singleSelected.children[0]
      ? singleSelected.children[0].stroke
      : singleSelected.stroke
    : selectedNodes[0]?.stroke ?? defaultStroke;
  const activeStrokeWidth = singleSelected
    ? singleSelected.type === 'group' && singleSelected.children[0]
      ? singleSelected.children[0].strokeWidth
      : singleSelected.strokeWidth
    : selectedNodes[0]?.strokeWidth ?? defaultStrokeWidth;
  const activeStrokeStyle: VectorStrokeStyle = singleSelected?.strokeStyle ?? 'solid';
  const activeOpacity = singleSelected?.opacity ?? selectedNodes[0]?.opacity ?? 1;

  const toolCursor =
    tool === 'hand' || spacePressed
      ? 'grab'
      : tool === 'select'
        ? 'default'
        : tool === 'text'
          ? 'text'
          : 'crosshair';

  // Screen position of artboard center (0, 0)
  const originScreenX = viewportSize.width / 2 + pan.x;
  const originScreenY = viewportSize.height / 2 + pan.y;

  const resizeHandles: Array<{ id: ResizeHandle; x: number; y: number; cursor: string }> =
    selectionBBox
      ? [
          { id: 'nw', x: selectionBBox.x, y: selectionBBox.y, cursor: 'nwse-resize' },
          {
            id: 'n',
            x: selectionBBox.x + selectionBBox.width / 2,
            y: selectionBBox.y,
            cursor: 'ns-resize',
          },
          {
            id: 'ne',
            x: selectionBBox.x + selectionBBox.width,
            y: selectionBBox.y,
            cursor: 'nesw-resize',
          },
          {
            id: 'e',
            x: selectionBBox.x + selectionBBox.width,
            y: selectionBBox.y + selectionBBox.height / 2,
            cursor: 'ew-resize',
          },
          {
            id: 'se',
            x: selectionBBox.x + selectionBBox.width,
            y: selectionBBox.y + selectionBBox.height,
            cursor: 'nwse-resize',
          },
          {
            id: 's',
            x: selectionBBox.x + selectionBBox.width / 2,
            y: selectionBBox.y + selectionBBox.height,
            cursor: 'ns-resize',
          },
          {
            id: 'sw',
            x: selectionBBox.x,
            y: selectionBBox.y + selectionBBox.height,
            cursor: 'nesw-resize',
          },
          {
            id: 'w',
            x: selectionBBox.x,
            y: selectionBBox.y + selectionBBox.height / 2,
            cursor: 'ew-resize',
          },
        ]
      : [];

  return createPortal(
    <div
      onClick={(e) => e.stopPropagation()}
      className="app-no-drag fixed inset-0 z-[150] bg-black/80 backdrop-blur-sm flex items-center justify-center pt-9 px-4 pb-4 select-none"
    >
      <div className="app-no-drag w-full h-full max-w-[1600px] rounded-xl bg-zinc-950 border border-zinc-700/90 shadow-2xl flex flex-col overflow-hidden text-zinc-100">
        {/* Top Header Bar */}
        <div className="app-no-drag h-11 px-3 border-b border-zinc-800 bg-zinc-900/95 flex items-center justify-between gap-2 shrink-0">
          {/* Left: Title + Dirty badge + Undo/Redo */}
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold uppercase tracking-wide shrink-0">
              벡터 편집기
            </span>
            <span className="text-xs font-semibold text-white truncate max-w-[220px]">
              {source.name}
            </span>
            {isDirty && (
              <span
                className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-medium shrink-0"
                title="저장되지 않은 변경사항이 있습니다"
              >
                수정됨
              </span>
            )}
            <div className="w-px h-4 bg-zinc-800 mx-1 shrink-0" />
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              title="실행 취소 (Cmd/Ctrl+Z)"
              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 bg-transparent border-0 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="다시 실행 (Cmd/Ctrl+Shift+Z)"
              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 bg-transparent border-0 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Center: Quick Vector Actions (Group, Clip, Text Outline) & Zoom */}
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              disabled={!canGroup}
              onClick={handleGroup}
              title="그룹 (Cmd/Ctrl+G)"
              className="px-2 py-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-[11px] text-zinc-200 flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <Group className="w-3.5 h-3.5 text-indigo-300" />
              <span>그룹</span>
            </button>
            <button
              type="button"
              disabled={!canUngroup}
              onClick={handleUngroup}
              title="언그룹 (Cmd/Ctrl+Shift+G)"
              className="px-2 py-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-[11px] text-zinc-200 flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <Ungroup className="w-3.5 h-3.5 text-zinc-300" />
              <span>언그룹</span>
            </button>
            <div className="w-px h-4 bg-zinc-800 mx-0.5" />
            <button
              type="button"
              disabled={!canMakeClip}
              onClick={handleMakeClip}
              title="클리핑 마스크 설정 (Cmd/Ctrl+7 · 최상위 개체가 마스크)"
              className="px-2 py-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-[11px] text-zinc-200 flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5 text-emerald-300" />
              <span>마스크</span>
            </button>
            <button
              type="button"
              disabled={!canReleaseClip}
              onClick={handleReleaseClip}
              title="클리핑 마스크 해제 (Cmd/Ctrl+Alt+7)"
              className="px-2 py-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-[11px] text-zinc-200 flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <span>마스크 해제</span>
            </button>
            <div className="w-px h-4 bg-zinc-800 mx-0.5" />
            <button
              type="button"
              disabled={!hasSelectedText}
              onClick={handleVectorizeText}
              title="선택한 글자를 벡터 외곽선 패스로 변환"
              className="px-2 py-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-[11px] text-amber-300 flex items-center gap-1 bg-transparent border-0 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>글자 외곽선</span>
            </button>

            <div className="w-px h-4 bg-zinc-800 mx-1" />

            {/* Zoom & View Controls */}
            <button
              type="button"
              onClick={() => zoomBy(1 / 1.2)}
              title="축소 (-)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 bg-transparent border-0 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono text-zinc-300 w-11 text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => zoomBy(1.2)}
              title="확대 (+ / =)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 bg-transparent border-0 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitToArtboard()}
              title="전체보기 (\)"
              className="px-1.5 py-1 rounded hover:bg-zinc-800 text-[11px] text-zinc-300 bg-transparent border-0 cursor-pointer"
            >
              전체
            </button>
            <button
              type="button"
              disabled={!selectionBBox}
              onClick={fitToSelection}
              title="선택한 개체 화면 가득 채워 보기 (Shift+\)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 bg-transparent border-0 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={centerCanvas}
              title="캔버스 가운데로 이동 (Home)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 bg-transparent border-0 cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right: Save, Save As, Shortcuts Help, Close */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowShortcutsHelp((v) => !v)}
              title="단축키 안내"
              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={openSaveAsPrompt}
              title="다른 이름으로 저장하여 새 소스로 추가 (Cmd/Ctrl+Shift+S)"
              className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 border border-zinc-700 cursor-pointer"
            >
              <SaveAll className="w-3.5 h-3.5" />
              <span>다른 이름으로 저장</span>
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void performSaveOverwrite()}
              title="현재 소스에 저장 (Cmd/Ctrl+S)"
              className="px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 border-0 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>저장</span>
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                requestClose();
              }}
              title="닫기 (Esc)"
              aria-label="벡터 편집기 닫기"
              className="app-no-drag w-8 h-8 rounded-md hover:bg-zinc-700/80 text-zinc-300 hover:text-white bg-transparent border-0 cursor-pointer flex items-center justify-center shrink-0 ml-0.5 transition"
            >
              <X className="w-4 h-4 pointer-events-none" />
            </button>
          </div>
        </div>

        {/* Main Workspace Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden relative">
          {/* Left Vertical Tool Palette */}
          <div className="w-12 border-r border-zinc-800 bg-zinc-900/80 py-2 flex flex-col items-center gap-1 shrink-0">
            {(
              [
                { id: 'select' as const, icon: MousePointer2, label: '개체 선택 (V)' },
                { id: 'hand' as const, icon: Hand, label: '화면 이동 (H / Space)' },
                { id: 'rect' as const, icon: Square, label: '사각형 (R)' },
                { id: 'ellipse' as const, icon: Circle, label: '원 / 타원 (O)' },
                { id: 'line' as const, icon: Slash, label: '선 (L)' },
                { id: 'polygon' as const, icon: Pentagon, label: '다각형 / 별 (P)' },
                { id: 'text' as const, icon: Type, label: '텍스트 (T)' },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTool(item.id)}
                  title={item.label}
                  className={`w-9 h-9 rounded-lg flex items-center justify-center border-0 cursor-pointer transition ${
                    active
                      ? 'bg-indigo-600 text-white shadow'
                      : 'bg-transparent text-zinc-400 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}

            <div className="w-6 h-px bg-zinc-800 my-1.5" />

            <button
              type="button"
              onClick={() => setShowCheckerboard((v) => !v)}
              title="투명 배경 격자 표시 전환"
              className={`w-9 h-9 rounded-lg flex items-center justify-center border-0 cursor-pointer transition ${
                showCheckerboard
                  ? 'bg-zinc-800 text-indigo-300'
                  : 'bg-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <Grid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowCenterGuides((v) => !v)}
              title="캔버스 중심선(0,0) 표시 전환"
              className={`w-9 h-9 rounded-lg flex items-center justify-center border-0 cursor-pointer transition ${
                showCenterGuides
                  ? 'bg-zinc-800 text-indigo-300'
                  : 'bg-transparent text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <Crosshair className="w-4 h-4" />
            </button>
          </div>

          {/* Center Canvas Viewport with Rulers */}
          <div
            ref={viewportRef}
            onWheel={handleWheel}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUp}
            onPointerLeave={() => {
              setCursorWorld(null);
            }}
            className="flex-1 min-w-0 relative overflow-hidden bg-[#323238]"
          >
            {/* Dynamic Top & Left Rulers */}
            <VectorCanvasRulers
              viewportWidth={viewportSize.width}
              viewportHeight={viewportSize.height}
              zoom={zoom}
              panX={pan.x}
              panY={pan.y}
              cursorWorld={cursorWorld}
            />

            {/* Interactive Stage (offset by ruler size) */}
            <div
              onPointerDown={handleCanvasPointerDown}
              style={{
                left: VECTOR_RULER_SIZE,
                top: VECTOR_RULER_SIZE,
                cursor: toolCursor,
              }}
              className="absolute right-0 bottom-0 overflow-hidden"
            >
              {loading ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
                  <span className="text-xs">벡터 소스를 불러오는 중...</span>
                </div>
              ) : loadError ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-rose-400 p-6 text-center">
                  <span className="text-xs font-medium">벡터를 불러올 수 없습니다: {loadError}</span>
                </div>
              ) : (
                <svg
                  width={viewportSize.width}
                  height={viewportSize.height}
                  className="block w-full h-full"
                >
                  <defs>
                    <pattern
                      id="vec-checker"
                      width={16 / zoom}
                      height={16 / zoom}
                      patternUnits="userSpaceOnUse"
                    >
                      <rect width={16 / zoom} height={16 / zoom} fill="#26262a" />
                      <rect width={8 / zoom} height={8 / zoom} fill="#1c1c20" />
                      <rect
                        x={8 / zoom}
                        y={8 / zoom}
                        width={8 / zoom}
                        height={8 / zoom}
                        fill="#1c1c20"
                      />
                    </pattern>
                    {doc.defsHtml && (
                      <g dangerouslySetInnerHTML={{ __html: doc.defsHtml }} />
                    )}
                  </defs>

                  {/* World Transform Group: (0,0) is exact artboard center */}
                  <g transform={`translate(${originScreenX} ${originScreenY}) scale(${zoom})`}>
                    {/* Artboard Background (Default Very Light Gray on Dark Gray Surround) */}
                    <rect
                      x={-doc.width / 2}
                      y={-doc.height / 2}
                      width={doc.width}
                      height={doc.height}
                      fill={showCheckerboard ? 'url(#vec-checker)' : '#f4f4f5'}
                      stroke="#52525b"
                      strokeWidth={1.5 / zoom}
                      style={{ filter: 'drop-shadow(0 6px 24px rgba(0, 0, 0, 0.45))' }}
                    />

                    {/* Subtle Center Guides at (0, 0) */}
                    {showCenterGuides && (
                      <g pointerEvents="none" opacity={0.45}>
                        <line
                          x1={-doc.width / 2}
                          y1={0}
                          x2={doc.width / 2}
                          y2={0}
                          stroke="#818cf8"
                          strokeWidth={1 / zoom}
                          strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                        />
                        <line
                          x1={0}
                          y1={-doc.height / 2}
                          x2={0}
                          y2={doc.height / 2}
                          stroke="#818cf8"
                          strokeWidth={1 / zoom}
                          strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                        />
                      </g>
                    )}

                    {/* All Vector Nodes */}
                    {doc.nodes.map((node) =>
                      renderSvgNodeElement(
                        node,
                        'edclip',
                        handleNodePointerDown,
                        (_e, clicked) => {
                          if (clicked.type === 'text') {
                            setSelectedIds([clicked.id]);
                            setTimeout(() => {
                              textInputRef.current?.focus();
                              textInputRef.current?.select();
                            }, 20);
                          }
                        },
                      ),
                    )}

                    {/* Live Drawing Preview */}
                    {drawPreviewNode && (
                      <g pointerEvents="none" opacity={0.85}>
                        {renderSvgNodeElement(drawPreviewNode, 'prevclip')}
                      </g>
                    )}

                    {/* Individual selected outlines when multiple nodes are selected */}
                    {selectedNodes.length > 1 &&
                      selectedNodes.map((n) => {
                        const b = getNodeWorldBounds(n);
                        return (
                          <rect
                            key={`sel_${n.id}`}
                            x={b.x}
                            y={b.y}
                            width={b.width}
                            height={b.height}
                            fill="none"
                            stroke="#818cf8"
                            strokeOpacity={0.55}
                            strokeWidth={1 / zoom}
                            strokeDasharray={`${3 / zoom} ${3 / zoom}`}
                            pointerEvents="none"
                          />
                        );
                      })}

                    {/* Selection Bounding Box + Resize & Rotate Handles */}
                    {selectionBBox && tool === 'select' && (
                      <g>
                        <rect
                          x={selectionBBox.x}
                          y={selectionBBox.y}
                          width={selectionBBox.width}
                          height={selectionBBox.height}
                          fill="none"
                          stroke="#6366f1"
                          strokeWidth={1.5 / zoom}
                          pointerEvents="none"
                        />

                        {/* Rotation stem & handle */}
                        <line
                          x1={selectionBBox.x + selectionBBox.width / 2}
                          y1={selectionBBox.y}
                          x2={selectionBBox.x + selectionBBox.width / 2}
                          y2={selectionBBox.y - 24 / zoom}
                          stroke="#6366f1"
                          strokeWidth={1.2 / zoom}
                          pointerEvents="none"
                        />
                        <circle
                          cx={selectionBBox.x + selectionBBox.width / 2}
                          cy={selectionBBox.y - 24 / zoom}
                          r={5 / zoom}
                          fill="#ffffff"
                          stroke="#6366f1"
                          strokeWidth={1.5 / zoom}
                          style={{ cursor: 'grab' }}
                          onPointerDown={handleRotatePointerDown}
                        />

                        {/* 8 Resize Handles */}
                        {resizeHandles.map((rh) => (
                          <rect
                            key={rh.id}
                            x={rh.x - 4.5 / zoom}
                            y={rh.y - 4.5 / zoom}
                            width={9 / zoom}
                            height={9 / zoom}
                            rx={1.5 / zoom}
                            fill="#ffffff"
                            stroke="#4f46e5"
                            strokeWidth={1.5 / zoom}
                            style={{ cursor: rh.cursor }}
                            onPointerDown={(e) => handleResizePointerDown(e, rh.id)}
                          />
                        ))}
                      </g>
                    )}

                    {/* Marquee Selection Box */}
                    {marqueeRect && (marqueeRect.width > 1 || marqueeRect.height > 1) && (
                      <rect
                        x={marqueeRect.x}
                        y={marqueeRect.y}
                        width={marqueeRect.width}
                        height={marqueeRect.height}
                        fill="rgba(99, 102, 241, 0.14)"
                        stroke="#818cf8"
                        strokeWidth={1.2 / zoom}
                        strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                        pointerEvents="none"
                      />
                    )}
                  </g>
                </svg>
              )}

              {/* Raster fallback banner when no editable SVG paths were extracted */}
              {isRasterFallback && !bannerDismissed && !loading && (
                <div
                  style={{
                    backgroundColor: '#18181b',
                    color: '#ffffff',
                    borderColor: '#f59e0b',
                  }}
                  className="theme-keep-dark absolute top-3 left-1/2 -translate-x-1/2 z-30 px-4 py-2.5 rounded-xl border-2 text-[13px] font-medium flex items-center gap-3 shadow-2xl max-w-[92%]"
                >
                  <span style={{ color: '#fef9c3' }}>
                    {/\.(ai|eps)$/i.test(source.name)
                      ? 'AI/EPS는 이미지로 열렸습니다. 개별 패스 편집은 SVG로 내보내 불러오거나 원본 SVG를 연결해 주세요.'
                      : 'SVG 원본 경로가 없어 이미지로 열렸습니다. 원본 SVG를 연결하면 개별 패스를 편집할 수 있습니다.'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.flowcut.pickFile({
                        title: '원본 SVG 파일 선택',
                        filters: [{ name: 'SVG 벡터', extensions: ['svg'] }],
                      });
                      if (!picked) return;
                      try {
                        const raw = await readSvgTextSafe(picked);
                        const parsed = parseSvgToVectorDoc(raw);
                        setDoc(parsed);
                        setIsRasterFallback(false);
                        setIsDirty(true);
                        setSelectedIds([]);
                        fitToArtboard(parsed);
                        showTempStatus('원본 SVG 벡터 개체를 불러왔습니다.');
                      } catch (err) {
                        showTempStatus(
                          `SVG 불러오기 실패: ${err instanceof Error ? err.message : String(err)}`,
                        );
                      }
                    }}
                    style={{ backgroundColor: '#f59e0b', color: '#111827' }}
                    className="px-3 py-1 rounded-lg hover:brightness-110 text-xs font-bold border-0 cursor-pointer shrink-0 transition"
                  >
                    원본 SVG 불러오기
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerDismissed(true)}
                    title="안내 닫기"
                    style={{ color: '#a1a1aa' }}
                    className="p-0.5 hover:text-white bg-transparent border-0 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Bottom-left live coordinates & status pill */}
              <div className="absolute bottom-2.5 left-2.5 flex items-center gap-2 pointer-events-none">
                <button
                  type="button"
                  onClick={() => canvasWInputRef.current?.focus()}
                  title="클릭하여 캔버스 크기 변경"
                  className="pointer-events-auto px-2 py-1 rounded bg-zinc-900/90 hover:bg-zinc-800/95 border border-zinc-800 text-[10px] font-mono text-zinc-400 hover:text-zinc-200 tabular-nums cursor-pointer transition"
                >
                  캔버스 {doc.width} × {doc.height}
                  {cursorWorld
                    ? `  |  X: ${Math.round(cursorWorld.x)}  Y: ${Math.round(cursorWorld.y)}`
                    : ''}
                  {selectedIds.length > 0 ? `  |  선택 ${selectedIds.length}개` : ''}
                </button>
                {statusMessage && (
                  <div className="px-2.5 py-1 rounded bg-indigo-600/90 text-white text-[11px] font-medium shadow">
                    {statusMessage}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Properties & Layers Sidebar */}
          <div className="w-72 border-l border-zinc-800 bg-zinc-900/90 flex flex-col min-h-0 shrink-0">
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
              {/* Section 0: Canvas Size */}
              <div className="space-y-2 pb-3 border-b border-zinc-800/80">
                <div className="text-[11px] font-semibold text-zinc-300 flex items-center justify-between">
                  <span>캔버스 크기</span>
                  <button
                    type="button"
                    onClick={() => setLockCanvasRatio((v) => !v)}
                    title={lockCanvasRatio ? '비율 잠금 해제' : '가로/세로 비율 잠금'}
                    className={`text-[10px] px-1.5 py-0.5 rounded border-0 cursor-pointer transition ${
                      lockCanvasRatio
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {lockCanvasRatio ? '비율 잠금' : '자유 비율'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 focus-within:border-indigo-500">
                    <span className="text-[10px] text-zinc-500 font-mono">W</span>
                    <input
                      ref={canvasWInputRef}
                      type="number"
                      min={64}
                      max={8192}
                      value={canvasWInput}
                      onChange={(e) => setCanvasWInput(e.target.value)}
                      onBlur={() => {
                        const w = Number(canvasWInput);
                        if (!Number.isFinite(w) || w <= 0) {
                          setCanvasWInput(String(Math.round(doc.width)));
                          return;
                        }
                        const h = lockCanvasRatio
                          ? Math.round((w * doc.height) / Math.max(1, doc.width))
                          : doc.height;
                        applyCanvasSize(w, h, false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      className="w-full bg-transparent border-0 text-[11px] font-mono text-zinc-200 focus:outline-none tabular-nums"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 focus-within:border-indigo-500">
                    <span className="text-[10px] text-zinc-500 font-mono">H</span>
                    <input
                      type="number"
                      min={64}
                      max={8192}
                      value={canvasHInput}
                      onChange={(e) => setCanvasHInput(e.target.value)}
                      onBlur={() => {
                        const h = Number(canvasHInput);
                        if (!Number.isFinite(h) || h <= 0) {
                          setCanvasHInput(String(Math.round(doc.height)));
                          return;
                        }
                        const w = lockCanvasRatio
                          ? Math.round((h * doc.width) / Math.max(1, doc.height))
                          : doc.width;
                        applyCanvasSize(w, h, false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      className="w-full bg-transparent border-0 text-[11px] font-mono text-zinc-200 focus:outline-none tabular-nums"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1">
                  {[
                    { label: '1:1', w: 1080, h: 1080 },
                    { label: '16:9', w: 1920, h: 1080 },
                    { label: '9:16', w: 1080, h: 1920 },
                    { label: '800²', w: 800, h: 800 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => applyCanvasSize(p.w, p.h, true)}
                      title={`${p.w} × ${p.h}`}
                      className={`px-1.5 py-0.5 rounded text-[10px] border-0 cursor-pointer transition ${
                        doc.width === p.w && doc.height === p.h
                          ? 'bg-indigo-600 text-white'
                          : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleFitCanvasToContent}
                    disabled={doc.nodes.length === 0}
                    title="현재 개체 크기에 맞춰 캔버스 조정"
                    className="px-1.5 py-0.5 rounded text-[10px] border-0 bg-zinc-800 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40 cursor-pointer transition"
                  >
                    개체 맞춤
                  </button>
                </div>
              </div>

              {/* Section 1: Fill & Stroke (Color) */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold text-zinc-300 flex items-center justify-between">
                  <span>색상 · 테두리</span>
                  <span className="text-[10px] text-zinc-500">
                    {selectedNodes.length > 0 ? `${selectedNodes.length}개 선택` : '기본 스타일'}
                  </span>
                </div>

                {/* Fill Color */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>면 색상</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedStyle({ fill: activeFill === 'none' ? '#6366f1' : 'none' })
                      }
                      className={`text-[10px] px-1.5 py-0.5 rounded border-0 cursor-pointer ${
                        activeFill === 'none'
                          ? 'bg-zinc-800 text-zinc-400'
                          : 'bg-indigo-500/20 text-indigo-300'
                      }`}
                    >
                      {activeFill === 'none' ? '없음' : '채우기 켜짐'}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(activeFill) ? activeFill : '#6366f1'}
                      onChange={(e) => updateSelectedStyle({ fill: e.target.value })}
                      className="w-7 h-7 rounded bg-transparent border border-zinc-700 cursor-pointer p-0.5"
                    />
                    <input
                      type="text"
                      value={activeFill}
                      onChange={(e) => updateSelectedStyle({ fill: e.target.value })}
                      className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-6 gap-1 pt-0.5">
                    {SWATCH_COLORS.map((c) => (
                      <button
                        key={`fill_${c}`}
                        type="button"
                        onClick={() => updateSelectedStyle({ fill: c })}
                        style={{ backgroundColor: c }}
                        title={c}
                        className="h-4 rounded border border-zinc-700/80 cursor-pointer hover:scale-110 transition"
                      />
                    ))}
                  </div>
                </div>

                {/* Stroke Color & Width */}
                <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>테두리</span>
                    <button
                      type="button"
                      onClick={() => {
                        const enabled = activeStroke !== 'none' && activeStrokeWidth > 0;
                        if (enabled) {
                          updateSelectedStyle({ stroke: 'none', strokeWidth: 0 });
                        } else {
                          updateSelectedStyle({
                            stroke: activeStroke === 'none' ? '#ffffff' : activeStroke,
                            strokeWidth: Math.max(2, activeStrokeWidth || 4),
                          });
                        }
                      }}
                      className={`text-[10px] px-1.5 py-0.5 rounded border-0 cursor-pointer ${
                        activeStroke !== 'none' && activeStrokeWidth > 0
                          ? 'bg-indigo-500/20 text-indigo-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {activeStroke !== 'none' && activeStrokeWidth > 0 ? '켜짐' : '없음'}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(activeStroke) ? activeStroke : '#ffffff'}
                      onChange={(e) =>
                        updateSelectedStyle({
                          stroke: e.target.value,
                          strokeWidth: Math.max(1, activeStrokeWidth || 4),
                        })
                      }
                      className="w-7 h-7 rounded bg-transparent border border-zinc-700 cursor-pointer p-0.5"
                    />
                    <input
                      type="text"
                      value={activeStroke}
                      onChange={(e) => updateSelectedStyle({ stroke: e.target.value })}
                      className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400 w-10 shrink-0">두께</span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={activeStrokeWidth}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        updateSelectedStyle({
                          strokeWidth: w,
                          stroke: w > 0 && activeStroke === 'none' ? '#ffffff' : activeStroke,
                        });
                      }}
                      className="flex-1 accent-indigo-400 cursor-pointer"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={activeStrokeWidth}
                      onChange={(e) => {
                        const w = Math.max(0, Number(e.target.value) || 0);
                        updateSelectedStyle({
                          strokeWidth: w,
                          stroke: w > 0 && activeStroke === 'none' ? '#ffffff' : activeStroke,
                        });
                      }}
                      className="w-12 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-mono text-right text-zinc-200"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'solid' as const, label: '실선' },
                        { id: 'dashed' as const, label: '파선' },
                        { id: 'dotted' as const, label: '점선' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => updateSelectedStyle({ strokeStyle: st.id })}
                        className={`flex-1 py-1 rounded text-[10px] border-0 cursor-pointer ${
                          activeStrokeStyle === st.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Opacity */}
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[11px] text-zinc-400 w-10 shrink-0">불투명</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(activeOpacity * 100)}
                    onChange={(e) => updateSelectedStyle({ opacity: Number(e.target.value) / 100 })}
                    className="flex-1 accent-indigo-400 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono text-zinc-300 w-9 text-right">
                    {Math.round(activeOpacity * 100)}%
                  </span>
                </div>
              </div>

              {/* Section 2: Shape-Specific Properties */}
              {singleSelected?.type === 'rect' && (
                <div className="space-y-2 pt-3 border-t border-zinc-800">
                  <div className="text-[11px] font-semibold text-zinc-300">사각형 속성</div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400 w-16 shrink-0">모서리 둥글기</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.round(Math.min(singleSelected.width, singleSelected.height) / 2)}
                      value={Math.round(singleSelected.rx)}
                      onChange={(e) => {
                        const rx = Number(e.target.value);
                        updateSingleNode((n) => (n.type === 'rect' ? { ...n, rx } : n));
                      }}
                      className="flex-1 accent-indigo-400 cursor-pointer"
                    />
                    <input
                      type="number"
                      min={0}
                      value={Math.round(singleSelected.rx)}
                      onChange={(e) => {
                        const rx = Math.max(0, Number(e.target.value) || 0);
                        updateSingleNode((n) => (n.type === 'rect' ? { ...n, rx } : n));
                      }}
                      className="w-12 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-mono text-right text-zinc-200"
                    />
                  </div>
                </div>
              )}

              {singleSelected?.type === 'polygon' && (
                <div className="space-y-2 pt-3 border-t border-zinc-800">
                  <div className="text-[11px] font-semibold text-zinc-300">다각형 속성</div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400 w-12 shrink-0">꼭짓점</span>
                    <input
                      type="range"
                      min={3}
                      max={12}
                      value={singleSelected.sides}
                      onChange={(e) => {
                        const sides = Number(e.target.value);
                        updateSingleNode((n) => (n.type === 'polygon' ? { ...n, sides } : n));
                      }}
                      className="flex-1 accent-indigo-400 cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-zinc-300 w-6 text-right">
                      {singleSelected.sides}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(singleSelected.isStar)}
                      onChange={(e) => {
                        const isStar = e.target.checked;
                        updateSingleNode((n) => (n.type === 'polygon' ? { ...n, isStar } : n));
                      }}
                      className="accent-indigo-500"
                    />
                    <span>별 모양으로 표시</span>
                  </label>
                </div>
              )}

              {singleSelected?.type === 'text' && (
                <div className="space-y-2 pt-3 border-t border-zinc-800">
                  <div className="text-[11px] font-semibold text-zinc-300">텍스트 속성</div>
                  <textarea
                    ref={textInputRef}
                    rows={2}
                    value={singleSelected.text}
                    onChange={(e) => {
                      const text = e.target.value;
                      updateSingleNode((n) => {
                        if (n.type !== 'text') return n;
                        const m = measureTextSize(text, n.fontSize, n.fontFamily, n.fontWeight);
                        return { ...n, text, name: text.slice(0, 14) || '텍스트', width: m.width, height: m.height };
                      });
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 resize-none"
                  />
                  <select
                    value={singleSelected.fontFamily}
                    onChange={(e) => {
                      const fontFamily = e.target.value;
                      updateSingleNode((n) => {
                        if (n.type !== 'text') return n;
                        const m = measureTextSize(n.text, n.fontSize, fontFamily, n.fontWeight);
                        return { ...n, fontFamily, width: m.width, height: m.height };
                      });
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200"
                  >
                    {FONT_OPTIONS.map((f) => (
                      <option key={f} value={f}>
                        {f.split(',')[0]}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-zinc-400">크기</span>
                    <input
                      type="number"
                      min={8}
                      max={400}
                      value={singleSelected.fontSize}
                      onChange={(e) => {
                        const fontSize = Math.max(8, Number(e.target.value) || 48);
                        updateSingleNode((n) => {
                          if (n.type !== 'text') return n;
                          const m = measureTextSize(n.text, fontSize, n.fontFamily, n.fontWeight);
                          return { ...n, fontSize, width: m.width, height: m.height };
                        });
                      }}
                      className="w-16 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-0.5 text-[11px] font-mono text-zinc-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateSingleNode((n) => {
                          if (n.type !== 'text') return n;
                          const fontWeight = n.fontWeight === 'bold' ? 'normal' : 'bold';
                          const m = measureTextSize(n.text, n.fontSize, n.fontFamily, fontWeight);
                          return { ...n, fontWeight, width: m.width, height: m.height };
                        })
                      }
                      className={`px-2 py-0.5 rounded text-[11px] font-bold border-0 cursor-pointer ${
                        singleSelected.fontWeight === 'bold'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      B
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleVectorizeText}
                    className="w-full py-1.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-medium flex items-center justify-center gap-1.5 border border-amber-500/40 cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>글자 외곽선 처리 (벡터화)</span>
                  </button>
                </div>
              )}

              {/* Section 3: Transform, Arrange, Align & Actions */}
              {selectedNodes.length > 0 && (
                <div className="space-y-2.5 pt-3 border-t border-zinc-800">
                  <div className="text-[11px] font-semibold text-zinc-300">위치 · 변형 · 정렬</div>

                  {singleSelected && (
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <label className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1">
                        <span className="text-zinc-500 font-mono">X</span>
                        <input
                          type="number"
                          value={Math.round(singleSelected.x)}
                          onChange={(e) => {
                            const x = Number(e.target.value) || 0;
                            updateSingleNode((n) => ({ ...n, x }));
                          }}
                          className="w-full bg-transparent text-right font-mono text-zinc-200 focus:outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1">
                        <span className="text-zinc-500 font-mono">Y</span>
                        <input
                          type="number"
                          value={Math.round(singleSelected.y)}
                          onChange={(e) => {
                            const y = Number(e.target.value) || 0;
                            updateSingleNode((n) => ({ ...n, y }));
                          }}
                          className="w-full bg-transparent text-right font-mono text-zinc-200 focus:outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1">
                        <span className="text-zinc-500 font-mono">회전</span>
                        <input
                          type="number"
                          value={Math.round(singleSelected.rotation)}
                          onChange={(e) => {
                            const rotation = Number(e.target.value) || 0;
                            updateSingleNode((n) => ({ ...n, rotation }));
                          }}
                          className="w-full bg-transparent text-right font-mono text-zinc-200 focus:outline-none"
                        />
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="좌우 반전"
                          onClick={() =>
                            updateSingleNode((n) => ({ ...n, scaleX: n.scaleX * -1 }))
                          }
                          className="flex-1 h-full rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                        >
                          <FlipHorizontal2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="상하 반전"
                          onClick={() =>
                            updateSingleNode((n) => ({ ...n, scaleY: n.scaleY * -1 }))
                          }
                          className="flex-1 h-full rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                        >
                          <FlipVertical2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Align buttons */}
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'left' as const, icon: AlignStartVertical, title: '왼쪽 정렬' },
                        { id: 'centerX' as const, icon: AlignCenterVertical, title: '가로 중앙 정렬' },
                        { id: 'right' as const, icon: AlignEndVertical, title: '오른쪽 정렬' },
                        { id: 'top' as const, icon: AlignStartHorizontal, title: '위쪽 정렬' },
                        { id: 'centerY' as const, icon: AlignCenterHorizontal, title: '세로 중앙 정렬' },
                        { id: 'bottom' as const, icon: AlignEndHorizontal, title: '아래쪽 정렬' },
                        { id: 'canvasCenter' as const, icon: Crosshair, title: '캔버스 정중앙으로 이동' },
                      ] as const
                    ).map((a) => {
                      const Icon = a.icon;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          title={a.title}
                          onClick={() =>
                            commitNodes((prev) => alignSelectedNodes(prev, selectedIds, a.id))
                          }
                          className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      );
                    })}
                  </div>

                  {/* Layer Z-Order + Duplicate + Delete */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="맨 앞으로"
                      onClick={() =>
                        commitNodes((prev) => reorderSelectedNodes(prev, selectedIds, 'front'))
                      }
                      className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <ArrowUpToLine className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="앞으로"
                      onClick={() =>
                        commitNodes((prev) => reorderSelectedNodes(prev, selectedIds, 'forward'))
                      }
                      className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="뒤로"
                      onClick={() =>
                        commitNodes((prev) => reorderSelectedNodes(prev, selectedIds, 'backward'))
                      }
                      className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="맨 뒤로"
                      onClick={() =>
                        commitNodes((prev) => reorderSelectedNodes(prev, selectedIds, 'back'))
                      }
                      className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="복제 (Cmd/Ctrl+D)"
                      onClick={handleDuplicateSelected}
                      className="flex-1 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="삭제 (Delete)"
                      onClick={handleDeleteSelected}
                      className="flex-1 py-1 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 flex items-center justify-center border-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Section 4: Layers Panel */}
              <div className="space-y-1.5 pt-3 border-t border-zinc-800">
                <div className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-zinc-400" />
                  <span>레이어 ({doc.nodes.length})</span>
                </div>
                {doc.nodes.length === 0 ? (
                  <div className="text-[11px] text-zinc-500 py-3 text-center">
                    개체가 없습니다. 왼쪽 도구로 도형이나 텍스트를 추가하세요.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                    {[...doc.nodes].reverse().map((node) => {
                      const isSel = selectedIds.includes(node.id);
                      const isClip = node.type === 'group' && Boolean(node.clipMask);
                      return (
                        <div
                          key={node.id}
                          onClick={(e) => {
                            if (e.shiftKey || e.metaKey || e.ctrlKey) {
                              setSelectedIds((prev) =>
                                prev.includes(node.id)
                                  ? prev.filter((id) => id !== node.id)
                                  : [...prev, node.id],
                              );
                            } else {
                              setSelectedIds([node.id]);
                            }
                          }}
                          className={`flex items-center gap-1.5 px-2 py-1 rounded text-[11px] cursor-pointer transition ${
                            isSel
                              ? 'bg-indigo-600/30 text-white ring-1 ring-indigo-400/70'
                              : 'bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800/70'
                          }`}
                        >
                          <span className="text-[9px] uppercase font-mono px-1 rounded bg-zinc-800 text-zinc-400 shrink-0">
                            {isClip ? 'MASK' : node.type}
                          </span>
                          <span className="flex-1 truncate">{node.name}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              commitNodes((prev) =>
                                prev.map((n) =>
                                  n.id === node.id ? { ...n, visible: !n.visible } : n,
                                ),
                              );
                            }}
                            title={node.visible ? '숨기기' : '보이기'}
                            className="p-0.5 text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
                          >
                            {node.visible ? (
                              <Eye className="w-3 h-3" />
                            ) : (
                              <EyeOff className="w-3 h-3 text-zinc-600" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              commitNodes((prev) =>
                                prev.map((n) =>
                                  n.id === node.id ? { ...n, locked: !n.locked } : n,
                                ),
                              );
                            }}
                            title={node.locked ? '잠금 해제' : '잠그기'}
                            className="p-0.5 text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
                          >
                            {node.locked ? (
                              <Lock className="w-3 h-3 text-amber-400" />
                            ) : (
                              <Unlock className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Floating Shortcuts Help Popover */}
          {showShortcutsHelp && (
            <div className="absolute top-2 right-76 z-30 w-72 rounded-lg bg-zinc-900 border border-zinc-700 shadow-2xl p-3 text-[11px] space-y-1.5">
              <div className="flex items-center justify-between font-semibold text-white pb-1 border-b border-zinc-800">
                <span>벡터 편집기 단축키</span>
                <button
                  type="button"
                  onClick={() => setShowShortcutsHelp(false)}
                  className="text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-y-1 text-zinc-300">
                <span>선택 / 이동 도구</span><span className="font-mono text-right text-indigo-300">V / H (Space)</span>
                <span>사각형 / 원 / 선</span><span className="font-mono text-right text-indigo-300">R / O / L</span>
                <span>다각형 / 텍스트</span><span className="font-mono text-right text-indigo-300">P / T</span>
                <span>축소 / 확대</span><span className="font-mono text-right text-indigo-300">- / +</span>
                <span>Shift + 마우스 휠</span><span className="font-mono text-right text-indigo-300">확대 / 축소</span>
                <span>전체보기</span><span className="font-mono text-right text-indigo-300">\</span>
                <span>선택 개체 가득 보기</span><span className="font-mono text-right text-indigo-300">Shift + \</span>
                <span>캔버스 가운데 이동</span><span className="font-mono text-right text-indigo-300">Home</span>
                <span>그룹 / 언그룹</span><span className="font-mono text-right text-indigo-300">⌘G / ⌘⇧G</span>
                <span>클리핑 마스크 / 해제</span><span className="font-mono text-right text-indigo-300">⌘7 / ⌘⌥7</span>
                <span>저장 / 다른이름 저장</span><span className="font-mono text-right text-indigo-300">⌘S / ⌘⇧S</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Save As Dialog */}
      {showSaveAsDialog && (
        <div
          onClick={() => setShowSaveAsDialog(false)}
          className="fixed inset-0 z-[160] bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl p-5 space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white">다른 이름으로 저장</h3>
              <p className="text-xs text-zinc-400">
                새 벡터 소스로 프로젝트의 사용자 소스 목록에 추가됩니다.
              </p>
            </div>
            <input
              type="text"
              autoFocus
              value={saveAsName}
              onChange={(e) => setSaveAsName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void performSaveAsNew();
              }}
              placeholder="새 벡터 파일 이름.svg"
              className="w-full bg-zinc-950 border border-zinc-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSaveAsDialog(false)}
                className="px-3 py-1.5 rounded text-xs text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                disabled={saving || !saveAsName.trim()}
                onClick={() => void performSaveAsNew()}
                className="px-3.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40 border-0 cursor-pointer"
              >
                {saving ? '저장 중...' : '새 소스로 저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved Changes Close Confirmation Dialog */}
      {showCloseConfirm && (
        <div
          onClick={() => setShowCloseConfirm(false)}
          className="fixed inset-0 z-[160] bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl bg-zinc-900 border border-zinc-700 shadow-2xl p-5 space-y-4"
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-white">변경 사항을 저장하시겠습니까?</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                저장하지 않고 편집기를 닫으면 지금까지 편집한 내용이 사라집니다.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCloseConfirm(false)}
                className="px-3 py-1.5 rounded text-xs text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCloseConfirm(false);
                  onClose();
                }}
                className="px-3 py-1.5 rounded text-xs font-medium text-rose-400 hover:text-rose-300 bg-transparent border-0 cursor-pointer"
              >
                저장 안 함
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const ok = await performSaveOverwrite();
                  if (ok) {
                    setShowCloseConfirm(false);
                    onClose();
                  }
                }}
                className="px-3.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40 border-0 cursor-pointer"
              >
                {saving ? '저장 중...' : '저장하고 닫기'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
};
