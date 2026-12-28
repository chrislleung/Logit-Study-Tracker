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
