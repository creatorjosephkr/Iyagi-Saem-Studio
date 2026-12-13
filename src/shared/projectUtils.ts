import type { ProjectData, VideoFormat } from './types';

export const DEFAULT_SEC_PER_SCENE: Record<VideoFormat, number> = {
  shorts: 6,
  longform: 8,
};

export const MIN_PLAN_DURATION_SEC = 5;
export const MAX_PLAN_DURATION_SEC = 900;
export const MIN_SCENE_COUNT = 1;
export const MAX_SCENE_COUNT = 50;
export const MIN_SEC_PER_SCENE = 4;
export const MAX_SEC_PER_SCENE = 15;
export const FREE_ACCOUNT_DEFAULT_SCENE_COUNT = 4;

/**
 * Determine the target seconds per scene: preserve the project's existing
 * per-scene pace when both previous scene count and duration are set, clamped
 * to an Omni-friendly range (`4 ~ 15`s), otherwise fall back to format default.
 */
export function resolveSecPerScene(
  format: VideoFormat,
  prevSceneCount?: number,
  prevDurationSec?: number,
): number {
  if (
    typeof prevSceneCount === 'number' &&
    prevSceneCount > 0 &&
    typeof prevDurationSec === 'number' &&
    prevDurationSec > 0
  ) {
    const rounded = Math.round(prevDurationSec / prevSceneCount);
    return Math.max(MIN_SEC_PER_SCENE, Math.min(MAX_SEC_PER_SCENE, rounded));
  }
  return DEFAULT_SEC_PER_SCENE[format];
}

/**
 * Compute total plan duration (in seconds) for `sceneCount`, clamped to
 * `MIN_PLAN_DURATION_SEC ~ MAX_PLAN_DURATION_SEC`.
 */
export function computeDurationForSceneCount(
  sceneCount: number,
  format: VideoFormat,
  prevSceneCount?: number,
  prevDurationSec?: number,
): number {
  const clampedScenes = Math.max(
    MIN_SCENE_COUNT,
    Math.min(MAX_SCENE_COUNT, Math.round(sceneCount)),
  );
  const secPerScene = resolveSecPerScene(format, prevSceneCount, prevDurationSec);
  return Math.max(
    MIN_PLAN_DURATION_SEC,
    Math.min(MAX_PLAN_DURATION_SEC, clampedScenes * secPerScene),
  );
}

/**
 * Return a copy of `project` with a trimmed `name`, syncing untouched title
 * fields (`plan.selectedTitle`, `plan.youtubeMeta.title`, `upload.title`) that
 * still match the previous project name.
 */
export function applyProjectRename(project: ProjectData, newName: string): ProjectData {
  const trimmed = newName.trim();
  if (!trimmed) {
    throw new Error('프로젝트 이름을 입력해주세요.');
  }
  const prevName = project.name;
  return {
    ...project,
    name: trimmed,
    plan: {
      ...project.plan,
      selectedTitle:
        project.plan.selectedTitle === prevName ? trimmed : project.plan.selectedTitle,
      youtubeMeta: {
        ...project.plan.youtubeMeta,
        title:
          project.plan.youtubeMeta.title === prevName
            ? trimmed
            : project.plan.youtubeMeta.title,
      },
    },
    upload: {
      ...project.upload,
      title: project.upload.title === prevName ? trimmed : project.upload.title,
    },
  };
}

/**
 * Build an English/multilingual BGM generation prompt tailored to the project's
 * video context, selected style preset, optional user custom prompt, and duration.
 */
