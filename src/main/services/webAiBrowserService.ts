import { clipboard } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NARRATION_LANGUAGE_OPTIONS, WEB_AI_PROVIDERS } from '../../shared/presets';
import {
  applyArtStyleToImagePrompt,
  applyConsistencyAssetSheetPrompt,
  applyRevisionToImagePrompt,
  buildAssetFilename,
  buildEffectiveVideoPrompt,
  buildGenerationModelTag,
  getConsistencyAssetCategory,
  sanitizeFlowPromptForSafety,
} from '../../shared/projectUtils';
import type {
  ContentPlan,
  FlowGenerationConfig,
  FlowJobEvent,
  FlowSelectorConfig,
  ImageGenerationProvider,
  ProjectData,
  VideoGenerationProvider,
  WebAiProvider,
} from '../../shared/types';
import {
  EgoBrowserRunner,
  bringEgoBrowserToFront,
  forceRestartEgoBrowserOnWindows,
  isEgoBrowserRunningOnWindows,
  openUrlInEgoBrowser,
} from './egoBrowserService';
import { convertImageToKenBurnsClip, probeMedia } from './ffmpegService';
import {
  type PlanGenerationInput,
  generateImageWithGeminiApi,
  generateVideoWithGeminiApi,
  getVideoProviderPlanningGuide,
  parsePlanJsonFromText,
  translatePromptToEnglish,
} from './geminiService';
import { MuseCliService } from './museCliService';

export const FLOW_ACTIVITY_BLOCK_MESSAGE =
  'Google Flow에서 연속 생성 시도로 인해 생성이 거부되었으나 안심하시고 잠시 후 다시 시도하여 보세요.';

export interface BrowserStepOutput {
  status: 'ok' | 'needs_user_action' | 'failed';
  taskSpaceId: number;
  message: string;
  savedPath?: string;
  rawText?: string;
  useClipboard?: boolean;
  flowProjectUrl?: string;
  museChatUrl?: string;
  browserExePath?: string;
  errorCode?: 'flow_activity_blocked';
}

function getSpaceTitle(provider: WebAiProvider): string {
  switch (provider) {
    case 'chatgpt':
      return '이야기샘 스튜디오 — ChatGPT';
    case 'gemini-web':
      return '이야기샘 스튜디오 — Gemini 웹';
    case 'google-flow':
      return '이야기샘 스튜디오 — Google Flow';
    case 'muse-ai':
      return '이야기샘 스튜디오 — Muse AI';
  }
}

export function resolveProviderTaskSpaceId(
  project: ProjectData,
  provider: WebAiProvider,
): number | null {
  const fromMap = project.providerTaskSpaceIds?.[provider];
  if (typeof fromMap === 'number') return fromMap;
  if (provider === 'google-flow' && typeof project.flowTaskSpaceId === 'number') {
    return project.flowTaskSpaceId;
  }
  return null;
}

/** Allowed host substrings for each web AI provider. */
export function getProviderHostHints(provider: WebAiProvider): string[] {
  switch (provider) {
    case 'chatgpt':
      return ['chatgpt.com'];
    case 'gemini-web':
      return ['gemini.google.com'];
    case 'google-flow':
      return ['flow.google.com', 'labs.google'];
    case 'muse-ai':
      return ['muse.ai'];
  }
}

/** Upgrade Google Flow grid thumbnail URLs (=s512-rw) to full-resolution original (=s0). */
export function upgradeFlowMediaUrl(url: string): string {
  if (!url || !url.includes('flow.google.com/asb/')) return url;
  return url.replace(/=s\d+[^/?#]*$/i, '=s0');
}

/** Check whether a URL belongs to the expected web AI provider domain. */
export function matchesProviderUrl(url: string, provider: WebAiProvider): boolean {
  const lower = (url || '').toLowerCase();
  return getProviderHostHints(provider).some((hint) => lower.includes(hint));
}

const WEB_AI_ERROR_PATTERN_SRC =
  "오류가 발생|문제가 발생|다시 시도해|처리할 수 없|도와드릴 수 없|요청을 완료할 수 없|응답을 생성할 수 없|Something went wrong|There was an error|unable to process|can't help with|couldn't complete|usage limit|한도에 도달";
const WEB_AI_ERROR_REGEX = new RegExp(WEB_AI_ERROR_PATTERN_SRC, 'i');

export function isWebAiErrorResponse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.includes('"scenes"') && trimmed.includes('{') && trimmed.includes('}')) {
    return false;
  }
  return WEB_AI_ERROR_REGEX.test(trimmed);
}

export function classifyBrowserError(msg: string): {
  isUserAction: boolean;
  friendlyMessage: string;
} {
  const isControlOrPermission =
    /permission prompt|user now controls|Wait for the user|takeOverTaskSpace|delegated to user|ownership/i.test(
      msg,
    );
  if (!isControlOrPermission) {
    return { isUserAction: false, friendlyMessage: msg };
  }

  if (/notification/i.test(msg)) {
    return {
      isUserAction: true,
      friendlyMessage:
        'Ego 브라우저 상단에 "알림 권한" 팝업이 떴습니다. 브라우저 창에서 [차단] 또는 [허용]을 누른 뒤 아래 [확인 완료] 버튼을 눌러주세요.',
    };
  }

  return {
    isUserAction: true,
    friendlyMessage:
      `Ego 브라우저 창에서 사용자 확인(권한 팝업·로그인 등)이 필요합니다. 브라우저에서 확인을 마친 뒤 [완료 후 계속하기]를 눌러주세요. (상세: ${msg.slice(0, 140)})`,
  };
}

export function mapImageProviderToWeb(
  provider: ImageGenerationProvider,
): WebAiProvider | null {
  switch (provider) {
    case 'browser-flow':
      return 'google-flow';
    case 'browser-muse':
      return 'muse-ai';
    case 'cli-muse':
    case 'gemini-api':
      return null;
  }
}

export function mapVideoProviderToWeb(
  provider: VideoGenerationProvider,
): WebAiProvider | null {
  switch (provider) {
    case 'browser-flow':
      return 'google-flow';
    case 'browser-muse':
      return 'muse-ai';
    case 'cli-muse':
    case 'ken-burns-local':
    case 'gemini-api':
      return null;
  }
}

export function buildWebAiPlanPrompt(input: PlanGenerationInput): string {
  const isShorts = input.format === 'shorts';
  const videoGuide = getVideoProviderPlanningGuide(input.videoProvider);
  const hasExplicitSceneCount = typeof input.sceneCount === 'number' && input.sceneCount > 0;
  const suggestedScenes =
    input.sceneCount ??
    (isShorts
      ? Math.max(3, Math.min(6, Math.round(input.targetDurationSec / videoGuide.defaultSec)))
      : Math.max(4, Math.min(10, Math.round(input.targetDurationSec / videoGuide.defaultSec))));
  const avgSceneSec = Math.max(
    videoGuide.minSec,
    Math.min(videoGuide.maxSec, Math.round(input.targetDurationSec / suggestedScenes)),
  );

  const hasCustomTone = Boolean(input.tone?.trim());
  const additionalPromptText = input.additionalPrompt?.trim();
  const includeNarration = input.includeNarration !== false;
  const narrationStyle = input.narrationStyle ?? 'voiceover';
  const isCharacterDialogue = includeNarration && narrationStyle === 'dialogue';
  const narrationLangMeta =
    NARRATION_LANGUAGE_OPTIONS.find((opt) => opt.id === (input.narrationLanguage ?? 'ko')) ??
    NARRATION_LANGUAGE_OPTIONS[0];

  return [
    `유튜브 ${isShorts ? '쇼츠(세로 9:16)' : '롱폼(가로 16:9)'} 짧은 영상 대본과 장면 아이디어를 짜주세요.`,
    `- 주제: ${input.topic}`,
    ...(additionalPromptText
      ? [`- 추가 기획 요청 사항 (최우선 반영): ${additionalPromptText}`]
      : []),
    `- 전체 길이: 약 ${input.targetDurationSec}초 (${
      hasExplicitSceneCount
        ? `장면 정확히 ${suggestedScenes}개, 장면당 평균 약 ${avgSceneSec}초`
        : `장면 ${suggestedScenes}개 내외, 장면당 ${videoGuide.minSec}~${videoGuide.maxSec}초`
    })`,
    `- 사용할 영상 생성 도구: ${videoGuide.label} (${videoGuide.note})`,
    `- 분위기(톤앤매너): ${
      hasCustomTone
        ? input.tone.trim()
        : '자동 설정 (주제에 가장 잘 어울리는 톤앤매너를 정해 JSON의 tone 필드에 한국어로 작성하고 전체 대본에 반영)'
    }`,
    `- 그림 스타일(화풍): ${input.artStyle}`,
    `- 내레이션 설정: ${
      includeNarration
        ? isCharacterDialogue
          ? `내레이션 포함 [스타일 1: 영상 속 인물의 대사] — 각 장면의 narration은 반드시 ${narrationLangMeta.promptName}로 인물이 직접 말하는 자연스러운 대사로 작성하고, videoPrompt와 videoPromptKo에도 해당 대사 원문("...")과 입모양(lip-sync)·표정·발화 연출을 반드시 포함하세요.`
          : `내레이션 포함 [스타일 2: 설명용 내레이션 (TTS)] — 각 장면의 narration은 반드시 ${narrationLangMeta.promptName}로 별도 TTS 음성 생성용 설명 대본으로 작성하고, videoPrompt와 videoPromptKo에는 대사나 말하는 연출을 절대 넣지 마세요(no spoken dialogue, no talking).`
        : '내레이션 미포함 — 모든 장면의 narration은 반드시 빈 문자열 ""로 비우고 시각 연출과 BGM 중심으로 구성'
    }`,
    '- 등장인물 국적/성별/연령대 규칙: 인간 등장인물의 국적은 기본적으로 한국인(Korean)으로 설정하세요(주제나 추가 요청에서 외국인·동물·가상 캐릭터를 명시한 경우 제외). 성별과 연령대는 주제와 상황에 가장 어울리도록 자동 설정하되, 추가 기획 요청 사항에 지정된 경우 최우선 반영하세요. 모든 영문 프롬프트(visualPrompt, imagePrompt, videoPrompt, thumbnailPlan.visualPrompt)에도 한국인(Korean)과 성별·연령대를 일관되게 명시하세요.',
    '- Google Flow 정책 오탐 방지 규칙: 모든 영문/한글 imagePrompt·videoPrompt에서 신체 부위·밀착 접촉 표현("chest", "body", "slides hands under", "hand contact", "presses cheek against", "nuzzles", "cuddling", "hugging tightly")과 미성년자 오인 유발 단어("girl", "boy", "child", "tiny", "chibi", 불필요한 "the mother") 사용을 피하고, "gently holds and smiles warmly", "standing peacefully beside"처럼 단순하고 중립적인 동작으로 묘사하세요.',
    '',
    '아래 항목이 들어간 하나의 JSON 코드 블록(```json ... ```)으로 정리해 주세요:',
    '- titleCandidates: 제목 후보 2개 배열',
    '- selectedTitle: 대표 제목 문자열',
    '- tone: 주제에 어울리는 톤앤매너 한 줄 (한국어)',
    '- hook: 첫 2초 시선 집중 한국어 멘트',
    '- summary: 영상 전체 한 줄 요약 (한국어)',
    '- characters: [{ "key": "char1", "name": "캐릭터 이름", "description": "한국어 설명", "visualPrompt": "English character turnaround sheet prompt with Korean nationality, gender, age, art style, multiple angles (front/side/three-quarter/back), varied facial expressions and poses, subject only isolated on plain solid white background, no background, no scenery", "visualPromptKo": "위 visualPrompt와 1:1 대응하는 자연스러운 한국어 캐릭터 시트 프롬프트 (배경 없이 다양한 각도·표정·자세 포함)" }]',
    '- locations: 주요 반복 공간/배경 에셋 1~3곳 (중요: 같은 물리적 장소를 낮/저녁·조명·날씨 변화만으로 별도 공간으로 나누지 말고 물리적 장소당 반드시 1개만 생성하며, 시간대·조명 변화는 각 장면의 imagePrompt에만 묘사하세요) [{ "key": "loc1", "name": "공간 이름", "description": "한국어 설명", "visualPrompt": "English single full-frame COMPLETELY EMPTY unoccupied establishing shot prompt with strictly NO people, NO characters, NO animals, NO pets anywhere, ONE single uninterrupted view filling the entire frame, strictly no split-screen, no multi-panel collage, no multiple angles in one image, matching art style", "visualPromptKo": "위 visualPrompt와 1:1 대응하는 자연스러운 한국어 단일 컷 빈 공간 배경 프롬프트 (인물·동물·캐릭터 절대 없음, 분할 화면·다중 컷 금지)" }]',
    '- props: 이야기에 반복 등장하거나 중요한 핵심 소품 1~3개 (없으면 빈 배열) [{ "key": "prop1", "name": "소품 이름", "description": "한국어 설명", "visualPrompt": "English isolated prop turnaround design sheet prompt showing the object only from multiple angles (front/side/three-quarter/detail views) on plain solid white background, no background, no scenery, no people, matching art style", "visualPromptKo": "위 visualPrompt와 1:1 대응하는 자연스러운 한국어 소품 시트 프롬프트 (배경 없이 다양한 각도 포함)" }]',
    `- scenes: ${
      hasExplicitSceneCount ? `정확히 ${suggestedScenes}개 장면 ` : ''
    }[{ "title": "장면 제목", "narration": "${
      includeNarration
        ? isCharacterDialogue
          ? `${narrationLangMeta.promptName} 인물 대사`
          : `${narrationLangMeta.promptName} 설명용 내레이션`
        : ''
    }", "cameraMovement": "Gentle zoom in", "durationSec": ${avgSceneSec}, "characterKeys": ["char1"], "locationKeys": ["loc1"], "propKeys": ["prop1"], "imagePrompt": "English scene image prompt with art style", "imagePromptKo": "위 imagePrompt와 1:1 대응하는 한국어 장면 프롬프트", "videoPrompt": "${
      isCharacterDialogue
        ? `English video motion prompt including the character speaking the exact ${narrationLangMeta.promptName} dialogue in quotes with natural lip-sync and expression`
        : includeNarration
          ? 'English video motion prompt focusing on silent visual action and camera movement only (no spoken dialogue, no talking)'
          : 'English video motion prompt'
    }", "videoPromptKo": "${
      isCharacterDialogue
        ? '위 videoPrompt와 1:1 대응하는 한국어 영상 모션 프롬프트 (인물 대사 원문과 발화·표정 연출 포함)'
        : includeNarration
          ? '위 videoPrompt와 1:1 대응하는 한국어 영상 모션 프롬프트 (대사·말하기 연출 제외, 시각 동작 중심)'
          : '위 videoPrompt와 1:1 대응하는 한국어 영상 모션 프롬프트'
    }", "bgmMood": "Warm acoustic" }]`,
    includeNarration
      ? isCharacterDialogue
        ? `  * 중요(인물 대사 포함): 각 장면의 narration은 durationSec 안에 자연스럽게 말할 수 있는 ${narrationLangMeta.promptName} 구어체 대사로 작성하고, 반드시 videoPrompt와 videoPromptKo에 동일한 대사 원문을 따옴표로 포함해 주세요.`
        : `  * 중요(설명용 TTS 대본): 각 장면의 narration은 해당 장면 durationSec 안에 ~0.3초 여유를 두고 TTS가 끝나도록 ${narrationLangMeta.promptName}로 간결하게 작성하고, videoPrompt·videoPromptKo에는 대사나 말하는 연출을 넣지 마세요.`
      : '  * 중요: 내레이션 미포함 영상이므로 모든 장면의 narration 필드는 반드시 빈 문자열 ""로 작성해 주세요.',
    '- thumbnailPlan: { "copyText": "썸네일 큰 글씨", "subText": "보조 글씨", "visualPrompt": "English thumbnail prompt", "visualPromptKo": "위 visualPrompt와 1:1 대응하는 자연스러운 한국어 썸네일 생성 프롬프트" }',
    '- youtubeMeta: { "title": "유튜브 제목", "description": "설명글", "tags": ["쇼츠", "이야기"], "categoryId": "24" }',
  ].join('\n');
}

export class WebAiBrowserService {
  private runner = new EgoBrowserRunner();
  private museCli = new MuseCliService();
  private cancelled = false;
  private egoProfileId = '';

  setEgoProfileId(profileId?: string): void {
    this.egoProfileId = (profileId || '').trim();
  }

  cancel(): void {
    this.cancelled = true;
    this.runner.cancelActive();
    this.museCli.cancel();
  }

  private buildGuardedScript(
    provider: WebAiProvider,
    spaceId: number | null | undefined,
    resumeFromUser: boolean,
    body: string,
    profileId?: string,
  ): string {
    const baseSpaceTitle = getSpaceTitle(provider);
    const effectiveProfileId = (profileId ?? this.egoProfileId ?? '').trim();
    const effectiveSpaceTitle = effectiveProfileId
      ? `${baseSpaceTitle} (${effectiveProfileId})`
      : baseSpaceTitle;
    return `
const SPACE_ID = ${spaceId ?? 'null'};
const RESUME_FROM_USER = ${resumeFromUser ? 'true' : 'false'};
const BASE_SPACE_TITLE = ${JSON.stringify(baseSpaceTitle)};
const SPACE_TITLE = ${JSON.stringify(effectiveSpaceTitle)};
const REQUESTED_PROFILE_ID = ${JSON.stringify(effectiveProfileId)};
const HOST_HINTS = ${JSON.stringify(getProviderHostHints(provider))};
const matchesHost = (u) => {
  const lower = (u || "").toLowerCase();
  return HOST_HINTS.some((h) => lower.includes(h));
};
const IS_FLOW_PROVIDER = ${provider === 'google-flow' ? 'true' : 'false'};
const emitResult = (obj) => console.log("__FLOWCUT_RESULT__:" + JSON.stringify(obj));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let activeSpaceId = SPACE_ID;
let task = null;
let page = null;
const finishKeepPage = async () => {
  if (task && page) {
    try {
      await task.finish({ keep: [page.label] });
    } catch {}
  }
};

try {
  let defaultProfileId = "";
  if (!REQUESTED_PROFILE_ID) {
    try {
      const profRes = typeof listProfiles === "function" ? await listProfiles() : null;
      const profList = Array.isArray(profRes)
        ? profRes
        : (profRes && Array.isArray(profRes.profiles) ? profRes.profiles : []);
      const def = profList.find((p) => p && p.isDefault);
      if (def && typeof def.id === "string") defaultProfileId = def.id;
    } catch {}
  }
  const TARGET_PROFILE_ID = REQUESTED_PROFILE_ID || defaultProfileId;
  const matchesProfile = (s) => !TARGET_PROFILE_ID || !s.profileId || s.profileId === TARGET_PROFILE_ID;

  const spaces = await listTaskSpaces();
  const entry =
    (SPACE_ID !== null ? spaces.find((s) => s.id === SPACE_ID && matchesProfile(s)) : undefined) ??
    spaces.find((s) => s.name === SPACE_TITLE && matchesProfile(s)) ??
    spaces.find((s) => s.name === BASE_SPACE_TITLE && matchesProfile(s));
  if (entry) activeSpaceId = entry.id;

  if (!entry) {
    task = TARGET_PROFILE_ID
      ? await taskSpace(SPACE_TITLE, { profileId: TARGET_PROFILE_ID })
      : await taskSpace(SPACE_TITLE);
  } else if (entry.ownership === "user") {
    task = await claimTaskSpace(entry.id);
  } else if (entry.ownership === "agentDelegatedToUser") {
    task = await takeOverTaskSpace(entry.id);
  } else {
    task = await taskSpace(entry.id);
  }
  activeSpaceId = task.spaceId;

  const existingPages = await task.pages();
  const tabs = await task.tabs();
  if (tabs.length > 0) {
    const isRealTab = (t) => Boolean(t.url) && !t.url.startsWith("chrome://newtab") && t.url !== "about:blank";
    const preferredTab =
      (IS_FLOW_PROVIDER
        ? tabs.find((t) => t.active && matchesHost(t.url) && (t.url || "").includes("/project/")) ??
          tabs.find((t) => matchesHost(t.url) && (t.url || "").includes("/project/"))
        : undefined) ??
      tabs.find((t) => t.active && matchesHost(t.url)) ??
      tabs.find((t) => matchesHost(t.url)) ??
      tabs.find((t) => t.active && isRealTab(t)) ??
      tabs[0];
    page = preferredTab.label
      ? task.page(preferredTab.label)
      : await task.adopt(preferredTab.page);
  }
  if (!page) {
    page = existingPages[0] ?? (await task.newPage());
  }

${body}
} catch (err) {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const isControlOrPermission = /permission prompt|user now controls|Wait for the user|takeOverTaskSpace|delegated to user|ownership/i.test(rawMsg);
  if (isControlOrPermission) {
    console.log("[flowcut-control-or-permission]", rawMsg);
    let caughtFlowProjectUrl = undefined;
    if (IS_FLOW_PROVIDER && page) {
      try {
        const u = await page.evaluate(() =>
          location.href.includes("/project/")
            ? location.href.replace(/\\/edit\\/.*$/, "").replace(/[?#].*$/, "")
            : ""
        );
        if (u) caughtFlowProjectUrl = u;
      } catch {}
    }
    await finishKeepPage();
    const isNotif = /notification/i.test(rawMsg);
    const shortDetail = rawMsg.replace(/\\s+/g, " ").trim().slice(0, 140);
    emitResult({
      status: "needs_user_action",
      taskSpaceId: activeSpaceId ?? 0,
      flowProjectUrl: caughtFlowProjectUrl,
      message: isNotif
        ? 'Ego 브라우저 상단에 "알림 권한" 팝업이 떴습니다. 브라우저 창에서 [차단] 또는 [허용]을 누른 뒤 아래 [확인 완료] 버튼을 눌러주세요.'
        : 'Ego 브라우저 창에서 사용자 확인(권한 팝업·로그인 등)이 필요합니다. 브라우저에서 확인을 마친 뒤 아래 [확인 완료] 버튼을 눌러주세요. (상세: ' + shortDetail + ')'
    });
  } else {
    await finishKeepPage();
    emitResult({
      status: "failed",
      taskSpaceId: activeSpaceId ?? 0,
      message: rawMsg
    });
  }
}
`;
  }

  private buildAuthCheckSnippet(provider: WebAiProvider, flowUrl?: string): string {
    const targetUrl =
      provider === 'google-flow'
        ? flowUrl || WEB_AI_PROVIDERS['google-flow'].url
        : WEB_AI_PROVIDERS[provider].url;

    const captchaHelperSnippet = `
  const isNodeVisibleAndInView = (el) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) {
        return false;
      }
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return (
      r.width >= 60 &&
      r.height >= 60 &&
      r.right > 0 &&
      r.bottom > 0 &&
      r.left < window.innerWidth &&
      r.top < window.innerHeight
    );
  };
  const hasVisibleCaptchaChallenge = () => {
    const cfChallenge = document.querySelector("#challenge-running");
    if (cfChallenge && isNodeVisibleAndInView(cfChallenge)) return true;
    const frames = [...document.querySelectorAll('iframe[src*="recaptcha"], iframe[src*="turnstile"], iframe[src*="hcaptcha"]')];
    return frames.some((el) => {
      const src = (el.getAttribute("src") || "").toLowerCase();
      if (src.includes("size=invisible") || el.closest(".grecaptcha-badge")) return false;
      if (!isNodeVisibleAndInView(el)) return false;
      const r = el.getBoundingClientRect();
      if (src.includes("recaptcha") && src.includes("/anchor") && r.height < 100) return false;
      return true;
    });
  };`;

    const authEvalBody =
      provider === 'chatgpt'
        ? `
  ${captchaHelperSnippet}
  const href = location.href;
  const text = document.body?.innerText || "";
  const isVis = (el) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 16 && r.height >= 12;
  };
  const isAuthPage = href.includes("auth.openai.com") || href.includes("/auth/login");
  const hasProfileBtn = [...document.querySelectorAll('[data-testid="profile-button"], button[aria-label*="프로필"], button[aria-label*="Profile"]')].some(isVis);
  const hasVisibleLoginControl = !hasProfileBtn && (
    [...document.querySelectorAll('button[data-testid="login-button"], a[data-testid="login-button"], button[data-testid="signup-button"], a[href*="/auth/login"]')].some(isVis) ||
    [...document.querySelectorAll('header button, header a, nav button, nav a, [role="dialog"] button, [role="dialog"] a')].filter(isVis).some((el) => {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      return /^(Log in|Sign up|Sign up for free|로그인|회원가입|무료로 회원가입)$/i.test(t);
    })
  );
  const hasLoginModal = [...document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"]')].filter(isVis).some((dlg) => {
    const dt = (dlg.innerText || "").trim();
    return /계속하려면\\s*로그인|로그인\\s*또는\\s*회원가입|Log\\s*in\\s*or\\s*sign\\s*up|Welcome\\s*back|다시\\s*오신\\s*것을/i.test(dt);
  });
  const hasPromptBox = Boolean(document.querySelector('#prompt-textarea, textarea, [contenteditable="true"]'));
  const hasLoginBtn = hasVisibleLoginControl || hasLoginModal || (/Log in|Sign up|로그인|회원가입/i.test(text) && !hasPromptBox);
  const hasCaptcha = hasVisibleCaptchaChallenge();
  return { isAuthPage, hasLoginBtn, hasCaptcha, href };`
        : provider === 'gemini-web'
          ? `
  ${captchaHelperSnippet}
  const href = location.href;
  const text = document.body?.innerText || "";
  const isAuthPage = href.includes("accounts.google.com") || href.includes("consent.google.com");
  const hasPromptBox = Boolean(document.querySelector('rich-textarea .ql-editor, [role="textbox"][contenteditable="true"], textarea'));
  const hasLoginBtn = /Sign in|로그인/i.test(text) && !hasPromptBox;
  const hasCaptcha = hasVisibleCaptchaChallenge();
  return { isAuthPage, hasLoginBtn, hasCaptcha, href };`
          : provider === 'muse-ai'
            ? `
  ${captchaHelperSnippet}
  const href = location.href;
  const text = document.body?.innerText || "";
  const isAuthPage = href.includes("/login") || href.includes("/signin") || href.includes("/auth") || href.includes("accounts.google.com");
  const hasPromptBox = Boolean(document.querySelector('textarea[placeholder="메시지 보내기"], textarea[aria-label="메시지 보내기"], textarea'));
  const hasChatLog = Boolean(document.querySelector('[role="log"]'));
  const hasLoginBtn = /Sign in|Log in|로그인|Get started|시작하기/i.test(text) && !hasPromptBox && !hasChatLog;
  const hasCaptcha = hasVisibleCaptchaChallenge();
  return { isAuthPage, hasLoginBtn, hasCaptcha, href };`
          : `
  ${captchaHelperSnippet}
  const href = location.href;
  const text = document.body?.innerText || "";
  const isAuthPage = href.includes("accounts.google.com") || href.includes("signin");
  const isProjectUrl = href.includes("/project/");
  const isVis = (el) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width >= 20 && r.height >= 12;
  };
  const hasVisiblePrompt = [...document.querySelectorAll('.ProseMirror, textarea, [contenteditable="true"], [role="textbox"]')].some(isVis);
  const hasNewProjBtn = [...document.querySelectorAll('button, a, [role="button"]')].some((el) => {
    if (!isVis(el)) return false;
    const t = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
    return /새 프로젝트|New project|프로젝트 만들기|Create project/i.test(t);
  });
  const hasLoginBtn = /Sign in|로그인|Get started/i.test(text) && !isProjectUrl && !hasVisiblePrompt && !hasNewProjBtn;
  const hasCaptcha = hasVisibleCaptchaChallenge();
  return { isAuthPage, hasLoginBtn, hasCaptcha, href };`;

    const handoffMessage =
      provider === 'chatgpt'
        ? 'Ego 브라우저에서 ChatGPT 무료 계정 로그인(또는 보안 확인)을 완료한 뒤 [완료 후 계속하기]를 눌러주세요.'
        : provider === 'gemini-web'
          ? 'Ego 브라우저에서 Google 계정 로그인을 완료해 Gemini 화면이 보이면 [완료 후 계속하기]를 눌러주세요.'
          : provider === 'muse-ai'
            ? 'Ego 브라우저에서 Muse AI 로그인(또는 보안 확인)을 완료한 뒤 [완료 후 계속하기]를 눌러주세요.'
            : 'Ego 브라우저에서 Google Flow 로그인(또는 보안 확인)을 완료한 뒤 [완료 후 계속하기]를 눌러주세요.';

    return `
const currentUrl = await page.evaluate(() => location.href);
if (!matchesHost(currentUrl)) {
  await page.goto(${JSON.stringify(targetUrl)}, { timeout: 45000 });
  await page.waitForLoadState("domcontentloaded");
  await sleep(1500);
}
const authState = await page.evaluate(() => {
  ${authEvalBody}
});
if (authState.isAuthPage || authState.hasLoginBtn || authState.hasCaptcha) {
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    message: ${JSON.stringify(handoffMessage)}
  });
  return;
}
`;
  }

