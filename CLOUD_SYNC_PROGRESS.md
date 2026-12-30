# Cloud-sync progress

Updated 2026-12-29 on `cloud-sync`.

## Current state

The chronological entries below supersede the initial baseline. Local testing covers Windows guest and authenticated development imports, Edge fallback exports, encrypted media backup recovery, two-device WebRTC and temporary Storage, account recovery, interrupted removal, diagnostics, service controls and unsigned packaging. The current suite has 107 Jest tests. The staging schema runs through migration 018. Hosted verification, Google and SMTP delivery, live TURN routing, physical camera tests, signed upgrades and authorized historical data rehearsal are still open. See the final entry for the next engineering step.

Status vocabulary is intentionally strict: a utility or migration is not marked complete until it is integrated and verified at the relevant boundary.

## Initial milestones

| Area | Status | Evidence / remaining work |
|---|---|---|
| Repository/worktree safety | Complete | `cloud-sync` branch; Canvas and `main` worktrees untouched; commit `9750fcc` pushed |
| Architecture audit and inventory | Locally verified | `DATA_SYNC_INVENTORY.md`, architecture/security docs |
| Isolated profile database names | Implemented | `src/db.js`, `src/cloudSync/profile.js`; isolated packaged guest profile verified in c05bb47 |
| Electron renderer boundary | Locally verified | `public/preload.js`, hardened BrowserWindows; packaged guest preload verified |
| Electron Windows packaging | Locally verified | `npm.cmd run electron:build`; unsigned NSIS/unpacked artifacts generated and ignored |
| Stable IDs and schema migration | Locally verified | Dexie v4 migration; relationship-aware guest migration remaps semester/subject foreign keys, queues imported records, and exposes a pre-migration backup callback; broader crash-recovery fixtures pending |
| Atomic local outbox writes | Locally verified | `src/cloudSync/persistence.js` now scopes relationship parents and `syncOutbox` in one transaction; generated stable IDs and update identity preservation are covered; import/export and legacy external mutation paths still need audit |
| Supabase schema/RLS/RPC | Locally verified | CLI 3.8.0 + Docker; migration reset; synthetic two-user RPC/RLS check passed |
| Device/account lifecycle foundations | Implemented | Migration 005 enforces sync revocation through the device list. Account deletion and scheduled lifecycle cleanup remain open. |
| Authentication/session persistence | In progress | Real Electron child-process smoke test verifies encrypted persistence, restart recovery, corruption rejection, and atomic replacement; local PKCE and TOTP tests passed. Hosted provider and packaged authentication pending |
| Account switching/offline unlock | In progress | Account-specific DB naming, guest migration, encrypted workspace vault, OS-backed account key IPC, account/workspace-bound AES-GCM, encrypted crash-recovery snapshots, opaque persistent indexes, and lock/unlock UI are implemented; isolated Electron acceptance verifies ciphertext inspection, locked-table clearing, offline unlock/relock, wrong credentials, tamper rejection, crash recovery, and account isolation; local PDF and backup checks passed. Broader media and historical coverage pending |
| Bidirectional synchronization worker | In progress | Real REST RPC push, stable relationship-aware journal pull, retry state, pending-operation conflict persistence with idempotent open-conflict updates, durable cursor advancement, and 5s worker integrated; authenticated UI-created logs now synchronize A→B and B→A with identity/relationship checks; concurrent independent and same-field edits verified on sessions |
| Shared timers | Locally verified core | Migration 006 and Tracker UI passed --timers and --offline-timers. Longer sleep and acknowledgment fault tests pending |
| Timer/duplicate protocol foundations | Implemented | `src/cloudSync/timers.js`, `duplicates.js`; duplicate review integration pending |
| Hybrid media transfer | Not started | WebRTC/fallback/expiration/cleanup pending |
| Sync Center/account UI | In progress | Global menu, device management, queue counts, conflict review and recovery integrated. Further settings and sidebar work pending |
| CSV/JSON portability/importer | In progress | JSON import/merge and JSON/CSV export integrated in account panel; CSV read/write unit tested. Direct development importer pending |
| Comprehensive E2E/fault/security tests | In progress | Secure-session, Playwright launch/isolation, authenticated two-instance UI migration, bidirectional UI edit/delete, scoped offline replay, backend tombstones, encrypted-vault startup regression, crypto tamper/context tests, and durable conflict/tombstone unit tests are green; isolated Edge upgrades and PDF storage verified. Broader fault coverage pending |
| Hosted staging/production setup | Awaiting hosted verification | No hosted project or credentials authorized/used |

