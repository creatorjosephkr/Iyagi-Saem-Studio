import type {
  FlowImageModel,
  FlowSelectorConfig,
  FlowVideoModel,
  FlowVideoResolution,
  NarrationLanguage,
  NarrationStyle,
  SubtitlePresetId,
  ThumbnailScaleProgression,
  TransitionType,
  VideoFormat,
  WebAiProvider,
} from './types';

export interface FormatSpec {
  id: VideoFormat;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  aspectRatio: string;
  thumbnailWidth: number;
  thumbnailHeight: number;
  safeZone: {
    topPercent: number;
    bottomPercent: number;
    leftPercent: number;
    rightPercent: number;
  };
}

export const FORMAT_SPECS: Record<VideoFormat, FormatSpec> = {
  shorts: {
    id: 'shorts',
    label: '유튜브 쇼츠 (9:16 세로)',
    shortLabel: '9:16 쇼츠',
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
    thumbnailWidth: 1080,
    thumbnailHeight: 1920,
    safeZone: {
      topPercent: 12,
      bottomPercent: 24,
      leftPercent: 6,
      rightPercent: 16,
    },
  },
  longform: {
    id: 'longform',
    label: '유튜브 롱폼 (16:9 가로)',
    shortLabel: '16:9 롱폼',
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    safeZone: {
      topPercent: 6,
      bottomPercent: 10,
      leftPercent: 5,
      rightPercent: 5,
    },
  },
};

export interface SubtitlePresetSpec {
  id: SubtitlePresetId;
  name: string;
  description: string;
  fontFamily: string;
  fontSizeShorts: number;
  fontSizeLongform: number;
  textColor: string;
  highlightColor: string;
  strokeColor: string;
  strokeWidth: number;
  bgColor: string;
  bgPaddingX: number;
  bgPaddingY: number;
  bgRadius: number;
  shadowColor: string;
  shadowBlur: number;
  yPercentShorts: number;
  yPercentLongform: number;
  karaoke: boolean;
  bold: boolean;
}

export const KOREAN_FONT_FAMILY =
  '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

export const SUBTITLE_PRESETS: Record<SubtitlePresetId, SubtitlePresetSpec> = {
  none: {
    id: 'none',
    name: '스타일 없음',
    description: '외곽선·배경·그림자 없는 기본 텍스트',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 54,
    fontSizeLongform: 48,
    textColor: '#FFFFFF',
    highlightColor: '#FFFFFF',
    strokeColor: 'transparent',
    strokeWidth: 0,
    bgColor: 'transparent',
    bgPaddingX: 0,
    bgPaddingY: 0,
    bgRadius: 0,
    shadowColor: 'transparent',
    shadowBlur: 0,
    yPercentShorts: 74,
    yPercentLongform: 86,
    karaoke: false,
    bold: false,
  },
  'shorts-karaoke': {
    id: 'shorts-karaoke',
    name: '쇼츠 카라오케 (추천)',
    description: '말하는 단어에 노란색 하이라이트 + 팝 효과',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 68,
    fontSizeLongform: 58,
    textColor: '#FFFFFF',
    highlightColor: '#FFE600',
    strokeColor: '#000000',
    strokeWidth: 12,
    bgColor: 'transparent',
    bgPaddingX: 0,
    bgPaddingY: 0,
    bgRadius: 0,
    shadowColor: 'rgba(0,0,0,0.85)',
    shadowBlur: 10,
    yPercentShorts: 68,
    yPercentLongform: 84,
    karaoke: true,
    bold: true,
  },
  'classic-youtube': {
    id: 'classic-youtube',
    name: '클래식 유튜브',
    description: '깔끔한 흰색 고딕 + 검은 외곽선',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 56,
    fontSizeLongform: 52,
    textColor: '#FFFFFF',
    highlightColor: '#FFFFFF',
    strokeColor: '#111111',
    strokeWidth: 9,
    bgColor: 'transparent',
    bgPaddingX: 0,
    bgPaddingY: 0,
    bgRadius: 0,
    shadowColor: 'rgba(0,0,0,0.75)',
    shadowBlur: 8,
    yPercentShorts: 72,
    yPercentLongform: 86,
    karaoke: false,
    bold: true,
  },
  'variety-korean': {
    id: 'variety-korean',
    name: '예능 강조형',
    description: '선명한 노란색 + 두꺼운 다크 외곽선',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 66,
    fontSizeLongform: 56,
    textColor: '#FFF04D',
    highlightColor: '#00F5D4',
    strokeColor: '#1A0B2E',
    strokeWidth: 14,
    bgColor: 'transparent',
    bgPaddingX: 0,
    bgPaddingY: 0,
    bgRadius: 0,
    shadowColor: 'rgba(0,0,0,0.9)',
    shadowBlur: 12,
    yPercentShorts: 67,
    yPercentLongform: 84,
    karaoke: true,
    bold: true,
  },
  cinematic: {
    id: 'cinematic',
    name: '시네마틱 바',
    description: '반투명 어두운 배경 바 + 정갈한 자막',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 48,
    fontSizeLongform: 44,
    textColor: '#F8FAFC',
    highlightColor: '#F8FAFC',
    strokeColor: 'transparent',
    strokeWidth: 0,
    bgColor: 'rgba(10, 10, 14, 0.72)',
    bgPaddingX: 28,
    bgPaddingY: 14,
    bgRadius: 8,
    shadowColor: 'transparent',
    shadowBlur: 0,
    yPercentShorts: 74,
    yPercentLongform: 87,
    karaoke: false,
    bold: false,
  },
  'pill-box': {
    id: 'pill-box',
    name: '라운드 박스',
    description: '강렬한 컬러 라운드 배경 박스',
    fontFamily: KOREAN_FONT_FAMILY,
    fontSizeShorts: 58,
    fontSizeLongform: 48,
    textColor: '#111827',
    highlightColor: '#DC2626',
    strokeColor: 'transparent',
    strokeWidth: 0,
    bgColor: 'rgba(255, 230, 0, 0.95)',
    bgPaddingX: 30,
    bgPaddingY: 14,
    bgRadius: 20,
    shadowColor: 'rgba(0,0,0,0.45)',
    shadowBlur: 10,
    yPercentShorts: 69,
    yPercentLongform: 85,
    karaoke: true,
    bold: true,
  },
};

export const TRANSITION_PRESETS: Array<{
  id: TransitionType;
  label: string;
  description: string;
}> = [
  { id: 'none', label: '없음 (컷)', description: '바로 전환' },
  { id: 'fade', label: '크로스 디졸브', description: '부드럽게 겹치며 전환' },
  { id: 'fadeblack', label: '딥 투 블랙', description: '검은 화면 거쳐 전환' },
  { id: 'fadewhite', label: '딥 투 화이트', description: '흰 플래시 전환' },
  { id: 'slideleft', label: '왼쪽 슬라이드', description: '다음 클립이 오른쪽에서 밀려옴' },
  { id: 'slideright', label: '오른쪽 슬라이드', description: '다음 클립이 왼쪽에서 밀려옴' },
  { id: 'wipeleft', label: '와이프', description: '화면을 쓸어내듯 전환' },
  { id: 'zoomin', label: '줌 인', description: '역동적인 확대 전환' },
  { id: 'dissolve', label: '픽셀 디졸브', description: '입자감 있는 전환' },
];

export const GEMINI_TTS_VOICES: Array<{
  id: string;
  label: string;
  styleHint: string;
}> = [
  { id: 'Kore', label: 'Kore (차분하고 또렷한 여성 톤)', styleHint: 'clear and engaging Korean narration' },
  { id: 'Aoede', label: 'Aoede (밝고 친근한 스토리텔링)', styleHint: 'bright and expressive storytelling' },
  { id: 'Puck', label: 'Puck (경쾌하고 빠른 쇼츠 템포)', styleHint: 'energetic and upbeat YouTube Shorts pace' },
  { id: 'Charon', label: 'Charon (중저음 다큐/정보 전달)', styleHint: 'deep, authoritative documentary tone' },
  { id: 'Fenrir', label: 'Fenrir (강렬하고 역동적인 톤)', styleHint: 'dramatic and dynamic delivery' },
  { id: 'Zephyr', label: 'Zephyr (부드럽고 편안한 톤)', styleHint: 'warm and calm conversational tone' },
  { id: 'Achernar', label: 'Achernar (명쾌한 해설자 톤)', styleHint: 'crisp and articulate presenter tone' },
];

