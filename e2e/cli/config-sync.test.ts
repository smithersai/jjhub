import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Config Sync (.jjhub/config.yml)", () => {
  const repoName = uniqueName("cli-config-sync");
  const repoSlug = `${OWNER}/${repoName}`;
  const path = `/api/repos/${repoSlug}/config`;

  test("setup: create repo for config sync tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "Config sync e2e"],
      { json: true },
    );
    jsonParse(result);
    expect(jsonParse(await cli(["api", path], { json: true }))).toMatchObject({
      landing_queue_strategy: "serialized",
      auto_delete_bookmark_on_land: false,
      require_approval_count: 0,
    });
  });

  test("push config to update repo settings", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/config`,
        "--method", "PUT",
        "-f", "landing_queue_strategy=serialized",
        "-f", "auto_delete_bookmark_on_land=true",
        "-f", "require_approval_count=1",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(body.landing_queue_strategy).toBe("serialized");
    expect(body.auto_delete_bookmark_on_land).toBe(true);
    expect(body.require_approval_count).toBe(1);
  });

  test("get config returns current repo settings", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/config`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(body.landing_queue_strategy).toBe("serialized");
    expect(body.auto_delete_bookmark_on_land).toBe(true);
  });

  test("update config to parallel strategy", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/config`,
        "--method", "PUT",
        "-f", "landing_queue_strategy=parallel",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(body.landing_queue_strategy).toBe("parallel");
    expect(body.auto_delete_bookmark_on_land).toBe(true);
    expect(body.require_approval_count).toBe(1);
    expect(jsonParse(await cli(["api", path], { json: true }))).toEqual(body);
  });

  test("invalid config value is rejected", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/config`,
        "--method", "PUT",
        "-f", "landing_queue_strategy=invalid_strategy",
      ],
      { json: true },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("landing_queue_strategy");
  });

  test("invalid partial updates preserve both strategy and preferences", async () => {
    for (const field of ["auto_delete_bookmark_on_land=yes", "require_approval_count=-1"] as const) {
      const result = await cli(["api", path, "-X", "PUT", "-f", "landing_queue_strategy=serialized", "-f", field]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr + result.stdout).toContain(field.split("=")[0]!);
    }
    expect(jsonParse(await cli(["api", path], { json: true }))).toMatchObject({
      landing_queue_strategy: "parallel", auto_delete_bookmark_on_land: true, require_approval_count: 1,
    });
  });

  test("false and zero clear previous preferences without resetting the strategy", async () => {
    const result = await cli([
      "api", path, "-X", "PUT", "-f", "auto_delete_bookmark_on_land=false", "-f", "require_approval_count=0",
    ], { json: true });
    expect(jsonParse(result)).toMatchObject({
      landing_queue_strategy: "parallel", auto_delete_bookmark_on_land: false, require_approval_count: 0,
    });
  });

  test("config endpoint requires repo write permission", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/config`,
        "--method", "PUT",
        "-f", "landing_queue_strategy=serialized",
      ],
      { token: "", json: true },
    );

    expect(result.exitCode).not.toBe(0);
    const token = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ?? "jjhub_cafebabecafebabecafebabecafebabecafebabe";
    const denied = await cli(
      ["api", path, "-X", "PUT", "-f", "landing_queue_strategy=serialized"],
      { token, json: true },
    );
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr + denied.stdout).toContain("permission denied");
  });
});
