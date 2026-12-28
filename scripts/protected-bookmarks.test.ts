import { expect, test } from "bun:test";
import routes from "../apps/server/src/routes/jj";
import { createPGLiteAdapter, createPGLiteInstance } from "../packages/sdk/src/lib/pglite-adapter";
import { ProtectedBookmarkService } from "../packages/sdk/src/services/protected-bookmarks";
import { RepoService } from "../packages/sdk/src/services/repo";

test("bookmark protection routes require authentication before querying the database", async () => {
  const base = "/api/repos/alice/demo/bookmark-protections";
  for (const [method, suffix] of [
    ["GET", ""], ["POST", ""], ["GET", "/1"], ["PATCH", "/1"], ["DELETE", "/1"],
  ] as const) {
    const result = await routes.request(base + suffix, { method });
    expect(result.status).toBe(401);
    expect(await result.json()).toEqual({ message: "authentication required" });
  }
});

test("existing protections survive the migration and updates preserve other fields", async () => {
  const db = await createPGLiteInstance();
  try {
    const schema = await Bun.file(new URL("../db/schema.sql", import.meta.url)).text();
    const migration = await Bun.file(new URL("../db/migrations/protected-bookmarks.sql", import.meta.url)).text();
    await db.exec(schema.replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";', ""));
    await db.exec(`
      ALTER TABLE protected_bookmarks DROP COLUMN block_force_push;
      INSERT INTO users (username, lower_username) VALUES ('Alice', 'alice'), ('Bob', 'bob');
      INSERT INTO repositories (user_id, name, lower_name, shard_id, is_public)
        VALUES (1, 'Demo', 'demo', 'local', FALSE);
      INSERT INTO collaborators (repository_id, user_id, permission) VALUES (1, 2, 'write');
      INSERT INTO protected_bookmarks (repository_id, pattern, required_checks)
        VALUES (1, 'main', ARRAY['ci/build']);
    `);
    await db.exec(migration);
    await db.exec(migration);
    const sql = createPGLiteAdapter(db) as unknown as ConstructorParameters<typeof RepoService>[0];
    const repositories = new RepoService(sql);
    const alice = { id: 1, username: "Alice", isAdmin: false };
    const bob = { id: 2, username: "Bob", isAdmin: false };
    expect((await repositories.getAdminRepo(bob, "alice", "demo")).isErr()).toBe(true);
    expect((await repositories.getAdminRepo(alice, "alice", "demo")).isOk()).toBe(true);
    expect((await repositories.getReadableRepoLocation(null, "alice", "demo")).isErr()).toBe(true);
    expect((await repositories.getReadableRepoLocation(bob, "alice", "demo")).unwrap()).toEqual({
      ownerName: "Alice", name: "Demo",
    });

    const rules = new ProtectedBookmarkService(sql);
    const repo = { repositoryId: "1", ownerId: "1", orgId: null };
    expect(await rules.get("1", "1")).toMatchObject({ pattern: "main", block_force_push: false });
    expect(await rules.update(repo, "1", { require_approvals: "2", block_force_push: "true" })).toMatchObject({
      pattern: "main", required_approvals: 2, require_review: true,
      required_checks: ["ci/build"], block_force_push: true,
    });
    const created = await rules.create(repo, {
      pattern: "release/*", required_approvals: 0, require_review: false, no_force_push: true,
    });
    expect(await rules.list("1", 1, 1)).toEqual([created]);
    expect(created).toMatchObject({ require_approvals: 0, require_review: false, block_force_push: true });
    await expect(rules.create(repo, { pattern: "main" })).rejects.toThrow("already exists");
    await expect(rules.update(repo, "1", { pattern: "release/*" })).rejects.toThrow("already exists");
    await expect(rules.update(repo, "1", { require_approvals: "0.5" })).rejects.toThrow("non-negative");
    await expect(rules.update(repo, "1", { block_force_push: "off" })).rejects.toThrow("boolean");
    await rules.remove(repo, String(created.id));
    await expect(rules.get("1", String(created.id))).rejects.toThrow("not found");

    await db.exec("UPDATE repositories SET user_id = 2 WHERE id = 1");
    await expect(rules.create(repo, { pattern: "temp" })).rejects.toThrow("not found");
    await expect(rules.update(repo, "1", { required_approvals: 0 })).rejects.toThrow("not found");
    await expect(rules.remove(repo, "1")).rejects.toThrow("not found");
    expect(await rules.get("1", "1")).toMatchObject({ require_approvals: 2, block_force_push: true });
  } finally {
    await db.close();
  }
}, 30_000);
