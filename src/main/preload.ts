import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  BgmProvider,
  ContentPlan,
  EgoBrowserProfile,
  EnvironmentDiagnostics,
  ExportProgressEvent,
  FfmpegInstallProgressEvent,
  FlowJobEvent,
  ImageGenerationProvider,
  MediaFileMetadata,
  MuseCliInstallProgressEvent,
  PlanProvider,
  ProjectData,
  ProjectSummary,
  Sa3InstallProgressEvent,
  Sa3ModelVariant,
  SttFallbackNoticeEvent,
  SttGenerateResult,
  SubtitleSegment,
  SubtitleWord,
  ThumbnailGenerationProvider,
  UpdateInfo,
  UploadProgressEvent,
  VideoFormat,
  VideoGenerationProvider,
  WebAiProvider,
  WhisperInstallProgressEvent,
  YouTubeUploadConfig,
} from '../shared/types';
import type { PlanGenerationInput, PromptTranslationInput } from './services/geminiService';

export interface FlowCutApi {
  // System & Settings
  getDiagnostics: () => Promise<EnvironmentDiagnostics>;
  listEgoProfiles: () => Promise<EgoBrowserProfile[]>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Record<string, unknown>) => Promise<AppSettings>;
  testGeminiKey: (apiKey: string) => Promise<{ ok: boolean; message: string }>;
  openExternal: (url: string) => Promise<void>;
  quitApp: () => Promise<void>;
  checkForUpdate: () => Promise<UpdateInfo | null>;
  copyText: (text: string) => Promise<void>;
  showItemInFolder: (filePath: string) => Promise<void>;
  inspectMedia: (filePath: string) => Promise<MediaFileMetadata>;
  pickFile: (options: {
    title: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string | null>;
  pickFiles: (options: {
    title: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string[]>;
  pickDirectory: (options: string | { title: string; defaultPath?: string }) => Promise<string | null>;
  pickSaveFile: (options: {
    title: string;
    defaultPath?: string;
    projectId?: string;
    defaultFileName?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string | null>;

  // Projects
  listProjects: () => Promise<ProjectSummary[]>;
  createProject: (name: string, format: VideoFormat) => Promise<ProjectData>;
  loadProject: (projectId: string) => Promise<ProjectData>;
  saveProject: (project: ProjectData) => Promise<ProjectData>;
  saveProjectAs: (project: ProjectData, name: string) => Promise<ProjectData>;
  openExternalProject: () => Promise<ProjectData | null>;
  renameProject: (projectId: string, name: string) => Promise<ProjectData>;
  deleteProject: (projectId: string) => Promise<void>;
  importAsset: (params: {
    projectId: string;
    sourcePath: string;
    subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips' | 'assets/audio' | 'assets/thumbnails';
    targetName?: string;
  }) => Promise<{ filePath: string; vectorSvgPath?: string; durationSec: number; hasAudio: boolean }>;
  saveDataUrlAsset: (params: {
    projectId: string;
    subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips' | 'assets/audio' | 'assets/thumbnails' | 'assets/vectors';
    filename: string;
    dataUrl: string;
  }) => Promise<string>;
  saveTextAsset: (params: {
    projectId: string;
    subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips' | 'assets/audio' | 'assets/thumbnails' | 'assets/vectors';
    filename: string;
    content: string;
  }) => Promise<string>;
  readTextFile: (filePath: string) => Promise<string>;
  saveDataUrlToDirectory: (params: {
    directory: string;
    filename: string;
    dataUrl: string;
  }) => Promise<string>;
  readImageDataUrl: (filePath: string) => Promise<string>;
  getPathForFile: (file: File) => string;

  // Gemini AI (Plan / TTS / STT / Thumbnail)
  generatePlan: (params: PlanGenerationInput) => Promise<ProjectData['plan']>;
  translatePrompt: (
    params: PromptTranslationInput,
  ) => Promise<{ englishPrompt: string; engine: 'gemini-api' | 'google-translate' }>;
  generateTts: (params: {
    projectId: string;
    text: string;
    voice?: string;
    style?: string;
    filename?: string;
  }) => Promise<{ audioPath: string; durationSec: number }>;
  previewTtsVoice: (params: {
    voice: string;
    ttsModel?: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
    apiKeyOverride?: string;
  }) => Promise<{ audioPath: string }>;
  generateBgm: (params: {
    projectId: string;
    provider: BgmProvider;
    prompt: string;
    durationSec: number;
    sa3Model?: Sa3ModelVariant;
  }) => Promise<{ audioPath: string; durationSec: number }>;
  installSa3: (params?: { variant?: Sa3ModelVariant }) => Promise<{
    binPath: string;
    modelsDir: string;
    variant: Sa3ModelVariant;
  }>;
  cancelSa3Install: () => Promise<void>;
  generateSubtitlesStt: (params: {
    project: ProjectData;
    source: 'clips' | 'tts';
  }) => Promise<SttGenerateResult>;
  generateThumbnailImage: (params: {
    projectId: string;
    prompt: string;
    format: VideoFormat;
  }) => Promise<string>;
  generateArtStylePreview: (params: {
    styleId: string;
    stylePrompt: string;
    previewScenePrompt: string;
  }) => Promise<string>;
  listArtStylePreviews: () => Promise<Record<string, string>>;
  captureFrameForThumbnail: (params: {
    projectId: string;
    videoPath: string;
    timeSec: number;
  }) => Promise<string>;
  detectStillSegments: (params: { videoPath: string }) => Promise<{
    durationSec: number;
    leadingStillEndSec: number;
    trailingStillStartSec: number;
  }>;
  getAudioWaveform: (params: {
    filePath: string;
    buckets?: number;
  }) => Promise<{ peaks: number[]; hasAudio: boolean; durationSec?: number }>;
  installFfmpeg: () => Promise<{ ffmpegPath: string; ffprobePath: string }>;
  cancelFfmpegInstall: () => Promise<void>;
  installWhisper: () => Promise<{ binPath: string; modelPath: string }>;
  cancelWhisperInstall: () => Promise<void>;
  installMuseCli: () => Promise<{ binPath: string; version?: string }>;
  cancelMuseCliInstall: () => Promise<void>;
  uninstallAllManagedTools: () => Promise<{
    ok: boolean;
    removed: string[];
    message: string;
  }>;
  changeManagedToolsRootDir: (params: {
    targetDir: string;
    mode: 'move' | 'delete_and_reinstall';
  }) => Promise<{
    ok: boolean;
    changed: boolean;
    mode: 'move' | 'delete_and_reinstall';
    moved: string[];
    removed: string[];
    managedToolsRootDir: string;
    message: string;
  }>;

  // Ego Browser + Google Flow
  openFlowWorkspace: (project: ProjectData) => Promise<number | null>;
  runFlowStage: (params: {
    project: ProjectData;
    stage: 'characters' | 'scenes' | 'videos';
    targetIds?: string[];
    resumeFromUser?: boolean;
  }) => Promise<{ taskSpaceId: number | null; pausedForUser: boolean }>;
  resumeFlowAfterUser: (project: ProjectData) => Promise<number | null>;
  cancelFlow: () => Promise<void>;

  // Multi-Provider Free Web AI (ego-browser) + Local FFmpeg Motion
  openWebAiWorkspace: (params: {
    project: ProjectData;
    provider: WebAiProvider;
    switchAccount?: boolean;
    egoProfileId?: string;
  }) => Promise<number | null>;
  generatePlanUnified: (params: {
    project: ProjectData;
    provider?: PlanProvider;
    input: PlanGenerationInput;
    resumeFromUser?: boolean;
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    plan?: ContentPlan;
    taskSpaceId?: number | null;
    provider?: WebAiProvider;
    message: string;
  }>;
  grabLatestPlanUnified: (params: {
    project: ProjectData;
    provider?: PlanProvider;
    input: PlanGenerationInput;
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    plan?: ContentPlan;
    taskSpaceId?: number | null;
    provider?: WebAiProvider;
    message: string;
  }>;
  runWebAiStage: (params: {
    project: ProjectData;
    stage: 'characters' | 'scenes' | 'videos';
    targetIds?: string[];
    imageProvider?: ImageGenerationProvider;
    videoProvider?: VideoGenerationProvider;
    resumeFromUser?: boolean;
    revisionPrompt?: string;
    useCurrentImageAsRef?: boolean;
  }) => Promise<{
    taskSpaceId: number | null;
    provider?: WebAiProvider;
    pausedForUser: boolean;
    flowProjectUrl?: string;
    museChatUrl?: string;
    museCliThreadId?: string;
    errorCode?: 'flow_activity_blocked';
    errorMessage?: string;
  }>;
  grabLatestWebAiMedia: (params: {
    project: ProjectData;
    provider: WebAiProvider;
    mode: 'image' | 'video';
    subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips' | 'assets/thumbnails';
    targetName: string;
    flowPickStep?: 'open' | 'confirm';
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    message: string;
    filePath?: string;
    durationSec?: number;
    taskSpaceId?: number;
    flowProjectUrl?: string;
    museChatUrl?: string;
  }>;
  extractBridgeFrames: (params: {
    projectId: string;
    leftClipPath: string;
    leftTimeSec: number;
    rightClipPath: string;
    rightTimeSec: number;
  }) => Promise<{ startFramePath: string; endFramePath: string }>;
  generateBridgeClip: (params: {
    project: ProjectData;
    leftClipId: string;
    rightClipId: string;
    startFramePath: string;
    endFramePath: string;
    prompt: string;
    resumeFromUser?: boolean;
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    message: string;
    filePath?: string;
    durationSec?: number;
    hasAudio?: boolean;
    taskSpaceId?: number;
  }>;
  convertImageToVideo: (params: {
    projectId: string;
    imagePath: string;
    durationSec: number;
    format: VideoFormat;
    motionIndex?: number;
    motion?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
    filename: string;
  }) => Promise<{ filePath: string; durationSec: number }>;
  generateStylePreviewUnified: (params: {
    styleId: string;
    stylePrompt: string;
    previewScenePrompt: string;
    provider?: ImageGenerationProvider;
    spaceId?: number | null;
    resumeFromUser?: boolean;
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    filePath?: string;
    taskSpaceId?: number;
    museChatUrl?: string;
    museCliThreadId?: string;
    message: string;
  }>;
  importStylePreview: (params: { styleId: string; sourcePath: string }) => Promise<string>;
  generateThumbnailBgUnified: (params: {
    project: ProjectData;
    prompt: string;
    provider?: ThumbnailGenerationProvider;
    aspectRatio?: '9:16' | '16:9';
    referenceImagePath?: string;
    includeText?: boolean;
    egoProfileId?: string;
    resumeFromUser?: boolean;
  }) => Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    filePath?: string;
    taskSpaceId?: number;
    museChatUrl?: string;
    museCliThreadId?: string;
    message: string;
  }>;
  syncMuseCliCookies: () => Promise<{ ok: boolean; message: string }>;
  saveMuseCliCookies: (cookieInput: string) => Promise<{ ok: boolean; message: string }>;
  cancelWebAi: () => Promise<void>;

  // Export MP4
  exportVideo: (params: {
    project: ProjectData;
    forceSoftware?: boolean;
  }) => Promise<string>;
  cancelExport: () => Promise<void>;

  // YouTube OAuth & Upload
  connectYouTube: () => Promise<AppSettings['youtubeConnectedChannel']>;
  disconnectYouTube: () => Promise<void>;
  uploadToYouTube: (params: {
    project: ProjectData;
    config: YouTubeUploadConfig;
  }) => Promise<{
    videoId: string;
    watchUrl: string;
    studioUrl: string;
    thumbnailUploaded?: boolean;
    thumbnailWarning?: string;
  }>;

  // Push events
  onFlowEvent: (cb: (ev: FlowJobEvent) => void) => () => void;
  onExportProgress: (cb: (ev: ExportProgressEvent) => void) => () => void;
  onUploadProgress: (cb: (ev: UploadProgressEvent) => void) => () => void;
  onSa3InstallProgress: (cb: (ev: Sa3InstallProgressEvent) => void) => () => void;
  onWhisperInstallProgress: (cb: (ev: WhisperInstallProgressEvent) => void) => () => void;
  onSttFallbackNotice: (cb: (ev: SttFallbackNoticeEvent) => void) => () => void;
  onFfmpegInstallProgress: (cb: (ev: FfmpegInstallProgressEvent) => void) => () => void;
  onMuseCliInstallProgress: (cb: (ev: MuseCliInstallProgressEvent) => void) => () => void;
  onOpenPrivacyPolicy: (cb: () => void) => () => void;
  onMenuAction: (
    cb: (action: 'new-project' | 'open-project' | 'save-project' | 'save-project-as' | 'export-video') => void,
  ) => () => void;
}

const api: FlowCutApi = {
  getDiagnostics: () => ipcRenderer.invoke('system:diagnostics'),
  listEgoProfiles: () => ipcRenderer.invoke('ego:listProfiles'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  testGeminiKey: (apiKey) => ipcRenderer.invoke('gemini:testKey', apiKey),
  openExternal: (url) => ipcRenderer.invoke('system:openExternal', url),
  quitApp: () => ipcRenderer.invoke('system:quitApp'),
  checkForUpdate: () => ipcRenderer.invoke('system:checkForUpdate'),
  copyText: (text) => ipcRenderer.invoke('system:copyText', text),
  showItemInFolder: (filePath) => ipcRenderer.invoke('system:showInFolder', filePath),
  inspectMedia: (filePath) => ipcRenderer.invoke('system:inspectMedia', filePath),
  pickFile: (options) => ipcRenderer.invoke('dialog:pickFile', options),
  pickFiles: (options) => ipcRenderer.invoke('dialog:pickFiles', options),
  pickDirectory: (options) => ipcRenderer.invoke('dialog:pickDirectory', options),
  pickSaveFile: (options) => ipcRenderer.invoke('dialog:pickSaveFile', options),

  listProjects: () => ipcRenderer.invoke('project:list'),
  createProject: (name, format) => ipcRenderer.invoke('project:create', { name, format }),
  loadProject: (projectId) => ipcRenderer.invoke('project:load', projectId),
  saveProject: (project) => ipcRenderer.invoke('project:save', project),
  saveProjectAs: (project, name) => ipcRenderer.invoke('project:saveAs', { project, name }),
  openExternalProject: () => ipcRenderer.invoke('project:openExternal'),
  renameProject: (projectId, name) => ipcRenderer.invoke('project:rename', { projectId, name }),
  deleteProject: (projectId) => ipcRenderer.invoke('project:delete', projectId),
  importAsset: (params) => ipcRenderer.invoke('project:importAsset', params),
  saveDataUrlAsset: (params) => ipcRenderer.invoke('project:saveDataUrlAsset', params),
  saveTextAsset: (params) => ipcRenderer.invoke('project:saveTextAsset', params),
  readTextFile: (filePath) => ipcRenderer.invoke('project:readTextFile', filePath),
  saveDataUrlToDirectory: (params) => ipcRenderer.invoke('project:saveDataUrlToDirectory', params),
  readImageDataUrl: (filePath) => ipcRenderer.invoke('project:readImageDataUrl', filePath),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  generatePlan: (params) => ipcRenderer.invoke('gemini:generatePlan', params),
  translatePrompt: (params) => ipcRenderer.invoke('planner:translatePrompt', params),
  generateTts: (params) => ipcRenderer.invoke('gemini:generateTts', params),
  previewTtsVoice: (params) => ipcRenderer.invoke('gemini:previewTtsVoice', params),
  generateBgm: (params) => ipcRenderer.invoke('bgm:generate', params),
  installSa3: (params) => ipcRenderer.invoke('sa3:install', params),
  cancelSa3Install: () => ipcRenderer.invoke('sa3:cancelInstall'),
  generateSubtitlesStt: (params) => ipcRenderer.invoke('stt:generate', params),
  generateThumbnailImage: (params) => ipcRenderer.invoke('gemini:generateThumbnailImage', params),
  generateArtStylePreview: (params) => ipcRenderer.invoke('gemini:generateArtStylePreview', params),
  listArtStylePreviews: () => ipcRenderer.invoke('gemini:listArtStylePreviews'),
  captureFrameForThumbnail: (params) => ipcRenderer.invoke('ffmpeg:captureFrame', params),
  detectStillSegments: (params) => ipcRenderer.invoke('ffmpeg:detectStillSegments', params),
  getAudioWaveform: (params) => ipcRenderer.invoke('ffmpeg:getAudioWaveform', params),
  installFfmpeg: () => ipcRenderer.invoke('ffmpeg:install'),
  cancelFfmpegInstall: () => ipcRenderer.invoke('ffmpeg:cancelInstall'),
  installWhisper: () => ipcRenderer.invoke('whisper:install'),
  cancelWhisperInstall: () => ipcRenderer.invoke('whisper:cancelInstall'),
  installMuseCli: () => ipcRenderer.invoke('museCli:install'),
  cancelMuseCliInstall: () => ipcRenderer.invoke('museCli:cancelInstall'),
  uninstallAllManagedTools: () => ipcRenderer.invoke('system:uninstallAllManagedTools'),
  changeManagedToolsRootDir: (params) =>
    ipcRenderer.invoke('system:changeManagedToolsRootDir', params),

  openFlowWorkspace: (project) => ipcRenderer.invoke('flow:openWorkspace', project),
  runFlowStage: (params) => ipcRenderer.invoke('flow:runStage', params),
  resumeFlowAfterUser: (project) => ipcRenderer.invoke('flow:resumeAfterUser', project),
  cancelFlow: () => ipcRenderer.invoke('flow:cancel'),

  openWebAiWorkspace: (params) => ipcRenderer.invoke('webai:openWorkspace', params),
  generatePlanUnified: (params) => ipcRenderer.invoke('webai:generatePlan', params),
  grabLatestPlanUnified: (params) => ipcRenderer.invoke('webai:grabLatestPlan', params),
  runWebAiStage: (params) => ipcRenderer.invoke('webai:runStage', params),
  grabLatestWebAiMedia: (params) => ipcRenderer.invoke('webai:grabLatestMedia', params),
  extractBridgeFrames: (params) => ipcRenderer.invoke('webai:extractBridgeFrames', params),
  generateBridgeClip: (params) => ipcRenderer.invoke('webai:generateBridgeClip', params),
  convertImageToVideo: (params) => ipcRenderer.invoke('webai:convertImageToVideo', params),
  generateStylePreviewUnified: (params) => ipcRenderer.invoke('webai:generateStylePreview', params),
  importStylePreview: (params) => ipcRenderer.invoke('webai:importStylePreview', params),
  generateThumbnailBgUnified: (params) => ipcRenderer.invoke('webai:generateThumbnailBg', params),
  syncMuseCliCookies: () => ipcRenderer.invoke('museCli:syncCookies'),
  saveMuseCliCookies: (cookieInput) => ipcRenderer.invoke('museCli:saveCookies', cookieInput),
  cancelWebAi: () => ipcRenderer.invoke('webai:cancel'),

  exportVideo: (params) => ipcRenderer.invoke('export:start', params),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),

  connectYouTube: () => ipcRenderer.invoke('youtube:connect'),
  disconnectYouTube: () => ipcRenderer.invoke('youtube:disconnect'),
  uploadToYouTube: (params) => ipcRenderer.invoke('youtube:upload', params),

  onFlowEvent: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: FlowJobEvent) => cb(payload);
    ipcRenderer.on('flow:event', handler);
    return () => ipcRenderer.removeListener('flow:event', handler);
  },
  onExportProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ExportProgressEvent) =>
      cb(payload);
    ipcRenderer.on('export:progress', handler);
    return () => ipcRenderer.removeListener('export:progress', handler);
  },
  onUploadProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: UploadProgressEvent) =>
      cb(payload);
    ipcRenderer.on('upload:progress', handler);
    return () => ipcRenderer.removeListener('upload:progress', handler);
  },
  onSa3InstallProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: Sa3InstallProgressEvent) =>
      cb(payload);
    ipcRenderer.on('sa3:installProgress', handler);
    return () => ipcRenderer.removeListener('sa3:installProgress', handler);
  },
  onWhisperInstallProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: WhisperInstallProgressEvent) =>
      cb(payload);
    ipcRenderer.on('whisper:installProgress', handler);
    return () => ipcRenderer.removeListener('whisper:installProgress', handler);
  },
  onSttFallbackNotice: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: SttFallbackNoticeEvent) =>
      cb(payload);
    ipcRenderer.on('stt:fallbackNotice', handler);
    return () => ipcRenderer.removeListener('stt:fallbackNotice', handler);
  },
  onFfmpegInstallProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: FfmpegInstallProgressEvent) =>
      cb(payload);
    ipcRenderer.on('ffmpeg:installProgress', handler);
    return () => ipcRenderer.removeListener('ffmpeg:installProgress', handler);
  },
  onMuseCliInstallProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: MuseCliInstallProgressEvent) =>
      cb(payload);
    ipcRenderer.on('museCli:installProgress', handler);
    return () => ipcRenderer.removeListener('museCli:installProgress', handler);
  },
  onOpenPrivacyPolicy: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('ui:openPrivacyPolicy', handler);
    return () => ipcRenderer.removeListener('ui:openPrivacyPolicy', handler);
  },
  onMenuAction: (cb) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      action: 'new-project' | 'open-project' | 'save-project' | 'save-project-as' | 'export-video',
    ) => cb(action);
    ipcRenderer.on('ui:menuAction', handler);
    return () => ipcRenderer.removeListener('ui:menuAction', handler);
  },
};

contextBridge.exposeInMainWorld('flowcut', api);
