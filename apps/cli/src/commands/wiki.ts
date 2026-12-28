import { Cli, z } from "incur";
import { ApiError, api, resolveRepoRef } from "../client.js";
import {
  formatWikiCreate,
  formatWikiList,
  formatWikiMutation,
  formatWikiView,
  shouldReturnStructuredOutput,
} from "../output.js";

type WikiRecord = Record<string, unknown>;

const contentOptions = {
  body: z.string().optional().describe("Page content (Markdown)"),
  content: z.string().optional().describe("Alias for --body"),
};

function wikiBody(options: { body?: string; content?: string }): string | undefined {
  if (options.body !== undefined && options.content !== undefined) {
    throw new Error("Specify only one of --body and --content");
  }
  return options.body ?? options.content;
}

function wikiPageOutput(page: WikiRecord) {
  return { ...page, content: page.body };
}

function handleWikiApiError(error: unknown): never {
  if (error instanceof ApiError) {
    throw new Error(error.detail);
  }
  throw error instanceof Error ? error : new Error(String(error));
}

export const wiki = Cli.create("wiki", {
  description: "Manage wiki pages",
})
  .command("list", {
    description: "List wiki pages",
    options: z.object({
      page: z.number().default(1).describe("Page number"),
      limit: z.number().default(30).describe("Results per page"),
      query: z.string().optional().describe("Search titles, slugs, and body content"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const params = new URLSearchParams({
          page: String(c.options.page),
          per_page: String(c.options.limit),
        });
        if (c.options.query?.trim()) {
          params.set("q", c.options.query.trim());
        }
        const pages = await api<WikiRecord[]>("GET", `/api/repos/${owner}/${repo}/wiki?${params.toString()}`);
        if (shouldReturnStructuredOutput(c)) {
          return pages;
        }
        return formatWikiList(pages);
      } catch (error) {
        handleWikiApiError(error);
      }
    },
  })
  .command("view", {
    description: "View a wiki page",
    args: z.object({
      slug: z.string().describe("Wiki page slug"),
    }),
    options: z.object({
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const page = await api<WikiRecord>(
          "GET",
          `/api/repos/${owner}/${repo}/wiki/${encodeURIComponent(c.args.slug)}`,
        );
        if (shouldReturnStructuredOutput(c)) {
          return wikiPageOutput(page);
        }
        return formatWikiView(page);
      } catch (error) {
        handleWikiApiError(error);
      }
    },
  })
  .command("create", {
    description: "Create a wiki page",
    args: z.object({
      title: z.string().optional().describe("Page title"),
    }),
    options: z.object({
      title: z.string().optional().describe("Page title, instead of a positional title"),
      slug: z.string().optional().describe("Page slug (defaults to a slugified title)"),
      ...contentOptions,
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      if (c.args.title !== undefined && c.options.title !== undefined) {
        throw new Error("Specify the page title either as an argument or with --title");
      }
      const title = c.args.title ?? c.options.title;
      if (!title?.trim()) throw new Error("Wiki page title is required");
      const body = wikiBody(c.options) ?? "";
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const page = await api<WikiRecord>("POST", `/api/repos/${owner}/${repo}/wiki`, {
          title,
          slug: c.options.slug,
          body,
        });
        if (shouldReturnStructuredOutput(c)) {
          return wikiPageOutput(page);
        }
        return formatWikiCreate(page);
      } catch (error) {
        handleWikiApiError(error);
      }
    },
  })
  .command("edit", {
    description: "Edit a wiki page",
    args: z.object({
      slug: z.string().describe("Current wiki page slug"),
    }),
    options: z.object({
      title: z.string().optional().describe("New title"),
      slug: z.string().optional().describe("New slug"),
      ...contentOptions,
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        const patch: Record<string, unknown> = {};
        if (c.options.title !== undefined) patch.title = c.options.title;
        if (c.options.slug !== undefined) patch.slug = c.options.slug;
        const body = wikiBody(c.options);
        if (body !== undefined) patch.body = body;
        const page = await api<WikiRecord>(
          "PATCH",
          `/api/repos/${owner}/${repo}/wiki/${encodeURIComponent(c.args.slug)}`,
          patch,
        );
        if (shouldReturnStructuredOutput(c)) {
          return wikiPageOutput(page);
        }
        return formatWikiMutation("Updated", page);
      } catch (error) {
        handleWikiApiError(error);
      }
    },
  })
  .command("delete", {
    description: "Delete a wiki page",
    args: z.object({
      slug: z.string().describe("Wiki page slug"),
    }),
    options: z.object({
      yes: z.boolean().optional().describe("Explicitly confirm deletion"),
      repo: z.string().optional().describe("Repository (OWNER/REPO)"),
    }),
    async run(c) {
      if (c.options.yes === false) throw new Error("Wiki page deletion cancelled");
      try {
        const { owner, repo } = resolveRepoRef(c.options.repo);
        await api(
          "DELETE",
          `/api/repos/${owner}/${repo}/wiki/${encodeURIComponent(c.args.slug)}`,
        );
        return `Deleted wiki page ${c.args.slug}`;
      } catch (error) {
        handleWikiApiError(error);
      }
    },
  });
