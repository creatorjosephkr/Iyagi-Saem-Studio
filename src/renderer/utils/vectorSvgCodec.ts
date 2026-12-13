import { v4 as uuidv4 } from 'uuid';
import { toMediaUrl } from './mediaUrl';
import type {
  VectorBBox,
  VectorDocument,
  VectorEllipseNode,
  VectorGroupNode,
  VectorImageNode,
  VectorLineNode,
  VectorNode,
  VectorPathNode,
  VectorPolygonNode,
  VectorRectNode,
  VectorStrokeStyle,
  VectorTextNode,
} from './vectorEditorTypes';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Reads an SVG text file reliably via IPC or flowmedia:// fetch fallback.
 */
export async function readSvgTextSafe(filePath: string): Promise<string> {
  if (typeof window !== 'undefined' && typeof window.flowcut?.readTextFile === 'function') {
    try {
      return await window.flowcut.readTextFile(filePath);
    } catch {
      // fall through to fetch
    }
  }
  const resp = await fetch(toMediaUrl(filePath));
  if (!resp.ok) throw new Error('SVG 파일을 읽을 수 없습니다.');
  return resp.text();
}

/**
 * Saves an SVG text file reliably via saveTextAsset IPC or saveDataUrlAsset fallback.
 */
export async function saveSvgTextSafe(
  projectId: string,
  filename: string,
  content: string,
): Promise<string> {
  if (typeof window !== 'undefined' && typeof window.flowcut?.saveTextAsset === 'function') {
    try {
      return await window.flowcut.saveTextAsset({
        projectId,
        subdir: 'assets/vectors',
        filename,
        content,
      });
    } catch {
      // fall through to saveDataUrlAsset
    }
  }
  const dataUrl = `data:image/svg+xml;base64,${utf8ToBase64(content)}`;
  return window.flowcut.saveDataUrlAsset({
    projectId,
    subdir: 'assets/scenes',
    filename,
    dataUrl,
  });
}

export function buildPolygonPoints(
  width: number,
  height: number,
  sides: number,
  isStar = false,
): string {
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.max(1, width / 2);
  const ry = Math.max(1, height / 2);
  const n = Math.max(3, Math.min(12, Math.round(sides)));
  const pts: string[] = [];

  if (isStar) {
    const total = n * 2;
    for (let i = 0; i < total; i++) {
      const angle = (Math.PI * 2 * i) / total - Math.PI / 2;
      const rFactor = i % 2 === 0 ? 1 : 0.44;
      const px = cx + Math.cos(angle) * rx * rFactor;
      const py = cy + Math.sin(angle) * ry * rFactor;
      pts.push(`${px.toFixed(2)},${py.toFixed(2)}`);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      const px = cx + Math.cos(angle) * rx;
      const py = cy + Math.sin(angle) * ry;
      pts.push(`${px.toFixed(2)},${py.toFixed(2)}`);
    }
  }
  return pts.join(' ');
}

export function strokeStyleToDasharray(
  style: VectorStrokeStyle,
  strokeWidth: number,
): string | undefined {
  const sw = Math.max(1, strokeWidth);
  if (style === 'dashed') return `${(sw * 3).toFixed(1)} ${(sw * 2).toFixed(1)}`;
  if (style === 'dotted') return `${sw.toFixed(1)} ${(sw * 1.8).toFixed(1)}`;
  return undefined;
}

