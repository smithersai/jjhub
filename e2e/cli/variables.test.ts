import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Variables", () => {
  const repoName = uniqueName("cli-variables");
  const repoSlug = `${OWNER}/${repoName}`;
  const varName = "MY_VARIABLE";
  const varValue = "cli-test-value";

  test("setup: create repo for variable tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI variables e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub variable list returns empty list for new repo", async () => {
    const result = await cli(
      ["variable", "list"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(0);
  });

  test("jjhub variable set creates a variable", async () => {
    const result = await cli(
      ["variable", "set", varName, "--body", varValue],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("jjhub variable list shows the created variable", async () => {
    const result = await cli(
      ["variable", "list"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ name: string }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((v) => v.name === varName)).toBe(true);
  });

  test("jjhub variable get retrieves the variable", async () => {
    const result = await cli(
      ["variable", "get", varName],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(body.name).toBe(varName);
    expect(body.value).toBe(varValue);
  });

  test("jjhub variable set updates an existing variable", async () => {
    const newValue = "updated-cli-value";
    const result = await cli(
      ["variable", "set", varName, "--body", newValue],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify the update
    const getResult = await cli(
      ["variable", "get", varName],
      { repo: repoSlug, json: true },
    );
    expect(getResult.exitCode).toBe(0);
    const body = JSON.parse(getResult.stdout) as Record<string, unknown>;
    expect(body.value).toBe(newValue);
  });

  test("jjhub variable delete removes the variable", async () => {
    const result = await cli(
      ["variable", "delete", varName],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify it is gone
    const listResult = await cli(
      ["variable", "list"],
      { repo: repoSlug, json: true },
    );
    const vars = jsonParse<Array<{ name: string }>>(listResult);
    expect(vars.some((v) => v.name === varName)).toBe(false);
  });

  test("jjhub variable get returns error for non-existent variable", async () => {
    const result = await cli(
      ["variable", "get", "DOES_NOT_EXIST"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("404");
    expect(result.stderr).toContain("variable not found");
  });

  test("jjhub variable delete on non-existent variable fails gracefully", async () => {
    const result = await cli(
      ["variable", "delete", "DOES_NOT_EXIST"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("404");
    expect(result.stderr).toContain("variable not found");
  });

  test("multiple variables can coexist", async () => {
    // Set two variables
    for (const [name, value] of [["VAR_A", "value-a"], ["VAR_B", "value-b"]] as const) {
      const saved = await cli(
        ["variable", "set", name, "--body", value],
        { repo: repoSlug, json: true },
      );
      expect(saved.exitCode).toBe(0);
    }

    // List should show both
    const result = await cli(
      ["variable", "list"],
      { repo: repoSlug, json: true },
    );
    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ name: string }>;
    expect(body.some((v) => v.name === "VAR_A")).toBe(true);
    expect(body.some((v) => v.name === "VAR_B")).toBe(true);

    // Cleanup
    for (const name of ["VAR_A", "VAR_B"]) {
      const deleted = await cli(["variable", "delete", name], { repo: repoSlug, json: true });
      expect(deleted.exitCode).toBe(0);
    }
  });
});
