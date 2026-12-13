import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EgoBrowserProfile } from '../../shared/types';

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

export function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function buildWindowsEgoPreambleLines(): string[] {
  return [
    "$cs = @'",
    'using System;',
    'using System.Text;',
    'using System.Runtime.InteropServices;',
    '',
    'namespace FlowCut {',
    '  public static class WinFocus {',
    '    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);',
    '',
    '    [StructLayout(LayoutKind.Sequential)]',
    '    public struct RECT {',
    '      public int Left;',
    '      public int Top;',
    '      public int Right;',
    '      public int Bottom;',
    '    }',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool IsWindowVisible(IntPtr hWnd);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool IsIconic(IntPtr hWnd);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);',
    '',
    '    [DllImport("user32.dll", CharSet = CharSet.Unicode)]',
    '    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool BringWindowToTop(IntPtr hWnd);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool SetForegroundWindow(IntPtr hWnd);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern IntPtr GetForegroundWindow();',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
    '',
    '    [DllImport("kernel32.dll")]',
    '    public static extern uint GetCurrentThreadId();',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);',
    '',
    '    [DllImport("user32.dll")]',
    '    public static extern bool AllowSetForegroundWindow(int dwProcessId);',
    '',
    '    public static IntPtr FindWindowForPids(int[] pids, bool includeHidden) {',
    '      if (pids == null || pids.Length == 0) return IntPtr.Zero;',
    '      IntPtr found = IntPtr.Zero;',
    '      EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {',
    '        uint pid = 0;',
    '        GetWindowThreadProcessId(hWnd, out pid);',
    '        bool matched = false;',
    '        for (int i = 0; i < pids.Length; i++) {',
    '          if ((uint)pids[i] == pid) { matched = true; break; }',
    '        }',
    '        if (!matched) return true;',
    '        if (GetWindow(hWnd, 4) != IntPtr.Zero) return true;',
    '        StringBuilder sb = new StringBuilder(256);',
    '        GetClassName(hWnd, sb, sb.Capacity);',
    '        string clsName = sb.ToString();',
    '        RECT r;',
    '        if (!GetWindowRect(hWnd, out r)) return true;',
    '        int width = r.Right - r.Left;',
    '        int height = r.Bottom - r.Top;',
    '        if (!includeHidden) {',
    '          if (!IsWindowVisible(hWnd)) return true;',
    '          if (clsName.StartsWith("Chrome_WidgetWin_0") || clsName == "Shell_TrayWnd") return true;',
    '          if (!IsIconic(hWnd) && (width < 200 || height < 150)) return true;',
    '          found = hWnd;',
    '          return false;',
    '        } else {',
    '          if (clsName == "Chrome_WidgetWin_1" && width >= 200 && height >= 150) {',
    '            found = hWnd;',
    '            return false;',
    '          }',
    '          return true;',
    '        }',
    '      }, IntPtr.Zero);',
    '      return found;',
    '    }',
    '',
    '    public static void ForceForeground(IntPtr hWnd) {',
    '      if (hWnd == IntPtr.Zero) return;',
    '      if (IsIconic(hWnd) || !IsWindowVisible(hWnd)) {',
    '        ShowWindow(hWnd, 9);',
    '      } else {',
    '        ShowWindow(hWnd, 5);',
    '      }',
    '      uint currentTid = GetCurrentThreadId();',
    '      IntPtr fgWnd = GetForegroundWindow();',
    '      uint fgUnused = 0;',
    '      uint fgTid = fgWnd != IntPtr.Zero ? GetWindowThreadProcessId(fgWnd, out fgUnused) : 0;',
    '      uint targetUnused = 0;',
    '      uint targetTid = GetWindowThreadProcessId(hWnd, out targetUnused);',
    '      bool attachedFg = false;',
    '      bool attachedTarget = false;',
    '      try {',
    '        if (fgTid != 0 && fgTid != currentTid) {',
    '          attachedFg = AttachThreadInput(currentTid, fgTid, true);',
    '        }',
    '        if (targetTid != 0 && targetTid != currentTid && targetTid != fgTid) {',
    '          attachedTarget = AttachThreadInput(currentTid, targetTid, true);',
    '        }',
    '        AllowSetForegroundWindow(-1);',
    '        keybd_event(0x12, 0, 0, UIntPtr.Zero);',
    '        keybd_event(0x12, 0, 2, UIntPtr.Zero);',
    '        SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0003);',
    '        SetWindowPos(hWnd, new IntPtr(-2), 0, 0, 0, 0, 0x0003);',
    '        BringWindowToTop(hWnd);',
    '        SetForegroundWindow(hWnd);',
    '      } finally {',
    '        if (attachedTarget) AttachThreadInput(currentTid, targetTid, false);',
    '        if (attachedFg) AttachThreadInput(currentTid, fgTid, false);',
    '      }',
    '    }',
    '  }',
    '}',
    "'@",
    "if (-not ('FlowCut.WinFocus' -as [type])) {",
    '  Add-Type -TypeDefinition $cs -ErrorAction Stop',
    '}',
    '$targetUrl = $env:EGO_OPEN_URL',
    '$hintExe = $env:EGO_HINT_EXE',
    '$binDir = $env:EGO_BIN_DIR',
    "$excludeRe = 'ego-browser|IyagiSaem|crashpad|update|uninstall|elevate|setup|installer|helper|node|powershell|pwsh|cmd|conhost'",
    '$guiExe = $null',
    'if ($hintExe -and (Test-Path -LiteralPath $hintExe)) { $guiExe = $hintExe }',
    'if (-not $guiExe) {',
    '  try {',
    '    $gp = Get-Process -ErrorAction SilentlyContinue | Where-Object {',
    '      $p = try { $_.Path } catch { $null }',
    "      $p -and ($_.ProcessName -match 'ego' -or $p -match 'ego') -and $_.ProcessName -notmatch $excludeRe",
    '    } | Select-Object -First 1',
    '    if ($gp) { $guiExe = try { $gp.Path } catch { $null } }',
    '  } catch {}',
    '}',
    'if (-not $guiExe) {',
    '  try {',
    '    $allCim = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {',
    "      $_.ExecutablePath -and ($_.Name -match 'ego' -or $_.ExecutablePath -match 'ego') -and $_.Name -notmatch $excludeRe",
    '    }',
    "    $mainCim = $allCim | Where-Object { -not $_.CommandLine -or $_.CommandLine -notmatch '--type=' } | Select-Object -First 1",
    '    if (-not $mainCim) { $mainCim = $allCim | Select-Object -First 1 }',
    '    if ($mainCim) { $guiExe = $mainCim.ExecutablePath }',
    '  } catch {}',
    '}',
    'if (-not $guiExe -and $binDir -and (Test-Path -LiteralPath $binDir)) {',
    '  $cur = $binDir',
    '  for ($depth = 0; $depth -lt 6 -and $cur; $depth++) {',
    "    $found = Get-ChildItem -LiteralPath $cur -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object {",
    "      $_.Name -notmatch $excludeRe -and ($_.Name -match 'ego|chrome')",
    "    } | Sort-Object { if ($_.Name -match '^ego') { 0 } else { 1 } } | Select-Object -First 1",
    '    if ($found) { $guiExe = $found.FullName; break }',
    '    $parent = Split-Path -Parent $cur',
    '    if ($parent -eq $cur) { break }',
    '    $cur = $parent',
    '  }',
    '}',
    'if (-not $guiExe) {',
    '  try {',
    '    $sh = New-Object -ComObject WScript.Shell',
    '    $desktopDir = [Environment]::GetFolderPath("Desktop")',
    '    $lnkDirs = @(',
    '      "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs",',
    '      "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",',
    '      $desktopDir',
    '    )',
    '    foreach ($sm in $lnkDirs) {',
    '      if ($sm -and (Test-Path -LiteralPath $sm)) {',
    "        $lnk = Get-ChildItem -LiteralPath $sm -Recurse -Filter '*ego*.lnk' -ErrorAction SilentlyContinue | Select-Object -First 1",
    '        if ($lnk) {',
    '          $tp = $sh.CreateShortcut($lnk.FullName).TargetPath',
    '          if ($tp -and (Test-Path -LiteralPath $tp) -and $tp -notmatch $excludeRe) { $guiExe = $tp; break }',
    '        }',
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
    '    "C:\\Program Files\\ego lite\\ego lite.exe",',
    '    "C:\\Program Files (x86)\\ego lite\\ego lite.exe"',
    '  )',
    '  $guiExe = $cands | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1',
    '}',
    'if (-not $guiExe) {',
    '  try {',
    '    $regRoots = @(',
    "      'HKCU:\\Software\\Clients\\StartMenuInternet',",
    "      'HKLM:\\Software\\Clients\\StartMenuInternet',",
    "      'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths',",
    "      'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths'",
    '    )',
    '    foreach ($root in $regRoots) {',
    '      if (Test-Path $root) {',
    "        $keys = Get-ChildItem -Path $root -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match 'ego' }",
    '        foreach ($k in $keys) {',
    '          $defVal = (Get-ItemProperty -Path $k.PSPath -ErrorAction SilentlyContinue)."(default)"',
    "          if ($defVal -and ($defVal -match '([A-Za-z]:\\\\[^\"]+\\.exe)')) {",
    '            $cand = $Matches[1]',
    '            if ((Test-Path -LiteralPath $cand) -and $cand -notmatch $excludeRe) { $guiExe = $cand; break }',
    '          }',
    "          $cmdPath = Join-Path $k.PSPath 'shell\\open\\command'",
    '          if (Test-Path $cmdPath) {',
    '            $cmdVal = (Get-ItemProperty -Path $cmdPath -ErrorAction SilentlyContinue)."(default)"',
    "            if ($cmdVal -and ($cmdVal -match '([A-Za-z]:\\\\[^\"]+\\.exe)')) {",
    '              $cand = $Matches[1]',
    '              if ((Test-Path -LiteralPath $cand) -and $cand -notmatch $excludeRe) { $guiExe = $cand; break }',
    '            }',
    '          }',
    '        }',
    '      }',
    '      if ($guiExe) { break }',
    '    }',
    '  } catch {}',
    '}',
    'function Get-EgoPids([string]$exePath) {',
    "  $exeName = if ($exePath) { [System.IO.Path]::GetFileNameWithoutExtension($exePath) } else { '' }",
    '  $all = Get-Process -ErrorAction SilentlyContinue',
    '  $matched = @()',
    '  if ($exePath) {',
    '    $matched = @($all | Where-Object { try { $_.Path -ieq $exePath } catch { $false } })',
    '  }',
    '  if ($matched.Count -eq 0 -and $exeName) {',
    '    $matched = @($all | Where-Object { $_.ProcessName -ieq $exeName })',
    '  }',
    '  if ($matched.Count -eq 0) {',
    "    $matched = @($all | Where-Object { $_.ProcessName -match 'ego' -and $_.ProcessName -notmatch $excludeRe })",
    '  }',
    '  return ,([int[]]@($matched | ForEach-Object { [int]$_.Id }))',
    '}',
    'function Find-EgoHwnd([string]$exePath, [bool]$includeHidden) {',
    '  $pids = Get-EgoPids $exePath',
    '  if ($pids -and $pids.Count -gt 0) {',
    '    $hwnd = [FlowCut.WinFocus]::FindWindowForPids([int[]]@($pids), $includeHidden)',
    '    if ($hwnd -ne [IntPtr]::Zero) { return $hwnd }',
    '  }',
    '  if (-not $includeHidden) {',
    "    $exeName = if ($exePath) { [System.IO.Path]::GetFileNameWithoutExtension($exePath) } else { '' }",
    "    $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -notmatch 'IyagiSaem' }",
    '    if ($exePath) {',
    '      $byPath = $procs | Where-Object { try { $_.Path -ieq $exePath } catch { $false } } | Select-Object -First 1',
    '      if ($byPath) { return $byPath.MainWindowHandle }',
    '    }',
    '    if ($exeName) {',
    '      $byName = $procs | Where-Object { $_.ProcessName -ieq $exeName } | Select-Object -First 1',
    '      if ($byName) { return $byName.MainWindowHandle }',
    '    }',
    "    $byEgo = $procs | Where-Object { $_.ProcessName -match 'ego' -or $_.MainWindowTitle -match 'ego' } | Select-Object -First 1",
    '    if ($byEgo) { return $byEgo.MainWindowHandle }',
    '  }',
    '  return [IntPtr]::Zero',
    '}',
  ];
}

