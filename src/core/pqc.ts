import { createHash, hkdfSync } from "crypto";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";

export const PQ_SUITE = "ML-KEM-1024+ML-DSA-87/AES-256-GCM/HKDF-SHA-512";
export const PQ_KEM_ALGORITHM = "ML-KEM-1024";
export const PQ_SIGNATURE_ALGORITHM = "ML-DSA-87";
export const PQ_RELEASE_SIGNATURE_ALGORITHM = "ML-DSA-87";
export const PQ_RELEASE_PUBLIC_KEY_HEADER = "cybara-mldsa87-pub-v1";
const PQ_RELEASE_SIGNING_DOMAIN = "cybara-release-mldsa87-v1:";
export const ML_KEM_1024_PUBLIC_KEY_BYTES = 1568;
export const ML_KEM_1024_SECRET_KEY_BYTES = 3168;
export const ML_KEM_1024_CIPHERTEXT_BYTES = 1568;
export const ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
export const ML_DSA_87_SECRET_KEY_BYTES = 4896;
export const ML_DSA_87_SIGNATURE_BYTES = 4627;

export interface PqKemKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface PqSigningKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface PqKemEncapsulation {
  sharedKey: string;
  kemCiphertext: string;
  algorithm: typeof PQ_KEM_ALGORITHM;
}

export interface PostQuantumStatus {
  enabled: boolean;
  suite: string;
  compliance: string;
  kem: {
    algorithm: string;
    standard: string;
    securityLevel: string;
  };
  signature: {
    algorithm: string;
    standard: string;
    securityLevel: string;
  };
  symmetric: {
    cipher: string;
    kdf: string;
    keyBackupKdf: string;
    securityLevel: string;
  };
  releaseSigning: {
    algorithm: string;
    standard: string;
    digest: string;
    securityLevel: string;
  };
  backupIntegrity: {
    algorithm: string;
    digest: string;
  };
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    return new Uint8Array(Buffer.from(value, "base64url"));
  } catch {
    return null;
  }
}

function toBytes(payload: string | Uint8Array): Uint8Array {
  return typeof payload === "string" ? new TextEncoder().encode(payload) : payload;
}

function derivePqSessionKey(input: {
  pqSecret: Uint8Array;
  kemCiphertext: Uint8Array;
  salt: string;
  info: string;
}): string {
  const transcriptHash = createHash("sha512").update(input.kemCiphertext).digest();
  const ikm = Buffer.concat([Buffer.from(input.pqSecret), transcriptHash]);
  return Buffer.from(
    hkdfSync("sha512", ikm, Buffer.from(input.salt, "utf8"), Buffer.from(input.info, "utf8"), 32)
  ).toString("base64url");
}

export function generatePqKemKeyPair(): PqKemKeyPair {
  const pair = ml_kem1024.keygen();
  return {
    publicKey: Buffer.from(pair.publicKey).toString("base64url"),
    privateKey: Buffer.from(pair.secretKey).toString("base64url"),
  };
}

export function isValidPqKemPublicKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded);
  return bytes !== null && bytes.length === ML_KEM_1024_PUBLIC_KEY_BYTES;
}

export function encapsulatePqSharedKey(input: {
  remotePqKemPublicKey: string;
  salt: string;
  info: string;
}): PqKemEncapsulation {
  const pqPublicKey = decodeBase64Url(input.remotePqKemPublicKey);
  if (!pqPublicKey || pqPublicKey.length !== ML_KEM_1024_PUBLIC_KEY_BYTES) {
    throw new Error("Invalid ML-KEM-1024 public key");
  }
  const encapsulated = ml_kem1024.encapsulate(pqPublicKey);
  const sharedKey = derivePqSessionKey({
    pqSecret: encapsulated.sharedSecret,
    kemCiphertext: encapsulated.cipherText,
    salt: input.salt,
    info: input.info,
  });
  return {
    sharedKey,
    kemCiphertext: Buffer.from(encapsulated.cipherText).toString("base64url"),
    algorithm: PQ_KEM_ALGORITHM,
  };
}

