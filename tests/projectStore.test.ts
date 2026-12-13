import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, ProjectStore, rewriteProjectPaths } from '../src/main/projectStore';
import {
  buildSa3GenerateArgs,
  getSa3ModelFiles,
  isSa3ModelInstalled,
  listInstalledSa3Models,
  selectSa3ReleaseAssetName,
} from '../src/main/services/sa3Service';
import { useAppStore } from '../src/renderer/store/useAppStore';
import {
  buildAssetFilename,
  buildSfxPrompt,
  buildVideoMatchedBgmPrompt,
  resolveThumbnailAspectRatio,
  computeDurationForSceneCount,
  estimateKoreanTtsDurationSec,
  FREE_ACCOUNT_DEFAULT_SCENE_COUNT,
  recommendedKoreanNarrationChars,
  resolveSecPerScene,
  sanitizeFilenameSegment,
} from '../src/shared/projectUtils';
import type { AppSettings, EnvironmentDiagnostics, ProjectData } from '../src/shared/types';

function makeSummary(p: ProjectData) {
  return {
    id: p.id,
    name: p.name,
    format: p.format,
    updatedAt: p.updatedAt,
    sceneCount: p.plan.scenes.length,
    hasExportedVideo: Boolean(p.exportedVideoPath),
  };
}

describe('ProjectStore', () => {
  let tempRoot: string;
  let store: ProjectStore;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'iyagi-project-store-'));
    store = new ProjectStore(async () => tempRoot);
  });

  afterEach(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('returns an empty list when no projects exist', async () => {
    const projects = await store.listProjects();
    expect(projects).toEqual([]);
  });

  it('creates, lists, and loads a project', async () => {
    const created = await store.createProject('테스트 쇼츠', 'shorts');
    expect(created.name).toBe('테스트 쇼츠');
    expect(created.format).toBe('shorts');

    const list = await store.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(created.id);
    expect(list[0].name).toBe('테스트 쇼츠');

    const loaded = await store.loadProject(created.id);
    expect(loaded.id).toBe(created.id);
    expect(loaded.name).toBe('테스트 쇼츠');
  });

  it('uses YYYYMMDD_HHMMSS folder IDs and avoids collisions within the same second', async () => {
    const first = await store.createProject('첫 번째', 'shorts');
    expect(first.id).toMatch(/^\d{8}_\d{6}$/);

    const second = await store.createProject('두 번째', 'shorts');
    expect(second.id).toMatch(/^\d{8}_\d{6}(_\d+)?$/);
    expect(second.id).not.toBe(first.id);
  });

  it('renames a project, syncs untouched default titles, preserves customized titles, and rejects blank names', async () => {
    const created = await store.createProject('원래 이름', 'shorts');
    created.plan.youtubeMeta.title = '사용자가 수정한 유튜브 제목';
    await store.saveProject(created);

    const renamed = await store.renameProject(created.id, '  바뀐 이름  ');
    expect(renamed.name).toBe('바뀐 이름');
    expect(renamed.plan.selectedTitle).toBe('바뀐 이름');
    expect(renamed.upload.title).toBe('바뀐 이름');
    expect(renamed.plan.youtubeMeta.title).toBe('사용자가 수정한 유튜브 제목');

    const reloaded = await store.loadProject(created.id);
    expect(reloaded.name).toBe('바뀐 이름');
    expect(reloaded.plan.selectedTitle).toBe('바뀐 이름');
    expect(reloaded.upload.title).toBe('바뀐 이름');
    expect(reloaded.plan.youtubeMeta.title).toBe('사용자가 수정한 유튜브 제목');

    await expect(store.renameProject(created.id, '   ')).rejects.toThrow(
      '프로젝트 이름을 입력해주세요.',
    );
  });

  it('deletes a project directory and leaves an empty list when the last project is deleted', async () => {
    const created = await store.createProject('삭제 대상', 'longform');
    const dir = await store.getProjectDir(created.id);
    await expect(fs.stat(dir)).resolves.toBeDefined();

    await store.deleteProject(created.id);

    const list = await store.listProjects();
    expect(list).toEqual([]);
    await expect(fs.stat(dir)).rejects.toThrow();
  });

  it('sanitizes transient running asset statuses on saveProject and loadProject', async () => {
    const p = createEmptyProject('상태 정리 테스트', 'shorts', 'proj_running');
    p.plan.characters = [
      { id: 'c1', name: 'A', description: '', visualPrompt: '', status: 'running' },
      { id: 'c2', name: 'B', description: '', visualPrompt: '', assetPath: '/tmp/b.png', status: 'running' },
    ];
    p.plan.scenes = [
      {
        id: 's1',
        index: 1,
        title: '씬1',
        narration: '',
        cameraMovement: '',
        durationSec: 5,
        characterIds: [],
        imagePrompt: '',
        videoPrompt: '',
        bgmMood: '',
        imageStatus: 'running',
        videoStatus: 'running',
        clipPath: '/tmp/v1.mp4',
      },
    ];
    await store.saveProject(p);

    const loaded = await store.loadProject(p.id);
    expect(loaded.plan.characters[0].status).toBe('pending');
    expect(loaded.plan.characters[1].status).toBe('completed');
    expect(loaded.plan.scenes[0].imageStatus).toBe('pending');
    expect(loaded.plan.scenes[0].videoStatus).toBe('completed');
  });
});

