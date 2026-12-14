import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  migrateManagedToolsRootDir,
  validateManagedToolsTargetDir,
} from '../src/main/services/managedToolsStorage';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('managedToolsStorage', () => {
  it('moves existing managed tool folders to a new root directory', async () => {
    const oldRoot = await makeTempDir('tools-old-');
    const newRoot = path.join(await makeTempDir('tools-new-parent-'), 'custom-tools');

    await fsp.mkdir(path.join(oldRoot, 'ffmpeg', 'bin'), { recursive: true });
    await fsp.writeFile(path.join(oldRoot, 'ffmpeg', 'bin', 'ffmpeg'), 'bin-data');
    await fsp.mkdir(path.join(oldRoot, 'sa3', 'models'), { recursive: true });
    await fsp.writeFile(path.join(oldRoot, 'sa3', 'models', 'model.bin'), 'sa3-model');

    const res = await migrateManagedToolsRootDir({
      oldRootDir: oldRoot,
      newRootDir: newRoot,
      mode: 'move',
    });

    expect(res.ok).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.moved).toEqual(['FFmpeg', 'SA3']);
    expect(fs.existsSync(path.join(oldRoot, 'ffmpeg'))).toBe(false);
    expect(fs.existsSync(path.join(oldRoot, 'sa3'))).toBe(false);
    expect(
      await fsp.readFile(path.join(newRoot, 'ffmpeg', 'bin', 'ffmpeg'), 'utf8'),
    ).toBe('bin-data');
    expect(
      await fsp.readFile(path.join(newRoot, 'sa3', 'models', 'model.bin'), 'utf8'),
    ).toBe('sa3-model');
  });

  it('deletes existing managed tool folders on delete_and_reinstall mode', async () => {
    const oldRoot = await makeTempDir('tools-old-del-');
    const newRoot = path.join(await makeTempDir('tools-new-del-'), 'fresh-tools');

    await fsp.mkdir(path.join(oldRoot, 'whisper', 'models'), { recursive: true });
    await fsp.writeFile(path.join(oldRoot, 'whisper', 'models', 'ggml.bin'), 'whisper-model');

    const res = await migrateManagedToolsRootDir({
      oldRootDir: oldRoot,
      newRootDir: newRoot,
      mode: 'delete_and_reinstall',
    });

    expect(res.ok).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.removed).toEqual(['Whisper']);
    expect(fs.existsSync(path.join(oldRoot, 'whisper'))).toBe(false);
    expect(fs.existsSync(newRoot)).toBe(true);
    expect(fs.existsSync(path.join(newRoot, 'whisper'))).toBe(false);
  });

  it('rejects target directory nested inside an existing managed tool subdirectory', () => {
    const oldRoot = path.resolve('/tmp/iyagi-tools');
    const nested = path.join(oldRoot, 'sa3', 'sub');
    const validation = validateManagedToolsTargetDir(oldRoot, nested);
    expect(validation.ok).toBe(false);
  });

  it('treats identical old and new root directory as a no-op', async () => {
    const root = await makeTempDir('tools-same-');
    const res = await migrateManagedToolsRootDir({
      oldRootDir: root,
      newRootDir: root,
      mode: 'move',
    });
    expect(res.ok).toBe(true);
    expect(res.changed).toBe(false);
  });
});
