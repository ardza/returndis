# Nuts & Boltz - smoke test of the built .exe files on a real Windows machine (GitHub Actions).
#
#   pwsh .github/workflows/windows-smoke.ps1 -ExeDir <folder with the .exe files> -OutDir <results folder>
#
# 1. Installs the setup .exe silently, starts the installed game, takes desktop screenshots at about
#    5, 15 and 25 s (studio intro, then the main menu), checks the game is still running and its log has
#    no errors, then closes it the normal way.
# 2. Starts the installed game a second time (warm start).
# 3. Starts the portable .exe once.
# Start-up times are measured from outside (exe start -> visible window) and read from the game's
# log ("startup <step> <ms> ms", counted from the game's own process start).
# Everything goes to -OutDir: screenshots, the game log, report.md. Exit code 1 if anything failed.
# GitHub's machines have no graphics card, so the game draws in software there; expect lower speed.

param(
  [string]$ExeDir = 'exe',
  [string]$OutDir = 'smoke'
)

$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$ExeDir = (Resolve-Path $ExeDir).Path

$report = New-Object System.Collections.Generic.List[string]
$failures = New-Object System.Collections.Generic.List[string]
function Note([string]$s) { Write-Host $s; $report.Add($s) }
function Warn([string]$s) { Write-Host "::warning::$s"; $report.Add("WARNING: $s") }
function Fail([string]$s) { Write-Host "::error::$s"; $failures.Add($s); $report.Add("**FAIL:** $s") }

$AppName = 'NutsBoltz'                       # productName: process name and userData folder
$UserData = Join-Path $env:APPDATA $AppName
$LogFile = Join-Path $UserData 'logs\loopborn.log'

try { Add-Type -AssemblyName System.Windows.Forms, System.Drawing } catch { Warn "screenshots unavailable: $_" }

function Take-Shot([string]$name) {
  try {
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $file = Join-Path $OutDir "$name.png"
    $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Note "  screenshot $name.png ($($b.Width)x$($b.Height))"
  } catch { Warn "screenshot $name failed: $_" }
}

function Log-Lines {
  if (Test-Path $LogFile) { return @(Get-Content -LiteralPath $LogFile -Encoding UTF8) } else { return @() }
}

function Game-Processes { @(Get-Process -Name $AppName -ErrorAction SilentlyContinue) }

function Wait-AllGone([int]$ms) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $ms) {
    if ((Game-Processes).Count -eq 0) { return $true }
    Start-Sleep -Milliseconds 200
  }
  return $false
}

