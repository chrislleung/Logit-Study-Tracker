# Cloud-sync progress

Updated: 2026-12-27. Branch: `cloud-sync`.

Status vocabulary is intentionally strict: a utility or migration is not marked complete until it is integrated and verified at the relevant boundary.

## Milestones

| Area | Status | Evidence / remaining work |
|---|---|---|
| Repository/worktree safety | Complete | `cloud-sync` branch; Canvas and `main` worktrees untouched; commit `9750fcc` pushed |
| Architecture audit and inventory | Locally verified | `DATA_SYNC_INVENTORY.md`, architecture/security docs |
| Isolated profile database names | Implemented | `src/db.js`, `src/cloudSync/profile.js`; packaged Electron profile verification pending |
| Electron renderer boundary | Locally verified | `public/preload.js`, hardened BrowserWindows; packaged runtime verification pending |
| Electron Windows packaging | Locally verified | `npm.cmd run electron:build`; unsigned NSIS/unpacked artifacts generated and ignored |
| Stable IDs and schema migration | Locally verified | Dexie v4 migration; relationship-aware guest migration remaps semester/subject foreign keys, queues imported records, and exposes a pre-migration backup callback; broader crash-recovery fixtures pending |
| Atomic local outbox writes | Locally verified | `src/cloudSync/persistence.js` now scopes relationship parents and `syncOutbox` in one transaction; generated stable IDs and update identity preservation are covered; import/export and legacy external mutation paths still need audit |
| Supabase schema/RLS/RPC | Locally verified | CLI 3.8.0 + Docker; migration reset; synthetic two-user RPC/RLS check passed |
| Device/account lifecycle foundations | Implemented | Forward migration `202612270003_lifecycle_and_cleanup.sql`; UI and scheduled hosted cleanup pending |
| Authentication/session persistence | In progress | Real Electron child-process smoke test verifies encrypted persistence, restart recovery, corruption rejection, and atomic replacement; PKCE, MFA, provider verification, and packaged UI verification pending |
| Account switching/offline unlock | In progress | Account-specific DB naming, guest migration, encrypted workspace vault, OS-backed account key IPC, account/workspace-bound AES-GCM, encrypted crash-recovery snapshots, stale-open plaintext cleanup, and lock/unlock UI are implemented; isolated Electron acceptance verifies ciphertext inspection, locked-table clearing, offline unlock/relock, wrong credentials, tamper rejection, crash recovery, and account isolation; private media/backups and full authenticated profile acceptance remain pending |
| Bidirectional synchronization worker | In progress | Real REST RPC push, stable relationship-aware journal pull, retry state, pending-operation conflict persistence with idempotent open-conflict updates, durable cursor advancement, and 5s worker integrated; authenticated UI-created logs now synchronize A→B and B→A with identity/relationship checks; edit/offline/conflict matrix pending |
| Shared timers | Not started | Protocol and UI pending |
| Timer/duplicate protocol foundations | Implemented | `src/cloudSync/timers.js`, `duplicates.js`; backend/UI integration pending |
| Hybrid media transfer | Not started | WebRTC/fallback/expiration/cleanup pending |
| Sync Center/account UI | In progress | Guest/account panel and status indicator integrated; full Sync Center/conflict UI pending |
| CSV/JSON portability/importer | In progress | JSON import/merge and JSON/CSV export integrated in account panel; CSV import mapping and hidden Electron profile importer pending |
| Comprehensive E2E/fault/security tests | In progress | Secure-session, Playwright launch/isolation, authenticated two-instance UI migration, bidirectional UI edit/delete, scoped offline replay, backend tombstones, encrypted-vault startup regression, crypto tamper/context tests, and durable conflict/tombstone unit tests are green; direct profile ciphertext, offline-unlock, browser-context, and full workspace-encryption matrices remain pending |
| Hosted staging/production setup | Awaiting hosted verification | No hosted project or credentials authorized/used |

## Current verification

