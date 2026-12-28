import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createLandingStack, landingTarget } from "../../tests/cli/landing-stack";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Landing Request Land (Merge)", () => {
  const repoName = uniqueName("cli-lr-land");
  const repoSlug = `${OWNER}/${repoName}`;
  let lrNumber = 0;
  const ownerDir = join(process.env.JJHUB_DATA_DIR ?? "./data", "repos", OWNER);
  const repoDir = join(ownerDir, repoName);
  let stack: Awaited<ReturnType<typeof createLandingStack>>;
  let createdFixture = false;

  afterAll(async () => {
    if (createdFixture) await rm(repoDir, { recursive: true });
  });

  test("setup: create repo for landing tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "LR land e2e"],
      { json: true },
    );
    jsonParse(result);
  });

  test("seed two real jj changes above the initial bookmark", async () => {
    await mkdir(ownerDir, { recursive: true });
    await mkdir(repoDir);
    createdFixture = true;
    stack = await createLandingStack(repoDir);
    expect(await landingTarget(repoDir)).toBe(stack.base.commitId);
  }, 30_000);

  test("create landing request for landing", async () => {
    const result = await cli(
      [
        "lr", "create",
        "--title", "Ready to land",
        "--body", "This LR will be landed",
        "--target", "main",
        "--change-ids", [stack.tip.changeId, stack.first.changeId].join(","),
      ],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ number: number; state: string }>(result);
    expect(body.state).toBe("open");
    lrNumber = body.number;
  });

  test("approve the landing request", async () => {
    const result = await cli(
      [
        "lr", "review", String(lrNumber),
        "--action", "approve",
        "--body", "Approved for landing",
      ],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ state: string }>(result);
    expect(body.state).toBe("approved");
  });

  test("land the landing request", async () => {
    const result = await cli(
      ["lr", "land", String(lrNumber)],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ number: number; state: string }>(result);
    expect(body.number).toBe(lrNumber);
    expect(body.state).toBe("landed");
  });

  test("landing advances the target bookmark to the exact stack tip", async () => {
    expect(await landingTarget(repoDir)).toBe(stack.tip.commitId);
  });

  test("view landed LR shows merged state", async () => {
    const result = await cli(
      ["lr", "view", String(lrNumber)],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{
      number: number;
      state: string;
      landed_at: string;
    }>(result);
    expect(body.state).toBe("landed");
    expect(typeof body.landed_at).toBe("string");
  });

  test("landing an already-landed LR fails", async () => {
    const result = await cli(
      ["lr", "land", String(lrNumber)],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("lr list with state filter shows only landed", async () => {
    const result = await cli(
      ["lr", "list", "--state", "landed"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<Array<{ number: number; state: string }>>(result);
    expect(Array.isArray(body)).toBe(true);
    for (const lr of body) {
      expect(lr.state).toBe("landed");
    }
    expect(body.some((lr) => lr.number === lrNumber)).toBe(true);
  });
});
