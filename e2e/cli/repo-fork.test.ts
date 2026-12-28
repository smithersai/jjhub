import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, ORG, READ_TOKEN } from "./helpers";

describe("CLI: Repository Fork", () => {
  const repoName = uniqueName("cli-fork-src");
  const repoSlug = `${OWNER}/${repoName}`;

  test("setup: create source repo for fork tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "Fork source repo"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub repo fork creates a fork in user namespace", async () => {
    const forkName = uniqueName("cli-fork-user");
    const result = await cli(
      ["repo", "fork", repoSlug, "--name", forkName],
      { json: true },
    );

    const body = jsonParse<{
      name: string;
      owner: string;
      full_name: string;
      fork: boolean;
      parent: { full_name: string };
    }>(result);
    expect(body.name).toBe(forkName);
    expect(body.owner).toBe(OWNER);
    expect(body.fork).toBe(true);
    expect(body.parent.full_name).toBe(repoSlug);
  });

  test("jjhub repo fork creates a fork in org namespace", async () => {
    const forkName = uniqueName("cli-fork-org");
    const result = await cli(
      ["repo", "fork", repoSlug, "--name", forkName, "--org", ORG],
      { json: true },
    );

    const body = jsonParse<{
      name: string;
      owner: string;
      fork: boolean;
      parent: { full_name: string };
    }>(result);
    expect(body.name).toBe(forkName);
    expect(body.owner).toBe(ORG);
    expect(body.fork).toBe(true);
    expect(body.parent.full_name).toBe(repoSlug);
  });

  test("jjhub repo view shows fork relationship", async () => {
    const forkName = uniqueName("cli-fork-view");
    await cli(
      ["repo", "fork", repoSlug, "--name", forkName],
      { json: true },
    );

    const result = await cli(
      ["repo", "view"],
      { repo: `${OWNER}/${forkName}`, json: true },
    );

    const body = jsonParse<{
      name: string;
      fork: boolean;
      parent: { full_name: string };
    }>(result);
    expect(body.name).toBe(forkName);
    expect(body.fork).toBe(true);
    expect(body.parent.full_name).toBe(repoSlug);
  });

  test("jjhub repo fork of nonexistent repo fails", async () => {
    const result = await cli(
      ["repo", "fork", `${OWNER}/nonexistent-repo-${Date.now()}`],
      { json: true },
    );

    expect(result.exitCode).not.toBe(0);
  });

  const orgFork = uniqueName("cli-fork-parent");
  const renamed = uniqueName("cli-parent-Renamed");
  const forkSlug = `${ORG}/${orgFork}`;
  let parentID: number;

  test("create an org fork before renaming its parent", async () => {
    const fork = await cli(
      ["repo", "fork", repoSlug, "--organization", ORG, "--name", orgFork],
      { json: true },
    );
    const created = jsonParse<{ full_name: string; fork_id: number }>(fork);
    expect(created.full_name).toBe(forkSlug);
    parentID = created.fork_id;
  });

  test("renaming the fork parent retains its identity", async () => {
    const update = await cli(
      ["repo", "edit", "--name", renamed, "--private"],
      { repo: repoSlug, json: true },
    );
    expect(jsonParse<{ id: number }>(update).id).toBe(parentID);
  });

  test("org fork resolves its renamed parent", async () => {
    const view = await cli(["repo", "view", forkSlug], { json: true });
    const detail = jsonParse<{ is_fork: boolean; parent: { full_name: string } }>(view);
    expect(detail.is_fork).toBe(true);
    expect(detail.parent.full_name).toBe(`${OWNER}/${renamed}`);
  });

  test("hide a private fork parent from unauthorized viewers", async () => {
    const other = await cli(["repo", "view", forkSlug], { token: READ_TOKEN, json: true });
    expect(jsonParse<{ parent?: unknown }>(other).parent).toBeUndefined();
  });
});
