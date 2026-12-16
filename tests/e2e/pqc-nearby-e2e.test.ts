import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "crypto";
import db from "../../src/core/database";
import {
  createNearbyIdentity,
  decryptNearbyEnvelope,
  deriveNearbyVerificationCode,
  encapsulateNearbyHybridSharedKey,
  encryptNearbyEnvelope,
  getNearbySettings,
  NearbyService,
  setNearbySettings,
  signNearbyPairRequest,
  signNearbyPairResponse,
  upgradeLegacyNearbyIdentity,
  verifyNearbyPairRequestSignature,
  verifyNearbyPairResponseSignature,
} from "../../src/core/nearby";
import { PQ_HYBRID_SUITE, PQ_KEM_ALGORITHM } from "../../src/core/pqc";
import { persistSession, upsertPersistedSessionMessage } from "../../src/core/session-context";

const sessionIds: string[] = [];

afterEach(() => {
  for (const sessionId of sessionIds.splice(0)) {
    db.query("DELETE FROM session_messages WHERE session_id = ?").run(sessionId);
    db.query("DELETE FROM chat_sessions WHERE id = ?").run(sessionId);
  }
});

function allocateLoopbackPort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  const port = probe.port;
  probe.stop(true);
  if (typeof port !== "number") throw new Error("Failed to allocate loopback port");
  return port;
}

