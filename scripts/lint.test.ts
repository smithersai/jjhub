import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { checkProjections, checkTestCalls, lint } from "./lint";

const sql = "db/queries/usage.sql";
const adapter = "apps/server/src/db/usage_sql.ts";
const query = "-- name: GetUsage :one\nSELECT count(*) AS value FROM usage;";
const generated = "export const getUsageQuery = `" + query + "`;";

test("a query must retain both its name and mode in the server adapter", () => {
  const compare = (out: string) => checkProjections([sql, adapter], file => file === sql ? query : out);
  expect(compare(generated)).toEqual([]);
  expect(compare(generated.replace(":one", ":many"))[0]).toContain("GetUsage :one");
  expect(compare(generated.replace("GetUsage", "OldQuery"))[0]).toContain("OldQuery");
  expect(compare(generated + generated)).toHaveLength(1);
  expect(checkProjections([sql], () => query)[0]).toContain("missing");
  expect(checkProjections([adapter], () => generated).join()).toContain("no query file");
  expect(checkProjections([], () => "")).not.toHaveLength(0);
});

test("detect focused and disabled tests without matching comments, strings or feature gates", () => {
  const calls = (s: string) => checkTestCalls(ts.createSourceFile("sample.test.ts", s, ts.ScriptTarget.Latest));
  for (const name of ["test.only", "it.skip", "describe.todo"]) {
    expect(calls(name + "('unfinished', () => {})")[0]).toContain(name);
  }
  expect(calls("// test.only()\nconst text = 'it.skip()'; const enabled = flag ? test : test.skip;")).toEqual([]);
});

test("lint scans new files and reports a broken sqlc projection with a location", () => {
  const root = mkdtempSync(join(tmpdir(), "jjhub lint "));
  try {
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(join(root, "db/queries"), { recursive: true });
    mkdirSync(join(root, "apps/server/src/db"), { recursive: true });
    writeFileSync(join(root, sql), query);
    writeFileSync(join(root, adapter), generated);
    expect(lint(root)).toEqual([]);
    writeFileSync(join(root, adapter), generated + "\ninterface Row { : string }");
    expect(lint(root).join()).toContain(adapter + ":3:");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
