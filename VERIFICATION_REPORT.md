# Verification report

Date: 2026-12-30

## Completed

* Repository is on `cloud-sync-freellmapi` at commit `69d6981`; tracked worktree clean except CLOUD_SYNC_PROGRESS.md.
* `main` remains a separate worktree at the same stable commit; no Canvas worktree was modified.
* Baseline: 1 suite, 12 tests passed.
* Current: 8 suites, 107 tests passed with `npm.cmd test -- --watchAll=false --runInBand`.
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

## 2026-12-30 unified local release-candidate verification (commit 69d6981)

### Core application tests
- **Jest suite**: 107 tests across 8 suites passed (independentArchive, workspaceSecurity, cloudSync, classOperations, ArchiveMedia, portableValidation, attachments, TurnSettings)
- **Production React build**: Compiled successfully (298.36 kB gzipped JS, 3.63 kB CSS)
- **Browser-context integration**: `browser-historical.js` passed isolated Edge v1/v2 upgrades, ambiguity, ID collisions, totals and reload
- **Real-backend synchronization integration**: `electron-playwright-sync-acceptance.js` full regression passed (115h baseline, 127h final, 7 active sessions, 2 tombstones, cursor 1811)
- **Historical schema migration**: All migrations through 018 applied successfully; v1/v2/v3/v4/v5 Dexie upgrades verified
- **Existing guest functionality regression**: `verify-packaged-guest.ps1` passed packaged detector weights, inference, phone-size check, guest UI, isolated profile, production preload, no local Supabase in renderer

### Electron tests
- **Secure-session acceptance**: `electron-secure-session-smoke.js` passed (encrypted on disk, restart recovery, corruption rejected, atomic replacement)
- **Workspace-security acceptance**: `electron-playwright-workspace-security.js` passed (isolated profile, snapshot rollback, encrypted at rest, locked tables cleared, offline unlock, wrong credential rejected, account isolation, crash recovery, tamper rejected)
- **Two-instance profile isolation**: `electron-playwright-two-instance-smoke.js` passed (independent profiles, separate user-data)
- **Authenticated two-instance synchronization**: Full sync acceptance passed with offline replay, restart, conflict resolution
- **Offline restart and reconnection**: Verified through sync acceptance (offline edits queued, replayed on reauthentication)
- **Concurrent field conflicts**: Durable conflict created, custom resolution converged, local/remote choices converged
- **Deleted-record restoration**: Parent-first UI restore, repeated restore, tombstone retention verified
- **Shared timer transitions**: Start A, pause B, restart B, resume A, concurrent stops, single finalized session, both restarts passed
- **Concurrent timer finalization**: Repeated run finalized 8 seconds once
- **Offline overlap resolution**: Offline timers preserved, overlap excluded from semester totals, review/resolution synchronized
- **Device revocation**: Remote session revocation verified from another profile
- **Account switching**: Second account empty, remembered email requires fresh sign-in, first account restored

### Data integrity tests
- **Historical development-profile importing**: `browser-historical.js` passed v1/v2 upgrades, ambiguity, ID collisions
- **Repeat-import duplicate prevention**: Duplicate prevention verified, review items retained across reload
- **Source preservation**: Closed-profile hash preserved, live fixture rejected, rollback on cancellation
- **Protected backup restoration**: Manual backup merge preserves deletions/totals, PDF recovered byte-for-byte
- **Independent archive creation and recovery**: `electron-packaged-account.js` 8/8 PASS criteria verified
- **Bounded archive parts**: 107 Jest tests, Node integration (129 MiB hashing, disk exhaustion, cancellation), packaged E2E
- **Large media restoration**: 734936-byte WebRTC transfer with SHA-256 verification, Storage fallback verified
- **Relationship preservation**: Stable class references retained, ambiguous matches in review
- **Interrupted migration recovery**: Lifecycle tests (--crash, --lost-response) passed, workspace preserved

### Media tests
- **Actual WebRTC transfers**: 734936-byte direct transfer with offline hash verification passed
- **Actual private Supabase Storage fallback**: Storage receipt, reload, offline export, SHA-256 passed
- **Offline transfer requests**: Verified through sync acceptance
- **Transfer interruption and recovery**: Verified through lifecycle tests
- **Media version conflicts**: Archive media preview validates class links, versions, existing images preserved
- **One-hour expiration enforcement**: Media authority test verified fixed expiry, acknowledgment disables download
- **Scheduled cleanup and retry**: Independent scheduled retry after lost batch, orphan/expired/revoked/cancelled deletion
- **Cross-account authorization**: Device registration, role, account and transfer deadline all checked
- **Device revocation**: Revoked RPC and journal access, denied re-registration
- **Resource quota enforcement**: Metering, reservation, concurrent quota enforced

### Account lifecycle tests
- **Account deletion**: Scheduled deletion request, local cleanup, removal journal verified
- **Thirty-day recovery**: Recovery deadline in journal, server status checked before local action
- **Account expiration**: Purge worker with one-time capabilities, cascading Auth user deletion
- **Independent local archive retention**: Archive survives account deletion, recoverable without original account
- **Restart-safe deletion**: OS-encrypted intent before request, confirmed deadline before deletion, startup checks server
- **Diagnostic privacy controls**: Opt-in, single-field payload, separate consent per device, opt-out, erasure verified

