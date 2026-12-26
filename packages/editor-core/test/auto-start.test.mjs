import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { findJJHubBinary, isInstalled } from "../src/auto-start.ts";

test("finds the first CLI on PATH, including a directory with spaces", () => {
  const dir = mkdtempSync(join(tmpdir(), "JJHub editor "));
  const binary = join(dir, process.platform === "win32" ? "jjhub.exe" : "jjhub");
  const original = process.env.PATH;
  try {
    writeFileSync(binary, "", { mode: 0o755 });
    process.env.PATH = [dir, original].join(delimiter);
    assert.equal(findJJHubBinary(), binary);
    assert.equal(isInstalled(), true);
  } finally {
    if (original === undefined) delete process.env.PATH;
    else process.env.PATH = original;
    rmSync(dir, { recursive: true, force: true });
  }
});
