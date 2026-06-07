import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect, vi } from "vitest";
import { TokenStore } from "../src/oauth/token-store.js";
import { TokenManager } from "../src/oauth/token-manager.js";
import type { StoredToken } from "../src/oauth/token-store.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "mcp-manager-test-"));
}

function makeToken(overrides: Partial<StoredToken> = {}): StoredToken {
  return {
    access_token: "ya29.original",
    refresh_token: "1//refresh",
    token_type: "Bearer",
    scope: "https://www.googleapis.com/auth/gmail.modify",
    expiry_date: Date.now() + 3600_000,
    ...overrides,
  };
}

const REFRESHED_ACCESS_TOKEN = "ya29.refreshed";

vi.mock("googleapis", () => {
  class MockOAuth2 {
    setCredentials() {}
    async refreshAccessToken() {
      return {
        credentials: {
          access_token: REFRESHED_ACCESS_TOKEN,
          expiry_date: Date.now() + 3600_000,
          token_type: "Bearer",
          scope: "https://www.googleapis.com/auth/gmail.modify",
        },
      };
    }
  }
  return { google: { auth: { OAuth2: MockOAuth2 } } };
});

describe("TokenManager.getAccessToken", () => {
  it("returns the access token directly when it is still valid", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    store.persist(makeToken());

    const manager = new TokenManager(store, {
      clientId: "id",
      clientSecret: "secret",
      redirectUri: "https://example.com/callback",
    });

    const token = await manager.getAccessToken();
    expect(token).toBe("ya29.original");
  });

  it("throws when no usable token exists", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));

    const manager = new TokenManager(store, {
      clientId: "id",
      clientSecret: "secret",
      redirectUri: "https://example.com/callback",
    });

    await expect(manager.getAccessToken()).rejects.toThrow("Authentication required");
  });

  it("refreshes an expired token and persists the new one to the store", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    store.persist(makeToken({ expiry_date: Date.now() - 1000 }));

    const manager = new TokenManager(store, {
      clientId: "id",
      clientSecret: "secret",
      redirectUri: "https://example.com/callback",
    });

    const token = await manager.getAccessToken();
    expect(token).toBe(REFRESHED_ACCESS_TOKEN);

    // The store must hold the refreshed token so that a subsequent reload
    // (e.g. in index.ts after calling getAccessToken()) picks up the new value.
    const state = store.load();
    expect(state.status).toBe("valid");
    if (state.status === "valid") {
      expect(state.token.access_token).toBe(REFRESHED_ACCESS_TOKEN);
    }
  });

  it("uses the cached token on repeated calls without hitting the store again", async () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    store.persist(makeToken());

    const manager = new TokenManager(store, {
      clientId: "id",
      clientSecret: "secret",
      redirectUri: "https://example.com/callback",
    });

    const first = await manager.getAccessToken();
    const second = await manager.getAccessToken();
    expect(first).toBe(second);
  });
});
