import { expect, test } from "bun:test";
import { createMockServer, expectHeader, runCli, withSandbox, writeConfig } from "./helpers";

for (const [action, status] of [["suspend", "suspended"], ["resume", "running"], ["delete", "deleted"]] as const) {
  test(`workspace ${action} targets the selected repository and workspace`, async () => {
    await withSandbox("jjhub-workspace-", async (sandbox) => {
      const id = "ws_123";
      const deleting = action === "delete";
      const server = createMockServer([{
        method: deleting ? "DELETE" : "POST",
        path: `/api/repos/alice/demo/workspaces/${id}${deleting ? "" : "/" + action}`,
        assert({ request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
        },
        response: deleting ? { status: 204, body: null } : { json: { id, status, name: "sample" } },
      }]);
      try {
        writeConfig(sandbox.cfgHome, `${server.url}/api`);
        const result = await runCli(
          ["--format", "json", "workspace", action, id, ...(deleting ? ["--yes"] : []), "-R", "alice/demo"],
          { cwd: sandbox.root, env: sandbox.env() },
        );
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual(deleting ? { id, status } : { id, status, name: "sample" });
        server.assertSatisfied();
      } finally {
        server.stop();
      }
    });
  });
}
