import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import type { MuseCliInstallProgressEvent } from '../../shared/types';

const execFileAsync = promisify(execFile);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv']);

export function getMuseCliCookiesPath(): string {
  return path.join(os.homedir(), '.config', 'muse-cli', 'cookies.txt');
}

export async function resolveMuseCliTempBaseDir(customTempDir?: string): Promise<string> {
  const trimmed = customTempDir?.trim();
  if (trimmed) {
    const resolved = path.resolve(trimmed);
    await fs.mkdir(resolved, { recursive: true });
    return resolved;
  }
  return os.tmpdir();
}

export async function resolveMuseCliPath(customPath?: string): Promise<string | null> {
  if (customPath && fsSync.existsSync(customPath)) {
    return customPath;
  }

  const isWin = process.platform === 'win32';
  const candidates: string[] = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin', 'muse-cli.exe'),
        path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'Programs',
          'muse-cli',
          'muse-cli.exe',
        ),
      ]
    : [
        path.join(os.homedir(), '.local', 'bin', 'muse-cli'),
        '/opt/homebrew/bin/muse-cli',
        '/usr/local/bin/muse-cli',
      ];

  for (const c of candidates) {
    if (fsSync.existsSync(c)) return c;
  }

  try {
    const whichCmd = isWin ? 'where' : 'which';
    const { stdout } = await execFileAsync(whichCmd, ['muse-cli'], { timeout: 5000 });
    const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (first && fsSync.existsSync(first.trim())) return first.trim();
  } catch {
    // Not on PATH
  }

  return null;
}

export function hasMuseHatchSessCookie(raw: string): boolean {
  return (
    /hatch_sess\s*=\s*[^;\s]+/i.test(raw) ||
    /\thatch_sess\t[^\r\n\t]+/i.test(raw) ||
    /"hatch_sess"\s*:\s*"[^"]+"/i.test(raw)
  );
}

export async function checkMuseCliStatus(customPath?: string): Promise<{
  found: boolean;
  path?: string;
  version?: string;
  hasCookies: boolean;
}> {
  const cookiesPath = getMuseCliCookiesPath();
  let hasCookies = false;
  try {
    const raw = await fs.readFile(cookiesPath, 'utf8');
    hasCookies = hasMuseHatchSessCookie(raw);
  } catch {
    hasCookies = false;
  }

  const binPath = await resolveMuseCliPath(customPath);
  if (!binPath) {
    return { found: false, hasCookies };
  }

  try {
    const { stdout } = await execFileAsync(binPath, ['--version'], {
      timeout: 5000,
      env: buildEnrichedEnv(),
    });
    return { found: true, path: binPath, version: stdout.trim() || 'installed', hasCookies };
  } catch {
    return { found: true, path: binPath, version: 'installed', hasCookies };
  }
}

export function formatMuseCliPrompt(
  mode: 'image' | 'video',
  prompt: string,
  aspectRatio: '9:16' | '16:9',
  hasRefs: boolean,
  durationSec?: number,
  allowText = false,
): string {
  if (mode === 'image') {
    if (allowText) {
      if (hasRefs) {
        return `Using the attached reference image(s), generate a ${aspectRatio} image: ${prompt}`;
      }
      return `Generate a ${aspectRatio} image: ${prompt}`;
    }
    if (hasRefs) {
      return `Using the attached reference image(s), render ONE single continuous full-frame scene filling the entire canvas (strictly NO split-screen, NO stacked panels, NO multi-panel sheet layout, NO collage). Strictly preserve the EXACT same environment/location architecture, walls, roofline, doors/windows, furniture layout, background colors, and lighting from the location reference (do NOT redesign the room or building), as well as the exact same character face, hairstyle, outfit/clothing, key props, and art style (do NOT change the character's clothes or uniform), create a high-quality ${aspectRatio} image (no text, no watermarks): ${prompt}`;
    }
    return `Create a high-quality ${aspectRatio} image (no text, no watermarks): ${prompt}`;
  }

  if (hasRefs) {
    return `Animate the attached reference image as the exact starting frame into a ${aspectRatio} video${durationSec ? ` (${durationSec}s)` : ''} (strictly preserve the exact character, pose, background, colors, and art style from the attached image; no text, no watermarks): ${prompt}`;
  }
  return `I want to create a ${aspectRatio} video${durationSec ? ` (${durationSec}s)` : ''} (no text, no watermarks): ${prompt}`;
}

export function extractEmbeddedPythonPathFromBinary(buf: Buffer): string | null {
  const text = buf.toString('latin1');
  // Windows uv/pip/distlib .exe launchers embed `#!C:\...\python.exe` or `#!"C:\...\python.exe"`
  const re = /#!(?:"([^"\r\n]+python[^"\r\n]*\.exe)"|([^\r\n\0]+python[^\r\n\0]*\.exe))/gi;
  let match: RegExpExecArray | null;
  let lastMatch: string | null = null;
  while ((match = re.exec(text)) !== null) {
    const candidate = (match[1] || match[2] || '').trim();
    if (candidate) lastMatch = candidate;
  }
  return lastMatch;
}

