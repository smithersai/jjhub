import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPGLiteAdapter, createPGLiteInstance, createSchema } from "../src/lib/pglite-adapter";

test("PGlite transactions commit and roll back tagged and generated queries together", async () => {
  const sql = createPGLiteAdapter(await createPGLiteInstance());
  try {
    await sql`CREATE TABLE changes (id integer primary key, title text)`;
    const committed = await sql.begin(async (tx) => {
      await tx`INSERT INTO changes VALUES (${1}, ${"keep"})`;
      return tx.unsafe("SELECT title, id FROM changes WHERE id = $1", [1]).values();
    });
    expect(committed).toEqual([["keep", 1]]);
    await expect(sql.begin(async (tx) => {
      await tx.unsafe("INSERT INTO changes VALUES ($1, $2)", [2, "discard"]).values();
      await tx`UPDATE changes SET title = ${"discard"} WHERE id = ${1}`;
      throw new Error("undo both writes");
    })).rejects.toThrow("undo both writes");
    expect(await sql`SELECT id, title FROM changes`).toEqual([{ id: 1, title: "keep" }]);
    await expect(sql.begin(async (tx) => {
      await tx`DELETE FROM changes`;
      await tx.unsafe("INSERT INTO changes (id) VALUES (NULL)").values();
    })).rejects.toThrow();
    expect(await sql.unsafe("SELECT id, title FROM changes").values()).toEqual([[1, "keep"]]);
  } finally {
    await sql.end();
  }
}, 30_000);

test("several statements without parameters run as they do in postgres.js, and the last one's rows come back", async () => {
  const sql = createPGLiteAdapter(await createPGLiteInstance());
  try {
    await sql.unsafe("CREATE TABLE queue (id integer, path text); CREATE INDEX queue_path ON queue (path);");
    expect(await sql.unsafe("INSERT INTO queue VALUES (1, 'a'); SELECT path, id FROM queue").values()).toEqual([["a", 1]]);
    await sql.begin(async (tx) => {
      await tx.unsafe("INSERT INTO queue VALUES (2, 'b'); INSERT INTO queue VALUES (3, 'c');");
    });
    expect(await sql.unsafe("DELETE FROM queue")).toHaveProperty("count", 3);
    expect(await sql.unsafe("")).toEqual([]);
  } finally {
    await sql.end();
  }
}, 30_000);

test("a new database gets the whole schema once, and a restart keeps its rows", async () => {
  const root = mkdtempSync(join(tmpdir(), "jjhub-pglite-"));
  try {
    for (const expected of [0, 1]) {
      const db = await createPGLiteInstance(join(root, "missing", "db"));
      await createSchema(db);
      const sql = createPGLiteAdapter(db);
      expect(await sql`SELECT id FROM organizations`).toHaveLength(expected);
      if (!expected) await sql.unsafe("INSERT INTO organizations (name, lower_name) VALUES ('Acme', 'acme')");
      await sql.end();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
