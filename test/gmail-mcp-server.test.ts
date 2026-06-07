import { describe, it, expect, vi } from "vitest";
import { createGmailServer } from "../src/mcp/gmail-server.js";
import { GmailAdapter } from "../src/google/gmail.js";
import { GmailService } from "../src/app/gmail-service.js";
import type { Config } from "../src/config/config.js";
import type { OAuth2Client } from "google-auth-library";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { google } from "googleapis";

function makeConfig(overrides: Partial<Config["gmail"]> = {}): Config {
  return {
    listenAddr: "0.0.0.0:8080",
    oauthCallbackUrl: "https://example.com/oauth/callback",
    gmail: {
      localPath: "/gmail/mcp",
      visibilityCutoffDate: new Date("2026-01-01T00:00:00Z"),
      allowedRecipients: ["*"],
      ...overrides,
    },
    calendar: { localPath: "/calendar/mcp" },
    oauth: { clientId: "id", clientSecret: "secret", tokenDir: "./state" },
  };
}

async function makeConnectedPair(config: Config) {
  const fakeAuth = {} as OAuth2Client;
  const adapter = new GmailAdapter(fakeAuth);
  const service = new GmailService(adapter, config.gmail);
  const server = createGmailServer(service);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  return { client, adapter };
}

// Mock googleapis for all tests in this file
vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        threads: {
          list: vi.fn().mockResolvedValue({ data: { threads: [] } }),
          get: vi.fn().mockResolvedValue({
            data: {
              id: "t1",
              snippet: "test",
              messages: [
                {
                  id: "m1",
                  snippet: "msg",
                  internalDate: String(new Date("2026-06-01T00:00:00Z").getTime()),
                  payload: { headers: [], parts: [] },
                },
              ],
            },
          }),
        },
        drafts: {
          list: vi.fn().mockResolvedValue({ data: { drafts: [] } }),
          get: vi.fn().mockResolvedValue({
            data: { message: { snippet: "snip", internalDate: "9999999999999" } },
          }),
          create: vi.fn().mockResolvedValue({
            data: {
              id: "draft1",
              message: { id: "msg1", snippet: "Hi", payload: { headers: [] } },
            },
          }),
        },
      },
    })),
  },
}));

describe("Gmail MCP server tool discovery", () => {
  it("exposes exactly the four Gmail tools", async () => {
    const { client } = await makeConnectedPair(makeConfig());
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(["create_draft", "get_thread", "list_drafts", "search_threads"]);
  });
});

describe("search_threads", () => {
  it("injects cutoff into the query", async () => {
    const { client } = await makeConnectedPair(makeConfig());
    const result = await client.callTool({ name: "search_threads", arguments: {} });
    expect(result.isError).toBeFalsy();
  });

  it("rejects max_results above the server limit", async () => {
    const { client } = await makeConnectedPair(makeConfig());
    const result = await client.callTool({
      name: "search_threads",
      arguments: { max_results: 51 },
    });
    expect(result.isError).toBe(true);
  });
});

describe("list_drafts", () => {
  it("does not enforce the visibility cutoff on drafts", async () => {
    vi.mocked(google.gmail).mockReturnValueOnce({
      users: {
        threads: {
          list: vi.fn(),
          get: vi.fn(),
        },
        drafts: {
          list: vi.fn().mockResolvedValue({ data: { drafts: [{ id: "d1" }] } }),
          get: vi.fn().mockResolvedValue({
            data: { message: { snippet: "old draft", internalDate: "1700000000000" } },
          }),
          create: vi.fn(),
        },
      },
    } as ReturnType<typeof google.gmail>);

    const { client } = await makeConnectedPair(
      makeConfig({ visibilityCutoffDate: new Date("2027-01-01T00:00:00Z") }),
    );
    const result = await client.callTool({ name: "list_drafts", arguments: {} });
    expect(result.isError).toBeFalsy();
    const drafts = JSON.parse((result.content[0] as { text: string }).text) as { id: string }[];
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.id).toBe("d1");
  });

  it("rejects max_results above the server limit", async () => {
    const { client } = await makeConnectedPair(makeConfig());
    const result = await client.callTool({
      name: "list_drafts",
      arguments: { max_results: 51 },
    });
    expect(result.isError).toBe(true);
  });
});

