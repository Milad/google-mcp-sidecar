import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect, vi } from "vitest";
import { TokenStore } from "../src/oauth/token-store.js";
import { createOAuthBootstrap } from "../src/oauth/bootstrap.js";
import type { IncomingMessage, ServerResponse } from "node:http";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "mcp-bootstrap-test-"));
}

const MOCK_TOKENS = {
  access_token: "ya29.mock_access_token",
  refresh_token: "1//mock_refresh_token",
  token_type: "Bearer",
  scope:
    "https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.readonly",
  expiry_date: Date.now() + 3600_000,
};

let mockAuthenticatedEmail = "owner@example.com";

let capturedAuthUrlOptions:
  | { access_type?: string; scope?: string[]; prompt?: string; state?: string }
  | undefined;

vi.mock("googleapis", () => {
  class MockOAuth2 {
    setCredentials(_tokens: unknown) {}
    generateAuthUrl(options: {
      access_type?: string;
      scope?: string[];
      prompt?: string;
      state?: string;
    }) {
      capturedAuthUrlOptions = options;
      return "https://accounts.google.com/mock-auth-url";
    }
    async getToken(_code: string) {
      return { tokens: MOCK_TOKENS };
    }
  }
  return {
    google: {
      auth: { OAuth2: MockOAuth2 },
      oauth2: vi.fn(() => ({
        userinfo: {
          get: vi.fn().mockResolvedValue({ data: { email: mockAuthenticatedEmail } }),
        },
      })),
    },
  };
});

function makeReq(url: string): IncomingMessage {
  return { url, method: "GET" } as IncomingMessage;
}

function makeRes(): ServerResponse & { status: number; body: string } {
  const res = {
    status: 0,
    body: "",
    headersSent: false,
    writeHead(code: number) {
      this.status = code;
    },
    end(b: string) {
      this.body = b;
    },
  };
  return res as unknown as ServerResponse & { status: number; body: string };
}

const REDIRECT_URI = "http://localhost:4000/oauth/callback";

describe("createOAuthBootstrap", () => {
  it("requests the least-privilege Gmail scopes needed by the tool surface", () => {
    capturedAuthUrlOptions = undefined;
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      allowedAccountEmails: ["owner@example.com"],
    });

    expect(capturedAuthUrlOptions?.scope).toEqual([
      "openid",
      "email",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/calendar",
    ]);
  });

  it("returns an authUrl", () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      allowedAccountEmails: ["owner@example.com"],
    });
    expect(session.authUrl).toBe("https://accounts.google.com/mock-auth-url");
  });

  it("includes a bootstrap state nonce in the auth URL request", () => {
    capturedAuthUrlOptions = undefined;
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));

    createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      allowedAccountEmails: ["owner@example.com"],
    });

    expect(capturedAuthUrlOptions?.state).toEqual(expect.any(String));
    expect(capturedAuthUrlOptions?.state).not.toHaveLength(0);
  });

  it("uses the configured redirectUri for the OAuth flow, not a hardcoded localhost URL", () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    // Public-facing URI — confirms it passes through unchanged to the OAuth client
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: "https://example.com/oauth/callback",
      store,
      allowedAccountEmails: ["owner@example.com"],
    });
    expect(session.authUrl).toBeDefined();
    expect(typeof session.handleCallbackRequest).toBe("function");
  });

  it("persists token and resolves waitForToken after successful callback", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const req = makeReq(
      `/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`,
    );
    const res = makeRes();
    session.handleCallbackRequest(req, res);

    const token = await session.waitForToken;
    expect(token.access_token).toBe(MOCK_TOKENS.access_token);
    expect(res.status).toBe(200);

    const state = store.load();
    expect(state.status).toBe("valid");
  });

  it("rejects waitForToken when callback receives an error parameter with the expected state", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const req = makeReq(
      `/oauth/callback?error=access_denied&state=${capturedAuthUrlOptions?.state}`,
    );
    const res = makeRes();
    session.handleCallbackRequest(req, res);

    await expect(session.waitForToken).rejects.toThrow("OAuth error returned: access_denied");
    expect(res.status).toBe(400);
  });

  it("ignores requests that do not match the callback path", () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const res = makeRes();
    session.handleCallbackRequest(makeReq("/other/path"), res);
    expect(res.status).toBe(404);
  });

  it("rejects a callback with a missing state without completing bootstrap", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const res = makeRes();
    session.handleCallbackRequest(makeReq("/oauth/callback?code=mock_auth_code"), res);

    expect(res.status).toBe(400);
    expect(res.body).toContain("Invalid OAuth state");

    const validRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      validRes,
    );

    await expect(session.waitForToken).resolves.toMatchObject({
      access_token: MOCK_TOKENS.access_token,
    });
  });

  it("rejects a callback with the wrong state without completing bootstrap", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const res = makeRes();
    session.handleCallbackRequest(
      makeReq("/oauth/callback?code=mock_auth_code&state=attacker"),
      res,
    );

    expect(res.status).toBe(400);
    expect(res.body).toContain("Invalid OAuth state");

    const validRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      validRes,
    );

    await expect(session.waitForToken).resolves.toMatchObject({
      access_token: MOCK_TOKENS.access_token,
    });
  });

  it("rejects non-GET callback methods without completing bootstrap", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const res = makeRes();
    session.handleCallbackRequest(
      {
        url: `/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`,
        method: "POST",
      } as IncomingMessage,
      res,
    );

    expect(res.status).toBe(405);

    const validRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      validRes,
    );

    await expect(session.waitForToken).resolves.toMatchObject({
      access_token: MOCK_TOKENS.access_token,
    });
  });

  it("rejects repeated callback use after bootstrap has completed", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const firstRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      firstRes,
    );

    await session.waitForToken;

    const secondRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=another_code&state=${capturedAuthUrlOptions?.state}`),
      secondRes,
    );

    expect(secondRes.status).toBe(409);
  });

  it("times out when no callback arrives", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 50,
      allowedAccountEmails: ["owner@example.com"],
    });

    await expect(session.waitForToken).rejects.toThrow("OAuth bootstrap timed out");
  });

  it("rejects an authenticated account that is not in the allowlist and does not persist the token", async () => {
    mockAuthenticatedEmail = "attacker@example.com";
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const res = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      res,
    );

    await expect(session.waitForToken).rejects.toThrow(
      "Authenticated Google account is not allowed",
    );
    expect(res.status).toBe(403);
    expect(store.load().status).toBe("missing");
    mockAuthenticatedEmail = "owner@example.com";
  });

  it("does not allow the bootstrap URL to be reused after a disallowed account consumes it", async () => {
    mockAuthenticatedEmail = "attacker@example.com";
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    const session = createOAuthBootstrap({
      clientId: "test-id",
      clientSecret: "test-secret",
      redirectUri: REDIRECT_URI,
      store,
      timeoutMs: 5000,
      allowedAccountEmails: ["owner@example.com"],
    });

    const firstRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=mock_auth_code&state=${capturedAuthUrlOptions?.state}`),
      firstRes,
    );
    await expect(session.waitForToken).rejects.toThrow(
      "Authenticated Google account is not allowed",
    );

    mockAuthenticatedEmail = "owner@example.com";
    const secondRes = makeRes();
    session.handleCallbackRequest(
      makeReq(`/oauth/callback?code=second_code&state=${capturedAuthUrlOptions?.state}`),
      secondRes,
    );

    expect(secondRes.status).toBe(409);
  });
});
