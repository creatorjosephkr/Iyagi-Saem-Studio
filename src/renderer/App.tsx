import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Bot,
  Film,
  Image as ImageIcon,
  Youtube,
  Save,
  Sun,
  Moon,
  Home,
  Power,
  Download,
  ShieldCheck,
} from 'lucide-react';
import { computeTotalTimelineDuration } from '../shared/timelineUtils';
import { EditorView } from './components/EditorView';
import { ExportModal } from './components/ExportModal';
import { GeneratorView } from './components/GeneratorView';
import { PlannerView } from './components/PlannerView';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import {
  NewProjectModal,
  OpenProjectModal,
  SaveProjectAsModal,
} from './components/ProjectMenuModals';
import { SettingsModal } from './components/SettingsModal';
import { SetupGuideModal } from './components/SetupGuideModal';
import { SidebarNav } from './components/SidebarNav';
import { SponsorIcon, SponsorModal } from './components/SponsorModal';
import { ThumbnailView } from './components/ThumbnailView';
import { ToastNotification } from './components/ToastNotification';
import { UploadView } from './components/UploadView';
import { UpdateModal } from './components/UpdateModal';
import { WelcomeInfographic } from './components/WelcomeInfographic';
import { useAppStore } from './store/useAppStore';
import type { UpdateInfo, WorkflowStep } from '../shared/types';

const WORKFLOW_STEPS: Array<{ id: WorkflowStep; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'planner', label: '1. 주제 & AI 기획', icon: Sparkles },
  { id: 'generator', label: '2. AI 이미지·영상 생성', icon: Bot },
  { id: 'editor', label: '3. 타임라인 편집', icon: Film },
  { id: 'thumbnail', label: '4. 썸네일', icon: ImageIcon },
  { id: 'upload', label: '5. 유튜브 업로드', icon: Youtube },
];

