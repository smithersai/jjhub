import { afterEach, expect, spyOn, test } from "bun:test";
import {
  currentState,
  forceSyncNow,
  startSyncMonitor,
  stopSyncMonitor,
  SyncStatus,
  type SyncState,
} from "../src/sync-status";

let response: Record<string, unknown>;
let syncCode = 200;
const requests: string[] = [];
const changes: SyncState[] = [];

function daemon() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      requests.push(`${req.method} ${path}`);
      if (path === "/api/daemon/status" && req.method === "GET") {
        return Response.json(response);
      }
      if (path === "/api/daemon/sync" && req.method === "POST") {
        return Response.json({}, { status: syncCode });
      }
      return new Response(null, { status: 404 });
    },
  });
}

afterEach(() => {
  stopSyncMonitor();
  requests.length = 0;
  changes.length = 0;
  syncCode = 200;
});

async function waitFor(ready: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error("monitor did not update");
    await Bun.sleep(5);
  }
}

// Start the real monitor for one poll without waiting for another interval.
async function poll(url: string, body: Record<string, unknown>) {
  stopSyncMonitor();
  const before = currentState().lastChecked?.getTime();
  await waitFor(() => Date.now() !== before);
  response = body;
  startSyncMonitor(url, (state) => changes.push(state));
  await waitFor(() => currentState().lastChecked?.getTime() !== before);
}

test("tray snapshots and callback values cannot change the monitor's state", async () => {
  const server = daemon();
  try {
    const repo = { fullName: "owner/repo", lastAccessed: "2026-01-04T00:00:00Z" };
    await poll(server.url.origin, { recentRepos: [repo], pending_count: 7 });
    const checked = currentState().lastChecked!.getTime();
    for (const snapshot of [currentState(), changes.at(-1)!]) {
      snapshot.recentRepos[0]!.fullName = "other/repo";
      snapshot.recentRepos[0]!.lastAccessed.setTime(0);
      snapshot.recentRepos.length = 0;
      snapshot.lastChecked!.setTime(0);
      expect(currentState().lastChecked!.getTime()).toBe(checked);
      expect(currentState().recentRepos).toEqual([{ ...repo, lastAccessed: new Date(repo.lastAccessed) }]);
    }
  } finally {
    server.stop(true);
  }
});