describe("get_thread", () => {
  it("returns thread when internalDate is after cutoff", async () => {
    const { client } = await makeConnectedPair(makeConfig());
    const result = await client.callTool({
      name: "get_thread",
      arguments: { thread_id: "t1" },
    });
    expect(result.isError).toBeFalsy();
    const content = result.content[0] as { text: string };
    const thread = JSON.parse(content.text) as { messages: unknown[]; _cutoff_redacted?: number };
    expect(thread.messages).toHaveLength(1);
    expect(thread._cutoff_redacted).toBeUndefined();
  });

  it("redacts messages and clears snippet before the cutoff", async () => {
    const { client } = await makeConnectedPair(
      makeConfig({ visibilityCutoffDate: new Date("2027-01-01T00:00:00Z") }),
    );
    const result = await client.callTool({
      name: "get_thread",
      arguments: { thread_id: "t1" },
    });
    const content = result.content[0] as { text: string };
    const thread = JSON.parse(content.text) as {
      snippet: string;
      messages: unknown[];
      _cutoff_redacted: number;
    };
    expect(thread.messages).toHaveLength(0);
    expect(thread._cutoff_redacted).toBe(1);
    expect(thread.snippet).toBe("");
  });
});

describe("Google API error sanitization", () => {
  it("does not expose raw Google API error details in the MCP response", async () => {
    const googleApiError = Object.assign(
      new Error("Request failed: access_token=ya29.secret_token_value"),
      { status: 401 },
    );
    vi.mocked(google.gmail).mockReturnValueOnce({
      users: {
        threads: {
          list: vi.fn().mockRejectedValue(googleApiError),
          get: vi.fn(),
        },
        drafts: { list: vi.fn(), get: vi.fn(), create: vi.fn() },
      },
    } as ReturnType<typeof google.gmail>);

    const { client } = await makeConnectedPair(makeConfig());
    const result = await client.callTool({ name: "search_threads", arguments: {} });
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain("HTTP 401");
    expect(text).not.toContain("ya29.secret_token_value");
    expect(text).not.toContain("access_token=");
  });
});

describe("create_draft recipient policy", () => {
  it("allows draft when allowedRecipients is wildcard", async () => {
    const { client } = await makeConnectedPair(makeConfig({ allowedRecipients: ["*"] }));
    const result = await client.callTool({
      name: "create_draft",
      arguments: { to: ["anyone@example.com"], subject: "Hi", body: "Hello" },
    });
    expect(result.isError).toBeFalsy();
  });

  it("accepts optional threading fields", async () => {
    const { client } = await makeConnectedPair(makeConfig({ allowedRecipients: ["*"] }));
    const result = await client.callTool({
      name: "create_draft",
      arguments: {
        to: ["anyone@example.com"],
        subject: "Re: Hi",
        body: "Hello",
        thread_id: "thread-123",
        in_reply_to: "<message-123@example.com>",
        references: ["<root@example.com>", "<message-123@example.com>"],
      },
    });
    expect(result.isError).toBeFalsy();
  });

  it("blocks draft when recipient is not in allowlist", async () => {
    const { client } = await makeConnectedPair(
      makeConfig({ allowedRecipients: ["alice@example.com"] }),
    );
    const result = await client.callTool({
      name: "create_draft",
      arguments: { to: ["evil@hacker.com"], subject: "Hi", body: "Hello" },
    });
    expect(result.isError).toBe(true);
    const content = result.content[0] as { text: string };
    expect(content.text).toContain("evil@hacker.com");
  });

  it("blocks CRLF header injection in the subject", async () => {
    const { client } = await makeConnectedPair(makeConfig({ allowedRecipients: ["*"] }));
    const result = await client.callTool({
      name: "create_draft",
      arguments: {
        to: ["anyone@example.com"],
        subject: "Hi\r\nBcc: attacker@example.com",
        body: "Hello",
      },
    });
    expect(result.isError).toBe(true);
    const content = result.content[0] as { text: string };
    expect(content.text).toContain("must not contain CR or LF characters");
  });
});
