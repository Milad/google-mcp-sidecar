/**
 * Returns a safe error message for MCP responses.
 * Google API errors (GaxiosError) embed full request details, auth headers, and
 * token fragments in their .message. This function replaces that with a
 * status-code-only string so no credentials leak to callers.
 */
export function sanitizeApiError(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number") {
      return `Google API request failed (HTTP ${status})`;
    }
  }
  return "Google API request failed";
}

/**
 * Returns a safe error summary for server logs.
 * This intentionally mirrors the client-visible sanitization instead of
 * forwarding raw Google client errors, which can contain credential-bearing
 * request metadata.
 */
export function summarizeApiError(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number") {
      return `HTTP ${status}`;
    }
    return err.name || "Error";
  }
  return "unknown";
}
