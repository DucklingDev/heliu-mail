export const allowedAutoSyncIntervals = [1, 2, 5, 10, 15, 30];

export function normalizeAutoSyncSettings(value) {
  const intervalMinutes = allowedAutoSyncIntervals.includes(Number(value?.intervalMinutes))
    ? Number(value.intervalMinutes)
    : 2;
  return {
    enabled: value?.enabled !== false,
    intervalMinutes,
  };
}

export function accountSyncIsDue(account, settings, now = Date.now()) {
  if (!settings.enabled) return false;
  if (account.status === "error") {
    const lastAttemptAt = Date.parse(account.updatedAt ?? account.lastSyncedAt ?? "");
    const retryMinutes = Math.min(settings.intervalMinutes, 2);
    return !Number.isFinite(lastAttemptAt) || now - lastAttemptAt >= retryMinutes * 60_000;
  }
  const lastSyncedAt = Date.parse(account.lastSyncedAt ?? "");
  const intervalMinutes = account.provider === "qq"
    ? Math.max(settings.intervalMinutes, 15)
    : settings.intervalMinutes;
  return !Number.isFinite(lastSyncedAt) || now - lastSyncedAt >= intervalMinutes * 60_000;
}
