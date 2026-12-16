import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Sa3InstallProgressEvent, Sa3ModelVariant } from '../../shared/types';

const execFileAsync = promisify(execFile);

export const SA3_FALLBACK_RELEASE_TAG = 'v0.2.8';
const SA3_GITHUB_RELEASES_URL =
  'https://api.github.com/repos/betweentwomidnights/sa3.cpp/releases?per_page=5';

export interface Sa3ModelFileSpec {
  repo: string;
  filename: string;
  url: string;
}

/**
 * Select the official `sa3.cpp` GitHub Release asset name for the current platform/arch.
 */
export function selectSa3ReleaseAssetName(
  platform: NodeJS.Platform,
  arch: string,
  tag: string,
): string {
  if (platform === 'darwin') {
    return `sa3-${tag}-macos-universal.zip`;
  }
  if (platform === 'win32') {
    return `sa3-${tag}-windows-x64-core.zip`;
  }
  if (arch === 'arm64') {
    return `sa3-${tag}-linux-arm64-core.zip`;
  }
  return `sa3-${tag}-linux-x64-core.zip`;
}

/**
 * Return the 5 GGUF model files required by `sa3-generate` for `variant`,
 * matching `sa3.cpp/models.sh`.
 */
export function getSa3ModelFiles(variant: Sa3ModelVariant): Sa3ModelFileSpec[] {
  const ditSize = variant === 'medium' ? '1.5B' : '0.5B';
  const same = variant === 'medium' ? 'same-l' : 'same-s';
  const varRepo = `thepatch/stable-audio-3-${variant}-GGUF`;
  const sharedRepo = 'thepatch/t5gemma-b-b-ul2-GGUF';
  const base = `stable-audio-3-${variant}`;

  const entries: Array<{ repo: string; filename: string }> = [
    { repo: varRepo, filename: `${base}-dit-${ditSize}-v1.0-F16.gguf` },
    { repo: varRepo, filename: `${base}-${same}-v1.0-F32.gguf` },
    { repo: varRepo, filename: `${base}-conditioner-v1.0-F32.gguf` },
    { repo: sharedRepo, filename: 't5gemma-b-b-ul2-encoder-0.3B-v1.0-F16.gguf' },
    { repo: sharedRepo, filename: 't5gemma-b-b-ul2-v1.0-vocab.gguf' },
  ];

  return entries.map((e) => ({
    ...e,
    url: `https://huggingface.co/${e.repo}/resolve/main/${e.filename}`,
  }));
}

export async function isSa3ModelInstalled(
  modelsDir: string,
  variant: Sa3ModelVariant,
): Promise<boolean> {
  const files = getSa3ModelFiles(variant);
  for (const f of files) {
    const stat = await fsp.stat(path.join(modelsDir, f.filename)).catch(() => null);
    if (!stat || !stat.isFile() || stat.size <= 0) {
      return false;
    }
  }
  return true;
}

export async function listInstalledSa3Models(modelsDir: string): Promise<Sa3ModelVariant[]> {
  const variants: Sa3ModelVariant[] = ['small-music', 'medium', 'small-sfx'];
  const installed: Sa3ModelVariant[] = [];
  for (const v of variants) {
    if (await isSa3ModelInstalled(modelsDir, v)) {
      installed.push(v);
    }
  }
  return installed;
}

export async function getSa3ModelsSizeBytes(
  modelsDir: string,
  variants: Sa3ModelVariant[],
): Promise<number> {
  const uniqueFilenames = new Set<string>();
  for (const v of variants) {
    for (const f of getSa3ModelFiles(v)) {
      uniqueFilenames.add(f.filename);
    }
  }
  let total = 0;
  for (const filename of uniqueFilenames) {
    const stat = await fsp.stat(path.join(modelsDir, filename)).catch(() => null);
    if (stat && stat.isFile() && stat.size > 0) {
      total += stat.size;
    }
  }
  return total;
}

