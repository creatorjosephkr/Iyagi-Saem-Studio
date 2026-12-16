import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../src/main/projectStore';
import {
  alignWordsToSpeechIntervals,
  applyVideoTransitionWithRipple,
  buildBridgeTransitionPrompt,
  buildOverlayFrameSpans,
  buildSmoothConnectionPatch,
  buildSubtitlesFromPlan,
  buildSubtitlesFromWords,
  computeAiDisclosureAnimTransform,
  computeAlignedSceneTtsStarts,
  computeClipWindows,
  computeFadeAlpha,
  computeFitToViewZoom,
  computeOverlayFrameKey,
  computeSpanTrackGaps,
  computeThumbnailCharScales,
  computeThumbnailLayerCenterY,
  computeTimelineTrackLayout,
  computeTotalTimelineDuration,
  computeTotalVideoDuration,
  computeVideoTimelineGaps,
  deleteTimelineTrackGap,
  deleteVideoTimelineGap,
  detectSpeechIntervalsFromPcm,
  finalizeClipSubtitles,
  findActiveAiDisclosureSpan,
  findAdjacentClipBoundary,
  fitVideoClipToNarrationDuration,
  formatRgbaColor,
  getActiveAudioVolumeFactor,
  getAiDisclosureSpans,
  getAudioClipTimelineDuration,
  getSelectedTimelineItemsBounds,
  getTimelineAllTrackBoundaries,
  getTimelineClipBoundaries,
  mergeSubtitleWithPrevious,
  normalizeMarqueeRect,
  parseRgbaColor,
  placeVideoClipAtTime,
  rectsIntersect,
  relinkSubtitlesAfterVideoSplit,
  reorderVideoClip,
  reorderVideoClipsGroup,
  resolveAiDisclosure,
  resolvePreviewPlaybackState,
  resolveRightOfPlayheadSourceTime,
  resolveTextOverlayStyle,
  resolveVideoSourceFrameAtTimelineTime,
  rippleDeleteVideoClip,
  syncLinkedSubtitlesForClipWindows,
  rippleDeleteVideoClips,
  rippleMakeRoomAtTime,
  rippleResizeTimelineItem,
  shiftSelectedTimelineItems,
  snapPlayheadToClipBoundaries,
  snapPreviewOverlayPosition,
  snapTimeToFrameBoundary,
  snapTimelinePoint,
  snapTimelineSpanMove,
  splitSubtitleSegmentAtCursor,
  splitVideoClip,
  stepTimelineByFrames,
  syncSubtitlesForVideoClipUpdate,
  trimSelectedTimelineItemsAtPlayhead,
  updateVideoClipWithRipple,
  updateVideoClipWithoutRipple,
} from '../src/shared/timelineUtils';
import type { TimelineState, TransitionItem, VideoClip } from '../src/shared/types';

function makeClip(id: string, dur: number, speed = 1): VideoClip {
  return {
    id,
    name: id,
    filePath: `/tmp/${id}.mp4`,
    sourceDurationSec: dur,
    trimStartSec: 0,
    trimEndSec: dur,
    speed,
    volume: 1,
    muted: false,
    hasAudio: true,
  };
}

