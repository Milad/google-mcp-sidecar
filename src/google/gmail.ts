import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import type {
  Thread,
  ThreadSummary,
  Draft,
  DraftSummary,
  CreateDraftInput,
  EmailAddress,
} from "../types/types.js";

export class GmailAdapter {
  private readonly auth: OAuth2Client;

  constructor(auth: OAuth2Client) {
    this.auth = auth;
  }

  async searchThreads(query: string, maxResults = 20): Promise<ThreadSummary[]> {
    const gmail = google.gmail({ version: "v1", auth: this.auth });
    const res = await gmail.users.threads.list({
      userId: "me",
      q: query,
      maxResults,
    });
    return (res.data.threads ?? []).map((t) => ({
      id: t.id ?? "",
      snippet: t.snippet ?? "",
    }));
  }

  async getThread(threadId: string): Promise<Thread> {
    const gmail = google.gmail({ version: "v1", auth: this.auth });
    const res = await gmail.users.threads.get({
      userId: "me",
      id: threadId,
      format: "full",
    });

    const raw = res.data;
    return {
      id: raw.id ?? "",
      snippet: raw.snippet ?? "",
      messages: (raw.messages ?? []).map((m) => {
        const headers = m.payload?.headers ?? [];
        const header = (name: string) =>
          headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

        const internalDate = m.internalDate ? parseInt(m.internalDate, 10) : 0;

        return {
          id: m.id ?? "",
          snippet: m.snippet ?? "",
          internalDate,
          from: parseAddress(header("From")),
          to: parseAddressList(header("To")),
          subject: header("Subject") || undefined,
          parts: extractParts(m.payload),
        };
      }),
    };
  }

  async listDrafts(query?: string, maxResults = 20): Promise<DraftSummary[]> {
    const gmail = google.gmail({ version: "v1", auth: this.auth });
    const res = await gmail.users.drafts.list({
      userId: "me",
      q: query,
      maxResults,
    });

    return (res.data.drafts ?? [])
      .map((draft) => ({
        id: draft.id ?? "",
        snippet: draft.message?.snippet ?? undefined,
      }))
      .filter((draft) => draft.id);
  }

  async createDraft(input: CreateDraftInput): Promise<Draft> {
    const gmail = google.gmail({ version: "v1", auth: this.auth });

    const mimeType = input.mimeType ?? "text/plain";
    const toHeader = input.to.join(", ");
    const ccHeader = input.cc ? input.cc.join(", ") : undefined;
    const bccHeader = input.bcc ? input.bcc.join(", ") : undefined;
    const threading = await this.resolveThreadingHeaders(gmail, input);

    const lines = [
      `To: ${toHeader}`,
      ccHeader ? `Cc: ${ccHeader}` : null,
      bccHeader ? `Bcc: ${bccHeader}` : null,
      `Subject: ${input.subject}`,
      threading.inReplyTo ? `In-Reply-To: ${threading.inReplyTo}` : null,
      threading.references.length > 0 ? `References: ${threading.references.join(" ")}` : null,
      `Content-Type: ${mimeType}; charset=utf-8`,
      "",
      input.body,
    ]
      .filter((l): l is string => l !== null)
      .join("\r\n");

    const raw = Buffer.from(lines)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const res = await gmail.users.drafts.create({
      userId: "me",
      requestBody: {
        message: {
          raw,
          threadId: input.threadId,
        },
      },
    });

    const headers = res.data.message?.payload?.headers ?? [];
    const header = (name: string) =>
      headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

    return {
      id: res.data.id ?? "",
      message: {
        id: res.data.message?.id ?? undefined,
        snippet: res.data.message?.snippet ?? undefined,
        to: parseAddressList(header("To")),
        from: parseAddress(header("From")),
        subject: header("Subject") || undefined,
      },
    };
  }

  private async resolveThreadingHeaders(
    gmail: ReturnType<typeof google.gmail>,
    input: CreateDraftInput,
  ): Promise<{ inReplyTo?: string; references: string[] }> {
    if (!input.threadId) {
      return {
        inReplyTo: input.inReplyTo,
        references: input.references ?? [],
      };
    }

    let inReplyTo = input.inReplyTo;
    let references = input.references ?? [];

    if (inReplyTo && references.length > 0) {
      return { inReplyTo, references };
    }

    const res = await gmail.users.threads.get({
      userId: "me",
      id: input.threadId,
      format: "metadata",
      metadataHeaders: ["Message-ID", "References"],
    });

    const messages = res.data.messages ?? [];
    const lastMessageHeaders = messages.at(-1)?.payload?.headers ?? [];
    const firstMessageHeaders = messages[0]?.payload?.headers ?? [];

    const lastMessageId = findHeader(lastMessageHeaders, "Message-ID");
    const threadReferences =
      findHeader(lastMessageHeaders, "References") || findHeader(firstMessageHeaders, "References");

    inReplyTo ??= lastMessageId || undefined;
    if (references.length === 0) {
      references = buildReferences(threadReferences, lastMessageId);
    }

    return { inReplyTo, references };
  }
}

function parseAddress(raw: string): EmailAddress | undefined {
  if (!raw) return undefined;
  const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim() || undefined, address: match[2].trim().toLowerCase() };
  }
  return { address: raw.trim().toLowerCase() };
}

function parseAddressList(raw: string): EmailAddress[] {
  if (!raw) return [];
  return splitAddressList(raw)
    .map(parseAddress)
    .filter((a): a is EmailAddress => a !== undefined);
}

// Split a comma-separated address header without splitting inside quoted strings.
// Handles display names like "Smith, John" <john@example.com>.
function splitAddressList(raw: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;

  for (const ch of raw) {
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
    } else if (ch === "," && !inQuote) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const trimmed = current.trim();
  if (trimmed) parts.push(trimmed);
  return parts;
}

function findHeader(
  headers: import("googleapis").gmail_v1.Schema$MessagePartHeader[] | undefined,
  name: string,
): string {
  return headers?.find((header) => header.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function buildReferences(existingReferences: string, lastMessageId: string): string[] {
  const values = existingReferences
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);

  if (lastMessageId && !values.includes(lastMessageId)) {
    values.push(lastMessageId);
  }

  return values;
}

function extractParts(
  payload: import("googleapis").gmail_v1.Schema$MessagePart | undefined,
): { mimeType: string; body?: string }[] {
  if (!payload) return [];
  if (payload.mimeType && payload.body?.data) {
    return [
      {
        mimeType: payload.mimeType,
        body: Buffer.from(payload.body.data, "base64").toString("utf-8"),
      },
    ];
  }
  return (payload.parts ?? []).flatMap(extractParts);
}
