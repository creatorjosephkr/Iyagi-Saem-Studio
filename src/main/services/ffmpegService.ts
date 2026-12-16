import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGunzip } from 'node:zlib';
import { FORMAT_SPECS } from '../../shared/presets';
import {
  DEFAULT_PIP_ANIMATION_DURATION_SEC,
  DEFAULT_PIP_WAVE_DISTANCE_PX,
  DEFAULT_PIP_WAVE_PERIOD_SEC,
  DEFAULT_PIP_WOBBLE_ANGLE_DEG,
  DEFAULT_PIP_WOBBLE_PERIOD_SEC,
  getPipSlideDistance,
} from '../../shared/pipAnimation';
import {
  computeClipWindows,
  computeExportDurationSec,
  computeTotalVideoDuration,
  getClipEffectiveDuration,
  getEffectiveTransitionDuration,
} from '../../shared/timelineUtils';
import { extractGenerationModelFromPath } from '../../shared/projectUtils';
import type {
  FfmpegInstallProgressEvent,
  MediaFileMetadata,
  ProjectData,
  VideoFormat,
} from '../../shared/types';

const execFileAsync = promisify(execFile);

export interface MediaProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  fps: number;
}

export interface ExportFilterPlan {
  inputFiles: string[];
  hasOverlayPipe: boolean;
  filterComplex: string;
  videoMapLabel: string;
  audioMapLabel: string;
  totalDurationSec: number;
  width: number;
  height: number;
  fps: number;
}

let managedFfmpegBinDir: string | null = null;

export function setManagedFfmpegBinDir(dir: string): void {
  managedFfmpegBinDir = dir;
}

function getBinaryCandidatePaths(name: 'ffmpeg' | 'ffprobe', customFfmpegPath?: string): string[] {
  const isWin = process.platform === 'win32';
  const exe = isWin ? `${name}.exe` : name;
  const candidates: string[] = [];

  if (customFfmpegPath) {
    if (name === 'ffmpeg' && fs.existsSync(customFfmpegPath)) {
      candidates.push(customFfmpegPath);
    } else if (name === 'ffprobe') {
      const sibling = path.join(path.dirname(customFfmpegPath), exe);
      if (fs.existsSync(sibling)) candidates.push(sibling);
    }
  }

  if (managedFfmpegBinDir) {
    candidates.push(path.join(managedFfmpegBinDir, exe));
  }

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      path.join('C:\\ffmpeg\\bin', exe),
      path.join('C:\\Program Files\\ffmpeg\\bin', exe),
      path.join(localAppData, 'Microsoft\\WinGet\\Links', exe),
    );
  } else {
    candidates.push(
      path.join('/opt/homebrew/bin', exe),
      path.join('/usr/local/bin', exe),
      path.join('/usr/bin', exe),
    );
  }

  return candidates;
}

export async function resolveBinaryPath(
  name: 'ffmpeg' | 'ffprobe',
  customFfmpegPath?: string,
): Promise<string | null> {
  for (const candidate of getBinaryCandidatePaths(name, customFfmpegPath)) {
    if (fs.existsSync(candidate)) return candidate;
  }

  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const { stdout } = await execFileAsync(cmd, [name], { timeout: 4000 });
    const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (first && fs.existsSync(first.trim())) return first.trim();
  } catch {
    // ignore
  }

  return null;
}

export async function resolveWhisperCliPath(
  customPath?: string,
  managedBinDir?: string,
): Promise<string | null> {
  if (customPath && fs.existsSync(customPath)) return customPath;
  const binNames = process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'whisper'];

  if (managedBinDir && fs.existsSync(managedBinDir)) {
    for (const bin of binNames) {
      const direct = path.join(managedBinDir, bin);
      if (fs.existsSync(direct)) return direct;
    }
    try {
      const entries = fs.readdirSync(managedBinDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        for (const bin of binNames) {
          const nested = path.join(managedBinDir, entry.name, bin);
          if (fs.existsSync(nested)) return nested;
        }
      }
    } catch {
      // ignore
    }
  }

  if (process.platform === 'darwin') {
    for (const p of ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli']) {
      if (fs.existsSync(p)) return p;
    }
  }

  for (const name of binNames) {
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const { stdout } = await execFileAsync(cmd, [name], { timeout: 4000 });
      const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (first && fs.existsSync(first.trim())) return first.trim();
    } catch {
      // ignore
    }
  }
  return null;
}

export async function detectHardwareEncoder(
  ffmpegPath: string,
): Promise<{ hwEncoder: string; encoders: string[] }> {
  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], {
      timeout: 5000,
    });
    const candidates =
      process.platform === 'darwin'
        ? ['h264_videotoolbox']
        : ['h264_nvenc', 'h264_qsv', 'h264_amf'];
    const found: string[] = [];
    for (const enc of candidates) {
      if (stdout.includes(enc)) found.push(enc);
    }
    return {
      hwEncoder: found[0] || 'libx264',
      encoders: [...found, 'libx264'],
    };
  } catch {
    return { hwEncoder: 'libx264', encoders: ['libx264'] };
  }
}

export async function probeMedia(
  filePath: string,
  customFfmpegPath?: string,
): Promise<MediaProbeInfo> {
  const ffprobePath = await resolveBinaryPath('ffprobe', customFfmpegPath);
  if (!ffprobePath) {
    throw new Error('ffprobe를 찾을 수 없습니다. FFmpeg를 설치하거나 설정에서 경로를 지정해주세요.');
  }

  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,width,height,r_frame_rate,duration',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 45000 },
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');

  let fps = 30;
  if (videoStream?.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
    const [n, d] = videoStream.r_frame_rate.split('/').map(Number);
    if (n > 0 && d > 0) fps = Math.round(n / d);
  }

  const rawDuration =
    Number(parsed.format?.duration) ||
    Number(videoStream?.duration) ||
    Number(audioStream?.duration) ||
    0;

  return {
    durationSec: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0,
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    hasAudio: Boolean(audioStream),
    fps,
  };
}

const VIDEO_FILE_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v']);

function formatCodecLabel(codecName?: string): string | undefined {
  if (!codecName) return undefined;
  const c = codecName.toLowerCase();
  if (c === 'h264' || c === 'avc1') return 'H.264';
  if (c === 'hevc' || c === 'h265' || c === 'hvc1' || c === 'hev1') return 'HEVC (H.265)';
  if (c === 'vp9') return 'VP9';
  if (c === 'vp8') return 'VP8';
  if (c === 'av1') return 'AV1';
  if (c === 'prores') return 'ProRes';
  if (c === 'mjpeg') return 'MJPEG';
  return codecName.toUpperCase();
}

function formatContainerLabel(ext: string, codecName?: string, formatName?: string): string {
  const cleanExt = ext.replace(/^\./, '').toUpperCase();
  if (cleanExt === 'JPG') return 'JPEG';
  if (cleanExt) return cleanExt;
  if (codecName) {
    const c = codecName.toLowerCase();
    if (c === 'mjpeg') return 'JPEG';
    if (c === 'png') return 'PNG';
    if (c === 'webp') return 'WEBP';
  }
  if (formatName) {
    const first = formatName.split(',')[0].toUpperCase();
    if (first === 'MOV') return 'MP4 / MOV';
    return first;
  }
  return 'UNKNOWN';
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || raw === '0/0') return undefined;
  if (raw.includes('/')) {
    const [n, d] = raw.split('/').map(Number);
    if (n > 0 && d > 0) {
      const val = n / d;
      return Math.abs(val - Math.round(val)) < 0.01 ? Math.round(val) : Number(val.toFixed(2));
    }
    return undefined;
  }
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Number(num.toFixed(2)) : undefined;
}

