$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$parameters = $env:ASTRAS_NATIVE_DATA | ConvertFrom-Json

function Read-RegistryItems([string[]] $Paths) {
    foreach ($candidate in $Paths) {
        if (Test-Path -LiteralPath $candidate) {
            Get-ChildItem -LiteralPath $candidate -ErrorAction SilentlyContinue |
                Get-ItemProperty -ErrorAction SilentlyContinue
        }
    }
}

function Get-DesktopData {
    $disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |
        Select-Object DeviceID, VolumeName, Size, FreeSpace)
    $adapters = @(Get-CimInstance Win32_VideoController |
        Select-Object Name, AdapterRAM, DriverVersion)
    $battery = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue |
        Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus
    [pscustomobject]@{ disks = $disks; adapters = $adapters; battery = $battery }
}

function Get-GameData {
    $steam = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
    $gog = @(Read-RegistryItems @('HKLM:\SOFTWARE\WOW6432Node\GOG.com\Games',
        'HKLM:\SOFTWARE\GOG.com\Games') |
        Select-Object gameID, gameName, path, exe, executable)
    $ubisoft = @(Read-RegistryItems @('HKLM:\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs',
        'HKLM:\SOFTWARE\Ubisoft\Launcher\Installs') |
        Select-Object PSChildName, InstallDir, DisplayName)
    $uninstall = @(Read-RegistryItems @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall') |
        Where-Object { $_.Publisher -match 'Blizzard|Battle\.net|Electronic Arts|Ubisoft' } |
        Select-Object DisplayName, Publisher, InstallLocation, DisplayIcon, PSChildName)
    $xbox = @(Get-StartApps -ErrorAction SilentlyContinue | Select-Object Name, AppID)
    $volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |
        Select-Object -ExpandProperty DeviceID)
    [pscustomobject]@{ steam = $steam; gog = $gog; ubisoft = $ubisoft; uninstall = $uninstall; xbox = $xbox; volumes = $volumes }
}

function Get-GameProcesses {
    $steam = @(Read-RegistryItems @('HKCU:\Software\Valve\Steam\Apps') |
        Where-Object { $_.Running -eq 1 } | Select-Object -ExpandProperty PSChildName)
    $processes = @(Get-Process -ErrorAction SilentlyContinue |
        Where-Object { $_.Path } | Select-Object -ExpandProperty Path -Unique)
    [pscustomobject]@{ steam = $steam; processes = $processes }
}

function Get-Diagnostics {
    $events = @(Get-WinEvent -FilterHashtable @{
        LogName = @('System', 'Application')
        Level = @(1, 2)
        StartTime = (Get-Date).AddDays(-7)
    } -MaxEvents 30 -ErrorAction SilentlyContinue | ForEach-Object {
        $message = $_.Message
        if ($message -and $message.Length -gt 1200) { $message = $message.Substring(0, 1200) }
        [pscustomobject]@{
            time = $_.TimeCreated.ToString('o'); source = $_.ProviderName; id = $_.Id
            level = $_.LevelDisplayName; message = $message
        }
    })
    $startups = @(Get-CimInstance Win32_StartupCommand -ErrorAction SilentlyContinue |
        Select-Object Name, Command, Location)
    $processes = @(Get-Process -ErrorAction SilentlyContinue |
        Sort-Object WorkingSet64 -Descending | Select-Object -First 30 Id, Name, CPU, WorkingSet64)
    [pscustomobject]@{ events = $events; startups = $startups; processes = $processes }
}

function Get-NetworkData {
    $interfaces = @(Get-NetIPConfiguration -ErrorAction SilentlyContinue | ForEach-Object {
        [pscustomobject]@{
            name = $_.InterfaceAlias
            ipv4 = @($_.IPv4Address | ForEach-Object { $_.IPAddress })
            ipv6 = @($_.IPv6Address | ForEach-Object { $_.IPAddress })
            gateway = @($_.IPv4DefaultGateway | ForEach-Object { $_.NextHop })
            dns = @($_.DNSServer | ForEach-Object { $_.ServerAddresses })
        }
    })
    [pscustomobject]@{ interfaces = $interfaces }
}

function Add-User32 {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AstrasDesktop
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SystemParametersInfo(int action, int param, string value, int flags);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool LockWorkStation();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string className, string windowName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string windowName);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    private delegate bool EnumWindowsProc(IntPtr window, IntPtr arg);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr arg);

    public static bool ShowDesktopIcons(bool visible)
    {
        var shellView = FindWindowEx(FindWindow("Progman", null), IntPtr.Zero, "SHELLDLL_DefView", null);
        if (shellView == IntPtr.Zero)
        {
            EnumWindows(delegate(IntPtr window, IntPtr arg) {
                shellView = FindWindowEx(window, IntPtr.Zero, "SHELLDLL_DefView", null);
                return shellView == IntPtr.Zero;
            }, IntPtr.Zero);
        }
        if (shellView == IntPtr.Zero) return false;
        var icons = FindWindowEx(shellView, IntPtr.Zero, "SysListView32", null);
        if (icons == IntPtr.Zero) return false;
        ShowWindow(icons, visible ? 5 : 0);
        return true;
    }
}
'@
}

