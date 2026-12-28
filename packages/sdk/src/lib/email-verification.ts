import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "postgres";

export function isValidDeliveryAddress(email: string): boolean {
  // One plain mailbox only. No display names, additional recipients or headers.
  return email.length <= 255 && /^[a-zA-Z0-9_+.%'-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(email);
}

export function verificationHash(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** Claim and deliver one request. A failed handoff rolls back the code and leaves the request queued. */
export async function deliverNextVerification(
  sql: Sql,
  deliver: (address: string, code: string) => Promise<void>,
): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [request] = await tx`
      SELECT e.id, e.user_id, e.email, e.is_activated
      FROM email_verification_requests r JOIN email_addresses e ON e.id = r.email_id
      ORDER BY r.requested_at, r.email_id LIMIT 1 FOR UPDATE OF r, e SKIP LOCKED
    `;
    if (!request) return false;
    await tx`DELETE FROM email_verification_requests WHERE email_id = ${request.id}`;
    if (request.is_activated) return true;
    if (!isValidDeliveryAddress(request.email)) throw new Error("Invalid email for verification");
    const code = randomBytes(32).toString("hex");
    await tx`
      UPDATE email_verification_tokens SET used_at = NOW()
      WHERE user_id = ${request.user_id} AND email = ${request.email}
        AND token_type = 'verify' AND used_at IS NULL
    `;
    await tx`
      INSERT INTO email_verification_tokens (user_id, email, token_hash, token_type, expires_at)
      VALUES (${request.user_id}, ${request.email}, ${verificationHash(code)}, 'verify', NOW() + INTERVAL '15 minutes')
    `;
    await deliver(request.email, code);
    return true;
  });
}
