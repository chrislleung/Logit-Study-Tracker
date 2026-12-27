# Security model

## Current guarantees

* Supabase tables in the foundation migration require `auth.uid() = user_id` through RLS.
* The mutation RPC is callable only by `authenticated` and checks authentication before writing.
* The mutation RPC uses a narrowly scoped `security definer` only to complete its own journal transaction; it still rejects anonymous callers before any write.
* Guest mode does not connect to Supabase.
* Profile/account namespace helpers prevent accidental key reuse in new code.
* Tokens, credentials, and security-sensitive data are explicitly classified as never-sync.

## Required before release

The Electron shell must move to `contextIsolation: true`, `nodeIntegration: false`, a minimal preload allowlist, and OS-backed credential storage with no plaintext fallback. OAuth must use system-browser PKCE with state/redirect validation. These are release gates, not claims satisfied by the existing legacy shell.

The model does not protect data from a privileged OS administrator, malware, or a compromised device. Same-OS-account isolation requires workspace encryption and OS-protected key lifecycle, which remains pending.
