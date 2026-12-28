import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { stopSyncMonitor } from "../src/sync-status";

const DAEMON_URL = "http://localhost:4000";
const LOADING_URL = "views://mainview/index.html";

const windows: FakeWindow[] = [];
const trays: FakeTray[] = [];
const dialogs: Array<Record<string, unknown>> = [];
const requests: string[] = [];
const exits: unknown[] = [];
let starts = 0;
let launches = 0;
let boot = Promise.withResolvers<{ stop: () => Promise<void> }>();
let restore = () => {};

class FakeWindow {
  urls: string[] = [];
  webview = {
    loadURL: (url: string) => {
      this.urls.push(url);
    },
  };
  constructor(options: { url: string }) {
    this.urls.push(options.url);
    windows.push(this);
  }
  show() {}
}

class FakeTray {
  handler: (event: unknown) => void = () => {};
  constructor() {
    trays.push(this);
  }
  on(_name: string, handler: (event: unknown) => void) {
    this.handler = handler;
  }
  click(action: string) {
    this.handler({ data: { action } });
  }
  setTitle() {}
  setMenu() {}
  remove() {}
}

mock.module("electrobun/bun", () => ({
  BrowserWindow: FakeWindow,
  Tray: FakeTray,
  Utils: {
    showMessageBox: async (options: Record<string, unknown>) => {
      dialogs.push(options);
      return { response: 0 };
    },
  },
}));
mock.module("@jjhub/ui-core/api/transport", () => ({
  configureTransport: () => {},
}));
mock.module("@jjhub/server", () => ({
  start: () => {
    starts++;
    return boot.promise;
  },
}));

beforeEach(() => {
  for (const list of [windows, trays, dialogs, requests, exits]) list.length = 0;
  starts = 0;
  boot = Promise.withResolvers();
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
    requests.push(url);
    return Response.json({ sync_status: "online", pending_count: 0 });
  }) as unknown as typeof fetch);
  const exitSpy = spyOn(process, "exit").mockImplementation(((code: unknown) => {
    exits.push(code);
  }) as unknown as typeof process.exit);
  restore = () => {
    fetchSpy.mockRestore();
    exitSpy.mockRestore();
  };
});

afterEach(() => {
  stopSyncMonitor();
  restore();
});

async function waitFor(ready: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error("app did not update");
    await Bun.sleep(5);
  }
}

// The query string gives each test a fresh copy of the main process module.
async function launch() {
  await import(`../src/bun/index.ts?launch=${++launches}`);
  await waitFor(() => starts === 1);
}

test("boot shows the loading view, then opens the daemon in the same window", async () => {
  await launch();
  trays[0].click("open");
  expect(windows.map((w) => w.urls)).toEqual([[LOADING_URL]]);

  const before = requests.length;
  boot.resolve({ stop: async () => {} });
  await waitFor(() => requests.length > before);
  await waitFor(() => windows[0].urls.length === 2);
  expect(windows.map((w) => w.urls)).toEqual([[LOADING_URL, DAEMON_URL]]);
});

test("a page chosen from the tray during boot opens when the daemon is ready", async () => {
  await launch();
  trays[0].click("preferences");
  expect(windows.map((w) => w.urls)).toEqual([[LOADING_URL]]);

  boot.resolve({ stop: async () => {} });
  await waitFor(() => windows[0].urls.length === 2);
  expect(windows.map((w) => w.urls)).toEqual([[LOADING_URL, `${DAEMON_URL}/settings`]]);
});

test("a failed daemon start shows an error and never opens the daemon URL", async () => {
  await launch();
  boot.reject(new Error("PGLite failed"));
  await waitFor(() => dialogs.length === 1 && exits.length === 1);
  expect(dialogs[0]).toMatchObject({ type: "error", detail: "PGLite failed" });
  expect(exits).toEqual([1]);
  expect(windows.map((w) => w.urls)).toEqual([[LOADING_URL]]);
  expect(requests).toEqual([]);
});
