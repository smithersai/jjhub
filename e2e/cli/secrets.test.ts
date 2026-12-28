import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

describe("CLI: Secrets", () => {
  const repoName = uniqueName("cli-secrets");
  const repoSlug = `${OWNER}/${repoName}`;
  const secretName = "MY_API_KEY";

  test("setup: create repo for secret tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI secrets e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  const value = "fake-ci-value";

  test("rejects values on the command line", async () => {
    const result = await cli(["secret", "set", secretName, "--value", value], { repo: repoSlug, json: true });
    expect(result.exitCode).not.toBe(0);
    expect(jsonParse(await cli(["secret", "list"], { repo: repoSlug, json: true }))).toEqual([]);
  });

  for (const operation of ["create", "update"]) {
    test(`jjhub secret set supports ${operation} from stdin without returning the value`, async () => {
      const result = await cli(
        ["secret", "set", secretName, "--body-stdin"],
        { repo: repoSlug, json: true, stdin: value + operation },
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout + result.stderr).not.toContain(value);
    });
  }

  test("neither read-only tokens nor other users can change workflow inputs", async () => {
    const other = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN;
    expect(other).toBeTruthy();
    for (const token of [READ_TOKEN, other]) {
      const result = await cli(
        ["secret", "set", secretName, "--body-stdin"],
        { repo: repoSlug, json: true, token, stdin: value },
      );
      expect(result.exitCode).not.toBe(0);
      expect(result.stdout + result.stderr).not.toContain(value);
    }
  });

  test("jjhub secret list lists secrets (names only, no values)", async () => {
    const result = await cli(
      ["secret", "list"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<Array<{ name: string }>>(result);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(1);
    expect(result.stdout).not.toContain(value);
    expect(body.some((s) => s.name === secretName)).toBe(true);

    // Ensure values are never exposed
    for (const secret of body) {
      expect((secret as Record<string, unknown>).value).toBeUndefined();
    }
  });

  test("jjhub secret delete removes a secret", async () => {
    const result = await cli(
      ["secret", "delete", secretName, "--yes"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify it is gone
    const listResult = await cli(
      ["secret", "list"],
      { repo: repoSlug, json: true },
    );
    const secrets = jsonParse<Array<{ name: string }>>(listResult);
    expect(secrets.some((s) => s.name === secretName)).toBe(false);
  });
});
