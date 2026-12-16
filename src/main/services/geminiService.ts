import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { NARRATION_LANGUAGE_OPTIONS } from '../../shared/presets';
import {
  alignWordsToSpeechIntervals,
  buildSubtitlesFromWords,
  detectSpeechIntervalsFromPcm,
  parseMonoPcm16FromWavBuffer,
} from '../../shared/timelineUtils';
import type {
  ContentPlan,
  NarrationLanguage,
  NarrationStyle,
  SubtitlePresetId,
  SubtitleSegment,
  SubtitleWord,
  VideoFormat,
  VideoGenerationProvider,
} from '../../shared/types';

export interface PlanGenerationInput {
  topic: string;
  format: VideoFormat;
  targetDurationSec: number;
  tone: string;
  artStyle: string;
  sceneCount?: number;
  includeNarration?: boolean;
  narrationStyle?: NarrationStyle;
  narrationLanguage?: NarrationLanguage;
  additionalPrompt?: string;
  videoProvider?: VideoGenerationProvider;
}

export interface VideoProviderPlanningGuide {
  label: string;
  minSec: number;
  maxSec: number;
  defaultSec: number;
  note: string;
}

export function getVideoProviderPlanningGuide(
  videoProvider?: VideoGenerationProvider,
): VideoProviderPlanningGuide {
  switch (videoProvider) {
    case 'browser-muse':
    case 'cli-muse':
      return {
        label: videoProvider === 'cli-muse' ? 'Muse CLI (Muse AI)' : 'Muse AI (브라우저)',
        minSec: 5,
        maxSec: 15,
        defaultSec: 8,
        note: '단일 영상 클립 5~10초 권장(최대 15초). 각 장면 durationSec을 5~10초(긴 장면은 최대 15초) 범위로 설계하고, 캐릭터/배경 일관성이 유지되는 자연스러운 동작 위주로 videoPrompt를 작성하세요.',
      };
    case 'gemini-api':
      return {
        label: 'Google Veo API',
        minSec: 4,
        maxSec: 8,
        defaultSec: 6,
        note: '단일 영상 클립 4~8초(4/6/8초 권장). 각 장면 durationSec을 4~8초 범위로 맞추세요.',
      };
    case 'ken-burns-local':
      return {
        label: '로컬 모션 변환 (Ken Burns)',
        minSec: 3,
        maxSec: 15,
        defaultSec: 6,
        note: '정지 이미지를 부드럽게 줌·팬하는 로컬 모션 방식이므로 3~15초 범위에서 자유롭게 배분할 수 있습니다.',
      };
    case 'browser-flow':
    default:
      return {
        label: 'Google Flow (Veo)',
        minSec: 5,
        maxSec: 8,
        defaultSec: 7,
        note: '단일 영상 클립 최대 약 8초(5~8초 권장). 각 장면 durationSec을 5~8초 범위로 맞추고 Frames-to-Video에 적합한 카메라 모션으로 videoPrompt를 작성하세요.',
      };
  }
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
        required: ['key', 'name', 'description', 'visualPrompt', 'visualPromptKo'],
        properties: {
          key: { type: 'string' },
          category: { type: 'string', enum: ['character', 'location', 'prop'] },
          name: { type: 'string' },
          description: { type: 'string' },
          visualPrompt: { type: 'string' },
          visualPromptKo: { type: 'string' },
        },
      },
    },
    locations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'name', 'description', 'visualPrompt', 'visualPromptKo'],
        properties: {
          key: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          visualPrompt: { type: 'string' },
          visualPromptKo: { type: 'string' },
        },
      },
    },
    props: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'name', 'description', 'visualPrompt', 'visualPromptKo'],
        properties: {
          key: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          visualPrompt: { type: 'string' },
          visualPromptKo: { type: 'string' },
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
          'imagePromptKo',
          'videoPrompt',
          'videoPromptKo',
          'bgmMood',
        ],
        properties: {
          title: { type: 'string' },
          narration: { type: 'string' },
          cameraMovement: { type: 'string' },
          durationSec: { type: 'number' },
          characterKeys: { type: 'array', items: { type: 'string' } },
          locationKeys: { type: 'array', items: { type: 'string' } },
          propKeys: { type: 'array', items: { type: 'string' } },
          imagePrompt: { type: 'string' },
          imagePromptKo: { type: 'string' },
          videoPrompt: { type: 'string' },
          videoPromptKo: { type: 'string' },
          bgmMood: { type: 'string' },
        },
      },
    },
    thumbnailPlan: {
      type: 'object',
      required: ['copyText', 'subText', 'visualPrompt', 'visualPromptKo'],
      properties: {
        copyText: { type: 'string' },
        subText: { type: 'string' },
        visualPrompt: { type: 'string' },
        visualPromptKo: { type: 'string' },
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
  const videoGuide = getVideoProviderPlanningGuide(params.videoProvider);
  const hasExplicitSceneCount = typeof params.sceneCount === 'number' && params.sceneCount > 0;
  const suggestedScenes =
    params.sceneCount ??
    (isShorts
      ? Math.max(3, Math.min(8, Math.round(params.targetDurationSec / videoGuide.defaultSec)))
      : Math.max(4, Math.min(12, Math.round(params.targetDurationSec / videoGuide.defaultSec))));
  const avgSceneSec = Math.max(
    videoGuide.minSec,
    Math.min(videoGuide.maxSec, Math.round(params.targetDurationSec / suggestedScenes)),
  );

  const includeNarration = params.includeNarration !== false;
  const narrationStyle: NarrationStyle = params.narrationStyle ?? 'voiceover';
  const isCharacterDialogue = includeNarration && narrationStyle === 'dialogue';
  const narrationLang: NarrationLanguage = params.narrationLanguage ?? 'ko';
  const narrationLangMeta =
    NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === narrationLang) ??
    NARRATION_LANGUAGE_OPTIONS[0];

  const systemInstruction = [
    'You are an expert Korean YouTube Producer and AI Film Director specializing in Google Flow (Imagen + Veo).',
    'Write all Korean user-facing copy (titles, hook, summary, character descriptions, YouTube metadata, thumbnail text) in engaging, natural Korean.',
    includeNarration
      ? isCharacterDialogue
        ? `This video uses IN-VIDEO CHARACTER DIALOGUE (Style 1). Write every scene's narration strictly in ${narrationLangMeta.promptName} as natural spoken character dialogue matching the character's role, emotion, situation, and durationSec. CRITICAL: You MUST include each scene's exact spoken dialogue in quotes (in ${narrationLangMeta.promptName}) together with natural lip-sync, facial expression, voice tone, and speaking gestures directly inside both videoPrompt and videoPromptKo so the video generator renders the character speaking the line.`
        : `This video uses EXPLANATORY VOICEOVER NARRATION (Style 2, separate TTS audio). Write every scene's narration strictly in ${narrationLangMeta.promptName} as a clear, engaging explanatory/storytelling voiceover script matching durationSec for TTS synthesis. CRITICAL: Do NOT include any spoken dialogue, speech, talking, or lip-sync in videoPrompt or videoPromptKo; describe silent visual actions, reactions, expressions, and camera movement only (explicitly include "no spoken dialogue, no talking" in videoPrompt).`
      : 'This is a non-verbal, visual-only video with NO spoken narration. Leave every scene narration field as an empty string "" and convey the story purely through visuals, motion, and BGM mood.',
    'Write all visualPrompt, imagePrompt, videoPrompt, and thumbnailPlan.visualPrompt in detailed, production-ready English optimized for Google Flow.',
    'Google Flow safety-filter rule (prevent false positives): In all imagePrompt and videoPrompt, avoid anatomical or close physical-contact phrasing (such as "chest", "body", "slides hands under", "hand contact", "presses cheek against", "nuzzles", "cuddling", "hugging tightly") and avoid juvenile/diminutive labels ("girl", "boy", "child", "tiny", "chibi", "the mother") unless strictly required by the plot. Describe wholesome, neutral actions instead (e.g., "the adult woman gently holds the kitten and smiles warmly", "standing peacefully beside").',
    'Also write visualPromptKo, imagePromptKo, videoPromptKo, and thumbnailPlan.visualPromptKo in natural Korean that corresponds 1:1 with visualPrompt, imagePrompt, videoPrompt, and thumbnailPlan.visualPrompt so users can read and edit them in Korean.',
    'For all human characters, default nationality MUST be Korean (South Korean) unless the topic or additional user instructions explicitly specify another nationality, animal, or non-human fictional character. Automatically choose an appropriate gender and age group matching the story and situation (or strictly follow the user additional prompt if specified), and explicitly state Korean nationality, gender, and age in both English prompts (e.g., "a Korean woman in her late 20s", "a Korean man in his 40s") and Korean prompts.',
    'Ensure character sheet visualPrompts specify a clean character turnaround reference sheet showing ONLY the subject (no background, no scenery, completely plain solid white/neutral background) with multiple angles (front, side, three-quarter, back views), varied facial expressions, and poses with consistent outfit, hair, and art style.',
    'Also create consistent environment/location references (locations): create ONLY ONE location entry per distinct physical place — NEVER split the same physical place into multiple location entries for different times of day, lighting, or weather (describe lighting/time-of-day changes inside each scene imagePrompt instead). Each location visualPrompt MUST depict ONE single full-frame COMPLETELY EMPTY unoccupied establishing shot (strictly NO people, NO characters, NO animals, NO pets anywhere; 1 uninterrupted view filling the entire canvas, NO split-screen, NO multi-panel collage, NO multiple angles in one image) with consistent architecture, lighting, and color palette. Create key prop reference sheets (props) showing ONLY the isolated object from multiple angles (front, side, three-quarter, detail views) on a completely plain solid white/neutral background with no scenery or people.',
    isShorts
      ? 'Format is YouTube Shorts (9:16 vertical, fast pacing, strong 2-second hook, punchy Korean narration).'
      : 'Format is YouTube Long-form (16:9 widescreen, structured storytelling with clear pacing).',
  ].join(' ');

  const hasCustomTone = Boolean(params.tone?.trim());
  const additionalPromptText = params.additionalPrompt?.trim();
  const prompt = `
주제: ${params.topic}
${additionalPromptText ? `추가 기획 요청 사항 (최우선 반영): ${additionalPromptText}\n` : ''}포맷: ${isShorts ? '유튜브 쇼츠 (9:16 세로)' : '유튜브 롱폼 (16:9 가로)'}
목표 총 길이: 약 ${params.targetDurationSec}초
원하는 장면 수: ${
    hasExplicitSceneCount
      ? `정확히 ${suggestedScenes}개 (장면당 평균 약 ${avgSceneSec}초, 합계 약 ${params.targetDurationSec}초가 되도록 각 장면의 durationSec 배분)`
      : `${suggestedScenes}개 내외 (각 장면은 ${videoGuide.minSec}~${videoGuide.maxSec}초 분량)`
  }
사용할 영상 생성 도구: ${videoGuide.label} — ${videoGuide.note}
톤앤매너: ${hasCustomTone ? params.tone.trim() : '자동 설정 (주제에 가장 잘 어울리는 톤앤매너를 직접 정해 tone 필드에 한국어로 작성하고 전체 대본·연출에 일관되게 반영하세요)'}
화풍/비주얼 스타일: ${params.artStyle}
내레이션 설정: ${
    includeNarration
      ? isCharacterDialogue
        ? `내레이션 포함 — [스타일 1: 영상 속 인물의 대사] 반드시 ${narrationLangMeta.promptName}로 인물 대사 대본을 작성하고, 각 장면의 영상 변환 프롬프트(videoPrompt, videoPromptKo)에 해당 대사 원문과 발화·입모양·표정 연출을 반드시 포함하세요.`
        : `내레이션 포함 — [스타일 2: 설명용 내레이션 (TTS)] 반드시 ${narrationLangMeta.promptName}로 설명용 보이스오버 대본만 작성하고, 영상 변환 프롬프트(videoPrompt, videoPromptKo)에는 대사나 말하는 연출을 절대 포함하지 마세요.`
      : '내레이션 미포함 (모든 장면의 narration은 반드시 빈 문자열 ""로 비우고 시각 연출·BGM 중심으로 구성)'
  }

요구사항:
1. characters: 최소 1~3명의 핵심 캐릭터.
   - 국적/성별/연령대: 인간 등장인물의 국적은 기본적으로 한국인(Korean)으로 고정하세요(주제나 추가 요청에서 외국인·동물·가상 캐릭터를 명시한 경우 제외). 성별과 연령대는 주제와 상황에 가장 어울리도록 자동 설정하되, 추가 기획 요청 사항에 명시된 경우 최우선 반영하세요.
   - visualPrompt: Google Flow에서 캐릭터 시트 이미지를 생성할 수 있는 영문 프롬프트(aspect ratio ${isShorts ? '9:16' : '16:9'}, "${params.artStyle}" 화풍, 한국인 국적·성별·연령대·외형 포함, 배경 없이 순수 흰색/무배경 위에 캐릭터 단독으로 정면·측면·반측면·후면 등 다양한 각도와 표정·자세를 담은 캐릭터 턴어라운드 시트: multiple angles, varied facial expressions and poses, isolated on a plain solid white background, no background, no scenery).
   - visualPromptKo: 위 visualPrompt와 동일한 내용을 자연스러운 한국어로 작성한 캐릭터 시트 한글 프롬프트.
1-2. locations: 영상의 시각적 일관성을 높이기 위한 주요 공간/배경 에셋 1~3곳 (여러 씬에 반복되거나 핵심이 되는 실내·실외 장소).
   - key: "loc1", "loc2" 등 고유 키.
   - visualPrompt: 인물이 없는 깔끔한 공간/배경 설정 시트 영문 프롬프트(aspect ratio ${isShorts ? '9:16' : '16:9'}, "${params.artStyle}" 화풍, 건축·가구·조명·색감 일관성 명시, empty environment reference sheet without people).
   - visualPromptKo: 위 visualPrompt와 1:1 대응하는 자연스러운 한국어 공간 시트 프롬프트.
1-3. props: 이야기에 반복 등장하거나 중요한 핵심 소품/오브젝트 에셋 1~3개 (필요한 소품이 전혀 없는 경우에만 빈 배열).
   - key: "prop1", "prop2" 등 고유 키.
   - visualPrompt: 배경 없이 순수 흰색/무배경 위에 소품 단독으로 정면·측면·반측면·디테일 등 다양한 각도를 담은 소품 디자인 시트 영문 프롬프트(aspect ratio ${isShorts ? '9:16' : '16:9'}, "${params.artStyle}" 화풍, 형태·재질·색상 명시, isolated prop turnaround sheet from multiple angles, plain solid white background, no background, no scenery, no people).
   - visualPromptKo: 위 visualPrompt와 1:1 대응하는 자연스러운 한국어 소품 시트 프롬프트.
2. scenes: ${hasExplicitSceneCount ? `정확히 ${suggestedScenes}개` : `${suggestedScenes}개`} 장면. 각 장면의 characterKeys에는 등장 캐릭터 key를, locationKeys에는 해당 배경 공간 key를, propKeys에는 등장 소품 key를 넣으세요.
   - narration: ${
     includeNarration
       ? isCharacterDialogue
         ? `${narrationLangMeta.promptName} 인물 대사 (영상 속 등장인물이 상황에 맞게 직접 말하는 자연스러운 구어체 대사).`
         : `${narrationLangMeta.promptName} 설명용 내레이션 대본 (별도 TTS로 생성할 자연스러운 해설/설명 보이스오버 대본).`
       : '빈 문자열 "" (내레이션 없는 영상이므로 대사를 넣지 마세요).'
   }
   - imagePrompt: 해당 장면 키프레임 이미지 생성용 영문 프롬프트(인물 등장 시 한국인 국적·성별·연령대 일관 반영).
   - imagePromptKo: 위 imagePrompt와 동일한 내용을 자연스러운 한국어로 작성한 장면 키프레임 한글 프롬프트.
   - videoPrompt: ${
     isCharacterDialogue
       ? `Google Flow Frames-to-Video용 카메라 모션/행동 영문 프롬프트. 반드시 영상 속 인물이 해당 장면의 대사(narration 원문을 따옴표 "..." 안에 그대로 포함)를 ${narrationLangMeta.promptName}로 직접 말하는 모습(natural lip-sync, voice tone, facial expression, speaking gesture)을 포함해 작성하세요.`
       : includeNarration
         ? 'Google Flow Frames-to-Video용 카메라 모션/행동 영문 프롬프트. 설명용 내레이션은 별도 TTS로 생성하므로 영상 프롬프트에는 대사·말하기·입 움직임 연출을 절대 넣지 말고(no spoken dialogue, no talking, silent visual action), 시각적 행동·표정·카메라 움직임만 작성하세요.'
         : 'Google Flow Frames-to-Video용 카메라 모션/행동 영문 프롬프트.'
   }
   - videoPromptKo: ${
     isCharacterDialogue
       ? '위 videoPrompt와 1:1 대응하는 한국어 영상 모션 프롬프트 (인물 대사 원문과 발화·표정·카메라 움직임 포함).'
       : includeNarration
         ? '위 videoPrompt와 1:1 대응하는 한국어 영상 모션 프롬프트 (대사·말하기 연출 제외, 시각적 동작·표정·카메라 움직임 중심).'
         : '위 videoPrompt와 동일한 내용을 자연스러운 한국어로 작성한 영상 모션 한글 프롬프트.'
   }
   ${
     includeNarration
       ? isCharacterDialogue
         ? `- 중요(대사·영상 길이 일치): 각 장면의 인물 대사(narration)는 해당 장면의 durationSec 안에 자연스럽게 말할 수 있는 분량으로 ${narrationLangMeta.promptName}로 작성하고, 반드시 videoPrompt와 videoPromptKo에 동일한 대사 원문을 포함하세요.`
         : `- 중요(음성·영상 길이 일치): 각 장면의 설명용 narration은 해당 장면의 durationSec 안에 ~0.3초 여유를 두고 TTS가 자연스럽게 읽히는 분량으로 ${narrationLangMeta.promptName}로 작성하세요 (TTS 재생 시간이 durationSec를 넘지 않도록 간결하게 조절).`
       : '- 중요: 내레이션 없이 시각적 전개와 카메라 움직임, BGM 분위기(bgmMood)만으로 스토리가 전달되도록 연출하세요.'
   }
3. thumbnailPlan: 클릭률 높은 한국어 썸네일 메인 카피(copyText, 12자 이내), 서브 카피(subText), 썸네일 배경 이미지 영문 프롬프트(visualPrompt, 인물 등장 시 한국인·성별·연령대 반영).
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
      category?: 'character' | 'location' | 'prop';
      name?: string;
      description?: string;
      visualPrompt?: string;
      visualPromptKo?: string;
    }>;
    locations?: Array<{
      key?: string;
      name?: string;
      description?: string;
      visualPrompt?: string;
      visualPromptKo?: string;
    }>;
    props?: Array<{
      key?: string;
      name?: string;
      description?: string;
      visualPrompt?: string;
      visualPromptKo?: string;
    }>;
    scenes?: Array<{
      title?: string;
      narration?: string;
      cameraMovement?: string;
      durationSec?: number;
      characterKeys?: string[];
      locationKeys?: string[];
      propKeys?: string[];
      imagePrompt?: string;
      imagePromptKo?: string;
      videoPrompt?: string;
      videoPromptKo?: string;
      bgmMood?: string;
    }>;
    thumbnailPlan?: Partial<ContentPlan['thumbnailPlan']>;
    youtubeMeta?: Partial<ContentPlan['youtubeMeta']>;
  };

  const isShorts = params.format === 'shorts';
  const keyToId = new Map<string, string>();
  const characterItems = (parsed.characters || []).map((c, idx) => {
    const id = uuidv4();
    const key = c.key || `char_${idx + 1}`;
    keyToId.set(key, id);
    const category: 'character' | 'location' | 'prop' =
      c.category === 'location' || c.category === 'prop' ? c.category : 'character';
    return {
      id,
      category,
      name: c.name || `주인공 ${idx + 1}`,
      description: c.description || '',
      visualPrompt:
        c.visualPrompt ||
        `${params.artStyle}, character turnaround reference sheet with multiple angles, varied expressions and poses, isolated on plain solid white background, no background`,
      visualPromptKo: c.visualPromptKo || '',
      status: 'pending' as const,
    };
  });
  const locationItems = (parsed.locations || []).map((loc, idx) => {
    const id = uuidv4();
    const key = loc.key || `loc_${idx + 1}`;
    keyToId.set(key, id);
    return {
      id,
      category: 'location' as const,
      name: loc.name || `주요 공간 ${idx + 1}`,
      description: loc.description || '',
      visualPrompt:
        loc.visualPrompt ||
        `${params.artStyle}, establishing environment reference sheet, empty scene without people`,
      visualPromptKo: loc.visualPromptKo || '',
      status: 'pending' as const,
    };
  });
  const propItems = (parsed.props || []).map((prop, idx) => {
    const id = uuidv4();
    const key = prop.key || `prop_${idx + 1}`;
    keyToId.set(key, id);
    return {
      id,
      category: 'prop' as const,
      name: prop.name || `핵심 소품 ${idx + 1}`,
      description: prop.description || '',
      visualPrompt:
        prop.visualPrompt ||
        `${params.artStyle}, isolated prop turnaround design sheet from multiple angles on plain solid white background, no background, no people`,
      visualPromptKo: prop.visualPromptKo || '',
      status: 'pending' as const,
    };
  });
  const characters = [...characterItems, ...locationItems, ...propItems];

  const fallbackSceneSec =
    params.sceneCount && params.sceneCount > 0
      ? Math.max(3, Math.min(15, Math.round(params.targetDurationSec / params.sceneCount)))
      : 5;

  const includeNarration = params.includeNarration !== false;
  const narrationStyle: NarrationStyle = params.narrationStyle ?? 'voiceover';
  const narrationLanguage: NarrationLanguage = params.narrationLanguage ?? 'ko';

  const scenes = (parsed.scenes || []).map((s, idx) => {
    const linkedKeys = [
      ...(s.characterKeys || []),
      ...(s.locationKeys || []),
      ...(s.propKeys || []),
    ];
    const characterIds = Array.from(
      new Set(
        linkedKeys
          .map((k) => keyToId.get(k))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    return {
      id: uuidv4(),
      index: idx + 1,
      title: s.title || `장면 ${idx + 1}`,
      narration: includeNarration ? s.narration || '' : '',
      cameraMovement: s.cameraMovement || 'Gentle slow zoom in',
      durationSec: Math.max(3, Math.min(15, Math.round(s.durationSec || fallbackSceneSec))),
      characterIds,
      imagePrompt: s.imagePrompt || `${params.artStyle}, scene ${idx + 1}`,
      imagePromptKo: s.imagePromptKo || '',
      videoPrompt: s.videoPrompt || 'Gentle natural movement and slow camera push-in',
      videoPromptKo: s.videoPromptKo || '',
      bgmMood: s.bgmMood || 'Warm acoustic',
      imageStatus: 'pending' as const,
      videoStatus: 'pending' as const,
    };
  });

  const selectedTitle = parsed.selectedTitle || parsed.titleCandidates?.[0] || params.topic;

  return {
    topic: params.topic,
    format: params.format,
    targetDurationSec: params.targetDurationSec,
    ...(params.sceneCount !== undefined ? { targetSceneCount: params.sceneCount } : {}),
    tone: params.tone?.trim() || parsed.tone?.trim() || '',
    artStyle: params.artStyle,
    includeNarration,
    narrationStyle,
    narrationLanguage,
    ...(params.additionalPrompt !== undefined ? { additionalPrompt: params.additionalPrompt } : {}),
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
        `${params.artStyle}, dramatic YouTube thumbnail for ${params.topic}`,
      visualPromptKo:
        parsed.thumbnailPlan?.visualPromptKo?.trim() ||
        `${params.topic} 주제의 유튜브 썸네일`,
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
  clipDurationSec?: number,
  options?: { remapToSpeechEnvelope?: boolean },
): Promise<{ words: SubtitleWord[]; segments: SubtitleSegment[] }> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const ext = path.extname(audioPath).toLowerCase();
  const mimeType = ext === '.mp3' ? 'audio/mp3' : ext === '.m4a' ? 'audio/mp4' : 'audio/wav';
  const audioBuffer = await fs.readFile(audioPath);
  const parsedWav = ext === '.wav' ? parseMonoPcm16FromWavBuffer(audioBuffer) : null;
  const speechIntervals = parsedWav
    ? detectSpeechIntervalsFromPcm(parsedWav.samples, parsedWav.sampleRate)
    : [];
  const effectiveDurationSec =
    parsedWav?.durationSec && parsedWav.durationSec > 0
      ? parsedWav.durationSec
      : clipDurationSec && clipDurationSec > 0
        ? clipDurationSec
        : undefined;

  if (parsedWav && speechIntervals.length === 0) {
    return { words: [], segments: [] };
  }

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

  const durationHint = effectiveDurationSec
    ? ` The audio clip duration is ${effectiveDurationSec.toFixed(2)} seconds; all startSec and endSec values MUST be accurate seconds within [0, ${effectiveDurationSec.toFixed(2)}] matching the exact moment each word is spoken.`
    : '';

  const interaction = await client.interactions.create({
    model: 'gemini-4-hydrogen',
    input: [
      {
        type: 'text',
        text: `Transcribe all spoken speech in this audio accurately in its spoken language (Korean or English) and return word-level timestamps in seconds (startSec, endSec) as JSON.${durationHint} Ignore background music, ambient noise, and sound effects — only transcribe spoken words, and keep each word's exact startSec/endSec relative to the start of the audio file (0.0s) without shifting timestamps if speech starts after silence or music. If there is no speech, return {"words": []}.`,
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
  const rawWords = (parsed.words || []).filter((w) => w.word && w.word.trim().length > 0);
  const words =
    effectiveDurationSec && rawWords.length > 0
      ? alignWordsToSpeechIntervals(rawWords, effectiveDurationSec, speechIntervals, {
          remapToSpeechEnvelope: options?.remapToSpeechEnvelope ?? true,
        })
      : rawWords;
  const segments = buildSubtitlesFromWords(words, format, presetId, uuidv4);
  return { words, segments };
}

