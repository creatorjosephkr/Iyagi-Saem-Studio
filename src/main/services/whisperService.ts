import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import {
  alignWordsToSpeechIntervals,
  buildSubtitlesFromWords,
  detectSpeechIntervalsFromPcm,
  parseMonoPcm16FromWavBuffer,
} from '../../shared/timelineUtils';
import type {
  SubtitlePresetId,
  SubtitleSegment,
  SubtitleWord,
  VideoFormat,
  WhisperInstallProgressEvent,
} from '../../shared/types';
import { resolveWhisperCliPath } from './ffmpegService';

const execFileAsync = promisify(execFile);

export const WHISPER_DEFAULT_MODEL_FILENAME = 'ggml-large-v3-turbo-q5_0.bin';
export const WHISPER_DEFAULT_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin';
const WHISPER_LEGACY_MODEL_FILENAME = 'ggml-base.bin';
const WHISPER_RELEASES_API_URL =
  'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=5';

export function resolveWhisperModelPath(managedRootDir: string): string | null {
  const candidate = path.join(managedRootDir, 'models', WHISPER_DEFAULT_MODEL_FILENAME);
  try {
    const st = fsSync.statSync(candidate);
    if (st.isFile() && st.size > 100 * 1024 * 1024) {
      return candidate;
    }
  } catch {
    // not installed
  }
  return null;
}

async function resolveBrewPath(): Promise<string | null> {
  for (const p of ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) {
    if (fsSync.existsSync(p)) return p;
  }
  try {
    const { stdout } = await execFileAsync('which', ['brew'], { timeout: 4000 });
    const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (first && fsSync.existsSync(first.trim())) return first.trim();
  } catch {
    // ignore
  }
  return null;
}

