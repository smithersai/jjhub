import { describe, expect, test } from "bun:test";
import { ContainerSandboxClient } from "../../packages/sdk/src/services/container-sandbox";
import { API_URL, cli, jsonParse, uniqueName, OWNER, READ_TOKEN, WRITE_TOKEN } from "./helpers";

async function sshBanner(port: number): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data: (_socket, chunk) => resolve(chunk.toString()),
      error: (_socket, error) => reject(error),
      close: () => reject(new Error("SSH closed before sending its banner")),
    },
  });
  try {
    return await promise;
  } finally {
    socket.end();
  }
}

describe("CLI: Workspaces", () => {
  const repoName = uniqueName("cli-workspaces");
  const repoSlug = `${OWNER}/${repoName}`;
  let workspaceID = "";

  // Docker can spend longer than Bun's five-second default waiting for SSH
  // health or stopping a container. Keep the ordinary timeout for reads.
  const lifecycleTimeoutMs = 30_000;

  test("setup: create repo for workspace tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI workspaces e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub workspace create creates a workspace", async () => {
    const result = await cli(
      ["workspace", "create", "--name", "cli-ws"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{
      id: string;
      name: string;
      status: string;
    }>(result);
    expect(typeof body.id).toBe("string");
    expect(body.name).toBe("cli-ws");
    expect(body.status).toBe("running");
    workspaceID = body.id;
  }, lifecycleTimeoutMs);

  test("jjhub workspace list lists workspaces", async () => {
    const result = await cli(
      ["workspace", "list"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<Array<{ id: string; name: string; status: string }>>(result);
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((w) => w.id === workspaceID)).toBe(true);
  });

  test("workspace ownership is scoped to the authenticated user even on public repositories", async () => {
    const other = { repo: repoSlug, token: READ_TOKEN, json: true };
    expect(jsonParse(await cli(["workspace", "list"], other))).toEqual([]);
    const hidden = await cli(["workspace", "view", workspaceID], other);
    expect(hidden.exitCode).not.toBe(0);
    expect(hidden.stderr).toContain("404");
    expect(hidden.stderr).toContain("workspace not found");
  });

  test("jjhub workspace suspend suspends a workspace", async () => {
    const result = await cli(
      ["workspace", "suspend", workspaceID],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ id: string; status: string }>(result);
    expect(body.id).toBe(workspaceID);
    expect(body.status).toBe("suspended");

    const visible = await cli(["workspace", "view", workspaceID], { repo: repoSlug, json: true });
    expect(jsonParse(visible)).toMatchObject({ id: workspaceID, status: "suspended" });
  }, lifecycleTimeoutMs);

  test("jjhub workspace resume resumes a workspace", async () => {
    const result = await cli(
      ["workspace", "resume", workspaceID],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ id: string; status: string }>(result);
    expect(body.id).toBe(workspaceID);
    expect(body.status).toBe("running");
  }, lifecycleTimeoutMs);

  test("live sessions keep the container running until the last one closes", async () => {
    const request = async (suffix: string, method: "GET" | "POST", status: number, body?: unknown) => {
      const response = await fetch(`${API_URL}/api/repos/${repoSlug}/workspace/sessions${suffix}`, {
        method,
        headers: { Authorization: `token ${WRITE_TOKEN}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(response.status).toBe(status);
      return response;
    };
    const open = async (cols: number, rows: number) => {
      const response = await request("", "POST", 201, { workspace_id: workspaceID, cols, rows });
      const session = await response.json() as { id: string };
      expect(session).toMatchObject({ workspace_id: workspaceID, status: "running", cols, rows });
      return session.id;
    };
    const close = (id: string) => request(`/${id}/destroy`, "POST", 204);

    const first = await open(80, 24);
    const second = await open(120, 40);
    expect(second).not.toBe(first);
    const { vm_id: vmID } = await (await request(`/${first}/ssh`, "GET", 200)).json() as { vm_id: string };

    // Read the container from the runtime, not from the server under test.
    const runtime = await ContainerSandboxClient.create();
    const inspectRunning = async () => {
      const container = await runtime.getVM(vmID);
      expect(container).toMatchObject({ state: "running", health: "healthy" });
      const port = container.ports.find((mapping) => mapping.containerPort === 22)?.hostPort ?? 0;
      expect(await sshBanner(port)).toStartWith("SSH-2.0-");
      return container.startedAt;
    };
    const startedAt = await inspectRunning();

    await close(first);
    expect(await inspectRunning()).toBe(startedAt);

    await close(second);
    expect((await runtime.getVM(vmID)).state).toBe("stopped");
    const suspended = await cli(["workspace", "view", workspaceID], { repo: repoSlug, json: true });
    expect(jsonParse(suspended)).toMatchObject({ id: workspaceID, status: "suspended" });

    // Opening a session cold-starts the same container and publishes SSH again.
    await open(80, 24);
    expect(await inspectRunning()).not.toBe(startedAt);
  }, lifecycleTimeoutMs);

  test("jjhub workspace delete removes the workspace from the owner's list and view", async () => {
    const result = await cli(
      ["workspace", "delete", workspaceID, "--yes"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);

    const owner = { repo: repoSlug, json: true };
    expect(jsonParse(await cli(["workspace", "list"], owner))).toEqual([]);
    const hidden = await cli(["workspace", "view", workspaceID], owner);
    expect(hidden.exitCode).not.toBe(0);
    expect(hidden.stderr).toContain("404");
    expect(hidden.stderr).toContain("workspace not found");
  }, lifecycleTimeoutMs);
});
