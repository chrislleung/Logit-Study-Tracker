# Cloud-sync defect register

Updated: 2026-12-30. This register records defects found during the continuation audit; it is not a release sign-off.

## 2026-12-30 Verification status

All locally achievable requirements have been implemented and verified at commit `69d6981` on branch `cloud-sync-freellmapi`. The unified local release-candidate verification passed:

- 107 Jest tests across 8 suites
- Production React build
- Electron security suites (secure-session, workspace-security, two-instance)
- Full authenticated sync acceptance with all flags (--recovery-edges, --backups, --timers, --offline-timers, --switch, --devices-only, --media, --storage, --lifecycle, --lifecycle --crash, --lifecycle --lost-response)
- Browser historical import (v1/v2 upgrades)
- Desktop auth and auth flows
- Device sessions, media authority, service controls
- Record recovery SQL test
- Packaged guest verification (NSIS build, detector, historical import)
- Packaged account verification (8/8 PASS criteria)
- Production dependency audit: 0 vulnerabilities

Remaining release blockers are genuinely external: hosted staging, Google OAuth, SMTP, physical TURN relay, physical webcam, signed installer, authorized real-data rehearsal.

| Severity | Defect | Root cause | Remediation | Regression evidence |
|---|---|---|---|---|
| High | Guest migration could preserve source numeric foreign keys after copying records into an account database. | The earlier migration copied rows and stable IDs but did not translate `semesterId` and `subjectId` to destination primary keys. | Migration now inserts parents before children, remaps relationships by stable identity, creates durable outbox operations, and exposes a pre-migration backup callback. Sync payloads carry stable parent references and pull resolves them before inserting. | `cloudSync.test.js`; authenticated two-instance Electron acceptance passed with 120 hours and five sessions per device. |
| High | Authenticated study-log saves failed after guest migration. | The local write transaction included only the changed table and `syncOutbox`, while stable relationship serialization accessed `semesters`/`subjects` through the same IndexedDB transaction. Those parent object stores were outside its scope, causing `NotFoundError: The specified object store was not found`. | Account mutations now open one atomic transaction over all academic stores plus `syncOutbox`; new records receive stable IDs after their generated numeric key exists, and updates preserve the existing stable ID. | 28 Jest tests, including transaction-scope and identity regressions; authenticated two-instance UI acceptance created one log on each device, converged to 122 hours/7 sessions, matched 11 backend records, and recovered after restart. |
| High | Pull could repeatedly revisit a journal row whose record was unavailable. | Cursor update was inside the successful-record path. | Cursor now advances for every journal row inside the checkpoint transaction, including unsupported or missing records; pull is paginated. | `cloudSync.test.js`: missing/unsupported journal cursor test; production build passed. |
| Medium | Account authentication tokens could be stored in renderer `sessionStorage`. | Initial REST vertical slice did not yet include OS credential APIs or refresh rotation. | Resolved for Electron: main-process OS-backed `safeStorage`, restricted preload IPC, atomic replacement, refresh rotation, and no insecure fallback. Browser sessions remain memory-only. | `electron-secure-session-smoke.js`; source/build checks. |
| High | Remote pull can overwrite a locally pending edit for the same stable record. | Pull now preserves the local edit and records an open conflict; repeated sync updates the existing open conflict instead of duplicating it. | Conflict resolution UI, restart/offline matrix, and resolved-record propagation are still required before convergence is complete. | Release blocker documented in progress/traceability docs. |
| Medium | Legacy remote payloads may contain numeric foreign keys without stable parent references. | Earlier clients uploaded local numeric relationships, which are not portable across independent Dexie databases. | Pull now rejects such payloads instead of silently attaching them to a wrong local parent; all current writes and migrations include stable relationship metadata. A compatibility backfill remains required for historical hosted data. | Stable relationship unit tests and local two-instance acceptance pass. |
| Medium | Two-instance Electron CDP harness could not initially produce renderer evidence in this environment. | The packaged executable did not expose the requested CDP endpoint; source-mode fallback could not obtain a stable local React dev-server/CDP session under the inherited runtime environment. | Resolved for renderer startup/isolation with Playwright `_electron.launch`, a built-renderer test mode, clean Electron environment, and CI renderer flags. Authenticated migration/restart, UI edit/delete, scoped offline replay, tombstone retention, and conflict-free convergence are verified against local Supabase; same-field conflict scenarios remain pending. | `electron-playwright-launch-smoke.js`, `electron-playwright-two-instance-smoke.js`, and `electron-playwright-sync-acceptance.js` pass. |

## Resolved harness note

The Playwright `_electron.launch` harness initially hit a host GPU renderer failure (exit code 49). The test-only launch now places `--disable-gpu`, `--in-process-gpu`, and `--no-sandbox` before the application path, unsets inherited `ELECTRON_RUN_AS_NODE`, and loads the built renderer through a tightly gated `--logit-test-build` path. These switches are confined to test launches; production BrowserWindow security settings were not weakened.

## Concurrent editing and restart

Baseline 874fd09 showed an empty Session History during the authenticated run. Rendering previously raced vault cleanup. Mount now waits for recovery, sessions observe Dexie, and automation waits for the date row. Missing base versions also allowed silent overwrites. Rejected mutations previously lacked the remote candidate and pull could replace the local row. Migration 004 and worker reconciliation address both paths. The first transaction-bound snapshot implementation failed after offline PIN unlock because it requested a signed-in key. The unlocked database now holds the key in memory until lock.

Reading the same server revision on push rejection and journal pull used to regenerate the conflict revision and clear a partially completed form. Identical revisions now preserve the choice, and a new version still invalidates stale decisions. Account startup also waits for an initialized schema before seeding fixtures. The account settings test waits for encrypted PIN setup to finish before checking the box state.

The historical extraResources/distraction_detector.exe was generated and ignored. A separate checkout lacked that file. The repository contains the detector source and both weights. The new PyInstaller build uses dist/native and the package includes its runtime libraries. The isolated packaged test compares the executable hash, runs both models on synthetic input and waits for a keyed Socket.IO connection. A live camera and positive behavioral detection remain unverified.

## Follow-up after c3a3442

- Unlocked tables exposed academic payloads. a24b7db replaces them with an in-memory projection and opaque indexes. Historical storage remnants, unencrypted source files and guest data remain outside this guarantee.
- An offline timer lacked the stable semester relationship. The saved command now includes both parent references. The disconnected two-device scenario verifies actual semester totals.
- A second account risked receiving guest records automatically. b40b93e binds the first migration to one account. Fresh sign-in into a different account had zero sessions and zero queued operations.
- PKCE fixtures do not establish hosted provider behavior. Test actual linking, interrupted flows, challenge expiry and assurance across sensitive operations on staging.
- The dev dependency audit still includes Electron and build tooling. Treat the Electron runtime as release-relevant even though npm classifies its package as development-only.
- Portable import previously counted an existing synthetic numeric identity as a duplicate before checking its provenance. de7baf4 retains that row and children referencing the uncertain parent for review. The two Edge fixtures preserved both review records across reload. The guest migration path still needs separate cross-device historical identity tests.