## Initial verification

* Current automated tests: 40 passed across 3 suites with `npm.cmd test -- --watchAll=false --runInBand`, including AES-GCM tamper/context-binding, offline-key account/PIN rejection, durable conflict resolution, and local tombstone restoration tests. Electron workspace-security acceptance, secure-session, and two-instance profile-isolation smokes also passed.
* Production React build: passed.
* Local Supabase CLI: 3.8.0; Docker stack started; migration reset passed.
* Synthetic local backend smoke: authenticated RPC accepted, owner read returned one row, second-account read returned zero rows, direct REST insert was denied.
* Authenticated Electron acceptance: two isolated instances created/sign-in to one synthetic account through the UI, migrated 100h + 20h guest data, created and edited logs in both directions, deleted logs, replayed add/edit/delete mutations while one instance was offline across restart, then converged to 115h/7 active sessions with 9 stored rows (2 tombstones) per device, matched the backend, and finished with zero pending outbox operations while the new encrypted-vault startup path was active.

## Initial execution roadmap

1. **Continuous synchronization and fault recovery — current.** Files: `src/cloudSync/persistence.js`, `worker.js`, `scripts/electron-playwright-sync-acceptance.js`. Acceptance: UI edits/deletes, scoped offline restart, exact identities, relationships, tombstone retention, and totals converge without duplication. Verified: migration, bidirectional UI edits/deletes, offline replay across restart, backend ownership, and restart. Next: lost-response retries and updates during conflict resolution.
2. **Encrypted academic workspaces and offline unlocking — current.** Files: `src/cloudSync/workspaceSecurity.js`, `src/db.js`, `workspaceMigration.js`, Electron key IPC/preload, and `AccountPanel.js`. Implemented: AES-GCM vault envelopes, versioned Dexie vault schema, OS-backed account-key wrapping, authenticated account-key access, PBKDF2/AES-GCM offline credential wrapping, lock/unlock lifecycle, and explicit offline UI. Verified: encrypted-vault initialization is active during authenticated two-instance acceptance without regressing synchronization. Electron verified vault inspection, failure rollback, credential and corruption rejection, and offline recovery. Next: protect files and backups.
3. **Authentication and device security — in progress.** Files: `src/cloudSync/supabaseClient.js`, Electron auth IPC/preload, backend lifecycle migrations. Acceptance: PKCE/OAuth callback validation, recovery/passwordless, MFA, device registration/revocation. Verified: password signup/sign-in and secure session persistence. Session registration and sync revocation verified in local Supabase. Next: PKCE and callback ownership validation.
4. **Account settings and Sync Center in progress.** The global header exposes conflict and recovery controls and pending counts. Account settings now include the device list and offline security. Full profile and status coverage remain open.
5. **Cross-device study timers — protocol only.** Files: `src/cloudSync/timers.js`, `App.js`. Acceptance: shared timer transitions, restart/network recovery, one final session, overlap resolution. Verified: protocol unit tests only. Next: connect timer state to tracker UI and acceptance harness.
6. **Hybrid media transfer — pending.** Files: new media metadata/transfer modules and Supabase Storage policies. Acceptance: P2P-first, authenticated fallback, integrity, expiry/cleanup, resume/cancel/conflicting versions. Verified: none. Next: metadata schema and local Storage fallback proof.
7. **Development-profile importer and portability — in progress.** Files: `workspaceMigration.js`, `portability.js`, `AccountPanel.js`. Acceptance: preview, backup/restore, relationship/file preservation, duplicate/deletion policy, authenticated sync. Verified: JSON/CSV export and guest migration. Next: hidden profile discovery and source snapshot importer.
8. **Remaining backend infrastructure — in progress.** Files: `supabase/migrations`, RLS/RPC, lifecycle/cleanup jobs. Acceptance: deletion recovery, cleanup, telemetry/entitlement/future collaboration foundations, adversarial RLS. Verified: local migration/RPC/RLS smoke. Versioned restore and scheduled cleanup added in migration 004. Next: verify cleanup under load.
9. **Release verification — pending.** Files: scripts, packaging config, deployment docs. Acceptance: browser-context/engine fault injection, dependency audit, packaged Windows runtime, hosted staging, rollback. Verified: production build and local Electron smoke. Next: package verification after sync fault matrix.