export const NARRATION_LANGUAGE_OPTIONS: Array<{
  id: NarrationLanguage;
  label: string;
  promptName: string;
  ttsStyleHint: string;
}> = [
  {
    id: 'ko',
    label: '한글',
    promptName: '한국어 (Korean)',
    ttsStyleHint: 'clear, natural and engaging Korean narration',
  },
  {
    id: 'en',
    label: '영어',
    promptName: '영어 (English)',
    ttsStyleHint: 'clear, natural and engaging English narration',
  },
  {
    id: 'ja',
    label: '일본어',
    promptName: '일본어 (Japanese)',
    ttsStyleHint: 'clear, natural and engaging Japanese narration',
  },
  {
    id: 'zh',
    label: '중국어',
    promptName: '중국어 (Chinese)',
    ttsStyleHint: 'clear, natural and engaging Mandarin Chinese narration',
  },
];

export const NARRATION_STYLE_OPTIONS: Array<{
  id: NarrationStyle;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'dialogue',
    label: '인물 대사 (영상 포함)',
    shortLabel: '인물 대사',
    description: '영상 속 인물이 직접 말하는 대사로 대본을 만들고 영상 변환 프롬프트에 대사를 포함합니다.',
  },
  {
    id: 'voiceover',
    label: '설명용 내레이션 (TTS)',
    shortLabel: '설명 내레이션',
    description: '영상 변환 프롬프트에는 대사를 넣지 않고, 설명용 대본만 만들어 TTS로 음성을 생성합니다.',
  },
];

export const YOUTUBE_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: '22', label: '인물/블로그 (22)' },
  { id: '24', label: '엔터테인먼트 (24)' },
  { id: '27', label: '교육 (27)' },
  { id: '28', label: '과학기술 (28)' },
  { id: '1', label: '영화/애니메이션 (1)' },
  { id: '20', label: '게임 (20)' },
  { id: '10', label: '음악 (10)' },
  { id: '26', label: '노하우/스타일 (26)' },
];

export type ArtStyleCategory = 'realism' | 'anime' | '3d' | 'illustration' | 'craft';

export interface ArtStyleCategoryMeta {
  id: ArtStyleCategory;
  label: string;
  description: string;
}

export const ART_STYLE_CATEGORIES: ArtStyleCategoryMeta[] = [
  { id: 'realism', label: '실사', description: '영화·브이로그·드라마·다큐·필름 사진 등 실사 기반' },
  { id: 'anime', label: '애니메이션', description: '지브리·웹툰·레트로 애니·2D 카툰' },
  { id: '3d', label: '3D / 미니어처', description: '픽사 3D·사이버펑크·미니어처·클레이 스톱모션' },
  { id: 'illustration', label: '그림 / 일러스트', description: '수채화·과슈·파스텔·색연필·유화·수묵화·플랫 벡터' },
  { id: 'craft', label: '공예 / 텍스타일', description: '린넨·펠트·패브릭 콜라주·색종이·자수·퀼트 등 질감 공예' },
];

export interface ArtStylePreset {
  id: string;
  category?: ArtStyleCategory;
  name: string;
  description: string;
  accentGradient: string;
  prompt: string;
  previewScenePrompt: string;
}

