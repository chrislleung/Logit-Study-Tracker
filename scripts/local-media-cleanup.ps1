$ErrorActionPreference='Stop'
$config = npx.cmd --offline --yes supabase@3.8.0 status -o json | ConvertFrom-Json
if ($config.API_URL -ne 'http://127.0.0.1:54321' -or $config.ANON_KEY -notmatch '^[A-Za-z0-9._-]+$') {
  throw 'Local Supabase configuration required'
}
# Send the local anon key over stdin. The function retains its service key.
$sql=@"
begin;
select vault.create_secret('http://supabase_kong_logit-cloud-sync:8000/functions/v1/logit-media','logit_cleanup_url')
where not exists(select from vault.secrets where name='logit_cleanup_url');
select vault.create_secret('$($config.ANON_KEY)','logit_cleanup_anon')
where not exists(select from vault.secrets where name='logit_cleanup_anon');
select logit_private.schedule_cleanup();
commit;
"@
$sql | docker exec -i supabase_db_logit-cloud-sync psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q > $null
if ($LASTEXITCODE) {throw 'Local cleanup scheduling failed'}
Write-Output 'Scheduled local cleanup. Check net._http_response for gateway status.'