async function downloadFileWithProgress(options: {
  url: string;
  destPath: string;
  onProgress?: (percent: number, receivedBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const res = await fetch(options.url, {
    redirect: 'follow',
    signal: options.signal,
    headers: { 'User-Agent': 'IyagiSaemStudio/1.0' },
  });
  if (!res.ok || !res.body) {
    throw new Error(`다운로드 실패 (HTTP ${res.status}): ${options.url}`);
  }
  const totalBytes = Number(res.headers.get('content-length') || 0);
  await fs.mkdir(path.dirname(options.destPath), { recursive: true });
  const partPath = `${options.destPath}.part`;
  const fh = await fs.open(partPath, 'w');
  let received = 0;
  try {
    const reader = res.body.getReader();
    while (true) {
      if (options.signal?.aborted) {
        throw new Error('설치가 취소되었습니다.');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        await fh.write(value);
        received += value.length;
        const pct = totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : 0;
        options.onProgress?.(pct, received, totalBytes);
      }
    }
    await fh.close();
    await fs.rename(partPath, options.destPath);
  } catch (err) {
    await fh.close().catch(() => {});
    await fs.rm(partPath, { force: true }).catch(() => {});
    throw err;
  }
}

export async function installWhisperLocally(options: {
  managedRootDir: string;
  customWhisperPath?: string;
  onProgress?: (ev: WhisperInstallProgressEvent) => void;
  signal?: AbortSignal;
}): Promise<{ binPath: string; modelPath: string }> {
  const { managedRootDir, customWhisperPath, onProgress, signal } = options;
  const binDir = path.join(managedRootDir, 'bin');

  onProgress?.({
    phase: 'checking',
    percent: 5,
    message: 'whisper-cli 설치 상태 확인 중...',
  });

  let binPath = await resolveWhisperCliPath(customWhisperPath, binDir);

  if (!binPath) {
    if (signal?.aborted) throw new Error('설치가 취소되었습니다.');
    if (process.platform === 'darwin') {
      const brewPath = await resolveBrewPath();
      if (!brewPath) {
        throw new Error(
          'Homebrew가 설치되어 있지 않습니다. https://brew.sh 설치 후 다시 시도하거나 whisper-cli 경로를 직접 지정해주세요.',
        );
      }
      onProgress?.({
        phase: 'installing_binary',
        percent: 20,
        message: 'Homebrew로 whisper-cpp 설치 중... (최초 실행 시 1~2분 소요)',
      });
      await execFileAsync(brewPath, ['install', 'whisper-cpp'], {
        timeout: 600_000,
        signal,
      });
      binPath = await resolveWhisperCliPath(customWhisperPath, binDir);
    } else if (process.platform === 'win32') {
      onProgress?.({
        phase: 'installing_binary',
        percent: 15,
        message: 'Windows용 whisper.cpp 릴리즈 확인 중...',
      });
      const relRes = await fetch(WHISPER_RELEASES_API_URL, {
        signal,
        headers: { 'User-Agent': 'IyagiSaemStudio/1.0' },
      });
      if (!relRes.ok) {
        throw new Error(`whisper.cpp 릴리즈 조회 실패 (HTTP ${relRes.status})`);
      }
      const releases = (await relRes.json()) as Array<{
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      }>;
      let downloadUrl = '';
      for (const rel of releases) {
        const asset = (rel.assets || []).find(
          (a) => a.name && /whisper-bin-x64\.zip$/i.test(a.name) && a.browser_download_url,
        );
        if (asset?.browser_download_url) {
          downloadUrl = asset.browser_download_url;
          break;
        }
      }
      if (!downloadUrl) {
        throw new Error('Windows용 whisper-bin-x64.zip 릴리즈를 찾지 못했습니다.');
      }
      const tmpZip = path.join(os.tmpdir(), `whisper-win-${Date.now()}.zip`);
      try {
        await downloadFileWithProgress({
          url: downloadUrl,
          destPath: tmpZip,
          signal,
          onProgress: (pct) =>
            onProgress?.({
              phase: 'installing_binary',
              percent: 15 + Math.round(pct * 0.3),
              message: `whisper-cli 다운로드 중... (${pct}%)`,
            }),
        });
        await fs.mkdir(binDir, { recursive: true });
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath '${tmpZip.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`,
          ],
          { timeout: 120_000, windowsHide: true, signal },
        );
      } finally {
        await fs.rm(tmpZip, { force: true }).catch(() => {});
      }
      binPath = await resolveWhisperCliPath(customWhisperPath, binDir);
    } else {
      throw new Error(
        '현재 OS에서는 자동 설치를 지원하지 않습니다. whisper-cli를 설치한 뒤 경로를 지정해주세요.',
      );
    }
  }

  if (!binPath) {
    throw new Error('whisper-cli 설치 후 실행 파일을 찾지 못했습니다.');
  }

  let modelPath = resolveWhisperModelPath(managedRootDir);
  if (!modelPath) {
    const targetModelPath = path.join(managedRootDir, 'models', WHISPER_DEFAULT_MODEL_FILENAME);
    onProgress?.({
      phase: 'downloading_model',
      percent: 50,
      message: `다국어 Whisper 모델(${WHISPER_DEFAULT_MODEL_FILENAME}) 다운로드 중...`,
    });
    await downloadFileWithProgress({
      url: WHISPER_DEFAULT_MODEL_URL,
      destPath: targetModelPath,
      signal,
      onProgress: (pct) =>
        onProgress?.({
          phase: 'downloading_model',
          percent: 50 + Math.round(pct * 0.48),
          message: `Whisper 모델 다운로드 중... (${pct}%)`,
        }),
    });
    modelPath = resolveWhisperModelPath(managedRootDir);
  }

  if (!modelPath) {
    throw new Error('Whisper 모델 파일 확인에 실패했습니다.');
  }

  // Clean up legacy smaller model if present so unused files do not linger on disk
  const legacyModelPath = path.join(managedRootDir, 'models', WHISPER_LEGACY_MODEL_FILENAME);
  if (legacyModelPath !== modelPath) {
    await fs.rm(legacyModelPath, { force: true }).catch(() => undefined);
  }

  onProgress?.({
    phase: 'completed',
    percent: 100,
    message: 'whisper-cli 및 모델 설치 완료!',
  });

  return { binPath, modelPath };
}