export const ART_STYLE_PRESETS: ArtStylePreset[] = [
  {
    id: '3d-pixar',
    category: '3d',
    name: '3D 픽사 애니메이션',
    description: '입체적인 표정과 따뜻한 시네마틱 조명',
    accentGradient: 'from-amber-500/30 via-indigo-500/20 to-sky-500/30',
    prompt: '3D Pixar-style stylized animation, expressive characters, cinematic rim lighting, vibrant colors',
    previewScenePrompt:
      'A cheerful young explorer holding a warm glowing lantern beside a cute round robotic fox companion on a lush green hillside overlooking a cozy whimsical hillside village at golden hour',
  },
  {
    id: 'ghibli-watercolor',
    category: 'anime',
    name: '지브리 감성 수채화',
    description: '손그림 수채화 질감과 포근한 햇살',
    accentGradient: 'from-emerald-500/30 via-teal-500/20 to-sky-400/30',
    prompt: 'Hand-painted Studio Ghibli-inspired anime, soft watercolor skies, lush nature, warm nostalgic sunlight',
    previewScenePrompt:
      'A vintage coastal train curving beside a sunlit wildflower meadow and sparkling turquoise ocean under towering fluffy white summer cumulus clouds',
  },
  {
    id: 'webtoon-anime',
    category: 'anime',
    name: '한국 웹툰 / 애니',
    description: '선명한 선화와 세련된 셀 셰이딩',
    accentGradient: 'from-fuchsia-500/30 via-violet-500/20 to-indigo-500/30',
    prompt: 'Modern Korean webtoon and cel-shaded anime illustration, crisp clean lineart, dramatic vibrant colors',
    previewScenePrompt:
      'A stylish young protagonist standing on a Seoul city rooftop at twilight, wind-swept hair, glowing sunset clouds and vibrant city lights in the background',
  },
  {
    id: 'cinematic-realism',
    category: 'realism',
    name: '시네마틱 실사 영화',
    description: '35mm 아나모픽 렌즈의 영화적 실사감',
    accentGradient: 'from-slate-500/30 via-amber-600/20 to-zinc-700/30',
    prompt: 'Photorealistic 4K film still, 35mm anamorphic lens, shallow depth of field, dramatic volumetric lighting',
    previewScenePrompt:
      'A lone traveler holding a warm amber lantern standing in an ancient misty pine forest at blue hour with dramatic volumetric light rays piercing through fog',
  },
  {
    id: 'cyberpunk-neon',
    category: '3d',
    name: '사이버펑크 네온 3D',
    description: '화려한 네온 반사와 미래 도시 분위기',
    accentGradient: 'from-cyan-500/30 via-fuchsia-500/25 to-purple-600/30',
    prompt: 'Futuristic 3D cyberpunk concept art, glowing cyan and magenta neon reflections, rain-slicked sci-fi atmosphere',
    previewScenePrompt:
      'A rain-slicked futuristic cyberpunk alleyway at night with glowing cyan and magenta holograms reflected vividly in wet cobblestones and floating drones',
  },
  {
    id: 'claymation',
    category: '3d',
    name: '클레이 스톱모션',
    description: '아기자기한 점토 질감과 미니어처 느낌',
    accentGradient: 'from-orange-500/30 via-rose-400/20 to-amber-400/30',
    prompt: 'Cute handcrafted claymation stop-motion miniature style, soft tactile clay fingerprints texture, cozy studio lighting',
    previewScenePrompt:
      'An adorable handcrafted clay cat baker wearing a tiny linen apron inside a miniature warm bakery filled with tiny clay croissants and glowing oven light',
  },
  {
    id: 'storybook-pastel',
    category: 'illustration',
    name: '동화책 파스텔 일러스트',
    description: '따뜻한 과슈·색연필 동화 삽화 감성',
    accentGradient: 'from-pink-400/30 via-amber-300/20 to-emerald-400/30',
    prompt: 'Whimsical storybook gouache and colored pencil illustration, soft pastel palette, cozy magical atmosphere',
    previewScenePrompt:
      'A cozy lantern-lit treehouse nestled in an enchanted pastel forest with glowing fireflies and a friendly little fox reading a storybook on a wooden porch',
  },
  {
    id: 'dark-oil-painting',
    category: 'illustration',
    name: '다크 판타지 유화',
    description: '묵직한 붓터치와 명암 대비의 고전 유화',
    accentGradient: 'from-amber-700/30 via-red-900/25 to-stone-800/30',
    prompt: 'Dramatic classical oil painting aesthetic, rich visible brushwork, moody chiaroscuro lighting, dark fantasy',
    previewScenePrompt:
      'An ancient grand arcane library with towering bookshelves illuminated by floating golden candlelight and dramatic chiaroscuro shadows in rich impasto oil paint',
  },
  {
    id: 'korean-ink-wash',
    category: 'illustration',
    name: '한국 전통 수묵담채화',
    description: '여백의 미와 먹 번짐의 동양화 감성',
    accentGradient: 'from-stone-400/30 via-emerald-600/20 to-zinc-700/30',
    prompt: 'Traditional Korean ink wash and light watercolor painting (sumukhwa), expressive black ink brushstrokes, gentle mineral colors, poetic negative space on hanji paper',
    previewScenePrompt:
      'Misty Korean mountain peaks and a graceful pine tree beside a tranquil pavilion overlooking a calm river at dawn, painted in traditional ink wash with soft pale jade and warm ochre tints on textured hanji paper',
  },
  {
    id: 'flat-vector-infographic',
    category: 'illustration',
    name: '깔끔한 플랫 벡터',
    description: '정보 전달·꿀팁 영상에 어울리는 모던 그래픽',
    accentGradient: 'from-sky-500/30 via-indigo-400/20 to-teal-400/30',
    prompt: 'Clean modern flat vector illustration, minimalist geometric shapes, balanced pastel and bold accent palette, crisp editorial infographic style',
    previewScenePrompt:
      'A friendly modern flat vector scene of a cozy sunlit home desk with a steaming coffee cup, blooming potted plant, and glowing lightbulb idea icons in clean geometric shapes and harmonious colors',
  },
  {
    id: 'vintage-film-photo',
    category: 'realism',
    name: '빈티지 필름 사진',
    description: '따뜻한 필름 그레인과 아날로그 감성 스냅',
    accentGradient: 'from-amber-500/30 via-orange-500/20 to-rose-500/25',
    prompt: 'Authentic 1990s 35mm Kodak Portra analog film photography, subtle natural film grain, warm nostalgic golden sunlight, candid cinematic framing',
    previewScenePrompt:
      'A quiet sunlit neighborhood street corner with a retro bakery awning, blooming flower pots, and warm afternoon shadows captured on authentic 35mm analog film with gentle grain and soft golden highlights',
  },
  {
    id: 'vintage-bw-film',
    category: 'realism',
    name: '아날로그 흑백 필름',
    description: '은염 그레인과 고전 흑백 필름의 깊은 명암',
    accentGradient: 'from-zinc-400/30 via-stone-500/20 to-zinc-800/35',
    prompt: 'Classic 1950s black and white 35mm silver gelatin analog film photography, rich monochrome tonal range, natural organic silver halide film grain, deep velvety blacks, luminous highlights, timeless candid Leica lens look, subtle natural vignette',
    previewScenePrompt:
      'A timeless rainy cobblestone street corner in an old European town at dusk with glowing vintage streetlamps reflecting on wet pavement and a pedestrian with an umbrella passing a classic bookstore window, shot on classic black and white 35mm silver gelatin film',
  },
  {
    id: 'vintage-crt-color-tv',
    category: 'realism',
    name: '아날로그 칼라 TV',
    description: '브라운관 스캔라인과 레트로 방송 색감',
    accentGradient: 'from-rose-500/30 via-amber-400/20 to-cyan-500/30',
    prompt: 'Vintage 1980s analog color CRT television broadcast still, subtle horizontal scanlines and RGB phosphor glow, soft chromatic aberration, warm nostalgic VHS tape color bleed, gentle halation around bright lights, authentic retro live-action TV grain',
    previewScenePrompt:
      'A nostalgic 1980s neighborhood street at dusk with glowing retro neon diner signs and a classic sedan parked under warm streetlamps, captured as an authentic 1980s analog color CRT television broadcast with subtle scanlines, phosphor glow, and warm VHS color bleed',
  },
  {
    id: 'cute-2d-cartoon',
    category: 'anime',
    name: '귀여운 2D 카툰',
    description: '친근하고 명랑한 색감의 2D 만화 스타일',
    accentGradient: 'from-yellow-400/30 via-orange-400/20 to-pink-400/30',
    prompt: 'Charming 2D cartoon illustration, bold friendly rounded outlines, bright cheerful colors, expressive lively character acting',
    previewScenePrompt:
      'A cheerful chubby orange tabby cat and a little yellow duckling riding a bright red bicycle along a sunny park path with fluffy clouds and colorful flowers in lively 2D cartoon style',
  },
  {
    id: 'vlog-natural',
    category: 'realism',
    name: '감성 브이로그 실사',
    description: '자연광과 따뜻한 일상 감성의 브이로그 영상미',
    accentGradient: 'from-amber-400/30 via-stone-400/20 to-sky-400/25',
    prompt: 'Natural aesthetic daily vlog cinematography, soft morning window sunlight, handheld lifestyle framing, warm creamy color grading, crisp realistic textures',
    previewScenePrompt:
      'A warm sunlit wooden cafe table by a large window with an iced latte, an open journal, and fresh croissants bathed in soft golden morning light with gentle lifestyle vlog depth of field',
  },
  {
    id: 'miniature-cute-3d',
    category: '3d',
    name: '미니어처 귀여운 3D 애니',
    description: '아기자기한 미니어처 디오라마와 틸트시프트 감성',
    accentGradient: 'from-sky-400/30 via-pink-400/20 to-amber-300/30',
    prompt: 'Cute miniature diorama 3D stylized animation, tilt-shift macro photography look, adorable chibi proportions, tiny handcrafted cozy world, warm soft studio lighting, vibrant pastel colors',
    previewScenePrompt:
      'An adorable miniature tabletop village with tiny glowing pastel cottages, a cozy wooden bridge over a sparkling stream, and cute round little woodland animals carrying lanterns, shot with dreamy tilt-shift miniature depth of field',
  },
  {
    id: 'kdrama-cinematic',
    category: 'realism',
    name: '한국 드라마 감성 실사',
    description: '부드러운 보케와 서정적인 K-드라마 영상미',
    accentGradient: 'from-rose-400/30 via-amber-400/20 to-indigo-500/25',
    prompt: 'Romantic Korean drama cinematography, creamy shallow depth of field bokeh, soft sunset golden hour glow, lyrical Seoul aesthetic, gentle filmic contrast',
    previewScenePrompt:
      'A peaceful cherry blossom lined Seoul street at golden sunset with glowing warm streetlamps, drifting pink petals, and dreamy creamy cinematic bokeh in romantic Korean drama film style',
  },
  {
    id: 'retro-90s-anime',
    category: 'anime',
    name: '레트로 90년대 애니',
    description: '시티팝 감성의 90년대 셀 애니메이션 분위기',
    accentGradient: 'from-purple-500/30 via-pink-500/25 to-cyan-400/30',
    prompt: 'Nostalgic 1990s retro cel-shaded Japanese anime aesthetic, classic city-pop palette, subtle VHS cel grain, hand-drawn background art, soft halation glow',
    previewScenePrompt:
      'A cozy late-night Tokyo rooftop terrace overlooking neon city lights and a glowing crescent moon with a retro cassette player and soda bottles in 1990s city-pop cel anime style',
  },
  {
    id: 'nature-documentary',
    category: 'realism',
    name: '자연 다큐멘터리 4K',
    description: '생생한 자연·동물 다큐멘터리 초고화질 실사',
    accentGradient: 'from-emerald-500/30 via-teal-600/20 to-sky-500/30',
    prompt: 'BBC Earth 4K wildlife and nature documentary cinematography, ultra-sharp telephoto lens detail, majestic natural sunlight, rich realistic wildlife textures',
    previewScenePrompt:
      'A majestic snow-capped alpine valley at sunrise with crystal-clear turquoise glacial lake reflections and a proud red fox standing on a mossy rock in crisp 4K nature documentary photography',
  },
  {
    id: 'colored-pencil-sketch',
    category: 'illustration',
    name: '따뜻한 색연필 스케치',
    description: '종이 질감과 손맛이 살아있는 포근한 색연필화',
    accentGradient: 'from-orange-300/30 via-amber-200/20 to-lime-400/25',
    prompt: 'Warm hand-drawn colored pencil and soft pastel sketch illustration on cream textured sketch paper, gentle hatching lines, cozy nostalgic warmth',
    previewScenePrompt:
      'A heartwarming cottage garden with blooming sunflowers, a wooden bench, and a sleeping tabby cat drawn with rich textured colored pencil strokes on warm cream sketchbook paper',
  },
  {
    id: 'linen-cotton-texture',
    category: 'craft',
    name: '잔잔한 면·린넨 질감',
    description: '동화, 에세이 표지',
    accentGradient: 'from-indigo-500/30 via-fuchsia-500/20 to-cyan-500/30',
    prompt: 'soft linen and cotton illustration, subtle weave texture, muted pastel palette',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'felt-wool-craft',
    category: 'craft',
    name: '도톰한 펠트 공예',
    description: '캐릭터, 소품',
    accentGradient: 'from-emerald-500/30 via-sky-500/20 to-violet-500/30',
    prompt: 'needle-felted wool style, fuzzy soft edges, warm studio lighting',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'fabric-collage-applique',
    category: 'craft',
    name: '천 조각을 덧댄 느낌',
    description: '포스터, 편집 일러스트',
    accentGradient: 'from-amber-500/30 via-rose-500/20 to-purple-500/30',
    prompt: 'fabric collage and appliqué illustration, raw frayed edges, layered textiles',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'hand-stitched-embroidery',
    category: 'craft',
    name: '바느질이 살아 있는 자수',
    description: '패턴, 굿즈',
    accentGradient: 'from-cyan-500/30 via-blue-500/20 to-indigo-500/30',
    prompt: 'delicate hand-stitched embroidery art on unbleached cloth, soft thread sheen',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'padded-quilt-3d',
    category: 'craft',
    name: '폭신한 퀼트 입체감',
    description: '포근한 배경, 패키지',
    accentGradient: 'from-indigo-500/30 via-fuchsia-500/20 to-cyan-500/30',
    prompt: 'padded quilt illustration, gentle stitched seams, plush matte surface',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'colored-paper-collage',
    category: 'craft',
    name: '색종이 조각',
    description: '오려 붙인 색종이 콜라주와 입체 종이 질감',
    accentGradient: 'from-rose-500/30 via-amber-400/25 to-sky-500/30',
    prompt:
      'Cut and torn colored paper collage illustration, layered textured construction paper craft, crisp scissor-cut and hand-torn edges, subtle paper shadows, vibrant playful palette',
    previewScenePrompt:
      'Wide 16:9 serene composition of a single blooming cherry blossom tree on a gentle grassy hill against a wide atmospheric sky, clean focal subject',
  },
  {
    id: 'transparent-watercolor',
    category: 'illustration',
    name: '투명 수채화',
    description: '물 번짐, 맑은 여백',
    accentGradient: 'from-emerald-500/30 via-sky-500/20 to-violet-500/30',
    prompt: 'loose watercolor illustration on cold-press paper, soft pigment blooms, gentle wet-on-wet edges',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'matte-gouache',
    category: 'illustration',
    name: '불투명 과슈',
    description: '포근한 면 분할, 매트함',
    accentGradient: 'from-amber-500/30 via-rose-500/20 to-purple-500/30',
    prompt: 'matte gouache illustration, velvety flat shapes, subtle dry-brush edges',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'soft-chalk-pastel',
    category: 'illustration',
    name: '소프트 파스텔',
    description: '보송한 가루감, 몽환적 명암',
    accentGradient: 'from-cyan-500/30 via-blue-500/20 to-indigo-500/30',
    prompt: 'soft chalk pastel illustration on toned textured paper, powdery blended gradients, hazy edges',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'oil-pastel-stroke',
    category: 'illustration',
    name: '오일 파스텔',
    description: '꾸덕한 밀도, 투박한 손맛',
    accentGradient: 'from-indigo-500/30 via-fuchsia-500/20 to-cyan-500/30',
    prompt: 'expressive oil pastel illustration, thick waxy strokes, toothy paper showing through',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'colored-pencil-fine',
    category: 'illustration',
    name: '색연필',
    description: '얇은 선 결, 잔잔한 밀도',
    accentGradient: 'from-emerald-500/30 via-sky-500/20 to-violet-500/30',
    prompt: 'delicate colored pencil illustration on fine-tooth paper, layered cross-hatching, gentle wax sheen',
    previewScenePrompt:
      'Wide 16:9 horizontal widescreen landscape with a charming protagonist standing on a sunlit hillside overlooking a cozy town and dramatic sky',
  },
  {
    id: 'film-noir-realism',
    category: 'realism',
    name: '필름 느와르 실사',
    description: '강렬한 명암과 블라인드 그림자의 고전 느와르',
    accentGradient: 'from-zinc-500/30 via-slate-700/25 to-black/40',
    prompt: 'Classic 1940s film noir live-action cinematography, dramatic high-contrast chiaroscuro lighting, sharp Venetian blind shadows, rain-slicked city streets, moody atmospheric fog, 35mm monochrome neo-noir film grain',
    previewScenePrompt:
      'A trench-coated figure standing beneath a flickering streetlamp in a foggy rain-slicked 1940s alley with dramatic Venetian blind light beams from an upstairs window and deep noir shadows',
  },
  {
    id: 'noir-2d-anime',
    category: 'anime',
    name: '2D 느와르 애니메이션',
    description: '날카로운 흑백 잉크 명암과 강렬한 포인트 컬러',
    accentGradient: 'from-red-600/30 via-zinc-700/25 to-slate-900/35',
    prompt: '2D hardboiled noir anime illustration, bold high-contrast ink shadows, selective crimson and amber accent colors, sharp angular cel-shading, moody rain and mist atmosphere',
    previewScenePrompt:
      'A lone silhouette in a long coat on a rain-drenched city overpass at midnight, stark black ink shadows with glowing crimson taillights and sharp 2D noir anime cel-shading',
  },
  {
    id: 'noir-3d-animation',
    category: '3d',
    name: '3D 느와르 애니메이션',
    description: '스파이더버스 감성의 입체적인 다크 느와르 3D',
    accentGradient: 'from-indigo-600/30 via-zinc-800/25 to-amber-500/25',
    prompt: 'Stylized 3D noir animation, graphic comic-inspired shading and halftone shadows, dramatic volumetric spotlighting, moody rain-soaked gothic metropolis, crisp rim lighting against deep darkness',
    previewScenePrompt:
      'A stylized 3D noir detective character standing on a rain-soaked gothic skyscraper ledge overlooking a misty art-deco city lit by dramatic volumetric searchlights and warm amber window glow',
  },
];

