import { describe, it, expect } from "vitest";
import {
  normalizeAddress,
  normalizeAddressList,
  enforceRecipientPolicy,
  RecipientPolicyError,
} from "../src/policy/recipients.js";

describe("normalizeAddress", () => {
  it("lowercases plain address", () => {
    expect(normalizeAddress("Alice@EXAMPLE.COM")).toBe("alice@example.com");
  });

  it("extracts address from Name <addr> format", () => {
    expect(normalizeAddress("Alice Smith <Alice@Example.com>")).toBe("alice@example.com");
  });

  it("trims whitespace", () => {
    expect(normalizeAddress("  bob@example.com  ")).toBe("bob@example.com");
  });
});

describe("normalizeAddressList", () => {
  it("normalizes all addresses in a list", () => {
    expect(normalizeAddressList(["Alice <A@X.COM>", "B@Y.com"])).toEqual(["a@x.com", "b@y.com"]);
  });
});

describe("enforceRecipientPolicy", () => {
  it("allows all recipients when wildcard is configured", () => {
    expect(() =>
      enforceRecipientPolicy(["*"], ["anyone@anywhere.com"], ["cc@x.com"], ["bcc@y.com"]),
    ).not.toThrow();
  });

  it("allows explicitly listed recipients", () => {
    expect(() =>
      enforceRecipientPolicy(["alice@example.com", "bob@example.com"], ["alice@example.com"]),
    ).not.toThrow();
  });

  it("throws RecipientPolicyError for unlisted to address", () => {
    expect(() => enforceRecipientPolicy(["alice@example.com"], ["charlie@example.com"])).toThrow(
      RecipientPolicyError,
    );
  });

  it("throws RecipientPolicyError for unlisted cc address", () => {
    expect(() =>
      enforceRecipientPolicy(["alice@example.com"], ["alice@example.com"], ["unknown@x.com"]),
    ).toThrow(RecipientPolicyError);
  });

  it("throws RecipientPolicyError for unlisted bcc address", () => {
    expect(() =>
      enforceRecipientPolicy(["alice@example.com"], ["alice@example.com"], [], ["bcc@x.com"]),
    ).toThrow(RecipientPolicyError);
  });

  it("reports all blocked addresses in the error message", () => {
    let err: RecipientPolicyError | undefined;
    try {
      enforceRecipientPolicy(["alice@example.com"], ["bob@example.com", "charlie@example.com"]);
    } catch (e) {
      err = e as RecipientPolicyError;
    }
    expect(err).toBeInstanceOf(RecipientPolicyError);
    expect(err?.message).toContain("bob@example.com");
    expect(err?.message).toContain("charlie@example.com");
  });

  it("normalizes addresses before checking", () => {
    expect(() =>
      enforceRecipientPolicy(["alice@example.com"], ["Alice Smith <Alice@Example.com>"]),
    ).not.toThrow();
  });

  it("rejects a single entry that contains multiple recipients", () => {
    expect(() =>
      enforceRecipientPolicy(["alice@example.com"], ["Alice <alice@example.com>, attacker@x.com"]),
    ).toThrow(RecipientPolicyError);
  });

  it("is case-insensitive in the allowlist", () => {
    expect(() =>
      enforceRecipientPolicy(["ALICE@EXAMPLE.COM"], ["alice@example.com"]),
    ).not.toThrow();
  });
});
