import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { Dom } from '../../../tools/native-probe/dom.mjs';
import { commandMs, pollMs } from '../../../tools/native-probe/limits.mjs';

const toast = 'desktop-notifications';
const command = (browser, cmd, args = {}) => browser.execute(
  (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args), cmd, args);
const configure = (browser, display, enabled = true, generation = 0, displayName = null) =>
  command(browser, 'desktop_notifications_settings', { settings: { display, displayName, enabled, generation } });
const ready = browser => browser.waitUntil(() => browser.execute(() => !!window.__TAURI_INTERNALS__?.invoke
  && !!document.querySelector('.installation-setup[open]')), { timeout: commandMs });

const powershell = promisify(execFile);
async function explorerProbe(script, env = {}) {
  const { stdout } = await powershell('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, ...env }, windowsHide: true, timeout: commandMs + commandMs,
  });
  return stdout.trim();
}

const shellWindows = '$views = (New-Object -ComObject Shell.Application).Windows()';
async function explorerSelection(folder, expected, existing) {
  return JSON.parse(await explorerProbe(`
    $ErrorActionPreference = 'Stop'
    ${shellWindows}
    $deadline = [DateTime]::UtcNow.AddMilliseconds(${commandMs})
    do {
      foreach ($view in $views) {
        if ($view.Document.Folder.Self.Path -ne $env:HUB_PROBE_FOLDER) { continue }
        $selected = @($view.Document.SelectedItems() | ForEach-Object Path)
        if ($env:HUB_PROBE_ARCHIVE -and ($selected.Count -ne 1 -or $selected[0] -cne $env:HUB_PROBE_ARCHIVE)) { continue }
        if (!$env:HUB_PROBE_ARCHIVE -and $selected.Count) { continue }
        @{ parent = $view.Document.Folder.Self.Path; selected = $selected } | ConvertTo-Json -Compress
        if ($view.HWND -and $view.HWND -notin ($env:HUB_PROBE_EXISTING -split ',')) { $view.Quit() }
        exit 0
      }
      Start-Sleep -Milliseconds ${pollMs}
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Explorer did not show the fixture folder with the expected selection'
  `, { HUB_PROBE_FOLDER: folder, HUB_PROBE_ARCHIVE: expected, HUB_PROBE_EXISTING: existing }));
}

async function openToasts(browser) {
  await browser.execute(async () => {
    const native = window.__TAURI_INTERNALS__;
    const target = { kind: 'WebviewWindow', label: 'main' };
    await native.invoke('plugin:event|listen', { event: 'desktop-notifications-ready', target,
      handler: native.transformCallback(() => { window.toastProbeReady = true; }) });
    await native.invoke('plugin:event|listen', { event: 'desktop-notification-clicked', target,
      handler: native.transformCallback(({ payload }) => { window.toastProbeClick = payload; }) });
  });
  await command(browser, 'desktop_notifications_open');
  await browser.waitUntil(() => browser.execute(() => window.toastProbeReady === true), {
    timeout: commandMs, timeoutMsg: 'Native popup renderer did not acknowledge readiness',
  });
}

const sendCards = (browser, cards, action = null) =>
  command(browser, 'plugin:event|emit_to', {
    target: { kind: 'WebviewWindow', label: toast }, event: 'desktop-notifications-state',
    payload: { theme: 'light', language: 'en', generation: 0, cards, action },
  });