* Current automated tests: 32 passed across 3 suites with `npm.cmd test -- --watchAll=false --runInBand`, including AES-GCM tamper/context-binding, offline-key account/PIN rejection, durable conflict resolution, and local tombstone restoration tests. Electron workspace-security acceptance, secure-session, and two-instance profile-isolation smokes also passed.
* Production React build: passed.
* Local Supabase CLI: 3.8.0; Docker stack started; migration reset passed.
* Synthetic local backend smoke: authenticated RPC accepted, owner read returned one row, second-account read returned zero rows, direct REST insert was denied.
* Authenticated Electron acceptance: two isolated instances created/sign-in to one synthetic account through the UI, migrated 100h + 20h guest data, created and edited logs in both directions, deleted logs, replayed add/edit/delete mutations while one instance was offline across restart, then converged to 115h/7 active sessions with 9 stored rows (2 tombstones) per device, matched the backend, and finished with zero pending outbox operations while the new encrypted-vault startup path was active.

## Ordered execution roadmap

1. **Continuous synchronization and fault recovery — current.** Files: `src/cloudSync/persistence.js`, `worker.js`, `scripts/electron-playwright-sync-acceptance.js`. Acceptance: UI edits/deletes, scoped offline restart, exact identities, relationships, tombstone retention, and totals converge without duplication. Verified: migration, bidirectional UI edits/deletes, offline replay across restart, backend ownership, and restart. Next: timeout/lost-response retry coverage and same-field conflict resolution.
2. **Encrypted academic workspaces and offline unlocking — current.** Files: `src/cloudSync/workspaceSecurity.js`, `src/db.js`, `workspaceMigration.js`, Electron key IPC/preload, and `AccountPanel.js`. Implemented: AES-GCM vault envelopes, versioned Dexie vault schema, OS-backed account-key wrapping, authenticated account-key access, PBKDF2/AES-GCM offline credential wrapping, lock/unlock lifecycle, and explicit offline UI. Verified: encrypted-vault initialization is active during authenticated two-instance acceptance without regressing synchronization. Next: direct ciphertext-at-rest inspection, incorrect-credential/corruption tests, and offline unlock/relock acceptance.
3. **Authentication and device security — in progress.** Files: `src/cloudSync/supabaseClient.js`, Electron auth IPC/preload, backend lifecycle migrations. Acceptance: PKCE/OAuth callback validation, recovery/passwordless, MFA, device registration/revocation. Verified: password signup/sign-in and secure session persistence. Next: device registry/revocation enforcement.
4. **Account settings and Sync Center — pending.** Files: `src/App.js`, `AccountPanel.js`, new Sync Center components. Acceptance: profile/switching, pending/failed/conflict/migration/deletion queues with real resolution actions. Verified: guest/account panel only. Next: conflict list and resolution controls.
5. **Cross-device study timers — protocol only.** Files: `src/cloudSync/timers.js`, `App.js`. Acceptance: shared timer transitions, restart/network recovery, one final session, overlap resolution. Verified: protocol unit tests only. Next: connect timer state to tracker UI and acceptance harness.
6. **Hybrid media transfer — pending.** Files: new media metadata/transfer modules and Supabase Storage policies. Acceptance: P2P-first, authenticated fallback, integrity, expiry/cleanup, resume/cancel/conflicting versions. Verified: none. Next: metadata schema and local Storage fallback proof.
7. **Development-profile importer and portability — in progress.** Files: `workspaceMigration.js`, `portability.js`, `AccountPanel.js`. Acceptance: preview, backup/restore, relationship/file preservation, duplicate/deletion policy, authenticated sync. Verified: JSON/CSV export and guest migration. Next: hidden profile discovery and source snapshot importer.
8. **Remaining backend infrastructure — in progress.** Files: `supabase/migrations`, RLS/RPC, lifecycle/cleanup jobs. Acceptance: deletion recovery, cleanup, telemetry/entitlement/future collaboration foundations, adversarial RLS. Verified: local migration/RPC/RLS smoke. Next: tombstone recovery RPC and cleanup tests.
9. **Release verification — pending.** Files: scripts, packaging config, deployment docs. Acceptance: browser-context/engine fault injection, dependency audit, packaged Windows runtime, hosted staging, rollback. Verified: production build and local Electron smoke. Next: package verification after sync fault matrix.

**Next actionable task:** integrate the durable conflict resolver and tombstone restoration into the user-facing Sync Center/recovery UI, then run authenticated two-instance conflict and server-authoritative restore acceptance against local Supabase.

## Release blockers

Encrypted academic workspaces/offline unlock, account switching hardening, bidirectional edit/offline/conflict convergence, shared timers, media, hosted staging, and real-data acceptance remain release-blocking. No production-ready claim is made.