export function buildVideoMatchedBgmPrompt(params: {
  topic?: string;
  tone?: string;
  sceneMoods?: string[];
  format?: VideoFormat;
  presetPrompt?: string;
  customPrompt?: string;
  durationSec: number;
}): string {
  const dur = Math.max(5, Math.min(300, Math.round(params.durationSec || 30)));
  const uniqueMoods = Array.from(
    new Set((params.sceneMoods ?? []).map((m) => m.trim()).filter(Boolean)),
  ).slice(0, 4);

  const custom = params.customPrompt?.trim();
  if (custom) {
    const hasVocalHint = /vocal|lyric|sing|가사|보컬|노래/i.test(custom);
    const parts = [custom];
    if (!hasVocalHint) {
      parts.push('Instrumental background music only, no vocals.');
    }
    parts.push(`Target duration: ${dur} seconds.`);
    return parts.join(' ');
  }

  const preset = params.presetPrompt?.trim();
  if (preset) {
    const parts = [preset];
    if (uniqueMoods.length > 0) {
      parts.push(`Video mood context: ${uniqueMoods.join(', ')}.`);
    }
    parts.push(`Target duration: ${dur} seconds.`);
    return parts.join(' ');
  }

  const formatLabel =
    params.format === 'shorts' ? 'fast-paced YouTube Shorts' : 'engaging YouTube video';
  const contextParts = [
    uniqueMoods.length > 0 ? `Mood: ${uniqueMoods.join(', ')}` : '',
    params.tone?.trim() ? `Tone: ${params.tone.trim()}` : '',
    params.topic?.trim() ? `Theme: ${params.topic.trim()}` : '',
  ].filter(Boolean);

  const contextSentence = contextParts.length > 0 ? `${contextParts.join('. ')}. ` : '';
  return `Background music for a ${formatLabel}. ${contextSentence}Balanced arrangement that supports narration cleanly without overpowering speech. Instrumental background music only, no vocals, smooth ending. Target duration: ${dur} seconds.`;
}

/**
 * Resolve thumbnail target aspect ratio: honor an explicit `9:16` or `16:9`
 * written in the user's prompt first, otherwise fall back to the project format.
 */
export function resolveThumbnailAspectRatio(
  prompt: string,
  format: VideoFormat,
): '9:16' | '16:9' {
  if (/(?:^|\D)9\s*:\s*16(?:\D|$)/.test(prompt)) return '9:16';
  if (/(?:^|\D)16\s*:\s*9(?:\D|$)/.test(prompt)) return '16:9';
  return format === 'shorts' ? '9:16' : '16:9';
}

/**
 * Build a clean sound-effect generation prompt for local SA3 (`small-sfx`).
 */
export function buildSfxPrompt(params: {
  presetPrompt?: string;
  customPrompt?: string;
  durationSec: number;
}): string {
  const dur = Math.max(1, Math.min(30, Math.round(params.durationSec || 3)));
  const custom = params.customPrompt?.trim();
  if (custom) {
    return `${custom}. High-quality isolated sound effect, clean foley audio, no background music, no speech. Target duration: ${dur} seconds.`;
  }
  const preset = params.presetPrompt?.trim();
  if (preset) {
    return `${preset}. Target duration: ${dur} seconds.`;
  }
  return `Clean studio sound effect, crisp foley audio, no music, no speech. Target duration: ${dur} seconds.`;
}

/**
 * Estimate Korean TTS playback duration in seconds (~4.0 non-space characters/sec + punctuation pauses).
 */
export function estimateKoreanTtsDurationSec(text: string): number {
  const nonSpaceLen = text.replace(/\s+/g, '').length;
  if (nonSpaceLen === 0) return 0;
  const pauseCount = (text.match(/[,.!?…·]/g) || []).length;
  return Number((nonSpaceLen / 4.0 + pauseCount * 0.2).toFixed(1));
}

/**
 * Recommended non-space Korean character count range for a scene of `durationSec` seconds.
 */
export function recommendedKoreanNarrationChars(durationSec: number): { min: number; max: number } {
  const safeDur = Math.max(2, durationSec || 4);
  return {
    min: Math.max(6, Math.round(safeDur * 3.1)),
    max: Math.max(10, Math.round(safeDur * 3.8)),
  };
}

/**
 * Sanitize a human-readable label into a filesystem-safe filename segment.
 */
