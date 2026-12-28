import { expect, test } from "bun:test";
import { createPGLiteAdapter, createPGLiteInstance } from "../src/lib/pglite-adapter";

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
