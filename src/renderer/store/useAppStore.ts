import { v4 as uuidv4 } from 'uuid';
import { create } from 'zustand';
import {
  applyProjectRename,
  getConsistencyAssetCategory,
  getConsistencyAssetLabel,
} from '../../shared/projectUtils';
import {
  applyVideoTransitionWithRipple,
  computeAlignedSceneTtsStarts,
  computeClipWindows,
  deleteTimelineTrackGap,
  findOverlappingTrackItems,
  fitVideoClipToNarrationDuration,
  formatTimecode,
  getAiDisclosureSpans,
  getTargetTrackForSourceKind,
  getTargetTrackLabel,
  insertVideoClipAtTime,
  placeVideoClipAtTime,
  rippleMakeRoomAtTime,
  reorderVideoClip,
  reorderVideoClipsGroup,
  relinkSubtitlesAfterVideoSplit,
  resolveAiDisclosure,
  resolvePreviewPlaybackState,
  resolveRightOfPlayheadSourceTime,
  resolveVideoSourceFrameAtTimelineTime,
  rippleDeleteVideoClip,
  rippleDeleteVideoClips,
  shiftSelectedTimelineItems,
  snapTimeToFrameBoundary,
  splitVideoClip,
  syncLinkedSubtitlesForClipWindows,
  syncSubtitlesForVideoClipUpdate,
  trimSelectedTimelineItemsAtPlayhead,
  updateVideoClipWithRipple,
  updateVideoClipWithoutRipple,
  type MultiMoveSnapshot,
  type OverlappingTrackItem,
  type SourceTargetTrack,
  type TimelineGapTrack,
} from '../../shared/timelineUtils';
import type {
  AiDisclosureConfig,
  AppSettings,
  AudioClip,
  AudioMixSettings,
  EgoBrowserProfile,
  EnvironmentDiagnostics,
  ExportProgressEvent,
  FfmpegInstallProgressEvent,
  FlowJobEvent,
  ImageClipMotion,
  MediaSourceItem,
  MuseCliInstallProgressEvent,
  PipClip,
  ProjectData,
  ProjectSummary,
  Sa3InstallProgressEvent,
  Sa3ModelVariant,
  CustomSubtitleStyle,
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
  egoProfiles: EgoBrowserProfile[];
  egoProfilesLoading: boolean;
  egoProfilesLoaded: boolean;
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
  selectedVideoAudioClipId: string | null;
  selectedPipId: string | null;
  selectedPipIds: string[];
  selectedAudioId: string | null;
  selectedAudioIds: string[];
  selectedSubtitleId: string | null;
  selectedSubtitleIds: string[];
  selectedTextId: string | null;
  selectedTextIds: string[];
  selectedAiDisclosure: boolean;
  selectedAiDisclosureSpanId: string | null;
  selectedGap: { track: TimelineGapTrack; anchorId: string } | null;
  draggingMediaSource: MediaSourceItem | null;
  previewFrameDrag: {
    dataUrl: string;
    capturedAtSec: number;
    hoverTrack: 'video' | 'pip' | null;
    hoverTimeSec: number | null;
  } | null;
  pendingSourcePlacement: {
    source: MediaSourceItem;
    targetTimeSec: number;
    targetTrack: SourceTargetTrack;
    overlaps: OverlappingTrackItem[];
  } | null;
  placingMediaSourceId: string | null;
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
  capturingFrameAsSource: boolean;
  updatingImageMotionClipId: string | null;

  // Actions
  initApp: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  refreshEgoProfiles: () => Promise<void>;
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
  selectPip: (id: string | null) => void;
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
  selectVideoAudioClip: (clipId: string | null) => void;
  detachVideoAudioClip: (clipId: string, recordUndo?: boolean) => AudioClip | null;
  selectSubtitle: (id: string | null, focusListInput?: boolean) => void;
  toggleSubtitleSelection: (id: string) => void;
  selectSubtitleRange: (targetId: string) => void;
  selectText: (id: string | null) => void;
  selectAiDisclosure: (selected: boolean, spanId?: string) => void;
  selectTimelineGap: (gap: { track: TimelineGapTrack; anchorId: string } | null) => void;
  setMarqueeSelection: (selection: {
    clipIds: string[];
    audioIds: string[];
    subtitleIds: string[];
    textIds: string[];
    aiDisclosure?: boolean;
  }) => void;
  clearSelection: () => void;

  // Media source bin
  setDraggingMediaSource: (source: MediaSourceItem | null) => void;
  setPendingSourcePlacement: (
    pending: {
      source: MediaSourceItem;
      targetTimeSec: number;
      targetTrack: SourceTargetTrack;
      overlaps: OverlappingTrackItem[];
    } | null,
  ) => void;
  syncProjectMediaSources: () => void;
  setPreviewFrameDrag: (
    drag: {
      dataUrl: string;
      capturedAtSec: number;
      hoverTrack: 'video' | 'pip' | null;
      hoverTimeSec: number | null;
    } | null,
  ) => void;
  addMediaSources: (items: MediaSourceItem[]) => void;
  updateMediaSourceFile: (
    id: string,
    patch: { filePath: string; vectorSvgPath?: string; isVector?: boolean },
  ) => void;
  renameMediaSource: (id: string, newName: string) => void;
  deleteMediaSources: (ids: string[]) => void;
  placeMediaSourceOnTimeline: (
    source: MediaSourceItem,
    targetTimeSec: number,
    options?: {
      skipOverlapCheck?: boolean;
      rippleInsert?: boolean;
      targetTrackOverride?: SourceTargetTrack;
      pipPosition?: { xPercent: number; yPercent: number };
    },
  ) => Promise<'placed' | 'needs_confirm' | 'failed'>;

  // Timeline operations
  syncGeneratedClipsToTimeline: () => void;
  matchVideoClipsToTtsDurations: () => void;
  splitSelectedClipAtPlayhead: () => void;
  splitTimelineItemAtTime: (
    kind: 'video' | 'video-audio' | 'pip' | 'audio' | 'subtitle' | 'text',
    id: string,
    splitTimeSec: number,
  ) => void;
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
  duplicateTimelineItemForDrag: (
    kind: 'video' | 'pip' | 'audio' | 'subtitle' | 'text',
    id: string,
  ) => string | null;
  moveVideoClipToTime: (clipId: string, targetStartSec: number, recordUndo?: boolean) => void;
  reorderClips: (fromIndex: number, toIndex: number) => void;
  reorderSelectedClips: (targetIndex: number) => void;
  updateClip: (
    clipId: string,
    patch: Partial<VideoClip>,
    recordUndo?: boolean,
    options?: { ripple?: boolean },
  ) => void;
  setImageClipMotion: (clipId: string, motion: ImageClipMotion) => Promise<boolean>;
  addPipClip: (clip: PipClip, options?: { select?: boolean }) => void;
  updatePipClip: (id: string, patch: Partial<PipClip>, recordUndo?: boolean) => void;
  deletePipClip: (id: string) => void;
  setTransition: (afterClipId: string, type: TransitionType, durationSec?: number) => void;
  addAudioClip: (clip: AudioClip, options?: { select?: boolean }) => void;
  updateAudioClip: (clipId: string, patch: Partial<AudioClip>, recordUndo?: boolean) => void;
  deleteAudioClip: (clipId: string) => void;
  updateAudioMix: (patch: Partial<AudioMixSettings>) => void;
  setSubtitles: (segments: SubtitleSegment[]) => void;
  updateSubtitle: (id: string, patch: Partial<SubtitleSegment>, recordUndo?: boolean) => void;
  deleteSubtitle: (id: string) => void;
  applyPresetToAllSubtitles: (presetId: SubtitlePresetId) => void;
  applyCustomSubtitleStyle: (style: CustomSubtitleStyle) => void;
  applyFontToAllSubtitles: (fontFamily: string) => void;
  applyStyleToAllSubtitles: (patch: Partial<SubtitleStyleOverride>) => void;
  addTextOverlay: (item: TextOverlay) => void;
  updateTextOverlay: (id: string, patch: Partial<TextOverlay>, recordUndo?: boolean) => void;
  deleteTextOverlay: (id: string) => void;
  updateAiDisclosure: (patch: Partial<AiDisclosureConfig>, recordUndo?: boolean) => void;
  duplicateAiDisclosureSpan: (sourceSpanId: string) => string | null;
  updateAiDisclosureSpan: (
    spanId: string,
    patch: { startSec?: number; durationSec?: number },
    recordUndo?: boolean,
  ) => void;
  deleteAiDisclosureSpan: (spanId: string) => void;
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
  capturePlayheadAsMediaSource: (options?: {
    timeSec?: number;
    silentToast?: boolean;
  }) => Promise<MediaSourceItem | null>;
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

// Remember previous filePath when a Step-2 asset (character/scene image/video) is deleted
// so regenerating it automatically updates any timeline clips (V1/V2) that referenced the old path.
const deletedLinkedAssetPaths = new Map<string, string>();

function scheduleSave(get: () => AppState) {
  clearPendingSave();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void get().saveCurrentProject();
  }, 450);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let lastAutoUndoAt = 0;
