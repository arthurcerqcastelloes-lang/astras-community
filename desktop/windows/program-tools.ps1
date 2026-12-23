$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$parameters = $env:ASTRAS_NATIVE_DATA | ConvertFrom-Json

Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

public static class AstrasPrograms
{
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsHungAppWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr GetShellWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetDesktopWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder value, int capacity);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder value, int capacity);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder value, ref uint capacity);

    [DllImport("advapi32.dll")]
    private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

    [DllImport("advapi32.dll")]
    private static extern bool GetTokenInformation(IntPtr token, int infoClass, out int value, uint length, out uint actual);

    private static bool IsSameUnelevatedUser(IntPtr process)
    {
        IntPtr token;
        if (!OpenProcessToken(process, 8, out token)) return false;
        try
        {
            int elevated;
            uint actual;
            if (!GetTokenInformation(token, 20, out elevated, sizeof(int), out actual) || elevated != 0) return false;
            using (var current = WindowsIdentity.GetCurrent())
            using (var target = new WindowsIdentity(token))
            {
                return current.User != null && current.User.Equals(target.User);
            }
        }
        catch { return false; }
        finally { CloseHandle(token); }
    }

    private static bool SameWindow(IntPtr window, uint processId, uint thread, string started,
        string className, string title, uint ownerPid)
    {
        if (window == IntPtr.Zero || !IsWindowVisible(window) || window == GetShellWindow() ||
            window == GetDesktopWindow() || processId == 0 || processId == ownerPid) return false;
        uint actual;
        if (GetWindowThreadProcessId(window, out actual) != thread || actual != processId) return false;
        var name = new StringBuilder(256);
        if (GetClassName(window, name, name.Capacity) == 0 || name.ToString() != className) return false;
        var caption = new StringBuilder(501);
        if (GetWindowText(window, caption, caption.Capacity) == 0 || caption.ToString().Trim() != title) return false;
        try
        {
            using (var process = Process.GetProcessById((int) processId))
            {
                return process.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture) == started;
            }
        }
        catch { return false; }
    }

    private static bool IsExplorerWindow(string className)
    {
        return className == "CabinetWClass" || className == "ExploreWClass";
    }

    private static bool IsProtected(string executable, string className)
    {
        var name = Path.GetFileName(executable).ToLowerInvariant();
        if (name == "explorer.exe") return !IsExplorerWindow(className);
        return name == "applicationframehost.exe" || name == "consent.exe" || name == "csrss.exe" ||
            name == "dwm.exe" || name == "fontdrvhost.exe" || name == "lockapp.exe" || name == "lsass.exe" ||
            name == "runtimebroker.exe" || name == "searchhost.exe" || name == "searchui.exe" ||
            name == "services.exe" || name == "shellexperiencehost.exe" || name == "smss.exe" ||
            name == "startmenuexperiencehost.exe" || name == "svchost.exe" || name == "systemsettings.exe" ||
            name == "taskmgr.exe" || name == "textinputhost.exe" || name == "userinit.exe" ||
            name == "wininit.exe" || name == "winlogon.exe";
    }

    private static bool IsWindowsApp(string executable, string className)
    {
        var comparison = StringComparison.OrdinalIgnoreCase;
        var windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (String.IsNullOrEmpty(windows)) return false;
        if (executable.Equals(Path.Combine(windows, "explorer.exe"), comparison)) return IsExplorerWindow(className);
        if (executable.Equals(Path.Combine(windows, "notepad.exe"), comparison)) return true;
        var classic = Path.GetFileName(executable).ToLowerInvariant();
        if (classic == "notepad.exe" || classic == "calc.exe" || classic == "mspaint.exe")
            if (executable.Equals(Path.Combine(windows, "System32", classic), comparison) ||
                executable.Equals(Path.Combine(windows, "SysWOW64", classic), comparison)) return true;

        var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        if (String.IsNullOrEmpty(programFiles)) return false;
        var storeRoot = Path.Combine(programFiles, "WindowsApps") + Path.DirectorySeparatorChar;
        if (!executable.StartsWith(storeRoot, comparison)) return false;
        var package = executable.Substring(storeRoot.Length);
        return Regex.IsMatch(package,
            @"^(Microsoft\.WindowsNotepad_[0-9.]+_(x64|x86|arm64)__8wekyb3d8bbwe\\Notepad\\Notepad\.exe|" +
            @"Microsoft\.Paint_[0-9.]+_(x64|x86|arm64)__8wekyb3d8bbwe\\PaintApp\\mspaint\.exe|" +
            @"Microsoft\.WindowsCalculator_[0-9.]+_(x64|x86|arm64)__8wekyb3d8bbwe\\CalculatorApp\.exe)$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }

    public static string Validate(string identifier, uint processId, uint thread, string started,
        string className, string title, uint ownerPid, bool close)
    {
        long handle;
        if (!long.TryParse(identifier, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out handle) ||
            thread == 0) return "unavailable";
        var window = new IntPtr(handle);
        if (!SameWindow(window, processId, thread, started, className, title, ownerPid)) return "unavailable";
        var process = OpenProcess(0x1000, false, processId);
        if (process == IntPtr.Zero) return "ineligible";
        try
        {
            var path = new StringBuilder(32768);
            var capacity = (uint) path.Capacity;
            if (!QueryFullProcessImageName(process, 0, path, ref capacity) || !IsSameUnelevatedUser(process))
                return "ineligible";
            var executable = path.ToString();
            if (!SameWindow(window, processId, thread, started, className, title, ownerPid)) return "unavailable";
            if (!close) return !IsHungAppWindow(window) && IsWindowsApp(executable, className) ? "ok" : "ineligible";
            if (IsProtected(executable, className)) return "ineligible";
            const uint closeMessage = 0x0010;
            return PostMessage(window, closeMessage, IntPtr.Zero, IntPtr.Zero) ? "ok" : "refused";
        }
        finally { CloseHandle(process); }
    }
}
'@

function Read-Structure([IntPtr] $Window, [uint32] $TargetProcess) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($Window)
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $roles = @('Button','CheckBox','ComboBox','DataGrid','Document','Edit','Group','List','Menu',
        'MenuBar','MenuItem','Pane','ProgressBar','RadioButton','ScrollBar','Separator','Slider',
        'Spinner','SplitButton','StatusBar','Tab','TabItem','ToolBar','Tree','Window')
    $skipDescendants = @('DataGrid','DataItem','Document','Edit','Hyperlink','List','ListItem',
        'Text','Tree','TreeItem')
    $controlType = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
    $processId = [System.Windows.Automation.AutomationElement]::ProcessIdProperty
    $isPassword = [System.Windows.Automation.AutomationElement]::IsPasswordProperty
    $structure = [System.Collections.Generic.List[object]]::new()
    $queue = [System.Collections.Generic.Stack[object]]::new()
    $queue.Push(@{ element = $root; depth = 0; root = $true })
    $visits = 0
    $truncated = $false
    while ($queue.Count -gt 0 -and $visits -lt 160 -and $structure.Count -lt 100) {
        $node = $queue.Pop()
        $element = $node.element
        $visits++
        try {
            if (-not $node.root) {
                $sibling = $walker.GetNextSibling($element)
                if ($sibling) { $queue.Push(@{ element = $sibling; depth = $node.depth; root = $false }) }
            }
            $owner = $element.GetCurrentPropertyValue($processId, $true)
            if ($owner -isnot [int] -or $owner -ne $TargetProcess) { continue }
            if ($element.GetCurrentPropertyValue($isPassword, $true) -eq $true) { continue }
            $kind = $element.GetCurrentPropertyValue($controlType, $true)
            $role = [string] $kind.ProgrammaticName -replace '^ControlType\.', ''
            if ($role -in $roles) { $structure.Add([pscustomobject]@{ role = $role; depth = $node.depth }) }
            if ($role -in $skipDescendants) { continue }
            if ($node.depth -ge 5) { $truncated = $true; continue }
            $child = $walker.GetFirstChild($element)
            if ($child) { $queue.Push(@{ element = $child; depth = ($node.depth + 1); root = $false }) }
        } catch { $truncated = $true }
    }
    [pscustomobject]@{ ok = $true; structure = @($structure.ToArray()); truncated = ($truncated -or $queue.Count -gt 0) }
}

$action = $env:ASTRAS_NATIVE_ACTION
if ($action -notin @('programs-close', 'programs-inspect')) { throw 'Operação de programa desconhecida.' }
$close = $action -eq 'programs-close'
$status = [AstrasPrograms]::Validate([string] $parameters.handle, [uint32] $parameters.pid,
    [uint32] $parameters.thread, [string] $parameters.started, [string] $parameters.className,
    [string] $parameters.title, [uint32] $parameters.ownerPid, $close)

if ($status -eq 'ok' -and -not $close) {
    $handle = [IntPtr] [Convert]::ToInt64([string] $parameters.handle, 16)
    $result = Read-Structure $handle ([uint32] $parameters.pid)
} else {
    $result = [pscustomobject]@{ ok = ($status -eq 'ok'); error = $status }
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
