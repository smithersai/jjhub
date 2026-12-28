import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const entry = join(root, "src/bun/index.ts");

test("the main process bundles with everything it imports", async () => {
  const built = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    external: ["electrobun/bun", "cpu-features"],
    throw: false,
  });
  expect(built.logs.map(String)).toEqual([]);
  expect(built.success).toBe(true);
}, 60_000);

// Only the native layer is replaced. The daemon, its database and its port are real.
test("the app starts a working daemon, opens it in the window and stops it on a signal", async () => {
  const data = mkdtempSync(join(tmpdir(), "jjhub-desktop-"));
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));

  const app = Bun.spawn([process.execPath, "--preload", join(import.meta.dir, "native-stub.ts"), entry], {
    // Like an app opened from the Finder: the working directory isn't its own.
    cwd: tmpdir(),
    env: {
      ...process.env,
      APP_DATA: data,
      JJHUB_DATA_DIR: undefined,
      JJHUB_PORT: String(port),
      JJHUB_SSH_ENABLED: "false",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = Promise.all([new Response(app.stdout).text(), new Response(app.stderr).text()]);
  try {
    const get = async (path: string) => {
      try {
        return (await fetch(`http://127.0.0.1:${port}${path}`)).status;
      } catch {
        return 0;
      }
    };
    const deadline = Date.now() + 30_000;
    while ((await get("/readyz")) !== 200 && app.exitCode === null && Date.now() < deadline) await Bun.sleep(100);
    expect(await get("/readyz")).toBe(200);
    // Not 500: the new database has its tables.
    expect(await get("/api/users/nobody")).toBe(404);
    app.kill("SIGTERM");
    expect(await app.exited).toBe(0);
    const [stdout] = await output;
    expect(stdout).toContain("window opens views://mainview/index.html");
    expect(stdout).toContain(`window opens http://localhost:${port}`);
  } catch (error) {
    app.kill("SIGKILL");
    throw new Error(`${error}\n${(await output).join("\n").slice(-4000)}`);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}, 60_000);
