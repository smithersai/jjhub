import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCli } from "../e2e/cli/helpers";

// Exercise the same subprocess boundary as the CLI without starting a server.
// Report only comparisons against synthetic values, never credentials.
const fixture = `
import { dirname, join } from "node:path";
const env = process.env;
const file = Bun.file(join(env.XDG_CONFIG_HOME, "jjhub", "config.toon"));
const config = Bun.YAML.parse(await file.text());
const args = process.argv.slice(2);
const bare = args.includes("health");
const expected = bare ? ["--format", "json", "health"] : ["-R", "test/example", "--format", "json", "api", "/api/health"];
const ok =
  config.api_url === "http://127.0.0.1:41234" &&
  !("token" in config) &&
  env.JJHUB_TOKEN === (bare ? "synthetic" : "") &&
  env.JJHUB_DISABLE_SYSTEM_KEYRING === "1" &&
  [env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.XDG_STATE_HOME].every(path => dirname(path) === env.HOME) &&
  JSON.stringify(args) === JSON.stringify(expected);
if (!ok) process.exit(2);
console.log(env.HOME);
if (!bare) process.exitCode = 1;
`;

test("E2E commands isolate client state and preserve explicit JSON, repo and token options", async () => {
  const root = mkdtempSync(join(tmpdir(), "jjhub-cli-fixture-"));
  try {
    const entry = join(root, "fixture.ts");
    writeFileSync(entry, fixture);
    const run = createCli([process.execPath, entry], "http://127.0.0.1:41234", "synthetic");
    const [success, failure] = await Promise.all([
      run(["health"], { json: true }),
      run(["api", "/api/health"], { repo: "test/example", json: true, token: "" }),
    ]);
    expect(success.exitCode).toBe(0);
    expect(failure.exitCode).toBe(1);
    const homes = [success.stdout.trim(), failure.stdout.trim()];
    expect(new Set(homes).size).toBe(2);
    for (const home of homes) {
      expect(home).toBeTruthy();
      expect(existsSync(home)).toBe(false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
