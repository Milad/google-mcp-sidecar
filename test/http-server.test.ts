import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { startHttpServer } from "../src/mcp/http-server.js";
import { createGmailServer } from "../src/mcp/gmail-server.js";
import { createCalendarServer } from "../src/mcp/calendar-server.js";
import { GmailAdapter } from "../src/google/gmail.js";
import { CalendarAdapter } from "../src/google/calendar.js";
import { GmailService } from "../src/app/gmail-service.js";
import type { Config } from "../src/config/config.js";
import type { OAuth2Client } from "google-auth-library";
import type { IncomingMessage, ServerResponse } from "node:http";

const mockTransportHandleRequest = vi.fn();
const mockTransportClose = vi.fn();
const transportConstructorArgs: unknown[] = [];
const transportInstances: {
  handleRequest: typeof mockTransportHandleRequest;
  close: typeof mockTransportClose;
}[] = [];

vi.mock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
  StreamableHTTPServerTransport: class {
    handleRequest = mockTransportHandleRequest;
    close = mockTransportClose;

    constructor(options: unknown) {
      transportConstructorArgs.push(options);
      transportInstances.push(this);
    }
  },
}));

vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        threads: {
          list: vi.fn().mockResolvedValue({ data: {} }),
          get: vi.fn().mockResolvedValue({ data: { id: "t1", snippet: "", messages: [] } }),
        },
        drafts: {
          list: vi.fn().mockResolvedValue({ data: {} }),
          get: vi.fn().mockResolvedValue({ data: { message: { internalDate: "9999999999999" } } }),
          create: vi.fn().mockResolvedValue({
            data: { id: "d1", message: { payload: { headers: [] } } },
          }),
        },
      },
    })),
    calendar: vi.fn(() => ({
      calendarList: {
        list: vi.fn().mockResolvedValue({ data: { items: [] } }),
      },
      events: {
        list: vi.fn().mockResolvedValue({ data: { items: [] } }),
        get: vi.fn().mockResolvedValue({ data: { id: "ev1", start: {}, end: {} } }),
        insert: vi.fn().mockResolvedValue({ data: { id: "ev2", start: {}, end: {} } }),
        patch: vi.fn().mockResolvedValue({ data: { id: "ev1", start: {}, end: {} } }),
        update: vi.fn().mockResolvedValue({ data: { id: "ev1", start: {}, end: {} } }),
      },
      freebusy: {
        query: vi.fn().mockResolvedValue({ data: { calendars: {} } }),
      },
    })),
  },
}));

// Mock node:http so no real sockets are opened. The mock captures the request
// handler so tests can invoke it directly with synthetic req/res objects.
let capturedHandler:
  | ((req: Partial<IncomingMessage>, res: Partial<ServerResponse>) => void)
  | null = null;
const mockServer = {
  listen: vi.fn((_port: number, _host: string, cb: () => void) => void setTimeout(cb, 0)),
  on: vi.fn(),
  headersTimeout: 0,
  requestTimeout: 0,
  timeout: 0,
  keepAliveTimeout: 0,
};

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  return {
    ...actual,
    createServer: vi.fn(
      (handler: (req: Partial<IncomingMessage>, res: Partial<ServerResponse>) => void) => {
        capturedHandler = handler;
        return mockServer;
      },
    ),
  };
});

function makeReq(
  url: string,
  overrides: Partial<IncomingMessage> = {},
): Partial<IncomingMessage> & {
  destroy: ReturnType<typeof vi.fn>;
  setTimeout: ReturnType<typeof vi.fn>;
} {
  return {
    url,
    method: "GET",
    headers: {},
    destroy: vi.fn(),
    setTimeout: vi.fn(),
    ...overrides,
  };
}

function makeStreamingReq(
  url: string,
  overrides: Partial<IncomingMessage> = {},
): IncomingMessage &
  EventEmitter & {
    destroy: ReturnType<typeof vi.fn>;
    setTimeout: ReturnType<typeof vi.fn>;
    fireTimeout: () => void;
  } {
  const req = new EventEmitter() as IncomingMessage &
    EventEmitter & {
      destroy: ReturnType<typeof vi.fn>;
      setTimeout: ReturnType<typeof vi.fn>;
      fireTimeout: () => void;
    };
  let timeoutHandler: (() => void) | undefined;
  Object.assign(req, {
    url,
    method: "POST",
    headers: {},
    destroy: vi.fn(),
    setTimeout: vi.fn((_timeoutMs: number, handler: () => void) => {
      timeoutHandler = handler;
      return req;
    }),
    fireTimeout: () => {
      timeoutHandler?.();
    },
    ...overrides,
  });
  return req;
}

