import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { FORMAT_SPECS } from '../shared/presets';
import { DEFAULT_AI_DISCLOSURE } from '../shared/timelineUtils';
import { applyProjectRename } from '../shared/projectUtils';
import type { ProjectData, ProjectSummary, VideoFormat } from '../shared/types';

export const PROJECT_SUBDIRS = [
  'assets/characters',
  'assets/scenes',
  'assets/clips',
  'assets/audio',
  'assets/thumbnails',
  'assets/vectors',
  'cache',
  'exports',
] as const;

export function formatProjectTimestampId(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${y}${m}${d}_${hh}${mm}${ss}`;
}

export function createEmptyProject(
  name: string,
  format: VideoFormat = 'shorts',
  id: string = formatProjectTimestampId(),
): ProjectData {
  const now = new Date().toISOString();
  const isShorts = format === 'shorts';
  return {
    id,
    name: name.trim() || '새 유튜브 프로젝트',
    format,
    createdAt: now,
    updatedAt: now,
    currentStep: 'planner',
    plan: {
      topic: '',
      format,
      targetDurationSec: isShorts ? 45 : 180,
      tone: '',
      artStyle: '',
      includeNarration: false,
      narrationStyle: 'voiceover',
      narrationLanguage: 'ko',
      additionalPrompt: '',
      titleCandidates: [],
      selectedTitle: name.trim() || '새 유튜브 프로젝트',
      hook: '',
      summary: '',
      characters: [],
      scenes: [],
      thumbnailPlan: {
        copyText: '',
        subText: '',
        visualPrompt: '',
      },
      youtubeMeta: {
        title: name.trim() || '새 유튜브 프로젝트',
        description: '',
        tags: isShorts ? ['Shorts', '유튜브쇼츠'] : ['유튜브'],
        categoryId: '24',
      },
    },
    timeline: {
      fps: 30,
      videoClips: [],
      transitions: {},
      audioClips: [],
      subtitles: [],
      defaultSubtitlePreset: isShorts ? 'shorts-karaoke' : 'classic-youtube',
      textOverlays: [],
      aiDisclosure: { ...DEFAULT_AI_DISCLOSURE },
      audioMix: {
        clipMasterVolume: 1.0,
        ttsMasterVolume: 1.0,
        bgmMasterVolume: 0.35,
        sfxMasterVolume: 1.0,
        autoDucking: true,
        duckingAmountDb: -12,
      },
    },
    thumbnail: {
      format,
      brightness: 105,
      contrast: 108,
      saturation: 110,
      layers: [
        {
          id: uuidv4(),
          text: isShorts ? '이걸 아직도 몰라?!' : '충격적인 진실 공개',
          xPercent: 50,
          yPercent: isShorts ? 25 : 42,
          fontSize: isShorts ? 96 : 92,
          color: '#FFE600',
          strokeColor: '#000000',
          strokeWidth: 16,
          bgColor: 'transparent',
          rotation: -2,
          bold: true,
        },
      ],
    },
    upload: {
      title: name.trim() || '새 유튜브 프로젝트',
      description: '',
      tags: isShorts ? ['Shorts'] : [],
      categoryId: '24',
      privacyStatus: 'private',
      madeForKids: false,
      autoAppendShortsTag: isShorts,
    },
    flowTaskSpaceId: null,
  };
}

export { applyProjectRename };

export function rewriteProjectPaths<T>(value: T, fromDir: string, toDir: string): T {
  const fromSlash = fromDir.replace(/\\/g, '/');
  const toSlash = toDir.replace(/\\/g, '/');
  const replaceStr = (s: string): string => {
    if (s === fromDir) return toDir;
    if (s.startsWith(fromDir + path.sep)) {
      return toDir + s.slice(fromDir.length);
    }
    if (s === fromSlash) return toDir;
    if (s.startsWith(`${fromSlash}/`)) {
      const rest = s.slice(fromSlash.length);
      return `${toSlash}${rest}`;
    }
    return s;
  };

  if (typeof value === 'string') {
    return replaceStr(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteProjectPaths(item, fromDir, toDir)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rewriteProjectPaths(v, fromDir, toDir);
    }
    return out as T;
  }
  return value;
}

/**
 * Reset transient `'running'` asset statuses back to `'completed'` (when an asset
 * file already exists) or `'pending'` so interrupted runs never appear stuck after
 * reloading or restarting the app.
 */
export function sanitizeTransientAssetStatuses(project: ProjectData): ProjectData {
  const hasRunningChar = project.plan.characters.some((c) => c.status === 'running');
  const hasRunningScene = project.plan.scenes.some(
    (sc) => sc.imageStatus === 'running' || sc.videoStatus === 'running',
  );
  if (!hasRunningChar && !hasRunningScene) return project;

  return {
    ...project,
    plan: {
      ...project.plan,
      characters: project.plan.characters.map((c) =>
        c.status === 'running'
          ? { ...c, status: c.assetPath ? 'completed' : 'pending' }
          : c,
      ),
      scenes: project.plan.scenes.map((sc) => ({
        ...sc,
        imageStatus:
          sc.imageStatus === 'running'
            ? sc.imagePath
              ? 'completed'
              : 'pending'
            : sc.imageStatus,
        videoStatus:
          sc.videoStatus === 'running'
            ? sc.clipPath
              ? 'completed'
              : 'pending'
            : sc.videoStatus,
      })),
    },
  };
}

export class ProjectStore {
  constructor(private getProjectsRoot: () => Promise<string>) {}

  async getProjectDir(projectId: string): Promise<string> {
    const root = await this.getProjectsRoot();
    return path.join(root, projectId);
  }

  async ensureProjectDirs(projectId: string): Promise<string> {
    const dir = await this.getProjectDir(projectId);
    await fs.mkdir(dir, { recursive: true });
    for (const sub of PROJECT_SUBDIRS) {
      await fs.mkdir(path.join(dir, sub), { recursive: true });
    }
    return dir;
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const root = await this.getProjectsRoot();
    await fs.mkdir(root, { recursive: true });
    const entries = await fs.readdir(root, { withFileTypes: true });
    const summaries: ProjectSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const jsonPath = path.join(root, entry.name, 'project.json');
      try {
        const raw = await fs.readFile(jsonPath, 'utf8');
        const data = JSON.parse(raw) as ProjectData;
        summaries.push({
          id: data.id,
          name: data.name,
          format: data.format,
          updatedAt: data.updatedAt,
          sceneCount: data.plan?.scenes?.length ?? 0,
          hasExportedVideo: Boolean(data.exportedVideoPath),
        });
      } catch {
        // Ignore broken folders
      }
    }

    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  private async allocateUniqueProjectId(root: string): Promise<string> {
    await fs.mkdir(root, { recursive: true });
    const baseId = formatProjectTimestampId();
    let candidateId = baseId;
    let suffix = 2;
    while (true) {
      try {
        await fs.access(path.join(root, candidateId));
        candidateId = `${baseId}_${suffix++}`;
      } catch {
        break;
      }
    }
    return candidateId;
  }

  async createProject(name: string, format: VideoFormat = 'shorts'): Promise<ProjectData> {
    const root = await this.getProjectsRoot();
    const candidateId = await this.allocateUniqueProjectId(root);
    const project = createEmptyProject(name, format, candidateId);
    await this.ensureProjectDirs(project.id);
    await this.saveProject(project);
    return project;
  }

  async loadProject(projectId: string): Promise<ProjectData> {
    const dir = await this.ensureProjectDirs(projectId);
    const jsonPath = path.join(dir, 'project.json');
    const raw = await fs.readFile(jsonPath, 'utf8');
    return sanitizeTransientAssetStatuses(JSON.parse(raw) as ProjectData);
  }

  async saveProject(project: ProjectData): Promise<ProjectData> {
    const dir = await this.ensureProjectDirs(project.id);
    const updated: ProjectData = {
      ...project,
      updatedAt: new Date().toISOString(),
    };
    const sanitizedForDisk = sanitizeTransientAssetStatuses(updated);
    const jsonPath = path.join(dir, 'project.json');
    await fs.writeFile(jsonPath, JSON.stringify(sanitizedForDisk, null, 2), 'utf8');
    return updated;
  }

  async renameProject(projectId: string, newName: string): Promise<ProjectData> {
    const existing = await this.loadProject(projectId);
    const renamed = applyProjectRename(existing, newName);
    return this.saveProject(renamed);
  }

  async saveProjectAs(project: ProjectData, newName: string): Promise<ProjectData> {
    const root = await this.getProjectsRoot();
    const nextId = await this.allocateUniqueProjectId(root);
    const srcDir = await this.getProjectDir(project.id);
    const destDir = await this.getProjectDir(nextId);

    try {
      await fs.access(srcDir);
      await fs.cp(srcDir, destDir, { recursive: true });
    } catch {
      // Source dir may not exist yet; ensureProjectDirs below creates destDir
    }
    await this.ensureProjectDirs(nextId);

    const now = new Date().toISOString();
    const rewritten = rewriteProjectPaths(project, srcDir, destDir);
    const renamed = applyProjectRename(
      {
        ...rewritten,
        id: nextId,
        createdAt: now,
        updatedAt: now,
      },
      newName,
    );
    return this.saveProject(renamed);
  }

  async importProjectFromJsonFile(jsonFilePath: string): Promise<ProjectData> {
    const raw = await fs.readFile(jsonFilePath, 'utf8');
    const parsed = JSON.parse(raw) as ProjectData;
    if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.name || !parsed.plan || !parsed.timeline) {
      throw new Error('유효한 프로젝트 파일(project.json)이 아닙니다.');
    }

    const srcDir = path.dirname(jsonFilePath);
    const root = await this.getProjectsRoot();
    if (
      path.resolve(path.dirname(srcDir)) === path.resolve(root) &&
      path.basename(srcDir) === parsed.id
    ) {
      return this.loadProject(parsed.id);
    }

    const nextId = await this.allocateUniqueProjectId(root);
    const destDir = await this.getProjectDir(nextId);
    await fs.cp(srcDir, destDir, { recursive: true });
    await this.ensureProjectDirs(nextId);

    const rewritten = rewriteProjectPaths(parsed, srcDir, destDir);
    const imported: ProjectData = {
      ...rewritten,
      id: nextId,
      updatedAt: new Date().toISOString(),
    };
    return this.saveProject(imported);
  }

  async deleteProject(projectId: string): Promise<void> {
    const dir = await this.getProjectDir(projectId);
    await fs.rm(dir, { recursive: true, force: true });
  }

  async getAssetPath(
    projectId: string,
    subdir: (typeof PROJECT_SUBDIRS)[number],
    filename: string,
  ): Promise<string> {
    const dir = await this.ensureProjectDirs(projectId);
    return path.join(dir, subdir, filename);
  }

  async importFileToProject(
    projectId: string,
    sourcePath: string,
    subdir: (typeof PROJECT_SUBDIRS)[number],
    targetName?: string,
  ): Promise<string> {
    const dir = await this.ensureProjectDirs(projectId);
    const ext = path.extname(sourcePath);
    const safeName = targetName || `${uuidv4()}${ext}`;
    const dest = path.join(dir, subdir, safeName);
    await fs.copyFile(sourcePath, dest);
    return dest;
  }

  async saveDataUrlAsset(
    projectId: string,
    subdir: (typeof PROJECT_SUBDIRS)[number],
    filename: string,
    dataUrl: string,
  ): Promise<string> {
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const dest = await this.getAssetPath(projectId, subdir, filename);
    await fs.writeFile(dest, Buffer.from(base64, 'base64'));
    return dest;
  }

  async saveTextAsset(
    projectId: string,
    subdir: (typeof PROJECT_SUBDIRS)[number],
    filename: string,
    content: string,
  ): Promise<string> {
    const dest = await this.getAssetPath(projectId, subdir, filename);
    await fs.writeFile(dest, content, 'utf-8');
    return dest;
  }

  getFormatSpec(format: VideoFormat) {
    return FORMAT_SPECS[format];
  }
}
