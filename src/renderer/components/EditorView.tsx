import React, { useEffect, useState } from 'react';
import {
  computeTotalTimelineDuration,
  findAdjacentClipBoundary,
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
  } = useAppStore();

  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    if (project?.id) {
      syncGeneratedClipsToTimeline();
    }
  }, [project?.id, syncGeneratedClipsToTimeline]);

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
          st.selectedAudioIds.length > 0 ||
          st.selectedSubtitleIds.length > 0 ||
          st.selectedTextIds.length > 0 ||
          Boolean(
            st.selectedClipId ||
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
      <div className="h-[260px] shrink-0">
        <Timeline onOpenShortcuts={() => setShortcutsOpen(true)} />
      </div>

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        platform={diagnostics?.platform}
      />
    </div>
  );
};
