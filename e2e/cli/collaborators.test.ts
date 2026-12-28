import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

describe("CLI: Collaborators", () => {
  const repoName = uniqueName("cli-collabs");
  const repoSlug = `${OWNER}/${repoName}`;
  const grants = `/api/repos/${repoSlug}/collaborators`;

  test("setup: create private repo for collaborator tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "Collaborator e2e", "--private"],
      { json: true },
    );
    const body = jsonParse<{ name: string; private: boolean }>(result);
    expect(body.name).toBe(repoName);
    expect(body.private).toBe(true);
    const denied = await cli(["repo", "view", repoSlug], { token: READ_TOKEN, json: true });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr + denied.stdout).toContain("permission denied");
  });

  test("add collaborator with write permission", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/collaborators/bob`,
        "--method", "PUT",
        "-f", "permission=write",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("list collaborators includes added user", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/collaborators`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{
      username: string;
      permission: string;
    }>;
    expect(Array.isArray(body)).toBe(true);
    const bob = body.find((c) => c.username === "bob");
    expect(bob).toBeDefined();
    expect(bob?.permission).toBe("write");
  });

  test("the named grant gives Bob access to the private repository", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/collaborators/bob`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    expect(jsonParse(result)).toMatchObject({ username: "bob", permission: "write" });
    const view = await cli(["repo", "view", repoSlug], { token: READ_TOKEN, json: true });
    expect(jsonParse(view)).toMatchObject({ name: repoName, private: true });
  });

  test("a read-only token cannot change a grant or config even with write access", async () => {
    const options = { token: READ_TOKEN, json: true };
    for (const [path, field] of [
      [`${grants}/bob`, "permission=admin"],
      [`/api/repos/${repoSlug}/config`, "landing_queue_strategy=parallel"],
    ] as const) {
      const denied = await cli(["api", path, "-X", "PUT", "-f", field], options);
      expect(denied.exitCode).not.toBe(0);
      expect(denied.stderr + denied.stdout).toContain("insufficient repository scope");
    }
  });

  test("PUT updates a grant case-insensitively and rejects invalid permissions", async () => {
    const change = await cli(["api", `${grants}/BOB`, "-X", "PUT", "-f", "permission=read"]);
    expect(change.exitCode).toBe(0);
    const invalid = await cli(["api", `${grants}/bob`, "-X", "PUT", "-f", "permission=owner"]);
    expect(invalid.exitCode).not.toBe(0);
    expect(invalid.stderr + invalid.stdout).toContain("permission must be");
    expect(jsonParse(await cli(["api", grants], { json: true }))).toEqual([
      expect.objectContaining({ username: "bob", permission: "read" }),
    ]);
  });

  test("remove collaborator", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/collaborators/bob`,
        "--method", "DELETE",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify collaborator is removed
    const checkResult = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/collaborators/bob`],
      { json: true },
    );
    expect(checkResult.exitCode).not.toBe(0);
    expect(checkResult.stderr + checkResult.stdout).toContain("collaborator not found");
    const denied = await cli(["repo", "view", repoSlug], { token: READ_TOKEN, json: true });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr + denied.stdout).toContain("permission denied");
  });

  test("adding nonexistent user as collaborator fails", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/collaborators/nonexistent-user-${Date.now()}`,
        "--method", "PUT",
        "-f", "permission=read",
      ],
      { json: true },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("user not found");
  });
});
