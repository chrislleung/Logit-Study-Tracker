# Run from the repository root with installed development dependencies.
# A distinct build tree prevents reusing a renderer compiled with local Auth.
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath 'extraResources/distraction_detector.exe') {
  throw 'Unexpected legacy detector. Use the source build in dist/native.'
}
if (!(Test-Path -LiteralPath 'dist/native/distraction_detector/distraction_detector.exe')) { throw 'Run npm.cmd run build:detector first' }
$run = [guid]::NewGuid().ToString('N')
$env:BUILD_PATH = "dist/guest-renderer-$run"
$env:LOGIT_GUEST_OUTPUT = "dist/guest-package-$run"
# Keep explicit empty config values in Node even under Windows PowerShell,
# which removes environment variables when they are assigned an empty string.
node -e "process.env.REACT_APP_SUPABASE_URL='';process.env.REACT_APP_SUPABASE_ANON_KEY='';require('react-scripts/scripts/build')"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$configPath = "dist/verify-guest-$run.json"
$config = (Get-Content package.json -Raw | ConvertFrom-Json).build
$config.directories | Add-Member -NotePropertyName output -NotePropertyValue $env:LOGIT_GUEST_OUTPUT -Force
$config.files = @(@{from=$env:BUILD_PATH;to='build'},'node_modules/**/*','package.json')
[IO.File]::WriteAllText((Join-Path $PWD $configPath), ($config | ConvertTo-Json -Depth 12))
node_modules\.bin\electron-builder.cmd --config $configPath --win nsis --publish never
if ($LASTEXITCODE) { exit $LASTEXITCODE }
node scripts/electron-packaged-guest-smoke.js
if ($LASTEXITCODE) { exit $LASTEXITCODE }
node scripts/electron-development-import.js --packaged
exit $LASTEXITCODE
