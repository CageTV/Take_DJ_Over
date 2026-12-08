param(
  [Parameter(Mandatory = $true)][string]$Zip
)

# Checks the built zip really contains a runnable app, not just a big file.
# Fails on anything missing, empty, or in the wrong folder.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not (Test-Path $Zip)) { Write-Host "[X] zip missing: $Zip"; exit 1 }
try {
  $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
} catch {
  Write-Host "[X] cannot open $Zip : $($_.Exception.Message)"
  exit 1
}

$length = @{}
foreach ($entry in $archive.Entries) {
  $length[($entry.FullName -replace '\\', '/')] = $entry.Length
}
$archive.Dispose()

$root = 'Take DJ Over'
$required = @(
  "$root/index.html"
  "$root/styles.css"
  "$root/launch.mjs"
  "$root/serve.mjs"
  "$root/favicon.ico"
  "$root/Take DJ Over.vbs"
  "$root/Take DJ Over with console.cmd"
  "$root/README - start here.txt"
  "$root/js/video.js"
  "$root/js/app.js"
  "$root/js/util.js"
  "$root/js/library.js"
  "$root/js/sampler.js"
  "$root/js/synth.js"
  "$root/js/synthloop.js"
  "$root/js/synthui.js"
  "$root/js/drums.js"
  "$root/js/studio.js"
  "$root/js/studioaudio.js"
  "$root/js/studioui.js"
  "$root/js/videostudio.js"
  "$root/js/deck.js"
  "$root/js/engine.js"
  "$root/js/midi.js"
  "$root/js/worklets/pitch-shift.js"
  "$root/js/worklets/recorder.js"
  "$root/media/logo-wide.png"
  "$root/media/icon.png"
  "$root/media/icon-round.png"
  "$root/runtime/node.exe"
  "$root/runtime/ffmpeg.exe"
  "$root/js/stems.js"
  "$root/js/tags.js"
  "$root/tools/stems.mjs"
  "$root/models/UVR-MDX-NET-Inst_HQ_3.onnx"
  "$root/vendor/node_modules/onnxruntime-node/dist/index.js"
  "$root/vendor/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node"
  "$root/vendor/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll"
  "$root/vendor/node_modules/onnxruntime-common/dist/cjs/index.js"
)

$missing = @($required | Where-Object { -not $length.ContainsKey($_) })
$empty = @($required | Where-Object { $length.ContainsKey($_) -and $length[$_] -eq 0 })
# The packaging bug this catches: a wildcard copy flattens js/worklets into js/.
$flattened = @($length.Keys | Where-Object { $_ -match "^$root/js/(pitch-shift|recorder)\.js$" })

if ($missing.Count -or $empty.Count -or $flattened.Count) {
  foreach ($name in $missing) { Write-Host "[X] missing from the zip: $name" }
  foreach ($name in $empty) { Write-Host "[X] empty in the zip: $name" }
  foreach ($name in $flattened) { Write-Host "[X] misplaced: $name - worklets must stay in js/worklets/" }
  Write-Host "[X] zip check failed: $($missing.Count) missing, $($empty.Count) empty, $($flattened.Count) misplaced"
  exit 1
}

$total = ($length.Values | Measure-Object -Sum).Sum
Write-Host "[ok] zip check: all $($required.Count) required files present, worklets in js/worklets/, $($length.Count) entries, $([math]::Round($total / 1MB)) MB unpacked"
exit 0