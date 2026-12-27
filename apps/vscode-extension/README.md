# JJHub for Visual Studio Code

The official JJHub extension for Visual Studio Code. Browse issues, landing requests, and jj bookmarks directly from your editor.

## Connect to the daemon

Open a JJHub repository as the first folder in your workspace. Create Issue
and Sync Now need an owner and repository from that folder's remote.

If a daemon already runs, set `jjhub.daemonUrl` to its address. For example,
`jjhub daemon start` uses `http://127.0.0.1:3000` by default. To let the
extension start the CLI instead, put the `jjhub` executable on the PATH
seen by VS Code and restart the editor. The extension requests the port in
its local daemon URL, which defaults to 4000.

Look for **JJHub: Online** in the status bar. If the CLI is missing, check
`where jjhub` on Windows or `which jjhub` on macOS and Linux. To start
manually with the extension's default port, run `jjhub daemon start --port 4000`.

**Online** confirms the health check. The issue, landing request and bookmark
panels still request `/api/v1/repos/…`. If the server exposes only
`/api/repos/…`, these views can fail even when the daemon is running. A view
that fails to load shows the error instead of a list.

## Features

- **Issues panel** -- View and create issues grouped by state (open / closed).
- **Landing Requests panel** -- Track landing request status with live icons.
- **Bookmarks panel** -- See jj bookmarks with change IDs.
- **Dashboard webview** -- Opens the JJHub web UI inside VSCode.
- **Status bar** -- Daemon sync status and unread notification count.
- **Daemon management** -- Auto-starts the local `jjhub` daemon on activation.

## Source control

The JJ source control view refreshes on saves in the first workspace folder.
The description box follows the current change and preserves unsaved drafts.
If both changes have descriptions, **JJ: Squash** lets you combine them or
choose one. Cancel the picker to leave both changes untouched.

## Commands

| Command                  | Description                           |
| ------------------------ | ------------------------------------- |
| `JJHub: Open Dashboard`  | Open the JJHub dashboard webview      |
| `JJHub: Create Issue`    | Create a new issue via quick input    |
| `JJHub: Search`          | Placeholder that shows “coming soon”  |
| `JJHub: Sync Now`        | Trigger an immediate sync             |
| `JJHub: Open Workspace`  | Open a folder as a JJHub workspace    |

## Configuration

| Setting                  | Default                  | Description                                      |
| ------------------------ | ------------------------ | ------------------------------------------------ |
| `jjhub.daemonUrl`        | `http://localhost:4000`  | URL of the JJHub daemon API                      |
| `jjhub.autoStartDaemon`  | `true`                   | Automatically start the daemon on activation     |
| `jjhub.token`            | `""`                     | Optional JJHub API token                         |

## Development

From the repository root, use Bun to install the workspace and compile the
extension. The tests use a local HTTP fixture and a VS Code API stub.

```bash
bun install --frozen-lockfile --filter ./apps/vscode-extension --filter .
cd apps/vscode-extension
bun run compile
bun test test/daemon.test.ts test/extension.test.ts
```

Open this directory in VS Code and launch an Extension Development Host
to try the compiled `out/extension.js`. Use `bun run watch` while editing.

## Packaging

From `apps/vscode-extension`, build the VSIX and install it with **Extensions:
Install from VSIX**. The package script compiles the extension and omits
workspace dependencies. The extension needs only VS Code and Node built-ins
at runtime.

```bash
bun run package   # produces jjhub-<version>.vsix
```
