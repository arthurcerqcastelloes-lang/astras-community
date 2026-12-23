$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$parameters = $env:ASTRAS_NATIVE_DATA | ConvertFrom-Json

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

public static class AstrasWindowActions
{
    private delegate bool EnumWindowsProc(IntPtr window, IntPtr argument);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr argument);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsHungAppWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr window, uint command);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr window, int index);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder text, int maximumLength);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder text, int maximumLength);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr window, int command);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

    public sealed class WindowEntry
    {
        public string handle { get; set; }
        public uint pid { get; set; }
        public uint thread { get; set; }
        public string started { get; set; }
        public string title { get; set; }
        public string className { get; set; }
        public string app { get; set; }
        public string status { get; set; }
        public bool hung { get; set; }
    }

    private static WindowEntry Describe(IntPtr window, uint ownerPid)
    {
        if (window == IntPtr.Zero || !IsWindowVisible(window)) return null;
        uint pid;
        var tid = GetWindowThreadProcessId(window, out pid);
        if (pid == 0 || tid == 0 || pid == ownerPid) return null;
        var exStyle = GetWindowLong(window, -20);
        const int toolWindow = 0x80;
        const int appWindow = 0x40000;
        const uint ownerWindow = 4;
        if ((exStyle & appWindow) == 0 &&
            ((exStyle & toolWindow) != 0 || GetWindow(window, ownerWindow) != IntPtr.Zero)) return null;
        int cloaked;
        if (DwmGetWindowAttribute(window, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return null;
        var className = new StringBuilder(256);
        if (GetClassName(window, className, className.Capacity) == 0) return null;
        var kind = className.ToString();
        if (kind == "Shell_TrayWnd" || kind == "Shell_SecondaryTrayWnd" ||
            kind == "Progman" || kind == "WorkerW") return null;
        var caption = new StringBuilder(501);
        if (GetWindowText(window, caption, caption.Capacity) == 0 ||
            String.IsNullOrWhiteSpace(caption.ToString())) return null;

        try
        {
            using (var process = Process.GetProcessById((int) pid))
            {
                return new WindowEntry
                {
                    handle = window.ToInt64().ToString("x", CultureInfo.InvariantCulture),
                    pid = pid,
                    thread = tid,
                    started = process.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture),
                    title = caption.ToString(),
                    className = kind,
                    app = process.ProcessName,
                    hung = IsHungAppWindow(window),
                    status = IsIconic(window) ? "minimized" : IsZoomed(window) ? "maximized" : "normal"
                };
            }
        }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
        catch (Win32Exception) { return null; }
    }

    public static WindowEntry[] List(uint ownerPid)
    {
        var windows = new List<WindowEntry>();
        EnumWindows(delegate(IntPtr window, IntPtr argument) {
            var candidate = Describe(window, ownerPid);
            if (candidate != null) windows.Add(candidate);
            return windows.Count < 160;
        }, IntPtr.Zero);
        return windows.ToArray();
    }

    public static string Control(string inputHandle, uint pid, uint tid, string started,
        string className, uint ownerPid, string operation)
    {
        long rawHandle;
        if (!long.TryParse(inputHandle, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out rawHandle))
            return "unavailable";
        var window = new IntPtr(rawHandle);
        var resolved = Describe(window, ownerPid);
        if (resolved == null || resolved.pid != pid || resolved.thread != tid ||
            resolved.started != started || resolved.className != className) return "unavailable";
        const int minimize = 6;
        const int maximize = 3;
        const int restore = 9;
        switch (operation)
        {
            case "focus":
                if (IsIconic(window) && !ShowWindowAsync(window, restore)) return "refused";
                return GetForegroundWindow() == window || SetForegroundWindow(window) ? "ok" : "foreground";
            case "minimize":
                if (resolved.status == "minimized") return "ok";
                return ShowWindowAsync(window, minimize) ? "ok" : "refused";
            case "maximize":
                if (resolved.status == "maximized") return "ok";
                return ShowWindowAsync(window, maximize) ? "ok" : "refused";
            case "restore":
                if (resolved.status == "normal") return "ok";
                return ShowWindowAsync(window, restore) ? "ok" : "refused";
            default:
                return "refused";
        }
    }
}
'@

$result = switch ($env:ASTRAS_NATIVE_ACTION) {
    'windows-catalog' { [pscustomobject]@{ windows = @([AstrasWindowActions]::List([uint32] $parameters.ownerPid)) } }
    'windows-control' {
        $status = [AstrasWindowActions]::Control([string] $parameters.handle, [uint32] $parameters.pid,
            [uint32] $parameters.thread, [string] $parameters.started, [string] $parameters.className,
            [uint32] $parameters.ownerPid, [string] $parameters.operation)
        [pscustomobject]@{ ok = ($status -eq 'ok'); error = $status }
    }
    default { throw 'Ação de janelas desconhecida.' }
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
