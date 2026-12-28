import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, API_URL } from "./helpers";

describe("CLI: Workflow Commit Status", () => {
  const repoName = uniqueName("cli-wf-status");
  const repoSlug = `${OWNER}/${repoName}`;

  test("setup: create repo for workflow status tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI workflow commit status e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub api can create a commit status", async () => {
    const sha = "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111";
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/statuses/${sha}`,
        "--method", "POST",
        "-f", "context=ci/cli-e2e-test",
        "-f", "status=success",
        "-f", "description=CLI E2E workflow status test",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("jjhub api can list commit statuses", async () => {
    const sha = "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111";
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/statuses/${sha}`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    // Could be an array or object depending on endpoint shape
    if (Array.isArray(body)) {
      expect(body.length).toBeGreaterThanOrEqual(1);
      const status = body.find(
        (s: Record<string, unknown>) => s.context === "ci/cli-e2e-test",
      );
      expect(status).toBeDefined();
    }
  });

  test("jjhub workflow list returns workflow definitions", async () => {
    const result = await cli(
      ["workflow", "list"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(body).toHaveProperty("workflows");
    expect(Array.isArray(body.workflows)).toBe(true);
  });

  test("jjhub workflow runs returns workflow run history", async () => {
    const result = await cli(
      ["workflow", "runs"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(body).toHaveProperty("workflow_runs");
    expect(Array.isArray(body.workflow_runs)).toBe(true);
  });

  test("replacing a check keeps only the latest status for each context before pagination", async () => {
    const sha = "b".repeat(40);
    const options = { repo: repoSlug, json: true };
    const report = async (context: string, state: string) => jsonParse<{ id: number }>(
      await cli(["status", "set", sha, "--state", state, "--context", context], options),
    );
    await report("ci/build", "pending");
    const lint = await report("ci/lint", "failure");
    const build = await report("ci/build", "success");
    const checks = jsonParse(await cli(["status", "list", sha], options));
    expect(checks).toEqual([
      expect.objectContaining({ id: build.id, context: "ci/build", state: "success", commit_sha: sha }),
      expect.objectContaining({ id: lint.id, context: "ci/lint", state: "failure", commit_sha: sha }),
    ]);
    const page = await cli(["api", `/api/repos/${repoSlug}/statuses/${sha}?cursor=1&limit=1`], { json: true });
    expect(jsonParse(page)).toEqual([expect.objectContaining({ id: lint.id })]);
  });

  test("a write-scoped token still needs repository access to report a check", async () => {
    const sha = "c".repeat(40);
    const token = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ?? "jjhub_cafebabecafebabecafebabecafebabecafebabe";
    const denied = await cli(["status", "create", sha, "--status", "success"], { repo: repoSlug, json: true, token });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("403");
    expect(jsonParse(await cli(["status", "list", sha], { repo: repoSlug, json: true }))).toEqual([]);
  });

  test("the API rejects conflicting state and status fields before persistence", async () => {
    const path = `/api/repos/${repoSlug}/statuses/${"d".repeat(40)}`;
    const result = await cli(
      ["api", path, "-X", "POST", "-f", "status=success", "-f", "state=failure"],
      { json: true },
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("validation failed");
    expect(jsonParse(await cli(["api", path], { json: true }))).toEqual([]);
  });
});
