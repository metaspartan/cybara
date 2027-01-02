import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  encodePqReleasePublicKeyFile,
  generatePqReleaseSigningKeyPair,
  getPostQuantumStatus,
  PQ_RELEASE_SIGNATURE_ALGORITHM,
  verifyPqReleaseArtifact,
  verifyPqReleaseArtifactWithPinnedKeys,
} from "../../core/pqc";
import { rawAgent } from "./chat";

export interface SecurityCommandRuntime {
  runAgent(args: string[]): Promise<void>;
}

const defaultRuntime: SecurityCommandRuntime = {
  async runAgent(args) {
    await rawAgent(args);
  },
};

export function securityCommandHelp(): string {
  return [
    "Usage: cybara security [scan|pqc|keygen-pq|verify-release] [path] [options]",
    "",
    "Runs an authorized security assessment, manages post-quantum signing keys, or verifies release artifacts.",
    "",
    "Subcommands:",
    "  scan                   Run an authorized security assessment (default)",
    "  pqc                    Display active Post-Quantum Cryptography (FIPS 203/204) posture",
    "  keygen-pq              Generate an ML-DSA-87 (FIPS 204 Level 5) release signing keypair",
    "  verify-release         Verify a downloaded release file against an ML-DSA-87 signed manifest",
    "",
    "Options:",
    "  --agent, -a <id>       Select an agent by name or ID",
    "  --router               Use the configured model router",
    "  --deep                 Request a deep multi-pass assessment",
    "  --working-tree         Focus on staged and unstaged changes",
    "  --diff <ref>           Focus on changes from a Git base ref",
    "  --path <path>          Focus the assessment on a repository path",
    "  --workspace, -w <path> Set the active workspace",
    "  --out <dir>            Output directory for keygen-pq",
    "  --sums <file>          Checksum manifest file (SHA512SUMS.txt or SHA256SUMS.txt) for verify-release",
    "  --sig <file>           Detached .mldsa87.sig file for verify-release",
    "  --pub <file>           ML-DSA-87 public key file (cybara-release-mldsa87.pub) for verify-release",
    "  --name <asset>         Override asset filename lookup in manifest for verify-release",
    "  --json                 Print output as JSON",
  ].join("\n");
}

export function formatPostQuantumStatusReport(): string {
  const status = getPostQuantumStatus();
  return [
    `Post-Quantum Cryptography: ${status.enabled ? "ACTIVE" : "DISABLED"}`,
    `Compliance: ${status.compliance}`,
    `Suite:      ${status.suite}`,
    `KEM:        ${status.kem.algorithm} (${status.kem.standard}, ${status.kem.securityLevel})`,
    `Signatures: ${status.signature.algorithm} (${status.signature.standard}, ${status.signature.securityLevel})`,
    `Release:    ${status.releaseSigning.algorithm} (${status.releaseSigning.standard}, ${status.releaseSigning.digest}, ${status.releaseSigning.securityLevel})`,
    `Backups:    ${status.backupIntegrity.algorithm} + ${status.backupIntegrity.digest}`,
    `Symmetric:  ${status.symmetric.cipher} + ${status.symmetric.kdf} (${status.symmetric.securityLevel})`,
    `Key Backup: ${status.symmetric.keyBackupKdf}`,
  ].join("\n");
}

function runKeygenPqCommand(args: string[], cwd: string): number {
  let outDir: string | undefined;
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token === "--out") {
      const target = args[++index];
      if (!target) {
        console.error("--out requires a directory path.");
        return 1;
      }
      outDir = resolve(cwd, target);
      continue;
    }
    console.error(`Unsupported keygen-pq option: ${token}`);
    return 1;
  }

  const pair = generatePqReleaseSigningKeyPair();
  const publicKeyFileContent = encodePqReleasePublicKeyFile(pair.publicKey);

  if (outDir) {
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(outDir, 0o700);
    } catch {}
    const publicKeyPath = join(outDir, "cybara-release-mldsa87.pub");
    const privateKeyPath = join(outDir, "cybara-release-mldsa87.key");
    writeFileSync(publicKeyPath, publicKeyFileContent, { mode: 0o644 });
    writeFileSync(privateKeyPath, `${pair.privateKey}\n`, { mode: 0o600 });
    try {
      chmodSync(privateKeyPath, 0o600);
    } catch {}
    if (json) {
      console.log(
        JSON.stringify(
          {
            algorithm: PQ_RELEASE_SIGNATURE_ALGORITHM,
            publicKeyFile: publicKeyPath,
            privateKeyFile: privateKeyPath,
            publicKey: pair.publicKey,
          },
          null,
          2
        )
      );
    } else {
      console.log(`Generated ${PQ_RELEASE_SIGNATURE_ALGORITHM} release signing keypair:`);
      console.log(`  Public key:  ${publicKeyPath}`);
      console.log(`  Private key: ${privateKeyPath} (keep secret, never commit)`);
      console.log("GitHub Actions secrets:");
      console.log("  CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY  = base64url line from .pub");
      console.log("  CYBARA_PQ_RELEASE_SIGNING_PRIVATE_KEY = contents of .key");
    }
    return 0;
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          algorithm: PQ_RELEASE_SIGNATURE_ALGORITHM,
          publicKey: pair.publicKey,
          privateKey: pair.privateKey,
        },
        null,
        2
      )
    );
  } else {
    console.log(`Generated ${PQ_RELEASE_SIGNATURE_ALGORITHM} release signing keypair:`);
    console.log(`CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY=${pair.publicKey}`);
    console.log(`CYBARA_PQ_RELEASE_SIGNING_PRIVATE_KEY=${pair.privateKey}`);
  }
  return 0;
}

