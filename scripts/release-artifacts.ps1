# Shared by local packaging and CI. This file does not contact a release service.
function Get-GitHubAssetNames {
    param([Parameter(Mandatory)] [string]$Version)
    @(
        "BittyNote-$Version-win-Setup.exe",
        "BittyNote-$Version-full.nupkg",
        'BittyNote-win-Portable.zip',
        'releases.win.json',
        'assets.win.json',
        'RELEASES'
    )
}

function Assert-AppArchive {
    param(
        [Parameter(Mandatory)] [string]$Path,
        [Parameter(Mandatory)] [string]$AppRoot
    )
    # Running the executable during packaging can create a browser profile
    # beside it. Inspect the finished archive before rotating or uploading it.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -match '(^|[\\/])([^\\/]*\.WebView2|EBWebView)([\\/]|$)') {
                throw "WebView2 data found in $Path. Rebuild from a clean output directory."
            }
        }
        foreach ($file in @('Bitty-Note.exe', 'bitty-note-cli.exe', '_internal/dist/web/index.html')) {
            $entry = $zip.GetEntry("$AppRoot/$file")
            if (!$entry -or !$entry.Length) { throw "Missing or empty $file in $Path." }
        }
    } finally { $zip.Dispose() }
}

function Assert-GitHubArtifacts {
    param(
        [Parameter(Mandatory)] [string]$Directory,
        [Parameter(Mandatory)] [string]$Version
    )
    $names = @(Get-GitHubAssetNames -Version $Version)
    $items = @(Get-ChildItem -LiteralPath $Directory -Force)
    if ($items.Count -ne $names.Count) {
        throw "Expected exactly $($names.Count) GitHub artifacts in $Directory."
    }
    foreach ($item in $items) {
        if ($item.Name -cnotin $names -or $item.PSIsContainer -or !$item.Length -or
            ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unexpected, empty or linked artifact: $($item.Name)"
        }
    }
    $index = Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $Directory 'assets.win.json') | ConvertFrom-Json
    $expected = @{ Installer = $names[0]; Full = $names[1]; Portable = $names[2] }
    if (@($index).Count -ne $expected.Count) { throw 'Unexpected assets.win.json entry count.' }
    foreach ($key in $expected.Keys) {
        $match = @($index | Where-Object Type -eq $key)
        if ($match.Count -ne 1 -or $match[0].RelativeFileName -cne $expected[$key]) {
            throw "Unexpected $key entry in assets.win.json."
        }
    }
    $feed = Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $Directory 'releases.win.json') | ConvertFrom-Json
    $asset = @($feed.Assets)
    $full = Get-Item -LiteralPath (Join-Path $Directory $names[1])
    $packageHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $full.FullName).Hash
    if ($asset.Count -ne 1 -or $asset[0].Version -cne $Version -or $asset[0].Type -ne 'Full' -or
        $asset[0].PackageId -cne 'BittyNote' -or $asset[0].FileName -cne $full.Name -or
        $asset[0].Size -ne $full.Length -or
        $asset[0].SHA256 -ne $packageHash) {
        throw 'releases.win.json does not match the expected full package, version, size or SHA-256.'
    }
    $legacy = (Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $Directory 'RELEASES')).Trim()
    $sha1 = (Get-FileHash -Algorithm SHA1 -LiteralPath $full.FullName).Hash
    if ($legacy -ne "$sha1 $($full.Name) $($full.Length)") { throw 'RELEASES does not match the full package.' }
    Assert-AppArchive -Path $full.FullName -AppRoot 'lib/app'
    Assert-AppArchive -Path (Join-Path $Directory $names[2]) -AppRoot 'current'

    # Our pinned Velopack build appends the full package to the unsigned setup.
    # Validate the payload without starting an installer or loading a user profile.
    $setup = Get-Item -LiteralPath (Join-Path $Directory $names[0])
    $info = $setup.VersionInfo
    if ($setup.Length -le $full.Length -or $info.ProductName -cne 'Bitty Note' -or
        $info.ProductVersion -cne $Version) {
        throw 'Setup is missing the expected product, version or payload.'
    }
    $stream = $setup.OpenRead()
    try {
        [void]$stream.Seek(-$full.Length, [IO.SeekOrigin]::End)
        if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $packageHash) {
            throw 'Setup does not contain the verified full package.'
        }
    } finally { $stream.Dispose() }
}

