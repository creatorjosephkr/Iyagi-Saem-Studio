export type VideoFormat = 'shorts' | 'longform';

export type NarrationLanguage = 'ko' | 'en' | 'ja' | 'zh';

export type NarrationStyle = 'dialogue' | 'voiceover';

export type WorkflowStep = 'planner' | 'generator' | 'editor' | 'thumbnail' | 'upload';

export type ThemeMode = 'dark' | 'light';

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt?: string;
}

export type WebAiProvider = 'chatgpt' | 'gemini-web' | 'google-flow' | 'muse-ai';

export type PlanProvider = 'browser-gemini' | 'browser-chatgpt' | 'gemini-api';

export type ImageGenerationProvider = 'browser-flow' | 'browser-muse' | 'cli-muse' | 'gemini-api';

export type ThumbnailGenerationProvider =
  | ImageGenerationProvider
  | 'browser-gemini'
  | 'browser-chatgpt';

export type VideoGenerationProvider = 'browser-flow' | 'browser-muse' | 'cli-muse' | 'ken-burns-local' | 'gemini-api';

export type AssetStatus = 'pending' | 'running' | 'completed' | 'failed';

export type TransitionType =
  | 'none'
  | 'fade'
  | 'fadeblack'
  | 'fadewhite'
  | 'slideleft'
  | 'slideright'
  | 'wipeleft'
  | 'zoomin'
  | 'dissolve';

export type SubtitlePresetId =
  | 'none'
  | 'shorts-karaoke'
  | 'classic-youtube'
  | 'variety-korean'
  | 'cinematic'
  | 'pill-box';

export interface CustomSubtitleStyle {
  id: string;
  name: string;
  basePresetId: SubtitlePresetId;
  fontFamily?: string;
  styleOverride: SubtitleStyleOverride;
  createdAt: string;
}

export type TextAnimation = 'none' | 'fade' | 'pop' | 'slide-up';

export type ConsistencyAssetCategory = 'character' | 'location' | 'prop';

export interface CharacterSheet {
  id: string;
  category?: ConsistencyAssetCategory;
  name: string;
  description: string;
  visualPrompt: string;
  visualPromptKo?: string;
  assetPath?: string;
  status: AssetStatus;
  error?: string;
}

export interface ScenePlan {
  id: string;
  index: number;
  title: string;
  narration: string;
  narrationStyle?: NarrationStyle;
  cameraMovement: string;
  durationSec: number;
  characterIds: string[];
  imagePrompt: string;
  imagePromptKo?: string;
  videoPrompt: string;
  videoPromptKo?: string;
  bgmMood: string;
  imagePath?: string;
  clipPath?: string;
  ttsVoice?: string;
  ttsAudioPath?: string;
  ttsDurationSec?: number;
  imageStatus: AssetStatus;
  videoStatus: AssetStatus;
  error?: string;
}

export interface ContentPlan {
  topic: string;
  format: VideoFormat;
  targetDurationSec: number;
  targetSceneCount?: number;
  tone: string;
  artStyle: string;
  includeNarration?: boolean;
  narrationStyle?: NarrationStyle;
  narrationLanguage?: NarrationLanguage;
  additionalPrompt?: string;
  titleCandidates: string[];
  selectedTitle: string;
  hook: string;
  summary: string;
  characters: CharacterSheet[];
  scenes: ScenePlan[];
  thumbnailPlan: {
    copyText: string;
    subText: string;
    visualPrompt: string;
    visualPromptKo?: string;
  };
  youtubeMeta: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
  };
}

export type ImageClipMotion = 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';

export interface VideoClip {
  id: string;
  sceneId?: string;
  name: string;
  filePath: string;
  sourceImagePath?: string;
  imageMotion?: ImageClipMotion;
  sourceDurationSec: number;
  startSec?: number;
  trimStartSec: number;
  trimEndSec: number;
  speed: number; // 0.5 ~ 2.0
  volume: number; // 0 ~ 2.0
  muted: boolean;
  hasAudio: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
}

