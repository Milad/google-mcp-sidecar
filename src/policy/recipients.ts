export class RecipientPolicyError extends Error {
  constructor(blocked: string[]) {
    super(`Blocked recipients: ${blocked.join(", ")}`);
    this.name = "RecipientPolicyError";
  }
}

export function normalizeAddress(raw: string): string {
  if (containsMultipleAddresses(raw)) {
    throw new RecipientPolicyError([raw]);
  }

  // Strip "Name <addr>" wrapping if present
  const match = raw.match(/<([^>]+)>/);
  const addr = match ? match[1] : raw;
  return addr.trim().toLowerCase();
}

export function normalizeAddressList(addresses: string[]): string[] {
  return addresses.map(normalizeAddress);
}

export function enforceRecipientPolicy(
  allowedRecipients: string[],
  to: string[],
  cc: string[] = [],
  bcc: string[] = [],
): void {
  if (allowedRecipients.includes("*")) return;

  const normalized = normalizeAddressList([...to, ...cc, ...bcc]);
  const allowed = new Set(allowedRecipients.map((r) => r.trim().toLowerCase()));

  const blocked = normalized.filter((addr) => !allowed.has(addr));
  if (blocked.length > 0) {
    throw new RecipientPolicyError(blocked);
  }
}

function containsMultipleAddresses(raw: string): boolean {
  let inQuote = false;
  let angleDepth = 0;

  for (const ch of raw) {
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }

    if (!inQuote) {
      if (ch === "<") {
        angleDepth += 1;
        continue;
      }

      if (ch === ">" && angleDepth > 0) {
        angleDepth -= 1;
        continue;
      }

      if (ch === "," && angleDepth === 0) {
        return true;
      }
    }
  }

  return false;
}
