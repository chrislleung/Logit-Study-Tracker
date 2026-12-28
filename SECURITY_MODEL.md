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

The model does not protect data from a privileged OS administrator, malware, or a compromised device. Same-OS-account isolation requires workspace encryption and OS-protected key lifecycle, which remains pending.
# Workspace encryption and crash recovery

Authenticated academic workspaces use an AES-256-GCM vault envelope in the
account-scoped Dexie database. The vault includes academic tables, pending
outbox operations, checkpoints, conflicts, and workspace metadata. AES-GCM
provides authenticated encryption; the workspace identifier is associated data
and the offline key wrap binds the account identifier as associated data.

While the workspace is unlocked, the application still uses ordinary Dexie
tables for its runtime data model. Those tables are therefore readable by a
process that already has access to the profile directory during that interval.
After each local mutation and synchronization pass, an encrypted recovery
snapshot is refreshed. An open-workspace marker is left in the vault. On the
next startup, a stale open marker causes the plaintext tables to be discarded
before the workspace can be unlocked, so an unexpected renderer termination
cannot make the stale tables authoritative. The encrypted snapshot is then
used for recovery after authentication or the configured offline credential.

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

For initialized account databases, protectedWrite includes academic edits, class operations, conflict decisions, acknowledgment and pull transactions with encrypted vault replacement. Dexie.waitFor keeps cryptographic work inside the transaction. Network fetches occur outside it. Snapshot encryption is proportional to workspace size. Measure large profiles before release. Private IPC checks the main frame, key creation requires a matching stored session and refuses replacement, and renderer key deletion is removed. The session still originates in the renderer. Independent main-process authentication validation remains necessary.

The open IndexedDB tables, base values, operation history and conflicts can contain private plaintext. Recovery snapshots do not protect these from a compromised OS account. No physical erasure guarantee applies. Legacy migration, file and backup paths need separate protection. Offline PIN validation is required on reload. A UI delay alone cannot prevent offline guessing against copied data.

## Session revocation

Migration 005 derives device keys from the authenticated session_id claim. Supplied labels and platform names are display information. Revocation restricts Logit record and journal reads and the mutation RPC, persists across token refresh, and prevents re-registration by the same session. The private underlying routine has no ordinary client execute grant. A new successful login creates a new session. Revoking Logit sync access does not invalidate Supabase Auth tokens globally, stop an already committed request, remove local files, or revoke offline PIN access. Require independent checks for each future backend surface.