export function buildWindowsEgoRunningCheckScript(): string {
  return [
    "$excludeRe = 'ego-browser|IyagiSaem|crashpad|update|uninstall|elevate|setup|installer|helper|node|powershell|pwsh|cmd|conhost'",
    '$running = Get-Process -ErrorAction SilentlyContinue | Where-Object {',
    '  $p = try { $_.Path } catch { $null }',
    "  ($_.ProcessName -match 'ego' -or ($p -and $p -match 'ego')) -and $_.ProcessName -notmatch $excludeRe",
    '} | Select-Object -First 1',
    "if ($running) { Write-Output 'RUNNING' } else { Write-Output 'NOT_RUNNING' }",
  ].join('\n');
}

export function buildWindowsEgoFocusScript(): string {
  return [
    ...buildWindowsEgoPreambleLines(),
    'if ($guiExe -and $targetUrl) {',
    "  Start-Process -FilePath $guiExe -ArgumentList ('\"' + $targetUrl + '\"')",
    '  Start-Sleep -Milliseconds 300',
    '} elseif ($guiExe -and ((Find-EgoHwnd $guiExe $false) -eq [IntPtr]::Zero)) {',
    '  Start-Process -FilePath $guiExe',
    '  Start-Sleep -Milliseconds 300',
    '}',
    '$h = [IntPtr]::Zero',
    'for ($i = 0; $i -lt 6; $i++) {',
    '  $h = Find-EgoHwnd $guiExe $false',
    '  if ($h -ne [IntPtr]::Zero) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'if (($h -eq [IntPtr]::Zero) -and $guiExe) {',
    '  if ($targetUrl) {',
    "    Start-Process -FilePath $guiExe -ArgumentList @('--new-window', ('\"' + $targetUrl + '\"'))",
    '  } else {',
    "    Start-Process -FilePath $guiExe -ArgumentList @('--new-window')",
    '  }',
    '  for ($i = 0; $i -lt 4; $i++) {',
    '    $h = Find-EgoHwnd $guiExe $false',
    '    if ($h -ne [IntPtr]::Zero) { break }',
    '    Start-Sleep -Milliseconds 200',
    '  }',
    '}',
    'if ($h -eq [IntPtr]::Zero) {',
    '  $h = Find-EgoHwnd $guiExe $true',
    '  if ($h -ne [IntPtr]::Zero) {',
    '    [FlowCut.WinFocus]::ForceForeground($h) | Out-Null',
    '    if ($guiExe -and $targetUrl) {',
    '      Start-Sleep -Milliseconds 150',
    "      Start-Process -FilePath $guiExe -ArgumentList ('\"' + $targetUrl + '\"')",
    '      Start-Sleep -Milliseconds 250',
    '    }',
    '  }',
    '}',
    'if ($h -ne [IntPtr]::Zero) {',
    '  [FlowCut.WinFocus]::ForceForeground($h) | Out-Null',
    '  Write-Output ("FOCUSED|" + $guiExe)',
    '} else {',
    '  if (-not $guiExe) { Write-Output "NO_GUI_EXE" } else { Write-Output ("NO_WINDOW|" + $guiExe) }',
    '}',
  ].join('\n');
}

export function buildWindowsEgoRestartScript(): string {
  return [
    ...buildWindowsEgoPreambleLines(),
    'if (-not $guiExe) {',
    '  Write-Output "NO_GUI_EXE"',
    '  exit 0',
    '}',
    '$killPids = Get-EgoPids $guiExe',
    'if ($killPids -and $killPids.Count -gt 0) {',
    '  foreach ($procId in $killPids) {',
    '    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue',
    '  }',
    '  for ($i = 0; $i -lt 20; $i++) {',
    '    $rem = Get-EgoPids $guiExe',
    '    if (-not $rem -or $rem.Count -eq 0) { break }',
    '    Start-Sleep -Milliseconds 200',
    '  }',
    '  Start-Sleep -Milliseconds 400',
    '}',
    'if ($targetUrl) {',
    "  Start-Process -FilePath $guiExe -ArgumentList @('--disable-session-crashed-bubble', ('\"' + $targetUrl + '\"'))",
    '} else {',
    "  Start-Process -FilePath $guiExe -ArgumentList @('--disable-session-crashed-bubble')",
    '}',
    '$h = [IntPtr]::Zero',
    'for ($i = 0; $i -lt 30; $i++) {',
    '  $h = Find-EgoHwnd $guiExe $false',
    '  if ($h -ne [IntPtr]::Zero) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'if ($h -ne [IntPtr]::Zero) {',
    '  [FlowCut.WinFocus]::ForceForeground($h) | Out-Null',
    '  Start-Sleep -Milliseconds 200',
    '  [FlowCut.WinFocus]::ForceForeground($h) | Out-Null',
    '  Write-Output ("FOCUSED|" + $guiExe)',
    '} else {',
    '  Write-Output ("NO_WINDOW|" + $guiExe)',
    '}',
  ].join('\n');
}

export async function bringEgoBrowserToFront(customEgoPath?: string): Promise<void> {
  await openUrlInEgoBrowser(undefined, customEgoPath);
}

async function resolveWindowsBinDir(customEgoPath?: string): Promise<string> {
  const resolvedBin = await resolveEgoBrowserPath(customEgoPath).catch(() => null);
  if (!resolvedBin) return '';
  let realBin = resolvedBin;
  try {
    realBin = fs.realpathSync(resolvedBin);
  } catch {
    realBin = resolvedBin;
  }
  return path.dirname(realBin);
}

export async function isEgoBrowserRunningOnWindows(
  onLog?: (line: string) => void,
): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const encoded = encodePowerShellCommand(buildWindowsEgoRunningCheckScript());
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        timeout: 5000,
      },
    );
    if (stderr?.trim()) onLog?.(`[ps-check-stderr] ${stderr.trim()}`);
    return stdout.includes('RUNNING');
  } catch (err) {
    onLog?.(`[ps-check-error] ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function openUrlInEgoBrowser(
  url?: string,
  customEgoPath?: string,
  hintBrowserExePath?: string,
  onLog?: (line: string) => void,
): Promise<{ focused: boolean; guiExe?: string; needsRestart?: boolean }> {
  try {
    if (process.platform === 'darwin') {
      if (url) {
        let opened = false;
        try {
          await execFileAsync('open', ['-a', 'ego lite', url]);
          opened = true;
        } catch {
          try {
            await execFileAsync('open', ['-a', '/Applications/ego lite.app', url]);
            opened = true;
          } catch (err) {
            onLog?.(`[mac-open-error] ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        if (opened) {
          await execFileAsync('osascript', ['-e', 'tell application "ego lite" to activate']).catch(
            () => {},
          );
          return { focused: true };
        }
        return { focused: false };
      } else {
        await execFileAsync('open', ['-a', 'ego lite']).catch(async () => {
          await execFileAsync('osascript', [
            '-e',
            'tell application "System Events" to set frontmost of (every process whose name contains "ego") to true',
          ]);
        });
      }
      return { focused: true };
    }
    if (process.platform === 'win32') {
      const binDir = await resolveWindowsBinDir(customEgoPath);
      const encoded = encodePowerShellCommand(buildWindowsEgoFocusScript());
      const { stdout, stderr } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        {
          windowsHide: true,
          timeout: 15000,
          env: {
            ...process.env,
            EGO_OPEN_URL: url || '',
            EGO_HINT_EXE: hintBrowserExePath || '',
            EGO_BIN_DIR: binDir,
          },
        },
      );
      if (stdout?.trim()) onLog?.(stdout.trim());
      if (stderr?.trim()) onLog?.(`[ps-stderr] ${stderr.trim()}`);
      const focusedLine = stdout.split(/\r?\n/).find((l) => l.startsWith('FOCUSED|'));
      if (focusedLine) {
        return { focused: true, guiExe: focusedLine.slice('FOCUSED|'.length).trim() || undefined };
      }
      const noWinLine = stdout.split(/\r?\n/).find((l) => l.startsWith('NO_WINDOW|'));
      if (noWinLine) {
        return {
          focused: false,
          guiExe: noWinLine.slice('NO_WINDOW|'.length).trim() || undefined,
          needsRestart: true,
        };
      }
      return { focused: false, needsRestart: false };
    }
    return { focused: false };
  } catch (err) {
    onLog?.(`[ps-error] ${err instanceof Error ? err.message : String(err)}`);
    return { focused: false };
  }
}

