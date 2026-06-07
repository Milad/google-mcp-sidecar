import { mkdtempSync, statSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect } from "vitest";
import {
  ensureSecretDir,
  writeSecretFile,
  checkSecretFile,
  PermissionError,
} from "../src/oauth/fs-safe.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "mcp-fs-test-"));
}

describe("ensureSecretDir", () => {
  it("creates directory with 0700 permissions", () => {
    const base = tempDir();
    const target = join(base, "secrets");
    ensureSecretDir(target);
    const mode = statSync(target).mode & 0o777;
    expect(mode).toBe(0o700);
  });

  it("throws PermissionError when existing dir is too permissive", () => {
    const base = tempDir();
    const target = join(base, "loose");
    mkdirSync(target, { mode: 0o755 });
    expect(() => ensureSecretDir(target)).toThrow(PermissionError);
  });
});

describe("writeSecretFile", () => {
  it("writes file with 0600 permissions", () => {
    const base = tempDir();
    const file = join(base, "secrets", "token.json");
    writeSecretFile(file, '{"access_token":"x"}');
    const mode = statSync(file).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it("creates parent directory automatically", () => {
    const base = tempDir();
    const file = join(base, "nested", "deep", "token.json");
    writeSecretFile(file, "{}");
    const mode = statSync(file).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe("checkSecretFile", () => {
  it("passes when file and dir have correct permissions", () => {
    const base = tempDir();
    const file = join(base, "secrets", "token.json");
    writeSecretFile(file, "{}");
    expect(() => checkSecretFile(file)).not.toThrow();
  });

  it("throws PermissionError when file is too permissive", () => {
    const base = tempDir();
    const file = join(base, "secrets", "token.json");
    writeSecretFile(file, "{}");
    chmodSync(file, 0o644);
    expect(() => checkSecretFile(file)).toThrow(PermissionError);
  });

  it("throws PermissionError when parent dir is too permissive", () => {
    const base = tempDir();
    const dir = join(base, "loosedir");
    mkdirSync(dir, { mode: 0o755 });
    const file = join(dir, "token.json");
    writeFileSync(file, "{}", { mode: 0o600 });
    expect(() => checkSecretFile(file)).toThrow(PermissionError);
  });
});
