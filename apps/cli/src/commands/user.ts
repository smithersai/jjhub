import { Cli, z } from "incur";
import { api, ApiError } from "../client.js";
import { loadConfig } from "../config.js";
import { readStdinText } from "../stdin.js";

export const user = Cli.create("user", { description: "View user profiles" })
  .command("view", {
    description: "Show your own profile or another user's public profile",
    args: z.object({ username: z.string().trim().min(1).optional() }),
    async run(c) {
      const { username } = c.args;
      if (!username) return api("GET", "/api/user");
      if (username === "." || username === "..") throw new Error("Invalid username.");
      const path = `/api/users/${encodeURIComponent(username)}`;
      const res = await fetch(loadConfig().api_url + path, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new ApiError("GET", path, res.status, res.statusText);
      return res.json();
    },
  });

const emailArgs = z.object({
  id: z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger).describe("Email ID"),
});

export const email = Cli.create("email", { description: "Manage email addresses" })
  .command("list", {
    description: "List your email addresses and their verification state",
    async run() {
      return api("GET", "/api/user/emails");
    },
  })
  .command("add", {
    description: "Add an unverified email address",
    args: z.object({ email: z.string().trim().min(1) }),
    async run(c) {
      return api("POST", "/api/user/emails", { email: c.args.email });
    },
  })
  .command("verify", {
    description: "Request a verification code or submit a received code",
    args: emailArgs,
    options: z.object({
      code: z.string().trim().min(1).optional(),
      "code-stdin": z.boolean().default(false).describe("Read the verification code from stdin"),
    }),
    async run(c) {
      const { id } = c.args;
      let { code } = c.options;
      if (c.options["code-stdin"]) {
        if (code) throw new Error("Specify one verification code source.");
        code = (await readStdinText("verification code")).trim();
        if (!code) throw new Error("A verification code is required.");
      }
      await api("POST", `/api/user/emails/${id}/verify`, code ? { code } : undefined);
      return { id, status: code ? "verified" : "queued" };
    },
  })
  .command("remove", {
    description: "Remove an email address",
    args: emailArgs,
    async run(c) {
      const { id } = c.args;
      await api("DELETE", `/api/user/emails/${id}`);
      return { id, status: "removed" };
    },
  });
