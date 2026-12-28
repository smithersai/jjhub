import { expect, test } from "bun:test";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  BUN_BIN,
  JJHUB_BIN,
  JJHUB_ENTRY,
  readExistingConfigText,
  runCli,
  withSandbox,
  writeConfig,
  type Sandbox,
} from "./helpers";

async function freePort(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return String(port);
}

/** The status of a GET, or 0 when nothing accepts the connection. */
async function get(url: string): Promise<number> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(5_000) })).status;
  } catch {
    return 0;
  }
}

async function waitUntilReady(origin: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while ((await get(`${origin}/readyz`)) !== 200) {
    if (Date.now() >= deadline) throw new Error(`nothing became ready on ${origin}`);
    await Bun.sleep(100);
  }
}

const environment = async (sandbox: Sandbox) =>
  sandbox.env({ XDG_STATE_HOME: join(sandbox.root, "state"), JJHUB_SSH_PORT: await freePort() });

test("a started daemon serves its own database on loopback, answers the daemon commands and stops cleanly", async () => {
  await withSandbox("jjhub-daemon-", async (sandbox) => {
    // The configured server must never hear from a command about the local daemon.
    const remote: string[] = [];
    using cloud = Bun.serve({
      port: 0,
      fetch: (request) => {
        remote.push(new URL(request.url).pathname);
        return new Response(null, { status: 500 });
      },
    });
    // The server that `daemon connect` names. It checks this one's health first.
    using other = Bun.serve({
      port: 0,
      fetch: (request) => new Response(null, { status: new URL(request.url).pathname === "/api/health" ? 200 : 404 }),
    });
    writeConfig(sandbox.cfgHome, cloud.url.origin);
    expect(readExistingConfigText(sandbox.cfgHome)).toContain(cloud.url.origin);

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const options = { cwd: sandbox.root, env: await environment(sandbox) };
    const daemon = (...args: string[]) => runCli(["daemon", ...args], options);
    // The path has two missing directories. PGLite creates only the last one.
    const start = () => daemon("start", "--port", port, "--data-dir", join(sandbox.root, "new", "data"));
    try {
      const started = await start();
      expect(started.stderr).toBe("");
      expect(started.stdout).toContain(origin);
      await waitUntilReady(origin);
      expect((await start()).stdout).toContain("already_running");
      // 404 needs a query against the users table. Without a schema it is 500.
      expect(await get(`${origin}/api/users/nobody`)).toBe(404);

      const outside = Object.values(networkInterfaces()).flat()
        .filter((address) => address?.family === "IPv4" && !address.internal);
      for (const address of outside) {
        expect(await get(`http://${address!.address}:${port}/readyz`)).toBe(0);
      }
      const log = await Bun.file(join(sandbox.root, "state", "jjhub", "daemon.log")).text();
      expect(log).toContain(`SSH server listening on 127.0.0.1:${options.env.JJHUB_SSH_PORT}`);

      expect((await daemon("status")).stdout).toContain(`Port: ${port}`);
      expect((await daemon("connect", other.url.origin)).stdout).toContain(`Connected to ${other.url.origin}`);
      expect((await daemon("disconnect")).stdout).toContain("Disconnected from remote");

      const stopped = await daemon("stop");
      expect(stopped.stdout).toContain("Daemon stopped");
      expect(await get(`${origin}/readyz`)).toBe(0);
      expect((await daemon("status")).stdout).toContain("Daemon is not running");

      // The second start finds the tables and keeps them.
      await start();
      await waitUntilReady(origin);
      expect(await get(`${origin}/api/users/nobody`)).toBe(404);
      expect(remote).toEqual([]);
    } finally {
      await daemon("stop");
    }
  });
}, 120_000);

test("serve listens where it says, and a second one on the same port fails", async () => {
  await withSandbox("jjhub-serve-", async (sandbox) => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const args = ["serve", "--host", "127.0.0.1", "--port", port];
    const env = {
      ...process.env,
      ...(await environment(sandbox)),
      JJHUB_DATA_DIR: join(sandbox.root, "data"),
      JJHUB_DB_MODE: "pglite",
    };
    const server = Bun.spawn([...(JJHUB_BIN ? [JJHUB_BIN] : [BUN_BIN, JJHUB_ENTRY]), ...args], {
      cwd: sandbox.root,
      env,
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      await waitUntilReady(origin);
      const second = await runCli(args, {
        cwd: sandbox.root,
        env: { ...env, JJHUB_DATA_DIR: join(sandbox.root, "second"), JJHUB_SSH_PORT: await freePort() },
      });
      expect(second.exitCode).not.toBe(0);
      expect(second.exitCode).not.toBe(124);
      expect(second.stdout + second.stderr).toContain(port);
      expect(await get(`${origin}/readyz`)).toBe(200);
    } finally {
      server.kill("SIGTERM");
    }
    expect(await server.exited).toBe(0);
    expect(await new Response(server.stdout).text()).toContain(`running at ${origin}`);
  });
}, 120_000);
