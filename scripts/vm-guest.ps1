# Only for a disposable Windows desktop. Preserve the installation for inspection.
param([string]$Version)
$ErrorActionPreference = 'Stop'
if (!$env:VMTEST_INPUT -or [Diagnostics.Process]::GetCurrentProcess().SessionId -le 0) { throw 'Guest desktop required' }
. "$env:VMTEST_INPUT\native-test.ps1"
$setup = Get-Item -LiteralPath "$env:VMTEST_INPUT\BittyNote-$Version-win-Setup.exe"
if ($setup.VersionInfo.ProductName -cne 'Bitty Note' -or $setup.VersionInfo.ProductVersion -cne $Version) {
    throw 'Unexpected installer identity'
}
$installDir = Join-Path $env:LOCALAPPDATA 'BittyNote'
if ((Test-Path -LiteralPath $installDir) -or (Get-Process -Name 'Bitty-Note' -ErrorAction SilentlyContinue)) {
    throw 'Clean installation requires a fresh guest. Existing installation or process left intact.'
}
$installer = Start-Process -FilePath $setup.FullName -ArgumentList '--silent' -WindowStyle Hidden -PassThru
if (!$installer.WaitForExit(90000)) { throw 'Installer still running. Inspect the guest before continuing.' }
if ($installer.ExitCode -ne 0) { throw "Installer exited with $($installer.ExitCode)" }
$exe = Get-Item -LiteralPath "$installDir\current\Bitty-Note.exe"
$fixture = New-BittyFixture -RestoreNote -UniqueTitle -Language zh-CN
$process = $null
try {
    $process = Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName -WindowStyle Hidden -PassThru
    $handle = Wait-BittyWindow $process $fixture
    if (!$handle -or !$process.Responding) { throw 'Restored note unavailable' }
    $note = Join-Path $fixture.Notes "$($fixture.Title).md"
    if (![IO.File]::ReadAllText($note).Contains('1. [x] Alpha')) { throw 'Unexpected fixture contents' }
    [pscustomobject]@{ version = $Version; installed = $true; noteWindow = $true; language = 'zh-CN' }
} finally {
    Close-BittyFixture $fixture $process
    if ($process -and !$process.HasExited) { throw 'Test process still running' }
}
& "$env:VMTEST_INPUT\test-cli-e2e.ps1" -CliPath "$installDir\current\bitty-note-cli.exe" -FixtureScript "$env:VMTEST_INPUT\native-test.ps1"