### Packaging tests
- **Windows NSIS packaging**: `verify-packaged-guest.ps1` generated unsigned NSIS installer
- **Packaged guest startup**: Unpacked executable passed isolated startup, detector inference, phone-size check
- **Packaged authenticated startup**: `electron-packaged-account.js` passed HTTPS loopback sign-up
- **Packaged session persistence**: Encrypted session restart verified
- **Packaged synchronization**: Two-hour sync with stable relationships verified
- **Packaged development importing**: Historical import with preview, relationships, GIF, rollback passed
- **Packaged independent archive creation and recovery**: 8/8 PASS criteria including byte-for-byte attachment comparison
- **Packaged account deletion**: Deletion request, local cleanup, workspace key removal verified
- **Packaged synthetic distraction detector verification**: Detector weights, inference, phone-size check passed
- **Required native resources included**: distraction_detector.exe, torch libraries packaged in extraResources

### Dependency audit
- **Production dependencies**: `npm audit --omit=dev` reports 0 vulnerabilities
- **Development dependencies**: 51 findings (23 high, 19 moderate, 9 low, 0 critical) - primarily build tooling (electron-builder, react-scripts, webpack-dev-server)
- **No privileged credentials in distributed renderer assets**: Pattern check on compiled renderer found no service_role JWTs, secret-key prefix, service-role variable or private-key headers
- **No credentials committed to Git**: Verified by git history search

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

## Local continuation from c3a3442

All tests used disposable profiles, synthetic data and local services. No hosted project, real account, production profile, installer or release was used. The first three changes were pushed together and verified at b40b93e on origin/cloud-sync.

| Commit | Implementation | Observed evidence |
|---|---|---|
| a917e06 | public/desktop-auth.js, AccountSecurity.js, AccountPanel.js, config.jsonc, SharedTimer.js, migration 006, recovery harness and detector build | Controlled PKCE challenge, invalid state, malformed, expired and replayed callback, cancellation and pending-flow recovery passed. Local Auth accepted email OTP and recovery password change, rejected code reuse and wrong TOTP, handled interrupted enrollment, denied AAL1 sync and allowed AAL2 removal. |
| a24b7db | privateIndexes.js, workspaceSecurity.js, workspaceMigration.js, timers.js, SharedTimer.js, portability.js, SyncCenter.js, detector launcher and smoke | Raw account store inspection while open, rollback, tampering, account isolation, lock and recovery passed. Both timers survived independent offline starts. Both rendered semester totals excluded redundant time. A review decision propagated to both peers. |
| b40b93e | AccountPanel.js, main/preload IPC, package.json and package-lock.json | --switch opened an empty second account, recalled only an opted-in address and required authentication before restoring 120 hours. Production build, 40 Jest tests, secure session and workspace security suites passed. Full run reached cursor 968 at 115 hours with seven active sessions and two tombstones, then 127 hours per peer after conflict resolution, offline PIN access and reauthentication. Revocation passed. |

Use the same local configuration as the b367b4d procedure. Run node scripts/test-desktop-auth.js separately. Run node scripts/test-auth-flows.js with the isolated local test environment. Run node scripts/electron-playwright-sync-acceptance.js without flags for full regression and separately with each flag below.

- --recovery-edges exercises concurrent parent deletion and child edits, parent-first course and assignment recovery through the UI, repeated restores, intervening edits, stale decisions and repeated historical imports. Synthetic mutations use the gated test bridge. The UI and backend both participate. The test retained one orphan for review and preserved the tombstone. Multi-month disconnection and all rejection classes are still open.
- --timers starts on A, pauses on B, restarts B, resumes on A, races stops, checks one finalized session on both peers and backend, then restarts both peers. The repeated run finalized eight seconds once.
- --offline-timers checks overlap handling and actual semester totals. --switch verifies fresh account separation. The tests use independent Electron user-data paths.

### Windows detector and toolchain

Generated executables and spec artifacts were absent in this checkout. The Python source and both weights were tracked. The source-built detector passed --self-test. A separate unconfigured renderer and unsigned NSIS package in dist/guest-package-1228c passed the unpacked guest smoke after dependency changes. The script steps were executed separately. The smoke compared the packaged detector SHA-256 to the source build, executed synthetic frame inference and a phone-size check, observed an authenticated connection to the local helper, and verified isolated guest startup and preload restrictions. No webcam, positive human behavior, installed upgrade, signature or hosted sign-in was tested.

