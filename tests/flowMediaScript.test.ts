import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
}));

const { openUrlInEgoBrowserMock, bringEgoBrowserToFrontMock } = vi.hoisted(() => ({
  openUrlInEgoBrowserMock: vi.fn(async () => ({ focused: true })),
  bringEgoBrowserToFrontMock: vi.fn(async () => {}),
}));
vi.mock('../src/main/services/egoBrowserService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/services/egoBrowserService')>();
  return {
    ...actual,
    openUrlInEgoBrowser: openUrlInEgoBrowserMock,
    bringEgoBrowserToFront: bringEgoBrowserToFrontMock,
  };
});

import {
  buildWindowsEgoFocusScript,
  buildWindowsEgoRestartScript,
  buildWindowsEgoRunningCheckScript,
  encodePowerShellCommand,
  wrapEgoScript,
} from '../src/main/services/egoBrowserService';
import { DEFAULT_FLOW_SELECTORS } from '../src/shared/presets';
import {
  FLOW_ACTIVITY_BLOCK_MESSAGE,
  WebAiBrowserService,
  mapImageProviderToWeb,
  mapVideoProviderToWeb,
  matchesProviderUrl,
} from '../src/main/services/webAiBrowserService';

async function captureFlowScript(stage: 'characters' | 'style-preview'): Promise<string> {
  const service = new WebAiBrowserService();
  let captured = '';
  // Intercept the ego-browser runner so no real browser is launched.
  (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
    runScript: async (script: string) => {
      captured = script;
      return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 1, message: 'ok' } };
    },
  };
  await service.generateMediaViaBrowser({
    projectId: 'test-project',
    provider: 'google-flow',
    stage,
    itemId: 'item-1',
    mode: 'image',
    prompt: 'a cat',
    aspectRatio: '16:9',
    referenceFiles: [],
    outputPath: path.join(os.tmpdir(), 'flowcut-test-out.png'),
    spaceId: null,
    flowSelectors: DEFAULT_FLOW_SELECTORS,
    onEvent: () => {},
  });
  return captured;
}

async function captureGrabScript(flowPickStep: 'open' | 'confirm'): Promise<string> {
  const service = new WebAiBrowserService();
  let captured = '';
  (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
    runScript: async (script: string) => {
      captured = script;
      return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 1, message: 'ok' } };
    },
  };
  await service.grabLatestMediaFromBrowser({
    projectId: 'test-project',
    provider: 'google-flow',
    mode: 'video',
    outputPath: path.join(os.tmpdir(), 'flowcut-test-grab.mp4'),
    spaceId: 1,
    flowProjectUrl: 'https://flow.google.com/project/test-123',
    flowPickStep,
    flowSelectors: DEFAULT_FLOW_SELECTORS,
    onEvent: () => {},
  });
  return captured;
}

