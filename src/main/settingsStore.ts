import { app, safeStorage } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_FLOW_SELECTORS } from '../shared/presets';
import type {
  AppSettings,
  CustomArtStyle,
  CustomSubtitleStyle,
  FlowSelectorConfig,
  ThemeMode,
} from '../shared/types';

export interface YouTubeTokens {
  access_token?: string | null;
  refresh_token?: string | null;
  expiry_date?: number | null;
  token_type?: string | null;
  scope?: string;
}

interface StoredSettings {
  geminiApiKeyEnc?: string;
  planProvider: AppSettings['planProvider'];
  imageProvider: AppSettings['imageProvider'];
  videoProvider: AppSettings['videoProvider'];
  flowImageModel: AppSettings['flowImageModel'];
  flowVideoModel: AppSettings['flowVideoModel'];
  flowVideoResolution: AppSettings['flowVideoResolution'];
  flowVideoDurationSec: number;
  flowOutputCount: AppSettings['flowOutputCount'];
  flowPromptSafetySanitize: boolean;
  planningModel: AppSettings['planningModel'];
  ttsModel: AppSettings['ttsModel'];
  ttsVoice: string;
  autoFitVideoToTts: boolean;
  sttProvider: AppSettings['sttProvider'];
  bgmProvider: AppSettings['bgmProvider'];
  sa3Model: AppSettings['sa3Model'];
  customSa3Path: string;
  customFfmpegPath: string;
  customEgoBrowserPath: string;
  egoBrowserProfileId?: string;
  customWhisperPath: string;
  customMuseCliPath: string;
  museCliTempDir: string;
  projectsRootDir: string;
  managedToolsRootDir: string;
  youtubeClientId: string;
  youtubeClientSecretEnc?: string;
  youtubeTokensEnc?: string;
  youtubeConnectedChannel?: AppSettings['youtubeConnectedChannel'];
  flowSelectors: FlowSelectorConfig;
  customArtStyles: CustomArtStyle[];
  customSubtitleStyles?: CustomSubtitleStyle[];
  theme: ThemeMode;
}

function encryptSecret(plain: string): string {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = safeStorage.encryptString(plain);
      return `safe:${buf.toString('base64')}`;
    }
  } catch {
    // Fallback below
  }
  return `b64:${Buffer.from(plain, 'utf8').toString('base64')}`;
}

function decryptSecret(encoded?: string): string {
  if (!encoded) return '';
  if (encoded.startsWith('safe:')) {
    try {
      const buf = Buffer.from(encoded.slice(5), 'base64');
      return safeStorage.decryptString(buf);
    } catch {
      return '';
    }
  }
  if (encoded.startsWith('b64:')) {
    return Buffer.from(encoded.slice(4), 'base64').toString('utf8');
  }
  return encoded;
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
}

/** Upgrade legacy labs.google / pre-ProseMirror Flow selector configs to live flow.google.com defaults. */
export function sanitizeFlowSelectors(
  raw: Partial<FlowSelectorConfig> | undefined,
): FlowSelectorConfig {
  const merged: FlowSelectorConfig = {
    ...DEFAULT_FLOW_SELECTORS,
    ...(raw ?? {}),
  };

  if (merged.url.includes('labs.google/fx/tools/flow')) {
    merged.url = DEFAULT_FLOW_SELECTORS.url;
  }

  if (
    merged.newProjectButton.includes('a[href*="/project"]') ||
    merged.newProjectButton.includes(':has-text(')
  ) {
    merged.newProjectButton = DEFAULT_FLOW_SELECTORS.newProjectButton;
  }

  if (
    (!merged.promptTextarea.includes('.ProseMirror') &&
      merged.promptTextarea.trim() === 'textarea, [contenteditable="true"], [role="textbox"]') ||
    merged.promptTextarea.includes(':has-text(')
  ) {
    merged.promptTextarea = DEFAULT_FLOW_SELECTORS.promptTextarea;
  }

  if (
    merged.generateButton.trim() ===
      'button[aria-label*="Generate"], button[aria-label*="생성"], button[type="submit"]' ||
    merged.generateButton.includes(':has-text(')
  ) {
    merged.generateButton = DEFAULT_FLOW_SELECTORS.generateButton;
  }

  const selectorKeys: Array<Exclude<keyof FlowSelectorConfig, 'url'>> = [
    'newProjectButton',
    'promptTextarea',
    'generateButton',
    'uploadInput',
    'imageModeTab',
    'videoModeTab',
    'ingredientsModeTab',
    'downloadButton',
  ];
  for (const key of selectorKeys) {
    if (merged[key].includes(':has-text(')) {
      merged[key] = DEFAULT_FLOW_SELECTORS[key];
    }
  }

  return merged;
}