/**
 * Returns true if an error from Gemini API indicates Google account credit,
 * billing, or quota/rate-limit exhaustion (e.g. 429 RESOURCE_EXHAUSTED, 402,
 * billing/credit shortage) rather than invalid key/input/network issues.
 */
export function isGeminiQuotaOrCreditError(err: unknown): boolean {
  if (err == null) return false;

  const anyErr = err as {
    status?: unknown;
    code?: unknown;
    statusText?: unknown;
    error?: { code?: unknown; status?: unknown; message?: unknown } | unknown;
    response?: { status?: unknown };
    details?: unknown;
  };

  const numericCandidates = [
    anyErr?.status,
    anyErr?.code,
    (anyErr?.error as { code?: unknown } | undefined)?.code,
    anyErr?.response?.status,
  ];
  for (const cand of numericCandidates) {
    if (cand === 429 || cand === 402 || cand === '429' || cand === '402') {
      return true;
    }
  }

  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
  } else if (typeof err === 'string') {
    parts.push(err);
  } else {
    try {
      parts.push(JSON.stringify(err));
    } catch {
      parts.push(String(err));
    }
  }
  if (typeof anyErr?.statusText === 'string') {
    parts.push(anyErr.statusText);
  }
  if (anyErr?.error !== undefined) {
    try {
      parts.push(typeof anyErr.error === 'string' ? anyErr.error : JSON.stringify(anyErr.error));
    } catch {
      // ignore unserializable error payload
    }
  }
  if (anyErr?.details !== undefined) {
    try {
      parts.push(typeof anyErr.details === 'string' ? anyErr.details : JSON.stringify(anyErr.details));
    } catch {
      // ignore unserializable details payload
    }
  }

  const combined = parts.join(' ').toLowerCase();
  if (!combined) return false;

  return (
    /resource[_\s-]?exhausted/i.test(combined) ||
    /quota|free[_\s-]?tier|rate[_\s-]?limit/i.test(combined) ||
    /\b429\b/.test(combined) ||
    /billing|payment\s+required|spending\s+(cap|limit)|budget\s+exceeded/i.test(combined) ||
    /insufficient[_\s-]?credit|out\s+of\s+credits?|no\s+credits?|credit\s+(balance|limit|exhausted|shortage)/i.test(
      combined,
    ) ||
    /크레딧|할당량/.test(combined)
  );
}

