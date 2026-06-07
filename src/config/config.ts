import { readFileSync } from "node:fs";
import { z } from "zod";

const GmailConfigSchema = z.object({
  local_path: z.string().min(1),
  visibility_cutoff_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
    message: "visibility_cutoff_date must be YYYY-MM-DD",
  }),
  allowed_recipients: z.array(z.string().min(1)).min(1),
});

const CalendarConfigSchema = z.object({
  local_path: z.string().min(1),
});

const OAuthConfigSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  token_dir: z.string().min(1),
  allowed_account_emails: z.array(z.string().min(1)).min(1),
});

const RawConfigSchema = z.object({
  listen_addr: z.string().min(1),
  oauth_callback_url: z.string().url(),
  gmail: GmailConfigSchema,
  calendar: CalendarConfigSchema,
  oauth: OAuthConfigSchema,
});

export interface Config {
  listenAddr: string;
  oauthCallbackUrl: string;
  gmail: {
    localPath: string;
    visibilityCutoffDate: Date;
    allowedRecipients: string[];
  };
  calendar: {
    localPath: string;
  };
  oauth: {
    clientId: string;
    clientSecret: string;
    tokenDir: string;
    allowedAccountEmails: string[];
  };
}

export type GmailPolicyConfig = Pick<Config["gmail"], "visibilityCutoffDate" | "allowedRecipients">;

function resolveEnvVars(value: string): string {
  return value.replace(/\$\{([^}]+)\}/g, (_, name: string) => {
    const resolved = process.env[name];
    if (resolved === undefined) {
      throw new Error(`Environment variable ${name} is not set`);
    }
    return resolved;
  });
}

function resolveEnvVarsDeep(obj: unknown): unknown {
  if (typeof obj === "string") return resolveEnvVars(obj);
  if (Array.isArray(obj)) return obj.map(resolveEnvVarsDeep);
  if (obj !== null && typeof obj === "object") {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([k, v]) => [k, resolveEnvVarsDeep(v)]),
    );
  }
  return obj;
}

export function loadConfig(configPath: string): Config {
  let raw: unknown;
  try {
    const text = readFileSync(configPath, "utf-8");
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Failed to read config file at ${configPath}: ${String(err)}`);
  }

  raw = resolveEnvVarsDeep(raw);

  const parsed = RawConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid config:\n${issues}`);
  }

  const cutoff = new Date(parsed.data.gmail.visibility_cutoff_date + "T00:00:00Z");
  if (isNaN(cutoff.getTime())) {
    throw new Error(`Invalid visibility_cutoff_date: ${parsed.data.gmail.visibility_cutoff_date}`);
  }

  const allowedRecipients = parsed.data.gmail.allowed_recipients.map((recipient) =>
    recipient.trim().toLowerCase(),
  );

  if (allowedRecipients.some((recipient) => recipient.length === 0)) {
    throw new Error("Invalid config:\n  gmail.allowed_recipients: entries must not be blank");
  }

  return {
    listenAddr: parsed.data.listen_addr,
    oauthCallbackUrl: parsed.data.oauth_callback_url,
    gmail: {
      localPath: parsed.data.gmail.local_path,
      visibilityCutoffDate: cutoff,
      allowedRecipients,
    },
    calendar: {
      localPath: parsed.data.calendar.local_path,
    },
    oauth: {
      clientId: parsed.data.oauth.client_id,
      clientSecret: parsed.data.oauth.client_secret,
      tokenDir: parsed.data.oauth.token_dir,
      allowedAccountEmails: parsed.data.oauth.allowed_account_emails.map((email) =>
        email.trim().toLowerCase(),
      ),
    },
  };
}