function Get-ArtifactVersionFolder {
    param([Parameter(Mandatory)] [string]$Directory)
    $versions = @(Get-ChildItem -LiteralPath $Directory -File | ForEach-Object {
        if ($_.Name -match '^Bitty(?:Note)?-(\d+\.\d+\.\d+)(?:\.0)?-(?:full\.nupkg|x64\.msix|win-Setup\.exe)$') {
            "v$($Matches[1])"
        }
    } | Sort-Object -Unique)
    if ($versions.Count -eq 1) { return $versions[0] }
    if ($versions.Count -gt 1) { return 'mixed' }
    return 'unversioned'
}

function Get-ReleaseSubfolder {
    param([Parameter(Mandatory)] [string]$Parent, [Parameter(Mandatory)] [string]$Name)
    if ($Name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { throw "Unsafe folder name: $Name" }
    $parentPath = (Resolve-Path -LiteralPath $Parent).ProviderPath
    $path = [IO.Path]::GetFullPath((Join-Path $parentPath $Name))
    if ([IO.Path]::GetDirectoryName($path) -ne $parentPath) { throw "Unsafe folder path: $path" }
    if (Test-Path -LiteralPath $path) {
        $item = Get-Item -Force -LiteralPath $path
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Expected a real directory: $path"
        }
    }
    return $path
}

function New-PackageStagingDirectory {
    $root = Get-ReleaseSubfolder -Parent (Split-Path -Parent $PSScriptRoot) -Name 'release'
    [void][IO.Directory]::CreateDirectory($root)
    $path = Get-ReleaseSubfolder -Parent $root -Name "staging-$([guid]::NewGuid().ToString('N'))"
    return (New-Item -ItemType Directory -Path $path).FullName
}

function Complete-LocalPackage {
    param(
        [Parameter(Mandatory)] [ValidateSet('github','store')] [string]$Channel,
        [Parameter(Mandatory)] [string]$Staging
    )
    # Move complete, verified output only. A failed build leaves the current package intact.
    $root = Get-ReleaseSubfolder -Parent (Split-Path -Parent $PSScriptRoot) -Name 'release'
    $leaf = Split-Path -Leaf $Staging
    if ($leaf -notmatch '^staging-[0-9a-f]{32}$' -or
        (Get-ReleaseSubfolder -Parent $root -Name $leaf) -ne (Resolve-Path -LiteralPath $Staging).ProviderPath) {
        throw "Unexpected package staging directory: $Staging"
    }
    $current = Get-ReleaseSubfolder -Parent $root -Name $Channel
    $previous = $null
    if (Test-Path -LiteralPath $current) {
        $archive = Get-ReleaseSubfolder -Parent $root -Name 'archive'
        [void][IO.Directory]::CreateDirectory($archive)
        $dest = Get-ReleaseSubfolder -Parent $archive -Name (Get-ArtifactVersionFolder -Directory $current)
        [void][IO.Directory]::CreateDirectory($dest)
        $previous = Get-ReleaseSubfolder -Parent $dest -Name "$Channel-$(Get-Date -Format 'yyyyMMdd-HHmmssfff')"
        if (Test-Path -LiteralPath $previous) { throw "Archive already exists: $previous" }
        Move-Item -LiteralPath $current -Destination $previous -ErrorAction Stop
    }
    try {
        Move-Item -LiteralPath $Staging -Destination $current -ErrorAction Stop
    } catch {
        if ($previous -and !(Test-Path -LiteralPath $current)) {
            Move-Item -LiteralPath $previous -Destination $current -ErrorAction Stop
        }
        throw
    }
    return $current
}
