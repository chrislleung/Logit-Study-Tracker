# Synchronization protocol v1

1. Authenticate an account and select its private workspace.
2. Bootstrap a consistent server snapshot and obtain a server journal cursor.
3. Subscribe for change hints, then catch up from the durable cursor.
4. Push outbox operations by idempotency key through a transactional server mutation.
5. Pull journal pages, apply only newer server versions, and advance the cursor durably.
6. Store unresolved same-field conflicts for Sync Center review; independent fields may merge.

Client timestamps do not order writes. Server record versions and the committed journal revision do. Lost realtime events are harmless because reconnect always performs cursor catch-up. Retries use exponential backoff with jitter and bounded concurrency (the worker is not activated until the authentication adapter is available).

## Version checks and recovery (migration 004)

The renderer polls every five seconds with one sync pass at a time. Each local row keeps its acknowledged version and base payload in _sync. The outbox separates this base from the wire payload. Null versions permit creation only. The RPC serializes writes per account through commit, returns the original journal result on operation replay, and denies direct client table writes. A stale write fetches the latest row and remaps parent identifiers before comparing fields. A resolution uses the displayed version, so another write can cause a fresh conflict. Older rows without a base require conservative review.

Delete requests use a non-null timestamp as a signal. The server supplies the actual time. Only an explicit _restore mutation matching the tombstone version can revive it before 720 hours. Cleanup journals payload removal, preserving owner, entity, ID, version and timestamps. A ten-minute cron job processes up to 500 rows per run. Backlogs can delay content removal. This does not expire offline copies or provider backups.

## Shared study timers, migration 006

SharedTimer.js queues a timer ID, unique command ID, expected revision, action and optional offline time in the account vault. Server-side serialization, revision checks and a command ledger order transitions. A stop writes a stable timer session through the authorized mutation path. Clients poll while the tracker is mounted and derive the display between responses using performance.now(). There are no per-second elapsed-time writes.

An independent offline start that loses the active slot is retained separately. Reconnected peers exchange both finalized records. timers.js reduces overlapping timer contributions for analytics without changing the original records. Sync Center can move one to deleted records. Test with --timers and --offline-timers. Additional gates include lost responses at each transition, long sleep, device clock jumps and intervals with multiple pauses.