export const DEFAULT_FLOW_SELECTORS: FlowSelectorConfig = {
  url: 'https://flow.google.com/',
  newProjectButton: 'button[aria-label*="New project"], button[aria-label*="새 프로젝트"]',
  promptTextarea: '.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"], textarea, [contenteditable="true"], [role="textbox"]',
  generateButton: 'button[aria-label*="생성 시작"], button[aria-label*="Generate"], button[type="submit"]',
  uploadInput: 'input[type="file"]',
  imageModeTab: '[role="tab"][aria-label*="Image"], button[aria-label*="Image"], button[aria-label*="이미지"]',
  videoModeTab: '[role="tab"][aria-label*="Video"], button[aria-label*="Video"], button[aria-label*="동영상"]',
  ingredientsModeTab: '[role="tab"][aria-label*="Ingredient"], button[aria-label*="Ingredient"]',
  downloadButton: 'a[download], button[aria-label*="Download"], button[aria-label*="다운로드"]',
};

export const FLOW_IMAGE_MODELS: Array<{ id: FlowImageModel; label: string }> = [
  { id: 'Nano Banana 3', label: '🍌 Nano Banana 3 (최신)' },
  { id: 'Nano Banana 2.1', label: '🍌 Nano Banana 2.1 (기본 추천)' },
  { id: 'Nano Banana Pro', label: '🍌 Nano Banana Pro (고품질)' },
  { id: 'Nano Banana 2 Lite', label: '🍌 Nano Banana 2 Lite (빠름)' },
];

