import { describe, expect, test } from "bun:test";
import { createHash } from "crypto";
import {
  assertPqReleaseKeyPairMatches,
  CYBARA_PINNED_PQ_RELEASE_PUBLIC_KEYS,
  decapsulatePqSharedKey,
  encapsulatePqSharedKey,
  encodePqReleasePublicKeyFile,
  generatePqKemKeyPair,
  generatePqReleaseSigningKeyPair,
  generatePqSigningKeyPair,
  getPostQuantumStatus,
  isValidPqKemPublicKey,
  isValidPqReleasePublicKey,
  isValidPqReleaseSecretKey,
  isValidPqSigningPublicKey,
  ML_DSA_87_PUBLIC_KEY_BYTES,
  ML_DSA_87_SECRET_KEY_BYTES,
  ML_DSA_87_SIGNATURE_BYTES,
  ML_KEM_1024_CIPHERTEXT_BYTES,
  ML_KEM_1024_PUBLIC_KEY_BYTES,
  ML_KEM_1024_SECRET_KEY_BYTES,
  parsePqReleasePublicKeyFile,
  PQ_KEM_ALGORITHM,
  PQ_RELEASE_SIGNATURE_ALGORITHM,
  PQ_SIGNATURE_ALGORITHM,
  PQ_SUITE,
  signPqPayload,
  signPqReleaseManifest,
  verifyPqPayload,
  verifyPqReleaseArtifact,
  verifyPqReleaseArtifactWithPinnedKeys,
  verifyPqReleaseManifest,
} from "../../src/core/pqc";

function flipBase64UrlChar(value: string, index = 12): string {
  const target = value[index] === "A" ? "B" : "A";
  return `${value.slice(0, index)}${target}${value.slice(index + 1)}`;
}