function sanitizeCustomArtStyles(raw: unknown): CustomArtStyle[] {
  if (!Array.isArray(raw)) return [];
  const defaultPreviewPrompt =
    'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky';
  const defaultGradient = 'from-indigo-500/30 via-fuchsia-500/20 to-cyan-500/30';
  const result: CustomArtStyle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<CustomArtStyle>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const prompt = typeof candidate.prompt === 'string' ? candidate.prompt.trim() : '';
    if (!id || !name || !prompt) continue;
    result.push({
      id,
      name,
      description:
        typeof candidate.description === 'string' && candidate.description.trim()
          ? candidate.description.trim()
          : '사용자 등록 화풍',
      accentGradient:
        typeof candidate.accentGradient === 'string' && candidate.accentGradient.trim()
          ? candidate.accentGradient.trim()
          : defaultGradient,
      prompt,
      previewScenePrompt:
        typeof candidate.previewScenePrompt === 'string' && candidate.previewScenePrompt.trim()
          ? candidate.previewScenePrompt.trim()
          : defaultPreviewPrompt,
    });
  }
  return result;
}

function sanitizeImageProvider(value: unknown): AppSettings['imageProvider'] {
  if (value === 'gemini-api' || value === 'browser-muse' || value === 'cli-muse') {
    return value;
  }
  return 'browser-flow';
}

function sanitizeVideoProvider(value: unknown): AppSettings['videoProvider'] {
  if (
    value === 'ken-burns-local' ||
    value === 'gemini-api' ||
    value === 'browser-muse' ||
    value === 'cli-muse'
  ) {
    return value;
  }
  return 'browser-flow';
}

