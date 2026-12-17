import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

// Passwords, session cookies and links by email. Only hashes are stored, so no table and no log holds a usable secret.

/** Bytes of randomness in a session token or a link. 256 bits cannot be guessed. */
const TOKEN_BYTES = 32;

/** A new random token for a cookie or a link. */
export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** The stored form of a token: SHA-256 is enough, because the token itself is random and long. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Argon2id, the algorithm 2 of the library. Its memory and passes follow the OWASP advice (19 MiB, 2 passes). */
const ARGON2ID = 2;

export function hashPassword(password: string): Promise<string> {
  return hash(password, { algorithm: ARGON2ID });
}

export async function passwordMatches(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

let dummy: Promise<string> | undefined;

/**
 * Checks a password against a made-up hash, for an email without a login. The answer then takes as long as for a
 * real login, so the time does not tell whether an email is known.
 */
export async function spendPasswordCheck(password: string): Promise<void> {
  dummy ??= hashPassword(newToken());
  await passwordMatches(await dummy, password);
}
