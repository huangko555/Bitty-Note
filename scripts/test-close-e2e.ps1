param(
    [string]$ExecutablePath = ''
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$defaultExe = Join-Path $projectRoot 'dist\Bitty-Note\Bitty-Note.exe'
$exePath = if ($ExecutablePath) { $ExecutablePath } else { $defaultExe }
if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    throw "Packaged executable was not found: $exePath"
}

. (Join-Path $PSScriptRoot 'native-test.ps1')
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$process = $null
$fixture = New-BittyFixture
try {
    $process = Start-Process -FilePath $exePath -WorkingDirectory (Split-Path -Parent $exePath) -WindowStyle Hidden -PassThru
    $handle = Wait-BittyWindow $process $fixture -HomeTitle 'Bitty'
    $rootElement = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
    $close = Find-BittyControl -Root $rootElement -Id 'window-close-button' -Name 'Close'
    Invoke-BittyControl $close
    if (-not $process.WaitForExit(5000)) {
        throw 'A single click on the close button did not close the app.'
    }
    if ($process.ExitCode -ne 0) {
        throw "The app returned an unexpected exit code: $($process.ExitCode)"
    }
    Write-Host 'PASS: One close-button click closed the app.'
}
finally {
    Close-BittyFixture $fixture $process
}
