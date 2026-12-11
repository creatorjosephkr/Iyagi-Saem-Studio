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

export async function bringEgoBrowserToFront(customEgoPath?: string): Promise<void> {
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
      const resolvedBin = await resolveEgoBrowserPath(customEgoPath).catch(() => null);
      const binDir = resolvedBin ? path.dirname(resolvedBin).replace(/'/g, "''") : '';
      const ps = [
        '$sig = "[DllImport(\\"user32.dll\\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport(\\"user32.dll\\")] public static extern bool IsIconic(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags); [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool BringWindowToTop(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);";',
        '$u = Add-Type -MemberDefinition $sig -Name "WinFocus5" -Namespace "FlowCut" -PassThru;',
        'function Find-EgoWin {',
        '  $procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne "" -and $_.ProcessName -notmatch "IyagiSaem" };',
        '  $w = $procs | Where-Object { $_.MainWindowTitle -match "Account|Google|로그인|Sign in|Gemini|Flow|ChatGPT" -and $_.ProcessName -match "ego|chrome|chromium|msedge|browser" } | Select-Object -First 1;',
        '  if (-not $w) { $w = $procs | Where-Object { $_.ProcessName -match "ego" -or $_.MainWindowTitle -match "ego" } | Select-Object -First 1; }',
        '  return $w;',
        '}',
        '$p = Find-EgoWin;',
        'if (-not $p) {',
        '  $guiExe = $null;',
        '  try {',
        '    $cim = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and ($_.Name -match "ego" -or $_.ExecutablePath -match "ego") -and $_.Name -notmatch "ego-browser|IyagiSaem|crashpad|update|uninstall" } | Select-Object -First 1;',
        '    if ($cim) { $guiExe = $cim.ExecutablePath; }',
        '  } catch {}',
        `  $binDir = '${binDir}';`,
        '  if (-not $guiExe -and $binDir -and (Test-Path $binDir)) {',
        '    $parentDir = Split-Path -Parent $binDir;',
        '    foreach ($d in @($binDir, $parentDir)) {',
        '      if ($d -and (Test-Path $d)) {',
        '        $found = Get-ChildItem -Path $d -Filter "*.exe" -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "ego" -and $_.Name -notmatch "ego-browser|uninstall|update|elevate" } | Select-Object -First 1;',
        '        if ($found) { $guiExe = $found.FullName; break; }',
        '      }',
        '    }',
        '  }',
        '  if (-not $guiExe) {',
        '    $sh = New-Object -ComObject WScript.Shell;',
        '    foreach ($sm in @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")) {',
        '      if (Test-Path $sm) {',
        '        $lnk = Get-ChildItem -Path $sm -Recurse -Filter "*ego*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1;',
        '        if ($lnk) { $tp = $sh.CreateShortcut($lnk.FullName).TargetPath; if ($tp -and (Test-Path $tp)) { $guiExe = $tp; break; } }',
        '      }',
        '    }',
        '  }',
        '  if (-not $guiExe) {',
        '    $cands = @("$env:LOCALAPPDATA\\Programs\\ego lite\\ego lite.exe", "$env:LOCALAPPDATA\\Programs\\ego-lite\\ego-lite.exe", "$env:LOCALAPPDATA\\ego-lite\\ego-lite.exe", "$env:LOCALAPPDATA\\ego-browser\\ego lite.exe", "C:\\Program Files\\ego lite\\ego lite.exe");',
        '    $guiExe = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1;',
        '  }',
        '  if ($guiExe) {',
        '    Start-Process -FilePath $guiExe;',
        '    for ($i = 0; $i -lt 15; $i++) { Start-Sleep -Milliseconds 200; $p = Find-EgoWin; if ($p) { break; } }',
        '  }',
        '}',
        'if ($p) {',
        '  $h = $p.MainWindowHandle;',
        '  if ($u::IsIconic($h)) { $u::ShowWindow($h, 9) | Out-Null; } else { $u::ShowWindow($h, 5) | Out-Null; }',
        '  $u::keybd_event(0x12, 0, 0, [UIntPtr]::Zero);',
        '  $u::keybd_event(0x12, 0, 2, [UIntPtr]::Zero);',
        '  $u::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 3) | Out-Null;',
        '  $u::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 3) | Out-Null;',
        '  $u::BringWindowToTop($h) | Out-Null;',
        '  $u::SetForegroundWindow($h) | Out-Null;',
        '}',
      ].join(' ');
      await execFileAsync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
        { windowsHide: true },
      );
    }
  } catch {
    // Non-fatal best-effort window focus
  }
}