describe('useAppStore project lifecycle & rename', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  const stubSettings = {
    hasGeminiApiKey: false,
    maskedGeminiApiKey: '',
    planProvider: 'browser-gemini',
    imageProvider: 'browser-flow',
    videoProvider: 'browser-flow',
    flowImageModel: 'Nano Banana 2.1',
    flowVideoModel: 'Omni 1.2 Flash',
    flowVideoResolution: '360p',
    flowVideoDurationSec: 0,
    flowOutputCount: 1,
    planningModel: 'gemini-4-hydrogen',
    ttsModel: 'gemini-3.8-flash-tts',
    ttsVoice: 'Kore',
    sttProvider: 'gemini',
    bgmProvider: 'sa3-local',
    sa3Model: 'small-music',
    customSa3Path: '',
    customFfmpegPath: '',
    customEgoBrowserPath: '',
    customWhisperPath: '',
    projectsRootDir: '/tmp/projects',
    hasYoutubeClientConfig: false,
    youtubeClientId: '',
    flowSelectors: {
      url: '',
      newProjectButton: '',
      promptTextarea: '',
      generateButton: '',
      uploadInput: '',
      imageModeTab: '',
      videoModeTab: '',
      ingredientsModeTab: '',
      downloadButton: '',
    },
  } as AppSettings;

  const stubDiagnostics: EnvironmentDiagnostics = {
    platform: 'darwin',
    arch: 'arm64',
    ffmpeg: { found: true, hwEncoder: 'h264_videotoolbox', encoders: ['h264_videotoolbox'] },
    ffprobe: { found: true },
    egoBrowser: { found: true },
    whisperCli: { found: false },
    sa3Cli: { found: false, installedModels: [] },
    museCli: { found: false },
  };

  let db: Map<string, ProjectData>;
  let createProjectMock: ReturnType<typeof vi.fn>;
  let saveProjectMock: ReturnType<typeof vi.fn>;
  let renameProjectMock: ReturnType<typeof vi.fn>;
  let deleteProjectMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = new Map<string, ProjectData>();
    createProjectMock = vi.fn(async (name: string, format: 'shorts' | 'longform') => {
      const p = createEmptyProject(name, format);
      db.set(p.id, p);
      return p;
    });
    saveProjectMock = vi.fn(async (p: ProjectData) => {
      const saved = { ...p, updatedAt: new Date(Date.now() + 1000).toISOString() };
      db.set(p.id, saved);
      return saved;
    });
    renameProjectMock = vi.fn(async (projectId: string, name: string) => {
      const existing = db.get(projectId);
      if (!existing) throw new Error('Not found');
      const updated = {
        ...existing,
        name,
        updatedAt: new Date(Date.now() + 1000).toISOString(),
      };
      db.set(projectId, updated);
      return updated;
    });
    deleteProjectMock = vi.fn(async (projectId: string) => {
      db.delete(projectId);
    });

    (globalThis as { window?: unknown }).window = {
      flowcut: {
        getSettings: vi.fn(async () => stubSettings),
        listProjects: vi.fn(async () => Array.from(db.values()).map(makeSummary)),
        getDiagnostics: vi.fn(async () => stubDiagnostics),
        listArtStylePreviews: vi.fn(async () => ({})),
        createProject: createProjectMock,
        loadProject: vi.fn(async (projectId: string) => {
          const p = db.get(projectId);
          if (!p) throw new Error('Not found');
          return p;
        }),
        saveProject: saveProjectMock,
        renameProject: renameProjectMock,
        deleteProject: deleteProjectMock,
      },
    };

    useAppStore.setState({
      initialized: false,
      projects: [],
      project: null,
      settings: null,
      diagnostics: null,
      setupGuideOpen: false,
      exportModalOpen: false,
      pastTimelines: [],
      futureTimelines: [],
      toastMessage: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { window?: unknown }).window = originalWindow;
  });

  it('initApp with 0 projects sets initialized=true with empty list and does not auto-create a project', async () => {
    await useAppStore.getState().initApp();

    const state = useAppStore.getState();
    expect(state.initialized).toBe(true);
    expect(state.projects).toEqual([]);
    expect(state.project).toBeNull();
    expect(createProjectMock).not.toHaveBeenCalled();
  });

  it('deleteProject on the last project leaves empty list without auto-creating and cancels pending auto-save', async () => {
    vi.useFakeTimers();
    const p = createEmptyProject('마지막 프로젝트', 'shorts', 'proj_last');
    db.set(p.id, p);

    await useAppStore.getState().initApp();
    expect(useAppStore.getState().project).toBeNull();
    await useAppStore.getState().openProject('proj_last');
    expect(useAppStore.getState().project?.id).toBe('proj_last');

    // Trigger debounced auto-save
    useAppStore.getState().updateProject((prev) => ({
      ...prev,
      plan: { ...prev.plan, topic: '수정 중이던 주제' },
    }));

    await useAppStore.getState().deleteProject('proj_last');
    await vi.advanceTimersByTimeAsync(1000);

    const state = useAppStore.getState();
    expect(deleteProjectMock).toHaveBeenCalledWith('proj_last');
    expect(saveProjectMock).not.toHaveBeenCalled();
    expect(createProjectMock).not.toHaveBeenCalled();
    expect(state.projects).toEqual([]);
    expect(state.project).toBeNull();
  });

  it('renameProject saves active project including unsaved in-memory edits and renames inactive projects via IPC', async () => {
    const active = createEmptyProject('활성 프로젝트', 'shorts', 'proj_active');
    const inactive = createEmptyProject('비활성 프로젝트', 'longform', 'proj_inactive');
    db.set(active.id, active);
    db.set(inactive.id, inactive);

    await useAppStore.getState().initApp();
    expect(useAppStore.getState().project).toBeNull();
    await useAppStore.getState().openProject('proj_active');
    expect(useAppStore.getState().project?.id).toBe('proj_active');

    // Make unsaved in-memory edit on active project
    useAppStore.getState().updateProject((prev) => ({
      ...prev,
      plan: { ...prev.plan, topic: '저장 전 주제' },
    }));

    const okActive = await useAppStore.getState().renameProject('proj_active', '  수정된 활성  ');
    expect(okActive).toBe(true);
    expect(saveProjectMock).toHaveBeenCalledTimes(1);
    expect(renameProjectMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().project?.name).toBe('수정된 활성');
    expect(useAppStore.getState().project?.plan.topic).toBe('저장 전 주제');
    expect(useAppStore.getState().project?.plan.selectedTitle).toBe('수정된 활성');
    expect(
      useAppStore.getState().projects.find((item) => item.id === 'proj_active')?.name,
    ).toBe('수정된 활성');

    const okInactive = await useAppStore
      .getState()
      .renameProject('proj_inactive', '수정된 비활성');
    expect(okInactive).toBe(true);
    expect(renameProjectMock).toHaveBeenCalledWith('proj_inactive', '수정된 비활성');
    expect(
      useAppStore.getState().projects.find((item) => item.id === 'proj_inactive')?.name,
    ).toBe('수정된 비활성');
    expect(useAppStore.getState().project?.id).toBe('proj_active');
  });

  it('supports app-wide undo/redo for non-timeline settings (thumbnail, plan) while preserving currentStep', async () => {
    vi.useFakeTimers();
    const p = createEmptyProject('전역 Undo 테스트', 'shorts', 'proj_undo');
    const initialBrightness = p.thumbnail.brightness;
    p.currentStep = 'thumbnail';
    db.set(p.id, p);

    await useAppStore.getState().initApp();
    await useAppStore.getState().openProject('proj_undo');

    // Non-timeline edit (thumbnail brightness + plan topic)
    useAppStore.getState().updateProject((prev) => ({
      ...prev,
      thumbnail: { ...prev.thumbnail, brightness: 130 },
    }));
    await vi.advanceTimersByTimeAsync(700);
    useAppStore.getState().updateProject((prev) => ({
      ...prev,
      plan: { ...prev.plan, topic: '변경된 주제' },
    }));

    expect(useAppStore.getState().project?.thumbnail.brightness).toBe(130);
    expect(useAppStore.getState().project?.plan.topic).toBe('변경된 주제');

    // Step change should not create an extra undo entry
    useAppStore.getState().setStep('upload');
    expect(useAppStore.getState().project?.currentStep).toBe('upload');

    // Undo plan topic change
    useAppStore.getState().undoTimeline();
    expect(useAppStore.getState().project?.plan.topic).toBe('');
    expect(useAppStore.getState().project?.thumbnail.brightness).toBe(130);
    expect(useAppStore.getState().project?.currentStep).toBe('upload');

    // Undo thumbnail brightness change
    useAppStore.getState().undoTimeline();
    expect(useAppStore.getState().project?.thumbnail.brightness).toBe(initialBrightness);

    // Redo thumbnail brightness change
    useAppStore.getState().redoTimeline();
    expect(useAppStore.getState().project?.thumbnail.brightness).toBe(130);
  });
});

