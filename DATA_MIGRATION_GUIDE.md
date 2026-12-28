# Migration and rollback guide

The existing database is never replaced in place by this foundation. Before enabling account migration, copy the selected profile database/files into a timestamped backup, validate schema and free disk space, and record a resumable migration checkpoint. Migrate eligible records with stable identity mappings; never merge sessions by name, date, or duration alone.

Rollback must restore a verified backup or open a copied database with a compatible executable. An older executable must not be allowed to open a newer migrated schema blindly. Cloud tombstones and server records must be retained while a rollback decision is made.

## Versioned recovery

Apply migration 004 before using the matching client. Keep a verified isolated profile copy before upgrading. A missing base version can trigger review on the first edit. Leave that record in place until both versions can be inspected. Never roll back by dropping tombstones or opening an upgraded database in an older executable. Restore a verified pre-upgrade copy in a separate profile. End-to-end historical backup merge remains unverified.

When an account vault already exists, sign-in opens that vault without importing guest records again. Guest changes made since the first connection remain in the guest profile. A separate verified merge is still needed for such changes.
