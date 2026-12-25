import { describe, expect, test } from "bun:test";
import { validateProviderCredentialShape } from "../../src/api/routes/provider-validation";

describe("validateProviderCredentialShape for Google AI Studio keys", () => {
  test("accepts legacy AIza keys and new AQ. Google AI Studio keys", () => {
    const sampleLegacyKey = ["AIza", "TestPlaceholderKey00000000000000000"].join("");
    expect(() =>
      validateProviderCredentialShape("google", {
        apiKey: sampleLegacyKey,
      })
    ).not.toThrow();
    expect(() =>
      validateProviderCredentialShape("google", {
        apiKey: "AQ.Ab8RN6xyz_1234567890-AbCdEfGhIjKlMnOp",
      })
    ).not.toThrow();
  });

  test("rejects empty AQ. prefix, URLs, and unrelated key prefixes", () => {
    expect(() => validateProviderCredentialShape("google", { apiKey: "AQ." })).toThrow(
      /starting with 'AIza' or 'AQ\.'/
    );
    expect(() =>
      validateProviderCredentialShape("google", {
        apiKey: "https://generativelanguage.googleapis.com",
      })
    ).toThrow(/looks like a URL/);
    expect(() => validateProviderCredentialShape("google", { apiKey: "sk-not-google" })).toThrow(
      /starting with 'AIza' or 'AQ\.'/
    );
  });
});
