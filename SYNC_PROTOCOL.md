# Synchronization protocol v1

1. Authenticate an account and select its private workspace.
2. Bootstrap a consistent server snapshot and obtain a server journal cursor.
3. Subscribe for change hints, then catch up from the durable cursor.
4. Push outbox operations by idempotency key through a transactional server mutation.
5. Pull journal pages, apply only newer server versions, and advance the cursor durably.
6. Store unresolved same-field conflicts for Sync Center review; independent fields may merge.

Client timestamps do not order writes. Server record versions and the committed journal revision do. Lost realtime events are harmless because reconnect always performs cursor catch-up. Retries use exponential backoff with jitter and bounded concurrency (the worker is not activated until the authentication adapter is available).

