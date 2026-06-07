import type { GmailPolicyConfig } from "../config/config.js";
import type { GmailAdapter } from "../google/gmail.js";
import { buildCutoffQuery, applyThreadCutoff, type RedactedThread } from "../policy/cutoff.js";
import { validateDraftHeaderInputs } from "../policy/draft-input.js";
import { enforceRecipientPolicy } from "../policy/recipients.js";
import type { CreateDraftInput, Draft, DraftSummary, ThreadSummary } from "../types/types.js";

export class GmailService {
  private readonly adapter: GmailAdapter;
  private readonly policy: GmailPolicyConfig;

  constructor(adapter: GmailAdapter, policy: GmailPolicyConfig) {
    this.adapter = adapter;
    this.policy = policy;
  }

  async searchThreads(query: string, maxResults = 20): Promise<ThreadSummary[]> {
    const cutoffQuery = buildCutoffQuery(query, this.policy.visibilityCutoffDate);
    return this.adapter.searchThreads(cutoffQuery, maxResults);
  }

  async getThread(threadId: string): Promise<RedactedThread> {
    const thread = await this.adapter.getThread(threadId);
    return applyThreadCutoff(thread, this.policy.visibilityCutoffDate);
  }

  async listDrafts(query?: string, maxResults = 20): Promise<DraftSummary[]> {
    return this.adapter.listDrafts(query, maxResults);
  }

  async createDraft(input: CreateDraftInput): Promise<Draft> {
    validateDraftHeaderInputs(input);
    enforceRecipientPolicy(
      this.policy.allowedRecipients,
      input.to,
      input.cc ?? [],
      input.bcc ?? [],
    );
    return this.adapter.createDraft(input);
  }
}
