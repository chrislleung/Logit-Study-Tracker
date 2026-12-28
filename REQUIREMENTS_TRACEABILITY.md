# Requirement traceability

| Requirement area | Implementation/evidence | Status |
|---|---|---|
| branch/worktree safety | `git worktree list`; `cloud-sync` checked out; Canvas worktree untouched | Complete |
| baseline regression | `npm.cmd test -- --watchAll=false --runInBand`: 12/12 baseline tests | verified |
| explicit isolated profiles | `.env.example`, `.env.test.example`, `src/cloudSync/profile.js`, `src/db.js` | Locally verified; packaged profile pending |
| restricted Electron preload | `public/preload.js`, `public/main.js`, `src/App.js` | Locally build-verified; packaged runtime pending |
| production packaging | `package.json`, electron-builder | Locally verified; code signing and installer acceptance pending |
| local schema versioning | `src/db.js` Dexie v1/v2/v3/v4/v5; `workspaceMigration.js` | Locally verified; encrypted-vault historical fixtures pending |
| stable IDs and relationship preservation | `src/cloudSync/ids.js`, v4 upgrade, `workspaceMigration.js`, `syncRelations.js`, migration tests | Locally verified through authenticated two-instance migration/restart acceptance; crash-recovery and broader historical fixtures pending |
| structured data inventory | `DATA_SYNC_INVENTORY.md`, `classification.js` | Implemented |
| durable sync metadata | Dexie `syncOutbox`, `syncCheckpoints`, `syncConflicts`, `workspaceMeta` | Implemented |
| atomic app mutation tracking | `src/cloudSync/persistence.js`, `src/classOperations.js`, routed `src/App.js` CRUD | Locally verified for core CRUD and class creation; import/legacy paths pending |
| conflict primitives | `conflicts.js`, `src/cloudSync.test.js` | Locally verified; server convergence pending |
| retry primitives | `retry.js`, `src/cloudSync.test.js` | Locally verified; worker integration pending |
| Supabase ownership/RLS | `supabase/migrations/202612270001_cloud_sync_foundation.sql` | Locally verified with synthetic two-user smoke |
| server revision journal/RPC | same migration; local RPC smoke | Locally verified |
| device authorization/revocation | `202612270003_lifecycle_and_cleanup.sql` | Implemented; local adversarial and UI tests pending |
| deletion recovery/tombstones | migrations 001/003 | Implemented foundation; client recovery UI and scheduled hosted cleanup pending |
| session security | `public/main.js`, `public/preload.js`, `src/cloudSync/supabaseClient.js`, `App.js`, `scripts/electron-secure-session-smoke.js` | Real Electron process smoke verified encrypted persistence, restart recovery, corruption rejection, and atomic replacement; OAuth, MFA, and full packaged UI verification pending |
| hosted Auth/OAuth/MFA/Storage | documented boundaries only | Awaiting hosted verification / implementation |
| account lifecycle and offline unlock | `workspaceSecurity.js`, `AccountPanel.js`, `public/main.js`, `public/preload.js`, Dexie v5 `workspaceVault` | Implemented locally; direct ciphertext/incorrect-credential/offline relock acceptance pending |
| bidirectional synchronization | `src/cloudSync/worker.js`, `supabaseClient.js`, `persistence.js`, durable checkpoints/outbox | In progress; authenticated two-renderer UI-created logs synchronized both directions with stable identities and restart recovery; edits/offline/fault matrix pending |
| shared timers | `src/cloudSync/timers.js` | Implemented protocol foundation; cross-device backend/UI integration pending |
| duplicate detection | `src/cloudSync/duplicates.js`, tests | Locally verified conservative identity-only behavior; migration integration pending |
| media transfer | no integrated implementation | Not started |
| account/sync UI | no integrated implementation | Not started |
| portability/importer | `src/cloudSync/portability.js`, `AccountPanel.js` | In progress; JSON import/merge and JSON/CSV export locally verified; CSV import mapping and hidden profile importer pending |
| full E2E/fault/security verification | unit/build/local RLS, Electron secure-session smoke, encrypted-vault sync acceptance | In progress; lock/offline/corruption matrix pending |
