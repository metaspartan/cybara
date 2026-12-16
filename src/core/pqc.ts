import { createHash, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from "crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";

export const PQ_HYBRID_SUITE = "X25519+ML-KEM-768+ML-DSA-65/AES-256-GCM/HKDF-SHA-512";
export const PQ_KEM_ALGORITHM = "X25519+ML-KEM-768";
export const PQ_SIGNATURE_ALGORITHM = "ML-DSA-65";
export const ML_KEM_768_PUBLIC_KEY_BYTES = 1184;
export const ML_KEM_768_SECRET_KEY_BYTES = 2400;
export const ML_KEM_768_CIPHERTEXT_BYTES = 1088;
export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_65_SECRET_KEY_BYTES = 4032;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

export interface PqKemKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface PqSigningKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface HybridKemEncapsulation {
  sharedKey: string;
  kemCiphertext: string;
  algorithm: typeof PQ_KEM_ALGORITHM;
}

export interface PostQuantumStatus {
  enabled: boolean;
  suite: string;
  kem: {
    algorithm: string;
    standard: string;
    hybridClassical: string;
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

function combineHybridSecrets(input: {
  classicalSecret: Buffer;
  pqSecret: Uint8Array;
  kemCiphertext: Uint8Array;
  salt: string;
  info: string;
}): string {
  const transcriptHash = createHash("sha512").update(input.kemCiphertext).digest();
  const ikm = Buffer.concat([input.classicalSecret, Buffer.from(input.pqSecret), transcriptHash]);
  return Buffer.from(
    hkdfSync("sha512", ikm, Buffer.from(input.salt, "utf8"), Buffer.from(input.info, "utf8"), 32)
  ).toString("base64url");
}

export function generatePqKemKeyPair(): PqKemKeyPair {
  const pair = ml_kem768.keygen();
  return {
    publicKey: Buffer.from(pair.publicKey).toString("base64url"),
    privateKey: Buffer.from(pair.secretKey).toString("base64url"),
  };
}

export function isValidPqKemPublicKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded);
  return bytes !== null && bytes.length === ML_KEM_768_PUBLIC_KEY_BYTES;
}

export function encapsulateHybridSharedKey(input: {
  localX25519PrivateKey: string;
  remoteX25519PublicKey: string;
  remotePqKemPublicKey: string;
  salt: string;
  info: string;
}): HybridKemEncapsulation {
  const pqPublicKey = decodeBase64Url(input.remotePqKemPublicKey);
  if (!pqPublicKey || pqPublicKey.length !== ML_KEM_768_PUBLIC_KEY_BYTES) {
    throw new Error("Invalid ML-KEM-768 public key");
  }
  const classicalSecret = diffieHellman({
    privateKey: createPrivateKey(input.localX25519PrivateKey),
    publicKey: createPublicKey(input.remoteX25519PublicKey),
  });
  const encapsulated = ml_kem768.encapsulate(pqPublicKey);
  const sharedKey = combineHybridSecrets({
    classicalSecret,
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

export function decapsulateHybridSharedKey(input: {
  localX25519PrivateKey: string;
  remoteX25519PublicKey: string;
  localPqKemPrivateKey: string;
  kemCiphertext: string;
  salt: string;
  info: string;
}): string {
  const secretKey = decodeBase64Url(input.localPqKemPrivateKey);
  if (!secretKey || secretKey.length !== ML_KEM_768_SECRET_KEY_BYTES) {
    throw new Error("Invalid ML-KEM-768 secret key");
  }
  const cipherText = decodeBase64Url(input.kemCiphertext);
  if (!cipherText || cipherText.length !== ML_KEM_768_CIPHERTEXT_BYTES) {
    throw new Error("Invalid ML-KEM-768 ciphertext");
  }
  const classicalSecret = diffieHellman({
    privateKey: createPrivateKey(input.localX25519PrivateKey),
    publicKey: createPublicKey(input.remoteX25519PublicKey),
  });
  const pqSecret = ml_kem768.decapsulate(cipherText, secretKey);
  return combineHybridSecrets({
    classicalSecret,
    pqSecret,
    kemCiphertext: cipherText,
    salt: input.salt,
    info: input.info,
  });
}

export function generatePqSigningKeyPair(): PqSigningKeyPair {
  const pair = ml_dsa65.keygen();
  return {
    publicKey: Buffer.from(pair.publicKey).toString("base64url"),
    privateKey: Buffer.from(pair.secretKey).toString("base64url"),
  };
}

export function isValidPqSigningPublicKey(encoded: string): boolean {
  const bytes = decodeBase64Url(encoded);
  return bytes !== null && bytes.length === ML_DSA_65_PUBLIC_KEY_BYTES;
}

export function signPqPayload(privateKey: string, payload: string | Uint8Array): string {
  const secretKey = decodeBase64Url(privateKey);
  if (!secretKey || secretKey.length !== ML_DSA_65_SECRET_KEY_BYTES) {
    throw new Error("Invalid ML-DSA-65 secret key");
  }
  const signature = ml_dsa65.sign(toBytes(payload), secretKey);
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
    pk.length !== ML_DSA_65_PUBLIC_KEY_BYTES ||
    !sig ||
    sig.length !== ML_DSA_65_SIGNATURE_BYTES
  ) {
    return false;
  }
  try {
    return ml_dsa65.verify(sig, toBytes(payload), pk);
  } catch {
    return false;
  }
}

export function getPostQuantumStatus(): PostQuantumStatus {
  return {
    enabled: true,
    suite: PQ_HYBRID_SUITE,
    kem: {
      algorithm: "ML-KEM-768",
      standard: "NIST FIPS 203",
      hybridClassical: "X25519",
      securityLevel: "NIST Level 3 (192-bit equivalent)",
    },
    signature: {
      algorithm: "ML-DSA-65",
      standard: "NIST FIPS 204",
      securityLevel: "NIST Level 3 (192-bit equivalent)",
    },
    symmetric: {
      cipher: "AES-256-GCM",
      kdf: "HKDF-SHA-512",
      keyBackupKdf: "scrypt-N32768 (256-bit salt)",
      securityLevel: "CNSA 2.0 / Grover-resistant (128-bit PQ)",
    },
  };
}
