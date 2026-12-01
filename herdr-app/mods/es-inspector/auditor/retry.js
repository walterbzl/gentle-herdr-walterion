// auditor/retry.js: back-off of the "project not resolved yet" retry (RB-12d, review A-L1). The one definition lives in
// ../shared.js (the Proyecto, Logs and Auditor tabs and flujo-logs share it: 1 s, 2 s, 4 s … 30 s); re-exported here for the Auditor's tests.
export { RETRY_MS as RETRY_FIRST_MS, RETRY_MAX_MS, retryDelay } from "../shared.js";
