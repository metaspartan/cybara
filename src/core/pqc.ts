import { createHash, hkdfSync } from "crypto";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";

export const PQ_SUITE = "ML-KEM-1024+ML-DSA-87/AES-256-GCM/HKDF-SHA-512";
export const PQ_KEM_ALGORITHM = "ML-KEM-1024";
export const PQ_SIGNATURE_ALGORITHM = "ML-DSA-87";
export const PQ_RELEASE_SIGNATURE_ALGORITHM = "ML-DSA-87";
export const PQ_RELEASE_PUBLIC_KEY_HEADER = "cybara-mldsa87-pub-v1";
const PQ_RELEASE_SIGNING_DOMAIN = "cybara-release-mldsa87-v1:";
export const CYBARA_PINNED_PQ_RELEASE_PUBLIC_KEYS: readonly string[] = [
  "1XQchQdhKTViwgcMF4IImREeLpgApdpzJ9zz6dM54-I7P2AIepet1A3uWkSkg5ksET1HDk6x_UYXHyM-5SR0jA_4clj5ROq76CclKalQZ-xA48A2JVETfb1rpD4hs3t3C2dyJPpaE00KCdFacyz8Wi3NDViQYOk1TooWuAK3TJCFOk4sBMK8Cq-KNcVS2Z4H1QzrcrFBwX_7tGI1wvCdUJd-JoXXwiaIp0uPqig-l7twjyKpJzPeOXkd6NPEa8M-IxA4DxrKumYuFiJQhQ9ZIo8wAcaFJrKrD0TkIXP1PlOogqZQlvyCmhzopky7V1saHtoab1b0eKIXr5foJDpQBJwMDYuSRsbYckthXmWRLhCsNWkwYrAMmbrPVBRFWS-MTPIcaYc10nboRKo6HbSOEMUJW8I-ic0ZLHsE5OSQqjtG7UpPscu-B-rYJtUzWC3suvqy-QYiVNHTu6BRGmixDqlpDIay10kbgd9NO7V2nwoa_AnzAOM40TrtbxYPlRxMxsZRq8xrgBdcScOnsm3ZNchD4w57vQM9XEHfqh7qUovCRlEXZ-ep5NMa7Wf5g1NXpNJ5WIL_VRkDlilOqvi2pXxlPsyl5nxO18g1-mq580lkXTuNIFCTftuxEGRkmS_WMXj6tpNSuOE05X-sUBdA3ppNsKygyVFgAzNAnzt_VFbV2vbdtU56xhSuwVmd-pvm37DqclbUBbwoBefiVTZBj_ag-BZqBiZMbBs5gGfEmpvGbnU1WjE0nvvgjveu2WZPfNOybIlwB-MrNbp3gKyYHeJ5jEQeBp5eTayJdOk26bDLhYzPnP_mQdjefzRHREwCcaPe5EuBeSvQDlNIzUZuwVzIhQEQVGh3-ob0G9RDSJ-E-EaaPe3aTXe5BkblpKoEeZLYiO3m9ZUu9WwwirCOUViXWaVEy5u86Epiya50MCD_gh2CHUdeK4sDFCyXIQmqFq18LjZPilO7hepLcnMisNRlL5zIhq6svFpxovyzGcqblI0RlGno4ivE1JpxFAmbsP81riIO5tvPV6QeVjg8937R9DPkQ7l1r8OVR8v5o8dHbnC5HsHoT5DHI7b7WGGRxb7UAe6eY-9Rv7aC7B03BdADw942beBspYBdZnk_1WazONadx6NOuF5b8yZkX5bgcJALoCv5mkkRoUaFddaX4wSxYZxTQfE7tTtC9JK3jQCndjfu2BZsB9d1c-nx9P2HFqXNY9R-rkG4q4kNuOQ1u4-L3IXjO_Gk1bmH49uYvpvIfdYScV-R7xzX6LsiOiq8H761GRYe5u5Yvf7wxM_FGPI0zrmIkSwTRhAVihUWdx-Llh0aJiEfzWXYuAMo5CS0m5rc-aai2ejkM12LwHuaXxR7HZYRxQQNQvJfSY5C_8JjCufwEFs9QUkpSXONOkFrABVW-fUJeF4UT5YidoFrWTQPs9YRoTMLdkk3noC6zmjVfHwFp8nlbgrLBJcvIB4LGtLSIc363HexVmEdgXmxZNFDfJ9ce-a8KwvfIGpoLw1W_87z7khiU0BkXSsWUlub35DazMYk0EKIbaDZru_U32-eUhZIVLsyuD-BU5MEoSnP5Gl5b9efMAhLYAMQgh4UOTR3NNu39tR4MrYzq_YvG8XU2VkBVk1TqGQtXmCRATRnbFSbqmQdJYt8ZQkWKJO0ppSQ81Ghd2NwbiuRtmTyU6EVK1ipfidXpZWSpqIwxKaErhr3-NqRQA0xvBGcDfDkZYFDFYK_fCVa2-qolCcX0fcd1JlNAwoMQj-YlAUiVo-znEEyeeV8rO_zr4Qa9NkAtsi75gEEHqvJiqdOBjGwwSOc1_nF8mk4cNkDZq2-S0lBjmNaU4O2j5imIuoC1tR_EEoAO6iYcy0mdD67H3O8BERC_A45q0aaooFYCGI0vqY2zfHId_gMuYqkQCUKBdacKQKXCrIJpjkp7wp3n2R9xqLCKUE1rBvIzuYANNm_BWiIoGtCtw2SmKOeNsC46UOwXKYiZatdJxETSdOw2-KfKPimCkwleNs6sSlX-cpmCQfCU91xGu7f5Uc1m_Wv6QjEE4qG-u86DlVckef17RfrqhN4R8NmqAc2NaD_JW0E-o6doH1ItT7eJ4RE006mK1DcRXeUJQMOTTMxvZqPZLWN6YQBDAwVrvQayx2hVy3yBvV9IXBBRXrWSu3eGJhbjpYkTabBRGk3gt46WaMS1grskcb9VbWtUDklCQEoWr03CrUiCnZiy_995kGUBN-gCR-pYhF9oJBQkAW_mL_vJaH272Peuk8WWH0hh-ApH0xRUkPqE3JppJOuz6kAFNQDMzSf9cKlvTDeLoR8ksdzjhpWtJptr1xUVAUaCuu1O7_m8YbQkqJ4L9gtZEPjKZMIdN7B2YUMn8ql8dUYrbocJAdfOkpK1mhHo4ACLrmIdcI27MkdXIEO9HH8Rq3WlJqq9SbxD6APOlcHOYJEXReGQoCUw0-1HL5wrNNJtFrX9F0kZYRjDzU1K04w7wnTie4znTCUwfylPagnu3tjqUgJOP7BL38IiEL7xTRpQK5Ufpu7FVdBNb5nDrceI4d4HP7YfnGIMMoHE0kcdiZy1IkYz5nbDHRuf7ZjZIG4tpZswcWDIc5t2C9OJGwh3_1WZzEbuD-mCF5nia_yKqRujnpfIMoHUgddwhLAxK-BK6c077XcibSghzzjO2xLHENoQGEF3GKE-75Pt0J-4_9fpGPV-tOTa4EMLKCCJVfyvctd6aDUcET96OjRyVxLMgWKMSSJOuEtqEco_vgtfTqfYcDxutQzLNXJwZ3N1EwfO-eU4btCFf_tbBv-4RmjhmqG_ZcF-_28rAaKJN6ZYehQib0IlwkBErba7g_SyC0MV-CAiAtpbFXPyqD92uu505EONNsPcthk90uWqMKH_ZNDn-Jo2iS-shTvvPCU9IKBqJrsTObV0dhMSG2AcsCwJTldbmYY0tjvxYlelt-naonwmT3T9fc_UuNHCWau_8NIjKMRUW7oeIkV0XlLPdyXY1BnmNHhTXqS3fHg47K0kEvTozpvFOxlT2FsoTqx2Po2_C7Sqqlva9mQ6qdV3a0abEoriX3Uw5q4Jq_MSMd0nthRe83pQqq_D9vPpnHB_xIILKbctkB70o0aqtbQPnLZdWCLxBfr3CE3QM1J7q8PdsoDxs605EdECYf5mASBOYvVHwIewDqK9D46NEDmnOS0M5lnlC3x8dZ4DkhcqXyoqlyHRDpqENG6JjUgFKdRO6lEuRKfg5KvQKHl_Xw55vq5OI3VDfqH3RB-W6Nh0TUSSj0uHXOLjWvyPyhMKM_wEKmzeSRi_fHbPJDKALgeCyJnuvERMI9XCoCdM0MxcVDQcT36MZ83KKXMP15-HeYmcOIv9cwaHRnChBfNsRN2Migp7MSE-ST-eIQVJv8hC18gmpLvNbzjBELbMVvo9pgjrBy9oMXJMPeRmm_ceV7uoJiIhNM_9daK9tMM",
];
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

