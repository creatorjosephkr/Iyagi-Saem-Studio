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
  await openUrlInEgoBrowser(undefined, customEgoPath);
}

export async function openUrlInEgoBrowser(
  url?: string,
  customEgoPath?: string,
  hintBrowserExePath?: string,
): Promise<boolean> {
  try {
    if (process.platform === 'darwin') {
      if (url) {
        await execFileAsync('open', ['-a', 'ego lite', url]).catch(async () => {
          await execFileAsync('open', ['-a', 'ego lite']);
        });
      } else {
        await execFileAsync('open', ['-a', 'ego lite']).catch(async () => {
          await execFileAsync('osascript', [
            '-e',
            'tell application "System Events" to set frontmost of (every process whose name contains "ego") to true',
          ]);
        });
      }
      return true;
    }
    if (process.platform === 'win32') {
      const resolvedBin = await resolveEgoBrowserPath(customEgoPath).catch(() => null);
      const binDir = resolvedBin ? path.dirname(resolvedBin) : '';
      const ps = [
        '$sig = "[DllImport(\\"user32.dll\\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport(\\"user32.dll\\")] public static extern bool IsIconic(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags); [DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern bool BringWindowToTop(IntPtr hWnd); [DllImport(\\"user32.dll\\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);";',
        '$u = Add-Type -MemberDefinition $sig -Name "WinFocus6" -Namespace "FlowCut" -PassThru;',
        '$targetUrl = $env:EGO_OPEN_URL;',
        '$hintExe = $env:EGO_HINT_EXE;',
        '$binDir = $env:EGO_BIN_DIR;',
        '$excludeRe = "ego-browser|IyagiSaem|crashpad|update|uninstall|elevate|setup|installer|helper|node";',
        '$guiExe = $null;',
        'if ($hintExe -and (Test-Path -LiteralPath $hintExe)) { $guiExe = $hintExe; }',
        'if (-not $guiExe) {',
        '  try {',
        '    $allCim = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and ($_.Name -match "ego" -or $_.ExecutablePath -match "ego") -and $_.Name -notmatch $excludeRe };',
        '    $mainCim = $allCim | Where-Object { -not $_.CommandLine -or $_.CommandLine -notmatch "--type=" } | Select-Object -First 1;',
        '    if (-not $mainCim) { $mainCim = $allCim | Select-Object -First 1; }',
        '    if ($mainCim) { $guiExe = $mainCim.ExecutablePath; }',
        '  } catch {}',
        '}',
        'if (-not $guiExe -and $binDir -and (Test-Path -LiteralPath $binDir)) {',
        '  $cur = $binDir;',
        '  for ($depth = 0; $depth -lt 5 -and $cur; $depth++) {',
        '    $found = Get-ChildItem -LiteralPath $cur -Filter "*.exe" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch $excludeRe -and ($_.Name -match "ego|chrome") } | Sort-Object { if ($_.Name -match "^ego") { 0 } else { 1 } } | Select-Object -First 1;',
        '    if ($found) { $guiExe = $found.FullName; break; }',
        '    $parent = Split-Path -Parent $cur;',
        '    if ($parent -eq $cur) { break; }',
        '    $cur = $parent;',
        '  }',
        '}',
        'if (-not $guiExe) {',
        '  try {',
        '    $sh = New-Object -ComObject WScript.Shell;',
        '    foreach ($sm in @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")) {',
        '      if (Test-Path $sm) {',
        '        $lnk = Get-ChildItem -Path $sm -Recurse -Filter "*ego*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1;',
        '        if ($lnk) { $tp = $sh.CreateShortcut($lnk.FullName).TargetPath; if ($tp -and (Test-Path -LiteralPath $tp)) { $guiExe = $tp; break; } }',
        '      }',
        '    }',
        '  } catch {}',
        '}',
        'if (-not $guiExe) {',
        '  $cands = @(',
        '    "$env:LOCALAPPDATA\\ego\\Application\\ego.exe",',
        '    "$env:LOCALAPPDATA\\ego lite\\Application\\ego lite.exe",',
        '    "$env:LOCALAPPDATA\\ego-lite\\Application\\ego-lite.exe",',
        '    "$env:LOCALAPPDATA\\Programs\\ego lite\\ego lite.exe",',
        '    "$env:LOCALAPPDATA\\Programs\\ego-lite\\ego-lite.exe",',
        '    "$env:LOCALAPPDATA\\ego-browser\\ego lite.exe",',
        '    "C:\\Program Files\\ego lite\\ego lite.exe"',
        '  );',
        '  $guiExe = $cands | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1;',
        '}',
        'function Find-EgoWin([string]$exePath) {',
        '  $exeName = if ($exePath) { [System.IO.Path]::GetFileNameWithoutExtension($exePath) } else { "" };',
        '  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne "" -and $_.ProcessName -notmatch "IyagiSaem" };',
        '  if ($exePath) {',
        '    $byPath = $procs | Where-Object { try { $_.Path -ieq $exePath } catch { $false } } | Select-Object -First 1;',
        '    if ($byPath) { return $byPath; }',
        '  }',
        '  if ($exeName) {',
        '    $byName = $procs | Where-Object { $_.ProcessName -ieq $exeName } | Select-Object -First 1;',
        '    if ($byName) { return $byName; }',
        '  }',
        '  $byEgo = $procs | Where-Object { $_.ProcessName -match "ego" -or $_.MainWindowTitle -match "ego" } | Select-Object -First 1;',
        '  return $byEgo;',
        '}',
        'if ($guiExe -and $targetUrl) {',
        '  Start-Process -FilePath $guiExe -ArgumentList @($targetUrl);',
        '  Start-Sleep -Milliseconds 350;',
        '} elseif ($guiExe -and -not (Find-EgoWin $guiExe)) {',
        '  Start-Process -FilePath $guiExe;',
        '  Start-Sleep -Milliseconds 350;',
        '}',
        '$p = $null;',
        'for ($i = 0; $i -lt 18; $i++) {',
        '  $p = Find-EgoWin $guiExe;',
        '  if ($p) { break; }',
        '  Start-Sleep -Milliseconds 200;',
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
        '  Write-Output "FOCUSED";',
        '}',
      ].join(' ');
      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
        {
          windowsHide: true,
          env: {
            ...process.env,
            EGO_OPEN_URL: url || '',
            EGO_HINT_EXE: hintBrowserExePath || '',
            EGO_BIN_DIR: binDir,
          },
        },
      );
      return stdout.includes('FOCUSED');
    }
    return false;
  } catch {
    // Non-fatal best-effort window focus
    return false;
  }
}
