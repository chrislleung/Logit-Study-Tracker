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
| Atomic local outbox writes | In progress | `src/cloudSync/persistence.js`, `classOperations.js`, and core App CRUD are routed; import/export and legacy external mutation paths still need audit |
| Supabase schema/RLS/RPC | Locally verified | CLI 3.8.0 + Docker; migration reset; synthetic two-user RPC/RLS check passed |
| Device/account lifecycle foundations | Implemented | Forward migration `202612270003_lifecycle_and_cleanup.sql`; UI and scheduled hosted cleanup pending |
| Authentication/session persistence | In progress | Real Electron child-process smoke test verifies encrypted persistence, restart recovery, corruption rejection, and atomic replacement; PKCE, MFA, provider verification, and packaged UI verification pending |
| Account switching/offline unlock | In progress | Account-specific DB naming and guest migration; encrypted offline unlock and full switch lifecycle pending |
| Bidirectional synchronization worker | In progress | Real REST RPC push, stable relationship-aware journal pull, retry state, pending-operation conflict persistence with idempotent open-conflict updates, durable cursor advancement, and 5s worker integrated; authenticated migration/restart convergence passed; edit/offline/conflict matrix pending |
| Shared timers | Not started | Protocol and UI pending |
| Timer/duplicate protocol foundations | Implemented | `src/cloudSync/timers.js`, `duplicates.js`; backend/UI integration pending |
| Hybrid media transfer | Not started | WebRTC/fallback/expiration/cleanup pending |
| Sync Center/account UI | In progress | Guest/account panel and status indicator integrated; full Sync Center/conflict UI pending |
| CSV/JSON portability/importer | In progress | JSON import/merge and JSON/CSV export integrated in account panel; CSV import mapping and hidden Electron profile importer pending |
| Comprehensive E2E/fault/security tests | In progress | Secure-session, Playwright launch/isolation, and authenticated two-instance local Supabase migration/restart acceptance are green; browser-context, backend-engine, offline/edit/conflict, and workspace-encryption matrices remain pending |
| Hosted staging/production setup | Awaiting hosted verification | No hosted project or credentials authorized/used |

## Current verification

* Current automated tests: 27 passed across 2 suites with `npm.cmd test -- --watchAll=false --runInBand`.
* Production React build: passed.
* Local Supabase CLI: 3.8.0; Docker stack started; migration reset passed.
* Synthetic local backend smoke: authenticated RPC accepted, owner read returned one row, second-account read returned zero rows, direct REST insert was denied.
* Authenticated Electron acceptance: two isolated instances created/sign-in to one synthetic account through the UI, migrated 100h + 20h guest data, converged to 120h/5 sessions per device, matched 120h/9 backend records, and preserved the result across restart with zero pending outbox operations.

## Release blockers

Encrypted academic workspaces/offline unlock, account switching hardening, bidirectional edit/offline/conflict convergence, shared timers, media, hosted staging, and real-data acceptance remain release-blocking. No production-ready claim is made.
