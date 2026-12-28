import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, test } from "node:test";
import React from "react";
import { render, Text } from "ink";
import { configureApiClient } from "@jjhub/ui-core";
import { App } from "../src/App";
import { useAgentSession, useDiff } from "../src/hooks";
import { ErrorBoundary, List, ScrollView } from "../src/primitives";
import { AgentChat } from "../src/screens/AgentChat";
import { AgentSessionList } from "../src/screens/AgentSessionList";
import { CommandPalette } from "../src/screens/CommandPalette";
import { IssueCreate } from "../src/screens/IssueCreate";
import { LandingDetail } from "../src/screens/LandingDetail";

class FakeStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  write(data: string) {
    this.data = data;
    this.emit("readable");
  }
  read() {
    const data = this.data;
    this.data = null;
    return data;
  }
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
}

class FakeStdout extends EventEmitter {
  columns = 100;
  frame = "";
  write(frame: string) {
    this.frame = frame;
    return true;
  }
}

type Call = { method: string; path: string };
const realFetch = globalThis.fetch;
const unmounts: Array<() => void> = [];
let calls: Call[] = [];
let respond: (call: Call) => Response;

beforeEach(() => {
  calls = [];
  respond = () => new Response("{}", { status: 404 });
  configureApiClient({ baseUrl: "http://tui.test", getToken: () => null });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined;
    const call = {
      method: init?.method ?? request?.method ?? "GET",
      path: new URL(request?.url ?? String(input)).pathname,
    };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  globalThis.fetch = realFetch;
});

const pause = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await pause(20);
  }
  assert.fail(`timed out waiting for ${what}`);
}

function mount(node: React.ReactElement) {
  const stdin = new FakeStdin();
  const stdout = new FakeStdout();
  const app = render(node, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  unmounts.push(app.unmount);
  return {
    rerender: app.rerender,
    frame: () => stdout.frame,
    press: async (keys: string) => {
      await pause();
      stdin.write(keys);
      await pause();
    },
  };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

test("Ctrl+D pages the session list without deleting", async () => {
  respond = ({ method }) =>
    method === "DELETE"
      ? new Response(null, { status: 204 })
      : json([{ id: "session-1", status: "completed", created_at: "2026-01-01T00:00:00Z" }]);
  const ui = mount(<AgentSessionList owner="o" name="r" onNavigate={() => {}} />);
  await waitFor(() => ui.frame().includes("session-"), "sessions");
  await ui.press("\x04");
  assert.equal(calls.some((c) => c.method === "DELETE"), false);
  await ui.press("d");
  assert.equal(calls.some((c) => c.method === "DELETE"), true);
});

test("Ctrl+D does not open the landing diff", async () => {
  const landing = {
    number: 1, title: "Landing title", body: "", state: "open", author: { login: "a" },
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    target_bookmark: "main", conflict_status: "clean", stack_size: 0, change_ids: [],
  };
  respond = ({ path }) => json(path.endsWith("/landings/1") ? landing : []);
  const screens: string[] = [];
  const ui = mount(
    <LandingDetail owner="o" name="r" lrId="1" onNavigate={(s) => screens.push(s)} />,
  );
  await waitFor(() => ui.frame().includes("Landing title"), "landing");
  await ui.press("\x04");
  assert.deepEqual(screens, []);
  await ui.press("d");
  assert.deepEqual(screens, ["diff"]);
});

test("Enter submits a new issue once", async () => {
  respond = () => json({ number: 7 });
  const ui = mount(<IssueCreate owner="o" name="r" onNavigate={() => {}} />);
  await ui.press("A title");
  await ui.press("\r");
  await waitFor(() => calls.length > 0, "the POST");
  await ui.press("\r");
  assert.deepEqual(calls.map((c) => c.method), ["POST"]);
});

test("q leaves agent chat from history but types in the input", async () => {
  const screens: string[] = [];
  const ui = mount(
    <AgentChat owner="o" name="r" mode="new" onNavigate={(s) => screens.push(s)} />,
  );
  await ui.press("q");
  assert.deepEqual(screens, []);
  await ui.press("\x1b");
  await ui.press("q");
  assert.deepEqual(screens, ["__back__"]);
});

test("streamed events survive a split at every byte", async () => {
  const bytes = new TextEncoder().encode('data: {"content":"hé"}\n\ndata: [DONE]\n\n');
  let split = 0;
  respond = ({ path }) => {
    if (!path.endsWith("/stream")) return json({ id: "s1" });
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, split));
          controller.enqueue(bytes.slice(split));
          controller.close();
        },
      }),
    );
  };
  let session!: ReturnType<typeof useAgentSession>;
  function Probe() {
    session = useAgentSession({ owner: "o", repo: "r" });
    return <Text>probe</Text>;
  }
  mount(<Probe />);
  for (split = 1; split < bytes.length; split++) {
    await session.createSession("hello");
    await pause(5);
    assert.equal(session.error, undefined);
    assert.equal(session.messages.at(-1)?.content, "hé", `split at byte ${split}`);
  }
});

