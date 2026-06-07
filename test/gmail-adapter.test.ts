import { describe, it, expect, vi, beforeEach } from "vitest";
import { GmailAdapter } from "../src/google/gmail.js";
import type { OAuth2Client } from "google-auth-library";

// Minimal mock for the googleapis gmail client
const mockThreadsList = vi.fn();
const mockThreadsGet = vi.fn();
const mockDraftsList = vi.fn();
const mockDraftsGet = vi.fn();
const mockDraftsCreate = vi.fn();

vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        threads: { list: mockThreadsList, get: mockThreadsGet },
        drafts: { list: mockDraftsList, get: mockDraftsGet, create: mockDraftsCreate },
      },
    })),
  },
}));

const fakeAuth = {} as OAuth2Client;

describe("GmailAdapter.searchThreads", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps returned threads to ThreadSummary", async () => {
    mockThreadsList.mockResolvedValue({
      data: {
        threads: [
          { id: "t1", snippet: "hello" },
          { id: "t2", snippet: "world" },
        ],
      },
    });
    const adapter = new GmailAdapter(fakeAuth);
    const results = await adapter.searchThreads("after:2026-01-01");
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: "t1", snippet: "hello" });
  });

  it("passes the query parameter to Gmail", async () => {
    mockThreadsList.mockResolvedValue({ data: {} });
    const adapter = new GmailAdapter(fakeAuth);
    await adapter.searchThreads("after:2026-01-01 from:alice");
    expect(mockThreadsList).toHaveBeenCalledWith(
      expect.objectContaining({ q: "after:2026-01-01 from:alice" }),
    );
  });

  it("returns empty array when no threads", async () => {
    mockThreadsList.mockResolvedValue({ data: {} });
    const adapter = new GmailAdapter(fakeAuth);
    expect(await adapter.searchThreads("q")).toEqual([]);
  });
});

describe("GmailAdapter.getThread", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps thread messages with headers", async () => {
    mockThreadsGet.mockResolvedValue({
      data: {
        id: "t1",
        snippet: "snip",
        messages: [
          {
            id: "m1",
            snippet: "msg snip",
            internalDate: "1700000000000",
            payload: {
              headers: [
                { name: "From", value: "Alice <alice@example.com>" },
                { name: "To", value: "bob@example.com" },
                { name: "Subject", value: "Hello" },
              ],
              parts: [],
            },
          },
        ],
      },
    });

    const adapter = new GmailAdapter(fakeAuth);
    const thread = await adapter.getThread("t1");
    expect(thread.id).toBe("t1");
    expect(thread.messages).toHaveLength(1);
    const msg = thread.messages[0];
    expect(msg.from?.address).toBe("alice@example.com");
    expect(msg.to[0].address).toBe("bob@example.com");
    expect(msg.subject).toBe("Hello");
    expect(msg.internalDate).toBe(1700000000000);
  });

  it("parses multiple To addresses correctly", async () => {
    mockThreadsGet.mockResolvedValue({
      data: {
        id: "t1",
        snippet: "",
        messages: [
          {
            id: "m1",
            snippet: "",
            internalDate: "1700000000000",
            payload: {
              headers: [{ name: "To", value: "alice@example.com, bob@example.com" }],
              parts: [],
            },
          },
        ],
      },
    });
    const adapter = new GmailAdapter(fakeAuth);
    const thread = await adapter.getThread("t1");
    expect(thread.messages[0]?.to).toHaveLength(2);
    expect(thread.messages[0]?.to[0]?.address).toBe("alice@example.com");
    expect(thread.messages[0]?.to[1]?.address).toBe("bob@example.com");
  });

  it("handles a display name containing a comma in the To header", async () => {
    mockThreadsGet.mockResolvedValue({
      data: {
        id: "t1",
        snippet: "",
        messages: [
          {
            id: "m1",
            snippet: "",
            internalDate: "1700000000000",
            payload: {
              headers: [{ name: "To", value: '"Smith, John" <john@example.com>, bob@example.com' }],
              parts: [],
            },
          },
        ],
      },
    });
    const adapter = new GmailAdapter(fakeAuth);
    const thread = await adapter.getThread("t1");
    const to = thread.messages[0]?.to ?? [];
    expect(to).toHaveLength(2);
    expect(to[0]?.address).toBe("john@example.com");
    expect(to[1]?.address).toBe("bob@example.com");
  });
});

