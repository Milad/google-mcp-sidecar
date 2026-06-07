import { google } from "googleapis";
import { TokenStore, type StoredToken } from "./token-store.js";
import * as log from "../log/log.js";

export interface OAuthCredentials {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export class TokenManager {
  private readonly store: TokenStore;
  private readonly oauth2Client: InstanceType<typeof google.auth.OAuth2>;
  private cachedToken: StoredToken | null = null;

  constructor(store: TokenStore, credentials: OAuthCredentials) {
    this.store = store;
    this.oauth2Client = new google.auth.OAuth2(
      credentials.clientId,
      credentials.clientSecret,
      credentials.redirectUri,
    );
  }

  async getAccessToken(): Promise<string> {
    if (this.cachedToken) {
      const expiresIn = this.cachedToken.expiry_date - Date.now();
      if (expiresIn >= 60_000) {
        return this.cachedToken.access_token;
      }
    }

    const state = this.store.load();

    if (state.status === "missing" || state.status === "unusable") {
      throw new Error("No usable token available. Authentication required.");
    }

    if (state.status === "valid") {
      this.cachedToken = state.token;
      return state.token.access_token;
    }

    // needs_refresh
    const refreshed = await this.refresh(state.token);
    this.store.persist(refreshed);
    this.cachedToken = refreshed;
    return refreshed.access_token;
  }

  private async refresh(token: StoredToken): Promise<StoredToken> {
    if (!token.refresh_token) {
      throw new Error("Token cannot be refreshed: no refresh token present.");
    }

    this.oauth2Client.setCredentials({
      refresh_token: token.refresh_token,
    });

    log.info("Refreshing access token");

    const response = await this.oauth2Client.refreshAccessToken();
    const creds = response.credentials;

    if (!creds.access_token) {
      throw new Error("Token refresh response did not include an access_token");
    }

    return {
      access_token: creds.access_token,
      refresh_token: creds.refresh_token ?? token.refresh_token,
      token_type: creds.token_type ?? token.token_type,
      scope: creds.scope ?? token.scope,
      expiry_date: creds.expiry_date ?? Date.now() + 3600_000,
    };
  }
}
