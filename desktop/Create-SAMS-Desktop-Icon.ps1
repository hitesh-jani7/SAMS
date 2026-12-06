# Creates a "SAMS" icon on the Windows desktop that opens the faculty dashboard
# in its own window (Microsoft Edge app mode). Run: right-click -> "Run with PowerShell"
# or double-click Create-SAMS-Desktop-Icon.bat
param([string]$Url = "")

if (-not $Url) { $Url = Read-Host "Paste your SAMS web address (e.g. https://yourname.github.io/sams/)" }
$Url = $Url.Trim()
if ($Url -notmatch '^https?://') { Write-Host "The address must start with https://"; pause; exit 1 }
if ($Url -notmatch 'index\.html$') { $Url = $Url.TrimEnd('/') + '/index.html' }

$dir = Join-Path $env:LOCALAPPDATA "SAMS"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$ico = Join-Path $dir "sams.ico"
Copy-Item -Force (Join-Path $PSScriptRoot "sams.ico") $ico

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
          "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
            "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$browser = if ($edge) { $edge } elseif ($chrome) { $chrome } else { $null }

$desktop = [Environment]::GetFolderPath("Desktop")
$lnk = Join-Path $desktop "SAMS.lnk"
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
if ($browser) { $s.TargetPath = $browser; $s.Arguments = "--app=$Url" } else { $s.TargetPath = $Url }
$s.IconLocation = "$ico,0"
$s.Description = "Smart Attendance Management System"
$s.WorkingDirectory = $dir
$s.Save()
Write-Host ""
Write-Host "Done. A 'SAMS' icon is now on your desktop." -ForegroundColor Green
pause
