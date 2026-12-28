import { Hono } from "hono";
import type { Context } from "hono";
import {
  badRequest,
  getRepoHostService,
  getUser,
  parsePagination,
  repoOwnerAndName,
  requireStringParam,
  writeRouteError,
} from "@jjhub/sdk";
import { getServices } from "../services";
import protectedBookmarks from "./protected-bookmarks";
import { requireTokenScope } from "../lib/token-scope";

// ---------------------------------------------------------------------------
// Types — mirrors Go structs in internal/routes/jj_vcs.go & internal/repohost/client.go
// ---------------------------------------------------------------------------

// ---- Bookmarks ----

export interface BookmarkResponse {
  name: string;
  target_change_id: string;
  target_commit_id: string;
  is_tracking_remote: boolean;
}

export interface CreateBookmarkRequest {
  name: string;
  target_change_id: string;
}

// ---- Changes ----

export interface ChangeResponse {
  change_id: string;
  commit_id: string;
  description: string;
  author_name: string;
  author_email: string;
  timestamp: string;
  has_conflict: boolean;
  is_empty: boolean;
  parent_change_ids: string[];
}

export interface ChangeDiffResponse {
  change_id: string;
  file_diffs: FileDiffItem[];
}

export interface FileDiffItem {
  path: string;
  old_path?: string;
  change_type: string;
  patch?: string;
  is_binary: boolean;
  language?: string;
  additions: number;
  deletions: number;
  old_content?: string;
  new_content?: string;
}

export interface ChangeFileResponse {
  path: string;
}

export interface ChangeConflictResponse {
  file_path: string;
  conflict_type: string;
  base_content?: string;
  left_content?: string;
  right_content?: string;
  hunks?: string;
  resolution_status?: string;
}

// ---- Operations ----

export interface OperationResponse {
  operation_id: string;
  description: string;
  timestamp: string;
}

// ---- Cursor pagination ----

export interface CursorResponse<T> {
  items: T[];
  next_cursor: string | null;
}

// ---------------------------------------------------------------------------
// APIError format — mirrors Go pkg/errors/errors.go
// ---------------------------------------------------------------------------

interface APIErrorBody {
  message: string;
}

function apiError(status: number, message: string): { status: number; body: APIErrorBody } {
  return { status, body: { message } };
}

function unauthorized(msg: string) { return apiError(401, msg); }
function notImplementedErr(msg: string) { return apiError(501, msg); }

function writeError(c: Context, err: { status: number; body: APIErrorBody }) {
  return c.json(err.body, err.status as any);
}

const app = new Hono();
app.onError((err, c) => writeRouteError(c, err));
app.route("/", protectedBookmarks);

async function readableLocation(c: Context) {
  requireTokenScope(c, "read:repository");
  const { owner, repo } = repoOwnerAndName(c);
  const resolved = await getServices().repo.getReadableRepoLocation(getUser(c) ?? null, owner, repo);
  if (resolved.isErr()) throw resolved.error;
  return resolved.value;
}

function readPage(c: Context) {
  const { cursor, limit } = parsePagination(c);
  const rawLimit = c.req.query("limit")?.trim();
  if (rawLimit && !/^\d+$/.test(rawLimit)) throw badRequest("invalid limit value");
  if (!/^\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor) + limit + 1)) {
    throw badRequest("invalid cursor value");
  }
  return { cursor, limit };
}

function listRevisions(method: "listBookmarks" | "listChanges" | "listOperations") {
  return async (c: Context) => {
    const { cursor, limit } = readPage(c);
    const { ownerName, name } = await readableLocation(c);
    const result = await getRepoHostService()[method](ownerName, name, cursor, limit);
    // A repository row can predate the first push and have no storage yet.
    if (result.isErr() && result.error.status !== 404) throw result.error;
    const page = result.isOk() ? result.value : { items: [], nextCursor: "" };
    if (c.req.query("page") !== undefined || c.req.query("per_page") !== undefined) {
      return c.json(page.items);
    }
    const url = new URL(c.req.url);
    url.searchParams.set("limit", String(limit));
    url.searchParams.delete("cursor");
    const links = [`<${url}>; rel="first"`];
    if (page.nextCursor) {
      url.searchParams.set("cursor", page.nextCursor);
      links.unshift(`<${url}>; rel="next"`);
    }
    c.header("Link", links.join(", "));
    return c.json({ items: page.items, next_cursor: page.nextCursor || null });
  };
}

app.get("/api/repos/:owner/:repo/bookmarks", listRevisions("listBookmarks"));
app.get("/api/repos/:owner/:repo/changes", listRevisions("listChanges"));
app.get("/api/repos/:owner/:repo/operations", listRevisions("listOperations"));

// ---- POST /api/repos/:owner/:repo/bookmarks ----
app.post("/api/repos/:owner/:repo/bookmarks", async (c) => {
  // Requires authentication
  const actor = null; // TODO: wire up auth middleware
  if (actor == null) {
    return writeError(c, unauthorized("authentication required"));
  }

  const owner = c.req.param("owner")?.trim();
  const repoName = c.req.param("repo")?.trim();
  if (!owner) return writeRouteError(c, badRequest("owner is required"));
  if (!repoName) return writeRouteError(c, badRequest("repository name is required"));

  let body: CreateBookmarkRequest;
  try {
    body = await c.req.json<CreateBookmarkRequest>();
  } catch {
    return writeRouteError(c, badRequest("invalid request body"));
  }

  if (!(body.name ?? "").trim()) {
    return writeRouteError(c, badRequest("bookmark name is required"));
  }
  if (!(body.target_change_id ?? "").trim()) {
    return writeRouteError(c, badRequest("target_change_id is required"));
  }

  // Service call: CreateBookmark via repo-host — stubbed
  return writeError(c, notImplementedErr("create bookmark not implemented"));
});