**Current work** follows local baseline 874fd09 and backend commits 3141ab0 and a156a33, and runtime audit updates in 402eec2. See VERIFICATION_REPORT.md for scope. Restore and resolution now run through the global account menu. Extend acceptance to simultaneous delete and edit, a third edit during resolution, and related class and assignment recovery.

## Initial release blockers

Encrypted academic workspaces/offline unlock, account switching hardening, broader conflict and deletion tests, shared timers, media, hosted staging, and real-data acceptance remain release-blocking. No production-ready claim is made.

## Verified continuation on 2026-12-28

- 3141ab0 added record version checks, server deletion time and bounded cleanup.
- a156a33 added session-bound sync authorization and revocation.
- 402eec2 separated build tooling and applied compatible runtime updates.
- c05bb47 verified unsigned NSIS packaging and guest-only runtime startup without the missing detector. Authenticated packaging is still pending.
- b367b4d integrated the global account menu, settings, Sync Center, atomic protected writes and extended acceptance. Both profiles reached 127 hours and remote revocation passed.

The recovery and authentication tasks from this checkpoint are covered in the following continuation.

**Remote checkpoint (2026-12-28)** Verified origin/cloud-sync at b5a1b60 after a normal push from e91f15e. This includes 874fd09 and all implementation and verification commits listed above. No merge, deployment or release was performed.

## Continuation from c3a3442

The first push through b40b93e included a917e06 (recovery scenarios, desktop authentication, TOTP and timer RPC), a24b7db (encrypted persistent projection, offline reconciliation and detector verification) and b40b93e (account switching and two targeted npm overrides). The second ordinary push was verified at de7baf4 on origin/cloud-sync. It adds encrypted local backup restore, PDF storage and browser upgrade checks. See VERIFICATION_REPORT.md for the per-build boundaries.

**Next implementation task** Build the read-only development importer against disposable historical Electron profiles. Establish an exclusive, consistent source snapshot before reading a closed profile, refuse busy or unfamiliar sources, preview all tables and files, and test repeat import with collisions. Compare source hashes before and after. The browser fixture only covers schema upgrade in place. Do not use a real profile for this test.

Remaining release gates include broader historical and interruption tests, private media transport and independent cleanup, account deletion and recovery, telemetry and quotas, complete Sync Center and settings, hosted identity linking, authentication assurance and lifecycle checks, inactive collaboration and entitlement foundations, dependency remediation, signed upgrade tests and authorized data rehearsal.

## Development importer milestone after 86b76f9

Windows Electron now supports a hidden guest/account preview and merge from closed localhost:3000 Logit guest stores. See DATA_MIGRATION_GUIDE.md for instructions, staging privacy tradeoffs and exclusions. Verified with node scripts/electron-development-import.js and LOGIT_HISTORY_VERSION 1 through 5. Fixtures use versioned synthetic academic stores, not entire historical application installations. Verified busy refusal, source tree hashes, cancellation, injected insertion failure, guest restore, mapped relationships, inline GIF and repeat import. The --account run against local Supabase verified encrypted backup and preference envelopes, recovery merge and five backend records including a two-hour session. Production renderer build and 40 Jest tests passed. Reran default guest and account after adding review details and restricting reader requests.

