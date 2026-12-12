# Preview by default. Never delete build output, source files or user data.
[CmdletBinding()]
param([switch]$Apply)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-artifacts.ps1')
$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath
$prefix = $root + [IO.Path]::DirectorySeparatorChar
$batch = Get-Date -Format 'yyyyMMdd-HHmmssfff'
$plan = [Collections.Generic.List[object]]::new()

function Resolve-LocalArtifactPath([string]$Relative) {
    if ($Relative -notmatch '^(?:build|dist|tmp|release)[\\/]|^\.vite-preview(?:\.err)?\.log$' -or
        $Relative -match '(^|[\\/])\.\.([\\/]|$)') { throw "Unexpected artifact path: $Relative" }
    $full = [IO.Path]::GetFullPath((Join-Path $root $Relative))
    if (!$full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Outside project: $full" }
    for ($cursor = $full; $cursor -ne $root; $cursor = [IO.Path]::GetDirectoryName($cursor)) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked path: $cursor" }
        }
    }
    return $full
}

function Add-ArtifactMove([IO.FileSystemInfo]$Item, [string]$Folder) {
    $from = $Item.FullName.Substring($prefix.Length)
    $to = Join-Path $Folder $Item.Name
    $source = Resolve-LocalArtifactPath $from
    $destination = Resolve-LocalArtifactPath $to
    if (Test-Path -LiteralPath $destination) { throw "Archive entry already exists: $to" }
    $size = $null
    try {
        if ($Item.PSIsContainer) {
            $size = (Get-ChildItem -LiteralPath $source -File -Recurse -Force -ErrorAction Stop |
                Measure-Object -Property Length -Sum).Sum
        } else { $size = $Item.Length }
    } catch [UnauthorizedAccessException] {
        # An older pytest run can leave unreadable children. Do not alter their permissions.
        Write-Warning "Size unavailable: $from"
    }
    $plan.Add([pscustomobject]@{ Source = $from; Destination = $to; Bytes = $size; Status = 'planned' })
}

function Get-LocalEntries([string]$Folder) {
    $directory = Resolve-LocalArtifactPath "$Folder\."
    if (Test-Path -LiteralPath $directory) { Get-ChildItem -LiteralPath $directory -Force }
}

foreach ($folder in @('release', 'release\archive', 'release\trial')) {
    foreach ($entry in (Get-LocalEntries $folder)) {
        $name = $entry.Name
        if ($folder -eq 'release\archive' -and $name -notmatch '^(github|store)-') { continue }
        if ($folder -eq 'release\trial' -and $name -notlike 'archive-before-*') { continue }
        if ($name -in @('github','store','trial','archive','current')) { continue }
        if ($entry.PSIsContainer) {
            if ($folder -eq 'release' -and $name -notmatch '^(?:archive-|(?:store|github)-archive-|velopack|store-exe|store-test|local-|ci-|candidate-)') {
                continue
            }
            $null = Resolve-LocalArtifactPath $entry.FullName.Substring($prefix.Length)
            $version = Get-ArtifactVersionFolder -Directory $entry.FullName
            if ($name -match '^(?:archive-invalid|archive-pre|candidate-|ci-|local-|store-test|store-exe)' -or
                $folder -eq 'release\trial') { $version = 'review' }
        } elseif ($name -match '^(?:Bitty-?Note|release[-_]notes|publication|publish-validation|SHA256SUMS|store-|validation|verification|vm-).*\.(?:zip|md|json|txt|png|jpg)$') {
            $version = if ($name -match '(?<!\d)(\d+\.\d+\.\d+)(?!\d)') { "v$($Matches[1])" } else { 'review' }
        } else { continue }
        Add-ArtifactMove $entry "release\archive\$version"
    }
}

# Restrict this to recognisable experiments. Leave current build roots alone.
foreach ($folder in @('build','dist','tmp')) {
    foreach ($entry in (Get-LocalEntries $folder)) {
        $name = $entry.Name
        # A checkout or linked worktree may have a disposable-looking name.
        if ($entry.PSIsContainer -and (Test-Path -LiteralPath (Join-Path $entry.FullName '.git'))) { continue }
        $group = if ($name -match '^pytest-') { 'tests' }
        elseif ($folder -eq 'dist' -and $name -match '^(?:Bitty-Note-.+-fix|input-fix|upgrade-|\u5c0f\u8bb0\u4e00\u4e0b$)') { 'dist' }
        elseif ($folder -eq 'build' -and $name -match '^(?:bitty-.+-fix|icon-assets-check|input-fix|msix-assets-check|msix-validation|upgrade-|window-enum-|checkbox-|local-vite|folded-list-|task-checkbox-|vm-|SmileySans-)') { 'build' }
        elseif ($folder -eq 'tmp' -and $name -match '^(?:build-temp-|compact-layout-build|frontend-copy-|github-rate-|imagegen$|input-flicker|installer-|multiwindow-vitest|publish-|release-validation|app-icon-outline-|dev-server|privacy-scan-|release-.+-commit|repro-copy-)') { 'experiments' }
        else { continue }
        Add-ArtifactMove $entry "tmp\archive\$batch\$group\$folder"
    }
}
foreach ($name in @('.vite-preview.log', '.vite-preview.err.log')) {
    $source = Resolve-LocalArtifactPath $name
    if (Test-Path -LiteralPath $source) { Add-ArtifactMove (Get-Item -LiteralPath $source -Force) "tmp\archive\$batch\logs" }
}

$size = [math]::Round(($plan | Measure-Object -Property Bytes -Sum).Sum / 1MB, 1)
Write-Host "Planned: $($plan.Count) entries, $size MiB measured. No deletion. Space reclaimed: 0 MiB."
if (!$Apply -or !$plan.Count) { $plan; return }

$log = Resolve-LocalArtifactPath "tmp\manifests\organize-$batch.csv"
[void][IO.Directory]::CreateDirectory((Split-Path -Parent $log))
Write-Host "Move log: $log"
foreach ($move in $plan) {
    try {
        $source = Resolve-LocalArtifactPath $move.Source
        $destination = Resolve-LocalArtifactPath $move.Destination
        if (Test-Path -LiteralPath $destination) { throw "Target exists: $destination" }
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $destination))
        Move-Item -LiteralPath $source -Destination $destination -ErrorAction Stop
        $move.Status = 'moved'
    } catch {
        $move.Status = 'skipped'
        Write-Warning "$($move.Source): $_"
    }
    $move | Export-Csv -NoTypeInformation -LiteralPath $log -Append -Encoding UTF8
}
$plan | Group-Object Status | Select-Object Name, Count
