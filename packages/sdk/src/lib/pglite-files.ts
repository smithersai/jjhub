/// <reference path="./files.d.ts" />
/**
 * The files PGLite reads when it starts. PGLite looks for them beside its own
 * module, where a bundle or a compiled binary doesn't have them. Importing
 * them as files makes `bun build` carry them along.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PGliteOptions } from "@electric-sql/pglite";
// The package doesn't export these paths, so name them on disk.
import data from "../../node_modules/@electric-sql/pglite/dist/pglite.data" with { type: "file" };
import initdb from "../../node_modules/@electric-sql/pglite/dist/initdb.wasm" with { type: "file" };
import postgres from "../../node_modules/@electric-sql/pglite/dist/pglite.wasm" with { type: "file" };
import pgcrypto from "../../node_modules/@electric-sql/pglite/dist/pgcrypto.tar.gz" with { type: "file" };

/** Bun gives a path relative to the bundle, except from source and in a compiled binary. */
const locate = (path: string) => (isAbsolute(path) ? path : join(import.meta.dir, path));
const compile = async (path: string) => WebAssembly.compile(await Bun.file(locate(path)).arrayBuffer());

/** PGLite streams the archive, which Bun can't do from inside a compiled binary, so lend it a real file. */
async function pgcryptoSetup() {
  const dir = await mkdtemp(join(tmpdir(), "jjhub-pgcrypto-"));
  const archive = join(dir, "pgcrypto.tar.gz");
  await Bun.write(archive, Bun.file(locate(pgcrypto)));
  return {
    bundlePath: new URL(pathToFileURL(archive).href),
    // PGLite has unpacked the archive by the time it calls this.
    init: () => rm(dir, { recursive: true, force: true }),
  };
}

/** PGLite options that use the embedded files, with the extension `db/schema.sql` creates. */
export async function pgliteFiles(): Promise<PGliteOptions> {
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([compile(postgres), compile(initdb)]);
  return {
    pgliteWasmModule,
    initdbWasmModule,
    fsBundle: Bun.file(locate(data)),
    extensions: { pgcrypto: { name: "pgcrypto", setup: pgcryptoSetup } },
  };
}
