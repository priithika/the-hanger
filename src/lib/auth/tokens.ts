import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes, base64url. Sent to the browser / in emails. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Only this hash is ever stored, so a database leak does not leak live sessions. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
