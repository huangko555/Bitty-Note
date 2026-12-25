[CmdletBinding()]
param(
    [string]$Driver = "$HOME\plugins\vm-testing\skills\vm-testing\scripts\vm-test.ps1",
    [string]$ArtifactDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'release\github'),
    [switch]$CheckInput
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\release-artifacts.ps1"
$root = Split-Path -Parent $PSScriptRoot
$versionLine = Select-String -LiteralPath "$root\backend\desktop_notes\__init__.py" -Pattern '^__version__ = "(\d+\.\d+\.\d+)"$'
$version = $versionLine.Matches.Groups[1].Value
Assert-GitHubArtifacts -Directory $ArtifactDirectory -Version $version
$setup = Join-Path $ArtifactDirectory "BittyNote-$version-win-Setup.exe"
if (!(& $Driver -Action Start | ConvertFrom-Json).ready) { throw 'Guest not ready' }
if ($CheckInput) { & $Driver -Action CheckInput }
& $Driver -Action DesktopScript -Source "$PSScriptRoot\vm-guest.ps1" -Files @(
    $setup, "$PSScriptRoot\native-test.ps1", "$PSScriptRoot\test-cli-e2e.ps1"
) -Arguments @($version) -TimeoutSec 360
