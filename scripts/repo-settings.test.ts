import { expect, test } from "bun:test";
import { createPGLiteAdapter, createPGLiteInstance } from "../packages/sdk/src/lib/pglite-adapter";
import { RepoService } from "../packages/sdk/src/services/repo";
import { removeRepoCollaborator, setRepoCollaborator, updateRepoLandingSettings } from "../packages/sdk/src/db/repo_settings_sql";
import routes from "../apps/server/src/routes/repo-settings";

test("anonymous changes and direct grant queries require authentication before database access", async () => {
  const base = "/api/repos/alice/demo/";
  for (const [method, path] of [
    ["GET", "collaborators"], ["GET", "collaborators/bob"], ["PUT", "collaborators/bob"],
    ["DELETE", "collaborators/bob"], ["PUT", "config"],
  ] as const) {
    const response = await routes.request(base + path, { method });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "authentication required" });
  }
});

test("existing repositories retain their strategy and grants across the settings migration", async () => {
  const db = await createPGLiteInstance();
  try {
    const schema = await Bun.file(new URL("../db/schema.sql", import.meta.url)).text();
    const migration = await Bun.file(new URL("../db/migrations/repository-landing-settings.sql", import.meta.url)).text();
    await db.exec(schema.replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";', ""));
    await db.exec(`
      DROP TABLE repository_landing_settings;
      INSERT INTO users (username, lower_username) VALUES ('alice', 'alice'), ('bob', 'bob'), ('carol', 'carol');
      INSERT INTO repositories (user_id, name, lower_name, shard_id, is_public, landing_queue_mode)
        VALUES (1, 'demo', 'demo', 'local', FALSE, 'parallel');
      INSERT INTO collaborators (repository_id, user_id, permission) VALUES (1, 2, 'write');
    `);
    await db.exec(migration);
    await db.exec(migration);
    const sql = createPGLiteAdapter(db) as unknown as ConstructorParameters<typeof RepoService>[0];
    const repo = new RepoService(sql);
    const alice = { id: 1, username: "alice", isAdmin: false };
    const bob = { id: 2, username: "bob", isAdmin: false };
    const name = ["alice", "demo"] as const;
    expect((await repo.getLandingSettings(bob, ...name)).unwrap()).toEqual({
      landingQueueMode: "parallel", autoDeleteBookmarkOnLand: false, requireApprovalCount: 0,
    });
    expect((await repo.setCollaborator(bob, ...name, "carol", "admin")).isErr()).toBe(true);
    expect((await repo.removeCollaborator(bob, ...name, "bob")).isErr()).toBe(true);
    const changed = (await repo.updateLandingSettings(bob, ...name, {
      auto_delete_bookmark_on_land: true, require_approval_count: 2,
    })).unwrap();
    expect(changed).toEqual({
      landingQueueMode: "parallel", autoDeleteBookmarkOnLand: true, requireApprovalCount: 2,
    });
    (await repo.setCollaborator(alice, ...name, "bob", "read")).unwrap();
    expect((await repo.listCollaborators(alice, ...name, 0, 1)).unwrap()).toMatchObject({
      total: 1, users: [{ username: "bob", permission: "read" }],
    });
    expect((await repo.listCollaborators(alice, ...name, 1, 10)).unwrap()).toEqual({ total: 1, users: [] });
    expect((await repo.getCollaborator(alice, ...name, "BOB")).unwrap().permission).toBe("read");
    expect((await repo.updateLandingSettings(bob, ...name, { require_approval_count: 0 })).isErr()).toBe(true);
    expect((await repo.getLandingSettings(alice, ...name)).unwrap()).toEqual(changed);
    (await repo.archiveRepo(alice, ...name)).unwrap();
    expect((await repo.updateLandingSettings(alice, ...name, { require_approval_count: 0 })).isErr()).toBe(true);
    (await repo.unarchiveRepo(alice, ...name)).unwrap();
    (await repo.removeCollaborator(alice, ...name, "BOB")).unwrap();
    expect((await repo.getLandingSettings(bob, ...name)).isErr()).toBe(true);
    (await repo.setCollaborator(alice, ...name, "bob", "read")).unwrap();

    // Simulate an ownership change between the permission check and write.
    await db.exec("UPDATE repositories SET user_id = 3 WHERE id = 1");
    const formerOwner = { repositoryId: "1", ownerId: "1", orgId: null };
    expect(await setRepoCollaborator(sql, { ...formerOwner, userId: "2", permission: "admin" })).toBeNull();
    expect(await removeRepoCollaborator(sql, { ...formerOwner, lowerUsername: "bob" })).toBeNull();
    expect(await updateRepoLandingSettings(sql, {
      ...formerOwner, strategy: "serialized", autoDelete: false, approvals: 0,
    })).toBeNull();
  } finally {
    await db.close();
  }
}, 30_000);