export async function resolveMuseCliPythonPath(museCliBinPath: string): Promise<string | null> {
  const isWin = process.platform === 'win32';
  try {
    let resolved = museCliBinPath;
    try {
      resolved = fsSync.realpathSync(museCliBinPath);
    } catch {
      // keep original
    }

    const dir = path.dirname(resolved);
    const siblingNames = isWin ? ['python.exe', 'python3.exe'] : ['python', 'python3'];
    for (const name of siblingNames) {
      const p = path.join(dir, name);
      if (fsSync.existsSync(p)) return p;
    }

    // Try reading shebang (POSIX scripts)
    const fd = await fs.open(resolved, 'r');
    try {
      const stat = await fd.stat();
      const headLen = Math.min(512, stat.size);
      const buf = Buffer.alloc(headLen);
      const { bytesRead } = await fd.read(buf, 0, headLen, 0);
      const text = buf.subarray(0, bytesRead).toString('utf8');
      if (text.startsWith('#!')) {
        const firstLine = text.split(/\r?\n/)[0].slice(2).trim();
        const parts = firstLine.split(/\s+/);
        let cand = parts[0];
        if (cand.endsWith('/env') && parts.length > 1) {
          cand = parts[1];
        }
        if (cand && fsSync.existsSync(cand)) {
          return cand;
        }
      }

      // Windows PE launcher (.exe) embeds `#!C:\...\Scripts\python.exe` near the end of the binary
      if (isWin && stat.size > 0) {
        const tailLen = Math.min(65536, stat.size);
        const tailBuf = Buffer.alloc(tailLen);
        await fd.read(tailBuf, 0, tailLen, stat.size - tailLen);
        const embedded = extractEmbeddedPythonPathFromBinary(tailBuf);
        if (embedded && fsSync.existsSync(embedded)) {
          return embedded;
        }
      }
    } finally {
      await fd.close();
    }

    // Check standard uv / pipx tool venv paths
    const venvCandidates = isWin
      ? [
          path.join(
            process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
            'uv',
            'tools',
            'muse-cli',
            'Scripts',
            'python.exe',
          ),
          path.join(
            process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
            'uv',
            'tools',
            'muse-cli',
            'Scripts',
            'python.exe',
          ),
          path.join(os.homedir(), '.local', 'share', 'uv', 'tools', 'muse-cli', 'Scripts', 'python.exe'),
          path.join(os.homedir(), 'pipx', 'venvs', 'muse-cli', 'Scripts', 'python.exe'),
          path.join(
            process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
            'pipx',
            'venvs',
            'muse-cli',
            'Scripts',
            'python.exe',
          ),
        ]
      : [
          path.join(os.homedir(), '.local', 'share', 'uv', 'tools', 'muse-cli', 'bin', 'python'),
          path.join(os.homedir(), '.local', 'share', 'uv', 'tools', 'muse-cli', 'bin', 'python3'),
          path.join(os.homedir(), '.local', 'pipx', 'venvs', 'muse-cli', 'bin', 'python'),
        ];

    for (const cand of venvCandidates) {
      if (fsSync.existsSync(cand)) return cand;
    }

    // Fallback: ask `uv tool dir` for custom UV_TOOL_DIR installations
    const uvPath = await resolveUvPath();
    if (uvPath) {
      try {
        const { stdout } = await execFileAsync(uvPath, ['tool', 'dir'], {
          timeout: 5000,
          env: buildEnrichedEnv(),
        });
        const toolDir = stdout.trim();
        if (toolDir) {
          const cand = path.join(
            toolDir,
            'muse-cli',
            isWin ? 'Scripts' : 'bin',
            isWin ? 'python.exe' : 'python',
          );
          if (fsSync.existsSync(cand)) return cand;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export function parseMuseCliJsonOutput<T = unknown>(stdout: string): T | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Fallback: try parsing from the last JSON object/array start
  }

  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = lines.slice(i).join('\n').trim();
    if (!candidate.startsWith('{') && !candidate.startsWith('[')) continue;
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // keep scanning
    }
  }
  return null;
}

export function selectBestDownloadedMedia(
  files: string[],
  mode: 'image' | 'video',
): string | null {
  const allowed = mode === 'video' ? VIDEO_EXTS : IMAGE_EXTS;
  const matched = files.filter((f) => allowed.has(path.extname(f).toLowerCase()));
  if (matched.length > 0) {
    return matched[matched.length - 1];
  }
  return null;
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

export function formatMuseAuthExportError(rawOutput: string): string {
  const normalized = (rawOutput || '').trim();
  if (/no muse\.ai login|could not read a muse\.ai login|hatch_sess/i.test(normalized)) {
    return 'Chrome·Brave·Firefox에 muse.ai 로그인 기록이 없습니다. 해당 브라우저에서 muse.ai에 로그인 후 다시 시도하거나, 아래 입력칸에 Ego 브라우저의 hatch_sess 쿠키 값을 붙여넣어 저장해주세요.';
  }
  const firstMeaningful = normalized
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('Command failed:'));
  return firstMeaningful
    ? `브라우저 쿠키 가져오기 실패: ${firstMeaningful}`
    : '브라우저 쿠키를 가져오지 못했습니다. 지원 브라우저 로그인 또는 hatch_sess 직접 입력을 이용해주세요.';
}

export async function exportMuseCliCookiesFromBrowser(customPath?: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const initialStatus = await checkMuseCliStatus(customPath);
  if (!initialStatus.found || !initialStatus.path) {
    return {
      ok: false,
      message: 'muse-cli 실행 파일을 찾을 수 없습니다. 설치 후 경로를 확인해주세요.',
    };
  }
  const binPath = initialStatus.path;
  try {
    const { stdout, stderr } = await execFileAsync(binPath, ['auth', 'export', '--browser', 'auto'], {
      timeout: 60_000,
      env: buildEnrichedEnv(),
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const status = await checkMuseCliStatus(customPath);
    if (status.hasCookies) {
      return {
        ok: true,
        message: '브라우저에서 Muse AI 로그인 쿠키를 가져왔습니다.',
      };
    }
    return {
      ok: false,
      message: formatMuseAuthExportError(combined),
    };
  } catch (err) {
    const status = await checkMuseCliStatus(customPath);
    if (status.hasCookies) {
      return {
        ok: true,
        message: '브라우저에서 Muse AI 로그인 쿠키를 가져왔습니다.',
      };
    }
    const errObj = err as { stdout?: string; stderr?: string; message?: string };
    const combined = [errObj?.stderr, errObj?.stdout, errObj?.message].filter(Boolean).join('\n');
    return {
      ok: false,
      message: formatMuseAuthExportError(combined),
    };
  }
}

export async function saveMuseCliCookiesManual(cookieInput: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const trimmed = (cookieInput || '').trim();
  if (!trimmed) {
    return { ok: false, message: '쿠키 값 또는 hatch_sess 값을 입력해주세요.' };
  }
  const normalized = trimmed.includes('=') ? trimmed : `hatch_sess=${trimmed}`;
  if (!/hatch_sess\s*=\s*[^;\s]+/i.test(normalized)) {
    return { ok: false, message: '유효한 hatch_sess 쿠키 값이 필요합니다.' };
  }
  const cookiesPath = getMuseCliCookiesPath();
  await fs.mkdir(path.dirname(cookiesPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(cookiesPath, `${normalized}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.chmod(cookiesPath, 0o600).catch(() => {});
  return { ok: true, message: 'Muse CLI 쿠키를 저장했습니다.' };
}

export async function saveMuseCliCookiesFromJar(
  cookies: Array<{
    domain?: string;
    name: string;
    value: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    expirationDate?: number;
  }>,
): Promise<{ ok: boolean; message: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const museCookies = cookies.filter((c) => {
    const d = (c.domain || '').toLowerCase();
    const isMuse = d === 'muse.ai' || d === '.muse.ai' || d.endsWith('.muse.ai');
    const notExpired = !c.expirationDate || c.expirationDate > nowSec;
    return isMuse && c.name && c.value && notExpired;
  });

  const hasSession = museCookies.some((c) => c.name === 'hatch_sess' && c.value.trim().length > 0);
  if (!hasSession) {
    return {
      ok: false,
      message: '유효한 Muse AI 로그인 쿠키(hatch_sess)를 찾지 못했습니다.',
    };
  }

  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of museCookies) {
    const rawDomain = (c.domain || '.muse.ai').toLowerCase();
    const domain = rawDomain.startsWith('.') ? rawDomain : rawDomain;
    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expirationDate ? String(Math.floor(c.expirationDate)) : '0';
    const prefix = c.httpOnly ? '#HttpOnly_' : '';
    lines.push(`${prefix}${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
  }

  const cookiesPath = getMuseCliCookiesPath();
  await fs.mkdir(path.dirname(cookiesPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(cookiesPath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.chmod(cookiesPath, 0o600).catch(() => {});
  return {
    ok: true,
    message: `Muse AI 로그인 쿠키 ${museCookies.length}개를 가져와 저장했습니다.`,
  };
}

function buildEnrichedEnv(): NodeJS.ProcessEnv {
  const isWin = process.platform === 'win32';
  const sep = isWin ? ';' : ':';
  const extraDirs = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin'),
        path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'uv'),
      ]
    : [
        path.join(os.homedir(), '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
      ];
  const currentPath = process.env.PATH || '';
  const merged = [...extraDirs, ...currentPath.split(sep).filter(Boolean)];
  const unique = Array.from(new Set(merged));
  return {
    ...process.env,
    PATH: unique.join(sep),
    MUSE_NO_UPDATE_CHECK: '1',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

export async function resolveUvPath(): Promise<string | null> {
  const isWin = process.platform === 'win32';
  const candidates = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin', 'uv.exe'),
        path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'uv',
          'uv.exe',
        ),
        path.join(
          process.env.USERPROFILE || os.homedir(),
          '.cargo',
          'bin',
          'uv.exe',
        ),
      ]
    : [
        path.join(os.homedir(), '.local', 'bin', 'uv'),
        '/opt/homebrew/bin/uv',
        '/usr/local/bin/uv',
        path.join(os.homedir(), '.cargo', 'bin', 'uv'),
      ];

  for (const c of candidates) {
    if (fsSync.existsSync(c)) return c;
  }

  try {
    const whichCmd = isWin ? 'where' : 'which';
    const { stdout } = await execFileAsync(whichCmd, ['uv'], {
      timeout: 5000,
      env: buildEnrichedEnv(),
    });
    const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (first && fsSync.existsSync(first.trim())) return first.trim();
  } catch {
    // Not on PATH
  }
  return null;
}

function runCommandWithSignal(
  cmd: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env ?? buildEnrichedEnv(),
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (!settled) {
        settled = true;
        cleanup();
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        reject(new DOMException('Aborted', 'AbortError'));
      }
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = options.timeoutMs
      ? setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanup();
            try {
              child.kill('SIGTERM');
            } catch {
              // ignore
            }
            reject(new Error(`명령 실행 시간이 초과되었습니다 (${Math.round(options.timeoutMs! / 1000)}초).`));
          }
        }, options.timeoutMs)
      : null;

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({ exitCode: code ?? 0, stdout, stderr });
      }
    });
  });
}

