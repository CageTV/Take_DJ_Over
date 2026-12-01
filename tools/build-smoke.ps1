# Live smoke test: start the launcher headless, fetch the app, stop it.
param([int]$Port = 8123)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = Join-Path $root 'runtime\node.exe' }
if (-not (Test-Path $node)) { throw 'no node runtime found' }

# Start-Process refuses a UNC working directory, so build the process by hand:
# it also runs correctly when the app folder is reached as \\machine\share.
$si = New-Object System.Diagnostics.ProcessStartInfo
$si.FileName = $node
$si.Arguments = "launch.mjs --no-open --port $Port"
$si.WorkingDirectory = $root
$si.UseShellExecute = $false
$si.CreateNoWindow = $true
$si.WindowStyle = 'Hidden'
$proc = [System.Diagnostics.Process]::Start($si)
try {
  Start-Sleep -Seconds 3
  $health = (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$Port/health" -TimeoutSec 5).Content.Trim()
  if ($health -ne 'ok') { throw "health endpoint returned '$health'" }

  $page = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$Port/" -TimeoutSec 5
  if ($page.StatusCode -ne 200) { throw "index.html status $($page.StatusCode)" }
  if ($page.Content -notmatch 'Take DJ Over') { throw 'index.html content looks wrong' }

  foreach ($asset in @('media/logo-wide.png','media/icon.png','media/icon-round.png','favicon.ico')) {
    $r = Invoke-WebRequest -UseBasicParsing ("http://127.0.0.1:$Port/" + $asset) -TimeoutSec 5
    if ($r.StatusCode -ne 200) { throw "$asset status $($r.StatusCode)" }
    if ($r.Headers['Content-Type'] -notmatch 'image') { throw "$asset wrong content-type: $($r.Headers['Content-Type'])" }
  }
  Write-Host '[ok] splash artwork + favicon served correctly'

  foreach ($w in @('js/worklets/pitch-shift.js','js/worklets/recorder.js')) {
    $r = Invoke-WebRequest -UseBasicParsing ("http://127.0.0.1:$Port/" + $w) -TimeoutSec 5
    if ($r.StatusCode -ne 200) { throw "$w status $($r.StatusCode)" }
    if ($r.Headers['Content-Type'] -notmatch 'javascript') { throw "$w wrong content-type" }
  }
  $wma = Join-Path $root 'tools\test-tone.wma'
  if (Test-Path $wma) {
    $out = Join-Path $env:TEMP 'tdj-selftest.wav'
    if (Test-Path $out) { Remove-Item $out -Force }
    Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/convert?name=test-tone.wma" `
      -Method Post -InFile $wma -ContentType 'audio/x-ms-wma' `
      -Headers @{ 'x-tdj-convert' = '1' } -OutFile $out -TimeoutSec 120
    $size = (Get-Item $out).Length
    if ($size -lt 10000) { throw "converted wav is only $size bytes" }
    $head = [IO.File]::ReadAllBytes($out)[0..11]
    if ([Text.Encoding]::ASCII.GetString($head, 0, 4) -ne 'RIFF') { throw 'converted output is not a RIFF wav' }
    Remove-Item $out -Force
    Write-Host "[ok] wma -> wav conversion works end to end ($size bytes)"
  } else {
    Write-Host '[skip] tools\test-tone.wma missing - conversion not exercised'
  }

  Write-Host '[ok] server up, page and both audio worklets served correctly'
}
finally {
  if ($proc -and -not $proc.HasExited) { $proc.Kill() }
}