describe('Google Flow media generation script', () => {
  it.each(['characters', 'style-preview'] as const)(
    'generates syntactically valid script for stage %s',
    async (stage) => {
      const script = await captureFlowScript(stage);
      expect(script.length).toBeGreaterThan(0);
      const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
      expect(() => new AsyncFunction(wrapEgoScript(script))).not.toThrow();
    },
  );

  it('declares Flow project URL helpers before the attempt loop so final result emits can use them', async () => {
    const script = await captureFlowScript('characters');
    const helperIdx = script.indexOf('const getResolvedFlowProjectUrl');
    const loopIdx = script.indexOf('for (let attempt = 0;');
    const lastUseIdx = script.lastIndexOf('await getResolvedFlowProjectUrl()');
    expect(helperIdx).toBeGreaterThan(-1);
    expect(loopIdx).toBeGreaterThan(-1);
    expect(helperIdx).toBeLessThan(loopIdx);
    expect(lastUseIdx).toBeGreaterThan(loopIdx);
    // Declared exactly once (no shadowing copy inside the loop).
    expect(script.split('const getResolvedFlowProjectUrl').length - 1).toBe(1);
  });

  it('detects Flow unusual activity messages, emits flow_activity_blocked, and reads URL before finishKeepPage', async () => {
    const script = await captureFlowScript('characters');
    expect(script).toContain('비정상적인 활동이 감지되었습니다');
    expect(script).toContain('페이지를 수정하는 브라우저 확장 프로그램');
    expect(script).toContain('errorCode: "flow_activity_blocked"');
    expect(script).toContain(FLOW_ACTIVITY_BLOCK_MESSAGE);

    const blockIdx = script.indexOf('if (sawFlowActivityBlock)');
    const readUrlIdx = script.indexOf('const blockedFlowProjectUrl', blockIdx);
    const finishIdx = script.indexOf('await finishKeepPage();', blockIdx);
    const sawDeclIdx = script.indexOf('let sawFlowActivityBlock = false;');
    const loopIdx = script.indexOf('for (let attempt = 0;');
    expect(sawDeclIdx).toBeGreaterThan(-1);
    expect(sawDeclIdx).toBeLessThan(loopIdx);
    expect(script.split('let sawFlowActivityBlock').length - 1).toBe(1);
    expect(blockIdx).toBeGreaterThan(-1);
    expect(readUrlIdx).toBeGreaterThan(blockIdx);
    expect(finishIdx).toBeGreaterThan(readUrlIdx);
  });

  it('generates valid interactive open/confirm scripts for grabLatestMediaFromBrowser', async () => {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

    const openScript = await captureGrabScript('open');
    expect(() => new AsyncFunction(wrapEgoScript(openScript))).not.toThrow();
    expect(openScript).toContain('https://flow.google.com/project/test-123');
    expect(openScript).toContain('__flowcut_pick_guide');
    expect(openScript).toContain('status: "needs_user_action"');
    const openUrlIdx = openScript.indexOf('const resolvedFlowProjectUrl = await getNormalizedFlowProjectUrl();');
    const openHandOffIdx = openScript.indexOf('await task.handOff();');
    expect(openUrlIdx).toBeGreaterThan(-1);
    expect(openHandOffIdx).toBeGreaterThan(openUrlIdx);

    const confirmScript = await captureGrabScript('confirm');
    expect(() => new AsyncFunction(wrapEgoScript(confirmScript))).not.toThrow();
    expect(confirmScript).toContain('__flowcut_pick_guide');
    expect(confirmScript).toContain('alreadyOnEdit');
    expect(confirmScript).toContain('downloadFlowVideoViaEditMenu');
    const confirmUrlIdx = confirmScript.indexOf('const completedFlowProjectUrl = await getNormalizedFlowProjectUrl();');
    const confirmFinishIdx = confirmScript.lastIndexOf('await finishKeepPage();');
    expect(confirmUrlIdx).toBeGreaterThan(-1);
    expect(confirmFinishIdx).toBeGreaterThan(confirmUrlIdx);
  });

  it('opens Google AccountChooser directly in User Space when openWorkspace is called with switchAccount=true, and falls back to handOff when needed', async () => {
    const service = new WebAiBrowserService();
    const capturedScripts: string[] = [];
    (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
      runScript: async (script: string) => {
        capturedScripts.push(script);
        return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 2, message: 'ok' } };
      },
    };

    openUrlInEgoBrowserMock.mockClear();
    openUrlInEgoBrowserMock.mockResolvedValueOnce({ focused: true });

    const spaceId = await service.openWorkspace({
      projectId: 'test-project',
      provider: 'google-flow',
      spaceId: 2,
      flowUrl: 'https://flow.google.com/',
      switchAccount: true,
      onEvent: () => {},
    });
    expect(spaceId).toBeNull();
    expect(capturedScripts).toHaveLength(1);
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(wrapEgoScript(capturedScripts[0]))).not.toThrow();
    expect(capturedScripts[0]).toContain('Storage.clearDataForOrigin');
    expect(capturedScripts[0]).toContain('Network.deleteCookies');
    expect(capturedScripts[0]).toContain('https://flow.google.com');
    expect(capturedScripts[0]).toContain('https://labs.google');
    expect(capturedScripts[0]).not.toContain('Network.clearBrowserCookies');
    expect(capturedScripts[0]).toContain('await task.finish({ keep: [] })');
    expect(openUrlInEgoBrowserMock).toHaveBeenCalledWith(
      'https://accounts.google.com/AccountChooser?continue=https%3A%2F%2Fflow.google.com%2F',
      undefined,
      undefined,
      expect.any(Function),
    );

    // Fallback path when direct User Space opening fails
    capturedScripts.length = 0;
    openUrlInEgoBrowserMock.mockResolvedValueOnce({ focused: false });
    bringEgoBrowserToFrontMock.mockClear();

    const fallbackSpaceId = await service.openWorkspace({
      projectId: 'test-project',
      provider: 'google-flow',
      spaceId: 2,
      flowUrl: 'https://flow.google.com/',
      switchAccount: true,
      onEvent: () => {},
    });
    expect(fallbackSpaceId).toBe(2);
    expect(capturedScripts).toHaveLength(2);
    expect(() => new AsyncFunction(wrapEgoScript(capturedScripts[1]))).not.toThrow();
    expect(capturedScripts[1]).toContain('https://accounts.google.com/AccountChooser?continue=');
    expect(capturedScripts[1]).toContain('await task.handOff()');
    expect(capturedScripts[1]).toContain('Target.activateTarget');
    expect(capturedScripts[1]).toContain('Browser.setWindowBounds');
    expect(capturedScripts[1]).toContain('Page.bringToFront');
    expect(bringEgoBrowserToFrontMock).toHaveBeenCalledTimes(1);
  });

  it('disables Flow Agent mode before settings and applies video duration and output count', async () => {
    const service = new WebAiBrowserService();
    let captured = '';
    (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
      runScript: async (script: string) => {
        captured = script;
        return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 1, message: 'ok' } };
      },
    };
    await service.generateMediaViaBrowser({
      projectId: 'test-project',
      provider: 'google-flow',
      stage: 'videos',
      itemId: 'scene-1',
      mode: 'video',
      prompt: 'pan across meadow',
      aspectRatio: '16:9',
      referenceFiles: [],
      outputPath: path.join(os.tmpdir(), 'flowcut-test-vid.mp4'),
      spaceId: 1,
      flowSelectors: DEFAULT_FLOW_SELECTORS,
      flowGenConfig: {
        imageModel: 'Nano Banana 3',
        videoModel: 'Omni 1.2 Flash',
        videoResolution: '360p',
        videoDurationSec: 8,
        outputCount: 3,
      },
      onEvent: () => {},
    });

    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(wrapEgoScript(captured))).not.toThrow();

    const dismissDefIdx = captured.indexOf('const dismissFlowAnnouncementDialogs');
    const dismissCallIdx = captured.indexOf('await dismissFlowAnnouncementDialogs();');
    const panelCloseIdx = captured.indexOf('right_panel_close');
    const agentIdx = captured.indexOf('Flow 에이전트');
    const settingsIdx = captured.indexOf('hasSettingsTrigger');
    expect(dismissDefIdx).toBeGreaterThan(-1);
    expect(dismissCallIdx).toBeGreaterThan(dismissDefIdx);
    expect(captured).toContain('삭제|Delete|Remove|로그아웃');
    expect(panelCloseIdx).toBeGreaterThan(dismissCallIdx);
    expect(agentIdx).toBeGreaterThan(panelCloseIdx);
    expect(settingsIdx).toBeGreaterThan(agentIdx);
    expect(captured).toContain('aria-label*="길이"');
    expect(captured).toContain('confirm Flow output count');
  });

  it('supports Gemini Web three-dots menu and lightbox download with extended timeouts for style-preview', async () => {
    const service = new WebAiBrowserService();
    let captured = '';
    let capturedTimeoutMs: number | undefined;
    (
      service as unknown as {
        runner: { runScript: (s: string, opts?: { timeoutMs?: number }) => Promise<unknown> };
      }
    ).runner = {
      runScript: async (script: string, opts?: { timeoutMs?: number }) => {
        captured = script;
        capturedTimeoutMs = opts?.timeoutMs;
        return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 1, message: 'ok' } };
      },
    };
    await service.generateMediaViaBrowser({
      projectId: 'style-preview',
      provider: 'gemini-web',
      stage: 'style-preview',
      itemId: 'style-1',
      mode: 'image',
      prompt: 'watercolor storybook',
      aspectRatio: '16:9',
      referenceFiles: [],
      outputPath: path.join(os.tmpdir(), 'flowcut-style-preview.png'),
      spaceId: null,
      flowSelectors: DEFAULT_FLOW_SELECTORS,
      onEvent: () => {},
    });

    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(wrapEgoScript(captured))).not.toThrow();
    expect(capturedTimeoutMs).toBe(420_000);
    expect(captured).toContain('const timeoutMs = 240000;');
    expect(captured).toContain('timeout: 25000');
    expect(captured).toContain('more_vert');
    expect(captured).toContain('more_horiz');
    expect(captured).toContain('더보기');
    expect(captured).toContain('open generated image fullscreen');
    expect(captured).toContain('select download menu item');
    expect(captured).toContain('원본');
    expect(captured).toContain('countOpenMenuItems');
    expect(captured).toContain('findSubmenuDownloadItemSel');
    expect(captured).toContain('isValidSavedAsset');
    expect(captured).toContain('snapshotDownloadDir');
    expect(captured).toContain('findNewDownloadedAsset');
    expect(captured).toContain('claimDownloadedFile');
    expect(captured).toContain('.crdownload');
  });
});

