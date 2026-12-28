import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatAdapter } from "./guard-sqlc";

const output = "apps/server/src/db";

export function compareAdapters(generated: string, current: string): string[] {
  const expected = readdirSync(generated).filter(name => name.endsWith("_sql.ts"));
  if (!expected.length) throw new Error("sqlc produced no server adapters");
  const remaining = new Set(readdirSync(current).filter(name => name.endsWith("_sql.ts")));
  const errors: string[] = [];
  for (const name of expected.sort()) {
    if (!remaining.delete(name)) {
      errors.push(`missing ${output}/${name}`);
      continue;
    }
    const source = formatAdapter(readFileSync(join(generated, name), "utf8"));
    if (!readFileSync(join(current, name)).equals(Buffer.from(source))) {
      errors.push(`stale ${output}/${name}`);
    }
  }
  for (const name of [...remaining].sort()) errors.push(`unexpected ${output}/${name}`);
  return errors;
}

if (import.meta.main) {
  const version = execFileSync("sqlc", ["version"], { encoding: "utf8" }).trim();
  if (version !== "v1.30.0") throw new Error(`Expected sqlc v1.30.0, found ${version}`);
  const root = join(import.meta.dir, "..");
  // Generate into an empty directory. In-place regeneration can hide stale
  // outputs after a query file is deleted and would overwrite local edits.
  const work = mkdtempSync(join(tmpdir(), "jjhub-sqlc-"));
  try {
    cpSync(join(root, "db"), join(work, "db"), { recursive: true });
    execFileSync("sqlc", ["generate", "-f", "db/sqlc.yaml"], { cwd: work, stdio: "inherit" });
    const errors = compareAdapters(join(work, output), join(root, output));
    if (errors.length) {
      console.error(errors.join("\n"));
      console.error("Run bun run sqlc, remove obsolete generated files and review the diff.");
      process.exitCode = 1;
    } else {
      console.log(`Server adapters match sqlc ${version} and the strict row guards`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