export type PipEntranceAnimation =
  | 'none'
  | 'zoom-in'
  | 'zoom-out'
  | 'pop'
  | 'slide-up'
  | 'slide-down'
  | 'slide-right'
  | 'slide-left';

export type PipExitAnimation = PipEntranceAnimation;

export interface PipClip {
  id: string;
  name: string;
  kind: 'image' | 'video';
  filePath: string;
  startSec: number;
  durationSec: number;
  sourceDurationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  xPercent: number; // 0 ~ 100 (center X)
  yPercent: number; // 0 ~ 100 (center Y)
  widthPercent: number; // 5 ~ 100 (% of canvas width)
  opacity: number; // 0 ~ 1
  borderRadius: number; // px on 1080 base
  borderEnabled?: boolean;
  borderColor?: string;
  borderWidth?: number; // px on 1080 base
  rotation?: number; // degrees (-180 ~ 180)
  volume?: number; // 0 ~ 2.0 (video PIP)
  muted?: boolean;
  hasAudio?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  entranceAnimation?: PipEntranceAnimation;
  animationDurationSec?: number; // 0.15 ~ 3.0 (default 0.5)
  exitAnimation?: PipExitAnimation;
  exitAnimationDurationSec?: number; // 0.15 ~ 3.0 (default 0.5)
  waveEnabled?: boolean;
  waveDistancePx?: number; // 2 ~ 100 (px on 1080 base, default 18)
  wavePeriodSec?: number; // 0.2 ~ 6.0 (seconds per cycle, default 1.6)
  wobbleEnabled?: boolean;
  wobbleAngleDeg?: number; // 1 ~ 45 (degrees, default 8)
  wobblePeriodSec?: number; // 0.2 ~ 6.0 (seconds per cycle, default 1.0)
}

export interface TransitionItem {
  id: string;
  afterClipId: string;
  type: TransitionType;
  durationSec: number; // 0.2 ~ 1.5
}

export type AudioTrackType = 'video' | 'tts' | 'bgm' | 'sfx';

export interface AudioClip {
  id: string;
  track: AudioTrackType;
  sceneId?: string;
  name: string;
  filePath: string;
  sourceDurationSec: number;
  startSec: number;
  trimStartSec: number;
  trimEndSec: number;
  durationSec?: number; // explicit timeline playback duration (used when loop is true)
  volume: number; // 0 ~ 2.0
  fadeInSec: number;
  fadeOutSec: number;
  loop: boolean;
  speed?: number; // 0.5 ~ 2.0 (used for detached video audio)
}

export interface SubtitleWord {
  word: string;
  startSec: number;
  endSec: number;
}

export interface SubtitleStyleOverride {
  fontSize?: number;
  fontFamily?: string;
  textColor?: string;
  highlightColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: ThumbnailStrokeStyle;
  bgColor?: string;
  bgOpacity?: number; // 0 ~ 100
  bgRadius?: number; // 0 ~ 60
  yPercent?: number; // 0 ~ 100
}

export interface SubtitleSegment {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words: SubtitleWord[];
  presetId: SubtitlePresetId;
  styleOverride?: SubtitleStyleOverride;
  fadeInSec?: number;
  fadeOutSec?: number;
  sourceClipId?: string;
  sourceClipKind?: 'video' | 'audio';
}

export type TextBorderStyle = 'solid' | 'dashed' | 'dotted' | 'double';

