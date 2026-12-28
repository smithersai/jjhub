import { expect, test } from "bun:test";
import { BUN, createCli, JJHUB_ENTRY, jsonParse } from "../e2e/cli/helpers";
import { parseSearchPagination } from "../apps/server/src/lib/search-pagination";

const parse = (query: string) => parseSearchPagination(new URLSearchParams(query));

test("search honors both CLI and legacy page sizes without losing cursor precedence", () => {
  expect(parse("")).toEqual({ cursor: "", limit: 30 });
  expect(parse("page=3&limit=7")).toEqual({ cursor: "14", limit: 7 });
  expect(parse("per_page=4")).toEqual({ cursor: "", limit: 4 });
  expect(parse("page=2&per_page=4&limit=8")).toEqual({ cursor: "4", limit: 4 });
  expect(parse("page=3&per_page=300")).toEqual({ cursor: "200", limit: 100 });
  expect(parse("cursor=63&page=2&per_page=4&limit=7")).toEqual({ cursor: "63", limit: 7 });
});

test("search rejects malformed sizes, partial numbers and unsafe offsets", () => {
  for (const field of ["page", "per_page", "limit"]) {
    for (const value of ["0", "-1", "abc", "2x", "1.5", "1e2", "9007199254740992"]) {
      expect(parse(`${field}=${value}`).error).toBe(`invalid ${field} value`);
    }
  }
  expect(parse("page=9007199254740991&limit=2").error).toBe("invalid page value");
});

test("search CLI forwards --per-page and preserves --limit and --page", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      return Response.json({ path: url.pathname, ...Object.fromEntries(url.searchParams) });
    },
  });
  try {
    const cli = createCli([BUN, JJHUB_ENTRY], server.url.origin, "synthetic");
    const repos = ["search", "repos", "alpha & beta", "--page", "2", "--limit", "7"];
    const params = { path: "/api/search/repositories", q: "alpha & beta", page: "2" };
    expect(jsonParse(await cli(repos, { json: true }))).toEqual({ ...params, limit: "7" });
    expect(jsonParse(await cli([...repos, "--per-page", "2"], { json: true }))).toEqual({ ...params, limit: "2" });
    expect((await cli([...repos, "--per-page", "0"], { json: true })).exitCode).not.toBe(0);
  } finally {
    server.stop(true);
  }
});