  private buildDownloadHelpersSnippet(downloadButtonSelectors: string): string {
    return `
const tryClickAny = async (selectorList, label) => {
  for (const sel of selectorList.split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      await page.click(sel, { label, timeout: 3000 });
      return true;
    } catch {
      // try next
    }
  }
  return false;
};

const downloadAssetToPath = async (mediaUrl, outputPath, allowDownloadButtonClick, preferCdpCapture = false) => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  let downloaded = false;

  const isValidSavedAsset = async (filePath) => {
    const st = await fs.stat(filePath).catch(() => null);
    if (!st || st.size <= 1024) return false;
    try {
      const fh = await fs.open(filePath, "r");
      const buf = Buffer.alloc(64);
      const { bytesRead } = await fh.read(buf, 0, 64, 0);
      await fh.close();
      const head = buf.subarray(0, bytesRead).toString("utf8").trimStart().toLowerCase();
      if (head.startsWith("<!doctype") || head.startsWith("<html")) return false;
      return true;
    } catch {
      return false;
    }
  };

  const getDownloadDirs = async () => {
    const candidates = [
      path.join(os.homedir(), "Downloads"),
      process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Downloads") : "",
    ].filter(Boolean);
    const unique = [...new Set(candidates)];
    const existing = [];
    for (const dir of unique) {
      const st = await fs.stat(dir).catch(() => null);
      if (st && st.isDirectory()) existing.push(dir);
    }
    return existing;
  };

  const snapshotDownloadDir = async () => {
    const snap = new Map();
    const dirs = await getDownloadDirs();
    for (const dir of dirs) {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(dir, entry.name);
        const st = await fs.stat(fullPath).catch(() => null);
        if (st) {
          snap.set(fullPath, { mtimeMs: st.mtimeMs, size: st.size });
        }
      }
    }
    return snap;
  };

  const isTempDownloadName = (name) => {
    const lower = name.toLowerCase();
    return (
      lower.startsWith(".") ||
      lower.endsWith(".crdownload") ||
      lower.endsWith(".part") ||
      lower.endsWith(".tmp") ||
      lower.endsWith(".download")
    );
  };

  const matchesExpectedMediaExt = (name, targetPath) => {
    const targetLower = (targetPath || "").toLowerCase();
    const ext = path.extname(name).toLowerCase();
    if (/\\.(mp4|webm|mov)$/.test(targetLower)) {
      return [".mp4", ".webm", ".mov", ".mkv"].includes(ext);
    }
    if (/\\.(png|jpg|jpeg|webp|gif|avif)$/.test(targetLower)) {
      return [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].includes(ext);
    }
    return true;
  };

  const findNewDownloadedAsset = async (beforeSnap, startedAtMs) => {
    const dirs = await getDownloadDirs();
    let hasInProgress = false;
    let newestMatch = null;
    for (const dir of dirs) {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(dir, entry.name);
        const st = await fs.stat(fullPath).catch(() => null);
        if (!st) continue;
        if (isTempDownloadName(entry.name)) {
          if (st.mtimeMs >= startedAtMs - 2000) {
            hasInProgress = true;
          }
          continue;
        }
        if (!matchesExpectedMediaExt(entry.name, outputPath)) continue;
        if (st.size <= 1024 || st.mtimeMs < startedAtMs - 2000) continue;
        const prev = beforeSnap.get(fullPath);
        if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) continue;
        if (!newestMatch || st.mtimeMs > newestMatch.mtimeMs) {
          newestMatch = { fullPath, mtimeMs: st.mtimeMs };
        }
      }
    }
    return { readyPath: newestMatch ? newestMatch.fullPath : null, hasInProgress };
  };

  const claimDownloadedFile = async (srcPath, destPath) => {
    const st1 = await fs.stat(srcPath).catch(() => null);
    if (!st1 || st1.size <= 1024) return false;
    await new Promise((r) => setTimeout(r, 250));
    const st2 = await fs.stat(srcPath).catch(() => null);
    if (!st2 || st2.size <= 1024 || st1.size !== st2.size) return false;
    if (!(await isValidSavedAsset(srcPath))) return false;
    try {
      await fs.copyFile(srcPath, destPath);
      if (await isValidSavedAsset(destPath)) {
        await fs.unlink(srcPath).catch(() => {});
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  };

  // Step 1: Direct URL download first (upgrading Flow grid =s512-rw thumbnails to full-res =s0)
  if (mediaUrl) {
    if (mediaUrl.startsWith("data:")) {
      const idx = mediaUrl.indexOf(",");
      if (idx !== -1) {
        const b64 = mediaUrl.slice(idx + 1);
        await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
        downloaded = await isValidSavedAsset(outputPath);
      }
    } else if (mediaUrl.startsWith("blob:")) {
      try {
        const b64 = await page.evaluate(async (blobUrl) => {
          const res = await fetch(blobUrl);
          const buf = await res.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          return btoa(binary);
        }, mediaUrl);
        await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
        downloaded = await isValidSavedAsset(outputPath);
      } catch {}
    } else {
      const upgraded = mediaUrl.includes("flow.google.com/asb/")
        ? mediaUrl.replace(/=s\\d+[^/?#]*$/i, "=s0")
        : mediaUrl;
      const urlCandidates = upgraded !== mediaUrl ? [upgraded, mediaUrl] : [mediaUrl];

      for (const candidateUrl of urlCandidates) {
        try {
          const fetchRes = await page.fetch(candidateUrl, { saveAs: outputPath, timeout: 15000 }).catch(() => null);
          if (fetchRes && fetchRes.ok !== false && (await isValidSavedAsset(outputPath))) {
            downloaded = true;
            break;
          }
        } catch {}

        // Fallback: Node fetch for public/signed CDN URLs blocked by page CORS
        try {
          const resp = await fetch(candidateUrl, { signal: AbortSignal.timeout(10000) });
          if (resp.ok) {
            const arr = await resp.arrayBuffer();
            await fs.writeFile(outputPath, Buffer.from(arr));
            if (await isValidSavedAsset(outputPath)) {
              downloaded = true;
              break;
            }
          }
        } catch {}
      }
      // Step 1b: Same-origin tab fetch (inherits browser Google session cookies, bypasses CORS)
      if (!downloaded && !preferCdpCapture) {
        for (const candidateUrl of urlCandidates) {
          if (!candidateUrl.startsWith("http://") && !candidateUrl.startsWith("https://")) continue;
          let dlPage = null;
          try {
            dlPage = await task.newPage();
            const navDlPromise = dlPage.waitForEvent("download", { timeout: 12000 }).catch(() => null);
            await dlPage.goto(candidateUrl, { timeout: 20000 }).catch(() => null);
            const navDl = await Promise.race([
              navDlPromise,
              new Promise((r) => setTimeout(() => r(null), 500)),
            ]);
            if (navDl) {
              await navDl.saveAs(outputPath);
              if (await isValidSavedAsset(outputPath)) {
                downloaded = true;
                break;
              }
            }
            const finalUrl = await dlPage.evaluate(() => location.href).catch(() => candidateUrl);
            const fRes = await dlPage.fetch(finalUrl, { saveAs: outputPath, timeout: 15000 }).catch(() => null);
            if (fRes && fRes.ok !== false && (await isValidSavedAsset(outputPath))) {
              downloaded = true;
              break;
            }
            const b64 = await dlPage.evaluate(async (u) => {
              const r = await fetch(u, { credentials: "include" });
              if (!r.ok) return "";
              const ct = (r.headers.get("content-type") || "").toLowerCase();
              if (ct.includes("text/html")) return "";
              const buf = await r.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let binary = "";
              const chunk = 0x8000;
              for (let i = 0; i < bytes.length; i += chunk) {
                binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
              }
              return btoa(binary);
            }, finalUrl).catch(() => "");
            if (b64) {
              await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
              if (await isValidSavedAsset(outputPath)) {
                downloaded = true;
                break;
              }
            }
            const canvasB64 = await dlPage.evaluate(() => {
              const img = document.querySelector("img");
              if (!img || !img.complete || img.naturalWidth < 100 || img.naturalHeight < 100) return "";
              const c = document.createElement("canvas");
              c.width = img.naturalWidth;
              c.height = img.naturalHeight;
              const ctx = c.getContext("2d");
              if (!ctx) return "";
              ctx.drawImage(img, 0, 0);
              const dataUrl = c.toDataURL("image/png");
              const idx = dataUrl.indexOf(",");
              return idx === -1 ? "" : dataUrl.slice(idx + 1);
            }).catch(() => "");
            if (canvasB64) {
              await fs.writeFile(outputPath, Buffer.from(canvasB64, "base64"));
              if (await isValidSavedAsset(outputPath)) {
                downloaded = true;
                break;
              }
            }
          } catch {
            // ignore and try next candidate
          } finally {
            if (dlPage) {
              await dlPage.close().catch(() => {});
            }
          }
        }
      }
    }

    // Step 1c: Direct main-page <img> canvas fallback (works for revoked blob: URLs like Gemini & same-origin/CORS-allowed <img>)
    if (!downloaded) {
        try {
          const mainCanvasB64 = await page.evaluate((targetUrl) => {
            const imgs = [...document.querySelectorAll("img")];
            const img =
              imgs.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetUrl) ||
              imgs.find((el) => el.currentSrc === targetUrl);
            if (!img || !img.complete || img.naturalWidth < 100 || img.naturalHeight < 100) return "";
            const c = document.createElement("canvas");
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const ctx = c.getContext("2d");
            if (!ctx) return "";
            ctx.drawImage(img, 0, 0);
            const dataUrl = c.toDataURL("image/png");
            const idx = dataUrl.indexOf(",");
            return idx === -1 ? "" : dataUrl.slice(idx + 1);
          }, mediaUrl).catch(() => "");
          if (mainCanvasB64) {
            await fs.writeFile(outputPath, Buffer.from(mainCanvasB64, "base64"));
            if (await isValidSavedAsset(outputPath)) {
              downloaded = true;
            }
          }
        } catch {}
      }
      // Step 1d: Direct CDP element screenshot for Gemini (avoids download permission popups & tab disconnects)
      if (!downloaded && preferCdpCapture) {
        const captureTargetImg = async (inLightbox) => {
          await page.evaluate(({ targetUrl, inLightbox }) => {
            const pool = inLightbox
              ? [...document.querySelectorAll('[role="dialog"] img, .cdk-overlay-pane img, img')]
              : [...document.querySelectorAll("model-response img, generated-image img, img")];
            const vis = pool.filter((el) => {
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 150 && r.height >= 150;
            });
            let best = null;
            if (!inLightbox && targetUrl) {
              best = vis.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetUrl) || null;
            }
            if (!best) {
              vis.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (rb.width * rb.height) - (ra.width * ra.height);
              });
              best = vis[0] || null;
            }
            if (best) best.scrollIntoView({ block: "center", inline: "center" });
          }, { targetUrl: mediaUrl, inLightbox }).catch(() => {});
          await new Promise((r) => setTimeout(r, 250));

          const clip = await page.evaluate(({ targetUrl, inLightbox }) => {
            const pool = inLightbox
              ? [...document.querySelectorAll('[role="dialog"] img, .cdk-overlay-pane img, img')]
              : [...document.querySelectorAll("model-response img, generated-image img, img")];
            const vis = pool.filter((el) => {
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 150 && r.height >= 150;
            });
            let best = null;
            if (!inLightbox && targetUrl) {
              best = vis.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetUrl) || null;
            }
            if (!best) {
              vis.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (rb.width * rb.height) - (ra.width * ra.height);
              });
              best = vis[0] || null;
            }
            if (!best) return null;
            const r = best.getBoundingClientRect();
            const x = Math.max(0, Math.round(r.left));
            const y = Math.max(0, Math.round(r.top));
            const width = Math.max(0, Math.min(window.innerWidth - x, Math.round(r.width)));
            const height = Math.max(0, Math.min(window.innerHeight - y, Math.round(r.height)));
            return { x, y, width, height };
          }, { targetUrl: mediaUrl, inLightbox }).catch(() => null);
          if (!clip || clip.width < 120 || clip.height < 120) return false;
          for (const scale of [2, 1]) {
            const shot = await page.cdp("Page.captureScreenshot", {
              format: "png",
              clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale },
            }).catch(() => null);
            if (shot && shot.data) {
              await fs.writeFile(outputPath, Buffer.from(shot.data, "base64"));
              if (await isValidSavedAsset(outputPath)) {
                return true;
              }
            }
          }
          return false;
        };

        try {
          const imgSel = await page.evaluate((targetUrl) => {
            document.querySelectorAll("[data-flowcut-gem-img]").forEach((el) => el.removeAttribute("data-flowcut-gem-img"));
            const imgs = [...document.querySelectorAll("img")].filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width >= 150 && r.height >= 150;
            });
            const match =
              (targetUrl ? imgs.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetUrl) : null) ||
              imgs[imgs.length - 1];
            if (!match) return "";
            match.scrollIntoView({ block: "center", inline: "center" });
            match.setAttribute("data-flowcut-gem-img", "1");
            return '[data-flowcut-gem-img="1"]';
          }, mediaUrl).catch(() => "");

          if (imgSel) {
            const opened = await page.click(imgSel, { label: "open Gemini image lightbox", timeout: 4000 }).then(() => true).catch(() => false);
            if (opened) {
              await new Promise((r) => setTimeout(r, 900));
              downloaded = await captureTargetImg(true);
              await page.keyboard.press("Escape").catch(() => {});
              await new Promise((r) => setTimeout(r, 300));
            }
          }
          if (!downloaded) {
            downloaded = await captureTargetImg(false);
          }
        } catch {}
      }
  }

  // Step 2: UI download flow (direct button -> card three-dots menu -> click image lightbox -> lightbox download / three-dots menu)
  if (!downloaded && allowDownloadButtonClick && !preferCdpCapture) {
    try {
      const countOpenMenuItems = async () => {
        return await page.evaluate(() => {
          const isVis = (el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
            const r = el.getBoundingClientRect();
            return r.width >= 8 && r.height >= 8;
          };
          return [
            ...document.querySelectorAll(
              '[role="menuitem"], [role="option"], .mat-mdc-menu-panel button, [role="menu"] button, .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button',
            ),
          ].filter(isVis).length;
        }).catch(() => 0);
      };

      const findSubmenuDownloadItemSel = async () => {
        return await page.evaluate(() => {
          document.querySelectorAll("[data-flowcut-subdl]").forEach((el) => el.removeAttribute("data-flowcut-subdl"));
          const isVis = (el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
            const r = el.getBoundingClientRect();
            return r.width >= 8 && r.height >= 8;
          };
          const items = [
            ...document.querySelectorAll(
              '[role="menu"] [role="menuitem"], [role="menu"] [role="option"], [role="menu"] button, .mat-mdc-menu-panel [role="menuitem"], .mat-mdc-menu-panel button, .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="option"], .cdk-overlay-pane button',
            ),
          ].filter(isVis);
          if (items.length === 0) return "";
          const getMeta = (el) => {
            const iconText = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
              .map((m) => (m.textContent || "").trim())
              .join(" ");
            return [
              el.innerText || "",
              el.getAttribute("aria-label") || "",
              el.getAttribute("title") || "",
              el.getAttribute("mattooltip") || "",
              el.getAttribute("data-tooltip") || "",
              iconText,
            ].join(" ").trim();
          };
          const excludeRe = /복사|Copy|공유|Share|삭제|Delete|신고|Report|취소|Cancel|닫기|Close|편집|Edit/i;
          const origRe = /원본\\s*크기|full\\s*size|original|원본\\s*다운로드|원본/i;
          const dlRe = /이미지\\s*다운로드|다운로드|Download|파일로\\s*저장|저장|Save|\\b(download|file_download|save_alt)\\b/i;
          const chosen =
            items.find((el) => origRe.test(getMeta(el))) ||
            items.find((el) => dlRe.test(getMeta(el))) ||
            items.find((el) => !excludeRe.test(getMeta(el))) ||
            null;
          if (!chosen) return "";
          chosen.setAttribute("data-flowcut-subdl", "1");
          return '[data-flowcut-subdl="1"]';
        }).catch(() => "");
      };

      const clickAndSaveDownload = async (sel, actionLabel) => {
        if (!sel) return false;
        const beforeMenuCount = await countOpenMenuItems();
        const startedAtMs = Date.now();
        const beforeSnap = await snapshotDownloadDir();
        let resolvedDl = null;
        let dlSettled = false;
        const downloadPromise = page
          .waitForEvent("download", { timeout: 25000 })
          .then((dl) => {
            resolvedDl = dl;
            dlSettled = true;
            return dl;
          })
          .catch(() => {
            dlSettled = true;
            return null;
          });
        const clickedDl = await page.click(sel, { label: actionLabel, timeout: 6000 }).then(() => true).catch(() => false);
        if (!clickedDl) return false;

        let clickedSubmenu = false;
        for (let i = 0; i < 6; i++) {
          if (resolvedDl) break;
          const earlyCheck = await findNewDownloadedAsset(beforeSnap, startedAtMs);
          if (earlyCheck.readyPath) break;
          await new Promise((r) => setTimeout(r, 250));
          if (resolvedDl) break;
          const earlyCheckAfterWait = await findNewDownloadedAsset(beforeSnap, startedAtMs);
          if (earlyCheckAfterWait.readyPath) break;
          const curMenuCount = await countOpenMenuItems();
          if (curMenuCount > beforeMenuCount) {
            const subSel = await findSubmenuDownloadItemSel();
            if (subSel) {
              const subOk = await page
                .click(subSel, { label: "select download menu item", timeout: 6000 })
                .then(() => true)
                .catch(() => false);
              if (subOk) {
                clickedSubmenu = true;
                break;
              }
            }
          }
        }

        let deadline = Date.now() + (clickedSubmenu ? 25000 : 12000);
        const maxDeadline = deadline + 15000;
        while (Date.now() < deadline) {
          if (resolvedDl) {
            const activeDl = resolvedDl;
            resolvedDl = null;
            const saveOk = await Promise.race([
              activeDl.saveAs(outputPath).then(() => true).catch(() => false),
              new Promise((r) => setTimeout(() => r(false), 15000)),
            ]);
            if (saveOk && (await isValidSavedAsset(outputPath))) {
              return true;
            }
          }
          const dlCheck = await findNewDownloadedAsset(beforeSnap, startedAtMs);
          if (dlCheck.readyPath && (await claimDownloadedFile(dlCheck.readyPath, outputPath))) {
            return true;
          }
          if (dlCheck.hasInProgress && deadline < maxDeadline) {
            deadline = Math.min(maxDeadline, Date.now() + 5000);
          }
          if (!dlSettled) {
            await Promise.race([
              downloadPromise,
              new Promise((r) => setTimeout(r, 350)),
            ]);
          } else {
            await new Promise((r) => setTimeout(r, 350));
          }
        }

        if ((await countOpenMenuItems()) > beforeMenuCount) {
          await page.keyboard.press("Escape").catch(() => {});
          await new Promise((r) => setTimeout(r, 250));
        }
        return false;
      };

      const findDownloadBtnSel = async (preferMenu, preferLightbox) => {
        return await page.evaluate(({ configuredList, preferMenu, preferLightbox }) => {
          document.querySelectorAll("[data-flowcut-dl-btn]").forEach((el) => el.removeAttribute("data-flowcut-dl-btn"));
          const isVis = (el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
            const r = el.getBoundingClientRect();
            return r.width >= 8 && r.height >= 8;
          };
          const getMetaText = (el) => {
            const iconText = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
              .map((m) => (m.textContent || "").trim())
              .join(" ");
            return [
              el.innerText || "",
              el.getAttribute("aria-label") || "",
              el.getAttribute("title") || "",
              el.getAttribute("mattooltip") || "",
              el.getAttribute("data-tooltip") || "",
              iconText,
            ].join(" ").trim();
          };
          const matchesDownload = (el) => {
            const testId = el.getAttribute("data-test-id") || "";
            const label = getMetaText(el);
            const iconText = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
              .map((m) => (m.textContent || "").trim())
              .join(" ");
            return (
              el.hasAttribute("download") ||
              testId === "download-generated-image-button" ||
              /download/i.test(testId) ||
              /원본\\s*크기\\s*다운로드|이미지\\s*다운로드|다운로드|Download/i.test(label) ||
              /\\b(download|file_download|save_alt)\\b/i.test(iconText)
            );
          };

          const els = [...document.querySelectorAll('a[download], button, a, [role="menuitem"], [role="option"]')].filter(isVis);
          const matches = els.filter(matchesDownload);
          let chosen = null;
          if (preferMenu) {
            const origRe = /원본\\s*크기|full\\s*size|original/i;
            const menuMatches = matches.filter((el) =>
              Boolean(el.closest('[role="menu"], .mat-mdc-menu-panel, .cdk-overlay-pane')),
            );
            chosen =
              menuMatches.find((el) => origRe.test(getMetaText(el))) ||
              menuMatches[0] ||
              matches.find((el) => origRe.test(getMetaText(el))) ||
              matches[matches.length - 1] ||
              null;
          } else if (preferLightbox) {
            chosen =
              matches.find((el) => Boolean(el.closest('[role="dialog"], .cdk-overlay-pane'))) ||
              matches.find((el) => {
                const r = el.getBoundingClientRect();
                return r.top <= window.innerHeight * 0.35 && r.right >= window.innerWidth * 0.5;
              }) ||
              matches[matches.length - 1] ||
              null;
          } else {
            chosen = matches[matches.length - 1] || null;
          }

          if (chosen) {
            chosen.setAttribute("data-flowcut-dl-btn", "1");
            return '[data-flowcut-dl-btn="1"]';
          }
          for (const sel of configuredList.split(",").map((s) => s.trim()).filter(Boolean)) {
            try {
              const match = [...document.querySelectorAll(sel)].find(isVis);
              if (match) {
                match.setAttribute("data-flowcut-dl-btn", "1");
                return '[data-flowcut-dl-btn="1"]';
              }
            } catch {}
          }
          return "";
        }, { configuredList: ${JSON.stringify(downloadButtonSelectors)}, preferMenu, preferLightbox }).catch(() => "");
      };

      const findMoreMenuBtnSel = async (imgRect, inLightbox) => {
        return await page.evaluate(({ imgRect, inLightbox }) => {
          document.querySelectorAll("[data-flowcut-more-btn]").forEach((el) => el.removeAttribute("data-flowcut-more-btn"));
          const isVis = (el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
            const r = el.getBoundingClientRect();
            return r.width >= 8 && r.height >= 8;
          };
          const excludeRe = /계정|Account|프로필|Profile|Main menu|주 메뉴|탐색|Sidebar|삭제|Delete/i;
          const moreRe = /more_vert|more_horiz|옵션\\s*더보기|추가\\s*옵션|더보기|More\\s*options|More\\s*actions|\\bMore\\b/i;
          const btns = [...document.querySelectorAll('button, [role="button"]')].filter((el) => {
            if (!isVis(el)) return false;
            const iconText = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
              .map((m) => (m.textContent || "").trim())
              .join(" ");
            const meta = [
              el.getAttribute("aria-label") || "",
              el.getAttribute("title") || "",
              el.getAttribute("mattooltip") || "",
              el.getAttribute("data-test-id") || "",
              iconText,
            ].join(" ").trim();
            if (!meta || excludeRe.test(meta)) return false;
            return moreRe.test(meta);
          });
          if (btns.length === 0) return "";

          let chosen = null;
          if (inLightbox) {
            chosen =
              btns.find((el) => Boolean(el.closest('[role="dialog"], .cdk-overlay-pane'))) ||
              btns.find((el) => {
                const r = el.getBoundingClientRect();
                return r.top <= window.innerHeight * 0.35 && r.right >= window.innerWidth * 0.5;
              }) ||
              null;
          } else if (imgRect) {
            const near = btns.filter((el) => {
              const r = el.getBoundingClientRect();
              return (
                r.right >= imgRect.left - 90 &&
                r.left <= imgRect.right + 90 &&
                r.bottom >= imgRect.top - 90 &&
                r.top < imgRect.bottom - 4
              );
            });
            const topRight = near.filter((el) => {
              const r = el.getBoundingClientRect();
              const cx = (r.left + r.right) / 2;
              const cy = (r.top + r.bottom) / 2;
              return cx >= (imgRect.left + imgRect.right) / 2 && cy <= (imgRect.top + imgRect.bottom) / 2;
            });
            chosen = topRight[topRight.length - 1] || near[near.length - 1] || null;
          }
          if (!chosen) return "";
          chosen.setAttribute("data-flowcut-more-btn", "1");
          return '[data-flowcut-more-btn="1"]';
        }, { imgRect, inLightbox }).catch(() => "");
      };

      const targetInfo = await page.evaluate((targetSrc) => {
        document.querySelectorAll("[data-flowcut-hover-img]").forEach((el) => el.removeAttribute("data-flowcut-hover-img"));
        const imgs = [...document.querySelectorAll("img")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= 64 && r.height >= 64;
        });
        const match =
          (targetSrc ? imgs.find((el) => (el.currentSrc || el.getAttribute("src") || "") === targetSrc) : null) ||
          imgs[imgs.length - 1];
        if (!match) return { sel: "", rect: null };
        match.scrollIntoView({ block: "center", inline: "center" });
        match.setAttribute("data-flowcut-hover-img", "1");
        const r = match.getBoundingClientRect();
        return {
          sel: '[data-flowcut-hover-img="1"]',
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        };
      }, mediaUrl).catch(() => ({ sel: "", rect: null }));

      const hoverSel = targetInfo?.sel || "";
      const imgRect = targetInfo?.rect || null;

      // Step 2a: Hover image and click direct download button if visible
      if (hoverSel) {
        await page.hover(hoverSel).catch(() => {});
        await new Promise((r) => setTimeout(r, 500));
      }
      const directDlSel = await findDownloadBtnSel(false, false);
      if (directDlSel) {
        downloaded = await clickAndSaveDownload(directDlSel, "download generated asset");
      }

      // Step 2b: Open card top-right three-dots menu and click Download
      if (!downloaded && hoverSel) {
        await page.hover(hoverSel).catch(() => {});
        await new Promise((r) => setTimeout(r, 400));
        const cardMoreSel = await findMoreMenuBtnSel(imgRect, false);
        if (cardMoreSel) {
          const clickedMore = await page.click(cardMoreSel, { label: "open image options menu", timeout: 6000 }).then(() => true).catch(() => false);
          if (clickedMore) {
            await new Promise((r) => setTimeout(r, 700));
            const menuDlSel = await findDownloadBtnSel(true, false);
            if (menuDlSel) {
              downloaded = await clickAndSaveDownload(menuDlSel, "download image from menu");
            }
            if (!downloaded) {
              await page.keyboard.press("Escape").catch(() => {});
              await new Promise((r) => setTimeout(r, 300));
            }
          }
        }
      }

      // Step 2c: Click image to open enlarged preview/lightbox, then click Download or top-right three-dots -> Download
      if (!downloaded && hoverSel) {
        const openedLightbox = await page.click(hoverSel, { label: "open generated image fullscreen", timeout: 6000 }).then(() => true).catch(() => false);
        if (openedLightbox) {
          await new Promise((r) => setTimeout(r, 1000));
          const lbDlSel = await findDownloadBtnSel(false, true);
          if (lbDlSel) {
            downloaded = await clickAndSaveDownload(lbDlSel, "download enlarged image");
          }
          if (!downloaded) {
            const lbMoreSel = await findMoreMenuBtnSel(null, true);
            if (lbMoreSel) {
              const clickedLbMore = await page.click(lbMoreSel, { label: "open lightbox options menu", timeout: 6000 }).then(() => true).catch(() => false);
              if (clickedLbMore) {
                await new Promise((r) => setTimeout(r, 700));
                const lbMenuDlSel = await findDownloadBtnSel(true, false);
                if (lbMenuDlSel) {
                  downloaded = await clickAndSaveDownload(lbMenuDlSel, "download from lightbox menu");
                }
              }
            }
          }
          if (!downloaded) {
            try {
              const lbClip = await page.evaluate(() => {
                const imgs = [...document.querySelectorAll('[role="dialog"] img, .cdk-overlay-pane img, img')].filter((el) => {
                  const st = getComputedStyle(el);
                  const r = el.getBoundingClientRect();
                  return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 150 && r.height >= 150;
                });
                imgs.sort((a, b) => {
                  const ra = a.getBoundingClientRect();
                  const rb = b.getBoundingClientRect();
                  return (rb.width * rb.height) - (ra.width * ra.height);
                });
                const best = imgs[0];
                if (!best) return null;
                const r = best.getBoundingClientRect();
                return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: r.width, height: r.height };
              }).catch(() => null);
              if (lbClip && lbClip.width >= 150 && lbClip.height >= 150) {
                const shot = await page.cdp("Page.captureScreenshot", {
                  format: "png",
                  clip: { x: lbClip.x, y: lbClip.y, width: lbClip.width, height: lbClip.height, scale: 2 },
                }).catch(() => null);
                if (shot && shot.data) {
                  await fs.writeFile(outputPath, Buffer.from(shot.data, "base64"));
                  if (await isValidSavedAsset(outputPath)) {
                    downloaded = true;
                  }
                }
              }
            } catch {}
          }
          await page.keyboard.press("Escape").catch(() => {});
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    } catch {
      // ignore
    }
  }

  return downloaded;
};

const downloadFlowVideoViaEditMenu = async (outputPath) => {
  const fs = await import("node:fs/promises");
  const isValidSavedVideo = async (filePath) => {
    const st = await fs.stat(filePath).catch(() => null);
    if (!st || st.size <= 1024) return false;
    try {
      const fh = await fs.open(filePath, "r");
      const buf = Buffer.alloc(64);
      const { bytesRead } = await fh.read(buf, 0, 64, 0);
      await fh.close();
      const head = buf.subarray(0, bytesRead).toString("utf8").trimStart().toLowerCase();
      return !head.startsWith("<!doctype") && !head.startsWith("<html");
    } catch {
      return false;
    }
  };

  try {
    const dlBtnSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-vdl-btn]").forEach((el) => el.removeAttribute("data-flowcut-vdl-btn"));
      const btns = [...document.querySelectorAll('button[aria-label="미디어 다운로드"], button[aria-label*="다운로드"], button[aria-label*="Download"]')].filter((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
      });
      if (btns.length === 0) return "";
      btns[0].setAttribute("data-flowcut-vdl-btn", "1");
      return '[data-flowcut-vdl-btn="1"]';
    });
    if (!dlBtnSel) return false;

    await page.click(dlBtnSel, { label: "open Flow video download menu", timeout: 4000 });
    await sleep(800);

    const optSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-vdl-opt]").forEach((el) => el.removeAttribute("data-flowcut-vdl-opt"));
      const items = [...document.querySelectorAll('[role="menuitem"], [role="option"]')].filter((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
      });
      const nonGif = items.filter((el) => !/gif/i.test(el.innerText || ""));
      const preferred =
        nonGif.find((el) => /720p|원본\\s*크기|original/i.test(el.innerText || "")) ||
        nonGif[0] ||
        items[0];
      if (!preferred) return "";
      preferred.setAttribute("data-flowcut-vdl-opt", "1");
      return '[data-flowcut-vdl-opt="1"]';
    });
    if (!optSel) {
      await page.keyboard.press("Escape").catch(() => {});
      return false;
    }

    const dlPromise = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
    await page.click(optSel, { label: "download 720p original Flow MP4", timeout: 4000 });
    const dl = await dlPromise;
    if (!dl) return false;
    await dl.saveAs(outputPath);
    return await isValidSavedVideo(outputPath);
  } catch {
    return false;
  }
};
`;
  }

