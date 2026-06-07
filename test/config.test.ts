import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config/config.js";

function writeTempConfig(obj: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "mcp-config-test-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify(obj));
  return path;
}

const VALID_CONFIG = {
  listen_addr: "0.0.0.0:8080",
  oauth_callback_url: "https://example.com/oauth/callback",
  gmail: {
    local_path: "/gmail/mcp",
    visibility_cutoff_date: "2026-01-01",
    allowed_recipients: ["*"],
  },
  calendar: {
    local_path: "/calendar/mcp",
  },
  oauth: {
    client_id: "test-client-id",
    client_secret: "test-client-secret",
    token_dir: "./state/tokens",
    allowed_account_emails: ["owner@example.com"],
  },
};

describe("loadConfig", () => {
  it("parses a valid config correctly", () => {
    const path = writeTempConfig(VALID_CONFIG);
    const cfg = loadConfig(path);
    expect(cfg.listenAddr).toBe("0.0.0.0:8080");
    expect(cfg.oauthCallbackUrl).toBe("https://example.com/oauth/callback");
    expect(cfg.gmail.localPath).toBe("/gmail/mcp");
    expect(cfg.gmail.visibilityCutoffDate).toBeInstanceOf(Date);
    expect(cfg.gmail.visibilityCutoffDate.getUTCFullYear()).toBe(2026);
    expect(cfg.gmail.allowedRecipients).toEqual(["*"]);
    expect(cfg.calendar.localPath).toBe("/calendar/mcp");
    expect(cfg.oauth.clientId).toBe("test-client-id");
    expect(cfg.oauth.tokenDir).toBe("./state/tokens");
    expect(cfg.oauth.allowedAccountEmails).toEqual(["owner@example.com"]);
  });

  it("resolves environment variables in config values", () => {
    process.env["TEST_CLIENT_ID"] = "env-client-id";
    const cfg_obj = {
      ...VALID_CONFIG,
      oauth: { ...VALID_CONFIG.oauth, client_id: "${TEST_CLIENT_ID}" },
    };
    const path = writeTempConfig(cfg_obj);
    const cfg = loadConfig(path);
    expect(cfg.oauth.clientId).toBe("env-client-id");
    delete process.env["TEST_CLIENT_ID"];
  });

  it("throws when an env var is not set", () => {
    delete process.env["MISSING_VAR"];
    const cfg_obj = {
      ...VALID_CONFIG,
      oauth: { ...VALID_CONFIG.oauth, client_secret: "${MISSING_VAR}" },
    };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow("MISSING_VAR");
  });

  it("throws on missing listen_addr", () => {
    const { listen_addr: _, ...rest } = VALID_CONFIG;
    const path = writeTempConfig(rest);
    expect(() => loadConfig(path)).toThrow("Invalid config");
  });

  it("throws on invalid oauth_callback_url", () => {
    const cfg_obj = { ...VALID_CONFIG, oauth_callback_url: "not-a-url" };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow("Invalid config");
  });

  it("throws on malformed visibility_cutoff_date", () => {
    const cfg_obj = {
      ...VALID_CONFIG,
      gmail: { ...VALID_CONFIG.gmail, visibility_cutoff_date: "01-01-2026" },
    };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow();
  });

  it("throws on empty allowed_recipients", () => {
    const cfg_obj = {
      ...VALID_CONFIG,
      gmail: { ...VALID_CONFIG.gmail, allowed_recipients: [] },
    };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow("Invalid config");
  });

  it("throws on whitespace-only allowed_recipients entries", () => {
    const cfg_obj = {
      ...VALID_CONFIG,
      gmail: { ...VALID_CONFIG.gmail, allowed_recipients: ["alice@example.com", "   "] },
    };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow("gmail.allowed_recipients");
  });

  it("throws when config file does not exist", () => {
    expect(() => loadConfig("/nonexistent/path/config.json")).toThrow("Failed to read config file");
  });

  it("throws on empty allowed_account_emails", () => {
    const cfg_obj = {
      ...VALID_CONFIG,
      oauth: { ...VALID_CONFIG.oauth, allowed_account_emails: [] },
    };
    const path = writeTempConfig(cfg_obj);
    expect(() => loadConfig(path)).toThrow("Invalid config");
  });

  it("throws on invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-config-test-"));
    const path = join(dir, "config.json");
    writeFileSync(path, "not json");
    expect(() => loadConfig(path)).toThrow("Failed to read config file");
  });
});
