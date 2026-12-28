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

# Run the server (hot reload)
bun run dev

# Build the single binary
bun run build:server

# With a running, populated test server (see CONTRIBUTING.md)
bun run test:e2e

# Regenerate sqlc types
bun run sqlc
```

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

The [tray tests](apps/desktop/test/sync-status.test.ts) start a local daemon and check that the tray reads its queue depth. Invalid counts leave the previous counts intact. Forcing a sync reports a refused request and refreshes the status after a successful one.

Run the linked tests from the repository root.

```sh
bun test apps/desktop/test/sync-status.test.ts
```

If you change a linked test, update this page in the same change. [How Smithers checks the links](https://github.com/smithersai/action/blob/2c1ef951d3fdb397325333f7c3a26429e5a315af/docs/impact.md)
