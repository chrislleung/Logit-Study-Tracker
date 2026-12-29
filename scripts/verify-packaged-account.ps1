# Unpublished directory build. Only connect to the local synthetic test stack.
$ErrorActionPreference='Stop'
$config=npx.cmd --offline --yes supabase@3.8.0 status -o json | ConvertFrom-Json
if ($config.API_URL -ne 'http://127.0.0.1:54321' -or !$config.ANON_KEY) {throw 'Local stack required'}
$run=[guid]::NewGuid().ToString('N')
$env:LOGIT_ACCOUNT_OUTPUT="dist/account-package-$run"
$env:BUILD_PATH="dist/account-renderer-$run"
$env:GENERATE_SOURCEMAP='false'
$env:REACT_APP_SUPABASE_URL='https://127.0.0.1:43892'
$env:REACT_APP_SUPABASE_ANON_KEY=$config.ANON_KEY
$env:SUPABASE_SERVICE_ROLE_KEY=$null
npm.cmd run build
if ($LASTEXITCODE) {exit $LASTEXITCODE}
$path="dist/verify-account-$run.json"
$build=(Get-Content package.json -Raw | ConvertFrom-Json).build
$build.directories | Add-Member -NotePropertyName output -NotePropertyValue $env:LOGIT_ACCOUNT_OUTPUT -Force
$build.files=@(@{from=$env:BUILD_PATH;to='build'},'node_modules/**/*','package.json')
[IO.File]::WriteAllText((Join-Path $PWD $path), ($build | ConvertTo-Json -Depth 12))
node_modules\.bin\electron-builder.cmd --config $path --win --dir --publish never
if ($LASTEXITCODE) {exit $LASTEXITCODE}
node scripts/electron-packaged-account.js
exit $LASTEXITCODE
