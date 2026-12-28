import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

for (const page of [
  "getting-started/quick-start.mdx",
  "getting-started/first-repo.mdx",
  "cli-reference/jj-concepts.mdx",
]) {
  test(`${page} pushes without an existing bookmark`, () => {
    const pushes = read(page).match(/^jj git push.*$/gm);
    assert.deepEqual(pushes, ["jj git push --change @"]);
  });
}

test("rate-limit filter matches lowercase HTTP/2 headers", () => {
  const [, args] = read("api-reference/rate-limiting.mdx").match(
    /^  \| grep (.+)$/m,
  );
  const headers =
    "x-ratelimit-limit: 5000\nx-ratelimit-remaining: 4987\nx-ratelimit-reset: 1709741200\n";
  const result = spawnSync("grep", args.split(" "), {
    input: `HTTP/2 200\ncontent-type: application/json\n${headers}`,
    encoding: "utf8",
  });
  assert.equal(result.stdout, headers);
});

test("Node SSE example uses the eventsource v3+ API and sends the token", async () => {
  const [, source] = read("api-reference/sse.mdx").match(
    /^For Node\.js[^\n]*\n\n```javascript\n([\s\S]*?)\n```/m,
  );
  const namedImport = 'import { EventSource } from "eventsource";\n';
  assert.ok(source.startsWith(namedImport), "expected the named import");

  let options;
  class FakeEventSource {
    constructor(_url, init) {
      options = init;
    }
    addEventListener() {}
  }
  let request;
  const fakeFetch = async (_url, init) => {
    request = init;
  };
  new Function("EventSource", "fetch", source.slice(namedImport.length))(
    FakeEventSource,
    fakeFetch,
  );

  await options.fetch("https://example.test", {
    headers: { Accept: "text/event-stream" },
  });
  assert.deepEqual(request.headers, {
    Accept: "text/event-stream",
    Authorization: "Bearer jjhub_your_token_here",
  });
});
