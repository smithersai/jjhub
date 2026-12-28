# @jjhub/desktop

Native desktop application for JJHub, built with [ElectroBun](https://electrobun.dev). Bundles the JJHub daemon and web UI into a single native app with system tray integration.

## What it does

- Starts the JJHub daemon in-process using PGLite (embedded Postgres)
- Opens a native webview window pointing at the daemon's web UI
- Provides a system tray icon with sync status, force-sync, and quick access

No Chromium bundle -- uses the system webview for a ~14MB app size.

## Prerequisites

- [Bun](https://bun.sh) installed
- Platform build tools:
  - **macOS**: Xcode command line tools + cmake
  - **Windows**: Visual Studio Build Tools + cmake
  - **Linux**: build-essential, cmake, webkit2gtk, GTK3

## Development

```bash
# From the repo root, install dependencies
bun install --frozen-lockfile

# Run in dev mode with hot reload
cd apps/desktop
bun run dev
```

## Build

```bash
# Production build
bun run build

# Canary build
bun run build:canary
```

Output is a self-contained native app bundle:
- **macOS**: `JJHub.app`
- **Windows**: `JJHub.exe` installer
- **Linux**: AppImage or deb

## Architecture

```
apps/desktop/
  src/
    bun/
      index.ts          -- Main process: starts daemon, creates window + tray
    sync-status.ts      -- Sync state monitor (online/offline/syncing/error)
    mainview/
      index.html        -- Loading screen (shown briefly during boot)
      index.css
      index.ts
  assets/               -- App icons and tray icons
  electrobun.config.ts  -- ElectroBun build configuration
```

The main process (`src/bun/index.ts`) does four things on startup:

1. Sets `JJHUB_DB_MODE=pglite` and `JJHUB_PORT=4000`
2. Opens a `BrowserWindow` on the bundled loading screen
3. Dynamically imports `@jjhub/server` to boot the Hono-based daemon
4. Points the window at `http://localhost:4000` and starts the sync monitor

If the daemon fails to start, the app shows an error dialog and exits. Pages
chosen from the tray during boot open once the daemon is ready.

## Check the sync menu

From the repository root, run `bun test apps/desktop/test`. The tests use
loopback or stubbed requests and a stubbed native layer, so they never open a
window or connect to a remote repository.

Every ten seconds the monitor reads `sync_status` and `pending_count` from
[`GET /api/daemon/status`](../server/src/routes/daemon.ts). A reachable daemon
can still report an offline remote. If a daemon also supplies
`unreadNotifications` or `recentRepos`, changes to either refresh the menu.
The bundled status route omits those optional fields.

Force Sync sends `POST /api/daemon/sync`, then checks the queue again on
success. If the daemon rejects the request because no remote is configured,
connect one before retrying.

Closing the window hides to tray (the app keeps running). Selecting "Quit"
from the tray menu triggers a graceful shutdown that stops the sync monitor,
removes the tray icon, and shuts down the daemon before exiting.
