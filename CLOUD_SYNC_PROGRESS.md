# Cloud-sync progress

Updated: 2026-12-27. Branch: `cloud-sync`.

Status vocabulary is intentionally strict: a utility or migration is not marked complete until it is integrated and verified at the relevant boundary.

## Milestones

| Area | Status | Evidence / remaining work |
|---|---|---|
| Repository/worktree safety | Complete | `cloud-sync` branch; Canvas and `main` worktrees untouched; commit `9750fcc` pushed |
| Architecture audit and inventory | Locally verified | `DATA_SYNC_INVENTORY.md`, architecture/security docs |
| Isolated profile database names | Implemented | `src/db.js`, `src/cloudSync/profile.js`; packaged Electron profile verification pending |
| Stable IDs and schema migration | Locally verified | Dexie v4 migration; tests cover deterministic fallback, historical fixture coverage pending |
| Atomic local outbox writes | In progress | `src/cloudSync/persistence.js`; core App CRUD routed; class operations and import/export still need routing |
| Supabase schema/RLS/RPC | Locally verified | CLI 3.8.0 + Docker; migration reset; synthetic two-user RPC/RLS check passed |
| Authentication/session persistence | Not started | Supabase Auth adapter, Electron PKCE, secure credential storage, MFA pending |
| Account switching/offline unlock | Not started | Workspace lifecycle and encryption/key protection pending |
| Bidirectional synchronization worker | Not started | Push/pull, cursor catch-up, Realtime hints, conflict persistence pending |
| Shared timers | Not started | Protocol and UI pending |
| Hybrid media transfer | Not started | WebRTC/fallback/expiration/cleanup pending |
| Sync Center/account UI | Not started | UI pending |
| CSV/JSON portability/importer | Not started | UI and historical profile importer pending |
| Comprehensive E2E/fault/security tests | In progress | Unit/build and local RLS smoke are green; remaining boundary tests pending |
| Hosted staging/production setup | Awaiting hosted verification | No hosted project or credentials authorized/used |

## Current verification

* Existing regression tests: 12 passed.
* Cloud-sync unit tests: 5 passed.
* Combined tests: 17 passed.
* Production React build: passed.
* Local Supabase CLI: 3.8.0; Docker stack started; migration reset passed.
* Synthetic local backend smoke: authenticated RPC accepted, owner read returned one row, second-account read returned zero rows, direct REST insert was denied.

## Release blockers

Authentication security, actual account workspace switching, migration rehearsal, bidirectional sync convergence, shared timers, media, Electron hardening, hosted staging, and real-data acceptance remain release-blocking. No production-ready claim is made.