Next implement device-authorized media discovery and actual authenticated PDF transfer between two Electron profiles. Outstanding importer gates include true process-kill recovery, broad overlap cases, moved profiles, review actions, missing external files, shared userData settings and authorized real data. Packaged rehearsal verified. No hosted or real profile testing.

## Direct PDF milestone after 5e496ac

Migration 007 adds session-scoped availability, request, offer, answer, cancellation and acknowledgment with serialized limits on active requests and bytes. Run scripts/electron-playwright-sync-acceptance.js --media with the local acceptance environment. Two authenticated Electron apps transferred a 734936-byte synthetic PDF via a real data channel. Reload, disconnected export Blob SHA-256 and raw encrypted document envelope checks passed. The export test intercepts the Blob before the native save dialog. Direct connectivity was local only. Use Account settings, Save local PDF, Make PDF available and Request PDF on the other device. Optional REACT_APP_LOGIT_STUN configures STUN. Manual PDF only. No claim of universal connectivity.

Next implement the private Storage fallback with authorization on every request and independent cleanup. Automatic customization assets, conflict resolution, restart and revocation fault coverage, persistent requeue after expiry, TURN and broader resource controls are pending.

## Private Storage milestone after b1de6b2

Migration 008, logit-media and local setup instructions are in SUPABASE_SETUP.md. Forced ICE failure in two authenticated Electron clients delivered a 734936-byte PDF via the actual local private bucket. Verified the encrypted local envelope, reload and offline export Blob hash. The local authority suite checks competing requests, corruption, direct signing denial, recipient-only access, revocation, repeated acknowledgments, deletion, cancellation and expiry without extending the clock on upload retries. pg_cron dispatch was exercised independently with a running local Edge runtime. These tests cover local PDFs, not hosted operation or the entire hybrid specification.

Next extend the same exchange to encrypted automatic portrait and GIF delivery with configurable thresholds and conflict retention. Further work includes retry after interruptions, quota accounting for outstanding physical cleanup, resource rate limits, cleanup fault injection, large files and queue lifetime beyond one hour.

## Automatic image and offline-source milestone after bc283f2

Migration 009 reserves separate logical IDs for the portrait and two GIF positions. Automatic image requests default to 512 KiB with a device-local selector in Account settings. When enabled, larger supported images can be requested manually up to 2 MiB. Versions are retained in protected local envelopes. Sync Center can switch the selected local version. The local two-Electron --media --images run verified automatic portrait and GIF receipt, reload, simultaneous different portrait edits, retained originals and selection after reload. The --media --queue run verified cancellation, re-request, renderer reload while the source was offline, source reconnect and subsequent WebRTC delivery with matching offline export bytes. These tests use local Supabase and development Electron with the built renderer.

Next address waiting for a source beyond the temporary object lifetime without extending any existing upload, bounded storage and cleanup retry tests. Further release gaps include document version handling, generic attachment support, full process restarts, transfer throttling, Sync Center recovery, lifecycle and hosted gates.

## Offline request milestone after e45db08

Apply migrations through 012 together. The two forward corrections remove SQL device-reference ambiguity observed locally. An absent source now has a separate durable waiting queue. Waiting does not grant object access or allocate a temporary file. The first live request gets a different transfer ID and fixed one-hour lifetime. A synthetic two-day wait, source promotion, authorization and scheduled deletion passed using test-media-authority.js. The updated --media --queue test closed and relaunched the recipient Electron app after the source was disconnected for 27 seconds. Cancellation, re-request, reconnect, WebRTC receipt and offline verification passed. Build passed. Next enforce gateway reservations through delayed cleanup and test quota and cleanup faults.

## Storage limits after eeaa260