describe("post-quantum cryptography core", () => {
  test("reports NIST FIPS 203/204 and NSA CNSA 2.0 Level 5 posture", () => {
    const status = getPostQuantumStatus();
    expect(status.enabled).toBe(true);
    expect(status.suite).toBe(PQ_SUITE);
    expect(status.compliance).toContain("CNSA 2.0");
    expect(status.kem.algorithm).toBe("ML-KEM-1024");
    expect(status.kem.standard).toContain("FIPS 203");
    expect(status.signature.algorithm).toBe(PQ_SIGNATURE_ALGORITHM);
    expect(status.signature.algorithm).toBe("ML-DSA-87");
    expect(status.signature.standard).toContain("FIPS 204");
    expect(status.symmetric.cipher).toContain("AES-256-GCM");
    expect(status.symmetric.keyBackupKdf).toContain("scrypt");
    expect(status.releaseSigning.algorithm).toBe(PQ_RELEASE_SIGNATURE_ALGORITHM);
    expect(status.releaseSigning.standard).toContain("CNSA 2.0");
    expect(status.releaseSigning.digest).toContain("SHA-512");
    expect(status.backupIntegrity.algorithm).toBe("ML-DSA-87");
    expect(status.backupIntegrity.digest).toBe("SHA-512");
  });

  test("generates and validates ML-KEM-1024 and ML-DSA-87 keys fail-closed", () => {
    const kem = generatePqKemKeyPair();
    const signing = generatePqSigningKeyPair();

    expect(Buffer.from(kem.publicKey, "base64url").length).toBe(ML_KEM_1024_PUBLIC_KEY_BYTES);
    expect(Buffer.from(kem.privateKey, "base64url").length).toBe(ML_KEM_1024_SECRET_KEY_BYTES);
    expect(Buffer.from(signing.publicKey, "base64url").length).toBe(ML_DSA_87_PUBLIC_KEY_BYTES);
    expect(Buffer.from(signing.privateKey, "base64url").length).toBe(ML_DSA_87_SECRET_KEY_BYTES);
    expect(isValidPqKemPublicKey(kem.publicKey)).toBe(true);
    expect(isValidPqSigningPublicKey(signing.publicKey)).toBe(true);

    expect(isValidPqKemPublicKey("")).toBe(false);
    expect(isValidPqKemPublicKey("not-valid-base64url!")).toBe(false);
    expect(isValidPqKemPublicKey(signing.publicKey)).toBe(false);
    expect(isValidPqSigningPublicKey("")).toBe(false);
    expect(isValidPqSigningPublicKey(kem.publicKey)).toBe(false);
  });

  test("derives matching pure ML-KEM-1024 shared keys with HKDF-SHA-512", () => {
    const bobKem = generatePqKemKeyPair();

    const encapsulated = encapsulatePqSharedKey({
      remotePqKemPublicKey: bobKem.publicKey,
      salt: "cybara-test-salt",
      info: "cybara-test-info",
    });

    expect(encapsulated.algorithm).toBe(PQ_KEM_ALGORITHM);
    expect(Buffer.from(encapsulated.kemCiphertext, "base64url").length).toBe(
      ML_KEM_1024_CIPHERTEXT_BYTES
    );
    expect(Buffer.from(encapsulated.sharedKey, "base64url").length).toBe(32);

    const decapsulated = decapsulatePqSharedKey({
      localPqKemPrivateKey: bobKem.privateKey,
      kemCiphertext: encapsulated.kemCiphertext,
      salt: "cybara-test-salt",
      info: "cybara-test-info",
    });

    expect(decapsulated).toBe(encapsulated.sharedKey);
  });

  test("rejects tampered KEM ciphertext, domain mismatch, and malformed keys", () => {
    const bobKem = generatePqKemKeyPair();

    const encapsulated = encapsulatePqSharedKey({
      remotePqKemPublicKey: bobKem.publicKey,
      salt: "salt-a",
      info: "info-a",
    });

    const tamperedCiphertext = flipBase64UrlChar(encapsulated.kemCiphertext, 24);
    const derivedFromTampered = decapsulatePqSharedKey({
      localPqKemPrivateKey: bobKem.privateKey,
      kemCiphertext: tamperedCiphertext,
      salt: "salt-a",
      info: "info-a",
    });
    expect(derivedFromTampered).not.toBe(encapsulated.sharedKey);

    const derivedWithWrongInfo = decapsulatePqSharedKey({
      localPqKemPrivateKey: bobKem.privateKey,
      kemCiphertext: encapsulated.kemCiphertext,
      salt: "salt-a",
      info: "info-b",
    });
    expect(derivedWithWrongInfo).not.toBe(encapsulated.sharedKey);

    expect(() =>
      encapsulatePqSharedKey({
        remotePqKemPublicKey: "short",
        salt: "salt-a",
        info: "info-a",
      })
    ).toThrow("Invalid ML-KEM-1024 public key");

    expect(() =>
      decapsulatePqSharedKey({
        localPqKemPrivateKey: bobKem.privateKey,
        kemCiphertext: "truncated",
        salt: "salt-a",
        info: "info-a",
      })
    ).toThrow("Invalid ML-KEM-1024 ciphertext");
  });

  test("signs and verifies ML-DSA-87 payloads and fails closed on tampering", () => {
    const signer = generatePqSigningKeyPair();
    const other = generatePqSigningKeyPair();
    const payload = "cybara-nearby-envelope:v1:payload";
    const signature = signPqPayload(signer.privateKey, payload);

    expect(Buffer.from(signature, "base64url").length).toBe(ML_DSA_87_SIGNATURE_BYTES);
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

  test("generates, encodes, signs, and verifies ML-DSA-87 release manifests fail-closed", () => {
    const pair = generatePqReleaseSigningKeyPair();
    const other = generatePqReleaseSigningKeyPair();

    expect(Buffer.from(pair.publicKey, "base64url").length).toBe(ML_DSA_87_PUBLIC_KEY_BYTES);
    expect(Buffer.from(pair.privateKey, "base64url").length).toBe(ML_DSA_87_SECRET_KEY_BYTES);
    expect(isValidPqReleasePublicKey(pair.publicKey)).toBe(true);
    expect(isValidPqReleaseSecretKey(pair.privateKey)).toBe(true);
    expect(isValidPqReleasePublicKey("invalid")).toBe(false);
    expect(isValidPqReleaseSecretKey("invalid")).toBe(false);

    expect(() => assertPqReleaseKeyPairMatches(pair.publicKey, pair.privateKey)).not.toThrow();
    expect(() => assertPqReleaseKeyPairMatches(pair.publicKey, other.privateKey)).toThrow(
      /do not match/i
    );

    const pubFile = encodePqReleasePublicKeyFile(pair.publicKey);
    expect(parsePqReleasePublicKeyFile(pubFile)).toBe(pair.publicKey);
    expect(parsePqReleasePublicKeyFile(pair.publicKey)).toBe(pair.publicKey);
    expect(parsePqReleasePublicKeyFile("wrong-header\nnot-a-key")).toBeNull();

    const assetBytes = new TextEncoder().encode("cybara-release-binary-payload");
    const sha512 = createHash("sha512").update(assetBytes).digest("hex");
    const manifestText = `${sha512}  Cybara_1.0.2715_x64-setup.exe\n`;
    const signature = signPqReleaseManifest(pair.privateKey, manifestText);

    expect(Buffer.from(signature, "base64url").length).toBe(ML_DSA_87_SIGNATURE_BYTES);
    expect(verifyPqReleaseManifest(pair.publicKey, manifestText, signature)).toBe(true);
    expect(verifyPqReleaseManifest(other.publicKey, manifestText, signature)).toBe(false);

    const verified = verifyPqReleaseArtifact({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes,
      manifestText,
      manifestSignature: signature,
      publicKeyText: pubFile,
    });
    expect(verified).toEqual({ ok: true, algorithm: "sha512", digest: sha512 });

    const tamperedBytes = verifyPqReleaseArtifact({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes: new TextEncoder().encode("tampered-binary"),
      manifestText,
      manifestSignature: signature,
      publicKeyText: pubFile,
    });
    expect(tamperedBytes.ok).toBe(false);
    expect(tamperedBytes.reason).toContain("SHA512 digest mismatch");

    const tamperedSig = verifyPqReleaseArtifact({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes,
      manifestText,
      manifestSignature: flipBase64UrlChar(signature, 50),
      publicKeyText: pubFile,
    });
    expect(tamperedSig.ok).toBe(false);
    expect(tamperedSig.reason).toContain("ML-DSA-87 signature verification failed");

    const wrongKey = verifyPqReleaseArtifact({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes,
      manifestText,
      manifestSignature: signature,
      publicKeyText: encodePqReleasePublicKeyFile(other.publicKey),
    });
    expect(wrongKey.ok).toBe(false);

    const missingAsset = verifyPqReleaseArtifact({
      assetName: "missing.exe",
      assetBytes,
      manifestText,
      manifestSignature: signature,
      publicKeyText: pubFile,
    });
    expect(missingAsset.ok).toBe(false);
    expect(missingAsset.reason).toContain("not found");

    expect(CYBARA_PINNED_PQ_RELEASE_PUBLIC_KEYS.length).toBeGreaterThanOrEqual(1);
    for (const pinned of CYBARA_PINNED_PQ_RELEASE_PUBLIC_KEYS) {
      expect(isValidPqReleasePublicKey(pinned)).toBe(true);
    }

    const pinnedOk = verifyPqReleaseArtifactWithPinnedKeys({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes,
      manifestText,
      manifestSignature: signature,
      trustedPublicKeys: [pair.publicKey],
      fetchedPublicKeyText: pubFile,
    });
    expect(pinnedOk).toEqual({ ok: true, algorithm: "sha512", digest: sha512 });

    const swappedKey = verifyPqReleaseArtifactWithPinnedKeys({
      assetName: "Cybara_1.0.2715_x64-setup.exe",
      assetBytes,
      manifestText,
      manifestSignature: signPqReleaseManifest(other.privateKey, manifestText),
      trustedPublicKeys: [pair.publicKey],
      fetchedPublicKeyText: encodePqReleasePublicKeyFile(other.publicKey),
    });
    expect(swappedKey.ok).toBe(false);
    expect(swappedKey.reason).toContain("does not match any pinned Cybara ML-DSA-87 release key");
  });
});
