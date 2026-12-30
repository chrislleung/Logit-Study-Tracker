# Migration and rollback guide


### Recovering files from an independent copy

1. In Guest, expand **Independent copy** and enter the archive passphrase. Choose **Export plaintext archive** and protect the file. It contains private records and files. Do not upload it or store it in a shared downloads folder.
2. Sign in to the intended destination. A recovered account can already have its study records. If needed, use **Import JSON or CSV** for structured records first. This path accepts up to 32 MiB. It does not apply the archive review list or restore media automatically.
3. In **Account settings → Data portability → Recover independent archive media**, choose the same JSON. Check every class link and version. Click **Recover missing media** to save encrypted local copies. A missing or deleted class leaves its stable reference intact. Restore the class separately. Existing conflicting metadata blocks recovery.
4. Review inactive images in **Sync Center → Media versions** and select a preferred image explicitly. Documents stay local until shared. Other settings, authentication and policy are excluded. Media preview accepts up to 128 MiB of JSON and 1,000 asset entries. The current customization limit is 2 MiB per image and documents are limited to 8 MiB each. A rejected archive leaves existing files in place. Preserve the original encrypted archive.

### Recovering a local document from an account backup

While signed in, open **Account settings** and choose **Save manual backup**. Wait for verification before removing any local file. The encrypted slot belongs to this device and workspace. A later manual backup replaces it. It includes study records, document bodies and class links, preferred versions, portrait, retained image editions and current GIFs. Relay credentials, diagnostic choices and authentication are excluded.

Choose **Preview Manual backup**, inspect the record and media counts, then **Merge backup**. Existing entries and academic deletion markers stay in place. Missing documents are checked against their original hash and restored locally. Restart to refresh customization. Automatic pre-merge and original guest record slots do not provide media recovery. Removing the account's local workspace also removes its backup slot. Keep an independent copy before removing a device or account.

### Older loopback browser builds with no Export button

1. Use a separate, already isolated copy of the historical guest browser profile. Close the development server and all other tabs. Do not run this on a normal browser profile. Use only a trusted copy without extensions or an active service worker.
2. In this checkout run `node scripts/export-development.js 32197`, replacing 32197 with the original port (1024–65535). Open `http://127.0.0.1:32197/logit-export` in that copy, matching the original port and exact hostname (use localhost if that was the original host). The server binds only IPv4 loopback. It serves a static page and receives no records.
3. Enter a unique label per source profile and reuse it for every export of that profile. Click **Read guest data** and save each database separately to a private location. Stop the server with Ctrl+C. These files are plaintext. The label, origin and database determine the source identifier. Changing labels or switching to folder import can send matching rows to review.
4. In the installed hidden panel choose **Logit JSON export**, verify the counts, select preferences if wanted and follow the backup steps above. The same five tables, schema versions, preference allowlist and 32 MiB JSON limit apply. IndexedDB is read in one read-only transaction per database. Local Storage is separate, so keep all writers closed. HTTPS, file origins, missing tables and inaccessible copies still require a compatible export or separate rehearsal.
The existing database is never replaced in place by this foundation. Before enabling account migration, copy the selected profile database/files into a timestamped backup, validate schema and free disk space, and record a resumable migration checkpoint. Migrate eligible records with stable identity mappings; never merge sessions by name, date, or duration alone.

Rollback must restore a verified backup or open a copied database with a compatible executable. An older executable must not be allowed to open a newer migrated schema blindly. Cloud tombstones and server records must be retained while a rollback decision is made.

## Versioned recovery

Apply migration 004 before using the matching client. Keep a verified isolated profile copy before upgrading. A missing base version can trigger review on the first edit. Leave that record in place until both versions can be inspected. Never roll back by dropping tombstones or opening an upgraded database in an older executable. Restore a verified pre-upgrade copy in a separate profile. End-to-end historical backup merge remains unverified.

When an account vault already exists, sign-in opens that vault without importing guest records again. Guest changes made since the first connection remain in the guest profile. A separate verified merge is still needed for such changes.

## Local backup and merge

Use Account settings to save a manual encrypted backup before importing. A separate automatic copy precedes each account merge in the same transaction. Preview the manual, previous workspace or original guest slot before choosing Merge backup. These device-bound copies require access to the original account vault. They include study records only. Each automatic slot holds one generation. Keep a verified independent recovery copy.

For v1 portable data, export JSON or CSV and protect the plaintext file. Import the file in the target account. Review the result counts and unresolved relationships in Sync Center. Existing stable IDs including tombstones are kept, numeric IDs are reassigned, and unresolved relationships stay in review. A new record queues for sync. Different historical records sharing an ID still require manual reconciliation. Avoid treating this path as a complete historical importer.

## Import Development Data on Windows

Use these steps only after release and an authorized rehearsal. Keep the original environment intact. The current implementation has been tested with synthetic profiles only.