Apply 013–014 and update the gateway together. Server-owned limits now cover per-account temporary bytes, file bytes, transfer API usage per minute and byte budgets per UTC day/month on the local stack. Upload leases cover in-progress writes and the capacity calculation counts outstanding physical objects until deletion. Operational 80% alerts are available to administrators via logit_private.capacity_alerts and NOTIFY logit_capacity. These do not deliver external email. Media and Storage use the structured sync assurance check. The extended authority suite verified metering, capacity denial with a held reservation, concurrent admission, expiry, revocation and scheduled cleanup again. Dedicated MFA media checks, fault-injected physical cleanup and production limits remain open. Next add actionable import review and queue recovery in Sync Center.

## Review workflow after b5c57e5

The hidden guest panel and authenticated Sync Center now list retained import data. Users can explicitly choose parents, create a separate record, or archive a source without restoring a deletion. Sync Center offers retry of failed queued operations and access to media requests and cancellation. The renderer build, guest review test (relink and archive), and authenticated import against local Supabase passed. Dedicated account review and retry fault tests remain. Next implement the server-enforced thirty-day account lifecycle and recovery UI.

## Account lifecycle after ca34781

Migration 015 and updated logit-media enforce recent sign-in, MFA assurance, suspension, recovery and server cleanup. Local test-account-recovery.js passed repeated requests, blocked old sessions, recovery, expiry, interrupted lease, replay rejection, provider deletion and account isolation. It invoked the scheduled routine directly after simulated expiry. Authenticated Electron --lifecycle verified both device choices, removal of the local account database, a passphrase-protected independent copy exported in memory, recovery of 100 hours and no second archive on removal. The first recovery run exposed repeated guest import, now skipped during recovery. The production renderer compiled. SUPABASE_SETUP.md describes staging and production steps. Remote devices, provider backups, hosted flow and release packaging are not verified here. Next extend portability schema validation, test protected restore and review remaining authentication and infrastructure gates.

## Portability and authentication after 078d4b3

55 Jest tests passed, including hostile row validation, readable formula-guarded CSV columns and legacy four-column parsing. Updated the CSV lint finding after the build. Electron --recovery-edges --backups passed parent restoration, stale edits, repeated historical merges, tombstone preservation, encrypted backup merges and PDF checks. Guest and account importer tests passed with validation. Migration 016 separates registering a session undergoing TOTP from granting data access. The initial registration regression was corrected and local test-auth-flows.js now includes AAL1 rejection of both media and deletion, plus AAL2 media access. test-device-sessions.js and the synthetic desktop PKCE/linking tests passed. Google provider behavior is unverified. Next add configurable structured mutation limits, optional diagnostics and locked inactive future tables.

## Infrastructure and packaged verification after bee79dc

017 adds structured quotas, optional diagnostics, retention and denied inactive entitlement and collaboration tables. test-service-controls.js passed payload and rate rejection, accepted retry, threshold alert, private grants, RLS and diagnostic allowlist and erasure. See VERIFICATION_REPORT.md and SUPABASE_SETUP.md. The dependency audit is 0 production and 51 development after four compatible updates. A post-update full acceptance ended at 127 hours on each peer. Packaged unsigned guest detector and development import passed. After closing a synthetic profile a plaintext marker in Chromium cache led to disabling HTTP caching. After the fix the authenticated import, Storage fallback and image conflict suites passed with raw scans of the closed account profiles finding no listed sentinel. The packaged check predates this cache fix.

Remaining priorities include broader document relationships and attachment versions, migration from shared appData and unsupported origins, limits and failure coverage, packaged authenticated verification, signed upgrade, real Google, SMTP, webcam and authorized rehearsal. Next verify packaged behavior after the cache change and expand supported local document transfer and conflict handling.

## Course attachments after 79868af

