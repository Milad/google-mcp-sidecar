import type { Thread } from "../types/types.js";

export function buildCutoffQuery(query: string, cutoffDate: Date): string {
  const yyyy = cutoffDate.getUTCFullYear();
  const mm = String(cutoffDate.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(cutoffDate.getUTCDate()).padStart(2, "0");
  const dateStr = `${yyyy}/${mm}/${dd}`;
  const cutoffClause = `after:${dateStr}`;

  if (!query.trim()) return cutoffClause;

  // Remove any existing after: clause supplied by the client
  const stripped = query.replace(/\bafter:\S+/g, "").trim();
  return stripped ? `${stripped} ${cutoffClause}` : cutoffClause;
}

export type RedactedThread = Thread & { _cutoff_redacted?: number };

/**
 * Filter thread messages older than cutoffDate.
 * When any messages are redacted the thread snippet is also cleared since it
 * may reflect content from a message that was removed.
 */
export function applyThreadCutoff(thread: Thread, cutoffDate: Date): RedactedThread {
  const cutoffMs = cutoffDate.getTime();
  const blocked = thread.messages.filter((m) => m.internalDate < cutoffMs);
  if (blocked.length === 0) return thread;
  return {
    ...thread,
    snippet: "",
    messages: thread.messages.filter((m) => m.internalDate >= cutoffMs),
    _cutoff_redacted: blocked.length,
  };
}
