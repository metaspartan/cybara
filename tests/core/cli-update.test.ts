import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "crypto";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  downloadResponseToFile,
  formatByteSize,
  formatDownloadProgress,
  resolveUpdateVersionStatus,
  verifyDownloadedUpdatePq,
  type DownloadProgress,
  type GitHubReleaseResponse,
} from "../../src/cli/commands/update";
import {
  encodePqReleasePublicKeyFile,
  generatePqReleaseSigningKeyPair,
  signPqReleaseManifest,
} from "../../src/core/pqc";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("CLI update progress", () => {
  test("formats binary sizes for readable updater output", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(1536)).toBe("1.50 KB");
    expect(formatByteSize(5 * 1024 * 1024)).toBe("5.00 MB");
  });

  test("formats known and unknown download totals", () => {
    expect(formatDownloadProgress({ downloadedBytes: 512, totalBytes: 1024 })).toBe(
      "50.0% · 512 B / 1.00 KB"
    );
    expect(formatDownloadProgress({ downloadedBytes: 1536, totalBytes: null })).toBe(
      "1.50 KB downloaded"
    );
  });

  test("distinguishes current, stale, and ahead-of-release builds", () => {
    expect(resolveUpdateVersionStatus("1.0.1200", "1.0.1201")).toBe("available");
    expect(resolveUpdateVersionStatus("1.0.1201", "1.0.1201")).toBe("current");
    expect(resolveUpdateVersionStatus("1.0.1204", "1.0.1201")).toBe("ahead");
    expect(resolveUpdateVersionStatus("1.0.1201", "")).toBe("unknown");
  });

  test("streams response chunks to disk while reporting cumulative progress", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cybara-cli-update-"));
    temporaryDirectories.push(directory);
    const destination = join(directory, "cybara-update");
    const chunks = [new TextEncoder().encode("cybara-"), new TextEncoder().encode("release")];
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      })
    );
    const reports: Array<{ progress: DownloadProgress; complete: boolean }> = [];

    const downloaded = await downloadResponseToFile(
      response,
      destination,
      14,
      (progress, complete = false) => reports.push({ progress, complete })
    );

    expect(downloaded).toBe(14);
    expect(await Bun.file(destination).text()).toBe("cybara-release");
    expect(reports.map((report) => report.progress.downloadedBytes)).toEqual([7, 14, 14]);
    expect(reports.at(-1)).toEqual({
      progress: { downloadedBytes: 14, totalBytes: 14 },
      complete: true,
    });
  });

  test("rejects downloads that do not match the published asset size", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cybara-cli-update-size-"));
    temporaryDirectories.push(directory);
    const destination = join(directory, "cybara-update");

    await expect(
      downloadResponseToFile(new Response("short"), destination, 10, () => undefined)
    ).rejects.toThrow("expected 10 B, received 5 B");
  });

  test("verifies downloaded CLI updates with ML-DSA-87 + SHA-512 and fails closed on tampering", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cybara-cli-update-pq-"));
    temporaryDirectories.push(directory);
    const assetName = "cybara-1.0.2715-linux-x64-cli";
    const filePath = join(directory, assetName);
    const payload = Buffer.from("authentic-cli-binary-bytes");
    writeFileSync(filePath, payload);

    const pair = generatePqReleaseSigningKeyPair();
    const sha512 = createHash("sha512").update(payload).digest("hex");
    const manifestText = `${sha512}  ${assetName}\n`;
    const signature = signPqReleaseManifest(pair.privateKey, manifestText);
    const publicKeyText = encodePqReleasePublicKeyFile(pair.publicKey);

    const assetsByUrl = new Map<string, string>([
      ["https://example.invalid/cybara-release-mldsa87.pub", publicKeyText],
      ["https://example.invalid/SHA512SUMS.txt", manifestText],
      ["https://example.invalid/SHA512SUMS.txt.mldsa87.sig", `${signature}\n`],
    ]);
    const mockFetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = assetsByUrl.get(url);
      return body !== undefined
        ? new Response(body, { status: 200 })
        : new Response("", { status: 404 });
    }) as typeof fetch;

    const release: GitHubReleaseResponse = {
      tag_name: "v1.0.2715",
      assets: [
        {
          name: "cybara-release-mldsa87.pub",
          browser_download_url: "https://example.invalid/cybara-release-mldsa87.pub",
        },
        { name: "SHA512SUMS.txt", browser_download_url: "https://example.invalid/SHA512SUMS.txt" },
        {
          name: "SHA512SUMS.txt.mldsa87.sig",
          browser_download_url: "https://example.invalid/SHA512SUMS.txt.mldsa87.sig",
        },
      ],
    };

    const ok = await verifyDownloadedUpdatePq({
      release,
      assetName,
      filePath,
      fetchFn: mockFetch,
    });
    expect(ok).toEqual({ status: "verified", algorithm: "sha512", digest: sha512 });

    writeFileSync(filePath, Buffer.from("tampered-cli-binary-bytes"));
    const tamperedBinary = await verifyDownloadedUpdatePq({
      release,
      assetName,
      filePath,
      fetchFn: mockFetch,
    });
    expect(tamperedBinary.status).toBe("failed");

    writeFileSync(filePath, payload);
    assetsByUrl.set("https://example.invalid/SHA512SUMS.txt.mldsa87.sig", "invalid-sig\n");
    const tamperedSig = await verifyDownloadedUpdatePq({
      release,
      assetName,
      filePath,
      fetchFn: mockFetch,
    });
    expect(tamperedSig.status).toBe("failed");

    const legacy = await verifyDownloadedUpdatePq({
      release: { tag_name: "v1.0.2700", assets: [] },
      assetName,
      filePath,
      fetchFn: mockFetch,
    });
    expect(legacy.status).toBe("unavailable");
  });
});