describe("GmailAdapter.listDrafts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps returned drafts to DraftSummary without per-draft metadata fetches", async () => {
    mockDraftsList.mockResolvedValue({
      data: {
        drafts: [
          { id: "d1", message: { snippet: "draft snip" } },
          { id: "d2", message: {} },
        ],
      },
    });

    const adapter = new GmailAdapter(fakeAuth);
    const results = await adapter.listDrafts();
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ id: "d1", snippet: "draft snip" });
    expect(results[1]).toEqual({ id: "d2", snippet: undefined });
  });

  it("does not fan out into drafts.get calls", async () => {
    mockDraftsList.mockResolvedValue({
      data: { drafts: [{ id: "d1" }] },
    });

    const adapter = new GmailAdapter(fakeAuth);
    await adapter.listDrafts();
    expect(mockDraftsGet).not.toHaveBeenCalled();
  });

  it("passes the query parameter when provided", async () => {
    mockDraftsList.mockResolvedValue({ data: {} });
    const adapter = new GmailAdapter(fakeAuth);
    await adapter.listDrafts("after:2026-01-01");
    expect(mockDraftsList).toHaveBeenCalledWith(expect.objectContaining({ q: "after:2026-01-01" }));
  });
});

describe("GmailAdapter.createDraft", () => {
  beforeEach(() => vi.clearAllMocks());

  it("encodes the message as base64url and calls drafts.create", async () => {
    mockDraftsCreate.mockResolvedValue({
      data: {
        id: "draft1",
        message: { id: "msg1", snippet: "Hi Bob", payload: { headers: [] } },
      },
    });
    const adapter = new GmailAdapter(fakeAuth);
    const draft = await adapter.createDraft({
      to: ["bob@example.com"],
      subject: "Hello",
      body: "Hi Bob",
    });
    expect(draft.id).toBe("draft1");
    expect(mockDraftsCreate).toHaveBeenCalledOnce();

    const call = mockDraftsCreate.mock.calls[0][0];
    const raw: string = call.requestBody.message.raw;
    // base64url has no +, /, or trailing =
    expect(raw).not.toContain("+");
    expect(raw).not.toContain("/");

    const decoded = Buffer.from(raw, "base64").toString("utf-8");
    expect(decoded).toContain("To: bob@example.com");
    expect(decoded).toContain("Subject: Hello");
    expect(decoded).toContain("Hi Bob");
  });

  it("includes Cc and Bcc headers when provided", async () => {
    mockDraftsCreate.mockResolvedValue({
      data: { id: "d2", message: { payload: { headers: [] } } },
    });
    const adapter = new GmailAdapter(fakeAuth);
    await adapter.createDraft({
      to: ["alice@example.com"],
      cc: ["cc@example.com"],
      bcc: ["bcc@example.com"],
      subject: "Test",
      body: "body",
    });
    const call = mockDraftsCreate.mock.calls[0][0];
    const decoded = Buffer.from(call.requestBody.message.raw, "base64").toString("utf-8");
    expect(decoded).toContain("Cc: cc@example.com");
    expect(decoded).toContain("Bcc: bcc@example.com");
  });

  it("includes optional threading fields in the draft request", async () => {
    mockDraftsCreate.mockResolvedValue({
      data: { id: "d3", message: { payload: { headers: [] } } },
    });

    const adapter = new GmailAdapter(fakeAuth);
    await adapter.createDraft({
      to: ["alice@example.com"],
      subject: "Re: Hello",
      body: "reply body",
      threadId: "thread-123",
      inReplyTo: "<message-123@example.com>",
      references: ["<root@example.com>", "<message-123@example.com>"],
    });

    const call = mockDraftsCreate.mock.calls[0][0];
    expect(call.requestBody.message.threadId).toBe("thread-123");

    const decoded = Buffer.from(call.requestBody.message.raw, "base64").toString("utf-8");
    expect(decoded).toContain("In-Reply-To: <message-123@example.com>");
    expect(decoded).toContain("References: <root@example.com> <message-123@example.com>");
  });

  it("derives reply headers from the target thread when only threadId is provided", async () => {
    mockThreadsGet.mockResolvedValue({
      data: {
        messages: [
          {
            payload: {
              headers: [
                { name: "Message-ID", value: "<root@example.com>" },
                { name: "References", value: "<older@example.com>" },
              ],
            },
          },
          {
            payload: {
              headers: [{ name: "Message-ID", value: "<latest@example.com>" }],
            },
          },
        ],
      },
    });
    mockDraftsCreate.mockResolvedValue({
      data: { id: "d4", message: { payload: { headers: [] } } },
    });

    const adapter = new GmailAdapter(fakeAuth);
    await adapter.createDraft({
      to: ["alice@example.com"],
      subject: "Re: Hello",
      body: "reply body",
      threadId: "thread-456",
    });

    expect(mockThreadsGet).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "thread-456",
        format: "metadata",
        metadataHeaders: ["Message-ID", "References"],
      }),
    );

    const call = mockDraftsCreate.mock.calls[0][0];
    expect(call.requestBody.message.threadId).toBe("thread-456");

    const decoded = Buffer.from(call.requestBody.message.raw, "base64").toString("utf-8");
    expect(decoded).toContain("In-Reply-To: <latest@example.com>");
    expect(decoded).toContain("References: <older@example.com> <latest@example.com>");
  });
});
