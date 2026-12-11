import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { buildSubtitlesFromWords } from '../../shared/timelineUtils';
import type {
  ContentPlan,
  SubtitlePresetId,
  SubtitleSegment,
  SubtitleWord,
  VideoFormat,
} from '../../shared/types';

export interface PlanGenerationInput {
  topic: string;
  format: VideoFormat;
  targetDurationSec: number;
  tone: string;
  artStyle: string;
  sceneCount?: number;
}

const PLAN_JSON_SCHEMA = {
  type: 'object',
  required: [
    'titleCandidates',
    'selectedTitle',
    'hook',
    'summary',
    'characters',
    'scenes',
    'thumbnailPlan',
    'youtubeMeta',
  ],
  properties: {
    titleCandidates: { type: 'array', items: { type: 'string' } },
    selectedTitle: { type: 'string' },
    tone: { type: 'string' },
    hook: { type: 'string' },
    summary: { type: 'string' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'name', 'description', 'visualPrompt'],
        properties: {
          key: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          visualPrompt: { type: 'string' },
        },
      },
    },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'title',
          'narration',
          'cameraMovement',
          'durationSec',
          'characterKeys',
          'imagePrompt',
          'videoPrompt',
          'bgmMood',
        ],
        properties: {
          title: { type: 'string' },
          narration: { type: 'string' },
          cameraMovement: { type: 'string' },
          durationSec: { type: 'number' },
          characterKeys: { type: 'array', items: { type: 'string' } },
          imagePrompt: { type: 'string' },
          videoPrompt: { type: 'string' },
          bgmMood: { type: 'string' },
        },
      },
    },
    thumbnailPlan: {
      type: 'object',
      required: ['copyText', 'subText', 'visualPrompt'],
      properties: {
        copyText: { type: 'string' },
        subText: { type: 'string' },
        visualPrompt: { type: 'string' },
      },
    },
    youtubeMeta: {
      type: 'object',
      required: ['title', 'description', 'tags', 'categoryId'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        categoryId: { type: 'string' },
      },
    },
  },
};

