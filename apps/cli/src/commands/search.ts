import { Cli, z } from "incur";
import { api } from "../client.js";

const args = z.object({ query: z.string().describe("Search query") });
const options = z.object({
  page: z.coerce.number().int().min(1).default(1).describe("Page number"),
  limit: z.coerce.number().int().min(1).default(30).describe("Results per page"),
  "per-page": z.coerce.number().int().min(1).max(100).optional().describe("Override the page size"),
});

function searchPage(resource: string, query: string, pagination: z.infer<typeof options>) {
  const limit = pagination["per-page"] ?? pagination.limit;
  return api("GET", `/api/search/${resource}?q=${encodeURIComponent(query)}&page=${pagination.page}&limit=${limit}`);
}

export const search = Cli.create("search", {
  description: "Search repos, issues, code, and users",
})
  .command("repos", {
    description: "Search repositories",
    args,
    options,
    async run(c) {
      return searchPage("repositories", c.args.query, c.options);
    },
  })
  .command("issues", {
    description: "Search issues",
    args,
    options,
    async run(c) {
      return searchPage("issues", c.args.query, c.options);
    },
  })
  .command("code", {
    description: "Search code",
    args,
    options,
    async run(c) {
      return searchPage("code", c.args.query, c.options);
    },
  })
  .command("users", {
    description: "Search users",
    args,
    options,
    async run(c) {
      return searchPage("users", c.args.query, c.options);
    },
  });
