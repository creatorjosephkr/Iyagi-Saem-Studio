import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
}));

import { wrapEgoScript } from '../src/main/services/egoBrowserService';
import {
  extractJsonObjectFromText,
  parsePlanJsonFromText,
  translatePromptToEnglish,
} from '../src/main/services/geminiService';
import {
  buildWebAiPlanPrompt,
  classifyBrowserError,
  isWebAiErrorResponse,
  matchesProviderUrl,
  upgradeFlowMediaUrl,
} from '../src/main/services/webAiBrowserService';

describe('web AI plan JSON parser', () => {
  it('extracts JSON cleanly from markdown fences and surrounding Korean prose', () => {
    const raw = `네, 요청하신 시니어 체험용 동화 쇼츠 기획안입니다!

\`\`\`json
{
  "titleCandidates": ["별빛 토끼 이야기", "따뜻한 밤 동화"],
  "selectedTitle": "별빛 토끼 이야기",
  "hook": "오늘 밤 손주에게 들려줄 예쁜 동화예요.",
  "summary": "아기 토끼 별이의 모험",
  "characters": [
    {
      "key": "bunny",
      "name": "별이",
      "description": "하얀 아기 토끼",
      "visualPrompt": "cute white rabbit with lantern"
    }
  ],
  "scenes": [
    {
      "title": "오프닝",
      "narration": "별빛 마을에 아기 토끼가 살았어요.",
      "cameraMovement": "Slow zoom in",
      "durationSec": 5,
      "characterKeys": ["bunny"],
      "imagePrompt": "pastel forest rabbit",
      "videoPrompt": "fireflies floating",
      "bgmMood": "warm"
    }
  ],
  "thumbnailPlan": {
    "copyText": "별빛 동화",
    "subText": "예쁜 꿈 선물",
    "visualPrompt": "cute rabbit under stars"
  },
  "youtubeMeta": {
    "title": "별빛 토끼 동화 #Shorts",
    "description": "따뜻한 동화",
    "tags": ["동화", "쇼츠"],
    "categoryId": "1"
  }
}
\`\`\`

도움이 되셨길 바랍니다!`;

    const extracted = extractJsonObjectFromText(raw);
    expect(extracted.startsWith('{')).toBe(true);
    expect(extracted.endsWith('}')).toBe(true);

    const plan = parsePlanJsonFromText(raw, {
      topic: '별빛 토끼',
      format: 'shorts',
      targetDurationSec: 20,
      tone: '따뜻한 어조',
      artStyle: 'storybook pastel',
    });

    expect(plan.selectedTitle).toBe('별빛 토끼 이야기');
    expect(plan.characters).toHaveLength(1);
    expect(plan.scenes).toHaveLength(1);
    expect(plan.scenes[0].characterIds).toEqual([plan.characters[0].id]);
    expect(plan.scenes[0].narration).toBe('별빛 마을에 아기 토끼가 살았어요.');
  });

  it('parses ChatGPT raw copied JSON without markdown code fences', () => {
    const rawCopied = `{
  "titleCandidates": ["고양이와 쥐의 대결", "천재 쥐의 반격"],
  "selectedTitle": "고양이와 쥐의 대결",
  "hook": "고양이야, 나 잡아봐라!",
  "summary": "유쾌한 추격전",
  "characters": [
    {
      "key": "cat",
      "name": "톰",
      "description": "허당 고양이",
      "visualPrompt": "claymation cat"
    }
  ],
  "scenes": [
    {
      "title": "오프닝",
      "narration": "오늘도 고양이가 쥐를 쫓습니다.",
      "cameraMovement": "Zoom in",
      "durationSec": 6,
      "characterKeys": ["cat"],
      "imagePrompt": "claymation cat chasing mouse",
      "videoPrompt": "fast chase",
      "bgmMood": "playful"
    }
  ],
  "thumbnailPlan": {
    "copyText": "역대급 반격!",
    "subText": "웃음 주의",
    "visualPrompt": "cat and mouse"
  },
  "youtubeMeta": {
    "title": "고양이와 쥐 #Shorts",
    "description": "꿀잼 쇼츠",
    "tags": ["쇼츠", "코미디"],
    "categoryId": "24"
  }
}`;
    const plan = parsePlanJsonFromText(rawCopied, {
      topic: '고양이와 쥐',
      format: 'shorts',
      targetDurationSec: 30,
      tone: '유쾌하게',
      artStyle: 'claymation',
    });
    expect(plan.selectedTitle).toBe('고양이와 쥐의 대결');
    expect(plan.scenes).toHaveLength(1);
    expect(plan.youtubeMeta.tags).toEqual(['쇼츠', '코미디']);
  });

  it('wraps ego-browser scripts in async function to allow top-level return with await', () => {
    const rawScript = `
const list = await listTaskSpaces();
if (!list.length) {
  return;
}
`;
    const wrapped = wrapEgoScript(rawScript);
    expect(wrapped).toContain('const __flowcutMain = async () => {');
    expect(wrapped).toContain('await __flowcutMain();');
    expect(wrapped).toContain(rawScript);
  });

  it('classifies ego-browser notification permission prompts as needs_user_action', () => {
    const notifErr =
      'Error: task.listTabs: A browser permission prompt for notifications has appeared. The user now controls this task space. Wait for the user to handle the prompt. Resume only after the user confirms, using takeOverTaskSpace(spaceId).';
    const res1 = classifyBrowserError(notifErr);
    expect(res1.isUserAction).toBe(true);
    expect(res1.friendlyMessage).toContain('알림 권한');

    const ctrlErr =
      'The user now controls this task space. Resume only after the user confirms.';
    const res2 = classifyBrowserError(ctrlErr);
    expect(res2.isUserAction).toBe(true);

    const networkErr = 'Error: Navigation timeout 45000ms exceeded';
    const res3 = classifyBrowserError(networkErr);
    expect(res3.isUserAction).toBe(false);
    expect(res3.friendlyMessage).toBe(networkErr);
  });

  it('detects Gemini/ChatGPT inline error replies without misclassifying JSON plans', () => {
    expect(
      isWebAiErrorResponse('Gemini의 응답\n\n오류가 발생한 것 같습니다. 다른 작업을 도와드릴까요?'),
    ).toBe(true);
    expect(
      isWebAiErrorResponse('Gemini의 응답\n\n요청하신 작업을 처리하는 중에 오류가 발생했습니다. 다시 시도해 주시겠어요?'),
    ).toBe(true);
    expect(isWebAiErrorResponse('죄송하지만 해당 요청은 처리할 수 없습니다.')).toBe(true);
    expect(isWebAiErrorResponse('이 작업은 도와드릴 수 없습니다.')).toBe(true);
    expect(isWebAiErrorResponse('Something went wrong. Please try again.')).toBe(true);
    expect(
      isWebAiErrorResponse('{"selectedTitle":"Test","scenes":[{"title":"S1"}]}'),
    ).toBe(false);
  });

  it('matches live flow.google.com and legacy labs.google URLs for Google Flow', () => {
    expect(matchesProviderUrl('https://flow.google.com/', 'google-flow')).toBe(true);
    expect(
      matchesProviderUrl(
        'https://flow.google.com/project/646ef740-f5c9-490e-a9fa-43f5b113c229',
        'google-flow',
      ),
    ).toBe(true);
    expect(matchesProviderUrl('https://labs.google/fx/tools/flow', 'google-flow')).toBe(true);
    expect(matchesProviderUrl('https://accounts.google.com/signin', 'google-flow')).toBe(false);
    expect(matchesProviderUrl('https://chatgpt.com/c/123', 'chatgpt')).toBe(true);
    expect(matchesProviderUrl('https://gemini.google.com/app', 'gemini-web')).toBe(true);
  });

  it('upgrades Google Flow grid thumbnail URLs to full-resolution originals', () => {
    expect(
      upgradeFlowMediaUrl('https://flow.google.com/asb/ANqvLOax6b8Y1Po0m=s512-rw'),
    ).toBe('https://flow.google.com/asb/ANqvLOax6b8Y1Po0m=s0');
    expect(
      upgradeFlowMediaUrl('https://flow.google.com/asb/ANqvLOax6b8Y1Po0m=s0'),
    ).toBe('https://flow.google.com/asb/ANqvLOax6b8Y1Po0m=s0');
    expect(
      upgradeFlowMediaUrl('https://example.com/image=s512-rw'),
    ).toBe('https://example.com/image=s512-rw');
  });

  it('preserves targetSceneCount when sceneCount is provided and leaves it undefined when omitted', () => {
    const rawJson = JSON.stringify({
      selectedTitle: '테스트 제목',
      scenes: [{ title: '장면 1', narration: '내용', durationSec: 5, characterKeys: [] }],
    });

    const withCount = parsePlanJsonFromText(rawJson, {
      topic: '테스트',
      format: 'shorts',
      targetDurationSec: 30,
      sceneCount: 6,
      tone: '밝은 어조',
      artStyle: 'cinematic',
    });
    expect(withCount.targetSceneCount).toBe(6);

    const withoutCount = parsePlanJsonFromText(rawJson, {
      topic: '테스트',
      format: 'shorts',
      targetDurationSec: 30,
      tone: '밝은 어조',
      artStyle: 'cinematic',
    });
    expect(withoutCount.targetSceneCount).toBeUndefined();
  });

  it('allows up to 15s per scene and falls back to targetDurationSec / sceneCount when durationSec is omitted', () => {
    const rawJson = JSON.stringify({
      selectedTitle: 'Omni 테스트',
      scenes: [
        { title: '장면 1', narration: '긴 장면', durationSec: 15, characterKeys: [] },
        { title: '장면 2', narration: '기본값 사용', characterKeys: [] },
      ],
    });

    const parsed = parsePlanJsonFromText(rawJson, {
      topic: '테스트',
      format: 'longform',
      targetDurationSec: 20,
      sceneCount: 2,
      tone: '차분한 어조',
      artStyle: 'cinematic',
    });

    expect(parsed.scenes[0].durationSec).toBe(15);
    expect(parsed.scenes[1].durationSec).toBe(10);
  });

  it('parses Korean prompts and additionalPrompt while safely defaulting missing fields on legacy JSON', () => {
    const withKoJson = JSON.stringify({
      selectedTitle: '한국인 주인공 테스트',
      characters: [
        {
          key: 'hero',
          name: '민수',
          description: '30대 한국인 남성 직장인',
          visualPrompt: 'a Korean man in his 30s, office suit, turnaround sheet',
          visualPromptKo: '30대 한국인 남성, 정장 차림, 캐릭터 시트',
        },
      ],
      scenes: [
        {
          title: '출근길',
          narration: '오늘도 바쁜 아침이 시작됩니다.',
          durationSec: 5,
          characterKeys: ['hero'],
          imagePrompt: 'Korean man walking in Seoul street',
          imagePromptKo: '서울 거리를 걷는 한국인 남성',
          videoPrompt: 'Slow tracking shot forward',
          videoPromptKo: '앞으로 천천히 따라가는 트래킹 샷',
        },
      ],
    });

    const parsed = parsePlanJsonFromText(withKoJson, {
      topic: '직장인 브이로그',
      format: 'shorts',
      targetDurationSec: 30,
      tone: '차분한 어조',
      artStyle: 'cinematic',
      additionalPrompt: '30대 한국인 남성 직장인',
    });

    expect(parsed.additionalPrompt).toBe('30대 한국인 남성 직장인');
    expect(parsed.characters[0].visualPromptKo).toBe('30대 한국인 남성, 정장 차림, 캐릭터 시트');
    expect(parsed.scenes[0].imagePromptKo).toBe('서울 거리를 걷는 한국인 남성');
    expect(parsed.scenes[0].videoPromptKo).toBe('앞으로 천천히 따라가는 트래킹 샷');

    const legacyJson = JSON.stringify({
      selectedTitle: '구버전 JSON',
      characters: [{ key: 'c1', name: '캐릭터', description: '설명', visualPrompt: 'en prompt' }],
      scenes: [{ title: '씬1', narration: '대사', durationSec: 4, characterKeys: ['c1'] }],
    });
    const legacyParsed = parsePlanJsonFromText(legacyJson, {
      topic: '테스트',
      format: 'shorts',
      targetDurationSec: 20,
      tone: '',
      artStyle: 'webtoon',
    });
    expect(legacyParsed.characters[0].visualPromptKo).toBe('');
    expect(legacyParsed.scenes[0].imagePromptKo).toBe('');
    expect(legacyParsed.scenes[0].videoPromptKo).toBe('');
  });

  it('builds web AI plan prompt with Korean nationality rule, additionalPrompt, and Korean prompt fields', () => {
    const prompt = buildWebAiPlanPrompt({
      topic: '서울 야경 산책',
      format: 'shorts',
      targetDurationSec: 30,
      sceneCount: 4,
      tone: '',
      artStyle: 'cinematic realism',
      additionalPrompt: '20대 후반 한국인 여성, 트렌치코트 착용',
    });

    expect(prompt).toContain('추가 기획 요청 사항 (최우선 반영): 20대 후반 한국인 여성, 트렌치코트 착용');
    expect(prompt).toContain('한국인(Korean)');
    expect(prompt).toContain('visualPromptKo');
    expect(prompt).toContain('imagePromptKo');
    expect(prompt).toContain('videoPromptKo');
  });

  it('translates Korean prompt to English via free Google Translate fallback when API key is empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [[['A Korean woman in her 30s wearing a beige trench coat', '베이지색 트렌치코트를 입은 30대 한국인 여성']]],
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await translatePromptToEnglish('', {
        koreanText: '베이지색 트렌치코트를 입은 30대 한국인 여성',
        kind: 'character',
        format: 'shorts',
      });
      expect(res.engine).toBe('google-translate');
      expect(res.englishPrompt).toBe('A Korean woman in her 30s wearing a beige trench coat');
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