test("invalid daemon status and queue counts do not replace the last valid counts", async () => {
  const server = daemon();
  try {
    const url = server.url.origin;
    await poll(url, { sync_status: "online", pending_count: 4, unreadNotifications: 2 });
    for (const invalid of [
      { sync_status: "unknown" },
      { pending_count: -1 },
      { pending_count: 0.5 },
      { pendingSyncCount: "3" },
      { unreadNotifications: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      await poll(url, invalid);
      expect(currentState()).toMatchObject({
        status: SyncStatus.Error,
        pendingCount: 4,
        unreadNotifications: 2,
        lastError: "Invalid daemon sync status",
      });
    }
    await poll(url, { pendingSyncCount: 0, unreadNotifications: 0 });
    expect(currentState()).toMatchObject({ status: SyncStatus.Online, pendingCount: 0, lastError: null });
  } finally {
    server.stop(true);
  }
});

test("tray reads the daemon's sync status and queue depth", async () => {
  const server = daemon();
  try {
    const url = server.url.origin;
    await poll(url, { sync_status: "offline", pending_count: 3 });
    expect(requests).toEqual(["GET /api/daemon/status"]);
    expect(currentState().status).toBe(SyncStatus.Offline);
    expect(currentState().pendingCount).toBe(3);
    await poll(url, { sync_status: "syncing", pending_count: 0 });
    expect(currentState().status).toBe(SyncStatus.Syncing);
  } finally {
    server.stop(true);
  }
});

test("force sync reports a refused request and refreshes status on success", async () => {
  const server = daemon();
  try {
    await poll(server.url.origin, { sync_status: "online", pending_count: 2 });
    syncCode = 400;
    forceSyncNow();
    await waitFor(() => currentState().status !== SyncStatus.Syncing);
    expect(requests.at(-1)).toBe("POST /api/daemon/sync");
    expect(currentState().status).toBe(SyncStatus.Error);
    expect(currentState().pendingCount).toBe(2);

    syncCode = 200;
    response = { sync_status: "online", pending_count: 0 };
    forceSyncNow();
    await waitFor(() => currentState().status !== SyncStatus.Syncing);
    expect(requests.slice(-2)).toEqual(["POST /api/daemon/sync", "GET /api/daemon/status"]);
    expect(currentState().status).toBe(SyncStatus.Online);
    expect(currentState().pendingCount).toBe(0);
    expect(currentState().lastError).toBeNull();
  } finally {
    server.stop(true);
  }
});

// Hold each request until the test answers it, and expose the poll callback.
function holdRequests() {
  const calls: Array<{
    method: string;
    answer: (body: Record<string, unknown>) => void;
  }> = [];
  let poll = () => {};
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(((
    _url: string,
    init?: RequestInit,
  ) =>
    new Promise<Response>((resolve) => {
      calls.push({
        method: init?.method ?? "GET",
        answer: (body) => resolve(Response.json(body)),
      });
    })) as unknown as typeof fetch);
  const intervalSpy = spyOn(globalThis, "setInterval").mockImplementation(((
    callback: () => void,
  ) => {
    poll = callback;
    return 0;
  }) as unknown as typeof setInterval);
  return {
    calls,
    tick: () => poll(),
    restore() {
      fetchSpy.mockRestore();
      intervalSpy.mockRestore();
    },
  };
}

test("polls cannot replace a force sync in progress", async () => {
  const held = holdRequests();
  try {
    startSyncMonitor("http://daemon.test", () => {});
    forceSyncNow();
    held.calls[0].answer({ sync_status: "online", pending_count: 9 });
    await Bun.sleep(10);
    expect(currentState().status).toBe(SyncStatus.Syncing);

    held.tick();
    forceSyncNow();
    expect(held.calls.map((call) => call.method)).toEqual(["GET", "POST"]);

    held.calls[1].answer({});
    await waitFor(() => held.calls.length === 3);
    held.calls[2].answer({ sync_status: "online", pending_count: 0 });
    await waitFor(() => currentState().status === SyncStatus.Online);
    held.tick();
    expect(held.calls.length).toBe(4);
  } finally {
    held.restore();
  }
});

test("an old poll cannot replace the refreshed queue count", async () => {
  const held = holdRequests();
  try {
    startSyncMonitor("http://daemon.test", () => {});
    forceSyncNow();
    held.calls[1].answer({});
    await waitFor(() => held.calls.length === 3);
    held.calls[2].answer({ sync_status: "online", pending_count: 1 });
    await waitFor(() => currentState().status === SyncStatus.Online);

    held.calls[0].answer({ sync_status: "online", pending_count: 9 });
    await Bun.sleep(10);
    expect(currentState().pendingCount).toBe(1);
  } finally {
    held.restore();
  }
});

test("badge and repository changes update the tray without noisy duplicate polls", async () => {
  const server = daemon();
  try {
    const url = server.url.origin;
    const base = { sync_status: "online", unreadNotifications: 0, recentRepos: [] };
    await poll(url, base);
    changes.length = 0;
    await poll(url, { ...base, unreadNotifications: 4 });
    expect(changes.map((s) => s.unreadNotifications)).toEqual([4]);
    const repo = { fullName: "owner/repo", lastAccessed: "2026-01-04T00:00:00Z" };
    await poll(url, { recentRepos: [repo] });
    expect(changes.at(-1)?.recentRepos[0]?.fullName).toBe(repo.fullName);
    await poll(url, { recentRepos: [repo] });
    await poll(url, { sync_status: "online" });
    expect(changes.length).toBe(2);
    await poll(url, { recentRepos: [{ ...repo, fullName: "owner/other" }] });
    expect(changes.at(-1)?.recentRepos[0]?.fullName).toBe("owner/other");
    await poll(url, base);
    expect(changes.length).toBe(4);
    expect(changes.at(-1)?.recentRepos).toEqual([]);
  } finally {
    server.stop(true);
  }
});
