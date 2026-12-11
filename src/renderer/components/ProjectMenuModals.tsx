import React, { useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, Monitor, Save, Smartphone, X } from 'lucide-react';
import type { VideoFormat } from '../../shared/types';
import { useAppStore } from '../store/useAppStore';
import { useDraggableModal } from '../utils/useDraggableModal';

export const NewProjectModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const createProject = useAppStore((s) => s.createProject);
  const { dragProps, handleBackdropClick } = useDraggableModal(open);
  const [name, setName] = useState('');
  const [format, setFormat] = useState<VideoFormat>('shorts');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setFormat('shorts');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await createProject(name.trim(), format);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick(onClose)}
    >
      <form
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
      >
        <div
          data-modal-drag-handle
          className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between cursor-move select-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400">
              <FolderPlus className="w-5 h-5" />
            </span>
            <h2 className="text-base font-bold text-white">새 프로젝트</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-400">프로젝트 이름</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 건강한 아침 습관"
              autoFocus
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-400">영상 비율</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFormat('shorts')}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium border cursor-pointer ${
                  format === 'shorts'
                    ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                }`}
              >
                <Smartphone className="w-4 h-4" />
                9:16 쇼츠
              </button>
              <button
                type="button"
                onClick={() => setFormat('longform')}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium border cursor-pointer ${
                  format === 'longform'
                    ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                }`}
              >
                <Monitor className="w-4 h-4" />
                16:9 롱폼
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={!name.trim() || submitting}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm font-semibold text-white cursor-pointer"
          >
            생성
          </button>
        </div>
      </form>
    </div>
  );
};

export const OpenProjectModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const projects = useAppStore((s) => s.projects);
  const activeProjectId = useAppStore((s) => s.project?.id);
  const refreshProjects = useAppStore((s) => s.refreshProjects);
  const openProject = useAppStore((s) => s.openProject);
  const openExternalProject = useAppStore((s) => s.openExternalProject);
  const setToast = useAppStore((s) => s.setToast);
  const { dragProps, handleBackdropClick } = useDraggableModal(open);

  useEffect(() => {
    if (!open) return;
    void refreshProjects();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, refreshProjects]);

  if (!open) return null;

  const handleOpenExternal = async () => {
    try {
      const ok = await openExternalProject();
      if (ok) onClose();
    } catch (err) {
      setToast(`프로젝트 열기 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick(onClose)}
    >
      <div
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
      >
        <div
          data-modal-drag-handle
          className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between cursor-move select-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400">
              <FolderOpen className="w-5 h-5" />
            </span>
            <h2 className="text-base font-bold text-white">프로젝트 열기</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            {projects.length === 0 ? (
              <div className="py-8 text-center text-sm text-zinc-500">
                저장된 프로젝트가 없습니다.
              </div>
            ) : (
              projects.map((item) => {
                const isCurrent = item.id === activeProjectId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={async () => {
                      await openProject(item.id);
                      onClose();
                    }}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 ${
                      isCurrent
                        ? 'bg-indigo-600/15 border-indigo-500/60 text-white'
                        : 'bg-zinc-950 border-zinc-800 hover:border-zinc-600 text-zinc-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{item.name}</div>
                      <div className="text-xs text-zinc-400 mt-0.5 flex items-center gap-2">
                        <span>{item.format === 'shorts' ? '9:16 쇼츠' : '16:9 롱폼'}</span>
                        <span>·</span>
                        <span>씬 {item.sceneCount}개</span>
                        <span>·</span>
                        <span>{new Date(item.updatedAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                    {isCurrent && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 shrink-0">
                        열림
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleOpenExternal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            파일(project.json)에서 열기
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};

export const SaveProjectAsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const currentName = useAppStore((s) => s.project?.name ?? '');
  const saveProjectAs = useAppStore((s) => s.saveProjectAs);
  const setToast = useAppStore((s) => s.setToast);
  const { dragProps, handleBackdropClick } = useDraggableModal(open);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(currentName ? `${currentName} 복사본` : '새 프로젝트');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, currentName, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const ok = await saveProjectAs(name.trim());
      if (ok) onClose();
    } catch (err) {
      setToast(`새 이름으로 저장 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick(onClose)}
    >
      <form
        {...dragProps}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden"
      >
        <div
          data-modal-drag-handle
          className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between cursor-move select-none"
        >
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400">
              <Save className="w-5 h-5" />
            </span>
            <h2 className="text-base font-bold text-white">프로젝트 새 이름으로 저장</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-2">
          <label className="block text-xs font-medium text-zinc-400">새 프로젝트 이름</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={!name.trim() || saving}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm font-semibold text-white cursor-pointer"
          >
            저장
          </button>
        </div>
      </form>
    </div>
  );
};
