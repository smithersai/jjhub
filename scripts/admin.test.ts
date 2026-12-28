import { expect, test } from "bun:test";
import admin, { requireAdmin } from "../apps/server/src/routes/admin";
import { AdminService } from "../packages/sdk/src/services/admin";

type Database = ConstructorParameters<typeof AdminService>[0];

function queries(execute: (query: string, params: unknown[]) => unknown[][]) {
  return {
    unsafe(query: string, params: unknown[]) {
      const rows = execute(query, params);
      return { values: async () => rows };
    },
  } as unknown as Database;
}

test("admin access requires both the role and the token scope", async () => {
  for (const path of ["users", "runners", "workflows/runs", "alpha/waitlist", "alpha/whitelist"]) {
    expect((await admin.request("/api/admin/" + path)).status).toBe(401);
  }
  const request = (isAdmin: boolean, rawScopes: string, isTokenAuth = true) => ({
    get: () => ({ user: { id: 7, isAdmin }, isTokenAuth, rawScopes }),
    json: Response.json,
  }) as unknown as Parameters<typeof requireAdmin>[0];
  expect(requireAdmin(request(false, "all"), "write").error?.status).toBe(401);
  expect(requireAdmin(request(true, "write:repository"), "read").error?.status).toBe(403);
  expect(requireAdmin(request(true, "read:admin"), "write").error?.status).toBe(403);
  expect(requireAdmin(request(true, "read:user,read:admin"), "read").error).toBeUndefined();
  expect(requireAdmin(request(true, "write:admin"), "write").error).toBeUndefined();
  expect(requireAdmin(request(true, "", false), "read").error).toBeUndefined();
});

test("public signup rejects malformed input and never echoes a previous applicant's details", async () => {
  for (const body of ["invalid JSON", "null", "[]"]) {
    expect((await admin.request("/api/alpha/waitlist", { method: "POST", body })).status).toBe(400);
  }
  const service = new AdminService(queries((query, params) => {
    expect(query).toContain("UpsertWaitlistEntry");
    expect(params).toEqual(["Alpha@example.com", "alpha@example.com", "", "", "", "cli"]);
    return [["1", "Alpha@example.com", "alpha@example.com", "login", "avatar", "secret note", "approved", "cli", "7"]];
  }));
  const result = await service.joinWaitlist(" Alpha@example.com ", "", "cli");
  expect(result.unwrap()).toEqual({ email: "Alpha@example.com", status: "approved" });
  expect((await service.joinWaitlist("no-domain@", "", "cli")).isErr()).toBe(true);
  expect((await service.joinWaitlist("a@example.org", "", "x".repeat(33))).isErr()).toBe(true);
  expect((await service.addWhitelist("wallet", "invalid", 7)).isErr()).toBe(true);
  expect((await service.addWhitelist("unknown", "value", 7)).isErr()).toBe(true);
});

test("approval cannot grant a missing request or commit without its whitelist entry", async () => {
  const events: string[] = [];
  let found = false;
  const transaction = queries((query, params) => {
    if (query.includes("ApproveWaitlistEntryByLowerEmail")) {
      events.push("approve");
      expect(params).toEqual(["7", "invite@example.org"]);
      return found ? [["1", "invite@example.org"]] : [];
    }
    events.push("whitelist");
    expect(query).toContain("AddWhitelistEntry");
    expect(params).toEqual(["email", "invite@example.org", "invite@example.org", "7"]);
    return [];
  });
  const service = new AdminService({
    async begin(run: (tx: Database) => Promise<unknown>) {
      try {
        const result = await run(transaction);
        events.push("commit");
        return result;
      } catch (err) {
        events.push("rollback");
        throw err;
      }
    },
  } as unknown as Database);
  const missing = await service.approveWaitlist(" Invite@example.org ", 7);
  expect(missing.isErr() && missing.error.status).toBe(404);
  expect(events).toEqual(["approve", "commit"]);
  found = true;
  events.length = 0;
  await expect(service.approveWaitlist("Invite@example.org", 7)).rejects.toThrow("could not whitelist");
  expect(events).toEqual(["approve", "whitelist", "rollback"]);
});

test("workflow list passes page and filter to SQL and projects only run metadata", async () => {
  const service = new AdminService(queries((query, params) => {
    if (query.includes("CountAdminWorkflowRuns")) {
      expect(params).toEqual(["queued"]);
      return [["21"]];
    }
    expect(query).toContain("ListAdminWorkflowRuns");
    expect(query).not.toMatch(/agent_token|dispatch_inputs/);
    expect(params).toEqual(["queued", "20", "10"]);
    return [["42", "8", "9", "Build", "build.ts", "queued", "push", "main", "abc"]];
  }));
  const result = await service.listWorkflowRuns({ statusFilter: "queued", pageSize: "10", pageOffset: "20" });
  const page = result.unwrap();
  expect(page.total).toBe(21);
  expect(page.items).toEqual([expect.objectContaining({
    id: 42, repository_id: 8, workflow_definition_id: 9, workflow_name: "Build", status: "queued",
  })]);
});

test("direct whitelist changes use the same canonical identities for insert and delete", async () => {
  const calls: string[] = [];
  const service = new AdminService(queries((query, params) => {
    if (query.includes("AddWhitelistEntry")) {
      calls.push("add");
      expect(params).toEqual(["username", "sample", "sample", "7"]);
      return [["1", "username", "sample", "sample", "7"]];
    }
    calls.push("delete");
    expect(query).toContain("RemoveWhitelistEntry");
    expect(params).toEqual(["username", "sample"]);
    return [];
  }));
  const added = await service.addWhitelist("username", " Sample ", 7);
  expect(added.unwrap()).toMatchObject({ identity_type: "username", identity_value: "sample", created_by: 7 });
  expect((await service.removeWhitelist("username", "SAMPLE")).isOk()).toBe(true);
  expect(calls).toEqual(["add", "delete"]);
});
