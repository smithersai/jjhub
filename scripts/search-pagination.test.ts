import { expect, test } from "bun:test";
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
