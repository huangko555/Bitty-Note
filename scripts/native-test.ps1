# Dot-source from native E2E scripts. No registry changes or shared profile.
function New-BittyFixture {
    param(
        [switch]$RestoreNote,
        [switch]$UniqueTitle,
        [ValidateSet('zh-CN', 'en')] [string]$Language = 'en'
    )
    $instanceId = [guid]::NewGuid().ToString('N')
    $base = Join-Path (Split-Path -Parent $PSScriptRoot) 'tmp\native-e2e'
    $profilePath = Join-Path $base $instanceId
    $notes = Join-Path $profilePath 'notes'
    $settings = Join-Path $profilePath 'DesktopNotes'
    if (Test-Path -LiteralPath $profilePath) { throw 'Native fixture already exists.' }
    [void][IO.Directory]::CreateDirectory($notes)
    [void][IO.Directory]::CreateDirectory($settings)
    $utf8 = [Text.UTF8Encoding]::new($false)
    $first = if ($UniqueTitle) { "Bitty-test-$instanceId" } else { 'Alpha' }
    [IO.File]::WriteAllText((Join-Path $notes "$first.md"), "1. [x] Alpha`n2. [ ] Next`n", $utf8)
    [IO.File]::WriteAllText((Join-Path $notes 'Beta.md'), "Beta`n", $utf8)
    $config = @{
        save_dir = $notes
        language = $Language
        autostart = $false
        ask_autostart = $false
        auto_update = $false
        always_on_top = $false
        pinned_notes = @("$first.md")
        open_note_windows = @{}
    }
    if ($RestoreNote) {
        $config.open_note_windows["$first.md"] = @{ x = 120; y = 100; width = 350; height = 530 }
    }
    $configFile = Join-Path $settings 'config.json'
    [IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json -Depth 6), $utf8)
    $environment = @{
        LOCALAPPDATA = $profilePath
        BITTY_TEST_INSTANCE = $instanceId
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility --disable-background-networking'
        # On .NET 9+ plain $null becomes an empty string. WebView2 would then
        # create its default profile beside the EXE instead of using pywebview's.
        WEBVIEW2_USER_DATA_FOLDER = [NullString]::Value
        # pywebview's private cache belongs in this test's temporary folder.
        TEMP = $profilePath
        TMP = $profilePath
    }
    $previous = @{}
    foreach ($key in $environment.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $environment[$key], 'Process')
    }
    return [pscustomobject]@{
        Profile = $profilePath; Notes = $notes; Config = $configFile; Title = $first; Previous = $previous
        AppId = "BittyNote.Test.$instanceId"
    }
}

function Close-BittyFixture($Fixture, $Process) {
    foreach ($key in $Fixture.Previous.Keys) {
        $value = $Fixture.Previous[$key]
        if ($null -eq $value) { $value = [NullString]::Value }
        [Environment]::SetEnvironmentVariable($key, $value, 'Process')
    }
    if ($null -ne $Process -and !$Process.HasExited) {
        # Never target a window by title or a process by name.
        [void]$Process.CloseMainWindow()
        if (!$Process.WaitForExit(3500)) { $Process.Kill(); [void]$Process.WaitForExit(3000) }
    }
    # Keep test evidence under one disposable root, including logs on failure.
    Write-Host "Test profile: $($Fixture.Profile)"
}

function Wait-BittyWindow($Process, $Fixture, [string]$HomeTitle = '') {
    # Windows PowerShell 5.1 loses ExitCode after redirected Start-Process
    # unless the process handle is acquired before the child exits.
    $null = $Process.Handle
    # WinForms can expose a transient handle before WebView2 is ready. The
    # startup error dialog also has a handle and the same title as Home.
    $title = if ($HomeTitle) { $HomeTitle } else { $Fixture.Title }
    $timeout = if ($HomeTitle) { 105 } else { 165 }
    $deadline = [DateTime]::UtcNow.AddSeconds($timeout)
    $logPath = Join-Path $Fixture.Profile 'DesktopNotes\logs\bitty.log'
    do {
        Start-Sleep -Milliseconds 150
        $Process.Refresh()
        if ($Process.HasExited) { throw "The app exited during startup: $($Process.ExitCode)" }
        if ($Process.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        $log = Get-Content -LiteralPath $logPath -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
        if ($log -match 'Note window startup failed:') { throw "Window startup failed. See $logPath" }
        if ($Process.MainWindowTitle -eq $title -and $log -match 'Note window ready in') {
            return $Process.MainWindowHandle
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Expected the ready window '$title'. Found '$($Process.MainWindowTitle)'. See $logPath"
}

function Find-BittyControl {
    param($Root, [string]$Id, [string]$Name, [int]$TimeoutSeconds = 15)
    $conditions = @()
    if ($Id) {
        $conditions += [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $Id)
    }
    if ($Name) {
        $conditions += [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    }
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        foreach ($condition in $conditions) {
            $element = $Root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -ne $element) { return $element }
        }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    $available = $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition) | Select-Object -First 30 |
        ForEach-Object { "[$($_.Current.AutomationId)] $($_.Current.Name)" }
    Write-Host "Application controls: $($available -join ' | ')"
    throw "No matching application control: '$Id' / '$Name'."
}

function Invoke-BittyControl($Control) {
    Write-Host "Activate $($Control.Current.Name) [$($Control.Current.AutomationId)] $($Control.Current.ControlType.ProgrammaticName)"
    $pattern = $null
    if ($Control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        try {
            $pattern.Invoke()
        } catch {
            # A WebView menu action may destroy its UIA peer synchronously. Do not
            # repeat the action: its caller always checks the resulting window or file.
            try { $detached = !$Control.Current.IsEnabled }
            catch { $detached = $true }
            if (!$detached) { throw }
        }
    } elseif ($Control.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        $pattern.Toggle()
    } elseif ($Control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $pattern.Expand()
    } else {
        $available = @($Control.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName })
        throw "Cannot activate '$($Control.Current.Name)' ($($Control.Current.AutomationId)): $($available -join ', ')."
    }
}
