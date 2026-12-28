/**
 * PGLite adapter for sqlc-generated queries.
 *
 * sqlc-generated TypeScript code uses the postgres.js interface:
 *   sql.unsafe(query, params).values()  ->  Promise<any[][]>
 *   sql`tagged template`                ->  Promise<Row[]>
 *   sql.begin(async tx => ...)          ->  Promise<T>
 *   sql.end()                           ->  Promise<void>
 *
 * This adapter wraps @electric-sql/pglite to conform to that shape,
 * so the same sqlc-generated code works with both postgres.js and PGLite.
 */

/// <reference path="./files.d.ts" />
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import schema from "../../../../db/schema.sql" with { type: "text" };
import { pgliteFiles } from "./pglite-files.js";

type Rows<T = any> = T[] & { readonly count: number };

// PostgreSQL reports the number of rows changed even without RETURNING.
// Keep that metadata off the enumerable keys and preserve the array shape.
function withCount<T>(rows: T[], affectedRows?: number): Rows<T> {
  return Object.defineProperty(rows, "count", {
    value: Math.max(rows.length, affectedRows ?? 0),
    configurable: true,
  }) as Rows<T>;
}

/**
 * Result object returned by `sql.unsafe(query, params)`.
 * Must have a `.values()` method that returns rows as arrays.
 */
interface UnsafeResult {
  values(): Promise<Rows<any[]>>;
  then: Promise<Rows>["then"];
  catch: Promise<Rows>["catch"];
  [Symbol.asyncIterator]?: any;
}

/**
 * The shape that sqlc-generated code expects from the `sql` parameter.
 * This is a subset of postgres.js `Sql` — only the parts sqlc uses.
 */
interface PGLiteQuery {
  unsafe(query: string, params?: any[]): UnsafeResult;
  // Tagged template support for raw queries (e.g. sql`SELECT 1`)
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<Rows>;
}

export interface PGLiteAsSql extends PGLiteQuery {
  begin<T>(callback: (tx: PGLiteQuery) => T | Promise<T>): Promise<T>;
  end(): Promise<void>;
}

/**
 * Convert PGLite $N-style params to positional.
 *
 * postgres.js `unsafe()` uses $1, $2, etc. which PGLite also supports
 * natively, so no rewriting is needed — but we need to translate the
 * result shape from PGLite's `{ rows, fields }` to `values()` returning
 * an array of arrays (rows in positional order).
 */
function createUnsafeResult(
  db: Pick<PGlite, "query" | "exec">,
  query: string,
  params?: any[],
): UnsafeResult {
  // Cache the promise so both .values() and .then() share the same query
  let resultPromise: Promise<any> | null = null;

  function getResult() {
    if (!resultPromise) {
      // Without parameters postgres.js accepts several statements at once.
      // PGLite does so only through exec(), which returns one result each.
      resultPromise = params?.length
        ? db.query(query, params)
        : db.exec(query).then((results) => results.at(-1) ?? { rows: [], fields: [] });
    }
    return resultPromise;
  }

  const result: UnsafeResult = {
    values(): Promise<Rows<any[]>> {
      return getResult().then((res: any) => {
        // PGLite returns { rows: Record<string, any>[], fields: { name }[] }
        // We need rows as arrays of values in column order.
        if (!res.rows || res.rows.length === 0) {
          return withCount([], res.affectedRows);
        }

        const fields = res.fields as { name: string }[];

        return withCount(res.rows.map((row: Record<string, any>) =>
          fields.map((f) => row[f.name]),
        ), res.affectedRows);
      });
    },
    // Allow awaiting the result directly — returns rows as objects (like postgres.js)
    then(onFulfilled, onRejected) {
      return getResult()
        .then((res: any) => withCount(res.rows ?? [], res.affectedRows))
        .then(onFulfilled, onRejected);
    },
    catch(onRejected) {
      return getResult()
        .then((res: any) => withCount(res.rows ?? [], res.affectedRows))
        .catch(onRejected);
    },
  };

  return result;
}

/**
 * Build a tagged-template interpolated query from template literals.
 * Converts sql`SELECT * FROM users WHERE id = ${id}` into
 * a parameterized query: "SELECT * FROM users WHERE id = $1"
 */
function buildTaggedQuery(
  strings: TemplateStringsArray,
  values: unknown[],
): { query: string; params: unknown[] } {
  let query = strings[0] ?? "";
  for (let i = 0; i < values.length; i++) {
    query += `$${i + 1}${strings[i + 1] ?? ""}`;
  }
  return { query, params: values };
}

// Bind both query styles to the transaction handle inside a transaction.
function createQueryAdapter(db: Pick<PGlite, "query" | "exec">): PGLiteQuery {
  // The adapter itself is a callable (tagged template function) with methods
  const adapter = function taggedTemplate(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<Rows> {
    const { query, params } = buildTaggedQuery(strings, values);
    return db.query(query, params).then((res: any) => withCount(res.rows ?? [], res.affectedRows));
  } as PGLiteQuery;

  // Attach the unsafe() method that sqlc uses
  adapter.unsafe = (query: string, params?: any[]) => {
    return createUnsafeResult(db, query, params);
  };

  return adapter;
}

export function createPGLiteAdapter(db: PGlite): PGLiteAsSql {
  return Object.assign(createQueryAdapter(db), {
    begin<T>(callback: (tx: PGLiteQuery) => T | Promise<T>): Promise<T> {
      return db.transaction<T>(async (tx) => callback(createQueryAdapter(tx)));
    },
    end: () => db.close(),
  });
}

/**
 * Create and initialize a PGLite instance with optional data directory.
 *
 * @param dataDir - Directory for persistent storage, or undefined for in-memory
 * @returns Initialized PGLite instance
 */
export async function createPGLiteInstance(
  dataDir?: string,
): Promise<PGlite> {
  const options = await pgliteFiles();

  if (dataDir) {
    // PGLite creates only the last directory of the path.
    await mkdir(dirname(dataDir), { recursive: true });
    const db = new PGlite(dataDir, options);
    await db.waitReady;
    return db;
  }

  // In-memory mode (useful for tests)
  const db = new PGlite(options);
  await db.waitReady;
  return db;
}

/**
 * Give a new embedded database the tables every query expects. PostgreSQL
 * gets them from `psql -f db/schema.sql`; nobody runs psql against PGLite.
 * A database that already has them is left alone.
 */
export async function createSchema(db: PGlite): Promise<void> {
  const { rows } = await db.query<{ users: string | null }>("SELECT to_regclass('public.users')::text AS users");
  if (rows[0]?.users) return;
  await db.transaction((tx) => tx.exec(schema));
}