export async function forceRestartEgoBrowserOnWindows(
  url?: string,
  customEgoPath?: string,
  hintBrowserExePath?: string,
  onLog?: (line: string) => void,
): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const binDir = await resolveWindowsBinDir(customEgoPath);
    const encoded = encodePowerShellCommand(buildWindowsEgoRestartScript());
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        timeout: 20000,
        env: {
          ...process.env,
          EGO_OPEN_URL: url || '',
          EGO_HINT_EXE: hintBrowserExePath || '',
          EGO_BIN_DIR: binDir,
        },
      },
    );
    if (stdout?.trim()) onLog?.(`[restart] ${stdout.trim()}`);
    if (stderr?.trim()) onLog?.(`[restart-stderr] ${stderr.trim()}`);
    return stdout.includes('FOCUSED|');
  } catch (err) {
    onLog?.(`[restart-error] ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function listEgoBrowserProfiles(
  customPath?: string,
): Promise<EgoBrowserProfile[]> {
  const runner = new EgoBrowserRunner();
  try {
    const res = await runner.runScript<{ profiles?: EgoBrowserProfile[] }>(
      `
const res = typeof listProfiles === "function"
  ? await listProfiles()
  : typeof profiles === "function"
    ? await profiles()
    : { profiles: [] };
const list = Array.isArray(res?.profiles) ? res.profiles : Array.isArray(res) ? res : [];
console.log("__FLOWCUT_RESULT__:" + JSON.stringify({ profiles: list }));
`,
      { customPath, timeoutMs: 8000 },
    );
    const raw = res.data?.profiles;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is EgoBrowserProfile => Boolean(p && typeof p.id === 'string' && p.id.trim()))
      .map((p) => ({
        id: p.id.trim(),
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : p.id.trim(),
        isDefault: Boolean(p.isDefault),
      }));
  } catch {
    return [];
  }
}
