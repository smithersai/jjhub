import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBlobStore } from "../packages/sdk/src/lib/blob";
import { createPGLiteAdapter, createPGLiteInstance } from "../packages/sdk/src/lib/pglite-adapter";
import { WorkflowService } from "../packages/sdk/src/services/workflow";

test("cache filters isolate repositories, bookmarks, keys and pending uploads on disk and in SQL", async () => {
  const db = await createPGLiteInstance();
  const root = await mkdtemp(join(tmpdir(), "jjhub-workflow-cache-"));
  try {
    const blobs = createBlobStore(root);
    const sql = createPGLiteAdapter(db) as unknown as ConstructorParameters<typeof WorkflowService>[0];
    const service = new WorkflowService(sql);
    const schema = await Bun.file(new URL("../db/schema.sql", import.meta.url)).text();
    // Use the repository table definitions. This test does not need the
    // optional pgcrypto extension used to seed test identities.
    await db.exec(schema.replace('CREATE EXTENSION IF NOT EXISTS "pgcrypto";', ""));
    await db.exec(`
      INSERT INTO users (username, lower_username) VALUES ('user', 'user');
      INSERT INTO repositories (user_id, name, lower_name, shard_id)
        VALUES (1, 'one', 'one', 'local'), (1, 'two', 'two', 'local');
      INSERT INTO workflow_caches
        (repository_id, bookmark_name, cache_key, object_key, object_size_bytes, status, expires_at)
      VALUES
        (1, 'main', 'npm', 'match', 3, 'finalized', NOW() + interval '1 day'),
        (1, 'next', 'npm', 'other-bookmark', 4, 'finalized', NOW() + interval '1 day'),
        (1, 'main', 'go', 'other-key', 5, 'finalized', NOW() + interval '1 day'),
        (1, 'main', 'js', 'pending', 0, 'pending', NOW() + interval '1 day'),
        (2, 'main', 'npm', 'other-repo', 6, 'finalized', NOW() + interval '1 day');
    `);
    const retained = ["other-bookmark", "other-key", "pending", "other-repo"];
    for (const key of ["match", ...retained]) await blobs.put(key, Buffer.from("abc"));

    const filters = { repositoryId: "1", bookmarkName: "main", cacheKey: "npm" };
    expect(await service.cacheStats("1")).toMatchObject({ cache_count: 3, total_size_bytes: 12 });
    expect(await service.listCaches(filters, 1, 1)).toEqual([
      expect.objectContaining({ cache_key: "npm", object_key: "match", object_size_bytes: 3 }),
    ]);
    expect(await service.listCaches(filters, 2, 1)).toEqual([]);
    expect(await service.clearCaches(filters, blobs)).toEqual({ deleted_count: 1, deleted_bytes: 3 });
    expect(await service.clearCaches(filters, blobs)).toEqual({ deleted_count: 0, deleted_bytes: 0 });
    expect(await service.cacheStats("1")).toMatchObject({ cache_count: 2, total_size_bytes: 9 });
    expect(await service.cacheStats("2")).toMatchObject({ cache_count: 1, total_size_bytes: 6 });
    expect(await blobs.exists("match")).toBe(false);
    for (const key of retained) expect(await blobs.exists(key)).toBe(true);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
