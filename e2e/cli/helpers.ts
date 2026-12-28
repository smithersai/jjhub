import { commandBudget } from "./budget";
import { expect } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// CLI binary — either compiled binary or bun-run entry point
export const JJHUB_BIN = process.env.JJHUB_BIN;
export const JJHUB_ENTRY = process.env.JJHUB_ENTRY ?? join(import.meta.dir, "../../apps/cli/src/main.ts");
export const BUN = Bun.which("bun") ?? process.execPath;

// Server config
export const API_URL = process.env.API_URL ?? "http://localhost:3000";
export const WRITE_TOKEN = process.env.JJHUB_WRITE_TOKEN ?? "jjhub_deadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
export const READ_TOKEN = process.env.JJHUB_READ_TOKEN ?? "jjhub_feedfacefeedfacefeedfacefeedfacefeedface";
export const OWNER = process.env.JJHUB_E2E_OWNER ?? "alice";
export const ORG = process.env.JJHUB_E2E_ORG ?? "acme";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface CliOptions {
  token?: string;
  repo?: string;
  json?: boolean;
  stdin?: string;
}

export function createCli(command: string[], apiUrl: string, defaultToken: string) {
  return async (args: string[], opts: CliOptions = {}): Promise<CommandResult> => {
    commandBudget.start(performance.now());
    const cmd = [...command];
    // Bare --json can consume the command name as a field selector.
    if (opts.json) cmd.push("--format", "json");
    cmd.push(...args);
    // Incur parses the repository on the selected command, not at the root.
    if (opts.repo) cmd.push("-R", opts.repo);

    const home = mkdtempSync(join(tmpdir(), "jjhub-e2e-"));
    try {
      // The CLI reads api_url from config.toon. Give each command its own
      // settings so a login, logout or config change cannot affect another test.
      const configHome = join(home, "config");
      mkdirSync(join(configHome, "jjhub"), { recursive: true });
      writeFileSync(join(configHome, "jjhub", "config.toon"), JSON.stringify({ api_url: apiUrl }));

      const proc = Bun.spawn(cmd, {
        stdin: opts.stdin === undefined ? "ignore" : new Blob([opts.stdin]),
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: process.env.PATH,
          HOME: home,
          XDG_CONFIG_HOME: configHome,
          XDG_CACHE_HOME: join(home, "cache"),
          XDG_STATE_HOME: join(home, "state"),
          JJHUB_DISABLE_SYSTEM_KEYRING: "1",
          JJHUB_API_URL: apiUrl,
          JJHUB_TOKEN: opts.token ?? defaultToken,
          NO_COLOR: "1",
        },
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode, stdout, stderr };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };
}

export const cli = createCli(JJHUB_BIN ? [JJHUB_BIN] : [BUN, JJHUB_ENTRY], API_URL, WRITE_TOKEN);

export function jsonParse<T = unknown>(result: CommandResult): T {
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout) as T;
}

export function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now()}`;
}