Migration 018 adds portable file type and stable subject references. The manual encrypted library now handles PDF, Office Open XML, ODT, UTF-8 text/Markdown/CSV and common image attachments. Hash-keyed revisions retain competing versions. A local preference survives restart. The built renderer and 76 Jest tests passed. Two authenticated Electron instances passed --media --attachments and --media --attachments --storage including the shared class, original and two revisions, preferred copy after reload and closed-profile marker scans. Synthetic class-linked text was tested end to end. Office documents are treated as opaque containers without parsing, extraction or malware scanning. Next exercise packaged authenticated behavior in an isolated non-release build and verify the cache fix in the packaged runtime.

## Packaged local sign-in after 23aa350

scripts/verify-packaged-account.ps1 builds a separate unsigned directory package with no publishing or installer. The disposable packaged process trusts just its generated loopback TLS fixture for local Supabase. No app endpoint or certificate checks are changed in the release code. Verified packaged HTTPS sign-up, two hours with stable class metadata in the local backend, session restart, no test hooks, cancellation and replay rejection of packaged PKCE callbacks with browser dispatch intercepted. No plaintext login token or password marker found in regular files after shutdown. This is not a hosted Google test. Next check interrupted transfers, cleanup fault retry and the latest packaged guest importer.

## Transfer interruption after 6c97b03

The authenticated Electron --media --interrupt fixture closed a real data channel after 131072 bytes, interrupted the initial Storage download, confirmed there was no partial document, took the source offline and relaunched the recipient. Storage receipt, offline export hash and both closed-profile scans passed. test-media-authority.js abandoned a cleanup batch with a real orphan and the next scheduled run removed it with revoked, expired and cancelled copies. The recipient retries whole protected files rather than persisting plaintext fragments. Next cover overlapping and shared-root historical development fixtures and verify the final packaged importer.

## Historical overlap and shared roots after 0f7889a

The --shared synthetic workflow verified same-root file/localhost operation and read-only access to the historical setting allowlist through the open Chromium session. The development IndexedDB subtree hash remained unchanged. The --overlap test imported a second v2 profile into a populated v1 destination. Three distinct rows were added, seven ambiguous/deleted/unresolved rows stayed in review, both distinct two-hour sessions survived and repeat added none. Both source hashes matched. The authenticated import and closed-profile marker scan passed again. The reader rejects unsolicited launches outside disposable snapshot directories. Next provide a settings-aware export fallback for old browser origins and retest packaged guest import.

## Bounded encrypted archive parts after 69d6981

Commit 69d6981 introduces bounded encrypted archive parts for independent recovery. The streaming archive implementation uses AES-GCM encryption with frame-level authentication and a 1024-byte zero-padded JSON footer for validating frame and entry counts. Parts are constrained to 64 KiB–1 MiB, with the first metadata entry capped at 32 MiB and subsequent media entries at 16 MiB. The `IndependentRecovery.js` module implements a "Verify then Merge" flow using `AbortController` for cancellation and `Dexie.waitFor` to bridge streaming reads with database transactions.

**Jest verification**: 107 tests pass across 8 suites.

**Node integration tests**: `scripts/test-independent-files.js` verified 129 MiB hashing, disk exhaustion handling, and cancellation.

**Packaged Electron E2E**: `scripts/electron-packaged-account.js` verified all 8 PASS criteria:
- Loopback HTTPS sign-up with local Supabase (GoTrue v2.200.0)
- Profile editing and session persistence
- Interrupted restore rejection (read failure after merge but before media/preferences commit)
- Independent account recovery with byte-for-byte attachment comparison
- Session restart with encrypted vault
- Closed-profile marker scans
- No plaintext login token or password marker after shutdown

**File IPC**: `public/independent-files.js` uses `fs.statfsSync` to prevent disk exhaustion and performs atomic `link`/`unlink` for publishing.

## Historical browser export after 7b99fa7

A loopback-only export page reuses the direct Chromium reader and aborts unexpected upgrades. The --fallback test exercised actual Edge download on port 32197 and two hidden Electron imports. Five new records then zero, two review items, GIF and daily goal restored, nested and local credential markers absent from JSON. Production build and direct v1 fault/restore fixture passed. See DATA_MIGRATION_GUIDE.md for exact steps. Next verify packaged guest and restore encrypted manual document backups.

