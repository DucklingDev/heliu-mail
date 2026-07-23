import assert from "node:assert/strict";
import test from "node:test";
import {
  accountSyncIsDue,
  normalizeAutoSyncSettings,
} from "../src/sync-policy.mjs";

test("automatic sync defaults to enabled with a two-minute incremental interval", () => {
  assert.deepEqual(normalizeAutoSyncSettings(), { enabled: true, intervalMinutes: 2 });
  assert.deepEqual(
    normalizeAutoSyncSettings({ enabled: false, intervalMinutes: 5 }),
    { enabled: false, intervalMinutes: 5 },
  );
  assert.equal(normalizeAutoSyncSettings({ enabled: true, intervalMinutes: 999 }).intervalMinutes, 2);
});

test("Gmail and Microsoft use the selected interval while QQ keeps a 15-minute IDLE fallback", () => {
  const now = Date.parse("2026-07-23T12:00:00Z");
  const settings = { enabled: true, intervalMinutes: 2 };
  assert.equal(accountSyncIsDue({
    provider: "gmail",
    lastSyncedAt: "2026-07-23T11:57:59Z",
  }, settings, now), true);
  assert.equal(accountSyncIsDue({
    provider: "microsoft",
    lastSyncedAt: "2026-07-23T11:59:00Z",
  }, settings, now), false);
  assert.equal(accountSyncIsDue({
    provider: "qq",
    lastSyncedAt: "2026-07-23T11:50:00Z",
  }, settings, now), false);
  assert.equal(accountSyncIsDue({
    provider: "qq",
    lastSyncedAt: "2026-07-23T11:44:59Z",
  }, settings, now), true);
  assert.equal(accountSyncIsDue({ provider: "gmail", lastSyncedAt: null }, {
    enabled: false,
    intervalMinutes: 2,
  }, now), false);
});

test("failed accounts retry quickly without waiting for the normal QQ fallback interval", () => {
  const now = Date.parse("2026-07-23T12:00:00Z");
  const settings = { enabled: true, intervalMinutes: 30 };
  assert.equal(accountSyncIsDue({
    provider: "qq",
    status: "error",
    updatedAt: "2026-07-23T11:57:59Z",
    lastSyncedAt: "2026-07-23T11:50:00Z",
  }, settings, now), true);
  assert.equal(accountSyncIsDue({
    provider: "qq",
    status: "error",
    updatedAt: "2026-07-23T11:59:00Z",
    lastSyncedAt: "2026-07-23T11:50:00Z",
  }, settings, now), false);
});
