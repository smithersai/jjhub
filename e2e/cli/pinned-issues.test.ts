import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Pinned Issues", () => {
  const repoName = uniqueName("cli-pinned");
  const repoSlug = `${OWNER}/${repoName}`;
  let issue1 = 0;
  let issue2 = 0;
  let issue3 = 0;

  test("setup: create repo and issues for pin tests", async () => {
    await cli(
      ["repo", "create", repoName, "--description", "Pinned issues e2e"],
      { json: true },
    );

    const r1 = await cli(
      ["issue", "create", "--title", "Bug report - critical", "--body", "Pin this"],
      { repo: repoSlug, json: true },
    );
    issue1 = jsonParse<{ number: number }>(r1).number;

    const r2 = await cli(
      ["issue", "create", "--title", "Feature request - important", "--body", "Pin this too"],
      { repo: repoSlug, json: true },
    );
    issue2 = jsonParse<{ number: number }>(r2).number;

    const r3 = await cli(
      ["issue", "create", "--title", "Discussion thread", "--body", "Maybe pin"],
      { repo: repoSlug, json: true },
    );
    issue3 = jsonParse<{ number: number }>(r3).number;
  });

  test("pin an issue", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/issues/${issue1}/pin`,
        "--method", "POST",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("pin a second issue", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/issues/${issue2}/pin`,
        "--method", "POST",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("list pinned issues returns pinned items", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/issues/pinned`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ number: number; title: string; pinned: boolean }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThanOrEqual(2);
    expect(body.some((i) => i.number === issue1)).toBe(true);
    expect(body.some((i) => i.number === issue2)).toBe(true);
    // Unpinned issue should not appear
    expect(body.some((i) => i.number === issue3)).toBe(false);
  });

  test("unpin an issue", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/issues/${issue1}/unpin`,
        "--method", "POST",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("list pinned after unpin shows only remaining pinned", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/issues/pinned`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ number: number }>;
    expect(body.some((i) => i.number === issue1)).toBe(false);
    expect(body.some((i) => i.number === issue2)).toBe(true);
  });

  test("issue pin fills a vacant slot and repeating it keeps one entry", async () => {
    const options = { repo: repoSlug, json: true };
    for (const number of [issue3, issue3, issue1]) {
      const result = await cli(["issue", "pin", String(number)], options);
      expect(jsonParse(result)).toEqual({ number, pinned: true });
    }
  });

  test("a fourth pin fails without displacing an existing pin", async () => {
    const options = { repo: repoSlug, json: true };
    const fourth = jsonParse<{ number: number }>(await cli(["issue", "create", "--title", "Overflow"], options));
    const overflow = await cli(["issue", "pin", String(fourth.number)], options);
    expect(overflow.exitCode).not.toBe(0);
    expect(overflow.stdout + overflow.stderr).toContain("at most three pinned issues");
    const pins = jsonParse<Array<{ number: number; pinned: boolean }>>(
      await cli(["issue", "list", "--pinned"], options),
    );
    expect(pins.map(pin => pin.number)).toEqual([issue3, issue2, issue1]);
    expect(pins.every(pin => pin.pinned)).toBe(true);
  });

  test("issue unpin removes only the selected issue", async () => {
    const options = { repo: repoSlug, json: true };
    expect((await cli(["issue", "unpin", String(issue2)], options)).exitCode).toBe(0);
    const pins = jsonParse<Array<{ number: number }>>(await cli(["issue", "list", "--pinned"], options));
    expect(pins.map(pin => pin.number)).toEqual([issue3, issue1]);
  });
});