export interface TextOverlay {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  xPercent: number; // 0 ~ 100 (center anchor)
  yPercent: number; // 0 ~ 100 (center anchor)
  maxWidthPercent: number; // 20 ~ 95
  fontSize: number; // scaled on 1080 base width
  fontFamily: string;
  color: string;
  bgColor: string;
  bgEnabled?: boolean;
  bgPaddingX?: number; // horizontal padding on 1080 base (default 24)
  bgPaddingY?: number; // vertical padding on 1080 base (default 14)
  bgRadius?: number; // corner radius on 1080 base (default 14)
  strokeEnabled?: boolean;
  strokeColor: string;
  strokeWidth: number;
  borderEnabled?: boolean;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: TextBorderStyle;
  rotation: number; // degrees
  animation: TextAnimation;
  bold: boolean;
  align: 'left' | 'center' | 'right';
  fadeInSec?: number;
  fadeOutSec?: number;
}

export interface AudioMixSettings {
  clipMasterVolume: number; // 0 ~ 2.0
  ttsMasterVolume: number; // 0 ~ 2.0
  bgmMasterVolume: number; // 0 ~ 2.0
  sfxMasterVolume?: number; // 0 ~ 2.0 (default 1.0)
  autoDucking: boolean;
  duckingAmountDb: number; // e.g. -12
}

export type AiDisclosureAnimation =
  | 'none'
  | 'fade'
  | 'slide-vertical'
  | 'zoom'
  | 'slide-horizontal';

export interface AiDisclosureExtraSpan {
  id: string;
  startSec: number;
  durationSec: number;
}

export interface AiDisclosureConfig {
  enabled: boolean;
  text: string;
  startSec: number;
  durationSec: number;
  extraSpans?: AiDisclosureExtraSpan[];
  xPercent: number; // 0 ~ 100 (center anchor)
  yPercent: number; // 0 ~ 100 (center anchor)
  fontSize: number; // base px (default 35)
  fontFamily?: string;
  color: string; // default '#FFFFFF'
  bgColor: string; // default 'rgba(0,0,0,0.55)'
  bold?: boolean;
  animation?: AiDisclosureAnimation;
  animationDurationSec?: number; // per-side enter/exit duration (default 0.45s)
}

export interface TimelineState {
  fps: number;
  videoClips: VideoClip[];
  pipClips?: PipClip[];
  transitions: Record<string, TransitionItem>; // keyed by afterClipId
  audioClips: AudioClip[];
  subtitles: SubtitleSegment[];
  defaultSubtitlePreset: SubtitlePresetId;
  defaultSubtitleFontFamily?: string;
  defaultSubtitleStyle?: SubtitleStyleOverride;
  textOverlays: TextOverlay[];
  aiDisclosure?: AiDisclosureConfig;
  audioMix: AudioMixSettings;
}

export type ThumbnailScaleProgression = 'none' | 'grow' | 'shrink';
export type ThumbnailStrokeStyle = 'solid' | 'double' | 'neon' | 'shadow3d';

export interface ThumbnailTextLayer {
  id: string;
  text: string;
  xPercent: number;
  yPercent: number;
  fontSize: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  strokeStyle?: ThumbnailStrokeStyle;
  shadowEnabled?: boolean;
  shadowColor?: string;
  shadowOpacity?: number; // 0 ~ 100
  shadowBlur?: number; // 0 ~ 60
  shadowOffsetX?: number; // -40 ~ 40
  shadowOffsetY?: number; // -40 ~ 40
  bgColor: string;
  bgOpacity?: number; // 0 ~ 100
  bgRadius?: number; // 0 ~ 60
  fontFamily?: string;
  rotation: number;
  italicDeg?: number; // -25 ~ 25 character slant (italic style)
  scaleProgression?: ThumbnailScaleProgression;
  scaleStepPercent?: number; // 0 ~ 100 intensity
  align?: 'left' | 'center' | 'right';
  bold: boolean;
}

export interface ThumbnailProject {
  format: VideoFormat;
  baseImagePath?: string;
  brightness: number; // 50 ~ 150
  contrast: number; // 50 ~ 150
  saturation: number; // 50 ~ 150
  showTextLayers?: boolean; // default true
  layers: ThumbnailTextLayer[];
  outputPath?: string;
}

