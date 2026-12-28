# Verification report

Date: 2026-12-27

## Completed

* Repository is on `cloud-sync`; tracked worktree was clean before implementation.
* `main` remains a separate worktree at the same stable commit; no Canvas worktree was modified.
* Baseline: 1 suite, 12 tests passed.
* Current: 2 suites, 24 tests passed with `npm.cmd test -- --watchAll=false --runInBand`.
* Relationship-aware migration coverage verifies numeric legacy foreign keys map to destination parent IDs.
* Pull-worker coverage verifies unsupported and missing journal records still advance and persist the synchronization cursor.
* Electron session persistence source verification confirms encrypted main-process `safeStorage`, restricted preload IPC, no renderer token storage, and refresh-session rotation in the startup path.
* `npm.cmd run test:electron-security` passed using real Electron child processes and an isolated temporary profile: encrypted bytes on disk, restart recovery, corrupted payload rejection, and atomic replacement. It used synthetic credentials and did not contact Supabase.
* `npm.cmd run test:electron-playwright` passed after a production React build. Playwright `_electron.launch` opened the actual Electron main process, loaded `build/index.html`, and observed the renderer title/body.
* `npm.cmd run test:electron-two-instance` passed with two real Electron instances and separate temporary user-data profiles; a renderer marker written in instance A was absent from instance B.
* `electron-playwright-sync-acceptance.js` passed against the running local Supabase stack: two instances signed up/signed in through the actual AccountPanel, migrated independent 100h and 20h guest datasets, created and edited logs through the UI, deleted logs, replayed add/edit/delete mutations while one instance was offline across restart, converged to 115h and seven active sessions on each device, retained nine backend session rows including two tombstones, and restarted without duplication.
* The same acceptance passed with the v5 encrypted-workspace vault path active: authenticated startup initialized account-scoped AES-GCM vault metadata without reverting live Dexie records or breaking synchronization. Direct lock/offline-unlock inspection remains pending.
* Production React build passed with `npm.cmd run build`.
* Electron renderer boundary hardened in source: context isolation enabled, Node integration disabled, web security enabled, and video IPC reduced to an allowlist preload.
* `npm.cmd run electron:build` passed locally with electron-builder 26.18.0 and Electron 39.8.10; Windows unpacked output and NSIS installer were generated under ignored `dist/`.
* Local Supabase CLI 3.8.0 and Docker stack were available; `supabase db reset` applied the migration successfully.
* Synthetic local Auth/RLS smoke passed: RPC accepted for account A, account A read one row, account B read zero rows, and account B direct REST insert was denied.
* Forward migration `202612270002_rpc_hardening.sql` applied successfully after the original migration; the distributed migration file remains unchanged.
* No hosted backend, production profile, credentials, or real data was used.

## Pending evidence

The authenticated acceptance now proves migration, UI-created study-log saves and edits in both directions, deletion/tombstone preservation, stable identity/relationship preservation, scoped offline queue replay across restart, push/pull convergence, backend ownership of the resulting synthetic records, restart recovery, and encrypted-vault startup compatibility. Direct ciphertext-at-rest inspection, offline unlock/relock, incorrect-credential/corruption handling for academic data, same-field conflict resolution, provider flows, broader RLS adversarial tests, media transfer, shared timers, MFA, hosted staging acceptance, and code-signing remain release blockers.

## 2026-12-28 local recovery verification

The initial authenticated baseline at 874fd09 failed to find the June 1 session on reload. With startup gating, the revised Electron harness reproduced the 115-hour checkpoint on both profiles with seven live sessions, two tombstones and zero pending operations. Concurrent six- and seven-hour edits created one durable conflict, still visible after restarting B. A custom eight-hour choice converged to 119 hours. Restoring the three-hour June 2 session brought both profiles and the backend to 122 hours with eight live sessions.

The production renderer compiled. The separate secure-session smoke passed. The Electron workspace suite verified actual profile location, rollback of an unserializable record and outbox entry, encrypted recovery, lock clearing, wrong PIN rejection, isolation and tamper rejection. Jest passed 38 tests including parent checks, slow-clock expiration and stale decisions. The rollback-only SQL test passed against local Docker, covering server time, repeated operation IDs, explicit restore, deadline refusal, marker cleanup and stale create rejection. It invoked the purge function directly. Scheduled execution under load remains unverified.

Local Supabase migration 005 passed scripts/test-device-sessions.js with two sessions of one synthetic account plus an unrelated account. The test checks registration identity, cross-account read and revocation denial, blocked direct writes, revoked RPC and journal access, denied re-registration and continued denial after token refresh. The transaction-only record recovery test also passed with device registration enabled.

The expanded two-profile run also showed automatic merging of a tag change with a duration change and separate local and remote resolutions. A focused run with --devices-only verified the account settings list, PIN configuration, offline sign-out, local edit without a cloud session, relock, reauthentication, replay and revocation from another profile.

## Dependency and bundle checks

Initial npm audit --omit=dev reported 50 findings, including two critical paths from react-scripts. Build and test libraries were incorrectly listed as runtime dependencies. Moved them to devDependencies, updated compatible router, engine.io-client, es-toolkit and ws packages and verified the installed versions against the lockfile. The runtime audit then reported zero vulnerabilities. Tooling vulnerabilities remain separate and need review. A pattern check on the compiled renderer found no service_role JWTs, secret-key prefix, service-role variable or private-key headers. It is not a complete secret audit. The local acceptance build includes public loopback configuration and is unsuitable for distribution.

## Integrated run at b367b4d

Production renderer build, all 38 Jest tests, isolated secure-session smoke, workspace-security suite and full local authenticated Electron workflow passed with the audited lockfile. Both devices reached 115 hours with cursor 802 and no pending changes before recovery. The backend held nine session rows including two tombstones. The conflict survived restart. Custom resolution reached 119 hours, restored data reached 122 hours, and independent tag and duration changes reached 123 hours. Local then remote choices reached 126 hours. Offline unlock created no cloud session, one edit remained queued until reauthentication, and both devices ended at 127 hours. Device revocation from A produced the access-revoked state on B. All inputs were synthetic.

To repeat against local Docker, set the public variables in SUPABASE_SETUP.md, run npm.cmd run build, node scripts/electron-playwright-workspace-security.js and node scripts/electron-secure-session-smoke.js. Then set $env:SUPABASE_SERVICE_ROLE_KEY = $config.SERVICE_ROLE_KEY only for node scripts/electron-playwright-sync-acceptance.js. Clear that environment variable immediately afterward. The harness removes it from the Electron child environment. The optional --devices-only flag shortens the run to migration and device workflows.

## Windows packaged guest run c05bb47

A separate unconfigured renderer was built in dist/guest-renderer-1228. Electron Builder generated the unsigned x64 NSIS package in dist/guest-package-1228 with publishing disabled. The initial packaged launch timed out before window creation. Replacing the blocking missing-detector warning with an asynchronous dialog allowed the packaged guest smoke to pass. The unpacked executable reported app.isPackaged, the requested temporary user-data path, a file renderer and Guest control, production preload, no test workspace hook, and no renderer Node require. The ASAR check confirmed the configured entry point, absence of react-scripts, and no local Supabase endpoint in the bundled renderer.

The installer was never installed. Authenticated packaging, focus monitoring, signing and upgrade verification remain open. To reproduce, run scripts/verify-packaged-guest.ps1 from the repository root in a fresh PowerShell process. The wrapper was syntax-checked. Its component build, packaging and smoke steps were run separately.
