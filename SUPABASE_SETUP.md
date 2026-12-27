# Supabase setup

## Local only

Install Supabase CLI 3.8.0 and Docker. On Windows PowerShell, run `npx.cmd --yes supabase@3.8.0 start` from the repository root, then apply migrations with `npx.cmd --yes supabase@3.8.0 db reset`. Both commands target only the local Docker stack. Inspect the generated local anon key and place it in an uncommitted `.env.local` based on `.env.example`.

The committed `supabase/config.jsonc` enables local Auth, Realtime, Storage, and the email test inbox. Hosted credentials are intentionally absent.

To run the account panel against local Supabase, create an ignored `.env.local` with `REACT_APP_SUPABASE_URL=http://127.0.0.1:54321` and the local anon key printed by `npx.cmd --yes supabase@3.8.0 start`, then run `npm.cmd start`. Builds without both variables remain guest-only and do not silently fall back to any backend.

## Hosted staging/production (manual, after review)

Create separate Supabase projects, apply the migration files independently, configure exact site and callback URLs, enable only reviewed providers, configure SMTP, and verify RLS with two independent accounts. Never use a service-role key in the renderer and never point test profiles at production. Configure Storage cleanup and journal retention only after expiration tests pass.
