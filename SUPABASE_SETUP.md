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

## Temporary PDF transport, migrations 007 and 008

For local testing run `npx.cmd --offline --yes supabase@3.8.0 migration up --local`, then keep `npx.cmd --offline --yes supabase@3.8.0 functions serve logit-media` running. In another PowerShell run `./scripts/local-media-cleanup.ps1` against the disposable logit-cloud-sync stack. This provisions two Vault entries once. Rotate them explicitly if the stack credentials or gateway hostname change. Run `node scripts/test-media-authority.js` with the local test environment and Docker. Use the authenticated renderer build with `node scripts/electron-playwright-sync-acceptance.js --media` and repeat with `--media --storage` to force relay-only ICE without a relay.

For later staging, enable pg_cron, pg_net and Vault. Apply forward migrations, deploy the logit-media Edge Function with JWT verification enabled, and provision Vault secrets logit_cleanup_url with the project's HTTPS functions/v1/logit-media URL and logit_cleanup_anon with the same project's legacy anon JWT. The gateway uses its built-in project URL, anon key and service role key. Keep service credentials out of the desktop build and scheduler. Require a private logit-temporary bucket. The restrictive policy denies ordinary object and signing access. Do not grant any public access or cache gateway responses. Validate the scheduled job logit-media-cleanup and the corresponding net._http_response statuses. A missing Vault setting prevents dispatch. Check both scheduled delivery and orphan counts before enabling transfers.

Only the authenticated gateway accesses Storage. Each request checks both device registrations, role, account and the transfer's immutable deadline. The client verifies SHA-256 and writes and rereads protected storage before acknowledging. Successful acknowledgment immediately disables download. The recipient requests physical removal through the gateway. A minutely scheduler independently rechecks up to 100 abandoned, revoked, delivered or expired objects and retries through the Storage API. Access expires by one hour from request creation even if Storage deletion is unavailable. Physical deletion can lag during outages or a backlog. Never remove rows directly from storage.objects. No hosted deployment has been performed.

## Release rehearsal after migration 018

Keep local, staging and production project references, credentials, redirects and backup destinations separate. These procedures have not been run against hosted infrastructure.

