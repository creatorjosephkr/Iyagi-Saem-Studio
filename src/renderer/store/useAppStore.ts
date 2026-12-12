import { v4 as uuidv4 } from 'uuid';
import { create } from 'zustand';
import { applyProjectRename } from '../../shared/projectUtils';
import {
  computeAlignedSceneTtsStarts,
  computeClipWindows,
  deleteTimelineTrackGap,
  fitVideoClipToNarrationDuration,
  formatTimecode,
  reorderVideoClip,
  reorderVideoClipsGroup,
  resolveAiDisclosure,
  resolveVideoSourceFrameAtTimelineTime,
  rippleDeleteVideoClip,
  rippleDeleteVideoClips,
  shiftSelectedTimelineItems,
  splitVideoClip,
  trimSelectedTimelineItemsAtPlayhead,
  type MultiMoveSnapshot,
  type TimelineGapTrack,
} from '../../shared/timelineUtils';
import type {
  AiDisclosureConfig,
  AppSettings,
  AudioClip,
  AudioMixSettings,
  EnvironmentDiagnostics,
  ExportProgressEvent,
  FfmpegInstallProgressEvent,
  FlowJobEvent,
  MuseCliInstallProgressEvent,
  ProjectData,
  ProjectSummary,
  Sa3InstallProgressEvent,
  Sa3ModelVariant,
  SubtitlePresetId,
  SubtitleSegment,
  WhisperInstallProgressEvent,
  SubtitleStyleOverride,
  TextOverlay,
  TimelineState,
  TransitionType,
  UploadProgressEvent,
  VideoClip,
  VideoFormat,
  WorkflowStep,
} from '../../shared/types';

export type UndoEntry =
  | { kind: 'project'; project: ProjectData }
  | { kind: 'settings'; settings: AppSettings };

export type SettingsTabId = 'general' | 'ai' | 'gemini' | 'youtube' | 'tools';

interface AppState {
  initialized: boolean;
  projects: ProjectSummary[];
  project: ProjectData | null;
  settings: AppSettings | null;
  diagnostics: EnvironmentDiagnostics | null;
  settingsOpen: boolean;
  settingsInitialTab: SettingsTabId;
  setupGuideOpen: boolean;
  exportModalOpen: boolean;
  showHome: boolean;

  // Editor playback & selection
  currentTimeSec: number;
  isPlaying: boolean;
  playbackStopAtSec: number | null;
  timelineZoom: number; // px per sec
  timelineZoomNeedsAutoFit: boolean;
  audioScrubEnabled: boolean;
  isScrubbingPlayhead: boolean;
  showSafeZone: boolean;
  selectedClipId: string | null;
  selectedClipIds: string[];
  selectedAudioId: string | null;
  selectedAudioIds: string[];
  selectedSubtitleId: string | null;
  selectedSubtitleIds: string[];
  selectedTextId: string | null;
  selectedTextIds: string[];
  selectedAiDisclosure: boolean;
  selectedGap: { track: TimelineGapTrack; anchorId: string } | null;
  selectionNonce: number;
  bridgeFocusRequest: { leftClipId: string; nonce: number } | null;
  subtitleFocusRequest: { id: string; nonce: number } | null;
  fadeFocusRequest: {
    kind: 'video' | 'subtitle' | 'text';
    id: string;
    edge: 'left' | 'right';
    nonce: number;
  } | null;

  // History for App-wide Undo/Redo (Timeline, Planner, Generator, Thumbnail, Upload, Settings)
  pastTimelines: UndoEntry[];
  futureTimelines: UndoEntry[];

  // Live job states
  flowRunning: boolean;
  flowPausedForUser: boolean;
  flowStatusText: string;
  flowLogs: string[];
  flowLivePreview: {
    stage: 'characters' | 'scenes' | 'videos' | 'bridge' | 'style-preview';
    itemId: string;
    path: string;
    ts: number;
  } | null;
  exportProgress: ExportProgressEvent | null;
  uploadProgress: UploadProgressEvent | null;
  sa3InstallProgress: Sa3InstallProgressEvent | null;
  sa3Installing: boolean;
  whisperInstallProgress: WhisperInstallProgressEvent | null;
  whisperInstalling: boolean;
  ffmpegInstallProgress: FfmpegInstallProgressEvent | null;
  ffmpegInstalling: boolean;
  museCliInstallProgress: MuseCliInstallProgressEvent | null;
  museCliInstalling: boolean;
  artStylePreviews: Record<string, string>;
  toastMessage: string | null;
  toastId: number;
  capturingThumbnailFrame: boolean;

  // Actions
  initApp: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  installFfmpeg: () => Promise<void>;
  cancelFfmpegInstall: () => Promise<void>;
  installMuseCli: () => Promise<void>;
  cancelMuseCliInstall: () => Promise<void>;
  installWhisper: () => Promise<void>;
  cancelWhisperInstall: () => Promise<void>;
  installSa3: (variant?: Sa3ModelVariant) => Promise<void>;
  cancelSa3Install: () => Promise<void>;
  autoInstallMissingDependencies: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  createProject: (name: string, format: VideoFormat) => Promise<void>;
  openProject: (projectId: string) => Promise<void>;
  openExternalProject: () => Promise<boolean>;
  renameProject: (projectId: string, name: string) => Promise<boolean>;
  deleteProject: (projectId: string) => Promise<void>;
  saveCurrentProject: () => Promise<void>;
  saveProjectAs: (newName: string) => Promise<boolean>;
  updateProject: (updater: (prev: ProjectData) => ProjectData, recordTimelineUndo?: boolean) => void;
  setStep: (step: WorkflowStep) => void;
  setShowHome: (show: boolean) => void;
  setSettingsOpen: (open: boolean, tab?: SettingsTabId) => void;
  setSetupGuideOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  updateSettings: (patch: Record<string, unknown>) => Promise<void>;
  setToast: (msg: string | null) => void;

  // Playback & selection
  setCurrentTime: (sec: number) => void;
  setIsPlaying: (playing: boolean) => void;
  playRange: (startSec: number, endSec: number) => void;
  setTimelineZoom: (pxPerSec: number) => void;
  setTimelineZoomNeedsAutoFit: (needs: boolean) => void;
  setAudioScrubEnabled: (enabled: boolean) => void;
  setIsScrubbingPlayhead: (scrubbing: boolean) => void;
  setShowSafeZone: (show: boolean) => void;
  selectClip: (id: string | null) => void;
  toggleClipSelection: (id: string) => void;
  selectClipPairRange: (targetId: string) => void;
  focusClipBridge: (leftClipId: string) => void;
  focusFadeSettings: (
    kind: 'video' | 'subtitle' | 'text',
    id: string,
    edge: 'left' | 'right',
  ) => void;
  insertBridgeClipBetween: (leftClipId: string, clip: VideoClip) => void;
  selectAudio: (id: string | null) => void;
  selectSubtitle: (id: string | null, focusListInput?: boolean) => void;
  selectText: (id: string | null) => void;
  selectAiDisclosure: (selected: boolean) => void;
  selectTimelineGap: (gap: { track: TimelineGapTrack; anchorId: string } | null) => void;
  setMarqueeSelection: (selection: {
    clipIds: string[];
    audioIds: string[];
    subtitleIds: string[];
    textIds: string[];
    aiDisclosure?: boolean;
  }) => void;
  clearSelection: () => void;

