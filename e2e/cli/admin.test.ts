import { describe, expect, test } from "bun:test";
import { cli, jsonParse } from "./helpers";

// The default write token belongs to an admin. Use a separate non-admin fixture.
const NON_ADMIN_TOKEN =
  process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ??
  "jjhub_cafebabecafebabecafebabecafebabecafebabe";

describe("CLI: Admin", () => {
  test("jjhub admin user list returns users (admin)", async () => {
    const result = await cli(
      ["admin", "user", "list"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body[0]).toMatchObject({ id: expect.any(Number), login: expect.any(String) });
  });

  test("jjhub admin user list supports pagination", async () => {
    const result = await cli(
      ["admin", "user", "list", "--page", "1", "--limit", "5"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as unknown[];
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeLessThanOrEqual(5);
  });

  test("jjhub admin runner list returns runners (admin)", async () => {
    const result = await cli(
      ["admin", "runner", "list"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(Array.isArray(body)).toBe(true);
  });

  test("jjhub admin runner list items have correct shape", async () => {
    const result = await cli(
      ["admin", "runner", "list"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<Record<string, unknown>>;
    for (const runner of body) {
      expect(typeof runner.id).toBe("number");
      expect(typeof runner.name).toBe("string");
      expect(typeof runner.status).toBe("string");
      expect(["idle", "busy", "offline", "draining"]).toContain(runner.status as string);
    }
  });

  test("jjhub admin workflow list returns workflow runs (admin)", async () => {
    const result = await cli(
      ["admin", "workflow", "list"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    expect(Array.isArray(JSON.parse(result.stdout))).toBe(true);
  });

  test("admin workflow list filters runs and omits private run data", async () => {
    const rows = jsonParse<Array<Record<string, unknown>>>(await cli(
      ["admin", "workflow", "list", "--status", "queued", "--limit", "1"],
      { json: true },
    ));
    expect(rows.length).toBeLessThanOrEqual(1);
    for (const row of rows) {
      expect(row.status).toBe("queued");
      expect(row).not.toHaveProperty("agent_token_hash");
      expect(row).not.toHaveProperty("dispatch_inputs");
    }
    const denied = await cli(["admin", "workflow", "list"], { json: true, token: NON_ADMIN_TOKEN });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("admin access required");
  });

  test("jjhub admin health returns system health", async () => {
    const result = await cli(
      ["admin", "health"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("jjhub admin user list fails for non-admin user", async () => {
    const result = await cli(
      ["admin", "user", "list"],
      { json: true, token: NON_ADMIN_TOKEN },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("jjhub admin runner list fails for non-admin user", async () => {
    const result = await cli(
      ["admin", "runner", "list"],
      { json: true, token: NON_ADMIN_TOKEN },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("jjhub admin user list fails without auth", async () => {
    const result = await cli(
      ["admin", "user", "list"],
      { json: true, token: "" },
    );

    expect(result.exitCode).not.toBe(0);
  });
});
