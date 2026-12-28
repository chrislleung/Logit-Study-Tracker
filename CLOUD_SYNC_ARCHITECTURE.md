# Logit cloud-sync architecture

Status: local foundation implemented on `cloud-sync`; hosted authentication and backend acceptance remain pending.

## Principles

Logit remains guest-first. Dexie/IndexedDB is the immediate source of truth for local study actions. Cloud synchronization is an optional adapter around local records; a missing or unavailable Supabase configuration never prevents guest use.

The current local academic stores are `semesters`, `subjects`, `sessions`, `assessments`, and `gradeEntries`. Version 3 adds separate metadata stores (`syncOutbox`, `syncCheckpoints`, `syncConflicts`, and `workspaceMeta`) so existing record IDs and UI behavior are preserved.

## Boundaries

* `src/db.js`: local persistence and schema migrations.
* `src/cloudSync/`: platform-independent IDs, classification, retry, conflict, workspace, and protocol primitives.
* `public/main.js`: Electron process boundary (existing implementation; authentication must use a restricted preload/system browser before activation).
* `supabase/migrations/`: server schema, RLS, and transactional mutation RPC.

The sync protocol uses an idempotent operation ID, account-scoped record key, server revision journal, and durable client cursor. Realtime may wake a client, but journal catch-up is the correctness path.

## Profile isolation

`REACT_APP_LOGIT_PROFILE` explicitly names a guest, development, integration-test, or end-to-end profile. `workspaceName()` namespaces account and profile state. The current Electron shell still uses legacy renderer privileges and must be hardened before production authentication is enabled; no claim of OS-admin or malware resistance is made.

## Not yet activated

No hosted project, credentials, real data, OAuth provider, SMTP provider, Storage bucket, or production profile was touched. No real user data is included in this branch. Google/Apple, MFA, media transfer, shared timers, and account UI require the next implementation slices and external configuration.

The account menu now lives in the global header. SyncCenter.js observes Dexie conflicts, queue counts and deleted rows. The app mounts after authenticated vault recovery. See SYNC_PROTOCOL.md for mutation and cleanup behavior and SECURITY_MODEL.md for the on-disk boundaries.

## Local desktop implementation after c3a3442

The main process owns the browser callback, pending PKCE verifier, recent address list and OS-backed session file. AccountPanel performs fresh sign-in after switching, closes the previous workspace and routes each identity to a separate database. The guest migration owner marker prevents automatic copying into a second account on this profile. Old profiles without the marker need upgrade rehearsal.

The encrypted snapshot is authoritative even while unlocked. See SECURITY_MODEL.md for visible indexes and residual exposure. Protected transactions rewrite the snapshot. Separate encrypted assets avoid rewriting images on every record change. SharedTimer stores optimistic transitions in workspaceMeta and uses migration 006. The worker distributes finalized sessions. Sync Center can tombstone an overlapping entry while keeping recovery available.