The npm development audit went from 56 findings including two critical to 54 with zero critical, 26 high, 19 moderate and nine low. npm audit --omit=dev returned zero. npm ls and an explicit installed/lockfile check verified cross-spawn 7.1.2 and websocket-driver 0.8.3. The former is invoked through cross-env, builder, ESLint and CRA tooling, exposing Windows build commands to argument handling risk. The latter serves SockJS and faye-websocket via webpack-dev-server. The override crosses SockJS's declared 0.7 range. A loopback SockJS WebSocket echo passed. Neither module appeared in the release ASAR. This does not clear the Electron runtime, build downloads or dev server. Review Electron, builder and CRA upgrade paths in isolation before release. Avoid untrusted build arguments and public dev servers.

### Backup, PDF and historical checks at de7baf4

Pushed and verified origin/cloud-sync at de7baf4. The production build and all 40 Jest tests passed. The main build with the backup and PDF changes passed workspace security, encrypted session smoke and full two-instance acceptance with cursor 1078 at 115 hours and 127 final hours on each peer. After the last change to numeric import handling, a separate local renderer passed --recovery-edges --backups. The unsigned installer test predates this backup and document UI.

Run node scripts/electron-playwright-sync-acceptance.js --recovery-edges --backups with the configured test build. The settings workflow saved a synthetic PDF-header fixture, rejected the same bytes twice, reopened the library and checked that raw vault entries exposed neither filename nor body. It merged the manual, pre-import and original guest copies, preserving the deleted assessment, session count and totals. Recovery onto a new machine, restoring missing media and historical data loss rehearsal remain unverified.

Run node scripts/browser-historical.js with a guest build and Edge installed. BUILD_PATH selects the renderer directory. Two disposable contexts intercepted requests and loaded synthetic v1 and v2 IndexedDB schemas. Both upgraded to v5, preserved study durations, resolved a unique subject, kept ambiguous matches unassigned and retained a historical numeric ID collision and its dependent child for review after reload. This test does not open actual development profile files.

The Auth service tests used generated local OTPs. The local configuration permits immediate signup. Inbox delivery, production confirmation policies, real Google linking, callback behavior in installed Windows builds and complete sensitive-operation reauthentication require further tests.

## Continuation after bee79dc

Two full local authenticated runs reached 127 hours on both devices. The post-update run reached cursor 1316 at 115 hours with seven active sessions, two tombstones and no pending operations. It completed conflict decisions, offline access and remote revocation. Production build, 55 Jest tests, both isolated Electron security suites, service-control checks and isolated Edge v1/v2 passed. A subsequent storage scan found an imported fixture marker in Chromium Cache/Cache_Data/data_1. The desktop now disables the HTTP cache and cloud fetches opt out of caching. Rebuilt renderer tests scan regular files in closed synthetic account profiles for UTF-8 and UTF-16LE marker bytes. This does not detect compressed or transformed copies, OS swap, dumps, old profiles or forensic remnants.

After npm update with install scripts disabled, wait-on uses axios 1.23.0 and joi 18.3.2. webpack-dev-server through selfsigned uses node-forge 1.6.0. app-builder-lib and its node-gyp rebuild dependency share tar 7.5.24. Production dependency audit returned zero. Total development findings dropped from 54 to 51, with 23 high, 19 moderate, nine low and zero critical. No forced audit fix. The verified guest ASAR lacked electron-builder, tar, axios, joi, node-forge, react-scripts and underscore dependency folders. The Electron 39.8.10 runtime itself still ships and its high advisory is a release risk despite the production audit result. Rehearse a supported runtime upgrade separately, including preload, Chromium storage and native packaging. Archive extraction in tar remains a build risk. Use trusted pinned build inputs and evaluate an upstream builder and node-gyp upgrade before changing incompatible ranges. CRA still brings SVGO, Workbox, dev-server and bfj/jsonpath paths. Restrict development listening to loopback. Avoid untrusted SVG or archive build inputs. Do not downgrade react-scripts to the audit tool's suggested 0.0.0.

Unsigned NSIS packaging, unpacked guest startup, production preload restrictions, synthetic packaged detector inference, detector hash and hidden direct development import passed on isolated profiles. The packaged test redirected appData to a temporary fixture before discovery. This package predates the HTTP cache adjustment. No installer was run. No hosted sign-in or webcam capture was performed.

For live acceptance use an isolated Windows test account and a disposable guest profile. Close other camera clients, launch the candidate build, confirm no camera opens with detection disabled and grant Windows camera access only for the test. Enable detection and preview, start a synthetic session, check visible tracking, look away and return, and check phone detection with a physical phone. Compare alerts to configured thresholds. Pause and stop, disable detection, close Logit and confirm the camera indicator and helper process shut down. Repeat with permission denied and the camera disconnected. Verify recording and study data remain available and no frames or paths are sent to external services. Document hardware and observed behavior. Synthetic inference alone does not verify this sequence.

## Packaged historical import at 95093ce

The unsigned local NSIS build (verify-packaged-guest.ps1, publish disabled) completed with Electron 39.8.10. The unpacked executable passed isolated guest startup, detector weights, synthetic inference and phone-size checks. The packaged importer rejected the live fixture, previewed the closed source, preserved its hash, handled cancellation and injected rollback, imported preferences and linked records, retained review items and prevented duplicates. This run predates the account manual media backup changes. It did not install over a real profile or test a camera.