export async function inspectMediaMetadata(
  filePath: string,
  customFfmpegPath?: string,
): Promise<MediaFileMetadata> {
  const stat = await fsp.stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const kind: 'image' | 'video' = VIDEO_FILE_EXTS.has(ext) ? 'video' : 'image';
  const fileName = path.basename(filePath);
  let generationModel = extractGenerationModelFromPath(filePath) ?? undefined;

  let width = 0;
  let height = 0;
  let durationSec: number | undefined;
  let fps: number | undefined;
  let bitrateBps: number | undefined;
  let codec: string | undefined;
  let format = formatContainerLabel(ext);

  const ffprobePath = await resolveBinaryPath('ffprobe', customFfmpegPath);
  if (ffprobePath) {
    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration,bit_rate,format_name:format_tags:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,bit_rate',
          '-of',
          'json',
          filePath,
        ],
        { timeout: 15000 },
      );

      const parsed = JSON.parse(stdout) as {
        format?: {
          duration?: string;
          bit_rate?: string;
          format_name?: string;
          tags?: Record<string, string>;
        };
        streams?: Array<{
          codec_type?: string;
          codec_name?: string;
          width?: number;
          height?: number;
          avg_frame_rate?: string;
          r_frame_rate?: string;
          bit_rate?: string;
        }>;
      };

      const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
      width = videoStream?.width ?? 0;
      height = videoStream?.height ?? 0;
      format = formatContainerLabel(ext, videoStream?.codec_name, parsed.format?.format_name);

      if (kind === 'video') {
        const dur = Number(parsed.format?.duration || 0);
        if (Number.isFinite(dur) && dur > 0) durationSec = dur;
        fps = parseFrameRate(videoStream?.avg_frame_rate) ?? parseFrameRate(videoStream?.r_frame_rate);
        const br = Number(parsed.format?.bit_rate || videoStream?.bit_rate || 0);
        if (Number.isFinite(br) && br > 0) bitrateBps = br;
        codec = formatCodecLabel(videoStream?.codec_name);
      }

      if (!generationModel && parsed.format?.tags) {
        const tags = parsed.format.tags;
        const rawTag =
          tags.model ||
          tags.MODEL ||
          tags.comment ||
          tags.COMMENT ||
          tags.software ||
          tags.SOFTWARE ||
          tags.description ||
          tags.DESCRIPTION;
        if (rawTag && rawTag.trim().length > 0 && rawTag.trim().length <= 80) {
          generationModel = rawTag.trim();
        }
      }
    } catch {
      // Fallback to fs stat + extension info
    }
  }

  return {
    kind,
    filePath,
    fileName,
    fileSizeBytes: stat.size,
    width,
    height,
    format,
    durationSec,
    fps,
    bitrateBps,
    codec,
    generationModel,
  };
}

export async function captureVideoFrame(
  videoPath: string,
  timeSec: number,
  outputPngPath: string,
  customFfmpegPath?: string,
): Promise<string> {
  const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  if (!ffmpegPath) throw new Error('ffmpeg를 찾을 수 없습니다.');

  await fsp.mkdir(path.dirname(outputPngPath), { recursive: true });

  const hasValidFile = async (p: string): Promise<boolean> => {
    try {
      const st = await fsp.stat(p);
      return st.size > 100;
    } catch {
      return false;
    }
  };

  const runAttempt = async (args: string[]) => {
    try {
      await execFileAsync(ffmpegPath, args, { timeout: 20000 });
    } catch {
      // handled by subsequent file existence check / fallback attempts
    }
  };

  const targetSec = Math.max(0, timeSec);
  // Frame-accurate seek: for timestamps > 15s, fast-seek to 2s before target then accurate-seek 2s;
  // for timestamps <= 15s, decode-seek directly so single-keyframe AI clips capture the exact playhead frame.
  const accurateSeekArgs =
    targetSec > 15
      ? [
          '-y',
          '-ss',
          (targetSec - 2).toFixed(4),
          '-i',
          videoPath,
          '-ss',
          '2.0000',
          '-frames:v',
          '1',
          '-update',
          '1',
          '-q:v',
          '2',
          outputPngPath,
        ]
      : [
          '-y',
          '-i',
          videoPath,
          '-ss',
          targetSec.toFixed(4),
          '-frames:v',
          '1',
          '-update',
          '1',
          '-q:v',
          '2',
          outputPngPath,
        ];
  await runAttempt(accurateSeekArgs);
  if (await hasValidFile(outputPngPath)) return outputPngPath;

  const slightStepBackSec = Math.max(0, targetSec - 0.05);
  await runAttempt([
    '-y',
    '-i',
    videoPath,
    '-ss',
    slightStepBackSec.toFixed(4),
    '-frames:v',
    '1',
    '-update',
    '1',
    '-q:v',
    '2',
    outputPngPath,
  ]);
  if (await hasValidFile(outputPngPath)) return outputPngPath;

  const steppedBackSec = Math.max(0, targetSec - 0.35);
  await runAttempt([
    '-y',
    '-ss',
    steppedBackSec.toFixed(4),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-update',
    '1',
    '-q:v',
    '2',
    outputPngPath,
  ]);
  if (await hasValidFile(outputPngPath)) return outputPngPath;

  await runAttempt([
    '-y',
    '-sseof',
    '-0.25',
    '-i',
    videoPath,
    '-update',
    '1',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    outputPngPath,
  ]);
  if (await hasValidFile(outputPngPath)) return outputPngPath;

  throw new Error('영상에서 프레임을 추출하지 못했습니다.');
}

export interface StillSegmentsInfo {
  durationSec: number;
  /** Seconds of frozen picture at the very start (0 if none). */
  leadingStillEndSec: number;
  /** Timestamp where a frozen picture begins and lasts until the end (= durationSec if none). */
  trailingStillStartSec: number;
}

/**
 * Detects frozen ("still") picture at the start and end of an AI-generated clip.
 * Frame-to-frame generators (e.g. Google Flow start/end frames) often reach the end
 * frame early and hold it, which looks like a freeze-frame on the timeline.
 */
