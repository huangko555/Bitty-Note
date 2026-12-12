param(
    [string]$ExecutablePath = '',
    [string]$ResultPath = '',
    [switch]$AllowPointer
)

$ErrorActionPreference = 'Stop'

trap {
    [Console]::Error.WriteLine($_.Exception.Message)
    if ($ResultPath) {
        @{ ok = $false; error = $_.Exception.Message } |
            ConvertTo-Json -Compress |
            Set-Content -LiteralPath $ResultPath -Encoding UTF8
    }
    exit 1
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$defaultExe = Join-Path $projectRoot 'dist\Bitty-Note\Bitty-Note.exe'
$exePath = if ($ExecutablePath) { $ExecutablePath } else { $defaultExe }
if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    throw "Packaged executable was not found: $exePath"
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NativeTaskbarToggleTest {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string className, string windowName);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    [StructLayout(LayoutKind.Sequential)]
    public struct Point { public int X, Y; }

    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(Point point);

    [DllImport("user32.dll")]
    public static extern bool IsChild(IntPtr parent, IntPtr child);

    [DllImport("user32.dll")]
    static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int key);

    [StructLayout(LayoutKind.Sequential)]
    struct MouseInput {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr Extra;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Input {
        public uint Type;
        public MouseInput Mouse;
    }

    [DllImport("user32.dll", SetLastError=true)]
    static extern uint SendInput(uint count, Input[] inputs, int size);

    static Input Move(Point position) {
        // Absolute coordinates across all monitors, including negative origins.
        return new Input { Mouse = new MouseInput {
            X = (int)((position.X - GetSystemMetrics(76) + 0.5) * 65536 / GetSystemMetrics(78)),
            Y = (int)((position.Y - GetSystemMetrics(77) + 0.5) * 65536 / GetSystemMetrics(79)),
            Flags = 0xC001
        }};
    }

    public static void ClickAndReturn(Point position) {
        Point original;
        if (!GetCursorPos(out original)) throw new InvalidOperationException("Cannot read pointer position.");
        foreach (int key in new[] { 1, 2, 4, 16, 17, 18, 91, 92 }) {
            if (GetAsyncKeyState(key) < 0) throw new InvalidOperationException("Pointer or modifier in use.");
        }
        var input = new[] { Move(position), new Input { Mouse = new MouseInput { Flags = 2 } },
            new Input { Mouse = new MouseInput { Flags = 4 } }, Move(original) };
        if (SendInput(4, input, Marshal.SizeOf(typeof(Input))) != 4)
            throw new InvalidOperationException("Windows rejected the taskbar input.");
    }

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@

function Invoke-TaskbarButton {
    param([System.Windows.Automation.AutomationElement]$Button)

    Start-Sleep -Milliseconds 500
    $pattern = $null
    if ($Button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } else {
        # Windows 11 may expose only ScrollItem rather than Invoke.
        if (!$AllowPointer) { throw 'No Invoke pattern. Use -AllowPointer on an idle test desktop.' }
        $bounds = $Button.Current.BoundingRectangle
        $point = [NativeTaskbarToggleTest+Point]::new()
        $point.X = [int]($bounds.Left + $bounds.Width / 2)
        $point.Y = [int]($bounds.Top + $bounds.Height / 2)
        $target = [NativeTaskbarToggleTest]::WindowFromPoint($point)
        # The shell may report the entire XAML pane from FromPoint(). Require
        # exactly one visible button at the chosen location and match the
        # test-only app ID immediately before each input.
        $hits = @($taskbar.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition) |
            Where-Object {
                !$_.Current.IsOffscreen -and $_.Current.BoundingRectangle.Contains($point.X, $point.Y)
            })
        if ($hits.Count -ne 1 -or $hits[0].Current.AutomationId -notlike "*$($fixture.AppId)*" -or
            ($target -ne $taskbarHandle -and ![NativeTaskbarToggleTest]::IsChild($taskbarHandle, $target))) {
            throw 'Cannot verify the isolated taskbar button at its current location.'
        }
        [NativeTaskbarToggleTest]::ClickAndReturn($point)
    }
    Start-Sleep -Milliseconds 700
}

$process = $null
. (Join-Path $PSScriptRoot 'native-test.ps1')
$fixture = New-BittyFixture -RestoreNote -UniqueTitle
$previousDpi = [NativeTaskbarToggleTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
try {
    $process = Start-Process -FilePath $exePath -WorkingDirectory (Split-Path -Parent $exePath) -WindowStyle Hidden -PassThru
    $handle = Wait-BittyWindow $process $fixture

    $taskbarHandle = [NativeTaskbarToggleTest]::FindWindow('Shell_TrayWnd', $null)
    $taskbar = [System.Windows.Automation.AutomationElement]::FromHandle($taskbarHandle)
    $buttonDeadline = [DateTime]::UtcNow.AddSeconds(8)
    $taskbarButton = $null
    $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
    )
    do {
        $buttons = $taskbar.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
        $taskbarButton = @($buttons | Where-Object {
            $_.Current.Name -like "*$($fixture.Title)*" -or $_.Current.AutomationId -like "*$($fixture.AppId)*"
        })[0]
        if ($null -eq $taskbarButton) { Start-Sleep -Milliseconds 100 }
    } while ($null -eq $taskbarButton -and [DateTime]::UtcNow -lt $buttonDeadline)
    if ($null -eq $taskbarButton) {
        throw 'No dedicated taskbar button matched this test instance. No other button was activated.'
    }

    if ([NativeTaskbarToggleTest]::GetForegroundWindow() -ne $handle) {
        Invoke-TaskbarButton $taskbarButton
    }
    if ([NativeTaskbarToggleTest]::GetForegroundWindow() -ne $handle) {
        throw 'The first taskbar click did not activate the Bitty window.'
    }

    Invoke-TaskbarButton $taskbarButton
    if (-not [NativeTaskbarToggleTest]::IsIconic($handle)) {
        throw 'Clicking the active Bitty taskbar button did not minimize the window.'
    }
    Write-Host 'PASS: Clicking the active taskbar button minimized the window.'

    Invoke-TaskbarButton $taskbarButton
    if ([NativeTaskbarToggleTest]::IsIconic($handle) -or [NativeTaskbarToggleTest]::GetForegroundWindow() -ne $handle) {
        throw 'Clicking the minimized Bitty taskbar button did not restore and activate the window.'
    }
    Write-Host 'PASS: Clicking the minimized taskbar button restored the window.'

    [NativeTaskbarToggleTest]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    if (-not $process.WaitForExit(2000)) {
        Stop-Process -Id $process.Id -Force
        $process.WaitForExit(5000) | Out-Null
    }
}
finally {
    if ($previousDpi -ne [IntPtr]::Zero) { [void][NativeTaskbarToggleTest]::SetThreadDpiAwarenessContext($previousDpi) }
    Close-BittyFixture $fixture $process
}

if ($ResultPath) {
    @{ ok = $true } |
        ConvertTo-Json -Compress |
        Set-Content -LiteralPath $ResultPath -Encoding UTF8
}
