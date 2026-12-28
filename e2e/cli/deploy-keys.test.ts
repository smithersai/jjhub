import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

const tempDirs: string[] = [];

async function generateDeployKey(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `jjhub-deploy-${prefix}-`));
  tempDirs.push(dir);

  const privateKeyPath = join(dir, "id_ed25519");
  const proc = Bun.spawn(
    ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", privateKeyPath, "-C", `deploy-${prefix}-${Date.now()}`],
    { stdout: "pipe", stderr: "pipe" },
  );
  await proc.exited;
  await chmod(privateKeyPath, 0o600);
  return (await Bun.file(`${privateKeyPath}.pub`).text()).trim();
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("CLI: Deploy Keys", () => {
  const repoName = uniqueName("cli-deploy-keys");
  const repoSlug = `${OWNER}/${repoName}`;
  let deployKeyId = 0;
  let publicKey: string;

  test("setup: create repo for deploy key tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "Deploy keys e2e"],
      { json: true },
    );
    jsonParse(result);
  });

  test("add read-only deploy key", async () => {
    const pubKey = await generateDeployKey("readonly");
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/keys`,
        "--method", "POST",
        "-f", `title=ci-deploy-${Date.now()}`,
        "-f", `key=${pubKey}`,
        "-f", "read_only=true",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as {
      id: number;
      title: string;
      fingerprint: string;
      read_only: boolean;
    };
    expect(typeof body.id).toBe("number");
    expect(typeof body.fingerprint).toBe("string");
    expect(body.fingerprint.length).toBeGreaterThan(0);
    expect(body.read_only).toBe(true);
    deployKeyId = body.id;
    publicKey = pubKey;
  });

  test("get deploy key returns the public key without its comment", async () => {
    const result = await cli(["api", `/api/repos/${repoSlug}/keys/${deployKeyId}`], { json: true });
    const key = jsonParse<{ id: number; key: string; read_only: boolean }>(result);
    expect(key.id).toBe(deployKeyId);
    expect(key.key).toBe(publicKey.split(" ").slice(0, 2).join(" "));
    expect(key.read_only).toBe(true);
  });

  test("a different title and comment cannot register the same deploy key twice", async () => {
    const result = await cli([
      "repo", "deploy-key", "add", "-R", repoSlug, "--title", "duplicate",
      "--key", `${publicKey} changed-comment`, "--read-only",
    ], { json: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("409");
  });

  test("read-only token cannot delete a deploy key", async () => {
    const result = await cli([
      "repo", "deploy-key", "delete", "-R", repoSlug, String(deployKeyId), "--yes",
    ], { json: true, token: READ_TOKEN });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("403");
  });

  test("deploy keys reject truncated key data", async () => {
    const result = await cli([
      "repo", "deploy-key", "add", "-R", repoSlug,
      "--title", "invalid", "--key", "ssh-ed25519 AAAA",
    ], { json: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("422");
  });

  test("list deploy keys", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/keys`],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ id: number; title: string; fingerprint: string }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((k) => k.id === deployKeyId)).toBe(true);
  });

  test("verify deploy key fingerprint format", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/keys`],
      { json: true },
    );

    const body = JSON.parse(result.stdout) as Array<{ fingerprint: string }>;
    expect(body.length).toBeGreaterThan(0);
    for (const key of body) {
      // Fingerprint should be SHA256 format
      expect(key.fingerprint).toMatch(/^SHA256:|^[a-f0-9:]+$/i);
    }
  });

  test("delete deploy key", async () => {
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/keys/${deployKeyId}`,
        "--method", "DELETE",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);

    // Verify gone
    const listResult = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/keys`],
      { json: true },
    );
    expect(listResult.exitCode).toBe(0);
    if (listResult.exitCode === 0) {
      const keys = JSON.parse(listResult.stdout) as Array<{ id: number }>;
      expect(keys.some((k) => k.id === deployKeyId)).toBe(false);
    }
  });

  test("add deploy key with write access", async () => {
    const pubKey = await generateDeployKey("readwrite");
    const result = await cli(
      [
        "api",
        `/api/repos/${OWNER}/${repoName}/keys`,
        "--method", "POST",
        "-f", `title=write-deploy-${Date.now()}`,
        "-f", `key=${pubKey}`,
        "-f", "read_only=false",
      ],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as { read_only: boolean };
    expect(body.read_only).toBe(false);
  });

  test("repo deploy-key add creates a read-only key", async () => {
    const key = await generateDeployKey("cli");
    const result = await cli([
      "repo", "deploy-key", "add", "-R", repoSlug,
      "-t", "CLI deploy key", "-k", key, "--read-only",
    ], { json: true });
    const created = jsonParse<{ id: number; title: string; read_only: boolean }>(result);
    expect(created.id).toBeGreaterThan(0);
    expect(created.title).toBe("CLI deploy key");
    expect(created.read_only).toBe(true);
    deployKeyId = created.id;
  });

  test("repo deploy-key list returns the created key", async () => {
    const result = await cli(["repo", "deploy-key", "list", "-R", repoSlug], { json: true });
    expect(jsonParse<Array<{ id: number }>>(result).some(key => key.id === deployKeyId)).toBe(true);
  });

  test("repo deploy-key delete revokes the key", async () => {
    const result = await cli([
      "repo", "deploy-key", "delete", "-R", repoSlug, String(deployKeyId),
    ], { json: true });
    expect(jsonParse(result)).toMatchObject({ status: "deleted", id: deployKeyId });
  });
});