  private getPromptSelectors(provider: WebAiProvider, flowSelectors?: FlowSelectorConfig): string[] {
    if (provider === 'chatgpt') {
      return ['#prompt-textarea', 'textarea[data-id]', '[contenteditable="true"]'];
    }
    if (provider === 'gemini-web') {
      return [
        'rich-textarea .ql-editor',
        '[role="textbox"][contenteditable="true"]',
        'textarea',
        '[contenteditable="true"]',
      ];
    }
    if (provider === 'muse-ai') {
      return [
        'textarea[placeholder="메시지 보내기"]',
        'textarea[aria-label="메시지 보내기"]',
        'textarea',
        '[role="textbox"]',
      ];
    }
    return (flowSelectors?.promptTextarea || 'textarea, [contenteditable="true"]')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  private getSubmitButtonSelectors(
    provider: WebAiProvider,
    flowSelectors?: FlowSelectorConfig,
  ): string {
    if (provider === 'chatgpt') {
      return 'button[data-testid="send-button"], button[aria-label*="Send"], button[aria-label*="보내기"]';
    }
    if (provider === 'gemini-web') {
      return 'button[aria-label*="Send"], button[aria-label*="보내기"], button[aria-label*="전송"], button.send-button';
    }
    if (provider === 'muse-ai') {
      return 'button[aria-label="보내기"], button[aria-label*="Send"], button[aria-label*="전송"], button[type="submit"]';
    }
    return (
      flowSelectors?.generateButton ||
      'button[aria-label*="생성 시작"], button[aria-label*="Generate"], button[type="submit"]'
    );
  }

  private getDownloadButtonSelectors(
    provider: WebAiProvider,
    flowSelectors?: FlowSelectorConfig,
  ): string {
    if (provider === 'chatgpt') {
      return 'button[aria-label*="Download"], button[aria-label*="다운로드"], a[download]';
    }
    if (provider === 'gemini-web') {
      return 'button[aria-label*="Download"], button[aria-label*="다운로드"], button[data-test-id*="download"], a[download]';
    }
    if (provider === 'muse-ai') {
      return 'button[aria-label*="다운로드"], button[aria-label*="Download"], a[download]';
    }
    return (
      flowSelectors?.downloadButton ||
      'a[download], button[aria-label*="Download"], button[aria-label*="다운로드"]'
    );
  }

  async openWorkspace(options: {
    projectId: string;
    provider: WebAiProvider;
    spaceId?: number | null;
    flowUrl?: string;
    switchAccount?: boolean;
    customEgoPath?: string;
    onConfirmForceRestart?: () => Promise<boolean>;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<number | null> {
    const {
      projectId,
      provider,
      spaceId,
      flowUrl,
      switchAccount,
      customEgoPath,
      onConfirmForceRestart,
      onEvent,
    } = options;
    const meta = WEB_AI_PROVIDERS[provider];
    const targetUrl = provider === 'google-flow' && flowUrl ? flowUrl : meta.url;
    const isGoogleSwitch =
      Boolean(switchAccount) && (provider === 'google-flow' || provider === 'gemini-web');
    const accountChooserUrl = isGoogleSwitch
      ? `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(targetUrl)}`
      : '';
    const switchOrigins =
      provider === 'google-flow'
        ? ['https://flow.google.com', 'https://labs.google']
        : ['https://gemini.google.com'];
    const switchDomainPattern =
      provider === 'google-flow'
        ? '(^|\\.)flow\\.google\\.com$|(^|\\.)labs\\.google$'
        : '(^|\\.)gemini\\.google\\.com$';

    const isWin = process.platform === 'win32';
    const openTargetUrl = isGoogleSwitch ? accountChooserUrl : targetUrl;

    const script = this.buildGuardedScript(
      provider,
      spaceId,
      false,
      `
const findBrowserExePath = async () => {
  try {
    const fsMod = await import("node:fs/promises");
    const pathMod = await import("node:path");
    let cur = pathMod.dirname(process.execPath);
    const excludeRe = /ego-browser|helper|node|crashpad|update|uninstall|elevate|setup|installer|nacl/i;
    for (let d = 0; d < 6 && cur; d++) {
      const entries = await fsMod.readdir(cur).catch(() => []);
      const exes = entries.filter((n) => n.toLowerCase().endsWith(".exe") && !excludeRe.test(n));
      const egoExe = exes.find((n) => /^ego/i.test(n)) || exes.find((n) => /ego|chrome/i.test(n));
      if (egoExe) return pathMod.join(cur, egoExe);
      const parent = pathMod.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch {}
  return "";
};
${
  isGoogleSwitch
    ? `
for (const origin of ${JSON.stringify(switchOrigins)}) {
  await page.cdp("Storage.clearDataForOrigin", {
    origin,
    storageTypes: "cookies,local_storage",
  }).catch(() => {});
}
try {
  const cookieRes = await page.cdp("Network.getAllCookies");
  const targetDomainRe = new RegExp(${JSON.stringify(switchDomainPattern)}, "i");
  const allCookies = Array.isArray(cookieRes?.cookies) ? cookieRes.cookies : [];
  for (const c of allCookies) {
    if (c && typeof c.domain === "string" && targetDomainRe.test(c.domain)) {
      await page.cdp("Network.deleteCookies", {
        name: c.name,
        domain: c.domain,
        path: c.path,
      }).catch(() => {});
    }
  }
} catch {}
const detectedExe = ${isWin ? 'await findBrowserExePath()' : '""'};
await task.finish({ keep: [] }).catch(() => {});
emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  browserExePath: detectedExe,
  message: ${JSON.stringify(`${meta.shortName} Google 계정 선택 화면이 열렸습니다. 사용할 계정을 선택해 주세요.`)}
});
`
    : `
const detectedExe = ${isWin ? 'await findBrowserExePath()' : '""'};
await task.finish({ keep: [] }).catch(() => {});
emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  browserExePath: detectedExe,
  message: ${JSON.stringify(`${meta.shortName} 브라우저가 열렸습니다. 로그인 후 생성 화면을 준비해 주세요.`)}
});
`
}
`,
    );

    const platformLog = (line: string) =>
      onEvent({
        projectId,
        provider,
        stage: 'idle',
        status: 'log',
        message: `[ego-open] ${line}`,
      });
    const wasRunningBefore = isWin ? await isEgoBrowserRunningOnWindows(platformLog) : false;

    const res = await this.runner.runScript<BrowserStepOutput>(script, {
      customPath: customEgoPath,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });

    const openRes = await openUrlInEgoBrowser(
      openTargetUrl,
      customEgoPath,
      res.data?.browserExePath,
      platformLog,
    );
    if (openRes.focused) {
      return null;
    }
    if (isWin && openRes.needsRestart) {
      if (wasRunningBefore && onConfirmForceRestart) {
        const confirmed = await onConfirmForceRestart();
        if (!confirmed) {
          throw new Error('EGO_RESTART_CANCELLED');
        }
      }
      const restarted = await forceRestartEgoBrowserOnWindows(
        openTargetUrl,
        customEgoPath,
        openRes.guiExe || res.data?.browserExePath,
        platformLog,
      );
      if (restarted) {
        return null;
      }
    }