export interface YouTubeUploadConfig {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  scheduledAt?: string;
  madeForKids: boolean;
  autoAppendShortsTag: boolean;
  thumbnailPath?: string;
  lastUploadedVideoId?: string;
  lastUploadedUrl?: string;
  lastStudioUrl?: string;
  lastChannelUrl?: string;
}

export type MediaSourceOrigin = 'ai' | 'user';
export type MediaSourceKind = 'image' | 'video' | 'voice' | 'music';

export interface MediaSourceItem {
  id: string;
  name: string;
  origin: MediaSourceOrigin;
  kind: MediaSourceKind;
  filePath: string;
  isVector?: boolean;
  vectorSvgPath?: string;
  durationSec?: number;
  hasAudio?: boolean;
  createdAt: string;
  linkedKey?: string;
}

export interface ProjectData {
  id: string;
  name: string;
  format: VideoFormat;
  createdAt: string;
  updatedAt: string;
  currentStep: WorkflowStep;
  plan: ContentPlan;
  timeline: TimelineState;
  thumbnail: ThumbnailProject;
  upload: YouTubeUploadConfig;
  mediaSources?: MediaSourceItem[];
  dismissedSourceKeys?: string[];
  exportedVideoPath?: string;
  flowTaskSpaceId?: number | null;
  flowProjectUrl?: string;
  museChatUrl?: string;
  museCliThreadId?: string;
  providerTaskSpaceIds?: Partial<Record<WebAiProvider, number>>;
}

export interface ProjectSummary {
  id: string;
  name: string;
  format: VideoFormat;
  updatedAt: string;
  sceneCount: number;
  hasExportedVideo: boolean;
}

export type FlowImageModel =
  | 'Nano Banana 3'
  | 'Nano Banana 2.1'
  | 'Nano Banana Pro'
  | 'Nano Banana 2 Lite';
export type FlowVideoModel = 'Omni 1.2 Flash' | 'Veo 3.1 - Lite';
export type FlowVideoResolution = '360p' | '720p';
export type BgmProvider = 'sa3-local' | 'gemini-lyria';
export type Sa3ModelVariant = 'medium' | 'small-music' | 'small-sfx';

export interface FlowGenerationConfig {
  imageModel: FlowImageModel;
  videoModel: FlowVideoModel;
  videoResolution: FlowVideoResolution;
  videoDurationSec?: number;
  outputCount: 1 | 2 | 3 | 4;
  promptSafetySanitize?: boolean;
}

export interface FlowSelectorConfig {
  url: string;
  newProjectButton: string;
  promptTextarea: string;
  generateButton: string;
  uploadInput: string;
  imageModeTab: string;
  videoModeTab: string;
  ingredientsModeTab: string;
  downloadButton: string;
}

export interface CustomArtStyle {
  id: string;
  name: string;
  description: string;
  accentGradient: string;
  prompt: string;
  previewScenePrompt: string;
}