/**
 * Automatically installs `muse-cli` via `uv tool install --upgrade muse-cli`
 * (installing `uv` first if missing).
 */
export async function installMuseCli(options: {
  customPath?: string;
  signal?: AbortSignal;
  onProgress?: (ev: MuseCliInstallProgressEvent) => void;
} = {}): Promise<{ binPath: string; version?: string }> {
  const { customPath, signal, onProgress } = options;
  const env = buildEnrichedEnv();

  onProgress?.({
    phase: 'checking',
    percent: 5,
    message: 'Muse CLI 및 uv 설치 상태 확인 중...',
  });

  try {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let uvPath = await resolveUvPath();
    if (!uvPath) {
      onProgress?.({
        phase: 'installing_uv',
        percent: 20,
        message: 'uv 패키지 매니저 설치 중...',
      });

      if (process.platform === 'win32') {
        const res = await runCommandWithSignal(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            'irm https://astral.sh/uv/install.ps1 | iex',
          ],
          { env, signal, timeoutMs: 240_000 },
        );
        if (res.exitCode !== 0) {
          throw new Error(res.stderr.trim() || res.stdout.trim() || 'uv 설치에 실패했습니다.');
        }
      } else {
        const res = await runCommandWithSignal(
          'sh',
          ['-c', 'curl -fsSL https://astral.sh/uv/install.sh | sh'],
          { env, signal, timeoutMs: 240_000 },
        );
        if (res.exitCode !== 0) {
          throw new Error(res.stderr.trim() || res.stdout.trim() || 'uv 설치에 실패했습니다.');
        }
      }

      uvPath = await resolveUvPath();
      if (!uvPath) {
        throw new Error('uv 설치 후 실행 파일을 찾지 못했습니다.');
      }
    }

    onProgress?.({
      phase: 'installing_cli',
      percent: 55,
      message: 'Muse CLI 설치 중... (uv tool install muse-cli)',
    });

    let installRes = await runCommandWithSignal(
      uvPath,
      ['tool', 'install', '--upgrade', 'muse-cli'],
      { env, signal, timeoutMs: 300_000 },
    );

    if (installRes.exitCode !== 0) {
      onProgress?.({
        phase: 'installing_cli',
        percent: 72,
        message: 'GitHub 저장소에서 Muse CLI 설치 재시도 중...',
      });
      installRes = await runCommandWithSignal(
        uvPath,
        ['tool', 'install', '--upgrade', 'git+https://github.com/nikships/muse-cli.git'],
        { env, signal, timeoutMs: 300_000 },
      );
      if (installRes.exitCode !== 0) {
        throw new Error(
          installRes.stderr.trim() || installRes.stdout.trim() || 'muse-cli 설치에 실패했습니다.',
        );
      }
    }

    onProgress?.({
      phase: 'installing_cli',
      percent: 90,
      message: 'Muse CLI 실행 파일 확인 중...',
    });

    let binPath = await resolveMuseCliPath(customPath);
    if (!binPath) {
      try {
        const dirRes = await runCommandWithSignal(uvPath, ['tool', 'dir', '--bin'], {
          env,
          signal,
          timeoutMs: 10_000,
        });
        const binDir = dirRes.stdout.trim();
        if (binDir) {
          const candidate = path.join(
            binDir,
            process.platform === 'win32' ? 'muse-cli.exe' : 'muse-cli',
          );
          if (fsSync.existsSync(candidate)) {
            binPath = candidate;
          }
        }
      } catch {
        // ignore
      }
    }

    if (!binPath) {
      throw new Error('Muse CLI 설치 후 실행 파일을 찾지 못했습니다.');
    }

    let version: string | undefined;
    try {
      const { stdout } = await execFileAsync(binPath, ['--version'], {
        timeout: 8000,
        env,
      });
      version = stdout.trim() || 'installed';
    } catch {
      version = 'installed';
    }

    onProgress?.({
      phase: 'completed',
      percent: 100,
      message: `Muse CLI 설치 완료! (${version})`,
    });

    return { binPath, version };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
    const msg = err instanceof Error ? err.message : String(err);
    onProgress?.({
      phase: isAbort ? 'cancelled' : 'failed',
      percent: 0,
      message: isAbort ? 'Muse CLI 설치가 취소되었습니다.' : `Muse CLI 설치 실패: ${msg}`,
    });
    throw err;
  }
}

