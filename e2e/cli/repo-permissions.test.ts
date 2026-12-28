import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, ORG, READ_TOKEN } from "./helpers";

/**
 * Repository permission tests via CLI.
 *
 * These mirror the API e2e tests in e2e/api/repo-permissions.test.ts and
 * verify that the permission model is enforced when accessed through CLI
 * commands. Uses seed tokens for alice (write), bob (read), and charlie.
 */

const NON_ADMIN_TOKEN = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ?? "jjhub_cafebabecafebabecafebabecafebabecafebabe";

describe("CLI: Repository Permissions", () => {
  const repoName = uniqueName("cli-perm-repo");
  const teamName = uniqueName("cli-readers");

  test("org owner can create an org repo via CLI", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--org", ORG, "--description", "Permission test", "--private"],
      { json: true },
    );

    const body = jsonParse<{ name: string; owner: string }>(result);
    expect(body.name).toBe(repoName);
    expect(body.owner).toBe(ORG);
  });

  test("membership alone does not grant access to the private repo", async () => {
    const before = await cli(
      ["repo", "view"],
      { repo: `${ORG}/${repoName}`, token: READ_TOKEN, json: true },
    );
    expect(before.exitCode).not.toBe(0);
    expect(before.stderr + before.stdout).toContain("permission denied");
  });

  test("org owner creates a read-only team", async () => {
    const team = await cli(
      ["org", "team", "create", ORG, teamName, "--permission", "read"],
      { json: true },
    );
    expect(jsonParse<{ permission: string }>(team).permission).toBe("read");
  });

  test("add bob to the read team", async () => {
    const member = await cli(["org", "team", "member", "add", ORG, teamName, "bob"]);
    expect(member.exitCode).toBe(0);
  });

  test("grant the team read access to this repo", async () => {
    const grant = await cli(["org", "team", "repo", "add", ORG, teamName, `${ORG}/${repoName}`]);
    expect(grant.exitCode).toBe(0);
  });

  test("the read team contains bob and only the intended repository", async () => {
    const members = await cli(["org", "team", "member", "list", ORG, teamName], { json: true });
    expect(jsonParse<Array<{ username: string }>>(members).map(m => m.username)).toEqual(["bob"]);
    const repos = await cli(["org", "team", "repo", "list", ORG, teamName], { json: true });
    expect(jsonParse<Array<{ name: string }>>(repos).map(r => r.name)).toEqual([repoName]);
  });

  test("org member can read private org repo", async () => {
    const result = await cli(
      ["repo", "view"],
      { repo: `${ORG}/${repoName}`, token: READ_TOKEN, json: true },
    );

    // The read-only team grants access to this repository.
    expect(result.exitCode).toBe(0);
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("non-member cannot read private org repo", async () => {
    const result = await cli(
      ["repo", "view"],
      { repo: `${ORG}/${repoName}`, token: NON_ADMIN_TOKEN, json: true },
    );

    // Should be forbidden/denied
    expect(result.exitCode).not.toBe(0);
  });

  test("org member cannot update repo metadata", async () => {
    const result = await cli(
      ["repo", "edit", "--description", "Hacked description"],
      { repo: `${ORG}/${repoName}`, token: READ_TOKEN, json: true },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("create a destination with an occupied name", async () => {
    const collision = await cli(["repo", "create", repoName], { json: true });
    expect(jsonParse<{ owner: string }>(collision).owner).toBe(OWNER);
  });

  test("reject transfer into an occupied name", async () => {
    const failed = await cli(
      ["repo", "transfer", `${ORG}/${repoName}`, "--to", OWNER, "--yes"],
      { json: true },
    );
    expect(failed.exitCode).not.toBe(0);
    expect(failed.stderr + failed.stdout).toContain("already has a repository");
  });

  test("a rejected transfer keeps the original read grant", async () => {
    const original = await cli(
      ["repo", "view", `${ORG}/${repoName}`],
      { token: READ_TOKEN, json: true },
    );
    const body = jsonParse<{ owner: string; description: string; private: boolean }>(original);
    expect(body.owner).toBe(ORG);
    expect(body.private).toBe(true);
    expect(body.description).toBe("Permission test");
  });

  test("non-members with write scope cannot fork a public repo into the org", async () => {
    const denied = await cli(
      ["repo", "fork", `${OWNER}/${repoName}`, "--org", ORG, "--name", uniqueName("foreign-fork")],
      { token: NON_ADMIN_TOKEN, json: true },
    );
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr + denied.stdout).toContain("insufficient organization permissions");
  });

  test("org owner can delete the repo", async () => {
    const result = await cli(
      ["repo", "delete", "--yes"],
      { repo: `${ORG}/${repoName}`, json: true },
    );

    expect(result.exitCode).toBe(0);
  });
});
