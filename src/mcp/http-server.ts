import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as log from "../log/log.js";

const MAX_MCP_REQUEST_BYTES = 1024 * 1024;
const HEADERS_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

interface OAuthCallbackHandler {
  path: string;
  handle: (req: IncomingMessage, res: ServerResponse) => void;
}

export interface HttpServerOptions {
  listenAddr: string;
  gmailPath: string;
  calendarPath: string;
  /** Called once per request to produce a fresh MCP server instance. */
  gmailServerFactory: () => McpServer;
  /** Called once per request to produce a fresh MCP server instance. */
  calendarServerFactory: () => McpServer;
  oauthCallback?: OAuthCallbackHandler;
  /**
   * When provided, MCP endpoints return 503 until this promise resolves.
   * Pass `session.waitForToken` (mapped to void) during first-time OAuth bootstrap
   * so that clients cannot reach Gmail or Calendar tools before authentication completes.
   */
  mcpReady?: Promise<void>;
}

export function startHttpServer(opts: HttpServerOptions): Promise<void> {
  const {
    listenAddr,
    gmailPath,
    calendarPath,
    gmailServerFactory,
    calendarServerFactory,
    oauthCallback,
  } = opts;

  // Use lastIndexOf to correctly split host and port for both IPv4 and IPv6 addresses.
  const lastColon = listenAddr.lastIndexOf(":");
  const host = listenAddr.slice(0, lastColon);
  const port = parseInt(listenAddr.slice(lastColon + 1), 10);

  // MCP endpoints are open immediately unless a readiness gate is provided.
  let mcpServing = opts.mcpReady === undefined;
  opts.mcpReady?.then(() => {
    mcpServing = true;
  });

  return new Promise((resolve, reject) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? "/";
      const pathname = url.split("?")[0];

      if (req.method === "GET" && pathname === "/health") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
        return;
      }

      if (oauthCallback && pathname === oauthCallback.path) {
        oauthCallback.handle(req, res);
        return;
      }

      if (pathname === gmailPath || pathname.startsWith(gmailPath + "/")) {
        if (!mcpServing) {
          res.writeHead(503, { "Content-Type": "text/plain", "Retry-After": "5" });
          res.end("Service starting: authentication in progress");
          return;
        }
        handleMcpRequest(gmailServerFactory, req, res);
        return;
      }

      if (pathname === calendarPath || pathname.startsWith(calendarPath + "/")) {
        if (!mcpServing) {
          res.writeHead(503, { "Content-Type": "text/plain", "Retry-After": "5" });
          res.end("Service starting: authentication in progress");
          return;
        }
        handleMcpRequest(calendarServerFactory, req, res);
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    });
    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.timeout = REQUEST_TIMEOUT_MS;
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

    server.on("error", reject);

    server.listen(port, host, () => {
      log.info(`HTTP server listening on ${listenAddr}`);
      log.info(`Gmail MCP endpoint: ${gmailPath}`);
      log.info(`Calendar MCP endpoint: ${calendarPath}`);
      resolve();
    });
  });
}

function handleMcpRequest(
  serverFactory: () => McpServer,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "text/plain", Allow: "POST" });
    res.end("Method not allowed");
    return;
  }

  void parseRequestBody(req, res)
    .then((parsedBody) => {
      if (parsedBody instanceof Error) {
        return;
      }

      const mcpServer = serverFactory();
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
        sessionIdGenerator: undefined,
      });
      let cleanedUp = false;

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        void transport.close().catch((err: unknown) => {
          log.error("Failed to close MCP transport", err);
        });
        void mcpServer.close().catch((err: unknown) => {
          log.error("Failed to close MCP server", err);
        });
      };

      res.on("close", cleanup);

      // connect must complete before handleRequest so the server is fully bound
      // to the transport before the first message arrives.
      mcpServer
        .connect(transport)
        .then(() => transport.handleRequest(req, res, parsedBody))
        .catch((err: unknown) => {
          log.error("MCP request handling error", err);
          if (!res.headersSent) {
            res.writeHead(500);
            res.end("Internal server error");
          }
          cleanup();
        });
    })
    .catch((err: unknown) => {
      log.error("MCP request preprocessing error", err);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end("Internal server error");
      }
    });
}

async function parseRequestBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<object | unknown[] | undefined | Error> {
  if (req.method !== "POST") {
    return undefined;
  }

  const declaredLength = req.headers["content-length"];
  if (declaredLength === undefined) {
    res.writeHead(411, { "Content-Type": "text/plain" });
    res.end("Content-Length header is required");
    req.destroy();
    return new Error("Missing Content-Length header");
  }

  const size = Number.parseInt(
    Array.isArray(declaredLength) ? declaredLength[0] : declaredLength,
    10,
  );
  if (!Number.isFinite(size) || size < 0) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Invalid Content-Length header");
    req.destroy();
    return new Error("Invalid Content-Length header");
  }

  if (size > MAX_MCP_REQUEST_BYTES) {
    rejectOversizedRequest(req, res);
    return new Error("Request body exceeds maximum size");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value: object | unknown[] | undefined | Error) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      rejectTimedOutRequest(req, res);
      finish(new Error("Request body read timed out"));
    });

    req.on("data", (chunk: string | Buffer) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > MAX_MCP_REQUEST_BYTES) {
        rejectOversizedRequest(req, res);
        finish(new Error("Request body exceeds maximum size"));
        return;
      }
      chunks.push(buffer);
    });

    req.on("end", () => {
      if (chunks.length === 0) {
        finish(undefined);
        return;
      }

      try {
        finish(JSON.parse(Buffer.concat(chunks).toString("utf-8")) as object | unknown[]);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32700, message: "Parse error: Invalid JSON" },
            id: null,
          }),
        );
        finish(new Error("Invalid JSON"));
      }
    });

    req.on("error", reject);
  });
}

function rejectOversizedRequest(req: IncomingMessage, res: ServerResponse): void {
  req.destroy();
  if (res.headersSent) return;
  res.writeHead(413, { "Content-Type": "text/plain" });
  res.end("Payload too large");
}

function rejectTimedOutRequest(req: IncomingMessage, res: ServerResponse): void {
  req.destroy();
  if (res.headersSent) return;
  res.writeHead(408, { "Content-Type": "text/plain" });
  res.end("Request timeout");
}
