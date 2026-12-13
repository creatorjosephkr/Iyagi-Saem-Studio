import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { convertAiEpsToSvgNative } from '../src/main/services/nativeVectorParser';

describe('nativeVectorParser (AI / EPS -> SVG)', () => {
  it('parses a PDF-compatible FlateDecode .ai file into editable SVG paths', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vec-test-'));
    try {
      const aiPath = path.join(tmpDir, 'sample.ai');
      const svgPath = path.join(tmpDir, 'sample.svg');

      const streamText = [
        'q',
        '1 0 0 rg',
        '100 100 200 150 re f',
        '0 0 1 RG 3 w',
        '50 50 m 150 200 l 250 100 300 250 350 150 c S',
        'Q',
      ].join('\n');
      const compressed = zlib.deflateSync(Buffer.from(streamText, 'latin1'));

      const pdfParts = [
        Buffer.from(
          '%PDF-1.5\n' +
            '1 0 obj\n<< /Type /Page /MediaBox [0 0 500 500] /Contents 2 0 R >>\nendobj\n' +
            `2 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
          'latin1',
        ),
        compressed,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
      ];
      await fsp.writeFile(aiPath, Buffer.concat(pdfParts));

      const out = await convertAiEpsToSvgNative(aiPath, svgPath);
      expect(out).toBe(svgPath);

      const svg = await fsp.readFile(svgPath, 'utf-8');
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 500 500"');
      expect(svg).toContain('fill="#ff0000"');
      expect(svg).toContain('stroke="#0000ff"');
      expect(svg).toContain('M 50.00 450.00 L 150.00 300.00 C');
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses a classic PostScript .eps file into editable SVG paths', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vec-eps-'));
    try {
      const epsPath = path.join(tmpDir, 'icon.eps');
      const svgPath = path.join(tmpDir, 'icon.svg');

      const epsText = [
        '%!PS-Adobe-3.0 EPSF-3.0',
        '%%BoundingBox: 0 0 400 400',
        '%%EndProlog',
        '0 1 1 0 setcmykcolor',
        '100 100 moveto 300 100 lineto 200 300 lineto closepath fill',
        '%%EOF',
      ].join('\n');
      await fsp.writeFile(epsPath, epsText, 'latin1');

      const out = await convertAiEpsToSvgNative(epsPath, svgPath);
      expect(out).toBe(svgPath);

      const svg = await fsp.readFile(svgPath, 'utf-8');
      expect(svg).toContain('viewBox="0 0 400 400"');
      expect(svg).toContain('fill="#ff0000"');
      expect(svg).toContain('M 100.00 300.00 L 300.00 300.00 L 200.00 100.00 Z');
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses a DOS binary-header Adobe AGM .eps file with level3 blocks and mo/li/cv/cp/cmyk/f', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vec-agm-'));
    try {
      const epsPath = path.join(tmpDir, 'agm.eps');
      const svgPath = path.join(tmpDir, 'agm.svg');

      const psText = [
        '%!PS-Adobe-3.1 EPSF-3.0',
        '%%HiResBoundingBox: 0 0 800 800',
        '%%EndPageSetup',
        '1 -1 scale 0 -800 translate',
        'pgsv',
        '[1 0 0 1 0 0 ]ct',
        '0 0 mo 0 800 li 800 800 li 800 0 li cp clp',
        'level3 not{ 0 0 mo 100 100 li f }if',
        '100 200 mo 300 200 li 300 400 200 400 100 300 cv cp',
        '0 1 1 0 cmyk',
        'f',
        'pgrs',
        '%%Trailer',
        '%%EOF',
      ].join('\n');
      const psBuf = Buffer.from(psText, 'latin1');
      const header = Buffer.alloc(32);
      header[0] = 0xc5;
      header[1] = 0xd0;
      header[2] = 0xd3;
      header[3] = 0xc6;
      header.writeUInt32LE(32, 4);
      header.writeUInt32LE(psBuf.length, 8);
      const fakeTiff = Buffer.alloc(128, 0xff);
      await fsp.writeFile(epsPath, Buffer.concat([header, psBuf, fakeTiff]));

      const out = await convertAiEpsToSvgNative(epsPath, svgPath);
      expect(out).toBe(svgPath);

      const svg = await fsp.readFile(svgPath, 'utf-8');
      expect(svg).toContain('viewBox="0 0 800 800"');
      expect(svg).toContain('<clipPath id="aiclip_1">');
      expect(svg).toContain('fill="#ff0000"');
      expect(svg).toContain('M 100.00 200.00 L 300.00 200.00 C 300.00 400.00 200.00 400.00 100.00 300.00 Z');
      // level3 not block should have been skipped (only 1 painted path, not 2)
      expect(svg.match(/<path d="/g)?.length).toBe(2); // 1 inside clipPath + 1 painted path
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
