#!/usr/bin/env bun

import { createHash } from "crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import {
  isValidTauriUpdaterPublicKey,
  TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY,
} from "../src/core/versioning";

const EXCLUDED_MANIFEST_FILES = new Set(["SHA256SUMS.txt", "checksums.txt"]);
const MINISIGN_ED25519_PUBKEY_BYTES = 42;

export function decodeProductionTauriUpdaterPublicKey(base64Key: string): string {
  const trimmed = base64Key.trim();
  if (!trimmed) {
    throw new Error("TAURI_SIGNING_PUBLIC_KEY is required");
  }
  if (trimmed === TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY) {
    throw new Error("Refusing to publish the development updater public key");
  }
  if (!isValidTauriUpdaterPublicKey(trimmed)) {
    throw new Error("TAURI_SIGNING_PUBLIC_KEY is malformed");
  }
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  if (/secret|encrypted/i.test(decoded)) {
    throw new Error("Refusing to publish key material that resembles a private key");
  }
  const lines = decoded.trim().split(/\r?\n/);
  const keyLine = lines[1]?.trim() ?? "";
  if (keyLine.startsWith("RWR") || keyLine.startsWith("RWQ")) {
    throw new Error("Refusing to publish minisign secret key material");
  }
  const rawBytes = Buffer.from(keyLine, "base64");
  if (
    rawBytes.length !== MINISIGN_ED25519_PUBKEY_BYTES ||
    rawBytes[0] !== 0x45 ||
    rawBytes[1] !== 0x64
  ) {
    throw new Error("Invalid Ed25519 minisign public key payload length or prefix");
  }
  return `${lines[0]}\n${keyLine}\n`;
}

export function buildReleaseChecksumsManifest(dir: string): string {
  const entries = readdirSync(dir)
    .filter((name) => !EXCLUDED_MANIFEST_FILES.has(name) && !name.endsWith(".sha256"))
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort((left, right) => left.localeCompare(right));

  const lines = entries.map((name) => {
    const hash = createHash("sha256")
      .update(readFileSync(join(dir, name)))
      .digest("hex");
    return `${hash}  ${name}`;
  });
  return `${lines.join("\n")}\n`;
}

function main(): void {
  const targetDir = process.argv[2]?.trim();
  if (!targetDir) {
    throw new Error("Usage: bun run scripts/publish-release-verification.ts <assets-dir>");
  }
  const rawPublicKey =
    process.env.CYBARA_TAURI_UPDATER_PUBKEY?.trim() ||
    process.env.TAURI_SIGNING_PUBLIC_KEY?.trim() ||
    "";
  const pubText = decodeProductionTauriUpdaterPublicKey(rawPublicKey);
  writeFileSync(join(targetDir, "cybara-updater.pub"), pubText, "utf8");
  writeFileSync(join(targetDir, "cybara-updater.pub.b64"), `${rawPublicKey}\n`, "utf8");
  const manifest = buildReleaseChecksumsManifest(targetDir);
  writeFileSync(join(targetDir, "SHA256SUMS.txt"), manifest, "utf8");
  console.log(
    `Wrote cybara-updater.pub, cybara-updater.pub.b64, and SHA256SUMS.txt (${manifest.trim().split("\n").length} assets)`
  );
}

if (import.meta.main) {
  main();
}
