import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function resolveEgoBrowserPath(customPath?: string): Promise<string | null> {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }

  const isWin = process.platform === 'win32';
  const candidates: string[] = [];

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      path.join(localAppData, 'ego-browser', 'ego-browser.exe'),
      path.join(os.homedir(), '.local', 'bin', 'ego-browser.exe'),
    );
  } else {
    candidates.push(
      path.join(os.homedir(), '.local', 'bin', 'ego-browser'),
      '/opt/homebrew/bin/ego-browser',
      '/usr/local/bin/ego-browser',
    );
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }

  try {
    const whichCmd = isWin ? 'where' : 'which';
    const { stdout } = await execFileAsync(whichCmd, ['ego-browser']);
    const first = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    if (first && fs.existsSync(first.trim())) return first.trim();
  } catch {
    // Not on PATH
  }

  return null;
}

export async function checkEgoBrowserStatus(
  customPath?: string,
): Promise<{ found: boolean; path?: string; version?: string }> {
  const binPath = await resolveEgoBrowserPath(customPath);
  if (!binPath) return { found: false };

  try {
    const { stdout } = await execFileAsync(binPath, ['--version'], { timeout: 5000 });
    return { found: true, path: binPath, version: stdout.trim() };
  } catch {
    return { found: true, path: binPath, version: 'installed' };
  }
}

export interface EgoScriptResult<T = unknown> {
  exitCode: number;
  stdout: string;
  stderr: string;
  data?: T;
}

/**
 * Wraps generated script bodies inside an async function so `await` and early
 * `return;` statements work reliably under `ego-browser nodejs` without triggering
 * ESM top-level `return` fallback to synchronous `vm.Script`.
 */
export function wrapEgoScript(scriptSource: string): string {
  return `const __flowcutMain = async () => {\n${scriptSource}\n};\nawait __flowcutMain();\n`;
}

export class EgoBrowserRunner {
  private activeChild: ReturnType<typeof spawn> | null = null;

  async runScript<T = unknown>(
    scriptSource: string,
    options: {
      customPath?: string;
      onLog?: (line: string) => void;
      timeoutMs?: number;
    } = {},
  ): Promise<EgoScriptResult<T>> {
    const binPath = await resolveEgoBrowserPath(options.customPath);
    if (!binPath) {
      throw new Error(
        'ego-browser 실행 파일을 찾을 수 없습니다. 설정에서 ego-browser 경로를 지정하거나 설치해주세요.',
      );
    }

    return new Promise<EgoScriptResult<T>>((resolve, reject) => {
      const child = spawn(binPath, ['nodejs'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      let stdout = '';
      let stderr = '';
      let parsedData: T | undefined;
      let settled = false;

      const timer = options.timeoutMs
        ? setTimeout(() => {
            if (!settled) {
              settled = true;
              child.kill('SIGTERM');
              reject(new Error(`ego-browser 스크립트가 ${options.timeoutMs}ms 후 시간 초과되었습니다.`));
            }
          }, options.timeoutMs)
        : null;

      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        const marker = '__FLOWCUT_RESULT__:';
        const markerIdx = trimmed.indexOf(marker);
        if (markerIdx !== -1) {
          const jsonPart = trimmed.slice(markerIdx + marker.length);
          try {
            parsedData = JSON.parse(jsonPart) as T;
          } catch {
            // ignore parse error
          }
        }
        options.onLog?.(trimmed);
      };

      let outBuf = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        const str = chunk.toString('utf8');
        stdout += str;
        outBuf += str;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const l of lines) processLine(l);
      });

      let errBuf = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        const str = chunk.toString('utf8');
        stderr += str;
        errBuf += str;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const l of lines) {
          processLine(l);
          options.onLog?.(`[stderr] ${l.trim()}`);
        }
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
        if (outBuf) processLine(outBuf);
        if (errBuf) {
          processLine(errBuf);
          options.onLog?.(`[stderr] ${errBuf.trim()}`);
        }
        this.activeChild = null;
        if (!settled) {
          settled = true;
          resolve({
            exitCode: code ?? 0,
            stdout,
            stderr,
            data: parsedData,
          });
        }
      });

      child.stdin?.write(wrapEgoScript(scriptSource));
      child.stdin?.end();
    });
  }

  cancelActive(): void {
    if (this.activeChild) {
      this.activeChild.kill('SIGTERM');
      this.activeChild = null;
    }
  }
}

export async function bringEgoBrowserToFront(): Promise<void> {
  try {
    if (process.platform === 'darwin') {
      await execFileAsync('open', ['-a', 'ego lite']).catch(async () => {
        await execFileAsync('osascript', [
          '-e',
          'tell application "System Events" to set frontmost of (every process whose name contains "ego") to true',
        ]);
      });
      return;
    }
    if (process.platform === 'win32') {
      const ps = [
        '$sig = "[DllImport(\\"user32.dll\\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport(\\"user32.dll\\")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab); [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd);";',
        '$u = Add-Type -MemberDefinition $sig -Name "WinFocus" -Namespace "FlowCut" -PassThru;',
        '$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -match "ego" -or $_.MainWindowTitle -match "ego") } | Select-Object -First 1;',
        'if ($p) { $h = $p.MainWindowHandle; $u::ShowWindow($h, 9) | Out-Null; $u::SwitchToThisWindow($h, $true); $u::SetForegroundWindow($h) | Out-Null; }',
      ].join(' ');
      await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    }
  } catch {
    // Non-fatal best-effort window focus
  }
}
