import React, { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AlertTriangle } from 'lucide-react';
import {
  computeTotalTimelineDuration,
  findAdjacentClipBoundary,
  formatTimecode,
  getTargetTrackLabel,
  resolveAiDisclosure,
  stepTimelineByFrames,
} from '../../shared/timelineUtils';
import { useAppStore } from '../store/useAppStore';
import { InspectorPanel } from './InspectorPanel';
import { PreviewPlayer } from './PreviewPlayer';
import { ShortcutsModal } from './ShortcutsModal';
import { Timeline } from './Timeline';

export const EditorView: React.FC = () => {
  const {
    project,
    diagnostics,
    setCurrentTime,
    setIsPlaying,
    splitSelectedClipAtPlayhead,
    trimSelectedTimelineItemAtPlayhead,
    deleteSelectedTimelineItems,
    syncGeneratedClipsToTimeline,
    updateProject,
    pendingSourcePlacement,
    setPendingSourcePlacement,
    placeMediaSourceOnTimeline,
  } = useAppStore(
    useShallow((s) => ({
      project: s.project,
      diagnostics: s.diagnostics,
      setCurrentTime: s.setCurrentTime,
      setIsPlaying: s.setIsPlaying,
      splitSelectedClipAtPlayhead: s.splitSelectedClipAtPlayhead,
      trimSelectedTimelineItemAtPlayhead: s.trimSelectedTimelineItemAtPlayhead,
      deleteSelectedTimelineItems: s.deleteSelectedTimelineItems,
      syncGeneratedClipsToTimeline: s.syncGeneratedClipsToTimeline,
      updateProject: s.updateProject,
      pendingSourcePlacement: s.pendingSourcePlacement,
      setPendingSourcePlacement: s.setPendingSourcePlacement,
      placeMediaSourceOnTimeline: s.placeMediaSourceOnTimeline,
    })),
  );

  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    if (project?.id) {
      syncGeneratedClipsToTimeline();
    }
  }, [project?.id, syncGeneratedClipsToTimeline]);

  const primaryVideoClipPath =
    project?.timeline.videoClips.find((c) =>
      /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(c.filePath),
    )?.filePath ?? null;

  useEffect(() => {
    if (!project?.id || !primaryVideoClipPath) return;
    let cancelled = false;
    void window.flowcut
      .inspectMedia(primaryVideoClipPath)
      .then((meta) => {
        if (cancelled) return;
        const detected = meta?.fps;
        if (!detected || !Number.isFinite(detected) || detected < 1 || detected > 120) return;
        const curFps = useAppStore.getState().project?.timeline.fps;
        if (curFps && Math.abs(curFps - detected) < 0.01) return;
        updateProject(
          (p) => ({
            ...p,
            timeline: {
              ...p.timeline,
              fps: detected,
            },
          }),
          false,
        );
      })
      .catch(() => {
        // Ignore probe errors
      });
    return () => {
      cancelled = true;
    };
  }, [project?.id, primaryVideoClipPath, updateProject]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying(!useAppStore.getState().isPlaying);
      } else if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(
          e.key,
        )
      ) {
        e.preventDefault();
        const st = useAppStore.getState();
        if (!st.project) return;
        if (st.isPlaying) setIsPlaying(false);
        const maxDur = computeTotalTimelineDuration(st.project.timeline);
        if (e.key === 'Home') {
          setCurrentTime(0);
        } else if (e.key === 'End') {
          setCurrentTime(maxDur);
        } else if (e.key === 'ArrowLeft') {
          setCurrentTime(
            stepTimelineByFrames(
              st.currentTimeSec,
              st.project.timeline.fps,
              e.shiftKey ? -5 : -1,
              maxDur,
            ),
          );
        } else if (e.key === 'ArrowRight') {
          setCurrentTime(
            stepTimelineByFrames(
              st.currentTimeSec,
              st.project.timeline.fps,
              e.shiftKey ? 5 : 1,
              maxDur,
            ),
          );
        } else if (e.key === 'ArrowUp') {
          setCurrentTime(
            findAdjacentClipBoundary(st.project.timeline, st.currentTimeSec, 'prev'),
          );
        } else if (e.key === 'ArrowDown') {
          setCurrentTime(
            findAdjacentClipBoundary(st.project.timeline, st.currentTimeSec, 'next'),
          );
        }
      } else if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === 'KeyQ' || e.key.toLowerCase() === 'q')
      ) {
        e.preventDefault();
        trimSelectedTimelineItemAtPlayhead('left');
      } else if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === 'KeyW' || e.key.toLowerCase() === 'w')
      ) {
        e.preventDefault();
        trimSelectedTimelineItemAtPlayhead('right');
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        const st = useAppStore.getState();
        if (!st.project) return;
        const tl = st.project.timeline;
        const clipIds = tl.videoClips.map((c) => c.id);
        const audioIds = tl.audioClips.map((a) => a.id);
        const subtitleIds = tl.subtitles.map((s) => s.id);
        const textIds = tl.textOverlays.map((t) => t.id);
        const aiDisclosure = resolveAiDisclosure(tl).enabled;
        if (
          clipIds.length + audioIds.length + subtitleIds.length + textIds.length > 0 ||
          aiDisclosure
        ) {
          e.preventDefault();
          st.setMarqueeSelection({ clipIds, audioIds, subtitleIds, textIds, aiDisclosure });
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        splitSelectedClipAtPlayhead();
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const st = useAppStore.getState();
        const hasDeletableSelection =
          st.selectedClipIds.length > 0 ||
          st.selectedPipIds.length > 0 ||
          st.selectedAudioIds.length > 0 ||
          st.selectedSubtitleIds.length > 0 ||
          st.selectedTextIds.length > 0 ||
          Boolean(
            st.selectedClipId ||
              st.selectedPipId ||
              st.selectedAudioId ||
              st.selectedSubtitleId ||
              st.selectedTextId ||
              st.selectedGap,
          );
        if (hasDeletableSelection) {
          e.preventDefault();
          deleteSelectedTimelineItems();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    setCurrentTime,
    setIsPlaying,
    splitSelectedClipAtPlayhead,
    trimSelectedTimelineItemAtPlayhead,
    deleteSelectedTimelineItems,
  ]);

  if (!project) return null;

  return (
    <div className="h-full flex flex-col p-2 gap-2 overflow-hidden">
      {/* Middle: Preview + Inspector */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-2">
        <div className="col-span-12 lg:col-span-7 min-h-0">
          <PreviewPlayer />
        </div>
        <div className="col-span-12 lg:col-span-5 min-h-0">
          <InspectorPanel />
        </div>
      </div>

      {/* Bottom: Timeline */}
      <div className="h-[252px] shrink-0">
        <Timeline onOpenShortcuts={() => setShortcutsOpen(true)} />
      </div>

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        platform={diagnostics?.platform}
      />

      {/* Overlap Warning Modal when placing a media source onto an occupied track position */}
      {pendingSourcePlacement && (
        <div
          onClick={() => setPendingSourcePlacement(null)}
          className="fixed inset-0 z-[140] bg-black/65 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl bg-zinc-900 border border-amber-500/40 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-sm font-semibold text-white">대상 위치에 다른 소스가 있습니다</h3>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  <span className="text-amber-300 font-medium">
                    {getTargetTrackLabel(pendingSourcePlacement.targetTrack)}
                  </span>{' '}
                  트랙의{' '}
                  <span className="font-mono text-white">
                    {formatTimecode(pendingSourcePlacement.targetTimeSec)}
                  </span>{' '}
                  위치에 이미 다른 소스(
                  {pendingSourcePlacement.overlaps
                    .slice(0, 2)
                    .map((o) => `'${o.name}'`)
                    .join(', ')}
                  {pendingSourcePlacement.overlaps.length > 2
                    ? ` 외 ${pendingSourcePlacement.overlaps.length - 2}개`
                    : ''}
                  )가 배치되어 있습니다.
                </p>
                <p className="text-xs text-zinc-400">
                  &apos;{pendingSourcePlacement.source.name}&apos; 소스를 그래도 배치하시겠습니까?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-4 pt-1">
              <button
                type="button"
                onClick={() => setPendingSourcePlacement(null)}
                className="text-xs text-zinc-400 hover:text-white bg-transparent border-0 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const { source, targetTimeSec, targetTrack } = pendingSourcePlacement;
                  void placeMediaSourceOnTimeline(source, targetTimeSec, {
                    skipOverlapCheck: true,
                    targetTrackOverride: targetTrack,
                  });
                }}
                className="text-xs font-semibold text-amber-300 hover:text-amber-200 bg-transparent border-0 cursor-pointer"
              >
                배치하기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