describe('Windows ego-browser focus script', () => {
  it.each([
    ['focus', buildWindowsEgoFocusScript()],
    ['restart', buildWindowsEgoRestartScript()],
  ] as const)(
    'encodes %s script to UTF-16LE base64 and uses valid PowerShell 5.1 + C# 5 syntax without \\" escapes',
    (kind, script) => {
      const encoded = encodePowerShellCommand(script);
      expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(script);

      const hereStart = script.indexOf("$cs = @'\n");
      const hereEnd = script.indexOf("\n'@\n");
      expect(hereStart).toBeGreaterThan(-1);
      expect(hereEnd).toBeGreaterThan(hereStart);

      const csharpPart = script.slice(hereStart + "$cs = @'\n".length, hereEnd);
      const psPart = script.slice(0, hereStart) + script.slice(hereEnd + "\n'@\n".length);

      expect(psPart).not.toContain('\\"');
      expect(psPart).not.toContain('??');
      expect(psPart).not.toContain('&&');
      expect(psPart).not.toContain('||');
      expect(psPart).toContain('return ,([int[]]@(');
      expect(psPart).toContain('[int[]]@($pids)');

      expect(csharpPart).toContain('namespace FlowCut');
      expect(csharpPart).toContain('class WinFocus');
      expect(csharpPart).toContain('FindWindowForPids');
      expect(csharpPart).toContain('ForceForeground');
      expect(csharpPart).toContain('Chrome_WidgetWin_1');
      expect(csharpPart).toContain('AttachThreadInput');
      expect(csharpPart).toContain('AllowSetForegroundWindow');
      expect(csharpPart).not.toContain('=>');
      expect(csharpPart).not.toContain('out var');

      expect(script).toContain('Start-Process');
      expect(script).toContain('FOCUSED|');
      expect(script).toContain('NO_GUI_EXE');
      expect(script).toContain('NO_WINDOW|');
      if (kind === 'focus') {
        expect(script).toContain('--new-window');
      } else {
        expect(script).toContain('Stop-Process');
        expect(script).toContain('--disable-session-crashed-bubble');
      }
    },
  );

  it('generates a clean PowerShell 5.1 running-check script', () => {
    const script = buildWindowsEgoRunningCheckScript();
    const encoded = encodePowerShellCommand(script);
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(script);
    expect(script).not.toContain('\\"');
    expect(script).not.toContain('??');
    expect(script).not.toContain('&&');
    expect(script).not.toContain('||');
    expect(script).toContain('RUNNING');
    expect(script).toContain('NOT_RUNNING');
  });
});