export async function uninstallMuseCli(): Promise<boolean> {
  let removedAny = false;
  const env = buildEnrichedEnv();

  const uvPath = await resolveUvPath();
  if (uvPath) {
    try {
      const res = await runCommandWithSignal(uvPath, ['tool', 'uninstall', 'muse-cli'], {
        env,
        timeoutMs: 30_000,
      });
      if (res.exitCode === 0) {
        removedAny = true;
      }
    } catch {
      // ignore
    }
  }

  const isWin = process.platform === 'win32';
  const binCandidates = isWin
    ? [
        path.join(os.homedir(), '.local', 'bin', 'muse-cli.exe'),
        path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'Programs',
          'muse-cli',
        ),
      ]
    : [path.join(os.homedir(), '.local', 'bin', 'muse-cli')];

  for (const cand of binCandidates) {
    if (fsSync.existsSync(cand)) {
      try {
        await fs.rm(cand, { recursive: true, force: true });
        removedAny = true;
      } catch {
        // ignore
      }
    }
  }

  const configDir = path.dirname(getMuseCliCookiesPath());
  if (fsSync.existsSync(configDir)) {
    try {
      await fs.rm(configDir, { recursive: true, force: true });
      removedAny = true;
    } catch {
      // ignore
    }
  }

  return removedAny;
}

