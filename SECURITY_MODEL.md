# Security model

## Current guarantees

* Supabase tables in the foundation migration require `auth.uid() = user_id` through RLS.
* The mutation RPC is callable only by `authenticated` and checks authentication before writing.
* The mutation RPC uses a narrowly scoped `security definer` only to complete its own journal transaction; it still rejects anonymous callers before any write.
* Guest mode does not connect to Supabase.
* Profile/account namespace helpers prevent accidental key reuse in new code.
* Tokens, credentials, and security-sensitive data are explicitly classified as never-sync.

## Required before release

The Electron shell now uses `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, and a minimal preload allowlist in `public/preload.js`. Electron session objects are validated, encrypted with the operating system facility through main-process `safeStorage`, and atomically replaced; the renderer cannot read the encrypted file or call arbitrary IPC. Expiring sessions are refreshed through Supabase's refresh-token endpoint and the rotated session is re-encrypted. Browser development intentionally keeps sessions in memory only and does not fall back to plaintext storage.

Secure persistence has a real Electron child-process smoke test for synthetic credentials, but packaged UI verification on each supported Windows credential-provider configuration remains required. OAuth PKCE, MFA, encrypted academic workspace data, offline unlock, and remote revocation remain release gates.

The model does not protect data from a privileged OS administrator, malware, or a compromised device. The workspace vault and OS-backed wrapping do not isolate users who control the same operating-system account.

## 2026-12-30 Local verification evidence (commit 69d6981)

* **Electron secure-session smoke**: Encrypted bytes on disk, restart recovery, corrupted payload rejection, atomic replacement — all passed with synthetic credentials
* **Electron workspace-security suite**: Isolated profile, snapshot rollback, encrypted at rest, locked tables cleared, offline unlock, wrong credential rejected, account isolation, crash recovery, tamper rejected — all passed
* **Packaged account verification**: HTTPS loopback sign-up, encrypted session restart, profile editing, account deletion with local cleanup, independent archive recovery with byte-for-byte attachment comparison — 8/8 PASS criteria
* **No privileged credentials in distributed renderer**: Pattern check on compiled renderer found no service_role JWTs, secret-key prefix, service-role variable or private-key headers
* **No credentials committed to Git**: Verified by git history search
* **Production dependency audit**: `npm audit --omit=dev` reports 0 vulnerabilities
* **Restricted Electron IPC**: Preload allowlist verified; renderer cannot call arbitrary IPC
* **Account isolation**: Verified through two-instance tests and device revocation
* **Safe archive extraction**: Bounded encrypted archive parts with AES-GCM frame authentication, 1024-byte JSON footer validation, size limits enforced before memory allocation
* **Safe temporary file handling**: Atomic link/unlink for publishing, disk exhaustion checks via fs.statfsSync, cancellation cleanup
* **Cleanup after failed/interrupted migrations**: Lifecycle tests (--crash, --lost-response) verify workspace preservation, archive retention
# Workspace encryption and crash recovery

Authenticated academic workspaces use an AES-256-GCM vault envelope in the
account-scoped Dexie database. The vault includes academic tables, pending
outbox operations, checkpoints, conflicts, and workspace metadata. AES-GCM
provides authenticated encryption; the workspace identifier is associated data
and the offline key wrap binds the account identifier as associated data.

From a24b7db, privateIndexes.js intercepts Dexie account tables. The open
database persists random references and selected index fields. Academic
payloads, outbox bodies, conflict candidates and timer state live in the
authenticated vault and an in-process projection. Unlock reconstructs
the projection. A missing reference fails closed. Clearing the in-memory
projection on lock invalidates references. Close other instances sharing
the same profile before opening a workspace. Simultaneous writers to one
profile are unsupported.

Visible metadata includes database and account identifiers, table membership,
row counts, stable and numeric IDs, relationship IDs, operation and record
IDs, entity, status, creation, retry and deletion timestamps, random references,
vault version and key-wrap parameters. This reveals activity patterns.
Divergent pre-upgrade rows are preserved in a separate encrypted review copy.
Recovery tooling for such copies still needs a historical rehearsal.

This is application-level protection, not secure erasure. Clearing IndexedDB
records does not guarantee removal from historical database pages, journals,
filesystem snapshots, backups, or storage media. Local customization binaries
and documents are not yet covered by the vault and must not be described as
encrypted workspace data until the media-transfer milestone is complete.

Account keys are generated with the Web Crypto CSPRNG and stored through
Electron `safeStorage`. IPC requires both a valid account identifier and a
currently persisted session for that same account; a renderer-supplied account
ID alone is not authorization. Offline unlocking uses PBKDF2-HMAC-SHA-256 with
210,000 iterations and a random 128-bit salt, then AES-GCM wrapping with a
random 96-bit nonce. Failed authentication, wrong credentials, context changes,
and ciphertext modification are rejected.

## Recovery boundary after migration 004

For initialized account databases, protectedWrite includes academic edits, class operations, conflict decisions, acknowledgment and pull transactions with encrypted vault replacement. Dexie.waitFor keeps cryptographic work inside the transaction. Network fetches occur outside it. Snapshot encryption is proportional to workspace size. Measure large profiles before release. Private IPC checks the main frame, key creation requires a matching stored session and refuses replacement, and renderer key deletion is removed. Before saving, main fetches the verified user from the configured Auth origin and checks the account and required assurance. The renderer handles active tokens in memory.

Account preferences, GIFs and profile photos use separate authenticated envelopes. Guest data and previous browser storage remain outside the vault. Protect exported JSON and CSV, source documents, OS caches and earlier backups separately. An unlocked application, compromised renderer, privileged process, or attacker with the same OS credentials can access sensitive data. No forensic erasure guarantee applies. Weak offline credentials are vulnerable to guessing against copied vaults. Remembered addresses use OS encryption but appear in the guest menu by explicit opt-in.

## Session revocation

Migration 005 derives device keys from the authenticated session_id claim. Supplied labels and platform names are display information. Revocation restricts Logit record and journal reads and the mutation RPC, persists across token refresh, and prevents re-registration by the same session. The private underlying routine has no ordinary client execute grant. A new successful login creates a new session. Revoking Logit sync access does not invalidate Supabase Auth tokens globally, stop an already committed request, remove local files, or revoke offline PIN access. Require independent checks for each future backend surface.

PrivateDocuments.js accepts individual PDF copies up to 8 MiB. It checks the filename and header, verifies SHA-256 on inventory and export and never executes or renders a document. These checks cannot establish that a file is safe. Each file uses a random local identifier and an authenticated envelope containing the name, digest and bytes. An explicit download leaves a plaintext copy. Backup slots use distinct authenticated contexts in workspaceVault. Local device loss or loss of the key can make every slot unavailable.

## Interrupted desktop account removal

Electron records an OS-encrypted removal journal before submitting the deletion RPC to the configured Supabase origin. It contains the account, address, workspace, renderer origin, backend and, after acceptance, recovery deadline. It contains no bearer token or academic content. A lost response leaves an unconfirmed operation. Startup checks server status using the matching stored session before any destructive local action. A negative status preserves the workspace. If the status is unreachable, retry on the original installation. Explicitly setting aside an unconfirmed request returns to Guest with local data retained. It does not cancel a server request. Authenticate again to verify the account state before the recovery deadline.

A confirmed operation resumes before workspace unlock, including when the database was already removed. Cleanup deletes the matching IndexedDB database, removes the remembered email and wrapped key, clears the session and removes the journal last. The independent passphrase archive survives. A completed server request remains effective even if local cleanup needs another attempt. Restart with the same renderer origin and server configuration. Do not dispose of a device based on server status alone. Other profiles, exports, historical data and OS backups may still hold copies.
