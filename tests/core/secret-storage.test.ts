import { afterEach, describe, expect, test } from "bun:test";
import { readSubprocessStreamAsText } from "../../src/core/subprocess-output";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function run(home: string, source: string): Promise<string> {
  const subprocess = Bun.spawn([process.execPath, "-e", source], {
    cwd: join(import.meta.dir, "..", ".."),
    env: { ...Bun.env, CYBARA_HOME: home, NODE_ENV: "production" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    subprocess.exited,
    readSubprocessStreamAsText(subprocess.stdout),
    readSubprocessStreamAsText(subprocess.stderr),
  ]);
  if (exitCode !== 0) throw new Error(stderr || stdout);
  return stdout;
}

function temporaryHome(): string {
  const home = mkdtempSync(join(tmpdir(), "cybara-secret-storage-"));
  homes.push(home);
  return home;
}

describe("credential storage", () => {
  test("authenticates ciphertext and binds it to its storage context", async () => {
    const home = temporaryHome();
    const output = await run(
      home,
      `
        const storage = await import("./src/core/secret-storage.ts");
        const sealed = storage.sealSecret("provider-token", "provider:p1:api_key");
        let wrongContext = false;
        let tampered = false;
        try { storage.openSecret(sealed, "provider:p2:api_key"); } catch { wrongContext = true; }
        try { storage.openSecret(sealed.slice(0, -1) + (sealed.endsWith("A") ? "B" : "A"), "provider:p1:api_key"); } catch { tampered = true; }
        console.log(JSON.stringify({ sealed, opened: storage.openSecret(sealed, "provider:p1:api_key"), wrongContext, tampered }));
      `
    );
    const result = JSON.parse(output.trim()) as {
      sealed: string;
      opened: string;
      wrongContext: boolean;
      tampered: boolean;
    };

    expect(result.sealed).toStartWith("cybara-secret:v1:");
    expect(result.opened).toBe("provider-token");
    expect(result.wrongContext).toBe(true);
    expect(result.tampered).toBe(true);
    expect(readFileSync(join(home, "secure", "storage.key"))).toHaveLength(32);
    if (process.platform !== "win32") {
      expect(statSync(join(home, "secure", "storage.key")).mode & 0o777).toBe(0o600);
    }
  });

  test("encrypts database credentials and returns plaintext only through typed tables", async () => {
    const home = temporaryHome();
    const output = await run(
      home,
      `
        const { tables } = await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        tables.providers.create({ id: "p1", provider: "openai", name: "OpenAI", api_key: "api-secret", access_token: "access-secret", refresh_token: "refresh-secret", is_default: true });
        tables.channels.create({ id: "c1", type: "discord", name: "Discord", config: { bot_token: "channel-secret" }, enabled: true });
        tables.mcpServers.create({ id: "m1", name: "Remote", command: "", env: "AUTHORIZATION=Bearer mcp-secret", enabled: true });
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const provider = db.query("SELECT api_key, access_token, refresh_token FROM providers WHERE id='p1'").get();
        const channel = db.query("SELECT config FROM channels WHERE id='c1'").get();
        const mcp = db.query("SELECT env FROM mcp_servers WHERE id='m1'").get();
        db.close();
        console.log("RESULT=" + JSON.stringify({ provider, channel, mcp, openedProvider: tables.providers.get("p1"), openedChannel: tables.channels.get("c1"), openedMcp: tables.mcpServers.get("m1") }));
      `
    );
    const marker = output
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    expect(marker).toBeDefined();
    const result = JSON.parse(marker?.slice("RESULT=".length) ?? "{}") as Record<string, unknown>;
    expect(JSON.stringify(result.provider)).not.toContain("api-secret");
    expect(JSON.stringify(result.channel)).not.toContain("channel-secret");
    expect(JSON.stringify(result.mcp)).not.toContain("mcp-secret");
    expect(result.openedProvider).toMatchObject({ api_key: "api-secret" });
    expect(result.openedChannel).toMatchObject({
      config: JSON.stringify({ bot_token: "channel-secret" }),
    });
    expect(result.openedMcp).toMatchObject({ env: "AUTHORIZATION=Bearer mcp-secret" });
  });

  test("preserves sealed MCP env when a partial update cannot decrypt it", async () => {
    const home = temporaryHome();
    const created = await run(
      home,
      `
        const { tables } = await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        tables.mcpServers.create({ id: "m1", name: "Original", command: "bunx", env: "TOKEN=secret", enabled: true });
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const row = db.query("SELECT env FROM mcp_servers WHERE id='m1'").get();
        db.close();
        console.log("RESULT=" + JSON.stringify(row));
      `
    );
    const originalMarker = created
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    const original = JSON.parse(originalMarker?.slice("RESULT=".length) ?? "{}") as {
      env?: string;
    };
    writeFileSync(join(home, "secure", "storage.key"), crypto.getRandomValues(new Uint8Array(32)));

    const updated = await run(
      home,
      `
        const { tables } = await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        tables.mcpServers.update("m1", { name: "Renamed" });
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const row = db.query("SELECT name, env FROM mcp_servers WHERE id='m1'").get();
        db.close();
        console.log("RESULT=" + JSON.stringify(row));
      `
    );
    const updatedMarker = updated
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    const result = JSON.parse(updatedMarker?.slice("RESULT=".length) ?? "{}") as {
      name?: string;
      env?: string;
    };

    expect(original.env).toStartWith("cybara-secret:v1:");
    expect(result.name).toBe("Renamed");
    expect(result.env).toBe(original.env);
  });

  test("encrypts memory-provider and sandbox credentials in the config table", async () => {
    const home = temporaryHome();
    const output = await run(
      home,
      `
        const { config } = await import("./src/core/config.ts");
        const { Database } = await import("bun:sqlite");
        config.setMemoryProviderSettings({ provider: "mem0", mem0: { apiKey: "memory-secret" } });
        config.setSandboxRuntime({ enabled: true, provider: "auto", network: "deny", remoteUrl: "https://api.e2b.dev", remoteApiKey: "sandbox-secret" });
        const sentinelRoundTrip = config.setSandboxRuntime({ enabled: true, provider: "auto", network: "deny", remoteUrl: "https://api.e2b.dev", remoteApiKey: "***redacted***" });
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const rows = db.query("SELECT key, value FROM config WHERE key IN ('memory_provider','sandbox_runtime')").all();
        db.close();
        console.log("RESULT=" + JSON.stringify({ rows, memory: config.getMemoryProviderSettings().mem0.apiKey, sandbox: config.getSandboxRuntime().remoteApiKey, sentinelRoundTrip: sentinelRoundTrip.remoteApiKey }));
      `
    );
    const marker = output
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    expect(marker).toBeDefined();
    const result = JSON.parse(marker?.slice("RESULT=".length) ?? "{}") as {
      rows: Array<{ key: string; value: string }>;
      memory: string;
      sandbox: string;
      sentinelRoundTrip: string;
    };

    expect(result.rows).toHaveLength(2);
    for (const row of result.rows) {
      expect(row.value).not.toContain("memory-secret");
      expect(row.value).not.toContain("sandbox-secret");
      expect(row.value).toContain("cybara-secret:v1:");
    }
    expect(result.memory).toBe("memory-secret");
    expect(result.sandbox).toBe("sandbox-secret");
    expect(result.sentinelRoundTrip).toBe("sandbox-secret");
  });

  test("migrates existing plaintext config secrets on startup", async () => {
    const home = temporaryHome();
    await run(
      home,
      `
        await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        db.query("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run("memory_provider", JSON.stringify({ provider: "mem0", mem0: { apiKey: "legacy-memory-key" } }));
        db.query("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run("sandbox_runtime", JSON.stringify({ enabled: true, provider: "auto", network: "deny", remoteApiKey: "legacy-sandbox-key" }));
        db.close();
      `
    );
    const output = await run(
      home,
      `
        const { config } = await import("./src/core/config.ts");
        const { Database } = await import("bun:sqlite");
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const rows = db.query("SELECT key, value FROM config WHERE key IN ('memory_provider','sandbox_runtime')").all();
        db.close();
        console.log("RESULT=" + JSON.stringify({ rows, memory: config.getMemoryProviderSettings().mem0.apiKey, sandbox: config.getSandboxRuntime().remoteApiKey }));
      `
    );
    const marker = output
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    const result = JSON.parse(marker?.slice("RESULT=".length) ?? "{}") as {
      rows: Array<{ key: string; value: string }>;
      memory: string;
      sandbox: string;
    };

    for (const row of result.rows) {
      expect(row.value).not.toContain("legacy-memory-key");
      expect(row.value).not.toContain("legacy-sandbox-key");
      expect(row.value).toContain("cybara-secret:v1:");
    }
    expect(result.memory).toBe("legacy-memory-key");
    expect(result.sandbox).toBe("legacy-sandbox-key");
  });

  test("migrates existing plaintext database credentials on startup", async () => {
    const home = temporaryHome();
    await run(
      home,
      `
        await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        db.query("INSERT INTO providers (id, provider, name, api_key, is_default) VALUES (?, ?, ?, ?, ?)").run("legacy-provider", "openai", "Legacy", "legacy-api-key", 0);
        db.query("INSERT INTO channels (id, type, name, config, enabled) VALUES (?, ?, ?, ?, ?)").run("legacy-channel", "discord", "Legacy", JSON.stringify({ bot_token: "legacy-bot-token" }), 1);
        db.close();
      `
    );
    const output = await run(
      home,
      `
        const { tables } = await import("./src/core/database.ts");
        const { Database } = await import("bun:sqlite");
        const db = new Database(process.env.CYBARA_HOME + "/data/platform.db");
        const rawProvider = db.query("SELECT api_key FROM providers WHERE id='legacy-provider'").get();
        const rawChannel = db.query("SELECT config FROM channels WHERE id='legacy-channel'").get();
        db.close();
        console.log("RESULT=" + JSON.stringify({ rawProvider, rawChannel, provider: tables.providers.get("legacy-provider"), channel: tables.channels.get("legacy-channel") }));
      `
    );
    const marker = output
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    const result = JSON.parse(marker?.slice("RESULT=".length) ?? "{}") as Record<string, unknown>;

    expect(JSON.stringify(result.rawProvider)).not.toContain("legacy-api-key");
    expect(JSON.stringify(result.rawChannel)).not.toContain("legacy-bot-token");
    expect(result.provider).toMatchObject({ api_key: "legacy-api-key" });
    expect(result.channel).toMatchObject({
      config: JSON.stringify({ bot_token: "legacy-bot-token" }),
    });
  });

  test("wraps storage keys with scrypt v2 and stays backward compatible with legacy v1", async () => {
    const home = temporaryHome();
    const output = await run(
      home,
      `
        const crypto = await import("crypto");
        const storage = await import("./src/core/secret-storage.ts");
        const key = crypto.randomBytes(32);
        const wrapped = storage.wrapStorageKey(key, "correct-horse-battery-staple");
        const unwrapped = storage.unwrapStorageKey(wrapped, "correct-horse-battery-staple");
        let wrongPasswordRejected = false;
        let tamperedRejected = false;
        try { storage.unwrapStorageKey(wrapped, "wrong-passphrase"); } catch { wrongPasswordRejected = true; }
        const prefix = "cybara-keybackup:v2:";
        const payload = Buffer.from(wrapped.slice(prefix.length), "base64url");
        payload[payload.length - 1] ^= 0xff;
        const tampered = prefix + payload.toString("base64url");
        try { storage.unwrapStorageKey(tampered, "correct-horse-battery-staple"); } catch { tamperedRejected = true; }

        const legacySalt = crypto.randomBytes(16);
        const legacyIv = crypto.randomBytes(12);
        const legacyDerived = crypto.pbkdf2Sync("legacy-passphrase", legacySalt, 310_000, 32, "sha256");
        const cipher = crypto.createCipheriv("aes-256-gcm", legacyDerived, legacyIv);
        const encrypted = Buffer.concat([cipher.update(key), cipher.final()]);
        const tag = cipher.getAuthTag();
        const legacyWrapped = "cybara-keybackup:v1:" + Buffer.concat([legacySalt, legacyIv, tag, encrypted]).toString("base64url");
        const legacyUnwrapped = storage.unwrapStorageKey(legacyWrapped, "legacy-passphrase");

        console.log("RESULT=" + JSON.stringify({
          wrappedPrefix: wrapped.startsWith("cybara-keybackup:v2:"),
          isWrappedV2: storage.isWrappedStorageKey(wrapped),
          isWrappedV1: storage.isWrappedStorageKey(legacyWrapped),
          roundTripMatch: Buffer.compare(key, unwrapped) === 0,
          legacyMatch: Buffer.compare(key, legacyUnwrapped) === 0,
          wrongPasswordRejected,
          tamperedRejected,
        }));
      `
    );
    const marker = output
      .trim()
      .split("\n")
      .find((line) => line.startsWith("RESULT="));
    const result = JSON.parse(marker?.slice("RESULT=".length) ?? "{}") as {
      wrappedPrefix: boolean;
      isWrappedV2: boolean;
      isWrappedV1: boolean;
      roundTripMatch: boolean;
      legacyMatch: boolean;
      wrongPasswordRejected: boolean;
      tamperedRejected: boolean;
    };
    expect(result.wrappedPrefix).toBe(true);
    expect(result.isWrappedV2).toBe(true);
    expect(result.isWrappedV1).toBe(true);
    expect(result.roundTripMatch).toBe(true);
    expect(result.legacyMatch).toBe(true);
    expect(result.wrongPasswordRejected).toBe(true);
    expect(result.tamperedRejected).toBe(true);
  });
});
