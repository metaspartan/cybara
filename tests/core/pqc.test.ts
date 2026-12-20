import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "crypto";
import {
  decapsulateHybridSharedKey,
  encapsulateHybridSharedKey,
  generatePqKemKeyPair,
  generatePqSigningKeyPair,
  getPostQuantumStatus,
  isValidPqKemPublicKey,
  isValidPqSigningPublicKey,
  ML_DSA_65_PUBLIC_KEY_BYTES,
  ML_DSA_65_SIGNATURE_BYTES,
  ML_KEM_768_CIPHERTEXT_BYTES,
  ML_KEM_768_PUBLIC_KEY_BYTES,
  PQ_HYBRID_SUITE,
  PQ_KEM_ALGORITHM,
  PQ_SIGNATURE_ALGORITHM,
  signPqPayload,
  verifyPqPayload,
} from "../../src/core/pqc";

function createX25519Pair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey: publicKey.export({ format: "pem", type: "spki" }).toString(),
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  };
}

function flipBase64UrlChar(value: string, index = 12): string {
  const target = value[index] === "A" ? "B" : "A";
  return `${value.slice(0, index)}${target}${value.slice(index + 1)}`;
}

describe("post-quantum cryptography core", () => {
  test("reports NIST FIPS 203/204 hybrid posture", () => {
    const status = getPostQuantumStatus();
    expect(status.enabled).toBe(true);
    expect(status.suite).toBe(PQ_HYBRID_SUITE);
    expect(status.kem.algorithm).toBe("ML-KEM-768");
    expect(status.kem.hybridClassical).toBe("X25519");
    expect(status.kem.standard).toContain("FIPS 203");
    expect(status.signature.algorithm).toBe(PQ_SIGNATURE_ALGORITHM);
    expect(status.signature.standard).toContain("FIPS 204");
    expect(status.symmetric.cipher).toContain("AES-256-GCM");
    expect(status.symmetric.keyBackupKdf).toContain("scrypt");
  });

  test("generates and validates ML-KEM-768 and ML-DSA-65 keys fail-closed", () => {
    const kem = generatePqKemKeyPair();
    const signing = generatePqSigningKeyPair();

    expect(Buffer.from(kem.publicKey, "base64url").length).toBe(ML_KEM_768_PUBLIC_KEY_BYTES);
    expect(Buffer.from(signing.publicKey, "base64url").length).toBe(ML_DSA_65_PUBLIC_KEY_BYTES);
    expect(isValidPqKemPublicKey(kem.publicKey)).toBe(true);
    expect(isValidPqSigningPublicKey(signing.publicKey)).toBe(true);

    expect(isValidPqKemPublicKey("")).toBe(false);
    expect(isValidPqKemPublicKey("not-valid-base64url!")).toBe(false);
    expect(isValidPqKemPublicKey(signing.publicKey)).toBe(false);
    expect(isValidPqSigningPublicKey("")).toBe(false);
    expect(isValidPqSigningPublicKey(kem.publicKey)).toBe(false);
  });

  test("derives matching hybrid X25519 + ML-KEM-768 shared keys with HKDF-SHA-512", () => {
    const aliceClassical = createX25519Pair();
    const bobClassical = createX25519Pair();
    const bobKem = generatePqKemKeyPair();

    const encapsulated = encapsulateHybridSharedKey({
      localX25519PrivateKey: aliceClassical.privateKey,
      remoteX25519PublicKey: bobClassical.publicKey,
      remotePqKemPublicKey: bobKem.publicKey,
      salt: "cybara-test-salt",
      info: "cybara-test-info",
    });

    expect(encapsulated.algorithm).toBe(PQ_KEM_ALGORITHM);
    expect(Buffer.from(encapsulated.kemCiphertext, "base64url").length).toBe(
      ML_KEM_768_CIPHERTEXT_BYTES
    );
    expect(Buffer.from(encapsulated.sharedKey, "base64url").length).toBe(32);

    const decapsulated = decapsulateHybridSharedKey({
      localX25519PrivateKey: bobClassical.privateKey,
      localPqKemPrivateKey: bobKem.privateKey,
      remoteX25519PublicKey: aliceClassical.publicKey,
      kemCiphertext: encapsulated.kemCiphertext,
      salt: "cybara-test-salt",
      info: "cybara-test-info",
    });

    expect(decapsulated).toBe(encapsulated.sharedKey);
  });

  test("rejects tampered KEM ciphertext, domain mismatch, and malformed keys", () => {
    const aliceClassical = createX25519Pair();
    const bobClassical = createX25519Pair();
    const bobKem = generatePqKemKeyPair();

    const encapsulated = encapsulateHybridSharedKey({
      localX25519PrivateKey: aliceClassical.privateKey,
      remoteX25519PublicKey: bobClassical.publicKey,
      remotePqKemPublicKey: bobKem.publicKey,
      salt: "salt-a",
      info: "info-a",
    });

    const tamperedCiphertext = flipBase64UrlChar(encapsulated.kemCiphertext, 24);
    const derivedFromTampered = decapsulateHybridSharedKey({
      localX25519PrivateKey: bobClassical.privateKey,
      localPqKemPrivateKey: bobKem.privateKey,
      remoteX25519PublicKey: aliceClassical.publicKey,
      kemCiphertext: tamperedCiphertext,
      salt: "salt-a",
      info: "info-a",
    });
    expect(derivedFromTampered).not.toBe(encapsulated.sharedKey);

    const derivedWithWrongInfo = decapsulateHybridSharedKey({
      localX25519PrivateKey: bobClassical.privateKey,
      localPqKemPrivateKey: bobKem.privateKey,
      remoteX25519PublicKey: aliceClassical.publicKey,
      kemCiphertext: encapsulated.kemCiphertext,
      salt: "salt-a",
      info: "info-b",
    });
    expect(derivedWithWrongInfo).not.toBe(encapsulated.sharedKey);

    expect(() =>
      encapsulateHybridSharedKey({
        localX25519PrivateKey: aliceClassical.privateKey,
        remoteX25519PublicKey: bobClassical.publicKey,
        remotePqKemPublicKey: "short",
        salt: "salt-a",
        info: "info-a",
      })
    ).toThrow("Invalid ML-KEM-768 public key");

    expect(() =>
      decapsulateHybridSharedKey({
        localX25519PrivateKey: bobClassical.privateKey,
        localPqKemPrivateKey: bobKem.privateKey,
        remoteX25519PublicKey: aliceClassical.publicKey,
        kemCiphertext: "truncated",
        salt: "salt-a",
        info: "info-a",
      })
    ).toThrow("Invalid ML-KEM-768 ciphertext");
  });

  test("signs and verifies ML-DSA-65 payloads and fails closed on tampering", () => {
    const signer = generatePqSigningKeyPair();
    const other = generatePqSigningKeyPair();
    const payload = "cybara-nearby-envelope:v1:payload";
    const signature = signPqPayload(signer.privateKey, payload);

    expect(Buffer.from(signature, "base64url").length).toBe(ML_DSA_65_SIGNATURE_BYTES);
    expect(verifyPqPayload(signer.publicKey, payload, signature)).toBe(true);
    expect(verifyPqPayload(signer.publicKey, new TextEncoder().encode(payload), signature)).toBe(
      true
    );

    expect(verifyPqPayload(signer.publicKey, `${payload}!`, signature)).toBe(false);
    expect(verifyPqPayload(signer.publicKey, payload, flipBase64UrlChar(signature, 40))).toBe(
      false
    );
    expect(verifyPqPayload(other.publicKey, payload, signature)).toBe(false);
    expect(verifyPqPayload(signer.publicKey, payload, "")).toBe(false);
    expect(verifyPqPayload(signer.publicKey, payload, "short")).toBe(false);
    expect(verifyPqPayload("invalid-key", payload, signature)).toBe(false);
  });
});
