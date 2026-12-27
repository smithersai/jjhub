import { expect, test } from "bun:test";
import { EditorAPIClient, getPendingSyncCount, pollSyncStatus } from "../src/index.ts";

const url = "http://localhost:3000";
const status = { sync_status: "online", last_sync_at: null, pending_count: 2, error: null };
const expected = { status: "online", last_sync_at: null, pending_count: 2 };

test("joins a daemon path prefix once and preserves repository and query boundaries", async () => {
  const requests = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const received = new URL(request.url);
      requests.push([received.pathname, received.searchParams.get("q")]);
      return Response.json([]);
    },
  });
  try {
    for (const suffix of ["", "/", "///"]) {
      const client = new EditorAPIClient({
        baseUrl: server.url.origin + "/daemon" + suffix,
        token: "",
        repoContext: { owner: "acme/team", repo: "next.js" },
      });
      await client.listIssues({ query: "bug & label=ü+#1" });
    }
    expect(requests).toEqual(Array(3).fill(["/daemon/api/repos/acme%2Fteam/next.js/issues", "bug & label=ü+#1"]));
  } finally {
    server.stop(true);
  }
});

test("uses the daemon status endpoint after a queue flush", async () => {
  const calls = [];
  const client = new EditorAPIClient({
    baseUrl: url,
    token: "",
    repoContext: { owner: "a", repo: "next.js" },
    fetch: async (input, init) => {
      calls.push([init.method ?? "GET", input]);
      return Response.json(init.method === "POST" ? { total: 1, synced: 1, conflicts: 0, failed: 0 } : status);
    },
  });
  expect(await client.forceSyncNow()).toEqual(expected);
  expect(calls).toEqual([["POST", url + "/api/daemon/sync"], ["GET", url + "/api/daemon/status"]]);
});

test("keeps daemon errors and rejects failed flushes without a second request", async () => {
  const methods = [];
  const client = new EditorAPIClient({
    baseUrl: url,
    token: "",
    repoContext: { owner: "a", repo: "next.js" },
    fetch: async (_, init) => {
      methods.push(init.method ?? "GET");
      if (init.method === "POST") return new Response("No remote configured", { status: 400 });
      return Response.json({ ...status, sync_status: "error", error: "Unavailable" });
    },
  });
  expect(await client.getSyncStatus()).toEqual({ ...expected, status: "error", error_message: "Unavailable" });
  await expect(client.forceSyncNow()).rejects.toThrow(/400.*No remote configured/);
  expect(methods).toEqual(["GET", "POST"]);
});

test("throwing listeners do not cause false offline reports or block later polls", async () => {
  const original = globalThis.fetch;
  const oldError = console.error;
  const seen = [];
  const calls = [];
  let stop;
  try {
    globalThis.fetch = async (input) => {
      calls.push(input);
      return Response.json(status);
    };
    console.error = () => {};
    await new Promise((resolve) => {
      stop = pollSyncStatus(url, (info) => {
        seen.push(info);
        if (seen.length === 1) throw new Error("listener failed");
        stop();
        resolve();
      }, 1);
    });
    expect(seen).toEqual([expected, expected]);
    expect(await getPendingSyncCount(url)).toBe(2);
    expect(calls).toEqual(Array(3).fill(url + "/api/daemon/status"));
  } finally {
    stop?.();
    globalThis.fetch = original;
    console.error = oldError;
  }
});
