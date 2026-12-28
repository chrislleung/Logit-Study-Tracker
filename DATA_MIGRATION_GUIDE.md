# Migration and rollback guide

The existing database is never replaced in place by this foundation. Before enabling account migration, copy the selected profile database/files into a timestamped backup, validate schema and free disk space, and record a resumable migration checkpoint. Migrate eligible records with stable identity mappings; never merge sessions by name, date, or duration alone.

Rollback must restore a verified backup or open a copied database with a compatible executable. An older executable must not be allowed to open a newer migrated schema blindly. Cloud tombstones and server records must be retained while a rollback decision is made.

## Versioned recovery

Apply migration 004 before using the matching client. Keep a verified isolated profile copy before upgrading. A missing base version can trigger review on the first edit. Leave that record in place until both versions can be inspected. Never roll back by dropping tombstones or opening an upgraded database in an older executable. Restore a verified pre-upgrade copy in a separate profile. End-to-end historical backup merge remains unverified.

When an account vault already exists, sign-in opens that vault without importing guest records again. Guest changes made since the first connection remain in the guest profile. A separate verified merge is still needed for such changes.

## Local backup and merge

Use Account settings to save a manual encrypted backup before importing. A separate automatic copy precedes each account merge in the same transaction. Preview the manual, previous workspace or original guest slot before choosing Merge backup. These device-bound copies require access to the original account vault. They include study records only. Each automatic slot holds one generation. Keep a verified independent recovery copy.

For v1 portable data, export JSON or CSV and protect the plaintext file. Import the file in the target account. Review the result counts and unresolved relationships in Sync Center. Existing stable IDs including tombstones are kept, numeric IDs are reassigned, and unresolved relationships stay in review. A new record queues for sync. Different historical records sharing an ID still require manual reconciliation. Avoid treating this path as a complete historical importer.

**Development profile release gate.** Keep the original development environment and its profile intact. Do not point an installed executable at that directory or copy an open LevelDB. A safe direct importer and instructions for the historical release are still outstanding. The current portable format alone cannot establish a lossless migration of the friend's historical data or media.
