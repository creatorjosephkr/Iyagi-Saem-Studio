import fsp from 'node:fs/promises';
import zlib from 'node:zlib';

type Matrix2D = [number, number, number, number, number, number]; // [a, b, c, d, e, f]

interface GraphicsState {
  ctm: Matrix2D;
  fill: string;
  stroke: string;
  strokeWidth: number;
  clipId: string | null;
}

interface ParsedPdfObject {
  id: string;
  dict: string;
  stream: Buffer | null;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function cmykToHex(c: number, m: number, y: number, k: number): string {
  const r = (1 - Math.min(1, Math.max(0, c))) * (1 - Math.min(1, Math.max(0, k)));
  const g = (1 - Math.min(1, Math.max(0, m))) * (1 - Math.min(1, Math.max(0, k)));
  const b = (1 - Math.min(1, Math.max(0, y))) * (1 - Math.min(1, Math.max(0, k)));
  return rgbToHex(r, g, b);
}

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function matrixScaleFactor(m: Matrix2D): number {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return (sx + sy) / 2 || 1;
}

function inflatePdfStream(raw: Buffer): Buffer | null {
  try {
    return zlib.inflateSync(raw);
  } catch {
    try {
      return zlib.inflateRawSync(raw);
    } catch {
      return null;
    }
  }
}

function parsePdfObjects(buf: Buffer): Map<string, ParsedPdfObject> {
  const text = buf.toString('latin1');
  const objects = new Map<string, ParsedPdfObject>();
  const objRegex = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;

  while ((match = objRegex.exec(text)) !== null) {
    const id = `${match[1]} ${match[2]}`;
    const bodyStart = match.index + match[0].length;
    const endObjIdx = text.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;

    const bodyText = text.slice(bodyStart, endObjIdx);
    const streamKwIdx = bodyText.indexOf('stream');
    let dict = bodyText;
    let stream: Buffer | null = null;

    if (streamKwIdx !== -1) {
      dict = bodyText.slice(0, streamKwIdx);
      let sStart = bodyStart + streamKwIdx + 6;
      if (buf[sStart] === 0x0d && buf[sStart + 1] === 0x0a) sStart += 2;
      else if (buf[sStart] === 0x0a || buf[sStart] === 0x0d) sStart += 1;

      const endStreamRel = bodyText.lastIndexOf('endstream');
      if (endStreamRel !== -1) {
        let sEnd = bodyStart + endStreamRel;
        while (sEnd > sStart && (buf[sEnd - 1] === 0x0a || buf[sEnd - 1] === 0x0d)) {
          sEnd--;
        }
        const rawSlice = buf.subarray(sStart, sEnd);
        if (/\/FlateDecode\b/.test(dict)) {
          stream = inflatePdfStream(rawSlice);
        } else if (!/\/Filter\b/.test(dict)) {
          stream = Buffer.from(rawSlice);
        }
      }
    }

    objects.set(id, { id, dict, stream });
  }

  return objects;
}

function extractPdfBox(text: string): [number, number, number, number] | null {
  for (const boxName of ['ArtBox', 'CropBox', 'TrimBox', 'MediaBox']) {
    const re = new RegExp(
      `\\/${boxName}\\s*\\[\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s*\\]`,
    );
    const m = text.match(re);
    if (m) {
      const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
      if (nums.every(Number.isFinite) && nums[2] > nums[0] && nums[3] > nums[1]) {
        return nums as [number, number, number, number];
      }
    }
  }
  return null;
}

function tokenizeContentStream(str: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = str.length;

  while (i < len) {
    const ch = str[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0') {
      i++;
      continue;
    }

    // Comment
    if (ch === '%') {
      while (i < len && str[i] !== '\n' && str[i] !== '\r') i++;
      continue;
    }

    // Literal string (...)
    if (ch === '(') {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        if (str[i] === '\\') {
          i += 2;
          continue;
        }
        if (str[i] === '(') depth++;
        else if (str[i] === ')') depth--;
        i++;
      }
      tokens.push('(str)');
      continue;
    }

    // ASCII85 <~...~>, Hex string <...> or dict <<...>>
    if (ch === '<') {
      if (str[i + 1] === '~') {
        i += 2;
        while (i < len - 1 && !(str[i] === '~' && str[i + 1] === '>')) i++;
        if (i < len - 1) i += 2;
        tokens.push('<~a85~>');
      } else if (str[i + 1] === '<') {
        tokens.push('<<');
        i += 2;
      } else {
        i++;
        while (i < len && str[i] !== '>') i++;
        if (i < len) i++;
        tokens.push('<hex>');
      }
      continue;
    }
    if (ch === '>' && str[i + 1] === '>') {
      tokens.push('>>');
      i += 2;
      continue;
    }

    // Array or procedure delimiters
    if (ch === '[' || ch === ']' || ch === '{' || ch === '}') {
      tokens.push(ch);
      i++;
      continue;
    }

    // Name /Foo
    if (ch === '/') {
      const start = i;
      i++;
      while (
        i < len &&
        !' \t\r\n\f\0()<>[]{}/%'.includes(str[i])
      ) {
        i++;
      }
      tokens.push(str.slice(start, i));
      continue;
    }

    // Number or operator
    const start = i;
    while (
      i < len &&
      !' \t\r\n\f\0()<>[]{}/%'.includes(str[i])
    ) {
      i++;
    }
    tokens.push(str.slice(start, i));
  }

