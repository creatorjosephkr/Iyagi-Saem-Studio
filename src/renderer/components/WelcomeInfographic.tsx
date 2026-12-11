import React from 'react';
import {
  Sparkles,
  Bot,
  Film,
  Image as ImageIcon,
  Youtube,
  Globe,
  Music,
  Smartphone,
  Settings,
  ArrowRight,
  Monitor,
  FolderPlus,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

const WORKFLOW_GUIDE = [
  {
    step: 'STEP 01',
    title: '주제 & AI 기획',
    icon: Sparkles,
    iconBg: 'bg-fuchsia-500/15 border-fuchsia-500/30 text-fuchsia-400',
    desc: '주제·포맷·화풍만 정하면 AI가 대본과 장면별 프롬프트를 자동 작성합니다.',
  },
  {
    step: 'STEP 02',
    title: '이미지 · 영상 생성',
    icon: Bot,
    iconBg: 'bg-sky-500/15 border-sky-500/30 text-sky-400',
    desc: 'Google Flow · Gemini · ChatGPT로 캐릭터와 장면 이미지·모션 클립을 생성합니다.',
  },
  {
    step: 'STEP 03',
    title: '타임라인 편집',
    icon: Film,
    iconBg: 'bg-indigo-500/15 border-indigo-500/30 text-indigo-400',
    desc: '자막(STT), 배경음악, 전환 효과, 텍스트를 편집해 MP4로 내보냅니다.',
  },
  {
    step: 'STEP 04',
    title: '썸네일 제작',
    icon: ImageIcon,
    iconBg: 'bg-amber-500/15 border-amber-500/30 text-amber-400',
    desc: 'AI 배경에 카피·외곽선·강조 효과를 더해 클릭률 높은 썸네일을 만듭니다.',
  },
  {
    step: 'STEP 05',
    title: '유튜브 업로드',
    icon: Youtube,
    iconBg: 'bg-red-500/15 border-red-500/30 text-red-400',
    desc: '제목·설명·태그를 자동 세팅하고 연결된 유튜브 채널에 바로 업로드합니다.',
  },
];

const FEATURE_HIGHLIGHTS = [
  {
    title: '무료 웹 계정 연동 지원',
    icon: Globe,
    iconColor: 'text-sky-400',
    desc: '유료 API 키 없이도 Ego 브라우저로 Gemini · ChatGPT · Google Flow 무료 계정을 그대로 활용할 수 있습니다.',
  },
  {
    title: '자체 AI 보이스 & 무료 BGM',
    icon: Music,
    iconColor: 'text-emerald-400',
    desc: '환경 설정에서 기본 음성을 미리 듣고, 로컬 SA3 엔진으로 영상 분위기에 맞는 배경음악을 무료로 생성합니다.',
  },
  {
    title: '9:16 쇼츠 · 16:9 롱폼 최적화',
    icon: Smartphone,
    iconColor: 'text-pink-400',
    desc: '영상 포맷에 맞춰 장면 비율, 자막 배치, 썸네일 규격, 유튜브 #Shorts 태그까지 자동으로 맞춰줍니다.',
  },
];

export const WelcomeInfographic: React.FC = () => {
  const { projects, openProject, setSettingsOpen } = useAppStore();

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 flex items-center justify-center">
      <div className="w-full max-w-7xl space-y-6 my-auto">
        {/* Hero Banner */}
        <section className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-6 lg:p-7 flex flex-wrap items-center justify-between gap-5 shadow-xl">
          <div className="flex items-center gap-4 min-w-0">
            <img
              src="./app-icon.png"
              alt="이야기샘 스튜디오"
              className="w-14 h-14 rounded-2xl shadow-lg shadow-cyan-500/20 object-cover shrink-0"
            />
            <div className="space-y-1 min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-xs font-semibold text-indigo-300">
                유튜브 올인원 AI 콘텐츠 스튜디오
              </div>
              <h1 className="text-xl lg:text-2xl font-bold text-white tracking-tight">
                이야기샘 스튜디오 사용 가이드
              </h1>
              <p className="text-sm text-zinc-400">
                아이디어 한 줄로 기획부터 영상 생성, 타임라인 편집, 썸네일, 업로드까지 5단계로 완성하세요.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0 transition"
          >
            <Settings className="w-3.5 h-3.5" />
            환경 설정 확인
          </button>
        </section>

        {/* 5-Step Workflow Infographic */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-zinc-200">제작 워크플로우 한눈에 보기</h2>
            <span className="text-xs text-zinc-400">상단 단계 탭으로 언제든 이동 가능</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:items-stretch gap-3 lg:gap-2">
            {WORKFLOW_GUIDE.map((item, idx) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.step}>
                  <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 lg:p-5 flex flex-col gap-2.5 lg:flex-1 lg:min-w-0">
                    <div className="flex items-center justify-between">
                      <div
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center ${item.iconBg}`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-[11px] font-bold tracking-wider text-zinc-500">
                        {item.step}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-white">{item.title}</div>
                    <p className="text-xs text-zinc-400 leading-relaxed">{item.desc}</p>
                  </div>
                  {idx < WORKFLOW_GUIDE.length - 1 && (
                    <div
                      className="hidden lg:flex items-center justify-center shrink-0 px-0.5 text-zinc-400"
                      aria-hidden="true"
                    >
                      <svg
                        viewBox="0 0 28 24"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-7 h-6"
                      >
                        <path
                          d="M3 12H23M23 12L15.5 4.5M23 12L15.5 19.5"
                          stroke="currentColor"
                          strokeWidth="2.25"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </section>

        {/* Key Features */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {FEATURE_HIGHLIGHTS.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-4 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-zinc-200">
                  <Icon className={`w-4 h-4 shrink-0 ${feat.iconColor}`} />
                  {feat.title}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">{feat.desc}</p>
              </div>
            );
          })}
        </section>

        {/* Quick Start Footer */}
        <section className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 lg:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
              <FolderPlus className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">시작 방법</div>
              <div className="text-xs text-zinc-400">
                왼쪽 사이드바에서 <strong className="text-zinc-200">새 프로젝트 만들기</strong>를
                누르거나 기존 프로젝트를 선택해 작업을 시작하세요.
              </div>
            </div>
          </div>

          {projects.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-zinc-400">최근 프로젝트:</span>
              {projects.slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void openProject(item.id)}
                  className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                >
                  {item.format === 'shorts' ? (
                    <Smartphone className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                  ) : (
                    <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span className="truncate max-w-[140px]">{item.name}</span>
                  <ArrowRight className="w-3 h-3 text-zinc-400" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