describe('scene count to duration helpers', () => {
  it('uses format defaults (6s shorts, 8s longform) when previous scene count is unset', () => {
    expect(resolveSecPerScene('shorts')).toBe(6);
    expect(resolveSecPerScene('longform')).toBe(8);
    expect(computeDurationForSceneCount(5, 'shorts')).toBe(30);
    expect(computeDurationForSceneCount(10, 'longform')).toBe(80);
  });

  it('preserves customized per-scene pace clamped to 4~15s', () => {
    // 5 scenes / 50s -> 10s/scene -> 8 scenes = 80s
    expect(resolveSecPerScene('shorts', 5, 50)).toBe(10);
    expect(computeDurationForSceneCount(8, 'shorts', 5, 50)).toBe(80);

    // Clamps below 4s to 4s and above 15s to 15s
    expect(resolveSecPerScene('shorts', 10, 20)).toBe(4);
    expect(resolveSecPerScene('longform', 2, 60)).toBe(15);
  });

  it('clamps total duration to 5~900s and scene count to 1~50', () => {
    expect(computeDurationForSceneCount(0, 'shorts')).toBe(6);
    expect(computeDurationForSceneCount(100, 'longform', 2, 30)).toBe(750);
    expect(computeDurationForSceneCount(70, 'longform', 2, 30)).toBe(750);
    // 50 scenes * 15s = 750; with 15s/scene and 60 scenes clamped to 50 -> 750; test max 900 via 50*15 vs custom:
    // Let's also check lower clamp of 5s when 1 scene * 4s = 4 -> clamped to 5
    expect(computeDurationForSceneCount(1, 'shorts', 10, 20)).toBe(5);
  });

  it('defaults free account scene count to 4 and computes synced durations for shorts and longform', () => {
    expect(FREE_ACCOUNT_DEFAULT_SCENE_COUNT).toBe(4);
    expect(computeDurationForSceneCount(FREE_ACCOUNT_DEFAULT_SCENE_COUNT, 'shorts')).toBe(24);
    expect(computeDurationForSceneCount(FREE_ACCOUNT_DEFAULT_SCENE_COUNT, 'longform')).toBe(32);
  });

  it('builds video-matched BGM prompts across auto-video, preset, and custom prompt modes', () => {
    const autoPrompt = buildVideoMatchedBgmPrompt({
      topic: '고양이의 새벽 우다다',
      tone: '유쾌하고 친근한 어조',
      sceneMoods: ['Playful pizzicato', 'Playful pizzicato', 'Warm acoustic'],
      format: 'shorts',
      durationSec: 24,
    });
    expect(autoPrompt).toContain('YouTube Shorts');
    expect(autoPrompt).toContain('Playful pizzicato, Warm acoustic');
    expect(autoPrompt).toContain('고양이의 새벽 우다다');
    expect(autoPrompt).toContain('Target duration: 24 seconds.');
    expect(autoPrompt).toContain('no vocals');

    const presetPrompt = buildVideoMatchedBgmPrompt({
      sceneMoods: ['Cozy strings'],
      presetPrompt: 'Warm fingerpicked acoustic guitar, instrumental only.',
      durationSec: 40,
    });
    expect(presetPrompt).toContain('Warm fingerpicked acoustic guitar');
    expect(presetPrompt).toContain('Video mood context: Cozy strings.');
    expect(presetPrompt).toContain('Target duration: 40 seconds.');

    const customNoVocals = buildVideoMatchedBgmPrompt({
      customPrompt: '몽환적인 신스웨이브 드라이브 음악',
      durationSec: 60,
    });
    expect(customNoVocals).toContain('몽환적인 신스웨이브 드라이브 음악');
    expect(customNoVocals).toContain('Instrumental background music only, no vocals.');
    expect(customNoVocals).toContain('Target duration: 60 seconds.');
  });

  it('builds SA3 CLI arguments with clamped duration', () => {
    const args = buildSa3GenerateArgs({
      model: 'medium',
      durationSec: 2,
      prompt: '  Warm acoustic vlog music  ',
      outputPath: '/tmp/bgm.wav',
    });
    expect(args).toEqual([
      '--model',
      'medium',
      '--duration',
      '5',
      '--prompt',
      'Warm acoustic vlog music',
      '--out',
      '/tmp/bgm.wav',
    ]);

    const maxArgs = buildSa3GenerateArgs({
      model: 'small-music',
      durationSec: 999,
      prompt: 'Epic orchestra',
      outputPath: '/tmp/epic.wav',
      modelsDir: '/tmp/sa3/models',
    });
    expect(maxArgs).toContain('300');
    expect(maxArgs).toContain('small-music');
    expect(maxArgs).toContain('--models-dir');
    expect(maxArgs).toContain('/tmp/sa3/models');

    const sfxArgs = buildSa3GenerateArgs({
      model: 'small-sfx',
      durationSec: 2,
      prompt: 'Clean camera shutter click',
      outputPath: '/tmp/sfx.wav',
    });
    expect(sfxArgs).toEqual([
      '--model',
      'small-sfx',
      '--duration',
      '2',
      '--prompt',
      'Clean camera shutter click',
      '--out',
      '/tmp/sfx.wav',
    ]);

    const sfxPrompt = buildSfxPrompt({ customPrompt: '자전거 벨 소리', durationSec: 2 });
    expect(sfxPrompt).toContain('자전거 벨 소리');
    expect(sfxPrompt).toContain('Target duration: 2 seconds.');

    expect(resolveThumbnailAspectRatio('9:16 vertical thumbnail', 'longform')).toBe('9:16');
    expect(resolveThumbnailAspectRatio('16:9 widescreen thumbnail', 'shorts')).toBe('16:9');
    expect(resolveThumbnailAspectRatio('dramatic sunset thumbnail', 'shorts')).toBe('9:16');
    expect(resolveThumbnailAspectRatio('dramatic sunset thumbnail', 'longform')).toBe('16:9');
  });

  it('selects platform-specific SA3 release archives and enumerates required model files', () => {
    expect(selectSa3ReleaseAssetName('darwin', 'arm64', 'v0.2.8')).toBe(
      'sa3-v0.2.8-macos-universal.zip',
    );
    expect(selectSa3ReleaseAssetName('win32', 'x64', 'v0.2.8')).toBe(
      'sa3-v0.2.8-windows-x64-core.zip',
    );
    expect(selectSa3ReleaseAssetName('linux', 'arm64', 'v0.2.8')).toBe(
      'sa3-v0.2.8-linux-arm64-core.zip',
    );
    expect(selectSa3ReleaseAssetName('linux', 'x64', 'v0.2.8')).toBe(
      'sa3-v0.2.8-linux-x64-core.zip',
    );

    const smallFiles = getSa3ModelFiles('small-music');
    expect(smallFiles).toHaveLength(5);
    expect(smallFiles.map((f) => f.filename)).toContain(
      'stable-audio-3-small-music-dit-0.5B-v1.0-F16.gguf',
    );
    expect(smallFiles.map((f) => f.filename)).toContain(
      'stable-audio-3-small-music-same-s-v1.0-F32.gguf',
    );

    const medFiles = getSa3ModelFiles('medium');
    expect(medFiles).toHaveLength(5);
    expect(medFiles.map((f) => f.filename)).toContain(
      'stable-audio-3-medium-dit-1.5B-v1.0-F16.gguf',
    );
    expect(medFiles.map((f) => f.filename)).toContain(
      'stable-audio-3-medium-same-l-v1.0-F32.gguf',
    );
  });

  it('detects installed SA3 models when all 5 non-empty GGUF files exist', async () => {
    const tmpModelsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'iyagi-sa3-models-'));
    try {
      expect(await isSa3ModelInstalled(tmpModelsDir, 'small-music')).toBe(false);
      expect(await listInstalledSa3Models(tmpModelsDir)).toEqual([]);

      const files = getSa3ModelFiles('small-music');
      // Create 4 of 5 -> still incomplete
      for (let i = 0; i < 4; i++) {
        await fs.writeFile(path.join(tmpModelsDir, files[i].filename), 'ok');
      }
      expect(await isSa3ModelInstalled(tmpModelsDir, 'small-music')).toBe(false);

      // Add 5th file -> installed
      await fs.writeFile(path.join(tmpModelsDir, files[4].filename), 'ok');
      expect(await isSa3ModelInstalled(tmpModelsDir, 'small-music')).toBe(true);
      expect(await listInstalledSa3Models(tmpModelsDir)).toEqual(['small-music']);
    } finally {
      await fs.rm(tmpModelsDir, { recursive: true, force: true });
    }
  });

  it('estimates Korean TTS duration and recommended character range for scene duration', () => {
    expect(estimateKoreanTtsDurationSec('')).toBe(0);
    expect(estimateKoreanTtsDurationSec('   ')).toBe(0);
    expect(estimateKoreanTtsDurationSec('오늘 밤 작은 여우가 숲을 걸어갑니다.')).toBeCloseTo(4.2, 1);
    const range = recommendedKoreanNarrationChars(5);
    expect(range.min).toBe(16);
    expect(range.max).toBe(19);
  });

  it('builds descriptive asset filenames with purpose, zero-padded index, and sanitized label', () => {
    expect(sanitizeFilenameSegment('  숲속: 작은/여우?  ')).toBe('숲속_작은_여우');
    expect(
      buildAssetFilename({
        kind: 'character',
        index: 1,
        label: '하루 (주인공)',
        ext: 'png',
        timestamp: 1000,
      }),
    ).toBe('char_01_하루_(주인공)_1000.png');
    expect(
      buildAssetFilename({
        kind: 'scene_image',
        index: 3,
        label: '노을 지는 언덕',
        ext: 'png',
        timestamp: 2000,
      }),
    ).toBe('scene_03_img_노을_지는_언덕_2000.png');
    expect(
      buildAssetFilename({
        kind: 'scene_video',
        index: 12,
        label: '',
        ext: 'mp4',
        timestamp: 3000,
      }),
    ).toBe('scene_12_vid_3000.mp4');
  });

  it('preserves user-moved TTS startSec across syncGeneratedClipsToTimeline after reopening', async () => {
    const { useAppStore } = await import('../src/renderer/store/useAppStore');
    const proj = createEmptyProject('tts-pos', 'shorts');
    proj.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: 'Scene 1',
        narration: '안녕하세요',
        imagePrompt: '',
        videoPrompt: '',
        cameraMovement: '',
        bgmMood: '',
        durationSec: 5,
        characterIds: [],
        imageStatus: 'completed',
        videoStatus: 'completed',
        clipPath: '/tmp/sc1.mp4',
        ttsAudioPath: '/tmp/sc1.wav',
        ttsDurationSec: 2,
      },
    ];
    proj.timeline.videoClips = [
      {
        id: 'vc1',
        sceneId: 'sc1',
        name: '씬 1: Scene 1',
        filePath: '/tmp/sc1.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
    ];
    proj.timeline.audioClips = [
      {
        id: 'ac1',
        track: 'tts',
        sceneId: 'sc1',
        name: '내레이션 1',
        filePath: '/tmp/sc1.wav',
        sourceDurationSec: 2,
        startSec: 2.35,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];

    useAppStore.setState({ project: proj });
    useAppStore.getState().syncGeneratedClipsToTimeline();
    const after = useAppStore.getState().project;
    expect(after?.timeline.audioClips[0]?.startSec).toBe(2.35);
  });

  it('does not auto-fit video clip duration to TTS when autoFitVideoToTts is off (default)', async () => {
    const { useAppStore } = await import('../src/renderer/store/useAppStore');
    const proj = createEmptyProject('tts-no-autofit', 'shorts');
    proj.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: 'Scene 1',
        narration: '안녕하세요',
        imagePrompt: '',
        videoPrompt: '',
        cameraMovement: '',
        bgmMood: '',
        durationSec: 5,
        characterIds: [],
        imageStatus: 'completed',
        videoStatus: 'completed',
        clipPath: '/tmp/sc1.mp4',
        ttsAudioPath: '/tmp/sc1.wav',
        ttsDurationSec: 2,
      },
    ];

    useAppStore.setState({ project: proj, settings: null });
    useAppStore.getState().syncGeneratedClipsToTimeline();
    const after = useAppStore.getState().project;
    expect(after?.timeline.videoClips[0]?.trimEndSec).toBe(5);
    expect(after?.timeline.videoClips[0]?.speed).toBe(1);
  });

  it('auto-fits video clip duration to TTS when autoFitVideoToTts is enabled', async () => {
    const { useAppStore } = await import('../src/renderer/store/useAppStore');
    const proj = createEmptyProject('tts-autofit-on', 'shorts');
    proj.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: 'Scene 1',
        narration: '안녕하세요',
        imagePrompt: '',
        videoPrompt: '',
        cameraMovement: '',
        bgmMood: '',
        durationSec: 5,
        characterIds: [],
        imageStatus: 'completed',
        videoStatus: 'completed',
        clipPath: '/tmp/sc1.mp4',
        ttsAudioPath: '/tmp/sc1.wav',
        ttsDurationSec: 2,
      },
    ];

    useAppStore.setState({
      project: proj,
      settings: { autoFitVideoToTts: true } as AppSettings,
    });
    useAppStore.getState().syncGeneratedClipsToTimeline();
    const after = useAppStore.getState().project;
    expect(after?.timeline.videoClips[0]?.trimEndSec).toBe(2.25);
    expect(after?.timeline.videoClips[0]?.speed).toBe(1);
  });

  it('preserves all split video clips sharing the same sceneId across syncGeneratedClipsToTimeline', async () => {
    const { useAppStore } = await import('../src/renderer/store/useAppStore');
    const proj = createEmptyProject('split-preserve', 'shorts');
    proj.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: 'Scene 1',
        narration: '안녕하세요',
        imagePrompt: '',
        videoPrompt: '',
        cameraMovement: '',
        bgmMood: '',
        durationSec: 5,
        characterIds: [],
        imageStatus: 'completed',
        videoStatus: 'completed',
        clipPath: '/tmp/sc1.mp4',
      },
    ];
    proj.timeline.videoClips = [
      {
        id: 'vc1',
        sceneId: 'sc1',
        name: '씬 1: Scene 1',
        filePath: '/tmp/sc1.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      },
    ];

    useAppStore.setState({ project: proj, settings: null, selectedClipId: 'vc1', currentTimeSec: 2.0 });
    useAppStore.getState().splitSelectedClipAtPlayhead();
    expect(useAppStore.getState().project?.timeline.videoClips).toHaveLength(2);

    // Reopening project triggers syncGeneratedClipsToTimeline
    useAppStore.getState().syncGeneratedClipsToTimeline();
    const after = useAppStore.getState().project;
    expect(after?.timeline.videoClips).toHaveLength(2);
    expect(after?.timeline.videoClips[0]?.trimEndSec).toBe(2);
    expect(after?.timeline.videoClips[1]?.trimStartSec).toBe(2);
  });

  it('rewriteProjectPaths and saveProjectAs clone project assets and rewrite paths without mutating original', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'flowcut-saveas-'));
    try {
      const store = new ProjectStore(async () => tmpRoot);
      const original = await store.createProject('원본 프로젝트', 'shorts');
      const assetDest = await store.getAssetPath(original.id, 'assets/clips', 'scene1.mp4');
      await fs.writeFile(assetDest, 'fake-mp4-data', 'utf8');

      const withAsset = {
        ...original,
        timeline: {
          ...original.timeline,
          videoClips: [
            {
              id: 'vc1',
              sceneId: 'sc1',
              name: '씬 1',
              filePath: assetDest,
              sourceDurationSec: 5,
              trimStartSec: 0,
              trimEndSec: 5,
              speed: 1,
              volume: 1,
              muted: false,
              hasAudio: true,
            },
          ],
        },
      };
      await store.saveProject(withAsset);

      const copied = await store.saveProjectAs(withAsset, '복사된 프로젝트');
      expect(copied.id).not.toBe(original.id);
      expect(copied.name).toBe('복사된 프로젝트');
      const copiedClipPath = copied.timeline.videoClips[0]?.filePath;
      expect(copiedClipPath).toContain(path.join(tmpRoot, copied.id));
      expect(copiedClipPath).not.toContain(path.join(tmpRoot, original.id, 'assets'));
      const copiedBytes = await fs.readFile(copiedClipPath!, 'utf8');
      expect(copiedBytes).toBe('fake-mp4-data');

      const rewritten = rewriteProjectPaths(
        { nested: { path: '/a/old_id/assets/1.png', other: '/b/keep.png' } },
        '/a/old_id',
        '/a/new_id',
      );
      expect(rewritten.nested.path).toBe('/a/new_id/assets/1.png');
      expect(rewritten.nested.other).toBe('/b/keep.png');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
