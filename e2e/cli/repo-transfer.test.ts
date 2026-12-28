import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, ORG } from "./helpers";

describe("CLI: Repository Transfer", () => {
  test("jjhub repo transfer moves repo to org", async () => {
    const repoName = uniqueName("cli-xfer-to-org");

    // Create repo under user
    const createResult = await cli(
      ["repo", "create", repoName, "--description", "Transfer to org test"],
      { json: true },
    );
    const created = jsonParse<{ name: string; owner: string }>(createResult);
    expect(created.owner).toBe(OWNER);

    // Transfer to org
    const transferResult = await cli(
      ["repo", "transfer", `${OWNER}/${repoName}`, "--new-owner", ORG, "--yes"],
      { json: true },
    );

    const body = jsonParse<{ name: string; owner: string; full_name: string }>(transferResult);
    expect(body.owner).toBe(ORG);
    expect(body.full_name).toBe(`${ORG}/${repoName}`);
  });

  test("jjhub repo view confirms new ownership after transfer", async () => {
    const repoName = uniqueName("cli-xfer-verify");

    await cli(
      ["repo", "create", repoName, "--description", "Verify transfer"],
      { json: true },
    );

    await cli(
      ["repo", "transfer", `${OWNER}/${repoName}`, "--new-owner", ORG, "--yes"],
      { json: true },
    );

    // View under new owner
    const viewResult = await cli(
      ["repo", "view"],
      { repo: `${ORG}/${repoName}`, json: true },
    );

    const body = jsonParse<{ name: string; owner: string }>(viewResult);
    expect(body.name).toBe(repoName);
    expect(body.owner).toBe(ORG);

    // Old path should not resolve
    const oldResult = await cli(
      ["repo", "view"],
      { repo: `${OWNER}/${repoName}`, json: true },
    );
    expect(oldResult.exitCode).not.toBe(0);
  });

  test("rejects ambiguous destinations and preserves the repository ID on a confirmed --to transfer", async () => {
    const name = uniqueName("cli-xfer-args");
    const slug = `${OWNER}/${name}`;
    const created = jsonParse<{ id: number }>(await cli(["repo", "create", name], { json: true }));
    expect(created.id).toBeGreaterThan(0);
    const ambiguous = await cli(
      ["repo", "transfer", slug, "--new-owner", ORG, "--to", ORG, "--yes"],
      { json: true },
    );
    expect(ambiguous.exitCode).not.toBe(0);
    expect(ambiguous.stderr).toContain("exactly one");
    const moved = await cli(["repo", "transfer", slug, "--to", ORG, "--yes"], { json: true });
    const body = jsonParse<{ id: number; owner: string }>(moved);
    expect(body.id).toBe(created.id);
    expect(body.owner).toBe(ORG);
  });

  test("a destination name collision leaves both repositories under their original owners", async () => {
    const name = uniqueName("cli-xfer-collision");
    const source = jsonParse<{ id: number }>(await cli(["repo", "create", name], { json: true }));
    const destination = jsonParse<{ id: number }>(
      await cli(["repo", "create", name, "--org", ORG], { json: true }),
    );
    expect(source.id).not.toBe(destination.id);
    const moved = await cli(
      ["repo", "transfer", `${OWNER}/${name}`, "--new-owner", ORG, "--yes"],
      { json: true },
    );
    expect(moved.exitCode).not.toBe(0);
    expect(moved.stderr).toContain("already has a repository");
    for (const [owner, id] of [[OWNER, source.id], [ORG, destination.id]] as const) {
      const view = await cli(["repo", "view", `${owner}/${name}`], { json: true });
      expect(jsonParse<{ id: number }>(view).id).toBe(id);
    }
  });

  test("jjhub repo transfer to nonexistent owner fails", async () => {
    const repoName = uniqueName("cli-xfer-bad");

    await cli(
      ["repo", "create", repoName, "--description", "Bad transfer target"],
      { json: true },
    );

    const result = await cli(
      ["repo", "transfer", `${OWNER}/${repoName}`, "--new-owner", `nonexistent-${Date.now()}`, "--yes"],
      { json: true },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("jjhub repo transfer without --yes prompts and fails in non-interactive", async () => {
    const repoName = uniqueName("cli-xfer-noprompt");

    await cli(
      ["repo", "create", repoName, "--description", "No confirm test"],
      { json: true },
    );

    const result = await cli(
      ["repo", "transfer", `${OWNER}/${repoName}`, "--new-owner", ORG],
      { json: true },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("--yes");
    const view = await cli(["repo", "view", `${OWNER}/${repoName}`], { json: true });
    expect(jsonParse<{ owner: string }>(view).owner).toBe(OWNER);
  });
});
