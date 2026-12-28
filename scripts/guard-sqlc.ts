import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// sqlc-gen-typescript 0.1.3 checks the result length, but indexed access
// still admits undefined under noUncheckedIndexedAccess.
export function guardRows(source: string): string {
  return source.replace(
    /^(    )if \(rows\.length !== 1\) \{(?=\r?\n        return null;\r?\n    }\r?\n    const row = rows\[0\];)/gm,
    "$1if (rows.length !== 1 || rows[0] === undefined) {",
  );
}

// The plugin appends a blank line after the last function. Generate a single
// final newline so committing the output also passes git diff --check.
export function formatAdapter(source: string): string {
  return guardRows(source).replace(/(\r?\n)+$/, "$1");
}

if (import.meta.main) {
  const dir = resolve(import.meta.dir, "../apps/server/src/db");
  for (const name of readdirSync(dir)) {
    if (!name.endsWith("_sql.ts")) continue;
    const path = resolve(dir, name);
    const source = readFileSync(path, "utf8");
    const guarded = formatAdapter(source);
    if (source !== guarded) writeFileSync(path, guarded);
  }
}
