import { BrowserWindow, app } from 'electron';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildOverlayFrameSpans, resolveAiDisclosure } from '../../shared/timelineUtils';
import type { ExportProgressEvent, ProjectData } from '../../shared/types';
import {
  buildExportFilterGraph,
  detectHardwareEncoder,
  probeMedia,
  resolveBinaryPath,
  spawnFfmpegExport,
} from './ffmpegService';

export class VideoExportCoordinator {
  private cancelled = false;
  private activeFfmpegProcess: ReturnType<typeof spawnFfmpegExport>['process'] | null = null;
  private activeOverlayWindow: BrowserWindow | null = null;

  cancel(): void {
    this.cancelled = true;
    try {
      this.activeFfmpegProcess?.kill('SIGTERM');
    } catch {
      // ignore
    }
    try {
      if (this.activeOverlayWindow && !this.activeOverlayWindow.isDestroyed()) {
        this.activeOverlayWindow.close();
      }
    } catch {
      // ignore
    }
  }

  private async createOverlayWindow(width: number, height: number): Promise<BrowserWindow> {
    const win = new BrowserWindow({
      width,
      height,
      show: false,
      frame: false,
      transparent: true,
      enableLargerThanScreen: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: true,
      },
    });
    win.setContentSize(width, height);

    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) {
      await win.loadURL(`${devServerUrl}/overlay-export.html`);
    } else {
      await win.loadFile(path.join(app.getAppPath(), 'dist/renderer/overlay-export.html'));
    }

    await win.webContents.executeJavaScript('Boolean(window.__flowcutRenderOverlay)');
    return win;
  }

  async exportProject(options: {
    project: ProjectData;
    outputPath: string;
    customFfmpegPath?: string;
    forceSoftware?: boolean;
    onProgress: (ev: ExportProgressEvent) => void;
  }): Promise<string> {
    this.cancelled = false;
    const { project, outputPath, customFfmpegPath, forceSoftware, onProgress } = options;

    onProgress({
      projectId: project.id,
      phase: 'preparing',
      percent: 2,
      message: 'FFmpeg 및 미디어 스트림 분석 중...',
    });

    const ffmpegPath = await resolveBinaryPath('ffmpeg', customFfmpegPath);
    if (!ffmpegPath) {
      throw new Error('FFmpeg를 찾을 수 없습니다. 설정에서 FFmpeg 경로를 확인해주세요.');
    }

    await fsp.mkdir(path.dirname(outputPath), { recursive: true });

    const clipHasAudioMap: Record<string, boolean> = {};
    for (const clip of project.timeline.videoClips) {
      const info = await probeMedia(clip.filePath, customFfmpegPath);
      clipHasAudioMap[clip.id] = info.hasAudio;
    }

    const hasOverlay =
      project.timeline.subtitles.length > 0 ||
      project.timeline.textOverlays.length > 0 ||
      resolveAiDisclosure(project.timeline).enabled;
    const plan = buildExportFilterGraph(project, clipHasAudioMap, hasOverlay);
    const { hwEncoder } = await detectHardwareEncoder(ffmpegPath);
    const codec = forceSoftware ? 'libx264' : hwEncoder;

    let overlayWin: BrowserWindow | null = null;
    let overlayTmpDir: string | null = null;
    let overlayConcatPath: string | undefined;

    try {
      if (hasOverlay) {
        onProgress({
          projectId: project.id,
          phase: 'preparing',
          percent: 5,
          message: '자막/텍스트 오버레이 렌더러 초기화 중...',
        });
        overlayWin = await this.createOverlayWindow(plan.width, plan.height);
        this.activeOverlayWindow = overlayWin;
        await overlayWin.webContents.executeJavaScript(
          `window.__flowcutInitOverlay(${JSON.stringify(project.timeline)}, ${plan.width}, ${plan.height}, ${JSON.stringify(project.format)})`,
        );

        const spans = buildOverlayFrameSpans(project.timeline, plan.totalDurationSec, plan.fps);
        const uniqueKeys = Array.from(new Set(spans.map((s) => s.key)));
        overlayTmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowcut-overlay-'));

        const keyToPngPath = new Map<string, string>();
        let renderedIdx = 0;
        for (const span of spans) {
          if (this.cancelled) break;
          if (keyToPngPath.has(span.key)) continue;

          const pngPath = path.join(overlayTmpDir, `ov_${renderedIdx}.png`);
          const base64Png: string =
            span.key === '__empty__'
              ? await overlayWin.webContents.executeJavaScript('window.__flowcutRenderEmptyPng()')
              : await overlayWin.webContents.executeJavaScript(
                  `window.__flowcutRenderOverlayPng(${span.sampleTimeSec.toFixed(4)})`,
                );
          await fsp.writeFile(pngPath, Buffer.from(base64Png, 'base64'));
          keyToPngPath.set(span.key, pngPath);
          renderedIdx += 1;

          const renderRatio = renderedIdx / Math.max(1, uniqueKeys.length);
          onProgress({
            projectId: project.id,
            phase: 'rendering',
            percent: Math.round(5 + renderRatio * 20),
            message: `자막/오버레이 프레임 생성 중... (${renderedIdx}/${uniqueKeys.length})`,
          });
        }

        if (!overlayWin.isDestroyed()) {
          overlayWin.close();
        }
        this.activeOverlayWindow = null;
        overlayWin = null;

        if (this.cancelled) {
          onProgress({
            projectId: project.id,
            phase: 'cancelled',
            percent: 0,
            message: '내보내기가 취소되었습니다.',
          });
          throw new Error('사용자에 의해 내보내기가 취소되었습니다.');
        }

        const escapeConcatPath = (p: string) => p.replace(/'/g, "'\\''");
        const concatLines: string[] = ['ffconcat version 1.0'];
        let lastPngPath = '';
        for (const span of spans) {
          const pngPath = keyToPngPath.get(span.key);
          if (!pngPath) continue;
          concatLines.push(`file '${escapeConcatPath(pngPath)}'`);
          concatLines.push(`duration ${span.durationSec.toFixed(6)}`);
          lastPngPath = pngPath;
        }
        if (lastPngPath) {
          // FFmpeg concat demuxer requires repeating the final file entry so its duration is respected
          concatLines.push(`file '${escapeConcatPath(lastPngPath)}'`);
        }

        overlayConcatPath = path.join(overlayTmpDir, 'overlay_concat.txt');
        await fsp.writeFile(overlayConcatPath, concatLines.join('\n'), 'utf8');
      }

      const basePct = hasOverlay ? 25 : 10;
      const spanPct = 98 - basePct;
      const exportJob = spawnFfmpegExport({
        ffmpegPath,
        plan,
        outputPath,
        videoCodec: codec,
        overlayConcatPath,
        onProgressSec: (sec) => {
          if (this.cancelled) return;
          const ratio = Math.min(0.99, Math.max(0, sec / Math.max(0.1, plan.totalDurationSec)));
          onProgress({
            projectId: project.id,
            phase: 'encoding',
            percent: Math.round(basePct + ratio * spanPct),
            message: `영상 인코딩 중 (${codec})... ${Math.round(ratio * 100)}%`,
          });
        },
        onProgressEnd: () => {
          if (this.cancelled) return;
          onProgress({
            projectId: project.id,
            phase: 'encoding',
            percent: 99,
            message: 'MP4 파일 마무리 중...',
          });
        },
      });
      this.activeFfmpegProcess = exportJob.process;

      await exportJob.done;

      if (this.cancelled) {
        onProgress({
          projectId: project.id,
          phase: 'cancelled',
          percent: 0,
          message: '내보내기가 취소되었습니다.',
        });
        throw new Error('사용자에 의해 내보내기가 취소되었습니다.');
      }

      onProgress({
        projectId: project.id,
        phase: 'completed',
        percent: 100,
        message: 'MP4 인코딩이 완료되었습니다!',
        outputPath,
      });
      return outputPath;
    } finally {
      this.activeFfmpegProcess = null;
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.close();
      }
      this.activeOverlayWindow = null;
      if (overlayTmpDir) {
        await fsp.rm(overlayTmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}
