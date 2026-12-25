import { afterEach, describe, expect, test } from "bun:test";
import { connect, createServer, type Server } from "net";
import { buildConnector } from "undici";
import {
  createCidrAllowlistConnector,
  createPublicHttpConnector,
  fetchPublicHttpUrl,
  isIpInCidr,
  isPrivateOrBlockedIp,
} from "../../src/core/outbound-url-policy";

let server: Server | null = null;

afterEach(() => {
  server?.close();
  server = null;
});

describe("outbound URL connected-peer policy", () => {
  test("recognizes private and mapped loopback addresses", () => {
    expect(isPrivateOrBlockedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrBlockedIp("1.1.1.1")).toBe(false);
  });

  test("matches IPv4 and IPv6 addresses against CIDR ranges", () => {
    expect(isIpInCidr("192.168.1.42", "192.168.1.0/24")).toBe(true);
    expect(isIpInCidr("192.168.2.42", "192.168.1.0/24")).toBe(false);
    expect(isIpInCidr("fd00::42", "fd00::/8")).toBe(true);
    expect(isIpInCidr("2001:db8::42", "fd00::/8")).toBe(false);
    expect(isIpInCidr("::ffff:192.168.1.42", "192.168.1.0/24")).toBe(true);
    expect(isIpInCidr("192.168.1.42", "fd00::/8")).toBe(false);
  });

  test("allows only connected peers inside the configured CIDR", async () => {
    server = createServer();
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");
    const localConnector: ReturnType<typeof buildConnector> = (_options, callback) => {
      const socket = connect(address.port, "127.0.0.1");
      socket.once("connect", () => callback(null, socket));
      socket.once("error", (error) => callback(error, null));
    };
    const guardedConnector = createCidrAllowlistConnector(() => ["127.0.0.0/8"], localConnector);
    await new Promise<void>((resolve, reject) => {
      guardedConnector(
        { hostname: "127.0.0.1", host: "127.0.0.1", protocol: "http:", port: String(address.port) },
        (error, socket) => {
          socket?.destroy();
          if (error) reject(error);
          else resolve();
        }
      );
    });
  });

  test("rejects a connected peer outside the configured CIDR", async () => {
    server = createServer();
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");
    const localConnector: ReturnType<typeof buildConnector> = (_options, callback) => {
      const socket = connect(address.port, "127.0.0.1");
      socket.once("connect", () => callback(null, socket));
      socket.once("error", (error) => callback(error, null));
    };
    const guardedConnector = createCidrAllowlistConnector(() => ["10.0.0.0/8"], localConnector);
    const error = await new Promise<Error>((resolve, reject) => {
      guardedConnector(
        { hostname: "127.0.0.1", host: "127.0.0.1", protocol: "http:", port: String(address.port) },
        (connectionError, socket) => {
          socket?.destroy();
          if (connectionError) resolve(connectionError);
          else reject(new Error("Unlisted peer was accepted"));
        }
      );
    });
    expect(error.message).toContain("outside the configured CIDR allowlist");
  });

  test("rejects a private peer even when the requested hostname is public", async () => {
    server = createServer();
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");

    const localConnector: ReturnType<typeof buildConnector> = (_options, callback) => {
      const socket = connect(address.port, "127.0.0.1");
      socket.once("connect", () => callback(null, socket));
      socket.once("error", (error) => callback(error, null));
    };
    const guardedConnector = createPublicHttpConnector(localConnector);
    const error = await new Promise<Error>((resolve, reject) => {
      guardedConnector(
        {
          hostname: "public.example",
          host: "public.example",
          protocol: "http:",
          port: "80",
        },
        (connectionError, socket) => {
          socket?.destroy();
          if (connectionError) resolve(connectionError);
          else reject(new Error("Private peer was accepted"));
        }
      );
    });

    expect(error.message).toContain("Blocked connected address");
  });

  test("rejects private URL shapes before opening a connection", async () => {
    await expect(fetchPublicHttpUrl("http://127.0.0.1:4269/private")).rejects.toThrow(
      "Blocked hostname"
    );
  });
});
