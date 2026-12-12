param(
    [string]$ExecutablePath = ''
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
if (!$ExecutablePath) {
    # Exercise the real WebView2 controls in-process, including transient menus.
    & (Join-Path $projectRoot '.venv\Scripts\python.exe') -B (Join-Path $PSScriptRoot 'test-note-workflow-e2e.py')
    if ($LASTEXITCODE -ne 0) { throw 'The native note workflow failed.' }
    return
}
$exePath = $ExecutablePath
if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    throw "Application entry point was not found: $exePath"
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class NativeMultiWindowTest {
    public delegate bool EnumWindowsProc(IntPtr handle, IntPtr parameter);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")]
    public static extern int GetWindowTextLengthW(IntPtr handle);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextW(IntPtr handle, StringBuilder title, int length);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam);

    public static IntPtr[] VisibleWindows(int processId) {
        var result = new List<IntPtr>();
        EnumWindows((handle, parameter) => {
            uint owner;
            GetWindowThreadProcessId(handle, out owner);
            if (owner == processId && IsWindowVisible(handle)) result.Add(handle);
            return true;
        }, IntPtr.Zero);
        return result.ToArray();
    }

    public static string Title(IntPtr handle) {
        var length = GetWindowTextLengthW(handle);
        var title = new StringBuilder(length + 1);
        GetWindowTextW(handle, title, title.Capacity);
        return title.ToString();
    }
}
'@
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

. (Join-Path $PSScriptRoot 'native-test.ps1')

function Get-FixtureWindows {
    return @([NativeMultiWindowTest]::VisibleWindows($process.Id) | Where-Object {
        [NativeMultiWindowTest]::Title($_)
    })
}

function Wait-FixtureWindow {
    param([string]$Title, [int]$Count, [int]$Timeout = 62)
    $deadline = [DateTime]::UtcNow.AddSeconds($Timeout)
    do {
        Start-Sleep -Milliseconds 100
        $process.Refresh()
        if ($process.HasExited) { throw "Window test process exited: $($process.ExitCode). See $stderrPath" }
        $handles = @(Get-FixtureWindows)
        $matched = @($handles | Where-Object { [NativeMultiWindowTest]::Title($_) -eq $Title })
        if ($handles.Count -eq $Count -and $matched.Count -eq 1) { return $matched[0] }
    } while ([DateTime]::UtcNow -lt $deadline)
    $titles = @($handles | ForEach-Object { [NativeMultiWindowTest]::Title($_) })
    throw "Expected $Count windows including '$Title'. Found: $($titles -join ', '). See $stderrPath"
}

function Close-FixtureWindow([IntPtr]$Handle) {
    if ((Get-FixtureWindows) -notcontains $Handle -or
        ![NativeMultiWindowTest]::PostMessage($Handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) {
        throw 'Unable to send WM_CLOSE to this test window.'
    }
}

$process = $null
$fixture = New-BittyFixture
$testProfile = $fixture.Profile

try {
    $launch = @{
        FilePath = $exePath
        WorkingDirectory = $projectRoot
        WindowStyle = "Hidden"
        PassThru = $true
    }
    $stdoutPath = Join-Path $testProfile 'stdout.log'
    $stderrPath = Join-Path $testProfile 'stderr.log'
    $launch.RedirectStandardOutput = $stdoutPath
    $launch.RedirectStandardError = $stderrPath
    $process = Start-Process @launch
    $mainHandle = Wait-BittyWindow $process $fixture -HomeTitle 'Bitty'
    $mainRoot = [System.Windows.Automation.AutomationElement]::FromHandle($mainHandle)
    Start-Sleep -Milliseconds 450
    Invoke-BittyControl (Find-BittyControl -Root $mainRoot -Name 'Open Alpha.md')
    $alpha = Wait-FixtureWindow 'Alpha' 2
    Invoke-BittyControl (Find-BittyControl -Root $mainRoot -Name 'Open Beta.md')
    $beta = Wait-FixtureWindow 'Beta' 3
    if ($alpha -eq $beta) { throw 'Opening a second home card reused the first window.' }

    # Home must focus the existing owner and leave the other note open.
    Invoke-BittyControl (Find-BittyControl -Root $mainRoot -Name 'Open Alpha.md')
    Start-Sleep -Milliseconds 500
    if ((Wait-FixtureWindow 'Alpha' 3) -ne $alpha) { throw 'Reopening a live note lost its window.' }
    Close-FixtureWindow $alpha
    if ((Wait-FixtureWindow 'Beta' 2) -ne $beta) { throw 'Closing Alpha also replaced Beta.' }
    Invoke-BittyControl (Find-BittyControl -Root $mainRoot -Name 'Open Alpha.md')
    $reopened = Wait-FixtureWindow 'Alpha' 3
    Close-FixtureWindow $beta
    $null = Wait-FixtureWindow 'Alpha' 2
    Close-FixtureWindow $reopened
    $null = Wait-FixtureWindow 'Bitty' 1
    Invoke-BittyControl (Find-BittyControl $mainRoot 'window-close-button' 'Close')
    if (!$process.WaitForExit(8000)) {
        $remaining = @(Get-FixtureWindows | ForEach-Object { [NativeMultiWindowTest]::Title($_) })
        throw "The app did not exit within 8 seconds. Visible test windows: $($remaining -join ', '). See $stderrPath"
    }
    if ($process.ExitCode -ne 0) {
        throw "Unexpected app exit code '$($process.ExitCode)'. See $stderrPath"
    }
    Write-Host 'PASS: independent packaged windows, no duplicate owners, close in either order, reopen and exit.'
} finally {
    Close-BittyFixture $fixture $process
}