const sessionStepByProjectId = new Map<string, WorkflowStep>();
let autoInstallRunning = false;
const AUTO_UNDO_COALESCE_MS = 600;
const MAX_UNDO_HISTORY = 50;

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  projects: [],
  project: null,
  settings: null,
  diagnostics: null,
  egoProfiles: [],
  egoProfilesLoading: false,
  egoProfilesLoaded: false,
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
  selectedVideoAudioClipId: null,
  selectedPipId: null,
  selectedPipIds: [],
  selectedAudioId: null,
  selectedAudioIds: [],
  selectedSubtitleId: null,
  selectedSubtitleIds: [],
  selectedTextId: null,
  selectedTextIds: [],
  selectedAiDisclosure: false,
  selectedAiDisclosureSpanId: null,
  selectedGap: null,
  draggingMediaSource: null,
  previewFrameDrag: null,
  pendingSourcePlacement: null,
  placingMediaSourceId: null,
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
  capturingFrameAsSource: false,
  updatingImageMotionClipId: null,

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

  refreshEgoProfiles: async () => {
    if (get().egoProfilesLoading) return;
    set({ egoProfilesLoading: true });
    try {
      const profiles = await window.flowcut.listEgoProfiles();
      set({ egoProfiles: Array.isArray(profiles) ? profiles : [], egoProfilesLoaded: true });
    } catch {
      set({ egoProfilesLoaded: true });
    } finally {
      set({ egoProfilesLoading: false });
    }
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
        (!afterWhisper.sa3Cli?.found ||
          !(afterWhisper.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx'))
      ) {
        const bgmVariant =
          get().settings?.sa3Model && get().settings?.sa3Model !== 'small-sfx'
            ? get().settings!.sa3Model
            : 'small-music';
        await get().installSa3(bgmVariant);
      }
      const afterSa3Bgm = get().diagnostics;
      if (
        afterSa3Bgm &&
        (!afterSa3Bgm.sa3Cli?.found ||
          !(afterSa3Bgm.sa3Cli.installedModels ?? []).includes('small-sfx'))
      ) {
        await get().installSa3('small-sfx');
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
    const prev = get().project;
    if (prev) {
      sessionStepByProjectId.set(prev.id, prev.currentStep);
    }
    await flushPendingSave(get);
    const created = await window.flowcut.createProject(name, format);
    const projects = await window.flowcut.listProjects();
    sessionStepByProjectId.set(created.id, 'planner');
    lastAutoUndoAt = 0;
    set({
      project: { ...created, currentStep: 'planner' },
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
      selectedPipId: null,
      selectedPipIds: [],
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
    if (prev) {
      sessionStepByProjectId.set(prev.id, prev.currentStep);
    }
    if (prev && prev.id !== projectId) {
      await flushPendingSave(get);
    } else if (prev && prev.id === projectId && saveTimer) {
      await flushPendingSave(get);
    }
    const loadedRaw = await window.flowcut.loadProject(projectId);
    const rememberedStep = sessionStepByProjectId.get(loadedRaw.id);
    const initialStep: WorkflowStep = rememberedStep ?? 'planner';
    sessionStepByProjectId.set(loadedRaw.id, initialStep);
    const loaded: ProjectData = { ...loadedRaw, currentStep: initialStep };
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
      selectedClipId: null,
      selectedClipIds: [],
      selectedPipId: null,
      selectedPipIds: [],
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
    const prev = get().project;
    if (prev) {
      sessionStepByProjectId.set(prev.id, prev.currentStep);
    }
    await flushPendingSave(get);
    const loadedRaw = await window.flowcut.openExternalProject();
    if (!loadedRaw) return false;
    const rememberedStep = sessionStepByProjectId.get(loadedRaw.id);
    const initialStep: WorkflowStep = rememberedStep ?? 'planner';
    sessionStepByProjectId.set(loadedRaw.id, initialStep);
    const loaded: ProjectData = { ...loadedRaw, currentStep: initialStep };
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
      selectedClipId: null,
      selectedClipIds: [],
      selectedPipId: null,
      selectedPipIds: [],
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
    const cur = get().project;
    if (cur) {
      sessionStepByProjectId.set(cur.id, step);
    }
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

  setCurrentTime: (sec) => {
    const state = get();
    const safe = Math.max(0, sec);
    if (state.isPlaying) {
      set({ currentTimeSec: safe });
    } else {
      const fps = state.project?.timeline.fps || 30;
      set({ currentTimeSec: snapTimeToFrameBoundary(safe, fps) });
    }
  },
  setIsPlaying: (playing) => {
    if (playing) {
      set({ isPlaying: true, playbackStopAtSec: null });
    } else {
      const state = get();
      const fps = state.project?.timeline.fps || 30;
      set({
        isPlaying: false,
        playbackStopAtSec: null,
        currentTimeSec: snapTimeToFrameBoundary(state.currentTimeSec, fps),
      });
    }
  },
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
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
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
      selectedVideoAudioClipId: null,
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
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
      selectedVideoAudioClipId: null,
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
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
      selectedAiDisclosureSpanId: null,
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
  selectPip: (id) =>
    set((state) => ({
      selectedPipId: id,
      selectedPipIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  selectAudio: (id) =>
    set((state) => ({
      selectedAudioId: id,
      selectedAudioIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  selectVideoAudioClip: (clipId) =>
    set((state) => ({
      selectedVideoAudioClipId: clipId,
      selectedClipId: null,
      selectedClipIds: [],
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: clipId ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  detachVideoAudioClip: (clipId, recordUndo = true) => {
    const st = get();
    if (!st.project) return null;
    const windows = computeClipWindows(
      st.project.timeline.videoClips,
      st.project.timeline.transitions,
    );
    const win = windows.find((w) => w.clip.id === clipId);
    if (!win || !win.clip.hasAudio) return null;
    const clip = win.clip;
    const detached: AudioClip = {
      id: uuidv4(),
      track: 'video',
      sceneId: clip.sceneId,
      name: clip.name,
      filePath: clip.filePath,
      sourceDurationSec: clip.sourceDurationSec,
      startSec: Number(win.timelineStartSec.toFixed(2)),
      trimStartSec: clip.trimStartSec,
      trimEndSec: clip.trimEndSec,
      volume: clip.muted ? 0 : clip.volume,
      fadeInSec: clip.fadeInSec ?? 0,
      fadeOutSec: clip.fadeOutSec ?? 0,
      loop: false,
      speed: clip.speed && clip.speed !== 1 ? clip.speed : undefined,
    };
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: p.timeline.videoClips.map((c) =>
            c.id === clipId ? { ...c, hasAudio: false, muted: true } : c,
          ),
          audioClips: [...p.timeline.audioClips, detached],
        },
      }),
      recordUndo,
    );
    get().selectAudio(detached.id);
    return detached;
  },
  selectSubtitle: (id, focusListInput = false) =>
    set((state) => ({
      selectedSubtitleId: id,
      selectedSubtitleIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
      subtitleFocusRequest:
        id && focusListInput ? { id, nonce: Date.now() } : state.subtitleFocusRequest,
    })),
  toggleSubtitleSelection: (id) => {
    const prev = get().selectedSubtitleIds;
    let next: string[];
    if (prev.includes(id)) {
      next = prev.length > 1 ? prev.filter((sid) => sid !== id) : prev;
    } else {
      next = [...prev, id];
    }
    set((state) => ({
      selectedSubtitleIds: next,
      selectedSubtitleId: next[next.length - 1] ?? null,
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: state.selectionNonce + 1,
    }));
  },
  selectSubtitleRange: (targetId) => {
    const st = get();
    const subs = st.project?.timeline.subtitles ?? [];
    const anchor = st.selectedSubtitleId;
    if (!anchor || anchor === targetId || subs.length === 0) {
      st.selectSubtitle(targetId);
      return;
    }
    const sorted = [...subs].sort((a, b) => a.startSec - b.startSec);
    const aIdx = sorted.findIndex((s) => s.id === anchor);
    const tIdx = sorted.findIndex((s) => s.id === targetId);
    if (aIdx === -1 || tIdx === -1) {
      st.selectSubtitle(targetId);
      return;
    }
    const lo = Math.min(aIdx, tIdx);
    const hi = Math.max(aIdx, tIdx);
    const rangeIds = sorted.slice(lo, hi + 1).map((s) => s.id);
    set((state) => ({
      selectedSubtitleIds: rangeIds,
      selectedSubtitleId: targetId,
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
      selectedGap: null,
      selectionNonce: state.selectionNonce + 1,
    }));
  },
  selectText: (id) =>
    set((state) => ({
      selectedTextId: id,
      selectedTextIds: id ? [id] : [],
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedAiDisclosure: false,
      selectedGap: null,
      selectionNonce: id ? state.selectionNonce + 1 : state.selectionNonce,
    })),
  selectAiDisclosure: (selected, spanId) =>
    set((state) =>
      selected
        ? {
            selectedAiDisclosure: true,
            selectedAiDisclosureSpanId: spanId ?? 'primary',
            selectedClipId: null,
            selectedClipIds: [],
            selectedVideoAudioClipId: null,
            selectedPipId: null,
            selectedPipIds: [],
            selectedAudioId: null,
            selectedAudioIds: [],
            selectedSubtitleId: null,
            selectedSubtitleIds: [],
            selectedTextId: null,
            selectedTextIds: [],
            selectedGap: null,
            selectionNonce: state.selectionNonce + 1,
          }
        : { selectedAiDisclosure: false, selectedAiDisclosureSpanId: null },
    ),
  selectTimelineGap: (gap) =>
    set({
      selectedGap: gap,
      selectedClipId: null,
      selectedClipIds: [],
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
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
      selectedVideoAudioClipId: null,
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
      selectedVideoAudioClipId: null,
      selectedPipId: null,
      selectedPipIds: [],
      selectedAudioId: null,
      selectedAudioIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTextId: null,
      selectedTextIds: [],
      selectedAiDisclosure: false,
      selectedAiDisclosureSpanId: null,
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
      if (scene?.clipPath) {
        if (prev.filePath === scene.clipPath) {
          nextClips.push(prev);
        } else {
          // Scene video was regenerated — update existing timeline clip in-place!
          const nextDur = scene.durationSec || prev.sourceDurationSec || 5;
          const nextTrimEnd = Math.min(nextDur, Math.max(0.5, prev.trimEndSec || nextDur));
          nextClips.push({
            ...prev,
            filePath: scene.clipPath,
            sourceDurationSec: nextDur,
            trimStartSec: Math.min(prev.trimStartSec, Math.max(0, nextTrimEnd - 0.5)),
            trimEndSec: nextTrimEnd,
          });
          videoChanged = true;
        }
        syncedSceneIds.add(prev.sceneId);
      } else {
        videoChanged = true;
      }
    }

    // Insert newly generated scene clips at their scene-index position (or append if none after)
    const sceneOrderMap = new Map(currentProject.plan.scenes.map((sc, i) => [sc.id, i]));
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
      const finalClip =
        autoFitVideoToTts && scene.ttsDurationSec && scene.ttsDurationSec > 0
          ? fitVideoClipToNarrationDuration(baseClip, scene.ttsDurationSec)
          : baseClip;
      const myOrder = sceneOrderMap.get(scene.id) ?? Infinity;
      const insertIdx = nextClips.findIndex(
        (c) => c.sceneId && (sceneOrderMap.get(c.sceneId) ?? Infinity) > myOrder,
      );
      if (insertIdx === -1) {
        nextClips.push(finalClip);
      } else {
        nextClips.splice(insertIdx, 0, finalClip);
      }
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
    const { project, selectedClipId, selectedVideoAudioClipId, selectedAudioId, currentTimeSec } =
      get();
    if (!project) return;
    if (selectedVideoAudioClipId) {
      get().splitTimelineItemAtTime('video-audio', selectedVideoAudioClipId, currentTimeSec);
      return;
    }
    if (selectedAudioId) {
      get().splitTimelineItemAtTime('audio', selectedAudioId, currentTimeSec);
      return;
    }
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
      (p) => {
        const secondHalfId = res.clips[
          res.clips.findIndex((c) => c.id === targetClipId) + 1
        ]?.id;
        const nextSubtitles = secondHalfId
          ? relinkSubtitlesAfterVideoSplit(
              p.timeline.subtitles,
              targetClipId,
              secondHalfId,
              currentTimeSec,
            )
          : p.timeline.subtitles;
        return {
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: res.clips,
            transitions: res.transitions,
            subtitles: nextSubtitles,
          },
        };
      },
      true,
    );
  },

  splitTimelineItemAtTime: (kind, id, splitTimeSec) => {
    const st = get();
    if (!st.project) return;
    const tl = st.project.timeline;
    const t = Number(splitTimeSec.toFixed(2));
    const MIN_PART_SEC = 0.2;

    if (kind === 'video-audio') {
      const windows = computeClipWindows(tl.videoClips, tl.transitions);
      const win = windows.find((w) => w.clip.id === id);
      if (!win || !win.clip.hasAudio) return;
      const clip = win.clip;
      const speed = Math.min(2.0, Math.max(0.5, clip.speed || 1));
      const leftDur = Number((t - win.timelineStartSec).toFixed(2));
      const rightDur = Number((win.timelineEndSec - t).toFixed(2));
      if (leftDur < MIN_PART_SEC || rightDur < MIN_PART_SEC) {
        st.setToast('오디오의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      const splitSourceSec = Number(
        Math.min(clip.sourceDurationSec, clip.trimStartSec + leftDur * speed).toFixed(2),
      );
      const baseAudio: Omit<AudioClip, 'id' | 'startSec' | 'trimStartSec' | 'trimEndSec' | 'fadeInSec' | 'fadeOutSec'> = {
        track: 'video',
        sceneId: clip.sceneId,
        name: clip.name,
        filePath: clip.filePath,
        sourceDurationSec: clip.sourceDurationSec,
        volume: clip.muted ? 0 : clip.volume,
        loop: false,
        speed: speed !== 1 ? speed : undefined,
      };
      const first: AudioClip = {
        ...baseAudio,
        id: uuidv4(),
        startSec: Number(win.timelineStartSec.toFixed(2)),
        trimStartSec: clip.trimStartSec,
        trimEndSec: splitSourceSec,
        fadeInSec: clip.fadeInSec ?? 0,
        fadeOutSec: 0,
      };
      const second: AudioClip = {
        ...baseAudio,
        id: uuidv4(),
        startSec: t,
        trimStartSec: splitSourceSec,
        trimEndSec: clip.trimEndSec,
        fadeInSec: 0,
        fadeOutSec: clip.fadeOutSec ?? 0,
      };
      st.updateProject(
        (p) => ({
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: p.timeline.videoClips.map((c) =>
              c.id === id ? { ...c, hasAudio: false, muted: true } : c,
            ),
            audioClips: [...p.timeline.audioClips, first, second],
          },
        }),
        true,
      );
      st.selectAudio(first.id);
      return;
    }

    if (kind === 'video') {
      const res = splitVideoClip(tl.videoClips, tl.transitions, id, t, uuidv4);
      if (!res.didSplit) {
        st.setToast('클립의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      st.updateProject(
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
      return;
    }

    if (kind === 'pip') {
      const list = tl.pipClips ?? [];
      const idx = list.findIndex((p) => p.id === id);
      if (idx < 0) return;
      const pip = list[idx];
      const leftDur = Number((t - pip.startSec).toFixed(2));
      const rightDur = Number((pip.startSec + pip.durationSec - t).toFixed(2));
      if (leftDur < MIN_PART_SEC || rightDur < MIN_PART_SEC) {
        st.setToast('클립의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      const leftTrimEnd =
        pip.kind === 'video'
          ? Number(Math.min(pip.sourceDurationSec, pip.trimStartSec + leftDur).toFixed(2))
          : pip.trimEndSec;
      const first: PipClip = {
        ...pip,
        durationSec: leftDur,
        trimEndSec: leftTrimEnd,
        fadeOutSec: 0,
      };
      const second: PipClip = {
        ...pip,
        id: uuidv4(),
        startSec: t,
        durationSec: rightDur,
        trimStartSec: pip.kind === 'video' ? leftTrimEnd : pip.trimStartSec,
        fadeInSec: 0,
      };
      const next = [...list];
      next.splice(idx, 1, first, second);
      st.updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, pipClips: next },
        }),
        true,
      );
      return;
    }

    if (kind === 'audio') {
      const idx = tl.audioClips.findIndex((a) => a.id === id);
      if (idx < 0) return;
      const ac = tl.audioClips[idx];
      const speed = Math.min(2.0, Math.max(0.5, ac.speed || 1));
      const visDur =
        ac.loop && ac.durationSec && ac.durationSec > 0
          ? ac.durationSec
          : Math.max(0.2, (ac.trimEndSec - ac.trimStartSec) / speed);
      const leftDur = Number((t - ac.startSec).toFixed(2));
      const rightDur = Number((ac.startSec + visDur - t).toFixed(2));
      if (leftDur < MIN_PART_SEC || rightDur < MIN_PART_SEC) {
        st.setToast('오디오의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      const splitSourceSec = Number(
        Math.min(ac.sourceDurationSec, ac.trimStartSec + leftDur * speed).toFixed(2),
      );
      const first: AudioClip = ac.loop
        ? { ...ac, durationSec: leftDur, fadeOutSec: 0 }
        : {
            ...ac,
            trimEndSec: splitSourceSec,
            fadeOutSec: 0,
          };
      const second: AudioClip = ac.loop
        ? { ...ac, id: uuidv4(), startSec: t, durationSec: rightDur, fadeInSec: 0 }
        : {
            ...ac,
            id: uuidv4(),
            startSec: t,
            trimStartSec: splitSourceSec,
            fadeInSec: 0,
          };
      const next = [...tl.audioClips];
      next.splice(idx, 1, first, second);
      st.updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, audioClips: next },
        }),
        true,
      );
      return;
    }

    if (kind === 'subtitle') {
      const idx = tl.subtitles.findIndex((s) => s.id === id);
      if (idx < 0) return;
      const sub = tl.subtitles[idx];
      const leftDur = Number((t - sub.startSec).toFixed(2));
      const rightDur = Number((sub.endSec - t).toFixed(2));
      if (leftDur < MIN_PART_SEC || rightDur < MIN_PART_SEC) {
        st.setToast('자막의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      const leftWords = sub.words.filter((w) => (w.startSec + w.endSec) / 2 < t);
      const rightWords = sub.words.filter((w) => (w.startSec + w.endSec) / 2 >= t);
      const first: SubtitleSegment = {
        ...sub,
        endSec: t,
        words: leftWords,
        text: leftWords.length > 0 ? leftWords.map((w) => w.word).join(' ') : sub.text,
        fadeOutSec: 0,
      };
      const second: SubtitleSegment = {
        ...sub,
        id: uuidv4(),
        startSec: t,
        words: rightWords,
        text: rightWords.length > 0 ? rightWords.map((w) => w.word).join(' ') : sub.text,
        fadeInSec: 0,
      };
      const next = [...tl.subtitles];
      next.splice(idx, 1, first, second);
      st.updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, subtitles: next },
        }),
        true,
      );
      return;
    }

    if (kind === 'text') {
      const idx = tl.textOverlays.findIndex((o) => o.id === id);
      if (idx < 0) return;
      const txt = tl.textOverlays[idx];
      const leftDur = Number((t - txt.startSec).toFixed(2));
      const rightDur = Number((txt.endSec - t).toFixed(2));
      if (leftDur < MIN_PART_SEC || rightDur < MIN_PART_SEC) {
        st.setToast('텍스트의 시작/끝에 너무 가까워 분할할 수 없습니다.');
        return;
      }
      const first: TextOverlay = { ...txt, endSec: t, fadeOutSec: 0 };
      const second: TextOverlay = { ...txt, id: uuidv4(), startSec: t, fadeInSec: 0 };
      const next = [...tl.textOverlays];
      next.splice(idx, 1, first, second);
      st.updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, textOverlays: next },
        }),
        true,
      );
    }
  },

  trimSelectedTimelineItemAtPlayhead: (side) => {
    const initialSt = get();
    if (!initialSt.project) return;
    if (initialSt.selectedVideoAudioClipId) {
      const detached = initialSt.detachVideoAudioClip(initialSt.selectedVideoAudioClipId, true);
      if (!detached) return;
    }
    const st = get();
    if (!st.project) return;
    let clipIds =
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
      const windows = computeClipWindows(
        st.project.timeline.videoClips,
        st.project.timeline.transitions,
      );
      const underPlayhead = windows.find(
        (w) => st.currentTimeSec > w.timelineStartSec && st.currentTimeSec < w.timelineEndSec,
      );
      if (underPlayhead) {
        clipIds = [underPlayhead.clip.id];
      } else {
        st.setToast('재생 헤드가 자를 클립 범위 안에 있어야 합니다.');
        return;
      }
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
      const nextSubtitles = syncLinkedSubtitlesForClipWindows(
        p.timeline.subtitles,
        p.timeline.videoClips,
        p.timeline.transitions,
        res.clips,
        res.transitions,
      );
      return {
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: res.clips,
          transitions: res.transitions,
          subtitles: nextSubtitles,
        },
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
      const nextSubtitles =
        track === 'video'
          ? syncLinkedSubtitlesForClipWindows(
              res.timeline.subtitles,
              p.timeline.videoClips,
              p.timeline.transitions,
              res.timeline.videoClips,
              res.timeline.transitions,
            )
          : res.timeline.subtitles;
      return {
        ...p,
        timeline: {
          ...res.timeline,
          subtitles: nextSubtitles,
        },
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
    const pipIds = new Set(
      st.selectedPipIds.length > 0
        ? st.selectedPipIds
        : st.selectedPipId
          ? [st.selectedPipId]
          : [],
    );
    const totalDeleted =
      clipIds.size + pipIds.size + audioIds.size + subtitleIds.size + textIds.size;
    if (totalDeleted === 0) {
      if (st.selectedVideoAudioClipId) {
        const targetClipId = st.selectedVideoAudioClipId;
        get().updateProject(
          (p) => ({
            ...p,
            timeline: {
              ...p.timeline,
              videoClips: p.timeline.videoClips.map((c) =>
                c.id === targetClipId ? { ...c, hasAudio: false, muted: true } : c,
              ),
            },
          }),
          true,
        );
        get().clearSelection();
        get().setToast('영상 A1 오디오를 삭제했습니다.');
        return;
      }
      if (st.selectedGap) {
        st.deleteTimelineGap(st.selectedGap.track, st.selectedGap.anchorId);
        return;
      }
      if (st.selectedAiDisclosure && st.selectedAiDisclosureSpanId) {
        st.deleteAiDisclosureSpan(st.selectedAiDisclosureSpanId);
      }
      return;
    }

    get().updateProject((p) => {
      const videoRes =
        clipIds.size > 0
          ? rippleDeleteVideoClips(p.timeline.videoClips, p.timeline.transitions, clipIds)
          : { clips: p.timeline.videoClips, transitions: p.timeline.transitions };
      const filteredSubtitles =
        subtitleIds.size > 0
          ? p.timeline.subtitles.filter((s) => !subtitleIds.has(s.id))
          : p.timeline.subtitles;
      const syncedSubtitles =
        clipIds.size > 0
          ? syncLinkedSubtitlesForClipWindows(
              filteredSubtitles,
              p.timeline.videoClips,
              p.timeline.transitions,
              videoRes.clips,
              videoRes.transitions,
            )
          : filteredSubtitles;
      return {
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: videoRes.clips,
          pipClips:
            pipIds.size > 0
              ? (p.timeline.pipClips ?? []).filter((c) => !pipIds.has(c.id))
              : p.timeline.pipClips,
          transitions: videoRes.transitions,
          audioClips:
            audioIds.size > 0
              ? p.timeline.audioClips.filter((a) => !audioIds.has(a.id))
              : p.timeline.audioClips,
          subtitles: syncedSubtitles,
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

  duplicateTimelineItemForDrag: (kind, id) => {
    const project = get().project;
    if (!project) return null;
    const tl = project.timeline;
    const newId = uuidv4();

    if (kind === 'video') {
      const idx = tl.videoClips.findIndex((c) => c.id === id);
      if (idx === -1) return null;
      const copy: VideoClip = {
        ...tl.videoClips[idx],
        id: newId,
      };
      get().updateProject((p) => {
        const nextClips = [...p.timeline.videoClips];
        nextClips.splice(idx + 1, 0, copy);
        return { ...p, timeline: { ...p.timeline, videoClips: nextClips } };
      }, true);
      set({
        selectedClipId: copy.id,
        selectedClipIds: [copy.id],
        selectedAudioId: null,
        selectedAudioIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        selectedTextId: null,
        selectedTextIds: [],
        selectedPipId: null,
        selectedPipIds: [],
        selectedVideoAudioClipId: null,
        selectedAiDisclosure: false,
      });
      return copy.id;
    }

    if (kind === 'pip') {
      const orig = (tl.pipClips ?? []).find((c) => c.id === id);
      if (!orig) return null;
      const copy: PipClip = { ...orig, id: newId };
      get().updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, pipClips: [...(p.timeline.pipClips ?? []), copy] },
        }),
        true,
      );
      get().selectPip(copy.id);
      return copy.id;
    }

    if (kind === 'audio') {
      const orig = tl.audioClips.find((c) => c.id === id);
      if (!orig) return null;
      const copy: AudioClip = { ...orig, id: newId };
      get().updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, audioClips: [...p.timeline.audioClips, copy] },
        }),
        true,
      );
      get().selectAudio(copy.id);
      return copy.id;
    }

    if (kind === 'subtitle') {
      const orig = tl.subtitles.find((s) => s.id === id);
      if (!orig) return null;
      const copy: SubtitleSegment = {
        ...orig,
        id: newId,
        sourceClipId: undefined,
        words: (orig.words ?? []).map((w) => ({ ...w })),
      };
      get().updateProject(
        (p) => ({
          ...p,
          timeline: { ...p.timeline, subtitles: [...p.timeline.subtitles, copy] },
        }),
        true,
      );
      get().selectSubtitle(copy.id);
      return copy.id;
    }

    const orig = tl.textOverlays.find((t) => t.id === id);
    if (!orig) return null;
    const copy: TextOverlay = { ...orig, id: newId };
    get().updateProject(
      (p) => ({
        ...p,
        timeline: { ...p.timeline, textOverlays: [...p.timeline.textOverlays, copy] },
      }),
      true,
    );
    get().selectText(copy.id);
    return copy.id;
  },

  moveVideoClipToTime: (clipId, targetStartSec, recordUndo = true) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          videoClips: placeVideoClipAtTime(
            p.timeline.videoClips,
            p.timeline.transitions,
            clipId,
            targetStartSec,
          ),
        },
      }),
      recordUndo,
    );
  },

  reorderClips: (fromIndex, toIndex) => {
    get().updateProject(
      (p) => {
        const nextVideoClips = reorderVideoClip(p.timeline.videoClips, fromIndex, toIndex);
        const nextSubtitles = syncLinkedSubtitlesForClipWindows(
          p.timeline.subtitles,
          p.timeline.videoClips,
          p.timeline.transitions,
          nextVideoClips,
          p.timeline.transitions,
        );
        return {
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: nextVideoClips,
            subtitles: nextSubtitles,
          },
        };
      },
      true,
    );
  },

  reorderSelectedClips: (targetIndex) => {
    const selectedIds = get().selectedClipIds;
    if (selectedIds.length === 0) return;
    get().updateProject(
      (p) => {
        const nextVideoClips = reorderVideoClipsGroup(
          p.timeline.videoClips,
          selectedIds,
          targetIndex,
        );
        const nextSubtitles = syncLinkedSubtitlesForClipWindows(
          p.timeline.subtitles,
          p.timeline.videoClips,
          p.timeline.transitions,
          nextVideoClips,
          p.timeline.transitions,
        );
        return {
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: nextVideoClips,
            subtitles: nextSubtitles,
          },
        };
      },
      true,
    );
  },

  updateClip: (clipId, patch, recordUndo = true, options) => {
    const ripple = options?.ripple !== false;
    get().updateProject(
      (p) => {
        const nextVideoClips = ripple
          ? updateVideoClipWithRipple(
              p.timeline.videoClips,
              p.timeline.transitions,
              clipId,
              patch,
            )
          : updateVideoClipWithoutRipple(
              p.timeline.videoClips,
              p.timeline.transitions,
              clipId,
              patch,
            );
        const nextSubtitles = syncSubtitlesForVideoClipUpdate(
          p.timeline.subtitles,
          p.timeline.videoClips,
          nextVideoClips,
          p.timeline.transitions,
          clipId,
          ripple,
        );
        return {
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: nextVideoClips,
            subtitles: nextSubtitles,
          },
        };
      },
      recordUndo,
    );
  },

  setImageClipMotion: async (clipId, motion) => {
    const { project, updatingImageMotionClipId, setToast, updateProject } = get();
    if (!project || updatingImageMotionClipId) return false;
    const targetClip = project.timeline.videoClips.find((c) => c.id === clipId);
    if (!targetClip || !targetClip.sourceImagePath) {
      setToast('원본 이미지 정보가 없는 클립입니다.');
      return false;
    }
    if ((targetClip.imageMotion ?? 'none') === motion) return true;
    set({ updatingImageMotionClipId: clipId });
    try {
      const safeFile = `img_clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`;
      const converted = await window.flowcut.convertImageToVideo({
        projectId: project.id,
        imagePath: targetClip.sourceImagePath,
        durationSec: Math.max(2, targetClip.sourceDurationSec || 5),
        format: project.format,
        motion,
        filename: safeFile,
      });
      updateProject(
        (p) => ({
          ...p,
          timeline: {
            ...p.timeline,
            videoClips: p.timeline.videoClips.map((c) =>
              c.id === clipId
                ? { ...c, filePath: converted.filePath, imageMotion: motion }
                : c,
            ),
          },
        }),
        true,
      );
      const labels: Record<ImageClipMotion, string> = {
        none: '정지 (모션 없음)',
        'zoom-in': '줌 인',
        'zoom-out': '줌 아웃',
        'pan-left': '왼쪽 패닝',
        'pan-right': '오른쪽 패닝',
      };
      setToast(`이미지 모션을 '${labels[motion]}'(으)로 적용했습니다.`);
      return true;
    } catch (err) {
      setToast(
        `이미지 모션 적용 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    } finally {
      set({ updatingImageMotionClipId: null });
    }
  },

  setTransition: (afterClipId, type, durationSec = 1) => {
    get().updateProject((p) => {
      const nextTimeline = applyVideoTransitionWithRipple(
        p.timeline,
        afterClipId,
        type,
        durationSec,
        uuidv4(),
      );
      return { ...p, timeline: nextTimeline };
    }, true);
  },

  addAudioClip: (clip, options) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: { ...p.timeline, audioClips: [...p.timeline.audioClips, clip] },
      }),
      true,
    );
    if (options?.select !== false) {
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
    }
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

  applyCustomSubtitleStyle: (style) => {
    get().updateProject(
      (p) => {
        const nextOverride: SubtitleStyleOverride = {
          ...style.styleOverride,
          ...(style.fontFamily ? { fontFamily: style.fontFamily } : {}),
        };
        return {
          ...p,
          timeline: {
            ...p.timeline,
            defaultSubtitlePreset: style.basePresetId,
            defaultSubtitleFontFamily: style.fontFamily ?? p.timeline.defaultSubtitleFontFamily,
            defaultSubtitleStyle: nextOverride,
            subtitles: p.timeline.subtitles.map((s) => ({
              ...s,
              presetId: style.basePresetId,
              styleOverride: { ...nextOverride },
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

  addPipClip: (clip, options) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          pipClips: [...(p.timeline.pipClips ?? []), clip],
        },
      }),
      true,
    );
    if (options?.select !== false) {
      get().selectPip(clip.id);
    }
  },

  updatePipClip: (id, patch, recordUndo = false) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          pipClips: (p.timeline.pipClips ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
        },
      }),
      recordUndo,
    );
  },

  deletePipClip: (id) => {
    get().updateProject(
      (p) => ({
        ...p,
        timeline: {
          ...p.timeline,
          pipClips: (p.timeline.pipClips ?? []).filter((c) => c.id !== id),
        },
      }),
      true,
    );
    if (get().selectedPipId === id) {
      set({ selectedPipId: null, selectedPipIds: [] });
    }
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
      selectedPipId: null,
      selectedPipIds: [],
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

  duplicateAiDisclosureSpan: (sourceSpanId) => {
    const project = get().project;
    if (!project) return null;
    const current = resolveAiDisclosure(project.timeline);
    const spans = getAiDisclosureSpans(current);
    const src = spans.find((s) => s.id === sourceSpanId) ?? spans[0];
    if (!src) return null;
    const newId = uuidv4();
    const newSpan = {
      id: newId,
      startSec: src.startSec,
      durationSec: src.durationSec,
    };
    get().updateProject((p) => {
      const cur = resolveAiDisclosure(p.timeline);
      const nextExtra = [...(cur.extraSpans ?? []), newSpan];
      return {
        ...p,
        timeline: {
          ...p.timeline,
          aiDisclosure: {
            ...cur,
            enabled: true,
            extraSpans: nextExtra,
          },
        },
      };
    }, true);
    get().selectAiDisclosure(true, newId);
    return newId;
  },

  updateAiDisclosureSpan: (spanId, patch, recordUndo = true) => {
    if (spanId === 'primary') {
      get().updateAiDisclosure(patch, recordUndo);
      return;
    }
    get().updateProject((p) => {
      const current = resolveAiDisclosure(p.timeline);
      const nextExtra = (current.extraSpans ?? []).map((s) => {
        if (s.id !== spanId) return s;
        const nextStart =
          patch.startSec !== undefined
            ? Math.max(0, Number(patch.startSec.toFixed(2)))
            : s.startSec;
        const nextDur =
          patch.durationSec !== undefined
            ? Math.max(0.5, Number(patch.durationSec.toFixed(2)))
            : s.durationSec;
        return { ...s, startSec: nextStart, durationSec: nextDur };
      });
      return {
        ...p,
        timeline: {
          ...p.timeline,
          aiDisclosure: {
            ...current,
            extraSpans: nextExtra,
          },
        },
      };
    }, recordUndo);
  },

  deleteAiDisclosureSpan: (spanId) => {
    const project = get().project;
    if (!project) return;
    const current = resolveAiDisclosure(project.timeline);
    const extra = current.extraSpans ?? [];
    if (spanId !== 'primary') {
      get().updateProject((p) => {
        const cur = resolveAiDisclosure(p.timeline);
        const filtered = (cur.extraSpans ?? []).filter((s) => s.id !== spanId);
        return {
          ...p,
          timeline: {
            ...p.timeline,
            aiDisclosure: {
              ...cur,
              extraSpans: filtered.length > 0 ? filtered : undefined,
            },
          },
        };
      }, true);
      set({ selectedAiDisclosure: false, selectedAiDisclosureSpanId: null });
      return;
    }
    if (extra.length > 0) {
      const [promoted, ...rest] = extra;
      get().updateProject((p) => {
        const cur = resolveAiDisclosure(p.timeline);
        return {
          ...p,
          timeline: {
            ...p.timeline,
            aiDisclosure: {
              ...cur,
              startSec: promoted.startSec,
              durationSec: promoted.durationSec,
              extraSpans: rest.length > 0 ? rest : undefined,
            },
          },
        };
      }, true);
      set({ selectedAiDisclosure: false, selectedAiDisclosureSpanId: null });
      return;
    }
    get().updateAiDisclosure({ enabled: false }, true);
    set({ selectedAiDisclosure: false, selectedAiDisclosureSpanId: null });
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
      if (
        (ev.stage === 'characters' || ev.stage === 'scenes' || ev.stage === 'videos') &&
        ev.status === 'completed'
      ) {
        get().syncProjectMediaSources();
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
    const windows = computeClipWindows(project.timeline.videoClips, project.timeline.transitions);
    const playback = resolvePreviewPlaybackState(windows, project.timeline.transitions, currentTimeSec);
    const targetWin =
      playback.activeWindow ??
      (windows.length > 0
        ? currentTimeSec <= windows[0].timelineStartSec
          ? windows[0]
          : windows[windows.length - 1]
        : null);
    if (!targetWin) {
      setToast('캡처할 영상 클립이 타임라인에 없습니다.');
      return false;
    }
    set({ capturingThumbnailFrame: true });
    try {
      const fps = project.timeline.fps || 30;
      const speed = Math.min(4.0, Math.max(0.25, targetWin.clip.speed || 1));
      const exactSourceSec = resolveRightOfPlayheadSourceTime(
        targetWin.clip.trimStartSec,
        targetWin.clip.trimEndSec,
        Math.max(0, Math.min(targetWin.effectiveDurationSec, currentTimeSec - targetWin.timelineStartSec)),
        speed,
        fps,
        false,
      );
      const framePath = await window.flowcut.captureFrameForThumbnail({
        projectId: project.id,
        videoPath: targetWin.clip.filePath,
        timeSec: exactSourceSec,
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
  capturePlayheadAsMediaSource: async (options) => {
    const { project, currentTimeSec, setToast, addMediaSources, capturingFrameAsSource } = get();
    if (!project || capturingFrameAsSource) return null;
    const targetSec = options?.timeSec ?? currentTimeSec;
    const windows = computeClipWindows(project.timeline.videoClips, project.timeline.transitions);
    const playback = resolvePreviewPlaybackState(windows, project.timeline.transitions, targetSec);
    const targetWin =
      playback.activeWindow ??
      (windows.length > 0
        ? targetSec <= windows[0].timelineStartSec
          ? windows[0]
          : windows[windows.length - 1]
        : null);
    if (!targetWin) {
      setToast('캡처할 영상 클립이 타임라인에 없습니다.');
      return null;
    }
    set({ capturingFrameAsSource: true });
    try {
      const fps = project.timeline.fps || 30;
      const speed = Math.min(4.0, Math.max(0.25, targetWin.clip.speed || 1));
      const exactSourceSec = resolveRightOfPlayheadSourceTime(
        targetWin.clip.trimStartSec,
        targetWin.clip.trimEndSec,
        Math.max(0, Math.min(targetWin.effectiveDurationSec, targetSec - targetWin.timelineStartSec)),
        speed,
        fps,
        false,
      );
      const framePath = await window.flowcut.captureFrameForThumbnail({
        projectId: project.id,
        videoPath: targetWin.clip.filePath,
        timeSec: exactSourceSec,
      });
      const timeLabel = formatTimecode(targetSec);
      const newSource: MediaSourceItem = {
        id: uuidv4(),
        name: `프레임 캡처 (${timeLabel})`,
        filePath: framePath,
        kind: 'image',
        origin: 'user',
        durationSec: 5,
        createdAt: new Date().toISOString(),
      };
      addMediaSources([newSource]);
      if (!options?.silentToast) {
        setToast(
          `재생헤드(${timeLabel}) 프레임을 사용자 소스에 추가했습니다!`,
        );
      }
      return newSource;
    } catch (err) {
      setToast(
        `프레임 소스 추가 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      set({ capturingFrameAsSource: false });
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

  setDraggingMediaSource: (source) => set({ draggingMediaSource: source }),
  setPreviewFrameDrag: (drag) => set({ previewFrameDrag: drag }),
  setPendingSourcePlacement: (pending) => set({ pendingSourcePlacement: pending }),

  syncProjectMediaSources: () => {
    const project = get().project;
    if (!project) return;
    const existing = project.mediaSources ?? [];
    const dismissed = new Set(project.dismissedSourceKeys ?? []);
    const now = new Date().toISOString();

    // Build authoritative map of current Step-2 / scene-linked AI assets
    type LinkedSpec = Omit<MediaSourceItem, 'id' | 'createdAt'> & { linkedKey: string };
    const activeLinkedSpecs = new Map<string, LinkedSpec>();
    const validSceneIds = new Set(project.plan.scenes.map((sc) => sc.id));
    const validCharIds = new Set(project.plan.characters.map((ch) => ch.id));

    for (const ch of project.plan.characters) {
      if (ch.assetPath) {
        const assetLabel = getConsistencyAssetLabel(getConsistencyAssetCategory(ch));
        activeLinkedSpecs.set(`char:${ch.id}`, {
          name: `${assetLabel}: ${ch.name || '무제'}`,
          origin: 'ai',
          kind: 'image',
          filePath: ch.assetPath,
          linkedKey: `char:${ch.id}`,
        });
      }
    }

    for (const sc of project.plan.scenes) {
      if (sc.imagePath) {
        activeLinkedSpecs.set(`scene-img:${sc.id}`, {
          name: `씬 ${sc.index} 이미지${sc.title ? ` · ${sc.title}` : ''}`,
          origin: 'ai',
          kind: 'image',
          filePath: sc.imagePath,
          linkedKey: `scene-img:${sc.id}`,
        });
      }
      if (sc.clipPath) {
        activeLinkedSpecs.set(`scene-vid:${sc.id}`, {
          name: `씬 ${sc.index} 영상${sc.title ? ` · ${sc.title}` : ''}`,
          origin: 'ai',
          kind: 'video',
          filePath: sc.clipPath,
          durationSec: sc.durationSec || 5,
          hasAudio: true,
          linkedKey: `scene-vid:${sc.id}`,
        });
      }
      if (sc.ttsAudioPath) {
        activeLinkedSpecs.set(`scene-tts:${sc.id}`, {
          name: `씬 ${sc.index} 내레이션${sc.title ? ` · ${sc.title}` : ''}`,
          origin: 'ai',
          kind: 'voice',
          filePath: sc.ttsAudioPath,
          durationSec: sc.ttsDurationSec || sc.durationSec || 4,
          hasAudio: true,
          linkedKey: `scene-tts:${sc.id}`,
        });
      }
    }

    // Track path replacements (oldPath -> newPath) so already-placed timeline clips auto-update
    const pathReplacements = new Map<string, { newPath: string; durationSec?: number }>();
    let mutated = false;

    // 1) Reconcile existing mediaSources against activeLinkedSpecs (update changed paths, remove deleted Step-2 assets)
    const nextSources: MediaSourceItem[] = [];
    const seenKeys = new Set<string>();
    const seenPaths = new Set<string>();

    for (const item of existing) {
      const lk = item.linkedKey;
      if (
        lk &&
        (lk.startsWith('char:') ||
          lk.startsWith('scene-img:') ||
          lk.startsWith('scene-vid:') ||
          lk.startsWith('scene-tts:'))
      ) {
        const spec = activeLinkedSpecs.get(lk);
        if (!spec) {
          // Asset was deleted in Step 2 — remember old path for regeneration replacement
          const refId = lk.slice(lk.indexOf(':') + 1);
          if (
            (lk.startsWith('char:') && validCharIds.has(refId)) ||
            (!lk.startsWith('char:') && validSceneIds.has(refId))
          ) {
            if (item.filePath) {
              deletedLinkedAssetPaths.set(`${project.id}:${lk}`, item.filePath);
            }
          }
          mutated = true;
          continue;
        }
        if (item.filePath !== spec.filePath) {
          if (item.filePath) {
            pathReplacements.set(item.filePath, {
              newPath: spec.filePath,
              durationSec: spec.durationSec,
            });
          }
          mutated = true;
          const updated: MediaSourceItem = {
            ...item,
            filePath: spec.filePath,
            durationSec: spec.durationSec ?? item.durationSec,
          };
          nextSources.push(updated);
          seenKeys.add(lk);
          seenPaths.add(spec.filePath);
          continue;
        }
        seenKeys.add(lk);
        seenPaths.add(item.filePath);
        nextSources.push(item);
        continue;
      }

      if (lk) seenKeys.add(lk);
      seenPaths.add(item.filePath);
      nextSources.push(item);
    }

    const maybeAdd = (item: Omit<MediaSourceItem, 'id' | 'createdAt'>) => {
      if (!item.filePath) return;
      if (item.linkedKey) {
        const prevDeletedPath = deletedLinkedAssetPaths.get(`${project.id}:${item.linkedKey}`);
        if (prevDeletedPath && prevDeletedPath !== item.filePath) {
          pathReplacements.set(prevDeletedPath, {
            newPath: item.filePath,
            durationSec: item.durationSec,
          });
        }
        if (prevDeletedPath) {
          deletedLinkedAssetPaths.delete(`${project.id}:${item.linkedKey}`);
        }
        if (seenKeys.has(item.linkedKey)) return;
        // Never suppress non-voice AI linked assets via dismissedSourceKeys
        if ((item.origin !== 'ai' || item.kind === 'voice') && dismissed.has(item.linkedKey)) return;
      }
      if (seenPaths.has(item.filePath)) return;
      if (item.linkedKey) seenKeys.add(item.linkedKey);
      seenPaths.add(item.filePath);
      mutated = true;
      nextSources.push({
        ...item,
        id: uuidv4(),
        createdAt: now,
      });
    };

    for (const spec of activeLinkedSpecs.values()) {
      maybeAdd(spec);
    }

    if (project.thumbnail.baseImagePath) {
      maybeAdd({
        name: '썸네일 배경 이미지',
        origin: 'ai',
        kind: 'image',
        filePath: project.thumbnail.baseImagePath,
        linkedKey: `thumb:${project.thumbnail.baseImagePath}`,
      });
    }

    for (const vc of project.timeline.videoClips) {
      if (!vc.filePath) continue;
      const isAi = Boolean(vc.sceneId) || /bridge_|scene_|flow_|muse_|veo_/i.test(vc.filePath);
      maybeAdd({
        name: vc.name || '영상 클립',
        origin: isAi ? 'ai' : 'user',
        kind: 'video',
        filePath: vc.filePath,
        durationSec: vc.sourceDurationSec || 5,
        hasAudio: vc.hasAudio,
        linkedKey: `vclip:${vc.id}`,
      });
    }

    for (const ac of project.timeline.audioClips) {
      if (!ac.filePath) continue;
      const isBgm = ac.track === 'bgm';
      const isSfx = ac.track === 'sfx';
      const isAi =
        Boolean(ac.sceneId) ||
        /tts_|bgm_ai|sa3|lyria|gemini/i.test(ac.filePath) ||
        ac.name.includes('AI') ||
        ac.name.includes('내레이션');
      maybeAdd({
        name: ac.name || (isBgm ? '배경음악' : isSfx ? '효과음' : '음성'),
        origin: isAi ? 'ai' : 'user',
        kind: isBgm || isSfx ? 'music' : 'voice',
        filePath: ac.filePath,
        durationSec: ac.sourceDurationSec || 5,
        hasAudio: true,
        linkedKey: `aclip:${ac.id}`,
      });
    }

    if (!mutated && pathReplacements.size === 0 && project.mediaSources) return;

    get().updateProject(
      (p) => {
        let nextVideoClips = p.timeline.videoClips;
        let nextPipClips = p.timeline.pipClips ?? [];
        if (pathReplacements.size > 0) {
          nextVideoClips = p.timeline.videoClips.map((vc) => {
            const rep = pathReplacements.get(vc.filePath);
            if (!rep) return vc;
            const nextDur = rep.durationSec || vc.sourceDurationSec || 5;
            return {
              ...vc,
              filePath: rep.newPath,
              sourceDurationSec: nextDur,
              trimEndSec: Math.min(nextDur, Math.max(0.5, vc.trimEndSec || nextDur)),
            };
          });
          nextPipClips = (p.timeline.pipClips ?? []).map((pc) => {
            const rep = pathReplacements.get(pc.filePath);
            if (!rep) return pc;
            return {
              ...pc,
              filePath: rep.newPath,
            };
          });
        }
        return {
          ...p,
          mediaSources: nextSources,
          timeline: {
            ...p.timeline,
            videoClips: nextVideoClips,
            pipClips: nextPipClips,
          },
        };
      },
      false,
    );
  },

  addMediaSources: (items) => {
    if (items.length === 0) return;
    get().updateProject(
      (p) => ({
        ...p,
        mediaSources: [...items, ...(p.mediaSources ?? [])],
      }),
      true,
    );
  },

  updateMediaSourceFile: (id, patch) => {
    get().updateProject(
      (p) => {
        const prevItem = (p.mediaSources ?? []).find((s) => s.id === id);
        const oldPath = prevItem?.filePath;
        const nextSources = (p.mediaSources ?? []).map((s) =>
          s.id === id
            ? {
                ...s,
                filePath: patch.filePath,
                vectorSvgPath: patch.vectorSvgPath ?? s.vectorSvgPath,
                isVector: patch.isVector ?? s.isVector,
              }
            : s,
        );
        const nextVideoClips =
          oldPath && oldPath !== patch.filePath
            ? p.timeline.videoClips.map((vc) =>
                vc.filePath === oldPath ? { ...vc, filePath: patch.filePath } : vc,
              )
            : p.timeline.videoClips;
        const nextPipClips =
          oldPath && oldPath !== patch.filePath
            ? (p.timeline.pipClips ?? []).map((pc) =>
                pc.filePath === oldPath ? { ...pc, filePath: patch.filePath } : pc,
              )
            : p.timeline.pipClips;
        return {
          ...p,
          mediaSources: nextSources,
          timeline: {
            ...p.timeline,
            videoClips: nextVideoClips,
            pipClips: nextPipClips,
          },
        };
      },
      true,
    );
  },

  renameMediaSource: (id, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    get().updateProject(
      (p) => ({
        ...p,
        mediaSources: (p.mediaSources ?? []).map((s) =>
          s.id === id ? { ...s, name: trimmed } : s,
        ),
      }),
      true,
    );
  },

  deleteMediaSources: (ids) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    get().updateProject(
      (p) => {
        const current = p.mediaSources ?? [];
        // Allow deleting user sources and AI voice/TTS sources from Source Panel
        const removable = new Set(
          current
            .filter((s) => idSet.has(s.id) && (s.origin !== 'ai' || s.kind === 'voice'))
            .map((s) => s.id),
        );
        if (removable.size === 0) return p;
        const removedKeys = current
          .filter((s) => removable.has(s.id) && s.linkedKey)
          .map((s) => s.linkedKey!);
        const nextDismissed = Array.from(
          new Set([...(p.dismissedSourceKeys ?? []), ...removedKeys]),
        );
        return {
          ...p,
          mediaSources: current.filter((s) => !removable.has(s.id)),
          dismissedSourceKeys: nextDismissed,
        };
      },
      true,
    );
  },

  placeMediaSourceOnTimeline: async (source, targetTimeSec, options) => {
    const state = get();
    const project = state.project;
    if (!project) return 'failed';

    const targetTrack = options?.targetTrackOverride ?? getTargetTrackForSourceKind(source.kind);
    const safeTime = Math.max(0, Number(targetTimeSec.toFixed(2)));
    const estimatedDur =
      source.durationSec && source.durationSec > 0
        ? source.durationSec
        : source.kind === 'image'
          ? 5
          : source.kind === 'music'
            ? 30
            : 5;

    if (!options?.skipOverlapCheck && !options?.rippleInsert) {
      const overlaps = findOverlappingTrackItems(
        project.timeline,
        targetTrack,
        safeTime,
        estimatedDur,
      );
      if (overlaps.length > 0) {
        set({
          pendingSourcePlacement: {
            source,
            targetTimeSec: safeTime,
            targetTrack,
            overlaps,
          },
        });
        return 'needs_confirm';
      }
    }

    set({ placingMediaSourceId: source.id, pendingSourcePlacement: null });
    try {
      if (targetTrack === 'pip' && (source.kind === 'image' || source.kind === 'video')) {
        let dur = estimatedDur;
        if (source.kind === 'video' && (!source.durationSec || source.durationSec <= 0)) {
          try {
            const meta = await window.flowcut.inspectMedia(source.filePath);
            if (meta.durationSec && meta.durationSec > 0) dur = meta.durationSec;
          } catch {
            // keep estimatedDur
          }
        }
        const newPip: PipClip = {
          id: uuidv4(),
          name: source.name,
          kind: source.kind,
          filePath: source.filePath,
          startSec: safeTime,
          durationSec: dur,
          sourceDurationSec: dur,
          trimStartSec: 0,
          trimEndSec: dur,
          xPercent: options?.pipPosition
            ? Math.max(5, Math.min(95, Number(options.pipPosition.xPercent.toFixed(1))))
            : 76,
          yPercent: options?.pipPosition
            ? Math.max(5, Math.min(95, Number(options.pipPosition.yPercent.toFixed(1))))
            : 24,
          widthPercent: 32,
          opacity: 1,
          borderRadius: 12,
          borderEnabled: false,
          borderColor: '#FFFFFF',
          borderWidth: 4,
          rotation: 0,
          volume: 1,
          muted: source.kind === 'video',
          hasAudio: source.kind === 'video' ? Boolean(source.hasAudio) : false,
          fadeInSec: 0,
          fadeOutSec: 0,
        };
        if (options?.rippleInsert) {
          get().updateProject(
            (p) => {
              const roomed = rippleMakeRoomAtTime(p.timeline, safeTime, dur, uuidv4);
              return {
                ...p,
                timeline: {
                  ...roomed,
                  pipClips: [...(roomed.pipClips ?? []), newPip],
                },
              };
            },
            true,
          );
          get().setToast(
            `'${source.name}'을(를) V2 PIP(${formatTimecode(safeTime)})에 끼워 넣었습니다.`,
          );
          return 'placed';
        }
        get().addPipClip(newPip, { select: false });
        get().setToast(
          `'${source.name}'을(를) V2 PIP(${formatTimecode(safeTime)})에 배치했습니다.`,
        );
        return 'placed';
      }

      if (source.kind === 'image' || source.kind === 'video') {
        let clipFilePath = source.filePath;
        let clipDur = estimatedDur;
        let hasAudio = Boolean(source.hasAudio);

        if (source.kind === 'image') {
          const safeFile = `img_clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`;
          const converted = await window.flowcut.convertImageToVideo({
            projectId: project.id,
            imagePath: source.filePath,
            durationSec: estimatedDur,
            format: project.format,
            motion: 'none',
            filename: safeFile,
          });
          clipFilePath = converted.filePath;
          clipDur = converted.durationSec || estimatedDur;
          hasAudio = false;
        } else if (!source.durationSec || source.durationSec <= 0) {
          try {
            const meta = await window.flowcut.inspectMedia(source.filePath);
            if (meta.durationSec && meta.durationSec > 0) clipDur = meta.durationSec;
          } catch {
            // keep estimatedDur
          }
        }

        const newClipId = uuidv4();
        const newClip: VideoClip = {
          id: newClipId,
          name: source.name,
          filePath: clipFilePath,
          ...(source.kind === 'image'
            ? { sourceImagePath: source.filePath, imageMotion: 'none' as const }
            : {}),
          sourceDurationSec: clipDur,
          trimStartSec: 0,
          trimEndSec: clipDur,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio,
        };

        get().updateProject(
          (p) => {
            const baseTimeline = options?.rippleInsert
              ? rippleMakeRoomAtTime(p.timeline, safeTime, clipDur, uuidv4)
              : p.timeline;
            const nextVideoClips = insertVideoClipAtTime(baseTimeline, newClip, safeTime);
            const nextSubtitles = syncLinkedSubtitlesForClipWindows(
              baseTimeline.subtitles,
              baseTimeline.videoClips,
              baseTimeline.transitions,
              nextVideoClips,
              baseTimeline.transitions,
            );
            return {
              ...p,
              timeline: {
                ...baseTimeline,
                videoClips: nextVideoClips,
                subtitles: nextSubtitles,
              },
            };
          },
          true,
        );
        get().setToast(
          options?.rippleInsert
            ? `'${source.name}'을(를) ${getTargetTrackLabel(targetTrack)}(${formatTimecode(safeTime)})에 끼워 넣었습니다.`
            : `'${source.name}'을(를) ${getTargetTrackLabel(targetTrack)}(${formatTimecode(safeTime)})에 배치했습니다.`,
        );
        return 'placed';
      }

      // Audio: voice -> A2 (tts), music -> A3 (bgm)
      let audioDur = estimatedDur;
      if (!source.durationSec || source.durationSec <= 0) {
        try {
          const meta = await window.flowcut.inspectMedia(source.filePath);
          if (meta.durationSec && meta.durationSec > 0) audioDur = meta.durationSec;
        } catch {
          // keep estimatedDur
        }
      }

      const newAudioId = uuidv4();
      const isBgm = targetTrack === 'bgm';
      const isSfx = targetTrack === 'sfx';
      const newAudioClip: AudioClip = {
        id: newAudioId,
        track: isBgm ? 'bgm' : isSfx ? 'sfx' : 'tts',
        name: source.name,
        filePath: source.filePath,
        sourceDurationSec: audioDur,
        startSec: safeTime,
        trimStartSec: 0,
        trimEndSec: audioDur,
        durationSec: isBgm || isSfx ? audioDur : undefined,
        volume: 1,
        fadeInSec: isBgm ? 0.5 : 0,
        fadeOutSec: isBgm ? 1.0 : 0,
        loop: false,
      };
      if (options?.rippleInsert) {
        get().updateProject(
          (p) => {
            const roomed = rippleMakeRoomAtTime(p.timeline, safeTime, audioDur, uuidv4);
            return {
              ...p,
              timeline: {
                ...roomed,
                audioClips: [...roomed.audioClips, newAudioClip],
              },
            };
          },
          true,
        );
      } else {
        get().addAudioClip(newAudioClip, { select: false });
      }
      get().setToast(
        options?.rippleInsert
          ? `'${source.name}'을(를) ${getTargetTrackLabel(targetTrack)}(${formatTimecode(safeTime)})에 끼워 넣었습니다.`
          : `'${source.name}'을(를) ${getTargetTrackLabel(targetTrack)}(${formatTimecode(safeTime)})에 배치했습니다.`,
      );
      return 'placed';
    } catch (err) {
      get().setToast(
        `소스 배치 실패: ${err instanceof Error ? err.message : String(err)}`,
      );
      return 'failed';
    } finally {
      set({ placingMediaSourceId: null });
    }
  },
}));