function makeRes(): Partial<ServerResponse> & {
  status: number;
  body: string;
  emitClose: () => void;
} {
  let closeHandler: (() => void) | undefined;
  const res = {
    status: 0,
    body: "",
    headersSent: false,
    on(event: string, handler: () => void) {
      if (event === "close") closeHandler = handler;
      return this;
    },
    writeHead(code: number) {
      this.status = code;
    },
    end(b: string) {
      this.body = b;
    },
    emitClose() {
      closeHandler?.();
    },
  };
  return res;
}

function makeConfig(listenAddr = "127.0.0.1:19081"): Config {
  return {
    listenAddr,
    oauthCallbackUrl: "http://localhost:19081/oauth/callback",
    gmail: {
      localPath: "/gmail/mcp",
      visibilityCutoffDate: new Date("2026-01-01T00:00:00Z"),
      allowedRecipients: ["*"],
    },
    calendar: { localPath: "/calendar/mcp" },
    oauth: { clientId: "id", clientSecret: "secret", tokenDir: "./state" },
  };
}

function makeServers(config: Config) {
  const fakeAuth = {} as OAuth2Client;
  const gmailAdapter = new GmailAdapter(fakeAuth);
  const gmailService = new GmailService(gmailAdapter, config.gmail);
  const calendarAdapter = new CalendarAdapter(fakeAuth);
  return {
    gmailServerFactory: () => createGmailServer(gmailService),
    calendarServerFactory: () => createCalendarServer(calendarAdapter),
  };
}

