import { expect, test } from "bun:test";
import { createWorkflowCacheHelpers } from "./cache";

test("cache helpers drop whitespace-only entries and preserve the order of trimmed entries", () => {
  const cache = createWorkflowCacheHelpers();

  expect(
    cache.restore("deps", ["   ", " package.json ", "\t\n", "bun.lock ", " ", " Cargo.lock"]),
  ).toEqual({
    action: "restore",
    key: "deps",
    hash_files: ["package.json", "bun.lock", "Cargo.lock"],
  });
  expect(cache.save("build-output", [" ", " target ", "\t\n", "dist ", "   ", " build"])).toEqual({
    action: "save",
    key: "build-output",
    paths: ["target", "dist", "build"],
  });
});

test("cache restore trims a padded key when hash files are omitted", () => {
  const cache = createWorkflowCacheHelpers();

  expect(cache.restore("  a ")).toEqual({
    action: "restore",
    key: "a",
    hash_files: [],
  });
});
