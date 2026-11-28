import { openCaptureStore } from "./capture-store.ts";
import { openTierBStore } from "./tier-b-store.ts";
import { openCoverageTable } from "./coverage-table.ts";
import { promoteAllPendingCaptures } from "./promote-capture.ts";

const DB_PATH = process.env.CAPTURES_DB_PATH ?? "captures.db";

const captureStore = openCaptureStore(DB_PATH);
const tierBStore = openTierBStore(DB_PATH);
const coverageTable = openCoverageTable(DB_PATH);

const summary = promoteAllPendingCaptures(captureStore, tierBStore, coverageTable);

console.log(`promoted: ${summary.promoted}`);
console.log("rejectedByReason:", summary.rejectedByReason);

captureStore.close();
tierBStore.close();
coverageTable.close();
