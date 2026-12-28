import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// Use a fresh module graph. A slow or unavailable local coding runtime must
// not affect commands that only read CLI metadata or call the server.
test("CLI metadata is available without loading the local coding runtime", () => {
  const probe = String.raw`
    Bun.plugin({
      name: "reject-agent-runtime",
      setup(build) {
        build.onLoad({ filter: /[\\/]agent[\\/]runtime\.ts$/ }, () => {
          throw new Error("Unexpected agent runtime import");
        });
      },
    });
    process.argv = [process.execPath, "jjhub", "--version"];
    await import("./apps/cli/src/main.ts");
  `;
  const result = spawnSync(process.execPath, ["-e", probe], {
    cwd: resolve(import.meta.dir, ".."),
    env: { PATH: process.env.PATH, NO_COLOR: "1", JJHUB_DISABLE_SYSTEM_KEYRING: "1" },
    encoding: "utf8",
    timeout: 4000,
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
});
