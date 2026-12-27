import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { JJStatus } from "../src/scm/jj";
import type { ExtensionContext, WorkspaceFolder } from "vscode";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resetStub, state, Uri } from "./vscode-stub";

const { JJHubApiClient } = await import("../src/api");
const { DaemonManager } = await import("../src/daemon");
const { activate, deactivate } = await import("../src/extension");
const { detectRepo } = await import("../src/repo");
const { JJCli } = await import("../src/scm/jj");
const { JJScmProvider } = await import("../src/scm/provider");
const { BookmarksTreeProvider } = await import("../src/views/bookmarks");
const { IssuesTreeProvider } = await import("../src/views/issues");
const { LandingsTreeProvider } = await import("../src/views/landings");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jjhub-vscode-"));
const root = "/work/repo";
const change = { id: "", description: "", parentDescription: "", summary: "" };
const calls: string[][] = [];
const cleanups: (() => void)[] = [];

beforeEach(() => {
  Object.assign(change, {
    id: "x",
    description: "",
    parentDescription: "",
    summary: "",
  });
  calls.length = 0;
  // Stand in for the jj binary.
  const cli = JJCli.prototype as unknown as { exec(args: string[]): Promise<string> };
  const exec = spyOn(cli, "exec").mockImplementation(
    async (args: string[]) => {
      calls.push(args);
      if (args[0] === "diff") return change.summary;
      if (args[0] !== "log") return "";
      const parent = args[2] === "@-";
      if (args.at(-1) === "description") {
        return parent ? change.parentDescription : change.description;
      }
      return parent ? "parent" : change.id;
    },
  );
  cleanups.push(() => exec.mockRestore());
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  resetStub();
});

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function start() {
  const context = { subscriptions: [] as { dispose(): void }[], extensionUri: Uri.file("/ext") };
  cleanups.push(() => {
    for (const item of context.subscriptions) item.dispose();
    deactivate();
  });
  // Bound the wait so a blocked activation fails the assertions instead.
  const ready = await Promise.race([
    activate(context as unknown as ExtensionContext).then(() => true),
    Bun.sleep(200).then(() => false),
  ]);
  expect(ready).toBe(true);
  await Bun.sleep(0);
}

async function openScm() {
  const provider = new JJScmProvider(root, {} as ExtensionContext);
  cleanups.push(() => provider.dispose());
  await provider.refresh();
  return provider;
}

async function run(command: string, ...args: unknown[]) {
  await state.commands.get(command)?.(...args);
  await Bun.sleep(0); // let the follow-up refresh finish
}

test("registers commands and views while the missing-CLI warning is open", async () => {
  const manager = DaemonManager.prototype as unknown as {
    findBinary(): Promise<string | null>;
  };
  const spies = [
    spyOn(JJHubApiClient.prototype, "healthCheck").mockResolvedValue(false),
    spyOn(manager, "findBinary").mockResolvedValue(null),
    spyOn(DaemonManager.prototype, "startPolling"),
  ];
  cleanups.push(() => spies.forEach((spy) => spy.mockRestore()));
  state.onWarning = () => new Promise(() => {});

  await start();

  expect(state.commands.has("jjhub.openDashboard")).toBe(true);
  expect(state.views.size).toBe(4);
  expect(spies[2]).toHaveBeenCalledTimes(1);
});

test("deactivation during a health check prevents a late terminal launch", async () => {
  const api = new JJHubApiClient();
  api.healthCheck = async () => false;
  const manager = new DaemonManager(api);
  Object.assign(manager, { findBinary: async () => "/unused" });
  const starting = manager.autoStart();
  manager.dispose();
  await starting;
  expect(state.terminals).toHaveLength(0);
});

test("dashboard follows jjhub.daemonUrl changes", async () => {
  state.config = { autoStartDaemon: false, daemonUrl: "http://localhost:4001" };
  await start();
  cleanups.push(() => state.panels[0]?.dispose());

  for (const url of ["http://localhost:4002", "http://localhost:4003"]) {
    state.config.daemonUrl = url;
    await run("jjhub.openDashboard");
    expect(state.panels).toHaveLength(1);
    expect(state.panels[0].webview.html).toContain(`src="${url}"`);
  }
});

test("description box follows the change but keeps drafts", async () => {
  change.description = "A";
  const provider = await openScm();
  expect(state.scm.inputBox.value).toBe("A");

  Object.assign(change, { id: "y", description: "" });
  await provider.refresh();
  expect(state.scm.inputBox.value).toBe("");

  state.scm.inputBox.value = "draft";
  Object.assign(change, { id: "z", description: "B" });
  await provider.refresh();
  expect(state.scm.inputBox.value).toBe("draft");
});

test("a late refresh cannot overwrite a newer description or a cleared draft", async () => {
  const provider = await openScm();
  const pending = Promise.withResolvers<JJStatus>();
  const status = spyOn(JJCli.prototype, "status").mockImplementationOnce(() => pending.promise);
  cleanups.push(() => status.mockRestore());
  const earlier = provider.refresh();
  change.description = "current";
  await provider.refresh();
  pending.resolve({ changeId: "old", description: "obsolete", files: [] });
  await earlier;
  expect(state.scm.inputBox.value).toBe("current");

  state.scm.inputBox.value = "";
  await provider.refresh();
  expect(state.scm.inputBox.value).toBe("");
});

