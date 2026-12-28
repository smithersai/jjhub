import { Cli, z } from "incur";
import { api, resolveRepoRef } from "../client.js";
import { getLocalStatus } from "../jj.js";
import { formatStatus, shouldReturnStructuredOutput } from "../output.js";

export const status = Cli.create("status", {
  description: "Show working copy status, list commit checks, or report a check",
  args: z.object({
    action: z.enum(["list", "create", "set"]).optional().describe("Commit status operation"),
    ref: z.string().optional().describe("Commit SHA or change ID"),
  }),
  options: z.object({
    repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    status: z.enum(["pending", "success", "failure", "error", "cancelled"]).optional(),
    state: z.string().optional().describe("Alias for --status"),
    context: z.string().optional().describe("Check name"),
    description: z.string().optional().describe("Check summary"),
    targetUrl: z.string().optional().describe("URL for check details"),
    change: z.string().optional().describe("Associated change ID"),
  }),
  async run(c) {
    if (c.args.action) {
      if (!c.args.ref) throw new Error("A commit SHA or change ID is required");
      const { owner, repo } = resolveRepoRef(c.options.repo);
      const base = `/api/repos/${owner}/${repo}`;
      const ref = encodeURIComponent(c.args.ref);
      if (c.args.action === "list") {
        return api("GET", `${base}/commits/${ref}/statuses`);
      }
      if (!c.options.status && !c.options.state) throw new Error("--status is required");
      return api("POST", `${base}/statuses/${ref}`, {
        status: c.options.status,
        state: c.options.state,
        context: c.options.context,
        description: c.options.description,
        target_url: c.options.targetUrl,
        change_id: c.options.change,
      });
    }

    const status = await getLocalStatus();
    if (shouldReturnStructuredOutput(c)) {
      return status;
    }
    return formatStatus(status);
  },
});
