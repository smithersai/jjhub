import { expect, test } from "bun:test";
import { parseSSHPublicKey } from "../packages/sdk/src/lib/ssh-public-key";
import { RepoService } from "../packages/sdk/src/services/repo";

// Disposable public half only. Fingerprint recorded with ssh-keygen -lf.
const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPQD8fN/Dh0L2KM4REZLNUGUNgSBTplOYkhHGUHZQlV+";
const fingerprint = "SHA256:txqOCfHc8TYzUpqsn4Lc6GUn1SIgPHj3FSD93NIP1O0";

test("public keys use OpenSSH fingerprints and discard the comment", () => {
  expect(parseSSHPublicKey(`  ${key} disposable fixture\n`)).toEqual({
    canonicalKey: key,
    keyType: "ssh-ed25519",
    fingerprint,
  });
});

test("OpenSSH security keys include the application field in their fingerprint", () => {
  // The disposable key above with an OpenSSH security-key wrapper and ssh:disposable application.
  const wrapped = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIPQD8fN/Dh0L2KM4REZLNUGUNgSBTplOYkhHGUHZQlV+AAAADnNzaDpkaXNwb3NhYmxl";
  expect(parseSSHPublicKey(wrapped).fingerprint).toBe("SHA256:eIkj1idph6gyL2HuILYyz3B6pkz7tzCY3HBHR2ZOiZU");
  expect(() => parseSSHPublicKey(wrapped.slice(0, -4))).toThrow();
});

test("public keys reject malformed data, a mismatched algorithm and extra records", () => {
  for (const invalid of [
    "ssh-ed25519 AAAA",
    key.slice(0, -4),
    `${key}!`,
    key.replace("ssh-ed25519", "ssh-rsa"),
    `${key}\n${key}`,
  ]) {
    expect(() => parseSSHPublicKey(invalid)).toThrow();
  }
});

const actor = { id: 1, username: "test", isAdmin: false };

function repository(permission: string) {
  const calls: string[] = [];
  const sql = {
    unsafe(query: string, args: unknown[]) {
      const name = query.split(" ")[2]!;
      calls.push(name);
      switch (name) {
        case "GetRepoByOwnerAndLowerName":
          return { values: async () => [["7", "2", null]] };
        case "GetCollaboratorPermissionForRepoUser":
          return { values: async () => [[permission]] };
        case "GetDeployKeyByID":
          return { values: async () => [["13", "8", "other repo", fingerprint, key, true, new Date()]] };
        case "CreateDeployKey":
          return { values: async () => [["14", ...args, new Date()]] };
        default:
          throw new Error(`unexpected query: ${name}`);
      }
    },
  } as unknown as ConstructorParameters<typeof RepoService>[0];
  return { service: new RepoService(sql), calls };
}

test("repository write permission alone cannot manage deploy keys", async () => {
  const { service, calls } = repository("write");
  const result = await service.createDeployKey(actor, "owner", "repo", { title: "runner", key });
  expect(result.isErr() && result.error.status).toBe(403);
  expect(calls).not.toContain("CreateDeployKey");
});

test("deploy keys default to read-only when no access mode is supplied", async () => {
  const { service } = repository("admin");
  const result = await service.createDeployKey(actor, "owner", "repo", { title: "runner", key });
  expect(result.isOk() && result.value).toMatchObject({ read_only: true, key, fingerprint });
});

test("admin rights on one repository do not allow deleting another repository's key", async () => {
  const { service, calls } = repository("admin");
  const result = await service.deleteDeployKey(actor, "owner", "repo", 13);
  expect(result.isErr() && result.error.status).toBe(404);
  expect(calls).not.toContain("DeleteDeployKey");
});
