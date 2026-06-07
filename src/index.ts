import { existsSync } from "node:fs";
import { resolve } from "node:path";
import * as log from "./log/log.js";
import { loadConfig } from "./config/config.js";
import { ensureSecretDir } from "./oauth/fs-safe.js";
import { TokenStore } from "./oauth/token-store.js";
import { TokenManager } from "./oauth/token-manager.js";
import { createOAuthBootstrap } from "./oauth/bootstrap.js";
import { GmailAdapter } from "./google/gmail.js";
import { CalendarAdapter } from "./google/calendar.js";
import { GmailService } from "./app/gmail-service.js";
import { createGmailServer } from "./mcp/gmail-server.js";
import { createCalendarServer } from "./mcp/calendar-server.js";
import { startHttpServer } from "./mcp/http-server.js";
import { google } from "googleapis";
import type { IncomingMessage, ServerResponse } from "node:http";

async function main(): Promise<void> {
  const configPath = resolve(process.env["CONFIG_PATH"] ?? "./config.json");

  if (!existsSync(configPath)) {
    log.error(`Config file not found: ${configPath}`);
    process.exit(1);
  }

  let config;
  try {
    config = loadConfig(configPath);
  } catch (err) {
    log.error(`Config loading failed: ${String(err)}`);
    process.exit(1);
  }

  try {
    ensureSecretDir(config.oauth.tokenDir);
  } catch (err) {
    log.error(`Token directory check failed: ${String(err)}`);
    process.exit(1);
  }

  const callbackPath = new URL(config.oauthCallbackUrl).pathname;

  const store = new TokenStore(config.oauth.tokenDir);

  // Build the OAuth2 client and adapters up-front. MCP tool calls will fail
  // with a token error until credentials are set, which happens below.
  const oauth2Client = new google.auth.OAuth2(
    config.oauth.clientId,
    config.oauth.clientSecret,
    config.oauthCallbackUrl,
  );

  const gmailAdapter = new GmailAdapter(oauth2Client);
  const calendarAdapter = new CalendarAdapter(oauth2Client);
  const gmailService = new GmailService(gmailAdapter, config.gmail);

  // Auto-persist refreshed tokens whenever googleapis refreshes in the background.
  oauth2Client.on("tokens", (tokens) => {
    const current = store.load();
    const currentToken =
      current.status === "valid" || current.status === "needs_refresh" ? current.token : null;
    if (currentToken) {
      store.persist({
        ...currentToken,
        access_token: tokens.access_token ?? currentToken.access_token,
        refresh_token: tokens.refresh_token ?? currentToken.refresh_token,
        expiry_date: tokens.expiry_date ?? currentToken.expiry_date,
      });
    } else {
      log.warn(
        "Background token refresh could not be persisted: token store is in an unusable state. Re-authentication will be required on next restart.",
      );
    }
  });

  const tokenState = store.load();

  if (tokenState.status === "missing" || tokenState.status === "unusable") {
    // No usable token: start the unified server immediately so the OAuth callback
    // path is reachable on the same port. MCP tool calls will fail until credentials
    // are set after the bootstrap completes below.
    const session = createOAuthBootstrap({
      clientId: config.oauth.clientId,
      clientSecret: config.oauth.clientSecret,
      redirectUri: config.oauthCallbackUrl,
      allowedAccountEmails: config.oauth.allowedAccountEmails,
      store,
    });

    log.info("Authentication required. Open this URL in your browser:");
    process.stdout.write(`\n${session.authUrl}\n\n`);
    log.info("Waiting for OAuth callback on the unified listener...");

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory: () => createGmailServer(gmailService),
      calendarServerFactory: () => createCalendarServer(calendarAdapter),
      oauthCallback: {
        path: callbackPath,
        handle: session.handleCallbackRequest,
      },
      mcpReady: session.waitForToken.then(() => undefined),
    });

    let token;
    try {
      token = await session.waitForToken;
    } catch (err) {
      log.error(`OAuth bootstrap failed: ${String(err)}`);
      process.exit(1);
    }

    oauth2Client.setCredentials({
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expiry_date: token.expiry_date,
    });
  } else {
    // Token present: set credentials, verify (refreshes if needed), then start serving.
    oauth2Client.setCredentials({
      access_token: tokenState.token.access_token,
      refresh_token: tokenState.token.refresh_token,
      expiry_date: tokenState.token.expiry_date,
    });

    const tokenManager = new TokenManager(store, {
      clientId: config.oauth.clientId,
      clientSecret: config.oauth.clientSecret,
      redirectUri: config.oauthCallbackUrl,
    });

    try {
      await tokenManager.getAccessToken();
    } catch (err) {
      log.error(`Token validation failed: ${String(err)}`);
      process.exit(1);
    }

    // Re-read the store in case TokenManager refreshed the token during validation.
    // The main oauth2Client must hold the current access token, not the original one.
    const refreshedState = store.load();
    if (refreshedState.status === "valid" || refreshedState.status === "needs_refresh") {
      oauth2Client.setCredentials({
        access_token: refreshedState.token.access_token,
        refresh_token: refreshedState.token.refresh_token,
        expiry_date: refreshedState.token.expiry_date,
      });
    }

    await startHttpServer({
      listenAddr: config.listenAddr,
      gmailPath: config.gmail.localPath,
      calendarPath: config.calendar.localPath,
      gmailServerFactory: () => createGmailServer(gmailService),
      calendarServerFactory: () => createCalendarServer(calendarAdapter),
      oauthCallback: {
        path: callbackPath,
        handle: (_req: IncomingMessage, res: ServerResponse) => {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("Service is running. OAuth callback path is reserved for initial setup.");
        },
      },
    });
  }

  log.info("Service is ready.");
}

main().catch((err: unknown) => {
  log.error("Fatal startup error", err);
  process.exit(1);
});