export async function testGeminiApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) {
    return { ok: false, message: 'API 키를 입력해주세요.' };
  }
  try {
    const client = new GoogleGenAI({ apiKey });
    const res = await client.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: 'Reply with OK',
    });
    const text = res.output_text || 'OK';
    return { ok: true, message: `연결 성공 (${text.slice(0, 30)})` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function generateContentPlan(
  apiKey: string,
  model: string,
  params: PlanGenerationInput,
): Promise<ContentPlan> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다. 설정에서 API 키를 입력해주세요.');
  }

  const client = new GoogleGenAI({ apiKey });
  const isShorts = params.format === 'shorts';
  const hasExplicitSceneCount = typeof params.sceneCount === 'number' && params.sceneCount > 0;
  const suggestedScenes =
    params.sceneCount ?? (isShorts ? Math.max(4, Math.min(8, Math.round(params.targetDurationSec / 6))) : 8);
  const avgSceneSec = Math.max(3, Math.min(15, Math.round(params.targetDurationSec / suggestedScenes)));

  const systemInstruction = [
    'You are an expert Korean YouTube Producer and AI Film Director specializing in Google Flow (Imagen + Veo).',
    'Write all Korean user-facing copy (titles, hook, summary, character descriptions, narration, YouTube metadata, thumbnail text) in engaging, natural Korean.',
    'Write all visualPrompt, imagePrompt, videoPrompt, and thumbnailPlan.visualPrompt in detailed, production-ready English optimized for Google Flow.',
    'Ensure character sheet visualPrompts specify clean full-body/portrait turnaround sheet style on a neutral background with consistent outfit, hair, and art style.',
    isShorts
      ? 'Format is YouTube Shorts (9:16 vertical, fast pacing, strong 2-second hook, punchy Korean narration).'
      : 'Format is YouTube Long-form (16:9 widescreen, structured storytelling with clear pacing).',
  ].join(' ');

  const hasCustomTone = Boolean(params.tone?.trim());
  const prompt = `
주제: ${params.topic}
포맷: ${isShorts ? '유튜브 쇼츠 (9:16 세로)' : '유튜브 롱폼 (16:9 가로)'}
목표 총 길이: 약 ${params.targetDurationSec}초
원하는 장면 수: ${
    hasExplicitSceneCount
      ? `정확히 ${suggestedScenes}개 (장면당 평균 약 ${avgSceneSec}초, 합계 약 ${params.targetDurationSec}초가 되도록 각 장면의 durationSec 배분)`
      : `${suggestedScenes}개 내외 (각 장면은 4~8초 분량)`
  }
톤앤매너: ${hasCustomTone ? params.tone.trim() : '자동 설정 (주제에 가장 잘 어울리는 톤앤매너를 직접 정해 tone 필드에 한국어로 작성하고 전체 대본·연출에 일관되게 반영하세요)'}
화풍/비주얼 스타일: ${params.artStyle}

요구사항:
1. characters: 최소 1~3명의 핵심 캐릭터. 각 캐릭터의 visualPrompt는 Google Flow에서 캐릭터 시트 이미지를 생성할 수 있는 영문 프롬프트로 작성하고, aspect ratio ${isShorts ? '9:16' : '16:9'} 및 "${params.artStyle}" 화풍을 포함하세요.
2. scenes: ${hasExplicitSceneCount ? `정확히 ${suggestedScenes}개` : `${suggestedScenes}개`} 장면. 각 장면의 characterKeys에는 해당 장면에 등장하는 캐릭터의 key를 넣으세요. narration은 한국어 내레이션/대사, imagePrompt는 해당 장면 키프레임 이미지 생성용 영문 프롬프트, videoPrompt는 Google Flow Frames-to-Video용 카메라 모션/행동 영문 프롬프트로 작성하세요.
   - 중요(음성·영상 길이 일치): 각 장면의 narration은 해당 장면의 durationSec 안에 ~0.3초 여유를 두고 자연스럽게 읽히는 분량으로 작성하세요 (한국어 공백 제외 초당 약 3.1~3.8자 기준: durationSec × 3.1 ~ durationSec × 3.8자, 예: 5초 장면이면 공백 제외 16~19자 내외의 간결한 한 문장). narration의 TTS 재생 시간이 durationSec를 넘지 않도록 조절하세요.
3. thumbnailPlan: 클릭률 높은 한국어 썸네일 메인 카피(copyText, 12자 이내), 서브 카피(subText), 썸네일 배경 이미지 영문 프롬프트(visualPrompt).
4. youtubeMeta: 유튜브 업로드용 제목, 설명(해시태그 포함), 태그 배열(5~10개), 카테고리 ID(예: "24", "27", "28", "1").
`;

  const interaction = await client.interactions.create({
    model: model || 'gemini-4-hydrogen',
    system_instruction: systemInstruction,
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: PLAN_JSON_SCHEMA,
    },
  });

  const rawText = interaction.output_text;
  if (!rawText) {
    throw new Error('Gemini API로부터 기획 JSON 응답을 받지 못했습니다.');
  }

  return parsePlanJsonFromText(rawText, params);
}

export function extractJsonObjectFromText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