export interface WhisperJsonToken {
  text: string;
  t_dtw?: number;
  offsets?: { from: number; to: number };
}

export interface WhisperJsonOutput {
  transcription?: Array<{
    offsets?: { from: number; to: number };
    text?: string;
    tokens?: WhisperJsonToken[];
  }>;
}

const SUPPORTED_WHISPER_LANGS = new Set(['ko', 'en', 'ja', 'zh', 'auto']);

interface ResolvedTokenTiming {
  startSec: number;
  endSec: number;
}

function resolveSegmentTokenTimings(
  tokens: WhisperJsonToken[],
  segFromSec: number,
  segToSec: number,
): Map<number, ResolvedTokenTiming> {
  const result = new Map<number, ResolvedTokenTiming>();
  const nonSpecialIndices: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const txt = tokens[i]?.text || '';
    if (!txt.trimStart().startsWith('[')) {
      nonSpecialIndices.push(i);
    }
  }
  if (nonSpecialIndices.length === 0) return result;

  // Prefer DTW centisecond timestamps when present, monotonic, and within segment bounds
  let prevValidDtw = -1;
  const dtwTimes = nonSpecialIndices.map((idx) => {
    const raw = tokens[idx]?.t_dtw;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      const sec = raw / 100;
      if (
        sec >= segFromSec - 0.5 &&
        sec <= segToSec + 0.5 &&
        sec >= prevValidDtw - 0.05
      ) {
        prevValidDtw = Math.max(prevValidDtw, sec);
        return sec;
      }
    }
    return null;
  });

  const validDtwList = dtwTimes.filter((t): t is number => t !== null);
  if (validDtwList.length > 0) {
    const deltas: number[] = [];
    for (let k = 1; k < validDtwList.length; k++) {
      const d = validDtwList[k] - validDtwList[k - 1];
      if (d > 0.02) deltas.push(d);
    }
    deltas.sort((a, b) => a - b);
    const medianDelta = deltas.length > 0 ? deltas[Math.floor(deltas.length / 2)] : 0.18;
    const typicalTokenDur = Math.max(0.06, Math.min(0.35, medianDelta));

    for (let k = 0; k < nonSpecialIndices.length; k++) {
      const idx = nonSpecialIndices[k];
      const tStart = dtwTimes[k];
      if (tStart === null) continue;
      let nextStart: number | null = null;
      for (let m = k + 1; m < nonSpecialIndices.length; m++) {
        if (dtwTimes[m] !== null && dtwTimes[m]! > tStart) {
          nextStart = dtwTimes[m]!;
          break;
        }
      }
      const fallbackLastEnd = Math.min(
        segToSec,
        tStart + Math.max(0.35, typicalTokenDur * 2.5),
      );
      const tEnd = Math.max(tStart + 0.04, nextStart ?? fallbackLastEnd);
      result.set(idx, { startSec: tStart, endSec: Math.min(segToSec + 0.5, tEnd) });
    }
    if (result.size > 0) return result;
  }

  for (const idx of nonSpecialIndices) {
    const tok = tokens[idx];
    const hasTokOffsets =
      tok.offsets &&
      Number.isFinite(tok.offsets.from) &&
      Number.isFinite(tok.offsets.to) &&
      tok.offsets.to > tok.offsets.from;
    if (!hasTokOffsets) continue;
    const tStart = tok.offsets!.from / 1000;
    const tEnd = tok.offsets!.to / 1000;
    if (tStart >= segFromSec - 0.5 && tEnd <= segToSec + 0.5) {
      result.set(idx, { startSec: tStart, endSec: tEnd });
    }
  }
  return result;
}

function interpolateOnTokenCurve(u: number, timings: ResolvedTokenTiming[]): number {
  const clamped = Math.max(0, Math.min(1, u));
  if (timings.length === 1) {
    return timings[0].startSec + clamped * Math.max(0.05, timings[0].endSec - timings[0].startSec);
  }
  const scaled = clamped * timings.length;
  const idx = Math.min(timings.length - 1, Math.floor(scaled));
  const localFrac = Math.max(0, Math.min(1, scaled - idx));
  const iv = timings[idx];
  return iv.startSec + localFrac * Math.max(0.02, iv.endSec - iv.startSec);
}