test("squash picks a message when both changes are described", async () => {
  Object.assign(change, { description: "Current", parentDescription: "Parent" });
  await openScm();
  const squashes = () => calls.filter(([command]) => command === "squash");

  await run("jjhub.scm.squash");
  expect(squashes()).toEqual([]); // cancelled

  state.onQuickPick = (items) => items[0];
  await run("jjhub.scm.squash");
  expect(squashes()).toEqual([["squash", "-m", "Parent\n\nCurrent"]]);

  calls.length = 0;
  change.parentDescription = "";
  await run("jjhub.scm.squash");
  expect(squashes()).toEqual([["squash"]]);
});

for (const [line, from, to] of [
  ["R src/{old.ts => new.ts}", "src/old.ts", "src/new.ts"],
  ["R src/{a => b}/file.ts", "src/a/file.ts", "src/b/file.ts"],
  ["R src/{ => sub}/file.ts", "src/file.ts", "src/sub/file.ts"],
  ["R {old => }/file.ts", "old/file.ts", "file.ts"],
]) {
  test(`parses "${line}"`, async () => {
    change.summary = `${line}\n`;
    expect(await new JJCli(root).diffSummary()).toEqual([
      { status: "renamed", path: to, origPath: from },
    ]);
  });
}

test("diff and revert use root-relative paths in multi-root workspaces", async () => {
  state.workspaceFolders = [
    { name: "repo", uri: Uri.file(root) },
    { name: "other", uri: Uri.file("/work/repo-other") },
  ];
  state.onWarning = () => "Revert";
  change.summary = "R src/{a#b.ts => c#d.ts}\n";
  await openScm();
  const [resource] = state.scm.group.resourceStates;

  await run("jjhub.scm.openFile", resource);
  const [command, base] = state.executed[0] as [string, Uri];
  expect(command).toBe("vscode.diff");
  expect(base.path).toBe("/parent/src/a#b.ts");

  const { provideOriginalResource } = state.scm.quickDiffProvider;
  expect(provideOriginalResource(resource.resourceUri)?.path).toBe("/parent/src/a#b.ts");
  expect(provideOriginalResource(Uri.file("/work/repo-other/a.ts"))).toBeUndefined();

  await run("jjhub.scm.revertFile", resource);
  expect(calls).toContainEqual([
    "restore",
    "--from",
    "@-",
    'file:"src/c#d.ts"',
    'file:"src/a#b.ts"',
  ]);
});

test("copy diffs use the source but reverting leaves that source untouched", async () => {
  state.onWarning = () => "Revert";
  change.summary = "C dir/{source?.ts => copy.ts}\n";
  await openScm();
  const [resource] = state.scm.group.resourceStates;
  const original = state.scm.quickDiffProvider.provideOriginalResource(resource.resourceUri);
  expect(original?.path).toBe("/parent/dir/source?.ts");
  await new JJCli(root).fileShow("parent", "dir/source?.ts");
  expect(calls).toContainEqual(["file", "show", "-r", "parent", 'file:"dir/source?.ts"']);
  await run("jjhub.scm.revertFile", resource);
  expect(calls).toContainEqual(["restore", "--from", "@-", 'file:"dir/copy.ts"']);
});

test("saving workspace files triggers one debounced refresh", async () => {
  await openScm();
  calls.length = 0;
  for (const file of [`${root}/a.ts`, `${root}/b.ts`, "/elsewhere/c.ts"]) {
    for (const listener of state.saveListeners) listener({ uri: Uri.file(file) });
  }
  await Bun.sleep(700);
  expect(calls.filter(([command]) => command === "diff")).toHaveLength(1);
});

const dates = { created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
for (const [name, Provider, item] of [
  [
    "issues",
    IssuesTreeProvider,
    { number: 1, title: "t", state: "open", labels: [], user: { login: "u" }, comments: 0, ...dates },
  ],
  [
    "landing requests",
    LandingsTreeProvider,
    { number: 1, title: "t", status: "open", author: { login: "u" }, change_ids: [], diff_stats: null, ...dates },
  ],
  [
    "bookmarks",
    BookmarksTreeProvider,
    { name: "main", change_id: "c", commit_id: "d", description: "", is_tracking: false },
  ],
] as const) {
  test(`${name} view shows a load error instead of the previous repository`, async () => {
    const folders = ["a", "b"].map((repo) => {
      const dir = path.join(tmp, `${name}-${repo}`);
      fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".git", "config"), `url = https://jjhub.tech/o/${repo}.git\n`);
      return { name: repo, uri: Uri.file(dir) };
    });
    const api = {
      get: async (url: string) =>
        url.includes("/o/a/")
          ? { data: [item] }
          : { error: { status: 500, message: "boom", errors: [] } },
    };
    const provider = new Provider(api as unknown as InstanceType<typeof JJHubApiClient>);

    state.workspaceFolders = [folders[0]];
    expect((await provider.getChildren())[0].label).not.toContain("Failed");

    state.workspaceFolders = [folders[1]];
    const items = await provider.getChildren();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: `Failed to load ${name}`, description: "boom" });
  });
}

test("detects the repository from a linked Git worktree", () => {
  const gitDir = path.join(tmp, "main", ".git");
  const worktreeDir = path.join(gitDir, "worktrees", "wt");
  const worktree = path.join(tmp, "wt");
  fs.mkdirSync(worktreeDir, { recursive: true });
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(gitDir, "config"), "url = https://jjhub.tech/o/a.git\n");
  fs.writeFileSync(path.join(worktreeDir, "commondir"), "../..\n");
  fs.writeFileSync(path.join(worktree, ".git"), `gitdir: ${worktreeDir}\n`);

  const repo = detectRepo({ uri: Uri.file(worktree) } as unknown as WorkspaceFolder);
  expect(repo?.fullName).toBe("o/a");
});
