param([Parameter(Mandatory=$true)][string]$Executable, [Parameter(Mandatory=$true)][int]$Port,
      [Parameter(Mandatory=$true)][int]$BudgetMs, [int]$WindowWidth = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class ProbeWindows {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint command);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int count);
  public class Transition {
    public string atUtc;
    public long hwnd;
    public uint pid, threadId;
    public string windowClass, relation;
    public long? ownerHwnd, mainHwnd;
    public bool? visible;

    public Transition Describe(uint hub, long main) {
      var copy = (Transition)MemberwiseClone();
      main = mainHwnd ?? main;
      if (main != 0) copy.mainHwnd = main;
      copy.relation = pid == 0 ? "unknown" : pid != hub ? "external" :
        main == 0 ? "owned" : hwnd == main ? "main" : "auxiliary";
      return copy;
    }
  }
  static readonly List<Transition> changes = new List<Transition>();
  static int first = -1;
  static uint owned;
  static long mainWindow;
  static Timer sampler;
  public static void Begin() {
    sampler = new Timer(_ => Sample(), null, 0, 10);
  }
  public static int Record(long hwnd, uint pid, uint tid, DateTime at) {
    lock (changes) {
      int index = changes.Count;
      if (index > 0) {
        var last = changes[index - 1];
        if (last.hwnd == hwnd && last.pid == pid && last.threadId == tid) return -1;
      }
      changes.Add(new Transition { hwnd = hwnd, pid = pid, threadId = tid,
        atUtc = at.ToString("o"), mainHwnd = mainWindow == 0 ? (long?)null : mainWindow });
      if (first < 0 && owned != 0 && pid == owned) first = index;
      return index;
    }
  }
  static void Sample() {
    IntPtr h;
    uint pid, tid;
    int index;
    lock (changes) {
      h = GetForegroundWindow();
      var at = DateTime.UtcNow;
      tid = GetWindowThreadProcessId(h, out pid);
      index = Record(h.ToInt64(), pid, tid, at);
    }
    if (index < 0 || tid == 0) return;
    // Enrich only transitions, outside the sampling lock. A vanished or
    // recycled HWND cannot invalidate the original PID observation.
    var name = new StringBuilder(256);
    int length = GetClassName(h, name, name.Capacity);
    long owner = GetWindow(h, 4).ToInt64(); // GW_OWNER
    bool visible = IsWindowVisible(h);
    uint check;
    if (GetWindowThreadProcessId(h, out check) != tid || check != pid) return;
    lock (changes) {
      var item = changes[index];
      item.windowClass = length == 0 ? null : name.ToString();
      item.ownerHwnd = owner;
      item.visible = visible;
    }
  }
  public static void Bind(uint pid) {
    lock (changes) {
      owned = pid;
      // The timer starts before Process.Start returns the owned PID.
      first = changes.FindIndex(item => item.pid == pid);
    }
  }
  public static Transition FirstActivation(long main) {
    lock (changes) {
      if (main != 0) mainWindow = main;
      return first < 0 ? null : changes[first].Describe(owned, mainWindow);
    }
  }
  public static void Finish() {
    using (var done = new ManualResetEvent(false)) {
      if (sampler.Dispose(done)) done.WaitOne();
    }
  }
  public static Transition[] History() {
    lock (changes) {
      return changes.ConvertAll(item => item.Describe(owned, mainWindow)).ToArray();
    }
  }
  public static IntPtr Window(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h,l) => {
      uint p; GetWindowThreadProcessId(h,out p);
      if(p == pid) {
        var title = Title(h);
        if(title == "AgentRunnerHub native probe" || title.StartsWith("AgentRunnerHub \u2014 ")) {
          found=h; return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) {
    var title = new StringBuilder(256); GetWindowText(h,title,title.Capacity); return title.ToString();
  }
  public static bool ForegroundAbove(IntPtr h) {
    var foreground = GetForegroundWindow();
    for(var next=GetWindow(h,3); next!=IntPtr.Zero; next=GetWindow(next,3)) if(next==foreground) return true;
    return false;
  }
}
"@
$owned = [Diagnostics.Process]::new()
$owned.StartInfo.FileName = $Executable
$owned.StartInfo.WorkingDirectory = [IO.Path]::GetDirectoryName($Executable)
$owned.StartInfo.UseShellExecute = $false
$owned.StartInfo.CreateNoWindow = $true
$owned.StartInfo.RedirectStandardOutput = $true
$viewPipe = $env:HUB_PROBE_VIEW_PIPE -eq '1'
$owned.StartInfo.RedirectStandardInput = $viewPipe
$browser = $null
function Read-ViewReply([string]$action) {
  $owned.StandardInput.WriteLine($action)
  do {
    $reply = $owned.StandardOutput.ReadLineAsync()
    if (-not $reply.Wait($BudgetMs) -or $null -eq $reply.Result) { throw 'Missing native view reply' }
  } until ($reply.Result.StartsWith('VIEW '))
  $result = $reply.Result.Substring(5) | ConvertFrom-Json
  if ($result.Err) { throw $result.Err }
  return $result.Ok
}
function Get-OwnedBrowser([int]$browserId) {
  if ($browserId -le 0) { throw 'Missing WebView2 PID' }
  $process = [Diagnostics.Process]::GetProcessById($browserId)
  $null = $process.Handle
  if ($process.StartTime -lt $owned.StartTime -or $process.ProcessName -ne 'msedgewebview2') {
    throw 'Unexpected WebView2 process'
  }
  return $process
}
$owned.StartInfo.RedirectStandardError = $true
$initialForeground = [ProbeWindows]::GetForegroundWindow().ToInt64()
[ProbeWindows]::Begin()
$started = $false
function Snapshot {
  if ($owned.HasExited) { throw "Owned Hub exited: $($owned.ExitCode)" }
  $window = [ProbeWindows]::Window($owned.Id)
  $first = [ProbeWindows]::FirstActivation($window.ToInt64())
  return @{ pid=$owned.Id; hwnd=$window.ToInt64(); title=[ProbeWindows]::Title($window); visible=[ProbeWindows]::IsWindowVisible($window);
    maximized=[ProbeWindows]::IsZoomed($window);
    foreground=[ProbeWindows]::GetForegroundWindow().ToInt64(); initialForeground=$initialForeground;
    foregroundAbove=[ProbeWindows]::ForegroundAbove($window);
    activationObserved=($null -ne $first); firstActivation=$first; launchUtc=$launchUtc }
}
try {
  $launchUtc = [DateTime]::UtcNow.ToString('o')
  if (-not $owned.Start()) { throw 'Hub process creation failed' }
  $started = $true
  [ProbeWindows]::Bind($owned.Id)
  # Keep the original process handle open, including across exit/PID reuse.
  $null = $owned.Handle
  if (-not $viewPipe) { $stdout = $owned.StandardOutput.ReadToEndAsync() }
  $stderr = $owned.StandardError.ReadToEndAsync()
  @{ pid=$owned.Id; started=$true } | ConvertTo-Json -Compress
  while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $line | ConvertFrom-Json
    if ($request.action -eq 'stop') { break }
    try {
      $state = Snapshot
      if ($request.action -eq 'show') {
        if (-not $state.hwnd) { throw 'Owned main window is not ready' }
        # Primary-monitor placement; only the owned HWND changes. HWND_BOTTOM + SWP_NOACTIVATE.
        $rect = [ProbeWindows+Rect]::new()
        if (-not [ProbeWindows]::GetWindowRect([IntPtr]$state.hwnd, [ref]$rect)) { throw 'Owned window geometry unavailable' }
        $width = $rect.Right - $rect.Left; $height = $rect.Bottom - $rect.Top
        if ($WindowWidth -gt 0) { $width = $WindowWidth }
        $x = [Math]::Max(0, ([ProbeWindows]::GetSystemMetrics(0) - $width) / 2)
        $y = [Math]::Max(0, ([ProbeWindows]::GetSystemMetrics(1) - $height) / 2)
        if (-not [ProbeWindows]::SetWindowPos([IntPtr]$state.hwnd, [IntPtr]1, $x, $y, $width, $height, 0x250)) {
          throw "Nonactivating placement failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
        }
        $state = Snapshot
      } elseif ($request.action -eq 'close-main') {
        if (-not $state.hwnd -or -not $state.visible -or $state.hwnd -ne $request.hwnd) {
          throw 'Expected the same visible owned main window for native Close'
        }
        if (-not [ProbeWindows]::PostMessage([IntPtr]$state.hwnd, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)) {
          throw "Native Close dispatch failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
        }
      } elseif ($viewPipe -and $request.action -eq 'activity') {
        $state.activity = @(Read-ViewReply 'activity')
      } elseif ($viewPipe -and $request.action -in 'tray','recover','open','exit','crash','blank','is-blank') {
        $state.menu = Read-ViewReply $request.action
      } elseif ($viewPipe -and $request.action -eq 'browser') {
        if ($browser) { $browser.Dispose() }
        $browser = Get-OwnedBrowser (Read-ViewReply 'browser')
        $state.browser = $browser.Id
      } elseif ($viewPipe -and $request.action -eq 'browser-loss') {
        if (!$browser -or $browser.HasExited -or $browser.Id -ne (Read-ViewReply 'browser')) { throw 'Browser changed' }
        $info = Get-CimInstance Win32_Process -Filter "ProcessId = $($browser.Id)"
        if ($info.ParentProcessId -ne $owned.Id -or !$info.CommandLine.Contains($env:WEBVIEW2_USER_DATA_FOLDER) -or
            $browser.HasExited -or $owned.HasExited) { throw 'Unverified isolated browser' }
        $browser.Kill()
        if (!$browser.WaitForExit($BudgetMs)) { throw 'Browser did not exit' }
        $state.lost = $browser.Id
      } elseif ($request.action -eq 'listener') {
        $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $owned.Id })
        $state.listeners = @($listeners | ForEach-Object { @{ address=$_.LocalAddress; port=$_.LocalPort } })
        if ($listeners.Count -gt 0 -and ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1' -or $listeners[0].LocalPort -ne $Port)) {
          throw 'Owned Hub must expose exactly the selected loopback WebDriver listener'
        }
      } elseif ($request.action -ne 'snapshot') { throw 'Unknown owner command' }
      $state | ConvertTo-Json -Depth 5 -Compress
    } catch { @{ error=$_.Exception.Message } | ConvertTo-Json -Compress }
  }
} catch {
  @{ error=$_.Exception.Message; stage=$(if ($started) { 'native-owner' } else { 'process-creation' }) } | ConvertTo-Json -Compress
} finally {
  if ($started) {
    $forced = $false
    if (-not $owned.HasExited) {
      if (-not $owned.WaitForExit($BudgetMs)) { $owned.Kill(); $forced = $true; $owned.WaitForExit() }
    }
    [ProbeWindows]::Finish()
    $transitions = [ProbeWindows]::History()
    $first = [ProbeWindows]::FirstActivation(0)
    $sampleEndUtc = [DateTime]::UtcNow.ToString('o')
    $remaining = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
    @{ stopped=$owned.HasExited; forced=$forced; exitCode=$owned.ExitCode; listenerReleased=($remaining.Count -eq 0);
      activationObserved=($null -ne $first); firstActivation=$first; foregroundTransitions=$transitions;
      launchUtc=$launchUtc; sampleEndUtc=$sampleEndUtc;
      foreground=[ProbeWindows]::GetForegroundWindow().ToInt64() } | ConvertTo-Json -Depth 5 -Compress
    if ($browser) { $browser.Dispose() }
    $owned.Dispose()
  } else {
    [ProbeWindows]::Finish()
    $owned.Dispose()
  }
}