1. In an authorized staging window, create a dedicated project with spend controls reviewed first. Save the project reference and the schema migration list. Capture an encrypted logical dump and restore it to a disposable project before accepting important data. Record private bucket policies, scheduler definitions, templates, redirect lists, Vault entries and Edge deployment versions separately. Never include service secrets in desktop artifacts or repository files.
2. Run `npx.cmd --yes supabase@3.8.0 link --project-ref <staging-ref>` in a staging-only checkout. Verify the linked reference before each remote operation. Review `supabase migration list --linked` and `supabase db push --linked --dry-run`, then use the same CLI version for `supabase db push --linked`. Apply every pending forward migration together through 018. Never reset a hosted database. Deploy `supabase functions deploy logit-media --project-ref <staging-ref>` with JWT verification and provision the two cleanup Vault entries above. This function now serves both maintenance jobs. Keep the Supabase service key exclusively on the server.
3. Verify logit-media-cleanup every minute, logit-account-purge every five minutes and logit-media-accounting hourly in cron.job. Inspect cron.job_run_details and net._http_response status codes. Alert on missing dispatches, non-2xx, overdue lifecycle rows, delayed object deletion or logit_private.capacity_alerts. The purge worker only accepts one-time capabilities for confirmed expired requests. Failed Auth Admin deletions leave rows eligible on the next run. Purging Auth users cascades account tables. Orphaned objects remain subject to separate Storage API cleanup. Use synthetic accounts for all tests. Confirm that the API schema list excludes logit_private and no ordinary role has direct access to internal functions. This implementation polls authorized PostgREST RPCs. Do not expose transfer rows through public Realtime channels.
4. Follow [Supabase Google setup](https://supabase.com/docs/guides/auth/social-login/auth-google). Create a separate Web application OAuth client for each environment, configure consent and staging testers, and request only openid, userinfo.email and userinfo.profile. Register the exact HTTPS provider callback and desktop loopback allowlist documented above. Put the client ID and secret in that project's Google provider settings. Require email verification. Enable manual linking only for the signed-in flow. Keep Apple inactive. Test sign-in, linking, denial, browser closure, replay and expired callbacks in the packaged client.
5. Follow [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Verify a sending domain with the selected mail provider, set SPF, DKIM and DMARC, use a dedicated SMTP credential and configure the provider's SMTP host, TLS port, username and password plus an authorized sender address and Logit sender name. Disable link rewriting. Copy supabase/templates/code.html into confirmation, magic link and recovery templates. Set a six-digit token, verify delivery and expiry and test throttling. Provider host, port, domain and credentials require the selected provider.
6. Build with REACT_APP_SUPABASE_URL set to the exact project HTTPS origin and REACT_APP_SUPABASE_ANON_KEY set to its public anon key. Verify the packaged auth-config.json matches. Run independent synthetic account, replay, denial, queue, expiry, cleanup, restore and recovery rehearsals. Current automated acceptance scripts deliberately reject hosted targets. Use authorized staging-only procedures. Do not sign off on hosted behavior from local results.
7. For production repeat in a separate checkout with a separate reference, OAuth client, SMTP credentials, Vault settings and approved change window. Never copy staging credentials or user data. In an incident stop distributing the client, preserve queues and tombstones, disable affected writes, keep safe cleanup running and roll forward with a corrective migration. Restore into isolation before any cutover. Reconcile deletions and pending recovery deadlines before enabling writes. Never assume legacy clients can open newer local databases.

Account recovery lasts 720 hours. A sign-in session must be less than five minutes old at deletion and recovery, with elevated assurance when enrolled. Recovery requires a new session after the request. Windows users can retain an independent passphrase-protected archive under Guest. Local removal does not erase external exports, other devices or historical disk sectors. [Supabase database backups](https://supabase.com/docs/guides/platform/backups) currently describes daily backup access windows of 7 days for Pro, 14 for Team and up to 30 for Enterprise. Confirm actual project retention, point-in-time recovery settings and offsite copies before release. These windows are not a guarantee of physical erasure. Database restore does not restore Storage file contents.

## Operational prerequisites through 018

Apply through 202612290018_academic_attachments.sql before using the current renderer. Migration 018 adds stable subject links to document exchange. Migration 016 distinguishes registration of an Auth session from authorization to access data. Migration 017 sets per-account structured mutation limits in logit_private.sync_limits. Inspect the singleton rows there and in logit_private.media_limits before enabling staging. Defaults are application safeguards, not provider plan assumptions. Monitor logit_private.capacity_alerts from a privileged operator connection and subscribe to logit_capacity for new threshold warnings. The client retains rejected writes locally. A persistent payload-size failure requires adjusting the limit or reducing the oversized field. Review read traffic and account-wide provider budgets independently. Do not enable billing automatically.

Optional pseudonymous daily event flags are off by default and stored for up to 30 days under logit_private.diagnostics. The device opt-in lives in an encrypted private asset. Users can disable it or erase prior events in Account settings. No anonymous analytics stream is enabled. Security and quota accounting are separate. Inspect logit-service-retention for scheduling failures. Inactive entitlements, friendships, shared courses, group memberships and role structures remain private, without client grants or any activation.

## Optional network traversal

Set REACT_APP_LOGIT_STUN to a trusted STUN URI at build time if required. Leave it unset to omit external STUN. In Account settings, open Private documents, then Optional TURN relay. Enter a hostname or IPv4 address using the form `turns:relay.example.org:5349?transport=tcp`, the provider-issued username and password. Save on each device separately. Use short-lived credentials and replace them manually before expiry. Removal affects new peer connections. No relay is provisioned by Logit. Confirm the provider's fees and privacy terms before enabling one.

The encrypted device slot is excluded from manual backups, independent archives and structured exports. Relay authentication is handed to Chromium through RTCConfiguration. Signaling still carries SDP with network candidates. A failed WebRTC attempt can use the private Storage path. The local --media --turn test checks configuration with a closed loopback endpoint and an actual direct transfer. A staging test must force relay-only ICE on both clients, inspect the selected candidate pair for relay transport, compare file digests and confirm no Storage fallback occurred.

## 2026-12-30 Local verification evidence (commit 69d6981)

### Local Supabase stack
- **CLI version**: 3.8.0
- **GoTrue version**: 2.200.0 (verified via packaged account test)
- **Migrations applied**: Through 018 (202612290018_academic_attachments.sql)
- **Docker stack**: Running and healthy

### Verified local test commands
```powershell
# Start local stack
npx.cmd --yes supabase@3.8.0 start

# Apply migrations
npx.cmd --offline --yes supabase@3.8.0 migration up --local

# Record recovery test
Get-Content -Raw scripts/test-record-recovery.sql | docker exec -i supabase_db_logit-cloud-sync psql -U postgres -d postgres -v ON_ERROR_STOP=1

# Device sessions test
$config = npx.cmd --offline --yes supabase@3.8.0 status -o json | ConvertFrom-Json
$env:REACT_APP_SUPABASE_URL = $config.API_URL
$env:REACT_APP_SUPABASE_ANON_KEY = $config.ANON_KEY
node scripts/test-device-sessions.js

# Auth flows test (requires service role)
$env:SUPABASE_SERVICE_ROLE_KEY = $config.SERVICE_ROLE_KEY
node scripts/test-auth-flows.js

# Media authority test
node scripts/test-media-authority.js

# Service controls test
node scripts/test-service-controls.js

# Full sync acceptance (requires service role)
$env:REACT_APP_SUPABASE_URL = $config.API_URL
$env:REACT_APP_SUPABASE_ANON_KEY = $config.ANON_KEY
$env:SUPABASE_SERVICE_ROLE_KEY = $config.SERVICE_ROLE_KEY
node scripts/electron-playwright-sync-acceptance.js [flags]

# Flags: --recovery-edges --backups --timers --offline-timers --switch --devices-only --media --storage --lifecycle --lifecycle --crash --lifecycle --lost-response
```

### Verified local test results
- **test-record-recovery.sql**: Transaction creates synthetic identity, exercises RPC and purger, rolls back — PASSED
- **test-device-sessions.js**: Device binding, cross-account denial, revocation, direct writes, RPC, read isolation, refresh — PASSED
- **test-auth-flows.js**: Passwordless verification, recovery, code reuse rejection, password change, interrupted enrollment, TOTP rejection/verification, AAL1 sync denial, AAL2 removal — PASSED
- **test-media-authority.js**: Two-day waiting request, metering/reservation, concurrent quota, hash rejection, account/device authority, acknowledgment, private deletion, cancellation, fixed expiry, independent scheduled retry, orphan/expired/revoked/cancelled deletion — PASSED
- **test-service-controls.js**: Inactive privileges, RLS, diagnostics allowlist/deletion, limits, retry, capacity alert — PASSED
- **electron-playwright-sync-acceptance.js**: Full regression with all flags — PASSED (115h baseline, 127h final, 7 active sessions, 2 tombstones, cursor 1811)
