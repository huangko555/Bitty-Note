# Run with an isolated profile; also usable from a VM desktop job.
param(
    [string]$CliPath = (Join-Path $PSScriptRoot '..\dist\Bitty-Note\bitty-note-cli.exe'),
    [string]$FixtureScript = (Join-Path $PSScriptRoot 'native-test.ps1')
)
$ErrorActionPreference = 'Stop'
. $FixtureScript

function Invoke-BittyCommand {
    param([string[]]$CommandArgs, [string]$ExpectedError)
    $output = & $CliPath @CommandArgs
    $exitCode = $LASTEXITCODE
    $result = $output | ConvertFrom-Json
    if (!$result -or ($ExpectedError -and (!$exitCode -or $result.error -ne $ExpectedError)) -or
        (!$ExpectedError -and ($exitCode -or !$result.ok))) {
        throw "Unexpected response for $CommandArgs ($exitCode): $output"
    }
    return $result
}

$fixture = New-BittyFixture -Language zh-CN
try {
    $week = '周五 2027-01-01.md'
    $file = Join-Path $fixture.Notes $week
    [IO.File]::WriteAllText($file, "---\nbitty-background: mint\n---\n# Plan\n- [ ] Task\n".Replace('\n', [Environment]::NewLine))
    $old = (Get-FileHash -LiteralPath (Join-Path $fixture.Notes 'Alpha.md')).Hash
    $new = (Get-FileHash -LiteralPath $file).Hash
    if ((Invoke-BittyCommand @('list')).running) { throw 'Profile already running' }
    $null = Invoke-BittyCommand @('open','..\Alpha.md') 'INVALID_ARGUMENT'
    if ((Invoke-BittyCommand @('close','Alpha.md')).action -ne 'already_closed') { throw 'Unexpected close' }
    if ((Invoke-BittyCommand @('open','Alpha.md')).action -ne 'opened') { throw 'Cold open failed' }
    $null = Invoke-BittyCommand @('open','Missing.md') 'NOTE_NOT_FOUND'
    $null = Invoke-BittyCommand @('switch','--from','Alpha.md','--to','Missing.md') 'NOTE_NOT_FOUND'
    [IO.File]::WriteAllBytes((Join-Path $fixture.Notes 'Unreadable.md'), [byte[]](0xff,0xfe,0x01))
    $null = Invoke-BittyCommand @('switch','--from','Alpha.md','--to','Unreadable.md') 'NOTE_UNREADABLE'
    if ((Invoke-BittyCommand @('switch','--from','Alpha.md','--to','Alpha.md')).action -ne 'focused') {
        throw 'Switch to the same note should keep its window'
    }
    $stillOpen = (Invoke-BittyCommand @('list')).windows
    if ($stillOpen.Count -ne 1 -or $stillOpen[0].name -cne 'Alpha.md') { throw 'Lost original window' }
    if ((Invoke-BittyCommand @('switch','--from','Alpha.md','--to',$week)).action -ne 'switched') { throw 'Switch failed' }
    $windows = (Invoke-BittyCommand @('list')).windows
    if ($windows.Count -ne 1 -or $windows[0].name -cne $week) { throw 'Wrong note after switch' }
    $null = Invoke-BittyCommand @('switch','--from','Missing.md','--to','Beta.md')
    if ((Invoke-BittyCommand @('switch','--from',$week,'--to','Beta.md')).action -ne 'focused') { throw 'Duplicate window' }
    if ((Invoke-BittyCommand @('list')).windows.Count -ne 2) { throw 'Lost source window' }
    if ((Invoke-BittyCommand @('close','Beta.md')).action -ne 'closed') { throw 'Close failed' }
    if ((Invoke-BittyCommand @('close','Beta.md')).action -ne 'already_closed') { throw 'Close not idempotent' }
    if ((Invoke-BittyCommand @('close',$week)).action -ne 'closed') { throw 'Final close failed' }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $new -or
        (Get-FileHash -LiteralPath (Join-Path $fixture.Notes 'Alpha.md')).Hash -ne $old) { throw 'Modified contents' }
    [pscustomobject]@{ passed = $true; coldOpen = $true; switch = $true; safeClose = $true; unchanged = $true }
} finally {
    Close-BittyFixture $fixture $null
}