// Fixture-owned overlapping windows and native observations of the real popup HWND.
// Coordinates are physical pixels on a per-monitor DPI aware UI thread.
const zOrderSource = String.raw`
using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices;
using System.Text; using System.Threading; using System.Windows.Forms;
public static class ToastZOrder {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindowLongPtrW(IntPtr hwnd, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] struct GuiThread {
    public int size, flags;
    public IntPtr active, focus, capture, menu, move, caret;
    public RECT caretRect;
  }
  [DllImport("user32.dll", SetLastError=true)] static extern bool GetGUIThreadInfo(uint thread, ref GuiThread info);
  static string InputState() {
    var foreground = GetForegroundWindow();
    uint pid;
    var thread = GetWindowThreadProcessId(foreground, out pid);
    var info = new GuiThread { size = Marshal.SizeOf(typeof(GuiThread)) };
    if (!GetGUIThreadInfo(thread, ref info))
      throw new Exception("GetGUIThreadInfo failed: " + Marshal.GetLastWin32Error());
    return "{\"foreground\":" + Hex(foreground) + ",\"pid\":" + pid + ",\"thread\":" + thread
      + ",\"active\":" + Hex(info.active) + ",\"focus\":" + Hex(info.focus)
      + ",\"deactivations\":" + covers["input"].Deactivations + "}";
  }
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
  class Cover : Form {
    public bool Quiet;
    public int Deactivations;
    protected override void OnDeactivate(EventArgs e) { Deactivations++; base.OnDeactivate(e); }
    protected override bool ShowWithoutActivation { get { return Quiet; } }
  }
  static readonly Dictionary<string, Cover> covers = new Dictionary<string, Cover>();
  static Control ui;
  static string Hex(IntPtr hwnd) { return hwnd.ToInt64().ToString(); }
  static bool Above(IntPtr upper, IntPtr lower) {
    for (var next = GetWindow(upper, 2); next != IntPtr.Zero; next = GetWindow(next, 2)) if (next == lower) return true;
    return false;
  }
  static IntPtr Root(int x, int y) { return GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2); }
  static string Pixel(int x, int y) {
    using (var bitmap = new Bitmap(1, 1)) {
      using (var graphics = Graphics.FromImage(bitmap)) graphics.CopyFromScreen(x, y, 0, 0, new Size(1, 1));
      var color = bitmap.GetPixel(0, 0);
      return color.R + "," + color.G + "," + color.B;
    }
  }
  static string Find(uint pid, long main) {
    var found = new List<IntPtr>();
    EnumWindows((hwnd, data) => {
      uint owner; GetWindowThreadProcessId(hwnd, out owner);
      var title = new StringBuilder(256); GetWindowText(hwnd, title, 256);
      if (owner == pid && hwnd.ToInt64() != main && title.ToString() == "AgentRunnerHub") found.Add(hwnd);
      return true;
    }, IntPtr.Zero);
    if (found.Count != 1) throw new Exception("Expected one notification popup HWND, found " + found.Count);
    return "{\"hwnd\":" + Hex(found[0]) + "}";
  }
  static string Show(string name, bool topmost, bool activate, int left, int top, int right, int bottom) {
    Cover cover;
    if (!covers.TryGetValue(name, out cover)) {
      cover = new Cover { FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual,
        Text = "Hub popup Z-order fixture " + name, BackColor = topmost ? Color.Cyan : Color.Magenta };
      covers[name] = cover;
    }
    cover.Quiet = !activate;
    cover.Bounds = new Rectangle(left, top, right - left, bottom - top);
    cover.Show();
    if (topmost) SetWindowPos(cover.Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    return Activate(name, activate);
  }
  static string Activate(string name, bool activate) {
    var hwnd = covers[name].Handle;
    bool accepted = false;
    if (activate) { covers[name].Activate(); accepted = SetForegroundWindow(hwnd); }
    else SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    return "{\"hwnd\":" + Hex(hwnd) + ",\"foreground\":" + (GetForegroundWindow() == hwnd ? "true" : "false")
      + (name == "input" ? ",\"setForegroundWindow\":" + (accepted ? "true" : "false") : "") + "}";
  }
  static string Observe(long value) {
    var toast = new IntPtr(value);
    RECT rect; GetWindowRect(toast, out rect);
    var scale = GetDpiForWindow(toast) / 96.0;
    var ex = GetWindowLongPtrW(toast, -20).ToInt64();
    int x = (rect.Left + rect.Right) / 2, y = rect.Bottom - (int)Math.Round(45 * scale), gap = rect.Top + (int)Math.Round(10 * scale);
    var above = new StringBuilder();
    foreach (var entry in covers) {
      if (!entry.Value.Visible) continue;
      above.Append(above.Length > 0 ? "," : "").Append("\"" + entry.Key + "\":" + (Above(toast, entry.Value.Handle) ? "true" : "false"));
    }
    var foreground = GetForegroundWindow();
    return "{\"visible\":" + (IsWindowVisible(toast) ? "true" : "false")
      + ",\"topmost\":" + ((ex & 0x8) != 0 ? "true" : "false")
      + ",\"noactivate\":" + ((ex & 0x08000000) != 0 ? "true" : "false")
      + ",\"toolwindow\":" + ((ex & 0x80) != 0 ? "true" : "false")
      + ",\"rect\":[" + rect.Left + "," + rect.Top + "," + rect.Right + "," + rect.Bottom + "]"
      + ",\"cardHit\":" + (Root(x, y) == toast ? "true" : "false") + ",\"cardPixel\":\"" + Pixel(x, y) + "\""
      + ",\"upperHit\":" + (Root(x, y - (int)Math.Round(98 * scale)) == toast ? "true" : "false")
      + ",\"betweenHit\":" + (Root(x, y - (int)Math.Round(49 * scale)) == toast ? "true" : "false")
      + ",\"besidePixel\":\"" + Pixel(rect.Left - 20, y) + "\""
      + ",\"gapRoot\":" + Hex(Root(rect.Left + 20, gap)) + ",\"gapPixel\":\"" + Pixel(rect.Left + 20, gap) + "\""
      + ",\"foreground\":" + Hex(foreground) + ",\"foregroundIsPopup\":" + (foreground == toast ? "true" : "false")
      + ",\"above\":{" + above + "}}";
  }
  static string Execute(string line) {
    var parts = line.Split(' ');
    switch (parts[0]) {
      case "input": return InputState();
      case "find": return Find(uint.Parse(parts[1]), long.Parse(parts[2]));
      case "show": return Show(parts[1], parts[2] == "1", parts[3] == "1", int.Parse(parts[4]), int.Parse(parts[5]),
        int.Parse(parts[6]), int.Parse(parts[7]));
      case "activate": return Activate(parts[1], parts[2] == "1");
      case "observe": return Observe(long.Parse(parts[1]));
      default: throw new Exception("Unknown fixture command");
    }
  }
  public static void Run() {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    ui = new Control(); ui.CreateControl(); var handle = ui.Handle;
    var reader = new Thread(() => {
      string line;
      while ((line = Console.In.ReadLine()) != null && line != "exit") {
        string reply;
        try { reply = (string)ui.Invoke(new Func<string>(() => Execute(line))); }
        catch (Exception error) { reply = "{\"error\":\"" + error.GetBaseException().Message.Replace("\"", "'") + "\"}"; }
        Console.Out.WriteLine(reply); Console.Out.Flush();
      }
      ui.BeginInvoke(new Action(Application.ExitThread));
    });
    reader.IsBackground = true;
    reader.Start();
    Console.Out.WriteLine("{\"ready\":true}"); Console.Out.Flush();
    Application.Run();
    foreach (var cover in covers.Values) cover.Close();
  }
}`;

