import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DraftHeaderValidationError } from "../policy/draft-input.js";
import { RecipientPolicyError } from "../policy/recipients.js";
import type { GmailService } from "../app/gmail-service.js";
import { sanitizeApiError, summarizeApiError } from "./error.js";
import * as log from "../log/log.js";

const MAX_RESULTS_LIMIT = 50;

export function createGmailServer(service: GmailService): McpServer {
  const server = new McpServer(
    { name: "gmail-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.tool(
    "search_threads",
    "Search Gmail threads matching a query.",
    {
      query: z.string().optional().describe("Gmail search query string"),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(MAX_RESULTS_LIMIT)
        .optional()
        .describe(`Maximum threads to return (default 20, max ${MAX_RESULTS_LIMIT})`),
    },
    async ({ query, max_results }) => {
      try {
        const threads = await service.searchThreads(query ?? "", max_results ?? 20);
        return { content: [{ type: "text", text: JSON.stringify(threads) }] };
      } catch (err) {
        log.error(`Gmail tool search_threads failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "get_thread",
    "Fetch a Gmail thread by ID.",
    { thread_id: z.string().describe("The Gmail thread ID") },
    async ({ thread_id }) => {
      try {
        const thread = await service.getThread(thread_id);
        return { content: [{ type: "text", text: JSON.stringify(thread) }] };
      } catch (err) {
        log.error(`Gmail tool get_thread failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "list_drafts",
    "List Gmail drafts.",
    {
      query: z.string().optional().describe("Optional search query for drafts"),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(MAX_RESULTS_LIMIT)
        .optional()
        .describe(`Maximum drafts to return (default 20, max ${MAX_RESULTS_LIMIT})`),
    },
    async ({ query, max_results }) => {
      try {
        const drafts = await service.listDrafts(query, max_results ?? 20);
        return { content: [{ type: "text", text: JSON.stringify(drafts) }] };
      } catch (err) {
        log.error(`Gmail tool list_drafts failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "create_draft",
    "Create a new Gmail draft.",
    {
      to: z.array(z.string()).describe("Recipient addresses"),
      cc: z.array(z.string()).optional().describe("CC addresses"),
      bcc: z.array(z.string()).optional().describe("BCC addresses"),
      subject: z.string().describe("Email subject"),
      body: z.string().describe("Email body text"),
      thread_id: z.string().optional().describe("Optional Gmail thread ID for a threaded reply"),
      in_reply_to: z.string().optional().describe("Optional RFC 2822 In-Reply-To header value"),
      references: z
        .array(z.string())
        .optional()
        .describe("Optional RFC 2822 References header values"),
      mime_type: z
        .enum(["text/plain", "text/html"])
        .optional()
        .describe("Body MIME type (default text/plain)"),
    },
    async ({ to, cc, bcc, subject, body, thread_id, in_reply_to, references, mime_type }) => {
      try {
        const draft = await service.createDraft({
          to,
          cc,
          bcc,
          subject,
          body,
          threadId: thread_id,
          inReplyTo: in_reply_to,
          references,
          mimeType: mime_type ?? "text/plain",
        });
        return { content: [{ type: "text", text: JSON.stringify(draft) }] };
      } catch (err) {
        if (err instanceof DraftHeaderValidationError) {
          log.warn(`Gmail draft validation blocked request: ${err.message}`);
          return { content: [{ type: "text", text: err.message }], isError: true };
        }
        if (err instanceof RecipientPolicyError) {
          log.warn(`Gmail recipient policy blocked draft: ${err.message}`);
          return { content: [{ type: "text", text: err.message }], isError: true };
        }
        log.error(`Gmail tool create_draft failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  return server;
}