async function findExecutableInDir(dir: string, binNames: string[]): Promise<string | null> {
  for (const bin of binNames) {
    const direct = path.join(dir, bin);
    if (fs.existsSync(direct)) return direct;
  }
  // Check 1-level nested subfolders (some release archives unpack into a single root directory)
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    for (const bin of binNames) {
      const nested = path.join(dir, entry.name, bin);
      if (fs.existsSync(nested)) return nested;
    }
  }
  return null;
}

/**
 * Locate the local Stable Audio 3 CLI binary (`sa3-generate`, `sa3`, or `sa3-cli`).
 */
export async function resolveSa3CliPath(
  customPath?: string,
  managedBinDir?: string,
): Promise<string | null> {
  if (customPath?.trim() && fs.existsSync(customPath.trim())) {
    return customPath.trim();
  }

  const isWin = process.platform === 'win32';
  const baseNames = ['sa3-generate', 'sa3', 'sa3-cli'];
  const binNames = isWin ? baseNames.map((n) => `${n}.exe`) : baseNames;

  if (managedBinDir) {
    const managedMatch = await findExecutableInDir(managedBinDir, binNames);
    if (managedMatch) return managedMatch;
  }

  const candidateDirs = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin'),
        path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'sa3'),
      ]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local', 'bin')];

  for (const dir of candidateDirs) {
    for (const bin of binNames) {
      const candidate = path.join(dir, bin);
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  const cmd = isWin ? 'where' : 'which';
  for (const bin of binNames) {
    try {
      const { stdout } = await execFileAsync(cmd, [bin], { timeout: 4000 });
      const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (first && fs.existsSync(first.trim())) return first.trim();
    } catch {
      // ignore missing binary
    }
  }

  return null;
}

/**
 * Build CLI arguments for `sa3-generate` with duration safely clamped
 * (`1 ~ 300`s for `small-sfx`, `5 ~ 300`s for music models).
 */
export function buildSa3GenerateArgs(options: {
  model: Sa3ModelVariant;
  durationSec: number;
  prompt: string;
  outputPath: string;
  modelsDir?: string;
}): string[] {
  const minDur = options.model === 'small-sfx' ? 1 : 5;
  const fallbackDur = options.model === 'small-sfx' ? 3 : 30;
  const clampedDur = Math.max(minDur, Math.min(300, Math.round(options.durationSec || fallbackDur)));
  const args = [
    '--model',
    options.model || 'small-music',
    '--duration',
    String(clampedDur),
    '--prompt',
    options.prompt.trim(),
    '--out',
    options.outputPath,
  ];
  if (options.modelsDir?.trim()) {
    args.push('--models-dir', options.modelsDir.trim());
  }
  return args;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
}

async function resolveSa3BinaryDownloadUrl(signal?: AbortSignal): Promise<{
  url: string;
  assetName: string;
}> {
  const fallbackAsset = selectSa3ReleaseAssetName(
    process.platform,
    process.arch,
    SA3_FALLBACK_RELEASE_TAG,
  );
  const fallbackUrl = `https://github.com/betweentwomidnights/sa3.cpp/releases/download/${SA3_FALLBACK_RELEASE_TAG}/${fallbackAsset}`;

  try {
    const res = await fetch(SA3_GITHUB_RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'IyagiSaemStudio' },
      signal,
    });
    if (!res.ok) return { url: fallbackUrl, assetName: fallbackAsset };
    const releases = (await res.json()) as Array<{
      tag_name?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    }>;
    for (const rel of releases) {
      if (!rel.tag_name || !Array.isArray(rel.assets)) continue;
      const expected = selectSa3ReleaseAssetName(process.platform, process.arch, rel.tag_name);
      const match = rel.assets.find((a) => a.name === expected && a.browser_download_url);
      if (match?.browser_download_url) {
        return { url: match.browser_download_url, assetName: expected };
      }
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
  }
  return { url: fallbackUrl, assetName: fallbackAsset };
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  onProgress: (downloadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;

  const res = await fetch(url, { redirect: 'follow', signal });
  if (!res.ok || !res.body) {
    throw new Error(`다운로드 실패 (HTTP ${res.status}): ${url}`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const reader = res.body.getReader();
  const stream = fs.createWriteStream(partPath);

  let downloadedBytes = 0;
  let lastEmitTs = 0;
  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        downloadedBytes += value.byteLength;
        if (!stream.write(value)) {
          await new Promise<void>((resolve, reject) => {
            stream.once('drain', resolve);
            stream.once('error', reject);
          });
        }
        const now = Date.now();
        if (now - lastEmitTs >= 180) {
          lastEmitTs = now;
          onProgress(downloadedBytes, totalBytes);
        }
      }
    }
    onProgress(downloadedBytes, totalBytes);

    await new Promise<void>((resolve, reject) => {
      stream.on('finish', resolve);
      stream.on('error', reject);
      stream.end();
    });
    await fsp.rename(partPath, destPath);
  } catch (err) {
    stream.destroy();
    await fsp.rm(partPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}

async function extractZipArchive(zipPath: string, destDir: string): Promise<void> {
  await fsp.mkdir(destDir, { recursive: true });
  if (process.platform === 'win32') {
    await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeout: 120000 },
    );
  } else {
    await execFileAsync('unzip', ['-o', zipPath, '-d', destDir], { timeout: 120000 });
  }
}

