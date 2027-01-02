import { Database } from "bun:sqlite";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { basename, dirname, join, relative, resolve, sep } from "path";
import { cybaraDir } from "./paths";
import {
  generatePqSigningKeyPair,
  isValidPqSigningPublicKey,
  PQ_SIGNATURE_ALGORITHM,
  signPqPayload,
  verifyPqPayload,
  type PqSigningKeyPair,
} from "./pqc";
import { unwrapStorageKey, wrapStorageKey } from "./secret-storage";

export type SystemBackupKeyProtection = "local" | "password";

export interface SystemBackupIntegrity {
  algorithm: "ML-DSA-87";
  digestAlgorithm: "SHA-512";
  payloadSha512: string;
  publicKey: string;
  signature: string;
  passwordHmacSha512?: string;
}

export interface SystemBackupManifest {
  version: 1;
  id: string;
  label: string;
  createdAt: string;
  entries: string[];
  includesCredentials: true;
  keyProtection?: SystemBackupKeyProtection;
  integrity?: SystemBackupIntegrity;
}

export interface SystemBackupSummary extends SystemBackupManifest {
  bytes: number;
}

export interface SystemRestoreStatus {
  state: "idle" | "pending" | "completed" | "failed";
  backupId?: string;
  updatedAt?: string;
  error?: string;
}

const backupDirectoryName = "backups";
const payloadDirectoryName = "payload";
const manifestFileName = "manifest.json";
const pendingRestoreFileName = "restore-pending.json";
const restoreStatusFileName = "restore-status.json";
const excludedTopLevelNames = new Set([
  backupDirectoryName,
  "browser",
  "cache",
  "lsp",
  "logs",
  "models_dev_cache.json",
  "temp",
  "tool-results",
  "cybara.pid",
  "cybara.log",
  "cybargateway.log",
  pendingRestoreFileName,
  restoreStatusFileName,
  ".DS_Store",
]);
const managedSQLitePaths = new Set(["data/platform.db", "kanban.db", "memory/vectors.db"]);
const secureDirectoryName = "secure";
const storageKeyFileName = "storage.key";
const storageKeyRelativePath = `${secureDirectoryName}/${storageKeyFileName}`;
const protectedStorageKeyFileName = "storage.key.enc";
const protectedStorageKeyRelativePath = `${secureDirectoryName}/${protectedStorageKeyFileName}`;
const backupSigningKeyFileName = "backup-signing.pq.json";
const backupSigningKeyRelativePath = `${secureDirectoryName}/${backupSigningKeyFileName}`;
const BACKUP_INTEGRITY_DOMAIN = "cybara-backup-mldsa87-v1:";

interface BackupCopyOptions {
  root: string;
  snapshotManagedDatabases: boolean;
}

function backupsDirectory(root: string): string {
  return join(root, backupDirectoryName);
}

function ensurePrivateDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  try {
    chmodSync(path, 0o700);
  } catch {}
}

function safeTopLevelName(value: string): boolean {
  return (
    value.length > 0 &&
    value === basename(value) &&
    value !== "." &&
    value !== ".." &&
    !value.startsWith(".") &&
    !value.includes("\0") &&
    !excludedTopLevelNames.has(value)
  );
}

function safeBackupId(value: string): boolean {
  return /^backup_[a-z0-9_-]{8,80}$/.test(value);
}

function containedPath(root: string, child: string): string {
  const resolvedRoot = resolve(root);
  const resolvedChild = resolve(child);
  if (resolvedChild !== resolvedRoot && !resolvedChild.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error("Backup path escaped the configured data directory");
  }
  return resolvedChild;
}

