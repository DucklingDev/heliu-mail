import assert from "node:assert/strict";
import test from "node:test";
import { readSyncCursor, writeSyncCursor } from "../src/providers/sync-cursor.mjs";

test("legacy cursors trigger one complete history backfill", () => {
  assert.equal(readSyncCursor("12345", "qq").historyComplete, false);
  assert.equal(readSyncCursor("https://graph.microsoft.com/next", "microsoft").historyComplete, false);
});

test("versioned provider cursors are accepted only by their provider", () => {
  const value = writeSyncCursor("gmail", "message_9");
  assert.deepEqual(readSyncCursor(value, "gmail"), {
    version: 2,
    provider: "gmail",
    historyComplete: true,
    newest: "message_9",
  });
  assert.equal(readSyncCursor(value, "qq").historyComplete, false);
});
