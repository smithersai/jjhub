import { expect, spyOn, test } from "bun:test";
import { notFound, writeRouteError } from "../packages/sdk/src/lib/errors";

async function respond(error: unknown) {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const context = {
      req: { method: "GET", url: "http://localhost/?ticket=secret-query" },
      json: (value: unknown, status: number) => Response.json(value, { status }),
    } as unknown as Parameters<typeof writeRouteError>[0];
    const response = writeRouteError(context, error);
    return { status: response.status, body: await response.text(), logged: log.mock.calls.flat().join(" ") };
  } finally {
    log.mockRestore();
  }
}

test("a generic 500 logs which database rule failed without the values", async () => {
  // The shape postgres.js throws for a failed CHECK.
  const error = Object.assign(new Error('violates check: "secret-message"'), {
    name: "PostgresError", code: "23514", table_name: "workspace_sessions", constraint_name: "ssh_info_check",
    detail: "Failing row contains (secret-detail).", parameters: ["secret-parameter"],
  });
  const { status, body, logged } = await respond(error);
  expect(status).toBe(500);
  expect(JSON.parse(body)).toEqual({ message: "internal server error" });
  expect(logged).toContain("GET failed: PostgresError code=23514 table_name=workspace_sessions constraint_name=ssh_info_check");
  expect(logged).toContain("route-errors.test.ts");
  expect(body + logged).not.toContain("secret-");
});

test("an expected API error is returned and not logged", async () => {
  const { status, body, logged } = await respond(notFound("workspace not found"));
  expect([status, JSON.parse(body), logged]).toEqual([404, { message: "workspace not found" }, ""]);
});
