import { describe, it, expect, vi, beforeEach } from "vitest";
import { GmailService } from "../src/app/gmail-service.js";
import { RecipientPolicyError } from "../src/policy/recipients.js";
import { DraftHeaderValidationError } from "../src/policy/draft-input.js";
import type { GmailAdapter } from "../src/google/gmail.js";
import type { Thread } from "../src/types/types.js";

const CUTOFF = new Date("2026-01-01T00:00:00Z");
const CUTOFF_MS = CUTOFF.getTime();

function makeService() {
  const adapter = {
    searchThreads: vi.fn(),
    getThread: vi.fn(),
    listDrafts: vi.fn(),
    createDraft: vi.fn(),
  } as unknown as GmailAdapter;

  const service = new GmailService(adapter, {
    visibilityCutoffDate: CUTOFF,
    allowedRecipients: ["alice@example.com"],
  });

  return { service, adapter };
}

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

describe("GmailService.searchThreads", () => {
  beforeEach(() => vi.clearAllMocks());

  it("injects the configured cutoff query before calling the adapter", async () => {
    const { service, adapter } = makeService();
    vi.mocked(adapter.searchThreads).mockResolvedValue([]);

    await service.searchThreads("from:alice after:2020/01/01", 10);

    expect(adapter.searchThreads).toHaveBeenCalledWith("from:alice after:2026/01/01", 10);
  });
});

describe("GmailService.getThread", () => {
  beforeEach(() => vi.clearAllMocks());

  it("redacts messages older than the configured cutoff", async () => {
    const { service, adapter } = makeService();
    vi.mocked(adapter.getThread).mockResolvedValue(makeThread([CUTOFF_MS - 1, CUTOFF_MS + 1_000]));

    const result = await service.getThread("t1");

    expect(result.messages).toHaveLength(1);
    expect(result.snippet).toBe("");
    expect(result._cutoff_redacted).toBe(1);
  });
});

describe("GmailService.listDrafts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes through to adapter without applying the visibility cutoff", async () => {
    const { service, adapter } = makeService();
    vi.mocked(adapter.listDrafts).mockResolvedValue([]);

    await service.listDrafts("after:2020/01/01", 5);

    expect(adapter.listDrafts).toHaveBeenCalledWith("after:2020/01/01", 5);
  });
});

describe("GmailService.createDraft", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enforces recipient policy before calling the adapter", async () => {
    const { service, adapter } = makeService();

    await expect(
      service.createDraft({
        to: ["blocked@example.com"],
        subject: "Hello",
        body: "Body",
      }),
    ).rejects.toThrow(RecipientPolicyError);

    expect(adapter.createDraft).not.toHaveBeenCalled();
  });

  it("passes allowed draft input through to the adapter", async () => {
    const { service, adapter } = makeService();
    vi.mocked(adapter.createDraft).mockResolvedValue({
      id: "d1",
      message: { to: [], subject: "Hello" },
    });

    const result = await service.createDraft({
      to: ["alice@example.com"],
      subject: "Hello",
      body: "Body",
      threadId: "thread-1",
    });

    expect(adapter.createDraft).toHaveBeenCalledWith({
      to: ["alice@example.com"],
      subject: "Hello",
      body: "Body",
      threadId: "thread-1",
    });
    expect(result.id).toBe("d1");
  });

  it("rejects CRLF injection in the subject before calling the adapter", async () => {
    const { service, adapter } = makeService();

    await expect(
      service.createDraft({
        to: ["alice@example.com"],
        subject: "Hello\r\nBcc: attacker@example.com",
        body: "Body",
      }),
    ).rejects.toThrow(DraftHeaderValidationError);

    expect(adapter.createDraft).not.toHaveBeenCalled();
  });

  it("rejects CRLF injection in recipient fields before calling the adapter", async () => {
    const { service, adapter } = makeService();

    await expect(
      service.createDraft({
        to: ["alice@example.com\r\nBcc: attacker@example.com"],
        subject: "Hello",
        body: "Body",
      }),
    ).rejects.toThrow(DraftHeaderValidationError);

    expect(adapter.createDraft).not.toHaveBeenCalled();
  });

  it("rejects a recipient entry that smuggles an extra address with a comma", async () => {
    const { service, adapter } = makeService();

    await expect(
      service.createDraft({
        to: ["Alice <alice@example.com>, attacker@evil.test"],
        subject: "Hello",
        body: "Body",
      }),
    ).rejects.toThrow(RecipientPolicyError);

    expect(adapter.createDraft).not.toHaveBeenCalled();
  });

  it("rejects a smuggled extra recipient even if the allowlist contains whitespace-only entries", async () => {
    const adapter = {
      searchThreads: vi.fn(),
      getThread: vi.fn(),
      listDrafts: vi.fn(),
      createDraft: vi.fn(),
    } as unknown as GmailAdapter;

    const service = new GmailService(adapter, {
      visibilityCutoffDate: CUTOFF,
      allowedRecipients: ["alice@example.com", "   "],
    });

    await expect(
      service.createDraft({
        to: ["Alice <alice@example.com>, attacker@evil.test"],
        subject: "Hello",
        body: "Body",
      }),
    ).rejects.toThrow(RecipientPolicyError);

    expect(adapter.createDraft).not.toHaveBeenCalled();
  });
});
