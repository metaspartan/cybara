import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "crypto";
import {
  decapsulatePqSharedKey,
  encapsulatePqSharedKey,
  generatePqKemKeyPair,
  generatePqSigningKeyPair,
  isValidPqKemPublicKey,
  isValidPqSigningPublicKey,
  PQ_SUITE,
  signPqPayload,
  verifyPqPayload,
} from "../pqc";
import { NEARBY_PROTOCOL, type NearbyEncryptedEnvelope, type NearbyIdentity } from "./types";

const PQ_ENVELOPE_KEY_INFO = "cybara-nearby-cnsa2-envelope-v3";

function publicKeyFingerprint(publicKey: string): string {
  return createHash("sha512").update(publicKey).digest("hex").slice(0, 24);
}

export function createNearbyIdentity(): NearbyIdentity {
  const pqKem = generatePqKemKeyPair();
  const pqSign = generatePqSigningKeyPair();
  const publicKey = pqSign.publicKey;
  const privateKey = pqSign.privateKey;
  const fingerprint = publicKeyFingerprint(publicKey);
  return {
    id: `peer_${createHash("sha512").update(publicKey).digest("hex").slice(0, 32)}`,
    publicKey,
    privateKey,
    fingerprint,
    pqKemPublicKey: pqKem.publicKey,
    pqKemPrivateKey: pqKem.privateKey,
    pqSignPublicKey: pqSign.publicKey,
    pqSignPrivateKey: pqSign.privateKey,
  };
}

export function verifyNearbyPeerPqKeys(pqKemPublicKey: string, pqSignPublicKey: string): boolean {
  return isValidPqKemPublicKey(pqKemPublicKey) && isValidPqSigningPublicKey(pqSignPublicKey);
}

export function encapsulateNearbyPqSharedKey(remotePqKemPublicKey: string): {
  sharedKey: string;
  kemCiphertext: string;
  algorithm: string;
} {
  const result = encapsulatePqSharedKey({
    remotePqKemPublicKey,
    salt: NEARBY_PROTOCOL,
    info: PQ_ENVELOPE_KEY_INFO,
  });
  return {
    sharedKey: result.sharedKey,
    kemCiphertext: result.kemCiphertext,
    algorithm: PQ_SUITE,
  };
}

export function decapsulateNearbyPqSharedKey(
  localPqKemPrivateKey: string,
  kemCiphertext: string
): string {
  return decapsulatePqSharedKey({
    localPqKemPrivateKey,
    kemCiphertext,
    salt: NEARBY_PROTOCOL,
    info: PQ_ENVELOPE_KEY_INFO,
  });
}

export function signNearbyPairRequest(
  pqSignPrivateKey: string,
  input: {
    peerId: string;
    publicKey: string;
    pqKemPublicKey: string;
    callbackPort: number;
  }
): string {
  return signPqPayload(
    pqSignPrivateKey,
    `pair-req:${NEARBY_PROTOCOL}:${input.peerId}:${input.publicKey}:${input.pqKemPublicKey}:${input.callbackPort}`
  );
}

export function verifyNearbyPairRequestSignature(
  pqSignPublicKey: string,
  input: {
    peerId: string;
    publicKey: string;
    pqKemPublicKey: string;
    callbackPort: number;
  },
  signature: string
): boolean {
  return verifyPqPayload(
    pqSignPublicKey,
    `pair-req:${NEARBY_PROTOCOL}:${input.peerId}:${input.publicKey}:${input.pqKemPublicKey}:${input.callbackPort}`,
    signature
  );
}

export function signNearbyPairResponse(
  pqSignPrivateKey: string,
  input: {
    pairingId: string;
    responderPeerId: string;
    initiatorPeerId: string;
    responderPublicKey: string;
    kemCiphertext: string;
  }
): string {
  return signPqPayload(
    pqSignPrivateKey,
    `pair-res:${NEARBY_PROTOCOL}:${input.pairingId}:${input.responderPeerId}:${input.initiatorPeerId}:${input.responderPublicKey}:${input.kemCiphertext}`
  );
}

