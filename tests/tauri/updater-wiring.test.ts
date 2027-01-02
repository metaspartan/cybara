import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  buildReleaseChecksumsManifest,
  decodeProductionTauriUpdaterPublicKey,
  writeReleaseVerificationArtifacts,
} from "../../scripts/publish-release-verification";
import { generatePqReleaseSigningKeyPair, verifyPqReleaseArtifact } from "../../src/core/pqc";
import {
  isValidTauriUpdaterPublicKey,
  TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY,
} from "../../src/core/versioning";

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("desktop updater wiring", () => {
  test("desktop settings page exposes updater controls and release link support", () => {
    const settingsPath = join(ROOT_DIR, "ui", "src", "pages", "Settings.tsx");
    const settingsTsx = readFileSync(settingsPath, "utf8");
    const updateSettingsPath = join(
      ROOT_DIR,
      "ui",
      "src",
      "pages",
      "settings",
      "DesktopUpdateSettings.tsx"
    );
    const updateSettingsTsx = readFileSync(updateSettingsPath, "utf8");

    expect(settingsTsx).toContain("DesktopUpdateSettings");
    expect(updateSettingsTsx).toContain("Updates");
    expect(updateSettingsTsx).toContain("checkForUpdate");
    expect(updateSettingsTsx).toContain("startUpdateInstall");
    expect(updateSettingsTsx).toContain("useDesktopUpdate");
    expect(updateSettingsTsx).toContain("releaseRepositoryUrl");
  });

  test("tauri runtime enables updater/process plugins and permissions", () => {
    const cargoToml = readFileSync(join(ROOT_DIR, "src-tauri", "Cargo.toml"), "utf8");
    const mainRs = readFileSync(join(ROOT_DIR, "src-tauri", "src", "main.rs"), "utf8");
    const capabilityJson = readFileSync(
      join(ROOT_DIR, "src-tauri", "capabilities", "default.json"),
      "utf8"
    );
    const tauriConfig = readFileSync(join(ROOT_DIR, "src-tauri", "tauri.conf.json"), "utf8");
    const infoPlist = readFileSync(join(ROOT_DIR, "src-tauri", "Info.plist"), "utf8");
    const entitlements = readFileSync(join(ROOT_DIR, "src-tauri", "entitlements.plist"), "utf8");

    expect(cargoToml).toContain('tauri-plugin-updater = "2"');
    expect(cargoToml).toContain('tauri-plugin-process = "2"');
    expect(cargoToml).toContain('tauri-plugin-log = "2"');
    expect(cargoToml).toContain('tauri-plugin-window-state = "2"');
    expect(mainRs).toContain("tauri_plugin_updater::Builder::new().build()");
    expect(mainRs).toContain("tauri_plugin_process::init()");
    expect(mainRs).toContain("tauri_plugin_log::Builder::new()");
    expect(mainRs).toContain('target: "cybara::browser"');
    expect(mainRs).toContain("tauri_plugin_window_state::Builder::default().build()");
    expect(capabilityJson).toContain('"updater:default"');
    expect(capabilityJson).toContain('"process:default"');
    expect(tauriConfig).toContain('"updater"');
    expect(tauriConfig).toContain('"endpoints": []');
    expect(tauriConfig).not.toContain("placeholder");
    expect(tauriConfig).toContain(TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY);
    expect(isValidTauriUpdaterPublicKey(TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY)).toBe(true);
    expect(infoPlist).toContain("NSMicrophoneUsageDescription");
    expect(entitlements).toContain("com.apple.security.device.audio-input");
  });

  test("tray and frontend share the Rust-owned updater state machine", () => {
    const trayRs = readFileSync(join(ROOT_DIR, "src-tauri", "src", "tray.rs"), "utf8");
    const mainRs = readFileSync(join(ROOT_DIR, "src-tauri", "src", "main.rs"), "utf8");
    const updaterRs = readFileSync(join(ROOT_DIR, "src-tauri", "src", "desktop_update.rs"), "utf8");
    const authGateTsx = readFileSync(
      join(ROOT_DIR, "ui", "src", "components", "GatewayAuthGate.tsx"),
      "utf8"
    );
    const updateStore = readFileSync(join(ROOT_DIR, "ui", "src", "lib", "updateStore.ts"), "utf8");

    expect(trayRs).toContain("crate::desktop_update::spawn_install(app.clone())");
    expect(trayRs).toContain('"Checking for updates…"');
    expect(trayRs).toContain('"Update failed · Retry"');
    expect(updaterRs).toContain('app.emit("cybara://update-state", &snapshot)');
    expect(updaterRs).toContain("download_and_install(");
    expect(updaterRs).toContain('snapshot.phase = "downloading".to_string()');
    expect(updaterRs).toContain('snapshot.phase = "installing".to_string()');
    expect(updaterRs).toContain('snapshot.phase = "available".to_string()');
    expect(authGateTsx).toContain("ensureUpdatePolling()");
    expect(updateStore).toContain("listenForDesktopUpdateState");
    expect(updateStore).toContain("Click to install and restart Cybara");
    expect(updateStore).toContain("notification.onclick = () =>");
    expect(updateStore).toContain("void startUpdateInstall()");
    expect(mainRs).toContain("desktop_update::install_desktop_update");
    expect(mainRs).toContain("DesktopUpdateManager::default()");
    expect(trayRs).toContain("macos_template_icon");
  });

  test("release workflow prepares updater config and passes the release tag", () => {
    const workflowPath = join(ROOT_DIR, ".github", "workflows", "release.yml");
    const workflow = readFileSync(workflowPath, "utf8");

    expect(workflow).toContain("bun run tauri:prepare-release");
    expect(workflow).toContain("includeUpdaterJson: false");
    expect(workflow).toContain("bun run scripts/publish-tauri-updater-manifest.ts");
    expect(workflow).toContain(
      "bun run scripts/verify-tauri-updater-manifest.ts release-check/latest.json"
    );
    expect(workflow).toContain("TAURI_SIGNING_PRIVATE_KEY");
    expect(workflow).toContain("TAURI_SIGNING_PRIVATE_KEY_PASSWORD");
    expect(workflow).toContain("tagName: ${{ github.ref_name }}");
    expect(workflow).toContain("--config src-tauri/tauri.release.conf.json");
    expect(workflow).toContain("releaseDraft: true");
    expect(workflow).toContain("CYBARA_TAURI_UPDATER_PUBKEY");
    expect(workflow).toContain("publish-release:");
    expect(workflow).toContain("attestations: write");
    expect(workflow).toContain("id-token: write");
    expect(workflow).toContain("bun run scripts/publish-release-verification.ts release-verify");
    expect(workflow).toContain("release-verify/cybara-updater.pub");
    expect(workflow).toContain("release-verify/SHA256SUMS.txt");
    expect(workflow).toContain("release-verify/SHA512SUMS.txt");
    expect(workflow).toContain("CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY");
    expect(workflow).toContain("CYBARA_PQ_RELEASE_SIGNING_PRIVATE_KEY");
    expect(workflow).toContain("release-verify/cybara-release-mldsa87.pub");
    expect(workflow).toContain("release-verify/SHA512SUMS.txt.mldsa87.sig");
    expect(workflow).toContain("actions/attest-build-provenance@");
    expect(workflow).not.toContain("universal-apple-darwin");
  });

  test("release verification publisher validates public keys fail-closed and hashes all assets", () => {
    const fakePubBytes = Buffer.concat([
      Buffer.from([0x45, 0x64]),
      Buffer.alloc(40, 0xab),
    ]).toString("base64");
    const validKey = Buffer.from(
      `untrusted comment: minisign public key: AABBCCDDEEFF0011\n${fakePubBytes}\n`,
      "utf8"
    ).toString("base64");
    const decoded = decodeProductionTauriUpdaterPublicKey(validKey);
    expect(decoded).toBe(
      `untrusted comment: minisign public key: AABBCCDDEEFF0011\n${fakePubBytes}\n`
    );

    for (const keyIdFirstByte of [0x10, 0x50, 0x90, 0xd0]) {
      const pubBytes = Buffer.concat([
        Buffer.from([0x45, 0x64, keyIdFirstByte]),
        Buffer.alloc(39, 0x22),
      ]).toString("base64");
      const wrapped = Buffer.from(
        `untrusted comment: minisign public key: 0011223344556677\n${pubBytes}\n`,
        "utf8"
      ).toString("base64");
      expect(decodeProductionTauriUpdaterPublicKey(wrapped)).toContain(pubBytes);
    }

    expect(() =>
      decodeProductionTauriUpdaterPublicKey(TAURI_DEVELOPMENT_UPDATER_PUBLIC_KEY)
    ).toThrow(/development updater public key/i);
    expect(() => decodeProductionTauriUpdaterPublicKey("")).toThrow(/required/i);
    const secretLike = Buffer.from(
      "untrusted comment: minisign encrypted secret key\nRWQaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=\n",
      "utf8"
    ).toString("base64");
    expect(() => decodeProductionTauriUpdaterPublicKey(secretLike)).toThrow();
    const spoofedSecretLength = Buffer.from(
      `untrusted comment: minisign public key: AABBCCDDEEFF0011\n${Buffer.concat([
        Buffer.from([0x45, 0x64, 0x53, 0x63]),
        Buffer.alloc(154, 0x01),
      ]).toString("base64")}\n`,
      "utf8"
    ).toString("base64");
    expect(() => decodeProductionTauriUpdaterPublicKey(spoofedSecretLength)).toThrow();

    const dir = mkdtempSync(join(tmpdir(), "cybara-release-verify-"));
    try {
      writeFileSync(join(dir, "Cybara_1.0.2715_x64-setup.exe"), "installer-bytes");
      writeFileSync(join(dir, "cybara-updater.pub"), decoded);
      writeFileSync(join(dir, "ignored.sha256"), "deadbeef  ignored\n");
      writeFileSync(join(dir, "SHA256SUMS.txt"), "old\n");
      const manifest = buildReleaseChecksumsManifest(dir);
      expect(manifest).toContain("Cybara_1.0.2715_x64-setup.exe");
      expect(manifest).toContain("cybara-updater.pub");
      expect(manifest).not.toContain("ignored.sha256");
      expect(manifest).not.toContain("SHA256SUMS.txt");

      const pqKeys = generatePqReleaseSigningKeyPair();
      const wrongPqKeys = generatePqReleaseSigningKeyPair();
      expect(() =>
        writeReleaseVerificationArtifacts({
          targetDir: dir,
          tauriPublicKey: validKey,
          pqPublicKey: pqKeys.publicKey,
          pqPrivateKey: wrongPqKeys.privateKey,
        })
      ).toThrow(/do not match/i);

      writeFileSync(join(dir, "latest.json"), '{"version":"1.0.2715"}\n');
      const written = writeReleaseVerificationArtifacts({
        targetDir: dir,
        tauriPublicKey: validKey,
        pqPublicKey: pqKeys.publicKey,
        pqPrivateKey: pqKeys.privateKey,
      });
      expect(written).toContain("SHA512SUMS.txt");
      expect(written).toContain("cybara-release-mldsa87.pub");
      expect(written).toContain("SHA512SUMS.txt.mldsa87.sig");
      expect(written).toContain("SHA256SUMS.txt.mldsa87.sig");
      expect(written).toContain("latest.json.mldsa87.sig");

      const verified = verifyPqReleaseArtifact({
        assetName: "Cybara_1.0.2715_x64-setup.exe",
        assetBytes: readFileSync(join(dir, "Cybara_1.0.2715_x64-setup.exe")),
        manifestText: readFileSync(join(dir, "SHA512SUMS.txt"), "utf8"),
        manifestSignature: readFileSync(join(dir, "SHA512SUMS.txt.mldsa87.sig"), "utf8").trim(),
        publicKeyText: readFileSync(join(dir, "cybara-release-mldsa87.pub"), "utf8"),
      });
      expect(verified.ok).toBe(true);
      expect(verified.algorithm).toBe("sha512");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("release workflow builds platform Tauri apps as best-effort release artifacts", () => {
    const workflowPath = join(ROOT_DIR, ".github", "workflows", "release.yml");
    const workflow = readFileSync(workflowPath, "utf8");

    expect(workflow).toContain("build-tauri:");
    expect(workflow).toContain("continue-on-error: true");
    expect(workflow).toContain("aarch64-apple-darwin");
    expect(workflow).toContain("x86_64-pc-windows-msvc");
    expect(workflow).toContain("x86_64-unknown-linux-gnu");
    expect(workflow).toContain("tauri-apps/tauri-action@");
    expect(workflow).toContain("HAS_MACOS_SIGNING");
    expect(workflow).toContain("Build Tauri App (unsigned/no Apple signing)");
    expect(workflow).toContain("matrix.platform != 'macos' || env.HAS_MACOS_SIGNING != 'true'");
    expect(workflow).toContain("Build Tauri App (signed and notarized macOS)");
    expect(workflow).toContain("id: build_tauri_notarized_macos");
    expect(workflow).toContain("steps.build_tauri_notarized_macos.outcome == 'failure'");
    expect(workflow).toContain("name: Reset macOS disk image state");
    expect(workflow).toContain("pkill -9 diskimages-helper || true");
    expect(workflow).toContain("name: Retry Tauri App (signed and notarized macOS)");
  });
});
