import { describe, it, expect } from "vitest";
import { sanitizeApiError, summarizeApiError } from "../src/mcp/error.js";

describe("sanitizeApiError", () => {
  it("returns HTTP status for GaxiosError-like errors", () => {
    const err = Object.assign(
      new Error("Request failed with status 403 access_token=ya29.secret"),
      {
        status: 403,
      },
    );
    expect(sanitizeApiError(err)).toBe("Google API request failed (HTTP 403)");
  });

  it("does not expose the raw error message when status is present", () => {
    const err = Object.assign(new Error("token=ya29.secret_value details"), { status: 401 });
    const result = sanitizeApiError(err);
    expect(result).not.toContain("ya29.secret_value");
    expect(result).not.toContain("token=");
  });

  it("returns generic message when no status property", () => {
    const err = new Error("Something went wrong with token=abc123");
    const result = sanitizeApiError(err);
    expect(result).toBe("Google API request failed");
    expect(result).not.toContain("token=");
  });

  it("returns generic message for non-Error thrown values", () => {
    expect(sanitizeApiError("raw string error")).toBe("Google API request failed");
    expect(sanitizeApiError(null)).toBe("Google API request failed");
    expect(sanitizeApiError(undefined)).toBe("Google API request failed");
    expect(sanitizeApiError({ message: "sensitive data" })).toBe("Google API request failed");
  });

  it("includes HTTP status codes across the common Google API error range", () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      const err = Object.assign(new Error("details"), { status });
      expect(sanitizeApiError(err)).toBe(`Google API request failed (HTTP ${status})`);
    }
  });
});

describe("summarizeApiError", () => {
  it("returns only HTTP status for GaxiosError-like errors", () => {
    const err = Object.assign(
      new Error("Request failed with status 403 access_token=ya29.secret"),
      {
        status: 403,
      },
    );
    expect(summarizeApiError(err)).toBe("HTTP 403");
  });

  it("returns the error name without exposing the message when no status is present", () => {
    const err = new TypeError("token=ya29.secret_value details");
    const result = summarizeApiError(err);
    expect(result).toBe("TypeError");
    expect(result).not.toContain("ya29.secret_value");
    expect(result).not.toContain("token=");
  });

  it("returns unknown for non-Error thrown values", () => {
    expect(summarizeApiError("raw string error")).toBe("unknown");
    expect(summarizeApiError(null)).toBe("unknown");
    expect(summarizeApiError(undefined)).toBe("unknown");
  });
});
