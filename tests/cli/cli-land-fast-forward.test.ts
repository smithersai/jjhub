import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fastForwardLanding } from "../../packages/sdk/src/services/landing-fast-forward";
import { withSandbox } from "./helpers";
import { createLandingStack, landingTarget } from "./landing-stack";

test("landing advances only a complete stack in the intended repository", async () => {
  await withSandbox("jjhub-land-stack-", async ({ root }) => {
    const dir = join(root, "alice", "demo");
    await mkdir(dir, { recursive: true });
    const { base, first, tip } = await createLandingStack(dir);
    const stack = [tip.changeId, first.changeId];
    const land = (ids: string[], request = "42") => fastForwardLanding("alice", "demo", "main", ids, request, root);
    await symlink(dir, join(root, "alice", "other"));
    await expect(fastForwardLanding("alice", "other", "main", stack, "42", root)).rejects.toThrow("colocated");
    await expect(fastForwardLanding("../alice", "demo", "main", stack, "42", root)).rejects.toThrow("location");
    await expect(land(["bogus"])).rejects.toThrow("change IDs");
    await expect(land([tip.changeId])).rejects.toThrow("complete");
    expect(await landingTarget(dir)).toBe(base.commitId);
    await land(stack);
    expect(await landingTarget(dir)).toBe(tip.commitId);
    // Retry after the Git write succeeded but before a database commit.
    await land(stack);
    expect(await landingTarget(dir)).toBe(tip.commitId);
    const log = execFileSync("git", ["reflog", "show", "--format=%gs", "refs/heads/main"], {
      cwd: dir, encoding: "utf8",
    });
    expect(log.split("\n").filter((message) => message.startsWith("jjhub land "))).toEqual([
      `jjhub land 42 from ${base.commitId} to ${tip.commitId}`,
    ]);
    await expect(land(stack, "43")).rejects.toThrow("complete");
    await expect(land([tip.changeId])).rejects.toThrow("complete");
    await expect(land([first.changeId])).rejects.toThrow("target bookmark changed");
    expect(await landingTarget(dir)).toBe(tip.commitId);
  });
}, 30_000);