export function parseWhisperJsonToWords(parsed: WhisperJsonOutput): SubtitleWord[] {
  const rawWords: SubtitleWord[] = [];
  const normalizeForCompare = (s: string) => s.replace(/[\s\u200B-\u200D\uFEFF]/g, '');

  for (const item of parsed.transcription || []) {
    const segFromSec = Math.max(0, (item.offsets?.from ?? 0) / 1000);
    const segToSec = Math.max(segFromSec + 0.1, (item.offsets?.to ?? 0) / 1000);
    const segText = (item.text || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\uFFFD/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!segText) continue;

    let itemWords: SubtitleWord[] = [];
    const tokens = item.tokens || [];
    const hasCorruptedToken = tokens.some((t) => (t.text || '').includes('\uFFFD'));
    const tokenTimings = resolveSegmentTokenTimings(tokens, segFromSec, segToSec);

    if (!hasCorruptedToken && tokens.length > 0) {
      let currentWord = '';
      let wordStart = -1;
      let wordEnd = -1;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const txt = tok.text || '';
        if (txt.trimStart().startsWith('[')) continue;
        const timing = tokenTimings.get(i);
        const tStart = timing ? timing.startSec : -1;
        const tEnd = timing ? timing.endSec : -1;
        if (txt.startsWith(' ') && currentWord.trim()) {
          itemWords.push({
            word: currentWord.trim(),
            startSec: wordStart >= 0 ? wordStart : segFromSec,
            endSec: wordEnd >= 0 ? wordEnd : segToSec,
          });
          currentWord = txt.trimStart();
          wordStart = tStart;
          wordEnd = tEnd;
        } else {
          if (!currentWord && tStart >= 0) wordStart = tStart;
          currentWord += txt;
          if (tEnd >= 0) wordEnd = Math.max(wordEnd, tEnd);
        }
      }
      if (currentWord.trim()) {
        itemWords.push({
          word: currentWord.trim(),
          startSec: wordStart >= 0 ? wordStart : segFromSec,
          endSec: wordEnd >= 0 ? wordEnd : segToSec,
        });
      }

      const tokenTextMismatch =
        itemWords.length > 0 &&
        normalizeForCompare(itemWords.map((w) => w.word).join('')) !== normalizeForCompare(segText);
      const tokenSpanInvalid =
        itemWords.length > 1 &&
        (itemWords.every((w) => Math.abs(w.endSec - w.startSec) < 0.01) ||
          itemWords.some((w) => w.startSec < segFromSec - 0.5 || w.endSec > segToSec + 0.5));
      if (tokenTextMismatch || tokenSpanInvalid) {
        itemWords = [];
      }
    }

    if (itemWords.length === 0) {
      const wordsInSeg = segText.split(/\s+/).filter(Boolean);
      const weights = wordsInSeg.map((w) => Math.max(1, w.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let acc = 0;

      const validTokenTimes = Array.from(tokenTimings.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, timing]) => timing);
      const hasUsableTokenCurve =
        validTokenTimes.length > 0 &&
        !validTokenTimes.every((t) => Math.abs(t.endSec - t.startSec) < 0.01);

      if (hasUsableTokenCurve) {
        itemWords = wordsInSeg.map((w, idx) => {
          const uStart = acc / totalWeight;
          acc += weights[idx];
          const uEnd = acc / totalWeight;
          const s = interpolateOnTokenCurve(uStart, validTokenTimes);
          const e = Math.max(s + 0.05, interpolateOnTokenCurve(uEnd, validTokenTimes));
          return { word: w, startSec: Number(s.toFixed(3)), endSec: Number(e.toFixed(3)) };
        });
      } else {
        const span = Math.max(0.1, segToSec - segFromSec);
        itemWords = wordsInSeg.map((w, idx) => {
          const s = segFromSec + (acc / totalWeight) * span;
          acc += weights[idx];
          const e = segFromSec + (acc / totalWeight) * span;
          return { word: w, startSec: s, endSec: Math.max(s + 0.05, e) };
        });
      }
    }

    rawWords.push(...itemWords);
  }

  return rawWords;
}