export function verifyPqReleaseArtifactWithPinnedKeys(input: {
  assetName: string;
  assetBytes: Uint8Array;
  manifestText: string;
  manifestSignature: string;
  trustedPublicKeys?: readonly string[];
  fetchedPublicKeyText?: string;
}): {
  ok: boolean;
  algorithm?: "sha256" | "sha512";
  digest?: string;
  reason?: string;
} {
  const pinnedKeys = (input.trustedPublicKeys ?? CYBARA_PINNED_PQ_RELEASE_PUBLIC_KEYS)
    .map((key) => parsePqReleasePublicKeyFile(key))
    .filter((key): key is string => key !== null);
  if (pinnedKeys.length === 0) {
    return { ok: false, reason: "No valid pinned ML-DSA-87 release public keys configured" };
  }
  if (input.fetchedPublicKeyText !== undefined) {
    const fetchedKey = parsePqReleasePublicKeyFile(input.fetchedPublicKeyText);
    if (!fetchedKey || !pinnedKeys.includes(fetchedKey)) {
      return {
        ok: false,
        reason: "Release public key does not match any pinned Cybara ML-DSA-87 release key",
      };
    }
  }
  for (const publicKey of pinnedKeys) {
    if (verifyPqReleaseManifest(publicKey, input.manifestText, input.manifestSignature)) {
      return verifyPqReleaseArtifact({
        assetName: input.assetName,
        assetBytes: input.assetBytes,
        manifestText: input.manifestText,
        manifestSignature: input.manifestSignature,
        publicKeyText: publicKey,
      });
    }
  }
  return {
    ok: false,
    reason: "ML-DSA-87 signature does not verify against any pinned Cybara release key",
  };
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
