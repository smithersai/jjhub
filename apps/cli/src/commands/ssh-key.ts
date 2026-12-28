import { Cli, z } from "incur";
import { api, resolveRepoRef } from "../client.js";

function parseKeyId(raw: string): number {
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error("invalid SSH key id");
  }
  return id;
}

const publicKeyOptions = {
  title: z.string().describe("Key title"),
  key: z.string().describe("Public key content"),
};
const keyId = z.object({ id: z.string().describe("Key ID") });
const yes = z.boolean().default(false).describe("Confirm deletion");

export const sshKey = Cli.create("ssh-key", {
  description: "Manage SSH keys",
})
  .command("add", {
    description: "Add an SSH key",
    alias: { title: "t", key: "k" },
    options: z.object(publicKeyOptions),
    async run(c) {
      return api("POST", "/api/user/keys", {
        title: c.options.title,
        key: c.options.key,
      });
    },
  })
  .command("list", {
    description: "List SSH keys",
    async run() {
      return api("GET", "/api/user/keys");
    },
  })
  .command("delete", {
    description: "Delete an SSH key",
    args: keyId,
    options: z.object({ yes }),
    async run(c) {
      const id = parseKeyId(c.args.id);
      await api("DELETE", `/api/user/keys/${id}`);
      return { status: "deleted", id };
    },
  });

const repo = z.string().trim().min(1).describe("Repository (OWNER/REPO)");

function deployKeyPath(ref: string) {
  const { owner, repo } = resolveRepoRef(ref);
  if ([owner, repo].some((part) => part === "." || part === "..")) {
    throw new Error("Expected OWNER/REPO");
  }
  return `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/keys`;
}

export const deployKey = Cli.create("deploy-key", {
  description: "Manage repository deploy keys",
})
  .command("add", {
    description: "Add a deploy key",
    alias: { title: "t", key: "k" },
    options: z.object({
      repo,
      ...publicKeyOptions,
      readOnly: z.boolean().default(false).describe("Restrict access to read-only"),
    }),
    async run(c) {
      const { repo, title, key, readOnly } = c.options;
      return api("POST", deployKeyPath(repo), { title, key, read_only: readOnly });
    },
  })
  .command("list", {
    description: "List repository deploy keys",
    options: z.object({ repo }),
    async run(c) {
      return api("GET", deployKeyPath(c.options.repo));
    },
  })
  .command("delete", {
    description: "Delete a deploy key",
    args: keyId,
    options: z.object({ repo, yes }),
    async run(c) {
      const id = parseKeyId(c.args.id);
      await api("DELETE", `${deployKeyPath(c.options.repo)}/${id}`);
      return { status: "deleted", id };
    },
  });