export async function detectStillSegments(
  videoPath: string,
  customFfmpegPath?: string,
): Promise<StillSegmentsInfo> {
  const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  if (!ffmpegPath) throw new Error('ffmpeg를 찾을 수 없습니다.');

  let durationSec = 0;
  try {
    durationSec = (await probeMedia(videoPath, customFfmpegPath)).durationSec;
  } catch {
    // ignore
  }

  let stderr = '';
  try {
    const res = await execFileAsync(
      ffmpegPath,
      [
        '-hide_banner',
        '-i',
        videoPath,
        '-vf',
        'freezedetect=n=0.003:d=0.2',
        '-an',
        '-f',
        'null',
        '-',
      ],
      { timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
    );
    stderr = String(res.stderr || '');
  } catch (err) {
    stderr = String((err as { stderr?: string }).stderr || '');
  }

  const segments: Array<{ start: number; end: number | null }> = [];
  for (const line of stderr.split(/\r?\n/)) {
    const s = line.match(/freeze_start:\s*([\d.]+)/);
    if (s) {
      segments.push({ start: Number(s[1]), end: null });
      continue;
    }
    const e = line.match(/freeze_end:\s*([\d.]+)/);
    if (e && segments.length > 0 && segments[segments.length - 1].end === null) {
      segments[segments.length - 1].end = Number(e[1]);
    }
  }

  const dur = durationSec > 0 ? durationSec : Math.max(0, ...segments.map((sg) => sg.end ?? sg.start));

  // Merge adjacent segments (freezedetect may split one long hold into touching pieces)
  const merged: Array<{ start: number; end: number }> = [];
  for (const sg of segments) {
    const end = sg.end ?? dur;
    const last = merged[merged.length - 1];
    if (last && sg.start - last.end <= 0.05) {
      last.end = Math.max(last.end, end);
    } else {
      merged.push({ start: sg.start, end });
    }
  }

  let leadingStillEndSec = 0;
  const first = merged[0];
  if (first && first.start <= 0.05 && first.end < dur) {
    leadingStillEndSec = first.end;
  }

  let trailingStillStartSec = dur;
  const last = merged[merged.length - 1];
  if (last && last.end >= dur - 0.08 && last.start > leadingStillEndSec) {
    trailingStillStartSec = last.start;
  }

  return { durationSec: dur, leadingStillEndSec, trailingStillStartSec };
}

function buildAtempoChain(speed: number): string {
  const safe = Math.min(2.0, Math.max(0.5, speed));
  if (Math.abs(safe - 1) < 0.001) return 'anull';
  return `atempo=${safe.toFixed(4)}`;
}

export function buildExportFilterGraph(
  project: ProjectData,
  clipHasAudioMap: Record<string, boolean>,
  hasOverlayInput: boolean,
): ExportFilterPlan {
  const spec = FORMAT_SPECS[project.format];
  const width = spec.width;
  const height = spec.height;
  const fps = project.timeline.fps || 30;
  const clips = project.timeline.videoClips;
  const rawExportDur = computeExportDurationSec(project.timeline);

  if (rawExportDur <= 0) {
    throw new Error('타임라인에 내보낼 소스가 없습니다.');
  }

  const totalDurationSec = Math.max(0.2, rawExportDur);
  const inputFiles: string[] = [];
  const filterParts: string[] = [];

  let currentV = 'vbase';
  let currentA = 'abase';

  if (clips.length === 0) {
    filterParts.push(
      `color=c=black:s=${width}x${height}:r=${fps}:d=${totalDurationSec.toFixed(3)},setsar=1,format=yuv420p,settb=AVTB[vbase]`,
    );
    filterParts.push(
      `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${totalDurationSec.toFixed(3)}[abase]`,
    );
  } else {
    // Video inputs: indices 0 .. clips.length - 1
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      inputFiles.push(clip.filePath);
      const speed = Math.min(2.0, Math.max(0.5, clip.speed || 1));
      const start = Math.max(0, clip.trimStartSec).toFixed(3);
      const end = Math.max(clip.trimStartSec + 0.1, clip.trimEndSec).toFixed(3);
      const effDurNum = getClipEffectiveDuration(clip);
      const effDur = effDurNum.toFixed(3);

      const effFadeIn = Math.max(0, Math.min(clip.fadeInSec ?? 0, effDurNum * 0.5));
      const effFadeOut = Math.max(0, Math.min(clip.fadeOutSec ?? 0, effDurNum * 0.5));
      const vFadeParts: string[] = [];
      const aFadeParts: string[] = [];
      if (effFadeIn > 0.01) {
        vFadeParts.push(`fade=t=in:st=0:d=${effFadeIn.toFixed(3)}`);
        aFadeParts.push(`afade=t=in:st=0:d=${effFadeIn.toFixed(3)}`);
      }
      if (effFadeOut > 0.01) {
        const outStart = Math.max(0, effDurNum - effFadeOut).toFixed(3);
        vFadeParts.push(`fade=t=out:st=${outStart}:d=${effFadeOut.toFixed(3)}`);
        aFadeParts.push(`afade=t=out:st=${outStart}:d=${effFadeOut.toFixed(3)}`);
      }
      const vFadeSuffix = vFadeParts.length > 0 ? `,${vFadeParts.join(',')}` : '';
      const aFadeSuffix = aFadeParts.length > 0 ? `,${aFadeParts.join(',')}` : '';

      filterParts.push(
        `[${i}:v]trim=start=${start}:end=${end},setpts=(PTS-STARTPTS)/${speed.toFixed(4)},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,fps=${fps},setsar=1,format=yuv420p,settb=AVTB${vFadeSuffix}[v${i}]`,
      );

      const hasAudio = clip.hasAudio && (clipHasAudioMap[clip.id] ?? true);
      const clipVol = clip.muted
        ? 0
        : Math.max(0, clip.volume * project.timeline.audioMix.clipMasterVolume);

      if (hasAudio) {
        filterParts.push(
          `[${i}:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,${buildAtempoChain(speed)},aresample=48000,aformat=channel_layouts=stereo,volume=${clipVol.toFixed(3)}${aFadeSuffix}[a${i}]`,
        );
      } else {
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${effDur}[a${i}]`,
        );
      }
    }

    // Chain video + clip audio respecting explicit startSec lead-in, gaps, and transitions
    const windows = computeClipWindows(clips, project.timeline.transitions);
    currentV = 'v0';
    currentA = 'a0';
    let cumDur = windows[0].timelineEndSec;

    if (windows[0].timelineStartSec > 0.02) {
      const leadSec = windows[0].timelineStartSec;
      filterParts.push(
        `color=c=black:s=${width}x${height}:r=${fps}:d=${leadSec.toFixed(3)},setsar=1,format=yuv420p,settb=AVTB[vlead]`,
      );
      filterParts.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${leadSec.toFixed(3)}[alead]`,
      );
      filterParts.push(`[vlead][v0]concat=n=2:v=1:a=0[v0_lead]`);
      filterParts.push(`[alead][a0]concat=n=2:v=0:a=1[a0_lead]`);
      currentV = 'v0_lead';
      currentA = 'a0_lead';
    }

    for (let i = 1; i < clips.length; i++) {
      const prevClip = clips[i - 1];
      const win = windows[i];
      const trans = project.timeline.transitions[prevClip.id];
      const tDur = win.transitionInSec;

      const nextV = `vx${i}`;
      const nextA = `ax${i}`;
      const gapSec = win.timelineStartSec - cumDur;

      if (gapSec > 0.02) {
        filterParts.push(
          `color=c=black:s=${width}x${height}:r=${fps}:d=${gapSec.toFixed(3)},setsar=1,format=yuv420p,settb=AVTB[vgap${i}]`,
        );
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${gapSec.toFixed(3)}[agap${i}]`,
        );
        filterParts.push(`[${currentV}][vgap${i}][v${i}]concat=n=3:v=1:a=0[${nextV}]`);
        filterParts.push(`[${currentA}][agap${i}][a${i}]concat=n=3:v=0:a=1[${nextA}]`);
        cumDur = win.timelineEndSec;
      } else if (tDur > 0 && trans && trans.type !== 'none') {
        const offset = Math.max(0, cumDur - tDur).toFixed(3);
        filterParts.push(
          `[${currentV}][v${i}]xfade=transition=${trans.type}:duration=${tDur.toFixed(3)}:offset=${offset}[${nextV}]`,
        );
        filterParts.push(
          `[${currentA}][a${i}]acrossfade=d=${tDur.toFixed(3)}:c1=tri:c2=tri[${nextA}]`,
        );
        cumDur = win.timelineEndSec;
      } else {
        filterParts.push(`[${currentV}][v${i}]concat=n=2:v=1:a=0[${nextV}]`);
        filterParts.push(`[${currentA}][a${i}]concat=n=2:v=0:a=1[${nextA}]`);
        cumDur = win.timelineEndSec;
      }

      currentV = nextV;
      currentA = nextA;
    }

    if (totalDurationSec > cumDur + 0.02) {
      const tailPadSec = totalDurationSec - cumDur;
      filterParts.push(
        `color=c=black:s=${width}x${height}:r=${fps}:d=${tailPadSec.toFixed(3)},setsar=1,format=yuv420p,settb=AVTB[vtail]`,
      );
      filterParts.push(`[${currentV}][vtail]concat=n=2:v=1:a=0[v_padded]`);
      filterParts.push(`[${currentA}]apad=whole_dur=${totalDurationSec.toFixed(3)}[a_padded]`);
      currentV = 'v_padded';
      currentA = 'a_padded';
    }
  }

  // Audio track inputs (TTS + BGM + SFX)
  let nextInputIdx = clips.length;
  const ttsStreams: string[] = [];
  const bgmStreams: string[] = [];
  const sfxStreams: string[] = [];

  for (let idx = 0; idx < project.timeline.audioClips.length; idx++) {
    const ac = project.timeline.audioClips[idx];
    const inputIdx = nextInputIdx++;
    inputFiles.push(ac.filePath);

    const trimStart = Math.max(0, ac.trimStartSec);
    const trimEnd = Math.max(trimStart + 0.1, ac.trimEndSec);
    const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
    const clipDur = (trimEnd - trimStart) / speed;
    const delayMs = Math.max(0, Math.round(ac.startSec * 1000));
    const isBgm = ac.track === 'bgm';
    const isSfx = ac.track === 'sfx';
    const isVideoAudio = ac.track === 'video';
    const isLoopable = isBgm || isSfx;
    const masterVol = isBgm
      ? project.timeline.audioMix.bgmMasterVolume
      : isSfx
        ? (project.timeline.audioMix.sfxMasterVolume ?? 1.0)
        : isVideoAudio
          ? project.timeline.audioMix.clipMasterVolume
          : project.timeline.audioMix.ttsMasterVolume;
    const effectiveVol = Math.max(0, ac.volume * masterVol);

    const hasExplicitLoopDur =
      isLoopable &&
      ac.loop &&
      typeof ac.durationSec === 'number' &&
      Number.isFinite(ac.durationSec) &&
      ac.durationSec > 0;
    const maxPlayableDur = Math.max(0.1, totalDurationSec - Math.max(0, ac.startSec));
    const targetLoopDur = hasExplicitLoopDur
      ? Math.min(maxPlayableDur, Math.max(0.3, ac.durationSec!))
      : maxPlayableDur;

    const chain: string[] = [];
    if (ac.loop && isLoopable) {
      chain.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      const loopTarget = Math.max(clipDur, targetLoopDur);
      const loopsNeeded = Math.max(0, Math.ceil(loopTarget / clipDur) - 1);
      if (loopsNeeded > 0) {
        const samples = Math.max(1, Math.round(clipDur * 48000));
        chain.push(`aresample=48000`, `aloop=loop=${loopsNeeded}:size=${samples}`);
      }
      chain.push(`atrim=duration=${targetLoopDur.toFixed(3)}`);
    } else {
      chain.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      if (speed !== 1) {
        chain.push(buildAtempoChain(speed));
      }
    }

    chain.push('aresample=48000', 'aformat=channel_layouts=stereo');

    if (ac.fadeInSec > 0) {
      chain.push(`afade=t=in:st=0:d=${ac.fadeInSec.toFixed(3)}`);
    }
    const effectiveAudioLen = ac.loop && isLoopable ? targetLoopDur : clipDur;
    if (ac.fadeOutSec > 0 && effectiveAudioLen > ac.fadeOutSec) {
      const fadeStart = Math.max(0, effectiveAudioLen - ac.fadeOutSec);
      chain.push(`afade=t=out:st=${fadeStart.toFixed(3)}:d=${ac.fadeOutSec.toFixed(3)}`);
    }

    chain.push(`volume=${effectiveVol.toFixed(3)}`);
    if (delayMs > 0) {
      chain.push(`adelay=${delayMs}|${delayMs}`);
    }
    chain.push(`apad=whole_dur=${totalDurationSec.toFixed(3)}`);

    const label = `au${idx}`;
    filterParts.push(`[${inputIdx}:a]${chain.join(',')}[${label}]`);

    if (isBgm) bgmStreams.push(`[${label}]`);
    else if (isSfx) sfxStreams.push(`[${label}]`);
    else ttsStreams.push(`[${label}]`);
  }

  // Mix voice streams (clip audio + TTS/SFX)
  const voiceInputs = [`[${currentA}]`, ...ttsStreams];
  let voiceLabel = currentA;
  if (voiceInputs.length > 1) {
    filterParts.push(
      `${voiceInputs.join('')}amix=inputs=${voiceInputs.length}:duration=longest:normalize=0[voice_mix]`,
    );
    voiceLabel = 'voice_mix';
  }

  // Mix BGM + apply Auto-Ducking if enabled
  let finalAudioLabel = voiceLabel;
  if (bgmStreams.length > 0) {
    let bgmLabel = bgmStreams[0].slice(1, -1);
    if (bgmStreams.length > 1) {
      filterParts.push(
        `${bgmStreams.join('')}amix=inputs=${bgmStreams.length}:duration=longest:normalize=0[bgm_mix]`,
      );
      bgmLabel = 'bgm_mix';
    }

    if (project.timeline.audioMix.autoDucking) {
      const ratio = Math.min(20, Math.max(2, Math.abs(project.timeline.audioMix.duckingAmountDb || 12) / 2));
      filterParts.push(`[${voiceLabel}]asplit=2[voice_out][voice_sc]`);
      filterParts.push(
        `[${bgmLabel}][voice_sc]sidechaincompress=threshold=0.03:ratio=${ratio.toFixed(1)}:attack=150:release=450[bgm_ducked]`,
      );
      filterParts.push(
        `[voice_out][bgm_ducked]amix=inputs=2:duration=first:normalize=0[a_final]`,
      );
      finalAudioLabel = 'a_final';
    } else {
      filterParts.push(
        `[${voiceLabel}][${bgmLabel}]amix=inputs=2:duration=first:normalize=0[a_final]`,
      );
      finalAudioLabel = 'a_final';
    }
  }

  // Mix SFX streams into final audio (not ducked by voice, does not duck BGM)
  if (sfxStreams.length > 0) {
    const sfxMixInputs = [`[${finalAudioLabel}]`, ...sfxStreams];
    filterParts.push(
      `${sfxMixInputs.join('')}amix=inputs=${sfxMixInputs.length}:duration=first:normalize=0[a_final_sfx]`,
    );
    finalAudioLabel = 'a_final_sfx';
  }

  // Trim final audio cleanly to totalDurationSec
  filterParts.push(`[${finalAudioLabel}]atrim=duration=${totalDurationSec.toFixed(3)}[aout]`);

  // Composite V2 PIP clips above V1 video (and below subtitle/text overlay pipe)
  const pipClips = project.timeline.pipClips ?? [];
  for (let i = 0; i < pipClips.length; i++) {
    const pip = pipClips[i];
    if (!pip.filePath) continue;
    const pipIdx = nextInputIdx++;
    inputFiles.push(pip.filePath);

    const startSec = Math.max(0, pip.startSec);
    const dur = Math.max(0.2, pip.durationSec);
    const endSec = startSec + dur;
    const rawW = Math.max(16, Math.round((width * Math.max(5, Math.min(100, pip.widthPercent))) / 100));
    const pipW = rawW % 2 === 0 ? rawW : rawW + 1;
    const cx = Math.round((width * pip.xPercent) / 100);
    const cy = Math.round((height * pip.yPercent) / 100);
    const opacity = Math.max(0, Math.min(1, pip.opacity ?? 1));
    const fadeIn = Math.max(0, Math.min(dur / 2, pip.fadeInSec ?? 0));
    const fadeOut = Math.max(0, Math.min(dur / 2, pip.fadeOutSec ?? 0));
    const rotDeg = pip.rotation ?? 0;
    const entrance = pip.entranceAnimation ?? 'none';
    const exit = pip.exitAnimation ?? 'none';
    const animDur = Math.max(
      0.15,
      Math.min(dur, pip.animationDurationSec ?? DEFAULT_PIP_ANIMATION_DURATION_SEC),
    );
    const exitDur = Math.max(
      0.15,
      Math.min(dur, pip.exitAnimationDurationSec ?? DEFAULT_PIP_ANIMATION_DURATION_SEC),
    );
    const animDurStr = animDur.toFixed(3);
    const exitDurStr = exitDur.toFixed(3);
    const exitLocalStartStr = Math.max(0, dur - exitDur).toFixed(3);
    const exitGlobalStartStr = Math.max(startSec, endSec - exitDur).toFixed(3);
    const startSecStr = startSec.toFixed(3);

    const pipFilters: string[] = [];
    if (pip.kind === 'image') {
      pipFilters.push(
        `loop=loop=-1:size=1:start=0`,
        `fps=${fps}`,
        `trim=duration=${dur.toFixed(3)}`,
        `setpts=PTS-STARTPTS`,
      );
    } else {
      const trimStart = Math.max(0, pip.trimStartSec || 0);
      const trimEnd = Math.max(trimStart + 0.2, trimStart + dur);
      pipFilters.push(
        `trim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`,
        `setpts=PTS-STARTPTS`,
        `fps=${fps}`,
      );
    }

    pipFilters.push(`scale=${pipW}:-2:flags=lanczos`, `setsar=1`, `format=rgba`);

    const scaleTerms: string[] = [];
    if (entrance === 'zoom-in' || entrance === 'zoom-out' || entrance === 'pop') {
      const pExpr = `min(1,max(0,t/${animDurStr}))`;
      if (entrance === 'zoom-in') {
        scaleTerms.push(`(0.35+0.65*(1-pow(1-${pExpr},3)))`);
      } else if (entrance === 'zoom-out') {
        scaleTerms.push(`(1.55-0.55*(1-pow(1-${pExpr},3)))`);
      } else {
        scaleTerms.push(`max(0.05,1+2.70158*pow(${pExpr}-1,3)+1.70158*pow(${pExpr}-1,2))`);
      }
    }
    if (exit === 'zoom-in' || exit === 'zoom-out' || exit === 'pop') {
      const qExpr = `min(1,max(0,(t-${exitLocalStartStr})/${exitDurStr}))`;
      if (exit === 'zoom-in') {
        scaleTerms.push(`(1+0.55*pow(${qExpr},3))`);
      } else if (exit === 'zoom-out') {
        scaleTerms.push(`(1-0.65*pow(${qExpr},3))`);
      } else {
        scaleTerms.push(`max(0.05,1-(2.70158*pow(${qExpr},3)-1.70158*pow(${qExpr},2)))`);
      }
    }
    if (scaleTerms.length > 0) {
      const combinedScale = scaleTerms.join('*');
      pipFilters.push(
        `scale=w='max(2,trunc(iw*(${combinedScale})/2)*2)':h='max(2,trunc(ih*(${combinedScale})/2)*2)':eval=frame`,
      );
    }

    if (opacity < 0.999) {
      pipFilters.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
    }
    if (fadeIn > 0.01) {
      pipFilters.push(`fade=t=in:st=0:d=${fadeIn.toFixed(3)}:alpha=1`);
    } else if (entrance !== 'none') {
      pipFilters.push(`fade=t=in:st=0:d=${(animDur * 0.35).toFixed(3)}:alpha=1`);
    }
    if (fadeOut > 0.01) {
      pipFilters.push(
        `fade=t=out:st=${Math.max(0, dur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1`,
      );
    } else if (exit !== 'none') {
      const exitFadeDur = exitDur * 0.4;
      pipFilters.push(
        `fade=t=out:st=${Math.max(0, dur - exitFadeDur).toFixed(3)}:d=${exitFadeDur.toFixed(3)}:alpha=1`,
      );
    }
    if (pip.wobbleEnabled) {
      const baseRad = (rotDeg * Math.PI) / 180;
      const wobbleRad =
        (Math.max(0, pip.wobbleAngleDeg ?? DEFAULT_PIP_WOBBLE_ANGLE_DEG) * Math.PI) / 180;
      const wobblePeriod = Math.max(0.2, pip.wobblePeriodSec ?? DEFAULT_PIP_WOBBLE_PERIOD_SEC);
      pipFilters.push(
        `rotate=a='${baseRad.toFixed(5)}+sin(2*PI*t/${wobblePeriod.toFixed(3)})*${wobbleRad.toFixed(5)}':c=none:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`,
      );
    } else if (Math.abs(rotDeg) > 0.5) {
      const rad = (rotDeg * Math.PI) / 180;
      pipFilters.push(`rotate=${rad.toFixed(5)}:c=none:ow=rotw(iw):oh=roth(ih)`);
    }
    pipFilters.push(`setpts=PTS+${startSecStr}/TB`);

    const slideDist = getPipSlideDistance(width, height);
    const invEaseExpr = `pow(1-min(1,max(0,(t-${startSecStr})/${animDurStr})),3)`;
    const exitEaseExpr = `pow(min(1,max(0,(t-${exitGlobalStartStr})/${exitDurStr})),3)`;
    let xExpr = `${cx}-overlay_w/2`;
    let yExpr = `${cy}-overlay_h/2`;
    if (entrance === 'slide-right') {
      xExpr += `-${invEaseExpr}*${slideDist.x.toFixed(1)}`;
    } else if (entrance === 'slide-left') {
      xExpr += `+${invEaseExpr}*${slideDist.x.toFixed(1)}`;
    } else if (entrance === 'slide-up') {
      yExpr += `+${invEaseExpr}*${slideDist.y.toFixed(1)}`;
    } else if (entrance === 'slide-down') {
      yExpr += `-${invEaseExpr}*${slideDist.y.toFixed(1)}`;
    }
    if (exit === 'slide-right') {
      xExpr += `+${exitEaseExpr}*${slideDist.x.toFixed(1)}`;
    } else if (exit === 'slide-left') {
      xExpr += `-${exitEaseExpr}*${slideDist.x.toFixed(1)}`;
    } else if (exit === 'slide-up') {
      yExpr += `-${exitEaseExpr}*${slideDist.y.toFixed(1)}`;
    } else if (exit === 'slide-down') {
      yExpr += `+${exitEaseExpr}*${slideDist.y.toFixed(1)}`;
    }
    if (pip.waveEnabled) {
      const waveDistPx =
        Math.max(0, pip.waveDistancePx ?? DEFAULT_PIP_WAVE_DISTANCE_PX) * (width / 1080);
      const wavePeriod = Math.max(0.2, pip.wavePeriodSec ?? DEFAULT_PIP_WAVE_PERIOD_SEC);
      yExpr += `+sin(2*PI*(t-${startSecStr})/${wavePeriod.toFixed(3)})*${waveDistPx.toFixed(2)}`;
    }

    filterParts.push(`[${pipIdx}:v]${pipFilters.join(',')}[pip_v_${i}]`);
    const nextV = `vpip_${i}`;
    filterParts.push(
      `[${currentV}][pip_v_${i}]overlay=x='${xExpr}':y='${yExpr}':eof_action=pass:enable='between(t,${startSecStr},${endSec.toFixed(3)})',format=yuv420p[${nextV}]`,
    );
    currentV = nextV;
  }

  // Overlay pipe input if needed (placed as last input index)
  let finalVideoLabel = currentV;
  if (hasOverlayInput) {
    const overlayIdx = nextInputIdx;
    filterParts.push(
      `[${currentV}][${overlayIdx}:v]overlay=0:0:shortest=1:eof_action=pass,format=yuv420p[vout]`,
    );
    finalVideoLabel = 'vout';
  }

  return {
    inputFiles,
    hasOverlayPipe: hasOverlayInput,
    filterComplex: filterParts.join(';'),
    videoMapLabel: `[${finalVideoLabel}]`,
    audioMapLabel: '[aout]',
    totalDurationSec,
    width,
    height,
    fps,
  };
}

export async function extractAudioForStt(
  project: ProjectData,
  source: 'clips' | 'tts',
  outputWavPath: string,
  customFfmpegPath?: string,
): Promise<string> {
  const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  if (!ffmpegPath) throw new Error('ffmpeg를 찾을 수 없습니다.');

  await fsp.mkdir(path.dirname(outputWavPath), { recursive: true });

  if (source === 'tts') {
    const ttsClips = project.timeline.audioClips.filter((a) => a.track === 'tts');
    if (ttsClips.length === 0) {
      throw new Error('타임라인에 TTS 내레이션 오디오가 없습니다.');
    }
    const args: string[] = ['-y'];
    const parts: string[] = [];
    const labels: string[] = [];
    const totalDur = Math.max(
      1,
      computeTotalVideoDuration(project.timeline.videoClips, project.timeline.transitions),
    );
    ttsClips.forEach((ac, idx) => {
      args.push('-i', ac.filePath);
      const delay = Math.max(0, Math.round(ac.startSec * 1000));
      parts.push(
        `[${idx}:a]atrim=start=${ac.trimStartSec.toFixed(3)}:end=${ac.trimEndSec.toFixed(3)},asetpts=PTS-STARTPTS,aresample=16000,aformat=channel_layouts=mono,adelay=${delay}|${delay},apad=whole_dur=${totalDur.toFixed(3)}[t${idx}]`,
      );
      labels.push(`[t${idx}]`);
    });
    if (labels.length > 1) {
      parts.push(`${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0[out]`);
    } else {
      parts.push(`${labels[0]}acopy[out]`);
    }
    args.push('-filter_complex', parts.join(';'), '-map', '[out]', '-ar', '16000', '-ac', '1', outputWavPath);
    await execFileAsync(ffmpegPath, args, { timeout: 60000 });
    return outputWavPath;
  }

  // Source === 'clips'
  const clips = project.timeline.videoClips;
  if (clips.length === 0) {
    throw new Error('타임라인에 영상 클립이 없습니다.');
  }

  const clipHasAudioMap: Record<string, boolean> = {};
  for (const c of clips) {
    try {
      const info = await probeMedia(c.filePath, customFfmpegPath);
      clipHasAudioMap[c.id] = info.hasAudio;
    } catch {
      clipHasAudioMap[c.id] = c.hasAudio;
    }
  }

  const args: string[] = ['-y'];
  const parts: string[] = [];
  clips.forEach((c, idx) => {
    args.push('-i', c.filePath);
    const speed = Math.min(2.0, Math.max(0.5, c.speed || 1));
    const start = Math.max(0, c.trimStartSec).toFixed(3);
    const end = Math.max(c.trimStartSec + 0.1, c.trimEndSec).toFixed(3);
    const effDur = getClipEffectiveDuration(c).toFixed(3);
    if (clipHasAudioMap[c.id]) {
      parts.push(
        `[${idx}:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,${buildAtempoChain(speed)},aresample=16000,aformat=channel_layouts=mono[a${idx}]`,
      );
    } else {
      parts.push(
        `anullsrc=channel_layout=mono:sample_rate=16000,atrim=duration=${effDur}[a${idx}]`,
      );
    }
  });

  let currentA = 'a0';
  for (let i = 1; i < clips.length; i++) {
    const prev = clips[i - 1];
    const curr = clips[i];
    const tDur = getEffectiveTransitionDuration(
      getClipEffectiveDuration(prev),
      getClipEffectiveDuration(curr),
      project.timeline.transitions[prev.id],
    );
    const nextA = `ax${i}`;
    if (tDur > 0) {
      parts.push(`[${currentA}][a${i}]acrossfade=d=${tDur.toFixed(3)}:c1=tri:c2=tri[${nextA}]`);
    } else {
      parts.push(`[${currentA}][a${i}]concat=n=2:v=0:a=1[${nextA}]`);
    }
    currentA = nextA;
  }

  args.push(
    '-filter_complex',
    parts.join(';'),
    '-map',
    `[${currentA}]`,
    '-ar',
    '16000',
    '-ac',
    '1',
    outputWavPath,
  );
  await execFileAsync(ffmpegPath, args, { timeout: 60000 });
  return outputWavPath;
}

export interface SttAudioClipChunk {
  wavPath: string;
  timelineStartSec: number;
  durationSec: number;
  bridgeInternalGaps: boolean;
  remapToSpeechEnvelope: boolean;
  sourceClipId?: string;
  sourceClipKind?: 'video' | 'audio';
}

export async function extractAudioClipsForStt(
  project: ProjectData,
  source: 'clips' | 'tts',
  outputDir: string,
  customFfmpegPath?: string,
): Promise<SttAudioClipChunk[]> {
  const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  if (!ffmpegPath) throw new Error('ffmpeg를 찾을 수 없습니다.');

  await fsp.mkdir(outputDir, { recursive: true });
  const stamp = Date.now();
  const chunks: SttAudioClipChunk[] = [];

  if (source === 'tts') {
    const ttsClips = project.timeline.audioClips
      .filter((a) => a.track === 'tts')
      .slice()
      .sort((a, b) => a.startSec - b.startSec);
    if (ttsClips.length === 0) {
      throw new Error('타임라인에 TTS 내레이션 오디오가 없습니다.');
    }

    for (let idx = 0; idx < ttsClips.length; idx++) {
      const ac = ttsClips[idx];
      const trimStart = Math.max(0, ac.trimStartSec);
      const trimEnd = Math.max(trimStart + 0.05, ac.trimEndSec);
      const clipDurationSec = Math.max(
        0.05,
        ac.durationSec && ac.durationSec > 0 ? ac.durationSec : trimEnd - trimStart,
      );
      const wavPath = path.join(outputDir, `stt_tts_${stamp}_${idx}.wav`);
      const filter = `atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},asetpts=PTS-STARTPTS,highpass=f=80,aresample=16000,aformat=channel_layouts=mono`;
      await execFileAsync(
        ffmpegPath,
        [
          '-y',
          '-i',
          ac.filePath,
          '-af',
          filter,
          '-t',
          clipDurationSec.toFixed(3),
          '-ar',
          '16000',
          '-ac',
          '1',
          '-c:a',
          'pcm_s16le',
          wavPath,
        ],
        { timeout: 60000 },
      );
      chunks.push({
        wavPath,
        timelineStartSec: Math.max(0, ac.startSec),
        durationSec: clipDurationSec,
        bridgeInternalGaps: true,
        remapToSpeechEnvelope: true,
      });
    }
    return chunks;
  }

  // source === 'clips'
  const clips = project.timeline.videoClips;
  if (clips.length === 0) {
    throw new Error('타임라인에 영상 클립이 없습니다.');
  }

  const windows = computeClipWindows(clips, project.timeline.transitions);
  for (let idx = 0; idx < windows.length; idx++) {
    const win = windows[idx];
    const c = win.clip;
    if (c.muted) continue;

    let hasAudio = c.hasAudio;
    try {
      const info = await probeMedia(c.filePath, customFfmpegPath);
      hasAudio = info.hasAudio;
    } catch {
      // fall back to stored flag
    }
    if (!hasAudio) continue;

    const speed = Math.min(2.0, Math.max(0.5, c.speed || 1));
    const start = Math.max(0, c.trimStartSec).toFixed(3);
    const end = Math.max(c.trimStartSec + 0.1, c.trimEndSec).toFixed(3);
    const wavPath = path.join(outputDir, `stt_clip_${stamp}_${idx}.wav`);
    const filter = `atrim=start=${start}:end=${end},asetpts=PTS-${start}/TB,aresample=async=1:first_pts=0,${buildAtempoChain(speed)},highpass=f=80,aresample=16000,aformat=channel_layouts=mono`;
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        c.filePath,
        '-vn',
        '-af',
        filter,
        '-t',
        win.effectiveDurationSec.toFixed(3),
        '-ar',
        '16000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        wavPath,
      ],
      { timeout: 60000 },
    );
    chunks.push({
      wavPath,
      timelineStartSec: Math.max(0, win.timelineStartSec),
      durationSec: win.effectiveDurationSec,
      bridgeInternalGaps: true,
      remapToSpeechEnvelope: false,
      sourceClipId: c.id,
      sourceClipKind: 'video',
    });
  }

  // Also include detached A1 video audio clips when generating subtitles from video audio
  const detachedVideoAudios = project.timeline.audioClips
    .filter((a) => a.track === 'video' && a.volume > 0)
    .slice()
    .sort((a, b) => a.startSec - b.startSec);
  for (let idx = 0; idx < detachedVideoAudios.length; idx++) {
    const ac = detachedVideoAudios[idx];
    const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
    const start = Math.max(0, ac.trimStartSec).toFixed(3);
    const end = Math.max(ac.trimStartSec + 0.1, ac.trimEndSec).toFixed(3);
    const effDur = Math.max(0.1, (ac.trimEndSec - ac.trimStartSec) / speed);
    const wavPath = path.join(outputDir, `stt_va_${stamp}_${idx}.wav`);
    const filter = `atrim=start=${start}:end=${end},asetpts=PTS-${start}/TB,aresample=async=1:first_pts=0,${buildAtempoChain(speed)},highpass=f=80,aresample=16000,aformat=channel_layouts=mono`;
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        ac.filePath,
        '-vn',
        '-af',
        filter,
        '-t',
        effDur.toFixed(3),
        '-ar',
        '16000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        wavPath,
      ],
      { timeout: 60000 },
    );
    chunks.push({
      wavPath,
      timelineStartSec: Math.max(0, ac.startSec),
      durationSec: effDur,
      bridgeInternalGaps: true,
      remapToSpeechEnvelope: false,
      sourceClipId: ac.id,
      sourceClipKind: 'audio',
    });
  }

  return chunks;
}

export function spawnFfmpegExport(options: {
  ffmpegPath: string;
  plan: ExportFilterPlan;
  outputPath: string;
  videoCodec: string;
  overlayConcatPath?: string;
  onProgressSec: (sec: number) => void;
  onProgressEnd?: () => void;
}): {
  process: ReturnType<typeof spawn>;
  done: Promise<void>;
} {
  const {
    ffmpegPath,
    plan,
    outputPath,
    videoCodec,
    overlayConcatPath,
    onProgressSec,
    onProgressEnd,
  } = options;
  const args: string[] = ['-y'];

  for (const file of plan.inputFiles) {
    args.push('-i', file);
  }

  const useRawOverlayPipe = plan.hasOverlayPipe && !overlayConcatPath;
  if (plan.hasOverlayPipe) {
    if (overlayConcatPath) {
      args.push('-f', 'concat', '-safe', '0', '-i', overlayConcatPath);
    } else {
      args.push(
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${plan.width}x${plan.height}`,
        '-r',
        String(plan.fps),
        '-i',
        'pipe:0',
      );
    }
  }

  args.push(
    '-filter_complex',
    plan.filterComplex,
    '-map',
    plan.videoMapLabel,
    '-map',
    plan.audioMapLabel,
    '-c:v',
    videoCodec,
  );

  if (videoCodec === 'libx264') {
    args.push('-preset', 'medium', '-crf', '18');
  } else if (videoCodec === 'h264_videotoolbox') {
    args.push('-b:v', '10M');
  } else {
    args.push('-b:v', '10M');
  }

  args.push(
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath,
  );

  const child = spawn(ffmpegPath, args, {
    stdio: [useRawOverlayPipe ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  let outBuf = '';

  child.stdout?.on('data', (chunk: Buffer) => {
    outBuf += chunk.toString('utf8');
    const lines = outBuf.split(/\r?\n/);
    outBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('out_time_us=')) {
        const us = Number(line.slice('out_time_us='.length).trim());
        if (!Number.isNaN(us)) onProgressSec(us / 1_000_000);
      } else if (line.startsWith('out_time_ms=')) {
        const ms = Number(line.slice('out_time_ms='.length).trim());
        if (!Number.isNaN(ms)) onProgressSec(ms / 1_000_000);
      } else if (line.trim() === 'progress=end') {
        onProgressEnd?.();
      }
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg 인코딩 실패 (exit ${code}): ${stderr.slice(-800)}`));
    });
  });

  return { process: child, done };
}

export function buildKenBurnsArgs(options: {
  imagePath: string;
  outputPath: string;
  format: VideoFormat;
  durationSec: number;
  fps?: number;
  motionIndex?: number;
  motion?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  videoCodec: string;
}): string[] {
  const spec = FORMAT_SPECS[options.format];
  const width = spec.width;
  const height = spec.height;
  const fps = options.fps ?? 30;
  const dur = Math.max(2, Math.min(15, options.durationSec || 5));
  const frames = Math.max(1, Math.round(dur * fps));
  const durStr = dur.toFixed(3);

  const isStatic = options.motion === 'none';
  let vf = '';
  if (isStatic) {
    vf = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p`;
  } else {
    const motion =
      options.motion === 'zoom-in'
        ? 0
        : options.motion === 'zoom-out'
          ? 1
          : options.motion === 'pan-left'
            ? 2
            : options.motion === 'pan-right'
              ? 3
              : Math.abs(options.motionIndex ?? 0) % 4;
    let zpExpr = '';
    if (motion === 0) {
      zpExpr = `zoompan=z='min(zoom+0.0012,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
    } else if (motion === 1) {
      zpExpr = `zoompan=z='if(lte(on,1),1.18,max(1.0,zoom-0.0012))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
    } else if (motion === 2) {
      zpExpr = `zoompan=z='1.12':x='(iw-iw/zoom)*(on/${frames})':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
    } else {
      zpExpr = `zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
    }
    vf = `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,crop=${width * 2}:${height * 2},setsar=1,${zpExpr},format=yuv420p`;
  }

  const args: string[] = [
    '-y',
    ...(isStatic ? ['-loop', '1', '-t', durStr] : []),
    '-i',
    options.imagePath,
    '-f',
    'lavfi',
    '-t',
    durStr,
    '-i',
    'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-vf',
    vf,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-t',
    durStr,
    '-c:v',
    options.videoCodec,
  ];

  if (options.videoCodec === 'libx264') {
    args.push('-preset', 'medium', '-crf', '18');
  } else {
    args.push('-b:v', '8M');
  }

  args.push('-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', options.outputPath);
  return args;
}

export async function convertImageToKenBurnsClip(options: {
  imagePath: string;
  outputPath: string;
  format: VideoFormat;
  durationSec: number;
  motionIndex?: number;
  motion?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  customFfmpegPath?: string;
}): Promise<string> {
  const ffmpegPath = await resolveBinaryPath('ffmpeg', options.customFfmpegPath);
  if (!ffmpegPath) {
    throw new Error('FFmpeg를 찾을 수 없습니다. 설정에서 FFmpeg를 설치하거나 경로를 지정해주세요.');
  }

  await fsp.mkdir(path.dirname(options.outputPath), { recursive: true });
  const hw = await detectHardwareEncoder(ffmpegPath);
  const codecs = hw.hwEncoder !== 'libx264' ? [hw.hwEncoder, 'libx264'] : ['libx264'];

  let lastErr: unknown;
  for (const codec of codecs) {
    const args = buildKenBurnsArgs({
      imagePath: options.imagePath,
      outputPath: options.outputPath,
      format: options.format,
      durationSec: options.durationSec,
      motionIndex: options.motionIndex,
      motion: options.motion,
      videoCodec: codec,
    });
    try {
      await execFileAsync(ffmpegPath, args, { timeout: 60000 });
      return options.outputPath;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error(`이미지를 영상 클립으로 변환하지 못했습니다: ${String(lastErr)}`);
}

const WAVEFORM_SAMPLE_RATE = 8000;
const waveformCache = new Map<string, { peaks: number[]; hasAudio: boolean; durationSec: number }>();

export function computePcmPeaks(pcm: Buffer, buckets: number): number[] {
  const safeBuckets = Math.max(1, Math.min(2000, Math.floor(buckets)));
  const totalSamples = Math.floor(pcm.length / 2);
  if (totalSamples <= 0) return [];

  const out: number[] = new Array(safeBuckets).fill(0);
  for (let b = 0; b < safeBuckets; b++) {
    const startSample = Math.floor((b * totalSamples) / safeBuckets);
    const endSample = Math.max(startSample + 1, Math.floor(((b + 1) * totalSamples) / safeBuckets));
    let maxAbs = 0;
    for (let s = startSample; s < endSample && s < totalSamples; s++) {
      const val = Math.abs(pcm.readInt16LE(s * 2));
      if (val > maxAbs) maxAbs = val;
    }
    const norm = Math.min(1, maxAbs / 32768);
    out[b] = Number(norm.toFixed(3));
  }
  return out;
}

export async function extractAudioWaveformPeaks(
  filePath: string,
  buckets = 480,
  customFfmpegPath?: string,
): Promise<{ peaks: number[]; hasAudio: boolean; durationSec: number }> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { peaks: [], hasAudio: false, durationSec: 0 };
  }
  let mtimeMs = 0;
  try {
    mtimeMs = (await fsp.stat(filePath)).mtimeMs;
  } catch {
    return { peaks: [], hasAudio: false, durationSec: 0 };
  }
  const cacheKey = `${filePath}:${mtimeMs}:${buckets}`;
  const cached = waveformCache.get(cacheKey);
  if (cached) return cached;

  const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  if (!ffmpegPath) {
    return { peaks: [], hasAudio: false, durationSec: 0 };
  }

  return new Promise((resolve) => {
    const args = [
      '-v',
      'error',
      '-i',
      filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(WAVEFORM_SAMPLE_RATE),
      '-f',
      's16le',
      'pipe:1',
    ];
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_PCM_BYTES = 32 * 1024 * 1024;
    let settled = false;

    const finish = (res: { peaks: number[]; hasAudio: boolean; durationSec: number }) => {
      if (settled) return;
      settled = true;
      waveformCache.set(cacheKey, res);
      resolve(res);
    };

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish({ peaks: [], hasAudio: false, durationSec: 0 });
    }, 15000);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (totalBytes >= MAX_PCM_BYTES) return;
      const take = chunk.subarray(0, MAX_PCM_BYTES - totalBytes);
      chunks.push(take);
      totalBytes += take.length;
    });

    proc.on('error', () => {
      clearTimeout(timer);
      finish({ peaks: [], hasAudio: false, durationSec: 0 });
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || totalBytes < 2) {
        finish({ peaks: [], hasAudio: false, durationSec: 0 });
        return;
      }
      const buf = Buffer.concat(chunks, totalBytes);
      const peaks = computePcmPeaks(buf, buckets);
      const durationSec = Math.floor(totalBytes / 2) / WAVEFORM_SAMPLE_RATE;
      finish({ peaks, hasAudio: peaks.length > 0, durationSec });
    });
  });
}

const FFMPEG_STATIC_RELEASES_API =
  'https://api.github.com/repos/eugeneware/ffmpeg-static/releases/latest';
const FFMPEG_STATIC_FALLBACK_TAG = 'b6.1.1';

/**
 * Select the compressed static binary asset name on `eugeneware/ffmpeg-static` for the current platform/arch.
 */
export function selectFfmpegStaticAssetName(
  binary: 'ffmpeg' | 'ffprobe',
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  if (platform === 'darwin') {
    const targetArch = arch === 'arm64' ? 'arm64' : 'x64';
    return `${binary}-darwin-${targetArch}.gz`;
  }
  if (platform === 'win32') {
    return `${binary}-win32-x64.gz`;
  }
  if (platform === 'linux') {
    const targetArch = arch === 'arm64' ? 'arm64' : 'x64';
    return `${binary}-linux-${targetArch}.gz`;
  }
  throw new Error(`자동 FFmpeg 설치를 지원하지 않는 운영체제입니다: ${platform}/${arch}`);
}

async function resolveFfmpegStaticReleaseTag(signal?: AbortSignal): Promise<string> {
  try {
    const res = await fetch(FFMPEG_STATIC_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'IyagiSaemStudio' },
      signal,
    });
    if (res.ok) {
      const data = (await res.json()) as { tag_name?: string };
      if (data.tag_name) return data.tag_name;
    }
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'))) {
      throw err;
    }
  }
  return FFMPEG_STATIC_FALLBACK_TAG;
}

