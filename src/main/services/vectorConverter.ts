import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { convertAiEpsToSvgNative } from './nativeVectorParser';

const execFileAsync = promisify(execFile);

export const VECTOR_IMAGE_EXTS = new Set(['.svg', '.eps', '.ai']);

export function isVectorImagePath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return VECTOR_IMAGE_EXTS.has(ext);
}

async function fileHasPdfHeader(filePath: string): Promise<boolean> {
  try {
    const fh = await fsp.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(1024);
      const { bytesRead } = await fh.read(buf, 0, 1024, 0);
      const head = buf.subarray(0, bytesRead).toString('latin1');
      return head.includes('%PDF-');
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

async function findExecutable(candidates: string[]): Promise<string | null> {
  for (const c of candidates) {
    if (path.isAbsolute(c)) {
      if (fs.existsSync(c)) return c;
      continue;
    }
    try {
      const whichCmd = process.platform === 'win32' ? 'where' : 'which';
      const { stdout } = await execFileAsync(whichCmd, [c], { timeout: 3000 });
      const resolved = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (resolved && fs.existsSync(resolved)) return resolved;
    } catch {
      // not found
    }
  }
  return null;
}

async function isNonEmptyFile(p: string): Promise<boolean> {
  try {
    const st = await fsp.stat(p);
    return st.isFile() && st.size > 64;
  } catch {
    return false;
  }
}

/**
 * Converts a vector file (.eps, .ai, or fallback .svg) to a high-res transparent PNG.
 * Uses Ghostscript, ImageMagick, Inkscape, macOS sips (for PDF-compatible .ai), or macOS qlmanage.
 */
export async function convertVectorToPng(
  sourcePath: string,
  outputPngPath: string,
): Promise<string> {
  const ext = path.extname(sourcePath).toLowerCase();
  await fsp.mkdir(path.dirname(outputPngPath), { recursive: true });

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iyagisaem-vec-'));
  try {
    const hasPdf = await fileHasPdfHeader(sourcePath);
    let pdfAliasPath: string | null = null;
    if (hasPdf && ext !== '.pdf') {
      pdfAliasPath = path.join(tmpDir, `${path.basename(sourcePath, ext)}.pdf`);
      await fsp.copyFile(sourcePath, pdfAliasPath);
    }

    // 1) Ghostscript (best for EPS & AI with alpha transparency)
    const gsBin = await findExecutable(
      process.platform === 'win32'
        ? ['gswin64c.exe', 'gswin32c.exe', 'gs']
        : ['/opt/homebrew/bin/gs', '/usr/local/bin/gs', '/usr/bin/gs', 'gs'],
    );
    if (gsBin && (ext === '.eps' || ext === '.ai')) {
      try {
        const gsArgs = [
          '-dSAFER',
          '-dBATCH',
          '-dNOPAUSE',
          '-sDEVICE=pngalpha',
          '-r300',
          ...(ext === '.eps' ? ['-dEPSCrop'] : ['-dUseCropBox', '-dFirstPage=1', '-dLastPage=1']),
          `-sOutputFile=${outputPngPath}`,
          pdfAliasPath ?? sourcePath,
        ];
        await execFileAsync(gsBin, gsArgs, { timeout: 45000 });
        if (await isNonEmptyFile(outputPngPath)) return outputPngPath;
      } catch {
        // try next converter
      }
    }

    // 2) ImageMagick
    const magickBin = await findExecutable(
      process.platform === 'win32'
        ? ['magick.exe', 'magick']
        : ['/opt/homebrew/bin/magick', '/usr/local/bin/magick', 'magick'],
    );
    if (magickBin) {
      try {
        await execFileAsync(
          magickBin,
          [
            '-density',
            '300',
            '-background',
            'none',
            `${pdfAliasPath ?? sourcePath}[0]`,
            '-resize',
            '2160x2160>',
            outputPngPath,
          ],
          { timeout: 45000 },
        );
        if (await isNonEmptyFile(outputPngPath)) return outputPngPath;
      } catch {
        // try next converter
      }
    }

    // 3) Inkscape
    const inkscapeBin = await findExecutable(
      process.platform === 'win32'
        ? ['inkscape.exe', 'inkscape']
        : [
            '/Applications/Inkscape.app/Contents/MacOS/inkscape',
            '/opt/homebrew/bin/inkscape',
            '/usr/local/bin/inkscape',
            'inkscape',
          ],
    );
    if (inkscapeBin) {
      try {
        await execFileAsync(
          inkscapeBin,
          [sourcePath, '--export-type=png', `--export-filename=${outputPngPath}`, '--export-dpi=300'],
          { timeout: 45000 },
        );
        if (await isNonEmptyFile(outputPngPath)) return outputPngPath;
      } catch {
        // try next converter
      }
    }

    // 4) macOS built-in sips (natively decodes PDF-compatible .ai files via CoreGraphics)
    if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sips')) {
      const sipsInputs = pdfAliasPath ? [pdfAliasPath, sourcePath] : [sourcePath];
      for (const inp of sipsInputs) {
        try {
          await execFileAsync(
            '/usr/bin/sips',
            ['-s', 'format', 'png', '-Z', '2160', inp, '--out', outputPngPath],
            { timeout: 30000 },
          );
          if (await isNonEmptyFile(outputPngPath)) return outputPngPath;
        } catch {
          // try next
        }
      }
    }

    // 5) macOS built-in qlmanage (QuickLook thumbnailer)
    if (process.platform === 'darwin' && fs.existsSync('/usr/bin/qlmanage')) {
      const qlInputs = pdfAliasPath ? [pdfAliasPath, sourcePath] : [sourcePath];
      for (const inp of qlInputs) {
        try {
          await execFileAsync(
            '/usr/bin/qlmanage',
            ['-t', '-s', '2160', '-o', tmpDir, inp],
            { timeout: 30000 },
          );
          const candidate = path.join(tmpDir, `${path.basename(inp)}.png`);
          if (await isNonEmptyFile(candidate)) {
            await fsp.copyFile(candidate, outputPngPath);
            return outputPngPath;
          }
        } catch {
          // try next
        }
      }
    }

    if (ext === '.ai') {
      throw new Error(
        'AI 파일을 변환할 수 없습니다. Illustrator에서 "PDF 호환 파일 만들기" 옵션으로 저장하거나 SVG/PNG로 내보내 가져와주세요.',
      );
    }
    if (ext === '.eps') {
      throw new Error(
        'EPS 파일을 변환할 수 없습니다. Ghostscript(brew install ghostscript)를 설치하거나 SVG/PNG로 변환해 가져와주세요.',
      );
    }
    throw new Error(`${ext.toUpperCase()} 벡터 파일을 PNG로 변환할 수 없습니다.`);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Best-effort conversion of .eps / .ai / .svg into an editable .svg file.
 * Returns the outputSvgPath if successful, or null if no vector-to-SVG tool is available.
 */
export async function convertVectorToSvg(
  sourcePath: string,
  outputSvgPath: string,
): Promise<string | null> {
  const ext = path.extname(sourcePath).toLowerCase();
  await fsp.mkdir(path.dirname(outputSvgPath), { recursive: true });

  if (ext === '.svg') {
    await fsp.copyFile(sourcePath, outputSvgPath);
    return outputSvgPath;
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iyagisaem-vecsvg-'));
  try {
    const hasPdf = await fileHasPdfHeader(sourcePath);
    let pdfAliasPath: string | null = null;
    if (hasPdf && ext !== '.pdf') {
      pdfAliasPath = path.join(tmpDir, `${path.basename(sourcePath, ext)}.pdf`);
      await fsp.copyFile(sourcePath, pdfAliasPath);
    }

    // 1) Inkscape (preserves vector paths for EPS & AI)
    const inkscapeBin = await findExecutable(
      process.platform === 'win32'
        ? ['inkscape.exe', 'inkscape']
        : [
            '/Applications/Inkscape.app/Contents/MacOS/inkscape',
            '/opt/homebrew/bin/inkscape',
            '/usr/local/bin/inkscape',
            'inkscape',
          ],
    );
    if (inkscapeBin) {
      try {
        await execFileAsync(
          inkscapeBin,
          [sourcePath, '--export-type=svg', `--export-filename=${outputSvgPath}`],
          { timeout: 45000 },
        );
        if (await isNonEmptyFile(outputSvgPath)) return outputSvgPath;
      } catch {
        // try next
      }
    }

    // 2) pdf2svg (great for PDF-compatible .ai files)
    if (pdfAliasPath) {
      const pdf2svgBin = await findExecutable(
        process.platform === 'win32'
          ? ['pdf2svg.exe', 'pdf2svg']
          : ['/opt/homebrew/bin/pdf2svg', '/usr/local/bin/pdf2svg', '/usr/bin/pdf2svg', 'pdf2svg'],
      );
      if (pdf2svgBin) {
        try {
          await execFileAsync(pdf2svgBin, [pdfAliasPath, outputSvgPath, '1'], { timeout: 30000 });
          if (await isNonEmptyFile(outputSvgPath)) return outputSvgPath;
        } catch {
          // try next
        }
      }

      // 3) pdftocairo (poppler)
      const pdftocairoBin = await findExecutable(
        process.platform === 'win32'
          ? ['pdftocairo.exe', 'pdftocairo']
          : ['/opt/homebrew/bin/pdftocairo', '/usr/local/bin/pdftocairo', '/usr/bin/pdftocairo', 'pdftocairo'],
      );
      if (pdftocairoBin) {
        try {
          await execFileAsync(
            pdftocairoBin,
            ['-svg', '-f', '1', '-l', '1', pdfAliasPath, outputSvgPath],
            { timeout: 30000 },
          );
          if (await isNonEmptyFile(outputSvgPath)) return outputSvgPath;
        } catch {
          // fallback
        }
      }
    }

    // 4) Built-in pure Node/TypeScript native AI/EPS -> SVG vector path parser (zero external tools!)
    try {
      const nativeOut = await convertAiEpsToSvgNative(sourcePath, outputSvgPath);
      if (nativeOut && (await isNonEmptyFile(nativeOut))) return nativeOut;
    } catch {
      // ignore
    }

    return null;
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
