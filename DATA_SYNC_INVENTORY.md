# Data synchronization inventory

| Entity | Current store | Ownership | Eligibility | Relationships | Delete/conflict policy |
|---|---|---|---|---|---|
| semesters | IndexedDB `semesters` | account | cloud structured | owns subjects/sessions | tombstone 30d; field conflict |
| subjects | IndexedDB `subjects` | account | cloud structured | belongs to semester; referenced by sessions/grades | tombstone 30d; stable identity |
| sessions | IndexedDB `sessions` | account | cloud structured | semester and optional subject | preserve distinct sessions; tombstone 30d |
| assessments | IndexedDB `assessments` | account | cloud structured | subject | tombstone 30d; field conflict |
| gradeEntries | IndexedDB `gradeEntries` | account | cloud structured | subject | tombstone 30d; field conflict |
| preferences | existing localStorage keys | account when portable | account-local | none | latest valid value |
| window/path/cache/auth | renderer/OS/filesystem | device | never synchronize | device-only | local only |
| GIFs/documents | filesystem/browser blobs | account metadata + optional media | transfer separately | metadata references academic records | versioned media; no raw cache upload |

Legacy auto-increment IDs are retained for local compatibility. Stable IDs and durable legacy mappings are required before cloud migration is enabled for existing installations.

Local _sync metadata contains the last acknowledged payload and server version for three-way comparison. basePayload, revisions and conflict candidates are private local state. The mutation serializer strips _sync. Historical outbox and conflict rows can retain values after server expiration and need a local retention policy.