async function callGeminiImageGeneration(
  apiKey: string,
  prompt: string,
  aspectRatio: '9:16' | '16:9',
  outputPath: string,
  errorLabel: string,
  referenceImagePaths?: string | string[],
): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const refList = Array.isArray(referenceImagePaths)
    ? referenceImagePaths.map((p) => p.trim()).filter(Boolean)
    : referenceImagePaths?.trim()
      ? [referenceImagePaths.trim()]
      : [];

  let input: string | Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }> = prompt;
  if (refList.length > 0) {
    const parts: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }> = [
      { type: 'text', text: prompt },
    ];
    for (const refPath of refList) {
      try {
        const refBuf = await fs.readFile(refPath);
        const ext = path.extname(refPath).toLowerCase();
        const mimeType =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/png';
        parts.push({ type: 'image', data: refBuf.toString('base64'), mime_type: mimeType });
      } catch {
        // Skip unreadable reference file
      }
    }
    if (parts.length > 1) {
      input = parts;
    }
  }

  const interaction = await client.interactions.create({
    model: 'gemini-nano-banana-2.1',
    input,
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
  options?: { referenceImagePath?: string; includeText?: boolean },
): Promise<string> {
  const fullPrompt = options?.includeText
    ? prompt
    : `${prompt}. High contrast, eye-catching YouTube thumbnail composition, clean focal subject, no embedded text.`;
  return callGeminiImageGeneration(
    apiKey,
    fullPrompt,
    format === 'shorts' ? '9:16' : '16:9',
    outputPath,
    'Gemini 이미지 생성 API에서 이미지를 반환하지 않았습니다.',
    options?.referenceImagePath,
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
  referenceImagePaths?: string[],
): Promise<string> {
  return callGeminiImageGeneration(
    apiKey,
    `${prompt}. No text, no watermarks.`,
    format === 'shorts' ? '9:16' : '16:9',
    outputPath,
    'Gemini 이미지 생성 API에서 이미지를 반환하지 않았습니다.',
    referenceImagePaths,
  );
}

function getImageMimeType(filePath: string): 'image/png' | 'image/jpeg' | 'image/webp' {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

export async function generateVideoWithGeminiApi(
  apiKey: string,
  options: {
    prompt: string;
    format: VideoFormat;
    outputPath: string;
    durationSec?: number;
    resolution?: '360p' | '720p' | '1080p' | '4k';
    referenceImagePath?: string;
  },
): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error('Gemini API 키가 설정되지 않았습니다.');
  }

  const clampedDuration = Math.max(3, Math.min(15, Math.round(options.durationSec ?? 5)));
  let input:
    | string
    | Array<
        | { type: 'image'; data: string; mime_type: string }
        | { type: 'text'; text: string }
      > = options.prompt;

  if (options.referenceImagePath) {
    try {
      const imgBuffer = await fs.readFile(options.referenceImagePath);
      input = [
        {
          type: 'image',
          data: imgBuffer.toString('base64'),
          mime_type: getImageMimeType(options.referenceImagePath),
        },
        { type: 'text', text: options.prompt },
      ];
    } catch {
      // Fallback to text-only prompt if reference image cannot be read
    }
  }

  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const interaction = await client.interactions.create({
    model: 'gemini-omni-1.2-flash',
    input,
    response_format: {
      type: 'video',
      aspect_ratio: options.format === 'shorts' ? '9:16' : '16:9',
      resolution: options.resolution ?? '720p',
      duration: `${clampedDuration}s`,
    },
  });

  const videoData = interaction.output_video?.data;
  if (!videoData) {
    throw new Error('Gemini 영상 생성 API에서 영상을 반환하지 않았습니다.');
  }

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, Buffer.from(videoData, 'base64'));
  return options.outputPath;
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

export interface PromptTranslationInput {
  koreanText: string;
  currentEnglishPrompt?: string;
  artStyle?: string;
  kind: 'character' | 'location' | 'prop' | 'scene_image' | 'scene_video' | 'thumbnail' | 'revision';
  format?: VideoFormat;
}

function cleanTranslatedPromptText(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = /^```(?:text|markdown|prompt)?\s*([\s\S]*?)```$/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export async function translatePromptToEnglish(
  apiKey: string,
  input: PromptTranslationInput,
): Promise<{ englishPrompt: string; engine: 'gemini-api' | 'google-translate' }> {
  const koreanText = input.koreanText.trim();
  if (!koreanText) {
    throw new Error('번역할 한글 프롬프트를 입력해주세요.');
  }

  if (apiKey.trim()) {
    try {
      const client = new GoogleGenAI({ apiKey });
      const kindLabel =
        input.kind === 'character'
          ? 'Google Flow character turnaround sheet image prompt (subject only on plain solid white background with no scenery, multiple angles, varied facial expressions and poses)'
          : input.kind === 'location'
            ? 'Google Flow environment/location reference sheet image prompt (empty space without people)'
            : input.kind === 'prop'
              ? 'Google Flow isolated prop/object turnaround design sheet image prompt (object only from multiple angles on plain solid white background with no scenery or people)'
              : input.kind === 'revision'
                ? 'concise English image editing/revision instruction for regenerating an existing image'
                : input.kind === 'scene_image'
                  ? 'Google Flow scene keyframe image prompt'
                  : input.kind === 'thumbnail'
                    ? 'YouTube thumbnail complete image generation prompt (including typography and layout)'
                    : 'Google Flow Frames-to-Video camera motion and action prompt';
      const aspectHint = input.format === 'shorts' ? '9:16 vertical' : '16:9 widescreen';
      const isThumbnail = input.kind === 'thumbnail';
      const contextLines = [
        `Target prompt type: ${kindLabel} (${aspectHint}).`,
        !isThumbnail && input.artStyle?.trim() ? `Art style reference: ${input.artStyle.trim()}` : '',
        !isThumbnail && input.currentEnglishPrompt?.trim()
          ? `Previous English prompt (for style/formatting consistency, update any details changed in Korean): ${input.currentEnglishPrompt.trim()}`
          : '',
        `Korean prompt to translate:\n${koreanText}`,
        isThumbnail
          ? 'Translate ONLY the Korean prompt above accurately and faithfully into English. Do NOT add extra unrequested art styles, extra text, or details not in the Korean prompt. If the Korean prompt specifies exact Korean text/words to appear in the image, preserve that exact Korean text inside quotes while translating the rest into English. Return ONLY the translated English prompt with no surrounding quotes, no markdown fences, and no explanations.'
          : input.kind === 'scene_video'
            ? 'Translate and refine the Korean video motion prompt into a single clean, production-ready English prompt. Faithfully reflect all Korean details (nationality, gender, age, outfit, background, action, camera movement). If the Korean prompt contains spoken character dialogue inside quotes (e.g., "..." or "..."), preserve that exact spoken dialogue verbatim in its original language inside quotes while translating the surrounding action and direction into English. Return ONLY the English prompt text with no surrounding quotes, no markdown fences, and no explanations.'
            : 'Translate and refine the Korean prompt into a single clean, production-ready English prompt. Faithfully reflect all Korean details (nationality, gender, age, outfit, background, action, camera movement). Return ONLY the English prompt text with no quotes, no markdown fences, and no explanations.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await client.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: contextLines,
      });
      const out = cleanTranslatedPromptText(interaction.output_text || '');
      if (out) {
        return { englishPrompt: out, engine: 'gemini-api' };
      }
    } catch {
      // Fall back to free Google Translate endpoint below.
    }
  }

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ko&tl=en&dt=t&q=${encodeURIComponent(
      koreanText,
    )}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as unknown;
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const translated = (data[0] as unknown[])
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim();
      if (translated) {
        return { englishPrompt: translated, engine: 'google-translate' };
      }
    }
    throw new Error('Empty translation response');
  } catch (err) {
    throw new Error(
      `영문 프롬프트 번역에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
