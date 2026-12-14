import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applyArtStyleToImagePrompt,
  applyConsistencyAssetSheetPrompt,
  buildAssetFilename,
  buildEffectiveVideoPrompt,
  getConsistencyAssetCategory,
} from '../../shared/projectUtils';
import type {
  FlowJobEvent,
  FlowSelectorConfig,
  ProjectData,
} from '../../shared/types';
import { EgoBrowserRunner } from './egoBrowserService';
import { probeMedia } from './ffmpegService';

interface FlowStepOutput {
  status: 'ok' | 'needs_user_action' | 'failed';
  taskSpaceId: number;
  message: string;
  savedPath?: string;
}

export class GoogleFlowAdapter {
  private runner = new EgoBrowserRunner();
  private cancelled = false;
  private egoProfileId = '';

  setEgoProfileId(profileId?: string): void {
    this.egoProfileId = (profileId || '').trim();
  }

  cancel(): void {
    this.cancelled = true;
    this.runner.cancelActive();
  }

  private buildSessionHeader(spaceId: number | null | undefined, resumeFromUser: boolean): string {
    const profileId = this.egoProfileId;
    const spaceTitle = profileId
      ? `Iyagi Saem Studio — Google Flow (${profileId})`
      : 'Iyagi Saem Studio — Google Flow';
    return `
const SPACE_ID = ${spaceId ?? 'null'};
const RESUME_FROM_USER = ${resumeFromUser ? 'true' : 'false'};
const REQUESTED_PROFILE_ID = ${JSON.stringify(profileId)};
const SPACE_TITLE = ${JSON.stringify(spaceTitle)};
const matchesProfile = (s) => !REQUESTED_PROFILE_ID || !s.profileId || s.profileId === REQUESTED_PROFILE_ID;
const spaces = await listTaskSpaces();
const entry =
  (SPACE_ID !== null ? spaces.find((s) => s.id === SPACE_ID && matchesProfile(s)) : undefined) ??
  spaces.find((s) => s.name === SPACE_TITLE && matchesProfile(s));
let task;
if (!entry) {
  task = REQUESTED_PROFILE_ID
    ? await taskSpace(SPACE_TITLE, { profileId: REQUESTED_PROFILE_ID })
    : await taskSpace(SPACE_TITLE);
} else if (entry.ownership === "user") {
  task = await claimTaskSpace(entry.id);
} else if (entry.ownership === "agentDelegatedToUser") {
  task = await takeOverTaskSpace(entry.id);
} else {
  task = await taskSpace(entry.id);
}
const page = (await task.pages())[0] ?? (task.userPage ? task.userPage() : null) ?? (await task.adopt((await task.tabs())[0].page));
const emitResult = (obj) => console.log("__FLOWCUT_RESULT__:" + JSON.stringify(obj));
`;
  }

  private buildAuthCheckSnippet(flowUrl: string): string {
    return `
const currentUrl = await page.evaluate(() => location.href);
if (!currentUrl.includes("flow.google.com") && !currentUrl.includes("labs.google")) {
  await page.goto(${JSON.stringify(flowUrl)}, { timeout: 45000 });
  await page.waitForLoadState("domcontentloaded");
}
const authState = await page.evaluate(() => {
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
  };
  const href = location.href;
  const text = document.body?.innerText || "";
  const isAuthPage = href.includes("accounts.google.com") || href.includes("signin");
  const hasSignInBtn = /Sign in|로그인|Get started/i.test(text) && !document.querySelector("textarea, .ProseMirror");
  const hasCaptcha = hasVisibleCaptchaChallenge();
  return { isAuthPage, hasSignInBtn, hasCaptcha, href };
});
if (authState.isAuthPage || authState.hasSignInBtn || authState.hasCaptcha) {
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    message: "Ego 브라우저 창에서 Google 계정 로그인 또는 보안 확인을 완료한 후 [작업 재개]를 눌러주세요."
  });
  return;
}
`;
  }

