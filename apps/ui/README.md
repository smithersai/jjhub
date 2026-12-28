# UI

The UI belongs to the repository's Bun workspace. Install dependencies from the repository root.

```sh
bun install --frozen-lockfile
```

Run each command from the repository root.

| Command | Action |
| :------ | :----- |
| `cd apps/ui && bun run dev` | Start the local Vite dev server |
| `cd apps/ui && bun run build` | Build the UI bundle |
| `cd apps/ui && bun run preview` | Preview the production build locally |
| `cd apps/ui && bun run test` | Run the UI unit and component tests with Vitest and jsdom |

This repository has no browser end-to-end suite. The
[CLI end-to-end tests](../../CONTRIBUTING.md#cli-end-to-end-tests) exercise the
command-line client against a running server.

## Sentry identity

Reporting browser errors to Sentry requires a build-time `VITE_SENTRY_DSN`. The UI omits
the signed-in user's ID, username, email and display name from the Sentry user
and viewer fields by default. Setting `VITE_SENTRY_SEND_DEFAULT_PII=true` enables
those fields and the SDK's default personal data collection. Logout clears both
fields for subsequent reports. Changing the flag requires a new UI build.

Run `bun run test src/lib/sentry.test.ts` from `apps/ui` to check the
default, opt-in and logout behavior with a mocked SDK.
