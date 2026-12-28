import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareAdapters } from "./check-sqlc";
import { formatAdapter, guardRows } from "./guard-sqlc";
import { countPrivateReposByOwner } from "../apps/server/src/db/billing_sql";
import { syncParameter } from "../packages/sdk/src/services/sync";

test("sqlc normalization guards exactly the single-row projection and is idempotent", () => {
  for (const sep of ["\n", "\r\n"]) {
    const source = [
      "    if (rows.length !== 1) {",
      "        return null;",
      "    }",
      "    const row = rows[0];",
    ].join(sep);
    const result = guardRows(source);
    expect(result).toBe(source.replace("!== 1", "!== 1 || rows[0] === undefined"));
    expect(guardRows(result)).toBe(result);
    expect(formatAdapter(source + sep + sep)).toBe(result + sep);
    expect(formatAdapter(result + sep)).toBe(result + sep);
    const other = source.replace("return null", "return []");
    expect(guardRows(other)).toBe(other);
  }
});

test("clean generation catches changed SQL bodies, missing and orphaned adapters without rewriting files", () => {
  const root = mkdtempSync(join(tmpdir(), "jjhub adapters "));
  try {
    const generated = join(root, "generated");
    const current = join(root, "current");
    mkdirSync(generated);
    mkdirSync(current);
    expect(() => compareAdapters(generated, current)).toThrow("no server adapters");
    const source = "export const countQuery = `-- name: Count :one\nSELECT 1`;\n";
    writeFileSync(join(generated, "count_sql.ts"), source + "\n");
    writeFileSync(join(current, "old_sql.ts"), source);
    expect(compareAdapters(generated, current)).toEqual([
      "missing apps/server/src/db/count_sql.ts",
      "unexpected apps/server/src/db/old_sql.ts",
    ]);
    rmSync(join(current, "old_sql.ts"));
    const file = join(current, "count_sql.ts");
    for (const edited of [source.replace("SELECT 1", "SELECT 2"), source + "\n"]) {
      writeFileSync(file, edited);
      expect(compareAdapters(generated, current)).toEqual(["stale apps/server/src/db/count_sql.ts"]);
      expect(readFileSync(file, "utf8")).toBe(edited);
    }
    writeFileSync(file, source);
    expect(compareAdapters(generated, current)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a one-row query accepts only one present row", async () => {
  for (const rows of [[], new Array(1), [["1"], ["2"]]]) {
    const client = {
      unsafe: () => ({ values: async () => rows }),
    } as unknown as Parameters<typeof countPrivateReposByOwner>[0];
    expect(await countPrivateReposByOwner(client, { ownerId: "1", ownerType: "user" })).toBeNull();
  }
});

test("shape parameters preserve JSON scalars and serialize objects once", () => {
  for (const value of [0, false, "", null, "12"]) expect(syncParameter(value)).toBe(value);
  expect(syncParameter({ a: [1, null] })).toBe('{"a":[1,null]}');
  expect(() => syncParameter(undefined)).toThrow("Unsupported shape value");
});
