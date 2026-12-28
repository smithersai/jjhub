import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { detectRepoContext, parseMinimalToml } from "../src/config.ts";

test("reads comments after section headers and values but keeps quoted hashes", () => {
  const config = parseMinimalToml(`
    [auth] # editor
    token = 'fixture#value' # example
    [daemon] # local
    url = "http://localhost:3850/#page" # port
    port = 3850 # numeric
  `);
  assert.deepEqual(config, {
    auth: { token: "fixture#value" },
    daemon: { url: "http://localhost:3850/#page", port: 3850 },
  });
});

test("ignores invalid daemon ports", () => {
  for (const port of ["0", "-1", "1.25", "65536", "not-a-port"]) {
    assert.equal(parseMinimalToml(`[daemon]\nport = ${port}`).daemon.port, undefined);
  }
});

for (const [layout, url] of [
  [".git/config", "git@jjhub.tech:acme/next.js.git"],
  [".jj/repo/store/config", "https://jjhub.tech/acme/next.js"],
  [".jj/repo/store/git_config", "https://jjhub.tech/acme/next.js.git"],
  [".jj/repo/store/git/config", "git@jjhub.tech:acme/next.js"],
]) {
  test(`detects dotted names in ${layout}`, () => {
    const dir = mkdtempSync(join(tmpdir(), "jjhub-fixture-"));
    try {
      mkdirSync(join(dir, ".jj", "repo"), { recursive: true });
      const config = join(dir, layout);
      mkdirSync(dirname(config), { recursive: true });
      writeFileSync(config, `[remote "origin"]\n  url = ${url}\n`);
      assert.deepEqual(detectRepoContext(dir), { owner: "acme", repo: "next.js" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("only active remote URL entries identify the repository", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jjhub-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".jj", "repo"), { recursive: true });
  mkdirSync(join(dir, ".git"));
  const config = join(dir, ".git", "config");
  const comments = `
    # url = https://jjhub.tech/old/comment.git
    ; url = git@jjhub.tech:old/other.git
  `;
  writeFileSync(config, comments);
  assert.equal(detectRepoContext(dir), null);
  writeFileSync(config, `${comments}
    [submodule "lib"]
      url = https://jjhub.tech/old/submodule.git
    [remote "other"]
      url = https://example.com/jjhub.tech/old/path.git
      pushurl = git@jjhub.tech:old/push.git
    [Remote "origin"] ; preferred
      URL = "https://jjhub.tech/live/project.git" # active
  `);
  assert.deepEqual(detectRepoContext(dir), { owner: "live", repo: "project" });
});