export const FLOW_VIDEO_MODELS: Array<{ id: FlowVideoModel; label: string }> = [
  { id: 'Omni 1.2 Flash', label: 'Omni 1.2 Flash (기본 추천)' },
  { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite' },
];

export const FLOW_VIDEO_RESOLUTIONS: Array<{ id: FlowVideoResolution; label: string }> = [
  { id: '360p', label: '360p (크레딧 절약 · 추천)' },
  { id: '720p', label: '720p (고화질)' },
];

export const FLOW_VIDEO_DURATIONS: Array<{ id: number; label: string }> = [
  { id: 0, label: '장면 길이 자동 (추천)' },
  { id: 4, label: '4초' },
  { id: 5, label: '5초' },
  { id: 6, label: '6초' },
  { id: 8, label: '8초' },
  { id: 10, label: '10초' },
  { id: 12, label: '12초' },
  { id: 15, label: '15초' },
];

export interface WebAiProviderMeta {
  id: WebAiProvider;
  name: string;
  shortName: string;
  url: string;
  badge: string;
  supportsPlan: boolean;
  supportsImage: boolean;
  supportsVideo: boolean;
  description: string;
}

export const WEB_AI_PROVIDERS: Record<WebAiProvider, WebAiProviderMeta> = {
  'gemini-web': {
    id: 'gemini-web',
    name: 'Gemini 웹 (무료 Google 계정)',
    shortName: 'Gemini 웹',
    url: 'https://gemini.google.com/app',
    badge: '무료 Google 계정',
    supportsPlan: true,
    supportsImage: true,
    supportsVideo: true,
    description: '구글 무료 로그인만으로 대본 기획과 고화질 그림을 바로 만듭니다.',
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT 웹 (무료 OpenAI 계정)',
    shortName: 'ChatGPT 웹',
    url: 'https://chatgpt.com',
    badge: '무료 OpenAI 계정',
    supportsPlan: true,
    supportsImage: true,
    supportsVideo: false,
    description: '친근한 대화로 대본 기획과 따뜻한 감성 이미지를 무료로 만듭니다.',
  },
  'google-flow': {
    id: 'google-flow',
    name: 'Google Flow (무료 Google 계정)',
    shortName: 'Google Flow',
    url: 'https://flow.google.com/',
    badge: '무료 AI 영상 스튜디오',
    supportsPlan: false,
    supportsImage: true,
    supportsVideo: true,
    description: '만든 장면 그림을 자연스럽게 움직이는 AI 영상 클립으로 바꿉니다.',
  },
  'muse-ai': {
    id: 'muse-ai',
    name: 'Muse AI (Ego 브라우저)',
    shortName: 'Muse AI',
    url: 'https://muse.ai/',
    badge: 'Ego 브라우저 에이전트',
    supportsPlan: false,
    supportsImage: true,
    supportsVideo: true,
    description: 'Muse AI 채팅에서 이미지와 짧은 영상을 바로 생성합니다.',
  },
};

export interface SeniorExperienceTemplate {
  id: string;
  name: string;
  description: string;
  topic: string;
  tone: string;
  artStyleId: string;
  characters: Array<{
    key: string;
    name: string;
    description: string;
    visualPrompt: string;
  }>;
  scenes: Array<{
    title: string;
    narration: string;
    cameraMovement: string;
    durationSec: number;
    characterKeys: string[];
    imagePrompt: string;
    videoPrompt: string;
    bgmMood: string;
  }>;
  thumbnailPlan: {
    copyText: string;
    subText: string;
    visualPrompt: string;
  };
  youtubeMeta: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
  };
}

export const SENIOR_EXPERIENCE_TEMPLATES: SeniorExperienceTemplate[] = [
  {
    id: 'grandchild-fairy-tale',
    name: '손주에게 들려주는 다정한 동화',
    description: '3장면 약 18초 • 따뜻한 파스텔 동화 감성',
    topic: '별빛 아기 토끼가 잃어버린 꿈 주머니를 찾아가는 이야기',
    tone: '할머니·할아버지가 손주에게 들려주듯 포근하고 다정한 어조',
    artStyleId: 'storybook-pastel',
    characters: [
      {
        key: 'bunny',
        name: '별이 (아기 하얀 토끼)',
        description: '파란 조끼를 입고 작은 노란 별빛 랜턴을 든 귀여운 아기 토끼',
        visualPrompt:
          'Whimsical storybook gouache and colored pencil illustration, cute little white baby rabbit wearing a sky-blue vest and holding a tiny warm glowing star lantern, friendly big eyes, neutral cream background',
      },
    ],
    scenes: [
      {
        title: '밤하늘 아래 떠난 작은 토끼',
        narration: '옛날 어느 별빛 마을에 노란 랜턴을 든 아기 토끼 별이가 살았어요.',
        cameraMovement: 'Slow gentle zoom in on the cute bunny holding a lantern',
        durationSec: 6,
        characterKeys: ['bunny'],
        imagePrompt:
          'Whimsical storybook gouache and colored pencil illustration, cute white baby rabbit in a blue vest holding a glowing star lantern on a quiet flower path under a soft starry night sky',
        videoPrompt:
          'Gentle fireflies floating around the bunny, soft glowing lantern light, slow warm camera push-in',
        bgmMood: 'Warm music box lullaby',
      },
      {
        title: '반짝이는 다람쥐 친구와의 만남',
        narration: '숲속에서 만난 다람쥐 친구가 반짝이는 꿈 씨앗을 찾아주었답니다.',
        cameraMovement: 'Soft horizontal pan showing bunny and squirrel smiling together',
        durationSec: 6,
        characterKeys: ['bunny'],
        imagePrompt:
          'Whimsical storybook gouache and colored pencil illustration, cute white baby rabbit and friendly little squirrel sharing glowing golden acorns in an enchanted pastel forest',
        videoPrompt:
          'Bunny and squirrel nod happily while golden sparkles float softly in the forest breeze',
        bgmMood: 'Gentle acoustic harp',
      },
      {
        title: '행복한 꿈나라 인사',
        narration: '오늘 밤 우리 사랑하는 손주에게도 예쁜 별빛 꿈이 찾아갈 거예요.',
        cameraMovement: 'Peaceful slow pull back toward moonlit hillside',
        durationSec: 6,
        characterKeys: ['bunny'],
        imagePrompt:
          'Whimsical storybook gouache and colored pencil illustration, cute white baby rabbit waving goodbye happily beside a glowing crescent moon on a cozy pastel hilltop',
        videoPrompt:
          'Little rabbit waves gently as soft twinkling stars shine in the pastel sky',
        bgmMood: 'Cozy peaceful strings',
      },
    ],
    thumbnailPlan: {
      copyText: '다정한 별빛 동화',
      subText: '오늘 밤 예쁜 꿈 선물',
      visualPrompt:
        'Whimsical storybook illustration of a cute white baby rabbit holding a glowing golden star lantern under a starry sky, warm cozy atmosphere',
    },
    youtubeMeta: {
      title: '손주에게 들려주는 다정한 별빛 아기 토끼 동화 #Shorts',
      description: '따뜻한 그림과 포근한 이야기로 오늘 밤 예쁜 꿈을 선물하세요.',
      tags: ['동화', '손주동화', '쇼츠', '이야기샘', 'Shorts'],
      categoryId: '1',
    },
  },
  {
    id: 'morning-walk-story',
    name: '우리 동네 상쾌한 아침 산책',
    description: '3장면 약 18초 • 지브리 감성 수채화 풍경',
    topic: '이슬 맺힌 공원길을 걸으며 느끼는 소소하고 감사한 하루의 시작',
    tone: '여유롭고 기분 좋은 아침 라디오 DJ 같은 밝은 목소리',
    artStyleId: 'ghibli-watercolor',
    characters: [
      {
        key: 'walker',
        name: '다정한 산책가',
        description: '가벼운 카디건과 밀짚모자를 쓰고 환하게 웃는 활기찬 어르신',
        visualPrompt:
          'Hand-painted Studio Ghibli-inspired anime watercolor character portrait of a warm smiling Korean senior wearing a comfortable beige cardigan and sun hat, soft morning light, clean background',
      },
    ],
    scenes: [
      {
        title: '상쾌한 아침 햇살 열기',
        narration: '좋은 아침입니다! 오늘도 선선한 바람이 참 기분 좋게 불어오네요.',
        cameraMovement: 'Gentle upward tilt through sunlit tree leaves',
        durationSec: 6,
        characterKeys: ['walker'],
        imagePrompt:
          'Hand-painted Studio Ghibli-inspired watercolor, sunlit tree-lined Korean neighborhood park path in fresh morning light, sparkling dew on green grass, peaceful blue sky',
        videoPrompt:
          'Soft morning sunbeams shimmering through green leaves as gentle breeze sways branches',
        bgmMood: 'Fresh morning acoustic guitar',
      },
      {
        title: '향기로운 꽃길과 새소리',
        narration: '길가 작은 들꽃들에게 안부를 건네며 천천히 한 걸음씩 걸어봅니다.',
        cameraMovement: 'Smooth forward walking motion along flower path',
        durationSec: 6,
        characterKeys: ['walker'],
        imagePrompt:
          'Hand-painted Studio Ghibli-inspired watercolor, cheerful senior taking a morning walk beside blooming yellow wildflowers and small songbirds on a wooden fence',
        videoPrompt:
          'Senior walks leisurely smiling at wildflowers while colorful butterflies flutter gently',
        bgmMood: 'Cheerful flute and piano',
      },
      {
        title: '따뜻한 차 한 잔의 마무리',
        narration: '오늘 하루도 건강하고 웃음 가득한 행복한 시간 보내시길 응원해요!',
        cameraMovement: 'Warm close-up slowly pulling back on bench view',
        durationSec: 6,
        characterKeys: ['walker'],
        imagePrompt:
          'Hand-painted Studio Ghibli-inspired watercolor, cozy wooden park bench overlooking blooming park with a warm steaming cup of tea glowing in morning sunlight',
        videoPrompt:
          'Gentle steam rising from warm tea cup as golden morning light softly glows over the park',
        bgmMood: 'Warm uplifting piano',
      },
    ],
    thumbnailPlan: {
      copyText: '기분 좋은 아침 산책',
      subText: '오늘도 건강하고 행복하게',
      visualPrompt:
        'Hand-painted Studio Ghibli watercolor park path bathed in golden morning sunlight and colorful wildflowers',
    },
    youtubeMeta: {
      title: '보기만 해도 마음이 편안해지는 우리 동네 아침 산책 #Shorts',
      description: '상쾌한 아침 햇살과 함께 기분 좋은 하루를 시작해 보세요.',
      tags: ['아침산책', '힐링영상', '수채화', '쇼츠', 'Shorts'],
      categoryId: '22',
    },
  },
  {
    id: 'cute-pet-day',
    name: '귀여운 강아지와의 행복한 하루',
    description: '3장면 약 18초 • 입체적이고 귀여운 3D 픽사 스타일',
    topic: '꼬리를 흔들며 반겨주는 귀여운 강아지 초코의 사랑스러운 일상',
    tone: '유쾌하고 정감 있는 밝은 이야기',
    artStyleId: '3d-pixar',
    characters: [
      {
        key: 'choco',
        name: '초코 (갈색 강아지)',
        description: '빨간 스카프를 매고 반짝이는 큰 눈을 가진 귀여운 갈색 강아지',
        visualPrompt:
          '3D Pixar-style stylized animation character sheet of Choco, an adorable fluffy brown puppy wearing a tiny red scarf, big sparkling happy eyes, neutral warm background',
      },
    ],
    scenes: [
      {
        title: '반가운 꼬리 흔들기',
        narration: '아침에 눈을 뜨자마자 우리 강아지 초코가 꼬리를 흔들며 달려왔어요!',
        cameraMovement: 'Playful zoom in on happy puppy',
        durationSec: 6,
        characterKeys: ['choco'],
        imagePrompt:
          '3D Pixar-style stylized animation, adorable fluffy brown puppy wearing a red scarf wagging tail excitedly in a sunny cozy living room',
        videoPrompt:
          'Cute brown puppy wags tail happily and tilts head playfully in bright morning sunlight',
        bgmMood: 'Playful cheerful marimba',
      },
      {
        title: '노란 공놀이 시간',
        narration: '데굴데굴 굴러가는 노란 공만 보면 세상이 전부 놀이터가 된답니다.',
        cameraMovement: 'Low tracking shot following puppy chasing ball',
        durationSec: 6,
        characterKeys: ['choco'],
        imagePrompt:
          '3D Pixar-style stylized animation, cute brown puppy with red scarf playfully pouncing on a bright yellow rubber ball on a sunlit green lawn',
        videoPrompt:
          'Puppy bounces joyfully chasing the yellow ball across lush green grass',
        bgmMood: 'Upbeat playful ukulele',
      },
      {
        title: '간식 먹고 포근한 낮잠',
        narration: '맛있는 간식을 먹고 나니 금세 스르륵 행복한 낮잠에 빠졌네요.',
        cameraMovement: 'Slow gentle pan over sleeping puppy',
        durationSec: 6,
        characterKeys: ['choco'],
        imagePrompt:
          '3D Pixar-style stylized animation, adorable brown puppy sleeping peacefully curled up on a soft cream cushion in warm afternoon sunbeams',
        videoPrompt:
          'Puppy breathes softly in cozy afternoon sunlight with peaceful happy smile',
        bgmMood: 'Warm soothing acoustic',
      },
    ],
    thumbnailPlan: {
      copyText: '초코의 행복한 하루!',
      subText: '보기만 해도 미소 짓는 일상',
      visualPrompt:
        '3D Pixar-style cute fluffy brown puppy with red scarf smiling brightly in warm sunlight, vibrant colors',
    },
    youtubeMeta: {
      title: '보기만 해도 기분 좋아지는 강아지 초코의 하루 #Shorts',
      description: '사랑스러운 반려견 초코의 밝고 따뜻한 하루를 함께 구경하세요!',
      tags: ['강아지', '반려동물', '힐링', '쇼츠', 'Shorts'],
      categoryId: '24',
    },
  },
];

