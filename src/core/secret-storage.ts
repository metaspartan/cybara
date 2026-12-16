import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes, scryptSync } from "crypto";
import { secureDir } from "./paths";

const ENVELOPE_PREFIX = "cybara-secret:v1:";
const WRAPPED_KEY_PREFIX_V1 = "cybara-keybackup:v1:";
const WRAPPED_KEY_PREFIX_V2 = "cybara-keybackup:v2:";
const WRAPPED_KEY_V1_ITERATIONS = 310_000;
const WRAPPED_KEY_V2_SCRYPT_OPTIONS = {
  N: 32_768,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
} as const;
const KEY_FILE = join(secureDir, "storage.key");
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES_V1 = 16;
const SALT_BYTES_V2 = 32;

let cachedKey: Buffer | undefined;

function restrictPath(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {}
}

function readExistingKey(): Buffer {
  const existing = readFileSync(KEY_FILE);
  if (existing.length !== KEY_BYTES) {
    throw new Error("The credential encryption key is invalid");
  }
  restrictPath(KEY_FILE, 0o600);
  cachedKey = existing;
  return existing;
}

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  mkdirSync(secureDir, { recursive: true, mode: 0o700 });
  restrictPath(secureDir, 0o700);
  if (existsSync(KEY_FILE)) return readExistingKey();
  const created = randomBytes(KEY_BYTES);
  try {
    writeFileSync(KEY_FILE, created, { mode: 0o600, flag: "wx" });
  } catch {
    if (existsSync(KEY_FILE)) return readExistingKey();
    throw new Error("The credential encryption key could not be created");
  }
  restrictPath(KEY_FILE, 0o600);
  cachedKey = created;
  return created;
}

export function isSealedSecret(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(ENVELOPE_PREFIX);
}

export function sealSecret(value: string, context: string): string {
  if (!value || isSealedSecret(value)) return value;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", loadKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  return `${ENVELOPE_PREFIX}${payload}`;
}

export function isWrappedStorageKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith(WRAPPED_KEY_PREFIX_V2) || value.startsWith(WRAPPED_KEY_PREFIX_V1))
  );
}

export function wrapStorageKey(key: Buffer, password: string): string {
  if (key.length !== KEY_BYTES) {
    throw new Error("The credential encryption key is invalid");
  }
  if (!password.trim()) {
    throw new Error("A password is required to protect the credential encryption key");
  }
  const salt = randomBytes(SALT_BYTES_V2);
  const iv = randomBytes(IV_BYTES);
  const derived = scryptSync(password, salt, KEY_BYTES, WRAPPED_KEY_V2_SCRYPT_OPTIONS);
  const cipher = createCipheriv("aes-256-gcm", derived, iv);
  cipher.setAAD(Buffer.from(WRAPPED_KEY_PREFIX_V2, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  const payload = Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  return `${WRAPPED_KEY_PREFIX_V2}${payload}`;
}

export function unwrapStorageKey(value: string, password: string): Buffer {
  if (!isWrappedStorageKey(value)) {
    throw new Error("The protected credential key payload is invalid");
  }
  const isV2 = value.startsWith(WRAPPED_KEY_PREFIX_V2);
  const prefix = isV2 ? WRAPPED_KEY_PREFIX_V2 : WRAPPED_KEY_PREFIX_V1;
  const saltBytes = isV2 ? SALT_BYTES_V2 : SALT_BYTES_V1;
  const payload = Buffer.from(value.slice(prefix.length), "base64url");
  if (payload.length <= saltBytes + IV_BYTES + TAG_BYTES) {
    throw new Error("The protected credential key payload is invalid");
  }
  const salt = payload.subarray(0, saltBytes);
  const iv = payload.subarray(saltBytes, saltBytes + IV_BYTES);
  const tag = payload.subarray(saltBytes + IV_BYTES, saltBytes + IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(saltBytes + IV_BYTES + TAG_BYTES);
  const derived = isV2
    ? scryptSync(password, salt, KEY_BYTES, WRAPPED_KEY_V2_SCRYPT_OPTIONS)
    : pbkdf2Sync(password, salt, WRAPPED_KEY_V1_ITERATIONS, KEY_BYTES, "sha256");
  const decipher = createDecipheriv("aes-256-gcm", derived, iv);
  if (isV2) {
    decipher.setAAD(Buffer.from(WRAPPED_KEY_PREFIX_V2, "utf8"));
  }
  decipher.setAuthTag(tag);
  let key: Buffer;
  try {
    key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("The backup password is incorrect or the protected key is corrupted");
  }
  if (key.length !== KEY_BYTES) {
    throw new Error("The backup password is incorrect or the protected key is corrupted");
  }
  return key;
}

export function openSecret(value: string, context: string): string {
  if (!isSealedSecret(value)) return value;
  const payload = Buffer.from(value.slice(ENVELOPE_PREFIX.length), "base64url");
  if (payload.length <= IV_BYTES + TAG_BYTES) {
    throw new Error("The encrypted credential is invalid");
  }
  const iv = payload.subarray(0, IV_BYTES);
  const tag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", loadKey(), iv);
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
