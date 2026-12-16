import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
}));

import {
  buildMuseCliRunnerScript,
  formatMuseAuthExportError,
  formatMuseCliPrompt,
  hasMuseHatchSessCookie,
  parseMuseCliJsonOutput,
  resolveMuseCliPythonPath,
  resolveMuseCliTempBaseDir,
  selectBestDownloadedMedia,
} from '../src/main/services/museCliService';
import {
  buildWebAiPlanPrompt,
  mapImageProviderToWeb,
  mapVideoProviderToWeb,
} from '../src/main/services/webAiBrowserService';

describe('MuseCliService helpers and provider mapping', () => {
  it('maps cli-muse to null web provider so pipeline routes to MuseCliService', () => {
    expect(mapImageProviderToWeb('cli-muse')).toBeNull();
    expect(mapVideoProviderToWeb('cli-muse')).toBeNull();
  });

  it('parses JSON output even when preceded by update notices', () => {
    const raw = `A new version of muse-cli is available.\n{\n  "session_id": "thr_123",\n  "title": "Test"\n}`;
    expect(parseMuseCliJsonOutput<{ session_id: string; title: string }>(raw)).toEqual({
      session_id: 'thr_123',
      title: 'Test',
    });
  });

  it('selects matching image or video file from downloaded candidates', () => {
    const files = ['/tmp/a/notes.txt', '/tmp/a/frame.png', '/tmp/a/clip.mp4'];
    expect(selectBestDownloadedMedia(files, 'image')).toBe('/tmp/a/frame.png');
    expect(selectBestDownloadedMedia(files, 'video')).toBe('/tmp/a/clip.mp4');
    expect(selectBestDownloadedMedia(['/tmp/a/notes.txt'], 'image')).toBeNull();
  });

  it('formats missing browser login output into clean Korean guidance', () => {
    const raw =
      'Command failed: /Users/test/.local/bin/muse-cli auth export --browser auto\nCould not read a muse.ai login from your browser: no muse.ai login (hatch_sess)';
    const msg = formatMuseAuthExportError(raw);
    expect(msg).not.toContain('Command failed:');
    expect(msg).toContain('hatch_sess');
    expect(msg).toContain('로그인');
  });

  it('detects hatch_sess across Netscape jar, header line, and JSON formats', () => {
    expect(hasMuseHatchSessCookie('.muse.ai\tTRUE\t/\tTRUE\t1800000000\thatch_sess\tabc123\n')).toBe(true);
    expect(hasMuseHatchSessCookie('hatch_sess=abc123; other=1')).toBe(true);
    expect(hasMuseHatchSessCookie('{"hatch_sess": "abc123"}')).toBe(true);
    expect(hasMuseHatchSessCookie('other_cookie=xyz')).toBe(false);
    expect(hasMuseHatchSessCookie('')).toBe(false);
  });

  it('formats prompt with reference guidance when reference files are present', () => {
    const imgNoRef = formatMuseCliPrompt('image', 'a running cat', '16:9', false);
    expect(imgNoRef).toBe('Create a high-quality 16:9 image (no text, no watermarks): a running cat');

    const imgWithRef = formatMuseCliPrompt('image', 'a running cat', '16:9', true);
    expect(imgWithRef).toContain('Using the attached reference image(s)');
    expect(imgWithRef).toContain('a running cat');

    const vidNoRef = formatMuseCliPrompt('video', 'cat jumps', '9:16', false, 5);
    expect(vidNoRef).toBe('I want to create a 9:16 video (5s) (no text, no watermarks): cat jumps');

    const vidWithRef = formatMuseCliPrompt('video', 'cat jumps', '9:16', true, 5);
    expect(vidWithRef).toContain('Animate the attached reference image as the exact starting frame');
    expect(vidWithRef).toContain('cat jumps');
  });

  it('resolves python executable path from shebang in CLI binary', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');

    const tmpFile = path.join(os.tmpdir(), `fake-muse-cli-${Date.now()}`);
    await fs.writeFile(tmpFile, `#!${process.execPath}\nprint('hello')\n`, { mode: 0o755 });
    try {
      const pythonPath = await resolveMuseCliPythonPath(tmpFile);
      expect(pythonPath).toBe(process.execPath);
    } finally {
      await fs.rm(tmpFile, { force: true }).catch(() => {});
    }
  });

  it('includes video generation tool duration guide in planning prompt', () => {
    const musePrompt = buildWebAiPlanPrompt({
      topic: '테스트 주제',
      format: 'shorts',
      targetDurationSec: 30,
      tone: '',
      artStyle: '실사 브이로그',
      videoProvider: 'cli-muse',
    });
    expect(musePrompt).toContain('Muse CLI (Muse AI)');
    expect(musePrompt).toContain('5~10초');

    const flowPrompt = buildWebAiPlanPrompt({
      topic: '테스트 주제',
      format: 'shorts',
      targetDurationSec: 30,
      tone: '',
      artStyle: '실사 브이로그',
      videoProvider: 'browser-flow',
    });
    expect(flowPrompt).toContain('Google Flow (Veo)');
    expect(flowPrompt).toContain('5~8초');
  });

  it('generates syntactically valid Python runner script', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const execFileAsync = promisify(execFile);

    const script = buildMuseCliRunnerScript();
    const tmpFile = path.join(os.tmpdir(), `muse-cli-runner-check-${Date.now()}.py`);
    await fs.writeFile(tmpFile, script, 'utf8');
    try {
      await execFileAsync('python3', ['-m', 'py_compile', tmpFile]);
    } finally {
      await fs.rm(tmpFile, { force: true }).catch(() => {});
    }
  });

  it('snapshots VM baseline after uploading reference files and excludes uploaded refs from output', () => {
    const script = buildMuseCliRunnerScript();
    const uploadIdx = script.indexOf('upload_file_chunked(gw, vm_path, data)');
    const baselineIdx = script.indexOf('baseline_vm_files = list_vm_media_paths(gw, mode)');
    expect(uploadIdx).toBeGreaterThan(-1);
    expect(baselineIdx).toBeGreaterThan(uploadIdx);
    expect(script).toContain('is_uploaded_ref');
  });

  it('resolves Muse CLI temp base dir to OS tmpdir by default and creates custom dir when set', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');

    expect(await resolveMuseCliTempBaseDir()).toBe(os.tmpdir());
    expect(await resolveMuseCliTempBaseDir('   ')).toBe(os.tmpdir());

    const customRoot = path.join(os.tmpdir(), `muse-cli-temp-test-${Date.now()}`);
    const nested = path.join(customRoot, 'nested');
    try {
      const resolved = await resolveMuseCliTempBaseDir(nested);
      expect(resolved).toBe(path.resolve(nested));
      const st = await fs.stat(resolved);
      expect(st.isDirectory()).toBe(true);
    } finally {
      await fs.rm(customRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
});