export interface ThumbnailBgGradingPreset {
  brightness: number;
  contrast: number;
  saturation: number;
}

export const DEFAULT_THUMBNAIL_COLOR_GRADING: ThumbnailBgGradingPreset = {
  brightness: 105,
  contrast: 108,
  saturation: 110,
};

export interface ThumbnailTextStylePreset {
  id: string;
  name: string;
  description: string;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  bgColor: string;
  italicDeg: number;
  scaleProgression: ThumbnailScaleProgression;
  scaleStepPercent: number;
  bold: boolean;
  shadowEnabled?: boolean;
}

export const THUMBNAIL_TEXT_STYLE_PRESETS: ThumbnailTextStylePreset[] = [
  {
    id: 'plain',
    name: '스타일 없음',
    description: '테두리·배경·그림자 없는 깔끔한 기본 텍스트',
    color: '#FFFFFF',
    strokeColor: 'transparent',
    strokeWidth: 0,
    bgColor: 'transparent',
    italicDeg: 0,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: false,
    shadowEnabled: false,
  },
  {
    id: 'shock-yellow',
    name: '충격 옐로우',
    description: '노란 굵은 글씨 + 두꺼운 검정 테두리',
    color: '#FFE600',
    strokeColor: '#000000',
    strokeWidth: 16,
    bgColor: 'transparent',
    italicDeg: 8,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: true,
  },
  {
    id: 'white-impact',
    name: '화이트 임팩트',
    description: '선명한 흰색 + 진한 검정 테두리',
    color: '#FFFFFF',
    strokeColor: '#000000',
    strokeWidth: 18,
    bgColor: 'transparent',
    italicDeg: 0,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: true,
  },
  {
    id: 'variety-red-badge',
    name: '예능 레드 배지',
    description: '강렬한 레드 박스 + 이탤릭 강조',
    color: '#FFFFFF',
    strokeColor: '#7F1D1D',
    strokeWidth: 8,
    bgColor: '#E11D48',
    italicDeg: 10,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: true,
  },
  {
    id: 'hook-grow',
    name: '점점 크게 후킹',
    description: '뒤로 갈수록 커지는 옐로우 포인트',
    color: '#FDE047',
    strokeColor: '#000000',
    strokeWidth: 16,
    bgColor: 'transparent',
    italicDeg: 8,
    scaleProgression: 'grow',
    scaleStepPercent: 40,
    bold: true,
  },
  {
    id: 'cinematic-dark-bar',
    name: '시네마틱 다크 바',
    description: '반투명 검은 배경 + 깔끔한 흰색',
    color: '#F8FAFC',
    strokeColor: '#0F172A',
    strokeWidth: 6,
    bgColor: 'rgba(0,0,0,0.72)',
    italicDeg: 0,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: true,
  },
  {
    id: 'neon-mint',
    name: '네온 민트 강조',
    description: '눈에 띄는 형광 민트 + 다크 테두리',
    color: '#2DD4BF',
    strokeColor: '#042F2E',
    strokeWidth: 16,
    bgColor: 'transparent',
    italicDeg: 6,
    scaleProgression: 'none',
    scaleStepPercent: 0,
    bold: true,
  },
];