function Add-CoreAudio {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class AstrasAudio
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int flow, int state, out IntPtr devices);
        void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        void Activate(ref Guid iid, uint context, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        void RegisterControlChangeNotify(IntPtr notify);
        void UnregisterControlChangeNotify(IntPtr notify);
        void GetChannelCount(out uint count);
        void SetMasterVolumeLevel(float level, IntPtr context);
        void SetMasterVolumeLevelScalar(float level, IntPtr context);
        void GetMasterVolumeLevel(out float level);
        void GetMasterVolumeLevelScalar(out float level);
        void SetChannelVolumeLevel(uint channel, float level, IntPtr context);
        void SetChannelVolumeLevelScalar(uint channel, float level, IntPtr context);
        void GetChannelVolumeLevel(uint channel, out float level);
        void GetChannelVolumeLevelScalar(uint channel, out float level);
        void SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, IntPtr context);
        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
    }

    public sealed class Status
    {
        public int value { get; set; }
        public bool muted { get; set; }
    }

    public static Status Update(string operation, int value)
    {
        var enumerator = (IMMDeviceEnumerator) new MMDeviceEnumerator();
        IMMDevice device = null;
        object instance = null;
        try
        {
            enumerator.GetDefaultAudioEndpoint(0, 1, out device);
            var iid = typeof(IAudioEndpointVolume).GUID;
            device.Activate(ref iid, 23, IntPtr.Zero, out instance);
            var endpoint = (IAudioEndpointVolume) instance;
            float current;
            bool muted;
            endpoint.GetMasterVolumeLevelScalar(out current);
            endpoint.GetMute(out muted);

            if (operation == "set")
                endpoint.SetMasterVolumeLevelScalar(value / 100f, IntPtr.Zero);
            if (operation == "up" || operation == "down")
            {
                var delta = operation == "up" ? 0.05f : -0.05f;
                endpoint.SetMasterVolumeLevelScalar(Math.Min(1f, Math.Max(0f, current + delta)), IntPtr.Zero);
            }
            if (operation == "mute")
                endpoint.SetMute(!muted, IntPtr.Zero);

            endpoint.GetMasterVolumeLevelScalar(out current);
            endpoint.GetMute(out muted);
            return new Status { value = (int) Math.Round(current * 100), muted = muted };
        }
        finally
        {
            if (instance != null) Marshal.ReleaseComObject(instance);
            if (device != null) Marshal.ReleaseComObject(device);
            Marshal.ReleaseComObject(enumerator);
        }
    }
}
'@
}

$result = switch ($env:ASTRAS_NATIVE_ACTION) {
    'desktop' { Get-DesktopData }
    'game-catalog' { Get-GameData }
    'game-processes' { Get-GameProcesses }
    'diagnostics' { Get-Diagnostics }
    'network' { Get-NetworkData }
    'audio' {
        Add-CoreAudio
        [AstrasAudio]::Update([string] $parameters.operation, [int] $parameters.value)
    }
    'arrange' {
        $shell = New-Object -ComObject Shell.Application
        switch ($parameters.mode) {
            'vertical' { $shell.TileVertically() }
            'horizontal' { $shell.TileHorizontally() }
            'cascade' { $shell.CascadeWindows() }
            'showDesktop' { $shell.ToggleDesktop() }
            default { throw 'Modo de janela inválido.' }
        }
        [pscustomobject]@{ ok = $true }
    }
    'wallpaper-read' {
        $path = (Get-ItemProperty -LiteralPath 'HKCU:\Control Panel\Desktop' -Name WallPaper -ErrorAction SilentlyContinue).WallPaper
        [pscustomobject]@{ path = [string] $path }
    }
    'wallpaper-set' {
        Add-User32
        if (-not [AstrasDesktop]::SystemParametersInfo(20, 0, [string] $parameters.path, 3)) {
            throw 'O Windows recusou a alteração do papel de parede.'
        }
        [pscustomobject]@{ ok = $true }
    }
    'desktop-icons' {
        Add-User32
        if (-not [AstrasDesktop]::ShowDesktopIcons([bool] $parameters.visible)) {
            throw 'Não foi possível localizar a área de trabalho do Explorer.'
        }
        [pscustomobject]@{ visible = [bool] $parameters.visible }
    }
    'lock' {
        Add-User32
        if (-not [AstrasDesktop]::LockWorkStation()) { throw 'O Windows recusou o bloqueio da sessão.' }
        [pscustomobject]@{ ok = $true }
    }
    default { throw 'Ação nativa desconhecida.' }
}

ConvertTo-Json -InputObject $result -Depth 7 -Compress
