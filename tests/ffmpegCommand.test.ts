import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../src/main/projectStore';
import {
  buildExportFilterGraph,
  buildKenBurnsArgs,
  computePcmPeaks,
  detectHardwareEncoder,
  probeMedia,
  resolveBinaryPath,
  selectFfmpegStaticAssetName,
  spawnFfmpegExport,
} from '../src/main/services/ffmpegService';

const execFileAsync = promisify(execFile);

describe('ffmpegService buildExportFilterGraph', () => {
  it('builds a valid Shorts 1080x1920 filter graph with xfade, BGM ducking, and overlay pipe', () => {
    const project = createEmptyProject('Test Shorts', 'shorts', 'proj_1');
    project.timeline.videoClips = [
      {
        id: 'clip1',
        name: 'Clip 1',
        filePath: '/tmp/clip1.mp4',
        sourceDurationSec: 3,
        trimStartSec: 0,
        trimEndSec: 3,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
      {
        id: 'clip2',
        name: 'Clip 2',
        filePath: '/tmp/clip2.mp4',
        sourceDurationSec: 3,
        trimStartSec: 0.5,
        trimEndSec: 2.5,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
    ];
    project.timeline.transitions = {
      clip1: { id: 'tr1', afterClipId: 'clip1', type: 'fade', durationSec: 0.5 },
    };
    project.timeline.audioClips = [
      {
        id: 'bgm1',
        track: 'bgm',
        name: 'BGM',
        filePath: '/tmp/bgm.mp3',
        sourceDurationSec: 15,
        startSec: 0,
        trimStartSec: 0,
        trimEndSec: 15,
        volume: 0.5,
        fadeInSec: 0.5,
        fadeOutSec: 1.0,
        loop: true,
      },
    ];

    const plan = buildExportFilterGraph(
      project,
      { clip1: true, clip2: false },
      true,
    );

    expect(plan.width).toBe(1080);
    expect(plan.height).toBe(1920);
    expect(plan.totalDurationSec).toBeCloseTo(4.5, 2);
    expect(plan.inputFiles).toEqual(['/tmp/clip1.mp4', '/tmp/clip2.mp4', '/tmp/bgm.mp3']);
    expect(plan.filterComplex).toContain('scale=1080:1920');
    expect(plan.filterComplex).toContain('anullsrc=');
    expect(plan.filterComplex).toContain('xfade=transition=fade:duration=0.500:offset=2.500');
    expect(plan.filterComplex).toContain('sidechaincompress=');
    expect(plan.filterComplex).toContain('[3:v]overlay=0:0');
    expect(plan.videoMapLabel).toBe('[vout]');
    expect(plan.audioMapLabel).toBe('[aout]');
  });

  it('builds a Long-form 1920x1080 filter graph with concat when transition is none', () => {
    const project = createEmptyProject('Test Long', 'longform', 'proj_2');
    project.timeline.videoClips = [
      {
        id: 'c1',
        name: 'C1',
        filePath: '/tmp/c1.mp4',
        sourceDurationSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
      {
        id: 'c2',
        name: 'C2',
        filePath: '/tmp/c2.mp4',
        sourceDurationSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
    ];

    const plan = buildExportFilterGraph(project, { c1: true, c2: true }, false);
    expect(plan.width).toBe(1920);
    expect(plan.height).toBe(1080);
    expect(plan.totalDurationSec).toBe(4);
    expect(plan.filterComplex).toContain('concat=n=2:v=1:a=0');
    expect(plan.filterComplex).not.toContain('overlay=0:0');
  });

  it('builds valid Ken Burns motion arguments for 9:16 shorts and 16:9 longform images', () => {
    const shortsArgs = buildKenBurnsArgs({
      imagePath: '/tmp/scene1.png',
      outputPath: '/tmp/scene1.mp4',
      format: 'shorts',
      durationSec: 5,
      motionIndex: 0,
      videoCodec: 'h264_videotoolbox',
    });
    const joinedShorts = shortsArgs.join(' ');
    expect(joinedShorts).toContain('scale=2160:3840:force_original_aspect_ratio=increase');
    expect(joinedShorts).toContain('zoompan=');
    expect(joinedShorts).toContain('s=1080x1920');
    expect(joinedShorts).toContain('anullsrc=channel_layout=stereo:sample_rate=48000');
    expect(joinedShorts).toContain('yuv420p');

    const longArgs = buildKenBurnsArgs({
      imagePath: '/tmp/scene2.png',
      outputPath: '/tmp/scene2.mp4',
      format: 'longform',
      durationSec: 6,
      motionIndex: 2,
      videoCodec: 'libx264',
    });
    const joinedLong = longArgs.join(' ');
    expect(joinedLong).toContain('scale=3840:2160:force_original_aspect_ratio=increase');
    expect(joinedLong).toContain('s=1920x1080');
    expect(joinedLong).toContain('-preset medium -crf 18');
  });

  it('completes FFmpeg export with PNG concat overlay and transition without hanging at 97%', async () => {
    const ffmpegPath = await resolveBinaryPath('ffmpeg');
    if (!ffmpegPath) return;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'iyagi-ffmpeg-export-'));
    try {
      const clip1Path = path.join(tmpDir, 'clip1.mp4');
      const clip2Path = path.join(tmpDir, 'clip2.mp4');
      const pngPath = path.join(tmpDir, 'ov.png');
      const concatPath = path.join(tmpDir, 'overlay_concat.txt');
      const outPath = path.join(tmpDir, 'final.mp4');

      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=360x640:r=30:d=1.5',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-t',
        '1.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        clip1Path,
      ]);
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=360x640:r=30:d=1.5',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-t',
        '1.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        clip2Path,
      ]);
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red@0.5:s=1080x1920:d=0.1',
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgba',
        pngPath,
      ]);

      const escapedPng = pngPath.replace(/'/g, "'\\''");
      await fs.writeFile(
        concatPath,
        `ffconcat version 1.0\nfile '${escapedPng}'\nduration 2.500000\nfile '${escapedPng}'`,
        'utf8',
      );

      const project = createEmptyProject('Smoke Export', 'shorts', 'proj_smoke');
      project.timeline.videoClips = [
        {
          id: 'c1',
          name: 'C1',
          filePath: clip1Path,
          sourceDurationSec: 1.5,
          trimStartSec: 0,
          trimEndSec: 1.5,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
        {
          id: 'c2',
          name: 'C2',
          filePath: clip2Path,
          sourceDurationSec: 1.5,
          trimStartSec: 0,
          trimEndSec: 1.5,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
      ];
      project.timeline.transitions = {
        c1: { id: 't1', afterClipId: 'c1', type: 'fade', durationSec: 0.5 },
      };

      const plan = buildExportFilterGraph(project, { c1: true, c2: true }, true);
      const { hwEncoder } = await detectHardwareEncoder(ffmpegPath);

      let progressEnded = false;
      const progressTimes: number[] = [];
      const job = spawnFfmpegExport({
        ffmpegPath,
        plan,
        outputPath: outPath,
        videoCodec: hwEncoder,
        overlayConcatPath: concatPath,
        onProgressSec: (sec) => progressTimes.push(sec),
        onProgressEnd: () => {
          progressEnded = true;
        },
      });

      await job.done;
      expect(progressEnded).toBe(true);
      expect(progressTimes.length).toBeGreaterThan(0);

      const probed = await probeMedia(outPath);
      expect(probed.durationSec).toBeGreaterThan(2.2);
      expect(probed.durationSec).toBeLessThan(2.8);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 30000);

  it('pads video tail with black frames when text/audio tracks extend past the last video clip', () => {
    const project = createEmptyProject('Tail Pad', 'shorts', 'proj_tail');
    project.timeline.videoClips = [
      {
        id: 'c1',
        name: 'C1',
        filePath: '/tmp/c1.mp4',
        sourceDurationSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
    ];
    project.timeline.textOverlays = [
      {
        id: 't1',
        text: '엔딩 안내',
        startSec: 1.5,
        endSec: 4.5,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
      },
    ];

    const plan = buildExportFilterGraph(project, { c1: true }, true);
    expect(plan.totalDurationSec).toBe(4.5);
    expect(plan.filterComplex).toContain('[vtail]');
    expect(plan.filterComplex).toContain('concat=n=2:v=1:a=0[v_padded]');
    expect(plan.filterComplex).toContain('apad=whole_dur=4.500[a_padded]');
  });

  it('supports exporting timelines with 0 video clips when text/audio tracks exist', () => {
    const project = createEmptyProject('Text Only', 'shorts', 'proj_text_only');
    project.timeline.textOverlays = [
      {
        id: 't1',
        text: '텍스트 전용',
        startSec: 0,
        endSec: 3,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
      },
    ];

    const plan = buildExportFilterGraph(project, {}, true);
    expect(plan.totalDurationSec).toBe(3);
    expect(plan.inputFiles).toEqual([]);
    expect(plan.filterComplex).toContain('color=c=black');
    expect(plan.filterComplex).toContain('[vbase]');
    expect(plan.filterComplex).toContain('[abase]');
    expect(plan.filterComplex).toContain('[0:v]overlay=0:0');
  });

  it('inserts black/silent lead-in when the first video clip is shifted past 0s', () => {
    const project = createEmptyProject('Lead In', 'shorts', 'proj_lead');
    project.timeline.videoClips = [
      {
        id: 'c1',
        name: 'C1',
        filePath: '/tmp/c1.mp4',
        sourceDurationSec: 2,
        startSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
    ];

    const plan = buildExportFilterGraph(project, { c1: true }, false);
    expect(plan.totalDurationSec).toBe(4);
    expect(plan.filterComplex).toContain('[vlead]');
    expect(plan.filterComplex).toContain('[alead]');
    expect(plan.filterComplex).toContain('[vlead][v0]concat=n=2:v=1:a=0[v0_lead]');
  });

  it('computes normalized analog waveform peaks from 16-bit PCM buffer', () => {
    const samples = [0, 8192, -16384, 32767, 0, -4096];
    const buf = Buffer.alloc(samples.length * 2);
    samples.forEach((s, idx) => buf.writeInt16LE(s, idx * 2));

    const peaks = computePcmPeaks(buf, 3);
    expect(peaks).toHaveLength(3);
    expect(peaks[0]).toBeCloseTo(0.25, 2);
    expect(peaks[1]).toBeCloseTo(1.0, 2);
    expect(peaks[2]).toBeCloseTo(0.125, 2);
  });

  it('selects platform/arch-specific ffmpeg-static gz assets', () => {
    expect(selectFfmpegStaticAssetName('ffmpeg', 'darwin', 'arm64')).toBe('ffmpeg-darwin-arm64.gz');
    expect(selectFfmpegStaticAssetName('ffprobe', 'darwin', 'x64')).toBe('ffprobe-darwin-x64.gz');
    expect(selectFfmpegStaticAssetName('ffmpeg', 'win32', 'x64')).toBe('ffmpeg-win32-x64.gz');
    expect(selectFfmpegStaticAssetName('ffprobe', 'linux', 'arm64')).toBe('ffprobe-linux-arm64.gz');
  });
});