export interface BgmStylePreset {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

export const BGM_STYLE_PRESETS: BgmStylePreset[] = [
  {
    id: 'auto-video',
    name: '영상 맞춤 자동 추천',
    description: '현재 영상 주제·분위기·씬 무드를 반영해 자동 생성',
    prompt: '',
  },
  {
    id: 'warm-acoustic',
    name: '따뜻한 어쿠스틱 / 브이로그',
    description: '포근한 어쿠스틱 기타와 가벼운 일상 리듬',
    prompt:
      'Warm fingerpicked acoustic guitar and soft light percussion, cozy sunlit daily vlog background music, clean stereo mix, instrumental only, no vocals, smooth ending',
  },
  {
    id: 'upbeat-shorts',
    name: '경쾌한 쇼츠 / 팝',
    description: '시선을 사로잡는 밝고 빠른 템포의 팝 비트',
    prompt:
      'Upbeat energetic modern pop synth and crisp bassline groove, bright catchy YouTube Shorts background music, 122 BPM, instrumental only, no vocals, clean ending',
  },
  {
    id: 'emotional-piano',
    name: '감성 피아노 / 힐링',
    description: '서정적인 피아노와 은은한 스트링 선율',
    prompt:
      'Gentle emotional solo piano with subtle warm ambient strings, heartfelt healing storytelling soundtrack, 76 BPM, instrumental only, no vocals, soft fade ending',
  },
  {
    id: 'lofi-chill',
    name: '잔잔한 로파이 / 카페',
    description: '차분하고 세련된 로파이 힙합 비트',
    prompt:
      'Relaxing lo-fi chillhop beats with warm Rhodes electric piano chords, soft muted drums, cozy cafe ambiance, 82 BPM, instrumental only, no vocals',
  },
  {
    id: 'cinematic-epic',
    name: '웅장한 시네마틱 / 다큐',
    description: '몰입감 높은 오케스트라·다큐멘터리 사운드',
    prompt:
      'Inspiring cinematic orchestral soundtrack with sweeping strings, soft French horn swells, and deep warm pulses, documentary storytelling feel, instrumental only, no vocals',
  },
  {
    id: 'playful-cute',
    name: '귀여운 / 유쾌한 톤',
    description: '통통 튀는 마림바·피치카토 멜로디',
    prompt:
      'Playful cheerful marimba, ukulele, and bouncy pizzicato strings, lighthearted cute and humorous background music, 114 BPM, instrumental only, no vocals',
  },
  {
    id: 'korean-traditional',
    name: '한국 전통 / 국악 퓨전',
    description: '가야금·대금과 현대 리듬의 고즈넉한 조화',
    prompt:
      'Modern Korean traditional fusion background music featuring delicate gayageum plucking, soft daegeum flute, and warm subtle modern percussion, serene poetic atmosphere, instrumental only, no vocals',
  },
];

export interface SfxStylePreset {
  id: string;
  name: string;
  description: string;
  defaultDurationSec: number;
  prompt: string;
}

export const SFX_STYLE_PRESETS: SfxStylePreset[] = [
  {
    id: 'whoosh',
    name: '화면 전환 휘익 (Whoosh)',
    description: '장면 전환이나 자막 등장에 어울리는 깔끔한 바람 스윕',
    defaultDurationSec: 2,
    prompt:
      'Clean fast cinematic air whoosh transition sound effect, crisp stereo sweep, studio quality foley, no music, no speech',
  },
  {
    id: 'pop-ding',
    name: '팝 · 알림 띵동',
    description: '포인트 강조·말풍선·알림 등장 효과음',
    defaultDurationSec: 2,
    prompt:
      'Crisp bright bubble pop followed by a gentle pleasant UI notification ding chime, clean isolated sound effect, no music',
  },
  {
    id: 'impact-boom',
    name: '임팩트 쿵 (Impact)',
    description: '강조 타이틀·반전 순간에 쓰는 묵직한 저음 타격',
    defaultDurationSec: 3,
    prompt:
      'Deep punchy cinematic sub bass impact boom hit with short clean tail, dramatic emphasis sound effect, no music',
  },
  {
    id: 'bell-chime',
    name: '성공 · 맑은 종소리',
    description: '정답·완료·핵심 요약 시 쓰는 청량한 차임벨',
    defaultDurationSec: 2,
    prompt:
      'Sparkling bright crystal bell chime success sound effect, clear harmonic ring, studio recording, no music',
  },
  {
    id: 'camera-shutter',
    name: '카메라 셔터',
    description: '사진 스냅·장면 캡처 순간의 경쾌한 셔터음',
    defaultDurationSec: 2,
    prompt:
      'Realistic mechanical DSLR camera shutter click sound effect, crisp close microphone foley, dry studio recording, no background noise',
  },
  {
    id: 'keyboard-typing',
    name: '키보드 타이핑',
    description: '자막 타이핑·작업 장면에 어울리는 경쾌한 타건음',
    defaultDurationSec: 4,
    prompt:
      'Crisp mechanical keyboard typing sound effect, steady rhythmic keystrokes, clean close-up foley recording, no music, no speech',
  },
  {
    id: 'applause',
    name: '박수 갈채 · 환호',
    description: '축하·마무리 장면에 쓰는 따뜻한 박수 소리',
    defaultDurationSec: 4,
    prompt:
      'Warm enthusiastic small audience applause and light cheering sound effect, natural indoor acoustics, clean recording, no music',
  },
  {
    id: 'rain-ambient',
    name: '잔잔한 빗소리',
    description: '감성 장면 배경에 깔기 좋은 부드러운 빗소리',
    defaultDurationSec: 6,
    prompt:
      'Gentle steady rainfall on leaves and window glass ambient nature sound effect, soothing clean stereo field recording, no music',
  },
  {
    id: 'footsteps',
    name: '발걸음 소리',
    description: '산책·이동 장면에 어울리는 자연스러운 발소리',
    defaultDurationSec: 4,
    prompt:
      'Natural steady footsteps walking on a quiet park gravel path, realistic foley sound effect, clean outdoor recording, no speech',
  },
  {
    id: 'suspense-riser',
    name: '긴장감 라이저',
    description: '공개 직전 기대감을 끌어올리는 상승 효과음',
    defaultDurationSec: 4,
    prompt:
      'Smooth cinematic tension riser swoosh building upward in pitch and intensity to a clean stop, sound design effect, no vocals',
  },
];

export interface ThumbnailFontPreset {
  id: string;
  label: string;
  category?: string;
  fontFamily: string;
  fontWeight?: number;
  fontWeightRange?: string;
  googleFontsFamily?: string;
  localFontUrl?: string;
  license: string;
}

export const THUMBNAIL_FONT_PRESETS: ThumbnailFontPreset[] = [
  {
    id: 'noto-sans-kr',
    label: '노토 산스 (깔끔한 고딕)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Noto Sans KR", sans-serif',
    fontWeight: 900,
    googleFontsFamily: 'Noto+Sans+KR:wght@700;900',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'source-han-sans-kr',
    label: '본고딕 (Source Han Sans KR)',
    category: '기본 내장 폰트 (Adobe)',
    fontFamily: '"Source Han Sans KR", sans-serif',
    fontWeight: 700,
    fontWeightRange: '250 900',
    localFontUrl: './fonts/SourceHanSansKR-VF.ttf.woff2',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'black-han-sans',
    label: '블랙한산스 (강렬한 제목)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Black Han Sans", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    googleFontsFamily: 'Black+Han+Sans',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'gasoek-one',
    label: '가석 원 (초강력 임팩트)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Gasoek One", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    googleFontsFamily: 'Gasoek+One',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'jua',
    label: '주아체 (둥근 예능·친근)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Jua", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    googleFontsFamily: 'Jua',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'do-hyeon',
    label: '도현체 (힘있는 레트로)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Do Hyeon", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    googleFontsFamily: 'Do+Hyeon',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'bagel-fat-one',
    label: '베이글 팻 원 (통통 귀여움)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Bagel Fat One", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    googleFontsFamily: 'Bagel+Fat+One',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'noto-serif-kr',
    label: '노토 세리프 (감성 명조)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Noto Serif KR", serif',
    fontWeight: 900,
    googleFontsFamily: 'Noto+Serif+KR:wght@700;900',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'song-myung',
    label: '송명체 (전통·역사·다큐)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Song Myung", "Noto Serif KR", serif',
    fontWeight: 400,
    googleFontsFamily: 'Song+Myung',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'gowun-batang',
    label: '고운 바탕 (서정적 감성)',
    category: '기본 웹폰트 (Google Fonts)',
    fontFamily: '"Gowun Batang", "Noto Serif KR", serif',
    fontWeight: 700,
    googleFontsFamily: 'Gowun+Batang:wght@700',
    license: 'SIL OFL 1.1',
  },

  // 캘리폰트
  {
    id: 'griun-pol-sensibility',
    label: '그리운 경찰감성체',
    category: '캘리폰트',
    fontFamily: '"Griun PolSensibility", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Griun_PolSensibility-Rg.ttf',
    license: '캘리폰트',
  },
  {
    id: 'shilla-culture-m',
    label: '신라 문화체M',
    category: '캘리폰트',
    fontFamily: '"Shilla Culture M", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Shilla_Culture(M).ttf',
    license: '캘리폰트',
  },
  {
    id: 'shilla-culture-b',
    label: '신라 문화체B',
    category: '캘리폰트',
    fontFamily: '"Shilla Culture B", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Shilla_Culture(B).ttf',
    license: '캘리폰트',
  },
  {
    id: 'yeongwol',
    label: '영월체',
    category: '캘리폰트',
    fontFamily: '"Yeongwol", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/YeongwolTTF.ttf',
    license: '캘리폰트',
  },
  {
    id: 'callifont-sharpie-l',
    label: '날쌘돌이체L',
    category: '캘리폰트',
    fontFamily: '"Callifont Sharpie L", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/CallifontSharpie-Light.ttf',
    license: '캘리폰트',
  },
  {
    id: 'callifont-sharpie-m',
    label: '날쌘돌이체M',
    category: '캘리폰트',
    fontFamily: '"Callifont Sharpie M", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/CallifontSharpie-Medium.ttf',
    license: '캘리폰트',
  },
  {
    id: 'callifont-sharpie-b',
    label: '날쌘돌이체B',
    category: '캘리폰트',
    fontFamily: '"Callifont Sharpie B", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/CallifontSharpie-Bold.ttf',
    license: '캘리폰트',
  },

  // 고딕체 (눈누)
  {
    id: 'gmarket-sans-m',
    label: 'G마켓 산스 M',
    category: '고딕체 (눈누)',
    fontFamily: '"Gmarket Sans Medium", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/GmarketSansTTFMedium.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'gmarket-sans-b',
    label: 'G마켓 산스 B',
    category: '고딕체 (눈누)',
    fontFamily: '"Gmarket Sans Bold", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/GmarketSansTTFBold.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'paperlogy-m',
    label: '페이퍼로지 M',
    category: '고딕체 (눈누)',
    fontFamily: '"Paperlogy Medium", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Paperlogy-5Medium.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'suit-regular',
    label: '수트 (SUIT)',
    category: '고딕체 (눈누)',
    fontFamily: '"SUIT Regular", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/SUIT-Regular.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'kopub-dotum-m',
    label: 'KoPubWorld 돋움 M',
    category: '고딕체 (눈누)',
    fontFamily: '"KoPubWorld Dotum M", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/KoPubWorldDotumMedium.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'bookk-gothic-b',
    label: '부크크 고딕 B',
    category: '고딕체 (눈누)',
    fontFamily: '"Bookk Gothic B", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/BookkGothic_Bold.ttf',
    license: '눈누 무료폰트',
  },

  // 명조체 (눈누)
  {
    id: 'gowun-batang-local',
    label: '고운바탕',
    category: '명조체 (눈누)',
    fontFamily: '"Gowun Batang Local", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/GowunBatang-Regular.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'bookk-myungjo-l',
    label: '부크크 명조 L',
    category: '명조체 (눈누)',
    fontFamily: '"Bookk Myungjo L", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/BookkMyungjo_Light.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'bookk-myungjo-b',
    label: '부크크 명조 B',
    category: '명조체 (눈누)',
    fontFamily: '"Bookk Myungjo B", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/BookkMyungjo_Bold.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'kopub-batang-m',
    label: 'KoPubWorld 바탕 M',
    category: '명조체 (눈누)',
    fontFamily: '"KoPubWorld Batang M", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/KoPubWorldBatangMedium.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'chosun-sm',
    label: '조선신명조',
    category: '명조체 (눈누)',
    fontFamily: '"Chosun Sm", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/ChosunSm.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'chosun-km',
    label: '조선일보명조',
    category: '명조체 (눈누)',
    fontFamily: '"Chosun Km", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/ChosunKm.ttf',
    license: '눈누 무료폰트',
  },

  // 손글씨체 (눈누)
  {
    id: 'bm-kkubulim',
    label: '배민 꾸불림체',
    category: '손글씨체 (눈누)',
    fontFamily: '"BM Kkubulim", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/BMKkubulimTTF.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'cafe24-dongdong',
    label: '카페24 동동',
    category: '손글씨체 (눈누)',
    fontFamily: '"Cafe24 Dongdong", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Cafe24DongdongLight.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'cafe24-danjunghae',
    label: '카페24 단정해',
    category: '손글씨체 (눈누)',
    fontFamily: '"Cafe24 Danjunghae", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/Cafe24Danjunghae.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'ownglyph-euiyeon',
    label: '온글잎 의연체',
    category: '손글씨체 (눈누)',
    fontFamily: '"Ownglyph Euiyeon", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/OwnglyphEuiyeon.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'bm-euljiro',
    label: '배민 을지로체',
    category: '손글씨체 (눈누)',
    fontFamily: '"BM Euljiro", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/BMEULJIROTTF.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'jeonju-wanpanbon-sun-r',
    label: '전주완판본 순체 R',
    category: '손글씨체 (눈누)',
    fontFamily: '"JeonjuWanpanbon Sun R", "Noto Sans KR", sans-serif',
    fontWeight: 400,
    localFontUrl: './fonts/JeonjuWanpanbonSunR.ttf',
    license: '눈누 무료폰트',
  },

  // 붓글씨체 (눈누)
  {
    id: 'chosun-centennial',
    label: '조선100년체',
    category: '붓글씨체 (눈누)',
    fontFamily: '"Chosun Centennial", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/ChosunCentennial.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'chosun-gs',
    label: '조선궁서체',
    category: '붓글씨체 (눈누)',
    fontFamily: '"Chosun Gs", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/ChosunGs.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'dimibang',
    label: '영양군 음식디미방체',
    category: '붓글씨체 (눈누)',
    fontFamily: '"Dimibang", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/Dimibang.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'jeonju-wanpanbon-gak-r',
    label: '전주완판본 각체 R',
    category: '붓글씨체 (눈누)',
    fontFamily: '"JeonjuWanpanbon Gak R", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/JeonjuWanpanbonGakR.ttf',
    license: '눈누 무료폰트',
  },
  {
    id: 'jeonju-wanpanbon-gak-b',
    label: '전주완판본 각체 B',
    category: '붓글씨체 (눈누)',
    fontFamily: '"JeonjuWanpanbon Gak B", "Noto Serif KR", serif',
    fontWeight: 400,
    localFontUrl: './fonts/JeonjuWanpanbonGakB.ttf',
    license: '눈누 무료폰트',
  },
];

export const DEFAULT_THUMBNAIL_FONT_FAMILY = THUMBNAIL_FONT_PRESETS[0].fontFamily;

export function resolveThumbnailFontPreset(fontFamily?: string): ThumbnailFontPreset {
  if (fontFamily) {
    const matched = THUMBNAIL_FONT_PRESETS.find((f) => f.fontFamily === fontFamily);
    if (matched) return matched;
  }
  return THUMBNAIL_FONT_PRESETS[0];
}

export function buildThumbnailFontsStylesheetUrl(
  presets: ThumbnailFontPreset[] = THUMBNAIL_FONT_PRESETS,
): string | null {
  const families = presets
    .map((p) => p.googleFontsFamily?.trim())
    .filter((f): f is string => Boolean(f));
  if (families.length === 0) return null;
  const query = families.map((f) => `family=${f}`).join('&');
  return `https://fonts.googleapis.com/css2?${query}&display=swap`;
}