function sqliteSnapshot(source: string, destination: string, root: string): void {
  rmSync(destination, { force: true });
  const database = new Database(source);
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    copyFileSync(source, destination, constants.COPYFILE_FICLONE);
    const snapshot = new Database(destination);
    try {
      snapshot.exec("PRAGMA journal_mode = DELETE");
    } finally {
      snapshot.close();
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "SQLite snapshot failed";
    throw new Error(`Unable to snapshot ${portableRelativePath(root, source)}: ${detail}`);
  } finally {
    database.close();
  }
  try {
    chmodSync(destination, 0o600);
  } catch {}
}

function portableRelativePath(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

function isManagedSQLiteDatabase(source: string, options: BackupCopyOptions): boolean {
  return managedSQLitePaths.has(portableRelativePath(options.root, source));
}

function skipSQLiteSidecar(source: string, options: BackupCopyOptions): boolean {
  if (source.endsWith(".db-shm") || source.endsWith(".db-journal")) return true;
  if (!source.endsWith(".db-wal")) return false;
  return (
    options.snapshotManagedDatabases &&
    isManagedSQLiteDatabase(source.slice(0, -"-wal".length), options)
  );
}

function excludedNestedPath(source: string, options: BackupCopyOptions): boolean {
  const path = portableRelativePath(options.root, source);
  if (path === protectedStorageKeyRelativePath) return true;
  if (path === backupSigningKeyRelativePath) return true;
  if (!options.snapshotManagedDatabases) return false;
  if (path === storageKeyRelativePath) return true;
  return path === "memory/transformers" || path.startsWith("memory/transformers/");
}

function copyBackupEntry(source: string, destination: string, options: BackupCopyOptions): void {
  const stats = lstatSync(source);
  if (stats.isSymbolicLink()) return;
  if (stats.isDirectory()) {
    if (excludedNestedPath(source, options)) return;
    ensurePrivateDirectory(destination);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const entrySource = join(source, entry.name);
      if (skipSQLiteSidecar(entrySource, options) || excludedNestedPath(entrySource, options))
        continue;
      copyBackupEntry(entrySource, join(destination, entry.name), options);
    }
    return;
  }
  if (!stats.isFile()) return;
  ensurePrivateDirectory(dirname(destination));
  if (
    source.endsWith(".db") &&
    options.snapshotManagedDatabases &&
    isManagedSQLiteDatabase(source, options)
  ) {
    sqliteSnapshot(source, destination, options.root);
    return;
  }
  copyFileSync(source, destination);
}

function removeStagedStorageKey(payloadPath: string): void {
  const payloadSecurePath = join(payloadPath, secureDirectoryName);
  if (existsSync(join(payloadSecurePath, protectedStorageKeyFileName))) {
    rmSync(join(payloadSecurePath, storageKeyFileName), { force: true });
  }
}

function removeManagedSQLiteSidecars(root: string): void {
  for (const path of managedSQLitePaths) {
    const databasePath = join(root, ...path.split("/"));
    rmSync(`${databasePath}-wal`, { force: true });
    rmSync(`${databasePath}-shm`, { force: true });
    rmSync(`${databasePath}-journal`, { force: true });
  }
}

function directoryBytes(path: string): number {
  if (!existsSync(path)) return 0;
  const stats = lstatSync(path);
  if (stats.isSymbolicLink()) return 0;
  if (stats.isFile()) return stats.size;
  if (!stats.isDirectory()) return 0;
  return readdirSync(path).reduce((total, entry) => total + directoryBytes(join(path, entry)), 0);
}

function readLocalBackupSigningKey(root: string): PqSigningKeyPair | null {
  const keyPath = join(root, secureDirectoryName, backupSigningKeyFileName);
  if (!existsSync(keyPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(keyPath, "utf8")) as {
      algorithm?: unknown;
      publicKey?: unknown;
      privateKey?: unknown;
    };
    if (
      parsed.algorithm === PQ_SIGNATURE_ALGORITHM &&
      typeof parsed.publicKey === "string" &&
      typeof parsed.privateKey === "string" &&
      isValidPqSigningPublicKey(parsed.publicKey) &&
      parsed.privateKey.length > 0
    ) {
      return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
    }
  } catch {}
  return null;
}

