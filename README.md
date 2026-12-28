# JJHub Community Edition

This repository contains the experimental TypeScript implementation of JJHub.
The Go implementation is maintained separately.

## Quick Start

With Bun installed, start the development server from a fresh checkout.

```bash
git clone https://github.com/smithersai/jjhub.git
cd jjhub
bun install
bun run dev
```

See [contributor setup](CONTRIBUTING.md#setup) for prerequisites and a server check.
To build the container locally, run `docker build -t jjhub-local .` from the
repository root using the included [Dockerfile](Dockerfile).

## What is JJHub?

JJHub is a complete code hosting platform built for [jj](https://martinvonz.github.io/jj/) — the Git-compatible VCS.

- **Forge** — repos, issues, landing requests, wiki, labels, milestones
- **jj-native** — bookmarks, changes, stacked changes, operation history
- **CI/CD** — TypeScript workflow definitions, DAG job graphs, artifacts
- **Workspaces** — cloud dev environments with suspend/resume
- **Agents** — AI-powered code agents in sandboxed environments

## Community Edition vs JJHub Cloud

This is **JJHub Community Edition** — the open-source, self-hosted version. It runs everything on one machine using containers for workspaces.

[JJHub Cloud](https://jjhub.tech) adds Firecracker VM isolation, sub-second snapshot resume, copy-on-write workspace forking, fleet management, and enterprise SSO.

Both editions share the same API. The same CLI works with both. Migrate by changing one URL.

## Development

```bash
# Install the locked dependencies with Bun 1.4.5
bun install --frozen-lockfile

# Check the repository and its offline verification tools
bun run test:tooling
bun run lint
bun run check
bun run test
bun run test:cli

# Run the server (hot reload)
bun run dev

# Build both standalone binaries
bun run build:server
bun run build:cli

# With a running, populated test server (see CONTRIBUTING.md)
bun run test:e2e

# Regenerate sqlc types
bun run sqlc
```

The CLI participates in the workspace type check. Its daemon command accepts a positional URL, for example `jjhub daemon connect https://example.com`.

The server and CLI both include SSH support. Their builds leave the optional `cpu-features` probe external because a native addon compiled for one machine cannot travel with every target binary. The SSH library uses its portable algorithm preferences when the probe is unavailable.

## Project Structure

```
apps/
  server/     API server, SSH server, workspace service (Hono + Bun)
  cli/        Command-line client (shared with JJHub Cloud)
  ui/         Web UI (SolidJS, shared with JJHub Cloud)
packages/
  sdk/        Shared types and utilities
  workflow/   Workflow definition APIs (@jjhub/workflow)
db/
  schema.sql  Database schema (shared with JJHub Cloud)
  queries/    sqlc query definitions (generates TypeScript)
e2e/
  cli/        CLI e2e tests (the API contract test suite)
```

## License

AGPL-3.0 — see [LICENSE](LICENSE).

## Tested behavior

The [tray tests](apps/desktop/test/sync-status.test.ts) check the sync status that the desktop tray shows:

- The tray reads the daemon's status, queue depth, unread count and recent repositories. It updates only when one of them changes.
- An invalid status or count shows an error and keeps the previous counts.
- Forcing a sync reports a refused request, and refreshes the status after a successful one.
- A poll can't replace a forced sync in progress. A late poll response can't replace the refreshed queue count.

Run the linked tests from the repository root.

```sh
bun test apps/desktop/test/sync-status.test.ts
```

If you change a linked test, update this page in the same change. [How Smithers checks the links](https://github.com/smithersai/action/blob/2c1ef951d3fdb397325333f7c3a26429e5a315af/docs/impact.md)