export function sanitizeFilenameSegment(raw: string, maxLen = 20): string {
  return raw
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

/**
 * Build a descriptive filename including purpose, zero-padded number, and label
 * so generated/imported assets are easy to distinguish in Flow and project folders.
 */
const MODEL_TAG_LABELS: Record<string, string> = {
  'flow-nano-banana-3': 'Google Flow (Nano Banana 3)',
  'flow-nano-banana-2.1': 'Google Flow (Nano Banana 2.1)',
  'flow-nano-banana-pro': 'Google Flow (Nano Banana Pro)',
  'flow-nano-banana-2-lite': 'Google Flow (Nano Banana 2 Lite)',
  'flow-omni-1.2-flash': 'Google Flow (Omni 1.2 Flash)',
  'flow-veo-3.1-lite': 'Google Flow (Veo 3.1 - Lite)',
  'flow-web': 'Google Flow',
  'muse-ai': 'Muse AI (브라우저)',
  'muse-cli': 'Muse CLI',
  'gemini-imagen': 'Gemini API (Imagen)',
  'gemini-veo': 'Gemini API (Veo)',
  'local-ken-burns': '모션그래픽 (로컬)',
};

export function buildGenerationModelTag(
  mode: 'image' | 'video',
  provider: string,
  flowModel?: string,
): string {
  const normFlow = flowModel
    ? flowModel
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9.]+/g, '-')
        .replace(/^-+|-+$/g, '')
    : '';
  if (mode === 'image') {
    if (provider === 'browser-flow') {
      return normFlow ? `flow-${normFlow}` : 'flow-nano-banana-2.1';
    }
    if (provider === 'browser-muse') return 'muse-ai';
    if (provider === 'cli-muse') return 'muse-cli';
    if (provider === 'gemini-api') return 'gemini-imagen';
    return provider;
  }
  if (provider === 'browser-flow') {
    return normFlow ? `flow-${normFlow}` : 'flow-omni-1.2-flash';
  }
  if (provider === 'browser-muse') return 'muse-ai';
  if (provider === 'cli-muse') return 'muse-cli';
  if (provider === 'ken-burns-local') return 'local-ken-burns';
  if (provider === 'gemini-api') return 'gemini-veo';
  return provider;
}

export function extractGenerationModelFromPath(filePath: string): string | null {
  const base = filePath.split(/[\\/]/).pop() || filePath;
  const noExt = base.replace(/\.[^.]+$/, '');
  const match = noExt.match(/__m-([a-z0-9._-]+)$/i);
  if (!match) return null;
  const tag = match[1].toLowerCase();
  return MODEL_TAG_LABELS[tag] ?? match[1];
}

export function buildAssetFilename(params: {
  kind: 'character' | 'scene_image' | 'scene_video' | 'bridge_video' | 'thumbnail';
  index?: number;
  label?: string;
  ext: 'png' | 'mp4';
  timestamp?: number;
  modelTag?: string;
}): string {
  const ts = params.timestamp ?? Date.now();
  const pad2 =
    typeof params.index === 'number' && params.index > 0
      ? String(Math.floor(params.index)).padStart(2, '0')
      : '';
  const slug = params.label ? sanitizeFilenameSegment(params.label) : '';
  const safeModelTag = params.modelTag
    ? params.modelTag
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
    : '';
  const modelSuffix = safeModelTag ? `__m-${safeModelTag}` : '';

  switch (params.kind) {
    case 'character':
      return ['char', pad2, slug, String(ts)].filter(Boolean).join('_') + `${modelSuffix}.${params.ext}`;
    case 'scene_image':
      return ['scene', pad2, 'img', slug, String(ts)].filter(Boolean).join('_') + `${modelSuffix}.${params.ext}`;
    case 'scene_video':
      return ['scene', pad2, 'vid', slug, String(ts)].filter(Boolean).join('_') + `${modelSuffix}.${params.ext}`;
    case 'bridge_video':
      return ['bridge', pad2, slug, String(ts)].filter(Boolean).join('_') + `${modelSuffix}.${params.ext}`;
    case 'thumbnail':
      return ['thumb', slug, String(ts)].filter(Boolean).join('_') + `${modelSuffix}.${params.ext}`;
  }
}
