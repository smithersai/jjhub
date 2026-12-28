import { expect, test } from "bun:test";
import { checkTestReach } from "./test-reach";

const repository = (changes: Record<string, string> = {}) => {
  const tree: Record<string, string> = {
    "package.json": JSON.stringify({
      workspaces: ["apps/*"],
      scripts: { test: "bun run --filter '*' test", "test:e2e": "bun test --preload ./e2e/pace.ts e2e/" },
    }),
    "apps/ui/package.json": JSON.stringify({ name: "ui", scripts: { test: "vitest run" } }),
    "apps/ui/src/view.test.tsx": "",
    "apps/tool/package.json": JSON.stringify({ name: "tool", scripts: { test: "bun test ./test" } }),
    "apps/tool/test/tool.test.ts": "",
    "docs/tests/examples.test.mjs": "",
    "e2e/pace.ts": "",
    "e2e/land.test.ts": "",
    "tests/cli/land-one.test.ts": "",
    ".github/workflows/ci.yml": `jobs:
  ci:
    steps:
      - run: bun run test
      - run: |
          set -e
          FOO=1 bun run test:e2e && node --test docs/tests/examples.test.mjs
      - run: bun test tests/cli/land*.test.ts
`,
    ...changes,
  };
  return checkTestReach(Object.keys(tree), (file) => tree[file]!);
};
const files = (errors: string[]) => errors.map((error) => error.split(":")[0]);

test("every test that a workflow reaches through scripts, folders, globs or files passes", () => {
  expect(repository()).toEqual([]);
});

test("a test outside every command is reported with what to do", () => {
  const errors = repository({ "tests/cli/status.test.ts": "", "apps/tool/src/late.test.ts": "" });
  expect(files(errors)).toEqual(["tests/cli/status.test.ts", "apps/tool/src/late.test.ts"]);
  expect(errors[0]).toContain("no workflow runs this test");
});

test("dropping a workspace script, a step or its runner is reported", () => {
  expect(files(repository({ "apps/ui/package.json": JSON.stringify({ name: "ui" }) }))).toEqual(["apps/ui/src/view.test.tsx"]);
  expect(files(repository({
    ".github/workflows/ci.yml": "jobs: { ci: { steps: [{ run: '# bun run test' }, { run: bun run --filter 'tool' test }] } }",
  }))).toEqual([
    "apps/ui/src/view.test.tsx", "docs/tests/examples.test.mjs", "e2e/land.test.ts", "tests/cli/land-one.test.ts",
  ]);
});
