# @jjhub/editor-core

This workspace package provides CLI discovery, daemon helpers and an
`EditorAPIClient` for editor integrations. Its entry point is TypeScript.
Use Bun in the workspace or bundle the package for a Node editor host.

## Check for the CLI

```ts
import { findJJHubBinary, getInstallInstructions } from "@jjhub/editor-core";

const binary = findJJHubBinary();
console.log(binary ?? getInstallInstructions());
```

Discovery asks `which jjhub` on macOS and Linux or `where jjhub` on Windows,
then checks common installation directories. The result is a path or
`null`. `isInstalled()` performs the same lookup and returns a boolean.
If the editor misses a CLI your terminal can see, check the editor process's
PATH and restart it after changing the environment.

`startDaemon` and `stopDaemon` use Bun and invoke `jjhub` by name, so the CLI
must be on PATH for those helpers. A Node host can use the discovered path
with its own process launcher. Pass the path and arguments separately.

## Select a repository

The client tries to detect a JJHub remote from the current directory's
`.jj` repository. When the editor runs elsewhere, pass `repoContext` or call
`client.setRepoContext({ owner, repo })` when the active folder changes.

```ts
import { EditorAPIClient } from "@jjhub/editor-core";

const client = new EditorAPIClient({
  baseUrl: "http://127.0.0.1:3000",
  repoContext: { owner: "example", repo: "demo" },
});
```

Without an explicit `baseUrl`, the client checks `JJHUB_DAEMON_URL`, then
`daemon.url`, then `daemon.port` on 127.0.0.1. The default is
`http://127.0.0.1:3000`, matching the CLI. If you use the previous default
port, set `port = 4000` under `[daemon]` in `~/.config/jjhub/config.toml`.

`startDaemon()` passes the configured loopback HTTP port to the CLI unless
you supply a `port` option. The CLI launches the server in the background
by default. `waitForDaemon()` waits for an `ok` health response, and
`stopDaemon()` rejects if the CLI exits with a failure.

`client.forceSyncNow()` flushes the daemon queue and fetches the updated
sync status. Its result has the same fields as `client.getSyncStatus()`.

## Development

From the repository root, run the workspace check and package tests.
The Node tests use native TypeScript support in Node 22.19 or later.

```bash
bun install --frozen-lockfile --filter ./packages/editor-core --filter .
cd packages/editor-core
bun run check
bun test
node --test test/auto-start.test.mjs test/config.test.mjs
```
