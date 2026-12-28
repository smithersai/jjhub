import assert from "node:assert/strict";
import { closeDb, initDb } from "../packages/sdk/src/lib/db";
import { checkWorkspaceSessions } from "./check-workspace-sessions";
import * as server from "../apps/server/src/db/workspace_sql";
import * as sdk from "../packages/sdk/src/db/workspace_sql";

// The CLI workflow supplies a disposable PostgreSQL service. Keep the probe on
// one connection and roll it back even if a projection or assertion fails.
const host = process.env.JJHUB_DB_HOST ?? "localhost";
if (process.env.JJHUB_DATABASE_URL || (process.env.JJHUB_DB_MODE ?? "postgres") !== "postgres" ||
    (!["localhost", "127.0.0.1", "::1"].includes(host) && !host.startsWith("/"))) {
  throw new Error("Use the disposable CLI PostgreSQL database via JJHUB_DB_HOST and JJHUB_DB_NAME");
}
const pool = await initDb();
try {
  const sql = await pool.reserve();
  try {
    await sql`BEGIN`;
    // Explicit fixture IDs avoid advancing either sequence before the CLI tests.
    await sql`INSERT INTO users (id, username, lower_username) VALUES (-1, 'workspace-check', 'workspace-check')`;
    await sql`INSERT INTO repositories (id, user_id, name, lower_name, shard_id)
              VALUES (-1, -1, 'workspace-check', 'workspace-check', 'test')`;
    const owner = { repositoryId: "-1", userId: "-1" };
    const page = { ...owner, pageOffset: "0", pageSize: "1" };
    const workspace = await server.createWorkspace(sql, {
      ...owner, name: "fixture", status: "pending", isFork: false, parentWorkspaceId: "", sourceSnapshotId: "",
    });
    assert(workspace);
    const { id } = workspace;
    const scoped = { ...owner, id };
    const stale = { staleAfterSecs: 300 };
    await sql`UPDATE workspaces SET updated_at = NOW() - INTERVAL '1 day' WHERE id = ${id}`;
    assert((await sdk.listStalePendingWorkspaces(sql, stale)).some(row => row.id === id));
    const updated = await sdk.updateWorkspaceExecutionInfo(sql, { id, freestyleVmId: "vm-test", status: "running" });
    assert.equal(updated?.freestyleVmId, "vm-test");
    assert.equal((await server.getWorkspace(sql, { id }))?.vmId, "vm-test");
    assert.equal((await sdk.getWorkspace(sql, { id }))?.freestyleVmId, "vm-test");
    assert.equal((await sdk.getWorkspaceForUserRepo(sql, scoped))?.name, "fixture");
    assert.equal((await sdk.getActiveWorkspaceForUserRepo(sql, owner))?.id, id);
    await sql`UPDATE workspaces SET last_activity_at = NOW() - INTERVAL '1 day' WHERE id = ${id}`;
    assert((await sdk.listIdleWorkspaces(sql)).some(row => row.id === id));
    assert.deepEqual((await sdk.listWorkspacesByRepo(sql, page)).map(row => row.id), [id]);
    assert.equal((await sdk.countWorkspacesByRepo(sql, owner))?.count, "1");

    await checkWorkspaceSessions(sql, id);
    assert((await server.softDeleteWorkspace(sql, { id }))?.deletedAt);
    assert.equal(await server.getWorkspace(sql, { id }), null);
    assert.equal(await sdk.getWorkspace(sql, { id }), null, "SDK returned a deleted workspace");
    assert.equal(await sdk.getWorkspaceForUserRepo(sql, scoped), null);
    assert.deepEqual(await sdk.listWorkspacesByRepo(sql, page), []);
    assert.equal((await sdk.countWorkspacesByRepo(sql, owner))?.count, "0");

    // Late VM status updates must not make a deleted workspace eligible again.
    await sql`UPDATE workspaces SET status = 'running' WHERE id = ${id}`;
    assert.equal(await sdk.getActiveWorkspaceForUserRepo(sql, owner), null);
    assert(!(await sdk.listIdleWorkspaces(sql)).some(row => row.id === id));
    await sql`UPDATE workspaces SET status = 'pending', vm_id = '', updated_at = NOW() - INTERVAL '1 day' WHERE id = ${id}`;
    assert(!(await sdk.listStalePendingWorkspaces(sql, stale)).some(row => row.id === id));

    // Stopping a workspace keeps it visible. Explicit deletion preserves a tombstone.
    const replacement = await sdk.createWorkspace(sql, {
      ...owner, name: "replacement", status: "stopped", isFork: false, parentWorkspaceId: "", sourceSnapshotId: "",
    });
    assert(replacement);
    const key = { id: replacement.id };
    assert.equal((await sdk.getWorkspace(sql, key))?.status, "stopped");
    await sdk.updateWorkspaceExecutionInfo(sql, { ...key, freestyleVmId: "vm-new", status: "running" });
    const deleted = await sdk.softDeleteWorkspace(sql, key);
    assert(deleted?.deletedAt);
    assert.equal(deleted.status, "stopped");
    assert.equal(deleted.freestyleVmId, "vm-new");
    assert.equal(await server.getWorkspace(sql, key), null);
    assert.deepEqual((await server.getWorkspaceIncludingDeleted(sql, key))?.deletedAt, deleted.deletedAt);
  } finally {
    try { await sql`ROLLBACK`; } finally { sql.release(); }
  }
} finally {
  await closeDb();
}
console.log("Workspace create, read, update and soft delete passed across the server and SDK");