test("palette reports commands it cannot run", async () => {
  const repo = { owner: "o", name: "r" };
  const cases = [
    { input: "lr new", repo, message: "not available" },
    { input: "bookmarks", repo, message: "not available" },
    { input: "labels", repo, message: "not available" },
    { input: "milestones", repo, message: "not available" },
    { input: "health", repo, message: "not available" },
    { input: "issues", repo: undefined, message: "needs a repository" },
    { input: "repo solo", repo, message: "Use /repo owner/name" },
  ];
  for (const { input, repo: repoContext, message } of cases) {
    const results: unknown[] = [];
    const ui = mount(
      <CommandPalette
        onExecute={(r) => results.push(r)}
        onCancel={() => {}}
        repoContext={repoContext}
      />,
    );
    await ui.press(input);
    await ui.press("\r");
    assert.deepEqual(results, [], input);
    assert.ok(ui.frame().includes(message), input);
  }
});

test("List keeps a visible selection when items shrink", async () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ key: `k${i}`, label: `item-${i}` }));
  const selected: string[] = [];
  const list = (count: number) => (
    <List items={items.slice(0, count)} onSelect={(item) => selected.push(item.key)} />
  );
  const ui = mount(list(40));
  await ui.press("G");
  ui.rerender(list(3));
  await ui.press("\r");
  assert.ok(ui.frame().includes("item-2"));
  assert.deepEqual(selected, ["k2"]);
});

test("ScrollView reaches the end of one tall child", async () => {
  const body = Array.from({ length: 30 }, (_, i) => `row-${i}.`).join("\n");
  const ui = mount(<ScrollView maxVisible={5}><Text>{body}</Text></ScrollView>);
  await pause();
  assert.ok(ui.frame().includes("row-0."));
  assert.ok(!ui.frame().includes("row-29."));
  await ui.press("G");
  assert.ok(ui.frame().includes("row-29."));
  assert.ok(!ui.frame().includes("row-0."));
});

test("ScrollView with stickToEnd follows new content", async () => {
  const view = (count: number) => (
    <ScrollView maxVisible={16} stickToEnd>
      {Array.from({ length: count }, (_, i) => <Text key={i}>{`msg-${i}.`}</Text>)}
    </ScrollView>
  );
  const ui = mount(view(16));
  ui.rerender(view(17));
  await pause();
  assert.ok(ui.frame().includes("msg-16."));
  await ui.press("k");
  ui.rerender(view(18));
  await pause();
  assert.ok(!ui.frame().includes("msg-17."));
});

test("ErrorBoundary recovers when resetKey changes", async () => {
  const Boom = (): React.ReactElement => {
    throw new Error("boom");
  };
  const ui = mount(<ErrorBoundary resetKey="child"><Boom /></ErrorBoundary>);
  await pause();
  assert.ok(ui.frame().includes("boom"));
  ui.rerender(<ErrorBoundary resetKey="parent"><Text>parent screen</Text></ErrorBoundary>);
  await pause();
  assert.ok(ui.frame().includes("parent screen"));
});

test("N stays in the diff viewer", async () => {
  const ui = mount(<App initialRepo={{ owner: "o", name: "r" }} />);
  await ui.press("x");
  await waitFor(() => !ui.frame().includes("Press any key"), "the splash to close");
  await ui.press("/");
  await ui.press("diff abc");
  await ui.press("\r");
  assert.ok(ui.frame().includes("Diff"));
  await ui.press("N");
  assert.ok(!ui.frame().includes("Notifications"));
});

test("raw diffs keep renamed and binary files", async () => {
  const raw = [
    "diff --git a/old.txt b/new.txt",
    "similarity index 100%",
    "rename from old.txt",
    "rename to new.txt",
    "diff --git a/logo.png b/logo.png",
    "new file mode 100644",
    "Binary files /dev/null and b/logo.png differ",
    "",
  ].join("\n");
  respond = () => new Response(raw, { headers: { "content-type": "text/plain" } });
  let diff!: ReturnType<typeof useDiff>;
  function Probe() {
    diff = useDiff({ owner: "o", repo: "r" }, { type: "change", changeId: "c" });
    return <Text>probe</Text>;
  }
  mount(<Probe />);
  await waitFor(() => !diff.loading, "the diff");
  assert.deepEqual(
    diff.files.map((f) => [f.path, f.oldPath, f.changeType, f.isBinary]),
    [
      ["new.txt", "old.txt", "R", false],
      ["logo.png", undefined, "A", true],
    ],
  );
});
