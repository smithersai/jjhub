import { describe, expect, test } from "bun:test";
import { cli, jsonParse, OWNER, READ_TOKEN, uniqueName } from "./helpers";

describe("CLI: Workflow mutations", () => {
  const name = uniqueName("cli-workflow-mutations");
  const options = { repo: `${OWNER}/${name}`, json: true };
  const register = [
    "workflow", "register", "--name", "12-build", "--path", ".jjhub/workflows/build.tsx",
  ];

  test("repository writes require a writable token", async () => {
    jsonParse(await cli(["repo", "create", name], { json: true }));
    for (const command of [register, ["cache", "clear"]]) {
      const denied = await cli(command, { ...options, token: READ_TOKEN });
      expect(denied.exitCode).not.toBe(0);
      expect(denied.stderr).toContain("403");
    }
    expect(jsonParse(await cli(["workflow", "list"], options))).toEqual({ workflows: [] });
  });

  test("re-registering a path keeps the ID and previous triggers", async () => {
    const first = jsonParse<{ id: number }>(await cli([...register, "--trigger", "push"], options));
    const second = jsonParse<{ id: number; triggers: string[] }>(
      await cli([...register, "--trigger", "issue"], options),
    );
    expect(second.id).toBe(first.id);
    expect(second.triggers).toContain("push");
    expect(second.triggers).toContain("issue");
    expect(second.triggers).toContain("workflow_dispatch");
  });

  test("cancellation reaches queued steps and reruns persist the original inputs and ref", async () => {
    const original = jsonParse<{ id: number }>(await cli([
      "workflow", "dispatch", "12-build", "--ref", "next", "--input", "label=a=b", "--input", "empty=",
    ], options));
    const id = String(original.id);
    const denied = await cli(["workflow", "run", "cancel", id], { ...options, token: READ_TOKEN });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("403");
    jsonParse(await cli(["workflow", "run", "cancel", id], options));
    expect(jsonParse(await cli(["workflow", "run", "steps", id], options))).toEqual({
      steps: [expect.objectContaining({ name: "12-build", status: "cancelled" })],
    });
    const rerun = jsonParse<{ id: number }>(await cli(["workflow", "run", "rerun", id], options));
    expect(rerun.id).not.toBe(original.id);
    expect(rerun).toMatchObject({
      workflow_name: "12-build", trigger_ref: "next", inputs: { label: "a=b", empty: "" },
    });
    expect(rerun).not.toHaveProperty("agent_token_hash");
    const runs = jsonParse<{ workflow_runs: Array<{ id: number }> }>(await cli(["workflow", "runs"], options));
    expect(runs.workflow_runs.map(run => run.id)).toEqual([rerun.id, original.id]);
  });

  test("invalid inputs and empty cache filters fail before mutation", async () => {
    const malformed = await cli(["workflow", "dispatch", "12-build", "--input", "missing"], options);
    expect(malformed.exitCode).not.toBe(0);
    expect(malformed.stderr).toContain("KEY=VALUE");
    const clear = await cli(["cache", "clear", "--key", "  "], options);
    expect(clear.exitCode).not.toBe(0);
    const raw = await cli(["api", "-X", "DELETE", `/api/repos/${options.repo}/caches?key=`], { json: true });
    expect(raw.exitCode).not.toBe(0);
    expect(raw.stderr).toContain("empty cache filter");
  });
});
