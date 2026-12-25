# Exercise local packaging against a disposable project tree. No git, gh or network calls.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-artifacts.ps1')
$project = Split-Path -Parent $PSScriptRoot
$testRoot = Get-ReleaseSubfolder -Parent $project -Name 'tmp'
[void][IO.Directory]::CreateDirectory($testRoot)
$fixture = Get-ReleaseSubfolder -Parent $testRoot -Name "package-check-$([guid]::NewGuid().ToString('N'))"
$tools = (New-Item -ItemType Directory -Path (Join-Path $fixture 'scripts') -Force).FullName
$helper = Join-Path $tools 'release-artifacts.ps1'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'release-artifacts.ps1') -Destination $helper
. $helper

function Assert-Rejected([scriptblock]$Operation) {
    try { & $Operation } catch { return }
    throw 'The invalid package was accepted.'
}

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
function New-TestArchive([string]$Path, [string[]]$Names) {
    $zip = [IO.Compression.ZipFile]::Open($Path, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $Names) {
            $stream = $zip.CreateEntry($name).Open()
            try { $stream.WriteByte(42) } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
}

$clean = Join-Path $fixture 'clean.msix'
$files = @('Bitty-Note/Bitty-Note.exe', 'Bitty-Note/_internal/dist/web/index.html', 'Bitty-Note/bitty-note-cli.exe')
$missingCli = Join-Path $fixture 'missing-cli.msix'
New-TestArchive $missingCli $files[0..1]
Assert-Rejected { Assert-AppArchive -Path $missingCli -AppRoot 'Bitty-Note' }
New-TestArchive $clean $files
Assert-AppArchive -Path $clean -AppRoot 'Bitty-Note'
$dirty = Join-Path $fixture 'dirty.msix'
New-TestArchive $dirty ($files + 'Bitty-Note/Bitty-Note.exe.WebView2/EBWebView/Default/Cookies')
Assert-Rejected { Assert-AppArchive -Path $dirty -AppRoot 'Bitty-Note' }
Assert-Rejected { Assert-AppArchive -Path $clean -AppRoot 'current' }
$incomplete = Join-Path $fixture 'incomplete.zip'
New-TestArchive $incomplete @('current/Bitty-Note.exe')
Assert-Rejected { Assert-AppArchive -Path $incomplete -AppRoot 'current' }

$stage = New-PackageStagingDirectory
if ((Split-Path -Parent $stage) -ne (Join-Path $fixture 'release')) {
    throw 'The test staging path escaped the isolated fixture.'
}
$first = 'BittyNote-0.1.0.0-x64.msix'
$second = 'BittyNote-0.2.0.0-x64.msix'
[IO.File]::WriteAllText((Join-Path $stage $first), 'old')
$current = Complete-LocalPackage -Channel store -Staging $stage
$stage = New-PackageStagingDirectory
[IO.File]::WriteAllText((Join-Path $stage $second), 'new')
Assert-Rejected { Complete-LocalPackage -Channel store -Staging $current }
if ([IO.File]::ReadAllText((Join-Path $current $first)) -cne 'old') { throw 'Lost current package.' }
$current = Complete-LocalPackage -Channel store -Staging $stage
$archived = @(Get-ChildItem -LiteralPath (Join-Path $fixture 'release\archive\v0.1.0') -Directory)
if ($archived.Count -ne 1 -or [IO.File]::ReadAllText((Join-Path $archived[0].FullName $first)) -cne 'old' -or
    [IO.File]::ReadAllText((Join-Path $current $second)) -cne 'new') {
    throw 'Package rotation changed the current or archived data.'
}

$stage = New-PackageStagingDirectory
$version = '0.2.0'
$names = @(Get-GitHubAssetNames $version)
$types = @('Installer', 'Full', 'Portable')
$items = foreach ($i in 0..2) {
    $path = Join-Path $stage $names[$i]
    if ($i -eq 0) {
        [IO.File]::WriteAllText($path, $types[$i])
    } else {
        $prefix = if ($i -eq 1) { 'lib/app' } else { 'current' }
        New-TestArchive $path @("$prefix/Bitty-Note.exe", "$prefix/bitty-note-cli.exe", "$prefix/_internal/dist/web/index.html")
    }
    @{ Type = $types[$i]; RelativeFileName = $names[$i] }
}
$items | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'assets.win.json') -Encoding UTF8
$file = Get-Item -LiteralPath (Join-Path $stage $names[1])
$hash = (Get-FileHash -Algorithm SHA1 -LiteralPath $file.FullName).Hash
"$hash $($file.Name) $($file.Length)" | Set-Content -LiteralPath (Join-Path $stage 'RELEASES') -Encoding UTF8
$feed = @{ Assets = @(@{
    Version = $version; PackageId = 'BittyNote'; Type = 'Full'; FileName = $file.Name
    Size = $file.Length; SHA256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash
}) }
$feed | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage 'releases.win.json') -Encoding UTF8
# A text placeholder with the right file name is not a usable setup program.
Assert-Rejected { Assert-GitHubArtifacts -Directory $stage -Version $version }
$setup = Join-Path $stage $names[0]
# Use the Windows compiler for version resources. PowerShell 7 Add-Type omits them.
$header = Join-Path $fixture 'metadata.dll'
$metadata = Join-Path $fixture 'metadata.cs'
@'
using System.Reflection;
[assembly: AssemblyProduct("Bitty Note")]
[assembly: AssemblyInformationalVersion("0.2.0")]
public sealed class PackageMetadata {}
'@ | Set-Content -LiteralPath $metadata -Encoding UTF8
& (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe') /nologo /target:library "/out:$header" $metadata
if ($LASTEXITCODE -ne 0) { throw 'Failed to create the Windows version resource fixture.' }
$fixtureBytes = [IO.File]::ReadAllBytes($header) + [IO.File]::ReadAllBytes($file.FullName)
[IO.File]::WriteAllBytes($setup, $fixtureBytes)
Assert-GitHubArtifacts -Directory $stage -Version $version
$wrongPayload = $fixtureBytes.Clone()
$wrongPayload[-1] = $wrongPayload[-1] -bxor 1
[IO.File]::WriteAllBytes($setup, $wrongPayload)
Assert-Rejected { Assert-GitHubArtifacts -Directory $stage -Version $version }
[IO.File]::WriteAllBytes($setup, $fixtureBytes)
Assert-Rejected { Assert-GitHubArtifacts -Directory $stage -Version '0.1.0' }
$original = [IO.File]::ReadAllBytes($file.FullName)
$damaged = $original.Clone()
$damaged[10] = $damaged[10] -bxor 1
[IO.File]::WriteAllBytes($file.FullName, $damaged)
Assert-Rejected { Assert-GitHubArtifacts -Directory $stage -Version $version }
[IO.File]::WriteAllBytes($file.FullName, $original)
Assert-GitHubArtifacts -Directory $stage -Version $version
[IO.File]::WriteAllText((Join-Path $stage 'unexpected.txt'), 'extra')
Assert-Rejected { Assert-GitHubArtifacts -Directory $stage -Version $version }
Write-Host 'PASS: isolated rotation, staging guard, WebView2 exclusion, payload, version, checksum and exact file set.'
