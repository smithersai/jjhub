import { expect, test } from "bun:test";
import { createPGLiteAdapter, createPGLiteInstance } from "../packages/sdk/src/lib/pglite-adapter";

test("PGlite distinguishes writes without RETURNING from missing rows", async () => {
  const db = await createPGLiteInstance();
  try {
    const sql = createPGLiteAdapter(db);
    await db.exec("CREATE TABLE items (id integer PRIMARY KEY)");
    const inserted = await sql.unsafe("INSERT INTO items VALUES (1), (2)");
    expect(inserted.count).toBe(2);
    expect(inserted).toHaveLength(0);
    expect(Object.keys(inserted)).toEqual([]);

    await sql.begin(async (tx) => {
      const query = tx.unsafe("DELETE FROM items WHERE id = $1", [1]);
      expect((await query).count).toBe(1);
      // Both projections observe the same execution, including its count.
      expect((await query.values()).count).toBe(1);
      expect((await tx.unsafe("DELETE FROM items WHERE id = $1", [1])).count).toBe(0);
      const result = await tx`DELETE FROM items WHERE id = ${2} RETURNING id`;
      expect(result.count).toBe(1);
      expect(JSON.stringify(result)).toBe('[{"id":2}]');
    });
  } finally {
    await db.close();
  }
}, 30_000);
