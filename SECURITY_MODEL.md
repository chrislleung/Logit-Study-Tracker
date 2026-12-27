# Security model

## Current guarantees

* Supabase tables in the foundation migration require `auth.uid() = user_id` through RLS.
* The mutation RPC is callable only by `authenticated` and checks authentication before writing.
* The mutation RPC uses a narrowly scoped `security definer` only to complete its own journal transaction; it still rejects anonymous callers before any write.
* Guest mode does not connect to Supabase.
* Profile/account namespace helpers prevent accidental key reuse in new code.
* Tokens, credentials, and security-sensitive data are explicitly classified as never-sync.

## Required before release

The Electron shell now uses `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, and a minimal preload allowlist in `public/preload.js`. Electron session objects are encrypted with the operating system facility through main-process `safeStorage`; the renderer cannot read the encrypted file or call arbitrary IPC. Expiring sessions are refreshed through Supabase's refresh-token endpoint and the rotated session is re-encrypted. Browser development intentionally keeps sessions in memory only and does not fall back to plaintext storage.

Secure persistence is locally source/build verified, but packaged runtime verification on each supported Windows credential-provider configuration remains required. OAuth PKCE, MFA, encrypted academic workspace data, offline unlock, and remote revocation remain release gates.

The model does not protect data from a privileged OS administrator, malware, or a compromised device. Same-OS-account isolation requires workspace encryption and OS-protected key lifecycle, which remains pending.
