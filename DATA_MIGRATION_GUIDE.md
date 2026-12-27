# Migration and rollback guide

The existing database is never replaced in place by this foundation. Before enabling account migration, copy the selected profile database/files into a timestamped backup, validate schema and free disk space, and record a resumable migration checkpoint. Migrate eligible records with stable identity mappings; never merge sessions by name, date, or duration alone.

Rollback must restore a verified backup or open a copied database with a compatible executable. An older executable must not be allowed to open a newer migrated schema blindly. Cloud tombstones and server records must be retained while a rollback decision is made.

