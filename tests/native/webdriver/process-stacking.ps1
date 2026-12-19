param([int]$HubPid, [long]$MainHwnd, [int]$Pinned, [int]$Minimized = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Core -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public class StackingPeer : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint relation);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder title, int count);
    [DllImport("user32.dll")] static extern uint GetWindowLongW(IntPtr window, int index);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    delegate bool Visit(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int key, out int value, int size);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int w, int h, uint flags);

    public long Verify(uint hub, IntPtr peer, bool pinned, bool minimized) {
        var target = FindTarget(hub);
        if (minimized) {
            if (!IsIconic(target) || Topmost(target) != pinned) throw new Exception("Incorrect minimized state");
            return target.ToInt64();
        }
        // Background processes may only rise above their own peers. Challenge a
        // pin with an independent Form. For unpin require the Hub's ordinary main
        // root to move from below the target to above it in the same process.
        using (var challenger = new StackingPeer()) {
            return Challenge(hub, target, pinned ? challenger : null, peer, pinned);
        }
    }

    long Challenge(uint hub, IntPtr target, StackingPeer challenger, IntPtr main, bool pinned) {
        Text = "Stacking witness";
        Width = 180;
        Height = 80;
        Show();
        if (challenger != null) {
            challenger.Width = Width;
            challenger.Height = Height;
            challenger.Show();
        }
        var peer = pinned ? challenger.Handle : main;
        var owner = pinned ? (uint)System.Diagnostics.Process.GetCurrentProcess().Id : hub;
        CheckPeer(owner, peer, target);
        // Keep the witness in the same reachable range even when foreground
        // restrictions put a new process ahead of both ordinary Hub roots.
        if (!pinned) MovePeer(Handle, new IntPtr(1));
        MovePeer(peer, new IntPtr(1)); // HWND_BOTTOM
        int initialTarget, initialPeer, initialWitness;
        Positions(target, peer, Handle, out initialTarget, out initialPeer, out initialWitness);
        if (initialPeer <= initialWitness || initialPeer <= initialTarget)
            throw new Exception("Peer did not start below witness and target");
        CheckPeer(owner, peer, target);
        MovePeer(peer, IntPtr.Zero); // HWND_TOP without activation
        int consecutive = 0;
        string last = "";
        for (int attempt = 0; attempt < 20; attempt++) {
            Application.DoEvents();
            System.Threading.Thread.Sleep(50);
            if (FindTarget(hub) != target) throw new Exception("Target changed during observation");
            CheckVisible(target);
            CheckPeer(owner, peer, target);
            CheckVisible(Handle);
            if (Topmost(Handle)) throw new Exception("Unexpected topmost witness");
            int t, p, c;
            Positions(target, peer, Handle, out t, out p, out c);
            last = String.Format("target={0} peer={1} witness={2} style=0x{3:X}/0x{4:X} hwnd={5}",
                t, p, c, GetWindowLongW(target,-20), GetWindowLongW(peer,-20), target);
            bool good = p < c && (t < p) == pinned && Topmost(target) == pinned;
            consecutive = good ? consecutive + 1 : 0;
            if (!good) Console.Error.WriteLine(last);
            if (consecutive == 3) {
                Console.Error.WriteLine(last);
                return target.ToInt64();
            }
        }
        throw new Exception("Stacking failed pinned=" + pinned + " " + last);
    }

    static IntPtr FindTarget(uint hub) {
        IntPtr target = IntPtr.Zero;
        int matches = 0;
        EnumWindows(delegate(IntPtr w, IntPtr ignored) {
            uint owner;
            GetWindowThreadProcessId(w, out owner);
            if (owner != hub) return true;
            var title = new StringBuilder(128);
            GetWindowText(w, title, title.Capacity);
            if (title.ToString() == "Process Management" || title.ToString() == "\uD504\uB85C\uC138\uC2A4 \uAD00\uB9AC") {
                target = w;
                matches++;
            }
            return true;
        }, IntPtr.Zero);
        if (matches != 1 || GetWindow(target, 4) != IntPtr.Zero) throw new Exception("Ambiguous process window");
        return target;
    }

    static bool Topmost(IntPtr w) { return (GetWindowLongW(w, -20) & 8) != 0; }

    static void Positions(IntPtr target, IntPtr peer, IntPtr witness, out int t, out int p, out int c) {
        t = p = c = -1;
        var seen = new System.Collections.Generic.HashSet<IntPtr>();
        for (var w = GetTopWindow(IntPtr.Zero); w != IntPtr.Zero; w = GetWindow(w, 2)) {
            if (!seen.Add(w) || seen.Count > 10000) break;
            if (w == target) t = seen.Count;
            if (w == peer) p = seen.Count;
            if (w == witness) c = seen.Count;
            if (t > 0 && p > 0 && c > 0) return;
        }
        throw new Exception("Incomplete native Z-order observation");
    }

    static void CheckVisible(IntPtr w) {
        int cloaked;
        if (!IsWindowVisible(w) || IsIconic(w) ||
            DwmGetWindowAttribute(w, 14, out cloaked, 4) != 0 || cloaked != 0)
            throw new Exception("Window not visible on this desktop: " + w);
    }

    static void CheckPeer(uint hub, IntPtr peer, IntPtr target) {
        uint pid;
        if (peer == target || GetWindowThreadProcessId(peer, out pid) == 0 || pid != hub ||
            GetWindow(peer, 4) != IntPtr.Zero || Topmost(peer)) throw new Exception("Invalid Hub peer");
        CheckVisible(peer);
    }

    static void MovePeer(IntPtr peer, IntPtr order) {
        if (!SetWindowPos(peer, order, 0, 0, 0, 0, 0x213))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
}
"@
$witness = [StackingPeer]::new()
try { $witness.Verify($HubPid, [IntPtr]$MainHwnd, [bool]$Pinned, [bool]$Minimized) }
finally { $witness.Dispose() }