export function buildMuseCliRunnerScript(): string {
  return `import base64
import hashlib
import json
import mimetypes
import os
import re
import sys
import time
from pathlib import Path

from muse_cli.cli import (
    POLL,
    AuthError,
    connect,
    event_resources,
    fmt_event,
    is_reply,
    load_config,
    save_resources,
)
from muse_cli.gateway import GatewayError

CHUNK_SIZE = 36_000  # 36,000 raw bytes -> 48,000 base64 chars (under 65,535 Noise frame limit)
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".mkv"}

def guess_mime(path):
    mime, _ = mimetypes.guess_type(path)
    return mime or "image/png"

def is_target_resource(r, mode):
    kind = str(r.get("kind") or "").lower()
    mime = str(r.get("mime") or "").lower()
    raw_path = str(r.get("path") or "").split("?", 1)[0].lower()
    ext = os.path.splitext(raw_path)[1]
    if mode == "video":
        return kind == "video" or mime.startswith("video/") or ext in VIDEO_EXTS
    return kind == "image" or mime.startswith("image/") or ext in IMAGE_EXTS

def is_target_path(raw_path, mode):
    clean = str(raw_path or "").split("?", 1)[0].lower()
    ext = os.path.splitext(clean)[1]
    return ext in (VIDEO_EXTS if mode == "video" else IMAGE_EXTS)

def normalize_vm_path(raw_path):
    s = str(raw_path or "").split("?", 1)[0].strip()
    if s.startswith("sandbox://"):
        s = s[len("sandbox://"):]
    return s.lstrip("/")

def is_uploaded_ref(raw_path, uploaded_paths, uploaded_basenames):
    if not uploaded_paths and not uploaded_basenames:
        return False
    norm = normalize_vm_path(raw_path)
    if not norm:
        return False
    if uploaded_paths and norm in uploaded_paths:
        return True
    if uploaded_basenames and os.path.basename(norm) in uploaded_basenames:
        return True
    return False

def collect_assistant_resources(events, baseline, uploaded_paths=None, uploaded_basenames=None):
    res = []
    seen_paths = set()
    for ev in events:
        if (ev.get("seq") or 0) <= baseline:
            continue
        ename = ev.get("event_name", "")
        payload = ev.get("payload", {}) if isinstance(ev.get("payload"), dict) else {}
        if ename == "message.user" or payload.get("role") == "user":
            continue
        for r in event_resources(ev):
            rpath = r.get("path")
            if not rpath or is_uploaded_ref(rpath, uploaded_paths, uploaded_basenames):
                continue
            if rpath not in seen_paths:
                seen_paths.add(rpath)
                res.append(r)
    return res

def extract_paths_from_text(text, mode, uploaded_paths=None, uploaded_basenames=None):
    if not text:
        return []
    exts = "mp4|webm|mov|mkv" if mode == "video" else "png|jpg|jpeg|webp|gif|avif"
    pattern = rf"""(workspace/[^\\s"'\\)\\]<>]+\\.(?:{exts}))"""
    found = []
    seen = set()
    for m in re.finditer(pattern, text, flags=re.IGNORECASE):
        p = normalize_vm_path(m.group(1).strip())
        if p and p not in seen and not is_uploaded_ref(p, uploaded_paths, uploaded_basenames):
            seen.add(p)
            found.append(p)
    return found

def list_vm_media_paths(gw, mode):
    dirs = (
        ["workspace/user/media_library/video", "workspace/outputs", "workspace"]
        if mode == "video"
        else ["workspace/user/media_library/image", "workspace/outputs", "workspace"]
    )
    found = set()
    for d in dirs:
        try:
            resp = gw.call_json("fs.list", body={"path": d}, timeout=15)
        except Exception:
            continue
        entries = (
            resp.get("entries")
            or resp.get("files")
            or resp.get("items")
            or (resp if isinstance(resp, list) else [])
        )
        if not isinstance(entries, list):
            continue
        for ent in entries:
            if isinstance(ent, str):
                p = ent if "/" in ent else f"{d}/{ent}"
            elif isinstance(ent, dict):
                p = ent.get("path") or (f"{d}/{ent.get('name')}" if ent.get("name") else "")
            else:
                continue
            p = normalize_vm_path(p)
            if p and is_target_path(p, mode):
                found.add(p)
    return found

def download_resources_with_retry(gw, cli_cfg, res_list, download_dir, mode):
    targets = [r for r in res_list if is_target_resource(r, mode)]
    ordered = targets if targets else res_list
    downloaded = []
    last_err = None
    active_gw = gw

    for r in ordered:
        ok = False
        for attempt in range(3):
            try:
                saved = save_resources(active_gw, [r], download_dir, overwrite=True)
                if saved:
                    downloaded.extend(saved)
                    ok = True
                    break
            except (AuthError, GatewayError, TimeoutError, OSError) as e:
                last_err = e
                sys.stderr.write(f"다운로드 재시도 중 ({attempt + 1}/3): {e}\\n")
                sys.stderr.flush()
                time.sleep(2)
                try:
                    active_gw.close()
                except Exception:
                    pass
                try:
                    active_gw = connect(cli_cfg)
                except Exception:
                    pass
        if not ok and last_err is None:
            last_err = RuntimeError("리소스 저장 결과가 비어 있습니다.")

    return active_gw, downloaded, last_err

def upload_file_chunked(gw, vm_path, data):
    total = len(data)
    if total == 0:
        gw.call_json(
            "fs.write",
            body={
                "path": vm_path,
                "overwrite": True,
                "append": False,
                "create_parent": True,
                "data_base64": "",
            },
            timeout=60,
        )
        return
    for offset in range(0, total, CHUNK_SIZE):
        chunk = data[offset : offset + CHUNK_SIZE]
        gw.call_json(
            "fs.write",
            body={
                "path": vm_path,
                "overwrite": offset == 0,
                "append": offset > 0,
                "create_parent": offset == 0,
                "data_base64": base64.b64encode(chunk).decode("ascii"),
            },
            timeout=60,
        )

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "missing config path"}))
        sys.exit(1)

    with open(sys.argv[1], "r", encoding="utf-8") as f:
        cfg = json.load(f)

    thread_id = cfg["thread_id"]
    prompt = cfg["prompt"]
    mode = cfg.get("mode", "image")
    wait_sec = int(cfg.get("wait_sec", 240))
    download_dir = cfg["download_dir"]
    ref_files = cfg.get("reference_files", [])

    cli_cfg = load_config()
    gw = connect(cli_cfg)

    try:
        uploaded_items = []
        uploaded_paths = set()
        uploaded_basenames = set()
        ts = int(time.time() * 1000)
        for idx, fpath in enumerate(ref_files):
            p = Path(fpath)
            if not p.is_file():
                continue
            data = p.read_bytes()
            safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in p.name)
            vm_path = f"workspace/user/media_library/image/{ts}_{idx}_{safe_name}"

            sys.stderr.write(f"레퍼런스 업로드 중: {p.name} ({len(data)} bytes)\\n")
            sys.stderr.flush()

            upload_file_chunked(gw, vm_path, data)
            norm_vm_path = normalize_vm_path(vm_path)
            uploaded_paths.add(norm_vm_path)
            uploaded_basenames.add(os.path.basename(norm_vm_path))

            uploaded_items.append({
                "type": "file_ref",
                "path": vm_path,
                "filename": p.name,
                "mime_type": guess_mime(p.name),
                "bytes_len": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            })

        # Capture VM media baseline AFTER uploading reference files so uploaded refs are never mistaken for generated output
        baseline_vm_files = list_vm_media_paths(gw, mode) | uploaded_paths

        scope = {"session_id": thread_id} if thread_id else {}
        h = gw.call_json("chat.history", body={"limit": 1, **scope}, timeout=30)
        baseline = max((e.get("seq") or 0 for e in h.get("chat_events", [])), default=0)

        items = list(uploaded_items)
        items.append({"type": "text", "text": prompt})

        if uploaded_items:
            sys.stderr.write(f"레퍼런스 {len(uploaded_items)}개 첨부하여 요청 전송 중...\\n")
        else:
            sys.stderr.write("요청 전송 중...\\n")
        sys.stderr.flush()

        params = {
            "items": items,
            "node_id": cli_cfg["node_id"],
            "capabilities": {},
        }
        if thread_id:
            params["session_id"] = thread_id

        stream_sid = gw._open("chat.stream", body=params)

        started_at = time.time()
        deadline = started_at + wait_sec
        last_log_at = started_at
        reply = None
        reply_logged = False
        reply_received_at = None
        media_detected_at = None
        last_seq = baseline
        quiet_since = started_at
        latest_events = []

        while time.time() < deadline:
            try:
                h = gw.call_json("chat.history", body={"limit": 100, **scope}, timeout=30)
            except (GatewayError, TimeoutError, OSError):
                time.sleep(POLL)
                continue
            except AuthError:
                break

            evs = sorted(h.get("chat_events", []), key=lambda e: e.get("seq", 0))
            latest_events = evs
            seq = max((e.get("seq") or 0 for e in evs), default=baseline)
            if seq > last_seq:
                last_seq = seq
                quiet_since = time.time()

            for ev in evs:
                if is_reply(ev, baseline):
                    reply = fmt_event(ev)

            if reply and not reply_logged:
                reply_logged = True
                reply_received_at = time.time()
                rtext = str(reply.get("text") or "").strip().replace("\\n", " ")
                if rtext:
                    snippet = rtext[:90] + ("..." if len(rtext) > 90 else "")
                    sys.stderr.write(f"응답 수신: {snippet}\\n")
                    sys.stderr.flush()

            resources = collect_assistant_resources(
                evs, baseline, uploaded_paths, uploaded_basenames
            )
            has_target = any(is_target_resource(r, mode) for r in resources)
            if has_target:
                if media_detected_at is None:
                    media_detected_at = time.time()
                    label = "영상" if mode == "video" else "이미지"
                    sys.stderr.write(f"{label} 파일 감지됨! 다운로드 준비 중...\\n")
                    sys.stderr.flush()
                # Wait briefly (4s quiet or 8s after detection) so file write finishes
                if time.time() - quiet_since >= 4 or time.time() - media_detected_at >= 8:
                    break
            else:
                now = time.time()
                # If assistant already replied and stayed quiet for 12s, check VM filesystem fallback
                if reply_received_at is not None and now - quiet_since >= 12:
                    vm_new = sorted(
                        p for p in (list_vm_media_paths(gw, mode) - baseline_vm_files)
                        if not is_uploaded_ref(p, uploaded_paths, uploaded_basenames)
                    )
                    text_paths = extract_paths_from_text(
                        str(reply.get("text") or ""), mode, uploaded_paths, uploaded_basenames
                    )
                    if vm_new or text_paths:
                        sys.stderr.write("워크스페이스에서 생성된 파일 발견! 다운로드 시도 중...\\n")
                        sys.stderr.flush()
                        break
                if now - last_log_at >= 15:
                    last_log_at = now
                    elapsed = int(now - started_at)
                    label = "영상" if mode == "video" else "이미지"
                    sys.stderr.write(f"{label} 생성 대기 중... ({elapsed}초 경과)\\n")
                    sys.stderr.flush()

            time.sleep(POLL)

        result = {"sent": True, "stream": stream_sid}
        try:
            h = gw.call_json("chat.history", body={"limit": 100, **scope}, timeout=30)
            latest_events = sorted(h.get("chat_events", []), key=lambda e: e.get("seq", 0))
        except (AuthError, GatewayError, TimeoutError, OSError):
            pass

        res_list = collect_assistant_resources(
            latest_events, baseline, uploaded_paths, uploaded_basenames
        )
        if not any(is_target_resource(r, mode) for r in res_list):
            fallback_paths = []
            if reply:
                fallback_paths.extend(
                    extract_paths_from_text(
                        str(reply.get("text") or ""), mode, uploaded_paths, uploaded_basenames
                    )
                )
            vm_new = sorted(
                p for p in (list_vm_media_paths(gw, mode) - baseline_vm_files)
                if not is_uploaded_ref(p, uploaded_paths, uploaded_basenames)
            )
            for p in vm_new:
                if p not in fallback_paths:
                    fallback_paths.append(p)
            for p in fallback_paths:
                res_list.append({"kind": mode, "path": p})

        if res_list:
            gw, downloaded, dl_err = download_resources_with_retry(
                gw, cli_cfg, res_list, download_dir, mode
            )
            result["downloads"] = downloaded
            if not downloaded and dl_err is not None:
                result["download_error"] = str(dl_err)
        else:
            result["downloads"] = []

        if reply:
            result["reply"] = reply
        else:
            result["note"] = f"no assistant reply within {wait_sec}s"

        print(json.dumps(result))
    finally:
        try:
            gw.close()
        except Exception:
            pass

if __name__ == "__main__":
    main()
`;
}

