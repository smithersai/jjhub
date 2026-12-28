import { expect, test } from "bun:test";
import { tokenHasScope } from "../apps/server/src/lib/token-scope";

test("repository scope aliases preserve read/write boundaries", () => {
  for (const scope of ["all", "repo", "repository", "write:repository", "read:user, WRITE:repository"]) {
    expect(tokenHasScope(scope, "read:repository")).toBe(true);
    expect(tokenHasScope(scope, "write:repository")).toBe(true);
  }
  expect(tokenHasScope("read:repository", "read:repository")).toBe(true);
  expect(tokenHasScope("read:repository", "write:repository")).toBe(false);
  for (const scope of ["", "write:user", "write:organization", "not:repository"]) {
    expect(tokenHasScope(scope, "read:repository")).toBe(false);
    expect(tokenHasScope(scope, "write:repository")).toBe(false);
  }
});

test("user and organization scopes do not confer each other's permissions", () => {
  expect(tokenHasScope("org", "read:organization")).toBe(true);
  expect(tokenHasScope("org", "write:user")).toBe(false);
  expect(tokenHasScope("user", "write:user")).toBe(true);
  expect(tokenHasScope("user", "read:organization")).toBe(false);
  expect(tokenHasScope("read:user", "write:user")).toBe(false);
});
