import React, { useState } from 'react';
import {
  FolderPlus,
  Settings,
  Smartphone,
  Monitor,
  Trash2,
  CheckCircle2,
  Pencil,
  Check,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { ProjectSummary, VideoFormat } from '../../shared/types';

interface SidebarNavProps {
  onOpenPrivacy: () => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({ onOpenPrivacy }) => {
  const {
    projects,
    project,
    createProject,
    openProject,
    renameProject,
    deleteProject,
    setSettingsOpen,
    settings,
    diagnostics,
    ffmpegInstalling,
    ffmpegInstallProgress,
    museCliInstalling,
    museCliInstallProgress,
    whisperInstalling,
    whisperInstallProgress,
    sa3Installing,
    sa3InstallProgress,
  } = useAppStore();

  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newFormat, setNewFormat] = useState<VideoFormat>('shorts');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await createProject(newName.trim(), newFormat);
    setNewName('');
    setNewFormat('shorts');
    setNewOpen(false);
  };

  const startEditing = (item: ProjectSummary) => {
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setEditingName(item.name);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditingName('');
  };

  const handleRenameSubmit = async (e: React.FormEvent, item: ProjectSummary) => {
    e.preventDefault();
    if (renaming) return;
    const trimmed = editingName.trim();
    if (!trimmed || trimmed === item.name) {
      cancelEditing();
      return;
    }
    setRenaming(true);
    try {
      const ok = await renameProject(item.id, trimmed);
      if (ok) {
        cancelEditing();
      }
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmDelete = async (projectId: string) => {
    if (deletingId) return;
    setDeletingId(projectId);
    try {
      await deleteProject(projectId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <aside className="w-80 shrink-0 border-r border-zinc-800 bg-zinc-900/70 flex flex-col select-none">
      <div
        className={`px-4 flex items-center gap-3.5 border-b border-zinc-800 app-drag ${
          diagnostics?.platform === 'darwin' ? 'pt-9 pb-4' : 'py-3.5'
        }`}
      >
        <img
          src="./app-icon.png"
          alt="이야기샘 스튜디오"
          className="w-16 h-16 rounded-2xl shadow-lg shadow-cyan-500/20 object-cover shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[27px] leading-tight font-bold tracking-tight text-white truncate">
            이야기샘 스튜디오
          </div>
          <div className="flex items-baseline gap-1.5 mt-0.5 min-w-0">
            <span className="text-base text-zinc-400 truncate">Iyagi Saem Studio</span>
            <span className="text-[11px] font-mono text-zinc-500 shrink-0">
              v{typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '1.1.2'}
            </span>
          </div>
        </div>
      </div>

      <div className="p-3">
        <button
          onClick={() => setNewOpen((v) => !v)}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition cursor-pointer"
        >
          <FolderPlus className="w-4 h-4" />새 프로젝트 만들기
        </button>

        {newOpen && (
          <form
            onSubmit={handleCreate}
            className="mt-2.5 p-3 rounded-lg bg-zinc-950 border border-zinc-700 space-y-2.5"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="프로젝트 이름..."
              autoFocus
              className="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setNewFormat('shorts')}
                className={`flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                  newFormat === 'shorts'
                    ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                9:16 쇼츠
              </button>
              <button
                type="button"
                onClick={() => setNewFormat('longform')}
                className={`flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                  newFormat === 'longform'
                    ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                16:9 롱폼
              </button>
            </div>
            <div className="flex gap-1.5">
              <button
                type="submit"
                className="flex-1 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white cursor-pointer"
              >
                생성
              </button>
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-300 cursor-pointer"
              >
                취소
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="px-3 pb-1 text-[12px] font-semibold text-zinc-500 uppercase tracking-wider">
        프로젝트 목록 ({projects.length})
      </div>

      <div className="flex-1 overflow-y-auto px-2 space-y-1">
        {projects.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-zinc-500 space-y-1">
            <p className="text-zinc-400 font-medium">생성된 프로젝트가 없습니다.</p>
            <p>위 버튼으로 새 프로젝트를 만들어보세요.</p>
          </div>
        ) : (
          projects.map((item) => {
            const active = project?.id === item.id;
            const isEditing = editingId === item.id;
            const isConfirmingDelete = confirmDeleteId === item.id;
            const isDeleting = deletingId === item.id;

            if (isEditing) {
              return (
                <form
                  key={item.id}
                  onSubmit={(e) => void handleRenameSubmit(e, item)}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-800 border border-indigo-500/70"
                >
                  <input
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing && e.key === 'Enter') {
                        e.preventDefault();
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEditing();
                      }
                    }}
                    disabled={renaming}
                    autoFocus
                    aria-label="새 프로젝트 이름"
                    className="flex-1 min-w-0 px-2 py-1 rounded bg-zinc-950 border border-zinc-700 text-[13px] text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={renaming}
                    title="이름 저장"
                    aria-label="이름 저장"
                    className="p-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditing}
                    disabled={renaming}
                    title="취소"
                    aria-label="이름 변경 취소"
                    className="p-1 rounded bg-zinc-700 hover:bg-zinc-600 text-zinc-200 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              );
            }

            if (isConfirmingDelete) {
              return (
                <div
                  key={item.id}
                  onClick={(e) => e.stopPropagation()}
                  className="px-2.5 py-2 rounded-lg bg-red-500/10 border border-red-500/40 space-y-2"
                >
                  <p className="text-[12px] text-red-200 truncate">
                    &ldquo;{item.name}&rdquo; 삭제할까요?
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void handleConfirmDelete(item.id)}
                      className="flex-1 py-1 rounded bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                    >
                      {isDeleting ? '삭제 중...' : '삭제'}
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmDeleteId(null)}
                      className="flex-1 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 disabled:opacity-50 cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                </div>
              );
            }

            const actionButtonVisibility = active
              ? 'opacity-60 group-hover:opacity-100 focus:opacity-100'
              : 'opacity-0 group-hover:opacity-100 focus:opacity-100';

            return (
              <div
                key={item.id}
                onClick={() => {
                  setConfirmDeleteId(null);
                  void openProject(item.id);
                }}
                className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer transition ${
                  active
                    ? 'bg-zinc-800 text-white border border-zinc-700'
                    : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {item.format === 'shorts' ? (
                      <Smartphone className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                    ) : (
                      <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        startEditing(item);
                      }}
                      title={`${item.name} (더블 클릭으로 이름 변경)`}
                      className="text-[13px] font-medium truncate"
                    >
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 pl-5 text-[11px] text-zinc-500">
                    <span>{item.format === 'shorts' ? '쇼츠' : '롱폼'}</span>
                    <span>• 씬 {item.sceneCount}개</span>
                    {item.hasExportedVideo && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" /> MP4
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEditing(item);
                    }}
                    className={`${actionButtonVisibility} p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-white transition cursor-pointer`}
                    title="프로젝트 이름 변경"
                    aria-label="프로젝트 이름 변경"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      cancelEditing();
                      setConfirmDeleteId(item.id);
                    }}
                    className={`${actionButtonVisibility} p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-400 transition cursor-pointer`}
                    title="프로젝트 삭제"
                    aria-label="프로젝트 삭제"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-zinc-800 space-y-2 bg-zinc-950/50">
        <div className="text-[11px] leading-tight space-y-1 text-zinc-400">
          <div className="flex items-center justify-between gap-2">
            <span>AI 모드</span>
            <span className="text-sky-300 font-medium">
              {settings?.planProvider === 'gemini-api' && settings?.imageProvider === 'gemini-api'
                ? 'API 연동 모드'
                : '무료 웹 체험'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Gemini API (선택)</span>
            <span className={settings?.hasGeminiApiKey ? 'text-emerald-400' : 'text-zinc-400'}>
              {settings?.hasGeminiApiKey ? '연결됨' : '미설정'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Ego Browser</span>
            <span className={diagnostics?.egoBrowser.found ? 'text-emerald-400' : 'text-red-400'}>
              {diagnostics?.egoBrowser.found ? '준비됨' : '미감지'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate">FFmpeg ({diagnostics?.ffmpeg.hwEncoder})</span>
            <span
              className={
                diagnostics?.ffmpeg.found && diagnostics?.ffprobe.found
                  ? 'text-emerald-400 shrink-0'
                  : ffmpegInstalling
                    ? 'text-amber-300 shrink-0'
                    : 'text-red-400 shrink-0'
              }
            >
              {diagnostics?.ffmpeg.found && diagnostics?.ffprobe.found
                ? '준비됨'
                : ffmpegInstalling
                  ? `설치 중 (${ffmpegInstallProgress?.percent ?? 0}%)`
                  : '미감지'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Muse CLI</span>
            <span
              className={
                diagnostics?.museCli?.found
                  ? diagnostics.museCli.hasCookies
                    ? 'text-emerald-400'
                    : 'text-amber-300'
                  : museCliInstalling
                    ? 'text-amber-300'
                    : 'text-zinc-400'
              }
            >
              {diagnostics?.museCli?.found
                ? diagnostics.museCli.hasCookies
                  ? '준비됨'
                  : '설치됨 (쿠키 필요)'
                : museCliInstalling
                  ? `설치 중 (${museCliInstallProgress?.percent ?? 0}%)`
                  : '미설치'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Whisper CLI</span>
            <span
              className={
                diagnostics?.whisperCli?.found && diagnostics?.whisperCli?.hasModel
                  ? 'text-emerald-400'
                  : whisperInstalling
                    ? 'text-amber-300'
                    : 'text-zinc-400'
              }
            >
              {diagnostics?.whisperCli?.found
                ? diagnostics.whisperCli.hasModel
                  ? '준비됨'
                  : whisperInstalling
                    ? `설치 중 (${whisperInstallProgress?.percent ?? 0}%)`
                    : '모델 필요'
                : whisperInstalling
                  ? `설치 중 (${whisperInstallProgress?.percent ?? 0}%)`
                  : '미설치'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>SA3 (BGM)</span>
            <span
              className={
                diagnostics?.sa3Cli?.found &&
                (diagnostics.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx')
                  ? 'text-emerald-400'
                  : sa3Installing && sa3InstallProgress?.variant !== 'small-sfx'
                    ? 'text-amber-300'
                    : 'text-zinc-400'
              }
            >
              {diagnostics?.sa3Cli?.found &&
              (diagnostics.sa3Cli.installedModels ?? []).some((m) => m !== 'small-sfx')
                ? '준비됨'
                : sa3Installing && sa3InstallProgress?.variant !== 'small-sfx'
                  ? `설치 중 (${sa3InstallProgress?.percent ?? 0}%)`
                  : '미설치'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>SA3 (효과음)</span>
            <span
              className={
                diagnostics?.sa3Cli?.found &&
                (diagnostics.sa3Cli.installedModels ?? []).includes('small-sfx')
                  ? 'text-emerald-400'
                  : sa3Installing && sa3InstallProgress?.variant === 'small-sfx'
                    ? 'text-amber-300'
                    : 'text-zinc-400'
              }
            >
              {diagnostics?.sa3Cli?.found &&
              (diagnostics.sa3Cli.installedModels ?? []).includes('small-sfx')
                ? '준비됨'
                : sa3Installing && sa3InstallProgress?.variant === 'small-sfx'
                  ? `설치 중 (${sa3InstallProgress?.percent ?? 0}%)`
                  : '미설치'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenPrivacy}
          className="w-full flex items-center justify-center gap-2 py-1.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-zinc-100 text-xs font-medium transition cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          개인정보처리방침
        </button>

        <button
          onClick={() => setSettingsOpen(true)}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-medium transition cursor-pointer"
        >
          <Settings className="w-4 h-4" />
          환경 설정 / API / 채널 연결
        </button>
      </div>
    </aside>
  );
};
