# Requirement traceability

| Requirement area | Implementation/evidence | Status |
|---|---|---|
| branch/worktree safety | `git worktree list`; `cloud-sync` checked out; Canvas worktree untouched | Complete |
| baseline regression | `npm.cmd test -- --watchAll=false --runInBand`: 12/12 baseline tests | verified |
| explicit isolated profiles | `.env.example`, `.env.test.example`, `src/cloudSync/profile.js`, `src/db.js` | Packaged guest profile location verified. Packaged authenticated mode verified (electron-packaged-account.js) |
| restricted Electron preload | `public/preload.js`, `public/main.js`, `src/App.js` | Verified packaged guest preload and isolated profile |
| production packaging | `package.json`, electron-builder | Unsigned NSIS and unpacked guest runtime verified. Packaged detector inference and connection verified. Signing, camera and installed upgrades pending |
| local schema versioning | `src/db.js` Dexie v1/v2/v3/v4/v5; `workspaceMigration.js` | Locally verified; encrypted-vault historical fixtures pending |
| stable IDs and relationship preservation | `src/cloudSync/ids.js`, v4 upgrade, `workspaceMigration.js`, `syncRelations.js`, migration tests | Locally verified through authenticated two-instance migration/restart acceptance; crash-recovery and broader historical fixtures pending |
| structured data inventory | `DATA_SYNC_INVENTORY.md`, `classification.js` | Implemented |
| durable sync metadata | Dexie `syncOutbox`, `syncCheckpoints`, `syncConflicts`, `workspaceMeta` | Implemented |
| atomic app mutation tracking | `src/cloudSync/persistence.js`, `src/classOperations.js`, routed `src/App.js` CRUD | Locally verified for core CRUD and class creation; import/legacy paths pending |
| field conflicts | worker.js, conflicts.js, SyncCenter.js | Electron verified independent edit merge, durable conflict across restart, local, remote and custom choices. Intervening edit and stale decision verified in Electron |
| recovery | migration 004, persistence.js, SyncCenter.js | Two-instance session restore and local SQL expiration verified. Parent and assignment restore, repeated restore, historical tombstone and orphan retention verified in Electron |
| retry primitives | `retry.js`, `src/cloudSync.test.js` | Locally verified; worker integration pending |
| Supabase ownership/RLS | `supabase/migrations/202612270001_cloud_sync_foundation.sql` | Locally verified with synthetic two-user smoke |
| server revision journal/RPC | same migration; local RPC smoke | Locally verified |
| device authorization/revocation | `202612270003_lifecycle_and_cleanup.sql` | Two-device remote revocation verified locally |
| deletion recovery/tombstones | migrations 001/003 | Implemented foundation; client recovery UI verified. Scheduled hosted cleanup pending |
| session security | `public/main.js`, `public/preload.js`, `src/cloudSync/supabaseClient.js`, `App.js`, `scripts/electron-secure-session-smoke.js` | Real Electron process smoke verified encrypted persistence, restart recovery, corruption rejection, and atomic replacement; local PKCE fixture and Auth API tests passed. Hosted provider and packaged sign-in pending |
| hosted Auth/OAuth/MFA/Storage | desktop-auth.js, AccountSecurity.js, local Supabase and Auth tests | Awaiting hosted verification / implementation |
| account lifecycle and offline unlock | `workspaceSecurity.js`, `AccountPanel.js`, `public/main.js`, `public/preload.js`, Dexie v5 `workspaceVault` | Electron verified snapshot rollback, ciphertext inspection, offline unlock, incorrect credentials and tampering. Broader isolation pending |
| bidirectional synchronization | `src/cloudSync/worker.js`, `supabaseClient.js`, `persistence.js`, durable checkpoints/outbox | In progress; authenticated two-renderer UI-created logs synchronized both directions with stable identities and restart recovery; offline restart and edit replay verified, additional fault matrix pending |
| shared timers | SharedTimer.js, timers.js, migration 006 | Two-device pause, restart, resume, concurrent stop and offline overlap review verified. Sleep and fault matrix pending |
| duplicate detection | `src/cloudSync/duplicates.js`, tests | Locally verified conservative identity-only behavior; migration integration pending |
| media transfer | PrivateDocuments.js and encrypted local assets | Local storage only. P2P and temporary Storage pending |
| account switching | AccountPanel.js and main IPC | Fresh sign-in, opt-in email recall and separate workspaces verified |
| desktop authentication | desktop-auth.js, test-desktop-auth.js, test-auth-flows.js | Local PKCE callbacks, email code, recovery and TOTP verified. Hosted linking pending |
| account/sync UI | App.js, AccountPanel.js, SyncCenter.js | Global header, pending counts, conflict review and deleted rows integrated. Account settings include device list, revocation and offline unlock. Other settings incomplete |
| portability/importer | `src/cloudSync/portability.js`, `AccountPanel.js` | In progress; JSON import/merge and JSON/CSV export locally verified; CSV round trip unit tested. Hidden direct profile importer pending |
| full E2E/fault/security verification | unit/build/local RLS, Electron secure-session smoke, encrypted-vault sync acceptance | In progress; additional browser, device and packaged tests pending |
| device sync authorization | migration 005, scripts/test-device-sessions.js, AccountSettings.js | Backend verified with real local Auth sessions including refresh. Electron UI revocation verified. Full Auth token invalidation and local data removal are outside this control. |
| bounded encrypted archive parts | `src/cloudSync/independentArchive.js`, `IndependentRecovery.js`, `public/independent-files.js` | **Implemented and locally verified**: 107 Jest tests, Node integration (129 MiB hashing, disk exhaustion, cancellation), 8/8 packaged Electron E2E criteria (loopback HTTPS, profile edit, interrupted restore rejection, independent recovery with byte-for-byte comparison, session restart, closed-profile scans, no plaintext markers) |
| independent archive portability | `IndependentRecovery.js`, `portability.js`, `ArchiveMedia.js` | **Implemented and locally verified**: Guest and authenticated recovery, media preview, class link validation, version preservation, review retention |
| historical backup merging | `AccountDeletion.js`, `developmentImport.js`, `portability.js` | **Implemented and locally verified**: Manual backup merge preserves deletions/totals, pre-import/guest slot merge, PDF recovery byte-for-byte, review items retained |
| unresolved relationship review | `SyncCenter.js`, `portability.js` | **Implemented and locally verified**: Ambiguous matches, ID collisions, numeric-only identities retained for review across reload |
| ambiguous duplicate review | `duplicates.js`, `portability.js` | **Implemented and locally verified**: Conservative identity-only behavior, existing records preserved, review items retained |
| administrator infrastructure warnings | `test-service-controls.js`, migration 017/018 | **Implemented and locally verified**: Capacity alerts, sync/media limits, retention scheduling verified |
| server-authoritative resource limits | migration 017/018, `test-service-controls.js` | **Implemented and locally verified**: Per-account sync limits, media limits, capacity alerts enforced |
| diagnostics consent and opt-out | `AccountPanel.js`, `test-service-controls.js`, migration 018 | **Implemented and locally verified**: Opt-in, single-field payload, separate consent per device, opt-out, erasure in local PostgreSQL |
| inactive entitlement structures | migration 018, `test-service-controls.js` | **Implemented and locally verified**: Private tables without client grants, no activation |
| inactive friendship/shared-course/group structures | migration 018, `test-service-controls.js` | **Implemented and locally verified**: Private tables without client grants, no activation |
| existing guest functionality | `verify-packaged-guest.ps1`, `browser-historical.js` | **Implemented and locally verified**: Packaged guest startup, detector inference, historical import (v1/v2), ambiguity handling, GIF/preferences |