export function verifyNearbyPairResponseSignature(
  pqSignPublicKey: string,
  input: {
    pairingId: string;
    responderPeerId: string;
    initiatorPeerId: string;
    responderPublicKey: string;
    kemCiphertext: string;
  },
  signature: string
): boolean {
  return verifyPqPayload(
    pqSignPublicKey,
    `pair-res:${NEARBY_PROTOCOL}:${input.pairingId}:${input.responderPeerId}:${input.initiatorPeerId}:${input.responderPublicKey}:${input.kemCiphertext}`,
    signature
  );
}

function envelopeSigningPayload(envelope: Omit<NearbyEncryptedEnvelope, "pqSignature">): string {
  return [
    envelope.protocol,
    envelope.senderId,
    envelope.requestId,
    envelope.timestamp,
    envelope.nonce,
    envelope.ciphertext,
    envelope.tag,
    envelope.pqAlgorithm ?? "",
  ].join(":");
}

export function verifyNearbyPeerIdentity(id: string, publicKey: string): boolean {
  if (!isValidPqSigningPublicKey(publicKey)) return false;
  const expected = `peer_${createHash("sha512").update(publicKey).digest("hex").slice(0, 32)}`;
  return expected === id;
}

export function getNearbyFingerprint(publicKey: string): string {
  return publicKeyFingerprint(publicKey);
}

export function deriveNearbyVerificationCode(
  pairingId: string,
  localId: string,
  remoteId: string,
  sharedKey: string
): string {
  const ids = [localId, remoteId].sort().join(":");
  const digest = createHmac("sha512", Buffer.from(sharedKey, "base64url"))
    .update(`${pairingId}:${ids}`)
    .digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

export function createNearbyPairingProof(pairingId: string, sharedKey: string): string {
  return createHmac("sha512", Buffer.from(sharedKey, "base64url"))
    .update(`confirm:${pairingId}`)
    .digest("base64url");
}

export function verifyNearbyPairingProof(
  pairingId: string,
  sharedKey: string,
  proof: string
): boolean {
  const expected = Buffer.from(createNearbyPairingProof(pairingId, sharedKey));
  const received = Buffer.from(proof);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function envelopeAad(senderId: string, requestId: string, timestamp: string): Buffer {
  return Buffer.from(`${NEARBY_PROTOCOL}:${senderId}:${requestId}:${timestamp}`, "utf8");
}

export function encryptNearbyEnvelope(
  senderId: string,
  sharedKey: string,
  payload: unknown,
  now = new Date(),
  pqSignPrivateKey?: string
): NearbyEncryptedEnvelope {
  const requestId = randomUUID();
  const timestamp = now.toISOString();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(sharedKey, "base64url"), nonce);
  cipher.setAAD(envelopeAad(senderId, requestId, timestamp));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  const base: NearbyEncryptedEnvelope = {
    protocol: NEARBY_PROTOCOL,
    senderId,
    requestId,
    timestamp,
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
  if (pqSignPrivateKey) {
    base.pqAlgorithm = PQ_SUITE;
    base.pqSignature = signPqPayload(pqSignPrivateKey, envelopeSigningPayload(base));
  }
  return base;
}

export function decryptNearbyEnvelope(
  envelope: NearbyEncryptedEnvelope,
  sharedKey: string,
  now = Date.now(),
  maxAgeMs = 5 * 60 * 1000,
  pqOptions?: { requirePq?: boolean; pqSignPublicKey?: string }
): unknown {
  if (envelope.protocol !== NEARBY_PROTOCOL) throw new Error("Unsupported nearby protocol");
  const timestampMs = Date.parse(envelope.timestamp);
  if (!Number.isFinite(timestampMs) || Math.abs(now - timestampMs) > maxAgeMs) {
    throw new Error("Nearby message expired");
  }
  if (pqOptions?.requirePq || envelope.pqSignature) {
    if (
      !pqOptions?.pqSignPublicKey ||
      typeof envelope.pqSignature !== "string" ||
      !verifyPqPayload(
        pqOptions.pqSignPublicKey,
        envelopeSigningPayload(envelope),
        envelope.pqSignature
      )
    ) {
      throw new Error("Post-quantum envelope signature verification failed");
    }
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(sharedKey, "base64url"),
    Buffer.from(envelope.nonce, "base64url")
  );
  decipher.setAAD(envelopeAad(envelope.senderId, envelope.requestId, envelope.timestamp));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as unknown;
}