async function downloadAndGunzipBinary(options: {
  url: string;
  destPath: string;
  label: string;
  basePercent: number;
  spanPercent: number;
  signal?: AbortSignal;
  onProgress?: (ev: FfmpegInstallProgressEvent) => void;
}): Promise<void> {
  const { url, destPath, label, basePercent, spanPercent, signal, onProgress } = options;
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const gzPartPath = `${destPath}.gz.part`;
  const binPartPath = `${destPath}.part`;

  const cleanupParts = async () => {
    await fsp.unlink(gzPartPath).catch(() => undefined);
    await fsp.unlink(binPartPath).catch(() => undefined);
  };

  try {
    const res = await fetch(url, { redirect: 'follow', signal });
    if (!res.ok || !res.body) {
      throw new Error(`FFmpeg 다운로드 실패 (HTTP ${res.status}): ${url}`);
    }

    const totalBytes = Number(res.headers.get('content-length') || 0);
    const reader = res.body.getReader();
    const outStream = fs.createWriteStream(gzPartPath);

    let downloaded = 0;
    let lastEmit = 0;
    try {
      while (true) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloaded += value.byteLength;
          if (!outStream.write(value)) {
            await new Promise<void>((resolve) => outStream.once('drain', resolve));
          }
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const ratio = totalBytes > 0 ? Math.min(1, downloaded / totalBytes) : 0;
            const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
            const totalMb = totalBytes > 0 ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : '';
            onProgress?.({
              phase: 'downloading',
              percent: Math.round(basePercent + ratio * spanPercent * 0.85),
              message: `${label} 다운로드 중... (${dlMb}${totalMb} MB)`,
            });
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        outStream.on('error', reject);
        outStream.end(resolve);
      });
    } catch (err) {
      outStream.destroy();
      throw err;
    }

    onProgress?.({
      phase: 'extracting',
      percent: Math.round(basePercent + spanPercent * 0.9),
      message: `${label} 압축 해제 중...`,
    });

    await pipeline(
      fs.createReadStream(gzPartPath),
      createGunzip(),
      fs.createWriteStream(binPartPath),
      { signal },
    );

    if (process.platform !== 'win32') {
      await fsp.chmod(binPartPath, 0o755);
    }

    await fsp.rename(binPartPath, destPath);
    await fsp.unlink(gzPartPath).catch(() => undefined);
  } catch (err) {
    await cleanupParts();
    throw err;
  }
}