  return tokens;
}

function preprocessPostScriptTokens(tokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    // Skip Level-2 fallback blocks: `level3 not { ... } if`
    if (
      tokens[i] === 'level3' &&
      tokens[i + 1] === 'not' &&
      tokens[i + 2] === '{'
    ) {
      let depth = 1;
      i += 3;
      while (i < tokens.length && depth > 0) {
        if (tokens[i] === '{') depth++;
        else if (tokens[i] === '}') depth--;
        i++;
      }
      if (tokens[i] === 'if') i++;
      continue;
    }
    out.push(tokens[i]);
    i++;
  }
  return out;
}

function executeVectorTokens(
  tokens: string[],
  box: [number, number, number, number],
  formResolver?: (name: string) => { tokens: string[]; matrix?: Matrix2D } | null,
): { paths: string[]; clipDefs: string[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } } {
  const [boxX0, , , boxY1] = box;
  const paths: string[] = [];
  const clipDefs: string[] = [];
  let clipCounter = 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const toSvgPt = (ctm: Matrix2D, x: number, y: number): [number, number] => {
    const [px, py] = applyMatrix(ctm, x, y);
    const sx = px - boxX0;
    const sy = boxY1 - py;
    if (sx < minX) minX = sx;
    if (sy < minY) minY = sy;
    if (sx > maxX) maxX = sx;
    if (sy > maxY) maxY = sy;
    return [sx, sy];
  };

  const stateStack: GraphicsState[] = [];
  let state: GraphicsState = {
    ctm: [1, 0, 0, 1, 0, 0],
    fill: '#000000',
    stroke: '#000000',
    strokeWidth: 1,
    clipId: null,
  };

  let currentPath: string[] = [];
  let currX = 0;
  let currY = 0;
  let pendingClip = false;
  let pendingClipRule: 'nonzero' | 'evenodd' = 'nonzero';
  const operands: string[] = [];

  const popNums = (count: number): number[] | null => {
    if (operands.length < count) return null;
    const slice = operands.slice(operands.length - count);
    const nums = slice.map(Number);
    if (!nums.every(Number.isFinite)) return null;
    return nums;
  };

  const popMatrixNums = (): number[] | null => {
    const cleaned = operands.filter((o) => o !== '[' && o !== ']');
    if (cleaned.length < 6) return null;
    const slice = cleaned.slice(cleaned.length - 6);
    const nums = slice.map(Number);
    if (!nums.every(Number.isFinite)) return null;
    return nums;
  };

  const emitPaintedPath = (doFill: boolean, doStroke: boolean, fillRule: 'nonzero' | 'evenodd', closeFirst: boolean) => {
    if (closeFirst && currentPath.length > 0) {
      currentPath.push('Z');
    }
    const d = currentPath.join(' ').trim();
    if (pendingClip && d) {
      clipCounter++;
      const cid = `aiclip_${clipCounter}`;
      clipDefs.push(
        `<clipPath id="${cid}"><path d="${d}" fill-rule="${pendingClipRule}" /></clipPath>`,
      );
      state.clipId = cid;
      pendingClip = false;
    }
    if (d && (doFill || doStroke)) {
      const fillAttr = doFill ? state.fill : 'none';
      const strokeAttr = doStroke ? state.stroke : 'none';
      const sw = doStroke ? Math.max(0.5, state.strokeWidth * matrixScaleFactor(state.ctm)) : 0;
      const frAttr = fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
      const clipAttr = state.clipId ? ` clip-path="url(#${state.clipId})"` : '';
      paths.push(
        `<path d="${d}" fill="${fillAttr}" stroke="${strokeAttr}" stroke-width="${sw.toFixed(2)}"${frAttr}${clipAttr} />`,
      );
    }
    currentPath = [];
  };

  const runTokens = (toks: string[], depth: number) => {
    if (depth > 8) return;
    let inArray = false;

    for (const tok of toks) {
      if (tok === '[') {
        inArray = true;
        operands.push(tok);
        continue;
      }
      if (tok === ']') {
        inArray = false;
        operands.push(tok);
        continue;
      }
      if (inArray) {
        operands.push(tok);
        continue;
      }

      // Numeric or name or string literal => operand
      if (
        tok.startsWith('/') ||
        tok.startsWith('(') ||
        tok.startsWith('<') ||
        /^-?(?:\d+\.?\d*|\.\d+)$/.test(tok)
      ) {
        operands.push(tok);
        continue;
      }

      // Operators
      switch (tok) {
        case 'q':
        case 'gsave':
        case 'pgsv': {
          stateStack.push({ ...state, ctm: [...state.ctm] as Matrix2D });
          break;
        }
        case 'Q':
        case 'grestore':
        case 'pgrs':
        case 'pgre': {
          const prev = stateStack.pop();
          if (prev) state = prev;
          break;
        }
        case 'cm':
        case 'concat':
        case 'ct': {
          const n = popMatrixNums();
          if (n) {
            state.ctm = multiplyMatrix(state.ctm, n as Matrix2D);
          }
          break;
        }
        case 'translate': {
          const n = popNums(2);
          if (n) state.ctm = multiplyMatrix(state.ctm, [1, 0, 0, 1, n[0], n[1]]);
          break;
        }
        case 'scale': {
          const n = popNums(2);
          if (n) state.ctm = multiplyMatrix(state.ctm, [n[0], 0, 0, n[1], 0, 0]);
          break;
        }
        case 'rotate': {
          const n = popNums(1);
          if (n) {
            const rad = (n[0] * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            state.ctm = multiplyMatrix(state.ctm, [cos, sin, -sin, cos, 0, 0]);
          }
          break;
        }
        case 'w':
        case 'lw':
        case 'setlinewidth': {
          const n = popNums(1);
          if (n) state.strokeWidth = Math.max(0, n[0]);
          break;
        }
        case 'g':
        case 'gray':
        case 'setgray': {
          const n = popNums(1);
          if (n) state.fill = rgbToHex(n[0], n[0], n[0]);
          break;
        }
        case 'G': {
          const n = popNums(1);
          if (n) state.stroke = rgbToHex(n[0], n[0], n[0]);
          break;
        }
        case 'rg':
        case 'rgb':
        case 'Xa':
        case 'setrgbcolor': {
          const n = popNums(3);
          if (n) state.fill = rgbToHex(n[0], n[1], n[2]);
          break;
        }
        case 'RG':
        case 'XA': {
          const n = popNums(3);
          if (n) state.stroke = rgbToHex(n[0], n[1], n[2]);
          break;
        }
        case 'k':
        case 'cmyk':
        case 'setcmykcolor': {
          const n = popNums(4);
          if (n) state.fill = cmykToHex(n[0], n[1], n[2], n[3]);
          break;
        }
        case 'K': {
          const n = popNums(4);
          if (n) state.stroke = cmykToHex(n[0], n[1], n[2], n[3]);
          break;
        }
        case 'setpattern': {
          // Neutral light fill fallback for PostScript shading/pattern fills
          state.fill = '#f8f8f8';
          break;
        }
        case 'sc':
        case 'scn': {
          const nums = operands.filter((o) => /^-?(?:\d+\.?\d*|\.\d+)$/.test(o)).map(Number);
          if (nums.length === 4) state.fill = cmykToHex(nums[0], nums[1], nums[2], nums[3]);
          else if (nums.length === 3) state.fill = rgbToHex(nums[0], nums[1], nums[2]);
          else if (nums.length === 1) state.fill = rgbToHex(nums[0], nums[0], nums[0]);
          break;
        }
        case 'SC':
        case 'SCN': {
          const nums = operands.filter((o) => /^-?(?:\d+\.?\d*|\.\d+)$/.test(o)).map(Number);
          if (nums.length === 4) state.stroke = cmykToHex(nums[0], nums[1], nums[2], nums[3]);
          else if (nums.length === 3) state.stroke = rgbToHex(nums[0], nums[1], nums[2]);
          else if (nums.length === 1) state.stroke = rgbToHex(nums[0], nums[0], nums[0]);
          break;
        }
        case 'm':
        case 'mo':
        case 'moveto': {
          const n = popNums(2);
          if (n) {
            currX = n[0];
            currY = n[1];
            const [sx, sy] = toSvgPt(state.ctm, currX, currY);
            currentPath.push(`M ${sx.toFixed(2)} ${sy.toFixed(2)}`);
          }
          break;
        }
        case 'l':
        case 'L':
        case 'li':
        case 'lineto': {
          const n = popNums(2);
          if (n) {
            currX = n[0];
            currY = n[1];
            const [sx, sy] = toSvgPt(state.ctm, currX, currY);
            currentPath.push(`L ${sx.toFixed(2)} ${sy.toFixed(2)}`);
          }
          break;
        }
        case 'c':
        case 'C':
        case 'cv':
        case 'curveto': {
          const n = popNums(6);
          if (n) {
            const [x1, y1] = toSvgPt(state.ctm, n[0], n[1]);
            const [x2, y2] = toSvgPt(state.ctm, n[2], n[3]);
            const [x3, y3] = toSvgPt(state.ctm, n[4], n[5]);
            currX = n[4];
            currY = n[5];
            currentPath.push(
              `C ${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)} ${x3.toFixed(2)} ${y3.toFixed(2)}`,
            );
          }
          break;
        }
        case 'v':
        case 'V': {
          const n = popNums(4);
          if (n) {
            const [x1, y1] = toSvgPt(state.ctm, currX, currY);
            const [x2, y2] = toSvgPt(state.ctm, n[0], n[1]);
            const [x3, y3] = toSvgPt(state.ctm, n[2], n[3]);
            currX = n[2];
            currY = n[3];
            currentPath.push(
              `C ${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)} ${x3.toFixed(2)} ${y3.toFixed(2)}`,
            );
          }
          break;
        }
        case 'y':
        case 'Y': {
          const n = popNums(4);
          if (n) {
            const [x1, y1] = toSvgPt(state.ctm, n[0], n[1]);
            const [x2, y2] = toSvgPt(state.ctm, n[2], n[3]);
            currX = n[2];
            currY = n[3];
            currentPath.push(
              `C ${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}`,
            );
          }
          break;
        }
        case 're': {
          const n = popNums(4);
          if (n) {
            const [rx, ry, rw, rh] = n;
            const [p1x, p1y] = toSvgPt(state.ctm, rx, ry);
            const [p2x, p2y] = toSvgPt(state.ctm, rx + rw, ry);
            const [p3x, p3y] = toSvgPt(state.ctm, rx + rw, ry + rh);
            const [p4x, p4y] = toSvgPt(state.ctm, rx, ry + rh);
            currX = rx;
            currY = ry;
            currentPath.push(
              `M ${p1x.toFixed(2)} ${p1y.toFixed(2)} L ${p2x.toFixed(2)} ${p2y.toFixed(2)} L ${p3x.toFixed(2)} ${p3y.toFixed(2)} L ${p4x.toFixed(2)} ${p4y.toFixed(2)} Z`,
            );
          }
          break;
        }
        case 'h':
        case 'cp':
        case 'closepath': {
          if (currentPath.length > 0) currentPath.push('Z');
          break;
        }
        case 'W': {
          pendingClip = true;
          pendingClipRule = 'nonzero';
          break;
        }
        case 'W*': {
          pendingClip = true;
          pendingClipRule = 'evenodd';
          break;
        }
        case 'clp': {
          pendingClip = true;
          pendingClipRule = 'nonzero';
          emitPaintedPath(false, false, 'nonzero', false);
          break;
        }
        case 'eoclp': {
          pendingClip = true;
          pendingClipRule = 'evenodd';
          emitPaintedPath(false, false, 'evenodd', false);
          break;
        }
        case 'f':
        case 'F':
        case 'fill': {
          emitPaintedPath(true, false, 'nonzero', false);
          break;
        }
        case 'f*':
        case 'ef':
        case 'eofill': {
          emitPaintedPath(true, false, 'evenodd', false);
          break;
        }
        case 'S':
        case '@':
        case 'stroke': {
          emitPaintedPath(false, true, 'nonzero', false);
          break;
        }
        case 's': {
          emitPaintedPath(false, true, 'nonzero', true);
          break;
        }
        case 'B': {
          emitPaintedPath(true, true, 'nonzero', false);
          break;
        }
        case 'B*': {
          emitPaintedPath(true, true, 'evenodd', false);
          break;
        }
        case 'b': {
          emitPaintedPath(true, true, 'nonzero', true);
          break;
        }
        case 'b*': {
          emitPaintedPath(true, true, 'evenodd', true);
          break;
        }
        case 'n':
        case 'N':
        case 'np':
        case 'newpath': {
          emitPaintedPath(false, false, 'nonzero', false);
          break;
        }
        case 'Do': {
          const xobjName = operands[operands.length - 1];
          if (xobjName && xobjName.startsWith('/') && formResolver) {
            const form = formResolver(xobjName.slice(1));
            if (form) {
              stateStack.push({ ...state, ctm: [...state.ctm] as Matrix2D });
              if (form.matrix) {
                state.ctm = multiplyMatrix(state.ctm, form.matrix);
              }
              operands.length = 0;
              runTokens(form.tokens, depth + 1);
              const prev = stateStack.pop();
              if (prev) state = prev;
            }
          }
          break;
        }
        default:
          break;
      }

      operands.length = 0;
    }
  };

  runTokens(tokens, 0);
  return { paths, clipDefs, bounds: { minX, minY, maxX, maxY } };
}

function parsePdfAiToSvg(buf: Buffer): string | null {
  const text = buf.toString('latin1');
  const box = extractPdfBox(text) ?? [0, 0, 1080, 1080];
  const objects = parsePdfObjects(buf);

  // Locate first /Type /Page object
  let pageObj: ParsedPdfObject | null = null;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Page\b/.test(obj.dict) && !/\/Type\s*\/Pages\b/.test(obj.dict)) {
      pageObj = obj;
      break;
    }
  }

  // Collect content stream buffers
  const contentStreams: Buffer[] = [];
  const xObjectMap = new Map<string, string>();

  if (pageObj) {
    // Parse /Contents ref or array of refs
    const singleRef = pageObj.dict.match(/\/Contents\s+(\d+\s+\d+)\s+R/);
    if (singleRef) {
      const target = objects.get(singleRef[1]);
      if (target?.stream) contentStreams.push(target.stream);
    } else {
      const arrMatch = pageObj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
      if (arrMatch) {
        const refRe = /(\d+\s+\d+)\s+R/g;
        let rm: RegExpExecArray | null;
        while ((rm = refRe.exec(arrMatch[1])) !== null) {
          const target = objects.get(rm[1]);
          if (target?.stream) contentStreams.push(target.stream);
        }
      }
    }

    // Collect /XObject map from inline or referenced /Resources
    let resourcesText = pageObj.dict;
    const resRef = pageObj.dict.match(/\/Resources\s+(\d+\s+\d+)\s+R/);
    if (resRef) {
      const resObj = objects.get(resRef[1]);
      if (resObj) resourcesText = resObj.dict;
    }
    const xobjMatch = resourcesText.match(/\/XObject\s*<<([\s\S]*?)>>/);
    if (xobjMatch) {
      const entryRe = /\/([^\s/[\]()<>]+)\s+(\d+\s+\d+)\s+R/g;
      let em: RegExpExecArray | null;
      while ((em = entryRe.exec(xobjMatch[1])) !== null) {
        xObjectMap.set(em[1], em[2]);
      }
    }
  }

  // Fallback: if no /Contents found, scan decoded streams containing vector path operators
  if (contentStreams.length === 0) {
    for (const obj of objects.values()) {
      if (!obj.stream) continue;
      if (/\/Subtype\s*\/Image\b/.test(obj.dict)) continue;
      const s = obj.stream.toString('latin1');
      if (/\b(?:m|l|c|re)\b/.test(s) && /\b(?:f|f\*|S|s|B|b)\b/.test(s)) {
        contentStreams.push(obj.stream);
      }
    }
  }

  if (contentStreams.length === 0) return null;

  const combinedStr = contentStreams.map((b) => b.toString('latin1')).join('\n');
  const tokens = tokenizeContentStream(combinedStr);

  const formResolver = (name: string) => {
    const refId = xObjectMap.get(name);
    if (!refId) return null;
    const obj = objects.get(refId);
    if (!obj?.stream || !/\/Subtype\s*\/Form\b/.test(obj.dict)) return null;
    let matrix: Matrix2D | undefined;
    const mm = obj.dict.match(
      /\/Matrix\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/,
    );
    if (mm) {
      matrix = [
        Number(mm[1]),
        Number(mm[2]),
        Number(mm[3]),
        Number(mm[4]),
        Number(mm[5]),
        Number(mm[6]),
      ];
    }
    return {
      tokens: tokenizeContentStream(obj.stream.toString('latin1')),
      matrix,
    };
  };

  const { paths, clipDefs } = executeVectorTokens(tokens, box, formResolver);
  if (paths.length === 0) return null;

  const width = Math.max(1, Math.round(box[2] - box[0]));
  const height = Math.max(1, Math.round(box[3] - box[1]));
  const defsBlock = clipDefs.length > 0 ? `<defs>\n${clipDefs.join('\n')}\n</defs>\n` : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${defsBlock}${paths.join('\n')}
