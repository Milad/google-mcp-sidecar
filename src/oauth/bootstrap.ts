import { type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { URL } from "node:url";
import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import { TokenStore, type StoredToken } from "./token-store.js";
import * as log from "../log/log.js";

const BOOTSTRAP_TIMEOUT_MS = 5 * 60 * 1000;

const GMAIL_CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar",
];

export interface BootstrapOptions {
  clientId: string;
  clientSecret: string;
  /** Full public redirect URI registered with Google (e.g. https://example.com/oauth/callback). */
  redirectUri: string;
  allowedAccountEmails: string[];
  store: TokenStore;
  timeoutMs?: number;
}

export interface BootstrapSession {
  /** Google authorization URL to print for the user. */
  authUrl: string;
  /**
   * HTTP request handler to register on the unified listener at the callback path.
   * The unified server calls this for every request on the OAuth callback path.
   */
  handleCallbackRequest: (req: IncomingMessage, res: ServerResponse) => void;
  /** Resolves with the persisted token once the OAuth flow completes. */
  waitForToken: Promise<StoredToken>;
}

export function createOAuthBootstrap(opts: BootstrapOptions): BootstrapSession {
  const { clientId, clientSecret, redirectUri, store, allowedAccountEmails } = opts;
  const timeoutMs = opts.timeoutMs ?? BOOTSTRAP_TIMEOUT_MS;
  const callbackPath = new URL(redirectUri).pathname;

  const oauth2Client: OAuth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  const state = randomBytes(16).toString("hex");

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: GMAIL_CALENDAR_SCOPES,
    prompt: "consent",
    state,
  });

  let resolveToken: (token: StoredToken) => void;
  let rejectToken: (err: Error) => void;

  const waitForToken = new Promise<StoredToken>((resolve, reject) => {
    resolveToken = resolve;
    rejectToken = reject;
  });
  let completed = false;

  const timer = setTimeout(() => {
    completed = true;
    rejectToken(new Error(`OAuth bootstrap timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  function handleCallbackRequest(req: IncomingMessage, res: ServerResponse): void {
    let responded = false;
    const respond = (status: number, body: string): void => {
      if (responded) return;
      responded = true;
      res.writeHead(status, { "Content-Type": "text/plain" });
      res.end(body);
    };

    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname !== callbackPath) {
      respond(404, "Not found");
      return;
    }

    if (req.method !== "GET") {
      respond(405, "Method not allowed");
      return;
    }

    if (completed) {
      respond(409, "OAuth bootstrap session is no longer active");
      return;
    }

    const returnedState = url.searchParams.get("state");
    if (!returnedState || returnedState !== state) {
      respond(400, "Invalid OAuth state");
      return;
    }

    const error = url.searchParams.get("error");
    if (error) {
      respond(400, "OAuth authorization failed");
      completed = true;
      clearTimeout(timer);
      rejectToken(new Error(`OAuth error returned: ${error}`));
      return;
    }

    const code = url.searchParams.get("code");
    if (!code) {
      respond(400, "Missing code parameter");
      return;
    }

    completed = true;
    clearTimeout(timer);

    oauth2Client
      .getToken(code)
      .then(async ({ tokens }) => {
        if (!tokens.access_token) {
          throw new Error("OAuth token exchange did not return an access_token");
        }
        oauth2Client.setCredentials(tokens);

        const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
        const userInfo = await oauth2.userinfo.get();
        const authenticatedEmail = userInfo.data.email?.trim().toLowerCase();
        const allowedEmails = new Set(
          allowedAccountEmails.map((email) => email.trim().toLowerCase()),
        );
        if (!authenticatedEmail || !allowedEmails.has(authenticatedEmail)) {
          respond(403, "Authenticated Google account is not allowed");
          throw new Error("Authenticated Google account is not allowed");
        }

        const stored: StoredToken = {
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token ?? undefined,
          token_type: tokens.token_type ?? "Bearer",
          scope: tokens.scope ?? GMAIL_CALENDAR_SCOPES.join(" "),
          expiry_date: tokens.expiry_date ?? Date.now() + 3600_000,
        };
        store.persist(stored);
        respond(200, "Authentication successful. You may close this tab.");
        log.info("Token persisted. Continuing startup.");
        resolveToken(stored);
      })
      .catch((err: unknown) => {
        respond(400, "OAuth bootstrap failed");
        rejectToken(err instanceof Error ? err : new Error(String(err)));
      });
  }

  return { authUrl, handleCallbackRequest, waitForToken };
}
