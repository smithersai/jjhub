import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import pkg from "../package.json";

interface Step {
  run?: string;
  env?: Record<string, string>;
}

const workflow = readFileSync(new URL("../.github/workflows/e2e.yml", import.meta.url), "utf8");
const { jobs } = Bun.YAML.parse(workflow) as { jobs: { e2e: { steps: Step[] } } };
const entry = jobs.e2e.steps.find(step => step.run?.includes("bun run test:e2e"));

test("CLI CI uses the local suite and fails on the first SQL error", () => {
  expect(pkg.scripts["test:e2e"]).toBe("bun test e2e/cli/");
  expect(entry?.env?.API_URL).toBe("http://127.0.0.1:3000");
  const schema = jobs.e2e.steps.find(step => step.run?.includes("db/schema.sql"));
  expect(schema?.run).toContain("ON_ERROR_STOP=1");
});

// Run the actual orchestration against doubles. A successful probe must
// never mask a failed test process, and failed probes must not start tests.
test("CLI CI propagates the suite exit code and refuses an unhealthy server", () => {
  const root = mkdtempSync(join(tmpdir(), "jjhub-ci-"));
  try {
    const stub = (name: string, body: string) =>
      writeFileSync(join(root, name), "#!/bin/sh\n" + body + "\n", { mode: 0o700 });
    stub("bun", `case "$1" in
  apps/server/src/index.ts) exec /bin/sleep 10 ;;
  run) [ "$2" = "test:e2e" ] || exit 7; echo "suite started"; exit "$RESULT" ;;
  *) exit 8 ;;
esac`);
    stub("curl", 'exit "$PROBE"');
    stub("sleep", "exit 0");
    const run = (probe: string, result: string) =>
      spawnSync("/bin/bash", ["-c", entry!.run!], {
        env: { PATH: root, API_URL: entry!.env!.API_URL, PROBE: probe, RESULT: result },
        encoding: "utf8",
        timeout: 5000,
      });
    expect(run("0", "0").status).toBe(0);
    const failed = run("0", "42");
    expect(failed.stdout).toContain("suite started");
    expect(failed.status).toBe(42);
    const unhealthy = run("1", "0");
    expect(unhealthy.status).toBe(1);
    expect(unhealthy.stdout).not.toContain("suite started");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
