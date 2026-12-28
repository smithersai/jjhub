import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Webhooks", () => {
  const repoName = uniqueName("cli-webhooks");
  const repoSlug = `${OWNER}/${repoName}`;
  let hookID = 0;

  test("setup: create repo for webhook tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI webhooks e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub webhook create creates a webhook", async () => {
    const result = await cli(
      [
        "webhook", "create",
        "--url", "https://example.com/cli-hook",
        "--secret-stdin",
        "--events", "push",
        "--active",
      ],
      { repo: repoSlug, json: true, stdin: "cli-test-secret" },
    );

    const body = jsonParse<{
      id: number;
      url: string;
      events: string[];
      is_active: boolean;
      secret: string;
    }>(result);
    expect(typeof body.id).toBe("number");
    expect(body.url).toBe("https://example.com/cli-hook");
    expect(body.events).toContain("push");
    expect(body.is_active).toBe(true);
    expect(body.secret).toBe("********");
    hookID = body.id;
  });

  test("jjhub webhook list lists webhooks", async () => {
    const result = await cli(
      ["webhook", "list"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<Array<{ id: number; url: string }>>(result);
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((h) => h.id === hookID)).toBe(true);
  });

  test("jjhub webhook update changes URL and events without clearing other fields", async () => {
    const options = { repo: repoSlug, json: true };
    const url = "https://example.com/updated-hook";
    const updated = await cli(
      ["webhook", "update", String(hookID), "--url", url, "--events", "issues"],
      options,
    );
    const hook = jsonParse<{ url: string; events: string[]; secret: string; is_active: boolean }>(updated);
    expect(hook.url).toBe(url);
    expect(hook.events).toEqual(["issues"]);
    expect(hook.is_active).toBe(true);
    expect(hook.secret).toBe("********");
    const view = await cli(["webhook", "view", String(hookID)], options);
    const saved = jsonParse<{ hook: typeof hook }>(view).hook;
    expect(saved.url).toBe(url);
    expect(saved.events).toEqual(["issues"]);
    expect(saved.secret).toBe("********");
  });

  test("jjhub webhook delete removes a webhook", async () => {
    const result = await cli(
      ["webhook", "delete", String(hookID)],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify it is gone
    const listResult = await cli(
      ["webhook", "list"],
      { repo: repoSlug, json: true },
    );
    const hooks = jsonParse<Array<{ id: number }>>(listResult);
    expect(hooks.some((h) => h.id === hookID)).toBe(false);
  });
});
