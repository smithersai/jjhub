import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createLandingStack } from "../../tests/cli/landing-stack";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: jj VCS (bookmarks, changes, diffs)", () => {
  const repoName = uniqueName("cli-jj-vcs");
  const repo = `${OWNER}/${repoName}`;
  const ownerDir = join(process.env.JJHUB_DATA_DIR ?? "./data", "repos", OWNER);
  const repoDir = join(ownerDir, repoName);
  let stack: Awaited<ReturnType<typeof createLandingStack>>;
  let createdFixture = false;

  afterAll(async () => {
    if (createdFixture) await rm(repoDir, { recursive: true });
  });

  test("setup: create repo for jj VCS tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI jj VCS e2e"],
      { json: true },
    );
    expect(jsonParse<{ name: string }>(result).name).toBe(repoName);
  });

  test("a new repository lists no bookmarks or changes before the first push", async () => {
    for (const kind of ["bookmark", "change"]) {
      expect(jsonParse(await cli([kind, "list"], { repo, json: true }))).toEqual([]);
    }
  });

  test("seed a real colocated jj repo with a main bookmark", async () => {
    await mkdir(ownerDir, { recursive: true });
    await mkdir(repoDir);
    createdFixture = true;
    stack = await createLandingStack(repoDir);
  }, 30_000);

  test("jjhub bookmark list returns bookmarks", async () => {
    const result = await cli(["bookmark", "list"], { repo, json: true });
    expect(jsonParse(result)).toEqual([expect.objectContaining({
      name: "main",
      target_change_id: stack.base.changeId,
      target_commit_id: stack.base.commitId,
    })]);
  });

  test("jjhub change list returns changes", async () => {
    const result = await cli(["change", "list"], { repo, json: true });
    const changes = jsonParse<Array<{ change_id: string; commit_id: string; description: string }>>(result);
    expect(Array.isArray(changes)).toBe(true);
    expect(changes[0]).toMatchObject({
      change_id: expect.any(String), commit_id: expect.any(String), description: expect.any(String),
    });
    expect(changes).toContainEqual(expect.objectContaining({
      change_id: stack.tip.changeId, commit_id: stack.tip.commitId, description: "tip",
    }));
  });

  test("jjhub change view shows a single change", async () => {
    const result = await cli(["change", "view", stack.base.changeId], { repo, json: true });
    expect(jsonParse(result)).toMatchObject({
      change_id: stack.base.changeId, commit_id: stack.base.commitId, description: "base",
      author_name: "Test User", timestamp: expect.any(String), has_conflict: false, is_empty: false,
    });
  });

  test("jjhub change diff shows diff for a change", async () => {
    const result = await cli(["change", "diff", stack.base.changeId], { repo, json: true });
    expect(jsonParse(result)).toMatchObject({
      change_id: stack.base.changeId,
      file_diffs: [{ path: "base.txt", change_type: "added", additions: 1, patch: expect.stringContaining("+base") }],
    });
  });

  test("jjhub change view returns error for nonexistent change", async () => {
    const result = await cli(["change", "view", "a".repeat(40)], { repo, json: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("not found");
  });

  test("jjhub bookmark list works without auth (public repo)", async () => {
    const result = await cli(["bookmark", "list"], { repo, token: "", json: true });
    expect(jsonParse(result)).toEqual([expect.objectContaining({
      name: "main", target_change_id: stack.base.changeId,
    })]);
  });

  test("operations are real and paginated", async () => {
    const path = `/api/repos/${repo}/operations?limit=1`;
    type Page = { items: { operation_id: string }[]; next_cursor: string | null };
    const first = jsonParse<Page>(await cli(["api", path], { json: true }));
    expect(first.next_cursor).toBe("1");
    const next = jsonParse<Page>(await cli(["api", path + "&cursor=" + first.next_cursor], { json: true }));
    expect(first.items).toHaveLength(1);
    expect(next.items).toHaveLength(1);
    expect(first.items[0]?.operation_id).toMatch(/^[a-f0-9]+$/);
    expect(first.items[0]?.operation_id).not.toBe(next.items[0]?.operation_id);
  });

  test("anonymous access to a private repository is denied even before the first push", async () => {
    const privateName = uniqueName("cli-jj-private");
    jsonParse(await cli(["repo", "create", privateName, "--private"], { json: true }));
    const result = await cli(["change", "list"], { repo: `${OWNER}/${privateName}`, token: "", json: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("permission denied");
  });
});
