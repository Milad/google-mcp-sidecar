import { mkdtempSync, chmodSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect } from "vitest";
import { TokenStore, type StoredToken } from "../src/oauth/token-store.js";
import { writeSecretFile } from "../src/oauth/fs-safe.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "mcp-token-test-"));
}

function makeToken(overrides: Partial<StoredToken> = {}): StoredToken {
  return {
    access_token: "ya29.test",
    refresh_token: "1//refresh",
    token_type: "Bearer",
    scope: "https://www.googleapis.com/auth/gmail.modify",
    expiry_date: Date.now() + 3600_000,
    ...overrides,
  };
}

describe("TokenStore.load", () => {
  it("returns missing when no token file exists", () => {
    const dir = tempDir();
    const store = new TokenStore(join(dir, "tokens"));
    expect(store.load().status).toBe("missing");
  });

  it("returns valid for a fresh non-expired token", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    store.persist(makeToken());
    expect(store.load().status).toBe("valid");
  });

  it("returns needs_refresh for an expired token with refresh_token", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    store.persist(makeToken({ expiry_date: Date.now() - 1000 }));
    expect(store.load().status).toBe("needs_refresh");
  });

  it("returns unusable for an expired token with no refresh_token", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    store.persist(makeToken({ expiry_date: Date.now() - 1000, refresh_token: undefined }));
    expect(store.load().status).toBe("unusable");
  });

  it("returns unusable for malformed token file", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    writeSecretFile(join(tokDir, "token.json"), "not json at all");
    const store = new TokenStore(tokDir);
    expect(store.load().status).toBe("unusable");
  });

  it("returns unusable when token file has too-permissive permissions", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    store.persist(makeToken());
    chmodSync(join(tokDir, "token.json"), 0o644);
    expect(store.load().status).toBe("unusable");
  });
});

describe("TokenStore.persist", () => {
  it("writes token with 0600 permissions", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    store.persist(makeToken());
    const mode = statSync(join(tokDir, "token.json")).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it("round-trips token data correctly", () => {
    const dir = tempDir();
    const tokDir = join(dir, "tokens");
    const store = new TokenStore(tokDir);
    const token = makeToken();
    store.persist(token);
    const state = store.load();
    expect(state.status).toBe("valid");
    if (state.status === "valid") {
      expect(state.token.access_token).toBe(token.access_token);
      expect(state.token.refresh_token).toBe(token.refresh_token);
    }
  });
});