describe("HTTP server route dispatch", () => {
  it("closes the per-request transport and server when the response closes", async () => {
    capturedHandler = null;
    transportConstructorArgs.length = 0;
    transportInstances.length = 0;
    mockTransportHandleRequest.mockResolvedValue(undefined);
    mockTransportClose.mockResolvedValue(undefined);

    const fakeServer = {
      connect: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };

    await startHttpServer({
      listenAddr: makeConfig().listenAddr,
      gmailPath: "/gmail/mcp",
      calendarPath: "/calendar/mcp",
      gmailServerFactory: () => fakeServer as never,
      calendarServerFactory: () => fakeServer as never,
    });

    const res = makeRes();
    const req = makeStreamingReq("/gmail/mcp", {
      headers: {
        "content-type": "application/json",
        "content-length": "0",
      },
    });
    capturedHandler!(req, res);
    req.emit("end");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fakeServer.connect).toHaveBeenCalledOnce();
    expect(mockTransportHandleRequest).toHaveBeenCalledOnce();
    expect(transportConstructorArgs).toEqual([
      {
        enableJsonResponse: true,
        sessionIdGenerator: undefined,
      },
    ]);

    res.emitClose();
    await Promise.resolve();

    expect(mockTransportClose).toHaveBeenCalledOnce();
    expect(fakeServer.close).toHaveBeenCalledOnce();
  });

  it("configures explicit HTTP server timeouts", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    expect(mockServer.headersTimeout).toBe(15_000);
    expect(mockServer.requestTimeout).toBe(30_000);
    expect(mockServer.timeout).toBe(30_000);
    expect(mockServer.keepAliveTimeout).toBe(5_000);
  });

  it("returns 404 for unknown paths", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    expect(capturedHandler).not.toBeNull();
    const res = makeRes();
    capturedHandler!(makeReq("/unknown/path"), res);
    expect(res.status).toBe(404);
  });

  it("returns 200 for GET /health", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    capturedHandler!(makeReq("/health"), res);
    expect(res.status).toBe(200);
    expect(res.body).toBe("OK");
  });

  it("routes OAuth callback path to the provided handler", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    let callbackCalled = false;

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
      oauthCallback: {
        path: "/oauth/callback",
        handle: (_req: IncomingMessage, res: ServerResponse) => {
          callbackCalled = true;
          res.writeHead(200);
          res.end("OK");
        },
      },
    });

    expect(capturedHandler).not.toBeNull();
    const res = makeRes();
    capturedHandler!(makeReq("/oauth/callback?code=test"), res);
    expect(callbackCalled).toBe(true);
    expect(res.status).toBe(200);
  });

  it("does not route a non-callback path to the OAuth handler", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    let callbackCalled = false;

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
      oauthCallback: {
        path: "/oauth/callback",
        handle: () => {
          callbackCalled = true;
        },
      },
    });

    capturedHandler!(makeReq("/other/path"), makeRes());
    expect(callbackCalled).toBe(false);
  });

  it("returns 503 for MCP paths while mcpReady is unresolved", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    let resolveReady!: () => void;
    const ready = new Promise<void>((r) => {
      resolveReady = r;
    });

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
      mcpReady: ready,
    });

    const gmailRes = makeRes();
    capturedHandler!(makeReq("/gmail/mcp"), gmailRes);
    expect(gmailRes.status).toBe(503);

    const calendarRes = makeRes();
    capturedHandler!(makeReq("/calendar/mcp"), calendarRes);
    expect(calendarRes.status).toBe(503);

    // OAuth callback is always reachable even before mcpReady resolves
    let callbackReached = false;
    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
      mcpReady: ready,
      oauthCallback: {
        path: "/oauth/callback",
        handle: (_req: IncomingMessage, res: ServerResponse) => {
          callbackReached = true;
          res.writeHead(200);
          res.end("OK");
        },
      },
    });
    capturedHandler!(makeReq("/oauth/callback?code=x"), makeRes());
    expect(callbackReached).toBe(true);

    resolveReady();
  });

  it("serves MCP paths after mcpReady resolves", async () => {
    capturedHandler = null;
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    let resolveReady!: () => void;
    const ready = new Promise<void>((r) => {
      resolveReady = r;
    });

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
      mcpReady: ready,
    });

    // Still gated before resolving
    const before = makeRes();
    capturedHandler!(makeReq("/gmail/mcp"), before);
    expect(before.status).toBe(503);

    // Resolve and wait for the microtask to flip mcpServing
    resolveReady();
    await Promise.resolve();

    // Now the handler should pass through to MCP (which calls connect — status not 503)
    const after = makeRes();
    const req = makeStreamingReq("/gmail/mcp", {
      headers: { "content-type": "application/json" },
    });
    capturedHandler!(req, after);
    req.emit("end");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(after.status).not.toBe(503);
  });

  it("rejects GET requests on MCP paths before transport handling", async () => {
    capturedHandler = null;
    transportInstances.length = 0;
    transportConstructorArgs.length = 0;
    mockTransportHandleRequest.mockReset();
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    capturedHandler!(makeReq("/gmail/mcp"), res);

    expect(res.status).toBe(405);
    expect(res.body).toBe("Method not allowed");
    expect(mockTransportHandleRequest).not.toHaveBeenCalled();
    expect(transportInstances).toHaveLength(0);
  });

  it("rejects oversized MCP requests declared by content-length before transport handling", async () => {
    capturedHandler = null;
    transportInstances.length = 0;
    mockTransportHandleRequest.mockReset();
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    const req = makeReq("/gmail/mcp", {
      method: "POST",
      headers: {
        "content-length": String(1024 * 1024 + 1),
        "content-type": "application/json",
      },
    });

    capturedHandler!(req, res);
    await Promise.resolve();

    expect(res.status).toBe(413);
    expect(res.body).toBe("Payload too large");
    expect(req.destroy).toHaveBeenCalledOnce();
    expect(mockTransportHandleRequest).not.toHaveBeenCalled();
  });

  it("rejects MCP requests without a Content-Length header before transport handling", async () => {
    capturedHandler = null;
    transportInstances.length = 0;
    mockTransportHandleRequest.mockReset();
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    const req = makeReq("/gmail/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });

    capturedHandler!(req, res);
    await Promise.resolve();

    expect(res.status).toBe(411);
    expect(res.body).toBe("Content-Length header is required");
    expect(req.destroy).toHaveBeenCalledOnce();
    expect(mockTransportHandleRequest).not.toHaveBeenCalled();
  });

  it("rejects streamed MCP requests once they exceed the body limit", async () => {
    capturedHandler = null;
    transportInstances.length = 0;
    mockTransportHandleRequest.mockReset();
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    const req = makeStreamingReq("/gmail/mcp", {
      headers: {
        "content-type": "application/json",
        "content-length": String(800_000 + 300_000),
      },
    });

    capturedHandler!(req, res);
    req.emit("data", Buffer.alloc(800_000));
    req.emit("data", Buffer.alloc(300_000));
    await Promise.resolve();

    expect(res.status).toBe(413);
    expect(res.body).toBe("Payload too large");
    expect(req.destroy).toHaveBeenCalledOnce();
    expect(mockTransportHandleRequest).not.toHaveBeenCalled();
  });

  it("times out an MCP request body that never completes", async () => {
    capturedHandler = null;
    transportInstances.length = 0;
    mockTransportHandleRequest.mockReset();
    const config = makeConfig();
    const { gmailServerFactory, calendarServerFactory } = makeServers(config);

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory,
      calendarServerFactory,
    });

    const res = makeRes();
    const req = makeStreamingReq("/gmail/mcp", {
      headers: {
        "content-type": "application/json",
        "content-length": "100",
      },
    });

    capturedHandler!(req, res);
    expect(req.setTimeout).toHaveBeenCalledWith(30_000, expect.any(Function));

    req.fireTimeout();
    await Promise.resolve();

    expect(res.status).toBe(408);
    expect(res.body).toBe("Request timeout");
    expect(req.destroy).toHaveBeenCalledOnce();
    expect(mockTransportHandleRequest).not.toHaveBeenCalled();
  });
});