export class MuseCliService {
  private activeChild: ReturnType<typeof spawn> | null = null;
  private cancelled = false;

  cancel(): void {
    this.cancelled = true;
    if (this.activeChild) {
      this.activeChild.kill('SIGTERM');
      this.activeChild = null;
    }
  }

  private runCli(
    binPath: string,
    args: string[],
    options: { timeoutMs?: number; onLog?: (line: string) => void; envOverrides?: NodeJS.ProcessEnv } = {},
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(binPath, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...buildEnrichedEnv(), ...options.envOverrides },
        windowsHide: true,
      });
      this.activeChild = child;

      let stdout = '';
      let stderr = '';
      let stdoutBuf = '';
      let stderrBuf = '';
      const stdoutDecoder = new StringDecoder('utf8');
      const stderrDecoder = new StringDecoder('utf8');
      let settled = false;

      const emitBufferedLines = (buf: string, prefix: string): string => {
        const lines = buf.split(/\r?\n/);
        const remainder = lines.pop() ?? '';
        for (const line of lines) {
          const t = line.trim();
          if (t) options.onLog?.(prefix ? `${prefix}${t}` : t);
        }
        return remainder;
      };

      const flushRemainders = () => {
        const outEnd = stdoutDecoder.end();
        if (outEnd) stdout += outEnd;
        const outTail = (stdoutBuf + outEnd).trim();
        if (outTail) {
          options.onLog?.(outTail);
        }
        stdoutBuf = '';

        const errEnd = stderrDecoder.end();
        if (errEnd) stderr += errEnd;
        const errTail = (stderrBuf + errEnd).trim();
        if (errTail) {
          options.onLog?.(`[muse-cli] ${errTail}`);
        }
        stderrBuf = '';
      };

      const timer = options.timeoutMs
        ? setTimeout(() => {
            if (!settled) {
              settled = true;
              child.kill('SIGTERM');
              reject(new Error(`muse-cli 실행 시간이 ${options.timeoutMs}ms를 초과했습니다.`));
            }
          }, options.timeoutMs)
        : null;

      child.stdout?.on('data', (chunk: Buffer) => {
        const s = stdoutDecoder.write(chunk);
        stdout += s;
        stdoutBuf = emitBufferedLines(stdoutBuf + s, '');
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const s = stderrDecoder.write(chunk);
        stderr += s;
        stderrBuf = emitBufferedLines(stderrBuf + s, '[muse-cli] ');
      });

      child.on('error', (err) => {
        if (timer) clearTimeout(timer);
        this.activeChild = null;
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        this.activeChild = null;
        flushRemainders();
        if (!settled) {
          settled = true;
          resolve({ exitCode: code ?? 0, stdout, stderr });
        }
      });
    });
  }

  async ensureThread(options: {
    projectName: string;
    existingThreadId?: string;
    customPath?: string;
    onLog?: (line: string) => void;
  }): Promise<string> {
    if (options.existingThreadId?.trim()) {
      return options.existingThreadId.trim();
    }
    const binPath = await resolveMuseCliPath(options.customPath);
    if (!binPath) {
      throw new Error('muse-cli 실행 파일을 찾을 수 없습니다. 설정에서 Muse CLI를 확인해주세요.');
    }
    const title = options.projectName || 'Iyagi Saem Studio';
    options.onLog?.(`$ muse-cli session-start --title "${title}"`);
    const res = await this.runCli(
      binPath,
      ['session-start', '--title', title],
      { timeoutMs: 45_000, onLog: options.onLog },
    );
    if (res.exitCode !== 0) {
      throw new Error(res.stderr.trim() || res.stdout.trim() || 'Muse CLI 새 채팅 생성 실패');
    }
    const parsed = parseMuseCliJsonOutput<{ session_id?: string; id?: string }>(res.stdout);
    const sid = parsed?.session_id || parsed?.id;
    if (!sid) {
      throw new Error('Muse CLI 새 채팅 ID를 받지 못했습니다.');
    }
    options.onLog?.(`✓ 스레드 생성됨: ${sid}`);
    return sid;
  }

  async generateMedia(options: {
    mode: 'image' | 'video';
    prompt: string;
    aspectRatio: '9:16' | '16:9';
    durationSec?: number;
    outputPath: string;
    threadId?: string;
    projectName: string;
    customPath?: string;
    tempDir?: string;
    referenceFiles?: string[];
    allowText?: boolean;
    onLog?: (line: string) => void;
  }): Promise<{ savedPath: string; threadId: string; replyText?: string }> {
    this.cancelled = false;
    const binPath = await resolveMuseCliPath(options.customPath);
    if (!binPath) {
      throw new Error('muse-cli 실행 파일을 찾을 수 없습니다. 설정에서 Muse CLI를 확인해주세요.');
    }

    const threadId = await this.ensureThread({
      projectName: options.projectName,
      existingThreadId: options.threadId,
      customPath: options.customPath,
      onLog: options.onLog,
    });
    if (this.cancelled) {
      throw new Error('사용자에 의해 취소되었습니다.');
    }

    // Filter reference files to those existing on disk
    const rawRefs = (options.referenceFiles || []).filter(
      (p) => typeof p === 'string' && p.trim().length > 0 && fsSync.existsSync(p),
    );
    // For video generation, use the starting scene image as the single reference frame
    const existingRefs = options.mode === 'video' ? rawRefs.slice(0, 1) : rawRefs;

    const formattedPrompt = formatMuseCliPrompt(
      options.mode,
      options.prompt,
      options.aspectRatio,
      existingRefs.length > 0,
      options.durationSec,
      options.allowText,
    );

    const tempBaseDir = await resolveMuseCliTempBaseDir(options.tempDir);
    const tmpDir = await fs.mkdtemp(path.join(tempBaseDir, 'flowcut-muse-cli-'));
    const childTempEnv: NodeJS.ProcessEnv = {
      TMPDIR: tmpDir,
      TEMP: tmpDir,
      TMP: tmpDir,
    };
    try {
      const waitSec = options.mode === 'video' ? 360 : 240;
      const shortPrompt =
        formattedPrompt.length > 72 ? `${formattedPrompt.slice(0, 72)}...` : formattedPrompt;

      let res: { exitCode: number; stdout: string; stderr: string };
      const pythonPath = await resolveMuseCliPythonPath(binPath);

      if (existingRefs.length > 0 && !pythonPath) {
        throw new Error('muse-cli 파이썬 런타임을 찾을 수 없어 레퍼런스 이미지를 업로드할 수 없습니다.');
      }

      if (pythonPath) {
        if (existingRefs.length > 0) {
          options.onLog?.(
            `📎 레퍼런스 이미지 ${existingRefs.length}장 첨부 준비 중 (${existingRefs.map((f) => path.basename(f)).join(', ')})`,
          );
        }

        const configPath = path.join(tmpDir, 'runner_config.json');
        const scriptPath = path.join(tmpDir, 'send_with_refs.py');

        await fs.writeFile(
          configPath,
          JSON.stringify({
            thread_id: threadId,
            prompt: formattedPrompt,
            mode: options.mode,
            wait_sec: waitSec,
            download_dir: tmpDir,
            reference_files: existingRefs,
          }),
          'utf8',
        );

        // Self-contained runner using muse_cli package that waits until the target media arrives
        const pyScript = buildMuseCliRunnerScript();
        await fs.writeFile(scriptPath, pyScript, 'utf8');

        options.onLog?.(
          `$ muse-cli send "${shortPrompt}"${existingRefs.length > 0 ? ` (+${existingRefs.length} refs)` : ''} --thread ${threadId} --wait ${waitSec}`,
        );
        options.onLog?.(
          `⏳ Muse AI ${options.mode === 'video' ? '영상' : '이미지'} 생성 및 다운로드 대기 중${existingRefs.length > 0 ? ' (레퍼런스 반영)' : ''}...`,
        );

        res = await this.runCli(
          pythonPath,
          [scriptPath, configPath],
          { timeoutMs: (waitSec + 60) * 1000, onLog: options.onLog, envOverrides: childTempEnv },
        );
      } else {
        options.onLog?.(
          `$ muse-cli send "${shortPrompt}" --thread ${threadId} --wait ${waitSec} --download ...`,
        );
        options.onLog?.(
          `⏳ Muse AI ${options.mode === 'video' ? '영상' : '이미지'} 생성 및 다운로드 대기 중...`,
        );
        res = await this.runCli(
          binPath,
          [
            'send',
            formattedPrompt,
            '--thread',
            threadId,
            '--wait',
            String(waitSec),
            '--download',
            tmpDir,
          ],
          { timeoutMs: (waitSec + 30) * 1000, onLog: options.onLog, envOverrides: childTempEnv },
        );
      }

      if (res.exitCode !== 0) {
        throw new Error(
          res.stderr.trim() || res.stdout.trim() || `muse-cli 종료 코드 ${res.exitCode}`,
        );
      }

      const parsed = parseMuseCliJsonOutput<{
        downloads?: Array<{ path?: string; saved_to?: string; file?: string }>;
        download_error?: string;
        reply?: { text?: string };
        note?: string;
      }>(res.stdout);

      if (parsed?.download_error) {
        throw new Error(`Muse CLI 다운로드 오류: ${parsed.download_error}`);
      }

      const diskFiles = await listFilesRecursive(tmpDir);
      const fromJson = (parsed?.downloads || [])
        .map((d) => d.saved_to || d.file || d.path || '')
        .filter((p) => p && fsSync.existsSync(p));
      const allCandidates = [...new Set([...fromJson, ...diskFiles])];
      const chosen = selectBestDownloadedMedia(allCandidates, options.mode);

      if (!chosen) {
        throw new Error(
          parsed?.note ||
            `Muse CLI 응답에서 ${options.mode === 'video' ? '영상' : '이미지'} 파일을 찾지 못했습니다.`,
        );
      }

      const st = await fs.stat(chosen);
      if (st.size <= 1024) {
        throw new Error('Muse CLI에서 내려받은 파일 크기가 비정상적으로 작습니다.');
      }

      await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
      await fs.copyFile(chosen, options.outputPath);
      options.onLog?.(
        `✓ 저장 완료: ${path.basename(options.outputPath)} (${Math.round(st.size / 1024)} KB)`,
      );
      return {
        savedPath: options.outputPath,
        threadId,
        replyText: parsed?.reply?.text,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
