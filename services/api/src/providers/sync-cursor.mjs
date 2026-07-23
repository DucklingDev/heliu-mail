const cursorVersion = 2;

export function readSyncCursor(value, provider) {
  if (typeof value === "string" && value) {
    try {
      const parsed = JSON.parse(value);
      if (
        parsed?.version === cursorVersion
        && parsed.provider === provider
        && parsed.historyComplete === true
      ) {
        return parsed;
      }
    } catch {
      // Older releases stored a provider id or a paging URL directly. Treat
      // those cursors as incomplete so one full backfill repairs old records.
    }
  }
  return { version: cursorVersion, provider, historyComplete: false, newest: null };
}

export function writeSyncCursor(provider, newest) {
  return JSON.stringify({
    version: cursorVersion,
    provider,
    historyComplete: true,
    newest: newest || null,
  });
}