describe('Muse AI media generation integration', () => {
  async function captureMuseScript(
    mode: 'image' | 'video',
    museChatUrl?: string | null,
    referenceFiles: string[] = [],
  ): Promise<string> {
    const service = new WebAiBrowserService();
    let captured = '';
    (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
      runScript: async (script: string) => {
        captured = script;
        return {
          exitCode: 0,
          stdout: '',
          stderr: '',
          data: { status: 'ok', taskSpaceId: 1, message: 'ok' },
        };
      },
    };
    await service.generateMediaViaBrowser({
      projectId: 'test-project',
      provider: 'muse-ai',
      stage: mode === 'image' ? 'scenes' : 'videos',
      itemId: 'item-1',
      mode,
      prompt: 'a cute cat walking in sunlight',
      aspectRatio: '16:9',
      referenceFiles,
      outputPath: path.join(os.tmpdir(), mode === 'image' ? 'muse-test.png' : 'muse-test.mp4'),
      spaceId: null,
      museChatUrl,
      flowSelectors: DEFAULT_FLOW_SELECTORS,
      onEvent: () => {},
    });
    return captured;
  }

  it('maps browser-muse providers and matches muse.ai URLs', () => {
    expect(mapImageProviderToWeb('browser-muse')).toBe('muse-ai');
    expect(mapVideoProviderToWeb('browser-muse')).toBe('muse-ai');
    expect(matchesProviderUrl('https://muse.ai/', 'muse-ai')).toBe(true);
    expect(matchesProviderUrl('https://muse.ai/library/media?view=video', 'muse-ai')).toBe(true);
  });

  it.each(['image', 'video'] as const)(
    'starts new Muse AI projects on /thread/new and filters assistant messages for mode %s',
    async (mode) => {
      const script = await captureMuseScript(mode, null);
      expect(script.length).toBeGreaterThan(0);
      const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
      expect(() => new AsyncFunction(wrapEgoScript(script))).not.toThrow();
      expect(script).toContain('textarea[placeholder="메시지 보내기"]');
      expect(script).toContain('button[aria-label=\\"보내기\\"]');
      expect(script).toContain('[role="log"]');
      expect(script).toContain('isMuseProvider: true');
      expect(script).toContain('https://muse.ai/thread/new');
      expect(script).toContain('const REQUIRE_NEW_MUSE_CHAT = true;');
      expect(script).toContain('data-message-role');
      expect(script).toContain('submittedMuseCutoffIndex');
      if (mode === 'video') {
        expect(script).toContain('/동영상\\s*길이|video\\s*length|\\b\\d+:\\d{2}\\b/i');
      }
    },
  );

  it('reuses existing museChatUrl when provided for a project', async () => {
    const existingUrl = 'https://muse.ai/thread/abc123';
    const script = await captureMuseScript('image', existingUrl);
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(wrapEgoScript(script))).not.toThrow();
    expect(script).toContain(`const TARGET_MUSE_CHAT_URL = "${existingUrl}";`);
    expect(script).toContain('const REQUIRE_NEW_MUSE_CHAT = false;');
  });

  it('navigates Muse AI thread before uploading reference files and uses faithful i2v prompt', async () => {
    const existingRef = __filename;
    const script = await captureMuseScript('video', null, [existingRef]);
    const navIdx = script.indexOf('https://muse.ai/thread/new');
    const uploadIdx = script.indexOf('page.setInputFiles');
    expect(navIdx).toBeGreaterThan(-1);
    expect(uploadIdx).toBeGreaterThan(-1);
    expect(navIdx).toBeLessThan(uploadIdx);
    expect(script).toContain('Animate the attached reference image as the exact starting frame');
  });

  it('targets the selected Ego Browser profile when setEgoProfileId is configured', async () => {
    const service = new WebAiBrowserService();
    service.setEgoProfileId('Default');
    let captured = '';
    (service as unknown as { runner: { runScript: (s: string) => Promise<unknown> } }).runner = {
      runScript: async (script: string) => {
        captured = script;
        return { exitCode: 0, stdout: '', stderr: '', data: { status: 'ok', taskSpaceId: 7, message: 'ok' } };
      },
    };
    await service.openWorkspace({
      projectId: 'test-project',
      provider: 'chatgpt',
      spaceId: 2,
      onEvent: () => {},
    });
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(wrapEgoScript(captured))).not.toThrow();
    expect(captured).toContain('const REQUESTED_PROFILE_ID = "Default";');
    expect(captured).toContain('const SPACE_TITLE = "이야기샘 스튜디오 — ChatGPT (Default)";');
    expect(captured).toContain('await taskSpace(SPACE_TITLE, { profileId: TARGET_PROFILE_ID })');
    expect(captured).toContain('s.id === SPACE_ID && matchesProfile(s)');
  });
});