export function parsePlanJsonFromText(rawText: string, params: PlanGenerationInput): ContentPlan {
  const jsonText = extractJsonObjectFromText(rawText);
  const parsed = JSON.parse(jsonText) as {
    titleCandidates?: string[];
    selectedTitle?: string;
    tone?: string;
    hook?: string;
    summary?: string;
    characters?: Array<{
      key?: string;
      name?: string;
      description?: string;
      visualPrompt?: string;
    }>;
    scenes?: Array<{
      title?: string;
      narration?: string;
      cameraMovement?: string;
      durationSec?: number;
      characterKeys?: string[];
      imagePrompt?: string;
      videoPrompt?: string;
      bgmMood?: string;
    }>;
    thumbnailPlan?: Partial<ContentPlan['thumbnailPlan']>;
    youtubeMeta?: Partial<ContentPlan['youtubeMeta']>;
  };

  const isShorts = params.format === 'shorts';
  const keyToId = new Map<string, string>();
  const characters = (parsed.characters || []).map((c, idx) => {
    const id = uuidv4();
    const key = c.key || `char_${idx + 1}`;
    keyToId.set(key, id);
    return {
      id,
      name: c.name || `주인공 ${idx + 1}`,
      description: c.description || '',
      visualPrompt: c.visualPrompt || `${params.artStyle}, character portrait`,
      status: 'pending' as const,
    };
  });

  const fallbackSceneSec =
    params.sceneCount && params.sceneCount > 0
      ? Math.max(3, Math.min(15, Math.round(params.targetDurationSec / params.sceneCount)))
      : 5;

  const scenes = (parsed.scenes || []).map((s, idx) => ({
    id: uuidv4(),
    index: idx + 1,
    title: s.title || `장면 ${idx + 1}`,
    narration: s.narration || '',
    cameraMovement: s.cameraMovement || 'Gentle slow zoom in',
    durationSec: Math.max(3, Math.min(15, Math.round(s.durationSec || fallbackSceneSec))),
    characterIds: (s.characterKeys || [])
      .map((k) => keyToId.get(k))
      .filter((id): id is string => Boolean(id)),
    imagePrompt: s.imagePrompt || `${params.artStyle}, scene ${idx + 1}`,
    videoPrompt: s.videoPrompt || 'Gentle natural movement and slow camera push-in',
    bgmMood: s.bgmMood || 'Warm acoustic',
    imageStatus: 'pending' as const,
    videoStatus: 'pending' as const,
  }));

  const selectedTitle = parsed.selectedTitle || parsed.titleCandidates?.[0] || params.topic;

  return {
    topic: params.topic,
    format: params.format,
    targetDurationSec: params.targetDurationSec,
    ...(params.sceneCount !== undefined ? { targetSceneCount: params.sceneCount } : {}),
    tone: params.tone?.trim() || parsed.tone?.trim() || '',
    artStyle: params.artStyle,
    titleCandidates:
      parsed.titleCandidates && parsed.titleCandidates.length > 0
        ? parsed.titleCandidates
        : [selectedTitle],
    selectedTitle,
    hook: parsed.hook || '',
    summary: parsed.summary || '',
    characters,
    scenes,
    thumbnailPlan: {
      copyText: parsed.thumbnailPlan?.copyText || selectedTitle,
      subText: parsed.thumbnailPlan?.subText || '',
      visualPrompt:
        parsed.thumbnailPlan?.visualPrompt ||
        `${params.artStyle}, dramatic YouTube thumbnail background for ${params.topic}`,
    },
    youtubeMeta: {
      title: parsed.youtubeMeta?.title || selectedTitle,
      description: parsed.youtubeMeta?.description || parsed.summary || params.topic,
      tags:
        parsed.youtubeMeta?.tags && parsed.youtubeMeta.tags.length > 0
          ? parsed.youtubeMeta.tags
          : isShorts
            ? ['Shorts', '유튜브쇼츠']
            : ['유튜브'],
      categoryId: parsed.youtubeMeta?.categoryId || '24',
    },
  };
}

export async function generateTtsAudio(
  apiKey: string,
  model: string,
  options: {
    text: string;
    voice: string;
    style?: string;
    outputPath: string;
  },
): Promise<{ audioPath: string }> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }
  if (!options.text.trim()) {
    throw new Error('TTS로 변환할 대사/내레이션 텍스트가 비어 있습니다.');
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const interaction = await client.interactions.create({
    model: model || 'gemini-3.8-flash-tts',
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: options.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: options.style || 'clear, natural and engaging Korean narration',
              },
            ],
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ voice: options.voice || 'Kore' }],
    },
  });

  const base64Audio = interaction.output_audio?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS로부터 오디오 데이터를 받지 못했습니다.');
  }

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, Buffer.from(base64Audio, 'base64'));
  return { audioPath: options.outputPath };
}

export async function transcribeAudioWithGemini(
  apiKey: string,
  audioPath: string,
  format: VideoFormat,
  presetId: SubtitlePresetId,
): Promise<{ words: SubtitleWord[]; segments: SubtitleSegment[] }> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const ext = path.extname(audioPath).toLowerCase();
  const mimeType = ext === '.mp3' ? 'audio/mp3' : ext === '.m4a' ? 'audio/mp4' : 'audio/wav';
  const audioBuffer = await fs.readFile(audioPath);

  let audioInput: { type: 'audio'; uri?: string; data?: string; mime_type: string };
  if (audioBuffer.byteLength < 8 * 1024 * 1024) {
    audioInput = {
      type: 'audio',
      data: audioBuffer.toString('base64'),
      mime_type: mimeType,
    };
  } else {
    const uploaded = await client.files.upload({
      file: audioPath,
      config: { mimeType },
    });
    audioInput = {
      type: 'audio',
      uri: uploaded.uri,
      mime_type: uploaded.mimeType || mimeType,
    };
  }

  const sttSchema = {
    type: 'object',
    required: ['words'],
    properties: {
      words: {
        type: 'array',
        items: {
          type: 'object',
          required: ['word', 'startSec', 'endSec'],
          properties: {
            word: { type: 'string' },
            startSec: { type: 'number' },
            endSec: { type: 'number' },
          },
        },
      },
    },
  };

  const interaction = await client.interactions.create({
    model: 'gemini-4-hydrogen',
    input: [
      {
        type: 'text',
        text: 'Transcribe all spoken speech in this audio accurately in its spoken language (Korean or English) and return word-level timestamps in seconds (startSec, endSec) as JSON. If there is no speech, return {"words": []}.',
      },
      audioInput,
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: sttSchema,
    },
  });

  const text = interaction.output_text;
  if (!text) {
    return { words: [], segments: [] };
  }

  const parsed = JSON.parse(text) as { words?: SubtitleWord[] };
  const words = (parsed.words || []).filter((w) => w.word && w.word.trim().length > 0);
  const segments = buildSubtitlesFromWords(words, format, presetId, uuidv4);
  return { words, segments };
}