export class SettingsStore {
  private filePath: string;
  private cache: StoredSettings | null = null;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'settings.json');
  }

  private getDefaultSettings(): StoredSettings {
    return {
      planProvider: 'browser-gemini',
      imageProvider: 'browser-flow',
      videoProvider: 'browser-flow',
      flowImageModel: 'Nano Banana 2.1',
      flowVideoModel: 'Veo 3.1 - Lite',
      flowVideoResolution: '360p',
      flowVideoDurationSec: 0,
      flowOutputCount: 1,
      flowPromptSafetySanitize: true,
      planningModel: 'gemini-4-hydrogen',
      ttsModel: 'gemini-3.8-flash-tts',
      ttsVoice: 'Kore',
      autoFitVideoToTts: false,
      sttProvider: 'gemini',
      bgmProvider: 'sa3-local',
      sa3Model: 'small-music',
      customSa3Path: '',
      customFfmpegPath: '',
      customEgoBrowserPath: '',
      egoBrowserProfileId: '',
      customWhisperPath: '',
      customMuseCliPath: '',
      museCliTempDir: '',
      projectsRootDir: path.join(app.getPath('documents'), 'IyagiSaemStudioProjects'),
      managedToolsRootDir: app.getPath('userData'),
      youtubeClientId: '',
      flowSelectors: { ...DEFAULT_FLOW_SELECTORS },
      customArtStyles: [],
      customSubtitleStyles: [],
      theme: 'dark',
    };
  }

  async loadRaw(): Promise<StoredSettings> {
    if (this.cache) return this.cache;
    const defaults = this.getDefaultSettings();
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(content) as Partial<StoredSettings>;
      this.cache = {
        ...defaults,
        ...parsed,
        imageProvider: sanitizeImageProvider(parsed.imageProvider),
        videoProvider: sanitizeVideoProvider(parsed.videoProvider),
        flowSelectors: sanitizeFlowSelectors(parsed.flowSelectors),
        customArtStyles: sanitizeCustomArtStyles(parsed.customArtStyles),
        customSubtitleStyles: Array.isArray(parsed.customSubtitleStyles)
          ? parsed.customSubtitleStyles
          : [],
      };
    } catch {
      this.cache = defaults;
    }
    return this.cache;
  }

  private async saveRaw(data: StoredSettings): Promise<void> {
    this.cache = data;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  async getPublicSettings(): Promise<AppSettings> {
    const raw = await this.loadRaw();
    const geminiKey = decryptSecret(raw.geminiApiKeyEnc) || process.env.GEMINI_API_KEY || '';
    const ytSecret = decryptSecret(raw.youtubeClientSecretEnc);
    const hasValidYtTokens = Boolean(decryptSecret(raw.youtubeTokensEnc));
    return {
      hasGeminiApiKey: Boolean(geminiKey),
      maskedGeminiApiKey: maskKey(geminiKey),
      planProvider: raw.planProvider,
      imageProvider: raw.imageProvider,
      videoProvider: raw.videoProvider,
      flowImageModel: raw.flowImageModel,
      flowVideoModel: raw.flowVideoModel,
      flowVideoResolution: raw.flowVideoResolution ?? '360p',
      flowVideoDurationSec: raw.flowVideoDurationSec ?? 0,
      flowOutputCount: raw.flowOutputCount,
      flowPromptSafetySanitize: raw.flowPromptSafetySanitize !== false,
      planningModel: raw.planningModel,
      ttsModel: raw.ttsModel,
      ttsVoice: raw.ttsVoice,
      autoFitVideoToTts: Boolean(raw.autoFitVideoToTts),
      sttProvider: raw.sttProvider,
      bgmProvider: raw.bgmProvider ?? 'sa3-local',
      sa3Model: raw.sa3Model ?? 'small-music',
      customSa3Path: raw.customSa3Path ?? '',
      customFfmpegPath: raw.customFfmpegPath,
      customEgoBrowserPath: raw.customEgoBrowserPath,
      egoBrowserProfileId: raw.egoBrowserProfileId ?? '',
      customWhisperPath: raw.customWhisperPath,
      customMuseCliPath: raw.customMuseCliPath ?? '',
      museCliTempDir: raw.museCliTempDir ?? '',
      projectsRootDir: raw.projectsRootDir,
      managedToolsRootDir: raw.managedToolsRootDir?.trim() || app.getPath('userData'),
      hasYoutubeClientConfig: Boolean(raw.youtubeClientId && ytSecret),
      youtubeClientId: raw.youtubeClientId,
      youtubeConnectedChannel:
        raw.youtubeClientId && ytSecret && hasValidYtTokens
          ? raw.youtubeConnectedChannel
          : undefined,
      flowSelectors: raw.flowSelectors,
      customArtStyles: raw.customArtStyles ?? [],
      customSubtitleStyles: raw.customSubtitleStyles ?? [],
      theme: raw.theme === 'light' ? 'light' : 'dark',
    };
  }

  async updateSettings(
    patch: Partial<Omit<AppSettings, 'hasGeminiApiKey' | 'maskedGeminiApiKey' | 'hasYoutubeClientConfig'>> & {
      geminiApiKey?: string;
      youtubeClientSecret?: string;
    },
  ): Promise<AppSettings> {
    const raw = await this.loadRaw();
    const next: StoredSettings = { ...raw };

    if (typeof patch.geminiApiKey === 'string') {
      next.geminiApiKeyEnc = patch.geminiApiKey.trim()
        ? encryptSecret(patch.geminiApiKey.trim())
        : undefined;
    }
    if (typeof patch.youtubeClientSecret === 'string') {
      next.youtubeClientSecretEnc = patch.youtubeClientSecret.trim()
        ? encryptSecret(patch.youtubeClientSecret.trim())
        : undefined;
    }
    if (patch.planProvider) next.planProvider = patch.planProvider;
    if (
      patch.imageProvider === 'browser-flow' ||
      patch.imageProvider === 'browser-muse' ||
      patch.imageProvider === 'cli-muse' ||
      patch.imageProvider === 'gemini-api'
    ) {
      next.imageProvider = patch.imageProvider;
    }
    if (
      patch.videoProvider === 'browser-flow' ||
      patch.videoProvider === 'browser-muse' ||
      patch.videoProvider === 'cli-muse' ||
      patch.videoProvider === 'ken-burns-local' ||
      patch.videoProvider === 'gemini-api'
    ) {
      next.videoProvider = patch.videoProvider;
    }
    if (patch.flowImageModel) next.flowImageModel = patch.flowImageModel;
    if (patch.flowVideoModel) next.flowVideoModel = patch.flowVideoModel;
    if (patch.flowVideoResolution === '360p' || patch.flowVideoResolution === '720p') {
      next.flowVideoResolution = patch.flowVideoResolution;
    }
    if (typeof patch.flowVideoDurationSec === 'number') {
      const rounded = Math.round(patch.flowVideoDurationSec);
      next.flowVideoDurationSec = rounded <= 0 ? 0 : Math.max(3, Math.min(15, rounded));
    }
    if (typeof patch.flowOutputCount === 'number') {
      const clamped = Math.max(1, Math.min(4, Math.round(patch.flowOutputCount)));
      next.flowOutputCount = (clamped === 1 || clamped === 2 || clamped === 3 || clamped === 4
        ? clamped
        : 1);
    }
    if (typeof patch.flowPromptSafetySanitize === 'boolean') {
      next.flowPromptSafetySanitize = patch.flowPromptSafetySanitize;
    }
    if (patch.planningModel) next.planningModel = patch.planningModel;
    if (patch.ttsModel) next.ttsModel = patch.ttsModel;
    if (patch.ttsVoice) next.ttsVoice = patch.ttsVoice;
    if (typeof patch.autoFitVideoToTts === 'boolean') {
      next.autoFitVideoToTts = patch.autoFitVideoToTts;
    }
    if (patch.sttProvider) next.sttProvider = patch.sttProvider;
    if (patch.bgmProvider === 'sa3-local' || patch.bgmProvider === 'gemini-lyria') {
      next.bgmProvider = patch.bgmProvider;
    }
    if (
      patch.sa3Model === 'medium' ||
      patch.sa3Model === 'small-music' ||
      patch.sa3Model === 'small-sfx'
    ) {
      next.sa3Model = patch.sa3Model;
    }
    if (typeof patch.customSa3Path === 'string') next.customSa3Path = patch.customSa3Path.trim();
    if (typeof patch.customFfmpegPath === 'string') next.customFfmpegPath = patch.customFfmpegPath.trim();
    if (typeof patch.customEgoBrowserPath === 'string') next.customEgoBrowserPath = patch.customEgoBrowserPath.trim();
    if (typeof patch.egoBrowserProfileId === 'string') next.egoBrowserProfileId = patch.egoBrowserProfileId.trim();
    if (typeof patch.customWhisperPath === 'string') next.customWhisperPath = patch.customWhisperPath.trim();
    if (typeof patch.customMuseCliPath === 'string') next.customMuseCliPath = patch.customMuseCliPath.trim();
    if (typeof patch.museCliTempDir === 'string') next.museCliTempDir = patch.museCliTempDir.trim();
    if (typeof patch.projectsRootDir === 'string' && patch.projectsRootDir.trim()) {
      next.projectsRootDir = patch.projectsRootDir.trim();
    }
    if (typeof patch.managedToolsRootDir === 'string' && patch.managedToolsRootDir.trim()) {
      next.managedToolsRootDir = patch.managedToolsRootDir.trim();
    }
    if (typeof patch.youtubeClientId === 'string') next.youtubeClientId = patch.youtubeClientId.trim();
    if (patch.flowSelectors) {
      next.flowSelectors = { ...raw.flowSelectors, ...patch.flowSelectors };
    }
    if (Array.isArray(patch.customArtStyles)) {
      next.customArtStyles = sanitizeCustomArtStyles(patch.customArtStyles);
    }
    if (Array.isArray(patch.customSubtitleStyles)) {
      next.customSubtitleStyles = patch.customSubtitleStyles;
    }
    if (patch.theme === 'light' || patch.theme === 'dark') {
      next.theme = patch.theme;
    }

    await this.saveRaw(next);
    return this.getPublicSettings();
  }

  async getGeminiApiKey(): Promise<string> {
    const raw = await this.loadRaw();
    return decryptSecret(raw.geminiApiKeyEnc) || process.env.GEMINI_API_KEY || '';
  }

  async getYouTubeCredentials(): Promise<{
    clientId: string;
    clientSecret: string;
    tokens?: YouTubeTokens;
  }> {
    const raw = await this.loadRaw();
    const tokensJson = decryptSecret(raw.youtubeTokensEnc);
    let tokens: YouTubeTokens | undefined;
    if (tokensJson) {
      try {
        tokens = JSON.parse(tokensJson) as YouTubeTokens;
      } catch {
        tokens = undefined;
      }
    }
    return {
      clientId: raw.youtubeClientId,
      clientSecret: decryptSecret(raw.youtubeClientSecretEnc),
      tokens,
    };
  }

  async setYouTubeAuth(
    tokens: YouTubeTokens | null,
    channel?: AppSettings['youtubeConnectedChannel'],
  ): Promise<void> {
    const raw = await this.loadRaw();
    const next: StoredSettings = {
      ...raw,
      youtubeTokensEnc: tokens ? encryptSecret(JSON.stringify(tokens)) : undefined,
      youtubeConnectedChannel: channel,
    };
    await this.saveRaw(next);
  }
}