  async openFlowWorkspace(
    project: ProjectData,
    selectors: FlowSelectorConfig,
    customEgoPath: string | undefined,
    onEvent: (ev: FlowJobEvent) => void,
  ): Promise<number | null> {
    const script = `
${this.buildSessionHeader(project.flowTaskSpaceId, false)}
await page.goto(${JSON.stringify(selectors.url)}, { timeout: 45000 });
await page.waitForLoadState("domcontentloaded");
const needsLogin = await page.evaluate(() => {
  return location.href.includes("accounts.google.com") || !document.querySelector("textarea");
});
if (needsLogin) {
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    message: "Google Flow 워크스페이스가 열렸습니다. 로그인 후 새 프로젝트 화면으로 진입하고 [작업 재개]를 눌러주세요."
  });
} else {
  await task.finish({ keep: [page.label] });
  emitResult({
    status: "ok",
    taskSpaceId: task.spaceId,
    message: "Google Flow 세션 준비 완료"
  });
}
`;
    const res = await this.runner.runScript<FlowStepOutput>(script, {
      customPath: customEgoPath,
      onLog: (line) =>
        onEvent({
          projectId: project.id,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });
    return res.data?.taskSpaceId ?? project.flowTaskSpaceId ?? null;
  }

  async resumeAfterUserAction(
    project: ProjectData,
    customEgoPath: string | undefined,
    onEvent: (ev: FlowJobEvent) => void,
  ): Promise<number | null> {
    const script = `
${this.buildSessionHeader(project.flowTaskSpaceId, true)}
emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  message: "사용자 제어 후 세션 재개 완료"
});
`;
    const res = await this.runner.runScript<FlowStepOutput>(script, {
      customPath: customEgoPath,
      onLog: (line) =>
        onEvent({
          projectId: project.id,
          stage: 'idle',
          status: 'log',
          message: line,
        }),
    });
    return res.data?.taskSpaceId ?? project.flowTaskSpaceId ?? null;
  }

  private async runSingleFlowTask(options: {
    project: ProjectData;
    stage: 'characters' | 'scenes' | 'videos';
    itemId: string;
    mode: 'image' | 'video';
    prompt: string;
    referenceFiles: string[];
    outputPath: string;
    selectors: FlowSelectorConfig;
    customEgoPath?: string;
    resumeFromUser?: boolean;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<FlowStepOutput> {
    const {
      project,
      stage,
      itemId,
      mode,
      prompt,
      referenceFiles,
      outputPath,
      selectors,
      customEgoPath,
      resumeFromUser,
      onEvent,
    } = options;

    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const existingRefs: string[] = [];
    for (const refPath of referenceFiles) {
      try {
        await fs.access(refPath);
        existingRefs.push(refPath);
      } catch {
        // Skip missing file
      }
    }

    const modeSelector = mode === 'image' ? selectors.imageModeTab : selectors.videoModeTab;

    const script = `
${this.buildSessionHeader(project.flowTaskSpaceId, Boolean(resumeFromUser))}
${this.buildAuthCheckSnippet(selectors.url)}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

const dismissFlowConsentDialogs = async () => {
  let dismissedAny = false;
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
      const excludeRe = /삭제|Delete|Remove|로그아웃|Sign out|Log out|초기화|Reset|취소|Cancel/i;

      const bodyText = document.body?.innerText || "";
      if (consentTitleRe.test(bodyText)) {
        const candidates = [...document.querySelectorAll('button, [role="button"]')].filter(isEnabledBtn).filter((b) => {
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
        if (/captcha|recaptcha|turnstile|보안\\s*문자|로봇이\\s*아닙니다/i.test(dlgText)) continue;
        const btns = [...dlg.querySelectorAll('button, [role="button"]')].filter(isEnabledBtn);
        const target = btns.find((b) => {
          const txt = (b.innerText || "").trim().replace(/\\s+/g, " ");
          const aria = (b.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
          if (excludeRe.test(txt) || excludeRe.test(aria)) return false;
          return acceptRe.test(txt) || acceptRe.test(aria);
        });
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
      .click(dismissSel, { label: "dismiss Flow consent dialog", timeout: 3000 })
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

// 1. Ensure inside a Flow project (click New project if landing page)
await dismissFlowConsentDialogs();
await tryClickAny(${JSON.stringify(selectors.newProjectButton)}, "open or create Flow project");
await sleep(800);
await dismissFlowConsentDialogs();

// 2. Switch mode tab (Image vs Frames to Video)
await tryClickAny(${JSON.stringify(modeSelector)}, "switch generation mode");
await sleep(400);

// 3. Upload reference images if provided
const refFiles = ${JSON.stringify(existingRefs)};
if (refFiles.length > 0) {
  let uploaded = false;
  for (const sel of ${JSON.stringify(selectors.uploadInput)}.split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      await page.setInputFiles(sel, refFiles);
      uploaded = true;
      break;
    } catch {
      // try file chooser fallback
    }
  }
  if (!uploaded) {
    try {
      const chooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
      const clickedRef = await tryClickAny(${JSON.stringify(selectors.ingredientsModeTab)}, "open reference upload");
      if (clickedRef) {
        const chooser = await chooserPromise;
        if (chooser) {
          await chooser.setFiles(refFiles);
          uploaded = true;
        }
      }
    } catch {
      console.log("Reference upload control not auto-matched; continuing with prompt.");
    }
  }
  await sleep(1200);
  await dismissFlowConsentDialogs();
}

// 4. Fill prompt
await dismissFlowConsentDialogs();
let filled = false;
for (const sel of ${JSON.stringify(selectors.promptTextarea)}.split(",").map((s) => s.trim()).filter(Boolean)) {
  try {
    await page.fill(sel, ${JSON.stringify(prompt)});
    filled = true;
    break;
  } catch {
    try {
      await page.click(sel, { label: "focus prompt box" });
      await page.keyboard.paste(${JSON.stringify(prompt)});
      filled = true;
      break;
    } catch {
      // try next
    }
  }
}

if (!filled) {
  await task.handOff();
  emitResult({
    status: "needs_user_action",
    taskSpaceId: task.spaceId,
    message: "Google Flow 프롬프트 입력창을 자동으로 찾지 못했습니다. Ego 브라우저에서 생성 화면으로 이동한 뒤 [작업 재개]를 눌러주세요."
  });
  return;
}

// 5. Click Generate
const clickedGen = await tryClickAny(${JSON.stringify(selectors.generateButton)}, "start Flow generation");
if (!clickedGen) {
  await page.keyboard.press("Enter");
}
await sleep(600);
await dismissFlowConsentDialogs();

// 6. Wait for newly rendered asset & Download
const beforeMediaSnapshot = await page.evaluate(() => {
  const media = [...document.querySelectorAll(${mode === 'video' ? '"video, video source"' : '"img"'})];
  return media.map((el) => el.getAttribute("src") || el.currentSrc || "").filter(Boolean);
});

const timeoutMs = ${mode === 'video' ? 240_000 : 120_000};
const startTime = Date.now();
let newMediaUrl = "";

while (Date.now() - startTime < timeoutMs) {
  await sleep(3000);
  await dismissFlowConsentDialogs();
  const currentMedia = await page.evaluate((isVideo) => {
    const nodes = [...document.querySelectorAll(isVideo ? "video, video source" : "img")];
    return nodes
      .map((el) => ({
        src: el.getAttribute("src") || el.currentSrc || "",
        w: el.naturalWidth || el.videoWidth || el.clientWidth || 0,
      }))
      .filter((x) => x.src && x.w >= 180 && !x.src.startsWith("data:image/svg"));
  }, ${mode === 'video' ? 'true' : 'false'});

  const added = currentMedia.find((m) => !beforeMediaSnapshot.includes(m.src));
  if (added) {
    newMediaUrl = added.src;
    break;
  }
}

if (!newMediaUrl) {
  emitResult({
    status: "failed",
    taskSpaceId: task.spaceId,
    message: "생성 대기 시간이 초과되었습니다. Google Flow 크레딧 또는 UI 상태를 확인해주세요."
  });
  return;
}

// Try official Download button first, fallback to page.fetch(saveAs)
const outputPath = ${JSON.stringify(outputPath)};
let downloaded = false;
try {
  const downloadPromise = page.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  const clickedDl = await tryClickAny(${JSON.stringify(selectors.downloadButton)}, "download generated asset");
  if (clickedDl) {
    const dl = await downloadPromise;
    if (dl) {
      await dl.saveAs(outputPath);
      downloaded = true;
    }
  }
} catch {
  // Fallback below
}

if (!downloaded && newMediaUrl) {
  if (newMediaUrl.startsWith("blob:")) {
    const b64 = await page.evaluate(async (blobUrl) => {
      const res = await fetch(blobUrl);
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary);
    }, newMediaUrl);
    const fs = await import("node:fs/promises");
    await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
    downloaded = true;
  } else {
    await page.fetch(newMediaUrl, { saveAs: outputPath, timeout: 60000 });
    downloaded = true;
  }
}

if (!downloaded) {
  emitResult({
    status: "failed",
    taskSpaceId: task.spaceId,
    message: "생성된 에셋을 다운로드하지 못했습니다."
  });
  return;
}

emitResult({
  status: "ok",
  taskSpaceId: task.spaceId,
  savedPath: outputPath,
  message: "에셋 생성 및 다운로드 완료"
});
`;

    onEvent({
      projectId: project.id,
      stage,
      itemId,
      status: 'running',
      message: `${mode === 'image' ? '이미지' : '영상 클립'} 생성 중...`,
    });

    const result = await this.runner.runScript<FlowStepOutput>(script, {
      customPath: customEgoPath,
      timeoutMs: mode === 'video' ? 280_000 : 160_000,
      onLog: (line) =>
        onEvent({
          projectId: project.id,
          stage,
          itemId,
          status: 'log',
          message: line,
        }),
    });

    const data = result.data ?? {
      status: 'failed',
      taskSpaceId: project.flowTaskSpaceId ?? 0,
      message: result.stderr || 'ego-browser 실행 결과를 받지 못했습니다.',
    };

    return data;
  }

  async runPipeline(options: {
    project: ProjectData;
    stage: 'characters' | 'scenes' | 'videos';
    targetIds?: string[];
    selectors: FlowSelectorConfig;
    customEgoPath?: string;
    customFfmpegPath?: string;
    resumeFromUser?: boolean;
    onResolveAssetPath: (
      subdir: 'assets/characters' | 'assets/scenes' | 'assets/clips',
      filename: string,
    ) => Promise<string>;
    onEvent: (ev: FlowJobEvent) => void;
  }): Promise<{ taskSpaceId: number | null; pausedForUser: boolean }> {
    this.cancelled = false;
    const { project, stage, targetIds, selectors, customEgoPath, customFfmpegPath, onEvent } =
      options;
    let currentSpaceId = project.flowTaskSpaceId ?? null;
    let resumeNext = Boolean(options.resumeFromUser);

    if (stage === 'characters') {
      const items = project.plan.characters.filter(
        (c) => !targetIds || targetIds.includes(c.id),
      );
      for (const char of items) {
        if (this.cancelled) break;
        const charIndex = project.plan.characters.findIndex((c) => c.id === char.id) + 1;
        const outPath = await options.onResolveAssetPath(
          'assets/characters',
          buildAssetFilename({
            kind: 'character',
            index: charIndex > 0 ? charIndex : undefined,
            label: char.name,
            ext: 'png',
          }),
        );
        const res = await this.runSingleFlowTask({
          project: { ...project, flowTaskSpaceId: currentSpaceId },
          stage: 'characters',
          itemId: char.id,
          mode: 'image',
          prompt: `${applyArtStyleToImagePrompt(
            applyConsistencyAssetSheetPrompt(char.visualPrompt, getConsistencyAssetCategory(char)),
            project.plan.artStyle,
          )}. Aspect ratio ${project.format === 'shorts' ? '9:16' : '16:9'}.`,
          referenceFiles: [],
          outputPath: outPath,
          selectors,
          customEgoPath,
          resumeFromUser: resumeNext,
          onEvent,
        });
        resumeNext = false;
        currentSpaceId = res.taskSpaceId || currentSpaceId;

        if (res.status === 'needs_user_action') {
          onEvent({
            projectId: project.id,
            stage: 'characters',
            itemId: char.id,
            status: 'needs_user_action',
            message: res.message,
            taskSpaceId: currentSpaceId,
          });
          return { taskSpaceId: currentSpaceId, pausedForUser: true };
        }
        onEvent({
          projectId: project.id,
          stage: 'characters',
          itemId: char.id,
          status: res.status === 'ok' ? 'completed' : 'failed',
          message: res.message,
          assetPath: res.savedPath,
          taskSpaceId: currentSpaceId,
        });
      }
    } else if (stage === 'scenes') {
      const items = project.plan.scenes.filter(
        (s) => !targetIds || targetIds.includes(s.id),
      );
      for (const scene of items) {
        if (this.cancelled) break;
        const refPaths = scene.characterIds
          .map((cid) => project.plan.characters.find((c) => c.id === cid)?.assetPath)
          .filter((p): p is string => Boolean(p));
        const outPath = await options.onResolveAssetPath(
          'assets/scenes',
          buildAssetFilename({
            kind: 'scene_image',
            index: scene.index,
            label: scene.title,
            ext: 'png',
          }),
        );

        const res = await this.runSingleFlowTask({
          project: { ...project, flowTaskSpaceId: currentSpaceId },
          stage: 'scenes',
          itemId: scene.id,
          mode: 'image',
          prompt: `${applyArtStyleToImagePrompt(scene.imagePrompt, project.plan.artStyle)}. Aspect ratio ${project.format === 'shorts' ? '9:16' : '16:9'}.`,
          referenceFiles: refPaths,
          outputPath: outPath,
          selectors,
          customEgoPath,
          resumeFromUser: resumeNext,
          onEvent,
        });
        resumeNext = false;
        currentSpaceId = res.taskSpaceId || currentSpaceId;

        if (res.status === 'needs_user_action') {
          onEvent({
            projectId: project.id,
            stage: 'scenes',
            itemId: scene.id,
            status: 'needs_user_action',
            message: res.message,
            taskSpaceId: currentSpaceId,
          });
          return { taskSpaceId: currentSpaceId, pausedForUser: true };
        }
        onEvent({
          projectId: project.id,
          stage: 'scenes',
          itemId: scene.id,
          status: res.status === 'ok' ? 'completed' : 'failed',
          message: res.message,
          assetPath: res.savedPath,
          taskSpaceId: currentSpaceId,
        });
      }
    } else if (stage === 'videos') {
      const items = project.plan.scenes.filter(
        (s) => !targetIds || targetIds.includes(s.id),
      );
      for (const scene of items) {
        if (this.cancelled) break;
        const refPaths: string[] = [];
        if (scene.imagePath) refPaths.push(scene.imagePath);
        for (const cid of scene.characterIds) {
          const cp = project.plan.characters.find((c) => c.id === cid)?.assetPath;
          if (cp) refPaths.push(cp);
        }
        const outPath = await options.onResolveAssetPath(
          'assets/clips',
          buildAssetFilename({
            kind: 'scene_video',
            index: scene.index,
            label: scene.title,
            ext: 'mp4',
          }),
        );

        const res = await this.runSingleFlowTask({
          project: { ...project, flowTaskSpaceId: currentSpaceId },
          stage: 'videos',
          itemId: scene.id,
          mode: 'video',
          prompt: buildEffectiveVideoPrompt(scene, project.plan),
          referenceFiles: refPaths,
          outputPath: outPath,
          selectors,
          customEgoPath,
          resumeFromUser: resumeNext,
          onEvent,
        });
        resumeNext = false;
        currentSpaceId = res.taskSpaceId || currentSpaceId;

        if (res.status === 'needs_user_action') {
          onEvent({
            projectId: project.id,
            stage: 'videos',
            itemId: scene.id,
            status: 'needs_user_action',
            message: res.message,
            taskSpaceId: currentSpaceId,
          });
          return { taskSpaceId: currentSpaceId, pausedForUser: true };
        }

        let durationSec = scene.durationSec;
        if (res.status === 'ok' && res.savedPath) {
          try {
            const info = await probeMedia(res.savedPath, customFfmpegPath);
            if (info.durationSec > 0) durationSec = info.durationSec;
          } catch {
            // Keep planned duration
          }
        }

        onEvent({
          projectId: project.id,
          stage: 'videos',
          itemId: scene.id,
          status: res.status === 'ok' ? 'completed' : 'failed',
          message: res.message,
          assetPath: res.savedPath,
          durationSec,
          taskSpaceId: currentSpaceId,
        });
      }
    }

    return { taskSpaceId: currentSpaceId, pausedForUser: false };
  }
}