async function markExecutablesInDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return;
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await markExecutablesInDir(full);
    } else if (/^(sa3|sat)/.test(entry.name) || /\.(sh|dylib|so)$/.test(entry.name)) {
      await fsp.chmod(full, 0o755).catch(() => {});
    }
  }
  if (process.platform === 'darwin') {
    await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', dir], { timeout: 10000 }).catch(
      () => {},
    );
  }
}

/**
 * Download and configure the prebuilt `sa3.cpp` CLI runtime and GGUF model files
 * for `variant` inside `managedRootDir` (`bin/` and `models/`).
 */
export async function installSa3RuntimeAndModel(options: {
  managedRootDir: string;
  variant: Sa3ModelVariant;
  customSa3Path?: string;
  onProgress: (ev: Sa3InstallProgressEvent) => void;
  signal?: AbortSignal;
}): Promise<{ binPath: string; modelsDir: string; variant: Sa3ModelVariant }> {
  const { managedRootDir, variant, customSa3Path, onProgress, signal } = options;
  const binDir = path.join(managedRootDir, 'bin');
  const modelsDir = path.join(managedRootDir, 'models');

  try {
    onProgress({
      phase: 'checking',
      percent: 1,
      message: 'SA3 설치 상태 확인 중...',
      variant,
    });

    let binPath = await resolveSa3CliPath(customSa3Path, binDir);
    if (!binPath) {
      const { url, assetName } = await resolveSa3BinaryDownloadUrl(signal);
      const zipPath = path.join(managedRootDir, assetName);

      onProgress({
        phase: 'downloading_binary',
        percent: 2,
        message: `SA3 실행 파일 다운로드 중... (${assetName})`,
        variant,
      });

      await downloadFileWithProgress(
        url,
        zipPath,
        (dl, total) => {
          const ratio = total > 0 ? Math.min(1, dl / total) : 0.5;
          onProgress({
            phase: 'downloading_binary',
            percent: Math.round(2 + ratio * 18),
            message:
              total > 0
                ? `SA3 실행 파일 다운로드 중... (${formatMb(dl)} / ${formatMb(total)})`
                : `SA3 실행 파일 다운로드 중... (${formatMb(dl)})`,
            variant,
          });
        },
        signal,
      );

      onProgress({
        phase: 'extracting',
        percent: 22,
        message: 'SA3 실행 파일 압축 해제 중...',
        variant,
      });

      await extractZipArchive(zipPath, binDir);
      await fsp.rm(zipPath, { force: true }).catch(() => {});
      await markExecutablesInDir(binDir);

      binPath = await resolveSa3CliPath(customSa3Path, binDir);
      if (!binPath) {
        throw new Error('SA3 압축 해제 후 실행 파일(sa3-generate)을 찾지 못했습니다.');
      }
    }

    const modelFiles = getSa3ModelFiles(variant);
    await fsp.mkdir(modelsDir, { recursive: true });

    for (let i = 0; i < modelFiles.length; i++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const spec = modelFiles[i];
      const destPath = path.join(modelsDir, spec.filename);
      const stat = await fsp.stat(destPath).catch(() => null);
      if (stat && stat.isFile() && stat.size > 0) {
        continue;
      }

      const fileBasePct = 25 + (i / modelFiles.length) * 73;
      const fileSpanPct = 73 / modelFiles.length;

      onProgress({
        phase: 'downloading_model',
        percent: Math.round(fileBasePct),
        message: `SA3 모델 다운로드 중 (${i + 1}/${modelFiles.length}): ${spec.filename}`,
        variant,
      });

      await downloadFileWithProgress(
        spec.url,
        destPath,
        (dl, total) => {
          const ratio = total > 0 ? Math.min(1, dl / total) : 0.5;
          onProgress({
            phase: 'downloading_model',
            percent: Math.round(fileBasePct + ratio * fileSpanPct),
            message:
              total > 0
                ? `모델 다운로드 (${i + 1}/${modelFiles.length}) ${spec.filename} — ${formatMb(dl)} / ${formatMb(total)}`
                : `모델 다운로드 (${i + 1}/${modelFiles.length}) ${spec.filename} — ${formatMb(dl)}`,
            variant,
          });
        },
        signal,
      );
    }

    const modelReady = await isSa3ModelInstalled(modelsDir, variant);
    if (!modelReady) {
      throw new Error(`SA3 ${variant} 모델 파일 검증에 실패했습니다.`);
    }

    onProgress({
      phase: 'completed',
      percent: 100,
      message: `SA3 (${variant}) 자동 설치가 완료되었습니다!`,
      variant,
    });

    return { binPath, modelsDir, variant };
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      onProgress({
        phase: 'cancelled',
        percent: 0,
        message: 'SA3 설치가 취소되었습니다.',
        variant,
      });
      throw new Error('사용자에 의해 SA3 설치가 취소되었습니다.');
    }
    const msg = err instanceof Error ? err.message : String(err);
    onProgress({
      phase: 'failed',
      percent: 0,
      message: `SA3 설치 실패: ${msg}`,
      variant,
    });
    throw err;
  }
}

