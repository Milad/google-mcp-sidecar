import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { writeSecretFile, checkSecretFile } from "./fs-safe.js";

export interface StoredToken {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  scope: string;
  expiry_date: number;
}

export type TokenState =
  | { status: "valid"; token: StoredToken }
  | { status: "needs_refresh"; token: StoredToken }
  | { status: "missing" }
  | { status: "unusable" };

const TOKEN_FILENAME = "token.json";

export class TokenStore {
  private readonly tokenPath: string;

  constructor(tokenDir: string) {
    this.tokenPath = join(tokenDir, TOKEN_FILENAME);
  }

  load(): TokenState {
    if (!existsSync(this.tokenPath)) {
      return { status: "missing" };
    }

    try {
      checkSecretFile(this.tokenPath);
    } catch {
      return { status: "unusable" };
    }

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.tokenPath, "utf-8"));
    } catch {
      return { status: "unusable" };
    }

    if (!isStoredToken(raw)) {
      return { status: "unusable" };
    }

    const expiresIn = raw.expiry_date - Date.now();
    if (expiresIn < 60_000) {
      return raw.refresh_token ? { status: "needs_refresh", token: raw } : { status: "unusable" };
    }

    return { status: "valid", token: raw };
  }

  persist(token: StoredToken): void {
    writeSecretFile(this.tokenPath, JSON.stringify(token, null, 2));
  }
}

function isStoredToken(v: unknown): v is StoredToken {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o["access_token"] === "string" &&
    typeof o["token_type"] === "string" &&
    typeof o["scope"] === "string" &&
    typeof o["expiry_date"] === "number"
  );
}
