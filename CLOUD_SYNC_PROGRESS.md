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
| Stable IDs and schema migration | Locally verified | Dexie v4 migration; relationship-aware guest migration remaps semester/subject foreign keys and exposes a pre-migration backup callback; historical Electron fixture coverage pending |
| Atomic local outbox writes | In progress | `src/cloudSync/persistence.js`, `classOperations.js`, and core App CRUD are routed; import/export and legacy external mutation paths still need audit |
| Supabase schema/RLS/RPC | Locally verified | CLI 3.8.0 + Docker; migration reset; synthetic two-user RPC/RLS check passed |
| Device/account lifecycle foundations | Implemented | Forward migration `202612270003_lifecycle_and_cleanup.sql`; UI and scheduled hosted cleanup pending |
| Authentication/session persistence | In progress | Real Electron child-process smoke test verifies encrypted persistence, restart recovery, corruption rejection, and atomic replacement; PKCE, MFA, provider verification, and packaged UI verification pending |
| Account switching/offline unlock | In progress | Account-specific DB naming and guest migration; encrypted offline unlock and full switch lifecycle pending |
| Bidirectional synchronization worker | In progress | Real REST RPC push, paginated journal pull, retry state, conflict persistence, durable cursor advancement, and 5s worker integrated; bootstrap race handling and full convergence pending |
| Shared timers | Not started | Protocol and UI pending |
| Timer/duplicate protocol foundations | Implemented | `src/cloudSync/timers.js`, `duplicates.js`; backend/UI integration pending |
| Hybrid media transfer | Not started | WebRTC/fallback/expiration/cleanup pending |
| Sync Center/account UI | In progress | Guest/account panel and status indicator integrated; full Sync Center/conflict UI pending |
| CSV/JSON portability/importer | In progress | JSON import/merge and JSON/CSV export integrated in account panel; CSV import mapping and hidden Electron profile importer pending |
| Comprehensive E2E/fault/security tests | In progress | Real Electron secure-session smoke, Playwright built-renderer launch, and two-instance profile-isolation smoke are green; authenticated convergence, browser-context, backend-engine, and fault/security matrices remain pending |
| Hosted staging/production setup | Awaiting hosted verification | No hosted project or credentials authorized/used |

## Current verification

* Current automated tests: 24 passed across 2 suites with `npm.cmd test -- --watchAll=false --runInBand`.
* Production React build: passed.
* Local Supabase CLI: 3.8.0; Docker stack started; migration reset passed.
* Synthetic local backend smoke: authenticated RPC accepted, owner read returned one row, second-account read returned zero rows, direct REST insert was denied.
* Vertical slice code path: AccountPanel → local account DB selection/migration → durable outbox → authenticated RPC → journal pull is integrated, but actual two-renderer Electron workflow remains pending.

## Release blockers

Authentication security, actual account workspace switching, migration rehearsal, bidirectional sync convergence, shared timers, media, Electron hardening, hosted staging, and real-data acceptance remain release-blocking. No production-ready claim is made.
