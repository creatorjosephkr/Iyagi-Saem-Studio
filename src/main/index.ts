import {
  BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
} from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { v4 as uuidv4 } from 'uuid';
import type {
  BgmProvider,
  ContentPlan,
  EnvironmentDiagnostics,
  ImageGenerationProvider,
  PlanProvider,
  ProjectData,
  Sa3ModelVariant,
  SttGenerateResult,
  SubtitleSegment,
  SubtitleWord,
  ThumbnailGenerationProvider,
  VideoFormat,
  VideoGenerationProvider,
  WebAiProvider,
  YouTubeUploadConfig,
} from '../shared/types';
import { finalizeClipSubtitles } from '../shared/timelineUtils';
import { ProjectStore } from './projectStore';
import { SettingsStore } from './settingsStore';
import {
  type ManagedToolsMigrationMode,
  migrateManagedToolsRootDir,
} from './services/managedToolsStorage';
import { convertVectorToPng, convertVectorToSvg, isVectorImagePath } from './services/vectorConverter';
import { checkEgoBrowserStatus, listEgoBrowserProfiles } from './services/egoBrowserService';
import {
  MuseCliService,
  checkMuseCliStatus,
  exportMuseCliCookiesFromBrowser,
  installMuseCli,
  uninstallMuseCli,
  saveMuseCliCookiesFromJar,
  saveMuseCliCookiesManual,
} from './services/museCliService';
import {
  captureVideoFrame,
  detectStillSegments,
  convertImageToKenBurnsClip,
  detectHardwareEncoder,
  extractAudioClipsForStt,
  extractAudioWaveformPeaks,
  inspectMediaMetadata,
  installFfmpegBinaries,
  probeMedia,
  resolveBinaryPath,
  resolveWhisperCliPath,
  setManagedFfmpegBinDir,
} from './services/ffmpegService';
import {
  type PlanGenerationInput,
  type PromptTranslationInput,
  generateArtStylePreviewImage,
  generateBgmWithLyria,
  generateContentPlan,
  generateThumbnailBaseImage,
  generateTtsAudio,
  isGeminiQuotaOrCreditError,
  testGeminiApiKey,
  transcribeAudioWithGemini,
  translatePromptToEnglish,
} from './services/geminiService';
import {
  generateBgmWithSa3,
  getSa3ModelsSizeBytes,
  installSa3RuntimeAndModel,
  isSa3ModelInstalled,
  listInstalledSa3Models,
  resolveSa3CliPath,
} from './services/sa3Service';
import { GoogleFlowAdapter } from './services/googleFlowAdapter';
import {
  WebAiBrowserService,
  mapImageProviderToWeb,
  resolveProviderTaskSpaceId,
} from './services/webAiBrowserService';
import { VideoExportCoordinator } from './services/overlayExportService';
import {
  installWhisperLocally,
  resolveWhisperModelPath,
  transcribeWithWhisperLocal,
} from './services/whisperService';
import { checkForGitHubUpdate } from './services/updateService';
import { resolveThumbnailAspectRatio } from '../shared/projectUtils';
import {
  connectYouTubeAccount,
  disconnectYouTubeAccount,
  uploadVideoToYouTube,
} from './services/youtubeService';

// Enable GPU hardware video decoding & 2D canvas GPU acceleration for smooth timeline preview
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch(
  'enable-features',
  'CanvasOopRasterization,PlatformHEVCDecoderSupport,VaapiVideoDecoder',
);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'flowmedia',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
const settingsStore = new SettingsStore();
const projectStore = new ProjectStore(async () => {
  const s = await settingsStore.getPublicSettings();
  return s.projectsRootDir;
});
const flowAdapter = new GoogleFlowAdapter();
const webAiService = new WebAiBrowserService();
const exportCoordinator = new VideoExportCoordinator();
let activeSa3InstallAbort: AbortController | null = null;
let activeSa3InstallPromise: Promise<{
  binPath: string;
  modelsDir: string;
  variant: Sa3ModelVariant;
}> | null = null;
let activeFfmpegInstallAbort: AbortController | null = null;
let activeFfmpegInstallPromise: Promise<{ ffmpegPath: string; ffprobePath: string }> | null = null;
let activeWhisperInstallAbort: AbortController | null = null;
let activeWhisperInstallPromise: Promise<{ binPath: string; modelPath: string }> | null = null;
let activeMuseCliInstallAbort: AbortController | null = null;
let activeMuseCliInstallPromise: Promise<{ binPath: string; version?: string }> | null = null;

let managedToolsRootDirCache: string | null = null;

function getManagedToolsRootDir(): string {
  return managedToolsRootDirCache || app.getPath('userData');
}

function syncManagedToolsRootDir(dir?: string): void {
  const next = dir && dir.trim() ? path.resolve(dir.trim()) : app.getPath('userData');
  managedToolsRootDirCache = next;
  setManagedFfmpegBinDir(getManagedFfmpegBinDir());
}

function getManagedSa3RootDir(): string {
  return path.join(getManagedToolsRootDir(), 'sa3');
}

function getManagedFfmpegBinDir(): string {
  return path.join(getManagedToolsRootDir(), 'ffmpeg', 'bin');
}

function getManagedWhisperRootDir(): string {
  return path.join(getManagedToolsRootDir(), 'whisper');
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
    case '.m4v':
    case '.mov':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mkv':
      return 'video/x-matroska';
    case '.avi':
      return 'video/x-msvideo';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.ogg':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

function createSafeFileWebStream(
  filePath: string,
  options?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(filePath, options);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk) => {
        try {
          controller.enqueue(
            typeof chunk === 'string'
              ? Buffer.from(chunk)
              : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
          );
        } catch {
          nodeStream.destroy();
        }
      });
      nodeStream.on('end', () => {
        try {
          controller.close();
        } catch {
          // already closed/cancelled
        }
      });
      nodeStream.on('error', (err) => {
        try {
          controller.error(err);
        } catch {
          // already closed/cancelled
        }
      });
    },
    cancel() {
      nodeStream.destroy();
    },
  });
}

