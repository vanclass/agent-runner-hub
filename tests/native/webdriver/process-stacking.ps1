param([int]$HubPid, [int]$Pinned)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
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
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after,
        int x, int y, int w, int h, uint flags);

    public long Verify(uint hub, bool pinned) {
        Text = "Stacking check";
        Width = 180;
        Height = 80;
        Show();
        var zero = IntPtr.Zero;
        // Raise our ordinary window without taking focus.
        if (!SetWindowPos(Handle, zero, 0, 0, 0, 0, 0x13)) throw new Exception("Cannot raise peer");
        // Allow Windows to settle stacking after the peer is shown or the target restored.
        for (int attempt = 0; attempt < 20; attempt++) {
            Application.DoEvents();
            System.Threading.Thread.Sleep(50);
            long result = CheckOrder(hub, pinned, attempt == 19);
            if (result != 0) return result;
        }
        throw new Exception("Stacking did not settle");
    }

    long CheckOrder(uint hub, bool pinned, bool final) {
        var zero = IntPtr.Zero;
        bool seenPeer = false;
        for (var w = GetTopWindow(zero); w != zero; w = GetWindow(w, 2)) {
            if (w == Handle) seenPeer = true;
            uint owner;
            GetWindowThreadProcessId(w, out owner);
            if (owner != hub) continue;
            var title = new StringBuilder(128);
            GetWindowText(w, title, title.Capacity);
            if (title.ToString() != "Process Management") continue;
            if (!IsWindowVisible(w) || IsIconic(w)) throw new Exception("Process window not restored");
            if (!final && seenPeer == pinned) return 0;
            if (seenPeer == pinned || ((GetWindowLongW(w, -20) & 8) != 0) != pinned)
                throw new Exception(String.Format("Unexpected order pinned={0} peerAbove={1} styles={2:X}/{3:X} hwnd={4}",
                    pinned, seenPeer, GetWindowLongW(w,-20), GetWindowLongW(Handle,-20), w));
            return w.ToInt64();
        }
        throw new Exception("No owned process window");
    }
}
"@
$peer = [StackingPeer]::new()
try { $peer.Verify($HubPid, [bool]$Pinned) }
finally { $peer.Dispose() }
