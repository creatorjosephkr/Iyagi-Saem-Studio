import { NARRATION_LANGUAGE_OPTIONS } from './presets';
import type {
  CharacterSheet,
  ConsistencyAssetCategory,
  ContentPlan,
  NarrationStyle,
  ProjectData,
  ScenePlan,
  VideoFormat,
} from './types';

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

export function getConsistencyAssetCategory(
  item?: Pick<CharacterSheet, 'category'> | null,
): ConsistencyAssetCategory {
  if (item?.category === 'location' || item?.category === 'prop') {
    return item.category;
  }
  return 'character';
}

export function getConsistencyAssetLabel(category?: ConsistencyAssetCategory): string {
  switch (category) {
    case 'location':
      return '공간';
    case 'prop':
      return '소품';
    case 'character':
    default:
      return '캐릭터';
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replace an old art style inside a single visual/image prompt with `nextArtStyle`.
 * Handles verbatim matches of `prevArtStyle`, known preset prompts, or previously
 * injected `Art style: ...` prefixes; falls back to prepending `Art style: <next>.`.
 */
export function replaceArtStyleInPrompt(
  prompt: string,
  prevArtStyle: string,
  nextArtStyle: string,
  knownPresetPrompts: string[] = [],
): string {
  const trimmedPrompt = prompt.trim();
  const next = nextArtStyle.trim();
  if (!trimmedPrompt || !next) return prompt;

  const prev = prevArtStyle.trim();
  if (prev && prev.toLowerCase() === next.toLowerCase()) {
    return prompt;
  }

  // 1) If prompt already has a standardized `Art style: ... .` prefix, replace it directly.
  const prefixMatch = /^Art style:\s*[^\n.]+\.?\s*/i.exec(trimmedPrompt);
  if (prefixMatch) {
    const rest = trimmedPrompt.slice(prefixMatch[0].length).trim();
    return rest ? `Art style: ${next}. ${rest}` : `Art style: ${next}.`;
  }

  // 2) Try exact (case-insensitive) replacement of prevArtStyle or any known preset prompt.
  const candidates = Array.from(
    new Set(
      [prev, ...knownPresetPrompts]
        .map((s) => s.trim())
        .filter((s) => s.length >= 6 && s.toLowerCase() !== next.toLowerCase()),
    ),
  ).sort((a, b) => b.length - a.length);

  for (const candidate of candidates) {
    const re = new RegExp(escapeRegExp(candidate), 'gi');
    if (re.test(trimmedPrompt)) {
      return trimmedPrompt.replace(re, next);
    }
  }

  // 3) If nextArtStyle is already present, leave as is.
  if (trimmedPrompt.toLowerCase().includes(next.toLowerCase())) {
    return trimmedPrompt;
  }

  // 4) Otherwise prepend an explicit Art style directive so the new style overrides the old one.
  return `Art style: ${next}. ${trimmedPrompt}`;
}

/**
 * Propagate an art style change across an existing ContentPlan (assets, scenes, thumbnail).
 */
export function applyArtStyleChangeToPlan(
  plan: ContentPlan,
  nextArtStyle: string,
  knownPresetPrompts: string[] = [],
  prevArtStyleOverride?: string,
): ContentPlan {
  const prevStyle = prevArtStyleOverride ?? plan.artStyle;
  const trimmedNext = nextArtStyle.trim();
  if (!trimmedNext) {
    return { ...plan, artStyle: nextArtStyle };
  }

  return {
    ...plan,
    artStyle: nextArtStyle,
    characters: plan.characters.map((c) => ({
      ...c,
      visualPrompt: replaceArtStyleInPrompt(
        c.visualPrompt,
        prevStyle,
        trimmedNext,
        knownPresetPrompts,
      ),
    })),
    scenes: plan.scenes.map((sc) => ({
      ...sc,
      imagePrompt: replaceArtStyleInPrompt(
        sc.imagePrompt,
        prevStyle,
        trimmedNext,
        knownPresetPrompts,
      ),
    })),
    thumbnailPlan: {
      ...plan.thumbnailPlan,
      visualPrompt: replaceArtStyleInPrompt(
        plan.thumbnailPlan.visualPrompt,
        prevStyle,
        trimmedNext,
        knownPresetPrompts,
      ),
    },
  };
}

/**
 * Ensure the active project artStyle is present in an image prompt at generation time.
 */
export function applyArtStyleToImagePrompt(prompt: string, artStyle?: string): string {
  const base = prompt.trim();
  const style = (artStyle || '').trim();
  if (!style) return base;
  if (!base) return `Art style: ${style}.`;
  if (base.toLowerCase().includes(style.toLowerCase())) {
    return base;
  }
  return `Art style: ${style}. ${base}`;
}

/**
 * Ensure character and prop consistency asset prompts enforce a backgroundless
 * multi-angle / expression / pose reference sheet layout at generation time.
 */
export function applyConsistencyAssetSheetPrompt(
  prompt: string,
  category: ConsistencyAssetCategory,
): string {
  const base = prompt.trim();
  if (!base) return base;
  if (category === 'character') {
    const hasSheetCue =
      /no background|plain white background|solid white background|transparent background/i.test(
        base,
      ) && /multiple angles|turnaround|expressions|poses/i.test(base);
    if (hasSheetCue) return base;
    return `${base}. Character turnaround reference sheet showing only the single character from multiple angles (front, side, three-quarter, back views) with varied facial expressions and poses, isolated on a completely plain solid white background, no background, no scenery, no environment.`;
  }
  if (category === 'prop') {
    const hasSheetCue =
      /no background|plain white background|solid white background|transparent background/i.test(
        base,
      ) && /multiple angles|turnaround|views/i.test(base);
    if (hasSheetCue) return base;
    return `${base}. Isolated prop design reference sheet showing only the object from multiple angles (front, side, three-quarter, top and close-up detail views), completely plain solid white background, no background, no scenery, no people, no hands.`;
  }
  return base;
}

/**
 * Combine an image prompt with a user's regeneration revision instruction.
 */
export function applyRevisionToImagePrompt(
  basePrompt: string,
  revisionInstruction?: string,
  hasCurrentImageRef = false,
): string {
  const base = basePrompt.trim();
  const rev = (revisionInstruction || '').trim();
  if (!rev) return base;
  if (hasCurrentImageRef) {
    return `Based on the attached current reference image, strictly apply the following revision while preserving overall composition, identity, and art style: ${rev}. Base description: ${base}`;
  }
  return `${base}. Important revision to apply: ${rev}.`;
}

/**
 * Resolve the effective narration style for a scene (scene override > plan default > 'voiceover').
 */
export function resolveSceneNarrationStyle(
  scene: Pick<ScenePlan, 'narrationStyle'>,
  plan?: Pick<ContentPlan, 'narrationStyle'>,
): NarrationStyle {
  return scene.narrationStyle ?? plan?.narrationStyle ?? 'voiceover';
}

/**
 * Build the final video generation prompt for a scene, respecting its narration style:
 * - 'dialogue' (in-video character speech): ensure spoken dialogue is included in the video prompt.
 * - 'voiceover' (explanatory TTS narration) or narration disabled: never inject narration into video prompt.
 */
export function buildEffectiveVideoPrompt(
  scene: Pick<ScenePlan, 'videoPrompt' | 'imagePrompt' | 'title' | 'cameraMovement' | 'narration' | 'narrationStyle'>,
  plan?: Pick<ContentPlan, 'includeNarration' | 'narrationStyle' | 'narrationLanguage'>,
  options?: { includeCamera?: boolean },
): string {
  const basePrompt = (scene.videoPrompt || scene.imagePrompt || scene.title || '').trim();
  const includeCamera = options?.includeCamera !== false;
  const cameraSuffix =
    includeCamera && scene.cameraMovement?.trim()
      ? `${basePrompt.endsWith('.') ? '' : '.'} Camera: ${scene.cameraMovement.trim()}.`
      : '';
  let result = `${basePrompt}${cameraSuffix}`.trim();

  const includeNarration = plan?.includeNarration !== false;
  const style = resolveSceneNarrationStyle(scene, plan);
  const dialogue = (scene.narration || '').trim();

  if (includeNarration && style === 'dialogue' && dialogue) {
    const normalizeForMatch = (s: string) => s.replace(/\s+/g, ' ').trim();
    const normalizedBase = normalizeForMatch(basePrompt);
    const normalizedDialogue = normalizeForMatch(dialogue);
    if (!normalizedBase.includes(normalizedDialogue)) {
      const langMeta =
        NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === (plan?.narrationLanguage ?? 'ko')) ??
        NARRATION_LANGUAGE_OPTIONS[0];
      const sep = result && !/[.!?]$/.test(result) ? '.' : '';
      result = `${result}${sep} The on-screen character speaks naturally in ${langMeta.promptName} with matching lip-sync and facial expression: "${dialogue}".`.trim();
    }
  }

  return result;
}