export async function transcribeWithWhisperLocal(options: {
  customWhisperPath?: string;
  managedRootDir?: string;
  audioWavPath: string;
  format: VideoFormat;
  presetId: SubtitlePresetId;
  clipDurationSec?: number;
  remapToSpeechEnvelope?: boolean;
  language?: string;
  initialPrompt?: string;
}): Promise<{ words: SubtitleWord[]; segments: SubtitleSegment[] }> {
  const managedBinDir = options.managedRootDir
    ? path.join(options.managedRootDir, 'bin')
    : undefined;
  const whisperBin = await resolveWhisperCliPath(options.customWhisperPath, managedBinDir);
  if (!whisperBin) {
    throw new Error(
      '로컬 whisper-cli를 찾을 수 없습니다. 설정에서 Whisper 자동 설치를 누르거나 경로를 지정해주세요.',
    );
  }

  const wavBytes = await fs.readFile(options.audioWavPath);
  const parsedWav = parseMonoPcm16FromWavBuffer(wavBytes);
  const speechIntervals = parsedWav
    ? detectSpeechIntervalsFromPcm(parsedWav.samples, parsedWav.sampleRate)
    : [];
  const effectiveDurationSec =
    parsedWav?.durationSec && parsedWav.durationSec > 0
      ? parsedWav.durationSec
      : options.clipDurationSec && options.clipDurationSec > 0
        ? options.clipDurationSec
        : undefined;

  if (parsedWav && speechIntervals.length === 0) {
    return { words: [], segments: [] };
  }

  const outBase = path.join(path.dirname(options.audioWavPath), `whisper_${Date.now()}`);
  const modelPath = options.managedRootDir ? resolveWhisperModelPath(options.managedRootDir) : null;
  const lang =
    options.language && SUPPORTED_WHISPER_LANGS.has(options.language) ? options.language : 'ko';
  const threads = Math.min(8, Math.max(4, os.cpus().length));
  const prompt =
    options.initialPrompt?.trim() ||
    (lang === 'ko' ? '자연스러운 한국어 문장으로 정확하게 받아쓰기합니다.' : '');
  const useTurboDtw = Boolean(modelPath && /large-v3-turbo/i.test(path.basename(modelPath)));
  const baseArgs = [
    ...(modelPath ? ['-m', modelPath] : []),
    '-f',
    options.audioWavPath,
    '-l',
    lang,
    '-t',
    String(threads),
    '-bs',
    '5',
    '-bo',
    '5',
    '-sns',
    ...(prompt ? ['--prompt', prompt] : []),
    '-ojf',
    '-of',
    outBase,
  ];
  const args = useTurboDtw ? [...baseArgs, '-dtw', 'large.v3.turbo'] : baseArgs;
  try {
    await execFileAsync(whisperBin, args, { timeout: 300_000 });
  } catch (err) {
    if (!useTurboDtw) throw err;
    await execFileAsync(whisperBin, baseArgs, { timeout: 300_000 });
  }

  const jsonPath = `${outBase}.json`;
  const raw = await fs.readFile(jsonPath, 'utf8');
  await fs.unlink(jsonPath).catch(() => undefined);
  const parsed = JSON.parse(raw) as WhisperJsonOutput;
  const rawWords = parseWhisperJsonToWords(parsed);

  const words =
    effectiveDurationSec && rawWords.length > 0
      ? alignWordsToSpeechIntervals(rawWords, effectiveDurationSec, speechIntervals, {
          remapToSpeechEnvelope: options.remapToSpeechEnvelope ?? false,
        })
      : rawWords;
  const segments = buildSubtitlesFromWords(words, options.format, options.presetId, uuidv4);
  return { words, segments };
}
