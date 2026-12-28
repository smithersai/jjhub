import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

describe("CLI: Protected Bookmarks", () => {
  const repoName = uniqueName("cli-prot-bkmk");
  const path = `/api/repos/${OWNER}/${repoName}/bookmark-protections`;

  test("setup: create repo for bookmark protection tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "Protected bookmarks e2e"],
      { json: true },
    );
    jsonParse(result);
  });

  test("create bookmark protection rule", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/bookmark-protections`,
        "--method", "POST",
        "-f", "pattern=main",
        "-f", "require_approvals=1",
        "-f", "dismiss_stale_reviews=true",
        "-f", "require_status_checks=true",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as {
      id: number;
      pattern: string;
      require_approvals: number;
      dismiss_stale_reviews: boolean;
      require_status_checks: boolean;
    };
    expect(typeof body.id).toBe("number");
    expect(body.pattern).toBe("main");
    expect(body.require_approvals).toBe(1);
    expect(body.dismiss_stale_reviews).toBe(true);
    expect(body.require_status_checks).toBe(true);
  });

  test("list bookmark protection rules", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/bookmark-protections`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{
      pattern: string;
      require_approvals: number;
    }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((p) => p.pattern === "main")).toBe(true);
  });

  test("create wildcard protection rule", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/bookmark-protections`,
        "--method", "POST",
        "-f", "pattern=release/*",
        "-f", "require_approvals=2",
        "-f", "block_force_push=true",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as {
      pattern: string;
      require_approvals: number;
      block_force_push: boolean;
    };
    expect(body.pattern).toBe("release/*");
    expect(body.require_approvals).toBe(2);
    expect(body.block_force_push).toBe(true);
  });

  test("update bookmark protection rule", async () => {
    // Get existing rules
    const listResult = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/bookmark-protections`],
      { json: true },
    );
    const rules = JSON.parse(listResult.stdout) as Array<{ id: number; pattern: string }>;
    const mainRule = rules.find((r) => r.pattern === "main");
    expect(mainRule).toBeDefined();

    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/bookmark-protections/${mainRule!.id}`,
        "--method", "PATCH",
        "-f", "require_approvals=2",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as { require_approvals: number };
    expect(body.require_approvals).toBe(2);
    const fetched = await cli(["api", `${path}/${mainRule!.id}`], { json: true });
    expect(jsonParse(fetched)).toMatchObject({
      pattern: "main", require_approvals: 2, require_status_checks: true, dismiss_stale_reviews: true,
    });
  });

  test("delete bookmark protection rule", async () => {
    const listResult = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/bookmark-protections`],
      { json: true },
    );
    const rules = JSON.parse(listResult.stdout) as Array<{ id: number; pattern: string }>;
    const releaseRule = rules.find((r) => r.pattern === "release/*");
    expect(releaseRule).toMatchObject({ block_force_push: true, require_approvals: 2 });

    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/bookmark-protections/${releaseRule!.id}`,
        "--method", "DELETE",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const removed = await cli(["api", `${path}/${releaseRule!.id}`], { json: true });
    expect(removed.exitCode).not.toBe(0);
    expect(removed.stderr + removed.stdout).toContain("bookmark protection not found");
  });

  test("creation rejects duplicate patterns and invalid approval counts", async () => {
    for (const [field, message] of [["pattern=main", "already exists"], ["require_approvals=-1", "non-negative"]] as const) {
      const result = await cli(["api", path, "-X", "POST", "-f", field], { json: true });
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr + result.stdout).toContain(message);
    }
  });

  test("mutating protection rules requires write scope and repository admin permission", async () => {
    const nonAdmin = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ?? "jjhub_cafebabecafebabecafebabecafebabecafebabe";
    for (const [token, message] of [[READ_TOKEN, "insufficient repository scope"], [nonAdmin, "admin permission"]] as const) {
      const result = await cli(["api", path, "-X", "POST", "-f", "pattern=unauthorized"], { json: true, token });
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr + result.stdout).toContain(message);
    }
  });

  test("a rule ID cannot be used to change a different repository", async () => {
    const other = uniqueName("cli-prot-other");
    jsonParse(await cli(["repo", "create", other], { json: true }));
    const rules = jsonParse<{ id: number }[]>(await cli(["api", path], { json: true }));
    expect(rules).toHaveLength(1);
    const result = await cli(["api", `/api/repos/${OWNER}/${other}/bookmark-protections/${rules[0]!.id}`, "-X", "DELETE"], { json: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("bookmark protection not found");
    expect(jsonParse(await cli(["api", path], { json: true }))).toEqual(rules);
  });
});
