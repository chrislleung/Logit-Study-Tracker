# Supabase setup

## Local only

Install Supabase CLI 3.8.0 and Docker. On Windows PowerShell, run `npx.cmd --yes supabase@3.8.0 start` from the repository root, then apply migrations with `npx.cmd --yes supabase@3.8.0 db reset`. Both commands target only the local Docker stack. Inspect the generated local anon key and place it in an uncommitted `.env.local` based on `.env.example`.

The committed `supabase/config.jsonc` enables local Auth, Realtime, Storage, and the email test inbox. Hosted credentials are intentionally absent.

To run the account panel against local Supabase, create an ignored `.env.local` with `REACT_APP_SUPABASE_URL=http://127.0.0.1:54321` and the local anon key printed by `npx.cmd --yes supabase@3.8.0 start`, then run `npm.cmd start`. Builds without both variables remain guest-only and do not silently fall back to any backend.

## Hosted staging/production (manual, after review)

Create separate Supabase projects, apply the migration files independently, configure exact site and callback URLs, enable only reviewed providers, configure SMTP, and verify RLS with two independent accounts. Never use a service-role key in the renderer and never point test profiles at production. Configure Storage cleanup and journal retention only after expiration tests pass.

## Local recovery verification

With the existing local stack running, use PowerShell from this worktree. No reset is needed.

```powershell
npx.cmd --offline --yes supabase@3.8.0 migration up --local
Get-Content -Raw scripts/test-record-recovery.sql | docker exec -i supabase_db_logit-cloud-sync psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

The transaction creates a synthetic identity, exercises the RPC and purger, then rolls back. Migration 004 requires pg_cron and registers logit-expire-records. Check cron.job_run_details for failures and monitor backlog before staging.

## Session-bound device verification

Apply migration 005 with the same local migration command. It requires a signed session_id claim. After it is applied, older clients without device registration cannot sync. Upgrade clients together before staging. Verify local access using synthetic users only.

```powershell
$config = npx.cmd --offline --yes supabase@3.8.0 status -o json | ConvertFrom-Json
if ($config.API_URL -ne 'http://127.0.0.1:54321') { throw 'Local stack required' }
$env:REACT_APP_SUPABASE_URL = $config.API_URL
$env:REACT_APP_SUPABASE_ANON_KEY = $config.ANON_KEY
node scripts/test-device-sessions.js
```

This test creates local sessions and checks that another user cannot revoke them. It needs no service-role key. Keep local verification builds separate from release packages.

## Desktop sign-in and timer setup

Apply through 202612280006_study_timers.sql in order. For local Docker use npx.cmd --offline --yes supabase@3.8.0 migration up --local. Keep development services on a trusted isolated network. Check exposed Docker ports before use. Never point the acceptance runner at a hosted project. Reload local Auth after changes to supabase/config.jsonc or email templates. Verify delivery and code expiry separately.

For a future staging project, configure Google in Supabase Auth and register https://<project>.supabase.co/auth/v1/callback with the provider. Allow http://127.0.0.1:43891/auth/* as the desktop return destination. The application accepts the pending random path once. Enable manual identity linking and TOTP enrollment and verification. Configure confirmation, magic link and recovery emails to include the OTP. Keep provider secrets in the service. Only the public HTTPS project origin and anon key belong in the desktop build. npm.cmd run build writes the main-process configuration through scripts/write-auth-config.js. Packaged Auth rejects the local development endpoint.

Verify a real browser round trip, explicit identity link preserving user ID, mail delivery, MFA recovery, role grants, device revocation and rollback on isolated staging before production. No hosted changes were made. Roll back via a compatible application version and forward corrective migrations. Preserve command receipts, tombstones and vault copies.