</svg>`;
}

function parseEpsOrLegacyAiToSvg(buf: Buffer): string | null {
  // Handle DOS EPS Binary Header (magic: C5 D0 D3 C6) — slice out only the PostScript section
  let psBuf = buf;
  if (
    buf.length >= 12 &&
    buf[0] === 0xc5 &&
    buf[1] === 0xd0 &&
    buf[2] === 0xd3 &&
    buf[3] === 0xc6
  ) {
    const psOff = buf.readUInt32LE(4);
    const psLen = buf.readUInt32LE(8);
    if (psOff >= 12 && psLen > 0 && psOff + psLen <= buf.length) {
      psBuf = buf.subarray(psOff, psOff + psLen);
    }
  }

  let text = psBuf.toString('latin1');
  // Strip binary preview sections if present
  text = text.replace(/%%BeginPreview:[\s\S]*?%%EndPreview/g, '');
  text = text.replace(/%%BeginBinary:[\s\S]*?%%EndBinary/g, '');

  const bbMatch =
    text.match(/%%HiResBoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/) ||
    text.match(/%%BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);

  const box: [number, number, number, number] = bbMatch
    ? [Number(bbMatch[1]), Number(bbMatch[2]), Number(bbMatch[3]), Number(bbMatch[4])]
    : [0, 0, 1080, 1080];

  // Focus on clean page body between %%EndPageSetup (or %%EndSetup / %%EndProlog) and %%Trailer
  const pageSetupIdx = text.indexOf('%%EndPageSetup');
  const setupIdx = text.indexOf('%%EndSetup');
  const prologIdx = text.indexOf('%%EndProlog');
  const bodyStart =
    pageSetupIdx !== -1
      ? pageSetupIdx + 14
      : setupIdx !== -1
        ? setupIdx + 10
        : prologIdx !== -1
          ? prologIdx + 11
          : 0;

  const trailerIdx = text.indexOf('%%Trailer', bodyStart);
  const aiPrivIdx = text.indexOf('%AI9_PrivateDataBegin', bodyStart);
  const bodyEnd =
    trailerIdx !== -1
      ? trailerIdx
      : aiPrivIdx !== -1
        ? aiPrivIdx
        : text.length;

  const body = text.slice(bodyStart, bodyEnd);

  const tokens = preprocessPostScriptTokens(tokenizeContentStream(body));
  const { paths, clipDefs, bounds } = executeVectorTokens(tokens, box);
  if (paths.length === 0) return null;

  const width = Math.max(1, Math.round(box[2] - box[0]) || Math.round(bounds.maxX - bounds.minX) || 1080);
  const height = Math.max(1, Math.round(box[3] - box[1]) || Math.round(bounds.maxY - bounds.minY) || 1080);
  const defsBlock = clipDefs.length > 0 ? `<defs>\n${clipDefs.join('\n')}\n</defs>\n` : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${defsBlock}${paths.join('\n')}
</svg>`;
}

/**
 * Pure Node/TypeScript native converter for Adobe Illustrator (.ai) and EPS (.eps) files
 * into editable SVG vector paths without any external CLI dependencies.
 */
export async function convertAiEpsToSvgNative(
  sourcePath: string,
  outputSvgPath: string,
): Promise<string | null> {
  const buf = await fsp.readFile(sourcePath);
  const head = buf.subarray(0, 1024).toString('latin1');
  const isPdf = head.includes('%PDF-');

  let svgText: string | null = null;
  if (isPdf) {
    svgText = parsePdfAiToSvg(buf);
  }
  if (!svgText) {
    svgText = parseEpsOrLegacyAiToSvg(buf);
  }
  if (!svgText) return null;

  await fsp.writeFile(outputSvgPath, svgText, 'utf-8');
  return outputSvgPath;
}
