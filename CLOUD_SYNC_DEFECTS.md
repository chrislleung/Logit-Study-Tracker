# Cloud-sync defect register

Updated: 2026-12-27. This register records defects found during the continuation audit; it is not a release sign-off.

| Severity | Defect | Root cause | Remediation | Regression evidence |
|---|---|---|---|---|
| High | Guest migration could preserve source numeric foreign keys after copying records into an account database. | The earlier migration copied rows and stable IDs but did not translate `semesterId` and `subjectId` to destination primary keys. | Migration now inserts parents before children, remaps relationships by stable identity, rejects unresolved relationships, and exposes a pre-migration backup callback. | `cloudSync.test.js`: relationship remapping test; production build passed. |
| High | Pull could repeatedly revisit a journal row whose record was unavailable. | Cursor update was inside the successful-record path. | Cursor now advances for every journal row inside the checkpoint transaction, including unsupported or missing records; pull is paginated. | `cloudSync.test.js`: missing/unsupported journal cursor test; production build passed. |
| Medium | Account authentication tokens are stored in renderer `sessionStorage`. | Initial REST vertical slice did not yet include OS credential APIs or refresh rotation. | Not yet remediated; remains a release blocker. Planned fix: main-process OS-backed secret storage, preload allowlist, refresh rotation, and explicit no-insecure-fallback behavior. | `SECURITY_MODEL.md`; no claim of secure persistence. |
| High | Remote pull can overwrite a locally pending edit for the same stable record. | Pull currently applies remote payloads without checking the local outbox for an unresolved operation. | Pending-operation-aware reconciliation and durable conflict history are still required before convergence is complete. | Release blocker documented in progress/traceability docs. |
