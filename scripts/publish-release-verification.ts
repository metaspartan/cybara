#!/usr/bin/env bun

import { createHash } from "crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import {
  assertPqReleaseKeyPairMatches,
  encodePqReleasePublicKeyFile,
  signPqReleaseManifest,
} from "../src/core/pqc";
import {
  isValidTauriUpdaterPublicKey,
  TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY,
} from "../src/core/versioning";

const EXCLUDED_MANIFEST_FILES = new Set(["SHA256SUMS.txt", "SHA512SUMS.txt", "checksums.txt"]);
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

export function buildReleaseChecksumsManifest(
  dir: string,
  algorithm: "sha256" | "sha512" = "sha256"
): string {
  const entries = readdirSync(dir)
    .filter(
      (name) =>
        !EXCLUDED_MANIFEST_FILES.has(name) &&
        !name.endsWith(".sha256") &&
        !name.endsWith(".mldsa87.sig")
    )
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort((left, right) => left.localeCompare(right));

  const lines = entries.map((name) => {
    const hash = createHash(algorithm)
      .update(readFileSync(join(dir, name)))
      .digest("hex");
    return `${hash}  ${name}`;
  });
  return `${lines.join("\n")}\n`;
}

export function writeReleaseVerificationArtifacts(input: {
  targetDir: string;
  tauriPublicKey: string;
  pqPublicKey?: string;
  pqPrivateKey?: string;
}): string[] {
  const written: string[] = [];
  const pubText = decodeProductionTauriUpdaterPublicKey(input.tauriPublicKey);
  writeFileSync(join(input.targetDir, "cybara-updater.pub"), pubText, "utf8");
  writeFileSync(
    join(input.targetDir, "cybara-updater.pub.b64"),
    `${input.tauriPublicKey.trim()}\n`,
    "utf8"
  );
  written.push("cybara-updater.pub", "cybara-updater.pub.b64");

  const pqPub = input.pqPublicKey?.trim() || "";
  const pqPriv = input.pqPrivateKey?.trim() || "";
  if (pqPub || pqPriv) {
    assertPqReleaseKeyPairMatches(pqPub, pqPriv);
    writeFileSync(
      join(input.targetDir, "cybara-release-mldsa87.pub"),
      encodePqReleasePublicKeyFile(pqPub),
      "utf8"
    );
    written.push("cybara-release-mldsa87.pub");
  }

  const sha256Manifest = buildReleaseChecksumsManifest(input.targetDir, "sha256");
  const sha512Manifest = buildReleaseChecksumsManifest(input.targetDir, "sha512");
  writeFileSync(join(input.targetDir, "SHA256SUMS.txt"), sha256Manifest, "utf8");
  writeFileSync(join(input.targetDir, "SHA512SUMS.txt"), sha512Manifest, "utf8");
  written.push("SHA256SUMS.txt", "SHA512SUMS.txt");

  if (pqPub && pqPriv) {
    writeFileSync(
      join(input.targetDir, "SHA256SUMS.txt.mldsa87.sig"),
      `${signPqReleaseManifest(pqPriv, sha256Manifest)}\n`,
      "utf8"
    );
    writeFileSync(
      join(input.targetDir, "SHA512SUMS.txt.mldsa87.sig"),
      `${signPqReleaseManifest(pqPriv, sha512Manifest)}\n`,
      "utf8"
    );
    written.push("SHA256SUMS.txt.mldsa87.sig", "SHA512SUMS.txt.mldsa87.sig");

    const latestJsonPath = join(input.targetDir, "latest.json");
    if (existsSync(latestJsonPath)) {
      const latestBytes = readFileSync(latestJsonPath);
      writeFileSync(
        join(input.targetDir, "latest.json.mldsa87.sig"),
        `${signPqReleaseManifest(pqPriv, latestBytes)}\n`,
        "utf8"
      );
      written.push("latest.json.mldsa87.sig");
    }
  }

  return written;
}

function main(): void {
  const targetDir = process.argv[2]?.trim();
  if (!targetDir) {
    throw new Error("Usage: bun run scripts/publish-release-verification.ts <assets-dir>");
  }
  const tauriPublicKey =
    process.env.CYBARA_TAURI_UPDATER_PUBKEY?.trim() ||
    process.env.TAURI_SIGNING_PUBLIC_KEY?.trim() ||
    "";
  const pqPublicKey = process.env.CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY?.trim() || "";
  const pqPrivateKey = process.env.CYBARA_PQ_RELEASE_SIGNING_PRIVATE_KEY?.trim() || "";
  const written = writeReleaseVerificationArtifacts({
    targetDir,
    tauriPublicKey,
    pqPublicKey,
    pqPrivateKey,
  });
  console.log(`Wrote release verification artifacts: ${written.join(", ")}`);
}

if (import.meta.main) {
  main();
}
