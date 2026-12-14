# Packs the extension as a Chrome-format zip (for Orion on iOS, or any browser
# that installs extensions from a file). Output: extension/dist/sc-enhancer.zip
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $env:TEMP "sce-zip-stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
foreach ($item in 'manifest.json', 'icon.png', 'icon-128.png', 'src', 'vendor', 'finder.html', 'performer.html') {
    Copy-Item (Join-Path $root $item) (Join-Path $stage $item) -Recurse
}
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$zip = Join-Path $dist 'sc-enhancer.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
Remove-Item $stage -Recurse -Force
"wrote $zip ($([math]::Round((Get-Item $zip).Length / 1KB)) KB)"
