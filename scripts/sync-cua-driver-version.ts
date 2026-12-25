import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CUA_DRIVER_VERSION, type CuaDriverTarget } from "../src/core/cua-driver-runtime";

interface GitHubReleaseAsset {
  name: string;
  digest?: string;
  browser_download_url?: string;
}

interface GitHubRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

const TARGET_ASSET_SUFFIX: Record<CuaDriverTarget, string> = {
  "darwin-arm64": "darwin-universal-binary.tar.gz",
  "darwin-x64": "darwin-universal-binary.tar.gz",
  "linux-arm64": "linux-arm64-binary.tar.gz",
  "linux-x64": "linux-x86_64-binary.tar.gz",
  "windows-arm64": "windows-arm64-binary.zip",
  "windows-x64": "windows-x86_64-binary.zip",
};

const TARGET_ORDER: readonly CuaDriverTarget[] = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "windows-arm64",
  "windows-x64",
];

function parseSemver(version: string): [number, number, number] | null {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa[0] !== pb[0]) return pa[0] - pb[0];
  if (pa[1] !== pb[1]) return pa[1] - pb[1];
  return pa[2] - pb[2];
}

function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match?.[1] && match[2]) {
      map.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return map;
}

function extractDigestMap(
  version: string,
  assets: GitHubReleaseAsset[],
  shaSumsText?: string
): Record<CuaDriverTarget, string> | null {
  const sums = shaSumsText ? parseSha256Sums(shaSumsText) : new Map<string, string>();
  for (const asset of assets) {
    if (typeof asset.digest === "string" && asset.digest.startsWith("sha256:")) {
      const hex = asset.digest.slice("sha256:".length).trim().toLowerCase();
      if (/^[a-f0-9]{64}$/.test(hex)) {
        sums.set(asset.name, hex);
      }
    }
  }
  const resolved: Partial<Record<CuaDriverTarget, string>> = {};
  for (const target of TARGET_ORDER) {
    const assetName = `cua-driver-rs-${version}-${TARGET_ASSET_SUFFIX[target]}`;
    const digest = sums.get(assetName);
    if (!digest) return null;
    resolved[target] = digest;
  }
  return resolved as Record<CuaDriverTarget, string>;
}

function renderUpdatedRuntimeSource(
  source: string,
  version: string,
  checksums: Record<CuaDriverTarget, string>
): string {
  const withVersion = source.replace(
    /export const CUA_DRIVER_VERSION = "[^"]+";/,
    `export const CUA_DRIVER_VERSION = "${version}";`
  );
  const releasesBlock = [
    "const CUA_DRIVER_RELEASES: Record<CuaDriverTarget, CuaDriverRelease> = {",
    ...TARGET_ORDER.map(
      (target) =>
        `  "${target}": {\n    asset: \`cua-driver-rs-\${CUA_DRIVER_VERSION}-${TARGET_ASSET_SUFFIX[target]}\`,\n    sha256: "${checksums[target]}",\n  },`
    ),
    "};",
  ].join("\n");
  return withVersion.replace(
    /const CUA_DRIVER_RELEASES: Record<CuaDriverTarget, CuaDriverRelease> = \{[\s\S]*?\n\};/,
    releasesBlock
  );
}

async function fetchLatestCuaDriverRelease(): Promise<{
  version: string;
  checksums: Record<CuaDriverTarget, string>;
}> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "cybara-cua-driver-sync",
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch("https://api.github.com/repos/trycua/cua/releases?per_page=100", {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`GitHub releases query failed: HTTP ${response.status}`);
  }
  const releases = (await response.json()) as GitHubRelease[];
  const candidates = releases
    .filter(
      (rel) =>
        !rel.draft &&
        typeof rel.tag_name === "string" &&
        /^cua-driver-rs-v\d+\.\d+\.\d+$/.test(rel.tag_name)
    )
    .map((rel) => ({
      version: rel.tag_name.replace(/^cua-driver-rs-v/, ""),
      assets: rel.assets ?? [],
    }))
    .sort((a, b) => compareSemver(b.version, a.version));

  const latest = candidates[0];
  if (!latest) {
    throw new Error("No cua-driver-rs release found on trycua/cua");
  }

  let shaSumsText: string | undefined;
  const sumsAsset = latest.assets.find(
    (asset) => asset.name === "SHA256SUMS" || asset.name === "checksums.txt"
  );
  if (sumsAsset?.browser_download_url) {
    const sumsRes = await fetch(sumsAsset.browser_download_url, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (sumsRes.ok) {
      shaSumsText = await sumsRes.text();
    }
  }

  const checksums = extractDigestMap(latest.version, latest.assets, shaSumsText);
  if (!checksums) {
    throw new Error(`Release v${latest.version} is missing one or more platform binary checksums`);
  }
  return { version: latest.version, checksums };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const shouldWrite = args.has("--write");
  const failIfOutdated = args.has("--fail-if-outdated");

  const latest = await fetchLatestCuaDriverRelease();
  const cmp = compareSemver(latest.version, CUA_DRIVER_VERSION);

  console.log(
    JSON.stringify({
      current: CUA_DRIVER_VERSION,
      latest: latest.version,
      upToDate: cmp <= 0,
    })
  );

  if (cmp <= 0) {
    return;
  }

  if (shouldWrite) {
    const runtimePath = resolve(process.cwd(), "src/core/cua-driver-runtime.ts");
    const testPath = resolve(process.cwd(), "tests/core/cua-driver-runtime.test.ts");
    const runtimeSrc = readFileSync(runtimePath, "utf8");
    const nextRuntime = renderUpdatedRuntimeSource(runtimeSrc, latest.version, latest.checksums);
    writeFileSync(runtimePath, nextRuntime, "utf8");

    const testSrc = readFileSync(testPath, "utf8");
    const nextTest = testSrc
      .replace(
        /expect\(CUA_DRIVER_VERSION\)\.toBe\("[^"]+"\);/,
        `expect(CUA_DRIVER_VERSION).toBe("${latest.version}");`
      )
      .replace(
        /(expect\(getCuaDriverRelease\("darwin-arm64"\)\)\.toEqual\(\{[\s\S]*?sha256:\s*")[a-f0-9]{64}(")/,
        `$1${latest.checksums["darwin-arm64"]}$2`
      );
    writeFileSync(testPath, nextTest, "utf8");
    console.log(`Updated cua-driver from v${CUA_DRIVER_VERSION} to v${latest.version}`);
    return;
  }

  if (failIfOutdated) {
    process.exitCode = 1;
  }
}

await main();
