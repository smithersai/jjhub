import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withSandbox } from "../../tests/cli/helpers";

const testIfUnix = process.platform === "win32" ? test.skip : test;

// The CLI runs under an absolute Bun path. Only the spawned TUI uses this shim.
function runWithTui(script: string) {
  return withSandbox("jjhub-tui-", async (sandbox) => {
    writeFileSync(join(sandbox.root, "bun"), `#!/bin/sh\n${script}\n`, {
      mode: 0o755,
    });
    return runCli(["tui"], { env: sandbox.env({ PATH: sandbox.root }) });
  });
}

testIfUnix("tui fails when the child is terminated by a signal", async () => {
  const result = await runWithTui("kill -TERM $$");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("SIGTERM");
});

testIfUnix("tui reports a nonzero exit code", async () => {
  const result = await runWithTui("exit 7");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("TUI exited with code 7");
});

testIfUnix("tui succeeds on a clean exit", async () => {
  const result = await runWithTui("exit 0");
  expect(result.exitCode).toBe(0);
});
