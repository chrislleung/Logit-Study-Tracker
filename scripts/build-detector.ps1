# Compatibility wrapper. The npm script runs Node directly on restricted Windows hosts.
Set-Location (Join-Path $PSScriptRoot '..')
node scripts/build-detector.js
exit $LASTEXITCODE
