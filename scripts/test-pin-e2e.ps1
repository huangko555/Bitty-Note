param(
    [string]$ExecutablePath = '',
    [string[]]$ArgumentList = @(),
    [string]$LogPath = '',
    [switch]$DragReleaseOnly,
    [switch]$PinOnly
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$defaultExe = Join-Path $projectRoot 'dist\Bitty-Note\Bitty-Note.exe'
$exePath = if ($ExecutablePath) { $ExecutablePath } else { $defaultExe }
if (-not $exePath -or -not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    throw "Packaged executable was not found: $exePath"
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NativeWindowTest {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(
        IntPtr hWnd,
        IntPtr hWndInsertAfter,
        int x,
        int y,
        int width,
        int height,
        uint flags
    );

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int command);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing

function Save-WindowScreenshot {
    param([IntPtr]$Handle, [string]$Path)

    $rect = New-Object NativeWindowTest+RECT
    [NativeWindowTest]::GetWindowRect($Handle, [ref]$rect) | Out-Null
    $bitmap = New-Object System.Drawing.Bitmap ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size)
        $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    finally {
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}

function Invoke-PointerDrag {
    param(
        [int]$StartX,
        [int]$StartY,
        [int]$EndX,
        [int]$EndY
    )

    [NativeWindowTest]::SetCursorPos($StartX, $StartY) | Out-Null
    [NativeWindowTest]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    try {
        Start-Sleep -Milliseconds 150
        foreach ($step in 1..8) {
            $x = [int]($StartX + (($EndX - $StartX) * $step / 8))
            $y = [int]($StartY + (($EndY - $StartY) * $step / 8))
            [NativeWindowTest]::SetCursorPos($x, $y) | Out-Null
            Start-Sleep -Milliseconds 25
        }
    }
    finally {
        [NativeWindowTest]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    }
    Start-Sleep -Milliseconds 250
}

$process = $null
$cursor = New-Object NativeWindowTest+POINT
[NativeWindowTest]::GetCursorPos([ref]$cursor) | Out-Null
. (Join-Path $PSScriptRoot 'native-test.ps1')
$fixture = New-BittyFixture -RestoreNote
$testProfile = $fixture.Profile

try {
    $packageDir = Split-Path -Parent $exePath
    $startArguments = @{
        FilePath = $exePath
        WorkingDirectory = $packageDir
        WindowStyle = 'Hidden'
        PassThru = $true
    }
    if ($ArgumentList.Count -gt 0) { $startArguments.ArgumentList = $ArgumentList }
    if ($LogPath) {
        $startArguments.RedirectStandardOutput = "$LogPath.stdout.log"
        $startArguments.RedirectStandardError = "$LogPath.stderr.log"
    }
    $process = Start-Process @startArguments
    $handle = Wait-BittyWindow $process $fixture
    $beforeStyle = [NativeWindowTest]::GetWindowLongPtr($handle, -20).ToInt64()
    $beforeTopmost = ($beforeStyle -band 0x8) -ne 0

    [NativeWindowTest]::SetForegroundWindow($handle) | Out-Null
    $rootElement = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
    $pinElement = Find-BittyControl $rootElement 'window-pin-button' 'Keep window on top'
    if ($process.MainWindowTitle -ne $fixture.Title) { throw 'Expected a restored note window, not the home page.' }

    if (!$PinOnly) {
        $moveRect = New-Object NativeWindowTest+RECT
        [NativeWindowTest]::GetWindowRect($handle, [ref]$moveRect) | Out-Null
        # This point is inside the title bar's former left-side dead zone, not on a button.
        $titleX = $moveRect.Left + 70
        $titleY = $moveRect.Top + 21
        Invoke-PointerDrag $titleX $titleY ($titleX + 60) ($titleY + 40)

        $movedRect = New-Object NativeWindowTest+RECT
        [NativeWindowTest]::GetWindowRect($handle, [ref]$movedRect) | Out-Null
        if ([Math]::Abs($movedRect.Left - $moveRect.Left) -lt 30 -or
            [Math]::Abs($movedRect.Top - $moveRect.Top) -lt 20) {
            $failureImage = Join-Path $testProfile 'window-e2e-failure.png'
            Save-WindowScreenshot $handle $failureImage
            throw 'Dragging the title bar did not move the window.'
        }
        Write-Host 'PASS: The title bar moved the window.'

        $releasedCursor = New-Object NativeWindowTest+POINT
        [NativeWindowTest]::GetCursorPos([ref]$releasedCursor) | Out-Null
        [NativeWindowTest]::SetCursorPos(($releasedCursor.X + 80), ($releasedCursor.Y + 60)) | Out-Null
        Start-Sleep -Milliseconds 350
        $afterReleaseRect = New-Object NativeWindowTest+RECT
        [NativeWindowTest]::GetWindowRect($handle, [ref]$afterReleaseRect) | Out-Null
        if ([Math]::Abs($afterReleaseRect.Left - $movedRect.Left) -gt 3 -or
            [Math]::Abs($afterReleaseRect.Top - $movedRect.Top) -gt 3) {
            throw 'The window kept following the pointer after the drag button was released.'
        }
        Write-Host 'PASS: The window stopped moving when the drag button was released.'
        if ($DragReleaseOnly) { return }

        $widthBefore = $movedRect.Right - $movedRect.Left
        $heightBefore = $movedRect.Bottom - $movedRect.Top
        Invoke-PointerDrag ($movedRect.Right - 4) ($movedRect.Bottom - 4) ($movedRect.Right + 66) ($movedRect.Bottom + 46)

        $resizedRect = New-Object NativeWindowTest+RECT
        [NativeWindowTest]::GetWindowRect($handle, [ref]$resizedRect) | Out-Null
        $widthAfter = $resizedRect.Right - $resizedRect.Left
        $heightAfter = $resizedRect.Bottom - $resizedRect.Top
        if ($widthAfter - $widthBefore -lt 35 -or $heightAfter - $heightBefore -lt 25) {
            throw 'Dragging the bottom-right corner did not resize the window.'
        }
        Write-Host 'PASS: The bottom-right corner resized the window.'
    }

    Invoke-BittyControl $pinElement
    $toggleDeadline = [DateTime]::UtcNow.AddSeconds(2)
    $afterTopmost = $beforeTopmost
    do {
        Start-Sleep -Milliseconds 50
        $afterStyle = [NativeWindowTest]::GetWindowLongPtr($handle, -20).ToInt64()
        $afterTopmost = ($afterStyle -band 0x8) -ne 0
    } while ($afterTopmost -eq $beforeTopmost -and [DateTime]::UtcNow -lt $toggleDeadline)

    if ($afterTopmost -eq $beforeTopmost) {
        [NativeWindowTest]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
        if (-not $process.WaitForExit(1500)) {
            throw 'Pin state did not change and the app stopped responding to close.'
        }
        throw 'Pin state did not change, but the app still responded to close.'
    }

    if ((Get-Content -Encoding UTF8 -LiteralPath $fixture.Config -Raw | ConvertFrom-Json).always_on_top) {
        throw 'Pinning a note unexpectedly changed the global preference.'
    }

    # Simulate Windows or another process changing the real topmost state while
    # the stored UI state is stale, then reactivate the window as a user would.
    [NativeWindowTest]::SetWindowPos($handle, [IntPtr](-2), 0, 0, 0, 0, 0x0013) | Out-Null
    [NativeWindowTest]::ShowWindow($handle, 6) | Out-Null
    Start-Sleep -Milliseconds 150
    [NativeWindowTest]::ShowWindow($handle, 9) | Out-Null
    [NativeWindowTest]::SetForegroundWindow($handle) | Out-Null

    Start-Sleep -Milliseconds 550
    if ([NativeWindowTest]::GetWindowLongPtr($handle, -20).ToInt64() -band 0x8) {
        throw 'Native topmost state did not clear.'
    }
    # The next toggle must use the native unpinned state and pin this note again.
    Invoke-BittyControl (Find-BittyControl $rootElement 'window-pin-button' 'Keep window on top')
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    do {
        Start-Sleep -Milliseconds 100
        $topmost = [NativeWindowTest]::GetWindowLongPtr($handle, -20).ToInt64() -band 0x8
    } while (!$topmost -and [DateTime]::UtcNow -lt $deadline)
    if (!$topmost) { throw 'The pin toggle did not synchronize with the native state on activation.' }
    Write-Host 'PASS: Pin changes stay local to the note and resynchronize after activation.'

    [NativeWindowTest]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    if (-not $process.WaitForExit(5000)) {
        throw 'The app could not close normally after toggling pin state.'
    }
    if ($process.ExitCode -ne 0) {
        throw "The app returned an unexpected exit code: $($process.ExitCode)"
    }

    Write-Host 'PASS: Pin state changed and the app closed normally.'
}
finally {
    if (!$PinOnly) { [NativeWindowTest]::SetCursorPos($cursor.X, $cursor.Y) | Out-Null }
    Close-BittyFixture $fixture $process
}