function registerMediaProtocol(): void {
  const MAX_OPEN_RANGE_CHUNK = 8 * 1024 * 1024; // 8 MB cap for smooth streaming without frequent range re-requests

  protocol.handle('flowmedia', async (request) => {
    try {
      const reqUrl = new URL(request.url);
      const filePath = reqUrl.searchParams.get('path');
      if (!filePath || !fs.existsSync(filePath)) {
        return new Response('File not found', { status: 404 });
      }

      const stat = await fsp.stat(filePath);
      const totalSize = stat.size;
      const mime = getMimeType(filePath);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const requestedEnd = match[2] ? Number(match[2]) : null;
          const end =
            requestedEnd !== null
              ? Math.min(totalSize - 1, requestedEnd)
              : Math.min(totalSize - 1, start + MAX_OPEN_RANGE_CHUNK - 1);
          if (start >= totalSize || start > end) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${totalSize}` },
            });
          }
          const chunkSize = end - start + 1;
          const webStream = createSafeFileWebStream(filePath, { start, end });
          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunkSize),
              'Content-Type': mime,
              'Access-Control-Allow-Origin': '*',
            },
          });
        }
      }

      const webStream = createSafeFileWebStream(filePath);
      return new Response(webStream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(totalSize),
          'Content-Type': mime,
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build/icon.png'),
    path.join(app.getAppPath(), 'public/app-icon.png'),
    path.join(app.getAppPath(), 'dist/renderer/app-icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function createMainWindow(): Promise<void> {
  const iconPath = resolveAppIconPath();
  const { width: workWidth, height: workHeight } = screen.getPrimaryDisplay().workAreaSize;
  const initialSettings = await settingsStore.getPublicSettings();
  const initialTheme = initialSettings.theme === 'light' ? 'light' : 'dark';
  nativeTheme.themeSource = initialTheme;

  mainWindow = new BrowserWindow({
    width: Math.min(1860, workWidth),
    height: Math.min(996, workHeight),
    minWidth: Math.min(1360, workWidth),
    minHeight: Math.min(820, workHeight),
    center: true,
    acceptFirstMouse: true,
    title: '이야기샘 스튜디오 (Iyagi Saem Studio)',
    icon: iconPath,
    backgroundColor: initialTheme === 'light' ? '#f4f5f7' : '#09090b',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    const menuItems: MenuItemConstructorOptions[] = [];

    if (params.isEditable) {
      menuItems.push(
        { role: 'undo', label: '실행 취소', enabled: params.editFlags.canUndo },
        { role: 'redo', label: '다시 실행', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: '잘라내기', enabled: params.editFlags.canCut },
        { role: 'copy', label: '복사', enabled: params.editFlags.canCopy },
        { role: 'paste', label: '붙여넣기', enabled: params.editFlags.canPaste },
        { role: 'delete', label: '삭제', enabled: params.editFlags.canDelete },
        { type: 'separator' },
        { role: 'selectAll', label: '전체 선택', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim().length > 0) {
      menuItems.push({ role: 'copy', label: '복사', enabled: params.editFlags.canCopy });
    }

    if (menuItems.length > 0) {
      Menu.buildFromTemplate(menuItems).popup({ window: mainWindow });
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(app.getAppPath(), 'dist/renderer/index.html'));
  }
}

function emitToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (process.platform === 'darwin') {
    app.focus({ steal: true });
  }
}

function setupApplicationMenu(): void {
  const isMac = process.platform === 'darwin';
  const privacyMenuItem: MenuItemConstructorOptions = {
    label: '개인정보처리방침',
    click: () => {
      focusMainWindow();
      emitToRenderer('ui:openPrivacyPolicy', {});
    },
  };
  const blogMenuItem: MenuItemConstructorOptions = {
    label: '개발자 블로그',
    click: () => {
      void shell.openExternal('https://blog.naver.com/josephk1010');
    },
  };
  const githubMenuItem: MenuItemConstructorOptions = {
    label: 'GitHub 저장소',
    click: () => {
      void shell.openExternal('https://github.com/creatorjosephkr/Iyagi-Saem-Studio');
    },
  };

  const fileMenuSubmenu: MenuItemConstructorOptions[] = [
    {
      label: '새 프로젝트',
      accelerator: 'CmdOrCtrl+N',
      click: () => {
        focusMainWindow();
        emitToRenderer('ui:menuAction', 'new-project');
      },
    },
    {
      label: '프로젝트 열기',
      accelerator: 'CmdOrCtrl+O',
      click: () => {
        focusMainWindow();
        emitToRenderer('ui:menuAction', 'open-project');
      },
    },
    { type: 'separator' },
    {
      label: '프로젝트 저장',
      accelerator: 'CmdOrCtrl+S',
      click: () => {
        focusMainWindow();
        emitToRenderer('ui:menuAction', 'save-project');
      },
    },
    {
      label: '프로젝트 새 이름으로 저장',
      accelerator: 'CmdOrCtrl+Shift+S',
      click: () => {
        focusMainWindow();
        emitToRenderer('ui:menuAction', 'save-project-as');
      },
    },
    { type: 'separator' },
    {
      label: '영상 내보내기',
      accelerator: 'CmdOrCtrl+E',
      click: () => {
        focusMainWindow();
        emitToRenderer('ui:menuAction', 'export-video');
      },
    },
    ...(!isMac
      ? [
          { type: 'separator' } as MenuItemConstructorOptions,
          { role: 'quit', label: '종료' } as MenuItemConstructorOptions,
        ]
      : []),
  ];

  const template: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { role: 'about' },
            privacyMenuItem,
            { type: 'separator' },
            blogMenuItem,
            githubMenuItem,
            { type: 'separator' },
            { role: 'quit', label: '종료' },
          ],
        },
        {
          label: '파일',
          submenu: fileMenuSubmenu,
        },
        {
          label: '편집',
          submenu: [
            { role: 'undo', label: '실행 취소' },
            { role: 'redo', label: '다시 실행' },
            { type: 'separator' },
            { role: 'cut', label: '잘라내기' },
            { role: 'copy', label: '복사' },
            { role: 'paste', label: '붙여넣기' },
            { role: 'selectAll', label: '전체 선택' },
          ],
        },
      ]
    : [
        {
          label: '파일',
          submenu: fileMenuSubmenu,
        },
        {
          role: 'help' as const,
          label: '도움말',
          submenu: [
            { role: 'about', label: 'About Iyagi Saem Studio' },
            privacyMenuItem,
            { type: 'separator' },
            blogMenuItem,
            githubMenuItem,
          ],
        },
      ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function safeFileSizeBytes(filePath?: string | null): Promise<number | undefined> {
  if (!filePath) return undefined;
  const st = await fsp.stat(filePath).catch(() => null);
  return st && st.isFile() && st.size > 0 ? st.size : undefined;
}

async function safeDirSizeBytes(dirPath: string): Promise<number | undefined> {
  let total = 0;
  const walk = async (dir: string): Promise<void> => {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const st = await fsp.lstat(fullPath).catch(() => null);
        if (st && st.isFile() && st.size > 0) {
          total += st.size;
        }
      }
    }
  };
  await walk(dirPath);
  return total > 0 ? total : undefined;
}

function registerIpcHandlers(): void {
  setManagedFfmpegBinDir(getManagedFfmpegBinDir());

  ipcMain.handle('system:diagnostics', async (): Promise<EnvironmentDiagnostics> => {
    const settings = await settingsStore.getPublicSettings();
    const ffmpegPath = await resolveBinaryPath('ffmpeg', settings.customFfmpegPath);
    const ffprobePath = await resolveBinaryPath('ffprobe', settings.customFfmpegPath);
    const hw = ffmpegPath
      ? await detectHardwareEncoder(ffmpegPath)
      : { hwEncoder: 'libx264', encoders: [] };
    const ego = await checkEgoBrowserStatus(settings.customEgoBrowserPath);
    const whisperRoot = getManagedWhisperRootDir();
    const whisper = await resolveWhisperCliPath(
      settings.customWhisperPath,
      path.join(whisperRoot, 'bin'),
    );
    const whisperModelPath = resolveWhisperModelPath(whisperRoot);
    const managedRoot = getManagedSa3RootDir();
    const sa3BinDir = path.join(managedRoot, 'bin');
    const sa3 = await resolveSa3CliPath(settings.customSa3Path, sa3BinDir);
    const sa3ModelsDir = path.join(managedRoot, 'models');
    const sa3Models = await listInstalledSa3Models(sa3ModelsDir);
    const museCli = await checkMuseCliStatus(settings.customMuseCliPath);

    const sa3BgmVariants = sa3Models.filter((m) => m !== 'small-sfx');
    const museUvToolDir = path.join(os.homedir(), '.local', 'share', 'uv', 'tools', 'muse-cli');
    const isManagedSa3Bin = Boolean(sa3 && path.resolve(sa3).startsWith(path.resolve(sa3BinDir)));

    const [
      ffmpegFileSize,
      ffprobeFileSize,
      egoSizeBytes,
      whisperBinSizeBytes,
      whisperModelSizeBytes,
      museSizeBytes,
      sa3BinSizeBytes,
      sa3BgmModelsSizeBytes,
      sa3SfxModelSizeBytes,
      sa3TotalModelsSizeBytes,
    ] = await Promise.all([
      safeFileSizeBytes(ffmpegPath),
      safeFileSizeBytes(ffprobePath),
      safeFileSizeBytes(ego.path),
      safeFileSizeBytes(whisper),
      safeFileSizeBytes(whisperModelPath),
      fs.existsSync(museUvToolDir) ? safeDirSizeBytes(museUvToolDir) : safeFileSizeBytes(museCli.path),
      isManagedSa3Bin ? safeDirSizeBytes(sa3BinDir) : safeFileSizeBytes(sa3),
      sa3BgmVariants.length > 0 ? getSa3ModelsSizeBytes(sa3ModelsDir, sa3BgmVariants) : Promise.resolve(undefined),
      sa3Models.includes('small-sfx')
        ? getSa3ModelsSizeBytes(sa3ModelsDir, ['small-sfx'])
        : Promise.resolve(undefined),
      sa3Models.length > 0 ? getSa3ModelsSizeBytes(sa3ModelsDir, sa3Models) : Promise.resolve(undefined),
    ]);

    const ffmpegTotalSize = (ffmpegFileSize ?? 0) + (ffprobeFileSize ?? 0);

    return {
      platform: process.platform,
      arch: process.arch,
      ffmpeg: {
        found: Boolean(ffmpegPath),
        path: ffmpegPath ?? undefined,
        hwEncoder: hw.hwEncoder,
        encoders: hw.encoders,
        sizeBytes: ffmpegTotalSize > 0 ? ffmpegTotalSize : undefined,
      },
      ffprobe: {
        found: Boolean(ffprobePath),
        path: ffprobePath ?? undefined,
      },
      egoBrowser: {
        ...ego,
        sizeBytes: egoSizeBytes,
      },
      whisperCli: {
        found: Boolean(whisper),
        path: whisper ?? undefined,
        hasModel: Boolean(whisperModelPath),
        modelPath: whisperModelPath ?? undefined,
        sizeBytes: whisperBinSizeBytes,
        modelSizeBytes: whisperModelSizeBytes,
      },
      sa3Cli: {
        found: Boolean(sa3),
        path: sa3 ?? undefined,
        installedModels: sa3Models,
        modelsDir: sa3Models.length > 0 ? sa3ModelsDir : undefined,
        sizeBytes: sa3BinSizeBytes,
        bgmModelsSizeBytes: sa3BgmModelsSizeBytes && sa3BgmModelsSizeBytes > 0 ? sa3BgmModelsSizeBytes : undefined,
        sfxModelSizeBytes: sa3SfxModelSizeBytes && sa3SfxModelSizeBytes > 0 ? sa3SfxModelSizeBytes : undefined,
        totalModelsSizeBytes: sa3TotalModelsSizeBytes && sa3TotalModelsSizeBytes > 0 ? sa3TotalModelsSizeBytes : undefined,
      },
      museCli: {
        ...museCli,
        sizeBytes: museSizeBytes,
      },
    };
  });

  ipcMain.handle('settings:get', () => settingsStore.getPublicSettings());
  ipcMain.handle('settings:update', async (_e, patch) => {
    const updated = await settingsStore.updateSettings(patch);
    syncManagedToolsRootDir(updated.managedToolsRootDir);
    nativeTheme.themeSource = updated.theme === 'light' ? 'light' : 'dark';
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(updated.theme === 'light' ? '#f4f5f7' : '#09090b');
    }
    return updated;
  });
  ipcMain.handle('gemini:testKey', (_e, apiKey: string) => testGeminiApiKey(apiKey));
  ipcMain.handle('system:openExternal', (_e, url: string) => shell.openExternal(url));
  ipcMain.handle('system:quitApp', () => {
    app.quit();
  });
  ipcMain.handle('system:checkForUpdate', () => checkForGitHubUpdate(app.getVersion()));
  ipcMain.handle('system:copyText', (_e, text: string) => {
    clipboard.writeText(text);
  });
  ipcMain.handle('system:showInFolder', (_e, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('system:inspectMedia', async (_e, filePath: string) => {
    const settings = await settingsStore.getPublicSettings();
    return inspectMediaMetadata(filePath, settings.customFfmpegPath);
  });

  ipcMain.handle('dialog:pickFile', async (_e, options) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: options.title,
      properties: ['openFile'],
      filters: options.filters,
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle('dialog:pickFiles', async (_e, options) => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: options.title,
      properties: ['openFile', 'multiSelections'],
      filters: options.filters,
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle(
    'dialog:pickDirectory',
    async (_e, options: string | { title: string; defaultPath?: string }) => {
      if (!mainWindow) return null;
      const title = typeof options === 'string' ? options : options.title;
      const defaultPath = typeof options === 'string' ? undefined : options.defaultPath;
      const res = await dialog.showOpenDialog(mainWindow, {
        title,
        defaultPath,
        properties: ['openDirectory', 'createDirectory'],
      });
      return res.canceled ? null : res.filePaths[0] ?? null;
    },
  );

  ipcMain.handle(
    'dialog:pickSaveFile',
    async (
      _e,
      options: {
        title: string;
        defaultPath?: string;
        projectId?: string;
        defaultFileName?: string;
        filters?: Array<{ name: string; extensions: string[] }>;
      },
    ) => {
      if (!mainWindow) return null;
      let resolvedDefaultPath = options.defaultPath
        ? path.normalize(options.defaultPath)
        : undefined;
      if (options.projectId) {
        try {
          const projectDir = await projectStore.getProjectDir(options.projectId);
          await fsp.mkdir(projectDir, { recursive: true });
          const baseName =
            options.defaultFileName ||
            (resolvedDefaultPath ? path.basename(resolvedDefaultPath) : '');
          resolvedDefaultPath = baseName ? path.join(projectDir, baseName) : projectDir;
        } catch {
          // fallback to options.defaultPath
        }
      }
      const res = await dialog.showSaveDialog(mainWindow, {
        title: options.title,
        defaultPath: resolvedDefaultPath,
        filters: options.filters,
      });
      return res.canceled ? null : res.filePath ?? null;
    },
  );

  // Projects
  ipcMain.handle('project:list', () => projectStore.listProjects());
  ipcMain.handle('project:create', (_e, { name, format }: { name: string; format: VideoFormat }) =>
    projectStore.createProject(name, format),
  );
  ipcMain.handle('project:load', (_e, projectId: string) => projectStore.loadProject(projectId));
  ipcMain.handle('project:save', (_e, project: ProjectData) => projectStore.saveProject(project));
  ipcMain.handle(
    'project:saveAs',
    (_e, { project, name }: { project: ProjectData; name: string }) =>
      projectStore.saveProjectAs(project, name),
  );
  ipcMain.handle('project:openExternal', async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const opts: Electron.OpenDialogOptions = {
      title: '프로젝트 파일 열기 (project.json)',
      properties: ['openFile'],
      filters: [{ name: '이야기샘 프로젝트 (project.json)', extensions: ['json'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return projectStore.importProjectFromJsonFile(res.filePaths[0]);
  });
  ipcMain.handle(
    'project:rename',
    (_e, { projectId, name }: { projectId: string; name: string }) =>
      projectStore.renameProject(projectId, name),
  );
  ipcMain.handle('project:delete', (_e, projectId: string) => projectStore.deleteProject(projectId));

  ipcMain.handle(
    'project:importAsset',
    async (
      _e,
      params: {
        projectId: string;
        sourcePath: string;
        subdir:
          | 'assets/characters'
          | 'assets/scenes'
          | 'assets/clips'
          | 'assets/audio'
          | 'assets/thumbnails';
        targetName?: string;
      },
    ) => {
      if (
        isVectorImagePath(params.sourcePath) &&
        (params.subdir === 'assets/scenes' ||
          params.subdir === 'assets/characters' ||
          params.subdir === 'assets/thumbnails')
      ) {
        const projectDir = await projectStore.getProjectDir(params.projectId);
        const targetDir = path.join(projectDir, params.subdir);
        const ext = path.extname(params.sourcePath);
        const baseName = path
          .basename(params.targetName || params.sourcePath, ext)
          .replace(/[<>:"/\\|?*]/g, '_');
        const destPath = path.join(targetDir, `${baseName}_${Date.now()}.png`);
        const vectorDir = path.join(projectDir, 'assets/vectors');
        const svgDestPath = path.join(vectorDir, `${baseName}_${Date.now()}.svg`);
        const vectorSvgPath = await convertVectorToSvg(params.sourcePath, svgDestPath).catch(
          () => null,
        );
        let pngFilePath = '';
        let pngErr: unknown = null;
        try {
          await convertVectorToPng(params.sourcePath, destPath);
          pngFilePath = destPath;
        } catch (err) {
          pngErr = err;
        }
        if (!pngFilePath && !vectorSvgPath) {
          throw pngErr instanceof Error
            ? pngErr
            : new Error('벡터 파일을 변환할 수 없습니다.');
        }
        return {
          filePath: pngFilePath,
          vectorSvgPath: vectorSvgPath ?? undefined,
          durationSec: 5,
          hasAudio: false,
        };
      }

      const destPath = await projectStore.importFileToProject(
        params.projectId,
        params.sourcePath,
        params.subdir,
        params.targetName,
      );
      let durationSec = 5;
      let hasAudio = false;
      if (params.subdir === 'assets/clips' || params.subdir === 'assets/audio') {
        try {
          const settings = await settingsStore.getPublicSettings();
          const info = await probeMedia(destPath, settings.customFfmpegPath);
          if (info.durationSec > 0) durationSec = info.durationSec;
          hasAudio = info.hasAudio;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // If ffprobe ran and explicitly flagged invalid/corrupted media, remove the broken copy and inform user
          if (
            params.subdir === 'assets/clips' &&
            !/ffprobe를 찾을 수 없습니다/.test(msg) &&
            /Invalid data|moov atom not found|EBML header parsing failed|End of file/i.test(msg)
          ) {
            await fsp.unlink(destPath).catch(() => {});
            throw new Error(
              '손상되었거나 미완성된 동영상 파일입니다(moov atom 없음 등). 정상 재생되는 영상 파일을 가져와주세요.',
            );
          }
          // keep fallback if ffprobe is unavailable
        }
      }
      return { filePath: destPath, durationSec, hasAudio };
    },
  );

  ipcMain.handle('project:saveDataUrlAsset', (_e, params) =>
    projectStore.saveDataUrlAsset(params.projectId, params.subdir, params.filename, params.dataUrl),
  );

  ipcMain.handle('project:saveTextAsset', (_e, params) =>
    projectStore.saveTextAsset(params.projectId, params.subdir, params.filename, params.content),
  );

  ipcMain.handle('project:readTextFile', async (_e, filePath: string) => {
    return fsp.readFile(filePath, 'utf-8');
  });

  ipcMain.handle(
    'project:saveDataUrlToDirectory',
    async (_e, params: { directory: string; filename: string; dataUrl: string }) => {
      const targetDir = (params.directory || '').trim();
      if (!targetDir) {
        throw new Error('저장할 폴더 경로가 비어 있습니다.');
      }
      const safeName = path.basename(params.filename || `thumbnail_${Date.now()}.jpg`).replace(
        /[<>:"/\\|?*]/g,
        '_',
      );
      await fsp.mkdir(targetDir, { recursive: true });
      const destPath = path.join(targetDir, safeName);
      const base64 = params.dataUrl.includes(',') ? params.dataUrl.split(',')[1] : params.dataUrl;
      await fsp.writeFile(destPath, Buffer.from(base64, 'base64'));
      return destPath;
    },
  );

  ipcMain.handle('project:readImageDataUrl', async (_e, filePath: string) => {
    const buf = await fsp.readFile(filePath);
    const mime = getMimeType(filePath);
    return `data:${mime};base64,${buf.toString('base64')}`;
  });

  // Gemini AI
  ipcMain.handle('gemini:generatePlan', async (_e, params: PlanGenerationInput) => {
    const apiKey = await settingsStore.getGeminiApiKey();
    const settings = await settingsStore.getPublicSettings();
    return generateContentPlan(apiKey, settings.planningModel, {
      ...params,
      videoProvider: params.videoProvider ?? settings.videoProvider,
    });
  });

  ipcMain.handle('planner:translatePrompt', async (_e, params: PromptTranslationInput) => {
    const apiKey = await settingsStore.getGeminiApiKey();
    return translatePromptToEnglish(apiKey, params);
  });

  ipcMain.handle(
    'gemini:generateTts',
    async (
      _e,
      params: {
        projectId: string;
        text: string;
        voice?: string;
        style?: string;
        filename?: string;
      },
    ) => {
      const apiKey = await settingsStore.getGeminiApiKey();
      const settings = await settingsStore.getPublicSettings();
      const outPath = await projectStore.getAssetPath(
        params.projectId,
        'assets/audio',
        params.filename || `tts_${uuidv4()}.wav`,
      );
      await generateTtsAudio(apiKey, settings.ttsModel, {
        text: params.text,
        voice: params.voice || settings.ttsVoice,
        style: params.style,
        outputPath: outPath,
      });
      let durationSec = 3;
      try {
        const info = await probeMedia(outPath, settings.customFfmpegPath);
        if (info.durationSec > 0) durationSec = info.durationSec;
      } catch {
        // fallback
      }
      return { audioPath: outPath, durationSec };
    },
  );

  ipcMain.handle(
    'gemini:previewTtsVoice',
    async (
      _e,
      params: {
        voice: string;
        ttsModel?: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
        apiKeyOverride?: string;
      },
    ): Promise<{ audioPath: string }> => {
      const settings = await settingsStore.getPublicSettings();
      const model = params.ttsModel || settings.ttsModel;
      const voice = (params.voice || settings.ttsVoice || 'Kore').trim();
      const safeModel = model.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeVoice = voice.replace(/[^a-zA-Z0-9_-]/g, '_');
      const cacheDir = path.join(app.getPath('userData'), 'tts-voice-previews');
      const outPath = path.join(cacheDir, `${safeModel}_${safeVoice}.wav`);

      try {
        const st = await fsp.stat(outPath);
        if (st.size > 44) {
          return { audioPath: outPath };
        }
      } catch {
        // not cached yet
      }

      const apiKey = params.apiKeyOverride?.trim() || (await settingsStore.getGeminiApiKey());
      if (!apiKey) {
        throw new Error('TTS 음성 미리듣기를 사용하려면 Gemini API 키를 먼저 입력해주세요.');
      }

      await generateTtsAudio(apiKey, model, {
        text: '안녕하세요, 이야기샘 스튜디오 기본 음성 미리듣기입니다.',
        voice,
        outputPath: outPath,
      });
      return { audioPath: outPath };
    },
  );

  ipcMain.handle(
    'sa3:install',
    async (_e, params?: { variant?: Sa3ModelVariant }) => {
      if (activeSa3InstallPromise) {
        return activeSa3InstallPromise;
      }
      const settings = await settingsStore.getPublicSettings();
      const variant = params?.variant ?? settings.sa3Model ?? 'small-music';
      const controller = new AbortController();
      activeSa3InstallAbort = controller;
      const promise = installSa3RuntimeAndModel({
        managedRootDir: getManagedSa3RootDir(),
        variant,
        customSa3Path: settings.customSa3Path,
        signal: controller.signal,
        onProgress: (ev) => emitToRenderer('sa3:installProgress', ev),
      }).finally(() => {
        if (activeSa3InstallAbort === controller) {
          activeSa3InstallAbort = null;
        }
        if (activeSa3InstallPromise === promise) {
          activeSa3InstallPromise = null;
        }
      });
      activeSa3InstallPromise = promise;
      return promise;
    },
  );

  ipcMain.handle('sa3:cancelInstall', () => {
    activeSa3InstallAbort?.abort();
  });

  const startWhisperInstall = async (customWhisperPath?: string): Promise<{ binPath: string; modelPath: string }> => {
    if (activeWhisperInstallPromise) {
      return activeWhisperInstallPromise;
    }
    const controller = new AbortController();
    activeWhisperInstallAbort = controller;
    const promise = installWhisperLocally({
      managedRootDir: getManagedWhisperRootDir(),
      customWhisperPath,
      signal: controller.signal,
      onProgress: (ev) => emitToRenderer('whisper:installProgress', ev),
    })
      .catch((err) => {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof Error && (err.name === 'AbortError' || err.message.includes('취소')));
        const msg = err instanceof Error ? err.message : String(err);
        emitToRenderer('whisper:installProgress', {
          phase: isAbort ? 'cancelled' : 'failed',
          percent: 0,
          message: isAbort ? 'Whisper 설치가 취소되었습니다.' : `Whisper 자동 설치 실패: ${msg}`,
        });
        throw err;
      })
      .finally(() => {
        if (activeWhisperInstallAbort === controller) {
          activeWhisperInstallAbort = null;
        }
        if (activeWhisperInstallPromise === promise) {
          activeWhisperInstallPromise = null;
        }
      });
    activeWhisperInstallPromise = promise;
    return promise;
  };

  const ensureWhisperInstalled = async (customWhisperPath?: string): Promise<void> => {
    const managedRoot = getManagedWhisperRootDir();
    const binDir = path.join(managedRoot, 'bin');
    const [binPath, modelPath] = await Promise.all([
      resolveWhisperCliPath(customWhisperPath, binDir),
      Promise.resolve(resolveWhisperModelPath(managedRoot)),
    ]);
    if (binPath && modelPath) {
      return;
    }
    await startWhisperInstall(customWhisperPath);
  };

  ipcMain.handle('whisper:install', async () => {
    const settings = await settingsStore.getPublicSettings();
    return startWhisperInstall(settings.customWhisperPath);
  });

  ipcMain.handle('whisper:cancelInstall', () => {
    activeWhisperInstallAbort?.abort();
  });

  ipcMain.handle('museCli:install', async () => {
    if (activeMuseCliInstallPromise) {
      return activeMuseCliInstallPromise;
    }
    const settings = await settingsStore.getPublicSettings();
    const controller = new AbortController();
    activeMuseCliInstallAbort = controller;
    const promise = installMuseCli({
      customPath: settings.customMuseCliPath,
      signal: controller.signal,
      onProgress: (ev) => emitToRenderer('museCli:installProgress', ev),
    }).finally(() => {
      if (activeMuseCliInstallAbort === controller) {
        activeMuseCliInstallAbort = null;
      }
      if (activeMuseCliInstallPromise === promise) {
        activeMuseCliInstallPromise = null;
      }
    });
    activeMuseCliInstallPromise = promise;
    return promise;
  });

  ipcMain.handle('museCli:cancelInstall', () => {
    activeMuseCliInstallAbort?.abort();
  });

  ipcMain.handle('ffmpeg:install', async () => {
    if (activeFfmpegInstallPromise) {
      return activeFfmpegInstallPromise;
    }
    const settings = await settingsStore.getPublicSettings();
    const controller = new AbortController();
    activeFfmpegInstallAbort = controller;
    const promise = installFfmpegBinaries({
      managedBinDir: getManagedFfmpegBinDir(),
      customFfmpegPath: settings.customFfmpegPath,
      signal: controller.signal,
      onProgress: (ev) => emitToRenderer('ffmpeg:installProgress', ev),
    }).finally(() => {
      if (activeFfmpegInstallAbort === controller) {
        activeFfmpegInstallAbort = null;
      }
      if (activeFfmpegInstallPromise === promise) {
        activeFfmpegInstallPromise = null;
      }
    });
    activeFfmpegInstallPromise = promise;
    return promise;
  });

  ipcMain.handle('ffmpeg:cancelInstall', () => {
    activeFfmpegInstallAbort?.abort();
  });

  ipcMain.handle('system:uninstallAllManagedTools', async () => {
    activeFfmpegInstallAbort?.abort();
    activeWhisperInstallAbort?.abort();
    activeMuseCliInstallAbort?.abort();
    activeSa3InstallAbort?.abort();

    const removed: string[] = [];
    const managedTargets: Array<{ label: string; dir: string }> = [
      { label: 'FFmpeg', dir: path.join(getManagedToolsRootDir(), 'ffmpeg') },
      { label: 'Whisper', dir: getManagedWhisperRootDir() },
      { label: 'SA3', dir: getManagedSa3RootDir() },
    ];

    for (const target of managedTargets) {
      if (fs.existsSync(target.dir)) {
        try {
          await fsp.rm(target.dir, { recursive: true, force: true });
          removed.push(target.label);
        } catch (err) {
          console.warn(`Failed to remove ${target.label}:`, err);
        }
      }
    }

    const removedMuse = await uninstallMuseCli().catch(() => false);
    if (removedMuse) {
      removed.push('Muse CLI');
    }

    const message =
      removed.length > 0
        ? `추가 설치 항목(${removed.join(', ')})을 모두 제거했습니다.`
        : '앱에서 설치된 추가 구성요소가 없거나 이미 제거된 상태입니다.';

    return { ok: true, removed, message };
  });

  ipcMain.handle(
    'system:changeManagedToolsRootDir',
    async (
      _e,
      params: { targetDir: string; mode: ManagedToolsMigrationMode },
    ) => {
      if (
        activeFfmpegInstallPromise ||
        activeWhisperInstallPromise ||
        activeSa3InstallPromise
      ) {
        return {
          ok: false,
          changed: false,
          mode: params.mode,
          moved: [],
          removed: [],
          managedToolsRootDir: getManagedToolsRootDir(),
          message: '도구 또는 모델 설치가 진행 중입니다. 완료되거나 취소된 후 경로를 변경해주세요.',
        };
      }

      const oldRootDir = getManagedToolsRootDir();
      const result = await migrateManagedToolsRootDir({
        oldRootDir,
        newRootDir: params.targetDir,
        mode: params.mode,
      });

      if (result.ok && result.changed) {
        await settingsStore.updateSettings({
          managedToolsRootDir: result.managedToolsRootDir,
        });
        syncManagedToolsRootDir(result.managedToolsRootDir);
      }

      return result;
    },
  );

  ipcMain.handle(
    'bgm:generate',
    async (
      _e,
      params: {
        projectId: string;
        provider: BgmProvider;
        prompt: string;
        durationSec: number;
        sa3Model?: Sa3ModelVariant;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      const sa3Model =
        params.provider === 'sa3-local' ? (params.sa3Model ?? settings.sa3Model ?? 'small-music') : undefined;
      const isSfx = sa3Model === 'small-sfx';
      const minDur = isSfx ? 1 : 5;
      const clampedDur = Math.max(
        minDur,
        Math.min(300, Math.round(params.durationSec || (isSfx ? 3 : 30))),
      );
      const ext = params.provider === 'sa3-local' ? 'wav' : 'mp3';
      const prefix =
        params.provider === 'sa3-local' ? (isSfx ? 'sfx_sa3' : 'bgm_sa3') : 'bgm_lyria';
      const outPath = await projectStore.getAssetPath(
        params.projectId,
        'assets/audio',
        `${prefix}_${Date.now()}.${ext}`,
      );

      if (params.provider === 'sa3-local') {
        const model = sa3Model ?? 'small-music';
        const managedRoot = getManagedSa3RootDir();
        const managedBinDir = path.join(managedRoot, 'bin');
        const managedModelsDir = path.join(managedRoot, 'models');
        const binReady = await resolveSa3CliPath(settings.customSa3Path, managedBinDir);
        const modelReady = await isSa3ModelInstalled(managedModelsDir, model);
        if (!binReady || !modelReady) {
          if (activeSa3InstallAbort) {
            activeSa3InstallAbort.abort();
          }
          const controller = new AbortController();
          activeSa3InstallAbort = controller;
          try {
            await installSa3RuntimeAndModel({
              managedRootDir: managedRoot,
              variant: model,
              customSa3Path: settings.customSa3Path,
              signal: controller.signal,
              onProgress: (ev) => emitToRenderer('sa3:installProgress', ev),
            });
          } finally {
            if (activeSa3InstallAbort === controller) {
              activeSa3InstallAbort = null;
            }
          }
        }
        await generateBgmWithSa3({
          customSa3Path: settings.customSa3Path,
          managedRootDir: managedRoot,
          model,
          durationSec: clampedDur,
          prompt: params.prompt,
          outputPath: outPath,
        });
      } else {
        const apiKey = await settingsStore.getGeminiApiKey();
        await generateBgmWithLyria(apiKey, {
          prompt: params.prompt,
          durationSec: clampedDur,
          outputPath: outPath,
        });
      }

      let durationSec = clampedDur;
      try {
        const info = await probeMedia(outPath, settings.customFfmpegPath);
        if (info.durationSec > 0) durationSec = info.durationSec;
      } catch {
        // fallback to requested duration
      }
      return { audioPath: outPath, durationSec };
    },
  );

  ipcMain.handle(
    'stt:generate',
    async (
      _e,
      params: { project: ProjectData; source: 'clips' | 'tts' },
    ): Promise<SttGenerateResult> => {
      const settings = await settingsStore.getPublicSettings();
      const cacheProbePath = await projectStore.getAssetPath(
        params.project.id,
        'cache',
        `stt_${params.source}_${Date.now()}.wav`,
      );
      const cacheDir = path.dirname(cacheProbePath);
      const chunks = await extractAudioClipsForStt(
        params.project,
        params.source,
        cacheDir,
        settings.customFfmpegPath,
      );

      if (chunks.length === 0) {
        return {
          words: [],
          segments: [],
          providerUsed: settings.sttProvider,
          fallbackFromGemini: false,
        };
      }

      let useWhisper = settings.sttProvider === 'whisper-local';
      let fellBackToWhisper = false;
      const sttLanguage = params.project.plan?.narrationLanguage || 'ko';
      const apiKey = useWhisper ? '' : await settingsStore.getGeminiApiKey();

      if (useWhisper) {
        await ensureWhisperInstalled(settings.customWhisperPath);
      }

      const allWords: SubtitleWord[] = [];
      const allSegments: SubtitleSegment[] = [];

      try {
        for (const chunk of chunks) {
          const runWhisperForChunk = () =>
            transcribeWithWhisperLocal({
              customWhisperPath: settings.customWhisperPath,
              managedRootDir: getManagedWhisperRootDir(),
              audioWavPath: chunk.wavPath,
              format: params.project.format,
              presetId: params.project.timeline.defaultSubtitlePreset,
              clipDurationSec: chunk.durationSec,
              remapToSpeechEnvelope: false,
              language: sttLanguage,
            });

          let res: { words: SubtitleWord[]; segments: SubtitleSegment[] };
          if (useWhisper) {
            res = await runWhisperForChunk();
          } else {
            try {
              res = await transcribeAudioWithGemini(
                apiKey,
                chunk.wavPath,
                params.project.format,
                params.project.timeline.defaultSubtitlePreset,
                chunk.durationSec,
                { remapToSpeechEnvelope: chunk.remapToSpeechEnvelope },
              );
            } catch (err) {
              if (!isGeminiQuotaOrCreditError(err)) {
                throw err;
              }
              useWhisper = true;
              fellBackToWhisper = true;

              const managedRoot = getManagedWhisperRootDir();
              const binDir = path.join(managedRoot, 'bin');
              const [hasBin, hasModel] = await Promise.all([
                resolveWhisperCliPath(settings.customWhisperPath, binDir),
                Promise.resolve(resolveWhisperModelPath(managedRoot)),
              ]);
              const ready = Boolean(hasBin && hasModel);
              emitToRenderer('stt:fallbackNotice', {
                from: 'gemini',
                to: 'whisper-local',
                reason: 'credit_or_quota',
                message: ready
                  ? 'Google 계정 크레딧(할당량)이 부족하여 로컬 Whisper로 자동 전환해 STT를 진행합니다.'
                  : 'Google 계정 크레딧(할당량)이 부족하여 로컬 Whisper를 자동 설치한 뒤 STT를 이어서 진행합니다.',
              });

              if (!ready) {
                try {
                  await ensureWhisperInstalled(settings.customWhisperPath);
                } catch (installErr) {
                  const msg =
                    installErr instanceof Error ? installErr.message : String(installErr);
                  throw new Error(
                    `Google 계정 크레딧(할당량)이 부족하여 Whisper로 자동 전환하려 했으나 설치에 실패했습니다: ${msg}`,
                  );
                }
              }

              res = await runWhisperForChunk();
            }
          }

          const finalized = finalizeClipSubtitles(res.segments, {
            timelineStartSec: chunk.timelineStartSec,
            clipDurationSec: chunk.durationSec,
            bridgeInternalGaps: chunk.bridgeInternalGaps,
          }).map((seg) =>
            chunk.sourceClipId
              ? {
                  ...seg,
                  sourceClipId: chunk.sourceClipId,
                  sourceClipKind: chunk.sourceClipKind,
                }
              : seg,
          );
          allSegments.push(...finalized);

          for (const w of res.words) {
            const ws = Number((chunk.timelineStartSec + w.startSec).toFixed(3));
            const we = Number(Math.max(ws + 0.04, chunk.timelineStartSec + w.endSec).toFixed(3));
            allWords.push({ ...w, startSec: ws, endSec: we });
          }
        }
      } finally {
        await Promise.all(chunks.map((c) => fsp.unlink(c.wavPath).catch(() => undefined)));
      }

      allSegments.sort((a, b) => a.startSec - b.startSec);
      for (let i = 0; i < allSegments.length - 1; i++) {
        if (allSegments[i].endSec > allSegments[i + 1].startSec) {
          allSegments[i].endSec = Number(
            Math.max(allSegments[i].startSec + 0.05, allSegments[i + 1].startSec).toFixed(3),
          );
        }
      }
      allWords.sort((a, b) => a.startSec - b.startSec);

      return {
        words: allWords,
        segments: allSegments,
        providerUsed: useWhisper ? 'whisper-local' : 'gemini',
        fallbackFromGemini: fellBackToWhisper,
      };
    },
  );

  ipcMain.handle(
    'gemini:generateThumbnailImage',
    async (_e, params: { projectId: string; prompt: string; format: VideoFormat }) => {
      const apiKey = await settingsStore.getGeminiApiKey();
      const outPath = await projectStore.getAssetPath(
        params.projectId,
        'assets/thumbnails',
        `thumb_bg_${Date.now()}.png`,
      );
      return generateThumbnailBaseImage(apiKey, params.prompt, params.format, outPath);
    },
  );

  const getArtStylePreviewsDir = () =>
    path.join(app.getPath('userData'), 'art-style-previews');

  const getBundledArtStylePreviewsDir = () => {
    const candidates = [
      path.join(app.getAppPath(), 'dist/renderer/art-style-previews'),
      path.join(app.getAppPath(), 'public/art-style-previews'),
    ];
    return candidates.find((p) => fs.existsSync(p));
  };

  ipcMain.handle('gemini:listArtStylePreviews', async (): Promise<Record<string, string>> => {
    const result: Record<string, string> = {};

    const bundledDir = getBundledArtStylePreviewsDir();
    if (bundledDir) {
      try {
        const bundledFiles = await fsp.readdir(bundledDir);
        for (const file of bundledFiles) {
          const match = /^(.+)\.(webp|png|jpe?g)$/i.exec(file);
          if (!match) continue;
          result[match[1]] = `./art-style-previews/${file}`;
        }
      } catch {
        // ignore bundled read error
      }
    }

    const dir = getArtStylePreviewsDir();
    try {
      const files = await fsp.readdir(dir);
      const bestByStyle: Record<string, { ts: number; filePath: string }> = {};
      for (const file of files) {
        const match = /^(.+)_(\d+)\.(png|webp|jpe?g)$/i.exec(file);
        if (!match) continue;
        const styleId = match[1];
        const ts = Number(match[2]);
        const fullPath = path.join(dir, file);
        if (!bestByStyle[styleId] || ts > bestByStyle[styleId].ts) {
          bestByStyle[styleId] = { ts, filePath: fullPath };
        }
      }
      for (const [styleId, entry] of Object.entries(bestByStyle)) {
        result[styleId] = entry.filePath;
      }
    } catch {
      // ignore missing userData previews directory
    }

    return result;
  });

  ipcMain.handle(
    'gemini:generateArtStylePreview',
    async (
      _e,
      params: { styleId: string; stylePrompt: string; previewScenePrompt: string },
    ) => {
      const apiKey = await settingsStore.getGeminiApiKey();
      const safeId = params.styleId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getArtStylePreviewsDir();
      const ts = Date.now();
      const filename = `${safeId}_${ts}.png`;
      const outPath = path.join(dir, filename);
      const savedPath = await generateArtStylePreviewImage(
        apiKey,
        params.stylePrompt,
        params.previewScenePrompt,
        outPath,
      );
      try {
        const existing = await fsp.readdir(dir);
        for (const file of existing) {
          if (file !== filename && file.startsWith(`${safeId}_`) && file.endsWith('.png')) {
            await fsp.unlink(path.join(dir, file));
          }
        }
      } catch {
        // ignore cleanup error
      }
      return savedPath;
    },
  );

  ipcMain.handle(
    'ffmpeg:captureFrame',
    async (_e, params: { projectId: string; videoPath: string; timeSec: number }) => {
      const settings = await settingsStore.getPublicSettings();
      const outPath = await projectStore.getAssetPath(
        params.projectId,
        'assets/thumbnails',
        `frame_${Date.now()}.png`,
      );
      return captureVideoFrame(
        params.videoPath,
        params.timeSec,
        outPath,
        settings.customFfmpegPath,
      );
    },
  );

  ipcMain.handle('ffmpeg:detectStillSegments', async (_e, params: { videoPath: string }) => {
    const settings = await settingsStore.getPublicSettings();
    return detectStillSegments(params.videoPath, settings.customFfmpegPath);
  });

  ipcMain.handle(
    'ffmpeg:getAudioWaveform',
    async (_e, params: { filePath: string; buckets?: number }) => {
      const settings = await settingsStore.getPublicSettings();
      return extractAudioWaveformPeaks(
        params.filePath,
        params.buckets ?? 320,
        settings.customFfmpegPath,
      );
    },
  );

  // Ego Browser profiles
  ipcMain.handle('ego:listProfiles', async () => {
    const settings = await settingsStore.getPublicSettings();
    return listEgoBrowserProfiles(settings.customEgoBrowserPath);
  });

  // Ego-browser + Google Flow
  ipcMain.handle('flow:openWorkspace', async (_e, project: ProjectData) => {
    const settings = await settingsStore.getPublicSettings();
    flowAdapter.setEgoProfileId(settings.egoBrowserProfileId);
    return flowAdapter.openFlowWorkspace(
      project,
      settings.flowSelectors,
      settings.customEgoBrowserPath,
      (ev) => emitToRenderer('flow:event', ev),
    );
  });

  ipcMain.handle(
    'flow:runStage',
    async (
      _e,
      params: {
        project: ProjectData;
        stage: 'characters' | 'scenes' | 'videos';
        targetIds?: string[];
        resumeFromUser?: boolean;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      flowAdapter.setEgoProfileId(settings.egoBrowserProfileId);
      return flowAdapter.runPipeline({
        project: params.project,
        stage: params.stage,
        targetIds: params.targetIds,
        selectors: settings.flowSelectors,
        customEgoPath: settings.customEgoBrowserPath,
        customFfmpegPath: settings.customFfmpegPath,
        resumeFromUser: params.resumeFromUser,
        onResolveAssetPath: (subdir, filename) =>
          projectStore.getAssetPath(params.project.id, subdir, filename),
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
    },
  );

  ipcMain.handle('flow:resumeAfterUser', async (_e, project: ProjectData) => {
    const settings = await settingsStore.getPublicSettings();
    flowAdapter.setEgoProfileId(settings.egoBrowserProfileId);
    return flowAdapter.resumeAfterUserAction(
      project,
      settings.customEgoBrowserPath,
      (ev) => emitToRenderer('flow:event', ev),
    );
  });

  ipcMain.handle('flow:cancel', () => {
    flowAdapter.cancel();
    webAiService.cancel();
  });

  // Multi-Provider Free Web AI (ego-browser: ChatGPT / Gemini Web / Google Flow) + Local FFmpeg Motion
  ipcMain.handle(
    'webai:openWorkspace',
    async (
      _e,
      params: {
        project: ProjectData;
        provider: WebAiProvider;
        switchAccount?: boolean;
        egoProfileId?: string;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      webAiService.setEgoProfileId(params.egoProfileId ?? settings.egoBrowserProfileId);
      const spaceId = resolveProviderTaskSpaceId(params.project, params.provider);
      return webAiService.openWorkspace({
        projectId: params.project.id,
        provider: params.provider,
        spaceId,
        flowUrl: settings.flowSelectors.url,
        switchAccount: params.switchAccount,
        customEgoPath: settings.customEgoBrowserPath,
        onConfirmForceRestart: async () => {
          const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
          const opts: Electron.MessageBoxOptions = {
            type: 'info',
            title: 'Ego 브라우저 종료 안내',
            message: '실행 중인 Ego 브라우저를 완전히 종료한 뒤 다시 실행합니다.',
            detail:
              'Google 계정 선택 화면을 바로 열기 위해 현재 실행 중인 Ego 브라우저(백그라운드 포함)를 완전히 종료하고 다시 엽니다.\n열려 있는 페이지가 있다면 저장 후 [확인]을 눌러주세요.',
            buttons: ['확인 (종료 후 다시 열기)', '취소'],
            defaultId: 0,
            cancelId: 1,
          };
          const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
          return res.response === 0;
        },
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
    },
  );

  ipcMain.handle(
    'webai:generatePlan',
    async (
      _e,
      params: {
        project: ProjectData;
        provider?: PlanProvider;
        input: PlanGenerationInput;
        resumeFromUser?: boolean;
      },
    ): Promise<{
      status: 'ok' | 'needs_user_action' | 'failed';
      plan?: ContentPlan;
      taskSpaceId?: number | null;
      provider?: WebAiProvider;
      message: string;
    }> => {
      const settings = await settingsStore.getPublicSettings();
      const provider = params.provider ?? settings.planProvider;
      const enrichedInput: PlanGenerationInput = {
        ...params.input,
        videoProvider: params.input.videoProvider ?? settings.videoProvider,
      };
      if (provider === 'gemini-api') {
        const apiKey = await settingsStore.getGeminiApiKey();
        const plan = await generateContentPlan(apiKey, settings.planningModel, enrichedInput);
        return { status: 'ok', plan, message: 'Gemini API 기획안 생성 완료!' };
      }

      const webProvider: 'chatgpt' | 'gemini-web' =
        provider === 'browser-chatgpt' ? 'chatgpt' : 'gemini-web';
      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const spaceId = resolveProviderTaskSpaceId(params.project, webProvider);
      const res = await webAiService.generatePlanViaBrowser({
        projectId: params.project.id,
        provider: webProvider,
        input: enrichedInput,
        spaceId,
        customEgoPath: settings.customEgoBrowserPath,
        resumeFromUser: params.resumeFromUser,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }
      return { ...res, provider: webProvider };
    },
  );

  ipcMain.handle(
    'webai:grabLatestPlan',
    async (
      _e,
      params: {
        project: ProjectData;
        provider?: PlanProvider;
        input: PlanGenerationInput;
      },
    ): Promise<{
      status: 'ok' | 'needs_user_action' | 'failed';
      plan?: ContentPlan;
      taskSpaceId?: number | null;
      provider?: WebAiProvider;
      message: string;
    }> => {
      const settings = await settingsStore.getPublicSettings();
      const provider = params.provider ?? settings.planProvider;
      const webProvider: 'chatgpt' | 'gemini-web' =
        provider === 'browser-chatgpt' ? 'chatgpt' : 'gemini-web';
      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const spaceId = resolveProviderTaskSpaceId(params.project, webProvider);
      const res = await webAiService.grabLatestPlanFromBrowser({
        projectId: params.project.id,
        provider: webProvider,
        input: params.input,
        spaceId,
        customEgoPath: settings.customEgoBrowserPath,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }
      return { ...res, provider: webProvider };
    },
  );

  ipcMain.handle(
    'webai:runStage',
    async (
      _e,
      params: {
        project: ProjectData;
        stage: 'characters' | 'scenes' | 'videos';
        targetIds?: string[];
        imageProvider?: ImageGenerationProvider;
        videoProvider?: VideoGenerationProvider;
        resumeFromUser?: boolean;
        revisionPrompt?: string;
        useCurrentImageAsRef?: boolean;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      const apiKey = await settingsStore.getGeminiApiKey();
      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const res = await webAiService.runPipeline({
        project: params.project,
        stage: params.stage,
        targetIds: params.targetIds,
        imageProvider: params.imageProvider ?? settings.imageProvider,
        videoProvider: params.videoProvider ?? settings.videoProvider,
        geminiApiKey: apiKey,
        flowSelectors: settings.flowSelectors,
        flowGenConfig: {
          imageModel: settings.flowImageModel,
          videoModel: settings.flowVideoModel,
          videoResolution: settings.flowVideoResolution,
          videoDurationSec: settings.flowVideoDurationSec,
          outputCount: settings.flowOutputCount,
          promptSafetySanitize: settings.flowPromptSafetySanitize,
        },
        customEgoPath: settings.customEgoBrowserPath,
        customFfmpegPath: settings.customFfmpegPath,
        customMuseCliPath: settings.customMuseCliPath,
        museCliTempDir: settings.museCliTempDir,
        resumeFromUser: params.resumeFromUser,
        revisionPrompt: params.revisionPrompt,
        useCurrentImageAsRef: params.useCurrentImageAsRef,
        onResolveAssetPath: (subdir, filename) =>
          projectStore.getAssetPath(params.project.id, subdir, filename),
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
      if (!res.pausedForUser) {
        focusMainWindow();
      }
      return res;
    },
  );

  ipcMain.handle(
    'webai:grabLatestMedia',
    async (
      _e,
      params: {
        project: ProjectData;
        provider: WebAiProvider;
        mode: 'image' | 'video';
        subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips' | 'assets/thumbnails';
        targetName: string;
        flowPickStep?: 'open' | 'confirm';
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      const outPath = await projectStore.getAssetPath(
        params.project.id,
        params.subdir,
        params.targetName,
      );
      const spaceId = resolveProviderTaskSpaceId(params.project, params.provider);
      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const res = await webAiService.grabLatestMediaFromBrowser({
        projectId: params.project.id,
        provider: params.provider,
        mode: params.mode,
        outputPath: outPath,
        spaceId,
        flowProjectUrl: params.project.flowProjectUrl,
        museChatUrl: params.project.museChatUrl,
        flowPickStep: params.flowPickStep,
        flowSelectors: settings.flowSelectors,
        customEgoPath: settings.customEgoBrowserPath,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });
      let durationSec: number | undefined;
      if (res.status === 'ok' && params.mode === 'video' && res.savedPath) {
        try {
          const info = await probeMedia(res.savedPath, settings.customFfmpegPath);
          if (info.durationSec > 0) durationSec = info.durationSec;
        } catch {
          // ignore
        }
      }
      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }
      return {
        status: res.status,
        message: res.message,
        filePath: res.savedPath,
        durationSec,
        taskSpaceId: res.taskSpaceId,
        flowProjectUrl: res.flowProjectUrl,
        museChatUrl: res.museChatUrl,
      };
    },
  );

  ipcMain.handle(
    'webai:extractBridgeFrames',
    async (
      _e,
      params: {
        projectId: string;
        leftClipPath: string;
        leftTimeSec: number;
        rightClipPath: string;
        rightTimeSec: number;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      const ts = Date.now();
      const [startOut, endOut] = await Promise.all([
        projectStore.getAssetPath(params.projectId, 'cache', `bridge_start_${ts}.png`),
        projectStore.getAssetPath(params.projectId, 'cache', `bridge_end_${ts}.png`),
      ]);
      const [startFramePath, endFramePath] = await Promise.all([
        captureVideoFrame(
          params.leftClipPath,
          params.leftTimeSec,
          startOut,
          settings.customFfmpegPath,
        ),
        captureVideoFrame(
          params.rightClipPath,
          params.rightTimeSec,
          endOut,
          settings.customFfmpegPath,
        ),
      ]);
      return { startFramePath, endFramePath };
    },
  );

  ipcMain.handle(
    'webai:generateBridgeClip',
    async (
      _e,
      params: {
        project: ProjectData;
        leftClipId: string;
        rightClipId: string;
        startFramePath: string;
        endFramePath: string;
        prompt: string;
        resumeFromUser?: boolean;
      },
    ): Promise<{
      status: 'ok' | 'needs_user_action' | 'failed';
      message: string;
      filePath?: string;
      durationSec?: number;
      hasAudio?: boolean;
      taskSpaceId?: number;
    }> => {
      const settings = await settingsStore.getPublicSettings();
      const spaceId = resolveProviderTaskSpaceId(params.project, 'google-flow');
      const outPath = await projectStore.getAssetPath(
        params.project.id,
        'assets/clips',
        `bridge_${Date.now()}.mp4`,
      );
      const itemId = `${params.leftClipId}__${params.rightClipId}`;
      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const res = await webAiService.generateMediaViaBrowser({
        projectId: params.project.id,
        provider: 'google-flow',
        stage: 'bridge',
        itemId,
        mode: 'video',
        prompt: params.prompt,
        aspectRatio: params.project.format === 'shorts' ? '9:16' : '16:9',
        referenceFiles: [params.startFramePath],
        endFrameFile: params.endFramePath,
        outputPath: outPath,
        spaceId,
        flowProjectUrl: params.project.flowProjectUrl,
        museChatUrl: params.project.museChatUrl,
        flowSelectors: settings.flowSelectors,
        flowGenConfig: {
          imageModel: settings.flowImageModel,
          videoModel: settings.flowVideoModel,
          videoResolution: settings.flowVideoResolution,
          videoDurationSec: settings.flowVideoDurationSec,
          outputCount: settings.flowOutputCount,
          promptSafetySanitize: settings.flowPromptSafetySanitize,
        },
        customEgoPath: settings.customEgoBrowserPath,
        resumeFromUser: params.resumeFromUser,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });

      let durationSec = 5;
      let hasAudio = true;
      if (res.status === 'ok' && res.savedPath) {
        try {
          const info = await probeMedia(res.savedPath, settings.customFfmpegPath);
          if (info.durationSec > 0) durationSec = info.durationSec;
          hasAudio = info.hasAudio;
        } catch {
          // keep default durationSec & hasAudio
        }
      }

      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }

      return {
        status: res.status,
        message: res.message,
        filePath: res.savedPath,
        durationSec,
        hasAudio,
        taskSpaceId: res.taskSpaceId,
      };
    },
  );

  ipcMain.handle(
    'webai:convertImageToVideo',
    async (
      _e,
      params: {
        projectId: string;
        imagePath: string;
        durationSec: number;
        format: VideoFormat;
        motionIndex?: number;
        motion?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
        filename: string;
      },
    ) => {
      const settings = await settingsStore.getPublicSettings();
      const outPath = await projectStore.getAssetPath(
        params.projectId,
        'assets/clips',
        params.filename,
      );
      const savedPath = await convertImageToKenBurnsClip({
        imagePath: params.imagePath,
        outputPath: outPath,
        format: params.format,
        durationSec: params.durationSec,
        motionIndex: params.motionIndex,
        motion: params.motion,
        customFfmpegPath: settings.customFfmpegPath,
      });
      return { filePath: savedPath, durationSec: params.durationSec };
    },
  );

  ipcMain.handle(
    'webai:generateStylePreview',
    async (
      _e,
      params: {
        styleId: string;
        stylePrompt: string;
        previewScenePrompt: string;
        provider?: ImageGenerationProvider;
        spaceId?: number | null;
        resumeFromUser?: boolean;
      },
    ): Promise<{
      status: 'ok' | 'needs_user_action' | 'failed';
      filePath?: string;
      taskSpaceId?: number;
      museChatUrl?: string;
      museCliThreadId?: string;
      message: string;
    }> => {
      const settings = await settingsStore.getPublicSettings();
      const safeId = params.styleId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getArtStylePreviewsDir();
      await fsp.mkdir(dir, { recursive: true });
      const ts = Date.now();
      const filename = `${safeId}_${ts}.png`;
      const outPath = path.join(dir, filename);

      const cleanupOld = async () => {
        try {
          const existing = await fsp.readdir(dir);
          for (const file of existing) {
            if (file !== filename && file.startsWith(`${safeId}_`) && file.endsWith('.png')) {
              await fsp.unlink(path.join(dir, file));
            }
          }
        } catch {
          // ignore cleanup
        }
      };

      const normalizedStylePrompt = params.stylePrompt
        .replace(/\b9\s*:\s*16\b/gi, '16:9')
        .replace(/\b(vertical|portrait)\b/gi, 'horizontal');

      webAiService.setEgoProfileId(settings.egoBrowserProfileId);
      const res = await webAiService.generateMediaViaBrowser({
        projectId: 'style-preview',
        provider: 'google-flow',
        stage: 'style-preview',
        itemId: params.styleId,
        mode: 'image',
        prompt: `${params.previewScenePrompt}. Visual style: ${normalizedStylePrompt}. Showcase signature brushwork, lighting, texture, and color palette clearly. Wide 16:9 horizontal aspect ratio.`,
        aspectRatio: '16:9',
        referenceFiles: [],
        outputPath: outPath,
        spaceId: params.spaceId,
        flowSelectors: settings.flowSelectors,
        flowGenConfig: {
          imageModel: settings.flowImageModel,
          videoModel: settings.flowVideoModel,
          videoResolution: settings.flowVideoResolution,
          videoDurationSec: settings.flowVideoDurationSec,
          outputCount: settings.flowOutputCount,
          promptSafetySanitize: settings.flowPromptSafetySanitize,
        },
        customEgoPath: settings.customEgoBrowserPath,
        resumeFromUser: params.resumeFromUser,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });

      if (res.status === 'ok' && res.savedPath) {
        await cleanupOld();
        focusMainWindow();
        return {
          status: 'ok',
          filePath: res.savedPath,
          taskSpaceId: res.taskSpaceId,
          message: res.message,
        };
      }

      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }
      return {
        status: res.status,
        taskSpaceId: res.taskSpaceId,
        message: res.message,
      };
    },
  );

  ipcMain.handle(
    'webai:importStylePreview',
    async (_e, params: { styleId: string; sourcePath: string }) => {
      const safeId = params.styleId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getArtStylePreviewsDir();
      await fsp.mkdir(dir, { recursive: true });
      const ts = Date.now();
      const filename = `${safeId}_${ts}.png`;
      const outPath = path.join(dir, filename);
      await fsp.copyFile(params.sourcePath, outPath);
      try {
        const existing = await fsp.readdir(dir);
        for (const file of existing) {
          if (file !== filename && file.startsWith(`${safeId}_`) && file.endsWith('.png')) {
            await fsp.unlink(path.join(dir, file));
          }
        }
      } catch {
        // ignore cleanup
      }
      return outPath;
    },
  );

  ipcMain.handle(
    'webai:generateThumbnailBg',
    async (
      _e,
      params: {
        project: ProjectData;
        prompt: string;
        provider?: ThumbnailGenerationProvider;
        aspectRatio?: '9:16' | '16:9';
        referenceImagePath?: string;
        includeText?: boolean;
        egoProfileId?: string;
        resumeFromUser?: boolean;
      },
    ): Promise<{
      status: 'ok' | 'needs_user_action' | 'failed';
      filePath?: string;
      taskSpaceId?: number;
      museChatUrl?: string;
      museCliThreadId?: string;
      message: string;
    }> => {
      const settings = await settingsStore.getPublicSettings();
      const imageProvider: ThumbnailGenerationProvider = params.provider ?? settings.imageProvider;
      const outPath = await projectStore.getAssetPath(
        params.project.id,
        'assets/thumbnails',
        `thumb_bg_${Date.now()}.png`,
      );
      const referenceFiles =
        params.referenceImagePath?.trim() && fs.existsSync(params.referenceImagePath.trim())
          ? [params.referenceImagePath.trim()]
          : [];
      const includeText = Boolean(params.includeText);
      const targetAspectRatio =
        params.aspectRatio ?? resolveThumbnailAspectRatio(params.prompt, params.project.format);
      const composedPrompt = includeText
        ? params.prompt
        : `${params.prompt}. Eye-catching YouTube thumbnail background composition, high contrast, clean focal subject, no embedded text.`;

      const webProvider: WebAiProvider | null =
        imageProvider === 'browser-gemini'
          ? 'gemini-web'
          : imageProvider === 'browser-chatgpt'
            ? 'chatgpt'
            : mapImageProviderToWeb(imageProvider);
      if (!webProvider) {
        if (imageProvider === 'cli-muse') {
          const cli = new MuseCliService();
          const cliRes = await cli.generateMedia({
            mode: 'image',
            prompt: composedPrompt,
            aspectRatio: targetAspectRatio,
            outputPath: outPath,
            threadId: undefined,
            projectName: `${params.project.name} - Thumbnail ${Date.now()}`,
            customPath: settings.customMuseCliPath,
            tempDir: settings.museCliTempDir,
            referenceFiles,
            allowText: includeText,
            onLog: (line) =>
              emitToRenderer('flow:event', {
                projectId: params.project.id,
                stage: 'thumbnail',
                status: 'log',
                message: line,
              }),
          });
          return {
            status: 'ok',
            filePath: cliRes.savedPath,
            museCliThreadId: cliRes.threadId,
            message: 'Muse CLI 썸네일 생성 완료!',
          };
        }
        const apiKey = await settingsStore.getGeminiApiKey();
        const savedPath = await generateThumbnailBaseImage(
          apiKey,
          params.prompt,
          targetAspectRatio === '9:16' ? 'shorts' : 'longform',
          outPath,
          { referenceImagePath: referenceFiles[0], includeText },
        );
        return { status: 'ok', filePath: savedPath, message: '썸네일 생성 완료!' };
      }

      const spaceId = resolveProviderTaskSpaceId(params.project, webProvider);
      webAiService.setEgoProfileId(params.egoProfileId ?? settings.egoBrowserProfileId);
      const res = await webAiService.generateMediaViaBrowser({
        projectId: params.project.id,
        provider: webProvider,
        stage: 'thumbnail',
        mode: 'image',
        prompt: composedPrompt,
        aspectRatio: targetAspectRatio,
        referenceFiles,
        outputPath: outPath,
        spaceId,
        flowProjectUrl: params.project.flowProjectUrl,
        museChatUrl: undefined,
        flowSelectors: settings.flowSelectors,
        flowGenConfig: {
          imageModel: settings.flowImageModel,
          videoModel: settings.flowVideoModel,
          videoResolution: settings.flowVideoResolution,
          videoDurationSec: settings.flowVideoDurationSec,
          outputCount: settings.flowOutputCount,
          promptSafetySanitize: settings.flowPromptSafetySanitize,
        },
        customEgoPath: settings.customEgoBrowserPath,
        resumeFromUser: params.resumeFromUser,
        onEvent: (ev) => emitToRenderer('flow:event', ev),
      });

      if (res.status !== 'needs_user_action') {
        focusMainWindow();
      }
      return {
        status: res.status,
        filePath: res.savedPath,
        taskSpaceId: res.taskSpaceId,
        museChatUrl: res.museChatUrl,
        message: res.message,
      };
    },
  );

let activeMuseAuthWindow: BrowserWindow | null = null;

function buildCleanChromeUserAgent(rawUa: string): string {
  return rawUa
    .replace(/\s*Electron\/\S+/gi, '')
    .replace(/\s*iyagi-saem-studio\/\S+/gi, '')
    .replace(/\s*IyagiSaemStudio\/\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function captureMuseCookiesViaLoginWindow(): Promise<{ ok: boolean; message: string }> {
  if (activeMuseAuthWindow && !activeMuseAuthWindow.isDestroyed()) {
    activeMuseAuthWindow.focus();
    return {
      ok: false,
      message: '이미 Muse AI 로그인 창이 열려 있습니다. 로그인을 완료해주세요.',
    };
  }

  const ses = session.fromPartition('persist:muse-auth');
  const cleanUa = buildCleanChromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(cleanUa);

  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    title: 'Muse AI 로그인 (로그인 완료 시 자동 저장)',
    autoHideMenuBar: true,
    backgroundColor: '#09090b',
    webPreferences: {
      partition: 'persist:muse-auth',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  activeMuseAuthWindow = win;

  win.webContents.setUserAgent(cleanUa);
  win.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 560,
      height: 700,
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:muse-auth',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    },
  }));
  win.webContents.on('did-create-window', (childWin) => {
    childWin.webContents.setUserAgent(cleanUa);
  });

  return new Promise((resolve) => {
    let settled = false;
    let captureTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let pageLoaded = false;

    const cleanup = () => {
      if (captureTimer) {
        clearTimeout(captureTimer);
        captureTimer = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      ses.cookies.removeListener('changed', onCookieChanged);
      if (activeMuseAuthWindow === win) {
        activeMuseAuthWindow = null;
      }
    };

    const finish = (result: { ok: boolean; message: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!win.isDestroyed()) {
        win.close();
      }
      resolve(result);
    };

    const tryExtractCookies = async () => {
      if (settled) return;
      try {
        const all = await ses.cookies.get({ domain: 'muse.ai' });
        const nowSec = Math.floor(Date.now() / 1000);
        const validSess = all.find(
          (c) =>
            c.name === 'hatch_sess' &&
            c.value.trim().length > 0 &&
            (!c.expirationDate || c.expirationDate > nowSec),
        );
        if (!validSess) return;

        // Wait briefly so companion cookies finish settling after login
        if (!captureTimer) {
          captureTimer = setTimeout(async () => {
            captureTimer = null;
            if (settled) return;
            try {
              const latest = await ses.cookies.get({ domain: 'muse.ai' });
              const saved = await saveMuseCliCookiesFromJar(latest);
              if (saved.ok) {
                finish(saved);
              }
            } catch {
              // keep waiting
            }
          }, 900);
        }
      } catch {
        // ignore transient errors
      }
    };

    const onCookieChanged = (_event: Electron.Event, cookie: Electron.Cookie, _cause: string, removed: boolean) => {
      if (removed) return;
      if (cookie.name === 'hatch_sess' && cookie.value.trim().length > 0) {
        void tryExtractCookies();
      }
    };

    ses.cookies.on('changed', onCookieChanged);

    win.webContents.on('did-finish-load', () => {
      pageLoaded = true;
      void tryExtractCookies();
    });

    pollTimer = setInterval(() => {
      if (pageLoaded) {
        void tryExtractCookies();
      }
    }, 1500);

    win.on('closed', () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({
          ok: false,
          message:
            'Muse AI 로그인 창이 닫혔습니다. 로그인을 완료하면 쿠키가 자동으로 저장됩니다.',
        });
      }
    });

    void win.loadURL('https://muse.ai');
  });
}

  ipcMain.handle('museCli:syncCookies', async () => {
    const settings = await settingsStore.getPublicSettings();
    const directRes = await exportMuseCliCookiesFromBrowser(settings.customMuseCliPath);
    if (directRes.ok) {
      return directRes;
    }
    return captureMuseCookiesViaLoginWindow();
  });

  ipcMain.handle('museCli:saveCookies', async (_e, cookieInput: string) => {
    return saveMuseCliCookiesManual(cookieInput);
  });

  ipcMain.handle('webai:cancel', () => {
    webAiService.cancel();
    flowAdapter.cancel();
  });

  // Export MP4
  ipcMain.handle(
    'export:start',
    async (_e, params: { project: ProjectData; forceSoftware?: boolean }) => {
      const settings = await settingsStore.getPublicSettings();
      const safeName = params.project.name.replace(/[^a-zA-Z0-9가-힣_-]/g, '_').slice(0, 40);
      const outPath = await projectStore.getAssetPath(
        params.project.id,
        'exports',
        `MASTER_${safeName || 'video'}_${Date.now()}.mp4`,
      );
      return exportCoordinator.exportProject({
        project: params.project,
        outputPath: outPath,
        customFfmpegPath: settings.customFfmpegPath,
        forceSoftware: params.forceSoftware,
        onProgress: (ev) => emitToRenderer('export:progress', ev),
      });
    },
  );

  ipcMain.handle('export:cancel', () => {
    exportCoordinator.cancel();
  });

  // YouTube OAuth & Upload
  ipcMain.handle('youtube:connect', () => connectYouTubeAccount(settingsStore));
  ipcMain.handle('youtube:disconnect', () => disconnectYouTubeAccount(settingsStore));
  ipcMain.handle(
    'youtube:upload',
    (_e, params: { project: ProjectData; config: YouTubeUploadConfig }) =>
      uploadVideoToYouTube({
        settingsStore,
        project: params.project,
        config: params.config,
        onProgress: (ev) => emitToRenderer('upload:progress', ev),
      }),
  );
}

app.setName('Iyagi Saem Studio');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
let isShowingDuplicateAlert = false;

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const hasMainWindow = Boolean(mainWindow && !mainWindow.isDestroyed());
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }

    if (isShowingDuplicateAlert) {
      return;
    }
    isShowingDuplicateAlert = true;

    const dialogOptions: Electron.MessageBoxOptions = {
      type: 'info',
      title: '이야기샘 스튜디오',
      message: '이야기샘 스튜디오가 이미 실행 중입니다.',
      detail: '이미 열려 있는 창을 사용해 주세요.',
      buttons: ['확인'],
    };

    const dialogPromise = hasMainWindow && mainWindow
      ? dialog.showMessageBox(mainWindow, dialogOptions)
      : dialog.showMessageBox(dialogOptions);

    void dialogPromise.finally(() => {
      isShowingDuplicateAlert = false;
    });
  });

  app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      const iconPath = resolveAppIconPath();
      if (iconPath) {
        app.dock?.setIcon(iconPath);
      }
    }
    const initialSettings = await settingsStore.getPublicSettings();
    syncManagedToolsRootDir(initialSettings.managedToolsRootDir);
    registerMediaProtocol();
    registerIpcHandlers();
    setupApplicationMenu();
    await createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
