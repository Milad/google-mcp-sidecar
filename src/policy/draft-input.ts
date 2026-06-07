import type { CreateDraftInput } from "../types/types.js";

export class DraftHeaderValidationError extends Error {
  constructor(field: string) {
    super(`${field} must not contain CR or LF characters`);
    this.name = "DraftHeaderValidationError";
  }
}

export function validateDraftHeaderInputs(input: CreateDraftInput): void {
  assertNoHeaderBreaks("subject", input.subject);
  input.to.forEach((value, index) => assertNoHeaderBreaks(`to[${index}]`, value));
  input.cc?.forEach((value, index) => assertNoHeaderBreaks(`cc[${index}]`, value));
  input.bcc?.forEach((value, index) => assertNoHeaderBreaks(`bcc[${index}]`, value));

  if (input.inReplyTo) {
    assertNoHeaderBreaks("in_reply_to", input.inReplyTo);
  }

  input.references?.forEach((value, index) => assertNoHeaderBreaks(`references[${index}]`, value));
}

function assertNoHeaderBreaks(field: string, value: string): void {
  if (/[\r\n]/.test(value)) {
    throw new DraftHeaderValidationError(field);
  }
}