  // Timeline operations
  syncGeneratedClipsToTimeline: () => void;
  matchVideoClipsToTtsDurations: () => void;
  splitSelectedClipAtPlayhead: () => void;
  trimSelectedTimelineItemAtPlayhead: (side: 'left' | 'right') => void;
  deleteSelectedClip: () => void;
  deleteTimelineGap: (track: TimelineGapTrack, anchorId: string) => void;
  deleteSelectedTimelineItems: () => void;
  moveSelectedTimelineItems: (
    snapshot: MultiMoveSnapshot,
    deltaSec: number,
    recordUndo?: boolean,
  ) => void;
  duplicateSelectedClip: () => void;
  reorderClips: (fromIndex: number, toIndex: number) => void;
  reorderSelectedClips: (targetIndex: number) => void;
  updateClip: (clipId: string, patch: Partial<VideoClip>, recordUndo?: boolean) => void;
  setTransition: (afterClipId: string, type: TransitionType, durationSec?: number) => void;
  addAudioClip: (clip: AudioClip) => void;
  updateAudioClip: (clipId: string, patch: Partial<AudioClip>, recordUndo?: boolean) => void;
  deleteAudioClip: (clipId: string) => void;
  updateAudioMix: (patch: Partial<AudioMixSettings>) => void;
  setSubtitles: (segments: SubtitleSegment[]) => void;
  updateSubtitle: (id: string, patch: Partial<SubtitleSegment>, recordUndo?: boolean) => void;
  deleteSubtitle: (id: string) => void;
  applyPresetToAllSubtitles: (presetId: SubtitlePresetId) => void;
  applyFontToAllSubtitles: (fontFamily: string) => void;
  applyStyleToAllSubtitles: (patch: Partial<SubtitleStyleOverride>) => void;
  addTextOverlay: (item: TextOverlay) => void;
  updateTextOverlay: (id: string, patch: Partial<TextOverlay>, recordUndo?: boolean) => void;
  deleteTextOverlay: (id: string) => void;
  updateAiDisclosure: (patch: Partial<AiDisclosureConfig>, recordUndo?: boolean) => void;
  undoTimeline: () => void;
  redoTimeline: () => void;

  // Flow & Export & Upload listeners
  handleFlowEvent: (ev: FlowJobEvent) => void;
  setFlowRunning: (running: boolean, pausedForUser?: boolean, statusText?: string) => void;
  clearFlowLogs: () => void;
  setExportProgress: (ev: ExportProgressEvent | null) => void;
  setUploadProgress: (ev: UploadProgressEvent | null) => void;
  setSa3InstallProgress: (ev: Sa3InstallProgressEvent | null) => void;
  setWhisperInstallProgress: (ev: WhisperInstallProgressEvent | null) => void;
  setFfmpegInstallProgress: (ev: FfmpegInstallProgressEvent | null) => void;
  setMuseCliInstallProgress: (ev: MuseCliInstallProgressEvent | null) => void;
  setArtStylePreview: (styleId: string, filePath: string) => void;
  capturePlayheadAsThumbnailBg: () => Promise<boolean>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

async function flushPendingSave(get: () => AppState) {
  if (!saveTimer) return;
  clearPendingSave();
  const prev = get().project;
  if (!prev) return;
  try {
    await window.flowcut.saveProject(prev);
  } catch {
    // Ignore flush error when switching projects
  }
}

function scheduleSave(get: () => AppState) {
  clearPendingSave();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void get().saveCurrentProject();
  }, 450);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let lastAutoUndoAt = 0;