describe('timelineUtils', () => {
  it('computes clip windows and total duration with xfade transitions', () => {
    const c1 = makeClip('c1', 4);
    const c2 = makeClip('c2', 5);
    const transitions: Record<string, TransitionItem> = {
      c1: { id: 't1', afterClipId: 'c1', type: 'fade', durationSec: 0.5 },
    };

    const windows = computeClipWindows([c1, c2], transitions);
    expect(windows).toHaveLength(2);
    expect(windows[0].timelineStartSec).toBe(0);
    expect(windows[0].timelineEndSec).toBe(4);
    expect(windows[1].timelineStartSec).toBe(3.5);
    expect(windows[1].timelineEndSec).toBe(8.5);
    expect(computeTotalVideoDuration([c1, c2], transitions)).toBe(8.5);
  });

  it('splits a video clip at playhead accounting for playback speed and preserves trailing transition', () => {
    const c1 = makeClip('c1', 6, 1.5); // effective duration = 4s
    const c2 = makeClip('c2', 4, 1);
    const transitions: Record<string, TransitionItem> = {
      c1: { id: 't1', afterClipId: 'c1', type: 'slideleft', durationSec: 0.5 },
    };

    let counter = 0;
    const res = splitVideoClip([c1, c2], transitions, 'c1', 2, () => `split_${++counter}`);
    expect(res.didSplit).toBe(true);
    expect(res.clips).toHaveLength(3);
    expect(res.clips[0].trimEndSec).toBe(3); // 2s * 1.5x = 3s in source
    expect(res.clips[1].id).toBe('split_1');
    expect(res.clips[1].trimStartSec).toBe(3);
    expect(res.transitions['c1']).toBeUndefined();
    expect(res.transitions['split_1']?.type).toBe('slideleft');
  });

  it('ripple deletes clip and cleans orphaned transitions', () => {
    const c1 = makeClip('c1', 3);
    const c2 = makeClip('c2', 3);
    const transitions: Record<string, TransitionItem> = {
      c1: { id: 't1', afterClipId: 'c1', type: 'fade', durationSec: 0.5 },
    };
    const res = rippleDeleteVideoClip([c1, c2], transitions, 'c2');
    expect(res.clips).toHaveLength(1);
    expect(res.transitions['c1']).toBeUndefined();
  });

  it('groups word-level timestamps into short Korean subtitle segments for Shorts vs Longform', () => {
    const words = [
      { word: '새벽', startSec: 0.1, endSec: 0.4 },
      { word: '세시마다', startSec: 0.4, endSec: 0.8 },
      { word: '우다다하는', startSec: 0.8, endSec: 1.3 },
      { word: '고양이', startSec: 1.3, endSec: 1.6 },
      { word: '이유를', startSec: 1.6, endSec: 1.9 },
      { word: '알아봅시다!', startSec: 1.9, endSec: 2.3 },
    ];
    let i = 0;
    const shortsSubs = buildSubtitlesFromWords(words, 'shorts', 'shorts-karaoke', () => `s_${++i}`);
    expect(shortsSubs.length).toBeGreaterThanOrEqual(2);
    for (const seg of shortsSubs) {
      expect(seg.text.length).toBeLessThanOrEqual(16);
    }

    const longSubs = buildSubtitlesFromWords(words, 'longform', 'classic-youtube', () => `l_${++i}`);
    expect(longSubs.length).toBeLessThanOrEqual(shortsSubs.length);
  });

  it('breaks Korean subtitles at natural clause boundaries instead of stranding modifiers or determiners', () => {
    let i = 0;
    const makeWords = (tokens: string[], gapAfterIdx?: number) =>
      tokens.map((word, idx) => {
        const extra = gapAfterIdx !== undefined && idx > gapAfterIdx ? 0.3 : 0;
        return {
          word,
          startSec: idx * 0.25 + extra,
          endSec: idx * 0.25 + 0.22 + extra,
        };
      });

    // Should break after connective ending "중요한데", not strand "그" at the end of segment 1
    const detSubs = buildSubtitlesFromWords(
      makeWords(['이건', '진짜', '중요한데', '그', '이유는', '시간이', '없거든요']),
      'shorts',
      'shorts-karaoke',
      () => `d_${++i}`,
    );
    expect(detSubs[0].text.endsWith('그')).toBe(false);
    expect(detSubs[0].text).toBe('이건 진짜 중요한데');

    // Should not leave trailing adverb "정말" or "같이" orphaned at end of segment
    const advSubs = buildSubtitlesFromWords(
      makeWords(['오늘', '날씨가', '정말', '좋으니까', '우리', '같이', '공원에', '갈까요?']),
      'shorts',
      'shorts-karaoke',
      () => `a_${++i}`,
    );
    for (const seg of advSubs) {
      expect(seg.text.endsWith('정말')).toBe(false);
      expect(seg.text.endsWith('같이')).toBe(false);
    }

    // Should keep bound noun / auxiliary "수 있어요" with its preceding verb
    const auxSubs = buildSubtitlesFromWords(
      makeWords(['우리가', '여기서', '바로', '시작할', '수', '있어요']),
      'shorts',
      'shorts-karaoke',
      () => `x_${++i}`,
    );
    expect(auxSubs.some((s) => s.text.startsWith('수 있어요'))).toBe(false);

    // Noticeable 0.3s pause should be preferred as a split boundary
    const pauseSubs = buildSubtitlesFromWords(
      makeWords(['첫번째', '이야기', '두번째', '이야기입니다'], 1),
      'shorts',
      'shorts-karaoke',
      () => `p_${++i}`,
    );
    expect(pauseSubs.map((s) => s.text)).toEqual(['첫번째 이야기', '두번째 이야기입니다']);
  });

  it('builds karaoke subtitles directly from scene narrations without API keys', () => {
    const project = createEmptyProject('Senior Story', 'shorts', 'proj_senior');
    project.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: 'Scene 1',
        narration: '옛날 어느 별빛 마을에 아기 토끼가 살았어요.',
        cameraMovement: 'zoom in',
        durationSec: 5,
        characterIds: [],
        imagePrompt: 'bunny',
        videoPrompt: 'bunny',
        bgmMood: 'warm',
        imageStatus: 'pending',
        videoStatus: 'pending',
      },
    ];
    const clips: VideoClip[] = [
      {
        id: 'vc1',
        sceneId: 'sc1',
        name: 'Clip 1',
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

    let idx = 0;
    const segs = buildSubtitlesFromPlan(
      project.plan,
      clips,
      {},
      'shorts',
      'shorts-karaoke',
      () => `plan_sub_${++idx}`,
    );
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(segs.map((s) => s.text).join(' ')).toContain('별빛 마을에');
    expect(segs[0].words.length).toBeGreaterThan(0);
    expect(segs[segs.length - 1].endSec).toBeLessThanOrEqual(5);
  });

  it('builds a scenario-aware bridge prompt between two scene clips and handles non-scene clips gracefully', () => {
    const project = createEmptyProject('Bridge Test', 'shorts', 'proj_bridge');
    project.plan.summary = '아기 고양이가 부엌에서 쥐를 쫓다 화분을 넘기는 좌충우돌 이야기';
    project.plan.tone = '유쾌하고 역동적인 분위기';
    project.plan.artStyle = 'Pixar-style 3D clay animation';
    project.plan.characters = [
      {
        id: 'ch1',
        name: '망고',
        description: '호기심 많은 치즈 태비 아기 고양이',
        visualPrompt: 'fluffy orange tabby kitten with big green eyes',
        status: 'completed',
      },
    ];
    project.plan.scenes = [
      {
        id: 'sc1',
        index: 1,
        title: '부엌 추격전',
        narration: '망고가 조심스럽게 다가가다가 갑자기 뛰어올랐어요!',
        cameraMovement: 'fast tracking shot',
        durationSec: 5,
        characterIds: ['ch1'],
        imagePrompt: 'kitten crouching in cozy kitchen',
        videoPrompt: 'orange tabby kitten leaping toward tiny mouse across wooden floor',
        bgmMood: 'playful',
        imageStatus: 'completed',
        videoStatus: 'completed',
      },
      {
        id: 'sc2',
        index: 2,
        title: '거실 착지',
        narration: '거실 소파 위로 폴짝 뛰어올라 숨을 골랐죠.',
        cameraMovement: 'smooth dolly in',
        durationSec: 5,
        characterIds: ['ch1'],
        imagePrompt: 'kitten landing on soft sofa cushion',
        videoPrompt: 'kitten landing softly on living room sofa and looking around',
        bgmMood: 'warm',
        imageStatus: 'completed',
        videoStatus: 'completed',
      },
    ];

    const c1: VideoClip = { ...makeClip('vc1', 5), sceneId: 'sc1', name: '씬 1: 부엌 추격전' };
    const customClip: VideoClip = makeClip('vc_custom', 3);
    const c2: VideoClip = { ...makeClip('vc2', 5), sceneId: 'sc2', name: '씬 2: 거실 착지' };

    const directRes = buildBridgeTransitionPrompt({
      plan: project.plan,
      leftClip: c1,
      rightClip: c2,
      allClips: [c1, c2],
    });
    expect(directRes.leftSceneTitle).toContain('부엌 추격전');
    expect(directRes.rightSceneTitle).toContain('거실 착지');
    expect(directRes.prompt).toContain('Pixar-style 3D clay animation');
    expect(directRes.prompt).toContain('망고');
    expect(directRes.prompt).toContain('leaping toward tiny mouse');
    expect(directRes.prompt).toContain('landing softly on living room sofa');
    expect(directRes.koreanSummary).toContain('부엌 추격전');
    expect(directRes.koreanSummary).toContain('거실 착지');

    const neighborRes = buildBridgeTransitionPrompt({
      plan: project.plan,
      leftClip: customClip,
      rightClip: c2,
      allClips: [c1, customClip, c2],
    });
    expect(neighborRes.prompt).toContain('Pixar-style 3D clay animation');
    expect(neighborRes.prompt).toContain('landing softly on living room sofa');
  });

  it('smoothly connects two selected clips across a bridge by trimming frozen edges, adjusting pace, and adding fade seams', () => {
    const left: VideoClip = { ...makeClip('vc1', 8), sceneId: 'sc1', name: '씬 1: 추격' };
    const bridge: VideoClip = { ...makeClip('vc_bridge', 8), name: '연결: 씬 1 → 씬 2' };
    const right: VideoClip = { ...makeClip('vc2', 8), sceneId: 'sc2', name: '씬 2: 착지' };

    let tIdx = 0;
    const patch = buildSmoothConnectionPatch({
      clips: [left, bridge, right],
      transitions: {},
      clipIds: ['vc1', 'vc2'],
      stillByClipId: {
        vc1: { durationSec: 8, leadingStillEndSec: 0, trailingStillStartSec: 7.3 },
        vc_bridge: { durationSec: 8, leadingStillEndSec: 0.2, trailingStillStartSec: 6.7 },
        vc2: { durationSec: 8, leadingStillEndSec: 0.3, trailingStillStartSec: 8 },
      },
      newTransitionIdGenerator: () => `tr_${++tIdx}`,
    });

    expect(patch.errorMessage).toBeUndefined();
    expect(patch.seamsSmoothed).toBe(2);
    expect(patch.trimmedSec).toBeGreaterThan(2);
    expect(patch.clips[0].trimEndSec).toBe(7.3);
    expect(patch.clips[1].trimStartSec).toBeCloseTo(0.28, 2);
    expect(patch.clips[1].trimEndSec).toBeCloseTo(6.62, 2);
    expect(patch.clips[1].speed).toBe(1.4);
    expect(patch.clips[2].trimStartSec).toBe(0.3);
    expect(patch.transitions['vc1']?.type).toBe('fade');
    expect(patch.transitions['vc_bridge']?.type).toBe('fade');
    expect(patch.firstSeamSec).not.toBeNull();
  });

  it('resolves Korean AI disclosure defaults, backward compatibility, RGBA parsing, and timeline duration', () => {
    const project = createEmptyProject('AI Disclosure Test', 'shorts', 'proj_ai');
    const resolved = resolveAiDisclosure(project.timeline);
    expect(resolved.enabled).toBe(false);
    expect(resolved.text).toBe('AI 활용 제작');
    expect(resolved.startSec).toBe(0);
    expect(resolved.durationSec).toBe(3);
    expect(resolved.xPercent).toBe(50);
    expect(resolved.yPercent).toBe(8);
    expect(resolved.fontSize).toBe(35);
    expect(resolved.color).toBe('#FFFFFF');
    expect(resolved.bgColor).toBe('rgba(0,0,0,0.55)');

    // Old saved projects without aiDisclosure field fallback safely
    const legacy = { ...project.timeline };
    delete legacy.aiDisclosure;
    expect(resolveAiDisclosure(legacy).text).toBe('AI 활용 제작');
    expect(computeTotalTimelineDuration(legacy)).toBe(0);

    // Enabled AI disclosure extends duration when longer than clips
    const activeTimeline = {
      ...project.timeline,
      aiDisclosure: { ...resolved, enabled: true, startSec: 1.5, durationSec: 4 },
    };
    expect(computeTotalTimelineDuration(activeTimeline)).toBe(5.5);

    // RGBA color helpers roundtrip cleanly
    const parsed = parseRgbaColor('rgba(0,0,0,0.55)');
    expect(parsed.hex).toBe('#000000');
    expect(parsed.alpha).toBeCloseTo(0.55, 2);
    expect(formatRgbaColor('#112233', 0.6)).toBe('rgba(17,34,51,0.6)');
  });

  it('computes AI disclosure start/end animations with linear fade and natural velocity curves for motion effects', () => {
    const project = createEmptyProject('AI Anim Test', 'shorts', 'proj_anim');
    const base = {
      ...resolveAiDisclosure(project.timeline),
      enabled: true,
      startSec: 0,
      durationSec: 3,
      animationDurationSec: 0.5,
    };

    // 1) Fade: strictly linear (halfway through 0.5s enter/exit => opacity 0.5)
    const fadeCfg = { ...base, animation: 'fade' as const };
    expect(computeAiDisclosureAnimTransform(fadeCfg, 0, 1080, 1920).opacity).toBeCloseTo(0, 5);
    expect(computeAiDisclosureAnimTransform(fadeCfg, 0.25, 1080, 1920).opacity).toBeCloseTo(0.5, 5);
    expect(computeAiDisclosureAnimTransform(fadeCfg, 1.5, 1080, 1920).opacity).toBeCloseTo(1, 5);
    expect(computeAiDisclosureAnimTransform(fadeCfg, 2.75, 1080, 1920).opacity).toBeCloseTo(0.5, 5);

    // 2) Vertical slide: top (y<=50) drops from above (offsetY < 0 -> 0 -> < 0), bottom rises from below (> 0 -> 0 -> > 0)
    const topSlide = { ...base, animation: 'slide-vertical' as const, yPercent: 8 };
    const topStart = computeAiDisclosureAnimTransform(topSlide, 0, 1080, 1920);
    const topMidEnter = computeAiDisclosureAnimTransform(topSlide, 0.25, 1080, 1920);
    const topRest = computeAiDisclosureAnimTransform(topSlide, 1.5, 1080, 1920);
    const topMidExit = computeAiDisclosureAnimTransform(topSlide, 2.75, 1080, 1920);
    expect(topStart.offsetY).toBeLessThan(0);
    expect(topMidEnter.offsetY).toBeLessThan(0);
    // Ease-out: by t=0.5 it has covered 87.5% of distance, so |offsetY(0.25)| < 0.2 * |offsetY(0)|
    expect(Math.abs(topMidEnter.offsetY)).toBeLessThan(Math.abs(topStart.offsetY) * 0.2);
    expect(topRest.offsetY).toBe(0);
    expect(topMidExit.offsetY).toBeLessThan(0);

    const bottomSlide = { ...base, animation: 'slide-vertical' as const, yPercent: 90 };
    const botStart = computeAiDisclosureAnimTransform(bottomSlide, 0, 1080, 1920);
    const botMidExit = computeAiDisclosureAnimTransform(bottomSlide, 2.75, 1080, 1920);
    expect(botStart.offsetY).toBeGreaterThan(0);
    expect(botMidExit.offsetY).toBeGreaterThan(0);

    // 3) Zoom: grows in with ease-out and shrinks out with ease-in
    const zoomCfg = { ...base, animation: 'zoom' as const };
    const zoomStart = computeAiDisclosureAnimTransform(zoomCfg, 0, 1080, 1920);
    const zoomMidEnter = computeAiDisclosureAnimTransform(zoomCfg, 0.25, 1080, 1920);
    const zoomRest = computeAiDisclosureAnimTransform(zoomCfg, 1.5, 1080, 1920);
    const zoomMidExit = computeAiDisclosureAnimTransform(zoomCfg, 2.75, 1080, 1920);
    expect(zoomStart.scale).toBeLessThan(0.2);
    expect(zoomMidEnter.scale).toBeGreaterThan(0.85);
    expect(zoomRest.scale).toBe(1);
    expect(zoomMidExit.scale).toBeGreaterThan(0.8);
    expect(zoomMidExit.scale).toBeLessThan(1);

    // 4) Horizontal slide: enters from right (+X -> 0) and exits toward left (0 -> -X)
    const horizCfg = { ...base, animation: 'slide-horizontal' as const, xPercent: 50 };
    const hStart = computeAiDisclosureAnimTransform(horizCfg, 0, 1080, 1920);
    const hMidEnter = computeAiDisclosureAnimTransform(horizCfg, 0.25, 1080, 1920);
    const hRest = computeAiDisclosureAnimTransform(horizCfg, 1.5, 1080, 1920);
    const hMidExit = computeAiDisclosureAnimTransform(horizCfg, 2.75, 1080, 1920);
    const hNearEnd = computeAiDisclosureAnimTransform(horizCfg, 2.99, 1080, 1920);
    expect(hStart.offsetX).toBeGreaterThan(500);
    expect(hMidEnter.offsetX).toBeGreaterThan(0);
    expect(hMidEnter.offsetX).toBeLessThan(hStart.offsetX * 0.2);
    expect(hRest.offsetX).toBe(0);
    expect(hMidExit.offsetX).toBeLessThan(0);
    expect(hNearEnd.offsetX).toBeLessThan(-500);
  });

  it('magnetically snaps moving timeline items and edge trims to the playhead', () => {
    // 1) Start edge near playhead (4.0s) snaps cleanly to 4.0s
    const snapStart = snapTimelineSpanMove(3.92, 2.5, 4.0, [0, 5.0], 0.17);
    expect(snapStart.startSec).toBe(4.0);
    expect(snapStart.snappedToSec).toBe(4.0);

    // 2) End edge near playhead (6.5s) snaps item [start, start + 2.5] so end == 6.5s => start == 4.0s
    const snapEnd = snapTimelineSpanMove(4.08, 2.5, 6.5, [0, 10.0], 0.17);
    expect(snapEnd.startSec).toBe(4.0);
    expect(snapEnd.snappedToSec).toBe(6.5);

    // 3) Outside threshold falls back to secondary clip boundaries or raw value
    const snapClipSeam = snapTimelineSpanMove(4.95, 2.0, 10.0, [0, 5.0], 0.17);
    expect(snapClipSeam.startSec).toBe(5.0);
    expect(snapClipSeam.snappedToSec).toBe(5.0);

    const noSnap = snapTimelineSpanMove(2.34, 2.0, 10.0, [0, 5.0], 0.17);
    expect(noSnap.startSec).toBe(2.34);
    expect(noSnap.snappedToSec).toBeNull();

    // 4) Point snapping prioritizes playhead over nearby clip seam
    const ptPlayhead = snapTimelinePoint(4.92, 5.0, [4.88], 0.17);
    expect(ptPlayhead.valueSec).toBe(5.0);
    expect(ptPlayhead.snappedToSec).toBe(5.0);
  });

  it('resolves legacy and customized TextOverlay outline, background, radius, and border properties', () => {
    const legacyOverlay = {
      id: 'txt1',
      text: '기존 텍스트',
      startSec: 0,
      endSec: 3,
      xPercent: 50,
      yPercent: 20,
      maxWidthPercent: 80,
      fontSize: 48,
      fontFamily: 'Pretendard',
      color: '#FFFFFF',
      bgColor: 'rgba(0,0,0,0.65)',
      strokeColor: '#000000',
      strokeWidth: 6,
      rotation: 0,
      animation: 'none' as const,
      bold: true,
      align: 'center' as const,
    };
    const resolvedLegacy = resolveTextOverlayStyle(legacyOverlay);
    expect(resolvedLegacy.strokeEnabled).toBe(true);
    expect(resolvedLegacy.strokeWidth).toBe(6);
    expect(resolvedLegacy.bgEnabled).toBe(true);
    expect(resolvedLegacy.bgPaddingX).toBe(24);
    expect(resolvedLegacy.bgPaddingY).toBe(14);
    expect(resolvedLegacy.bgRadius).toBe(14);
    expect(resolvedLegacy.borderEnabled).toBe(false);
    expect(resolvedLegacy.borderStyle).toBe('solid');

    const customized = resolveTextOverlayStyle({
      ...legacyOverlay,
      strokeEnabled: false,
      bgEnabled: false,
      bgPaddingX: 48,
      bgPaddingY: 22,
      bgRadius: 40,
      borderEnabled: true,
      borderColor: '#F59E0B',
      borderWidth: 5,
      borderStyle: 'double',
    });
    expect(customized.strokeEnabled).toBe(false);
    expect(customized.strokeWidth).toBe(6); // preserved when toggled off
    expect(customized.bgEnabled).toBe(false);
    expect(customized.bgPaddingX).toBe(48);
    expect(customized.bgPaddingY).toBe(22);
    expect(customized.bgRadius).toBe(40);
    expect(customized.borderEnabled).toBe(true);
    expect(customized.borderColor).toBe('#F59E0B');
    expect(customized.borderWidth).toBe(5);
    expect(customized.borderStyle).toBe('double');
  });

  it('splits a subtitle at cursor on Enter and merges back with previous on Backspace at start', () => {
    const segs = [
      {
        id: 's1',
        startSec: 0,
        endSec: 4,
        text: '안녕하세요 반갑습니다',
        words: [
          { word: '안녕하세요', startSec: 0.1, endSec: 1.5 },
          { word: '반갑습니다', startSec: 1.9, endSec: 3.8 },
        ],
        presetId: 'shorts-karaoke' as const,
      },
    ];

    // Cursor right at start or end -> no split
    expect(splitSubtitleSegmentAtCursor(segs, 0, 0, 0, () => 's2')).toBeNull();
    expect(splitSubtitleSegmentAtCursor(segs, 0, segs[0].text.length, segs[0].text.length, () => 's2')).toBeNull();

    // Cursor between "안녕하세요" and "반갑습니다" (pos 5) -> preserves word timing midpoint (1.7s)
    const splitRes = splitSubtitleSegmentAtCursor(segs, 0, 5, 5, () => 's2');
    expect(splitRes).not.toBeNull();
    expect(splitRes!.segments).toHaveLength(2);
    expect(splitRes!.segments[0].text).toBe('안녕하세요');
    expect(splitRes!.segments[0].endSec).toBe(1.7);
    expect(splitRes!.segments[0].words).toHaveLength(1);
    expect(splitRes!.segments[1].id).toBe('s2');
    expect(splitRes!.segments[1].text).toBe('반갑습니다');
    expect(splitRes!.segments[1].startSec).toBe(1.7);
    expect(splitRes!.segments[1].words).toHaveLength(1);

    // Backspace at index 0 -> no merge
    expect(mergeSubtitleWithPrevious(splitRes!.segments, 0)).toBeNull();

    // Backspace at start of second subtitle -> merges back cleanly with caret at boundary
    const mergeRes = mergeSubtitleWithPrevious(splitRes!.segments, 1);
    expect(mergeRes).not.toBeNull();
    expect(mergeRes!.segments).toHaveLength(1);
    expect(mergeRes!.mergedId).toBe('s1');
    expect(mergeRes!.segments[0].text).toBe('안녕하세요 반갑습니다');
    expect(mergeRes!.segments[0].startSec).toBe(0);
    expect(mergeRes!.segments[0].endSec).toBe(4);
    expect(mergeRes!.cursorOffset).toBe(6); // right after "안녕하세요 "
  });

  it('steps playhead by 1 frame cleanly and jumps between clip seams/boundaries', () => {
    const project = createEmptyProject('Nav Test', 'shorts', 'proj_nav');
    project.timeline.videoClips = [makeClip('c1', 4), makeClip('c2', 5), makeClip('c3', 3)];
    project.timeline.transitions = {
      c1: { id: 't1', afterClipId: 'c1', type: 'fade', durationSec: 0.5 },
    };

    // Clip boundaries: [0, 3.5 (c2 start), 4 (c1 end), 8.5 (c2 end / c3 start), 11.5 (c3 end)]
    const bounds = getTimelineClipBoundaries(project.timeline);
    expect(bounds).toEqual([0, 3.5, 4, 8.5, 11.5]);

    // ArrowDown -> next boundary, ArrowUp -> prev boundary
    expect(findAdjacentClipBoundary(project.timeline, 0, 'next')).toBe(3.5);
    expect(findAdjacentClipBoundary(project.timeline, 3.5, 'next')).toBe(4);
    expect(findAdjacentClipBoundary(project.timeline, 6.0, 'next')).toBe(8.5);
    expect(findAdjacentClipBoundary(project.timeline, 8.5, 'prev')).toBe(4);
    expect(findAdjacentClipBoundary(project.timeline, 3.5, 'prev')).toBe(0);

    // 30fps 1-frame step without drift or exceeding bounds
    const f1 = stepTimelineByFrames(0, 30, 1, 11.5);
    expect(f1).toBeCloseTo(1 / 30, 4);
    const f2 = stepTimelineByFrames(f1, 30, 1, 11.5);
    expect(f2).toBeCloseTo(2 / 30, 4);
    expect(stepTimelineByFrames(f2, 30, -1, 11.5)).toBeCloseTo(1 / 30, 4);
    expect(stepTimelineByFrames(0, 30, -1, 11.5)).toBe(0);
    expect(stepTimelineByFrames(11.5, 30, 1, 11.5)).toBe(11.5);
  });

  it('prevents horizontal scroll overflow when all timeline clips fit within the viewport', () => {
    const project = createEmptyProject('Layout Test', 'shorts', 'proj_layout');
    project.timeline.videoClips = [makeClip('c1', 10), makeClip('c2', 10)]; // total 20s

    // Zoomed out / fit-to-view (20s * 35px/s = 700px <= 800px viewport) => zero overflow
    const fitted = computeTimelineTrackLayout(project.timeline, 35, 800);
    expect(fitted.contentDurationSec).toBe(20);
    expect(fitted.hasHorizontalOverflow).toBe(false);
    expect(fitted.timelineWidthPx).toBe(800);

    // Zoomed in (20s * 80px/s = 1600px > 800px viewport) => scrollable with breathing room
    const zoomedIn = computeTimelineTrackLayout(project.timeline, 80, 800);
    expect(zoomedIn.hasHorizontalOverflow).toBe(true);
    expect(zoomedIn.timelineWidthPx).toBeGreaterThan(1600);

    // Fit-to-view defaults to 85% of viewport width (800 * 0.85 = 680px / 20s = 34 px/s) and has no overflow
    const fitZoom85 = computeFitToViewZoom(project.timeline, 800);
    expect(fitZoom85).toBe(34);
    const fitLayout = computeTimelineTrackLayout(project.timeline, fitZoom85, 800);
    expect(fitLayout.hasHorizontalOverflow).toBe(false);
    expect(fitLayout.timelineWidthPx).toBe(800);

    // Shift-dragging playhead snaps magnetically to all track source edges and seams (V1, T1, T2, A2, AI)
    project.timeline.subtitles = [
      {
        id: 's1',
        startSec: 2.5,
        endSec: 4.0,
        text: '자막',
        words: [],
        presetId: 'shorts-karaoke',
      },
    ];
    project.timeline.textOverlays = [
      {
        id: 't1',
        text: '텍스트',
        startSec: 12.2,
        endSec: 15.0,
        xPercent: 50,
        yPercent: 20,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#FFFFFF',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 4,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
      },
    ];
    project.timeline.aiDisclosure = {
      ...resolveAiDisclosure(project.timeline),
      enabled: true,
      startSec: 0,
      durationSec: 3.0,
    };
    project.timeline.audioClips = [
      {
        id: 'a1',
        track: 'tts',
        name: 'TTS',
        filePath: '/tmp/tts.wav',
        sourceDurationSec: 3.2,
        startSec: 6.1,
        trimStartSec: 0,
        trimEndSec: 3.2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];

    const allBounds = getTimelineAllTrackBoundaries(project.timeline);
    expect(allBounds).toEqual([0, 2.5, 3, 4, 6.1, 9.3, 10, 12.2, 15, 20]);

    // Excluding a moved item prevents snapping to its own old ghost edges
    const withoutT1 = getTimelineAllTrackBoundaries(project.timeline, { kind: 'text', id: 't1' });
    expect(withoutT1).not.toContain(12.2);
    expect(withoutT1).not.toContain(15);

    const snappedToV1Seam = snapPlayheadToClipBoundaries(9.88, project.timeline, 0.2);
    expect(snappedToV1Seam.valueSec).toBe(10);
    expect(snappedToV1Seam.snappedToSec).toBe(10);

    const snappedToSubEdge = snapPlayheadToClipBoundaries(2.42, project.timeline, 0.2);
    expect(snappedToSubEdge.valueSec).toBe(2.5);
    expect(snappedToSubEdge.snappedToSec).toBe(2.5);

    const snappedToAudioEnd = snapPlayheadToClipBoundaries(9.2, project.timeline, 0.2);
    expect(snappedToAudioEnd.valueSec).toBe(9.3);
    expect(snappedToAudioEnd.snappedToSec).toBe(9.3);

    const unsnapped = snapPlayheadToClipBoundaries(5.12, project.timeline, 0.2);
    expect(unsnapped.valueSec).toBe(5.12);
    expect(unsnapped.snappedToSec).toBeNull();
  });

  it('resolves exact source video clip and speed/trim-adjusted timestamp at playhead time', () => {
    const project = createEmptyProject('Frame Resolve', 'shorts', 'proj_frame');
    project.timeline.videoClips = [
      { ...makeClip('c1', 6, 1), trimStartSec: 1, trimEndSec: 5 }, // timeline 0..4s -> source 1..5s
      { ...makeClip('c2', 8, 1.5), trimStartSec: 1, trimEndSec: 7 }, // timeline 4..8s (4s at 1.5x) -> source 1..7s
    ];

    // Inside clip 1 at 2.0s => clip1 source 1 + 2.0 = 3.0s
    const f1 = resolveVideoSourceFrameAtTimelineTime(project.timeline, 2.0);
    expect(f1?.clip.id).toBe('c1');
    expect(f1?.sourceTimeSec).toBe(3.0);

    // Inside clip 2 at 6.0s (2.0s into clip2 at 1.5x) => clip2 source 1 + 2.0 * 1.5 = 4.0s
    const f2 = resolveVideoSourceFrameAtTimelineTime(project.timeline, 6.0);
    expect(f2?.clip.id).toBe('c2');
    expect(f2?.sourceTimeSec).toBe(4.0);

    // At or past timeline end => clamps safely before trimEndSec
    const fEnd = resolveVideoSourceFrameAtTimelineTime(project.timeline, 99);
    expect(fEnd?.clip.id).toBe('c2');
    expect(fEnd?.sourceTimeSec).toBeCloseTo(6.96, 2);
  });

  it('computes progressive grow/shrink character scale factors cleanly for thumbnail copy effects', () => {
    // None or single char => uniform 1x
    expect(computeThumbnailCharScales(4, 'none', 40)).toEqual([1, 1, 1, 1]);
    expect(computeThumbnailCharScales(1, 'grow', 50)).toEqual([1]);

    // Grow: strictly increasing from < 1 to > 1
    const grow = computeThumbnailCharScales(5, 'grow', 50);
    expect(grow).toHaveLength(5);
    expect(grow[0]).toBeCloseTo(0.775, 3);
    expect(grow[4]).toBeCloseTo(1.275, 3);
    for (let i = 1; i < grow.length; i++) {
      expect(grow[i]).toBeGreaterThan(grow[i - 1]);
    }

    // Shrink: exact mirror strictly decreasing from > 1 to < 1
    const shrink = computeThumbnailCharScales(5, 'shrink', 50);
    expect(shrink[0]).toBeCloseTo(1.275, 3);
    expect(shrink[4]).toBeCloseTo(0.775, 3);
    for (let i = 1; i < shrink.length; i++) {
      expect(shrink[i]).toBeLessThan(shrink[i - 1]);
    }
  });

  it('deduplicates static overlay frames and splits karaoke word and animation boundaries', () => {
    const project = createEmptyProject('Overlay Spans', 'shorts', 'proj_ov');
    project.timeline.subtitles = [
      {
        id: 'sub1',
        startSec: 1,
        endSec: 3,
        text: '안녕 세상',
        presetId: 'shorts-karaoke',
        words: [
          { word: '안녕', startSec: 1, endSec: 2 },
          { word: '세상', startSec: 2, endSec: 3 },
        ],
      },
      {
        id: 'sub2',
        startSec: 4,
        endSec: 6,
        text: '고정 자막',
        presetId: 'classic-youtube',
        words: [],
      },
    ];
    project.timeline.textOverlays = [
      {
        id: 'txt1',
        text: '팝업',
        startSec: 7,
        endSec: 8,
        xPercent: 50,
        yPercent: 20,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'sans-serif',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 4,
        rotation: 0,
        animation: 'pop',
        bold: true,
        align: 'center',
      },
    ];
    project.timeline.aiDisclosure = {
      enabled: true,
      text: 'AI 활용 제작',
      startSec: 0,
      durationSec: 1,
      xPercent: 50,
      yPercent: 8,
      fontSize: 35,
      color: '#ffffff',
      bgColor: 'rgba(0,0,0,0.55)',
      bold: true,
      animation: 'none',
      animationDurationSec: 0.45,
    };

    const spans = buildOverlayFrameSpans(project.timeline, 9, 10); // 90 total frames
    const totalFrames = spans.reduce((acc, s) => acc + s.frameCount, 0);
    expect(totalFrames).toBe(90);

    // Static AI disclosure [0, 1) -> 1 span
    expect(spans[0]).toMatchObject({ key: 'ai:static', frameCount: 10 });
    // Static subtitle sub2 [4, 6] collapses into a single span instead of 21 frames
    const sub2Spans = spans.filter((s) => s.key === 'sub:sub2');
    expect(sub2Spans).toHaveLength(1);
    expect(sub2Spans[0].frameCount).toBe(21);
    // Karaoke sub1 produces separate spans for word 0, overlap, and word 1 (far fewer than 21)
    const sub1Keys = new Set(spans.filter((s) => s.key.startsWith('sub:sub1')).map((s) => s.key));
    expect(sub1Keys.size).toBeGreaterThanOrEqual(2);
    expect(sub1Keys.size).toBeLessThanOrEqual(4);
    // Text pop animation at [7.0, 7.25) emits per-frame keys for frames 70, 71, 72, then static
    expect(spans.some((s) => s.key === 'text:txt1:f70')).toBe(true);
    expect(spans.some((s) => s.key === 'text:txt1:f71')).toBe(true);
    expect(spans.some((s) => s.key === 'text:txt1:f72')).toBe(true);
    const staticTxt = spans.find((s) => s.key === 'text:txt1:static');
    expect(staticTxt).toBeDefined();
    expect(staticTxt!.frameCount).toBeGreaterThan(4);
  });

  it('aligns scene TTS starts to video clips and prevents overlap when TTS is longer than video', () => {
    const scenes = [
      { id: 's1', ttsAudioPath: '/tmp/tts1.wav', ttsDurationSec: 4, durationSec: 5 },
      { id: 's2', ttsAudioPath: '/tmp/tts2.wav', ttsDurationSec: 7, durationSec: 5 },
      { id: 's3', ttsAudioPath: '/tmp/tts3.wav', ttsDurationSec: 3, durationSec: 5 },
    ];
    const clips = scenes.map((s, idx) => ({
      id: `c${idx + 1}`,
      sceneId: s.id,
      name: `Scene ${idx + 1}`,
      filePath: `/tmp/v${idx + 1}.mp4`,
      sourceDurationSec: 5,
      trimStartSec: 0,
      trimEndSec: 5,
      speed: 1,
      volume: 1,
      muted: false,
      hasAudio: true,
    }));
    const windows = computeClipWindows(clips, {});

    // s1 starts at 0 (ends at 4 <= 5), s2 starts at 5 (ends at 12 > 10), s3 shifts from 10 to 12 to avoid overlap
    const startsWithVideo = computeAlignedSceneTtsStarts(scenes, windows);
    expect(startsWithVideo.get('s1')).toBe(0);
    expect(startsWithVideo.get('s2')).toBe(5);
    expect(startsWithVideo.get('s3')).toBe(12);

    // Without video clips, TTS clips are placed sequentially without overlap
    const startsNoVideo = computeAlignedSceneTtsStarts(scenes, []);
    expect(startsNoVideo.get('s1')).toBe(0);
    expect(startsNoVideo.get('s2')).toBe(4);
    expect(startsNoVideo.get('s3')).toBe(11);
  });

  it('normalizes marquee rectangles regardless of drag direction and detects intersections', () => {
    const forward = normalizeMarqueeRect(10, 20, 110, 80);
    expect(forward).toEqual({ left: 10, top: 20, right: 110, bottom: 80 });

    const reverse = normalizeMarqueeRect(110, 80, 10, 20);
    expect(reverse).toEqual({ left: 10, top: 20, right: 110, bottom: 80 });

    // Overlapping
    expect(rectsIntersect(forward, { left: 100, top: 70, right: 150, bottom: 120 })).toBe(true);
    // Touching edges only -> false
    expect(rectsIntersect(forward, { left: 110, top: 20, right: 150, bottom: 80 })).toBe(false);
    // Disjoint
    expect(rectsIntersect(forward, { left: 120, top: 90, right: 180, bottom: 140 })).toBe(false);
  });

  it('ripple deletes multiple selected video clips and cleans up orphaned or trailing transitions', () => {
    const c1 = makeClip('c1', 3);
    const c2 = makeClip('c2', 3);
    const c3 = makeClip('c3', 3);
    const c4 = makeClip('c4', 3);
    const transitions: Record<string, TransitionItem> = {
      c1: { id: 't1', afterClipId: 'c1', type: 'fade', durationSec: 0.5 },
      c2: { id: 't2', afterClipId: 'c2', type: 'fade', durationSec: 0.5 },
      c3: { id: 't3', afterClipId: 'c3', type: 'fade', durationSec: 0.5 },
    };

    const res = rippleDeleteVideoClips([c1, c2, c3, c4], transitions, ['c2', 'c4']);
    expect(res.clips.map((c) => c.id)).toEqual(['c1', 'c3']);
    // c1 still precedes c3 so t1 remains; c2 was deleted and c3 is now last so t2 & t3 are removed
    expect(res.transitions['c1']?.id).toBe('t1');
    expect(res.transitions['c2']).toBeUndefined();
    expect(res.transitions['c3']).toBeUndefined();
  });

  it('fits video clip trim or playback speed to match narration duration', () => {
    const longClip = makeClip('long', 8);
    const trimmed = fitVideoClipToNarrationDuration(longClip, 4.0);
    expect(trimmed.trimStartSec).toBe(0);
    expect(trimmed.trimEndSec).toBe(4.25);
    expect(trimmed.speed).toBe(1);

    const shortClip = makeClip('short', 5);
    const slowed = fitVideoClipToNarrationDuration(shortClip, 6.5);
    expect(slowed.trimStartSec).toBe(0);
    expect(slowed.trimEndSec).toBe(5);
    expect(slowed.speed).toBe(0.74);

    const veryShortClip = makeClip('veryShort', 3);
    const clamped = fitVideoClipToNarrationDuration(veryShortClip, 10);
    expect(clamped.speed).toBe(0.5);

    const unchanged = fitVideoClipToNarrationDuration(longClip, 0);
    expect(unchanged).toEqual(longClip);
  });

  it('resolves incoming clip, transition type, and progress during overlap windows', () => {
    const c1 = makeClip('c1', 4);
    const c2 = makeClip('c2', 5);
    const transitions: Record<string, TransitionItem> = {
      c1: { id: 't1', afterClipId: 'c1', type: 'slideleft', durationSec: 0.5 },
    };
    const windows = computeClipWindows([c1, c2], transitions);

    const before = resolvePreviewPlaybackState(windows, transitions, 3.0);
    expect(before.activeWindow?.clip.id).toBe('c1');
    expect(before.inTransitionOverlap).toBe(false);
    expect(before.prevWindow).toBeNull();
    expect(before.nextWindow?.clip.id).toBe('c2');

    const during = resolvePreviewPlaybackState(windows, transitions, 3.75);
    expect(during.activeWindow?.clip.id).toBe('c2');
    expect(during.prevWindow?.clip.id).toBe('c1');
    expect(during.inTransitionOverlap).toBe(true);
    expect(during.transitionType).toBe('slideleft');
    expect(during.transitionProgress).toBeCloseTo(0.5, 4);

    const after = resolvePreviewPlaybackState(windows, transitions, 4.0);
    expect(after.activeWindow?.clip.id).toBe('c2');
    expect(after.inTransitionOverlap).toBe(false);
    expect(after.prevWindow).toBeNull();
    expect(after.transitionProgress).toBe(1);
  });

  it('computes fade-in/out alpha and emits per-frame overlay cache keys during fade windows', () => {
    expect(computeFadeAlpha(0, 4, 0.5, 0.5)).toBe(0);
    expect(computeFadeAlpha(0.25, 4, 0.5, 0.5)).toBeCloseTo(0.5, 4);
    expect(computeFadeAlpha(2.0, 4, 0.5, 0.5)).toBe(1);
    expect(computeFadeAlpha(3.75, 4, 0.5, 0.5)).toBeCloseTo(0.5, 4);
    expect(computeFadeAlpha(4.0, 4, 0.5, 0.5)).toBe(0);
    // Clamped to half duration when fadeInSec + fadeOutSec exceed clip duration
    expect(computeFadeAlpha(0.5, 2, 1.5, 1.5)).toBeCloseTo(0.5, 4);

    const timeline = createEmptyProject('fade-test', 'shorts').timeline;
    timeline.subtitles = [
      {
        id: 'sub1',
        startSec: 1,
        endSec: 3,
        text: '안녕하세요',
        words: [],
        presetId: 'classic-youtube',
        fadeInSec: 0.3,
        fadeOutSec: 0.3,
      },
    ];
    timeline.textOverlays = [
      {
        id: 'txt1',
        text: '제목',
        startSec: 1,
        endSec: 3,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
        fadeInSec: 0.3,
        fadeOutSec: 0.3,
      },
    ];

    expect(computeOverlayFrameKey(timeline, 1.1, 33)).toBe('text:txt1:f33|sub:sub1:f33');
    expect(computeOverlayFrameKey(timeline, 2.0, 60)).toBe('text:txt1:static|sub:sub1');
    expect(computeOverlayFrameKey(timeline, 2.9, 87)).toBe('text:txt1:f87|sub:sub1:f87');
  });

  it('shifts multiple selected timeline items together and clamps at 0s while preserving spacing', () => {
    const timeline = createEmptyProject('multi-move', 'shorts').timeline;
    timeline.audioClips = [
      {
        id: 'a1',
        track: 'tts',
        name: 'TTS 1',
        filePath: '/tmp/a1.wav',
        sourceDurationSec: 2,
        startSec: 1.0,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
      {
        id: 'a2',
        track: 'bgm',
        name: 'BGM',
        filePath: '/tmp/a2.mp3',
        sourceDurationSec: 10,
        startSec: 5.0,
        trimStartSec: 0,
        trimEndSec: 10,
        volume: 0.5,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];
    timeline.subtitles = [
      {
        id: 's1',
        startSec: 2.0,
        endSec: 4.0,
        text: '안녕 세상',
        words: [
          { word: '안녕', startSec: 2.0, endSec: 2.8 },
          { word: '세상', startSec: 2.9, endSec: 4.0 },
        ],
        presetId: 'classic-youtube',
      },
    ];
    timeline.textOverlays = [
      {
        id: 't1',
        text: '제목',
        startSec: 3.0,
        endSec: 5.0,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
      },
    ];
    timeline.aiDisclosure = {
      ...resolveAiDisclosure(timeline),
      enabled: true,
      startSec: 0.5,
      durationSec: 3.0,
    };

    const snapshot = {
      audioStarts: { a1: 1.0 },
      subtitleRanges: {
        s1: {
          startSec: 2.0,
          endSec: 4.0,
          words: timeline.subtitles[0].words,
        },
      },
      textRanges: { t1: { startSec: 3.0, endSec: 5.0 } },
      aiDisclosureStartSec: 0.5,
    };
    const selection = {
      audioIds: ['a1'],
      subtitleIds: ['s1'],
      textIds: ['t1'],
      aiDisclosure: true,
    };

    const movedForward = shiftSelectedTimelineItems(timeline, selection, snapshot, 1.5);
    expect(movedForward.audioClips[0].startSec).toBe(2.5);
    expect(movedForward.audioClips[1].startSec).toBe(5.0); // unselected untouched
    expect(movedForward.subtitles[0].startSec).toBe(3.5);
    expect(movedForward.subtitles[0].endSec).toBe(5.5);
    expect(movedForward.subtitles[0].words[0].startSec).toBe(3.5);
    expect(movedForward.textOverlays[0].startSec).toBe(4.5);
    expect(movedForward.aiDisclosure?.startSec).toBe(2.0);

    // Negative shift clamps at earliest selected item (aiDisclosure 0.5 -> 0, delta = -0.5)
    const movedBack = shiftSelectedTimelineItems(timeline, selection, snapshot, -10);
    expect(movedBack.aiDisclosure?.startSec).toBe(0);
    expect(movedBack.audioClips[0].startSec).toBe(0.5);
    expect(movedBack.subtitles[0].startSec).toBe(1.5);
    expect(movedBack.textOverlays[0].startSec).toBe(2.5);
  });

  it('reorders a group of selected video clips together preserving their relative order', () => {
    const clips = [makeClip('c1', 2), makeClip('c2', 2), makeClip('c3', 2), makeClip('c4', 2)];
    expect(reorderVideoClipsGroup(clips, ['c1', 'c3'], 3).map((c) => c.id)).toEqual([
      'c2',
      'c4',
      'c1',
      'c3',
    ]);
    expect(reorderVideoClipsGroup(clips, ['c3', 'c4'], 0).map((c) => c.id)).toEqual([
      'c3',
      'c4',
      'c1',
      'c2',
    ]);
  });

  it('magnetically snaps preview overlay coordinates to center X/Y within threshold', () => {
    expect(snapPreviewOverlayPosition(48.8, 51.4)).toEqual({
      xPercent: 50,
      yPercent: 50,
      snappedCenterX: true,
      snappedCenterY: true,
    });
    expect(snapPreviewOverlayPosition(49.1, 25.4)).toEqual({
      xPercent: 50,
      yPercent: 25.4,
      snappedCenterX: true,
      snappedCenterY: false,
    });
    expect(snapPreviewOverlayPosition(48.8, 51.4, 0)).toEqual({
      xPercent: 48.8,
      yPercent: 51.4,
      snappedCenterX: false,
      snappedCenterY: false,
    });
  });

  it('shifts selected video clips together with audio/subtitles/text and handles lead-in gaps in preview', () => {
    const timeline = createEmptyProject('multi-move-with-video', 'shorts').timeline;
    const vc1 = makeClip('vc1', 3);
    const vc2 = makeClip('vc2', 4);
    timeline.videoClips = [vc1, vc2];
    timeline.transitions = {
      vc1: { id: 'tr1', afterClipId: 'vc1', type: 'fade', durationSec: 0.5 },
    };
    timeline.textOverlays = [
      {
        id: 't1',
        text: '자유 텍스트',
        startSec: 1,
        endSec: 3,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 48,
        fontFamily: 'Pretendard',
        color: '#ffffff',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: true,
        align: 'center',
      },
    ];

    const initialWindows = computeClipWindows(timeline.videoClips, timeline.transitions);
    const snapshot = {
      clipStarts: {
        vc1: initialWindows[0].timelineStartSec, // 0
        vc2: initialWindows[1].timelineStartSec, // 2.5
      },
      audioStarts: {},
      subtitleRanges: {},
      textRanges: { t1: { startSec: 1, endSec: 3 } },
    };

    const moved = shiftSelectedTimelineItems(
      timeline,
      { clipIds: ['vc1', 'vc2'], audioIds: [], subtitleIds: [], textIds: ['t1'] },
      snapshot,
      2.0,
    );

    expect(moved.videoClips[0].startSec).toBe(2.0);
    expect(moved.videoClips[1].startSec).toBe(4.5);
    expect(moved.textOverlays[0].startSec).toBe(3.0);

    const movedWindows = computeClipWindows(moved.videoClips, moved.transitions);
    expect(movedWindows[0].timelineStartSec).toBe(2.0);
    expect(movedWindows[1].timelineStartSec).toBe(4.5);
    expect(movedWindows[1].transitionInSec).toBeCloseTo(0.5, 4);

    // During lead-in gap (t = 1.0), activeWindow is null
    const inGap = resolvePreviewPlaybackState(movedWindows, moved.transitions, 1.0);
    expect(inGap.activeWindow).toBeNull();
    expect(inGap.nextWindow?.clip.id).toBe('vc1');
  });

  it('respects explicit durationSec on looping BGM clips for timeline duration and fade-out volume', () => {
    const bgmClip = {
      id: 'bgm-1',
      track: 'bgm' as const,
      name: 'Test BGM',
      filePath: '/tmp/bgm.mp3',
      sourceDurationSec: 12,
      startSec: 2,
      trimStartSec: 0,
      trimEndSec: 12,
      durationSec: 18,
      volume: 1,
      fadeInSec: 1,
      fadeOutSec: 2,
      loop: true,
    };

    expect(getAudioClipTimelineDuration(bgmClip)).toBe(18);
    expect(getActiveAudioVolumeFactor(bgmClip, 1.5)).toBe(0);
    expect(getActiveAudioVolumeFactor(bgmClip, 2.5)).toBeCloseTo(0.5, 4);
    expect(getActiveAudioVolumeFactor(bgmClip, 10)).toBeCloseTo(1, 4);
    // Fade-out over last 2s (18s..20s)
    expect(getActiveAudioVolumeFactor(bgmClip, 19)).toBeCloseTo(0.5, 4);
    // Past startSec + durationSec (2 + 18 = 20s) -> 0
    expect(getActiveAudioVolumeFactor(bgmClip, 20.5)).toBe(0);

    // Without explicit durationSec, falls back to provided loop duration
    const unboundedBgm = { ...bgmClip, durationSec: undefined };
    expect(getAudioClipTimelineDuration(unboundedBgm, 25)).toBe(25);
    expect(getActiveAudioVolumeFactor(unboundedBgm, 20.5)).toBeCloseTo(1, 4);
  });

  it('trims selected video, looping BGM, subtitle, and text overlays left (Q) and right (W) at playhead', () => {
    const project = createEmptyProject('Trim QW Test');
    const tl = project.timeline;
    tl.videoClips = [
      {
        id: 'vc1',
        name: 'Clip 1',
        filePath: '/tmp/v1.mp4',
        sourceDurationSec: 12,
        trimStartSec: 0,
        trimEndSec: 12,
        speed: 2, // 6s on timeline (0..6s)
        volume: 1,
        muted: false,
        hasAudio: false,
      },
    ];
    tl.audioClips = [
      {
        id: 'bgm1',
        track: 'bgm',
        name: 'BGM',
        filePath: '/tmp/bgm.mp3',
        sourceDurationSec: 10,
        startSec: 1,
        trimStartSec: 0,
        trimEndSec: 10,
        durationSec: 8, // 1..9s
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: true,
      },
    ];
    tl.subtitles = [
      {
        id: 'sub1',
        startSec: 1,
        endSec: 5,
        text: '자막 테스트',
        words: [],
        presetId: 'shorts-karaoke',
      },
    ];
    tl.textOverlays = [
      {
        id: 'txt1',
        text: '텍스트 테스트',
        startSec: 2,
        endSec: 6,
        xPercent: 50,
        yPercent: 50,
        maxWidthPercent: 80,
        fontSize: 40,
        fontFamily: 'Noto Sans KR',
        color: '#FFFFFF',
        bgColor: 'rgba(0,0,0,0)',
        strokeColor: '#000000',
        strokeWidth: 0,
        rotation: 0,
        animation: 'none',
        bold: false,
        align: 'center',
      },
    ];

    // Q: trim left of video clip at playhead=2.5s (sourceCut = 0 + 2.5*2 = 5.0)
    const videoLeft = trimSelectedTimelineItemsAtPlayhead(
      tl,
      { clipIds: ['vc1'], audioIds: [], subtitleIds: [], textIds: [] },
      2.5,
      'left',
    );
    expect(videoLeft.didTrim).toBe(true);
    expect(videoLeft.timeline.videoClips[0].trimStartSec).toBe(5);
    expect(videoLeft.nextPlayheadSec).toBe(0);

    // W: trim right of video clip at playhead=4s (sourceCut = 0 + 4*2 = 8.0)
    const videoRight = trimSelectedTimelineItemsAtPlayhead(
      tl,
      { clipIds: ['vc1'], audioIds: [], subtitleIds: [], textIds: [] },
      4,
      'right',
    );
    expect(videoRight.didTrim).toBe(true);
    expect(videoRight.timeline.videoClips[0].trimEndSec).toBe(8);

    // Q & W on BGM, subtitle, text
    const multiLeft = trimSelectedTimelineItemsAtPlayhead(
      tl,
      { clipIds: [], audioIds: ['bgm1'], subtitleIds: ['sub1'], textIds: ['txt1'] },
      3,
      'left',
    );
    expect(multiLeft.didTrim).toBe(true);
    expect(multiLeft.timeline.audioClips[0].startSec).toBe(3);
    expect(multiLeft.timeline.audioClips[0].durationSec).toBe(6);
    expect(multiLeft.timeline.subtitles[0].startSec).toBe(3);
    expect(multiLeft.timeline.textOverlays[0].startSec).toBe(3);

    const multiRight = trimSelectedTimelineItemsAtPlayhead(
      tl,
      { clipIds: [], audioIds: ['bgm1'], subtitleIds: ['sub1'], textIds: ['txt1'] },
      4,
      'right',
    );
    expect(multiRight.didTrim).toBe(true);
    expect(multiRight.timeline.audioClips[0].durationSec).toBe(3);
    expect(multiRight.timeline.subtitles[0].endSec).toBe(4);
    expect(multiRight.timeline.textOverlays[0].endSec).toBe(4);

    // Out-of-range playhead -> didTrim false
    const outOfRange = trimSelectedTimelineItemsAtPlayhead(
      tl,
      { clipIds: ['vc1'], audioIds: [], subtitleIds: [], textIds: [] },
      10,
      'right',
    );
    expect(outOfRange.didTrim).toBe(false);
  });

  it('aligns thumbnail layer top to 20% and bottom to 70% within the safe zone', () => {
    const H = 1000;
    const blockH = 200;

    // At yPercent = 20, top edge (cy - blockH/2) == 200 (20%)
    const cyTop = computeThumbnailLayerCenterY(20, H, blockH);
    expect(cyTop - blockH / 2).toBeCloseTo(200, 4);

    // At yPercent = 70, bottom edge (cy + blockH/2) == 700 (70%)
    const cyBottom = computeThumbnailLayerCenterY(70, H, blockH);
    expect(cyBottom + blockH / 2).toBeCloseTo(700, 4);

    // At yPercent = 45 (midpoint of 20..70), center == 450 (45%)
    const cyMid = computeThumbnailLayerCenterY(45, H, blockH);
    expect(cyMid).toBeCloseTo(450, 4);

    // Boundary continuity at 0 -> 20 and 70 -> 100
    expect(computeThumbnailLayerCenterY(0, H, blockH) - blockH / 2).toBeCloseTo(0, 4);
    expect(computeThumbnailLayerCenterY(100, H, blockH) + blockH / 2).toBeCloseTo(H, 4);
  });

  it('detects and deletes V1 video timeline gaps while preserving subsequent relative gaps', () => {
    const c1 = makeClip('c1', 3);
    const c2 = { ...makeClip('c2', 3), startSec: 5 };
    const c3 = { ...makeClip('c3', 2), startSec: 10 };

    const windowsBefore = computeClipWindows([c1, c2, c3], {});
    const gapsBefore = computeVideoTimelineGaps(windowsBefore);
    expect(gapsBefore).toHaveLength(2);
    expect(gapsBefore[0]).toMatchObject({
      clipId: 'c2',
      startSec: 3,
      endSec: 5,
      durationSec: 2,
    });
    expect(gapsBefore[1]).toMatchObject({
      clipId: 'c3',
      startSec: 8,
      endSec: 10,
      durationSec: 2,
    });

    const deleted = deleteVideoTimelineGap([c1, c2, c3], {}, 'c2');
    expect(deleted.deletedGapSec).toBe(2);
    const windowsAfter = computeClipWindows(deleted.clips, deleted.transitions);
    expect(windowsAfter[1].timelineStartSec).toBe(3);
    expect(windowsAfter[2].timelineStartSec).toBe(8);
    expect(computeVideoTimelineGaps(windowsAfter)).toHaveLength(1);
  });

  it('collects other-track boundaries while excluding dragged items and steps 5 frames', () => {
    const project = createEmptyProject('snap-multi', 'shorts');
    project.timeline.videoClips = [makeClip('v1', 4)];
    project.timeline.audioClips = [
      {
        id: 'a1',
        track: 'tts',
        name: 'TTS 1',
        filePath: '/tmp/a1.wav',
        sourceDurationSec: 2,
        startSec: 1.5,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];
    project.timeline.subtitles = [
      {
        id: 's1',
        text: 'hello',
        startSec: 5.0,
        endSec: 7.0,
        presetId: 'classic-youtube',
        words: [],
      },
    ];

    const boundaries = getTimelineAllTrackBoundaries(project.timeline, {
      audioIds: new Set(['a1']),
    });
    expect(boundaries).toContain(0);
    expect(boundaries).toContain(4);
    expect(boundaries).toContain(5);
    expect(boundaries).toContain(7);
    expect(boundaries).not.toContain(1.5);
    expect(boundaries).not.toContain(3.5);

    // Dragged 2s clip right edge snaps to subtitle start (5.0s) -> startSec = 3.0s
    const snapRightEdge = snapTimelineSpanMove(2.92, 2.0, 20.0, boundaries, 0.2);
    expect(snapRightEdge.startSec).toBe(3.0);
    expect(snapRightEdge.snappedToSec).toBe(5.0);

    // 5-frame step at 30fps (5/30 = 0.1667s)
    expect(stepTimelineByFrames(1.0, 30, 5, 10)).toBeCloseTo(1.167, 3);
    expect(stepTimelineByFrames(1.0, 30, -5, 10)).toBeCloseTo(0.833, 3);
  });

  it('deletes gaps on TTS, subtitle, and text tracks and shifts all right-side clips on that track', () => {
    const project = createEmptyProject('track-gaps', 'shorts');
    project.timeline.audioClips = [
      {
        id: 't1',
        track: 'tts',
        name: 'TTS 1',
        filePath: '/tmp/t1.wav',
        sourceDurationSec: 2,
        startSec: 1,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
      {
        id: 't2',
        track: 'tts',
        name: 'TTS 2',
        filePath: '/tmp/t2.wav',
        sourceDurationSec: 2,
        startSec: 5,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
      {
        id: 't3',
        track: 'tts',
        name: 'TTS 3',
        filePath: '/tmp/t3.wav',
        sourceDurationSec: 2,
        startSec: 8,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];
    project.timeline.subtitles = [
      {
        id: 's1',
        text: 'one',
        startSec: 0,
        endSec: 2,
        presetId: 'classic-youtube',
        words: [],
      },
      {
        id: 's2',
        text: 'two',
        startSec: 4.5,
        endSec: 6.5,
        presetId: 'classic-youtube',
        words: [{ word: 'two', startSec: 4.5, endSec: 6.5 }],
      },
      {
        id: 's3',
        text: 'three',
        startSec: 8,
        endSec: 10,
        presetId: 'classic-youtube',
        words: [],
      },
    ];

    const ttsGaps = computeSpanTrackGaps(
      'tts',
      project.timeline.audioClips.map((a) => ({
        id: a.id,
        startSec: a.startSec,
        endSec: a.startSec + (a.trimEndSec - a.trimStartSec),
      })),
    );
    expect(ttsGaps).toHaveLength(2);
    expect(ttsGaps[0]).toMatchObject({ anchorId: 't2', startSec: 3, endSec: 5, durationSec: 2 });

    const afterTts = deleteTimelineTrackGap(project.timeline, 'tts', 't2');
    expect(afterTts.deletedGapSec).toBe(2);
    expect(afterTts.timeline.audioClips.map((a) => a.startSec)).toEqual([1, 3, 6]);
    // Subtitles untouched when deleting TTS gap
    expect(afterTts.timeline.subtitles.map((s) => s.startSec)).toEqual([0, 4.5, 8]);

    const afterSub = deleteTimelineTrackGap(afterTts.timeline, 'subtitle', 's2');
    expect(afterSub.deletedGapSec).toBe(2.5);
    expect(afterSub.timeline.subtitles.map((s) => [s.startSec, s.endSec])).toEqual([
      [0, 2],
      [2, 4],
      [5.5, 7.5],
    ]);
    expect(afterSub.timeline.subtitles[1].words[0]).toMatchObject({
      startSec: 2,
      endSec: 4,
    });
  });

  it('restores transition overlap when separated video clips are brought back together', () => {
    const c1 = makeClip('c1', 3);
    const c2Separated = { ...makeClip('c2', 3), startSec: 5 };
    const transitions = {
      c1: { id: 'tr1', afterClipId: 'c1', type: 'fade' as const, durationSec: 1 },
    };

    // With gap (3s -> 5s), transition overlap is 0
    const separatedWins = computeClipWindows([c1, c2Separated], transitions);
    expect(separatedWins[1].timelineStartSec).toBe(5);
    expect(separatedWins[1].transitionInSec).toBe(0);

    // When c2 is dragged back to touch c1's end (startSec: 3), transition overlap (1s) applies
    const c2Touching = { ...makeClip('c2', 3), startSec: 3 };
    const touchingWins = computeClipWindows([c1, c2Touching], transitions);
    expect(touchingWins[1].timelineStartSec).toBe(2);
    expect(touchingWins[1].transitionInSec).toBe(1);
    expect(touchingWins[0].transitionOutSec).toBe(1);
  });

  it('clears transition and moves clip to dragged position when separating a clip with transition', () => {
    const project = createEmptyProject('drag-clear-trans', 'shorts');
    project.timeline.videoClips = [makeClip('c1', 3), makeClip('c2', 3)];
    project.timeline.transitions = {
      c1: { id: 'tr1', afterClipId: 'c1', type: 'fade', durationSec: 1 },
    };

    const snapshot = {
      clipStarts: { c2: 2 },
      audioStarts: {},
      subtitleRanges: {},
      textRanges: {},
    };
    const shifted = shiftSelectedTimelineItems(
      project.timeline,
      { clipIds: ['c2'], audioIds: [], subtitleIds: [], textIds: [] },
      snapshot,
      2.5,
    );

    expect(shifted.transitions.c1).toBeUndefined();
    expect(shifted.videoClips[1].startSec).toBe(4.5);
    const wins = computeClipWindows(shifted.videoClips, shifted.transitions);
    expect(wins[1].timelineStartSec).toBe(4.5);
    expect(wins[1].transitionInSec).toBe(0);
  });

  it('handles A4 sfx clips independently for gap deletion, playhead trim, and track drop allowlist', () => {
    const project = createEmptyProject('sfx-track-test', 'shorts');
    project.timeline.audioClips = [
      {
        id: 'tts1',
        track: 'tts',
        name: 'TTS 1',
        filePath: '/tmp/tts1.wav',
        sourceDurationSec: 2,
        startSec: 1,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
      {
        id: 'sfx1',
        track: 'sfx',
        name: 'Whoosh',
        filePath: '/tmp/whoosh.wav',
        sourceDurationSec: 4,
        startSec: 2,
        trimStartSec: 0,
        trimEndSec: 4,
        volume: 0.8,
        fadeInSec: 0.1,
        fadeOutSec: 0.2,
        loop: false,
      },
      {
        id: 'sfx2',
        track: 'sfx',
        name: 'Ding',
        filePath: '/tmp/ding.wav',
        sourceDurationSec: 2,
        startSec: 8,
        trimStartSec: 0,
        trimEndSec: 2,
        volume: 1,
        fadeInSec: 0,
        fadeOutSec: 0,
        loop: false,
      },
    ];

    const gapRes = deleteTimelineTrackGap(project.timeline, 'sfx', 'sfx2');
    expect(gapRes.deletedGapSec).toBe(2);
    expect(gapRes.timeline.audioClips.find((a) => a.id === 'sfx2')?.startSec).toBe(6);
    // TTS clip on A2 must remain untouched
    expect(gapRes.timeline.audioClips.find((a) => a.id === 'tts1')?.startSec).toBe(1);

    const trimRes = trimSelectedTimelineItemsAtPlayhead(
      gapRes.timeline,
      { clipIds: [], audioIds: ['sfx1'], subtitleIds: [], textIds: [], aiDisclosure: false },
      3.5,
      'right',
    );
    expect(trimRes.didTrim).toBe(true);
    expect(trimRes.timeline.audioClips.find((a) => a.id === 'sfx1')?.trimEndSec).toBe(1.5);
  });
});

describe('STT speech alignment and single-clip gap bridging', () => {
  it('detects active speech region from PCM samples and aligns drifted STT words', () => {
    const sampleRate = 16000;
    const totalSec = 4.0;
    const samples = new Int16Array(sampleRate * totalSec);
    // Active voice between 0.5s and 3.0s
    for (let i = Math.floor(0.5 * sampleRate); i < Math.floor(3.0 * sampleRate); i++) {
      samples[i] = Math.round(Math.sin(i * 0.1) * 12000);
    }

    const intervals = detectSpeechIntervalsFromPcm(samples, sampleRate);
    expect(intervals.length).toBe(1);
    expect(intervals[0].startSec).toBeGreaterThanOrEqual(0.4);
    expect(intervals[0].startSec).toBeLessThanOrEqual(0.55);
    expect(intervals[0].endSec).toBeGreaterThanOrEqual(2.95);
    expect(intervals[0].endSec).toBeLessThanOrEqual(3.12);

    // Drifted STT timestamps (0.0s ~ 1.8s instead of 0.5s ~ 3.0s)
    const drifted = [
      { word: '오늘', startSec: 0.0, endSec: 0.6 },
      { word: '날씨가', startSec: 0.6, endSec: 1.2 },
      { word: '좋습니다', startSec: 1.2, endSec: 1.8 },
    ];
    const aligned = alignWordsToSpeechIntervals(drifted, totalSec, intervals);
    expect(aligned).toHaveLength(3);
    expect(aligned[0].startSec).toBeCloseTo(intervals[0].startSec, 1);
    expect(aligned[2].endSec).toBeCloseTo(intervals[0].endSec, 1);
  });

  it('bridges internal gaps between subtitles within a single narration clip', () => {
    const rawSegs = [
      {
        id: 's1',
        startSec: 0.2,
        endSec: 1.1,
        text: '첫 번째 문장',
        words: [{ word: '첫', startSec: 0.2, endSec: 1.1 }],
        presetId: 'shorts-karaoke' as const,
      },
      {
        id: 's2',
        startSec: 1.5,
        endSec: 2.4,
        text: '두 번째 문장',
        words: [{ word: '두', startSec: 1.5, endSec: 2.4 }],
        presetId: 'shorts-karaoke' as const,
      },
      {
        id: 's3',
        startSec: 2.8,
        endSec: 3.6,
        text: '세 번째 문장',
        words: [{ word: '세', startSec: 2.8, endSec: 3.6 }],
        presetId: 'shorts-karaoke' as const,
      },
    ];

    const bridged = finalizeClipSubtitles(rawSegs, {
      timelineStartSec: 5.0,
      clipDurationSec: 4.0,
      bridgeInternalGaps: true,
    });

    expect(bridged[0].startSec).toBe(5.2);
    expect(bridged[0].endSec).toBe(bridged[1].startSec);
    expect(bridged[1].startSec).toBe(6.5);
    expect(bridged[1].endSec).toBe(bridged[2].startSec);
    expect(bridged[2].startSec).toBe(7.8);
    expect(bridged[2].endSec).toBe(8.6);
  });

  it('preserves original STT timestamps for video audio with background sound when remapToSpeechEnvelope is false', () => {
    const words = [
      { word: '영상', startSec: 2.5, endSec: 3.1 },
      { word: '자막', startSec: 3.2, endSec: 4.0 },
      { word: '싱크', startSec: 4.1, endSec: 5.5 },
    ];
    // Background music/ambient sound spans the entire 8s clip
    const fullBgmIntervals = [{ startSec: 0, endSec: 8.0 }];
    const aligned = alignWordsToSpeechIntervals(words, 8.0, fullBgmIntervals, {
      remapToSpeechEnvelope: false,
    });
    expect(aligned).toHaveLength(3);
    expect(aligned[0].startSec).toBeCloseTo(2.5, 2);
    expect(aligned[2].endSec).toBeCloseTo(5.5, 2);
  });

  it('anchors words out of leading/trailing silence even when remapToSpeechEnvelope is false', () => {
    // Words shifted early into leading silence (0.1..2.1 while speech is 1.2..3.2)
    const earlyWords = [
      { word: '하나', startSec: 0.1, endSec: 1.0 },
      { word: '둘', startSec: 1.1, endSec: 2.1 },
    ];
    const shifted = alignWordsToSpeechIntervals(
      earlyWords,
      5.0,
      [{ startSec: 1.2, endSec: 3.2 }],
      { remapToSpeechEnvelope: false },
    );
    expect(shifted[0].startSec).toBeCloseTo(1.2, 2);
    expect(shifted[1].endSec).toBeCloseTo(3.2, 2);

    // Words spanning leading/trailing silence (0.0..6.0 while speech is 1.0..4.0)
    const wideWords = [
      { word: '앞', startSec: 0.0, endSec: 2.0 },
      { word: '뒤', startSec: 2.0, endSec: 6.0 },
    ];
    const clamped = alignWordsToSpeechIntervals(
      wideWords,
      6.0,
      [{ startSec: 1.0, endSec: 4.0 }],
      { remapToSpeechEnvelope: false },
    );
    expect(clamped[0].startSec).toBeCloseTo(1.0, 2);
    expect(clamped[1].endSec).toBeCloseTo(4.0, 2);
  });
});

describe('rippleMakeRoomAtTime', () => {
  it('splits spanning items at playhead and shifts all right-side tracks by inserted duration', () => {
    let seq = 0;
    const nextId = () => `id_${++seq}`;
    const tl: TimelineState = {
      fps: 30,
      videoClips: [
        {
          id: 'v1',
          name: 'Clip 1',
          filePath: '/v1.mp4',
          sourceDurationSec: 10,
          trimStartSec: 0,
          trimEndSec: 10,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
        {
          id: 'v2',
          name: 'Clip 2',
          filePath: '/v2.mp4',
          sourceDurationSec: 5,
          trimStartSec: 0,
          trimEndSec: 5,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
      ],
      transitions: {},
      audioClips: [
        {
          id: 'a1',
          track: 'tts',
          name: 'Voice',
          filePath: '/tts.wav',
          sourceDurationSec: 4,
          startSec: 6,
          trimStartSec: 0,
          trimEndSec: 4,
          volume: 1,
          fadeInSec: 0,
          fadeOutSec: 0,
          loop: false,
        },
      ],
      subtitles: [
        {
          id: 's1',
          startSec: 1,
          endSec: 3,
          text: '앞 자막',
          words: [{ word: '앞', startSec: 1, endSec: 3 }],
          presetId: 'shorts-karaoke',
        },
        {
          id: 's2',
          startSec: 6,
          endSec: 8,
          text: '뒤 자막',
          words: [{ word: '뒤', startSec: 6, endSec: 8 }],
          presetId: 'shorts-karaoke',
        },
      ],
      textOverlays: [
        {
          id: 't1',
          text: '오버레이',
          startSec: 5,
          endSec: 9,
          xPercent: 50,
          yPercent: 20,
          fontSize: 40,
          fontFamily: 'default',
          color: '#FFFFFF',
          bgColor: 'transparent',
          strokeColor: '#000000',
          strokeWidth: 2,
          bold: true,
          maxWidthPercent: 80,
          rotation: 0,
          animation: 'none',
          align: 'center',
        },
      ],
      audioMix: {
        clipMasterVolume: 1,
        ttsMasterVolume: 1,
        bgmMasterVolume: 0.3,
        sfxMasterVolume: 1,
        autoDucking: false,
        duckingAmountDb: -12,
      },
      defaultSubtitlePreset: 'shorts-karaoke',
    };

    const res = rippleMakeRoomAtTime(tl, 4, 3, nextId);
    // v1 (0..10) was split at 4s -> left (0..4) and right (7..13); v2 shifted from 10..15 to 13..18
    const wins = computeClipWindows(res.videoClips, res.transitions);
    expect(wins).toHaveLength(3);
    expect(wins[0].timelineStartSec).toBeCloseTo(0, 2);
    expect(wins[0].timelineEndSec).toBeCloseTo(4, 2);
    expect(wins[1].timelineStartSec).toBeCloseTo(7, 2);
    expect(wins[1].timelineEndSec).toBeCloseTo(13, 2);
    expect(wins[2].timelineStartSec).toBeCloseTo(13, 2);

    // Right-side TTS shifted by +3s (6 -> 9)
    expect(res.audioClips[0].startSec).toBe(9);
    // Left subtitle untouched, right subtitle shifted by +3s (6..8 -> 9..11)
    expect(res.subtitles[0].startSec).toBe(1);
    expect(res.subtitles[1].startSec).toBe(9);
    expect(res.subtitles[1].endSec).toBe(11);
    // Right text overlay shifted by +3s (5..9 -> 8..12)
    expect(res.textOverlays[0].startSec).toBe(8);
    expect(res.textOverlays[0].endSec).toBe(12);
  });
});

describe('rippleResizeTimelineItem', () => {
  it('resizes a video clip and ripple-shifts all right-side tracks by the duration delta', () => {
    const tl: TimelineState = {
      fps: 30,
      videoClips: [
        {
          id: 'v1',
          name: 'Clip 1',
          filePath: '/v1.mp4',
          sourceDurationSec: 10,
          trimStartSec: 0,
          trimEndSec: 6,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
        {
          id: 'v2',
          name: 'Clip 2',
          filePath: '/v2.mp4',
          sourceDurationSec: 5,
          trimStartSec: 0,
          trimEndSec: 5,
          speed: 1,
          volume: 1,
          muted: false,
          hasAudio: true,
        },
      ],
      transitions: {},
      audioClips: [
        {
          id: 'a1',
          track: 'tts',
          name: 'Voice',
          filePath: '/tts.wav',
          sourceDurationSec: 4,
          startSec: 6,
          trimStartSec: 0,
          trimEndSec: 4,
          volume: 1,
          fadeInSec: 0,
          fadeOutSec: 0,
          loop: false,
        },
      ],
      subtitles: [
        {
          id: 's1',
          startSec: 6.5,
          endSec: 9,
          text: '뒤 자막',
          words: [{ word: '뒤', startSec: 6.5, endSec: 9 }],
          presetId: 'shorts-karaoke',
        },
      ],
      textOverlays: [
        {
          id: 't1',
          text: '오버레이',
          startSec: 7,
          endSec: 10,
          xPercent: 50,
          yPercent: 20,
          fontSize: 40,
          fontFamily: 'default',
          color: '#FFFFFF',
          bgColor: 'transparent',
          strokeColor: '#000000',
          strokeWidth: 2,
          bold: true,
          maxWidthPercent: 80,
          rotation: 0,
          animation: 'none',
          align: 'center',
        },
      ],
      audioMix: {
        clipMasterVolume: 1,
        ttsMasterVolume: 1,
        bgmMasterVolume: 0.3,
        sfxMasterVolume: 1,
        autoDucking: false,
        duckingAmountDb: -12,
      },
      defaultSubtitlePreset: 'shorts-karaoke',
    };

    // Shorten v1 from 6s to 4s (delta = -2s)
    const shrunk = rippleResizeTimelineItem(tl, { kind: 'video', id: 'v1', durationSec: 4 });
    expect(shrunk.deltaSec).toBe(-2);
    expect(shrunk.timeline.videoClips[0].trimEndSec).toBe(4);
    expect(shrunk.timeline.audioClips[0].startSec).toBe(4);
    expect(shrunk.timeline.subtitles[0].startSec).toBe(4.5);
    expect(shrunk.timeline.subtitles[0].endSec).toBe(7);
    expect(shrunk.timeline.textOverlays[0].startSec).toBe(5);
    expect(shrunk.timeline.textOverlays[0].endSec).toBe(8);

    // Extend v1 from 6s to 9s (delta = +3s)
    const extended = rippleResizeTimelineItem(tl, { kind: 'video', id: 'v1', durationSec: 9 });
    expect(extended.deltaSec).toBe(3);
    expect(extended.timeline.videoClips[0].trimEndSec).toBe(9);
    expect(extended.timeline.audioClips[0].startSec).toBe(9);
    expect(extended.timeline.subtitles[0].startSec).toBe(9.5);
    expect(extended.timeline.textOverlays[0].startSec).toBe(10);
  });
});

describe('updateVideoClipWithRipple', () => {
  it('shifts all subsequent V1 clips with explicit startSec when trimming an earlier clip', () => {
    const clips: VideoClip[] = [
      { ...makeClip('img', 5), startSec: 0 },
      makeClip('v1', 8), // contiguous (startSec undefined) -> 5..13
      { ...makeClip('v2', 7.9), startSec: 13 }, // explicit startSec -> 13..20.9
      { ...makeClip('v3', 7), startSec: 20.9 }, // explicit startSec -> 20.9..27.9
      makeClip('v4', 5.5), // contiguous -> 27.9..33.4
    ];

    // Shrink img trimEndSec from 5s to 2s (delta = -3s)
    const shrunk = updateVideoClipWithRipple(clips, {}, 'img', { trimEndSec: 2 });
    const winShrunk = computeClipWindows(shrunk, {});
    expect(winShrunk.map((w) => [w.timelineStartSec, Number(w.timelineEndSec.toFixed(1))])).toEqual([
      [0, 2],
      [2, 10],
      [10, 17.9],
      [17.9, 24.9],
      [24.9, 30.4],
    ]);

    // Extend img back from 2s to 5s (delta = +3s)
    const extended = updateVideoClipWithRipple(shrunk, {}, 'img', { trimEndSec: 5 });
    const winExt = computeClipWindows(extended, {});
    expect(winExt.map((w) => [w.timelineStartSec, Number(w.timelineEndSec.toFixed(1))])).toEqual([
      [0, 5],
      [5, 13],
      [13, 20.9],
      [20.9, 27.9],
      [27.9, 33.4],
    ]);
  });

  it('does not shift subsequent clips when left-edge trim keeps timeline end fixed', () => {
    const clips: VideoClip[] = [
      { ...makeClip('v0', 5), startSec: 0 },
      { ...makeClip('v1', 6), startSec: 7 },
    ];
    const next = updateVideoClipWithRipple(clips, {}, 'v0', { startSec: 1, trimStartSec: 1 });
    expect(next[1].startSec).toBe(7);
  });
});

describe('updateVideoClipWithoutRipple', () => {
  it('changes only the target clip length and pins the following clip in place when shrinking', () => {
    const clips: VideoClip[] = [
      { ...makeClip('img', 5), startSec: 0 },
      makeClip('v1', 8), // contiguous -> 5..13
      makeClip('v2', 6), // contiguous -> 13..19
    ];

    const shrunk = updateVideoClipWithoutRipple(clips, {}, 'img', { trimEndSec: 2 });
    const winShrunk = computeClipWindows(shrunk, {});
    expect(winShrunk.map((w) => [w.timelineStartSec, w.timelineEndSec])).toEqual([
      [0, 2],
      [5, 13],
      [13, 19],
    ]);
  });
});

describe('syncSubtitlesForVideoClipUpdate', () => {
  it('shifts right-side subtitles when an earlier V1 clip length changes with ripple', () => {
    const beforeClips: VideoClip[] = [
      { ...makeClip('img', 5), startSec: 0 },
      makeClip('v1', 8), // 5..13
      { ...makeClip('v2', 7), startSec: 13 }, // 13..20
    ];
    const afterClips = updateVideoClipWithRipple(beforeClips, {}, 'img', { trimEndSec: 2 });
    const subs = [
      {
        id: 's1',
        startSec: 6,
        endSec: 8,
        text: '첫 자막',
        words: [{ word: '첫 자막', startSec: 6, endSec: 8 }],
        presetId: 'shorts-karaoke' as const,
      },
      {
        id: 's2',
        startSec: 14,
        endSec: 16.5,
        text: '둘째 자막',
        words: [{ word: '둘째 자막', startSec: 14, endSec: 16.5 }],
        presetId: 'shorts-karaoke' as const,
      },
    ];

    const synced = syncSubtitlesForVideoClipUpdate(subs, beforeClips, afterClips, {}, 'img', true);
    expect(synced[0].startSec).toBe(3);
    expect(synced[0].endSec).toBe(5);
    expect(synced[0].words[0]).toEqual({ word: '첫 자막', startSec: 3, endSec: 5 });
    expect(synced[1].startSec).toBe(11);
    expect(synced[1].endSec).toBe(13.5);
  });

  it('remaps subtitles inside a clip when trimStartSec or speed changes', () => {
    const beforeClips: VideoClip[] = [makeClip('v0', 10), makeClip('v1', 6)];
    const afterClips = updateVideoClipWithRipple(beforeClips, {}, 'v0', { speed: 2 });
    const subs = [
      {
        id: 's_in',
        startSec: 2,
        endSec: 6,
        text: '클립 안 자막',
        words: [{ word: '클립', startSec: 2, endSec: 4 }],
        presetId: 'shorts-karaoke' as const,
      },
      {
        id: 's_after',
        startSec: 11,
        endSec: 13,
        text: '뒤 자막',
        words: [{ word: '뒤', startSec: 11, endSec: 13 }],
        presetId: 'shorts-karaoke' as const,
      },
    ];

    const synced = syncSubtitlesForVideoClipUpdate(subs, beforeClips, afterClips, {}, 'v0', true);
    expect(synced[0].startSec).toBe(1);
    expect(synced[0].endSec).toBe(3);
    expect(synced[0].words[0]).toEqual({ word: '클립', startSec: 1, endSec: 2 });
    expect(synced[1].startSec).toBe(6);
    expect(synced[1].endSec).toBe(8);
  });
});

describe('frame-boundary playhead & right-of-playhead preview', () => {
  it('snaps arbitrary playhead times to exact frame boundaries', () => {
    expect(snapTimeToFrameBoundary(1.01, 30)).toBeCloseTo(1.0, 6);
    expect(snapTimeToFrameBoundary(1.02, 30)).toBeCloseTo(1 + 1 / 30, 6);
    expect(snapTimeToFrameBoundary(5.999, 30, 5.5)).toBeCloseTo(5.5, 6);
  });

  it('resolves exact cut boundaries to the right-side clip and samples inside the right frame when paused', () => {
    const clips: VideoClip[] = [makeClip('a', 5), makeClip('b', 5)];
    const wins = computeClipWindows(clips, {});
    const stateAtCut = resolvePreviewPlaybackState(wins, {}, 5);
    expect(stateAtCut.activeWindow?.clip.id).toBe('b');

    const pausedSrc = resolveRightOfPlayheadSourceTime(0, 5, 0, 1, 30, false);
    expect(pausedSrc).toBeGreaterThan(0);
    expect(pausedSrc).toBeLessThan(1 / 30);

    const playingSrc = resolveRightOfPlayheadSourceTime(0, 5, 0, 1, 30, true);
    expect(playingSrc).toBe(0);
  });
});

describe('getSelectedTimelineItemsBounds', () => {
  it('returns exact start and end bounds for selected clip, audio, or subtitles', () => {
    const tl: TimelineState = {
      fps: 30,
      videoClips: [makeClip('v1', 4), makeClip('v2', 6)],
      transitions: {},
      pipClips: [
        {
          id: 'p1',
          name: 'PIP',
          kind: 'image',
          filePath: '/p.png',
          startSec: 2,
          durationSec: 3.5,
          sourceDurationSec: 3.5,
          trimStartSec: 0,
          trimEndSec: 3.5,
          xPercent: 50,
          yPercent: 50,
          widthPercent: 30,
          opacity: 1,
          borderRadius: 0,
          borderEnabled: false,
          borderColor: '#FFFFFF',
          borderWidth: 2,
          rotation: 0,
          volume: 1,
          muted: true,
          hasAudio: false,
        },
      ],
      audioClips: [],
      subtitles: [
        {
          id: 's1',
          startSec: 1.5,
          endSec: 3,
          text: '하나',
          words: [],
          presetId: 'shorts-karaoke',
        },
        {
          id: 's2',
          startSec: 3.2,
          endSec: 5.5,
          text: '둘',
          words: [],
          presetId: 'shorts-karaoke',
        },
      ],
      textOverlays: [],
      audioMix: {
        clipMasterVolume: 1,
        ttsMasterVolume: 1,
        bgmMasterVolume: 0.3,
        sfxMasterVolume: 1,
        autoDucking: false,
        duckingAmountDb: -12,
      },
      defaultSubtitlePreset: 'shorts-karaoke',
    };

    expect(getSelectedTimelineItemsBounds(tl, { clipIds: ['v2'] })).toEqual({ startSec: 4, endSec: 10 });
    expect(getSelectedTimelineItemsBounds(tl, { pipIds: ['p1'] })).toEqual({ startSec: 2, endSec: 5.5 });
    expect(getSelectedTimelineItemsBounds(tl, { subtitleIds: ['s1', 's2'] })).toEqual({ startSec: 1.5, endSec: 5.5 });
    expect(getSelectedTimelineItemsBounds(tl, {})).toBeNull();
  });
});

describe('applyVideoTransitionWithRipple', () => {
  it('shifts all right-side items across every track when applying, resizing, and removing a transition', () => {
    const project = createEmptyProject('tr-ripple', 'shorts');
    project.timeline.videoClips = [
      {
        id: 'v1',
        name: 'v1',
        sceneId: 's1',
        filePath: '/tmp/v1.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
      {
        id: 'v2',
        name: 'v2',
        sceneId: 's2',
        filePath: '/tmp/v2.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        startSec: 5,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
      {
        id: 'v3',
        name: 'v3',
        sceneId: 's3',
        filePath: '/tmp/v3.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        startSec: 12, // intentional 2s gap after v2
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
    ];
    project.timeline.pipClips = [
      {
        id: 'pip-left',
        name: 'pip-left',
        kind: 'image',
        filePath: '/tmp/p1.png',
        sourceDurationSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        startSec: 1,
        durationSec: 2,
        xPercent: 50,
        yPercent: 50,
        widthPercent: 30,
        borderRadius: 0,
        opacity: 1,
        muted: true,
        volume: 0,
        hasAudio: false,
      },
      {
        id: 'pip-right',
        name: 'pip-right',
        kind: 'image',
        filePath: '/tmp/p2.png',
        sourceDurationSec: 3,
        trimStartSec: 0,
        trimEndSec: 3,
        startSec: 5,
        durationSec: 3,
        xPercent: 50,
        yPercent: 50,
        widthPercent: 30,
        borderRadius: 0,
        opacity: 1,
        muted: true,
        volume: 0,
        hasAudio: false,
      },
    ];
    project.timeline.audioClips = [
      {
        id: 'bgm',
        name: 'bgm',
        track: 'bgm',
        filePath: '/tmp/bgm.mp3',
        sourceDurationSec: 30,
        trimStartSec: 0,
        trimEndSec: 30,
        startSec: 0,
        volume: 0.3,
        loop: true,
        fadeInSec: 0,
        fadeOutSec: 0,
      },
      {
        id: 'sfx-right',
        name: 'sfx-right',
        track: 'sfx',
        filePath: '/tmp/sfx.mp3',
        sourceDurationSec: 2,
        trimStartSec: 0,
        trimEndSec: 2,
        startSec: 6,
        volume: 1,
        loop: false,
        fadeInSec: 0,
        fadeOutSec: 0,
      },
    ];
    project.timeline.subtitles = [
      {
        id: 'sub-left',
        startSec: 0.5,
        endSec: 4.5,
        text: '왼쪽',
        words: [{ word: '왼쪽', startSec: 0.5, endSec: 4.5 }],
        presetId: 'shorts-karaoke',
      },
      {
        id: 'sub-right',
        startSec: 5,
        endSec: 9,
        text: '오른쪽',
        words: [{ word: '오른쪽', startSec: 5, endSec: 9 }],
        presetId: 'shorts-karaoke',
      },
    ];
    project.timeline.textOverlays = [
      {
        id: 'txt-right',
        text: '텍스트',
        startSec: 5.5,
        endSec: 8.5,
        xPercent: 50,
        yPercent: 20,
        maxWidthPercent: 80,
        rotation: 0,
        animation: 'none',
        align: 'center',
        fontSize: 40,
        fontFamily: 'Pretendard',
        color: '#FFFFFF',
        bgColor: 'transparent',
        strokeColor: '#000000',
        strokeWidth: 2,
        bold: true,
      },
    ];
    project.timeline.aiDisclosure = {
      enabled: true,
      text: 'AI 활용',
      startSec: 12,
      durationSec: 3,
      xPercent: 50,
      yPercent: 8,
      fontSize: 35,
      color: '#FFFFFF',
      bgColor: 'rgba(0,0,0,0.55)',
      bold: true,
    };

    // 1. Apply 1.0s fade after v1 -> overlap is 1s, right-side items shift -1s
    const applied = applyVideoTransitionWithRipple(project.timeline, 'v1', 'fade', 1.0, 't1');
    const wins1 = computeClipWindows(applied.videoClips, applied.transitions);
    expect(wins1.map((w) => [w.timelineStartSec, w.timelineEndSec])).toEqual([
      [0, 5],
      [4, 9],
      [11, 16], // 2s gap preserved (9 -> 11)
    ]);
    expect(applied.pipClips?.find((p) => p.id === 'pip-left')?.startSec).toBe(1);
    expect(applied.pipClips?.find((p) => p.id === 'pip-right')?.startSec).toBe(4);
    expect(applied.audioClips.find((a) => a.id === 'bgm')?.startSec).toBe(0);
    expect(applied.audioClips.find((a) => a.id === 'sfx-right')?.startSec).toBe(5);
    expect(applied.subtitles.find((s) => s.id === 'sub-left')?.startSec).toBe(0.5);
    expect(applied.subtitles.find((s) => s.id === 'sub-right')?.startSec).toBe(4);
    expect(applied.subtitles.find((s) => s.id === 'sub-right')?.endSec).toBe(8);
    expect(applied.subtitles.find((s) => s.id === 'sub-right')?.words[0]).toEqual({
      word: '오른쪽',
      startSec: 4,
      endSec: 8,
    });
    expect(applied.textOverlays[0].startSec).toBe(4.5);
    expect(applied.textOverlays[0].endSec).toBe(7.5);
    expect(applied.aiDisclosure?.startSec).toBe(11);

    // 2. Reduce transition to 0.4s -> right-side items shift +0.6s
    const resized = applyVideoTransitionWithRipple(applied, 'v1', 'fade', 0.4, 't1');
    const wins2 = computeClipWindows(resized.videoClips, resized.transitions);
    expect(wins2.map((w) => [w.timelineStartSec, w.timelineEndSec])).toEqual([
      [0, 5],
      [4.6, 9.6],
      [11.6, 16.6],
    ]);
    expect(resized.pipClips?.find((p) => p.id === 'pip-right')?.startSec).toBe(4.6);
    expect(resized.subtitles.find((s) => s.id === 'sub-right')?.startSec).toBe(4.6);

    // 3. Remove transition -> right-side items restore to original positions
    const removed = applyVideoTransitionWithRipple(resized, 'v1', 'none');
    const wins3 = computeClipWindows(removed.videoClips, removed.transitions);
    expect(wins3.map((w) => [w.timelineStartSec, w.timelineEndSec])).toEqual([
      [0, 5],
      [5, 10],
      [12, 17],
    ]);
    expect(removed.pipClips?.find((p) => p.id === 'pip-right')?.startSec).toBe(5);
    expect(removed.audioClips.find((a) => a.id === 'sfx-right')?.startSec).toBe(6);
    expect(removed.subtitles.find((s) => s.id === 'sub-right')?.startSec).toBe(5);
    expect(removed.textOverlays[0].startSec).toBe(5.5);
    expect(removed.aiDisclosure?.startSec).toBe(12);
  });
});

describe('linked video speech subtitles sync', () => {
  it('moves linked subtitles when dragging a video clip without double-shifting', () => {
    const project = createEmptyProject('linked-sub-drag', 'shorts');
    project.timeline.videoClips = [
      {
        id: 'v1',
        name: 'v1',
        sceneId: 's1',
        filePath: '/tmp/v1.mp4',
        sourceDurationSec: 5,
        trimStartSec: 0,
        trimEndSec: 5,
        startSec: 2,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
    ];
    project.timeline.subtitles = [
      {
        id: 'sub-linked',
        startSec: 2.5,
        endSec: 4.5,
        text: '영상 자막',
        words: [{ word: '영상 자막', startSec: 2.5, endSec: 4.5 }],
        presetId: 'shorts-karaoke',
        sourceClipId: 'v1',
        sourceClipKind: 'video',
      },
      {
        id: 'sub-unlinked',
        startSec: 2.5,
        endSec: 4.5,
        text: '수동 자막',
        words: [],
        presetId: 'shorts-karaoke',
      },
    ];

    const moved = shiftSelectedTimelineItems(
      project.timeline,
      {
        clipIds: ['v1'],
        audioIds: [],
        subtitleIds: ['sub-linked'],
        textIds: [],
      },
      {
        clipStarts: { v1: 2 },
        audioStarts: {},
        subtitleRanges: {
          'sub-linked': {
            startSec: 2.5,
            endSec: 4.5,
            words: [{ word: '영상 자막', startSec: 2.5, endSec: 4.5 }],
          },
        },
        textRanges: {},
      },
      3,
    );

    expect(moved.videoClips[0].startSec).toBe(5);
    expect(moved.subtitles[0].startSec).toBe(5.5);
    expect(moved.subtitles[0].endSec).toBe(7.5);
    expect(moved.subtitles[0].words[0]).toEqual({
      word: '영상 자막',
      startSec: 5.5,
      endSec: 7.5,
    });
    expect(moved.subtitles[1].startSec).toBe(2.5);
  });

  it('syncs linked subtitles on clip reorder and re-links second half on split', () => {
    const clips = [
      {
        id: 'v1',
        name: 'v1',
        sceneId: 's1',
        filePath: '/tmp/v1.mp4',
        sourceDurationSec: 4,
        trimStartSec: 0,
        trimEndSec: 4,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
      {
        id: 'v2',
        name: 'v2',
        sceneId: 's2',
        filePath: '/tmp/v2.mp4',
        sourceDurationSec: 6,
        trimStartSec: 0,
        trimEndSec: 6,
        speed: 1,
        volume: 1,
        muted: false,
        hasAudio: false,
      },
    ];
    const subs = [
      {
        id: 's1',
        startSec: 0.5,
        endSec: 3.5,
        text: '첫째',
        words: [{ word: '첫째', startSec: 0.5, endSec: 3.5 }],
        presetId: 'shorts-karaoke' as const,
        sourceClipId: 'v1',
        sourceClipKind: 'video' as const,
      },
      {
        id: 's2',
        startSec: 4.5,
        endSec: 7.5,
        text: '둘째',
        words: [{ word: '둘째', startSec: 4.5, endSec: 7.5 }],
        presetId: 'shorts-karaoke' as const,
        sourceClipId: 'v2',
        sourceClipKind: 'video' as const,
      },
    ];

    const reordered = reorderVideoClip(clips, 0, 1);
    const synced = syncLinkedSubtitlesForClipWindows(subs, clips, {}, reordered, {});
    // v1 moved 0 -> 6 (+6), v2 moved 4 -> 0 (-4)
    expect(synced[0].startSec).toBe(6.5);
    expect(synced[0].endSec).toBe(9.5);
    expect(synced[1].startSec).toBe(0.5);
    expect(synced[1].endSec).toBe(3.5);

    const relinked = relinkSubtitlesAfterVideoSplit(
      [
        {
          id: 'a',
          startSec: 0.5,
          endSec: 1.5,
          text: '앞',
          words: [],
          presetId: 'shorts-karaoke',
          sourceClipId: 'v2',
          sourceClipKind: 'video',
        },
        {
          id: 'b',
          startSec: 3.2,
          endSec: 4.8,
          text: '뒤',
          words: [],
          presetId: 'shorts-karaoke',
          sourceClipId: 'v2',
          sourceClipKind: 'video',
        },
      ],
      'v2',
      'v2-part2',
      3.0,
    );
    expect(relinked[0].sourceClipId).toBe('v2');
    expect(relinked[1].sourceClipId).toBe('v2-part2');
  });

  it('places a duplicated video clip at target time across gaps, between clips, or at start', () => {
    const c1 = makeClip('c1', 3);
    const c2 = makeClip('c2', 4);
    const c1Copy = makeClip('c1-copy', 3);
    const initial = [c1, c1Copy, c2];

    const afterLastWithGap = placeVideoClipAtTime(initial, {}, 'c1-copy', 10.5);
    expect(afterLastWithGap.map((c) => c.id)).toEqual(['c1', 'c2', 'c1-copy']);
    expect(afterLastWithGap[2].startSec).toBe(10.5);

    const between = placeVideoClipAtTime(afterLastWithGap, {}, 'c1-copy', 4.0);
    expect(between.map((c) => c.id)).toEqual(['c1', 'c1-copy', 'c2']);
    expect(between[1].startSec).toBe(4.0);

    const atStart = placeVideoClipAtTime(between, {}, 'c1-copy', 0);
    expect(atStart.map((c) => c.id)).toEqual(['c1-copy', 'c1', 'c2']);
    expect(atStart[0].startSec).toBeUndefined();
  });

  it('resolves, activates, and computes duration/keys for copied AI disclosure extraSpans', () => {
    const project = createEmptyProject('ai-copy', 'shorts');
    project.timeline.aiDisclosure = {
      ...resolveAiDisclosure(project.timeline),
      enabled: true,
      startSec: 0,
      durationSec: 3,
      animation: 'none',
      extraSpans: [
        { id: 'copy-1', startSec: 12, durationSec: 2.5 },
        { id: '', startSec: 5, durationSec: 1 },
      ],
    };

    const resolved = resolveAiDisclosure(project.timeline);
    expect(resolved.extraSpans).toEqual([{ id: 'copy-1', startSec: 12, durationSec: 2.5 }]);
    expect(getAiDisclosureSpans(resolved)).toEqual([
      { id: 'primary', startSec: 0, durationSec: 3 },
      { id: 'copy-1', startSec: 12, durationSec: 2.5 },
    ]);
    expect(findActiveAiDisclosureSpan(resolved, 1.0)?.id).toBe('primary');
    expect(findActiveAiDisclosureSpan(resolved, 5.0)).toBeNull();
    expect(findActiveAiDisclosureSpan(resolved, 13.0)?.id).toBe('copy-1');
    expect(computeTotalTimelineDuration(project.timeline)).toBe(14.5);
    expect(computeOverlayFrameKey(project.timeline, 13.0, 390)).toContain('ai:copy-1:static');
  });
});
