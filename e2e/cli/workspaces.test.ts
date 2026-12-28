import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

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