// ---- DELETE /api/repos/:owner/:repo/bookmarks/:name ----
app.delete("/api/repos/:owner/:repo/bookmarks/:name", async (c) => {
  // Requires authentication
  const actor = null; // TODO: wire up auth middleware
  if (actor == null) {
    return writeError(c, unauthorized("authentication required"));
  }

  const owner = c.req.param("owner")?.trim();
  const repoName = c.req.param("repo")?.trim();
  if (!owner) return writeRouteError(c, badRequest("owner is required"));
  if (!repoName) return writeRouteError(c, badRequest("repository name is required"));

  const name = c.req.param("name")?.trim();
  if (!name) return writeRouteError(c, badRequest("bookmark name is required"));

  // Service call: DeleteBookmark via repo-host — stubbed
  return writeError(c, notImplementedErr("delete bookmark not implemented"));
});

function readChange(method: "getChange" | "getChangeDiff" | "getChangeFiles" | "getChangeConflicts") {
  return async (c: Context) => {
    const { ownerName, name } = await readableLocation(c);
    const id = requireStringParam(c, "change_id", "change_id is required");
    // Accept jj change IDs and Git commit IDs, never arbitrary revset expressions.
    if (!/^(?:[k-z]{4,32}|[0-9a-f]{4,40})$/.test(id)) throw badRequest("invalid change_id");
    const host = getRepoHostService();
    const change = await host.getChange(ownerName, name, id);
    if (change.isErr()) throw change.error;
    if (method === "getChange") return c.json(change.value);

    const whitespace = (c.req.query("whitespace") ?? "").trim().toLowerCase();
    const result = method === "getChangeDiff"
      ? await host.getChangeDiff(ownerName, name, change.value.commit_id, ["ignore", "hide"].includes(whitespace))
      : await host[method](ownerName, name, change.value.commit_id);
    if (result.isErr()) throw result.error;
    if (Array.isArray(result.value)) return c.json(result.value);
    return c.json({ ...result.value, change_id: change.value.change_id });
  };
}

app.get("/api/repos/:owner/:repo/changes/:change_id", readChange("getChange"));
app.get("/api/repos/:owner/:repo/changes/:change_id/diff", readChange("getChangeDiff"));
app.get("/api/repos/:owner/:repo/changes/:change_id/files", readChange("getChangeFiles"));
app.get("/api/repos/:owner/:repo/changes/:change_id/conflicts", readChange("getChangeConflicts"));

// ================================ File at Change ================================

// ---- GET /api/repos/:owner/:repo/file/:change_id/* ----
app.get("/api/repos/:owner/:repo/file/:change_id/*", async (c) => {
  const owner = c.req.param("owner")?.trim();
  const repoName = c.req.param("repo")?.trim();
  if (!owner) return writeRouteError(c, badRequest("owner is required"));
  if (!repoName) return writeRouteError(c, badRequest("repository name is required"));

  const changeId = c.req.param("change_id")?.trim();
  if (!changeId) return writeRouteError(c, badRequest("change_id is required"));

  // Extract the wildcard path from the URL
  const url = new URL(c.req.url);
  const prefix = `/api/repos/${owner}/${repoName}/file/${changeId}/`;
  const filePath = decodeURIComponent(url.pathname.slice(prefix.length)).trim();
  if (!filePath) return writeRouteError(c, badRequest("path is required"));

  // Service call: GetFileAtChange via repo-host — stubbed
  return writeError(c, notImplementedErr("get file at change not implemented"));
});

// ================================ Commit Statuses ================================

// ---- POST /api/repos/:owner/:repo/statuses/:sha ----
app.post("/api/repos/:owner/:repo/statuses/:sha", async (c) => {
  try {
    requireTokenScope(c, "write:repository");
    const { owner, repo } = repoOwnerAndName(c);
    const sha = requireStringParam(c, "sha", "sha is required");
    const services = getServices();
    const repository = await services.repo.getWritableRepo(getUser(c) ?? null, owner, repo);
    if (repository.isErr()) return writeRouteError(c, repository.error);

    const body = await c.req.json<unknown>().catch(() => null);
    const result = await services.workflow.createCommitStatus(repository.value.id, sha, body);
    if (result.isErr()) return writeRouteError(c, result.error);
    return c.json(result.value, 201);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

async function listCommitStatuses(c: Context) {
  try {
    requireTokenScope(c, "read:repository");
    const { owner, repo } = repoOwnerAndName(c);
    const matchChange = c.req.param("ref") !== undefined;
    const ref = requireStringParam(c, matchChange ? "ref" : "sha", "ref is required");
    const { cursor, limit } = readPage(c);
    const offset = Number(cursor);

    const services = getServices();
    const repository = await services.repo.getRepo(getUser(c) ?? null, owner, repo);
    if (repository.isErr()) return writeRouteError(c, repository.error);
    return c.json(await services.workflow.listCommitStatuses(repository.value.id, ref, matchChange, offset, limit));
  } catch (err) {
    return writeRouteError(c, err);
  }
}

app.get("/api/repos/:owner/:repo/statuses/:sha", listCommitStatuses);
app.get("/api/repos/:owner/:repo/commits/:ref/statuses", listCommitStatuses);

export default app;
