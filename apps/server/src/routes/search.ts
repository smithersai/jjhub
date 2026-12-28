import { Hono } from "hono";
import {
  getUser,
  cursorToPage,
  badRequest,
  writeError,
  writeJSON,
  writeRouteError,
} from "@jjhub/sdk";
import { parseSearchPagination } from "../lib/search-pagination";
import { getServices } from "../services";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Lazily resolve the search service from the registry on each request. */
function service() {
  return getServices().search;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = new Hono();

// GET /api/search/repositories
app.get("/api/search/repositories", async (c) => {
  const viewer = getUser(c);
  const query = new URL(c.req.url).searchParams;

  const pag = parseSearchPagination(query);
  if (pag.error) {
    return writeError(c, badRequest(pag.error));
  }

  const page = cursorToPage(pag.cursor, pag.limit);

  try {
    const result = await service().searchRepositories(viewer, {
      query: query.get("q") ?? "",
      page,
      perPage: pag.limit,
    });
    c.header("X-Total-Count", String(result.total_count));
    return writeJSON(c, 200, result);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// GET /api/search/issues
app.get("/api/search/issues", async (c) => {
  const viewer = getUser(c);
  const query = new URL(c.req.url).searchParams;

  const pag = parseSearchPagination(query);
  if (pag.error) {
    return writeError(c, badRequest(pag.error));
  }

  const page = cursorToPage(pag.cursor, pag.limit);

  try {
    const result = await service().searchIssues(viewer, {
      query: query.get("q") ?? "",
      state: (query.get("state") ?? "").trim(),
      label: (query.get("label") ?? "").trim(),
      assignee: (query.get("assignee") ?? "").trim(),
      milestone: (query.get("milestone") ?? "").trim(),
      page,
      perPage: pag.limit,
    });
    c.header("X-Total-Count", String(result.total_count));
    return writeJSON(c, 200, result);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// GET /api/search/users
app.get("/api/search/users", async (c) => {
  const query = new URL(c.req.url).searchParams;

  const pag = parseSearchPagination(query);
  if (pag.error) {
    return writeError(c, badRequest(pag.error));
  }

  const page = cursorToPage(pag.cursor, pag.limit);

  try {
    const result = await service().searchUsers({
      query: query.get("q") ?? "",
      page,
      perPage: pag.limit,
    });
    c.header("X-Total-Count", String(result.total_count));
    return writeJSON(c, 200, result);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// GET /api/search/code
app.get("/api/search/code", async (c) => {
  const viewer = getUser(c);
  const query = new URL(c.req.url).searchParams;

  const pag = parseSearchPagination(query);
  if (pag.error) {
    return writeError(c, badRequest(pag.error));
  }

  const page = cursorToPage(pag.cursor, pag.limit);

  try {
    const result = await service().searchCode(viewer, {
      query: query.get("q") ?? "",
      page,
      perPage: pag.limit,
    });
    c.header("X-Total-Count", String(result.total_count));
    return writeJSON(c, 200, result);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

export default app;
