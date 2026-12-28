import assert from "node:assert/strict";
import type { Sql } from "../packages/sdk/src/lib/db";
import type { ContainerStatus } from "../packages/sdk/src/services/container-sandbox";
import { WorkspaceService } from "../packages/sdk/src/services/workspace";
import { getWorkspace, getWorkspaceSession } from "../packages/sdk/src/db/workspace_sql";

// Reuse the disposable workspace in check-workspace.ts. Only the container
// boundary is simulated. All session and workspace state lives in PostgreSQL.
export async function checkWorkspaceSessions(sql: Sql, workspaceID: string) {
  const ssh = { containerPort: 22, hostPort: 32122, protocol: "tcp" } as const;
  const vm: ContainerStatus = {
    vmId: "vm-test", name: "fixture", state: "running", running: true,
    health: "healthy", ports: [ssh],
  };
  const suspensions: string[] = [];
  const service = new WorkspaceService(sql, {
    async getVM(id) {
      assert.equal(id, vm.vmId);
      return vm;
    },
    async suspendVM(id) {
      suspensions.push(id);
      vm.state = "stopped";
      vm.running = false;
      return { vmId: id, suspendedAt: new Date().toISOString() };
    },
    async startVM(id) {
      assert.equal(id, vm.vmId);
      vm.state = "running";
      vm.running = true;
      return { vmId: id, ports: vm.ports };
    },
    async createVM() { throw new Error("unexpected provisioning"); },
    async deleteVM() { throw new Error("unexpected removal"); },
  });

  const input = {
    workspaceID, repositoryID: -1, userID: -1, repoOwner: "workspace-check", repoName: "workspace-check",
  };
  const first = await service.createSession({ ...input, cols: 0, rows: 0 });
  const second = await service.createSession({ ...input, cols: 120, rows: 40 });
  assert.deepEqual([first.cols, first.rows, second.cols, second.rows], [80, 24, 120, 40]);
  assert.equal(new Set([workspaceID, first.id, second.id]).size, 3);
  const { sessions, total } = await service.listSessions(-1, -1, 1, 10);
  assert.equal(total, 2);
  assert.deepEqual(sessions.map(s => s.id).sort(), [first.id, second.id].sort());
  for (const session of sessions) {
    assert.equal(session.status, "running");
    assert.equal(session.workspace_id, workspaceID);
  }
  assert.equal(await service.getSession(first.id, -1, -2), null);
  assert.equal(await service.getSession(first.id, -2, -1), null);
  const status = async () => (await getWorkspace(sql, { id: workspaceID }))?.status;

  await service.destroySession(first.id, -1, -1);
  assert.equal((await service.getSession(first.id, -1, -1))?.status, "stopped");
  assert.equal((await service.getSession(second.id, -1, -1))?.status, "running");
  assert.deepEqual(suspensions, []);
  assert.equal(await status(), "running");
  await service.destroySession(second.id, -1, -1);
  assert.equal((await service.getSession(second.id, -1, -1))?.status, "stopped");
  assert.deepEqual(suspensions, [vm.vmId]);
  assert.equal(await status(), "suspended");

  // A cold start can leave Docker running without a published SSH port.
  // Retrying must not take an unchecked 'already running' shortcut.
  const resume = () => service.resumeWorkspace(workspaceID, -1, -1);
  const missingPort = { status: 409, message: /22\/tcp/ };
  vm.ports = [];
  await assert.rejects(resume, missingPort);
  assert.equal(await status(), "suspended");
  vm.ports = [{ ...ssh, protocol: "udp" }];
  await assert.rejects(resume, missingPort);
  const reconnect = () => service.getSSHConnectionInfo(first.id, -1, -1);
  const openSession = () => service.createSession({ ...input, cols: 80, rows: 24 });
  for (const running of [true, false]) {
    vm.ports = [{ ...ssh, hostPort: 0 }];
    vm.running = running;
    vm.state = running ? "running" : "stopped";
    await assert.rejects(reconnect, missingPort);
    vm.running = running;
    vm.state = running ? "running" : "stopped";
    await assert.rejects(openSession, missingPort);
    assert.equal(await status(), "suspended");
  }
  const afterFailures = await service.listSessions(-1, -1, 1, 10);
  assert.deepEqual(afterFailures.sessions.map(s => s.status).sort(), ["failed", "failed", "stopped", "stopped"]);
  vm.ports = [ssh];
  vm.health = "unhealthy";
  await assert.rejects(resume, { status: 409, message: /unhealthy/ });
  assert.equal(await status(), "suspended");
  vm.health = "healthy";
  assert.equal((await resume())?.status, "running");
  assert.equal(await status(), "running");

  // Reconnecting saves how to reach the session, but not the live token.
  const info = await reconnect();
  assert(info?.access_token);
  const { access_token: token, command, ...connection } = info;
  assert(command.includes(token));
  const saved = await getWorkspaceSession(sql, { id: first.id });
  assert.deepEqual(saved?.sshConnectionInfo, connection);
  assert.equal(saved?.status, "running");
}
