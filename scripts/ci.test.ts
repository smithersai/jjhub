import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import pkg from "../package.json";

interface Step {
  id?: string;
  if?: string;
  "continue-on-error"?: boolean | string;
  run?: string;
  env?: Record<string, string>;
}

const workflow = readFileSync(new URL("../.github/workflows/e2e.yml", import.meta.url), "utf8");
const { jobs } = Bun.YAML.parse(workflow) as { jobs: { e2e: { steps: Step[] } } };
const entry = jobs.e2e.steps.find(step => step.run?.includes("bun run test:e2e"));

test("CLI CI uses the local suite and fails on the first SQL error", () => {
  expect(pkg.scripts["test:e2e"]).toBe("bun test --preload ./e2e/cli/pace.ts e2e/cli/");
  expect(entry?.env?.API_URL).toBe("http://127.0.0.1:3000");
  const schema = jobs.e2e.steps.find(step => step.run?.includes("db/schema.sql"));
  const clients = jobs.e2e.steps.findIndex(step => step.run === "bun run check:db");
  expect(clients).toBeGreaterThanOrEqual(0);
  expect(clients).toBeLessThan(jobs.e2e.steps.indexOf(schema!));
  expect(schema?.run).toContain("ON_ERROR_STOP=1");
  expect(schema?.run).toContain("-f db/schema.sql -f e2e/cli/fixtures.sql");
  const identities = jobs.e2e.steps.find(step => step.run?.includes("GITHUB_ENV"));
  expect(identities?.run).toContain("JJHUB_WRITE_TOKEN JJHUB_READ_TOKEN JJHUB_NON_ADMIN_WRITE_TOKEN");
  expect(identities?.run).toContain("JJHUB_REPO_HOST_AUTH_TOKEN=$repo_host_token");
  expect(jobs.e2e.steps.indexOf(identities!)).toBeLessThan(jobs.e2e.steps.indexOf(schema!));
  const queries = jobs.e2e.steps.find(step => step.run?.includes("prepare-sdk-queries.ts"));
  expect(queries?.run).toContain("set -euo pipefail");
  expect(queries?.run).toContain("ON_ERROR_STOP=1");
  expect(jobs.e2e.steps.indexOf(schema!)).toBeLessThan(jobs.e2e.steps.indexOf(queries!));
  const probe = jobs.e2e.steps.findIndex(step => step.run === "bun scripts/check-workspace.ts");
  expect(jobs.e2e.steps.indexOf(queries!)).toBeLessThan(probe);
  expect(probe).toBeLessThan(jobs.e2e.steps.indexOf(entry!));
});

// Run the actual orchestration against doubles. A successful probe must
// never mask a failed test process, and failed probes must not start tests.
test("CLI CI propagates the suite exit code and refuses an unhealthy server", () => {
  // Bash functions keep the real polling loop cheap without launching a
  // separate shell script for every curl and sleep call.
  const doubles = `
    openssl() { printf 'disposable-key'; }
    bun() {
      case "$1" in
        apps/server/src/index.ts) exec /bin/sleep 10 ;;
        run) [ "$2" = "test:e2e" ] || exit 7; echo "suite started"; return "$RESULT" ;;
        *) exit 8 ;;
      esac
    }
    curl() {
      case " $* " in
        *" --max-time 2 "*" $API_URL/readyz ") echo "$PROBE"; return "$CURL_EXIT" ;;
        *) return 9 ;;
      esac
    }
    sleep() { :; }
  `;
  const run = (probe: string, result: string, curlExit = "0") =>
    spawnSync("/bin/bash", ["-c", doubles + entry!.run!], {
      env: { PATH: "/dev/null", API_URL: entry!.env!.API_URL, PROBE: probe, RESULT: result, CURL_EXIT: curlExit },
      encoding: "utf8",
      timeout: 5000,
    });
  expect(run("200", "0").status).toBe(0);
  expect(entry?.["continue-on-error"] ?? false).toBe(false);
  const failed = run("200", "42");
  expect(failed.stdout).toContain("suite started");
  expect(failed.status).toBe(42);
  for (const unhealthy of [run("503", "0"), run("302", "0"), run("200", "0", "28")]) {
    expect(unhealthy.status).toBe(1);
    expect(unhealthy.stdout).toContain("did not become ready");
    expect(unhealthy.stdout).toContain("after 30 probes");
    expect(unhealthy.stdout).not.toContain("suite started");
  }
});

test("CLI CI checks for leaks after a failed suite and propagates Docker errors", () => {
  const image = jobs.e2e.steps.find(step => step.run?.includes("docker build --target workspace-ssh"));
  const cleanup = jobs.e2e.steps.find(step => step.run?.includes("docker ps -aq"));
  expect(image?.id).toBe("workspace_image");
  expect(cleanup?.if).toBe("${{ always() && steps.workspace_image.outcome == 'success' }}");
  expect(cleanup?.["continue-on-error"] ?? false).toBe(false);

  // Execute the checked-in shell with only an image-scoped Docker double.
  const docker = `
    docker() {
      [[ "$*" == "ps -aq --filter label=tech.jjhub.workspace=true --filter ancestor=$JJHUB_WORKSPACE_IMAGE_ID" ]] || return 91
      printf '%s' "$REMAINING"
      return "$RESULT"
    }
  `;
  const run = (remaining: string, result = "0") =>
    spawnSync("/bin/bash", ["-c", docker + cleanup!.run!], {
      env: { PATH: "/dev/null", JJHUB_WORKSPACE_IMAGE_ID: "sha256:fixture", REMAINING: remaining, RESULT: result },
      encoding: "utf8",
      timeout: 5000,
    });
  expect(run("").status).toBe(0);
  const leaked = run("abc123\ndef456\n");
  expect(leaked.status).toBe(1);
  expect(leaked.stdout).toContain("::error::Workspace containers remain");
  expect(leaked.stdout).toContain("abc123\ndef456");
  expect(run("", "42").status).toBe(42);
});
