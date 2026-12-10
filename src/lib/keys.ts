import { createHash, randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** New bot key: "gdb_live_" + 32 random base62 characters. Shown once (REQ-ADM-3). */
export function generateBotKey() {
  const bytes = randomBytes(32);
  let body = "";
  for (const b of bytes) body += ALPHABET[b % ALPHABET.length];
  const key = `gdb_live_${body}`;
  return { key, hash: hashKey(key), prefix: key.slice(0, 13) };
}

/** SHA-256 hex. Bot keys are long random strings, so a fast hash is appropriate. */
export function hashKey(key: string) {
  return createHash("sha256").update(key, "utf8").digest("hex");
}