# Runs one start of the game and checks it. $shots = seconds after start for screenshots.
function Run-Game([string]$label, [string]$exe, [int[]]$shots) {
  Note ""
  Note "### $label"
  Note "exe: $exe"
  if ((Game-Processes).Count -gt 0) { Warn "a game process was still running before '$label'; stopping it"; Get-Process -Name $AppName -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2 }
  $before = (Log-Lines).Count

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $exe -PassThru
  $null = $p.Handle   # keep a handle so the exit code can be read later

  # exe start -> a visible game window (the portable .exe first unpacks itself, then starts the game)
  $win = $null; $winMs = $null
  while ($sw.ElapsedMilliseconds -lt 90000) {
    $win = Game-Processes | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if ($win) { $winMs = $sw.ElapsedMilliseconds; break }
    if ($p.HasExited -and (Game-Processes).Count -eq 0) { break }
    Start-Sleep -Milliseconds 50
  }
  if ($winMs -eq $null) {
    Fail "${label}: no game window within 90 s (launcher exit code: $(if ($p.HasExited) { $p.ExitCode } else { 'still running' }))"
    Take-Shot "$($label -replace '\W','-')-no-window"
  } else {
    Note "  exe start -> window visible: $winMs ms (title: '$($win.MainWindowTitle)')"
  }

  foreach ($t in $shots) {
    while ($sw.ElapsedMilliseconds -lt $t * 1000) { Start-Sleep -Milliseconds 100 }
    Take-Shot ("{0}-{1:00}s" -f ($label -replace '\W', '-'), $t)
  }

  # still alive?
  $alive = $false
  if ($win) { $win.Refresh(); $alive = -not $win.HasExited }
  if ($alive) { Note "  game still running after $([int]($sw.ElapsedMilliseconds / 1000)) s: yes ($((Game-Processes).Count) processes)" }
  elseif ($winMs -ne $null) { Fail "${label}: the game process exited by itself" }

  # close it the normal way (like clicking X), then make sure everything is gone
  if ($alive) {
    $closeSw = [Diagnostics.Stopwatch]::StartNew()
    $null = $win.CloseMainWindow()
    if (Wait-AllGone 20000) { Note "  closed normally in $($closeSw.ElapsedMilliseconds) ms" }
    else { Fail "${label}: game did not exit within 20 s of closing its window"; Get-Process -Name $AppName -ErrorAction SilentlyContinue | Stop-Process -Force }
  }
  # the portable launcher waits for the game, then deletes its temporary folder
  if (-not $p.WaitForExit(30000)) { Fail "${label}: launcher process did not exit"; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  elseif ($p.ExitCode -ne 0) { Fail "${label}: exit code $($p.ExitCode)" }
  else { Note "  exit code 0" }

  # this run's log lines
  $lines = @(Log-Lines | Select-Object -Skip $before)
  if ($lines.Count -eq 0) { Fail "${label}: the game wrote nothing to its log ($LogFile)" }
  $errs = @($lines | Where-Object { $_ -match '\[(error|renderer)\]' })
  $warns = @($lines | Where-Object { $_ -match '\[warn\]' })
  foreach ($e in $errs) { Fail "${label} log: $e" }
  foreach ($w in $warns) { Warn "${label} log: $w" }
  $times = @($lines | ForEach-Object { if ($_ -match 'startup (\S+) (\d+) ms') { "$($Matches[1]) $($Matches[2]) ms" } })
  if ($times.Count) { Note "  start-up steps (from the game's process start): $($times -join ', ')" }
  if (-not ($lines -match 'startup main-menu ')) { Fail "${label}: the main menu was not reached (no 'startup main-menu' log line)" }
  $script:timing += [pscustomobject]@{ run = $label; windowVisibleMs = $winMs; steps = ($times -join '; ') }
}

$script:timing = @()
Note "## Nuts & Boltz Windows smoke test"
Note "machine: $([Environment]::OSVersion.VersionString), $([Environment]::ProcessorCount) cores; screen: $(try { [System.Windows.Forms.SystemInformation]::VirtualScreen.Size } catch { '?' })"
try { Note "graphics: $((Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join ', ')" } catch {}

# start clean, so the log only has this test in it
if (Test-Path $UserData) { Remove-Item -Recurse -Force $UserData }

$setup = Get-ChildItem -Path $ExeDir -Filter '*-setup.exe' | Select-Object -First 1
$portable = Get-ChildItem -Path $ExeDir -Filter '*-portable.exe' | Select-Object -First 1
Note "files: $((Get-ChildItem $ExeDir -Filter *.exe | ForEach-Object { '{0} ({1:N0} MB)' -f $_.Name, ($_.Length / 1MB) }) -join ', ')"

# ---- install silently
$installed = $null
if (-not $setup) { Fail "no *-setup.exe in $ExeDir" }
else {
  $dir = Join-Path $env:RUNNER_TEMP 'NutsBoltzInstalled'
  if (-not $env:RUNNER_TEMP) { $dir = Join-Path $env:TEMP 'NutsBoltzInstalled' }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  # NSIS: /S = silent, /D= must come last and is not quoted
  $ip = Start-Process -FilePath $setup.FullName -ArgumentList '/S', "/D=$dir" -Wait -PassThru
  Note "install: exit code $($ip.ExitCode), $($sw.ElapsedMilliseconds) ms"
  if ($ip.ExitCode -ne 0) { Fail "installer exit code $($ip.ExitCode)" }
  $cands = @("$dir\$AppName.exe", "$env:LOCALAPPDATA\Programs\$AppName\$AppName.exe", "$env:LOCALAPPDATA\Programs\nuts-and-boltz\$AppName.exe", "$env:ProgramFiles\$AppName\$AppName.exe")
  $installed = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $installed) { $installed = Get-ChildItem -Path $dir, "$env:LOCALAPPDATA\Programs" -Filter "$AppName.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
  if ($installed) {
    Note "installed to: $installed"
    $lnk = @(Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs", "$env:USERPROFILE\Desktop" -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Nuts' } | ForEach-Object { $_.Name })
    Note "shortcuts: $(if ($lnk.Count) { $lnk -join ', ' } else { 'none found' })"
  } else { Fail "installed $AppName.exe not found (looked in $dir and $env:LOCALAPPDATA\Programs)" }
}

if ($installed) {
  Run-Game 'installed-first-start' $installed @(5, 15, 25)
  Run-Game 'installed-second-start' $installed @(15)
}
if ($portable) { Run-Game 'portable' $portable.FullName @(5, 15, 25) } else { Fail "no *-portable.exe in $ExeDir" }

# ---- results
if (Test-Path $LogFile) { Copy-Item $LogFile (Join-Path $OutDir 'loopborn.log') }
$old = Join-Path $UserData 'logs\loopborn.old.log'
if (Test-Path $old) { Copy-Item $old (Join-Path $OutDir 'loopborn.old.log') }
$script:timing | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $OutDir 'startup-times.json')

Note ""
Note "### Start-up times"
Note "| run | exe start -> window visible | steps in the game log (ms from the game's process start) |"
Note "|---|---|---|"
foreach ($t in $script:timing) { Note "| $($t.run) | $($t.windowVisibleMs) ms | $($t.steps) |" }
Note ""
Note $(if ($failures.Count) { "**$($failures.Count) problem(s) found.**" } else { "**All checks passed.**" })

$report | Set-Content -Encoding UTF8 (Join-Path $OutDir 'report.md')
if ($env:GITHUB_STEP_SUMMARY) { $report | Add-Content -Encoding UTF8 $env:GITHUB_STEP_SUMMARY }
if ($failures.Count) { exit 1 } else { exit 0 }