export async function zOrderFixture() {
  const script = `$ErrorActionPreference = 'Stop'
    Add-Type -TypeDefinition $env:HUB_ZORDER_SOURCE -ReferencedAssemblies System.Windows.Forms, System.Drawing
    [ToastZOrder]::Run()`;
  // The exact child handle is the only cleanup target.
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, HUB_ZORDER_SOURCE: zOrderSource }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(child, 'close').then(([code]) => code, () => null);
  const replies = [];
  let waiting = null, buffered = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => {
    buffered += chunk;
    for (let index; (index = buffered.indexOf('\n')) >= 0; buffered = buffered.slice(index + 1)) {
      replies.push(JSON.parse(buffered.slice(0, index)));
      if (waiting) { waiting(); waiting = null; }
    }
  });
  async function reply() {
    const deadline = Date.now() + commandMs * 3;
    while (!replies.length) {
      if (child.exitCode !== null || Date.now() > deadline) {
        throw new BlockedPrerequisite('Native Z-order fixture unavailable: ' + stderr.trim().slice(0, 400));
      }
      await new Promise(resolve => { waiting = resolve; setTimeout(resolve, pollMs); });
    }
    const value = replies.shift();
    if (value.error) throw new Error('Native Z-order fixture: ' + value.error);
    return value;
  }
  await reply();
  const request = line => { child.stdin.write(line + '\n'); return reply(); };
  return {
    request,
    async close() {
      child.stdin.end('exit\n');
      const code = await Promise.race([exit, new Promise(resolve => setTimeout(() => resolve('timeout'), commandMs))]);
      if (code === 'timeout') { child.kill(); await exit; throw new Error('Native Z-order fixture did not exit'); }
    },
  };
}