export function decapsulatePqSharedKey(input: {
  localPqKemPrivateKey: string;
  kemCiphertext: string;
  salt: string;
  info: string;
}): string {
  const secretKey = decodeBase64Url(input.localPqKemPrivateKey);
  if (!secretKey || secretKey.length !== ML_KEM_1024_SECRET_KEY_BYTES) {
    throw new Error("Invalid ML-KEM-1024 secret key");
  }
  const cipherText = decodeBase64Url(input.kemCiphertext);
  if (!cipherText || cipherText.length !== ML_KEM_1024_CIPHERTEXT_BYTES) {
    throw new Error("Invalid ML-KEM-1024 ciphertext");
  }
  const pqSecret = ml_kem1024.decapsulate(cipherText, secretKey);
  return derivePqSessionKey({
    pqSecret,
    kemCiphertext: cipherText,
    salt: input.salt,
    info: input.info,
  });
}

export function generatePqSigningKeyPair(): PqSigningKeyPair {
  const pair = ml_dsa87.keygen();
  return {
    publicKey: Buffer.from(pair.publicKey).toString("base64url"),
    privateKey: Buffer.from(pair.secretKey).toString("base64url"),
  };
}

export function isValidPqSigningPublicKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded);
  return bytes !== null && bytes.length === ML_DSA_87_PUBLIC_KEY_BYTES;
}

export function signPqPayload(privateKey: string, payload: string | Uint8Array): string {
  const secretKey = decodeBase64Url(privateKey);
  if (!secretKey || secretKey.length !== ML_DSA_87_SECRET_KEY_BYTES) {
    throw new Error("Invalid ML-DSA-87 secret key");
  }
  const signature = ml_dsa87.sign(toBytes(payload), secretKey);
  return Buffer.from(signature).toString("base64url");
}

export function verifyPqPayload(
  publicKey: string,
  payload: string | Uint8Array,
  signature: string
): boolean {
  const pk = decodeBase64Url(publicKey);
  const sig = decodeBase64Url(signature);
  if (
    !pk ||
    pk.length !== ML_DSA_87_PUBLIC_KEY_BYTES ||
    !sig ||
    sig.length !== ML_DSA_87_SIGNATURE_BYTES
  ) {
    return false;
  }
  try {
    return ml_dsa87.verify(sig, toBytes(payload), pk);
  } catch {
    return false;
  }
}

export function generatePqReleaseSigningKeyPair(): PqSigningKeyPair {
  return generatePqSigningKeyPair();
}

export function isValidPqReleasePublicKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded.trim());
  return bytes !== null && bytes.length === ML_DSA_87_PUBLIC_KEY_BYTES;
}

export function isValidPqReleaseSecretKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded.trim());
  return bytes !== null && bytes.length === ML_DSA_87_SECRET_KEY_BYTES;
}

export function encodePqReleasePublicKeyFile(publicKey: string): string {
  const trimmed = publicKey.trim();
  if (!isValidPqReleasePublicKey(trimmed)) {
    throw new Error("Invalid ML-DSA-87 release public key");
  }
  return `${PQ_RELEASE_PUBLIC_KEY_HEADER}\n${trimmed}\n`;
}

export function parsePqReleasePublicKeyFile(content: string): string | null {
  const lines = content
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 1 && isValidPqReleasePublicKey(lines[0] ?? "")) {
    return lines[0] ?? null;
  }
  if (
    lines.length === 2 &&
    lines[0] === PQ_RELEASE_PUBLIC_KEY_HEADER &&
    isValidPqReleasePublicKey(lines[1] ?? "")
  ) {
    return lines[1] ?? null;
  }
  return null;
}

function domainSeparatedReleasePayload(payload: string | Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode(PQ_RELEASE_SIGNING_DOMAIN);
  const body = toBytes(payload);
  const combined = new Uint8Array(prefix.length + body.length);
  combined.set(prefix, 0);
  combined.set(body, prefix.length);
  return combined;
}

export function signPqReleaseManifest(privateKey: string, payload: string | Uint8Array): string {
  const secretKey = decodeBase64Url(privateKey.trim());
  if (!secretKey || secretKey.length !== ML_DSA_87_SECRET_KEY_BYTES) {
    throw new Error("Invalid ML-DSA-87 release secret key");
  }
  const signature = ml_dsa87.sign(domainSeparatedReleasePayload(payload), secretKey);
  return Buffer.from(signature).toString("base64url");
}