1. Finish any running timer. Record the source totals and make an independent recovery copy after closing development Logit and Electron. Keep the original folder at its original path. Do not open it with a newer executable.
2. Open installed Logit. Stay in Guest for a local import or sign in to the intended account. Account imports queue eligible records for synchronization automatically. Open the top-right Guest or Account menu and click the Logit version five times.
3. Under Import Development Data choose Preview study-tracker or Preview logit. For a custom Electron user-data directory choose its root folder containing IndexedDB. Choose the database if more than one is listed. Close the development app if the reader reports a lock. Never remove LOCK files.
4. Check each count, the study seconds before overlap adjustments, review reasons and available GIFs. Cancel if anything is unexpected. Choose whether to apply preferences. A Windows user-only temporary plaintext copy of the selected origin database and, when separate, the Chromium local storage database is needed to read a closed profile. That storage may include other sensitive values. Only selected settings enter the destination. The reader deletes staging after reading and retries on launch after interruption. This is not forensic erasure.
5. Confirm the one-generation backup and choose Back up and import. Wait for verification and use Restart Logit to refresh. Compare semesters, classes, sessions, grades, notes and media with the original. For accounts, check the pending queue and import review in Sync Center and verify another device before retiring anything.
6. To undo a guest import, open the hidden menu again and choose Restore guest backup. This replaces guest academic data including changes made since import. For accounts, Merge development backup restores preferences and merges missing records while preserving existing identities and cloud deletions. It cannot reverse an upload. Each new import replaces this backup, even if it contains only repeats.

### Supported sources and fallback

Repository history includes the package names study-tracker and logit. The old Electron development renderer used http://localhost:3000 and StudyTrackerDB. Later guest databases use StudyTrackerDB-logit-profile-v1-<profile>-guest. The reader accepts Dexie versions 1–5 with all five academic stores and integer primary keys on Windows. It checks only the two appData names or a selected folder. No browser profile search is performed. The source remains closed while Windows exclusive handles protect LevelDB locks. Chromium opens only a disposable snapshot in a sandboxed hidden window. Database files are limited to 128 MiB together and decoded JSON to 32 MiB. Blob directories, reparse points and unknown formats are rejected.

Stable IDs are preserved. Legacy numeric identities are scoped to the canonical folder and database name. Moving a profile changes that namespace. Do not select a second copy as a new source. Changed records with the same stable ID, unresolved parents and historical deletions stay in review. An unambiguous class in the same semester can resolve an old session. Similar labels or equal hours alone never merge records. A matching legacy payload from a different folder or the same start time, duration and subject goes to review. Open Import review under Guest’s hidden menu or the account Sync Center to select parents and import a separate record or retain the source in the local archive.

Eligible settings are theme colors, daily goal, GIF dimensions and spacing, and inline GIFs. When installed and development Logit share userData, Logit reads the allowlisted preferences through Chromium in a sandboxed empty document with the development origin. It does not copy the live Local Storage database. The closed localhost IndexedDB still requires an exclusive lock. Camera and video preferences, credentials, private account vaults, external documents and custom video paths are outside this reader. Historical guest layouts inspected had no dedicated PDF store. Keep originals separately. For unsupported origins use Export JSON in a compatible Logit version on an isolated copy, then select Logit JSON export in the hidden panel. Protect that plaintext export. It covers structured data only and numeric-only identities may require review. Builds lacking export require a separate compatible extraction rehearsal. Do not proceed with an incomplete preview.

## 2026-12-30 Local verification evidence (commit 69d6981)

### Independent archive recovery
- **Bounded encrypted archive parts**: AES-GCM frame authentication, 1024-byte JSON footer validation, 64 KiB–1 MiB part size, 32 MiB metadata / 16 MiB media entry limits
- **Guest recovery**: Verified via `electron-packaged-account.js` — portable encrypted recovery into fresh Guest without original account
- **Authenticated recovery**: Verified — independent destination account, linked multi-part attachment, byte-for-byte comparison
- **Interrupted restore rejection**: Read failure after structured merge but before media/preferences commit correctly rejected
- **Cross-drive handling**: Verified — Node integration test copies from C: to D: with hash verification

### Manual backup merge
- **PDF recovery**: Byte-for-byte recovery from manual backup verified
- **Deletion preservation**: Manual, pre-import and guest backup merge preserves deletions and totals
- **Review retention**: Review items retained across merge operations

### Historical import
- **v1/v2 upgrades**: Isolated Edge contexts verified ambiguity, ID collisions, totals and reload
- **Packaged importer**: Rejects live fixture, previews closed source, preserves hash, handles cancellation/rollback, imports preferences/linked records, retains review items, prevents duplicates

### Size limits verified
- **Archive parts**: 64 KiB–1 MiB (configurable at creation)
- **Metadata entry**: 32 MiB cap
- **Media entry**: 16 MiB cap
- **JSON import**: 32 MiB limit
- **Media preview**: 128 MiB JSON, 1,000 assets
- **Customization**: 2 MiB per image
- **Documents**: 8 MiB each
- **PDF transport**: 8 MiB per file