export interface EgoBrowserProfile {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface AppSettings {
  hasGeminiApiKey: boolean;
  maskedGeminiApiKey: string;
  planProvider: PlanProvider;
  imageProvider: ImageGenerationProvider;
  videoProvider: VideoGenerationProvider;
  flowImageModel: FlowImageModel;
  flowVideoModel: FlowVideoModel;
  flowVideoResolution: FlowVideoResolution;
  flowVideoDurationSec: number;
  flowOutputCount: 1 | 2 | 3 | 4;
  flowPromptSafetySanitize: boolean;
  planningModel: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite' | 'gemini-4-neon';
  ttsModel: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
  ttsVoice: string;
  autoFitVideoToTts: boolean;
  sttProvider: 'gemini' | 'whisper-local';
  bgmProvider: BgmProvider;
  sa3Model: Sa3ModelVariant;
  customSa3Path: string;
  customFfmpegPath: string;
  customEgoBrowserPath: string;
  egoBrowserProfileId?: string;
  customWhisperPath: string;
  customMuseCliPath: string;
  museCliTempDir: string;
  projectsRootDir: string;
  managedToolsRootDir: string;
  hasYoutubeClientConfig: boolean;
  youtubeClientId: string;
  youtubeConnectedChannel?: {
    id: string;
    title: string;
    thumbnailUrl?: string;
  };
  flowSelectors: FlowSelectorConfig;
  customArtStyles: CustomArtStyle[];
  customSubtitleStyles?: CustomSubtitleStyle[];
  theme: ThemeMode;
}

export interface EnvironmentDiagnostics {
  platform: string;
  arch: string;
  ffmpeg: { found: boolean; path?: string; hwEncoder: string; encoders: string[]; sizeBytes?: number };
  ffprobe: { found: boolean; path?: string };
  egoBrowser: { found: boolean; path?: string; version?: string; sizeBytes?: number };
  whisperCli: {
    found: boolean;
    path?: string;
    hasModel?: boolean;
    modelPath?: string;
    sizeBytes?: number;
    modelSizeBytes?: number;
  };
  sa3Cli: {
    found: boolean;
    path?: string;
    installedModels?: Sa3ModelVariant[];
    modelsDir?: string;
    sizeBytes?: number;
    bgmModelsSizeBytes?: number;
    sfxModelSizeBytes?: number;
    totalModelsSizeBytes?: number;
  };
  museCli: { found: boolean; path?: string; version?: string; hasCookies?: boolean; sizeBytes?: number };
}

export interface Sa3InstallProgressEvent {
  phase:
    | 'checking'
    | 'downloading_binary'
    | 'extracting'
    | 'downloading_model'
    | 'completed'
    | 'failed'
    | 'cancelled';
  percent: number;
  message: string;
  variant?: Sa3ModelVariant;
}

export interface FfmpegInstallProgressEvent {
  phase: 'checking' | 'downloading' | 'extracting' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  message: string;
}

export interface WhisperInstallProgressEvent {
  phase: 'checking' | 'installing_binary' | 'downloading_model' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  message: string;
}

export interface SttFallbackNoticeEvent {
  from: 'gemini';
  to: 'whisper-local';
  reason: 'credit_or_quota';
  message: string;
}

export interface SttGenerateResult {
  words: SubtitleWord[];
  segments: SubtitleSegment[];
  providerUsed: 'gemini' | 'whisper-local';
  fallbackFromGemini?: boolean;
}

export interface MuseCliInstallProgressEvent {
  phase: 'checking' | 'installing_uv' | 'installing_cli' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  message: string;
}

export interface MediaFileMetadata {
  kind: 'image' | 'video';
  filePath: string;
  fileName: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  format: string;
  durationSec?: number;
  fps?: number;
  bitrateBps?: number;
  codec?: string;
  generationModel?: string;
}

export interface FlowJobEvent {
  projectId: string;
  provider?: WebAiProvider;
  stage: 'characters' | 'scenes' | 'videos' | 'bridge' | 'plan' | 'style-preview' | 'thumbnail' | 'idle';
  itemId?: string;
  status: 'running' | 'completed' | 'failed' | 'needs_user_action' | 'cancelled' | 'log' | 'preview';
  message: string;
  assetPath?: string;
  previewPath?: string;
  previewTs?: number;
  durationSec?: number;
  taskSpaceId?: number | null;
  flowProjectUrl?: string;
  museChatUrl?: string;
  museCliThreadId?: string;
  errorCode?: 'flow_activity_blocked';
}

export interface ExportProgressEvent {
  projectId: string;
  phase: 'preparing' | 'rendering' | 'encoding' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  message: string;
  outputPath?: string;
}

export interface UploadProgressEvent {
  projectId: string;
  phase: 'uploading_video' | 'uploading_thumbnail' | 'completed' | 'failed';
  percent: number;
  message: string;
  videoId?: string;
  watchUrl?: string;
  studioUrl?: string;
}
