import { Cli, z } from "incur";
import { ApiError, api, resolveRepoRef } from "../client.js";
import {
  formatIssueCreate,
  formatIssueList,
  formatIssueMutation,
  formatIssueView,
  shouldReturnStructuredOutput,
} from "../output.js";

type IssueRecord = Record<string, unknown>;

function parseIssueNumber(value: string, label = "issue number"): number {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid ${label}`);
  }
  return parsed;
}

function handleIssueApiError(error: unknown): never {
  if (error instanceof ApiError) {
    throw new Error(error.detail);
  }
  throw error instanceof Error ? error : new Error(String(error));
}

const dependencyArgs = z.object({ number: z.string().describe("Issue number") });
const dependencyOptions = z.object({
  "blocked-by": z.string().describe("Number of the issue blocking this issue"),
  repo: z.string().optional().describe("Repository (OWNER/REPO)"),
});

function dependenciesPath(issue: string, repoRef?: string) {
  const number = parseIssueNumber(issue);
  const { owner, repo } = resolveRepoRef(repoRef);
  return `/api/repos/${owner}/${repo}/issues/${number}/dependencies`;
}

const dependency = Cli.create("dependency", {
  description: "Manage issue dependencies",
})
  .command("add", {
    description: "Add a blocker to an issue",
    args: dependencyArgs,
    options: dependencyOptions,
    async run(c) {
      const blocked_by = parseIssueNumber(c.options["blocked-by"], "blocking issue number");
      return api("POST", dependenciesPath(c.args.number, c.options.repo), { blocked_by });
    },
  })
  .command("list", {
    description: "Show the issues blocking and blocked by this issue",
    args: dependencyArgs,
    options: z.object({ repo: z.string().optional().describe("Repository (OWNER/REPO)") }),
    async run(c) {
      return api("GET", dependenciesPath(c.args.number, c.options.repo));
    },
  })
  .command("remove", {
    description: "Remove a blocker from an issue",
    args: dependencyArgs,
    options: dependencyOptions,
    async run(c) {
      const blocked_by = parseIssueNumber(c.options["blocked-by"], "blocking issue number");
      const path = dependenciesPath(c.args.number, c.options.repo);
      await api("DELETE", `${path}/${blocked_by}`);
      return { status: "removed", blocked_by };
    },
  });

export const issue = Cli.create("issue", {
  description: "Manage issues",
})
  .command(dependency)
  .command("create", {
    description: "Create an issue",
    args: z.object({
      title: z.string().optional().describe("Issue title"),
    }),
    options: z.object({
      title: z.string().optional().describe("Issue title"),
      body: z.string().default("").describe("Issue body"),
      assignee: z.string().optional().describe("Assignee username"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      const title = c.options.title ?? c.args.title;
      if (!title?.trim()) {
        throw new Error("issue title is required");
      }

      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const issue = await api<IssueRecord>("POST", `/api/repos/${owner}/${repo}/issues`, {
          title,
          body: c.options.body,
          ...(c.options.assignee && { assignees: [c.options.assignee] }),
        });
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return formatIssueCreate(issue);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("list", {
    description: "List issues",
    options: z.object({
      state: z.enum(["open", "closed", "all"]).default("open").describe("Filter by state"),
      pinned: z.boolean().default(false).describe("List only pinned issues"),
      page: z.number().default(1).describe("Page number"),
      limit: z.number().default(30).describe("Results per page"),
      "per-page": z.coerce.number().int().min(1).max(100).optional().describe("Override the page size"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const query = new URLSearchParams({
          page: String(c.options.page),
          per_page: String(c.options["per-page"] ?? c.options.limit),
        });
        if (c.options.state !== "all") {
          query.set("state", c.options.state);
        }

        const issues = await api<IssueRecord[]>(
          "GET",
          `/api/repos/${owner}/${repo}/issues${c.options.pinned ? "/pinned" : ""}?${query.toString()}`,
        );
        if (shouldReturnStructuredOutput(c)) {
          return issues;
        }
        return formatIssueList(issues);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("view", {
    description: "View an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const issue = await api<IssueRecord>("GET", `/api/repos/${owner}/${repo}/issues/${number}`);
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return formatIssueView(issue);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("close", {
    description: "Close an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      comment: z.string().optional().describe("Add a comment when closing"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        if (c.options.comment) {
          await api<IssueRecord>("POST", `/api/repos/${owner}/${repo}/issues/${number}/comments`, {
            body: c.options.comment,
          });
        }
        const issue = await api<IssueRecord>("PATCH", `/api/repos/${owner}/${repo}/issues/${number}`, {
          state: "closed",
        });
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return formatIssueMutation("Closed", issue);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("reopen", {
    description: "Reopen an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const issue = await api<IssueRecord>("PATCH", `/api/repos/${owner}/${repo}/issues/${number}`, {
          state: "open",
        });
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return formatIssueMutation("Reopened", issue);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("edit", {
    description: "Edit an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      title: z.string().optional().describe("New title"),
      body: z.string().optional().describe("New body"),
      assignee: z.string().optional().describe("Replace assignees with this username"),
      label: z.string().optional().describe("Replace labels with this label name"),
      "add-label": z.string().trim().min(1).optional().describe("Attach a label without replacing existing labels"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const patch: Record<string, unknown> = {};
        if (c.options.title !== undefined) patch.title = c.options.title;
        if (c.options.body !== undefined) patch.body = c.options.body;
        if (c.options.assignee !== undefined) patch.assignees = [c.options.assignee];
        if (c.options.label !== undefined) patch.labels = [c.options.label];
        const url = `/api/repos/${owner}/${repo}/issues/${number}`;
        const addition = c.options["add-label"];
        if (addition && Object.keys(patch).length > 0) {
          throw new Error("Use --add-label separately from replacement edits");
        }
        if (addition) await api("POST", `${url}/labels`, { labels: [addition] });
        const issue = addition
          ? await api<IssueRecord>("GET", url)
          : await api<IssueRecord>("PATCH", url, patch);
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return formatIssueMutation("Updated", issue);
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("comment", {
    description: "Add a comment to an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      body: z.string().describe("Comment body"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const comment = await api<IssueRecord>("POST", `/api/repos/${owner}/${repo}/issues/${number}/comments`, {
          body: c.options.body,
        });
        if (shouldReturnStructuredOutput(c)) {
          return comment;
        }
        return `Added a comment to issue #${number}`;
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("react", {
    description: "Add a reaction to an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
      emoji: z.string().describe("Reaction emoji (e.g. +1, -1, laugh, heart, hooray)"),
    }),
    options: z.object({
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const reaction = await api<IssueRecord>(
          "POST",
          `/api/repos/${owner}/${repo}/issues/${number}/reactions`,
          { content: c.args.emoji },
        );
        if (shouldReturnStructuredOutput(c)) {
          return reaction;
        }
        return `Added ${c.args.emoji} to issue #${number}`;
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("pin", {
    description: "Pin an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const issue = await api<IssueRecord>("PUT", `/api/repos/${owner}/${repo}/issues/${number}/pin`);
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return `Pinned issue #${number}`;
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("unpin", {
    description: "Unpin an issue",
    args: z.object({ number: z.string().describe("Issue number") }),
    options: z.object({ repo: z.string().optional().describe("Repository (OWNER/REPO)") }),
    async run(c) {
      const number = parseIssueNumber(c.args.number);
      const { owner, repo } = resolveRepoRef(c.options.repo);
      await api("DELETE", `/api/repos/${owner}/${repo}/issues/${number}/pin`);
      return shouldReturnStructuredOutput(c) ? { status: "unpinned", number } : `Unpinned issue #${number}`;
    },
  })
  .command("lock", {
    description: "Lock an issue",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      reason: z.string().optional().describe("Lock reason (off-topic, too heated, resolved, spam)"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const issue = await api<IssueRecord>("PUT", `/api/repos/${owner}/${repo}/issues/${number}/lock`, {
          ...(c.options.reason && { reason: c.options.reason }),
        });
        if (shouldReturnStructuredOutput(c)) {
          return issue;
        }
        return `Locked issue #${number}`;
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  })
  .command("link", {
    description: "Add a dependency link between issues",
    args: z.object({
      number: z.string().describe("Issue number"),
    }),
    options: z.object({
      blocks: z.string().describe("Issue number that this issue blocks"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const number = parseIssueNumber(c.args.number);
        const blocks = parseIssueNumber(c.options.blocks, "blocking issue number");
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const dependency = await api<IssueRecord>(
          "POST",
          `/api/repos/${owner}/${repo}/issues/${number}/dependencies`,
          { blocks },
        );
        if (shouldReturnStructuredOutput(c)) {
          return dependency;
        }
        return `Linked issue #${number} to issue #${blocks}`;
      } catch (error) {
        handleIssueApiError(error);
      }
    },
  });
