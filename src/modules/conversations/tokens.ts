import { createHash, createHmac, hash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "@/platform/config";
import { isUuid, newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";

// Visitor tokens and proofs of work of the chat widget (PILOT-B1). A token is signed with WIDGET_TOKEN_KEYS and names the
// id of its key, so a key change ends no session (PILOT-I4). The database keeps only the hash of the visitor id.

/** A visitor session lasts 30 days (values of the pilot in docs/milestones/README.md). */
export const VISITOR_SESSION_DAYS = 30;

/** A challenge of the proof of work can be solved for this long. Long enough for a slow phone, short for reuse. */
export const PROOF_VALID_MS = 5 * 60 * 1000;

/**
 * Leading zero bits that a solution needs: about a million hashes, which a browser does in about 1 second (PILOT-B1).
 */
export const PROOF_BITS = 20;

/** Bytes of the random part of a challenge. */
const CHALLENGE_BYTES = 16;

interface Key {
  id: string;
  secret: Buffer;
}

/** The keys of WIDGET_TOKEN_KEYS, the signing one first. Empty when the setting is missing. */
export function widgetKeys(): Key[] {
  const setting = config().WIDGET_TOKEN_KEYS;
  if (!setting) return [];
  return setting.split(",").map((pair) => {
    const [id, secret] = pair.split(":");
    return { id, secret: Buffer.from(secret, "base64url") };
  });
}

const sign = (key: Key, text: string) => createHmac("sha256", key.secret).update(text).digest("base64url");

function signed(payload: object): string {
  const [key] = widgetKeys();
  if (!key) throw new Error("WIDGET_TOKEN_KEYS is missing.");
  const text = Buffer.from(JSON.stringify({ ...payload, kid: key.id })).toString("base64url");
  return `${text}.${sign(key, text)}`;
}

/** The payload of a token whose signature one of the keys confirms, or null. */
function verified<Payload>(token: string): (Payload & { kid: string }) | null {
  const [text, signature, extra] = token.split(".");
  if (!text || !signature || extra !== undefined) return null;
  let payload: Payload & { kid: string };
  try {
    payload = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Payload & { kid: string };
  } catch {
    return null;
  }
  // JSON may hold null, a number or a list: none of them is a token.
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const key = widgetKeys().find((candidate) => candidate.id === payload.kid);
  if (!key) return null;
  const expected = Buffer.from(sign(key, text));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? payload : null;
}

export interface VisitorToken {
  /** The channel of the widget. */
  channelId: string;
  /** A random id of the visitor. Never stored: the database has its hash. */
  visitorId: string;
  expiresAt: Date;
}

/**
 * A token for a visitor of a channel. A new visitor's session lasts VISITOR_SESSION_DAYS; a resumed one keeps the end of
 * the session it resumes, so renewing the token never makes the session longer.
 */
export function visitorToken(channelId: string, now: Date, resumed?: { visitorId: string; expiresAt: Date }): { token: string; visitorId: string } {
  const visitorId = resumed?.visitorId ?? newId();
  const expiresAt = resumed?.expiresAt.getTime() ?? now.getTime() + VISITOR_SESSION_DAYS * DAY_MS;
  return { token: signed({ ch: channelId, vid: visitorId, exp: expiresAt }), visitorId };
}

/** The visitor of a valid token, or null for a wrong, changed or expired one. */
export function readVisitorToken(token: string, now: Date): VisitorToken | null {
  const payload = verified<{ ch?: unknown; vid?: unknown; exp?: unknown }>(token);
  if (!payload || typeof payload.ch !== "string" || typeof payload.vid !== "string" || typeof payload.exp !== "number") return null;
  if (!isUuid(payload.ch) || !isUuid(payload.vid) || payload.exp <= now.getTime()) return null;
  return { channelId: payload.ch, visitorId: payload.vid, expiresAt: new Date(payload.exp) };
}

/** The hash of a visitor id, as conversation.visitor_token_hash keeps it. */
export function visitorHash(visitorId: string): string {
  return createHash("sha256").update(visitorId).digest("hex");
}

/** A challenge of the proof of work: signed, so the server keeps nothing until it is solved. */
export function proofChallenge(now: Date): { challenge: string; bits: number } {
  return { challenge: signed({ r: randomBytes(CHALLENGE_BYTES).toString("base64url"), exp: now.getTime() + PROOF_VALID_MS, bits: PROOF_BITS }), bits: PROOF_BITS };
}

/** Leading zero bits of a hash. */
function zeroBits(hash: Buffer): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

/**
 * When the nonce solves a valid challenge of ours (sha256(challenge + nonce) starts with the needed zero bits): the end of
 * the challenge, from its own content. Null when it does not.
 */
export function solvedProofEnds(challenge: string, nonce: string, now: Date): Date | null {
  const payload = verified<{ exp?: unknown; bits?: unknown }>(challenge);
  if (!payload || typeof payload.exp !== "number" || typeof payload.bits !== "number" || payload.exp <= now.getTime()) return null;
  return zeroBits(createHash("sha256").update(challenge + nonce).digest()) >= payload.bits ? new Date(payload.exp) : null;
}

/** Solves a challenge, as the browser does. Used by tests and by our own scripts. */
export function solveProof(challenge: string, bits: number): string {
  for (let nonce = 0; ; nonce++) {
    // The one-shot hash is about twice as fast as createHash, which matters for a million tries.
    if (zeroBits(hash("sha256", challenge + String(nonce), "buffer")) >= bits) return String(nonce);
  }
}