describe("end-to-end post-quantum nearby protocol", () => {
  test("upgrades legacy classical nearby identities without rotating device id or x25519 key", () => {
    const fresh = createNearbyIdentity();
    const legacyShape = {
      id: fresh.id,
      publicKey: fresh.publicKey,
      privateKey: fresh.privateKey,
    };
    const upgraded = upgradeLegacyNearbyIdentity(legacyShape);
    expect(upgraded.id).toBe(fresh.id);
    expect(upgraded.publicKey).toBe(fresh.publicKey);
    expect(upgraded.privateKey).toBe(fresh.privateKey);
    expect(upgraded.pqKemPublicKey.length).toBeGreaterThan(1000);
    expect(upgraded.pqSignPublicKey.length).toBeGreaterThan(2000);
  });

  test("pairs with X25519+ML-KEM-768+ML-DSA-65, transfers PQ-signed session, and rejects downgrade or forgery", async () => {
    const previousSettings = getNearbySettings();
    const servicePort = allocateLoopbackPort();
    const peerIdentity = createNearbyIdentity();
    const service = new NearbyService();

    let servicePeerId = "";
    let servicePqSignPublicKey = "";
    let establishedSharedKey = "";
    let establishedPairingId = "";
    let receivedOutboundEnvelope: unknown = null;

    const remotePeer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/v1/info") {
          return Response.json({
            protocol: "cybara-nearby-v1",
            peerId: peerIdentity.id,
            peerName: "Remote PQ Peer",
            fingerprint: peerIdentity.fingerprint,
          });
        }
        if (request.method === "POST" && url.pathname === "/v1/pair/request") {
          const body = (await request.json()) as {
            protocol: string;
            peerId: string;
            peerName: string;
            publicKey: string;
            callbackPort: number;
            pqKemPublicKey: string;
            pqSignPublicKey: string;
            pqSignature: string;
          };
          expect(body.pqKemPublicKey).toBeTruthy();
          expect(body.pqSignPublicKey).toBeTruthy();
          expect(body.pqSignature).toBeTruthy();
          expect(
            verifyNearbyPairRequestSignature(
              body.pqSignPublicKey,
              {
                peerId: body.peerId,
                publicKey: body.publicKey,
                pqKemPublicKey: body.pqKemPublicKey,
                callbackPort: body.callbackPort,
              },
              body.pqSignature
            )
          ).toBe(true);

          servicePeerId = body.peerId;
          servicePqSignPublicKey = body.pqSignPublicKey;
          establishedPairingId = randomUUID();
          const hybrid = encapsulateNearbyHybridSharedKey(
            peerIdentity.privateKey,
            body.publicKey,
            body.pqKemPublicKey
          );
          establishedSharedKey = hybrid.sharedKey;
          const pqSignature = signNearbyPairResponse(peerIdentity.pqSignPrivateKey, {
            pairingId: establishedPairingId,
            responderPeerId: peerIdentity.id,
            initiatorPeerId: body.peerId,
            responderPublicKey: peerIdentity.publicKey,
            kemCiphertext: hybrid.kemCiphertext,
          });
          return Response.json({
            protocol: "cybara-nearby-v1",
            pairingId: establishedPairingId,
            peerId: peerIdentity.id,
            peerName: "Remote PQ Peer",
            publicKey: peerIdentity.publicKey,
            fingerprint: peerIdentity.fingerprint,
            pqAlgorithm: PQ_KEM_ALGORITHM,
            pqKemCiphertext: hybrid.kemCiphertext,
            pqSignPublicKey: peerIdentity.pqSignPublicKey,
            pqSignature,
          });
        }
        if (request.method === "POST" && url.pathname === "/v1/pair/confirm") {
          return Response.json({
            protocol: "cybara-nearby-v1",
            localConfirmed: true,
            remoteConfirmed: true,
          });
        }
        if (request.method === "POST" && url.pathname === "/v1/transfer") {
          receivedOutboundEnvelope = await request.json();
          const decrypted = decryptNearbyEnvelope(
            receivedOutboundEnvelope as Parameters<typeof decryptNearbyEnvelope>[0],
            establishedSharedKey,
            Date.now(),
            5 * 60 * 1000,
            { pqSignPublicKey: servicePqSignPublicKey, requirePq: true }
          ) as { title?: string; messages?: Array<{ content: string }> };
          expect(decrypted.title).toBe("Quantum Safe Session");
          return Response.json({ status: "received" });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      await service.configure({
        ...previousSettings,
        enabled: true,
        autoAdvertise: true,
        port: servicePort,
      });

      const initialStatus = await service.status();
      expect(initialStatus.postQuantum?.enabled).toBe(true);
      expect(initialStatus.postQuantum?.suite).toBe(PQ_HYBRID_SUITE);

      const pairing = await service.pairByAddress(`http://127.0.0.1:${remotePeer.port}`);
      const expectedCode = deriveNearbyVerificationCode(
        pairing.id,
        servicePeerId,
        peerIdentity.id,
        establishedSharedKey
      );
      expect(pairing.verificationCode).toBe(expectedCode);

      await service.confirmPairing(pairing.id);
      const pairedStatus = await service.status();
      const persistedPeer = pairedStatus.pairedPeers.find((peer) => peer.id === peerIdentity.id);
      expect(persistedPeer?.pqEnabled).toBe(true);
      expect(persistedPeer?.pqAlgorithm).toBe(PQ_KEM_ALGORITHM);
      expect(pairedStatus.postQuantum?.pqPairedPeerCount).toBeGreaterThanOrEqual(1);

      const sourceSessionId = randomUUID();
      sessionIds.push(sourceSessionId);
      const sourceMessages = [
        {
          role: "user" as const,
          content: "Verify ML-KEM-768 and ML-DSA-65 end-to-end.",
          timestamp: new Date().toISOString(),
        },
      ];
      expect(
        await persistSession(
          sourceSessionId,
          "agent-default",
          sourceMessages,
          null,
          "Quantum Safe Session"
        )
      ).toBe(true);
      await upsertPersistedSessionMessage(sourceSessionId, "agent-default", sourceMessages[0], {
        stableKey: "source:0",
      });

      const sent = await service.sendSession(peerIdentity.id, sourceSessionId);
      expect(sent.transferId).toBeTruthy();
      expect(receivedOutboundEnvelope).toMatchObject({
        pqAlgorithm: PQ_HYBRID_SUITE,
      });

      const validInboundBundle = {
        protocol: "cybara-nearby-v1",
        kind: "session",
        transferId: randomUUID(),
        sourceSessionId: randomUUID(),
        sourceAgentId: "agent-remote",
        title: "Inbound PQ Verified Chat",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        workspace: { name: "cybara" },
        messages: [{ role: "user", content: "Signed with ML-DSA-65" }],
      };

      const signedEnvelope = encryptNearbyEnvelope(
        peerIdentity.id,
        establishedSharedKey,
        validInboundBundle,
        new Date(),
        peerIdentity.pqSignPrivateKey
      );
      const validResponse = await fetch(`http://127.0.0.1:${servicePort}/v1/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signedEnvelope),
      });
      expect(validResponse.status).toBe(200);
      const accepted = await service.acceptTransfer(validInboundBundle.transferId);
      sessionIds.push(accepted.sessionId);
      expect(accepted.sessionId).toBeTruthy();

      const downgradeEnvelope = encryptNearbyEnvelope(
        peerIdentity.id,
        establishedSharedKey,
        { ...validInboundBundle, transferId: randomUUID() },
        new Date()
      );
      const downgradeResponse = await fetch(`http://127.0.0.1:${servicePort}/v1/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(downgradeEnvelope),
      });
      expect(downgradeResponse.ok).toBe(false);
      const downgradeBody = (await downgradeResponse.json()) as { error?: string };
      expect(downgradeBody.error?.toLowerCase()).toContain("post-quantum");

      const baseEnvelope = encryptNearbyEnvelope(
        peerIdentity.id,
        establishedSharedKey,
        { ...validInboundBundle, transferId: randomUUID() },
        new Date(),
        peerIdentity.pqSignPrivateKey
      );
      const tamperedSignature = `${baseEnvelope.pqSignature?.slice(0, 20)}${
        baseEnvelope.pqSignature?.[20] === "A" ? "B" : "A"
      }${baseEnvelope.pqSignature?.slice(21)}`;
      const tamperedResponse = await fetch(`http://127.0.0.1:${servicePort}/v1/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...baseEnvelope, pqSignature: tamperedSignature }),
      });
      expect(tamperedResponse.ok).toBe(false);
      const tamperedBody = (await tamperedResponse.json()) as { error?: string };
      expect(tamperedBody.error?.toLowerCase()).toContain("signature");

      const attacker = createNearbyIdentity();
      const forgedPairSig = signNearbyPairRequest(peerIdentity.pqSignPrivateKey, {
        peerId: attacker.id,
        publicKey: attacker.publicKey,
        pqKemPublicKey: attacker.pqKemPublicKey,
        callbackPort: remotePeer.port ?? 4270,
      });
      const forgedPairResponse = await fetch(`http://127.0.0.1:${servicePort}/v1/pair/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          protocol: "cybara-nearby-v1",
          peerId: attacker.id,
          peerName: "Forged Peer",
          publicKey: attacker.publicKey,
          callbackPort: remotePeer.port ?? 4270,
          pqKemPublicKey: attacker.pqKemPublicKey,
          pqSignPublicKey: attacker.pqSignPublicKey,
          pqSignature: forgedPairSig,
        }),
      });
      expect(forgedPairResponse.ok).toBe(false);
      const forgedPairBody = (await forgedPairResponse.json()) as { error?: string };
      expect(forgedPairBody.error?.toLowerCase()).toContain("post-quantum");

      expect(
        verifyNearbyPairResponseSignature(
          peerIdentity.pqSignPublicKey,
          {
            pairingId: establishedPairingId,
            responderPeerId: peerIdentity.id,
            initiatorPeerId: servicePeerId,
            responderPublicKey: peerIdentity.publicKey,
            kemCiphertext: "tampered",
          },
          forgedPairSig
        )
      ).toBe(false);
    } finally {
      service.removePeer(peerIdentity.id);
      service.stop();
      remotePeer.stop(true);
      setNearbySettings(previousSettings);
    }
  });
});