let clearArtStyleOnFirstOpen = true;
let autoInstallRunning = false;
const AUTO_UNDO_COALESCE_MS = 600;
const MAX_UNDO_HISTORY = 50;

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  projects: [],
  project: null,
  settings: null,
  diagnostics: null,
  settingsOpen: false,
  settingsInitialTab: 'general',
  setupGuideOpen: false,
  exportModalOpen: false,
  showHome: false,

  currentTimeSec: 0,
  isPlaying: false,
  playbackStopAtSec: null,
  timelineZoom: 64,
  timelineZoomNeedsAutoFit: true,
  audioScrubEnabled: true,
  isScrubbingPlayhead: false,
  showSafeZone: true,
  selectedClipId: null,
  selectedClipIds: [],
  selectedAudioId: null,
  selectedAudioIds: [],
  selectedSubtitleId: null,
  selectedSubtitleIds: [],
  selectedTextId: null,
  selectedTextIds: [],
  selectedAiDisclosure: false,
  selectedGap: null,
  selectionNonce: 0,
  bridgeFocusRequest: null,
  subtitleFocusRequest: null,
  fadeFocusRequest: null,

  pastTimelines: [],
  futureTimelines: [],

  flowRunning: false,
  flowPausedForUser: false,
  flowStatusText: '',
  flowLogs: [],
  flowLivePreview: null,
  exportProgress: null,
  uploadProgress: null,
  sa3InstallProgress: null,
  sa3Installing: false,
  whisperInstallProgress: null,
  whisperInstalling: false,
  ffmpegInstallProgress: null,
  ffmpegInstalling: false,
  museCliInstallProgress: null,
  museCliInstalling: false,
  artStylePreviews: {},
  toastMessage: null,
  toastId: 0,
  capturingThumbnailFrame: false,

  initApp: async () => {
    try {
      const [settings, projects, diagnostics, artStylePreviews] = await Promise.all([
        window.flowcut.getSettings(),
        window.flowcut.listProjects(),
        window.flowcut.getDiagnostics(),
        window.flowcut.listArtStylePreviews(),
      ]);
      const needsSetup = !diagnostics.ffmpeg.found || !diagnostics.egoBrowser.found;
      set({ settings, projects, diagnostics, artStylePreviews, setupGuideOpen: needsSetup });
      void get().autoInstallMissingDependencies();
    } finally {
      set({ initialized: true });
    }
  },

  refreshDiagnostics: async () => {
    const diagnostics = await window.flowcut.getDiagnostics();
    set({ diagnostics });
  },

  installFfmpeg: async () => {
    if (get().ffmpegInstalling) return;
    set({
      ffmpegInstalling: true,
      ffmpegInstallProgress: {
        phase: 'checking',
        percent: 2,
        message: 'FFmpeg 자동 설치를 준비하는 중...',
      },
    });
    try {
      await window.flowcut.installFfmpeg();
      const diagnostics = await window.flowcut.getDiagnostics();
      set({ diagnostics });
    } catch {
      // Progress event already records failure/cancellation message
    } finally {
      set({ ffmpegInstalling: false });
    }
  },

  cancelFfmpegInstall: async () => {
    await window.flowcut.cancelFfmpegInstall();
  },

  installMuseCli: async () => {
    if (get().museCliInstalling) return;
    set({
      museCliInstalling: true,
      museCliInstallProgress: {
        phase: 'checking',
        percent: 2,
        message: 'Muse CLI 설치를 준비하는 중...',
      },
    });
    try {
      await window.flowcut.installMuseCli();
      const diagnostics = await window.flowcut.getDiagnostics();
      set({ diagnostics });
    } catch {
      // Progress event already records failure/cancellation message
    } finally {
      set({ museCliInstalling: false });
    }
  },

  cancelMuseCliInstall: async () => {
    await window.flowcut.cancelMuseCliInstall();
  },

  installWhisper: async () => {
    if (get().whisperInstalling) return;
    set({
      whisperInstalling: true,
      whisperInstallProgress: {
        phase: 'checking',
        percent: 2,
        message: 'Whisper 자동 설치를 준비하는 중...',
      },
    });
    try {
      await window.flowcut.installWhisper();
      const diagnostics = await window.flowcut.getDiagnostics();
      set({ diagnostics });
    } catch {
      // Progress event already records failure/cancellation message
    } finally {
      set({ whisperInstalling: false });
    }
  },

  cancelWhisperInstall: async () => {
    await window.flowcut.cancelWhisperInstall();
  },

  installSa3: async (variant?: Sa3ModelVariant) => {
    if (get().sa3Installing) return;
    const targetVariant = variant ?? get().settings?.sa3Model ?? 'small-music';
    set({
      sa3Installing: true,
      sa3InstallProgress: {
        phase: 'checking',
        percent: 2,
        message: 'SA3 자동 설치를 준비하는 중...',
        variant: targetVariant,
      },
    });
    try {
      await window.flowcut.installSa3({ variant: targetVariant });
      const diagnostics = await window.flowcut.getDiagnostics();
      set({ diagnostics });
    } catch {
      // Progress event already records failure/cancellation message
    } finally {
      set({ sa3Installing: false });
    }
  },

  cancelSa3Install: async () => {
    await window.flowcut.cancelSa3Install();
  },

  autoInstallMissingDependencies: async () => {
    if (autoInstallRunning) return;
    const initial = get().diagnostics;
    if (!initial) return;
    autoInstallRunning = true;
    try {
      if (!initial.ffmpeg.found || !initial.ffprobe.found) {
        await get().installFfmpeg();
      }
      const afterFfmpeg = get().diagnostics;
      if (afterFfmpeg && !afterFfmpeg.museCli?.found) {
        await get().installMuseCli();
      }
      const afterMuse = get().diagnostics;
      if (afterMuse && (!afterMuse.whisperCli?.found || !afterMuse.whisperCli?.hasModel)) {
        await get().installWhisper();
      }
      const afterWhisper = get().diagnostics;
      if (
        afterWhisper &&
        (!afterWhisper.sa3Cli?.found || (afterWhisper.sa3Cli.installedModels?.length ?? 0) === 0)
      ) {
        await get().installSa3();
      }
    } finally {
      autoInstallRunning = false;
    }
  },

  refreshProjects: async () => {
    const projects = await window.flowcut.listProjects();
    set({ projects });
  },

  createProject: async (name, format) => {
    await flushPendingSave(get);
    const created = await window.flowcut.createProject(name, format);
    const projects = await window.flowcut.listProjects();
    clearArtStyleOnFirstOpen = false;
    lastAutoUndoAt = 0;
    set({
      project: created,
      projects,
      timelineZoomNeedsAutoFit: true,
      showHome: false,
      pastTimelines: [],
      futureTimelines: [],
      currentTimeSec: 0,
      isPlaying: false,
      playbackStopAtSec: null,
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      bridgeFocusRequest: null,
      subtitleFocusRequest: null,
      fadeFocusRequest: null,
    });
  },

  openProject: async (projectId) => {
    const prev = get().project;
    if (prev && prev.id !== projectId) {
      await flushPendingSave(get);
    } else if (prev && prev.id === projectId && saveTimer) {
      await flushPendingSave(get);
    }
    const loadedRaw = await window.flowcut.loadProject(projectId);
    const loaded =
      clearArtStyleOnFirstOpen && loadedRaw.plan.artStyle
        ? { ...loadedRaw, plan: { ...loadedRaw.plan, artStyle: '' } }
        : loadedRaw;
    clearArtStyleOnFirstOpen = false;
    lastAutoUndoAt = 0;
    set({
      project: loaded,
      timelineZoomNeedsAutoFit: true,
      showHome: false,
      pastTimelines: [],
      futureTimelines: [],
      currentTimeSec: 0,
      isPlaying: false,
      playbackStopAtSec: null,
      selectedClipId: loaded.timeline.videoClips[0]?.id ?? null,
      selectedClipIds: loaded.timeline.videoClips[0]?.id ? [loaded.timeline.videoClips[0].id] : [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      bridgeFocusRequest: null,
      subtitleFocusRequest: null,
      fadeFocusRequest: null,
    });
  },

  openExternalProject: async () => {
    await flushPendingSave(get);
    const loadedRaw = await window.flowcut.openExternalProject();
    if (!loadedRaw) return false;
    const loaded =
      clearArtStyleOnFirstOpen && loadedRaw.plan.artStyle
        ? { ...loadedRaw, plan: { ...loadedRaw.plan, artStyle: '' } }
        : loadedRaw;
    clearArtStyleOnFirstOpen = false;
    const projects = await window.flowcut.listProjects();
    lastAutoUndoAt = 0;
    set({
      project: loaded,
      projects,
      timelineZoomNeedsAutoFit: true,
      showHome: false,
      pastTimelines: [],
      futureTimelines: [],
      currentTimeSec: 0,
      isPlaying: false,
      playbackStopAtSec: null,
      selectedClipId: loaded.timeline.videoClips[0]?.id ?? null,
      selectedClipIds: loaded.timeline.videoClips[0]?.id ? [loaded.timeline.videoClips[0].id] : [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      bridgeFocusRequest: null,
      subtitleFocusRequest: null,
      fadeFocusRequest: null,
    });
    get().setToast('프로젝트를 불러왔습니다.');
    return true;
  },

  saveProjectAs: async (newName: string) => {
    const trimmed = newName.trim();
    const cur = get().project;
    if (!cur || !trimmed) return false;
    clearPendingSave();
    const savedCopy = await window.flowcut.saveProjectAs(cur, trimmed);
    const projects = await window.flowcut.listProjects();
    lastAutoUndoAt = 0;
    set({
      project: savedCopy,
      projects,
      showHome: false,
      pastTimelines: [],
      futureTimelines: [],
    });
    get().setToast('새 이름으로 프로젝트가 저장되었습니다.');
    return true;
  },

  renameProject: async (projectId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    try {
      const current = get().project;
      if (current && current.id === projectId) {
        clearPendingSave();
        const updated = applyProjectRename(current, trimmed);
        const saved = await window.flowcut.saveProject(updated);
        const projects = await window.flowcut.listProjects();
        set((s) => ({
          projects,
          project:
            s.project?.id === projectId
              ? applyProjectRename({ ...s.project, updatedAt: saved.updatedAt }, saved.name)
              : s.project,
        }));
      } else {
        await window.flowcut.renameProject(projectId, trimmed);
        const projects = await window.flowcut.listProjects();
        set({ projects });
      }
      get().setToast('프로젝트 이름이 변경되었습니다.');
      return true;
    } catch (err) {
      get().setToast(
        `프로젝트 이름 변경 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  },

  deleteProject: async (projectId) => {
    const targetName = get().projects.find((p) => p.id === projectId)?.name;
    if (get().project?.id === projectId) {
      clearPendingSave();
    }
    try {
      await window.flowcut.deleteProject(projectId);
      const projects = await window.flowcut.listProjects();
      const current = get().project;
      if (current?.id === projectId) {
        lastAutoUndoAt = 0;
        set({
          projects,
          project: null,
          pastTimelines: [],
          futureTimelines: [],
          currentTimeSec: 0,
          isPlaying: false,
          playbackStopAtSec: null,
          selectedClipId: null,
          selectedClipIds: [],
          selectedAudioId: null,
          selectedAudioIds: [],
          selectedSubtitleId: null,
          selectedSubtitleIds: [],
          selectedTextId: null,
          selectedTextIds: [],
          selectedAiDisclosure: false,
          bridgeFocusRequest: null,
          subtitleFocusRequest: null,
          fadeFocusRequest: null,
          exportModalOpen: false,
  showHome: false,
        });
        if (projects.length > 0) {
          await get().openProject(projects[0].id);
        }
      } else {
        set({ projects });
      }
      get().setToast(
        targetName ? `"${targetName}" 프로젝트가 삭제되었습니다.` : '프로젝트가 삭제되었습니다.',
      );
    } catch (err) {
      get().setToast(
        `프로젝트 삭제 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  },

  saveCurrentProject: async () => {
    const p = get().project;
    if (!p) return;
    await window.flowcut.saveProject(p);
    const projects = await window.flowcut.listProjects();
    set({ projects });
  },

  updateProject: (updater, recordTimelineUndo) => {
    const current = get().project;
    if (!current) return;
    const next = updater(current);
    if (next === current) return;

    const now = Date.now();
    let shouldPush = false;
    if (recordTimelineUndo === true) {
      shouldPush = true;
      lastAutoUndoAt = 0;
    } else if (recordTimelineUndo === undefined) {
      if (now - lastAutoUndoAt > AUTO_UNDO_COALESCE_MS) {
        shouldPush = true;
      }
      lastAutoUndoAt = now;
    }

    if (shouldPush) {
      const past = [
        ...get().pastTimelines.slice(-(MAX_UNDO_HISTORY - 1)),
        { kind: 'project' as const, project: current },
      ];
      set({ project: next, pastTimelines: past, futureTimelines: [] });
    } else {
      set({ project: next });
    }
    scheduleSave(get);
  },

  setStep: (step) => {
    set({ showHome: false });
    get().updateProject((p) => ({ ...p, currentStep: step }), false);
  },
  setShowHome: (show) => set({ showHome: show }),

  setSettingsOpen: (open, tab) =>
    set((state) => ({
      settingsOpen: open,
      settingsInitialTab: open ? (tab ?? 'general') : state.settingsInitialTab,
    })),
  setSetupGuideOpen: (open) => set({ setupGuideOpen: open }),
  setExportModalOpen: (open) => set({ exportModalOpen: open }),

  updateSettings: async (patch) => {
    const prevSettings = get().settings;
    const settings = await window.flowcut.updateSettings(patch);
    if (prevSettings) {
      const now = Date.now();
      const shouldPush = now - lastAutoUndoAt > AUTO_UNDO_COALESCE_MS;
      lastAutoUndoAt = now;
      if (shouldPush) {
        const past = [
          ...get().pastTimelines.slice(-(MAX_UNDO_HISTORY - 1)),
          { kind: 'settings' as const, settings: prevSettings },
        ];
        set({ settings, pastTimelines: past, futureTimelines: [] });
      } else {
        set({ settings });
      }
    } else {
      set({ settings });
    }
    await get().refreshDiagnostics();
  },

  setToast: (msg) => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (msg) {
      const nextId = get().toastId + 1;
      set({ toastMessage: msg, toastId: nextId });
      toastTimer = setTimeout(() => {
        if (get().toastId === nextId) {
          set({ toastMessage: null });
        }
        toastTimer = null;
      }, 4000);
    } else {
      set({ toastMessage: null });
    }
  },

  setCurrentTime: (sec) => set({ currentTimeSec: Math.max(0, sec) }),
  setIsPlaying: (playing) => set({ isPlaying: playing, playbackStopAtSec: null }),
  playRange: (startSec, endSec) =>
    set({
      currentTimeSec: Math.max(0, startSec),
      playbackStopAtSec: Math.max(startSec + 0.1, endSec),
      isPlaying: true,
    }),
  setTimelineZoom: (pxPerSec) => set({ timelineZoom: Math.max(5, Math.min(240, pxPerSec)) }),
  setTimelineZoomNeedsAutoFit: (needs) => set({ timelineZoomNeedsAutoFit: needs }),
  setAudioScrubEnabled: (enabled) => set({ audioScrubEnabled: enabled }),
  setIsScrubbingPlayhead: (scrubbing) => set({ isScrubbingPlayhead: scrubbing }),
  setShowSafeZone: (show) => set({ showSafeZone: show }),
  selectClip: (id) =>
    set((state) => ({
      selectedClipId: id,
      selectedClipIds: id ? [id] : [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),

  toggleClipSelection: (id) => {
    const prev = get().selectedClipIds;
    let next: string[];
    if (prev.includes(id)) {
      next = prev.length > 1 ? prev.filter((cid) => cid !== id) : prev;
    } else if (prev.length >= 2) {
      next = [prev[prev.length - 1], id];
    } else {
      next = [...prev, id];
    }
    set({
      selectedClipIds: next,
      selectedClipId: next[next.length - 1] ?? null,
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
    });
  },

  selectClipPairRange: (targetId) => {
    const anchor = get().selectedClipId;
    if (!anchor || anchor === targetId) {
      get().selectClip(targetId);
      return;
    }
    set({
      selectedClipIds: [anchor, targetId],
      selectedClipId: targetId,
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
    });
  },

  focusClipBridge: (leftClipId) =>
    set({
      selectedClipId: leftClipId,
      selectedClipIds: [leftClipId],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      bridgeFocusRequest: { leftClipId, nonce: Date.now() },
    }),

  focusFadeSettings: (kind, id, edge) => {
    if (kind === 'video') {
      get().selectClip(id);
    } else if (kind === 'subtitle') {
      get().selectSubtitle(id);
    } else {
      get().selectText(id);
    }
    set({
      fadeFocusRequest: { kind, id, edge, nonce: Date.now() },
    });
  },

  insertBridgeClipBetween: (leftClipId, clip) => {
    const { project } = get();
    if (!project) return;
    get().updateProject((p) => {
      const idx = p.timeline.videoClips.findIndex((c) => c.id === leftClipId);
      const nextClips = [...p.timeline.videoClips];
      if (idx >= 0) {
        nextClips.splice(idx + 1, 0, clip);
      } else {
        nextClips.push(clip);
      }
      const nextTransitions = { ...p.timeline.transitions };
      delete nextTransitions[leftClipId];
      return {
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: nextClips,
          transitions: nextTransitions,
        },
      };
    }, true);

    const updated = get().project;
    if (updated) {
      const wins = computeClipWindows(updated.timeline.videoClips, updated.timeline.transitions);
      const bridgeWin = wins.find((w) => w.clip.id === clip.id);
      set({
        selectedClipId: clip.id,
        selectedClipIds: [clip.id],
        selectedAudioId: null,
        selectedAudioIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        selectedTextId: null,
        selectedTextIds: [],
        selectedAiDisclosure: false,
        bridgeFocusRequest: null,
        currentTimeSec: bridgeWin ? bridgeWin.timelineStartSec : get().currentTimeSec,
      });
    } else {
      set({
        selectedClipId: clip.id,
        selectedClipIds: [clip.id],
        selectedAudioId: null,
        selectedAudioIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        selectedTextId: null,
        selectedTextIds: [],
        bridgeFocusRequest: null,
      });
    }
  },
  selectAudio: (id) =>
    set((state) => ({
      selectedAudioId: id,
      selectedAudioIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  selectSubtitle: (id, focusListInput = false) =>
    set((state) => ({
      selectedSubtitleId: id,
      selectedSubtitleIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
      subtitleFocusRequest:
        id && focusListInput ? { id, nonce: Date.now() } : state.subtitleFocusRequest,
    })),
  selectText: (id) =>
    set((state) => ({
      selectedTextId: id,
      selectedTextIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  selectAiDisclosure: (selected) =>
    set((state) =>
      selected
        ? {
            selectedAiDisclosure: true,
            selectedClipId: null,
            selectedClipIds: [],
            selectedAudioId: null,
            selectedAudioIds: [],
            selectedSubtitleId: null,
            selectedSubtitleIds: [],
            selectedTextId: null,
            selectedTextIds: [],
            selectedGap: null,
            selectionNonce: state.selectionNonce + 1,
          }
        : { selectedAiDisclosure: false },
    ),
  selectTimelineGap: (gap) =>
    set({
      selectedGap: gap,
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      bridgeFocusRequest: null,
    }),
  setMarqueeSelection: ({ clipIds, audioIds, subtitleIds, textIds, aiDisclosure }) => {
    const uniqClips = Array.from(new Set(clipIds));
    const uniqAudios = Array.from(new Set(audioIds));
    const uniqSubtitles = Array.from(new Set(subtitleIds));
    const uniqTexts = Array.from(new Set(textIds));
    set({
      selectedClipIds: uniqClips,
      selectedClipId: uniqClips[0] ?? null,
      selectedAudioIds: uniqAudios,
      selectedAudioId: uniqAudios[0] ?? null,
      selectedSubtitleIds: uniqSubtitles,
      selectedSubtitleId: uniqSubtitles[0] ?? null,
      selectedTextIds: uniqTexts,
      selectedTextId: uniqTexts[0] ?? null,
      selectedAiDisclosure: Boolean(aiDisclosure),
      selectedGap: null,
      bridgeFocusRequest: null,
    });
  },
  clearSelection: () =>
    set({
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      bridgeFocusRequest: null,
      fadeFocusRequest: null,
    }),

  syncGeneratedClipsToTimeline: () => {
    const currentProject = get().project;
    if (!currentProject) return;
    const autoFitVideoToTts = Boolean(get().settings?.autoFitVideoToTts);

    const sceneByIdForVideo = new Map(currentProject.plan.scenes.map((sc) => [sc.id, sc]));
    const syncedSceneIds = new Set<string>();
    const nextClips: VideoClip[] = [];
    let videoChanged = false;

    // Preserve existing timeline clips in order (including multiple split clips sharing a sceneId)
    for (const prev of currentProject.timeline.videoClips) {
      if (!prev.sceneId) {
        nextClips.push(prev);
        continue;
      }
      const scene = sceneByIdForVideo.get(prev.sceneId);
      if (scene?.clipPath && prev.filePath === scene.clipPath) {
        nextClips.push(prev);
        syncedSceneIds.add(prev.sceneId);
      } else {
        videoChanged = true;
      }
    }

    // Append newly generated scene clips that are not yet on the timeline
    for (const scene of currentProject.plan.scenes) {
      if (!scene.clipPath || syncedSceneIds.has(scene.id)) continue;
      videoChanged = true;
      const dur = scene.durationSec || 5;
      const baseClip: VideoClip = {
        id: uuidv4(),
        sceneId: scene.id,
        name: `씬 ${scene.index}: ${scene.title}`,
        filePath: scene.clipPath,
        sourceDurationSec: dur,
        trimStartSec: 0,
        trimEndSec: dur,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: true,
      };
      nextClips.push(
        autoFitVideoToTts && scene.ttsDurationSec && scene.ttsDurationSec > 0
          ? fitVideoClipToNarrationDuration(baseClip, scene.ttsDurationSec)
          : baseClip,
      );
    }

    if (nextClips.length !== currentProject.timeline.videoClips.length) {
      videoChanged = true;
    }

    // Also sync any generated scene TTS tracks (align to video clips & prevent overlap)
    const sceneById = new Map(currentProject.plan.scenes.map((sc) => [sc.id, sc]));
    const existingTtsByScene = new Map<string, AudioClip>();
    const existingDurationsBySceneId = new Map<string, number>();
    const ttsFitDurationsBySceneId = new Map<string, number>();
    for (const ac of currentProject.timeline.audioClips) {
      if (ac.track === 'tts' && ac.sceneId) {
        existingTtsByScene.set(ac.sceneId, ac);
        const scene = sceneById.get(ac.sceneId);
        if (scene) {
          const fileChanged = Boolean(scene.ttsAudioPath && ac.filePath !== scene.ttsAudioPath);
          const dur = fileChanged
            ? scene.ttsDurationSec || 3
            : Math.max(0.2, ac.trimEndSec - ac.trimStartSec);
          existingDurationsBySceneId.set(ac.sceneId, dur);
          if (fileChanged && scene.ttsDurationSec && scene.ttsDurationSec > 0) {
            ttsFitDurationsBySceneId.set(ac.sceneId, scene.ttsDurationSec);
          }
        }
      }
    }
    for (const scene of currentProject.plan.scenes) {
      if (
        scene.ttsAudioPath &&
        !existingTtsByScene.has(scene.id) &&
        scene.ttsDurationSec &&
        scene.ttsDurationSec > 0
      ) {
        ttsFitDurationsBySceneId.set(scene.id, scene.ttsDurationSec);
      }
    }

    const fittedNextClips = autoFitVideoToTts
      ? nextClips.map((clip) => {
          if (!clip.sceneId) return clip;
          const ttsDur = ttsFitDurationsBySceneId.get(clip.sceneId);
          if (!ttsDur) return clip;
          const isUntouched =
            clip.trimStartSec === 0 &&
            Math.abs(clip.trimEndSec - clip.sourceDurationSec) < 0.05 &&
            clip.speed === 1;
          if (!isUntouched) return clip;
          const fitted = fitVideoClipToNarrationDuration(clip, ttsDur);
          if (
            Math.abs(fitted.trimEndSec - clip.trimEndSec) > 0.05 ||
            Math.abs(fitted.speed - clip.speed) > 0.01
          ) {
            videoChanged = true;
          }
          return fitted;
        })
      : nextClips;

    const windows = computeClipWindows(fittedNextClips, currentProject.timeline.transitions);
    const targetStartBySceneId = computeAlignedSceneTtsStarts(
      currentProject.plan.scenes,
      windows,
      existingDurationsBySceneId,
    );

    let ttsChanged = false;
    const updatedAudioClips = currentProject.timeline.audioClips.map((ac) => {
      if (ac.track !== 'tts' || !ac.sceneId) return ac;
      const scene = sceneById.get(ac.sceneId);
      if (!scene || !scene.ttsAudioPath) return ac;

      const fileChanged = ac.filePath !== scene.ttsAudioPath;
      if (!fileChanged) return ac;
      ttsChanged = true;

      const dur = scene.ttsDurationSec || 3;
      return {
        ...ac,
        name: `내레이션 ${scene.index}`,
        filePath: scene.ttsAudioPath,
        sourceDurationSec: dur,
        trimStartSec: 0,
        trimEndSec: dur,
      };
    });

    const addedTts: AudioClip[] = [];
    for (const scene of currentProject.plan.scenes) {
      if (scene.ttsAudioPath && !existingTtsByScene.has(scene.id)) {
        ttsChanged = true;
        const dur = scene.ttsDurationSec || 3;
        addedTts.push({
          id: uuidv4(),
          track: 'tts',
          sceneId: scene.id,
          name: `내레이션 ${scene.index}`,
          filePath: scene.ttsAudioPath,
          sourceDurationSec: dur,
          startSec: targetStartBySceneId.get(scene.id) ?? 0,
          trimStartSec: 0,
          trimEndSec: dur,
          volume: 1,
          fadeInSec: 0,
          fadeOutSec: 0,
          loop: false,
        });
      }
    }

    if (!videoChanged && !ttsChanged) return;

    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: fittedNextClips,
          audioClips: [...updatedAudioClips, ...addedTts],
        },
      }),
      true,
    );
  },

  matchVideoClipsToTtsDurations: () => {
    const currentProject = get().project;
    if (!currentProject) return;

    const sceneById = new Map(currentProject.plan.scenes.map((sc) => [sc.id, sc]));
    const ttsDurBySceneId = new Map<string, number>();
    for (const ac of currentProject.timeline.audioClips) {
      if (ac.track !== 'tts' || !ac.sceneId) continue;
      const rawDur = Math.max(0.2, ac.trimEndSec - ac.trimStartSec);
      const sceneDur = sceneById.get(ac.sceneId)?.ttsDurationSec;
      ttsDurBySceneId.set(ac.sceneId, rawDur > 0.2 ? rawDur : sceneDur || rawDur);
    }

    let changedCount = 0;
    const nextVideoClips = currentProject.timeline.videoClips.map((clip) => {
      if (!clip.sceneId) return clip;
      const ttsDur = ttsDurBySceneId.get(clip.sceneId);
      if (!ttsDur || ttsDur <= 0) return clip;
      const fitted = fitVideoClipToNarrationDuration(clip, ttsDur);
      if (
        Math.abs(fitted.trimStartSec - clip.trimStartSec) > 0.05 ||
        Math.abs(fitted.trimEndSec - clip.trimEndSec) > 0.05 ||
        Math.abs(fitted.speed - clip.speed) > 0.01
      ) {
        changedCount++;
      }
      return fitted;
    });

    const windows = computeClipWindows(nextVideoClips, currentProject.timeline.transitions);
    const targetStartBySceneId = computeAlignedSceneTtsStarts(
      currentProject.plan.scenes,
      windows,
      ttsDurBySceneId,
    );

    let realignedTtsCount = 0;
    const nextAudioClips = currentProject.timeline.audioClips.map((ac) => {
      if (ac.track !== 'tts' || !ac.sceneId) return ac;
      const targetStartSec = targetStartBySceneId.get(ac.sceneId);
      if (typeof targetStartSec !== 'number' || Math.abs(ac.startSec - targetStartSec) <= 0.05) {
        return ac;
      }
      realignedTtsCount++;
      return { ...ac, startSec: targetStartSec };
    });

    if (changedCount === 0 && realignedTtsCount === 0) {
      get().setToast('모든 장면의 영상과 내레이션 길이가 이미 맞춰져 있습니다.');
      return;
    }

    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: nextVideoClips,
          audioClips: nextAudioClips,
        },
      }),
      true,
    );

    if (changedCount > 0) {
      get().setToast(`${changedCount}개 장면의 영상 길이를 내레이션에 맞췄습니다.`);
    } else {
      get().setToast('장면 영상과 내레이션 시작 위치를 맞췄습니다.');
    }
  },

  splitSelectedClipAtPlayhead: () => {
    const { project, selectedClipId, currentTimeSec } = get();
    if (!project) return;
    const windows = computeClipWindows(project.timeline.videoClips, project.timeline.transitions);
    const targetClipId =
      selectedClipId ||
      windows.find((w) => currentTimeSec >= w.timelineStartSec && currentTimeSec <= w.timelineEndSec)
        ?.clip.id;
    if (!targetClipId) return;

    const res = splitVideoClip(
      project.timeline.videoClips,
      project.timeline.transitions,
      targetClipId,
      currentTimeSec,
      uuidv4,
    );
    if (!res.didSplit) {
      get().setToast('재생 헤드 위치가 클립의 시작/끝에 너무 가까워 분할할 수 없습니다.');
      return;
    }
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: res.clips,
          transitions: res.transitions,
        },
      }),
      true,
    );
  },

  trimSelectedTimelineItemAtPlayhead: (side) => {
    const st = get();
    if (!st.project) return;
    const clipIds =
      st.selectedClipIds.length > 0
        ? st.selectedClipIds
        : st.selectedClipId
          ? [st.selectedClipId]
          : [];
    const audioIds =
      st.selectedAudioIds.length > 0
        ? st.selectedAudioIds
        : st.selectedAudioId
          ? [st.selectedAudioId]
          : [];
    const subtitleIds =
      st.selectedSubtitleIds.length > 0
        ? st.selectedSubtitleIds
        : st.selectedSubtitleId
          ? [st.selectedSubtitleId]
          : [];
    const textIds =
      st.selectedTextIds.length > 0
        ? st.selectedTextIds
        : st.selectedTextId
          ? [st.selectedTextId]
          : [];
    const aiDisclosure = st.selectedAiDisclosure;

    if (
      clipIds.length + audioIds.length + subtitleIds.length + textIds.length === 0 &&
      !aiDisclosure
    ) {
      return;
    }

    const res = trimSelectedTimelineItemsAtPlayhead(
      st.project.timeline,
      { clipIds, audioIds, subtitleIds, textIds, aiDisclosure },
      st.currentTimeSec,
      side,
    );
    if (!res.didTrim) {
      st.setToast('재생 헤드가 선택한 클립 범위 안에 있어야 자를 수 있습니다.');
      return;
    }

    st.updateProject(
      (p) => ({
        ...p,
        timeline: res.timeline,
      }),
      true,
    );
    if (res.nextPlayheadSec !== st.currentTimeSec) {
      set({ currentTimeSec: res.nextPlayheadSec });
    }
    st.setToast(
      side === 'left'
        ? '재생 헤드 왼쪽 부분을 잘라냈습니다.'
        : '재생 헤드 오른쪽 부분을 잘라냈습니다.',
    );
  },

  deleteSelectedClip: () => {
    const id = get().selectedClipId;
    if (!id) return;
    get().updateProject((p) => {
      const res = rippleDeleteVideoClip(p.timeline.videoClips, p.timeline.transitions, id);
      return {
        ...p,
        timeline: { ...p.timeline, videoClips: res.clips, transitions: res.transitions },
      };
    }, true);
    set({ selectedClipId: null, selectedClipIds: [] });
  },

  deleteTimelineGap: (track, anchorId) => {
    const cur = get().project;
    if (!cur) return;
    const check = deleteTimelineTrackGap(cur.timeline, track, anchorId);
    if (check.deletedGapSec <= 0) {
      set({ selectedGap: null });
      return;
    }
    get().updateProject((p) => {
      const res = deleteTimelineTrackGap(p.timeline, track, anchorId);
      return {
        ...p,
        timeline: res.timeline,
      };
    }, true);
    set({ selectedGap: null });
    get().setToast('빈 공간을 삭제했습니다.');
  },

  deleteSelectedTimelineItems: () => {
    const st = get();
    const clipIds = new Set(
      st.selectedClipIds.length > 0
        ? st.selectedClipIds
        : st.selectedClipId
          ? [st.selectedClipId]
          : [],
    );
    const audioIds = new Set(
      st.selectedAudioIds.length > 0
        ? st.selectedAudioIds
        : st.selectedAudioId
          ? [st.selectedAudioId]
          : [],
    );
    const subtitleIds = new Set(
      st.selectedSubtitleIds.length > 0
        ? st.selectedSubtitleIds
        : st.selectedSubtitleId
          ? [st.selectedSubtitleId]
          : [],
    );
    const textIds = new Set(
      st.selectedTextIds.length > 0
        ? st.selectedTextIds
        : st.selectedTextId
          ? [st.selectedTextId]
          : [],
    );
    const totalDeleted = clipIds.size + audioIds.size + subtitleIds.size + textIds.size;
    if (totalDeleted === 0) {
      if (st.selectedGap) {
        st.deleteTimelineGap(st.selectedGap.track, st.selectedGap.anchorId);
      }
      return;
    }

    get().updateProject((p) => {
      const videoRes =
        clipIds.size > 0
          ? rippleDeleteVideoClips(p.timeline.videoClips, p.timeline.transitions, clipIds)
          : { clips: p.timeline.videoClips, transitions: p.timeline.transitions };
      return {
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: videoRes.clips,
          transitions: videoRes.transitions,
          audioClips:
            audioIds.size > 0
              ? p.timeline.audioClips.filter((a) => !audioIds.has(a.id))
              : p.timeline.audioClips,
          subtitles:
            subtitleIds.size > 0
              ? p.timeline.subtitles.filter((s) => !subtitleIds.has(s.id))
              : p.timeline.subtitles,
          textOverlays:
            textIds.size > 0
              ? p.timeline.textOverlays.filter((t) => !textIds.has(t.id))
              : p.timeline.textOverlays,
        },
      };
    }, true);
    get().clearSelection();
    if (totalDeleted >= 2) {
      get().setToast(`선택한 소스 ${totalDeleted}개를 삭제했습니다.`);
    }
  },

  moveSelectedTimelineItems: (snapshot, deltaSec, recordUndo = true) => {
    const st = get();
    get().updateProject(
      (p) => ({
        ...p,
        timeline: shiftSelectedTimelineItems(
          p.timeline,
          {
            clipIds: st.selectedClipIds,
            audioIds: st.selectedAudioIds,
            subtitleIds: st.selectedSubtitleIds,
            textIds: st.selectedTextIds,
            aiDisclosure: st.selectedAiDisclosure,
          },
          snapshot,
          deltaSec,
        ),
      }),
      recordUndo,
    );
  },

  duplicateSelectedClip: () => {
    const { project, selectedClipId } = get();
    if (!project || !selectedClipId) return;
    const idx = project.timeline.videoClips.findIndex((c) => c.id === selectedClipId);
    if (idx === -1) return;
    const copy: VideoClip = {
      ...project.timeline.videoClips[idx],
      id: uuidv4(),
      name: `${project.timeline.videoClips[idx].name} (복사)`,
    };
    get().updateProject((p) => {
      const nextClips = [...p.timeline.videoClips];
      nextClips.splice(idx + 1, 0, copy);
      return { ...p, timeline: { ...p.timeline, videoClips: nextClips } };
    }, true);
    set({ selectedClipId: copy.id, selectedClipIds: [copy.id] });
  },

  reorderClips: (fromIndex, toIndex) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: reorderVideoClip(p.timeline.videoClips, fromIndex, toIndex),
        },
      }),
      true,
    );
  },

  reorderSelectedClips: (targetIndex) => {
    const selectedIds = get().selectedClipIds;
    if (selectedIds.length === 0) return;
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: reorderVideoClipsGroup(p.timeline.videoClips, selectedIds, targetIndex),
        },
      }),
      true,
    );
  },

  updateClip: (clipId, patch, recordUndo = true) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: p.timeline.videoClips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
        },
      }),
      recordUndo,
    );
  },

  setTransition: (afterClipId, type, durationSec = 1) => {
    get().updateProject((p) => {
      const next = { ...p.timeline.transitions };
      if (type === 'none') {
        delete next[afterClipId];
      } else {
        next[afterClipId] = {
          id: next[afterClipId]?.id || uuidv4(),
          afterClipId,
          type,
          durationSec: Math.max(0.2, Math.min(1.5, durationSec)),
        };
      }
      return { ...p, timeline: { ...p.timeline, transitions: next } };
    }, true);
  },

  addAudioClip: (clip) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: { ...p.timeline, audioClips: [...p.timeline.audioClips, clip] },
      }),
      true,
    );
    set({
      selectedAudioId: clip.id,
      selectedAudioIds: [clip.id],
      selectedClipId: null,
      selectedClipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
    });
  },

  updateAudioClip: (clipId, patch, recordUndo = true) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          audioClips: p.timeline.audioClips.map((a) => (a.id === clipId ? { ...a, ...patch } : a)),
        },
      }),
      recordUndo,
    );
  },

  deleteAudioClip: (clipId) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          audioClips: p.timeline.audioClips.filter((a) => a.id !== clipId),
        },
      }),
      true,
    );
    const nextAudioIds = get().selectedAudioIds.filter((id) => id !== clipId);
    if (get().selectedAudioId === clipId || nextAudioIds.length !== get().selectedAudioIds.length) {
      set({ selectedAudioIds: nextAudioIds, selectedAudioId: nextAudioIds[0] ?? null });
    }
  },

  updateAudioMix: (patch) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          audioMix: { ...p.timeline.audioMix, ...patch },
        },
      }),
      true,
    );
  },

  setSubtitles: (segments) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: { ...p.timeline, subtitles: segments },
      }),
      true,
    );
  },

  updateSubtitle: (id, patch, recordUndo = true) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          subtitles: p.timeline.subtitles.map((s) => (s.id === id ? { ...s, ...patch } : s)),
        },
      }),
      recordUndo,
    );
  },

  deleteSubtitle: (id) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          subtitles: p.timeline.subtitles.filter((s) => s.id !== id),
        },
      }),
      true,
    );
    const nextSubtitleIds = get().selectedSubtitleIds.filter((sid) => sid !== id);
    if (
      get().selectedSubtitleId === id ||
      nextSubtitleIds.length !== get().selectedSubtitleIds.length
    ) {
      set({
        selectedSubtitleIds: nextSubtitleIds,
        selectedSubtitleId: nextSubtitleIds[0] ?? null,
      });
    }
  },

  applyPresetToAllSubtitles: (presetId) => {
    get().updateProject(
      (p) => {
        const preservedFont = p.timeline.defaultSubtitleFontFamily;
        return {
          ...p,
          timeline: {
            ...p.timeline,
            defaultSubtitlePreset: presetId,
            defaultSubtitleStyle: preservedFont ? { fontFamily: preservedFont } : undefined,
            subtitles: p.timeline.subtitles.map((s) => ({
              ...s,
              presetId,
              styleOverride: preservedFont ? { fontFamily: preservedFont } : undefined,
            })),
          },
        };
      },
      true,
    );
  },

  applyFontToAllSubtitles: (fontFamily) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          defaultSubtitleFontFamily: fontFamily,
          defaultSubtitleStyle: { ...p.timeline.defaultSubtitleStyle, fontFamily },
          subtitles: p.timeline.subtitles.map((s) => ({
            ...s,
            styleOverride: { ...s.styleOverride, fontFamily },
          })),
        },
      }),
      true,
    );
  },

  applyStyleToAllSubtitles: (patch) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          defaultSubtitleStyle: { ...p.timeline.defaultSubtitleStyle, ...patch },
          subtitles: p.timeline.subtitles.map((s) => ({
            ...s,
            styleOverride: { ...s.styleOverride, ...patch },
          })),
        },
      }),
      true,
    );
  },

  addTextOverlay: (item) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: { ...p.timeline, textOverlays: [...p.timeline.textOverlays, item] },
      }),
      true,
    );
    set({
      selectedTextId: item.id,
      selectedTextIds: [item.id],
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedAiDisclosure: false,
    });
  },

  updateTextOverlay: (id, patch, recordUndo = true) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          textOverlays: p.timeline.textOverlays.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        },
      }),
      recordUndo,
    );
  },

  deleteTextOverlay: (id) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          textOverlays: p.timeline.textOverlays.filter((t) => t.id !== id),
        },
      }),
      true,
    );
    const nextTextIds = get().selectedTextIds.filter((tid) => tid !== id);
    if (get().selectedTextId === id || nextTextIds.length !== get().selectedTextIds.length) {
      set({ selectedTextIds: nextTextIds, selectedTextId: nextTextIds[0] ?? null });
    }
  },

  updateAiDisclosure: (patch, recordUndo = true) => {
    get().updateProject((p) => {
      const current = resolveAiDisclosure(p.timeline);
      const next = {
        ...current,
        ...patch,
      };
      next.startSec = Math.max(0, Number(next.startSec.toFixed(2)));
      next.durationSec = Math.max(0.5, Number(next.durationSec.toFixed(2)));
      next.xPercent = Math.max(0, Math.min(100, Number(next.xPercent.toFixed(1))));
      next.yPercent = Math.max(0, Math.min(100, Number(next.yPercent.toFixed(1))));
      next.fontSize = Math.max(12, Math.min(160, Math.round(next.fontSize)));
      if (next.animationDurationSec !== undefined) {
        next.animationDurationSec = Math.max(
          0.15,
          Math.min(1.5, Number(next.animationDurationSec.toFixed(2))),
        );
      }
      return {
        ...p,
        timeline: {
          ...p.timeline,
          aiDisclosure: next,
        },
      };
    }, recordUndo);
  },

  undoTimeline: () => {
    const { project, settings, pastTimelines, futureTimelines } = get();
    if (pastTimelines.length === 0) return;
    const previous = pastTimelines[pastTimelines.length - 1];
    lastAutoUndoAt = 0;

    if (previous.kind === 'project') {
      if (!project) return;
      const restored = { ...previous.project, currentStep: project.currentStep };
      set({
        project: restored,
        pastTimelines: pastTimelines.slice(0, -1),
        futureTimelines: [
          { kind: 'project', project },
          ...futureTimelines.slice(0, MAX_UNDO_HISTORY - 1),
        ],
      });
      scheduleSave(get);
    } else {
      if (!settings) return;
      set({
        settings: previous.settings,
        pastTimelines: pastTimelines.slice(0, -1),
        futureTimelines: [
          { kind: 'settings', settings },
          ...futureTimelines.slice(0, MAX_UNDO_HISTORY - 1),
        ],
      });
      void window.flowcut.updateSettings(
        previous.settings as unknown as Record<string, unknown>,
      );
    }
  },

  redoTimeline: () => {
    const { project, settings, pastTimelines, futureTimelines } = get();
    if (futureTimelines.length === 0) return;
    const nextEntry = futureTimelines[0];
    lastAutoUndoAt = 0;

    if (nextEntry.kind === 'project') {
      if (!project) return;
      const restored = { ...nextEntry.project, currentStep: project.currentStep };
      set({
        project: restored,
        pastTimelines: [
          ...pastTimelines.slice(-(MAX_UNDO_HISTORY - 1)),
          { kind: 'project', project },
        ],
        futureTimelines: futureTimelines.slice(1),
      });
      scheduleSave(get);
    } else {
      if (!settings) return;
      set({
        settings: nextEntry.settings,
        pastTimelines: [
          ...pastTimelines.slice(-(MAX_UNDO_HISTORY - 1)),
          { kind: 'settings', settings },
        ],
        futureTimelines: futureTimelines.slice(1),
      });
      void window.flowcut.updateSettings(
        nextEntry.settings as unknown as Record<string, unknown>,
      );
    }
  },

  handleFlowEvent: (ev) => {
    if (ev.status === 'log') {
      set((s) => ({ flowLogs: [...s.flowLogs.slice(-120), ev.message] }));
      return;
    }

    if (ev.status === 'preview') {
      if (
        (ev.stage === 'characters' ||
          ev.stage === 'scenes' ||
          ev.stage === 'videos' ||
          ev.stage === 'bridge' ||
          ev.stage === 'style-preview') &&
        ev.itemId &&
        ev.previewPath
      ) {
        set({
          flowLivePreview: {
            stage: ev.stage,
            itemId: ev.itemId,
            path: ev.previewPath,
            ts: ev.previewTs ?? Date.now(),
          },
        });
      }
      return;
    }

    const p = get().project;
    if (p && p.id === ev.projectId) {
      get().updateProject((prev) => {
        let next = { ...prev };
        if (typeof ev.taskSpaceId === 'number') {
          if (ev.provider === 'google-flow' || !ev.provider) {
            next.flowTaskSpaceId = ev.taskSpaceId;
          }
          if (ev.provider) {
            next.providerTaskSpaceIds = {
              ...(next.providerTaskSpaceIds ?? {}),
              [ev.provider]: ev.taskSpaceId,
            };
          }
        }
        if (ev.flowProjectUrl) {
          next.flowProjectUrl = ev.flowProjectUrl;
        }
        if (ev.museChatUrl) {
          next.museChatUrl = ev.museChatUrl;
        }
        if (ev.museCliThreadId) {
          next.museCliThreadId = ev.museCliThreadId;
        }
        if (ev.stage === 'characters' && ev.itemId) {
          next = {
            ...next,
            plan: {
              ...next.plan,
              characters: next.plan.characters.map((c) =>
                c.id === ev.itemId
                  ? {
                      ...c,
                      status:
                        ev.status === 'completed'
                          ? 'completed'
                          : ev.status === 'failed'
                            ? 'failed'
                            : ev.status === 'running'
                              ? 'running'
                              : c.status,
                      assetPath: ev.assetPath || c.assetPath,
                      error: ev.status === 'failed' ? ev.message : undefined,
                    }
                  : c,
              ),
            },
          };
        } else if (ev.stage === 'scenes' && ev.itemId) {
          next = {
            ...next,
            plan: {
              ...next.plan,
              scenes: next.plan.scenes.map((sc) =>
                sc.id === ev.itemId
                  ? {
                      ...sc,
                      imageStatus:
                        ev.status === 'completed'
                          ? 'completed'
                          : ev.status === 'failed'
                            ? 'failed'
                            : ev.status === 'running'
                              ? 'running'
                              : sc.imageStatus,
                      imagePath: ev.assetPath || sc.imagePath,
                      error: ev.status === 'failed' ? ev.message : undefined,
                    }
                  : sc,
              ),
            },
          };
        } else if (ev.stage === 'videos' && ev.itemId) {
          next = {
            ...next,
            plan: {
              ...next.plan,
              scenes: next.plan.scenes.map((sc) =>
                sc.id === ev.itemId
                  ? {
                      ...sc,
                      videoStatus:
                        ev.status === 'completed'
                          ? 'completed'
                          : ev.status === 'failed'
                            ? 'failed'
                            : ev.status === 'running'
                              ? 'running'
                              : sc.videoStatus,
                      clipPath: ev.assetPath || sc.clipPath,
                      durationSec: ev.durationSec ?? sc.durationSec,
                      error: ev.status === 'failed' ? ev.message : undefined,
                    }
                  : sc,
              ),
            },
          };
        }
        return next;
      }, false);

      if (ev.stage === 'videos' && ev.status === 'completed') {
        get().syncGeneratedClipsToTimeline();
      }
    }

    const isStage2PipelineEvent =
      ev.stage === 'characters' ||
      ev.stage === 'scenes' ||
      ev.stage === 'videos' ||
      ev.stage === 'bridge';

    if (isStage2PipelineEvent) {
      if (
        ev.status === 'completed' ||
        ev.status === 'failed' ||
        ev.status === 'cancelled' ||
        ev.status === 'needs_user_action'
      ) {
        set((s) =>
          s.flowLivePreview?.stage === ev.stage &&
          (!ev.itemId || s.flowLivePreview?.itemId === ev.itemId)
            ? { flowLivePreview: null }
            : {},
        );
      }
      if (ev.stage !== 'bridge') {
        if (ev.errorCode === 'flow_activity_blocked') {
          get().setToast(ev.message);
        }
        if (ev.status === 'needs_user_action') {
          set({
            flowRunning: false,
            flowPausedForUser: true,
            flowStatusText: ev.message,
          });
        } else if (ev.status === 'running') {
          set({
            flowRunning: true,
            flowPausedForUser: false,
            flowStatusText: ev.message,
          });
        } else {
          set({ flowStatusText: ev.message });
        }
      }
    }
  },

  setFlowRunning: (running, pausedForUser = false, statusText = '') =>
    set((s) => ({
      flowRunning: running,
      flowPausedForUser: pausedForUser,
      flowStatusText: statusText,
      flowLivePreview: running ? s.flowLivePreview : null,
    })),
  clearFlowLogs: () => set({ flowLogs: [] }),
  capturePlayheadAsThumbnailBg: async () => {
    const { project, currentTimeSec, setToast, updateProject, capturingThumbnailFrame } = get();
    if (!project || capturingThumbnailFrame) return false;
    const resolved = resolveVideoSourceFrameAtTimelineTime(project.timeline, currentTimeSec);
    if (!resolved) {
      setToast('캡처할 영상 클립이 타임라인에 없습니다.');
      return false;
    }
    set({ capturingThumbnailFrame: true });
    try {
      const framePath = await window.flowcut.captureFrameForThumbnail({
        projectId: project.id,
        videoPath: resolved.videoPath,
        timeSec: resolved.sourceTimeSec,
      });
      updateProject((p) => ({
        ...p,
        thumbnail: {
          ...p.thumbnail,
          baseImagePath: framePath,
        },
      }));
      setToast(
        `재생헤드(${formatTimecode(currentTimeSec)}) 프레임을 썸네일 배경으로 지정했습니다!`,
      );
      return true;
    } catch (err) {
      setToast(
        `썸네일 프레임 캡처 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    } finally {
      set({ capturingThumbnailFrame: false });
    }
  },
  setExportProgress: (ev) => set({ exportProgress: ev }),
  setUploadProgress: (ev) => set({ uploadProgress: ev }),
  setSa3InstallProgress: (ev) => set({ sa3InstallProgress: ev }),
  setWhisperInstallProgress: (ev) => set({ whisperInstallProgress: ev }),
  setFfmpegInstallProgress: (ev) => set({ ffmpegInstallProgress: ev }),
  setMuseCliInstallProgress: (ev) => set({ museCliInstallProgress: ev }),
  setArtStylePreview: (styleId, filePath) =>
    set((s) => ({
      artStylePreviews: { ...s.artStylePreviews, [styleId]: filePath },
    })),
}));