export function getNodeLocalBounds(node: VectorNode): VectorBBox {
  switch (node.type) {
    case 'rect':
    case 'ellipse':
    case 'polygon':
    case 'image':
    case 'text':
      return { x: 0, y: 0, width: Math.max(1, node.width), height: Math.max(1, node.height) };
    case 'line': {
      const minX = Math.min(0, node.x2);
      const minY = Math.min(0, node.y2);
      const maxX = Math.max(0, node.x2);
      const maxY = Math.max(0, node.y2);
      return {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
    }
    case 'path':
      return {
        x: node.pathOffsetX ?? 0,
        y: node.pathOffsetY ?? 0,
        width: Math.max(1, node.width),
        height: Math.max(1, node.height),
      };
    case 'group': {
      if (node.clipMask) {
        return getNodeWorldBounds(node.clipMask);
      }
      const combined = getCombinedBounds(node.children);
      return combined ?? { x: 0, y: 0, width: 100, height: 100 };
    }
  }
}

export function getNodeTransformCss(node: VectorNode): string {
  const local = getNodeLocalBounds(node);
  const cx = local.x + local.width / 2;
  const cy = local.y + local.height / 2;
  const parts: string[] = [];
  if (node.x !== 0 || node.y !== 0) {
    parts.push(`translate(${node.x.toFixed(2)} ${node.y.toFixed(2)})`);
  }
  if (node.rotation !== 0) {
    parts.push(`rotate(${node.rotation.toFixed(2)} ${cx.toFixed(2)} ${cy.toFixed(2)})`);
  }
  if (node.scaleX !== 1 || node.scaleY !== 1) {
    parts.push(
      `translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${node.scaleX.toFixed(4)} ${node.scaleY.toFixed(4)}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})`,
    );
  }
  return parts.join(' ');
}

export function getNodeWorldBounds(node: VectorNode): VectorBBox {
  const local = getNodeLocalBounds(node);
  const cx = local.x + local.width / 2;
  const cy = local.y + local.height / 2;
  const rad = (node.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const corners = [
    { x: local.x, y: local.y },
    { x: local.x + local.width, y: local.y },
    { x: local.x + local.width, y: local.y + local.height },
    { x: local.x, y: local.y + local.height },
  ];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pt of corners) {
    // scale around center
    const sx = (pt.x - cx) * node.scaleX;
    const sy = (pt.y - cy) * node.scaleY;
    // rotate around center
    const rx = sx * cos - sy * sin + cx + node.x;
    const ry = sx * sin + sy * cos + cy + node.y;
    if (rx < minX) minX = rx;
    if (ry < minY) minY = ry;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function getCombinedBounds(nodes: VectorNode[]): VectorBBox | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const b = getNodeWorldBounds(n);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function measureTextSize(
  text: string,
  fontSize: number,
  fontFamily: string,
  fontWeight: 'normal' | 'bold',
): { width: number; height: number } {
  if (typeof document === 'undefined') {
    return { width: Math.max(20, text.length * fontSize * 0.6), height: fontSize * 1.25 };
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: Math.max(20, text.length * fontSize * 0.6), height: fontSize * 1.25 };
  }
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const lines = (text || ' ').split('\n');
  let maxW = 20;
  for (const line of lines) {
    const m = ctx.measureText(line || ' ');
    if (m.width > maxW) maxW = m.width;
  }
  return {
    width: Math.ceil(maxW + fontSize * 0.15),
    height: Math.ceil(Math.max(1, lines.length) * fontSize * 1.25),
  };
}

function parseStyleMap(styleAttr: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleAttr) return out;
  for (const part of styleAttr.split(';')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function getAttrOrStyle(
  el: Element,
  name: string,
  styleMap: Record<string, string>,
  fallback?: string,
): string | undefined {
  const s = styleMap[name.toLowerCase()];
  if (s !== undefined) return s;
  const a = el.getAttribute(name);
  if (a !== null && a !== '') return a;
  return fallback;
}

function normalizeColor(val: string | undefined, fallback: string): string {
  if (!val) return fallback;
  const v = val.trim();
  if (v === 'none' || v === 'transparent') return 'none';
  if (v.startsWith('url(')) return v;
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  }
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  // Convert rgb(...) or named CSS color to hex via canvas if in browser
  if (typeof document !== 'undefined') {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillStyle = v;
      const computed = ctx.fillStyle;
      if (/^#[0-9a-f]{6}$/i.test(computed)) return computed;
    }
  }
  return v;
}

function parseTransformAttr(transform: string | null): {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rot: number;
} {
  let tx = 0;
  let ty = 0;
  let sx = 1;
  let sy = 1;
  let rot = 0;
  if (!transform) return { tx, ty, sx, sy, rot };

  const regex = /(translate|scale|rotate|matrix)\s*\(([^)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(transform)) !== null) {
    const fn = m[1].toLowerCase();
    const nums = m[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    if (fn === 'translate' && nums.length >= 1) {
      tx += nums[0];
      ty += nums[1] ?? 0;
    } else if (fn === 'scale' && nums.length >= 1) {
      sx *= nums[0];
      sy *= nums[1] ?? nums[0];
    } else if (fn === 'rotate' && nums.length >= 1) {
      rot += nums[0];
    } else if (fn === 'matrix' && nums.length === 6) {
      const [a, b, c, d, e, f] = nums;
      tx += e;
      ty += f;
      sx *= Math.hypot(a, b) || 1;
      sy *= Math.hypot(c, d) || 1;
      rot += (Math.atan2(b, a) * 180) / Math.PI;
    }
  }
  return { tx, ty, sx, sy, rot };
}

function measurePathBBoxInDom(d: string): VectorBBox {
  if (typeof document === 'undefined' || !d.trim()) {
    return { x: 0, y: 0, width: 100, height: 100 };
  }
  try {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'fixed';
    svg.style.left = '-99999px';
    svg.style.top = '-99999px';
    svg.style.visibility = 'hidden';
    const pathEl = document.createElementNS(SVG_NS, 'path');
    pathEl.setAttribute('d', d);
    svg.appendChild(pathEl);
    document.body.appendChild(svg);
    const bb = pathEl.getBBox();
    document.body.removeChild(svg);
    if (Number.isFinite(bb.width) && Number.isFinite(bb.height)) {
      return {
        x: bb.x,
        y: bb.y,
        width: Math.max(1, bb.width),
        height: Math.max(1, bb.height),
      };
    }
  } catch {
    // ignore
  }
  return { x: 0, y: 0, width: 100, height: 100 };
}

function parsePointsToPathD(pointsStr: string, close: boolean): string {
  const nums = pointsStr
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4) return '';
  const parts: string[] = [`M ${nums[0]} ${nums[1]}`];
  for (let i = 2; i + 1 < nums.length; i += 2) {
    parts.push(`L ${nums[i]} ${nums[i + 1]}`);
  }
  if (close) parts.push('Z');
  return parts.join(' ');
}

function parseCssStyleBlocks(svgEl: Element): Map<string, Record<string, string>> {
  const rules = new Map<string, Record<string, string>>();
  const styleEls = Array.from(svgEl.querySelectorAll('style'));
  for (const stEl of styleEls) {
    const css = (stEl.textContent || '').replace(/\/\*[\s\S]*?\*\//g, '');
    const blockRegex = /([^{}]+)\{([^{}]+)\}/g;
    let m: RegExpExecArray | null;
    while ((m = blockRegex.exec(css)) !== null) {
      const selectors = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      const decls = parseStyleMap(m[2]);
      for (const sel of selectors) {
        const existing = rules.get(sel) ?? {};
        rules.set(sel, { ...existing, ...decls });
      }
    }
  }
  return rules;
}

function getMergedStyleMap(
  el: Element,
  cssRules: Map<string, Record<string, string>>,
): Record<string, string> {
  const merged: Record<string, string> = {};
  const tag = el.tagName.toLowerCase();
  if (cssRules.has(tag)) Object.assign(merged, cssRules.get(tag));

  const classAttr = el.getAttribute('class');
  if (classAttr) {
    for (const cls of classAttr.trim().split(/\s+/)) {
      if (cls && cssRules.has(`.${cls}`)) {
        Object.assign(merged, cssRules.get(`.${cls}`));
      }
    }
  }

  const idAttr = el.getAttribute('id');
  if (idAttr && cssRules.has(`#${idAttr}`)) {
    Object.assign(merged, cssRules.get(`#${idAttr}`));
  }

  // Inline style overrides class/tag/id rules
  Object.assign(merged, parseStyleMap(el.getAttribute('style')));
  return merged;
}

function parseElementToNode(
  el: Element,
  inherited: { fill: string; stroke: string; strokeWidth: number; opacity: number },
  clipPathMap: Map<string, Element>,
  cssRules: Map<string, Record<string, string>>,
): VectorNode | null {
  const tag = el.tagName.toLowerCase();
  if (
    tag === 'defs' ||
    tag === 'style' ||
    tag === 'title' ||
    tag === 'desc' ||
    tag === 'metadata' ||
    tag === 'clippath' ||
    tag === 'lineargradient' ||
    tag === 'radialgradient' ||
    tag === 'filter'
  ) {
    return null;
  }

  const styleMap = getMergedStyleMap(el, cssRules);
  const fill = normalizeColor(getAttrOrStyle(el, 'fill', styleMap), inherited.fill);
  const stroke = normalizeColor(getAttrOrStyle(el, 'stroke', styleMap), inherited.stroke);
  const strokeWidthRaw = parseFloat(
    getAttrOrStyle(el, 'stroke-width', styleMap) ?? String(inherited.strokeWidth),
  );
  const strokeWidth = Number.isFinite(strokeWidthRaw) ? Math.max(0, strokeWidthRaw) : inherited.strokeWidth;
  const opacityRaw = parseFloat(getAttrOrStyle(el, 'opacity', styleMap) ?? '1');
  const opacity = Number.isFinite(opacityRaw) ? Math.max(0, Math.min(1, opacityRaw)) : 1;
  const dashAttr = getAttrOrStyle(el, 'stroke-dasharray', styleMap);
  let strokeStyle: VectorStrokeStyle = 'solid';
  if (dashAttr && dashAttr !== 'none') {
    const nums = dashAttr.split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (nums.length >= 1 && nums[0] <= strokeWidth * 1.5) strokeStyle = 'dotted';
    else strokeStyle = 'dashed';
  }
  const fillRuleAttr = getAttrOrStyle(el, 'fill-rule', styleMap);
  const fillRule: 'nonzero' | 'evenodd' | undefined =
    fillRuleAttr === 'evenodd' ? 'evenodd' : undefined;
  const tf = parseTransformAttr(el.getAttribute('transform'));

  const base = {
    id: uuidv4(),
    visible: getAttrOrStyle(el, 'display', styleMap) !== 'none',
    locked: false,
    x: tf.tx,
    y: tf.ty,
    scaleX: tf.sx,
    scaleY: tf.sy,
    rotation: tf.rot,
    opacity,
    fill,
    stroke,
    strokeWidth,
    strokeStyle,
    fillRule,
  };

  const nextInherited = { fill, stroke, strokeWidth, opacity: 1 };

  if (tag === 'rect') {
    const x = parseFloat(el.getAttribute('x') || '0') || 0;
    const y = parseFloat(el.getAttribute('y') || '0') || 0;
    const width = Math.max(1, parseFloat(el.getAttribute('width') || '100') || 100);
    const height = Math.max(1, parseFloat(el.getAttribute('height') || '100') || 100);
    const rx = Math.max(
      0,
      parseFloat(el.getAttribute('rx') || el.getAttribute('ry') || '0') || 0,
    );
    const node: VectorRectNode = {
      ...base,
      type: 'rect',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '사각형',
      x: base.x + x,
      y: base.y + y,
      width,
      height,
      rx,
    };
    return node;
  }

  if (tag === 'circle') {
    const cx = parseFloat(el.getAttribute('cx') || '0') || 0;
    const cy = parseFloat(el.getAttribute('cy') || '0') || 0;
    const r = Math.max(1, parseFloat(el.getAttribute('r') || '50') || 50);
    const node: VectorEllipseNode = {
      ...base,
      type: 'ellipse',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '원',
      x: base.x + cx - r,
      y: base.y + cy - r,
      width: r * 2,
      height: r * 2,
    };
    return node;
  }

  if (tag === 'ellipse') {
    const cx = parseFloat(el.getAttribute('cx') || '0') || 0;
    const cy = parseFloat(el.getAttribute('cy') || '0') || 0;
    const rx = Math.max(1, parseFloat(el.getAttribute('rx') || '60') || 60);
    const ry = Math.max(1, parseFloat(el.getAttribute('ry') || '40') || 40);
    const node: VectorEllipseNode = {
      ...base,
      type: 'ellipse',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '타원',
      x: base.x + cx - rx,
      y: base.y + cy - ry,
      width: rx * 2,
      height: ry * 2,
    };
    return node;
  }

  if (tag === 'line') {
    const x1 = parseFloat(el.getAttribute('x1') || '0') || 0;
    const y1 = parseFloat(el.getAttribute('y1') || '0') || 0;
    const x2 = parseFloat(el.getAttribute('x2') || '100') || 100;
    const y2 = parseFloat(el.getAttribute('y2') || '0') || 0;
    const node: VectorLineNode = {
      ...base,
      type: 'line',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '선',
      fill: 'none',
      stroke: stroke === 'none' ? '#ffffff' : stroke,
      strokeWidth: strokeWidth || 4,
      x: base.x + x1,
      y: base.y + y1,
      x2: x2 - x1,
      y2: y2 - y1,
    };
    return node;
  }

  if (tag === 'polygon' || tag === 'polyline') {
    const d = parsePointsToPathD(el.getAttribute('points') || '', tag === 'polygon');
    if (!d) return null;
    const bb = measurePathBBoxInDom(d);
    const node: VectorPathNode = {
      ...base,
      type: 'path',
      name: el.getAttribute('data-name') || el.getAttribute('id') || (tag === 'polygon' ? '다각형' : '폴리라인'),
      d,
      width: bb.width,
      height: bb.height,
      pathOffsetX: bb.x,
      pathOffsetY: bb.y,
    };
    return node;
  }

  if (tag === 'path') {
    const d = (el.getAttribute('d') || '').trim();
    if (!d) return null;
    const bb = measurePathBBoxInDom(d);
    const node: VectorPathNode = {
      ...base,
      type: 'path',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '패스',
      d,
      width: bb.width,
      height: bb.height,
      pathOffsetX: bb.x,
      pathOffsetY: bb.y,
    };
    return node;
  }

  if (tag === 'text') {
    const text = (el.textContent || '').trim();
    if (!text) return null;
    const fontSize = Math.max(8, parseFloat(getAttrOrStyle(el, 'font-size', styleMap) || '48') || 48);
    const fontFamily = getAttrOrStyle(el, 'font-family', styleMap) || 'Noto Sans KR, sans-serif';
    const fwAttr = getAttrOrStyle(el, 'font-weight', styleMap) || 'normal';
    const fontWeight: 'normal' | 'bold' =
      fwAttr === 'bold' || Number(fwAttr) >= 600 ? 'bold' : 'normal';
    const x = parseFloat(el.getAttribute('x') || '0') || 0;
    const y = parseFloat(el.getAttribute('y') || '0') || 0;
    const measured = measureTextSize(text, fontSize, fontFamily, fontWeight);
    const node: VectorTextNode = {
      ...base,
      type: 'text',
      name: el.getAttribute('data-name') || text.slice(0, 14) || '텍스트',
      text,
      fontSize,
      fontFamily,
      fontWeight,
      x: base.x + x,
      y: base.y + y - fontSize * 0.9,
      width: measured.width,
      height: measured.height,
    };
    return node;
  }

  if (tag === 'image') {
    const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
    if (!href) return null;
    const x = parseFloat(el.getAttribute('x') || '0') || 0;
    const y = parseFloat(el.getAttribute('y') || '0') || 0;
    const width = Math.max(1, parseFloat(el.getAttribute('width') || '400') || 400);
    const height = Math.max(1, parseFloat(el.getAttribute('height') || '400') || 400);
    const node: VectorImageNode = {
      ...base,
      type: 'image',
      name: el.getAttribute('data-name') || el.getAttribute('id') || '이미지',
      href,
      x: base.x + x,
      y: base.y + y,
      width,
      height,
    };
    return node;
  }

  if (tag === 'g') {
    const children: VectorNode[] = [];
    for (const childEl of Array.from(el.children)) {
      const childNode = parseElementToNode(childEl, nextInherited, clipPathMap, cssRules);
      if (childNode) children.push(childNode);
    }

    // Check if this group has a clip-path reference
    const clipAttr = getAttrOrStyle(el, 'clip-path', styleMap);
    let clipMask: VectorNode | undefined;
    if (clipAttr) {
      const m = clipAttr.match(/url\(#([^)]+)\)/);
      if (m && clipPathMap.has(m[1])) {
        const clipEl = clipPathMap.get(m[1])!;
        const firstChild = clipEl.firstElementChild;
        if (firstChild) {
          clipMask =
            parseElementToNode(
              firstChild,
              { fill: '#ffffff', stroke: 'none', strokeWidth: 0, opacity: 1 },
              clipPathMap,
              cssRules,
            ) ?? undefined;
        }
      }
    }

    if (children.length === 0 && !clipMask) return null;

    // Unwrap trivial single-wrapper groups that have no transform/clip/opacity when parsing root
    const node: VectorGroupNode = {
      ...base,
      type: 'group',
      name:
        el.getAttribute('data-name') ||
        (clipMask ? '클리핑 그룹' : el.getAttribute('id') || '그룹'),
      children,
      clipMask,
    };
    return node;
  }

  return null;
}

/**
 * Parses an SVG text string into an editable VectorDocument.
 * Centers all imported objects around (0, 0) (the canvas center point).
 */
export function parseSvgToVectorDoc(svgText: string): VectorDocument {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.documentElement;

  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') {
    return { width: 1080, height: 1080, defsHtml: '', nodes: [] };
  }

  const vb = svgEl.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const vbW = vb && vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : 0;
  const vbH = vb && vb.length === 4 && Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : 0;
  const attrW = parseFloat(svgEl.getAttribute('width') || '');
  const attrH = parseFloat(svgEl.getAttribute('height') || '');

  const width = Math.round(vbW > 0 ? vbW : Number.isFinite(attrW) && attrW > 0 ? attrW : 1080);
  const height = Math.round(vbH > 0 ? vbH : Number.isFinite(attrH) && attrH > 0 ? attrH : 1080);

  // Collect <clipPath> definitions and preserve other <defs>
  const clipPathMap = new Map<string, Element>();
  const preservedDefs: string[] = [];
  const serializer = new XMLSerializer();

  for (const defsEl of Array.from(svgEl.querySelectorAll('defs'))) {
    for (const defChild of Array.from(defsEl.children)) {
      if (defChild.tagName.toLowerCase() === 'clippath') {
        const cid = defChild.getAttribute('id');
        if (cid) clipPathMap.set(cid, defChild);
      } else {
        preservedDefs.push(serializer.serializeToString(defChild));
      }
    }
  }
  for (const cp of Array.from(svgEl.querySelectorAll('clipPath'))) {
    const cid = cp.getAttribute('id');
    if (cid && !clipPathMap.has(cid)) clipPathMap.set(cid, cp);
  }

  // Parse CSS <style> rules (Illustrator / Figma / Canva exports)
  const cssRules = parseCssStyleBlocks(svgEl);

  // Check if this SVG was saved by our own Vector Editor (data-center-origin="1")
  const centerRoot = svgEl.querySelector(':scope > g[data-center-origin="1"]');
  const rootChildren = centerRoot ? Array.from(centerRoot.children) : Array.from(svgEl.children);

  const inherited = { fill: '#000000', stroke: 'none', strokeWidth: 0, opacity: 1 };
  let nodes: VectorNode[] = [];
  for (const child of rootChildren) {
    const parsed = parseElementToNode(child, inherited, clipPathMap, cssRules);
    if (parsed) nodes.push(parsed);
  }

  // For external SVGs, unwrap redundant single top-level container <g> layers (e.g. Illustrator Layer_1)
  // so individual vector shapes/paths are immediately selectable and editable
  if (!centerRoot) {
    while (
      nodes.length === 1 &&
      nodes[0].type === 'group' &&
      !nodes[0].clipMask &&
      nodes[0].children.length > 0
    ) {
      const g = nodes[0];
      nodes = g.children.map((c) => ({
        ...c,
        x: c.x + g.x,
        y: c.y + g.y,
        scaleX: c.scaleX * g.scaleX,
        scaleY: c.scaleY * g.scaleY,
        rotation: c.rotation + g.rotation,
        opacity: Math.max(0, Math.min(1, c.opacity * g.opacity)),
      }));
    }
  }

  // If external SVG (not saved with data-center-origin), center all imported objects around (0, 0)
  if (!centerRoot && nodes.length > 0) {
    const combined = getCombinedBounds(nodes);
    if (combined) {
      const centerX = combined.x + combined.width / 2;
      const centerY = combined.y + combined.height / 2;
      for (const n of nodes) {
        n.x -= centerX;
        n.y -= centerY;
      }
    }
  }

  return {
    width: Math.max(64, width),
    height: Math.max(64, height),
    defsHtml: preservedDefs.join('\n'),
    nodes,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeNodeToSvg(node: VectorNode, clipDefs: string[]): string {
  if (!node.visible) return '';

  const tf = getNodeTransformCss(node);
  const tfAttr = tf ? ` transform="${tf}"` : '';
  const opacityAttr = node.opacity < 0.999 ? ` opacity="${node.opacity.toFixed(3)}"` : '';
  const nameAttr = node.name ? ` data-name="${escapeXml(node.name)}"` : '';
  const dash = strokeStyleToDasharray(node.strokeStyle, node.strokeWidth);
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
  const fillRuleAttr = node.fillRule ? ` fill-rule="${node.fillRule}"` : '';
  const paintAttrs = `fill="${escapeXml(node.fill)}" stroke="${escapeXml(node.stroke)}" stroke-width="${node.strokeWidth}"${dashAttr}${fillRuleAttr}`;

  switch (node.type) {
    case 'rect':
      return `<rect x="0" y="0" width="${node.width.toFixed(2)}" height="${node.height.toFixed(2)}" rx="${node.rx.toFixed(2)}" ry="${node.rx.toFixed(2)}" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr} />`;
    case 'ellipse':
      return `<ellipse cx="${(node.width / 2).toFixed(2)}" cy="${(node.height / 2).toFixed(2)}" rx="${(node.width / 2).toFixed(2)}" ry="${(node.height / 2).toFixed(2)}" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr} />`;
    case 'line':
      return `<line x1="0" y1="0" x2="${node.x2.toFixed(2)}" y2="${node.y2.toFixed(2)}" stroke-linecap="round" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr} />`;
    case 'polygon': {
      const pts = buildPolygonPoints(node.width, node.height, node.sides, node.isStar);
      return `<polygon points="${pts}" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr} />`;
    }
    case 'path':
      return `<path d="${escapeXml(node.d)}" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr} />`;
    case 'text': {
      const lines = (node.text || '').split('\n');
      const tspans = lines
        .map(
          (line, idx) =>
            `<tspan x="0" dy="${idx === 0 ? '0' : (node.fontSize * 1.25).toFixed(2)}">${escapeXml(line)}</tspan>`,
        )
        .join('');
      return `<text x="0" y="${(node.fontSize * 0.9).toFixed(2)}" font-size="${node.fontSize}" font-family="${escapeXml(node.fontFamily)}" font-weight="${node.fontWeight}" ${paintAttrs}${opacityAttr}${tfAttr}${nameAttr}>${tspans}</text>`;
    }
    case 'image':
      return `<image x="0" y="0" width="${node.width.toFixed(2)}" height="${node.height.toFixed(2)}" href="${escapeXml(node.href)}" preserveAspectRatio="none"${opacityAttr}${tfAttr}${nameAttr} />`;
    case 'group': {
      let clipAttr = '';
      if (node.clipMask) {
        const clipId = `clip_${node.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
        const maskSvg = serializeNodeToSvg(node.clipMask, clipDefs);
        clipDefs.push(`<clipPath id="${clipId}">${maskSvg}</clipPath>`);
        clipAttr = ` clip-path="url(#${clipId})"`;
      }
      const inner = node.children.map((c) => serializeNodeToSvg(c, clipDefs)).join('\n');
      return `<g${clipAttr}${opacityAttr}${tfAttr}${nameAttr}>\n${inner}\n</g>`;
    }
  }
}

export function serializeVectorDocToSvg(doc: VectorDocument): string {
  const clipDefs: string[] = [];
  const body = doc.nodes.map((n) => serializeNodeToSvg(n, clipDefs)).join('\n');
  const allDefs = [doc.defsHtml, ...clipDefs].filter(Boolean).join('\n');
  const defsBlock = allDefs ? `<defs>\n${allDefs}\n</defs>\n` : '';
  const halfW = (doc.width / 2).toFixed(2);
  const halfH = (doc.height / 2).toFixed(2);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">
${defsBlock}<g data-center-origin="1" transform="translate(${halfW} ${halfH})">
${body}
</g>
</svg>`;
}

export async function rasterizeSvgStringToPngDataUrl(
  svgText: string,
  width: number,
  height: number,
  maxDim = 2160,
): Promise<string> {
  const scale = maxDim / Math.max(width, height, 1);
  const outW = Math.max(2, Math.round(width * scale));
  const outH = Math.max(2, Math.round(height * scale));

  // Ensure explicit output width/height on svg tag for sharp rasterization
  const sizedSvg = svgText.replace(
    /<svg\b([^>]*)>/i,
    (_m, attrs: string) => {
      const cleaned = attrs
        .replace(/\bwidth="[^"]*"/gi, '')
        .replace(/\bheight="[^"]*"/gi, '');
      return `<svg${cleaned} width="${outW}" height="${outH}">`;
    },
  );

  const blob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('캔버스 컨텍스트를 생성할 수 없습니다.'));
          return;
        }
        ctx.clearRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);
        try {
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('SVG를 PNG로 변환할 수 없습니다.'));
      img.src = blobUrl;
    });
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/* ============================================================================
 * Text-to-Outlines (Vectorization) via 4x Supersampled Marching Squares + RDP
 * Works offline with any Korean / English / System font and preserves holes!
 * ============================================================================ */

interface Pt {
  x: number;
  y: number;
}

function rdpSimplify(points: Pt[], epsilon: number): Pt[] {
  if (points.length <= 2) return points;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;

  let maxDist = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    let dist: number;
    if (lenSq === 0) {
      dist = Math.hypot(p.x - first.x, p.y - first.y);
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - first.x) * dx + (p.y - first.y) * dy) / lenSq));
      const projX = first.x + t * dx;
      const projY = first.y + t * dy;
      dist = Math.hypot(p.x - projX, p.y - projY);
    }
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Converts a VectorTextNode into a pure vector VectorPathNode (<path fill-rule="evenodd" />).
 */
export function vectorizeTextNodeToPath(node: VectorTextNode): VectorPathNode {
  const supersample = 4;
  const pad = Math.ceil(node.fontSize * 0.35);
  const measured = measureTextSize(node.text, node.fontSize, node.fontFamily, node.fontWeight);
  const logicalW = Math.max(node.width, measured.width);
  const logicalH = Math.max(node.height, measured.height);

  const cw = Math.min(4096, Math.ceil((logicalW + pad * 2) * supersample));
  const ch = Math.min(2048, Math.ceil((logicalH + pad * 2) * supersample));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('글자 외곽선 변환용 캔버스를 생성할 수 없습니다.');
  }

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `${node.fontWeight} ${node.fontSize * supersample}px ${node.fontFamily}`;

  const lines = (node.text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const ly = (pad + node.fontSize * 0.9 + i * node.fontSize * 1.25) * supersample;
    ctx.fillText(lines[i], pad * supersample, ly);
  }

  const imgData = ctx.getImageData(0, 0, cw, ch).data;
  const isInside = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= cw || y >= ch) return false;
    return imgData[(y * cw + x) * 4 + 3] >= 128;
  };

  // Extract directed boundary segments between filled and empty pixels
  // Grid vertices are integer coordinates (0..cw, 0..ch)
  const edges = new Map<string, Pt[]>();
  const addEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const key = `${x1},${y1}`;
    const arr = edges.get(key);
    if (arr) arr.push({ x: x2, y: y2 });
    else edges.set(key, [{ x: x2, y: y2 }]);
  };

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!isInside(x, y)) continue;
      // Top edge
      if (!isInside(x, y - 1)) addEdge(x, y, x + 1, y);
      // Right edge
      if (!isInside(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      // Bottom edge
      if (!isInside(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      // Left edge
      if (!isInside(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }

  // Chain directed edges into closed loops
  const loops: Pt[][] = [];
  for (const [startKey, nextList] of edges.entries()) {
    while (nextList.length > 0) {
      const [sx, sy] = startKey.split(',').map(Number);
      const loop: Pt[] = [{ x: sx, y: sy }];
      let curr = nextList.pop()!;
      let guard = 0;
      while ((curr.x !== sx || curr.y !== sy) && guard < 200000) {
        guard++;
        loop.push(curr);
        const key = `${curr.x},${curr.y}`;
        const list = edges.get(key);
        if (!list || list.length === 0) break;
        curr = list.pop()!;
      }
      if (loop.length >= 4) {
        loops.push(loop);
      }
    }
  }

  // Simplify each loop & convert back to logical coordinates
  const pathParts: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const loop of loops) {
    // 1) Remove collinear intermediate points first
    const compact: Pt[] = [];
    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const curr = loop[i];
      const next = loop[(i + 1) % loop.length];
      const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
      if (cross !== 0) compact.push(curr);
    }
    if (compact.length < 3) continue;

    // 2) Ramer-Douglas-Peucker simplification (epsilon = 0.85 in 4x pixel space ≈ 0.21 logical px)
    const closed = [...compact, compact[0]];
    const simplified = rdpSimplify(closed, 0.85);
    if (simplified.length < 4) continue;
    simplified.pop(); // remove duplicate end point

    const mapped = simplified.map((p) => {
      const lx = p.x / supersample - pad;
      const ly = p.y / supersample - pad;
      if (lx < minX) minX = lx;
      if (ly < minY) minY = ly;
      if (lx > maxX) maxX = lx;
      if (ly > maxY) maxY = ly;
      return { x: lx, y: ly };
    });

    const cmds = [`M ${mapped[0].x.toFixed(2)} ${mapped[0].y.toFixed(2)}`];
    for (let i = 1; i < mapped.length; i++) {
      cmds.push(`L ${mapped[i].x.toFixed(2)} ${mapped[i].y.toFixed(2)}`);
    }
    cmds.push('Z');
    pathParts.push(cmds.join(' '));
  }

  if (pathParts.length === 0 || !Number.isFinite(minX)) {
    throw new Error('변환할 글자 윤곽을 찾을 수 없습니다.');
  }

  return {
    id: uuidv4(),
    type: 'path',
    name: `${node.name} (외곽선)`,
    visible: node.visible,
    locked: node.locked,
    x: node.x,
    y: node.y,
    scaleX: node.scaleX,
    scaleY: node.scaleY,
    rotation: node.rotation,
    opacity: node.opacity,
    fill: node.fill,
    stroke: node.stroke,
    strokeWidth: node.strokeWidth,
    strokeStyle: node.strokeStyle,
    fillRule: 'evenodd',
    d: pathParts.join(' '),
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    pathOffsetX: minX,
    pathOffsetY: minY,
  };
}