export const App: React.FC = () => {
  const {
    initialized,
    project,
    settings,
    diagnostics,
    showHome,
    initApp,
    setStep,
    setShowHome,
    saveCurrentProject,
    updateSettings,
    setExportModalOpen,
    handleFlowEvent,
    setExportProgress,
    setUploadProgress,
    setSa3InstallProgress,
    setWhisperInstallProgress,
    setFfmpegInstallProgress,
    setMuseCliInstallProgress,
    setToast,
    undoTimeline,
    redoTimeline,
  } = useAppStore();

  const [sponsorOpen, setSponsorOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [openProjectOpen, setOpenProjectOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.flowcut
      .checkForUpdate()
      .then((res) => {
        if (!cancelled && res?.hasUpdate) setUpdateInfo(res);
      })
      .catch(() => {
        // ignore update check failures
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const theme: 'dark' | 'light' = settings
    ? settings.theme === 'light'
      ? 'light'
      : 'dark'
    : typeof window !== 'undefined' && localStorage.getItem('iyagisaem-theme') === 'light'
      ? 'light'
      : 'dark';

  useEffect(() => {
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(theme);
    document.documentElement.style.colorScheme = theme;
    if (settings) {
      try {
        localStorage.setItem('iyagisaem-theme', theme);
      } catch {
        // ignore storage errors
      }
    }
  }, [theme, settings]);

  useEffect(() => {
    if (!diagnostics?.platform) return;
    document.documentElement.classList.remove('platform-win', 'platform-mac');
    if (diagnostics.platform === 'win32') {
      document.documentElement.classList.add('platform-win');
    } else if (diagnostics.platform === 'darwin') {
      document.documentElement.classList.add('platform-mac');
    }
  }, [diagnostics?.platform]);

  useEffect(() => {
    void initApp();

    const unsubFlow = window.flowcut.onFlowEvent((ev) => handleFlowEvent(ev));
    const unsubExport = window.flowcut.onExportProgress((ev) => setExportProgress(ev));
    const unsubUpload = window.flowcut.onUploadProgress((ev) => setUploadProgress(ev));
    const unsubSa3Install = window.flowcut.onSa3InstallProgress((ev) => setSa3InstallProgress(ev));
    const unsubWhisperInstall = window.flowcut.onWhisperInstallProgress((ev) =>
      setWhisperInstallProgress(ev),
    );
    const unsubFfmpegInstall = window.flowcut.onFfmpegInstallProgress((ev) =>
      setFfmpegInstallProgress(ev),
    );
    const unsubMuseCliInstall = window.flowcut.onMuseCliInstallProgress((ev) =>
      setMuseCliInstallProgress(ev),
    );
    const unsubPrivacyPolicy = window.flowcut.onOpenPrivacyPolicy(() => setPrivacyOpen(true));
    const unsubMenuAction = window.flowcut.onMenuAction((action) => {
      const state = useAppStore.getState();
      if (action === 'new-project') {
        setNewProjectOpen(true);
      } else if (action === 'open-project') {
        setOpenProjectOpen(true);
      } else if (action === 'save-project') {
        if (!state.project) {
          state.setToast('열려 있는 프로젝트가 없습니다.');
          return;
        }
        void state.saveCurrentProject().then(() => {
          useAppStore.getState().setToast('프로젝트가 저장되었습니다.');
        });
      } else if (action === 'save-project-as') {
        if (!state.project) {
          state.setToast('열려 있는 프로젝트가 없습니다.');
          return;
        }
        setSaveAsOpen(true);
      } else if (action === 'export-video') {
        if (!state.project) {
          state.setToast('열려 있는 프로젝트가 없습니다.');
          return;
        }
        if (computeTotalTimelineDuration(state.project.timeline) <= 0) {
          state.setToast('내보낼 타임라인 클립이 없습니다.');
          return;
        }
        state.setExportModalOpen(true);
      }
    });

    return () => {
      unsubFlow();
      unsubExport();
      unsubUpload();
      unsubSa3Install();
      unsubWhisperInstall();
      unsubFfmpegInstall();
      unsubMuseCliInstall();
      unsubPrivacyPolicy();
      unsubMenuAction();
    };
  }, [
    initApp,
    handleFlowEvent,
    setExportProgress,
    setUploadProgress,
    setSa3InstallProgress,
    setWhisperInstallProgress,
    setFfmpegInstallProgress,
    setMuseCliInstallProgress,
  ]);

  useEffect(() => {
    const isTextInputFocused = (target: HTMLElement | null): boolean => {
      if (!target) return false;
      if (target.isContentEditable) return true;
      if (target.tagName === 'TEXTAREA') return true;
      if (target.tagName === 'INPUT') {
        const inputType = ((target as HTMLInputElement).type || 'text').toLowerCase();
        return ['text', 'search', 'url', 'email', 'password', 'tel'].includes(inputType);
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!useAppStore.getState().project) return;
        void saveCurrentProject().then(() => {
          setToast('프로젝트가 저장되었습니다.');
        });
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (e.code === 'KeyZ' || keyLower === 'z') {
          if (isTextInputFocused(e.target as HTMLElement | null)) return;
          e.preventDefault();
          if (e.shiftKey) {
            redoTimeline();
          } else {
            undoTimeline();
          }
          return;
        }
        if (!e.shiftKey && (e.code === 'KeyY' || keyLower === 'y')) {
          if (isTextInputFocused(e.target as HTMLElement | null)) return;
          e.preventDefault();
          redoTimeline();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveCurrentProject, setToast, undoTimeline, redoTimeline]);

  return (
    <div className="h-screen w-screen bg-zinc-950 text-zinc-100 flex overflow-hidden">
      <SidebarNav />

      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top Workflow Header */}
        <header className="min-h-11 py-1.5 px-4 border-b border-zinc-800 bg-zinc-900/50 flex items-center justify-between gap-4 shrink-0 app-drag">
          <div className="flex items-center gap-1.5 overflow-x-auto app-no-drag">
            <button
              type="button"
              onClick={() => setShowHome(true)}
              title="홈 (사용 가이드)"
              aria-label="홈"
              className={`flex items-center justify-center p-1.5 rounded-md transition cursor-pointer shrink-0 ${
                !project || showHome
                  ? 'bg-indigo-600 text-white shadow shadow-indigo-500/20'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
            >
              <Home className="w-4 h-4" />
            </button>
            {WORKFLOW_STEPS.map((st) => {
              const Icon = st.icon;
              const active = !showHome && project?.currentStep === st.id;
              return (
                <button
                  key={st.id}
                  disabled={!project}
                  onClick={() => setStep(st.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-sm font-semibold transition whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    active
                      ? 'bg-indigo-600 text-white shadow shadow-indigo-500/20'
                      : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {st.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPrivacyOpen(true)}
              title="개인정보처리방침"
              aria-label="개인정보처리방침"
              className="app-no-drag flex items-center gap-1 px-0.5 py-0 text-xs font-medium text-zinc-200 hover:text-zinc-100 cursor-pointer whitespace-nowrap transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              개인정보처리방침
            </button>
            <span aria-hidden="true" className="h-3.5 w-px bg-zinc-700/80 shrink-0" />
            <div
              role="group"
              aria-label="색상 테마 선택"
              className="app-no-drag inline-flex items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => void updateSettings({ theme: 'light' })}
                title="라이트 테마"
                aria-label="라이트 테마"
                aria-pressed={theme === 'light'}
                className={`p-0.5 transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'text-amber-400'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void updateSettings({ theme: 'dark' })}
                title="다크 테마"
                aria-label="다크 테마"
                aria-pressed={theme === 'dark'}
                className={`p-0.5 transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'text-indigo-400'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
              </button>
            </div>
            <span aria-hidden="true" className="h-3.5 w-px bg-zinc-700/80 shrink-0" />
            <button
              disabled={!project}
              onClick={async () => {
                if (!project) return;
                await saveCurrentProject();
                setToast('프로젝트가 저장되었습니다.');
              }}
              title="프로젝트 저장 (⌘S / Ctrl+S)"
              className="app-no-drag flex items-center gap-1 px-0.5 py-0 text-sm text-zinc-200 hover:text-zinc-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              저장
            </button>
            {!showHome && project?.currentStep === 'editor' && (
              <>
                <span aria-hidden="true" className="h-3.5 w-px bg-zinc-700/80 shrink-0" />
                <button
                  type="button"
                  disabled={computeTotalTimelineDuration(project.timeline) <= 0}
                  onClick={() => setExportModalOpen(true)}
                  title="MP4 인코딩 (내보내기)"
                  className="app-no-drag flex items-center gap-1 px-0.5 py-0 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-bold text-indigo-400 hover:text-indigo-300 cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  내보내기
                </button>
              </>
            )}
            <span aria-hidden="true" className="h-3.5 w-px bg-zinc-700/80 shrink-0" />
            <button
              type="button"
              onClick={() => setSponsorOpen(true)}
              title="개발자 후원하기"
              aria-label="개발자 후원하기"
              className="app-no-drag flex items-center justify-center p-0.5 text-zinc-200 hover:text-zinc-100 cursor-pointer transition-colors"
            >
              <SponsorIcon className="w-4 h-4" />
            </button>
            <span aria-hidden="true" className="h-3.5 w-px bg-zinc-700/80 shrink-0" />
            <button
              type="button"
              onClick={async () => {
                if (useAppStore.getState().project) {
                  await saveCurrentProject();
                }
                await window.flowcut.quitApp();
              }}
              title="앱 종료"
              className="app-no-drag flex items-center gap-1 px-0.5 py-0 hover:text-red-400 text-sm text-zinc-200 cursor-pointer transition-colors"
            >
              <Power className="w-3.5 h-3.5" />
              종료
            </button>
          </div>
        </header>

        {/* Active Step View */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {!initialized ? (
            <div className="h-full flex items-center justify-center text-base text-zinc-500">
              프로젝트를 불러오는 중...
            </div>
          ) : !project || showHome ? (
            <WelcomeInfographic />
          ) : project.currentStep === 'planner' ? (
            <PlannerView />
          ) : project.currentStep === 'generator' ? (
            <GeneratorView />
          ) : project.currentStep === 'editor' ? (
            <EditorView />
          ) : project.currentStep === 'thumbnail' ? (
            <ThumbnailView />
          ) : (
            <UploadView />
          )}
        </div>
      </main>

      <SettingsModal />
      <SetupGuideModal />
      <ExportModal />
      <SponsorModal open={sponsorOpen} onClose={() => setSponsorOpen(false)} />
      <PrivacyPolicyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
      <NewProjectModal open={newProjectOpen} onClose={() => setNewProjectOpen(false)} />
      <OpenProjectModal open={openProjectOpen} onClose={() => setOpenProjectOpen(false)} />
      <SaveProjectAsModal open={saveAsOpen} onClose={() => setSaveAsOpen(false)} />
      <UpdateModal updateInfo={updateInfo} onClose={() => setUpdateInfo(null)} />
      <ToastNotification />
    </div>
  );
};

export default App;