/**
 * Generate background music locally using the Stable Audio 3 CLI (`sa3-generate`).
 */
export async function generateBgmWithSa3(options: {
  customSa3Path?: string;
  managedRootDir?: string;
  model: Sa3ModelVariant;
  durationSec: number;
  prompt: string;
  outputPath: string;
}): Promise<{ audioPath: string }> {
  const managedBinDir = options.managedRootDir
    ? path.join(options.managedRootDir, 'bin')
    : undefined;
  const managedModelsDir = options.managedRootDir
    ? path.join(options.managedRootDir, 'models')
    : undefined;

  const binPath = await resolveSa3CliPath(options.customSa3Path, managedBinDir);
  if (!binPath) {
    throw new Error(
      '로컬 SA3 CLI(sa3-generate)가 설치되어 있지 않습니다. [SA3 자동 설치]를 누르거나 환경 설정에서 실행 파일 경로를 지정해 주세요.',
    );
  }
  if (!options.prompt.trim()) {
    throw new Error('배경음악 생성 프롬프트가 비어 있습니다.');
  }

  const useModelsDir =
    managedModelsDir && (await isSa3ModelInstalled(managedModelsDir, options.model))
      ? managedModelsDir
      : undefined;

  await fsp.mkdir(path.dirname(options.outputPath), { recursive: true });
  const args = buildSa3GenerateArgs({
    model: options.model,
    durationSec: options.durationSec,
    prompt: options.prompt,
    outputPath: options.outputPath,
    modelsDir: useModelsDir,
  });

  await execFileAsync(binPath, args, {
    timeout: 300000,
    cwd: path.dirname(binPath),
    env: useModelsDir
      ? { ...process.env, SA3_MODELS_DIR: useModelsDir }
      : process.env,
  });

  const stat = await fsp.stat(options.outputPath).catch(() => null);
  if (!stat || stat.size === 0) {
    throw new Error('SA3 실행은 완료되었지만 생성된 오디오 파일을 찾을 수 없습니다.');
  }

  return { audioPath: options.outputPath };
}
