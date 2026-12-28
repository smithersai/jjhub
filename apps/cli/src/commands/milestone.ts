import { Cli, z } from "incur";
import { api, resolveRepoRef } from "../client.js";

export const milestone = Cli.create("milestone", {
  description: "Manage repository milestones",
})
  .command("create", {
    description: "Create a milestone",
    args: z.object({ title: z.string().describe("Milestone title") }),
    options: z.object({
      description: z.string().default("").describe("Milestone description"),
      "due-date": z.string().optional().describe("Due date (YYYY-MM-DD)"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      const { owner, repo } = resolveRepoRef(c.options.repo);
      return api("POST", `/api/repos/${owner}/${repo}/milestones`, {
        title: c.args.title,
        description: c.options.description,
        due_date: c.options["due-date"],
      });
    },
  })
  .command("list", {
    description: "List milestones",
    options: z.object({
      state: z.enum(["open", "closed", "all"]).default("all").describe("Filter by state"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      const { owner, repo } = resolveRepoRef(c.options.repo);
      const query = c.options.state === "all" ? "" : `?state=${c.options.state}`;
      return api("GET", `/api/repos/${owner}/${repo}/milestones${query}`);
    },
  });
