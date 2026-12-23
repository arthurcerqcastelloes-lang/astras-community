$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$parameters = $env:ASTRAS_NATIVE_DATA | ConvertFrom-Json
$noReparse = [System.IO.FileAttributes]::ReparsePoint

$roots = [ordered]@{
    'desktop' = [Environment]::GetFolderPath('DesktopDirectory')
    'public-desktop' = [Environment]::GetFolderPath('CommonDesktopDirectory')
    'start-menu' = [Environment]::GetFolderPath('StartMenu')
    'common-start-menu' = [Environment]::GetFolderPath('CommonStartMenu')
}
$fixed = @{}
foreach ($drive in [System.IO.DriveInfo]::GetDrives()) {
    if ($drive.DriveType -eq [System.IO.DriveType]::Fixed) { $fixed[$drive.Name] = $true }
}

function Get-LocalItem([string] $Path, [bool] $Directory) {
    if ($Path -notmatch '^[a-z]:\\[^<>:"|?*]+$' -or $Path.IndexOfAny([char[]] (0..31)) -ge 0) { return }
    try {
        $full = [System.IO.Path]::GetFullPath($Path)
        $drive = [System.IO.Path]::GetPathRoot($full)
        if (-not $fixed.ContainsKey($drive)) { return }
        $item = Get-Item -LiteralPath $full -Force
        if (($item -is [System.IO.DirectoryInfo]) -ne $Directory) { return }
        $current = $item
        while ($null -ne $current) {
            if ($current.Attributes -band $noReparse) { return }
            if ($current -is [System.IO.DirectoryInfo]) { $current = $current.Parent }
            else { $current = $current.Directory }
        }
        $item
    } catch { return }
}

function Get-SafeShortcut([string] $Source, [string] $Filename, $Handler) {
    $root = $roots[$Source]
    if (-not $root) { return }
    $folder = Get-LocalItem $root $true
    if (-not $folder) { return }
    $link = Get-LocalItem $Filename $false
    if (-not $link -or $link.Extension -ne '.lnk' -or $link.Length -gt 65536 -or $link.Length -lt 76) { return }
    $prefix = $folder.FullName.TrimEnd('\') + '\'
    if (-not $link.FullName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return }
    if ($Source -in @('desktop','public-desktop') -and
        -not $link.DirectoryName.Equals($folder.FullName, [StringComparison]::OrdinalIgnoreCase)) { return }
    try {
        $handle = $Handler.CreateShortcut($link.FullName)
        try {
            if (-not [string]::IsNullOrWhiteSpace([string] $handle.Arguments)) { return }
            $targetPath = [string] $handle.TargetPath
        } finally {
            if ($handle) { [void] [Runtime.InteropServices.Marshal]::ReleaseComObject($handle) }
        }
        $target = Get-LocalItem $targetPath $false
        if (-not $target -or $target.Extension -ne '.exe' -or $target.Length -lt 64) { return }
        $stream = [IO.File]::Open($target.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read,
            [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
        try {
            if ($stream.ReadByte() -ne 0x4D -or $stream.ReadByte() -ne 0x5A) { return }
        } finally { $stream.Dispose() }
        [pscustomobject]@{
            name = $link.BaseName
            source = $Source
            shortcut = $link.FullName
            target = $target.FullName
        }
    } catch { return }
}

function Find-Shortcuts($Handler) {
    $found = [System.Collections.Generic.List[object]]::new()
    foreach ($source in $roots.Keys) {
        if ($found.Count -ge 512) { break }
        $root = Get-LocalItem $roots[$source] $true
        if (-not $root) { continue }
        $queue = [System.Collections.Generic.Queue[object]]::new()
        $queue.Enqueue(@{ Item = $root; Depth = 0 })
        $maximumDepth = if ($source -in @('desktop','public-desktop')) { 0 } else { 5 }
        $remaining = 160
        $visited = 0
        while ($queue.Count -gt 0 -and $remaining -gt 0 -and $visited -lt 160 -and $found.Count -lt 512) {
            $parent = $queue.Dequeue()
            $visited++
            try {
                if ($maximumDepth -gt $parent.Depth) {
                    foreach ($folder in $parent.Item.EnumerateDirectories()) {
                        if ($queue.Count -ge 160) { break }
                        if (-not ($folder.Attributes -band $noReparse)) {
                            $queue.Enqueue(@{ Item = $folder; Depth = $parent.Depth + 1 })
                        }
                    }
                }
                foreach ($file in $parent.Item.EnumerateFiles('*.lnk')) {
                    if ($remaining -le 0 -or $found.Count -ge 512) { break }
                    $remaining--
                    $link = Get-SafeShortcut $source $file.FullName $Handler
                    if ($link) { $found.Add($link) }
                }
            } catch { continue }
        }
    }
    [pscustomobject]@{ shortcuts = @($found.ToArray()) }
}

$handler = New-Object -ComObject WScript.Shell
try {
    $result = switch ($env:ASTRAS_NATIVE_ACTION) {
        'shortcuts-catalog' { Find-Shortcuts $handler }
        'shortcuts-verify' { Get-SafeShortcut ([string] $parameters.source) ([string] $parameters.shortcut) $handler }
        default { throw 'Ação de atalhos desconhecida.' }
    }
} finally {
    [void] [Runtime.InteropServices.Marshal]::ReleaseComObject($handler)
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
