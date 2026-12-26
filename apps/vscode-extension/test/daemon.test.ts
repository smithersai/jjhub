import { afterEach, expect, mock, test } from "bun:test";
import type { TerminalOptions } from "vscode";

let daemonUrl: string | undefined;
const terminals: TerminalOptions[] = [];

mock.module("vscode", () => ({
  EventEmitter: class {
    fire() {}
    dispose() {}
  },
  workspace: {
    getConfiguration: () => ({
      get: (key: string, fallback: unknown) =>
        key === "daemonUrl" ? daemonUrl ?? fallback : fallback,
    }),
  },
  window: {
    createTerminal: (options: TerminalOptions) => {
      terminals.push(options);
      return {};
    },
    showInformationMessage() {},
    showWarningMessage() {},
  },
}));

const { JJHubApiClient } = await import("../src/api");
const { DaemonManager } = await import("../src/daemon");

afterEach(() => {
  daemonUrl = undefined;
  terminals.length = 0;
});

for (const [path, url, port] of [
  ["C:\\Program Files\\JJHub\\jjhub.exe", undefined, "4000"],
  ["/Users/Ada Lovelace/bin/jjhub", "http://127.0.0.1:4567", "4567"],
] as const) {
  test(`launches ${path} as one executable on the configured port`, async () => {
    daemonUrl = url;
    const api = new JJHubApiClient();
    api.healthCheck = async () => terminals.length > 0;
    const daemon = new DaemonManager(api);
    Object.assign(daemon, { findBinary: async () => path });

    await daemon.autoStart();

    expect(terminals).toHaveLength(1);
    expect(terminals[0]).toMatchObject({
      shellPath: path,
      shellArgs: ["daemon", "start", "--port", port],
      hideFromUser: true,
    });
    expect(daemon.getStatus()).toBe("running");
    daemon.dispose();
  });
}

for (const path of ["/api/health", "/api/v1/health"]) {
  test(`detects an existing daemon on ${path} without starting another`, async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req) => new URL(req.url).pathname === path
        ? Response.json({ status: "ok" })
        : new Response(null, { status: 404 }),
    });
    daemonUrl = server.url.origin;
    const daemon = new DaemonManager(new JJHubApiClient());
    Object.assign(daemon, { findBinary: async () => null });
    try {
      await daemon.autoStart();
      expect(daemon.getStatus()).toBe("running");
      expect(terminals).toHaveLength(0);
    } finally {
      daemon.dispose();
      server.stop(true);
    }
  });
}
