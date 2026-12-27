# Cloud-sync defect register

Updated: 2026-12-27. This register records defects found during the continuation audit; it is not a release sign-off.

| Severity | Defect | Root cause | Remediation | Regression evidence |
|---|---|---|---|---|
| High | Guest migration could preserve source numeric foreign keys after copying records into an account database. | The earlier migration copied rows and stable IDs but did not translate `semesterId` and `subjectId` to destination primary keys. | Migration now inserts parents before children, remaps relationships by stable identity, rejects unresolved relationships, and exposes a pre-migration backup callback. | `cloudSync.test.js`: relationship remapping test; production build passed. |
| High | Pull could repeatedly revisit a journal row whose record was unavailable. | Cursor update was inside the successful-record path. | Cursor now advances for every journal row inside the checkpoint transaction, including unsupported or missing records; pull is paginated. | `cloudSync.test.js`: missing/unsupported journal cursor test; production build passed. |
| Medium | Account authentication tokens could be stored in renderer `sessionStorage`. | Initial REST vertical slice did not yet include OS credential APIs or refresh rotation. | Resolved for Electron: main-process OS-backed `safeStorage`, restricted preload IPC, atomic replacement, refresh rotation, and no insecure fallback. Browser sessions remain memory-only. | `electron-secure-session-smoke.js`; source/build checks. |
| High | Remote pull can overwrite a locally pending edit for the same stable record. | Pull currently applies remote payloads without checking the local outbox for an unresolved operation. | Pending-operation-aware reconciliation and durable conflict history are still required before convergence is complete. | Release blocker documented in progress/traceability docs. |
| Medium | Two-instance Electron CDP harness could not initially produce renderer evidence in this environment. | The packaged executable did not expose the requested CDP endpoint; source-mode fallback could not obtain a stable local React dev-server/CDP session under the inherited runtime environment. | Resolved for renderer startup/isolation with Playwright `_electron.launch`, a built-renderer test mode, clean Electron environment, and CI renderer flags. Functional authenticated convergence remains unverified. | `electron-playwright-launch-smoke.js` and `electron-playwright-two-instance-smoke.js` pass. |

## Resolved harness note

The Playwright `_electron.launch` harness initially hit a host GPU renderer failure (exit code 49). The test-only launch now places `--disable-gpu`, `--in-process-gpu`, and `--no-sandbox` before the application path, unsets inherited `ELECTRON_RUN_AS_NODE`, and loads the built renderer through a tightly gated `--logit-test-build` path. These switches are confined to test launches; production BrowserWindow security settings were not weakened.