function runVerifyReleaseCommand(args: string[], cwd: string): number {
  let assetPath: string | undefined;
  let sumsPath: string | undefined;
  let sigPath: string | undefined;
  let pubPath: string | undefined;
  let assetNameOverride: string | undefined;
  let json = false;

  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token === "--sums") {
      sumsPath = args[++index];
      continue;
    }
    if (token === "--sig") {
      sigPath = args[++index];
      continue;
    }
    if (token === "--pub") {
      pubPath = args[++index];
      continue;
    }
    if (token === "--name") {
      assetNameOverride = args[++index];
      continue;
    }
    if (!token.startsWith("-") && !assetPath) {
      assetPath = token;
      continue;
    }
    console.error(`Unsupported verify-release option: ${token}`);
    return 1;
  }

  if (!assetPath || !sumsPath || !sigPath) {
    console.error(
      "Usage: cybara security verify-release <file> --sums <manifest> --sig <mldsa87.sig> [--pub <mldsa87.pub>]"
    );
    return 1;
  }

  try {
    const resolvedAsset = resolve(cwd, assetPath);
    const assetName = assetNameOverride?.trim() || basename(resolvedAsset);
    const assetBytes = readFileSync(resolvedAsset);
    const manifestText = readFileSync(resolve(cwd, sumsPath), "utf8");
    const manifestSignature = readFileSync(resolve(cwd, sigPath), "utf8").trim();
    const result = pubPath
      ? verifyPqReleaseArtifact({
          assetName,
          assetBytes,
          manifestText,
          manifestSignature,
          publicKeyText: readFileSync(resolve(cwd, pubPath), "utf8"),
        })
      : verifyPqReleaseArtifactWithPinnedKeys({
          assetName,
          assetBytes,
          manifestText,
          manifestSignature,
        });
    if (json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            assetName,
            signatureAlgorithm: PQ_RELEASE_SIGNATURE_ALGORITHM,
          },
          null,
          2
        )
      );
    } else if (result.ok) {
      console.log(
        `VERIFIED (${PQ_RELEASE_SIGNATURE_ALGORITHM} + ${(result.algorithm ?? "sha512").toUpperCase()}): ${assetName}`
      );
      if (result.digest) console.log(`Digest: ${result.digest}`);
    } else {
      console.error(`VERIFICATION FAILED: ${result.reason ?? "Unknown error"}`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`VERIFICATION FAILED: ${message}`);
    return 1;
  }
}

export function buildSecurityAgentArgs(args: string[], cwd = process.cwd()): string[] {
  const normalized = args[0] === "scan" ? args.slice(1) : [...args];
  const agentArgs: string[] = [];
  const request: string[] = [];
  let target = cwd;
  let workspace = cwd;

  for (let index = 0; index < normalized.length; index++) {
    const value = normalized[index];
    if (value === "--agent" || value === "-a") {
      const agent = normalized[++index];
      if (!agent) throw new Error(`${value} requires an agent name or ID.`);
      agentArgs.push("--agent", agent);
      continue;
    }
    if (value === "--workspace" || value === "-w") {
      const selectedWorkspace = normalized[++index];
      if (!selectedWorkspace) throw new Error(`${value} requires a path.`);
      workspace = resolve(cwd, selectedWorkspace);
      continue;
    }
    if (value === "--router" || value === "--json") {
      agentArgs.push(value);
      continue;
    }
    if (value === "--deep") {
      request.push("Use a deep, exhaustive, multi-pass assessment.");
      continue;
    }
    if (value === "--working-tree") {
      request.push("Focus on staged and unstaged working-tree changes.");
      continue;
    }
    if (value === "--diff" || value === "--path") {
      const selected = normalized[++index];
      if (!selected) throw new Error(`${value} requires a value.`);
      request.push(
        value === "--diff"
          ? `Focus on changes from Git base ${selected}.`
          : `Focus the assessment on ${selected}.`
      );
      continue;
    }
    if (!value.startsWith("-") && target === cwd) {
      target = resolve(cwd, value);
      continue;
    }
    throw new Error(`Unsupported security option: ${value}`);
  }

  return [
    `/security ${target}${request.length > 0 ? `\n${request.join("\n")}` : ""}`,
    "--workspace",
    workspace,
    ...agentArgs,
  ];
}

export async function runSecurityCommand(
  args: string[],
  runtime: SecurityCommandRuntime = defaultRuntime,
  cwd = process.cwd()
): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(securityCommandHelp());
    return 0;
  }
  if (args[0] === "pqc" || args.includes("--pqc")) {
    if (args.includes("--json")) {
      console.log(JSON.stringify(getPostQuantumStatus(), null, 2));
    } else {
      console.log(formatPostQuantumStatusReport());
    }
    return 0;
  }
  if (args[0] === "keygen-pq") {
    return runKeygenPqCommand(args.slice(1), cwd);
  }
  if (args[0] === "verify-release") {
    return runVerifyReleaseCommand(args.slice(1), cwd);
  }
  try {
    await runtime.runAgent(buildSecurityAgentArgs(args, cwd));
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Unable to run the security assessment: ${message}`);
    return 1;
  }
}