export function verifyPqReleaseManifest(
  publicKey: string,
  payload: string | Uint8Array,
  signature: string
): boolean {
  const pk = decodeBase64Url(publicKey.trim());
  const sig = decodeBase64Url(signature.trim());
  if (
    !pk ||
    pk.length !== ML_DSA_87_PUBLIC_KEY_BYTES ||
    !sig ||
    sig.length !== ML_DSA_87_SIGNATURE_BYTES
  ) {
    return false;
  }
  try {
    return ml_dsa87.verify(sig, domainSeparatedReleasePayload(payload), pk);
  } catch {
    return false;
  }
}

export function assertPqReleaseKeyPairMatches(publicKey: string, privateKey: string): void {
  if (!isValidPqReleasePublicKey(publicKey)) {
    throw new Error("Invalid ML-DSA-87 release public key");
  }
  if (!isValidPqReleaseSecretKey(privateKey)) {
    throw new Error("Invalid ML-DSA-87 release secret key");
  }
  const challenge = "cybara-mldsa87-keypair-self-check";
  const sig = signPqReleaseManifest(privateKey, challenge);
  if (!verifyPqReleaseManifest(publicKey, challenge, sig)) {
    throw new Error("ML-DSA-87 public and private release keys do not match");
  }
}

export function parseChecksumManifest(
  content: string
): Map<string, { algorithm: "sha256" | "sha512"; digest: string }> {
  const entries = new Map<string, { algorithm: "sha256" | "sha512"; digest: string }>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([0-9a-fA-F]{64}|[0-9a-fA-F]{128})\s+\*?(.+)$/);
    if (!match?.[1] || !match[2]) continue;
    const digest = match[1].toLowerCase();
    const algorithm = digest.length === 128 ? "sha512" : "sha256";
    entries.set(match[2].trim(), { algorithm, digest });
  }
  return entries;
}

export function verifyPqReleaseArtifact(input: {
  assetName: string;
  assetBytes: Uint8Array;
  manifestText: string;
  manifestSignature: string;
  publicKeyText: string;
}): {
  ok: boolean;
  algorithm?: "sha256" | "sha512";
  digest?: string;
  reason?: string;
} {
  const publicKey = parsePqReleasePublicKeyFile(input.publicKeyText);
  if (!publicKey) {
    return { ok: false, reason: "Invalid ML-DSA-87 public key file" };
  }
  if (!verifyPqReleaseManifest(publicKey, input.manifestText, input.manifestSignature)) {
    return { ok: false, reason: "ML-DSA-87 signature verification failed for checksum manifest" };
  }
  const entries = parseChecksumManifest(input.manifestText);
  const entry = entries.get(input.assetName);
  if (!entry) {
    return {
      ok: false,
      reason: `Asset "${input.assetName}" not found in signed checksum manifest`,
    };
  }
  const actual = createHash(entry.algorithm).update(input.assetBytes).digest("hex");
  if (actual !== entry.digest) {
    return {
      ok: false,
      algorithm: entry.algorithm,
      digest: actual,
      reason: `${entry.algorithm.toUpperCase()} digest mismatch for "${input.assetName}"`,
    };
  }
  return { ok: true, algorithm: entry.algorithm, digest: actual };
}

export function getPostQuantumStatus(): PostQuantumStatus {
  return {
    enabled: true,
    suite: PQ_SUITE,
    compliance: "NSA CNSA 2.0 / NIST FIPS 203 & FIPS 204",
    kem: {
      algorithm: PQ_KEM_ALGORITHM,
      standard: "NIST FIPS 203 (NSA CNSA 2.0)",
      securityLevel: "NIST Level 5 (256-bit equivalent)",
    },
    signature: {
      algorithm: PQ_SIGNATURE_ALGORITHM,
      standard: "NIST FIPS 204 (NSA CNSA 2.0)",
      securityLevel: "NIST Level 5 (256-bit equivalent)",
    },
    symmetric: {
      cipher: "AES-256-GCM",
      kdf: "HKDF-SHA-512",
      keyBackupKdf: "scrypt-N32768 (256-bit salt)",
      securityLevel: "NSA CNSA 2.0 / Grover-resistant (128-bit PQ)",
    },
    releaseSigning: {
      algorithm: PQ_RELEASE_SIGNATURE_ALGORITHM,
      standard: "NIST FIPS 204 (NSA CNSA 2.0)",
      digest: "SHA-512",
      securityLevel: "NIST Level 5 (256-bit equivalent)",
    },
    backupIntegrity: {
      algorithm: PQ_SIGNATURE_ALGORITHM,
      digest: "SHA-512",
    },
  };
}
