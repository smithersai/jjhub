import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stopDaemon, waitForDaemon } from "../src/daemon.ts";

// Use an isolated home before Bun caches homedir(). Never start a real CLI.
function launch(config = "", envUrl = "", options = {}) {
  const home = mkdtempSync(join(tmpdir(), "jjhub-launch-"));
  try {
    mkdirSync(join(home, ".jjhub"));
    writeFileSync(join(home, ".jjhub", "config.toml"), config);
    const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
    const script = `
      import { getDaemonUrl, startDaemon } from ${JSON.stringify(entry)};
      Bun.spawn = args => args;
      console.log(JSON.stringify([getDaemonUrl(), startDaemon(${JSON.stringify(options)})]));
    `;
    const result = spawnSync(process.execPath, ["-e", script], {
      cwd: home,
      env: { ...process.env, HOME: home, USERPROFILE: home, JJHUB_DAEMON_URL: envUrl },
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const start = ["jjhub", "daemon", "start"];
test("client and CLI default to the same port", () => {
  expect(launch()).toEqual(["http://127.0.0.1:3000", start]);
});

test("local overrides agree and explicit port takes precedence", () => {
  const config = "[daemon]\nport = 4321";
  expect(launch(config)).toEqual(["http://127.0.0.1:4321", [...start, "--port", "4321"]]);
  expect(launch("[daemon]\nport = 80")[1]).toEqual([...start, "--port", "80"]);
  const withUrl = config + '\nurl = "http://localhost:4444"';
  expect(launch(withUrl)).toEqual(["http://localhost:4444", [...start, "--port", "4444"]]);
  const envUrl = "http://localhost:5555";
  expect(launch(withUrl, envUrl)).toEqual([envUrl, [...start, "--port", "5555"]]);
  expect(launch(config, envUrl, { port: 1234 })[1]).toEqual([...start, "--port", "1234"]);
  expect(launch("", "http://remote.example:9000")[1]).toEqual(start);
  expect(launch("", "https://localhost:9000")[1]).toEqual(start);
});

test("stop reports the CLI failure and diagnostic", async () => {
  const spawn = Bun.spawn;
  try {
    Bun.spawn = () => ({ exited: Promise.resolve(1), stderr: new Response("could not stop\n").body });
    await expect(stopDaemon()).rejects.toThrow(/1.*could not stop/);
    Bun.spawn = () => ({ exited: Promise.resolve(0), stderr: new Response("").body });
    await stopDaemon();
  } finally {
    Bun.spawn = spawn;
  }
});

test("readiness waits for a healthy response", async () => {
  const original = globalThis.fetch;
  const replies = [{ status: "error" }, {}, { status: "ok" }];
  try {
    globalThis.fetch = async () => Response.json(replies.shift());
    expect(await waitForDaemon("http://localhost:3000", 1000, 1)).toEqual({ status: "ok" });
  } finally {
    globalThis.fetch = original;
  }
});