/**
 * Automatically downloads and installs `ffmpeg` and `ffprobe` static binaries into `managedBinDir`.
 */
export async function installFfmpegBinaries(options: {
  managedBinDir: string;
  customFfmpegPath?: string;
  signal?: AbortSignal;
  onProgress?: (ev: FfmpegInstallProgressEvent) => void;
}): Promise<{ ffmpegPath: string; ffprobePath: string }> {
  const { managedBinDir, customFfmpegPath, signal, onProgress } = options;
  setManagedFfmpegBinDir(managedBinDir);

  onProgress?.({
    phase: 'checking',
    percent: 2,
    message: 'FFmpeg 설치 상태를 확인하는 중...',
  });

  let existingFfmpeg = await resolveBinaryPath('ffmpeg', customFfmpegPath);
  let existingFfprobe = await resolveBinaryPath('ffprobe', customFfmpegPath);

  if (existingFfmpeg && existingFfprobe) {
    onProgress?.({
      phase: 'completed',
      percent: 100,
      message: 'FFmpeg가 이미 설치되어 있습니다.',
    });
    return { ffmpegPath: existingFfmpeg, ffprobePath: existingFfprobe };
  }

  try {
    const tag = await resolveFfmpegStaticReleaseTag(signal);
    const isWin = process.platform === 'win32';

    const tasks: Array<{ name: 'ffmpeg' | 'ffprobe'; dest: string }> = [];
    if (!existingFfmpeg) {
      tasks.push({
        name: 'ffmpeg',
        dest: path.join(managedBinDir, isWin ? 'ffmpeg.exe' : 'ffmpeg'),
      });
    }
    if (!existingFfprobe) {
      tasks.push({
        name: 'ffprobe',
        dest: path.join(managedBinDir, isWin ? 'ffprobe.exe' : 'ffprobe'),
      });
    }

    const spanPerTask = Math.floor(90 / tasks.length);
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      const assetName = selectFfmpegStaticAssetName(task.name);
      const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${tag}/${assetName}`;
      await downloadAndGunzipBinary({
        url,
        destPath: task.dest,
        label: task.name,
        basePercent: 5 + i * spanPerTask,
        spanPercent: spanPerTask,
        signal,
        onProgress,
      });
    }

    existingFfmpeg = await resolveBinaryPath('ffmpeg', customFfmpegPath);
    existingFfprobe = await resolveBinaryPath('ffprobe', customFfmpegPath);
    if (!existingFfmpeg || !existingFfprobe) {
      throw new Error('FFmpeg 설치 후 실행 파일을 확인할 수 없습니다.');
    }

    await execFileAsync(existingFfmpeg, ['-version'], { timeout: 8000 });

    onProgress?.({
      phase: 'completed',
      percent: 100,
      message: 'FFmpeg 자동 설치가 완료되었습니다.',
    });

    return { ffmpegPath: existingFfmpeg, ffprobePath: existingFfprobe };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
    const msg = err instanceof Error ? err.message : String(err);
    onProgress?.({
      phase: isAbort ? 'cancelled' : 'failed',
      percent: 0,
      message: isAbort ? 'FFmpeg 설치가 취소되었습니다.' : `FFmpeg 자동 설치 실패: ${msg}`,
    });
    throw err;
  }
}
