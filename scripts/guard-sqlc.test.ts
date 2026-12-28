import { expect, test } from "bun:test";
import { guardRows } from "./guard-sqlc";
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
    const other = source.replace("return null", "return []");
    expect(guardRows(other)).toBe(other);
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