    const fallbackScript = this.buildGuardedScript(
      provider,
      spaceId,
      false,
      `
await page.goto(${JSON.stringify(openTargetUrl)}, { timeout: 45000 });
await page.waitForLoadState("domcontentloaded").catch(() => {});
await sleep(500);
try {
  const winInfo = await task.cdp("Browser.getWindowForTarget", { targetId: page.targetId });
  if (winInfo && typeof winInfo.windowId === "number") {
    await task.cdp("Browser.setWindowBounds", {
      windowId: winInfo.windowId,
      bounds: { windowState: "normal" },
    }).catch(() => {});
  }
} catch {}
await task.cdp("Target.activateTarget", { targetId: page.targetId }).catch(() => {});
await page.cdp("Page.bringToFront").catch(() => {});
await task.handOff();
await task.cdp("Target.activateTarget", { targetId: page.targetId }).catch(() => {});
await page.cdp("Page.bringToFront").catch(() => {});
await page.evaluate(() => window.focus()).catch(() => {});
emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  message: "fallback_opened"
});
`,
    );
    const fallbackRes = await this.runner.runScript<BrowserStepOutput>(fallbackScript, {
      customPath: customEgoPath,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });
    await bringEgoBrowserToFront(customEgoPath);
    return fallbackRes.data?.taskSpaceId ?? spaceId ?? null;
  }

  async resumeAfterUserAction(options: {
    projectId: string;
    provider: WebAiProvider;
    spaceId?: number | null;
    customEgoPath?: string;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<number | null> {
    const { projectId, provider, spaceId, customEgoPath, onEvent } = options;
    const script = this.buildGuardedScript(
      provider,
      spaceId,
      true,
      `
emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  message: "사용자 로그인 확인 완료"
});
`,
    );
    const res = await this.runner.runScript<BrowserStepOutput>(script, {
      customPath: customEgoPath,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });
    return res.data?.taskSpaceId ?? spaceId ?? null;
  }

  private buildPlanExtractionHelpersSnippet(isGeminiWeb: boolean): string {
    return `
const readLatestTurnState = async () => {
  return page.evaluate((geminiMode) => {
    const extractFullText = (container) => {
      if (!container) return "";
      const cmNodes = [...container.querySelectorAll(".cm-content, .cm-editor")];
      const cmTexts = [];
      for (const cm of cmNodes) {
        const docStr =
          cm?.cmView?.view?.state?.doc?.toString?.() ||
          cm?.cmTile?.view?.state?.doc?.toString?.() ||
          cm?.closest?.(".cm-editor")?.cmView?.view?.state?.doc?.toString?.() ||
          "";
        if (docStr && docStr.trim()) cmTexts.push(docStr.trim());
      }
      if (cmTexts.length > 0) {
        const jsonMatch = cmTexts.find((t) => t.includes('"scenes"') && t.includes("{"));
        return jsonMatch || cmTexts[cmTexts.length - 1];
      }
      const pres = [...container.querySelectorAll("pre")];
      for (let i = pres.length - 1; i >= 0; i--) {
        const pTxt = (pres[i].textContent || pres[i].innerText || "").trim();
        if (pTxt.includes('"scenes"') && pTxt.includes("{")) return pTxt;
      }
      return (container.innerText || container.textContent || "").trim();
    };

    const hasGlobalStop = Boolean(
      document.querySelector(
        'button[data-testid="stop-button"], button[aria-label*="Stop"], button[aria-label*="중지"], mat-icon[fonticon="stop"], .stop-icon'
      )
    );
    if (geminiMode) {
      const nodes = [...document.querySelectorAll("model-response")];
      const latest = nodes[nodes.length - 1];
      if (!latest) return { count: 0, isGenerating: hasGlobalStop, txt: "", hasCodeBlock: false, rawLen: 0 };
      const msgEl = latest.querySelector("message-content") || latest;
      const thoughtsEl = latest.querySelector('model-thoughts, [class*="thought"], [data-test-id*="thought"]');
      const hasLocalSpinner = Boolean(
        latest.querySelector('mat-progress-bar, mat-spinner, [class*="loading"], [class*="thinking"], .avatar_spinner_animation')
      );
      const txt = extractFullText(msgEl);
      const rawLen = ((msgEl.innerText || msgEl.textContent || "").trim()).length;
      const hasCodeBlock = Boolean(msgEl.querySelector(".cm-editor, .cm-content, pre, code"));
      const thoughtsLen = (thoughtsEl ? (thoughtsEl.innerText || thoughtsEl.textContent || "") : "").trim().length;
      const isGenerating = hasGlobalStop || hasLocalSpinner || (thoughtsLen > 0 && txt.length === 0);
      return { count: nodes.length, isGenerating, txt, hasCodeBlock, rawLen };
    }

    const preNodes = [...document.querySelectorAll("main pre, pre")];
    const cmNodes = [...document.querySelectorAll("main .cm-content, main .cm-editor, .cm-content, .cm-editor")];
    let mdNodes = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
    if (mdNodes.length === 0) {
      mdNodes = [...document.querySelectorAll('main .markdown, main [class*="markdown"], article[data-testid*="conversation-turn"]')];
    }
    const count = preNodes.length + mdNodes.length;
    let txt = "";
    let rawLen = 0;

    for (let i = preNodes.length - 1; i >= 0; i--) {
      const pTxt = (preNodes[i].textContent || preNodes[i].innerText || "").trim();
      if (pTxt.includes('"scenes"') && pTxt.includes("{")) {
        txt = pTxt;
        rawLen = pTxt.length;
        break;
      }
    }

    if (!txt && cmNodes.length > 0) {
      for (let i = cmNodes.length - 1; i >= 0; i--) {
        const cm = cmNodes[i];
        const docStr =
          cm?.cmView?.view?.state?.doc?.toString?.() ||
          cm?.cmTile?.view?.state?.doc?.toString?.() ||
          cm?.closest?.(".cm-editor")?.cmView?.view?.state?.doc?.toString?.() ||
          "";
        if (docStr && docStr.trim()) {
          txt = docStr.trim();
          rawLen = txt.length;
          break;
        }
      }
    }

    if (!txt) {
      const fallbackEl = mdNodes[mdNodes.length - 1] || preNodes[preNodes.length - 1];
      if (fallbackEl) {
        txt = extractFullText(fallbackEl);
        rawLen = ((fallbackEl.innerText || fallbackEl.textContent || "").trim()).length;
      }
    }

    const hasCodeBlock = preNodes.length > 0 || cmNodes.length > 0;
    return { count, isGenerating: hasGlobalStop, txt, hasCodeBlock, rawLen };
  }, ${isGeminiWeb ? 'true' : 'false'});
};

const clickLatestCodeCopyButton = async () => {
  try {
    const sel = await page.evaluate((geminiMode) => {
      document.querySelectorAll("[data-flowcut-copy-target]").forEach((el) => el.removeAttribute("data-flowcut-copy-target"));

      if (!geminiMode) {
        const directCodeCopy = [
          ...document.querySelectorAll(
            'button[aria-label="코드 복사"], button[aria-label*="코드 복사"], button[aria-label="Copy code"], button[aria-label*="Copy code"]'
          )
        ];
        if (directCodeCopy.length > 0) {
          directCodeCopy[directCodeCopy.length - 1].setAttribute("data-flowcut-copy-target", "1");
          return '[data-flowcut-copy-target="1"]';
        }
      }

      let nodes = geminiMode
        ? [...document.querySelectorAll("model-response")]
        : [...document.querySelectorAll('[data-message-author-role="assistant"], main .markdown, article[data-testid*="conversation-turn"]')];
      const latest = nodes[nodes.length - 1];
      if (!latest) {
        const anyCopy = [...document.querySelectorAll('button[aria-label*="복사"], button[aria-label*="Copy"], button[data-testid*="copy"]')];
        if (anyCopy.length > 0) {
          anyCopy[anyCopy.length - 1].setAttribute("data-flowcut-copy-target", "1");
          return '[data-flowcut-copy-target="1"]';
        }
        return "";
      }

      const codeBlocks = [...latest.querySelectorAll("pre, .cm-editor")];
      if (codeBlocks.length > 0) {
        const lastBlock = codeBlocks[codeBlocks.length - 1];
        let wrapper = lastBlock;
        for (let up = 0; up < 4 && wrapper && wrapper !== latest; up++) {
          const explicitCopy = wrapper.querySelector('button[aria-label*="복사"], button[aria-label*="Copy"], button[data-testid*="copy"]');
          if (explicitCopy) {
            explicitCopy.setAttribute("data-flowcut-copy-target", "1");
            return '[data-flowcut-copy-target="1"]';
          }
          const btns = [...wrapper.querySelectorAll("button")].filter((b) => {
            const label = ((b.innerText || "") + " " + (b.getAttribute("aria-label") || "")).trim();
            return !/실행|run|edit|편집/i.test(label);
          });
          if (btns.length > 0) {
            btns[btns.length - 1].setAttribute("data-flowcut-copy-target", "1");
            return '[data-flowcut-copy-target="1"]';
          }
          wrapper = wrapper.parentElement;
        }
      }

      const fallbackCopy = latest.querySelector('button[aria-label*="복사"], button[aria-label*="Copy"], button[data-testid*="copy"]');
      if (fallbackCopy) {
        fallbackCopy.setAttribute("data-flowcut-copy-target", "1");
        return '[data-flowcut-copy-target="1"]';
      }
      return "";
    }, ${isGeminiWeb ? 'true' : 'false'});

    if (sel) {
      await page.click(sel, { label: "copy generated JSON", timeout: 2500 });
      await sleep(400);
      return true;
    }
  } catch {}
  return false;
};
`;
  }

  private resolvePlanFromBrowserOutput(
    provider: 'chatgpt' | 'gemini-web',
    data: BrowserStepOutput,
    input: PlanGenerationInput,
    sentPromptText?: string,
  ): {
    status: 'ok' | 'needs_user_action' | 'failed';
    plan?: ContentPlan;
    taskSpaceId: number | null;
    message: string;
  } {
    const clipText = clipboard.readText().trim();
    const sentTrimmed = (sentPromptText || '').trim();
    const usableClipboard = clipText && clipText !== sentTrimmed ? clipText : '';

    const candidates: string[] = [];
    if (data.useClipboard && usableClipboard) candidates.push(usableClipboard);
    if (data.rawText) candidates.push(data.rawText);
    if (!data.useClipboard && usableClipboard) candidates.push(usableClipboard);

    let lastErr: unknown = null;
    for (const cand of candidates) {
      if (isWebAiErrorResponse(cand)) continue;
      try {
        const plan = parsePlanJsonFromText(cand, input);
        if (plan.scenes.length > 0) {
          return {
            status: 'ok',
            plan,
            taskSpaceId: data.taskSpaceId,
            message: `${WEB_AI_PROVIDERS[provider].shortName} 기획안이 생성되었습니다!`,
          };
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (data.rawText && isWebAiErrorResponse(data.rawText)) {
      return {
        status: 'failed',
        taskSpaceId: data.taskSpaceId,
        message: `${WEB_AI_PROVIDERS[provider].shortName} 마지막 답변이 오류 안내 메시지입니다. [다시 시도]하거나 다른 무료 AI로 전환해 보세요.`,
      };
    }

    return {
      status: 'failed',
      taskSpaceId: data.taskSpaceId,
      message: `기획 JSON 해석 실패: ${lastErr instanceof Error ? lastErr.message : '완전한 JSON 응답을 찾지 못했습니다.'}`,
    };
  }

  async generatePlanViaBrowser(options: {
    projectId: string;
    provider: 'chatgpt' | 'gemini-web';
    input: PlanGenerationInput;
    spaceId?: number | null;
    customEgoPath?: string;
    resumeFromUser?: boolean;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    plan?: ContentPlan;
    taskSpaceId: number | null;
    message: string;
  }> {
    const { projectId, provider, input, spaceId, customEgoPath, resumeFromUser, onEvent } = options;
    const promptText = buildWebAiPlanPrompt(input);

    clipboard.writeText(promptText);

    const freshChatUrl = WEB_AI_PROVIDERS[provider].url;
    const providerName = WEB_AI_PROVIDERS[provider].shortName;
    const promptSelectors = this.getPromptSelectors(provider);
    const submitSelectors = this.getSubmitButtonSelectors(provider);
    const isGeminiWeb = provider === 'gemini-web';

    const script = this.buildGuardedScript(
      provider,
      spaceId,
      Boolean(resumeFromUser),
      `
${this.buildAuthCheckSnippet(provider)}
${this.buildPlanExtractionHelpersSnippet(isGeminiWeb)}

const tryClickAny = async (selectorList, label) => {
  for (const sel of selectorList.split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      await page.click(sel, { label, timeout: 2500 });
      return true;
    } catch {}
  }
  return false;
};

const errorRegex = new RegExp(${JSON.stringify(WEB_AI_ERROR_PATTERN_SRC)}, "i");
const isCompletePlanJson = (raw) => {
  const trimmed = (raw || "").trim();
  if (!trimmed) return false;
  const fence = /\`\`\`(?:json)?\\s*([\\s\\S]*?)\`\`\`/i.exec(trimmed);
  const candidate = fence ? fence[1].trim() : trimmed;
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last <= first) return false;
  try {
    const parsed = JSON.parse(candidate.slice(first, last + 1));
    return Boolean(parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0);
  } catch {
    return false;
  }
};
const isErrorReply = (txt) => {
  const t = (txt || "").trim();
  if (!t || isCompletePlanJson(t)) return false;
  return errorRegex.test(t);
};

const startFreshChat = async () => {
  const hostTarget = ${JSON.stringify(isGeminiWeb ? 'gemini.google.com' : 'chatgpt.com')};
  const onSite = await page.evaluate((h) => location.href.includes(h), hostTarget);
  if (onSite) {
    const newChatSelectors = ${JSON.stringify(
      isGeminiWeb
        ? 'a[aria-label*="새 채팅"], button[aria-label*="새 채팅"], a[aria-label*="New chat"], button[aria-label*="New chat"], [data-test-id="new-chat-button"]'
        : 'a[aria-label*="새 채팅"], button[aria-label*="새 채팅"], a[aria-label*="New chat"], button[aria-label*="New chat"], [data-testid="create-new-chat-button"]',
    )};
    const clickedNew = await tryClickAny(newChatSelectors, "start new chat");
    if (clickedNew) {
      await sleep(2000);
      return;
    }
  }
  await page.goto(${JSON.stringify(freshChatUrl)}, { timeout: 45000 });
  await page.waitForLoadState("load");
  await sleep(3000);
};

const trySwitchGeminiFastMode = async () => {
  if (!${isGeminiWeb ? 'true' : 'false'}) return;
  try {
    const modeInfo = await page.evaluate(() => {
      const btn = document.querySelector('button[data-test-id="bard-mode-menu-button"]');
      if (!btn) return { found: false, isFast: false };
      const txt = ((btn.innerText || "") + " " + (btn.getAttribute("aria-label") || "")).trim();
      return { found: true, isFast: /빠른|Fast|Flash/i.test(txt) };
    });
    if (!modeInfo.found || modeInfo.isFast) return;
    await page.click('button[data-test-id="bard-mode-menu-button"]', { label: "open Gemini mode menu", timeout: 2500 });
    await sleep(500);
    const fastSel = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="menuitem"], [role="option"], [role="menuitemradio"], button')];
      for (const el of items) {
        const t = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
        if (/^(빠른|Fast|Flash)/i.test(t) || /빠른 모드|Fast mode|2\.5 Flash|Flash/i.test(t)) {
          if (el.getAttribute("data-test-id") === "bard-mode-menu-button") continue;
          el.setAttribute("data-flowcut-fast-option", "1");
          return '[data-flowcut-fast-option="1"]';
        }
      }
      return "";
    });
    if (fastSel) {
      await page.click(fastSel, { label: "select Gemini Fast mode", timeout: 2500 });
      await sleep(500);
    } else {
      await page.keyboard.press("Escape");
      await sleep(300);
    }
  } catch {}
};

// Always start a fresh chat unless resuming from user intervention
if (!RESUME_FROM_USER) {
  await startFreshChat();
  await trySwitchGeminiFastMode();
}

let finalText = "";
let sawInlineError = false;

for (let attempt = 0; attempt < 2; attempt++) {
  if (attempt > 0) {
    await sleep(3000);
    await startFreshChat();
    await trySwitchGeminiFastMode();
  }

  const initState = await readLatestTurnState();
  let beforeCount = initState.count;
  let shouldSendPrompt = true;

  if (attempt === 0 && RESUME_FROM_USER && initState.count > 0) {
    if (isCompletePlanJson(initState.txt)) {
      if (!initState.isGenerating) {
        await finishKeepPage();
        emitResult({
          status: "ok",
          taskSpaceId: activeSpaceId,
          rawText: initState.txt,
          message: "웹 AI 기획 생성 완료"
        });
        return;
      }
      shouldSendPrompt = false;
      beforeCount = Math.max(0, initState.count - 1);
    } else if (initState.isGenerating) {
      shouldSendPrompt = false;
      beforeCount = Math.max(0, initState.count - 1);
    }
  }

  if (shouldSendPrompt) {
    let filled = false;
    for (const sel of ${JSON.stringify(promptSelectors)}) {
      try {
        await page.click(sel, { label: "focus AI prompt input", timeout: 3000 });
        await sleep(200);
        await page.keyboard.paste(${JSON.stringify(promptText)});
        await sleep(600);
        const hasText = await page.evaluate((s) => {
          const el = document.querySelector(s);
          return Boolean(el && ((el.value || el.innerText || "").trim().length > 10));
        }, sel);
        if (hasText) {
          filled = true;
          break;
        }
      } catch {}
    }

    if (!filled) {
      await task.handOff();
      emitResult({
        status: "needs_user_action",
        taskSpaceId: task.spaceId,
        message: "프롬프트 입력창을 자동으로 찾지 못했습니다. 클립보드에 기획 요청문을 복사해 두었으니 붙여넣기(Ctrl/Cmd+V) 후 전송한 다음 [확인 완료]를 눌러주세요."
      });
      return;
    }

    const clickedSend = await tryClickAny(${JSON.stringify(submitSelectors)}, "send plan prompt");
    if (!clickedSend) {
      await page.keyboard.press("Enter");
    }
  }

  const startTime = Date.now();
  const maxWaitMs = 210_000;
  let lastText = "";
  let stableSince = 0;
  let codeStableSince = 0;
  sawInlineError = false;

  while (Date.now() - startTime < maxWaitMs) {
    await sleep(1500);
    if (${provider === 'chatgpt' ? 'true' : 'false'}) {
      const needsChatGptLogin = await page.evaluate(() => {
        const href = location.href;
        if (href.includes("auth.openai.com") || href.includes("/auth/login")) return true;
        const isVis = (el) => {
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") === 0) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 16 && r.height >= 12;
        };
        return [...document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"]')].filter(isVis).some((dlg) => {
          const dt = (dlg.innerText || "").trim();
          return /계속하려면\\s*로그인|로그인\\s*또는\\s*회원가입|Log\\s*in\\s*or\\s*sign\\s*up|Welcome\\s*back|다시\\s*오신\\s*것을/i.test(dt);
        });
      }).catch(() => false);
      if (needsChatGptLogin) {
        await task.handOff();
        emitResult({
          status: "needs_user_action",
          taskSpaceId: task.spaceId,
          message: "Ego 브라우저에서 ChatGPT 로그인을 완료한 뒤 [완료 후 계속하기]를 눌러주세요."
        });
        return;
      }
    }
    const state = await readLatestTurnState();

    if (state.count > beforeCount) {
      if (!state.isGenerating && isErrorReply(state.txt)) {
        sawInlineError = true;
        break;
      }
      if (isCompletePlanJson(state.txt)) {
        if (state.txt === lastText) {
          if (!stableSince) stableSince = Date.now();
          const elapsedStable = Date.now() - stableSince;
          if ((!state.isGenerating && elapsedStable >= 2000) || elapsedStable >= 6000) {
            finalText = state.txt;
            break;
          }
        } else {
          lastText = state.txt;
          stableSince = Date.now();
        }
      } else {
        if (state.txt === lastText && !state.isGenerating && state.hasCodeBlock && state.rawLen > 120) {
          if (!codeStableSince) codeStableSince = Date.now();
          if (Date.now() - codeStableSince >= 4000) {
            const copied = await clickLatestCodeCopyButton();
            if (copied) {
              await finishKeepPage();
              emitResult({
                status: "ok",
                taskSpaceId: activeSpaceId,
                useClipboard: true,
                rawText: state.txt,
                message: "웹 AI 기획 생성 완료"
              });
              return;
            }
          }
        } else {
          codeStableSince = 0;
        }
        lastText = state.txt;
        stableSince = 0;
      }
    }
  }

  if (!finalText && !sawInlineError && isCompletePlanJson(lastText)) {
    finalText = lastText;
  }

  if (finalText) break;
  if (!sawInlineError) break;
}

if (!finalText) {
  await finishKeepPage();
  emitResult({
    status: "failed",
    taskSpaceId: activeSpaceId,
    message: sawInlineError
      ? ${JSON.stringify(`${providerName}에서 요청 처리 오류 또는 응답 거부 메시지가 반환되었습니다. 아래 [ChatGPT 웹으로 바로 시도] 또는 [다시 시도]를 눌러보세요.`)}
      : "웹 AI 응답 대기 시간(3분 30초)을 초과했거나 완전한 JSON 기획안을 찾지 못했습니다. 브라우저에 답변이 완성되었다면 [브라우저에서 완성된 기획 가져오기]를 눌러보세요."
  });
  return;
}

await finishKeepPage();
emitResult({
  status: "ok",
  taskSpaceId: activeSpaceId,
  rawText: finalText,
  message: "웹 AI 기획 생성 완료"
});
`,
    );

    onEvent({
      projectId,
      provider,
      stage: 'plan',
      status: 'running',
      message: `${WEB_AI_PROVIDERS[provider].shortName}에서 무료로 영상 기획을 작성 중... (생각이 길어지면 최대 3~4분까지 안전하게 기다립니다)`,
    });

    const res = await this.runner.runScript<BrowserStepOutput>(script, {
      customPath: customEgoPath,
      timeoutMs: 460_000,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'plan',
          status: 'log',
          message: line,
        }),
    });

    const data = res.data;
    if (!data) {
      const rawErr =
        res.stderr.trim() || res.stdout.trim() || 'ego-browser에서 응답을 받지 못했습니다.';
      const classified = classifyBrowserError(rawErr);
      return {
        status: classified.isUserAction ? 'needs_user_action' : 'failed',
        taskSpaceId: spaceId ?? null,
        message: classified.friendlyMessage,
      };
    }

    if (data.status === 'needs_user_action') {
      return {
        status: 'needs_user_action',
        taskSpaceId: data.taskSpaceId || spaceId || null,
        message: data.message,
      };
    }

    if (data.status !== 'ok' || (!data.rawText && !data.useClipboard)) {
      return {
        status: 'failed',
        taskSpaceId: data.taskSpaceId || spaceId || null,
        message: data.message,
      };
    }

    return this.resolvePlanFromBrowserOutput(provider, data, input, promptText);
  }

  async grabLatestPlanFromBrowser(options: {
    projectId: string;
    provider: 'chatgpt' | 'gemini-web';
    input: PlanGenerationInput;
    spaceId?: number | null;
    customEgoPath?: string;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<{
    status: 'ok' | 'needs_user_action' | 'failed';
    plan?: ContentPlan;
    taskSpaceId: number | null;
    message: string;
  }> {
    const { projectId, provider, input, spaceId, customEgoPath, onEvent } = options;
    const isGeminiWeb = provider === 'gemini-web';

    const script = this.buildGuardedScript(
      provider,
      spaceId,
      true,
      `
${this.buildPlanExtractionHelpersSnippet(isGeminiWeb)}

const state = await readLatestTurnState();
let useClipboard = false;

if (!state.txt && !state.hasCodeBlock) {
  await finishKeepPage();
  emitResult({
    status: "failed",
    taskSpaceId: activeSpaceId,
    message: "열린 브라우저 창에서 AI 답변을 찾지 못했습니다."
  });
  return;
}

const isCompleteQuick = (() => {
  const trimmed = (state.txt || "").trim();
  const fence = /\`\`\`(?:json)?\\s*([\\s\\S]*?)\`\`\`/i.exec(trimmed);
  const candidate = fence ? fence[1].trim() : trimmed;
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last <= first) return false;
  try {
    const p = JSON.parse(candidate.slice(first, last + 1));
    return Boolean(p && Array.isArray(p.scenes) && p.scenes.length > 0);
  } catch {
    return false;
  }
})();

if (!isCompleteQuick && state.hasCodeBlock) {
  useClipboard = await clickLatestCodeCopyButton();
}

await finishKeepPage();

emitResult({
  status: "ok",
  taskSpaceId: activeSpaceId,
  useClipboard,
  rawText: state.txt,
  message: "브라우저에서 기획안을 가져왔습니다!"
});
`,
    );

    const res = await this.runner.runScript<BrowserStepOutput>(script, {
      customPath: customEgoPath,
      timeoutMs: 45_000,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'plan',
          status: 'log',
          message: line,
        }),
    });

    const data = res.data;
    if (!data) {
      const rawErr =
        res.stderr.trim() || res.stdout.trim() || 'ego-browser에서 응답을 받지 못했습니다.';
      const classified = classifyBrowserError(rawErr);
      return {
        status: classified.isUserAction ? 'needs_user_action' : 'failed',
        taskSpaceId: spaceId ?? null,
        message: classified.friendlyMessage,
      };
    }

    if (data.status !== 'ok' || (!data.rawText && !data.useClipboard)) {
      return {
        status: data.status,
        taskSpaceId: data.taskSpaceId || spaceId || null,
        message: data.message,
      };
    }

    const resolved = this.resolvePlanFromBrowserOutput(provider, data, input);
    if (resolved.status === 'ok') {
      return {
        ...resolved,
        message: `${WEB_AI_PROVIDERS[provider].shortName}에서 완성된 기획안을 가져왔습니다!`,
      };
    }
    return resolved;
  }

  async generateMediaViaBrowser(options: {
    projectId: string;
    provider: WebAiProvider;
    stage: FlowJobEvent['stage'];
    itemId?: string;
    mode: 'image' | 'video';
    prompt: string;
    aspectRatio: '9:16' | '16:9';
    referenceFiles: string[];
    endFrameFile?: string;
    outputPath: string;
    spaceId?: number | null;
    flowProjectUrl?: string | null;
    museChatUrl?: string | null;
    flowSelectors: FlowSelectorConfig;
    flowGenConfig?: Partial<FlowGenerationConfig>;
    customEgoPath?: string;
    resumeFromUser?: boolean;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<BrowserStepOutput> {
    const {
      projectId,
      provider,
      stage,
      itemId,
      mode,
      prompt,
      aspectRatio,
      referenceFiles,
      endFrameFile,
      outputPath,
      spaceId,
      flowProjectUrl,
      museChatUrl,
      flowSelectors,
      flowGenConfig,
      customEgoPath,
      resumeFromUser,
      onEvent,
    } = options;

    const resolvedFlowConfig: FlowGenerationConfig = {
      imageModel: flowGenConfig?.imageModel ?? 'Nano Banana 2.1',
      videoModel: flowGenConfig?.videoModel ?? 'Veo 3.1 - Lite',
      videoResolution: flowGenConfig?.videoResolution ?? '360p',
      videoDurationSec: flowGenConfig?.videoDurationSec ?? 0,
      outputCount: flowGenConfig?.outputCount ?? 1,
    };
    const targetFlowModel =
      mode === 'image' ? resolvedFlowConfig.imageModel : resolvedFlowConfig.videoModel;
    const targetFlowResolution = resolvedFlowConfig.videoResolution;
    const targetFlowCount = resolvedFlowConfig.outputCount;
    const rawVidDur = resolvedFlowConfig.videoDurationSec ?? 0;
    const targetFlowVideoDurationSec =
      mode === 'video' && rawVidDur > 0 ? Math.max(3, Math.min(15, Math.round(rawVidDur))) : 0;
    const enableLivePreview =
      Boolean(itemId) &&
      (stage === 'characters' ||
        stage === 'scenes' ||
        stage === 'videos' ||
        stage === 'bridge' ||
        stage === 'style-preview');
    const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const livePreviewPath = path.join(os.tmpdir(), `flowcut_live_preview_${safeProjectId}.png`);
    const livePreviewTmpPath = path.join(
      os.tmpdir(),
      `flowcut_live_preview_${safeProjectId}_tmp.png`,
    );

    if (enableLivePreview) {
      await fs.unlink(livePreviewPath).catch(() => {});
      await fs.unlink(livePreviewTmpPath).catch(() => {});
    }

    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const existingRefs: string[] = [];
    for (const refPath of referenceFiles) {
      try {
        await fs.access(refPath);
        existingRefs.push(refPath);
      } catch {
        // skip missing
      }
    }
    let existingEndFrame: string | null = null;
    if (endFrameFile) {
      try {
        await fs.access(endFrameFile);
        existingEndFrame = endFrameFile;
      } catch {
        // skip missing
      }
    }

    const isFlow = provider === 'google-flow';
    const isMuse = provider === 'muse-ai';
    const hasRefs = existingRefs.length > 0;
    const effectiveFlowPrompt =
      isFlow && flowGenConfig?.promptSafetySanitize !== false
        ? sanitizeFlowPromptForSafety(prompt)
        : prompt;
    const isThumbnailStage = stage === 'thumbnail';
    const formattedPrompt = isFlow
      ? `${effectiveFlowPrompt} Aspect ratio ${aspectRatio}.`
      : isThumbnailStage
        ? `${prompt}\nAspect ratio: ${aspectRatio}.`
        : isMuse
          ? mode === 'image'
            ? hasRefs
              ? `Using the attached reference image(s), strictly preserve the exact same character face, hairstyle, outfit/clothing, accessories, colors, and art style (do NOT change the character's clothes or uniform), create a high-quality ${aspectRatio} image (no text, no watermarks): ${prompt}`
              : `Create a high-quality ${aspectRatio} image (no text, no watermarks): ${prompt}`
            : hasRefs
              ? `Animate the attached reference image as the exact starting frame into a ${aspectRatio} video${flowGenConfig?.videoDurationSec ? ` (${flowGenConfig.videoDurationSec}s)` : ''} (strictly preserve the exact character, pose, background, colors, and art style from the attached image; no text, no watermarks): ${prompt}`
              : `I want to create a ${aspectRatio} video${flowGenConfig?.videoDurationSec ? ` (${flowGenConfig.videoDurationSec}s)` : ''} (no text, no watermarks): ${prompt}`
          : mode === 'image'
            ? `Create a high-quality ${aspectRatio} image (no text, no watermarks): ${prompt}`
            : `Create a ${aspectRatio} short video clip: ${prompt}`;

    clipboard.writeText(formattedPrompt);

    const promptSelectors = this.getPromptSelectors(provider, flowSelectors);
    const submitSelectors = this.getSubmitButtonSelectors(provider, flowSelectors);
    const dlSelectors = this.getDownloadButtonSelectors(provider, flowSelectors);

    const targetFlowProjectUrl =
      isFlow && stage !== 'style-preview' ? (flowProjectUrl || '').trim() : '';
    const requireNewFlowProject = isFlow && stage !== 'style-preview' && !targetFlowProjectUrl;
    const targetMuseChatUrl =
      isMuse && stage !== 'style-preview' && stage !== 'thumbnail' ? (museChatUrl || '').trim() : '';
    const requireNewMuseChat = isMuse && !targetMuseChatUrl;
    const requireFreshChatForThumbnail =
      stage === 'thumbnail' && (provider === 'gemini-web' || provider === 'chatgpt');
    const freshMediaUrl =
      provider === 'google-flow' ? flowSelectors.url : WEB_AI_PROVIDERS[provider].url;
    const providerName = WEB_AI_PROVIDERS[provider].shortName;
    const responseSelector =
      provider === 'chatgpt'
        ? '[data-message-author-role="assistant"], article[data-testid*="conversation-turn"]'
        : provider === 'muse-ai'
          ? '[role="log"] > div'
          : 'model-response, message-content, .model-response-text';
    const stopSelector =
      provider === 'chatgpt'
        ? 'button[data-testid="stop-button"], button[aria-label*="Stop"], button[aria-label*="중지"]'
        : provider === 'muse-ai'
          ? 'button[aria-label*="중지"], button[aria-label*="Stop"], button[aria-label*="취소"], button[aria-label*="Cancel"]'
          : 'button[aria-label*="Stop"], button[aria-label*="중지"]';
    const modeTabSel =
      mode === 'image' ? flowSelectors.imageModeTab : flowSelectors.videoModeTab;

    const script = this.buildGuardedScript(
      provider,
      spaceId,
      Boolean(resumeFromUser),
      `
${this.buildAuthCheckSnippet(provider, flowSelectors.url)}
${this.buildDownloadHelpersSnippet(dlSelectors)}

const LIVE_PREVIEW_ENABLED = ${enableLivePreview ? 'true' : 'false'};
const LIVE_PREVIEW_PATH = ${JSON.stringify(livePreviewPath)};
const LIVE_PREVIEW_TMP = ${JSON.stringify(livePreviewTmpPath)};
let previewFailures = 0;
const captureLivePreview = async () => {
  if (!LIVE_PREVIEW_ENABLED || previewFailures >= 2) return;
  try {
    const fsp = await import("node:fs/promises");
    await page.screenshot({ path: LIVE_PREVIEW_TMP });
    await fsp.rename(LIVE_PREVIEW_TMP, LIVE_PREVIEW_PATH);
    previewFailures = 0;
  } catch {
    previewFailures++;
  }
};

await captureLivePreview();

const errorRegex = new RegExp(${JSON.stringify(WEB_AI_ERROR_PATTERN_SRC)} + "|이미지를 생성할 수 없|unable to generate", "i");
let newMediaUrl = "";
let sawInlineError = false;
let sawFlowActivityBlock = false;

const findAndTagVisiblePromptBox = async () => {
  return page.evaluate((preferredList) => {
    document.querySelectorAll("[data-flowcut-prompt]").forEach((el) => el.removeAttribute("data-flowcut-prompt"));
    const isSearchInput = (el) => {
      if (el.classList?.contains("search-input") || el.getAttribute("type") === "search") return true;
      if (el.tagName === "INPUT") {
        const hint = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("placeholder") || "");
        if (/검색|search/i.test(hint)) return true;
      }
      return false;
    };
    const isVisible = (el) => {
      if (!el || el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
      if (isSearchInput(el)) return false;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
      const r = el.getBoundingClientRect();
      return r.width >= 100 && r.height >= 14;
    };

    for (const sel of preferredList) {
      try {
        const candidates = [...document.querySelectorAll(sel)].filter(isVisible);
        if (candidates.length > 0) {
          // Prefer largest / bottom-most input (skip top search bars)
          candidates.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            const scoreA = ra.top + ra.width * 0.25 + ra.height;
            const scoreB = rb.top + rb.width * 0.25 + rb.height;
            return scoreB - scoreA;
          });
          candidates[0].setAttribute("data-flowcut-prompt", "1");
          return true;
        }
      } catch {}
    }

    const fallback = [
      ...document.querySelectorAll(
        '.ProseMirror[contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""], textarea, [contenteditable="true"], [role="textbox"]'
      ),
    ].filter(isVisible);
    if (fallback.length > 0) {
      fallback.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (rb.top + rb.width * 0.25) - (ra.top + ra.width * 0.25);
      });
      fallback[0].setAttribute("data-flowcut-prompt", "1");
      return true;
    }
    return false;
  }, ${JSON.stringify(promptSelectors)});
};

const clickButtonByPattern = async (patternSrc, excludePatternSrc, label, attrTag, skipIfActive, opts = {}) => {
  const { allowLinks = false, nearPrompt = false } = opts;
  try {
    const sel = await page.evaluate(({ pat, exc, tag, checkActive, includeLinks, matchNearPrompt }) => {
      const attr = "data-flowcut-btn-" + tag;
      document.querySelectorAll("[" + attr + "]").forEach((el) => el.removeAttribute(attr));
      const re = new RegExp(pat, "i");
      const exRe = exc ? new RegExp(exc, "i") : null;
      const promptRect = matchNearPrompt
        ? (document.querySelector('[data-flowcut-prompt="1"]')?.getBoundingClientRect() ?? null)
        : null;
      const isVisible = (el) => {
        if (!el || el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
        const r = el.getBoundingClientRect();
        return r.width >= 8 && r.height >= 8;
      };
      const query = includeLinks
        ? 'button, a, [role="button"], [role="tab"]'
        : 'button, [role="button"], [role="tab"]';
      const els = [...document.querySelectorAll(query)].filter(isVisible);
      const matches = [];
      for (const el of els) {
        const txt = (el.innerText || "").trim();
        const aria = (el.getAttribute("aria-label") || "").trim();
        const title = (el.getAttribute("title") || "").trim();
        const combined = (txt + " " + aria + " " + title).trim();
        if (!combined || !re.test(combined)) continue;
        if (exRe && exRe.test(combined)) continue;
        if (checkActive) {
          const active =
            el.getAttribute("aria-selected") === "true" ||
            el.getAttribute("aria-pressed") === "true" ||
            el.getAttribute("aria-checked") === "true" ||
            el.getAttribute("data-state") === "active";
          if (active) return "__ALREADY_ACTIVE__";
        }
        const rect = el.getBoundingClientRect();
        const dist = promptRect ? Math.abs(rect.top - promptRect.top) : rect.top;
        if (matchNearPrompt && promptRect && dist >= 120) continue;
        matches.push({ el, dist });
      }
      if (matches.length === 0) return "";
      if (matchNearPrompt && promptRect) {
        matches.sort((a, b) => a.dist - b.dist);
      }
      matches[0].el.setAttribute(attr, "1");
      return "[" + attr + '="1"]';
    }, {
      pat: patternSrc,
      exc: excludePatternSrc || "",
      tag: attrTag,
      checkActive: Boolean(skipIfActive),
      includeLinks: Boolean(allowLinks),
      matchNearPrompt: Boolean(nearPrompt),
    });

    if (sel === "__ALREADY_ACTIVE__") return true;
    if (sel) {
      await page.click(sel, { label, timeout: 3000 });
      return true;
    }
  } catch {}
  return false;
};

const closeFlowAssetModal = async () => {
  if (!${isFlow ? 'true' : 'false'}) return;
  const isModalOpen = () => page.evaluate(() =>
    Boolean([...document.querySelectorAll("button")].find((b) => {
      const st = getComputedStyle(b);
      const r = b.getBoundingClientRect();
      return st.display !== "none" && st.visibility !== "hidden" && r.width > 10 && /미디어 업로드|Upload media/i.test(b.innerText || "");
    }))
  );
  if (await isModalOpen()) {
    const closeBtnSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-modal-close]").forEach((el) => el.removeAttribute("data-flowcut-modal-close"));
      const btns = [...document.querySelectorAll('button[aria-label="닫기"], button[aria-label="Close"]')].filter((b) => {
        const st = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && r.width >= 10 && r.height >= 10;
      });
      if (btns.length === 0) return "";
      btns[btns.length - 1].setAttribute("data-flowcut-modal-close", "1");
      return '[data-flowcut-modal-close="1"]';
    });
    if (closeBtnSel) {
      await page.click(closeBtnSel, { label: "close Flow asset modal button", timeout: 2000 }).catch(() => {});
      await sleep(350);
    }
  }
  if (await isModalOpen()) {
    await page.mouse.click(20, 20, { label: "dismiss Flow asset modal" }).catch(() => {});
    await sleep(350);
  }
  if (await isModalOpen()) {
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(250);
  }
};

// Flow project URL helpers live outside the attempt loop so they stay in scope for the final result emits.
const TRACK_FLOW_PROJECT_URL = ${isFlow && stage !== 'style-preview' ? 'true' : 'false'};
const getNormalizedFlowProjectUrl = async () => {
  try {
    return await page.evaluate(() =>
      location.href.includes("/project/")
        ? location.href.replace(/\\/edit\\/.*$/, "").replace(/[?#].*$/, "")
        : ""
    );
  } catch {
    return "";
  }
};
const getResolvedFlowProjectUrl = async () => {
  if (!TRACK_FLOW_PROJECT_URL) return undefined;
  const u = await getNormalizedFlowProjectUrl();
  return u || undefined;
};
const TRACK_MUSE_CHAT_URL = ${isMuse && stage !== 'style-preview' && stage !== 'thumbnail' ? 'true' : 'false'};
const TARGET_MUSE_CHAT_URL = ${JSON.stringify(targetMuseChatUrl)};
const REQUIRE_NEW_MUSE_CHAT = ${requireNewMuseChat ? 'true' : 'false'};
const REQUIRE_FRESH_THUMB_CHAT = ${requireFreshChatForThumbnail ? 'true' : 'false'};
const getResolvedMuseChatUrl = async () => {
  if (!TRACK_MUSE_CHAT_URL) return undefined;
  try {
    const u = await page.evaluate(() => location.href.replace(/[?#].*$/, ""));
    if (u.includes("/thread/") && !u.endsWith("/thread/new")) return u;
  } catch {}
  return TARGET_MUSE_CHAT_URL || undefined;
};

for (let attempt = 0; attempt < (${isFlow ? 1 : 2}); attempt++) {
  if ((attempt > 0 && !${isFlow ? 'true' : 'false'}) || (attempt === 0 && REQUIRE_FRESH_THUMB_CHAT)) {
    await page.goto(${JSON.stringify(freshMediaUrl)}, { timeout: 45000 });
    await page.waitForLoadState("domcontentloaded");
    await sleep(2000);
  }

${
  isFlow
    ? `
// Google Flow: Ensure we are in the dedicated Flow project for this content project.
// - If targetFlowProjectUrl is set, navigate to it when on a different Flow project (e.g. style-preview).
// - If requireNewFlowProject is true (first generation for this content project), leave any existing /project/
//   (such as art style previews) and create a brand-new Flow project via "새 프로젝트".
const TARGET_FLOW_PROJECT_URL = ${JSON.stringify(targetFlowProjectUrl)};
const REQUIRE_NEW_FLOW_PROJECT = ${requireNewFlowProject ? 'true' : 'false'};

const dismissFlowAnnouncementDialogs = async () => {
  let dismissedAny = false;
  // Dismiss Google cookie notification bar if present (it overlaps the bottom settings trigger!)
  const dismissedCookie = await page.evaluate(() => {
    const bar = document.querySelector('[id^="glue-cookie-notification-bar"], .glue-cookie-notification-bar');
    if (!bar) return false;
    const st = getComputedStyle(bar);
    if (st.display === "none" || st.visibility === "hidden") return false;
    const btn = bar.querySelector("button");
    if (btn) {
      btn.click();
      return true;
    }
    return false;
  }).catch(() => false);
  if (dismissedCookie) {
    dismissedAny = true;
    await sleep(350);
  }
  for (let pass = 0; pass < 3; pass++) {
    const dismissSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-dialog-dismiss]").forEach((el) => el.removeAttribute("data-flowcut-dialog-dismiss"));
      const isVis = (el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") > 0.05 && r.width >= 16 && r.height >= 16;
      };
      const isEnabledBtn = (b) =>
        isVis(b) &&
        !b.hasAttribute("disabled") &&
        b.getAttribute("aria-disabled") !== "true";
      const consentTitleRe = /이\\s*이미지를\\s*사용할\\s*권리|필요한\\s*권리를\\s*보유|금지된\\s*사용\\s*정책|Rights\\s*to\\s*use\\s*this\\s*(image|media|file)|Prohibited\\s*Use\\s*Policy|necessary\\s*rights/i;
      const consentAcceptRe = /^(동의|동의함|동의하고\\s*계속|Agree|I\\s*agree|Accept|Accept\\s*all)$/i;
      const acceptRe = /^(확인|알겠습니다|계속|계속하기|동의|동의함|동의하고\\s*계속|시작하기|건너뛰기|나중에|닫기|배너\\s*닫기|OK|Got it|Continue|Agree|I agree|Accept|Accept all|Get started|Skip|Not now|Dismiss|Close)$/i;
      const partialAcceptRe = /(확인|알겠습니다|동의하고\\s*계속|시작하기|건너뛰기|나중에|배너\\s*닫기|Got it|I agree|Accept all|Get started|Not now|Dismiss)/i;
      const excludeRe = /삭제|Delete|Remove|로그아웃|Sign out|Log out|초기화|Reset|취소|Cancel/i;

      const bodyText = document.body?.innerText || "";
      if (consentTitleRe.test(bodyText)) {
        const allBtns = [...document.querySelectorAll('button, [role="button"]')].filter(isEnabledBtn);
        const candidates = allBtns.filter((b) => {
          const txt = (b.innerText || "").trim().replace(/\\s+/g, " ");
          const aria = (b.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
          if (excludeRe.test(txt) || excludeRe.test(aria)) return false;
          return consentAcceptRe.test(txt) || consentAcceptRe.test(aria);
        });
        if (candidates.length > 0) {
          const best = candidates[candidates.length - 1];
          best.setAttribute("data-flowcut-dialog-dismiss", "1");
          return '[data-flowcut-dialog-dismiss="1"]';
        }
      }

      const dialogs = [...document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].filter(isVis);
      for (const dlg of dialogs.slice().reverse()) {
        const dlgText = (dlg.innerText || "").trim();
        const isConsentDlg = consentTitleRe.test(dlgText);
        if (!isConsentDlg && /미디어\\s*업로드|Upload\\s*media|프롬프트에\\s*추가|Add\\s*to\\s*prompt/i.test(dlgText)) continue;
        if (dlg.querySelector('button[aria-label*="모델 제품군 선택"], button[aria-label*="Select model"]')) continue;
        if (/captcha|recaptcha|turnstile|보안\\s*문자|로봇이\\s*아닙니다/i.test(dlgText)) continue;

        const btns = [...dlg.querySelectorAll('button, [role="button"]')].filter(isEnabledBtn);
        let target = null;
        for (const b of btns) {
          const txt = (b.innerText || "").trim().replace(/\\s+/g, " ");
          const aria = (b.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
          if (excludeRe.test(txt) || excludeRe.test(aria)) continue;
          if (acceptRe.test(txt) || acceptRe.test(aria)) {
            target = b;
            break;
          }
        }
        if (!target) {
          for (const b of btns) {
            const txt = (b.innerText || "").trim().replace(/\\s+/g, " ");
            const aria = (b.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
            if (excludeRe.test(txt) || excludeRe.test(aria)) continue;
            if (partialAcceptRe.test(txt) || partialAcceptRe.test(aria)) {
              target = b;
              break;
            }
          }
        }
        if (target) {
          target.setAttribute("data-flowcut-dialog-dismiss", "1");
          return '[data-flowcut-dialog-dismiss="1"]';
        }
      }
      return "";
    }).catch(() => "");
    if (!dismissSel) break;
    dismissedAny = true;
    const clicked = await page
      .click(dismissSel, { label: "dismiss Flow notice or consent dialog", timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    if (!clicked) {
      await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (el) el.click();
      }, dismissSel).catch(() => {});
    }
    await sleep(500);
  }
  return dismissedAny;
};

if (TARGET_FLOW_PROJECT_URL) {
  const curProjUrl = await getNormalizedFlowProjectUrl();
  if (curProjUrl !== TARGET_FLOW_PROJECT_URL) {
    await page.goto(TARGET_FLOW_PROJECT_URL, { timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1500);
  }
} else if (REQUIRE_NEW_FLOW_PROJECT) {
  const curProjUrl = await getNormalizedFlowProjectUrl();
  if (curProjUrl) {
    await page.goto(${JSON.stringify(freshMediaUrl)}, { timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1200);
  }
}

// If left on an /edit/ subpage, return to /project/<id> grid; only click "새 프로젝트" on landing page!
const editBackUrl = await page.evaluate(() =>
  /\\/project\\/[^/]+\\/edit\\//.test(location.href) ? location.href.replace(/\\/edit\\/.*$/, "") : ""
);
if (editBackUrl) {
  await page.goto(editBackUrl, { timeout: 30000 }).catch(() => {});
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await sleep(1200);
}
await dismissFlowAnnouncementDialogs();
const isInFlowProject = await page.evaluate(() => location.href.includes("/project/"));
let promptAlreadyOpen = await findAndTagVisiblePromptBox();
if (isInFlowProject && !promptAlreadyOpen) {
  for (let w = 0; w < 10; w++) {
    await sleep(500);
    promptAlreadyOpen = await findAndTagVisiblePromptBox();
    if (promptAlreadyOpen) break;
  }
} else if (!isInFlowProject && (!promptAlreadyOpen || REQUIRE_NEW_FLOW_PROJECT)) {
  let clickedNewProj = await clickButtonByPattern(
    "새 프로젝트|New project|프로젝트 만들기|Create project",
    "",
    "click Flow New project button",
    "newproj",
    false,
    { allowLinks: false, nearPrompt: false }
  );
  if (!clickedNewProj) {
    clickedNewProj = await tryClickAny(${JSON.stringify(flowSelectors.newProjectButton)}, "open or create Flow project");
  }
  if (clickedNewProj) {
    for (let w = 0; w < 20; w++) {
      await sleep(500);
      const enteredProject = await page.evaluate(() => location.href.includes("/project/"));
      promptAlreadyOpen = await findAndTagVisiblePromptBox();
      if (promptAlreadyOpen || enteredProject) {
        if (!promptAlreadyOpen) await sleep(800);
        promptAlreadyOpen = await findAndTagVisiblePromptBox();
        if (promptAlreadyOpen) break;
      }
    }
  }
}

// Step A: Close Flow Agent side panel if open (right_panel_close / 닫기 next to 에이전트 설정)
await dismissFlowAnnouncementDialogs();
const agentCloseSel = await page.evaluate(() => {
  document.querySelectorAll("[data-flowcut-agent-close]").forEach((el) => el.removeAttribute("data-flowcut-agent-close"));
  const isVis = (el) => {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
  };
  const btns = [...document.querySelectorAll("button")].filter(isVis);
  const byIcon = btns.find((el) => (el.innerText || "").trim() === "right_panel_close");
  if (byIcon) {
    byIcon.setAttribute("data-flowcut-agent-close", "1");
    return '[data-flowcut-agent-close="1"]';
  }
  const hasAgentSettings = btns.some((el) => /에이전트 설정|Agent settings/i.test(el.getAttribute("aria-label") || ""));
  if (hasAgentSettings) {
    const closeBtn = btns.find((el) => /^(닫기|Close)$/i.test((el.getAttribute("aria-label") || "").trim()) && el.getBoundingClientRect().x > 500);
    if (closeBtn) {
      closeBtn.setAttribute("data-flowcut-agent-close", "1");
      return '[data-flowcut-agent-close="1"]';
    }
  }
  return "";
});
if (agentCloseSel) {
  await page.click(agentCloseSel, { label: "close Flow Agent side panel", timeout: 3000 }).catch(() => {});
  await sleep(600);
}

// Step B: Ensure Flow Agent mode ("Flow 에이전트") toggle is turned OFF so Flow runs in individual generation mode
const agentToggleSel = await page.evaluate(() => {
  document.querySelectorAll("[data-flowcut-agent-toggle]").forEach((el) => el.removeAttribute("data-flowcut-agent-toggle"));
  const btns = [...document.querySelectorAll('button[aria-label="Flow 에이전트"], button[aria-label*="Flow 에이전트"], button[aria-label*="Flow Agent"]')];
  const vis = btns.find((el) => {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
  });
  if (!vis) return "";
  const pressed = vis.getAttribute("aria-pressed") === "true" || vis.getAttribute("aria-checked") === "true";
  const txt = (vis.innerText || "").trim().toLowerCase();
  const iconOn = txt === "spark" || (txt.includes("spark") && !txt.includes("spark_off"));
  if (!pressed && !iconOn) return "";
  vis.setAttribute("data-flowcut-agent-toggle", "1");
  return '[data-flowcut-agent-toggle="1"]';
});
if (agentToggleSel) {
  await page.click(agentToggleSel, { label: "disable Flow Agent mode", timeout: 3000 }).catch(() => {});
  await sleep(500);
  await findAndTagVisiblePromptBox();
}

// Apply all Google Flow settings: Mode (image/video), Aspect ratio, Model, Resolution, Video duration, Output count (x1..x4)
let configuredViaPopover = false;
const hasSettingsTrigger = await page.evaluate(() =>
  Boolean(document.querySelector('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]'))
);

if (hasSettingsTrigger) {
  const isSettingsPopoverOpen = () => page.evaluate(() => {
    const isVis = (el) => {
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
    };
    const hasCountRadio = [...document.querySelectorAll('button[role="radio"]')].some(
      (el) => isVis(el) && /^x[1-4]$/i.test((el.innerText || "").trim())
    );
    const hasModelBtn = [...document.querySelectorAll('button[aria-label*="모델 제품군 선택"], button[aria-label*="Select model"]')].some(isVis);
    return hasCountRadio || hasModelBtn;
  });

  const ensureSettingsPopoverOpen = async () => {
    if (await isSettingsPopoverOpen()) return true;
    const trigSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-settings-trigger]").forEach((el) => el.removeAttribute("data-flowcut-settings-trigger"));
      const btns = [...document.querySelectorAll('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]')];
      const vis = btns.find((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && r.width >= 10 && r.height >= 10;
      });
      if (!vis) return "";
      vis.setAttribute("data-flowcut-settings-trigger", "1");
      return '[data-flowcut-settings-trigger="1"]';
    });
    if (!trigSel) return false;
    await page.click(trigSel, { label: "open Flow settings popover", timeout: 3000 });
    await sleep(500);
    return isSettingsPopoverOpen();
  };

  try {
    if (await ensureSettingsPopoverOpen()) {
      // 1) Mode: Image vs Video
      const modeAction = await page.evaluate((targetPat) => {
        document.querySelectorAll("[data-flowcut-flow-mode]").forEach((el) => el.removeAttribute("data-flowcut-flow-mode"));
        const re = new RegExp(targetPat, "i");
        const els = [...document.querySelectorAll('button[role="radio"], [role="tab"]')].filter((el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        });
        for (const el of els) {
          const combined = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
          if (!re.test(combined) || /설정|트리거|Settings/i.test(combined)) continue;
          const active = el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-selected") === "true";
          if (active) return "ALREADY_ACTIVE";
          el.setAttribute("data-flowcut-flow-mode", "1");
          return '[data-flowcut-flow-mode="1"]';
        }
        return "";
      }, ${JSON.stringify(mode === 'image' ? '이미지|Image' : '동영상|영상|Video')});

      if (modeAction && modeAction !== "ALREADY_ACTIVE") {
        await page.click(modeAction, { label: "select Flow media mode", timeout: 3000 });
        await sleep(450);
      }

      ${
        mode === 'video' && (existingRefs.length > 0 || Boolean(existingEndFrame))
          ? `
      // Video with scene image (and optional end frame): switch sub-mode to "프레임" (Frames)
      await ensureSettingsPopoverOpen();
      const frameModeSel = await page.evaluate(() => {
        document.querySelectorAll("[data-flowcut-flow-frames]").forEach((el) => el.removeAttribute("data-flowcut-flow-frames"));
        const els = [...document.querySelectorAll('button[role="radio"]')].filter((el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        });
        for (const el of els) {
          const combined = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
          if (!/프레임|Frames/i.test(combined)) continue;
          if (el.getAttribute("aria-checked") === "true") return "ALREADY_ACTIVE";
          el.setAttribute("data-flowcut-flow-frames", "1");
          return '[data-flowcut-flow-frames="1"]';
        }
        return "";
      });
      if (frameModeSel && frameModeSel !== "ALREADY_ACTIVE") {
        await page.click(frameModeSel, { label: "select Flow Frames video mode", timeout: 3000 });
        await sleep(450);
      }
      `
          : ''
      }

      // 2) Output count (default x1)
      await ensureSettingsPopoverOpen();
      const countAction = await page.evaluate((targetCount) => {
        document.querySelectorAll("[data-flowcut-flow-count]").forEach((el) => el.removeAttribute("data-flowcut-flow-count"));
        const re = new RegExp("^x" + targetCount + "$", "i");
        const els = [...document.querySelectorAll('button[role="radio"]')].filter((el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        });
        for (const el of els) {
          const txt = (el.innerText || "").trim();
          if (!re.test(txt)) continue;
          if (el.getAttribute("aria-checked") === "true") return "ALREADY_ACTIVE";
          el.setAttribute("data-flowcut-flow-count", "1");
          return '[data-flowcut-flow-count="1"]';
        }
        return "";
      }, ${JSON.stringify(targetFlowCount)});

      if (countAction && countAction !== "ALREADY_ACTIVE") {
        await page.click(countAction, { label: "select Flow output count", timeout: 3000 });
        await sleep(250);
      }

      // 3) Model selection first (so changing model never resets aspect ratio)
      await ensureSettingsPopoverOpen();
      const modelTrigState = await page.evaluate((targetModel) => {
        document.querySelectorAll("[data-flowcut-model-trigger]").forEach((el) => el.removeAttribute("data-flowcut-model-trigger"));
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const trig = [...document.querySelectorAll('button[aria-label*="모델 제품군 선택"], button[aria-label*="Select model"]')].find(isVis);
        if (!trig) return { kind: "none" };
        const txt = (trig.innerText || "").trim().toLowerCase();
        if (txt.includes(targetModel.toLowerCase())) return { kind: "already" };
        trig.setAttribute("data-flowcut-model-trigger", "1");
        return { kind: "dropdown", sel: '[data-flowcut-model-trigger="1"]' };
      }, ${JSON.stringify(targetFlowModel)});

      if (modelTrigState.kind === "dropdown" && modelTrigState.sel) {
        await page.click(modelTrigState.sel, { label: "open Flow model menu", timeout: 3000 });
        await sleep(450);
        const modelOptSel = await page.evaluate((targetModel) => {
          document.querySelectorAll("[data-flowcut-model-opt]").forEach((el) => el.removeAttribute("data-flowcut-model-opt"));
          const needle = targetModel.toLowerCase();
          const els = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"]')].filter((el) => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
          });
          const candidates = els
            .map((el) => ({ el, txt: (el.innerText || "").trim().replace(/\\s+/g, " ") }))
            .filter((x) => x.txt.toLowerCase().includes(needle))
            .sort((a, b) => {
              const aDep = /중단|deprecated/i.test(a.txt) ? 1 : 0;
              const bDep = /중단|deprecated/i.test(b.txt) ? 1 : 0;
              if (aDep !== bDep) return aDep - bDep;
              return a.txt.length - b.txt.length;
            });
          if (candidates.length === 0) return "";
          candidates[0].el.setAttribute("data-flowcut-model-opt", "1");
          return '[data-flowcut-model-opt="1"]';
        }, ${JSON.stringify(targetFlowModel)});
        if (modelOptSel) {
          await page.click(modelOptSel, { label: "select Flow model", timeout: 3000 });
          await sleep(400);
        } else {
          await page.keyboard.press("Escape").catch(() => {});
          await sleep(250);
        }
      }

      // 4) Aspect ratio (9:16 or 16:9): direct radio (video) OR dropdown (image), verified against settings trigger
      const isFlowTriggerMatchingRatio = () => page.evaluate((ratio) => {
        const b = document.querySelector('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]');
        if (!b) return false;
        const txt = (b.innerText || "").replace(/\\s+/g, " ");
        if (ratio === "9:16") return /crop_9_16|crop_portrait|(?:^|[^0-9])9:16([^0-9]|$)/i.test(txt);
        return /crop_16_9|crop_landscape|(?:^|[^0-9])16:9([^0-9]|$)/i.test(txt);
      }, ${JSON.stringify(aspectRatio)}).catch(() => false);

      const applyFlowAspectRatioOnce = async () => {
        await ensureSettingsPopoverOpen();
        const ratioState = await page.evaluate((ratio) => {
          document.querySelectorAll("[data-flowcut-flow-ratio], [data-flowcut-ratio-trigger]").forEach((el) => {
            el.removeAttribute("data-flowcut-flow-ratio");
            el.removeAttribute("data-flowcut-ratio-trigger");
          });
          const isVis = (el) => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
          };
          const isPortrait = ratio === "9:16";
          const ratioRe = new RegExp("(^|[^0-9])" + ratio + "([^0-9]|$)");
          const orientationRe = isPortrait ? /(?:세로|portrait|vertical|crop_portrait|crop_9_16)/i : /(?:가로|landscape|horizontal|crop_landscape|crop_16_9)/i;
          const getFullMeta = (el) => {
            const icons = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
              .map((m) => (m.textContent || "").trim())
              .join(" ");
            return ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "") + " " + icons).trim();
          };
          const isSettingsOrModelTrigger = (el) => {
            const aria = el.getAttribute("aria-label") || "";
            return /설정\\s*트리거|Settings\\s*trigger|모델\\s*제품군\\s*선택|Select\\s*model/i.test(aria);
          };
          const radios = [...document.querySelectorAll('button[role="radio"]')].filter((el) => isVis(el) && !isSettingsOrModelTrigger(el));
          for (const el of radios) {
            if (el.getAttribute("aria-haspopup")) continue;
            const txt = getFullMeta(el);
            if (ratioRe.test(txt)) {
              if (el.getAttribute("aria-checked") === "true") return { kind: "already" };
              el.setAttribute("data-flowcut-flow-ratio", "1");
              return { kind: "radio", sel: '[data-flowcut-flow-ratio="1"]' };
            }
          }
          for (const el of radios) {
            if (el.getAttribute("aria-haspopup")) continue;
            const txt = getFullMeta(el);
            if (orientationRe.test(txt)) {
              if (el.getAttribute("aria-checked") === "true") return { kind: "already" };
              el.setAttribute("data-flowcut-flow-ratio", "1");
              return { kind: "radio", sel: '[data-flowcut-flow-ratio="1"]' };
            }
          }
          const anyRatioMetaRe = /가로세로\\s*비율|aspect\\s*ratio|\\b(?:9:16|16:9|4:3|3:4|1:1)\\b|세로|가로|portrait|landscape|crop_16_9|crop_9_16|crop_landscape|crop_portrait|crop_square/i;
          let trig = [...document.querySelectorAll('button[aria-label*="가로세로 비율"], button[aria-label*="Aspect ratio"]')]
            .filter((el) => isVis(el) && !isSettingsOrModelTrigger(el))[0];
          if (!trig) {
            trig = [...document.querySelectorAll('button[aria-haspopup]')].filter((el) => isVis(el) && !isSettingsOrModelTrigger(el)).find((el) => {
              const t = getFullMeta(el);
              return anyRatioMetaRe.test(t) && !el.closest('[role="menu"], [role="listbox"]');
            });
          }
          if (!trig) {
            trig = [...document.querySelectorAll("button")].filter((el) => isVis(el) && !isSettingsOrModelTrigger(el)).find((el) => {
              const t = getFullMeta(el);
              return /\\b(?:9:16|16:9|4:3|3:4|1:1)\\b/.test(t) && !el.closest('[role="menu"], [role="listbox"]');
            });
          }
          if (!trig) return { kind: "none" };
          const trigText = getFullMeta(trig);
          if (ratioRe.test(trigText)) return { kind: "already" };
          trig.setAttribute("data-flowcut-ratio-trigger", "1");
          return { kind: "dropdown", sel: '[data-flowcut-ratio-trigger="1"]' };
        }, ${JSON.stringify(aspectRatio)});

        if (ratioState.kind === "radio" && ratioState.sel) {
          const ok = await page.click(ratioState.sel, { label: "select Flow video aspect ratio", timeout: 3000 }).then(() => true).catch(() => false);
          if (!ok) {
            await page.evaluate((s) => document.querySelector(s)?.click(), ratioState.sel).catch(() => {});
          }
          await sleep(300);
        } else if (ratioState.kind === "dropdown" && ratioState.sel) {
          const opened = await page.click(ratioState.sel, { label: "open Flow aspect ratio menu", timeout: 3000 }).then(() => true).catch(() => false);
          if (!opened) {
            await page.evaluate((s) => document.querySelector(s)?.click(), ratioState.sel).catch(() => {});
          }
          await sleep(450);
          const optSel = await page.evaluate((ratio) => {
            document.querySelectorAll("[data-flowcut-ratio-opt]").forEach((el) => el.removeAttribute("data-flowcut-ratio-opt"));
            const isPortrait = ratio === "9:16";
            const re = new RegExp("(^|[^0-9])" + ratio + "([^0-9]|$)");
            const orientationRe = isPortrait ? /(?:세로|portrait|vertical|crop_portrait|crop_9_16)/i : /(?:가로|landscape|horizontal|crop_landscape|crop_16_9)/i;
            const isVis = (el) => {
              if (el.getAttribute("data-flowcut-ratio-trigger") === "1") return false;
              const aria = el.getAttribute("aria-label") || "";
              if (/설정\\s*트리거|Settings\\s*trigger/i.test(aria)) return false;
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
            };
            const primaryEls = [...document.querySelectorAll('.aspect-ratio-menu-content [role="menuitemradio"], .mat-mdc-menu-content [role="menuitemradio"], [role="menu"] [role="menuitemradio"], [role="menuitemradio"], [role="option"], [role="menuitem"]')].filter(isVis);
            const fallbackEls = primaryEls.length > 0
              ? primaryEls
              : [...document.querySelectorAll('[role="menu"] button, .mat-mdc-menu-panel button, [role="listbox"] button')].filter(isVis);
            const getOptMeta = (el) => {
              const icons = [...el.querySelectorAll("mat-icon, .google-symbols, .material-icons, .material-symbols-outlined")]
                .map((m) => (m.textContent || "").trim())
                .join(" ");
              return ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "") + " " + icons).trim().replace(/\\s+/g, " ");
            };
            for (const el of fallbackEls) {
              if (!re.test(getOptMeta(el))) continue;
              el.setAttribute("data-flowcut-ratio-opt", "1");
              return '[data-flowcut-ratio-opt="1"]';
            }
            for (const el of fallbackEls) {
              if (!orientationRe.test(getOptMeta(el))) continue;
              el.setAttribute("data-flowcut-ratio-opt", "1");
              return '[data-flowcut-ratio-opt="1"]';
            }
            return "";
          }, ${JSON.stringify(aspectRatio)});
          if (optSel) {
            const clickedOpt = await page.click(optSel, { label: "select Flow image aspect ratio", timeout: 3000 }).then(() => true).catch(() => false);
            if (!clickedOpt) {
              await page.evaluate((s) => document.querySelector(s)?.click(), optSel).catch(() => {});
            }
            await sleep(450);
          } else {
            await page.keyboard.press("Escape").catch(() => {});
            await sleep(250);
          }
        }
      };

      for (let rTry = 0; rTry < 3; rTry++) {
        await applyFlowAspectRatioOnce();
        if (await isFlowTriggerMatchingRatio()) break;
        await dismissFlowAnnouncementDialogs();
        await sleep(300);
      }

      ${
        mode === 'video' && resolvedFlowConfig.videoModel === 'Omni 1.2 Flash'
          ? `
      // 5) Video resolution selection (360p / 720p for Omni)
      await ensureSettingsPopoverOpen();
      const resState = await page.evaluate((targetResolution) => {
        document.querySelectorAll("[data-flowcut-flow-res], [data-flowcut-res-trigger]").forEach((el) => {
          el.removeAttribute("data-flowcut-flow-res");
          el.removeAttribute("data-flowcut-res-trigger");
        });
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const needle = targetResolution.toLowerCase();
        const resRe = /\\b(360p|720p|1080p)\\b/i;

        // A) Radio toggle inside popover
        const radios = [...document.querySelectorAll('button[role="radio"]')].filter(isVis);
        for (const el of radios) {
          const txt = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
          if (!resRe.test(txt)) continue;
          if (!txt.toLowerCase().includes(needle)) continue;
          if (el.getAttribute("aria-checked") === "true") return { kind: "already" };
          el.setAttribute("data-flowcut-flow-res", "1");
          return { kind: "radio", sel: '[data-flowcut-flow-res="1"]' };
        }

        // B) Dropdown trigger inside popover
        const specificTrig = [...document.querySelectorAll(
          'button[aria-label*="해상도"], button[aria-label*="화질"], button[aria-label*="규격"], button[aria-label*="Resolution"], button[aria-label*="Quality"]'
        )].find(isVis);
        const fallbackTrig = specificTrig || [...document.querySelectorAll("button")].filter(isVis).find((el) => {
          const aria = el.getAttribute("aria-label") || "";
          if (/설정 트리거|Settings trigger/i.test(aria)) return false;
          const txt = ((el.innerText || "") + " " + aria).trim();
          return resRe.test(txt) && !el.closest('[role="menu"], [role="listbox"]');
        });
        if (!fallbackTrig) return { kind: "none" };
        const trigText = ((fallbackTrig.innerText || "") + " " + (fallbackTrig.getAttribute("aria-label") || "")).trim().toLowerCase();
        if (trigText.includes(needle)) return { kind: "already" };
        fallbackTrig.setAttribute("data-flowcut-res-trigger", "1");
        return { kind: "dropdown", sel: '[data-flowcut-res-trigger="1"]' };
      }, ${JSON.stringify(targetFlowResolution)});

      if (resState.kind === "radio" && resState.sel) {
        await page.click(resState.sel, { label: "select Flow video resolution", timeout: 3000 });
        await sleep(250);
      } else if (resState.kind === "dropdown" && resState.sel) {
        await page.click(resState.sel, { label: "open Flow video resolution menu", timeout: 3000 });
        await sleep(450);
        const resOptSel = await page.evaluate((targetResolution) => {
          document.querySelectorAll("[data-flowcut-res-opt]").forEach((el) => el.removeAttribute("data-flowcut-res-opt"));
          const needle = targetResolution.toLowerCase();
          const els = [...document.querySelectorAll('[role="menuitemradio"], [role="option"], [role="menuitem"]')].filter((el) => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
          });
          const match = els.find((el) => {
            const txt = (el.innerText || "").trim().toLowerCase();
            return txt.includes(needle);
          });
          if (!match) return "";
          match.setAttribute("data-flowcut-res-opt", "1");
          return '[data-flowcut-res-opt="1"]';
        }, ${JSON.stringify(targetFlowResolution)});
        if (resOptSel) {
          await page.click(resOptSel, { label: "select Flow video resolution option", timeout: 3000 });
          await sleep(400);
        } else {
          await page.keyboard.press("Escape").catch(() => {});
          await sleep(250);
        }
      }
      `
          : ''
      }

      ${
        mode === 'video' && targetFlowVideoDurationSec > 0
          ? `
      // 6) Video duration slider ("길이", 3~15s)
      await ensureSettingsPopoverOpen();
      const readFlowVideoDurationInfo = () => page.evaluate(() => {
        document.querySelectorAll("[data-flowcut-dur-slider]").forEach((el) => el.removeAttribute("data-flowcut-dur-slider"));
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const slider = [...document.querySelectorAll('input[type="range"][aria-label*="길이"], input[type="range"][aria-label*="Duration" i]')].find(isVis);
        if (!slider) return { found: false, sel: "", sec: null };
        slider.setAttribute("data-flowcut-dur-slider", "1");
        let pop = slider.parentElement;
        for (let i = 0; i < 6 && pop && pop.parentElement && pop.parentElement !== document.body; i++) {
          if ((pop.innerText || "").includes("x4")) break;
          pop = pop.parentElement;
        }
        const popText = (pop?.innerText || "").replace(/\\s+/g, " ");
        const m = /길이\\s*(\\d+)\\s*초|(\\d+)\\s*s\\b/i.exec(popText);
        const sec = m ? Number(m[1] || m[2]) : null;
        return { found: true, sel: '[data-flowcut-dur-slider="1"]', sec: Number.isFinite(sec) ? sec : null };
      });
      const initDurInfo = await readFlowVideoDurationInfo();
      if (initDurInfo.found && initDurInfo.sel && initDurInfo.sec !== null && initDurInfo.sec !== ${targetFlowVideoDurationSec}) {
        await page.focus(initDurInfo.sel).catch(() => {});
        let curSec = initDurInfo.sec;
        for (let step = 0; step < 15 && curSec !== ${targetFlowVideoDurationSec}; step++) {
          const key = curSec < ${targetFlowVideoDurationSec} ? "ArrowRight" : "ArrowLeft";
          await page.keyboard.press(key).catch(() => {});
          await sleep(120);
          const nextInfo = await readFlowVideoDurationInfo();
          if (!nextInfo.found || nextInfo.sec === null || nextInfo.sec === curSec) break;
          curSec = nextInfo.sec;
        }
      }
      `
          : ''
      }

      // 7) Confirm output count (x1..x4) after model/mode/resolution changes
      await ensureSettingsPopoverOpen();
      const finalCountAction = await page.evaluate((targetCount) => {
        document.querySelectorAll("[data-flowcut-flow-count]").forEach((el) => el.removeAttribute("data-flowcut-flow-count"));
        const re = new RegExp("^x" + targetCount + "$", "i");
        const els = [...document.querySelectorAll('button[role="radio"]')].filter((el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        });
        for (const el of els) {
          const txt = (el.innerText || "").trim();
          if (!re.test(txt)) continue;
          if (el.getAttribute("aria-checked") === "true") return "ALREADY_ACTIVE";
          el.setAttribute("data-flowcut-flow-count", "1");
          return '[data-flowcut-flow-count="1"]';
        }
        return "";
      }, ${JSON.stringify(targetFlowCount)});
      if (finalCountAction && finalCountAction !== "ALREADY_ACTIVE") {
        await page.click(finalCountAction, { label: "confirm Flow output count", timeout: 3000 });
        await sleep(250);
      }

      // Close popover cleanly
      for (let c = 0; c < 2; c++) {
        if (!(await isSettingsPopoverOpen())) break;
        await page.keyboard.press("Escape").catch(() => {});
        await sleep(250);
      }
      if (await isSettingsPopoverOpen()) {
        await page.click('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]', {
          label: "close Flow settings popover",
          timeout: 2000
        }).catch(() => {});
        await sleep(200);
      }
      const summary = await page.evaluate(() => {
        const b = document.querySelector('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]');
        return b ? (b.innerText || "").trim().replace(/\\s+/g, " ") : "";
      });
      if (summary) console.log("FLOW_SETTINGS_SUMMARY:", summary);
      configuredViaPopover = true;
    }
  } catch {
    await page.keyboard.press("Escape").catch(() => {});
  }
}