export async function verifyWindowsClipboard(text, copy) {
  // Keep previous clipboard data in the STA process. Only an exact test value permits restoration.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $clipboard = [Windows.Forms.Clipboard]
    $previous = $clipboard::GetDataObject()
    [Console]::WriteLine('ready')
    $deadline = [DateTime]::UtcNow.AddMilliseconds(${commandMs})
    do {
      if ([string]::Equals($clipboard::GetText(), $env:HUB_TEST_CLIPBOARD_TEXT, [StringComparison]::Ordinal)) {
        if ($null -eq $previous -or $previous.GetFormats().Count -eq 0) { $clipboard::Clear() }
        else { $clipboard::SetDataObject($previous, $true) }
        exit 0
      }
      Start-Sleep -Milliseconds ${pollMs}
    } while ([DateTime]::UtcNow -lt $deadline)
    exit 1
  `;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, HUB_TEST_CLIPBOARD_TEXT: text }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exit = once(child, 'close').then(([code]) => code, () => null);
  const started = once(child.stdout, 'data', { signal: AbortSignal.timeout(commandMs) });
  const marker = await Promise.race([started.then(([chunk]) => chunk.toString().trim()), exit.then(() => null)]);
  if (marker !== 'ready') throw new BlockedPrerequisite('Windows clipboard observer could not snapshot clipboard');
  try { await copy(); }
  finally { assert.equal(await exit, 0, 'Expected exact Windows clipboard text and successful restoration'); }
}

async function placement(browser, monitor) {
  let result;
  await browser.waitUntil(async () => {
    if (!(await browser.getWindowHandles()).includes(toast)
      || !await command(browser, 'plugin:window|is_visible', { label: toast })) return false;
    const target = await command(browser, 'plugin:window|current_monitor', { label: toast });
    if (target?.name !== monitor.name) return false;
    const position = await command(browser, 'plugin:window|outer_position', { label: toast });
    const size = await command(browser, 'plugin:window|outer_size', { label: toast });
    const { workArea, scaleFactor } = monitor;
    const margin = Math.round(12 * scaleFactor);
    if (position.x + size.width !== workArea.position.x + workArea.size.width - margin
      || position.y + size.height !== workArea.position.y + workArea.size.height - margin) return false;
    result = { monitor: target.name, position, size, workArea, scaleFactor };
    return true;
  }, { timeout: commandMs, timeoutMsg: 'Visible toast stack did not reach the requested work area' });
  return result;
}

export async function prepareRunnerToast(browser, hub, mode, completionOnly = false) {
  let display, monitor;
  if (!completionOnly) {
    const displays = await command(browser, 'desktop_notification_displays');
    const monitors = await command(browser, 'plugin:window|available_monitors');
    display = displays.find(display => !display.primary) ?? displays.find(display => display.primary);
    assert.ok(display, 'Expected an active Windows display option');
    monitor = monitors.find(monitor => monitor.name.split('\\').at(-1) === display.name);
    assert.ok(monitor, 'Hub display option must name an active GDI desktop surface');
  }
  await hub.settings.openMenu('settings');
  await hub.dom.click('[data-menu-item="desktop-notification-settings"]');
  if (mode !== 'disabled') {
    await hub.dom.click('[data-menu-item="notification-popups"]');
    if (display) {
      await hub.wait(() => hub.dom.state(`[data-menu-item="work-display-${display.number}"]`), 'Display menu unavailable');
      await hub.dom.click(`[data-menu-item="work-display-${display.number}"]`);
    }
  }
  await hub.dom.click('.application-menu-shield');
  if (completionOnly) {
    const enabled = await browser.execute(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))
      ?.desktopWorkPopups === true);
    if (!enabled) throw new BlockedPrerequisite('Hub Settings did not enable desktop Work popups');
  }
  if (!completionOnly) assert.equal(await browser.execute(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))
    ?.notificationSounds?.workCompleted ?? null), null, 'Work sound must be Silent');
  if (mode === 'minimized') {
    await browser.minimizeWindow();
    await hub.wait(() => command(browser, 'plugin:window|is_minimized'), 'Main Hub did not minimize');
  } else if (mode === 'tray') {
    await hub.settings.edit('closeBehavior', 'tray');
    await browser.closeWindow();
    await hub.wait(async () => !await command(browser, 'plugin:window|is_visible'), 'Main Hub did not hide to tray');
  }
  assert.ok(!(await browser.getWindowHandles()).includes(toast), 'No toast window before Work');
  return { monitor, display, mode, completionOnly };
}

export async function verifyRunnerToast(browser, { monitor, display, mode, completionOnly }, completion) {
  const main = { visible: await command(browser, 'plugin:window|is_visible'),
    minimized: await command(browser, 'plugin:window|is_minimized') };
  if (!completionOnly) {
    assert.equal(main.minimized, mode === 'minimized');
    if (mode !== 'minimized') assert.equal(main.visible, mode === 'background');
  }
  if (mode === 'disabled') {
    assert.ok(!(await browser.getWindowHandles()).includes(toast), 'Disabled completion opened a toast window');
    return { main, suppressed: true };
  }
  if (completionOnly) await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(toast)
    && await command(browser, 'plugin:window|is_visible', { label: toast }),
    { timeout: commandMs, timeoutMsg: 'Desktop Work popup did not become visible' });
  const position = completionOnly ? undefined : await placement(browser, monitor);
  await browser.switchToWindow(toast);
  try {
    if (completionOnly) await browser.waitUntil(() => browser.execute((count, id) => {
      const cards = [...document.querySelectorAll('.work-toast-card:not(.dismissing)')];
      return cards.length === count && (!id || cards.some(card => card.dataset.card === id));
    }, completion.count ?? 1, completion.id ?? null),
      { timeout: commandMs, timeoutMsg: 'Visible popup did not render a Work card' });
    const cards = await browser.execute(() => [...document.querySelectorAll('.work-toast-card')].map(card => ({
      name: card.querySelector('.work-toast-name').textContent,
      heading: card.querySelector('.work-toast-heading > span:nth-child(2)').textContent,
      height: card.getBoundingClientRect().height
    })));
    assert.equal(cards.length, completion.count ?? 1, 'Expected one card for each confirmed event');
    assert.equal(cards[0].name, completion.tabName);
    if (completion.heading) assert.ok(cards.every(card => card.heading === completion.heading));
    if (completion.headings) assert.deepEqual(cards.map(card => card.heading), completion.headings);
    assert.ok(cards[0].height > 0);
    return { main, display, position, cardCount: cards.length, cardName: cards[0].name, heading: cards[0].heading, visible: true };
  } finally {
    await browser.switchToWindow('main');
  }
}

export const desktopWorkToastsCase = defineNativeCase({
  id: 'desktop-work-toast-displays',
  presentation: 'nonactivating',
  ready,
  async run(browser) {
    const monitors = await command(browser, 'plugin:window|available_monitors');
    if (monitors.length !== 2) throw new BlockedPrerequisite('This case requires two extended Windows displays');
    return { monitors, displays: await command(browser, 'desktop_notification_displays') };
  },
  async observe(browser) {
    const displays = await command(browser, 'desktop_notification_displays');
    assert.equal(displays.length, 2);
    const [primaryDisplay] = displays.filter(display => display.primary);
    assert.equal(displays.filter(display => display.primary).length, 1);
    const secondaryDisplay = displays.find(display => !display.primary);
    const primary = await command(browser, 'plugin:window|primary_monitor');
    const monitors = await command(browser, 'plugin:window|available_monitors');
    const secondary = monitors.find(monitor => monitor.name !== primary.name);
    const hubMonitor = async () => (await command(browser, 'plugin:window|current_monitor')).name;
    assert.equal(await hubMonitor(), primary.name);
    await configure(browser, secondaryDisplay.number);
    await openToasts(browser);
    const cards = [{ id: 'work', eventId: randomUUID(), title: 'Placement probe', heading: 'Task Published', marker: 'idle',
      completedAt: Date.now() }, { id: 'project', eventId: randomUUID(), title: 'Game · Settings · Partial',
      heading: 'Project Management', marker: 'attention', completedAt: Date.now() }];
    await sendCards(browser, cards);
    const shownOnSecondary = await placement(browser, secondary);
    await sendCards(browser, []);
    await browser.waitUntil(async () => !await command(browser, 'plugin:window|is_visible', { label: toast }),
      { timeout: commandMs });
    await browser.waitUntil(async () => {
      const { records } = await command(browser, 'hub_log', { request: { retentionDays: 30, event: null } });
      const dismissing = records.filter(row => row.code === 'WORK_POPUP_DISMISSING');
      return cards.every(card => dismissing.filter(row => row.target === 'event/' + card.eventId).length === 1)
        && records.some(row => row.code === 'WORK_POPUP_HIDDEN' && row.actual.startsWith('region regions/0 clipped/empty '));
    }, { timeout: commandMs });
    await sendCards(browser, cards);
    await placement(browser, secondary);
    assert.equal(secondaryDisplay.name, secondary.name.split('\\').at(-1));
    await configure(browser, primaryDisplay.number, true, 0, secondaryDisplay.name);
    await placement(browser, secondary);
    await configure(browser, primaryDisplay.number);
    const movedToPrimary = await placement(browser, primary);
    const unavailable = Math.max(...displays.map(display => display.number)) + 1;
    await configure(browser, secondaryDisplay.number);
    await placement(browser, secondary);
    await configure(browser, unavailable);
    const unavailableFallback = await placement(browser, primary);
    await configure(browser, secondaryDisplay.number, true, 0, 'DISPLAY4294967295');
    await placement(browser, primary);
    await configure(browser, unavailable, false);
    assert.equal(await command(browser, 'plugin:window|is_visible', { label: toast }), true);
    await configure(browser, unavailable, false, 1);
    assert.equal(await command(browser, 'plugin:window|is_visible', { label: toast }), false);
    await configure(browser, unavailable, true, 1);
    await browser.switchToWindow(toast);
    try {
      for (let left = -300; left < -295; left++) {
        await command(browser, 'desktop_notifications_region', {
          regions: [{ left, top: 0, right: left + 20, bottom: 20, radius: 6 }], generation: 1, entered: false,
        });
      }
    } finally {
      await browser.switchToWindow('main');
    }
    let failures;
    await browser.waitUntil(async () => {
      const history = await command(browser, 'hub_log', { request: { retentionDays: 30, event: null } });
      failures = history.records.filter(record => record.code === 'WORK_POPUP_REGION_FAILED');
      return failures.length > 0;
    }, { timeout: commandMs });
    assert.deepEqual(failures.map(({ operation, actual, target }) => ({ operation, actual, target })), [{
      operation: 'desktop-work-popup/apply-region', actual: 'All card bounds are outside the toast client area',
      target: `Display/${unavailable}/${primary.name.split('\\').at(-1)}`,
    }]);
    await browser.switchToWindow(toast);
    try {
      const region = (left) => command(browser, 'desktop_notifications_region', {
        regions: [{ left, top: 0, right: left + 20, bottom: 20, radius: 6 }], generation: 1, entered: false,
      });
      await region(0);
      await browser.switchToWindow('main');
      await browser.waitUntil(() => command(browser, 'plugin:window|is_visible', { label: toast }), { timeout: commandMs });
      await browser.switchToWindow(toast);
      await region(-300);
      await region(-301);
      // Two separately detected renderer failure streaks must both reach the Hub log.
      for (let occurrence = 0; occurrence < 2; occurrence++) {
        await command(browser, 'desktop_notifications_client_failure', { failure: 'region' });
      }
    } finally {
      await browser.switchToWindow('main');
    }
    await browser.waitUntil(async () => {
      const { records } = await command(browser, 'hub_log', { request: { retentionDays: 30, event: null } });
      return records.filter(record => record.code === 'WORK_POPUP_REGION_FAILED').length === 2
        && records.filter(record => record.code === 'WORK_POPUP_REGION_DISPATCH_FAILED').length === 2
        && ['region regions/1', 'settings-reset regions/0'].every(detail => records.some(record =>
          record.code === 'WORK_POPUP_HIDDEN' && record.actual.startsWith(detail + ' clipped/empty ')));
    }, { timeout: commandMs });
    assert.equal(await hubMonitor(), primary.name);
    return { primaryDisplay, secondaryDisplay, shownOnSecondary, movedToPrimary, unavailable, unavailableFallback,
      hubMonitor: primary.name, hiddenAfterGenerationChange: true };
  },
});

async function clickExportToast(browser, archive, folder, expected, existing) {
  const operationId = randomUUID();
  await command(browser, 'plugin:event|emit_to', {
    target: { kind: 'WebviewWindow', label: 'main' }, event: 'workload-management-result',
    payload: { method: 'export.start', operationId, outcome: 'success', archive, sourceTabName: 'Export probe' },
  });
  await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(toast),
    { timeout: commandMs, timeoutMsg: 'Hub did not open a notification window for the export result' });
  const primary = await command(browser, 'plugin:window|primary_monitor');
  await placement(browser, primary);
  await browser.switchToWindow(toast);
  try {
    const name = path.basename(archive);
    await browser.waitUntil(() => browser.execute(name => document.querySelector('.work-toast-card:not(:disabled) .work-toast-name')
      ?.textContent === name, name), { timeout: commandMs });
    await new Dom(browser).click('.work-toast-card:not(:disabled)');
    const result = await explorerSelection(folder, expected, existing);
    assert.deepEqual(result, { parent: folder, selected: expected ? [expected] : [] });
    return result;
  } finally { await browser.switchToWindow('main'); }
}

export const workloadExportToastCase = defineNativeCase({
  id: 'desktop-workload-export-click',
  presentation: 'nonactivating',
  ready,
  async run(browser) {
    await browser.execute(() => {
      const key = 'agent-runner-hub.preferences.v1';
      const preferences = JSON.parse(localStorage.getItem(key)) ?? {};
      localStorage.setItem(key, JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {}, ...preferences,
        desktopWorkPopups: true, desktopWorkActivateHub: true, desktopWorkCopyRevision: true }));
    });
    await browser.refresh();
    await ready(browser);
  },
  async observe(browser) {
    const existing = await explorerProbe(`${shellWindows}; ($views | ForEach-Object HWND) -join ','`);
    const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'hub-export-toast-'));
    const folder = path.join(root, 'export');
    const fallback = path.join(root, 'fallback');
    const archive = path.join(folder, 'Output (2).zip');
    try {
      await fs.mkdir(folder);
      await fs.mkdir(fallback);
      const zip = Buffer.alloc(22);
      zip.writeUInt32LE(0x06054b50);
      await fs.writeFile(archive, zip);
      const selected = await clickExportToast(browser, archive, folder, archive, existing);
      const parent = await clickExportToast(browser, path.join(fallback, 'Removed.zip'), fallback, '', existing);
      return { selected, parent };
    } finally {
      await browser.switchToWindow('main');
      await fs.rm(archive, { force: true });
      for (const dir of [folder, fallback, root]) await fs.rmdir(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  },
});

export const desktopWorkToastClickCase = defineNativeCase({
  id: 'desktop-work-toast-clicks',
  presentation: 'nonactivating',
  ready,
  async run() {},
  async observe(browser) {
    const revision = ' ' + randomUUID() + ' ';
    const card = { id: 'copy', title: 'Revision probe', heading: 'Task Published', marker: 'idle', completedAt: Date.now() };
    const project = { id: 'project', title: 'Game · Settings · Partial', heading: 'Project Management',
      marker: 'attention', completedAt: card.completedAt };
    await configure(browser, null);
    await openToasts(browser);
    // Exercise the real native click transport with fixture-owned callbacks. The browser tests exercise feature dispatch.
    await browser.execute(async revision => {
      const native = window.__TAURI_INTERNALS__;
      await native.invoke('plugin:event|listen', { event: 'desktop-notification-clicked',
        target: { kind: 'WebviewWindow', label: 'main' },
        handler: native.transformCallback(async ({ payload }) => {
          if (payload.intent !== 'execute') return;
          if (payload.id === 'copy') await native.invoke('plugin:clipboard-manager|write_text', { text: revision });
          if (payload.id === 'activate') {
            try {
              await native.invoke('activate_hub');
              window.toastProbeActivation = { confirmed: true };
            } catch (failure) {
              window.toastProbeActivation = failure;
            }
          }
          window.toastProbeAction = payload.id;
        }) });
    }, revision);
    await browser.minimizeWindow();
    const minimized = () => command(browser, 'plugin:window|is_minimized', { label: 'main' });
    assert.equal(await minimized(), true);
    const selector = '.work-toast-card:not(:disabled)';
    const dom = new Dom(browser);
    const primary = await command(browser, 'plugin:window|primary_monitor');
    await sendCards(browser, [card, project]);
    const position = await placement(browser, primary);
    assert.equal(await minimized(), true);
    await browser.switchToWindow(toast);
    const bounds = await browser.execute(() => [...document.querySelectorAll('.work-toast-card')].map(
      item => ({ heading: item.querySelector('.work-toast-heading > span:nth-child(2)').textContent,
        top: item.getBoundingClientRect().top, bottom: item.getBoundingClientRect().bottom })));
    assert.equal(bounds.length, 2);
    assert.equal(bounds[0].heading, 'Task Published');
    assert.equal(bounds[1].heading, 'Project Management');
    assert.ok(bounds[1].bottom < bounds[0].top, 'Project card stacks above the first Work card');
    // This WebDriver only synthesizes primary clicks. Exercise the auxclick consumer
    // and its real Tauri IPC with a DOM event, leaving physical input to host acceptance.
    assert.equal(await dom.dispatch('[data-card="copy"]', 'auxclick', { button: 1 }, 'MouseEvent'), false);
    await browser.switchToWindow('main');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.intent === 'dismiss'), {
      timeout: commandMs, timeoutMsg: 'Auxclick did not deliver a dismiss intent to the native Hub listener',
    });
    assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'copy', generation: 0, intent: 'dismiss' });
    assert.equal(await browser.execute(() => window.toastProbeAction ?? null), null);
    assert.equal(await minimized(), true);
    await browser.switchToWindow(toast);
    await verifyWindowsClipboard(revision, () => dom.click(selector));
    await browser.switchToWindow('main');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeAction === 'copy'), {
      timeout: commandMs, timeoutMsg: 'Clipboard action did not settle in the native Hub listener',
    });
    const copied = await browser.execute(() => window.toastProbeClick);
    assert.deepEqual(copied, { id: 'copy', generation: 0, intent: 'execute' });
    assert.equal(await minimized(), true);
    await sendCards(browser, [{ ...card, id: 'activate', title: 'Activate probe' }]);
    await browser.switchToWindow(toast);
    await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.work-toast-card:not(:disabled) .work-toast-name')
      && document.querySelector('.work-toast-card:not(:disabled) .work-toast-name').textContent === 'Activate probe'),
    { timeout: commandMs, timeoutMsg: 'Activation card was not rendered in the native popup' });
    await dom.click(selector);
    await browser.switchToWindow('main');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeAction === 'activate'), {
      timeout: commandMs, timeoutMsg: 'Activation action did not settle in the native Hub listener',
    });
    const activated = await browser.execute(() => window.toastProbeClick);
    assert.deepEqual(activated, { id: 'activate', generation: 0, intent: 'execute' });
    assert.equal(await minimized(), false);
    // The synthetic renderer click exercises IPC and restoration without granting
    // the fixture native mouse input or any special foreground eligibility.
    const activation = await browser.execute(() => window.toastProbeActivation);
    if (!activation.confirmed) {
      assert.match(activation.cause, /SetForegroundWindow returned/);
    }
    await configure(browser, null, false, 1);
    return { position, bounds, middleAuxclickReachedNativeTransport: true, exactWindowsClipboardReadback: true,
      remainedMinimized: true, restoredWhenEnabled: true, activation };
  },
});

async function nativeState(fixture, toastHwnd, accept, message) {
  let state;
  const deadline = Date.now() + commandMs;
  do {
    state = await fixture.request('observe ' + toastHwnd);
    if (accept(state)) return state;
    await new Promise(resolve => setTimeout(resolve, pollMs));
  } while (Date.now() < deadline);
  throw new Error(message + ': ' + JSON.stringify(state));
}

export const desktopReplacementCase = defineNativeCase({
  id: 'desktop-notification-replacement',
  presentation: 'nonactivating',
  ready,
  async run() {},
  async observe(browser, snapshot) {
    const { pid, hwnd } = await snapshot();
    const primary = await command(browser, 'plugin:window|primary_monitor');
    await configure(browser, null);
    await openToasts(browser);
    const fixture = await zOrderFixture();
    try {
      const { hwnd: popup } = await fixture.request(`find ${pid} ${hwnd}`);
      const old = { id: 'old', title: 'First', heading: 'Waiting', marker: 'attention', completedAt: Date.now() };
      const peer = { ...old, id: 'peer', title: 'Other' };
      await sendCards(browser, [old, peer]);
      const position = await placement(browser, primary);
      const hits = state => state.cardHit && state.upperHit && !state.betweenHit;
      const before = await nativeState(fixture, popup, hits, 'Initial hit regions');
      await browser.switchToWindow(toast);
      await browser.execute(() => {
        window.motion = [];
        document.addEventListener('transitionend', event => {
          if (event.propertyName === 'bottom') window.motion.push(event.elapsedTime);
        });
      });
      await browser.switchToWindow('main');
      const replacement = { ...old, promotedSlot: 'old', id: 'new', title: 'Replacement',
        heading: 'Completed', marker: 'idle', completedAt: Date.now() };
      await sendCards(browser, [peer, replacement]);
      await browser.switchToWindow(toast);
      await browser.waitUntil(() => browser.execute(() => window.motion.length >= 2), { timeout: commandMs });
      const motion = await browser.execute(() => ({
        durations: window.motion, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        cards: [...document.querySelectorAll('.work-toast-card')].map(button => ({
          id: button.dataset.card, top: button.getBoundingClientRect().top,
        })),
      }));
      assert.deepEqual(motion.cards.map(card => card.id), ['peer', 'new']);
      assert.equal(motion.cards[0].top - motion.cards[1].top, 98);
      if (!motion.reduced) assert.ok(motion.durations.every(seconds => Math.abs(seconds - 0.2) < 0.05));
      const after = await nativeState(fixture, popup, hits, 'Replacement hit regions');
      assert.equal(after.noactivate && after.topmost && !after.foregroundIsPopup, true);
      assert.equal(after.foreground, before.foreground);
      assert.deepEqual(after.rect, before.rect);
      await new Dom(browser).click('[data-card="new"]');
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.id === 'new'), { timeout: commandMs });
      const click = await browser.execute(() => window.toastProbeClick);
      assert.deepEqual(click, { id: 'new', intent: 'execute', generation: 0 });
      await sendCards(browser, [{ ...peer, waiting: 1 }, replacement], { cardId: 'new' });
      await browser.switchToWindow(toast);
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('[data-card="peer"].waiting')),
        { timeout: commandMs });
      await new Dom(browser).click('[data-card="peer"]');
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.id === 'peer'), { timeout: commandMs });
      const cancellation = await browser.execute(() => window.toastProbeClick);
      assert.deepEqual(cancellation, { id: 'peer', intent: 'cancel_reservation', generation: 0 });
      assert.deepEqual(await placement(browser, primary), position);
      return { position, before, after, motion, click, cancellation };
    } finally {
      await fixture.close();
      await browser.switchToWindow('main');
      await configure(browser, null, false, 1);
    }
  },
});
export const desktopWorkToastZOrderCase = defineNativeCase({
  id: 'desktop-work-toast-zorder',
  presentation: 'nonactivating',
  ready,
  async run() {},
  async observe(browser, snapshot) {
    const { pid, hwnd: main } = await snapshot();
    const card = (id, title) => ({ id, title, heading: 'Task Published', marker: 'idle', completedAt: Date.now() });
    await configure(browser, null);
    await openToasts(browser);
    const fixture = await zOrderFixture();
    try {
      const { hwnd: toastHwnd } = await fixture.request(`find ${pid} ${main}`);
      const hidden = await fixture.request('observe ' + toastHwnd);
      assert.equal(hidden.visible, false, 'Popup must stay hidden before cards');
      const [left, top, right, bottom] = hidden.rect;
      const area = `${left - 40} ${top + Math.round((bottom - top) / 2)} ${right + 40} ${bottom + 20}`;
      // The card pixel must differ from the fixture window composited just beside the popup.
      const covered = (state, name) => state.visible && state.cardHit && state.above[name] === true
        && state.cardPixel !== state.besidePixel;
      const unchanged = (state, previous) => assert.equal(state.foreground, previous, 'Popup display changed the foreground window');
      const steps = {};

      // An ordinary application window overlaps the popup area and is active before the first card.
      const ordinary = await fixture.request(`show ordinary 0 1 ${area}`);
      let foreground = (await fixture.request('observe ' + toastHwnd)).foreground;
      await sendCards(browser, [card('first', 'Initial display')]);
      steps.initial = await nativeState(fixture, toastHwnd, state => covered(state, 'ordinary'),
        'Initial popup display was not above the active application window');
      unchanged(steps.initial, foreground);
      assert.deepEqual(steps.initial.rect, hidden.rect, 'Popup geometry changed');

      // Switching between ordinary application windows must not obscure the displayed popup.
      const other = await fixture.request(`show switch 0 1 ${area}`);
      const back = await fixture.request('activate ordinary 1');
      steps.switched = await nativeState(fixture, toastHwnd, state => covered(state, 'ordinary') && state.above.switch === true,
        'Application switching obscured the popup');
      steps.activation = { ordinary: ordinary.foreground, switch: other.foreground, back: back.foreground };

      // A topmost-band application window placed above the visible popup, then another card arrives.
      await fixture.request(`show topmost 1 0 ${area}`);
      steps.competitor = await fixture.request('observe ' + toastHwnd);
      assert.equal(steps.competitor.above.topmost, false, 'Fixture topmost window did not cover the popup');
      foreground = steps.competitor.foreground;
      await sendCards(browser, [card('first', 'Initial display'), card('second', 'Added card')]);
      steps.added = await nativeState(fixture, toastHwnd, state => covered(state, 'topmost'),
        'Added card did not restore topmost ordering for the visible popup');
      unchanged(steps.added, foreground);
      assert.deepEqual(steps.added.rect, hidden.rect, 'Added card changed popup geometry');

      // A legacy settings payload with delivery off must not hide or invalidate this generation.
      await configure(browser, null, false);
      steps.retained = await fixture.request('observe ' + toastHwnd);
      assert.ok(covered(steps.retained, 'topmost'));
      unchanged(steps.retained, foreground);
      const pair = [card('first', 'Initial display'), card('second', 'Added card')];
      await sendCards(browser, pair, { cardId: 'first' });
      await browser.switchToWindow(toast);
      await browser.waitUntil(() => browser.execute(() =>
        document.querySelector('.processing:disabled')?.innerText.includes('Processing') &&
        !!document.querySelector('[data-card="second"]:enabled')), { timeout: commandMs });
      const dom = new Dom(browser);
      await dom.click('[data-card="second"]');
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.id === 'second'), { timeout: commandMs });
      assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'second', generation: 0, intent: 'execute' });
      await sendCards(browser, [pair[0], { ...pair[1], waiting: 1 }], { cardId: 'first' });
      await browser.switchToWindow(toast);
      await browser.waitUntil(() => browser.execute(() =>
        document.querySelector('.waiting')?.innerText.includes('Waiting #1')), { timeout: commandMs });
      steps.reserved = await fixture.request('observe ' + toastHwnd);
      unchanged(steps.reserved, foreground);
      assert.equal(await dom.dispatch('.waiting', 'auxclick', { button: 1 }, 'MouseEvent'), false);
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.intent === 'dismiss'), { timeout: commandMs });
      assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'second', generation: 0, intent: 'dismiss' });
      steps.canceled = await fixture.request('observe ' + toastHwnd);
      unchanged(steps.canceled, foreground);

      // A DOM right-click near the upper card's bottom puts the menu across the native gap.
      await browser.execute(() => { window.toastProbeClick = null; });
      await sendCards(browser, pair);
      await browser.switchToWindow(toast);
      await browser.waitUntil(() => browser.execute(() => !document.querySelector('.processing')), { timeout: commandMs });
      const height = await browser.execute(() => innerHeight);
      assert.equal(await dom.dispatch('[data-card="second"]', 'contextmenu',
        { button: 2, clientX: 100, clientY: height - 103 }, 'MouseEvent'), false);
      await browser.waitUntil(() => browser.execute(() =>
        document.querySelector('[role=menuitem]')?.innerText === 'Close'), { timeout: commandMs });
      steps.menu = await nativeState(fixture, toastHwnd, state => state.betweenHit && covered(state, 'topmost'),
        'Menu did not cover the native gap');
      unchanged(steps.menu, foreground);
      await dom.click('[role=menuitem]');
      steps.closed = await nativeState(fixture, toastHwnd, state => !state.betweenHit && covered(state, 'topmost'),
        'Closing left a menu hit region');
      unchanged(steps.closed, foreground);
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => window.toastProbeClick?.id === 'second'), { timeout: commandMs });
      assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'second', generation: 0, intent: 'dismiss' });

      // Hide, let the competitor take the top of the band again, then reuse the same window.
      await sendCards(browser, []);
      await nativeState(fixture, toastHwnd, state => !state.visible, 'Popup did not hide without cards');
      await configure(browser, null);
      await fixture.request('activate topmost 0');
      foreground = (await fixture.request('observe ' + toastHwnd)).foreground;
      await sendCards(browser, [card('third', 'Shown again')]);
      steps.reshown = await nativeState(fixture, toastHwnd, state => covered(state, 'topmost') && state.above.ordinary === true,
        'Reused popup was not above application windows');
      unchanged(steps.reshown, foreground);
      assert.deepEqual(steps.reshown.rect, hidden.rect, 'Reshown popup changed geometry');

      for (const [name, state] of Object.entries(steps)) {
        if (!state.rect) continue;
        assert.equal(state.foregroundIsPopup, false, `Popup became foreground at ${name}`);
        assert.equal(state.noactivate, true, `Popup lost WS_EX_NOACTIVATE at ${name}`);
        assert.equal(state.toolwindow, true, `Popup lost WS_EX_TOOLWINDOW at ${name}`);
        if (name !== 'competitor') {
          assert.equal(state.topmost, true, `Popup lost WS_EX_TOPMOST at ${name}`);
          assert.notEqual(state.gapRoot, toastHwnd, `Gap above the cards captured input at ${name}`);
        }
      }
      return { toastHwnd, rect: hidden.rect, ...steps };
    } finally {
      await fixture.close();
      await configure(browser, null, false, 1);
    }
  },
});