async function callGeminiImageGeneration(
  apiKey: string,
  prompt: string,
  aspectRatio: '9:16' | '16:9',
  outputPath: string,
  errorLabel: string,
): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const interaction = await client.interactions.create({
    model: 'gemini-nano-banana-2.1',
    input: prompt,
    response_format: {
      type: 'image',
      aspect_ratio: aspectRatio,
    },
  });

  const imgData = interaction.output_image?.data;
  if (!imgData) {
    throw new Error(errorLabel);
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, Buffer.from(imgData, 'base64'));
  return outputPath;
}

export async function generateThumbnailBaseImage(
  apiKey: string,
  prompt: string,
  format: VideoFormat,
  outputPath: string,
): Promise<string> {
  return callGeminiImageGeneration(
    apiKey,
    `${prompt}. High contrast, eye-catching YouTube thumbnail composition, clean focal subject, no embedded text.`,
    format === 'shorts' ? '9:16' : '16:9',
    outputPath,
    'Gemini 이미지 생성 API에서 이미지를 반환하지 않았습니다.',
  );
}

export async function generateArtStylePreviewImage(
  apiKey: string,
  stylePrompt: string,
  previewScenePrompt: string,
  outputPath: string,
): Promise<string> {
  const normalizedStylePrompt = stylePrompt
    .replace(/\b9\s*:\s*16\b/gi, '16:9')
    .replace(/\b(vertical|portrait)\b/gi, 'horizontal');
  return callGeminiImageGeneration(
    apiKey,
    `${previewScenePrompt}. Visual style: ${normalizedStylePrompt}. Showcase the art style's signature brushwork, lighting, texture, and color palette clearly. Wide 16:9 horizontal aspect ratio, no text, no letters, no watermarks.`,
    '16:9',
    outputPath,
    'Gemini 이미지 생성 API에서 화풍 미리보기 이미지를 반환하지 않았습니다.',
  );
}

export async function generateImageWithGeminiApi(
  apiKey: string,
  prompt: string,
  format: VideoFormat,
  outputPath: string,
): Promise<string> {
  return callGeminiImageGeneration(
    apiKey,
    `${prompt}. No text, no watermarks.`,
    format === 'shorts' ? '9:16' : '16:9',
    outputPath,
    'Gemini 이미지 생성 API에서 이미지를 반환하지 않았습니다.',
  );
}

/**
 * Generate background music with Gemini Lyria (`lyria-3-clip-preview` for <= 30s,
 * `lyria-3.5` for longer tracks) via the Interactions API.
 */
export async function generateBgmWithLyria(
  apiKey: string,
  options: {
    prompt: string;
    durationSec: number;
    outputPath: string;
  },
): Promise<{ audioPath: string }> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다. 환경 설정에서 API 키를 입력해주세요.');
  }
  if (!options.prompt.trim()) {
    throw new Error('배경음악 생성 프롬프트가 비어 있습니다.');
  }

  const clampedDur = Math.max(5, Math.min(300, Math.round(options.durationSec || 30)));
  const model = clampedDur <= 30 ? 'lyria-3-clip-preview' : 'lyria-3.5';

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const interaction = await client.interactions.create({
    model,
    input: options.prompt.trim(),
  });

  const base64Audio = interaction.output_audio?.data;
  if (!base64Audio) {
    throw new Error('Gemini Lyria로부터 배경음악 오디오 데이터를 받지 못했습니다.');
  }

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, Buffer.from(base64Audio, 'base64'));
  return { audioPath: options.outputPath };
}
