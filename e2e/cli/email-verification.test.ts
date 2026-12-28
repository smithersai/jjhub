import { expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, READ_TOKEN } from "./helpers";

test("email verification queues a request without activating an address or returning a code", async () => {
  const address = uniqueName("cli-unverified") + "@example.com";
  const added = jsonParse<{ id: number }>(await cli(["email", "add", address], { json: true }));
  try {
    const verify = ["email", "verify", String(added.id)];
    expect((await cli(verify, { token: READ_TOKEN, json: true })).exitCode).not.toBe(0);
    expect(jsonParse(await cli(verify, { json: true }))).toEqual({ id: added.id, status: "queued" });
    expect((await cli([...verify, "--code", "invalid"], { json: true })).exitCode).not.toBe(0);
    const emails = jsonParse<Array<{ id: number; is_activated: boolean }>>(
      await cli(["email", "list"], { json: true }),
    );
    expect(emails.find(item => item.id === added.id)?.is_activated).toBe(false);
  } finally {
    expect((await cli(["email", "remove", String(added.id)], { json: true })).exitCode).toBe(0);
  }
});
