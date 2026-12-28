import { closeDb, initDb } from "../packages/sdk/src/lib/db";
import { deliverNextVerification } from "../packages/sdk/src/lib/email-verification";

// Explicit, one-shot PostgreSQL queue drain. No mail is sent by the API process.
async function sendVerification(address: string, code: string): Promise<void> {
  const message = [
    `To: ${address}`,
    "Subject: Verify your JJHub email address",
    "",
    "Enter this code in JJHub within 15 minutes to verify your address.",
    code,
    "If you did not request this verification, ignore this message.",
    "",
  ].join("\n");
  const mail = Bun.spawn(["/usr/sbin/sendmail", "-i", "-t"], {
    env: { PATH: "/usr/bin:/bin" },
    stdin: new Blob([message]),
    stdout: "ignore",
    stderr: "ignore",
    timeout: 15000,
  });
  if ((await mail.exited) !== 0) throw new Error("Mail handoff failed");
}

if (import.meta.main) {
  if (process.env.JJHUB_DB_MODE === "pglite" || !Bun.which("/usr/sbin/sendmail")) {
    throw new Error("Verification delivery requires PostgreSQL and /usr/sbin/sendmail");
  }
  const db = await initDb();
  try {
    while (await deliverNextVerification(db, sendVerification)) {
      // Stop when the queue has no more unlocked requests.
    }
  } catch {
    console.error("Could not deliver email verification. The request remains queued.");
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