## Encrypted manual media recovery, diagnostic consent and relay configuration after 95093ce

Guest NSIS packaging, isolated unpacked guest startup, detector synthetic checks and packaged importer passed at 95093ce. The newer renderer passed production builds and 87 Jest tests. Manual encrypted backups now include private documents and class links, retained editions, preferred versions, portrait and current GIFs. Merge rechecks the slot and account, adds missing media only and verifies document hashes in the transaction. The local --recovery-edges --backups workflow preserved tombstones, totals, orphan review and parent-first restoration, and exported the recovered PDF byte-for-byte. --document-restore proved corrupted ciphertext prevents backup replacement and the last verified slot still restores. Closed-profile sentinel checks passed.

The --diagnostics test verified opt-in, a single-field app_open payload, separate consent on the other device, opt-out, erasure in local PostgreSQL and reload. Consent now checks both account and database. --media --turn exercised encrypted optional TURN settings, reload, Chromium ICE configuration, removal and an actual direct 734936-byte WebRTC transfer with offline hash verification. Both closed profiles passed marker inspection. No live TURN service was used. The staging runbook now requires forward migrations through 018.

Next address interruption between server deletion confirmation and local workspace removal. Add startup recovery and terminate disposable Electron at each boundary, testing both retention choices. Outstanding external gates include signed upgrade rehearsal, hosted Google/SMTP and staging, actual relay traversal, physical camera and an authorized isolated real-data migration.

## Restart-safe desktop deletion after fd804fd

Electron now saves an OS-encrypted intent before the request and a confirmed deadline before deleting anything. Startup checks unresolved requests against the server before opening the workspace. Confirmed cleanup retries database deletion, remembered address removal, workspace key removal and session clearing. An unconfirmed request can be set aside explicitly while retaining local data. See SECURITY_MODEL.md.

Local --lifecycle, --lifecycle --crash and --lifecycle --lost-response passed. The interruption tests closed and relaunched disposable Electron before and after IndexedDB removal. They also dropped the response after server acceptance and suppressed a request before dispatch. Verified recovery of 100 hours, preserved session and workspace for the unsubmitted request, independent archive, absence of account database, key, session and journal after confirmed cleanup. Both Electron security suites passed. A freshly built unsigned directory package passed local HTTPS sign-up, linked two-hour synchronization, session restart, cancellation/replay checks, deletion and local cleanup, with marker scans before and after. This was a controlled process restart, not a physical power-loss test.

Next exercise protected media recovery across independent archive export and explicit import. Validate the archive assets, match stable course links, present a media preview and preserve existing versions. Today the archive includes supported media, but ordinary JSON import reads structured records only.

## Independent archive media after 3c71290

Account settings now previews independent JSON media separately, validates document names, types, hashes, stable class references and image editions, and adds missing items inside the protected transaction. Existing active images and versions remain unchanged. Review old links and activate retained images in Sync Center. The local --lifecycle --archive test passed twice with 100 hours recovered, a tampered attachment rejected, the original class retained and zero added on repeat. Production renderer and 94 Jest tests passed. The archive UI postdates the most recent Windows package test. See DATA_MIGRATION_GUIDE.md for size limits.

Next implement bounded encrypted archive parts for large independent copies so a document collection exceeding the single JSON limit can be restored without exporting a large plaintext file. Verify missing, corrupt, duplicated and reordered parts with disposable accounts. Hosted staging, provider delivery, live TURN and webcam, signed upgrades and real-data rehearsal still need independent sign-off.

## Next engineering gates

- **Hosted staging verification**: Validate the bounded archive flow against a live Supabase instance with real TURN/webcam infrastructure.
- **Provider delivery**: Test independent archive recovery with actual provider backups (Google Drive, Dropbox, etc.).
- **Signed upgrade rehearsal**: Verify archive compatibility across signed package upgrades.
- **Real-data rehearsal**: Exercise the full recovery flow with authentic user data including large media collections.
