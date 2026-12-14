import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export type ManagedToolsMigrationMode = 'move' | 'delete_and_reinstall';

export const MANAGED_TOOL_SUBDIRS = [
  { key: 'ffmpeg', label: 'FFmpeg' },
  { key: 'whisper', label: 'Whisper' },
  { key: 'sa3', label: 'SA3' },
] as const;

export interface ManagedToolDirInfo {
  key: (typeof MANAGED_TOOL_SUBDIRS)[number]['key'];
  label: (typeof MANAGED_TOOL_SUBDIRS)[number]['label'];
  dir: string;
}

export interface MigrateManagedToolsResult {
  ok: boolean;
  changed: boolean;
  mode: ManagedToolsMigrationMode;
  moved: string[];
  removed: string[];
  managedToolsRootDir: string;
  message: string;
}

function isSameOrInside(parentDir: string, candidateDir: string): boolean {
  const rel = path.relative(parentDir, candidateDir);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function listExistingManagedToolDirs(rootDir: string): ManagedToolDirInfo[] {
  const resolved = path.resolve(rootDir);
  const found: ManagedToolDirInfo[] = [];
  for (const item of MANAGED_TOOL_SUBDIRS) {
    const dir = path.join(resolved, item.key);
    if (fs.existsSync(dir)) {
      found.push({ key: item.key, label: item.label, dir });
    }
  }
  return found;
}

export function validateManagedToolsTargetDir(
  oldRootDir: string,
  newRootDir: string,
): { ok: true; resolvedOld: string; resolvedNew: string } | { ok: false; error: string } {
  const trimmed = newRootDir.trim();
  if (!trimmed) {
    return { ok: false, error: '저장 경로를 입력해주세요.' };
  }
  if (!path.isAbsolute(trimmed)) {
    return { ok: false, error: '절대 경로를 선택해주세요.' };
  }

  const resolvedOld = path.resolve(oldRootDir);
  const resolvedNew = path.resolve(trimmed);

  for (const item of MANAGED_TOOL_SUBDIRS) {
    const oldSubDir = path.join(resolvedOld, item.key);
    if (isSameOrInside(oldSubDir, resolvedNew)) {
      return {
        ok: false,
        error: `기존 ${item.label} 폴더 내부로는 이동할 수 없습니다.`,
      };
    }
  }

  return { ok: true, resolvedOld, resolvedNew };
}

async function moveDirectoryWithFallback(src: string, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) {
    await fsp.rm(dest, { recursive: true, force: true });
  }
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
      await fsp.cp(src, dest, {
        recursive: true,
        force: true,
        preserveTimestamps: true,
      });
      await fsp.rm(src, { recursive: true, force: true });
      return;
    }
    throw err;
  }
}

export async function migrateManagedToolsRootDir(params: {
  oldRootDir: string;
  newRootDir: string;
  mode: ManagedToolsMigrationMode;
}): Promise<MigrateManagedToolsResult> {
  const validation = validateManagedToolsTargetDir(params.oldRootDir, params.newRootDir);
  if (!validation.ok) {
    return {
      ok: false,
      changed: false,
      mode: params.mode,
      moved: [],
      removed: [],
      managedToolsRootDir: path.resolve(params.oldRootDir),
      message: validation.error,
    };
  }

  const { resolvedOld, resolvedNew } = validation;
  if (resolvedOld === resolvedNew) {
    return {
      ok: true,
      changed: false,
      mode: params.mode,
      moved: [],
      removed: [],
      managedToolsRootDir: resolvedNew,
      message: '현재 저장 경로와 동일합니다.',
    };
  }

  try {
    await fsp.mkdir(resolvedNew, { recursive: true });
    await fsp.access(resolvedNew, fs.constants.W_OK);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      changed: false,
      mode: params.mode,
      moved: [],
      removed: [],
      managedToolsRootDir: resolvedOld,
      message: `선택한 폴더에 쓰기 권한이 없거나 접근할 수 없습니다: ${detail}`,
    };
  }

  const existing = listExistingManagedToolDirs(resolvedOld);
  const moved: string[] = [];
  const removed: string[] = [];

  if (params.mode === 'move') {
    for (const item of existing) {
      const dest = path.join(resolvedNew, item.key);
      await moveDirectoryWithFallback(item.dir, dest);
      moved.push(item.label);
    }
    const message =
      moved.length > 0
        ? `저장 경로를 변경하고 기존 항목(${moved.join(', ')})을 새 위치로 이동했습니다.`
        : '로컬 모델·도구 저장 경로를 변경했습니다.';
    return {
      ok: true,
      changed: true,
      mode: params.mode,
      moved,
      removed,
      managedToolsRootDir: resolvedNew,
      message,
    };
  }

  for (const item of existing) {
    await fsp.rm(item.dir, { recursive: true, force: true });
    removed.push(item.label);
  }
  const message =
    removed.length > 0
      ? `기존 항목(${removed.join(', ')})을 삭제하고 새 저장 경로로 변경했습니다. 재설치를 시작합니다.`
      : '로컬 모델·도구 저장 경로를 변경했습니다.';
  return {
    ok: true,
    changed: true,
    mode: params.mode,
    moved,
    removed,
    managedToolsRootDir: resolvedNew,
    message,
  };
}
