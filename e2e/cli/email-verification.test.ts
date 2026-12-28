import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, READ_TOKEN } from "./helpers";

describe("CLI: Email verification", () => {
  const address = uniqueName("cli-unverified") + "@example.com";
  let id: number | undefined;

  beforeAll(async () => {
    const result = await cli(["email", "add", address], { json: true });
    id = jsonParse<{ id: number }>(result).id;
    expect(id).toBeGreaterThan(0);
  });

  afterAll(async () => {
    if (id !== undefined) {
      const result = await cli(["email", "remove", String(id)], { json: true });
      expect(result.exitCode).toBe(0);
    }
  });

  test("a read-only token cannot request verification", async () => {
    const denied = await cli(["email", "verify", String(id)], { token: READ_TOKEN, json: true });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("403");
  });

  test("a verification request returns only the queue receipt", async () => {
    const result = await cli(["email", "verify", String(id)], { json: true });
    expect(jsonParse(result)).toEqual({ id, status: "queued" });
  });

  test("an invalid code cannot activate the address", async () => {
    const denied = await cli(["email", "verify", String(id), "--code", "invalid"], { json: true });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("invalid or expired verification code");
    const emails = jsonParse<Array<{ id: number; is_activated: boolean }>>(
      await cli(["email", "list"], { json: true }),
    );
    expect(emails.find(item => item.id === id)?.is_activated).toBe(false);
  });
});