function loadOrCreateBackupSigningKey(root: string): PqSigningKeyPair {
  const existing = readLocalBackupSigningKey(root);
  if (existing) return existing;
  const generated = generatePqSigningKeyPair();
  const securePath = join(root, secureDirectoryName);
  ensurePrivateDirectory(securePath);
  const keyPath = join(securePath, backupSigningKeyFileName);
  writeFileSync(
    keyPath,
    `${JSON.stringify({ algorithm: PQ_SIGNATURE_ALGORITHM, ...generated }, null, 2)}\n`,
    { mode: 0o600 }
  );
  try {
    chmodSync(keyPath, 0o600);
  } catch {}
  return generated;
}

function collectPayloadFiles(
  root: string,
  current: string,
  skipStagedStorageKey: boolean
): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (entry.isSymbolicLink()) continue;
    const full = join(current, entry.name);
    const rel = portableRelativePath(root, full);
    if (skipStagedStorageKey && rel === storageKeyRelativePath) continue;
    if (entry.isDirectory()) {
      results.push(...collectPayloadFiles(root, full, skipStagedStorageKey));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function computeBackupPayloadSha512(payloadPath: string): string {
  const skipStagedStorageKey = existsSync(
    join(payloadPath, secureDirectoryName, protectedStorageKeyFileName)
  );
  const hash = createHash("sha512");
  const files = existsSync(payloadPath)
    ? collectPayloadFiles(payloadPath, payloadPath, skipStagedStorageKey)
    : [];
  for (const rel of files) {
    const data = readFileSync(join(payloadPath, ...rel.split("/")));
    hash.update(`file:${rel}\0${data.byteLength}\0`);
    hash.update(data);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function backupIntegrityMessage(input: {
  id: string;
  createdAt: string;
  entries: string[];
  keyProtection?: SystemBackupKeyProtection;
  payloadSha512: string;
}): string {
  return `${BACKUP_INTEGRITY_DOMAIN}${JSON.stringify({
    version: 1,
    id: input.id,
    createdAt: input.createdAt,
    entries: [...input.entries].sort(),
    keyProtection: input.keyProtection ?? "local",
    payloadSha512: input.payloadSha512,
  })}`;
}

function parseManifestIntegrity(raw: unknown): SystemBackupIntegrity | undefined | null {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  if (
    candidate.algorithm !== PQ_SIGNATURE_ALGORITHM ||
    candidate.digestAlgorithm !== "SHA-512" ||
    typeof candidate.payloadSha512 !== "string" ||
    !/^[0-9a-f]{128}$/.test(candidate.payloadSha512) ||
    typeof candidate.publicKey !== "string" ||
    !isValidPqSigningPublicKey(candidate.publicKey) ||
    typeof candidate.signature !== "string" ||
    candidate.signature.length === 0 ||
    (candidate.passwordHmacSha512 !== undefined &&
      (typeof candidate.passwordHmacSha512 !== "string" ||
        !/^[0-9a-f]{128}$/.test(candidate.passwordHmacSha512)))
  ) {
    return null;
  }
  return {
    algorithm: "ML-DSA-87",
    digestAlgorithm: "SHA-512",
    payloadSha512: candidate.payloadSha512,
    publicKey: candidate.publicKey,
    signature: candidate.signature,
    ...(typeof candidate.passwordHmacSha512 === "string"
      ? { passwordHmacSha512: candidate.passwordHmacSha512 }
      : {}),
  };
}

function readManifest(backupPath: string): SystemBackupManifest | null {
  try {
    const parsed = JSON.parse(
      readFileSync(join(backupPath, manifestFileName), "utf8")
    ) as Partial<SystemBackupManifest>;
    if (
      parsed.version !== 1 ||
      typeof parsed.id !== "string" ||
      !safeBackupId(parsed.id) ||
      typeof parsed.label !== "string" ||
      typeof parsed.createdAt !== "string" ||
      !Array.isArray(parsed.entries) ||
      !parsed.entries.every((entry) => typeof entry === "string" && safeTopLevelName(entry))
    ) {
      return null;
    }
    const integrity = parseManifestIntegrity(parsed.integrity);
    if (integrity === null) return null;
    return {
      version: 1,
      id: parsed.id,
      label: parsed.label,
      createdAt: parsed.createdAt,
      entries: parsed.entries,
      includesCredentials: true,
      keyProtection:
        parsed.keyProtection === "password" || parsed.keyProtection === "local"
          ? parsed.keyProtection
          : undefined,
      integrity,
    };
  } catch {
    return null;
  }
}

function computeBackupPasswordHmac(storageKey: Buffer, message: string): string {
  return createHmac("sha512", storageKey).update(message).digest("hex");
}

function verifyBackupPasswordHmac(
  storageKey: Buffer,
  message: string,
  expectedHex: string
): boolean {
  const actual = Buffer.from(computeBackupPasswordHmac(storageKey, message), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function verifySystemBackupIntegrity(
  backupId: string,
  root = cybaraDir,
  options?: { password?: string; unlockedStorageKey?: Buffer }
): { ok: boolean; signed: boolean; reason?: string } {
  const backupPath = backupPathForId(root, backupId);
  const manifest = readManifest(backupPath);
  if (!manifest) {
    return { ok: false, signed: false, reason: "Backup manifest is missing or malformed" };
  }
  if (!manifest.integrity) {
    return { ok: true, signed: false };
  }
  const { integrity } = manifest;
  const payloadPath = join(backupPath, payloadDirectoryName);
  const actualSha512 = computeBackupPayloadSha512(payloadPath);
  if (actualSha512 !== integrity.payloadSha512) {
    return {
      ok: false,
      signed: true,
      reason: "Backup payload SHA-512 digest mismatch (backup may be corrupted or tampered)",
    };
  }
  const message = backupIntegrityMessage({
    id: manifest.id,
    createdAt: manifest.createdAt,
    entries: manifest.entries,
    keyProtection: manifest.keyProtection,
    payloadSha512: integrity.payloadSha512,
  });
  if (!verifyPqPayload(integrity.publicKey, message, integrity.signature)) {
    return {
      ok: false,
      signed: true,
      reason: "Backup ML-DSA-87 signature verification failed",
    };
  }
  const localKey = readLocalBackupSigningKey(root);
  if (localKey && localKey.publicKey === integrity.publicKey) {
    return { ok: true, signed: true };
  }
  let portableKey: Buffer | null = options?.unlockedStorageKey ?? null;
  if (!portableKey && options?.password?.trim()) {
    const protectedKeyPath = join(payloadPath, secureDirectoryName, protectedStorageKeyFileName);
    if (existsSync(protectedKeyPath)) {
      try {
        portableKey = unwrapStorageKey(readFileSync(protectedKeyPath, "utf8"), options.password);
      } catch {
        return {
          ok: false,
          signed: true,
          reason: "Backup password authentication failed",
        };
      }
    }
  }
  if (
    portableKey &&
    integrity.passwordHmacSha512 &&
    verifyBackupPasswordHmac(portableKey, message, integrity.passwordHmacSha512)
  ) {
    return { ok: true, signed: true };
  }
  return {
    ok: false,
    signed: true,
    reason: "Backup ML-DSA-87 signing key does not match this host's trusted backup key",
  };
}

function backupPathForId(root: string, backupId: string): string {
  if (!safeBackupId(backupId)) throw new Error("Invalid backup id");
  return containedPath(backupsDirectory(root), join(backupsDirectory(root), backupId));
}

export interface SystemBackupOptions {
  password?: string;
}

export function createSystemBackup(
  label = "Manual backup",
  root = cybaraDir,
  options?: SystemBackupOptions
): SystemBackupSummary {
  ensurePrivateDirectory(root);
  const backupsRoot = backupsDirectory(root);
  ensurePrivateDirectory(backupsRoot);
  const id = `backup_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
  const temporaryPath = containedPath(backupsRoot, join(backupsRoot, `.tmp-${id}`));
  const finalPath = backupPathForId(root, id);
  const payloadPath = join(temporaryPath, payloadDirectoryName);
  ensurePrivateDirectory(payloadPath);
  const entries: string[] = [];
  const copyOptions: BackupCopyOptions = {
    root,
    snapshotManagedDatabases: true,
  };
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!safeTopLevelName(entry.name) || entry.isSymbolicLink()) continue;
      const entrySource = join(root, entry.name);
      if (skipSQLiteSidecar(entrySource, copyOptions)) continue;
      copyBackupEntry(entrySource, join(payloadPath, entry.name), copyOptions);
      entries.push(entry.name);
    }
    let keyProtection: SystemBackupKeyProtection = "local";
    let wrappedStorageKeyBytes: Buffer | null = null;
    const password = options?.password?.trim() ? options.password : undefined;
    const storageKeyPath = join(root, secureDirectoryName, storageKeyFileName);
    if (password && existsSync(storageKeyPath)) {
      wrappedStorageKeyBytes = readFileSync(storageKeyPath);
      const wrapped = wrapStorageKey(wrappedStorageKeyBytes, password);
      const payloadSecurePath = join(payloadPath, secureDirectoryName);
      ensurePrivateDirectory(payloadSecurePath);
      writeFileSync(join(payloadSecurePath, protectedStorageKeyFileName), wrapped, {
        mode: 0o600,
      });
      if (!entries.includes(secureDirectoryName)) entries.push(secureDirectoryName);
      keyProtection = "password";
    }
    const createdAt = new Date().toISOString();
    const sortedEntries = entries.sort();
    const payloadSha512 = computeBackupPayloadSha512(payloadPath);
    const signingKey = loadOrCreateBackupSigningKey(root);
    const message = backupIntegrityMessage({
      id,
      createdAt,
      entries: sortedEntries,
      keyProtection,
      payloadSha512,
    });
    const signature = signPqPayload(signingKey.privateKey, message);
    const passwordHmacSha512 = wrappedStorageKeyBytes
      ? computeBackupPasswordHmac(wrappedStorageKeyBytes, message)
      : undefined;
    const manifest: SystemBackupManifest = {
      version: 1,
      id,
      label: label.trim().slice(0, 120) || "Manual backup",
      createdAt,
      entries: sortedEntries,
      includesCredentials: true,
      keyProtection,
      integrity: {
        algorithm: "ML-DSA-87",
        digestAlgorithm: "SHA-512",
        payloadSha512,
        publicKey: signingKey.publicKey,
        signature,
        ...(passwordHmacSha512 ? { passwordHmacSha512 } : {}),
      },
    };
    writeFileSync(join(temporaryPath, manifestFileName), `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
    });
    renameSync(temporaryPath, finalPath);
    return { ...manifest, bytes: directoryBytes(finalPath) };
  } catch (error) {
    rmSync(temporaryPath, { recursive: true, force: true });
    throw error;
  }
}

export function listSystemBackups(root = cybaraDir): SystemBackupSummary[] {
  const backupsRoot = backupsDirectory(root);
  if (!existsSync(backupsRoot)) return [];
  return readdirSync(backupsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && safeBackupId(entry.name))
    .map((entry) => {
      const path = backupPathForId(root, entry.name);
      const manifest = readManifest(path);
      return manifest ? { ...manifest, bytes: directoryBytes(path) } : null;
    })
    .filter((entry): entry is SystemBackupSummary => entry !== null)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export function deleteSystemBackup(backupId: string, root = cybaraDir): boolean {
  const path = backupPathForId(root, backupId);
  if (!existsSync(path)) return false;
  rmSync(path, { recursive: true, force: true });
  return true;
}

export function scheduleSystemRestore(
  backupId: string,
  root = cybaraDir,
  password?: string
): SystemRestoreStatus {
  const backupPath = backupPathForId(root, backupId);
  const manifest = readManifest(backupPath);
  if (!manifest) throw new Error("Backup is missing or invalid");
  const payloadSecurePath = join(backupPath, payloadDirectoryName, secureDirectoryName);
  const protectedKeyPath = join(payloadSecurePath, protectedStorageKeyFileName);
  const trimmedPassword = password?.trim() ? password : undefined;
  let unlockedStorageKey: Buffer | undefined;
  if (existsSync(protectedKeyPath)) {
    if (trimmedPassword) {
      unlockedStorageKey = unwrapStorageKey(
        readFileSync(protectedKeyPath, "utf8"),
        trimmedPassword
      );
    }
  } else if (trimmedPassword) {
    throw new Error("This backup is not password protected");
  }
  const integrityCheck = verifySystemBackupIntegrity(backupId, root, {
    password: trimmedPassword,
    unlockedStorageKey,
  });
  if (!integrityCheck.ok) {
    throw new Error(integrityCheck.reason ?? "Backup post-quantum integrity verification failed");
  }
  if (unlockedStorageKey) {
    writeFileSync(join(payloadSecurePath, storageKeyFileName), unlockedStorageKey, { mode: 0o600 });
  }
  const status: SystemRestoreStatus = {
    state: "pending",
    backupId,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(
    join(root, pendingRestoreFileName),
    `${JSON.stringify({ ...status, portableVerified: unlockedStorageKey !== undefined }, null, 2)}\n`,
    {
      mode: 0o600,
    }
  );
  writeFileSync(join(root, restoreStatusFileName), `${JSON.stringify(status, null, 2)}\n`, {
    mode: 0o600,
  });
  return status;
}

export function readSystemRestoreStatus(root = cybaraDir): SystemRestoreStatus {
  try {
    const parsed = JSON.parse(
      readFileSync(join(root, restoreStatusFileName), "utf8")
    ) as Partial<SystemRestoreStatus>;
    if (!parsed.state || !["idle", "pending", "completed", "failed"].includes(parsed.state)) {
      return { state: "idle" };
    }
    return {
      state: parsed.state,
      backupId: typeof parsed.backupId === "string" ? parsed.backupId : undefined,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
    };
  } catch {
    return { state: "idle" };
  }
}

export function applyPendingSystemRestore(root = cybaraDir): SystemRestoreStatus {
  const pendingPath = join(root, pendingRestoreFileName);
  if (!existsSync(pendingPath)) return readSystemRestoreStatus(root);
  let backupId = "";
  const rollbackPath = join(root, `.restore-rollback-${Date.now()}`);
  const installedTargets: string[] = [];
  const stagedTargets: string[] = [];
  const movedTargets: Array<{ target: string; rollback: string }> = [];
  try {
    const pending = JSON.parse(readFileSync(pendingPath, "utf8")) as {
      backupId?: unknown;
      portableVerified?: unknown;
    };
    if (typeof pending.backupId !== "string" || !safeBackupId(pending.backupId)) {
      throw new Error("Pending restore has an invalid backup id");
    }
    backupId = pending.backupId;
    const backupPath = backupPathForId(root, backupId);
    const manifest = readManifest(backupPath);
    if (!manifest) throw new Error("Pending restore backup is missing or invalid");
    const payloadPath = join(backupPath, payloadDirectoryName);
    const stagedStorageKeyPath = join(payloadPath, secureDirectoryName, storageKeyFileName);
    const protectedKeyPath = join(payloadPath, secureDirectoryName, protectedStorageKeyFileName);
    const unlockedStorageKey =
      pending.portableVerified === true &&
      existsSync(stagedStorageKeyPath) &&
      existsSync(protectedKeyPath)
        ? readFileSync(stagedStorageKeyPath)
        : undefined;
    const integrityCheck = verifySystemBackupIntegrity(backupId, root, { unlockedStorageKey });
    if (!integrityCheck.ok) {
      throw new Error(integrityCheck.reason ?? "Backup post-quantum integrity verification failed");
    }
    for (const entry of manifest.entries) {
      const source = containedPath(payloadPath, join(payloadPath, entry));
      if (!existsSync(source)) throw new Error(`Backup entry is missing: ${entry}`);
    }
    const liveStorageKeyPath = join(root, secureDirectoryName, storageKeyFileName);
    const preservedStorageKey = existsSync(liveStorageKeyPath)
      ? readFileSync(liveStorageKeyPath)
      : null;
    const liveBackupSigningKeyPath = join(root, secureDirectoryName, backupSigningKeyFileName);
    const preservedBackupSigningKey = existsSync(liveBackupSigningKeyPath)
      ? readFileSync(liveBackupSigningKeyPath)
      : null;
    ensurePrivateDirectory(rollbackPath);
    const copyOptions: BackupCopyOptions = {
      root: payloadPath,
      snapshotManagedDatabases: false,
    };
    for (const entry of manifest.entries) {
      const source = containedPath(payloadPath, join(payloadPath, entry));
      const target = containedPath(root, join(root, entry));
      const staged = containedPath(root, join(root, `.restore-stage-${backupId}-${entry}`));
      const rollback = join(rollbackPath, entry);
      rmSync(staged, { recursive: true, force: true });
      copyBackupEntry(source, staged, copyOptions);
      stagedTargets.push(staged);
      if (existsSync(target)) {
        ensurePrivateDirectory(dirname(rollback));
        renameSync(target, rollback);
        movedTargets.push({ target, rollback });
      }
      renameSync(staged, target);
      stagedTargets.splice(stagedTargets.indexOf(staged), 1);
      installedTargets.push(target);
    }
    if (!existsSync(liveStorageKeyPath) && preservedStorageKey) {
      ensurePrivateDirectory(join(root, secureDirectoryName));
      writeFileSync(liveStorageKeyPath, preservedStorageKey, { mode: 0o600 });
    }
    if (!existsSync(liveBackupSigningKeyPath) && preservedBackupSigningKey) {
      ensurePrivateDirectory(join(root, secureDirectoryName));
      writeFileSync(liveBackupSigningKeyPath, preservedBackupSigningKey, { mode: 0o600 });
    }
    removeStagedStorageKey(payloadPath);
    removeManagedSQLiteSidecars(root);
    rmSync(rollbackPath, { recursive: true, force: true });
    rmSync(pendingPath, { force: true });
    const status: SystemRestoreStatus = {
      state: "completed",
      backupId,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(join(root, restoreStatusFileName), `${JSON.stringify(status, null, 2)}\n`, {
      mode: 0o600,
    });
    return status;
  } catch (error) {
    for (const staged of stagedTargets) {
      rmSync(staged, { recursive: true, force: true });
    }
    for (const target of installedTargets.reverse()) {
      rmSync(target, { recursive: true, force: true });
    }
    for (const moved of movedTargets.reverse()) {
      if (existsSync(moved.rollback)) renameSync(moved.rollback, moved.target);
    }
    if (backupId) {
      try {
        removeStagedStorageKey(join(backupPathForId(root, backupId), payloadDirectoryName));
      } catch {}
    }
    rmSync(rollbackPath, { recursive: true, force: true });
    rmSync(pendingPath, { force: true });
    const status: SystemRestoreStatus = {
      state: "failed",
      backupId: backupId || undefined,
      updatedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : "Restore failed",
    };
    writeFileSync(join(root, restoreStatusFileName), `${JSON.stringify(status, null, 2)}\n`, {
      mode: 0o600,
    });
    return status;
  }
}

export function systemBackupDirectory(root = cybaraDir): string {
  return backupsDirectory(root);
}