if (!configuredViaPopover) {
  await clickButtonByPattern(
    ${JSON.stringify(mode === 'image' ? '^(이미지|Images?|Imagen)$|이미지 생성|Text to Image|Image' : '동영상|영상|Frames to Video|Image to Video|Text to Video|Video')},
    "새 프로젝트|New project|다운로드|Download|설정|트리거|Settings",
    "switch Flow generation mode",
    "mode",
    true,
    { allowLinks: false, nearPrompt: false }
  );
  await sleep(400);
}
`
    : ''
}

// Ensure Muse AI is in the right thread BEFORE uploading reference images so navigation never clears attachments
if (${isMuse ? 'true' : 'false'}) {
  const museCurUrl = await page.evaluate(() => location.href.replace(/[?#].*$/, "")).catch(() => "");
  if (TARGET_MUSE_CHAT_URL) {
    if (!museCurUrl.startsWith(TARGET_MUSE_CHAT_URL)) {
      await page.goto(TARGET_MUSE_CHAT_URL, { timeout: 45000 }).catch(() => {});
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await page.waitForSelector('textarea[placeholder="메시지 보내기"], textarea', { timeout: 8000 }).catch(() => {});
      await sleep(1500);
    }
  } else if (REQUIRE_NEW_MUSE_CHAT) {
    const existingLogCount = await page.evaluate(() => {
      const log = document.querySelector('[role="log"]');
      return log ? log.querySelectorAll('[data-message-item="true"]').length : -1;
    }).catch(() => -1);
    if (!museCurUrl.endsWith("/thread/new") || existingLogCount !== 0) {
      await page.goto("https://muse.ai/thread/new", { timeout: 45000 }).catch(() => {});
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await page.waitForSelector('textarea[placeholder="메시지 보내기"], textarea', { timeout: 8000 }).catch(() => {});
      await sleep(1000);
    }
  }
}

// Optional reference / start & end frame upload
const refFiles = ${JSON.stringify(
      isMuse && mode === 'video' && existingRefs.length > 0 ? [existingRefs[0]] : existingRefs,
    )};
const flowAttachItems = ${JSON.stringify(
      isFlow
        ? mode === 'video'
          ? [
              ...(existingRefs[0]
                ? [{ slot: 'start', filePath: existingRefs[0], fileName: path.basename(existingRefs[0]) }]
                : []),
              ...(existingEndFrame
                ? [{ slot: 'end', filePath: existingEndFrame, fileName: path.basename(existingEndFrame) }]
                : []),
            ]
          : existingRefs.slice(0, 4).map((filePath) => ({
              slot: 'asset',
              filePath,
              fileName: path.basename(filePath),
            }))
        : [],
    )};

if (${isFlow ? 'flowAttachItems.length > 0' : 'refFiles.length > 0'}) {
  let uploaded = false;
  ${
    !isFlow
      ? `
  const countComposerAttachments = () => page.evaluate(() => {
    const selectors = [
      'form img',
      'form [style*="background-image"]',
      'form [data-testid*="attachment"]',
      'form button[aria-label*="Remove" i]',
      'form button[aria-label*="삭제"]',
      'form button[aria-label*="제거"]',
      '.file-preview',
      'rich-textarea ~ * img',
      '.input-area img',
      '[data-test-id*="image-preview"]',
      'button[aria-label*="파일 제거"]',
      'button[aria-label*="이미지 제거"]',
    ];
    return document.querySelectorAll(selectors.join(", ")).length;
  }).catch(() => 0);

  const beforeAttachCount = await countComposerAttachments();
  const waitForComposerAttachment = async (timeoutMs = 2500) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if ((await countComposerAttachments()) > beforeAttachCount) return true;
      await sleep(250);
    }
    return false;
  };

  const taggedInputs = await page.evaluate(() => {
    document.querySelectorAll("[data-flowcut-file-input]").forEach((el) => el.removeAttribute("data-flowcut-file-input"));
    const all = [...document.querySelectorAll('input[type="file"]')];
    const ordered = [
      ...all.filter((el) => Boolean(el.closest("form"))),
      ...all.filter((el) => !el.closest("form")),
    ];
    return ordered.map((el, idx) => {
      el.setAttribute("data-flowcut-file-input", String(idx));
      return '[data-flowcut-file-input="' + idx + '"]';
    });
  }).catch(() => []);

  const uploadSelectors = taggedInputs.length > 0 ? taggedInputs : ['input[type="file"]'];
  for (const sel of uploadSelectors) {
    try {
      await page.setInputFiles(sel, refFiles);
      if (${provider === 'chatgpt' || provider === 'gemini-web' ? 'true' : 'false'}) {
        if (await waitForComposerAttachment(2000)) {
          uploaded = true;
          break;
        }
      } else {
        uploaded = true;
        break;
      }
    } catch {}
  }
  ${
    isMuse
      ? `
  if (!uploaded) {
    try {
      const chooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
      await page.click('button[aria-label="파일 첨부"]', { label: "open Muse file attachment", timeout: 3000 });
      const chooser = await chooserPromise;
      if (chooser) {
        await chooser.setFiles(refFiles);
        uploaded = true;
      }
    } catch {}
  }
  `
      : provider === 'gemini-web'
        ? `
  if (!uploaded) {
    try {
      const triggerSel = await page.evaluate(() => {
        document.querySelectorAll("[data-flowcut-gem-upload]").forEach((el) => el.removeAttribute("data-flowcut-gem-upload"));
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const btn = [...document.querySelectorAll('button, [role="button"]')].filter(isVis).find((el) => {
          const meta = ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("mattooltip") || "") + " " + (el.innerText || "")).trim();
          return /파일 추가|파일 업로드|이미지 업로드|Upload|Add files|Add image|add_photo_alternate/i.test(meta);
        });
        if (!btn) return "";
        btn.setAttribute("data-flowcut-gem-upload", "1");
        return '[data-flowcut-gem-upload="1"]';
      });
      if (triggerSel) {
        const directChooserPromise = page.waitForFileChooser({ timeout: 2500 }).catch(() => null);
        await page.click(triggerSel, { label: "open Gemini upload menu", timeout: 3000 });
        const directChooser = await directChooserPromise;
        if (directChooser) {
          await directChooser.setFiles(refFiles);
          uploaded = true;
        } else {
          await sleep(350);
          try {
            await page.setInputFiles('input[type="file"]', refFiles);
            if (await waitForComposerAttachment(1500)) uploaded = true;
          } catch {}
          if (!uploaded) {
            const menuSel = await page.evaluate(() => {
              document.querySelectorAll("[data-flowcut-gem-upopt]").forEach((el) => el.removeAttribute("data-flowcut-gem-upopt"));
              const isVis = (el) => {
                const st = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
              };
              const item = [...document.querySelectorAll('[role="menuitem"], [role="option"], .mat-mdc-menu-panel button, .cdk-overlay-pane button')].filter(isVis).find((el) => {
                const meta = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
                return /파일 업로드|이미지 업로드|컴퓨터에서|Upload file|Upload image|From computer/i.test(meta);
              });
              if (!item) return "";
              item.setAttribute("data-flowcut-gem-upopt", "1");
              return '[data-flowcut-gem-upopt="1"]';
            });
            if (menuSel) {
              const menuChooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
              await page.click(menuSel, { label: "click Gemini upload files item", timeout: 3000 });
              const menuChooser = await menuChooserPromise;
              if (menuChooser) {
                await menuChooser.setFiles(refFiles);
                uploaded = true;
              }
            }
          }
        }
      }
    } catch {}
  }
  if (uploaded) {
    await waitForComposerAttachment(4000);
    await sleep(1200);
  }
  `
        : provider === 'chatgpt'
          ? `
  if (!uploaded) {
    try {
      const plusSel = await page.evaluate(() => {
        document.querySelectorAll("[data-flowcut-gpt-upload]").forEach((el) => el.removeAttribute("data-flowcut-gpt-upload"));
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const btn = [...document.querySelectorAll('button, [role="button"]')].filter(isVis).find((el) => {
          const meta = ((el.id || "") + " " + (el.getAttribute("data-testid") || "") + " " + (el.getAttribute("aria-label") || "")).trim();
          return /composer-plus-btn|Attach|파일|사진|Add photos|Add files/i.test(meta);
        });
        if (!btn) return "";
        btn.setAttribute("data-flowcut-gpt-upload", "1");
        return '[data-flowcut-gpt-upload="1"]';
      });
      if (plusSel) {
        const chooserPromise = page.waitForFileChooser({ timeout: 2000 }).catch(() => null);
        await page.click(plusSel, { label: "open ChatGPT attach menu", timeout: 3000 });
        const chooser = await chooserPromise;
        if (chooser) {
          await chooser.setFiles(refFiles);
          uploaded = true;
        } else {
          await sleep(450);
          const menuSel = await page.evaluate(() => {
            document.querySelectorAll("[data-flowcut-gpt-upopt]").forEach((el) => el.removeAttribute("data-flowcut-gpt-upopt"));
            const isVis = (el) => {
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
            };
            const item = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [role="menu"] button, [data-radix-popper-content-wrapper] button, [data-radix-popper-content-wrapper] [role="menuitem"]')].filter(isVis).find((el) => {
              const meta = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "")).trim();
              return /사진 및 파일 추가|파일 추가|이미지|Add photos|Add files|Upload/i.test(meta);
            });
            if (!item) return "";
            item.setAttribute("data-flowcut-gpt-upopt", "1");
            return '[data-flowcut-gpt-upopt="1"]';
          });
          if (menuSel) {
            const menuChooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
            await page.click(menuSel, { label: "click ChatGPT add photos and files", timeout: 3000 });
            const menuChooser = await menuChooserPromise;
            if (menuChooser) {
              await menuChooser.setFiles(refFiles);
              uploaded = true;
            }
          }
          if (!uploaded) {
            try {
              await page.setInputFiles('form input[type="file"]', refFiles);
              if (await waitForComposerAttachment(1500)) uploaded = true;
            } catch {}
          }
        }
      }
    } catch {}
  }
  if (uploaded) {
    await waitForComposerAttachment(5000);
    for (let w = 0; w < 16; w++) {
      await sleep(500);
      const stillUploading = await page.evaluate(() =>
        Boolean(document.querySelector('form [role="progressbar"], form [aria-busy="true"]'))
      ).catch(() => false);
      if (!stillUploading && w >= 2) break;
    }
  }
  `
          : ''
  }
  `
      : `
  // Clear any leftover attached asset/frame chips from an earlier scene before attaching this step's frames
  for (let c = 0; c < 6; c++) {
    const clearSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-clear-chip]").forEach((el) => el.removeAttribute("data-flowcut-clear-chip"));
      const btn = document.querySelector('button[aria-label="이미지 소재"]');
      if (!btn) return "";
      const st = getComputedStyle(btn);
      const r = btn.getBoundingClientRect();
      if (st.display === "none" || st.visibility === "hidden" || r.width < 6 || r.height < 6) return "";
      btn.setAttribute("data-flowcut-clear-chip", "1");
      return '[data-flowcut-clear-chip="1"]';
    });
    if (!clearSel) break;
    await page.click(clearSel, { label: "clear previous Flow frame chip", timeout: 2000 }).catch(() => {});
    await sleep(250);
  }

  const attachedSlots = [];
  for (const refItem of flowAttachItems) {
    try {
      await findAndTagVisiblePromptBox();
      const triggerSel = await page.evaluate((slotKind) => {
        document.querySelectorAll("[data-flowcut-btn-ref]").forEach((el) => el.removeAttribute("data-flowcut-btn-ref"));
        const isVis = (el) => {
          if (!el || el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(isVis);
        if (slotKind === "start") {
          const startBtn =
            buttons.find((b) => /^(시작|Start)$/i.test((b.innerText || "").trim()) && b.getBoundingClientRect().top > 520) ||
            buttons.find((b) => /첫 번째 프레임|Start frame/i.test(b.getAttribute("aria-label") || ""));
          if (startBtn) {
            startBtn.setAttribute("data-flowcut-btn-ref", "1");
            return { sel: '[data-flowcut-btn-ref="1"]', isClose: false };
          }
        } else if (slotKind === "end") {
          const endBtn =
            buttons.find((b) => /^(종료|End)$/i.test((b.innerText || "").trim()) && b.getBoundingClientRect().top > 520) ||
            buttons.find((b) => /마지막 프레임|End frame/i.test(b.getAttribute("aria-label") || ""));
          if (endBtn) {
            endBtn.setAttribute("data-flowcut-btn-ref", "1");
            return { sel: '[data-flowcut-btn-ref="1"]', isClose: false };
          }
          return { sel: "", isClose: false };
        }
        const assetBtn = document.querySelector('button[aria-label="프롬프트 상자에 소재 추가"], button[aria-label*="소재 추가"], button[aria-label*="Add to prompt"]');
        if (assetBtn && isVis(assetBtn)) {
          assetBtn.setAttribute("data-flowcut-btn-ref", "1");
          return { sel: '[data-flowcut-btn-ref="1"]', isClose: (assetBtn.innerText || "").trim() === "close" };
        }
        return { sel: "", isClose: false };
      }, refItem.slot);

      if (triggerSel.sel && !triggerSel.isClose) {
        await page.click(triggerSel.sel, {
          label: refItem.slot === "start" ? "open Flow start frame modal" : refItem.slot === "end" ? "open Flow end frame modal" : "open Flow asset modal",
          timeout: 3000
        });
        await sleep(600);
        await captureLivePreview();
      } else if (!triggerSel.sel) {
        continue;
      }

      // Check if this exact filename already exists inside the opened project asset modal
      const selectFileInModal = (targetName) => page.evaluate((fname) => {
        document.querySelectorAll("[data-flowcut-pick-asset]").forEach((el) => el.removeAttribute("data-flowcut-pick-asset"));
        const isVis = (el) => {
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width >= 8 && r.height >= 8;
        };
        const previewShown = [...document.querySelectorAll("img")].some(
          (img) => isVis(img) && (img.getAttribute("alt") || "").includes(fname)
        );
        const textMatches = [...document.querySelectorAll("button, span, div, p")].filter((el) => {
          if (!isVis(el)) return false;
          const txt = (el.innerText || "").trim();
          if (txt !== fname && !(txt.includes(fname) && txt.length < fname.length + 40)) return false;
          if (/업로드 중|Uploading/i.test(txt)) return false;
          return true;
        });
        // Prefer innermost matching element
        const leaf = textMatches.find((el) => !textMatches.some((other) => other !== el && el.contains(other)));
        if (!leaf) return { found: previewShown, clickedSel: "" };
        leaf.setAttribute("data-flowcut-pick-asset", "1");
        return { found: true, clickedSel: '[data-flowcut-pick-asset="1"]' };
      }, targetName);

      let assetState = await selectFileInModal(refItem.fileName);
      if (!assetState.found) {
        const findUploadBtn = () => page.evaluate(() => {
          document.querySelectorAll("[data-flowcut-modal-upload]").forEach((el) => el.removeAttribute("data-flowcut-modal-upload"));
          const btn = [...document.querySelectorAll("button")].find((b) => {
            if (b.hasAttribute("disabled")) return false;
            const st = getComputedStyle(b);
            const r = b.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && r.width > 10 && /미디어 업로드|Upload media/i.test(b.innerText || "");
          });
          if (!btn) return "";
          btn.setAttribute("data-flowcut-modal-upload", "1");
          return '[data-flowcut-modal-upload="1"]';
        });
        const uploadBtnSel = await findUploadBtn();
        if (uploadBtnSel) {
          const chooserPromise = page.waitForFileChooser({ timeout: 3500 }).catch(() => null);
          await page.click(uploadBtnSel, { label: "trigger Flow media upload chooser", timeout: 3000 });
          let chooser = await chooserPromise;
          if (!chooser) {
            const postConsentChooserPromise = page.waitForFileChooser({ timeout: 2500 }).catch(() => null);
            const dismissedConsent = await dismissFlowAnnouncementDialogs();
            if (dismissedConsent) {
              chooser = await postConsentChooserPromise;
              if (!chooser) {
                const retryUploadSel = await findUploadBtn();
                if (retryUploadSel) {
                  const retryChooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
                  await page.click(retryUploadSel, { label: "retry Flow media upload chooser after consent", timeout: 3000 }).catch(() => {});
                  chooser = await retryChooserPromise;
                }
              }
            }
          }
          if (chooser) {
            await chooser.setFiles([refItem.filePath]);
            for (let w = 0; w < 60; w++) {
              await sleep(500);
              if (w % 2 === 1) await dismissFlowAnnouncementDialogs();
              if (w % 4 === 0) await captureLivePreview();
              if (w < 2) continue;
              const upStatus = await page.evaluate((fname) => {
                const isVis = (el) => {
                  const st = getComputedStyle(el);
                  const r = el.getBoundingClientRect();
                  return st.display !== "none" && st.visibility !== "hidden" && r.width >= 8 && r.height >= 8;
                };
                const modalText = (document.body?.innerText || "");
                const isUploading = /업로드 중|Uploading/i.test(modalText);
                const hasTargetText = [...document.querySelectorAll("button, span, div, p, img")].some((el) =>
                  isVis(el) && ((el.innerText || "").includes(fname) || (el.getAttribute("alt") || "").includes(fname))
                );
                const addEnabled = [...document.querySelectorAll("button")].some((b) =>
                  isVis(b) &&
                  !b.hasAttribute("disabled") &&
                  b.getAttribute("aria-disabled") !== "true" &&
                  /프롬프트에 추가|Add to prompt/i.test(b.innerText || "")
                );
                return { isUploading, hasTargetText, addEnabled };
              }, refItem.fileName);
              if (!upStatus.isUploading && (upStatus.hasTargetText || w >= 12)) {
                await sleep(400);
                break;
              }
            }
            await dismissFlowAnnouncementDialogs();
            assetState = await selectFileInModal(refItem.fileName);
          }
        }
      }

      if (assetState.clickedSel) {
        await page.click(assetState.clickedSel, { label: "select uploaded frame image in modal", timeout: 3000 }).catch(() => {});
        await sleep(450);
        await dismissFlowAnnouncementDialogs();
      }

      const addToPromptSel = await page.evaluate(() => {
        document.querySelectorAll("[data-flowcut-add-to-prompt]").forEach((el) => el.removeAttribute("data-flowcut-add-to-prompt"));
        const btn = [...document.querySelectorAll("button")].find((b) => {
          if (b.hasAttribute("disabled") || b.getAttribute("aria-disabled") === "true") return false;
          const st = getComputedStyle(b);
          const r = b.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && r.width > 10 && /프롬프트에 추가|Add to prompt/i.test(b.innerText || "");
        });
        if (!btn) return "";
        btn.setAttribute("data-flowcut-add-to-prompt", "1");
        return '[data-flowcut-add-to-prompt="1"]';
      });
      if (addToPromptSel) {
        await page.click(addToPromptSel, { label: "attach selected asset to Flow prompt", timeout: 3000 });
        await sleep(700);
        await dismissFlowAnnouncementDialogs();
        await captureLivePreview();
        uploaded = true;
        attachedSlots.push(refItem.slot + ":" + refItem.fileName);
      }
    } catch {
      // continue gracefully even if attachment fails
    } finally {
      await closeFlowAssetModal();
      await sleep(350);
    }
  }
  if (attachedSlots.length > 0) console.log("FLOW_ATTACHED_SLOTS:", JSON.stringify(attachedSlots));
  `
  }
  if (uploaded) await sleep(${isMuse ? 2000 : 800});
}

// Snapshot existing media & text responses before generating
const collectMediaNodes = ({ prevMsgIds = [], cutoffIndex = -1, forBaseline = false } = {}) =>
  page.evaluate(({ isVideo, isFlowProvider, isMuseProvider, prevMsgIds, cutoffIndex, forBaseline }) => {
    const isFlowVideoTile = (img) => {
      const alt = (img.getAttribute("alt") || "").trim();
      if (alt === "소재 이미지") return false;
      if ((img.clientWidth || 0) < 80 || (img.clientHeight || 0) < 80) return false;
      if (/동영상|video/i.test(alt)) return true;
      let cur = img.parentElement;
      for (let d = 0; d < 4 && cur; d++) {
        if (/play_circle/i.test(cur.innerText || "")) return true;
        cur = cur.parentElement;
      }
      return false;
    };
    const isMuseVideoTile = (img) => {
      if ((img.clientWidth || 0) < 120 || (img.clientHeight || 0) < 120) return false;
      const item = img.closest('[data-message-item="true"]') || img.parentElement?.parentElement;
      const txt = (item?.innerText || "").trim();
      return /동영상\\s*길이|video\\s*length|\\b\\d+:\\d{2}\\b/i.test(txt);
    };
    const chatLogRoot = isMuseProvider ? document.querySelector('[role="log"]') : null;
    if (isMuseProvider && !chatLogRoot) return [];

    if (isMuseProvider && !forBaseline) {
      const allItems = [...chatLogRoot.querySelectorAll('[data-message-item="true"]')];
      const targetItems = allItems.filter((item, idx) => {
        if (cutoffIndex >= 0 && idx < cutoffIndex) return false;
        if (item.getAttribute("data-message-role") !== "assistant") return false;
        const msgId = item.getAttribute("data-message-id") || "";
        if (msgId && prevMsgIds.includes(msgId)) return false;
        if (item.querySelector('[aria-busy="true"]')) return false;
        return true;
      });
      const collected = [];
      for (const item of targetItems) {
        const nodes = isVideo
          ? [...item.querySelectorAll("video, video source, img")]
          : [...item.querySelectorAll("img")];
        for (const el of nodes) {
          if (isVideo && el.tagName === "IMG" && !isMuseVideoTile(el)) continue;
          const src = el.getAttribute("src") || el.currentSrc || "";
          const w = el.naturalWidth || el.videoWidth || el.clientWidth || 0;
          const h = el.naturalHeight || el.videoHeight || el.clientHeight || 0;
          const ready = el.tagName !== "IMG" || (el.complete === true && el.naturalWidth > 0);
          if (!src || !ready) continue;
          if (src.startsWith("data:image/svg") || src.includes(".svg")) continue;
          if (src.includes("lh3.googleusercontent.com/a/") || src.includes("gravatar.com")) continue;
          if (w < 150 || h < 150) continue;
          collected.push({ src, w, h, ready });
        }
      }
      return collected;
    }

    const isChatGptProvider = ${provider === 'chatgpt' ? 'true' : 'false'};
    const isGeminiProvider = ${provider === 'gemini-web' ? 'true' : 'false'};
    let scopeRoot = chatLogRoot || document;
    if (isChatGptProvider) {
      const assistantMsgs = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
      if (assistantMsgs.length > 0) {
        scopeRoot = null;
      }
    } else if (isGeminiProvider) {
      const modelResponses = [...document.querySelectorAll('model-response, message-content, generated-image, .model-response-text')];
      if (modelResponses.length > 0) {
        scopeRoot = null;
      }
    }
    const nodes = isChatGptProvider && scopeRoot === null
      ? [...document.querySelectorAll('[data-message-author-role="assistant"] img')]
      : isGeminiProvider && scopeRoot === null
        ? [...document.querySelectorAll('model-response img, message-content img, generated-image img, .model-response-text img')]
        : (isFlowProvider || isMuseProvider) && isVideo
          ? [...(scopeRoot || document).querySelectorAll("video, video source, img")]
          : [...(scopeRoot || document).querySelectorAll(isVideo ? "video, video source" : "img")];
    return nodes
      .map((el) => {
        if (isMuseProvider && chatLogRoot && !chatLogRoot.contains(el)) {
          return null;
        }
        if ((isChatGptProvider || isGeminiProvider) && el.tagName === "IMG") {
          if (el.closest('nav, header, aside, form, [data-testid="profile-button"], [data-message-author-role="user"], user-query, .query-content')) {
            return null;
          }
          const alt = (el.getAttribute("alt") || "").trim();
          if (/profile|avatar|프로필|아바타/i.test(alt)) {
            return null;
          }
        }
        if (isMuseProvider && !forBaseline && isVideo && el.tagName === "IMG" && !isMuseVideoTile(el)) {
          return null;
        }
        if (isFlowProvider && el.tagName === "IMG") {
          const alt = (el.getAttribute("alt") || "").trim();
          if (alt === "소재 이미지" || (el.clientWidth || 0) < 80 || (el.clientHeight || 0) < 80) {
            return null;
          }
          if (isVideo && !isFlowVideoTile(el)) {
            return null;
          }
        }
        const src = el.getAttribute("src") || el.currentSrc || "";
        const w = el.naturalWidth || el.videoWidth || el.clientWidth || 0;
        const h = el.naturalHeight || el.videoHeight || el.clientHeight || 0;
        const ready = forBaseline ? true : (el.tagName !== "IMG" || (el.complete === true && el.naturalWidth > 0));
        return { src, w, h, ready };
      })
      .filter((x) => {
        if (!x || !x.src || !x.ready) return false;
        if (x.src.startsWith("data:image/svg") || x.src.includes(".svg")) return false;
        if (x.src.includes("lh3.googleusercontent.com/a/")) return false;
        if (x.src.includes("gravatar.com")) return false;
        if (forBaseline) return true;
        if (isMuseProvider) {
          return x.w >= 150 && x.h >= 150;
        }
        return x.w >= 200 && x.h >= 150;
      });
  }, {
    isVideo: ${mode === 'video' ? 'true' : 'false'},
    isFlowProvider: ${isFlow ? 'true' : 'false'},
    isMuseProvider: ${isMuse ? 'true' : 'false'},
    prevMsgIds,
    cutoffIndex,
    forBaseline,
  });

const beforeMuseState = ${isMuse ? 'true' : 'false'}
  ? await page.evaluate(() => {
      const log = document.querySelector('[role="log"]');
      const items = log ? [...log.querySelectorAll('[data-message-item="true"]')] : [];
      return {
        msgIds: items.map((el) => el.getAttribute("data-message-id") || "").filter(Boolean),
        msgCount: items.length,
      };
    })
  : { msgIds: [], msgCount: 0 };

const beforeMediaSnapshot = (await collectMediaNodes({ forBaseline: true })).map((m) => m.src);
const beforeRespCount = await page.evaluate((sel) => document.querySelectorAll(sel).length, ${JSON.stringify(responseSelector)});
const countFlowActivityBlocks = () => page.evaluate(() => {
  const isVis = (el) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };
  const matches = [...document.querySelectorAll('[role="alert"], [role="status"], div, p, span, li')].filter((el) => {
    if (!isVis(el)) return false;
    const txt = (el.innerText || "").trim();
    return /비정상적인 활동이 감지되었습니다|페이지를 수정하는 브라우저 확장 프로그램|Unusual activity detected|browser extension that modifies/i.test(txt) && txt.length < 400;
  });
  return matches.filter((el) => !matches.some((o) => o !== el && el.contains(o))).length;
});
const beforeFlowBlockCount = ${isFlow ? 'true' : 'false'} ? await countFlowActivityBlocks() : 0;
sawFlowActivityBlock = false;

// Ensure Muse AI is on chat view before looking for prompt box
if (${isMuse ? 'true' : 'false'} && !(await findAndTagVisiblePromptBox())) {
  await page.goto(${JSON.stringify(freshMediaUrl)}, { timeout: 30000 }).catch(() => {});
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await sleep(1500);
}

// Fill visible prompt box cleanly
${isFlow ? 'await dismissFlowAnnouncementDialogs();' : ''}
${
  isFlow
    ? `
// Final guard before generation: verify Flow settings trigger reflects target aspect ratio (${aspectRatio})
const ratioOkBeforeSend = await page.evaluate((ratio) => {
  const b = document.querySelector('button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]');
  if (!b) return true;
  const txt = (b.innerText || "").replace(/\\s+/g, " ");
  if (ratio === "9:16") return /crop_9_16|crop_portrait|(?:^|[^0-9])9:16([^0-9]|$)/i.test(txt);
  return /crop_16_9|crop_landscape|(?:^|[^0-9])16:9([^0-9]|$)/i.test(txt);
}, ${JSON.stringify(aspectRatio)}).catch(() => true);
if (!ratioOkBeforeSend) {
  try {
    await page.evaluate(() => { document.querySelector('[id^="glue-cookie-notification-bar"] button')?.click(); }).catch(() => {});
    const stBtn = 'button[aria-label="설정 트리거"], button[aria-label*="Settings trigger"]';
    await page.click(stBtn, { label: "re-open Flow settings to enforce aspect ratio", timeout: 3000 }).catch(async () => {
      await page.evaluate((s) => document.querySelector(s)?.click(), stBtn);
    });
    await sleep(450);
    const ratioTrigSel = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button[aria-label*="가로세로 비율"], button[aria-label*="Aspect ratio"]')].find((el) => {
        const r = el.getBoundingClientRect();
        return r.width >= 8 && r.height >= 8;
      });
      if (!b) return "";
      b.setAttribute("data-flowcut-ratio-enforce", "1");
      return '[data-flowcut-ratio-enforce="1"]';
    });
    if (ratioTrigSel) {
      await page.click(ratioTrigSel, { label: "open Flow aspect ratio menu (enforce)", timeout: 3000 }).catch(async () => {
        await page.evaluate((s) => document.querySelector(s)?.click(), ratioTrigSel);
      });
      await sleep(450);
      const optSel = await page.evaluate((ratio) => {
        const re = new RegExp("(^|[^0-9])" + ratio + "([^0-9]|$)");
        const m = [...document.querySelectorAll('.aspect-ratio-menu-content [role="menuitemradio"], .mat-mdc-menu-content [role="menuitemradio"], [role="menuitemradio"]')].find((el) => re.test((el.innerText || "").trim()));
        if (!m) return "";
        m.setAttribute("data-flowcut-ratio-enforce-opt", "1");
        return '[data-flowcut-ratio-enforce-opt="1"]';
      }, ${JSON.stringify(aspectRatio)});
      if (optSel) {
        await page.click(optSel, { label: "enforce Flow aspect ratio option", timeout: 3000 }).catch(async () => {
          await page.evaluate((s) => document.querySelector(s)?.click(), optSel);
        });
        await sleep(400);
      }
    }
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(250);
  } catch {}
}
`
    : ''
}
let filled = false;
const hasPrompt = await findAndTagVisiblePromptBox();
if (hasPrompt) {
  try {
    await page.click('[data-flowcut-prompt="1"]', { label: "focus prompt box", timeout: 3000 });
    await sleep(150);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await sleep(100);
    await page.keyboard.paste(${JSON.stringify(formattedPrompt)});
    await sleep(500);
    filled = await page.evaluate(() => {
      const el = document.querySelector('[data-flowcut-prompt="1"]');
      return Boolean(el && ((el.value || el.innerText || "").trim().length > 3));
    });
  } catch {}
  if (!filled) {
    try {
      await page.fill('[data-flowcut-prompt="1"]', ${JSON.stringify(formattedPrompt)});
      await sleep(300);
      filled = true;
    } catch {}
  }
}

if (!filled) {
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    message: ${JSON.stringify(
      isFlow
        ? '프롬프트 입력창을 찾지 못했습니다. Flow 창에서 [새 프로젝트]를 눌러 프롬프트 화면을 연 뒤 직접 붙여넣어 생성하거나 [완료 후 계속하기]를 눌러주세요.'
        : `${providerName} 프롬프트 입력창을 찾지 못했습니다. 브라우저에서 채팅 입력 화면을 연 뒤 [완료 후 계속하기]를 눌러주세요.`,
    )}
  });
  return;
}

let clickedSend = false;
if (${isFlow ? 'true' : 'false'}) {
  clickedSend = await clickButtonByPattern(
    "arrow_forward|생성 시작|Generate|Submit|보내기|Send",
    "새 프로젝트|New project|Create project|컬렉션|도구|Collection|Tool|모드|Mode|설정|Settings",
    "start Flow generation",
    "submit",
    false,
    { allowLinks: false, nearPrompt: true }
  );
}
if (!clickedSend) {
  clickedSend = await tryClickAny(${JSON.stringify(submitSelectors)}, "start generation");
}
if (!clickedSend) {
  await page.keyboard.press("Enter");
}
${isFlow ? 'await sleep(600);\nawait dismissFlowAnnouncementDialogs();' : ''}

let submittedMuseCutoffIndex = beforeMuseState.msgCount;
if (${isMuse ? 'true' : 'false'}) {
  for (let w = 0; w < 20; w++) {
    await sleep(400);
    const curCount = await page.evaluate(() => {
      const log = document.querySelector('[role="log"]');
      return log ? log.querySelectorAll('[data-message-item="true"]').length : 0;
    }).catch(() => 0);
    if (curCount > beforeMuseState.msgCount) {
      submittedMuseCutoffIndex = beforeMuseState.msgCount;
      break;
    }
  }
}

await captureLivePreview();

// Wait for new generated image or video
const timeoutMs = ${mode === 'video' ? 300_000 : 240_000};
const startTime = Date.now();
sawInlineError = false;

while (Date.now() - startTime < timeoutMs) {
  await sleep(1500);
  if (${isFlow ? 'true' : 'false'}) {
    ${isFlow ? 'await dismissFlowAnnouncementDialogs();' : ''}
    const earlyBlockCount = await countFlowActivityBlocks();
    if (earlyBlockCount > beforeFlowBlockCount) {
      sawFlowActivityBlock = true;
      break;
    }
  }
  await captureLivePreview();
  await sleep(1500);
  const currentMedia = await collectMediaNodes({
    prevMsgIds: beforeMuseState.msgIds,
    cutoffIndex: submittedMuseCutoffIndex,
  });

  const added = currentMedia.filter((m) => !beforeMediaSnapshot.includes(m.src));
  if (added.length > 0) {
    if (${provider === 'chatgpt' || provider === 'gemini-web' ? 'true' : 'false'}) {
      const stillGenerating = await page
        .evaluate(({ stopSel, isChatGpt }) => {
          if (document.querySelector(stopSel)) return true;
          if (isChatGpt) {
            const turns = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
            const last = turns[turns.length - 1];
            if (last) {
              if (last.querySelector('[aria-busy="true"], [role="progressbar"]')) return true;
              const txt = (last.innerText || "").trim();
              if (/이미지\\s*생성\\s*중|Creating\\s+image|Generating\\s+image/i.test(txt)) return true;
            }
          }
          return false;
        }, { stopSel: ${JSON.stringify(stopSelector)}, isChatGpt: ${provider === 'chatgpt' ? 'true' : 'false'} })
        .catch(() => false);
      if (stillGenerating) {
        continue;
      }
      await sleep(1500);
      const stillGeneratingAfterSettle = await page
        .evaluate(({ stopSel, isChatGpt }) => {
          if (document.querySelector(stopSel)) return true;
          if (isChatGpt) {
            const turns = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
            const last = turns[turns.length - 1];
            if (last && /이미지\\s*생성\\s*중|Creating\\s+image|Generating\\s+image/i.test((last.innerText || "").trim())) {
              return true;
            }
          }
          return false;
        }, { stopSel: ${JSON.stringify(stopSelector)}, isChatGpt: ${provider === 'chatgpt' ? 'true' : 'false'} })
        .catch(() => false);
      if (stillGeneratingAfterSettle) {
        continue;
      }
      const refreshedMedia = await collectMediaNodes({
        prevMsgIds: beforeMuseState.msgIds,
        cutoffIndex: submittedMuseCutoffIndex,
      });
      const refreshedAdded = refreshedMedia.filter((m) => !beforeMediaSnapshot.includes(m.src));
      newMediaUrl = (refreshedAdded.length > 0 ? refreshedAdded[refreshedAdded.length - 1] : added[added.length - 1]).src;
      break;
    }

    newMediaUrl = added[added.length - 1].src;
    await sleep(1500);
    if (!${isFlow ? 'true' : 'false'}) {
      for (let w = 0; w < 15; w++) {
        const stillBusy = await page
          .evaluate(({ stopSel, isMuseProvider, cutoffIndex }) => {
            if (document.querySelector(stopSel)) return true;
            if (isMuseProvider) {
              const log = document.querySelector('[role="log"]');
              if (log) {
                const items = [...log.querySelectorAll('[data-message-item="true"]')].slice(cutoffIndex);
                if (items.some((el) => el.querySelector('[aria-busy="true"]'))) return true;
              }
            }
            return false;
          }, { stopSel: ${JSON.stringify(stopSelector)}, isMuseProvider: ${isMuse ? 'true' : 'false'}, cutoffIndex: submittedMuseCutoffIndex })
          .catch(() => false);
        if (!stillBusy) break;
        await sleep(600);
      }
      const refreshedMedia = await collectMediaNodes({
        prevMsgIds: beforeMuseState.msgIds,
        cutoffIndex: submittedMuseCutoffIndex,
      });
      const refreshedAdded = refreshedMedia.filter((m) => !beforeMediaSnapshot.includes(m.src));
      if (refreshedAdded.length > 0) {
        newMediaUrl = refreshedAdded[refreshedAdded.length - 1].src;
      }
    }
    break;
  }

  if (${isFlow ? 'true' : 'false'}) {
    const curBlockCount = await countFlowActivityBlocks();
    if (curBlockCount > beforeFlowBlockCount) {
      sawFlowActivityBlock = true;
      break;
    }
  } else {
    const respState = await page.evaluate(({ respSel, stopSel, prevCount }) => {
      const nodes = [...document.querySelectorAll(respSel)];
      const isGenerating = Boolean(document.querySelector(stopSel));
      const latest = nodes[nodes.length - 1];
      const txt = latest ? (latest.innerText || latest.textContent || "").trim() : "";
      return { count: nodes.length, isGenerating, txt };
    }, { respSel: ${JSON.stringify(responseSelector)}, stopSel: ${JSON.stringify(stopSelector)}, prevCount: beforeRespCount });

    if (respState.count > beforeRespCount && !respState.isGenerating && errorRegex.test(respState.txt)) {
      sawInlineError = true;
      break;
    }
  }
}

  if (newMediaUrl) break;
  if (!sawInlineError || sawFlowActivityBlock) break;
}

if (!newMediaUrl) {
  if (sawFlowActivityBlock) {
    const blockedFlowProjectUrl = ${isFlow ? 'await getResolvedFlowProjectUrl()' : 'undefined'};
    await finishKeepPage();
    emitResult({
      status: "failed",
      errorCode: "flow_activity_blocked",
      taskSpaceId: activeSpaceId,
      flowProjectUrl: blockedFlowProjectUrl,
      message: ${JSON.stringify(FLOW_ACTIVITY_BLOCK_MESSAGE)}
    });
    return;
  }
  if (sawInlineError) {
    const errMuseChatUrl = await getResolvedMuseChatUrl();
    await finishKeepPage();
    emitResult({
      status: "failed",
      taskSpaceId: activeSpaceId,
      museChatUrl: errMuseChatUrl,
      message: ${JSON.stringify(`${providerName}에서 일시적 오류 또는 이미지 생성 제한 응답이 떴습니다. 잠시 후 다시 시도하거나 다른 무료 AI 서비스를 선택해 주세요.`)}
    });
    return;
  }
  const timeoutFlowProjectUrl = ${isFlow ? 'await getResolvedFlowProjectUrl()' : 'undefined'};
  const timeoutMuseChatUrl = await getResolvedMuseChatUrl();
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    flowProjectUrl: timeoutFlowProjectUrl,
    museChatUrl: timeoutMuseChatUrl,
    message: "생성이 오래 걸리거나 무료 한도 안내가 떴을 수 있습니다. 브라우저를 확인하고 이미지/영상이 완성되면 [브라우저에서 가져오기] 버튼을 눌러주세요."
  });
  return;
}

const outputPath = ${JSON.stringify(outputPath)};
let ok = false;
if (${isFlow && mode === 'video' ? 'true' : 'false'}) {
  await closeFlowAssetModal();
  const projectGridUrl = await page.evaluate(() => location.href.replace(/\\/edit\\/.*$/, ""));
  const vTileSel = await page.evaluate((targetSrc) => {
    document.querySelectorAll("[data-flowcut-new-vtile]").forEach((el) => el.removeAttribute("data-flowcut-new-vtile"));
    const imgs = [...document.querySelectorAll("img")].filter((el) => {
      const s = el.getAttribute("src") || el.currentSrc || "";
      if (!s) return false;
      const alt = (el.getAttribute("alt") || "").trim();
      if (alt === "소재 이미지" || (el.clientWidth || 0) < 80 || (el.clientHeight || 0) < 80) return false;
      if (/동영상|video/i.test(alt)) return true;
      let cur = el.parentElement;
      for (let d = 0; d < 4 && cur; d++) {
        if (/play_circle/i.test(cur.innerText || "")) return true;
        cur = cur.parentElement;
      }
      return false;
    });
    const exact = imgs.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetSrc) || imgs[0];
    if (!exact) return "";
    exact.setAttribute("data-flowcut-new-vtile", "1");
    return '[data-flowcut-new-vtile="1"]';
  }, newMediaUrl);

  if (vTileSel) {
    await page.click(vTileSel, { label: "open Flow generated video tile", timeout: 4000 }).catch(() => {});
    for (let w = 0; w < 12; w++) {
      await sleep(500);
      const hasDl = await page.evaluate(() =>
        Boolean(document.querySelector('button[aria-label="미디어 다운로드"], button[aria-label*="다운로드"], button[aria-label*="Download"]'))
      );
      if (hasDl) break;
    }
    ok = await downloadFlowVideoViaEditMenu(outputPath);
  }

  const curAfterVdl = await page.evaluate(() => location.href);
  if (curAfterVdl.includes("/edit/") && projectGridUrl) {
    await page.goto(projectGridUrl, { timeout: 30000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1000);
  }
} else if (${isMuse && mode === 'video' ? 'true' : 'false'}) {
  const existingVideoSrcs = await page.evaluate(() =>
    [...document.querySelectorAll("video, video source")]
      .map((v) => v.getAttribute("src") || v.currentSrc || "")
      .filter(Boolean)
  );
  const thumbSel = await page.evaluate((targetSrc) => {
    document.querySelectorAll("[data-flowcut-muse-vthumb]").forEach((el) => el.removeAttribute("data-flowcut-muse-vthumb"));
    const log = document.querySelector('[role="log"]') || document;
    const imgs = [...log.querySelectorAll("img")];
    const match = imgs.find((el) => (el.getAttribute("src") || el.currentSrc || "") === targetSrc);
    if (!match) return "";
    match.setAttribute("data-flowcut-muse-vthumb", "1");
    return '[data-flowcut-muse-vthumb="1"]';
  }, newMediaUrl);

  let modalVideoSrc = "";
  if (thumbSel) {
    await page.click(thumbSel, { label: "open Muse generated video", timeout: 4000 }).catch(() => {});
    for (let w = 0; w < 20; w++) {
      await sleep(500);
      modalVideoSrc = await page.evaluate((prevSrcs) => {
        const log = document.querySelector('[role="log"]');
        const vids = [...document.querySelectorAll("video, video source")]
          .map((v) => ({
            src: v.getAttribute("src") || v.currentSrc || "",
            w: v.videoWidth || v.clientWidth || 0,
            h: v.videoHeight || v.clientHeight || 0,
            inLog: log ? log.contains(v) : false,
          }))
          .filter((v) => v.src && (v.inLog || !prevSrcs.includes(v.src)) && v.w >= 150 && v.h >= 150);
        vids.sort((a, b) => (b.w * b.h) - (a.w * a.h));
        return vids[0]?.src || "";
      }, existingVideoSrcs);
      if (modalVideoSrc) break;
    }
  } else {
    modalVideoSrc = newMediaUrl;
  }

  if (modalVideoSrc) {
    ok = await downloadAssetToPath(modalVideoSrc, outputPath, false);
  }
  if (thumbSel) {
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(300);
  }
} else {
  ok = await downloadAssetToPath(
    newMediaUrl,
    outputPath,
    ${isFlow || provider === 'gemini-web' || provider === 'chatgpt' ? 'true' : 'false'},
    ${provider === 'gemini-web' && mode === 'image' ? 'true' : 'false'},
  );
}

if (!ok) {
  const failFlowProjectUrl = ${isFlow ? 'await getResolvedFlowProjectUrl()' : 'undefined'};
  const failMuseChatUrl = await getResolvedMuseChatUrl();
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    flowProjectUrl: failFlowProjectUrl,
    museChatUrl: failMuseChatUrl,
    message: "생성된 이미지를 자동 저장하지 못했습니다. [브라우저에서 가져오기]를 다시 누르거나 직접 다운로드 후 [파일] 버튼으로 불러와 주세요."
  });
  return;
}

const completedFlowProjectUrl = ${isFlow ? 'await getResolvedFlowProjectUrl()' : 'undefined'};
const completedMuseChatUrl = await getResolvedMuseChatUrl();
await finishKeepPage();
emitResult({
  status: "ok",
  taskSpaceId: activeSpaceId,
  flowProjectUrl: completedFlowProjectUrl,
  museChatUrl: completedMuseChatUrl,
  savedPath: outputPath,
  message: "무료 웹 AI 생성 및 다운로드 완료!"
});
`,
    );

    onEvent({
      projectId,
      provider,
      stage,
      itemId,
      status: 'running',
      message: `${WEB_AI_PROVIDERS[provider].shortName}에서 ${mode === 'image' ? '이미지' : '영상'} 생성 중...`,
    });

    let lastPreviewMtime = 0;
    let previewPollingBusy = false;
    const previewPoller = enableLivePreview
      ? setInterval(() => {
          if (previewPollingBusy) return;
          previewPollingBusy = true;
          void fs
            .stat(livePreviewPath)
            .then((st) => {
              if (st.size > 1024 && st.mtimeMs !== lastPreviewMtime) {
                lastPreviewMtime = st.mtimeMs;
                onEvent({
                  projectId,
                  provider,
                  stage,
                  itemId,
                  status: 'preview',
                  message: '',
                  previewPath: livePreviewPath,
                  previewTs: Math.round(st.mtimeMs),
                });
              }
            })
            .catch(() => {})
            .finally(() => {
              previewPollingBusy = false;
            });
        }, 700)
      : null;

    let result;
    try {
      result = await this.runner.runScript<BrowserStepOutput>(script, {
        customPath: customEgoPath,
        timeoutMs: mode === 'video' ? 480_000 : 420_000,
        onLog: (line) => {
          if (line.startsWith('[stderr] ')) return;
          onEvent({
            projectId,
            provider,
            stage,
            itemId,
            status: 'log',
            message: line,
          });
        },
      });
    } finally {
      if (previewPoller) clearInterval(previewPoller);
    }

    if (result.data) return result.data;
    const rawErr =
      result.stderr.trim() ||
      result.stdout.trim() ||
      'ego-browser 실행 결과를 받지 못했습니다.';
    const classified = classifyBrowserError(rawErr);
    return {
      status: classified.isUserAction ? 'needs_user_action' : 'failed',
      taskSpaceId: spaceId ?? 0,
      message: classified.friendlyMessage,
    };
  }

  async grabLatestMediaFromBrowser(options: {
    projectId: string;
    provider: WebAiProvider;
    mode: 'image' | 'video';
    outputPath: string;
    spaceId?: number | null;
    flowProjectUrl?: string | null;
    museChatUrl?: string | null;
    flowPickStep?: 'open' | 'confirm';
    flowSelectors: FlowSelectorConfig;
    customEgoPath?: string;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<BrowserStepOutput> {
    const {
      projectId,
      provider,
      mode,
      outputPath,
      spaceId,
      flowProjectUrl,
      museChatUrl,
      flowPickStep,
      flowSelectors,
      customEgoPath,
      onEvent,
    } = options;

    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const dlSelectors = this.getDownloadButtonSelectors(provider, flowSelectors);
    const isFlow = provider === 'google-flow';
    const isMuse = provider === 'muse-ai';
    const targetFlowProjectUrl = isFlow ? (flowProjectUrl || '').trim() : '';
    const targetMuseChatUrl = isMuse ? (museChatUrl || '').trim() : '';

    const script = this.buildGuardedScript(
      provider,
      spaceId,
      true,
      `
${this.buildDownloadHelpersSnippet(dlSelectors)}

const TRACK_FLOW_URL = ${isFlow ? 'true' : 'false'};
const TARGET_FLOW_URL = ${JSON.stringify(targetFlowProjectUrl)};
const FLOW_BASE_URL = ${JSON.stringify(flowSelectors.url)};
const TRACK_MUSE_URL = ${isMuse ? 'true' : 'false'};
const TARGET_MUSE_URL = ${JSON.stringify(targetMuseChatUrl)};
const getNormalizedMuseChatUrl = async () => {
  if (!TRACK_MUSE_URL) return undefined;
  try {
    const u = await page.evaluate(() => location.href.replace(/[?#].*$/, ""));
    if (u.includes("/thread/") && !u.endsWith("/thread/new")) return u;
  } catch {}
  return TARGET_MUSE_URL || undefined;
};
if (TRACK_MUSE_URL && TARGET_MUSE_URL) {
  const curMuse = await page.evaluate(() => location.href.replace(/[?#].*$/, "")).catch(() => "");
  if (!curMuse.startsWith(TARGET_MUSE_URL)) {
    await page.goto(TARGET_MUSE_URL, { timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1200);
  }
}
const getNormalizedFlowProjectUrl = async () => {
  if (!TRACK_FLOW_URL) return undefined;
  try {
    const u = await page.evaluate(() =>
      location.href.includes("/project/")
        ? location.href.replace(/\\/edit\\/.*$/, "").replace(/[?#].*$/, "")
        : ""
    );
    return u || undefined;
  } catch {
    return undefined;
  }
};

${
  isFlow && flowPickStep === 'open'
    ? `
const curHref = await page.evaluate(() => location.href).catch(() => "");
let destUrl = TARGET_FLOW_URL;
if (!destUrl) {
  if (/flow\\.google\\.com.*\\/project\\/[^/]+\\/edit\\//.test(curHref)) {
    destUrl = curHref.replace(/\\/edit\\/.*$/, "");
  } else if (!curHref.includes("flow.google.com") && !curHref.includes("labs.google")) {
    destUrl = FLOW_BASE_URL;
  }
}
if (destUrl) {
  const normCur = curHref.replace(/\\/edit\\/.*$/, "").replace(/[?#].*$/, "");
  if (normCur !== destUrl) {
    await page.goto(destUrl, { timeout: 45000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1000);
  }
}
await page.evaluate((isVideo) => {
  const existing = document.getElementById("__flowcut_pick_guide");
  if (existing) existing.remove();
  const banner = document.createElement("div");
  banner.id = "__flowcut_pick_guide";
  banner.style.cssText = [
    "position:fixed",
    "top:12px",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:2147483647",
    "pointer-events:none",
    "background:rgba(14,165,233,0.95)",
    "color:#09090b",
    "font-family:-apple-system,BlinkMacSystemFont,sans-serif",
    "font-size:13px",
    "font-weight:700",
    "padding:10px 18px",
    "border-radius:9999px",
    "box-shadow:0 8px 24px rgba(0,0,0,0.35)",
  ].join(";");
  banner.textContent = isVideo
    ? "가져올 영상 클립을 클릭해 열어둔 뒤 앱에서 [선택한 항목 가져오기]를 눌러주세요"
    : "가져올 이미지를 클릭해 열어둔 뒤 앱에서 [선택한 항목 가져오기]를 눌러주세요";
  document.body?.appendChild(banner);
}, ${mode === 'video' ? 'true' : 'false'}).catch(() => {});

const resolvedFlowProjectUrl = await getNormalizedFlowProjectUrl();
await task.handOff();
emitResult({
  status: "needs_user_action",
  taskSpaceId: activeSpaceId,
  flowProjectUrl: resolvedFlowProjectUrl,
  message: ${JSON.stringify(
    mode === 'video'
      ? 'Google Flow에서 가져올 영상 클립을 클릭해 열어둔 뒤 [선택한 항목 가져오기]를 눌러주세요.'
      : 'Google Flow에서 가져올 이미지를 클릭해 열어둔 뒤 [선택한 항목 가져오기]를 눌러주세요.',
  )}
});
return;
`
    : ''
}

await page.evaluate(() => document.getElementById("__flowcut_pick_guide")?.remove()).catch(() => {});

let ok = false;
if (${provider === 'google-flow' && mode === 'video' ? 'true' : 'false'}) {
  const projectGridUrl = await page.evaluate(() => location.href.replace(/\\/edit\\/.*$/, ""));
  const alreadyOnEdit = await page.evaluate(() =>
    location.href.includes("/edit/") &&
    Boolean(document.querySelector('button[aria-label="미디어 다운로드"], button[aria-label*="다운로드"], button[aria-label*="Download"]'))
  );
  if (alreadyOnEdit) {
    ok = await downloadFlowVideoViaEditMenu(${JSON.stringify(outputPath)});
  } else {
    const vTileSel = await page.evaluate(() => {
      document.querySelectorAll("[data-flowcut-grab-vtile]").forEach((el) => el.removeAttribute("data-flowcut-grab-vtile"));
      const imgs = [...document.querySelectorAll("img")].filter((el) => {
        const s = el.getAttribute("src") || el.currentSrc || "";
        if (!s || (!s.includes("/asb/") && !s.includes("flow.google.com"))) return false;
        const alt = (el.getAttribute("alt") || "").trim();
        if (alt === "소재 이미지" || (el.clientWidth || 0) < 80 || (el.clientHeight || 0) < 80) return false;
        if (/동영상|video/i.test(alt)) return true;
        let cur = el.parentElement;
        for (let d = 0; d < 4 && cur; d++) {
          if (/play_circle/i.test(cur.innerText || "")) return true;
          cur = cur.parentElement;
        }
        return false;
      });
      if (imgs.length === 0) return "";
      imgs[0].setAttribute("data-flowcut-grab-vtile", "1");
      return '[data-flowcut-grab-vtile="1"]';
    });
    if (!vTileSel) {
      await finishKeepPage();
      emitResult({
        status: "failed",
        taskSpaceId: activeSpaceId,
        message: "열린 Flow 화면에서 가져올 영상을 찾지 못했습니다. 영상 생성이 끝난 뒤 다시 눌러주세요."
      });
      return;
    }
    await page.click(vTileSel, { label: "open Flow generated video tile", timeout: 4000 }).catch(() => {});
    for (let w = 0; w < 12; w++) {
      await sleep(500);
      const hasDl = await page.evaluate(() =>
        Boolean(document.querySelector('button[aria-label="미디어 다운로드"], button[aria-label*="다운로드"], button[aria-label*="Download"]'))
      );
      if (hasDl) break;
    }
    ok = await downloadFlowVideoViaEditMenu(${JSON.stringify(outputPath)});
  }
  const curAfterGrab = await page.evaluate(() => location.href);
  if (curAfterGrab.includes("/edit/") && projectGridUrl) {
    await page.goto(projectGridUrl, { timeout: 30000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(800);
  }
} else if (${provider === 'muse-ai' && mode === 'video' ? 'true' : 'false'}) {
  const existingVideoSrcs = await page.evaluate(() =>
    [...document.querySelectorAll("video, video source")]
      .map((v) => v.getAttribute("src") || v.currentSrc || "")
      .filter(Boolean)
  );
  const thumbSel = await page.evaluate(() => {
    document.querySelectorAll("[data-flowcut-muse-vthumb]").forEach((el) => el.removeAttribute("data-flowcut-muse-vthumb"));
    const log = document.querySelector('[role="log"]');
    if (!log) return "";
    const imgs = [...log.querySelectorAll('[data-message-item="true"][data-message-role="assistant"] img')].filter((img) => {
      if ((img.clientWidth || 0) < 120 || (img.clientHeight || 0) < 120) return false;
      const item = img.closest('[data-message-item="true"]') || img.parentElement?.parentElement;
      const txt = (item?.innerText || "").trim();
      return /동영상\\s*길이|video\\s*length|\\b\\d+:\\d{2}\\b/i.test(txt);
    });
    const last = imgs[imgs.length - 1];
    if (!last) return "";
    last.setAttribute("data-flowcut-muse-vthumb", "1");
    return '[data-flowcut-muse-vthumb="1"]';
  });
  let modalVideoSrc = "";
  if (thumbSel) {
    await page.click(thumbSel, { label: "open Muse generated video", timeout: 4000 }).catch(() => {});
    for (let w = 0; w < 20; w++) {
      await sleep(500);
      modalVideoSrc = await page.evaluate((prevSrcs) => {
        const log = document.querySelector('[role="log"]');
        const vids = [...document.querySelectorAll("video, video source")]
          .map((v) => ({
            src: v.getAttribute("src") || v.currentSrc || "",
            w: v.videoWidth || v.clientWidth || 0,
            h: v.videoHeight || v.clientHeight || 0,
            inLog: log ? log.contains(v) : false,
          }))
          .filter((v) => v.src && (v.inLog || !prevSrcs.includes(v.src)) && v.w >= 150 && v.h >= 150);
        vids.sort((a, b) => (b.w * b.h) - (a.w * a.h));
        return vids[0]?.src || "";
      }, existingVideoSrcs);
      if (modalVideoSrc) break;
    }
  }
  if (!modalVideoSrc) {
    await finishKeepPage();
    emitResult({
      status: "failed",
      taskSpaceId: activeSpaceId,
      message: "열린 Muse AI 화면에서 가져올 영상을 찾지 못했습니다. 생성이 끝난 뒤 다시 눌러주세요."
    });
    return;
  }
  ok = await downloadAssetToPath(modalVideoSrc, ${JSON.stringify(outputPath)}, false);
  await page.keyboard.press("Escape").catch(() => {});
} else {
  const pickResult = await page.evaluate(({ isVideo, isFlow, isMuse, isChatGpt, isGemini }) => {
    const chatLogRoot = isMuse ? document.querySelector('[role="log"]') : null;
    const scopeRoot = isMuse
      ? (chatLogRoot ? null : document)
      : document;
    const nodes = isMuse && chatLogRoot
      ? [...chatLogRoot.querySelectorAll('[data-message-item="true"][data-message-role="assistant"]')].flatMap((item) =>
          [...item.querySelectorAll(isVideo ? "video, video source" : "img")]
        )
      : isChatGpt
        ? [...document.querySelectorAll('[data-message-author-role="assistant"] img')]
        : isGemini
          ? [...document.querySelectorAll('model-response img, message-content img, generated-image img, .model-response-text img')]
          : [...(scopeRoot || document).querySelectorAll(isVideo ? "video, video source" : "img")];
    const candidates = nodes
      .map((el) => {
        if (isMuse && chatLogRoot && !chatLogRoot.contains(el)) return null;
        if ((isChatGpt || isGemini) && el.tagName === "IMG") {
          if (el.closest('nav, header, aside, form, [data-testid="profile-button"], [data-message-author-role="user"], user-query, .query-content')) {
            return null;
          }
          const alt = (el.getAttribute("alt") || "").trim();
          if (/profile|avatar|프로필|아바타/i.test(alt)) return null;
        }
        const src = el.getAttribute("src") || el.currentSrc || "";
        const w = el.naturalWidth || el.videoWidth || el.clientWidth || 0;
        const h = el.naturalHeight || el.videoHeight || el.clientHeight || 0;
        const ready = isVideo || el.tagName !== "IMG" || (el.complete === true && el.naturalWidth > 0);
        return { src, w, h, ready };
      })
      .filter((x) => {
        if (!x || !x.src || !x.ready) return false;
        if (x.src.startsWith("data:image/svg") || x.src.includes(".svg")) return false;
        if (x.src.includes("lh3.googleusercontent.com/a/")) return false;
        if (x.src.includes("gravatar.com")) return false;
        if (isMuse) return x.w >= 150 && x.h >= 150;
        return x.w >= 200 && x.h >= 150;
      });
    if (candidates.length === 0) return null;
    if (isFlow) {
      const flowAssets = candidates.filter((c) => c.src.includes("/asb/") || c.src.includes("flow.google.com"));
      const pool = flowAssets.length > 0 ? flowAssets : candidates;
      if (location.href.includes("/edit/")) {
        return [...pool].sort((a, b) => (b.w * b.h) - (a.w * a.h))[0];
      }
      return pool[0];
    }
    return candidates[candidates.length - 1];
  }, { isVideo: ${mode === 'video' ? 'true' : 'false'}, isFlow: ${provider === 'google-flow' ? 'true' : 'false'}, isMuse: ${provider === 'muse-ai' ? 'true' : 'false'}, isChatGpt: ${provider === 'chatgpt' ? 'true' : 'false'}, isGemini: ${provider === 'gemini-web' ? 'true' : 'false'} });

  if (!pickResult) {
    await finishKeepPage();
    emitResult({
      status: "failed",
      taskSpaceId: activeSpaceId,
      message: "열린 브라우저 화면에서 가져올 " + (${mode === 'video' ? '"영상"' : '"이미지"'}) + "을 찾지 못했습니다. 생성이 끝난 뒤 다시 눌러주세요."
    });
    return;
  }

  const allowEditImageDl =
    ${provider === 'gemini-web' || provider === 'chatgpt' ? 'true' : 'false'} ||
    (${isFlow && mode === 'image' ? 'true' : 'false'} && await page.evaluate(() => location.href.includes("/edit/")).catch(() => false));
  ok = await downloadAssetToPath(
    pickResult.src,
    ${JSON.stringify(outputPath)},
    allowEditImageDl,
    ${provider === 'gemini-web' && mode === 'image' ? 'true' : 'false'},
  );
}
if (!ok) {
  await finishKeepPage();
  emitResult({
    status: "failed",
    taskSpaceId: activeSpaceId,
    message: "브라우저에서 파일을 저장하지 못했습니다."
  });
  return;
}

const completedFlowProjectUrl = await getNormalizedFlowProjectUrl();
const completedMuseChatUrl = await getNormalizedMuseChatUrl();
await finishKeepPage();
emitResult({
  status: "ok",
  taskSpaceId: activeSpaceId,
  flowProjectUrl: completedFlowProjectUrl,
  museChatUrl: completedMuseChatUrl,
  savedPath: ${JSON.stringify(outputPath)},
  message: "브라우저의 최신 결과물을 프로젝트에 적용했습니다!"
});
`,
    );

    const result = await this.runner.runScript<BrowserStepOutput>(script, {
      customPath: customEgoPath,
      timeoutMs: 120_000,
      onLog: (line) =>
        onEvent({
          projectId,
          provider,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });

    if (result.data) return result.data;
    const rawErr =
      result.stderr.trim() || result.stdout.trim() || 'ego-browser 결과를 받지 못했습니다.';
    const classified = classifyBrowserError(rawErr);
    return {
      status: classified.isUserAction ? 'needs_user_action' : 'failed',
      taskSpaceId: spaceId ?? 0,
      message: classified.friendlyMessage,
    };
  }

  async runPipeline(options: {
    project: ProjectData;
    stage: 'characters' | 'scenes' | 'videos';
    targetIds?: string[];
    imageProvider: ImageGenerationProvider;
    videoProvider: VideoGenerationProvider;
    geminiApiKey?: string;
    flowSelectors: FlowSelectorConfig;
    flowGenConfig?: Partial<FlowGenerationConfig>;
    customEgoPath?: string;
    customFfmpegPath?: string;
    customMuseCliPath?: string;
    museCliTempDir?: string;
    resumeFromUser?: boolean;
    revisionPrompt?: string;
    useCurrentImageAsRef?: boolean;
    onResolveAssetPath: (
      subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips',
      filename: string,
    ) => Promise<string>;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<{
    taskSpaceId: number | null;
    provider?: WebAiProvider;
    pausedForUser: boolean;
    flowProjectUrl?: string;
    museChatUrl?: string;
    museCliThreadId?: string;
    errorCode?: 'flow_activity_blocked';
    errorMessage?: string;
  }> {
    this.cancelled = false;
    const {
      project,
      stage,
      targetIds,
      imageProvider,
      videoProvider,
      geminiApiKey,
      flowSelectors,
      flowGenConfig,
      customEgoPath,
      customFfmpegPath,
      customMuseCliPath,
      museCliTempDir,
      onEvent,
    } = options;

    const aspectRatio = project.format === 'shorts' ? '9:16' : '16:9';
    let resumeNext = Boolean(options.resumeFromUser);
    let currentFlowProjectUrl = project.flowProjectUrl;
    let currentMuseChatUrl = project.museChatUrl;
    let currentMuseCliThreadId = project.museCliThreadId;

    let effectiveRevisionPrompt = (options.revisionPrompt || '').trim();
    const shouldUseCurrentImageAsRef = options.useCurrentImageAsRef !== false;
    if (effectiveRevisionPrompt && /[가-힣]/.test(effectiveRevisionPrompt)) {
      try {
        const translated = await translatePromptToEnglish(geminiApiKey || '', {
          koreanText: effectiveRevisionPrompt,
          artStyle: project.plan.artStyle,
          kind: 'revision',
          format: project.format,
        });
        if (translated.englishPrompt?.trim()) {
          effectiveRevisionPrompt = translated.englishPrompt.trim();
        }
      } catch {
        // Fallback to raw revision text if translation fails
      }
    }

    if (stage === 'characters' || stage === 'scenes') {
      const webProvider = mapImageProviderToWeb(imageProvider);
      let currentSpaceId = webProvider ? resolveProviderTaskSpaceId(project, webProvider) : null;

      if (stage === 'characters') {
        const items = project.plan.characters.filter(
          (c) => !targetIds || targetIds.includes(c.id),
        );
        for (const char of items) {
          if (this.cancelled) break;
          const charIndex = project.plan.characters.findIndex((c) => c.id === char.id) + 1;
          const assetCategory = getConsistencyAssetCategory(char);
          const sheetPrompt = applyConsistencyAssetSheetPrompt(char.visualPrompt, assetCategory);
          const styledPrompt = applyArtStyleToImagePrompt(sheetPrompt, project.plan.artStyle);
          const charRefFiles =
            effectiveRevisionPrompt && shouldUseCurrentImageAsRef && char.assetPath
              ? [char.assetPath]
              : [];
          const finalCharPrompt = applyRevisionToImagePrompt(
            styledPrompt,
            effectiveRevisionPrompt,
            charRefFiles.length > 0,
          );
          const outPath = await options.onResolveAssetPath(
            'assets/characters',
            buildAssetFilename({
              kind: 'character',
              index: charIndex > 0 ? charIndex : undefined,
              label: char.name,
              ext: 'png',
              modelTag: buildGenerationModelTag('image', imageProvider, flowGenConfig?.imageModel),
            }),
          );

          if (!webProvider) {
            if (imageProvider === 'cli-muse') {
              onEvent({
                projectId: project.id,
                stage: 'characters',
                itemId: char.id,
                status: 'running',
                message: `${char.name} 이미지 생성 중 (Muse CLI)...`,
              });
              try {
                const cliRes = await this.museCli.generateMedia({
                  mode: 'image',
                  prompt: finalCharPrompt,
                  aspectRatio,
                  outputPath: outPath,
                  threadId: currentMuseCliThreadId,
                  projectName: project.name,
                  customPath: customMuseCliPath,
                  tempDir: museCliTempDir,
                  referenceFiles: charRefFiles,
                  onLog: (line) =>
                    onEvent({
                      projectId: project.id,
                      stage: 'characters',
                      itemId: char.id,
                      status: 'log',
                      message: line,
                    }),
                });
                currentMuseCliThreadId = cliRes.threadId;
                onEvent({
                  projectId: project.id,
                  stage: 'characters',
                  itemId: char.id,
                  status: 'completed',
                  message: 'Muse CLI 이미지 생성 완료',
                  assetPath: cliRes.savedPath,
                  museCliThreadId: currentMuseCliThreadId,
                });
              } catch (err) {
                onEvent({
                  projectId: project.id,
                  stage: 'characters',
                  itemId: char.id,
                  status: 'failed',
                  message: err instanceof Error ? err.message : String(err),
                  museCliThreadId: currentMuseCliThreadId,
                });
              }
              continue;
            }
            // Optional Paid Gemini API
            onEvent({
              projectId: project.id,
              stage: 'characters',
              itemId: char.id,
              status: 'running',
              message: `${char.name} 이미지 생성 중 (Gemini 유료 API)...`,
            });
            try {
              const saved = await generateImageWithGeminiApi(
                geminiApiKey || '',
                `${finalCharPrompt}. Aspect ratio ${aspectRatio}.`,
                project.format,
                outPath,
                charRefFiles,
              );
              onEvent({
                projectId: project.id,
                stage: 'characters',
                itemId: char.id,
                status: 'completed',
                message: 'Gemini API 생성 완료',
                assetPath: saved,
              });
            } catch (err) {
              onEvent({
                projectId: project.id,
                stage: 'characters',
                itemId: char.id,
                status: 'failed',
                message: err instanceof Error ? err.message : String(err),
              });
            }
            continue;
          }

          const res = await this.generateMediaViaBrowser({
            projectId: project.id,
            provider: webProvider,
            stage: 'characters',
            itemId: char.id,
            mode: 'image',
            prompt: finalCharPrompt,
            aspectRatio,
            referenceFiles: charRefFiles,
            outputPath: outPath,
            spaceId: currentSpaceId,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
            flowSelectors,
            flowGenConfig,
            customEgoPath,
            resumeFromUser: resumeNext,
            onEvent,
          });
          resumeNext = false;
          if (res.taskSpaceId) currentSpaceId = res.taskSpaceId;
          if (res.flowProjectUrl) currentFlowProjectUrl = res.flowProjectUrl;
          if (res.museChatUrl) currentMuseChatUrl = res.museChatUrl;

          if (res.status === 'needs_user_action') {
            onEvent({
              projectId: project.id,
              provider: webProvider,
              stage: 'characters',
              itemId: char.id,
              status: 'needs_user_action',
              message: res.message,
              taskSpaceId: currentSpaceId,
              flowProjectUrl: currentFlowProjectUrl,
              museChatUrl: currentMuseChatUrl,
            });
            return {
              taskSpaceId: currentSpaceId,
              provider: webProvider,
              pausedForUser: true,
              flowProjectUrl: currentFlowProjectUrl,
              museChatUrl: currentMuseChatUrl,
            };
          }
          if (res.errorCode === 'flow_activity_blocked') {
            onEvent({
              projectId: project.id,
              provider: webProvider,
              stage: 'characters',
              itemId: char.id,
              status: 'failed',
              errorCode: 'flow_activity_blocked',
              message: res.message,
              taskSpaceId: currentSpaceId,
              flowProjectUrl: currentFlowProjectUrl,
              museChatUrl: currentMuseChatUrl,
            });
            return {
              taskSpaceId: currentSpaceId,
              provider: webProvider,
              pausedForUser: false,
              flowProjectUrl: currentFlowProjectUrl,
              museChatUrl: currentMuseChatUrl,
              errorCode: 'flow_activity_blocked',
              errorMessage: res.message,
            };
          }
          onEvent({
            projectId: project.id,
            provider: webProvider,
            stage: 'characters',
            itemId: char.id,
            status: res.status === 'ok' ? 'completed' : 'failed',
            message: res.message,
            assetPath: res.savedPath,
            taskSpaceId: currentSpaceId,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
          });
        }
        return {
          taskSpaceId: currentSpaceId,
          provider: webProvider ?? undefined,
          pausedForUser: false,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
          museCliThreadId: currentMuseCliThreadId,
        };
      }

      // stage === 'scenes'
      const items = project.plan.scenes.filter(
        (s) => !targetIds || targetIds.includes(s.id),
      );
      for (const scene of items) {
        if (this.cancelled) break;
        const linkedAssets = scene.characterIds
          .map((cid) => project.plan.characters.find((c) => c.id === cid))
          .filter((a): a is NonNullable<typeof a> => Boolean(a && a.assetPath));
        const linkedLocations = linkedAssets.filter(
          (a) => getConsistencyAssetCategory(a) === 'location',
        );
        const linkedCharacters = linkedAssets.filter(
          (a) => getConsistencyAssetCategory(a) === 'character',
        );
        const linkedProps = linkedAssets.filter(
          (a) => getConsistencyAssetCategory(a) === 'prop',
        );
        // Prioritize location reference FIRST so background/architecture is never dropped or overridden
        const linkedAssetRefPaths = [
          ...linkedLocations,
          ...linkedCharacters,
          ...linkedProps,
        ]
          .map((a) => a.assetPath)
          .filter((p): p is string => Boolean(p));
        const hasCurrentSceneRef = Boolean(
          effectiveRevisionPrompt && shouldUseCurrentImageAsRef && scene.imagePath,
        );
        const refPaths = Array.from(
          new Set([
            ...(hasCurrentSceneRef && scene.imagePath ? [scene.imagePath] : []),
            ...linkedAssetRefPaths,
          ]),
        );
        const singleFrameGuard =
          refPaths.length > 0
            ? 'SINGLE CONTINUOUS FULL-FRAME SHOT ONLY: Render ONE uninterrupted single-frame scene filling the entire canvas — strictly NO split-screen, NO stacked panels, NO multi-panel collage, NO grid, NO diptych/triptych, and do NOT copy any multi-angle reference sheet layout. '
            : '';
        const locationConsistencyNote =
          linkedLocations.length > 0
            ? `STRICT LOCATION CONSISTENCY: Keep the EXACT same physical setting and background architecture from the attached location reference image (${linkedLocations.map((l) => l.name).join(', ')}) — preserve the identical walls, roofline, doors, windows, furniture layout, colors, and lighting; do NOT redesign or alter the building or room.${
                linkedCharacters.length > 0
                  ? ' Also strictly preserve the exact character face, hair, and outfit from the attached character reference image(s).'
                  : ''
              } `
            : '';
        const styledScenePrompt = `${singleFrameGuard}${locationConsistencyNote}${applyArtStyleToImagePrompt(
          scene.imagePrompt,
          project.plan.artStyle,
        )}`.trim();
        const finalScenePrompt = applyRevisionToImagePrompt(
          styledScenePrompt,
          effectiveRevisionPrompt,
          hasCurrentSceneRef,
        );
        const outPath = await options.onResolveAssetPath(
          'assets/scenes',
          buildAssetFilename({
            kind: 'scene_image',
            index: scene.index,
            label: scene.title,
            ext: 'png',
            modelTag: buildGenerationModelTag('image', imageProvider, flowGenConfig?.imageModel),
          }),
        );

        if (!webProvider) {
          if (imageProvider === 'cli-muse') {
            onEvent({
              projectId: project.id,
              stage: 'scenes',
              itemId: scene.id,
              status: 'running',
              message: `씬 ${scene.index} 이미지 생성 중 (Muse CLI)...`,
            });
            try {
              const cliRes = await this.museCli.generateMedia({
                mode: 'image',
                prompt: finalScenePrompt,
                aspectRatio,
                outputPath: outPath,
                threadId: currentMuseCliThreadId,
                projectName: project.name,
                customPath: customMuseCliPath,
                tempDir: museCliTempDir,
                referenceFiles: refPaths,
                onLog: (line) =>
                  onEvent({
                    projectId: project.id,
                    stage: 'scenes',
                    itemId: scene.id,
                    status: 'log',
                    message: line,
                  }),
              });
              currentMuseCliThreadId = cliRes.threadId;
              onEvent({
                projectId: project.id,
                stage: 'scenes',
                itemId: scene.id,
                status: 'completed',
                message: 'Muse CLI 이미지 생성 완료',
                assetPath: cliRes.savedPath,
                museCliThreadId: currentMuseCliThreadId,
              });
            } catch (err) {
              onEvent({
                projectId: project.id,
                stage: 'scenes',
                itemId: scene.id,
                status: 'failed',
                message: err instanceof Error ? err.message : String(err),
                museCliThreadId: currentMuseCliThreadId,
              });
            }
            continue;
          }
          onEvent({
            projectId: project.id,
            stage: 'scenes',
            itemId: scene.id,
            status: 'running',
            message: `씬 ${scene.index} 이미지 생성 중 (Gemini 유료 API)...`,
          });
          try {
            const saved = await generateImageWithGeminiApi(
              geminiApiKey || '',
              `${finalScenePrompt}. Aspect ratio ${aspectRatio}.`,
              project.format,
              outPath,
              refPaths,
            );
            onEvent({
              projectId: project.id,
              stage: 'scenes',
              itemId: scene.id,
              status: 'completed',
              message: 'Gemini API 생성 완료',
              assetPath: saved,
            });
          } catch (err) {
            onEvent({
              projectId: project.id,
              stage: 'scenes',
              itemId: scene.id,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            });
          }
          continue;
        }

        const res = await this.generateMediaViaBrowser({
          projectId: project.id,
          provider: webProvider,
          stage: 'scenes',
          itemId: scene.id,
          mode: 'image',
          prompt: finalScenePrompt,
          aspectRatio,
          referenceFiles: refPaths,
          outputPath: outPath,
          spaceId: currentSpaceId,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
          flowSelectors,
          flowGenConfig,
          customEgoPath,
          resumeFromUser: resumeNext,
          onEvent,
        });
        resumeNext = false;
        if (res.taskSpaceId) currentSpaceId = res.taskSpaceId;
        if (res.flowProjectUrl) currentFlowProjectUrl = res.flowProjectUrl;
        if (res.museChatUrl) currentMuseChatUrl = res.museChatUrl;

        if (res.status === 'needs_user_action') {
          onEvent({
            projectId: project.id,
            provider: webProvider,
            stage: 'scenes',
            itemId: scene.id,
            status: 'needs_user_action',
            message: res.message,
            taskSpaceId: currentSpaceId,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
          });
          return {
            taskSpaceId: currentSpaceId,
            provider: webProvider,
            pausedForUser: true,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
          };
        }
        if (res.errorCode === 'flow_activity_blocked') {
          onEvent({
            projectId: project.id,
            provider: webProvider,
            stage: 'scenes',
            itemId: scene.id,
            status: 'failed',
            errorCode: 'flow_activity_blocked',
            message: res.message,
            taskSpaceId: currentSpaceId,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
          });
          return {
            taskSpaceId: currentSpaceId,
            provider: webProvider,
            pausedForUser: false,
            flowProjectUrl: currentFlowProjectUrl,
            museChatUrl: currentMuseChatUrl,
            errorCode: 'flow_activity_blocked',
            errorMessage: res.message,
          };
        }
        onEvent({
          projectId: project.id,
          provider: webProvider,
          stage: 'scenes',
          itemId: scene.id,
          status: res.status === 'ok' ? 'completed' : 'failed',
          message: res.message,
          assetPath: res.savedPath,
          taskSpaceId: currentSpaceId,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
        });
      }
      return {
        taskSpaceId: currentSpaceId,
        provider: webProvider ?? undefined,
        pausedForUser: false,
        flowProjectUrl: currentFlowProjectUrl,
        museChatUrl: currentMuseChatUrl,
        museCliThreadId: currentMuseCliThreadId,
      };
    }

    // stage === 'videos'
    const webProvider = mapVideoProviderToWeb(videoProvider);
    let currentSpaceId = webProvider ? resolveProviderTaskSpaceId(project, webProvider) : null;
    const items = project.plan.scenes.filter(
      (s) => !targetIds || targetIds.includes(s.id),
    );

    for (let idx = 0; idx < items.length; idx++) {
      if (this.cancelled) break;
      const scene = items[idx];
      const outPath = await options.onResolveAssetPath(
        'assets/clips',
        buildAssetFilename({
          kind: 'scene_video',
          index: scene.index,
          label: scene.title,
          ext: 'mp4',
          modelTag: buildGenerationModelTag('video', videoProvider, flowGenConfig?.videoModel),
        }),
      );

      if (videoProvider === 'gemini-api') {
        onEvent({
          projectId: project.id,
          stage: 'videos',
          itemId: scene.id,
          status: 'running',
          message: `씬 ${scene.index} 영상 생성 중 (Google API)...`,
        });
        try {
          await generateVideoWithGeminiApi(geminiApiKey || '', {
            prompt: buildEffectiveVideoPrompt(scene, project.plan, { includeCamera: false }),
            format: project.format,
            outputPath: outPath,
            durationSec: scene.durationSec,
            resolution: flowGenConfig?.videoResolution ?? '720p',
            referenceImagePath: scene.imagePath,
          });
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'completed',
            message: 'Google API 영상 생성 완료!',
            assetPath: outPath,
            durationSec: scene.durationSec,
          });
        } catch (err) {
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          });
        }
        continue;
      }

      if (!webProvider) {
        if (videoProvider === 'cli-muse') {
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'running',
            message: `씬 ${scene.index} 영상 생성 중 (Muse CLI)...`,
          });
          try {
            const targetAutoDurationSec =
              scene.ttsDurationSec && scene.ttsDurationSec > 0
                ? Math.ceil(scene.ttsDurationSec + 0.3)
                : scene.durationSec || 5;
            const sceneVideoDurationSec =
              flowGenConfig?.videoDurationSec && flowGenConfig.videoDurationSec > 0
                ? flowGenConfig.videoDurationSec
                : Math.max(3, Math.min(15, Math.round(targetAutoDurationSec)));
            const charRefPaths = scene.characterIds
              .map((cid) => project.plan.characters.find((c) => c.id === cid)?.assetPath)
              .filter((p): p is string => Boolean(p));
            const videoRefPaths = [
              ...(scene.imagePath ? [scene.imagePath] : []),
              ...charRefPaths,
            ];
            const cliRes = await this.museCli.generateMedia({
              mode: 'video',
              prompt: buildEffectiveVideoPrompt(scene, project.plan),
              aspectRatio,
              durationSec: sceneVideoDurationSec,
              outputPath: outPath,
              threadId: currentMuseCliThreadId,
              projectName: project.name,
              customPath: customMuseCliPath,
              tempDir: museCliTempDir,
              referenceFiles: videoRefPaths,
              onLog: (line) =>
                onEvent({
                  projectId: project.id,
                  stage: 'videos',
                  itemId: scene.id,
                  status: 'log',
                  message: line,
                }),
            });
            currentMuseCliThreadId = cliRes.threadId;
            let durationSec = scene.durationSec;
            try {
              const info = await probeMedia(cliRes.savedPath, customFfmpegPath);
              if (info.durationSec > 0) durationSec = info.durationSec;
              if (info.width === 0 || info.height === 0 || info.durationSec <= 0) {
                throw new Error(
                  '생성된 영상 파일을 정상적으로 가져오지 못했습니다. 삭제 후 다시 생성해주세요.',
                );
              }
            } catch (probeErr) {
              const msg = probeErr instanceof Error ? probeErr.message : String(probeErr);
              if (/moov atom|Invalid data|가져오지 못했습니다/i.test(msg)) {
                await fs.unlink(cliRes.savedPath).catch(() => {});
                throw new Error(
                  '생성된 영상 파일이 불완전하여 가져오지 못했습니다. 다시 생성해주세요.',
                );
              }
              // Keep planned duration if ffprobe itself is unavailable
            }
            onEvent({
              projectId: project.id,
              stage: 'videos',
              itemId: scene.id,
              status: 'completed',
              message: 'Muse CLI 영상 생성 완료!',
              assetPath: cliRes.savedPath,
              durationSec,
              museCliThreadId: currentMuseCliThreadId,
            });
          } catch (err) {
            onEvent({
              projectId: project.id,
              stage: 'videos',
              itemId: scene.id,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
              museCliThreadId: currentMuseCliThreadId,
            });
          }
          continue;
        }
        // Free instant local Ken Burns motion conversion from scene image
        if (!scene.imagePath) {
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'failed',
            message: '장면 이미지가 먼저 필요합니다. 먼저 이미지를 생성하거나 업로드해주세요.',
          });
          continue;
        }
        onEvent({
          projectId: project.id,
          stage: 'videos',
          itemId: scene.id,
          status: 'running',
          message: `씬 ${scene.index} 이미지에 부드러운 움직임 적용 중 (무료·즉시)...`,
        });
        try {
          await convertImageToKenBurnsClip({
            imagePath: scene.imagePath,
            outputPath: outPath,
            format: project.format,
            durationSec: scene.durationSec,
            motionIndex: scene.index - 1,
            customFfmpegPath,
          });
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'completed',
            message: '이미지→영상 변환 완료!',
            assetPath: outPath,
            durationSec: scene.durationSec,
          });
        } catch (err) {
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          });
        }
        continue;
      }

      const refPaths: string[] = [];
      if (scene.imagePath) refPaths.push(scene.imagePath);
      for (const cid of scene.characterIds) {
        const cp = project.plan.characters.find((c) => c.id === cid)?.assetPath;
        if (cp) refPaths.push(cp);
      }

      const targetAutoDurationSec =
        scene.ttsDurationSec && scene.ttsDurationSec > 0
          ? Math.ceil(scene.ttsDurationSec + 0.3)
          : scene.durationSec || 5;
      const sceneVideoDurationSec =
        flowGenConfig?.videoDurationSec && flowGenConfig.videoDurationSec > 0
          ? flowGenConfig.videoDurationSec
          : Math.max(3, Math.min(15, Math.round(targetAutoDurationSec)));

      const res = await this.generateMediaViaBrowser({
        projectId: project.id,
        provider: webProvider,
        stage: 'videos',
        itemId: scene.id,
        mode: 'video',
        prompt: buildEffectiveVideoPrompt(scene, project.plan),
        aspectRatio,
        referenceFiles: refPaths,
        outputPath: outPath,
        spaceId: currentSpaceId,
        flowProjectUrl: currentFlowProjectUrl,
        museChatUrl: currentMuseChatUrl,
        flowSelectors,
        flowGenConfig: { ...flowGenConfig, videoDurationSec: sceneVideoDurationSec },
        customEgoPath,
        resumeFromUser: resumeNext,
        onEvent,
      });
      resumeNext = false;
      if (res.taskSpaceId) currentSpaceId = res.taskSpaceId;
      if (res.flowProjectUrl) currentFlowProjectUrl = res.flowProjectUrl;
      if (res.museChatUrl) currentMuseChatUrl = res.museChatUrl;

      if (res.status === 'needs_user_action') {
        onEvent({
          projectId: project.id,
          provider: webProvider,
          stage: 'videos',
          itemId: scene.id,
          status: 'needs_user_action',
          message: res.message,
          taskSpaceId: currentSpaceId,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
        });
        return {
          taskSpaceId: currentSpaceId,
          provider: webProvider,
          pausedForUser: true,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
        };
      }

      if (res.errorCode === 'flow_activity_blocked') {
        onEvent({
          projectId: project.id,
          provider: webProvider,
          stage: 'videos',
          itemId: scene.id,
          status: 'failed',
          errorCode: 'flow_activity_blocked',
          message: res.message,
          taskSpaceId: currentSpaceId,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
        });
        return {
          taskSpaceId: currentSpaceId,
          provider: webProvider,
          pausedForUser: false,
          flowProjectUrl: currentFlowProjectUrl,
          museChatUrl: currentMuseChatUrl,
          errorCode: 'flow_activity_blocked',
          errorMessage: res.message,
        };
      }

      let durationSec = scene.durationSec;
      if (res.status === 'ok' && res.savedPath) {
        try {
          const info = await probeMedia(res.savedPath, customFfmpegPath);
          if (info.durationSec > 0) durationSec = info.durationSec;
        } catch {
          // keep planned duration
        }
      }

      onEvent({
        projectId: project.id,
        provider: webProvider,
        stage: 'videos',
        itemId: scene.id,
        status: res.status === 'ok' ? 'completed' : 'failed',
        message: res.message,
        assetPath: res.savedPath,
        durationSec,
        taskSpaceId: currentSpaceId,
        flowProjectUrl: currentFlowProjectUrl,
        museChatUrl: currentMuseChatUrl,
      });
    }

    return {
      taskSpaceId: currentSpaceId,
      provider: webProvider ?? undefined,
      pausedForUser: false,
      flowProjectUrl: currentFlowProjectUrl,
      museChatUrl: currentMuseChatUrl,
      museCliThreadId: currentMuseCliThreadId,
    };
  }
}
