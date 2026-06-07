import { describe, it, expect } from "vitest";
import { buildCutoffQuery, applyThreadCutoff } from "../src/policy/cutoff.js";
import type { Thread } from "../src/types/types.js";

const CUTOFF = new Date("2026-01-01T00:00:00Z");
const CUTOFF_MS = CUTOFF.getTime();

describe("buildCutoffQuery", () => {
  it("appends after: clause to an empty query", () => {
    expect(buildCutoffQuery("", CUTOFF)).toBe("after:2026/01/01");
  });

  it("appends after: clause to an existing query", () => {
    const result = buildCutoffQuery("from:alice@example.com", CUTOFF);
    expect(result).toBe("from:alice@example.com after:2026/01/01");
  });

  it("replaces a client-supplied after: clause with the server cutoff", () => {
    const result = buildCutoffQuery("from:alice after:2020/01/01", CUTOFF);
    expect(result).not.toContain("after:2020/01/01");
    expect(result).toContain("after:2026/01/01");
  });

  it("handles a query that is only an after: clause", () => {
    const result = buildCutoffQuery("after:2020/01/01", CUTOFF);
    expect(result).toBe("after:2026/01/01");
  });

  it("uses zero-padded month and day", () => {
    const cutoff = new Date("2026-03-05T00:00:00Z");
    expect(buildCutoffQuery("", cutoff)).toBe("after:2026/03/05");
  });
});

function makeThread(messageInternalDates: number[]): Thread {
  return {
    id: "t1",
    snippet: "thread snippet",
    messages: messageInternalDates.map((internalDate, i) => ({
      id: `m${i}`,
      snippet: `msg ${i}`,
      internalDate,
      to: [],
      parts: [],
    })),
  };
}

describe("applyThreadCutoff", () => {
  it("returns the thread unchanged when all messages are after the cutoff", () => {
    const thread = makeThread([CUTOFF_MS + 1000, CUTOFF_MS + 2000]);
    const result = applyThreadCutoff(thread, CUTOFF);
    expect(result.messages).toHaveLength(2);
    expect(result._cutoff_redacted).toBeUndefined();
    expect(result.snippet).toBe("thread snippet");
  });

  it("returns the thread unchanged for a message exactly on the cutoff", () => {
    const thread = makeThread([CUTOFF_MS]);
    const result = applyThreadCutoff(thread, CUTOFF);
    expect(result.messages).toHaveLength(1);
    expect(result._cutoff_redacted).toBeUndefined();
  });

  it("removes messages before the cutoff and sets _cutoff_redacted", () => {
    const thread = makeThread([CUTOFF_MS - 1, CUTOFF_MS + 1000]);
    const result = applyThreadCutoff(thread, CUTOFF);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.internalDate).toBe(CUTOFF_MS + 1000);
    expect(result._cutoff_redacted).toBe(1);
  });

  it("clears the snippet when any messages are redacted", () => {
    const thread = makeThread([CUTOFF_MS - 1, CUTOFF_MS + 1000]);
    const result = applyThreadCutoff(thread, CUTOFF);
    expect(result.snippet).toBe("");
  });

  it("returns an empty message list when all messages are before the cutoff", () => {
    const thread = makeThread([CUTOFF_MS - 2000, CUTOFF_MS - 1000]);
    const result = applyThreadCutoff(thread, CUTOFF);
    expect(result.messages).toHaveLength(0);
    expect(result._cutoff_redacted).toBe(2);
    expect(result.snippet).toBe("");
  });

  it("does not mutate the original thread", () => {
    const thread = makeThread([CUTOFF_MS - 1, CUTOFF_MS + 1000]);
    applyThreadCutoff(thread, CUTOFF);
    expect(thread.messages).toHaveLength(2);
    expect(thread.snippet).toBe("thread snippet");
  });
});
