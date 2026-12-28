import { Hono, type Context } from "hono";
import {
  badRequest, getUser, parsePagination, repoOwnerAndName,
  setPaginationHeaders, unauthorized, writeJSON, writeRouteError,
} from "@jjhub/sdk";
import { requireTokenScope } from "../lib/token-scope";
import { getServices } from "../services";

const app = new Hono().basePath("/api/repos/:owner/:repo");
app.onError((error, c) => writeRouteError(c, error));

function requestActor(c: Context) {
  const user = getUser(c);
  if (!user) throw unauthorized("authentication required");
  const read = c.req.method === "GET" || c.req.method === "HEAD";
  requireTokenScope(c, read ? "read:repository" : "write:repository");
  const { owner, repo } = repoOwnerAndName(c);
  return [user, owner, repo] as const;
}

async function fields(c: Context) {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("invalid request body");
  return body;
}

function collaborator(user: { id: string; username: string; permission: string }) {
  return { id: Number(user.id), username: user.username, permission: user.permission };
}

function settings(row: { landingQueueMode: string; autoDeleteBookmarkOnLand: boolean; requireApprovalCount: number }) {
  return {
    landing_queue_strategy: row.landingQueueMode,
    auto_delete_bookmark_on_land: row.autoDeleteBookmarkOnLand,
    require_approval_count: row.requireApprovalCount,
  };
}

app.get("/collaborators", async c => {
  const args = requestActor(c);
  const { cursor, limit } = parsePagination(c);
  if (!/^\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) throw badRequest("invalid cursor value");
  const result = await getServices().repo.listCollaborators(...args, Number(cursor), limit);
  if (result.isErr()) return writeRouteError(c, result.error);
  setPaginationHeaders(c, result.value.total);
  return writeJSON(c, 200, result.value.users.map(collaborator));
});

app.get("/collaborators/:username", async c => {
  const args = requestActor(c);
  const result = await getServices().repo.getCollaborator(...args, c.req.param("username"));
  if (result.isErr()) return writeRouteError(c, result.error);
  return writeJSON(c, 200, collaborator(result.value));
});

app.put("/collaborators/:username", async c => {
  const args = requestActor(c);
  const body = await fields(c);
  const result = await getServices().repo.setCollaborator(...args, c.req.param("username"), body.permission);
  if (result.isErr()) return writeRouteError(c, result.error);
  return c.body(null, 204);
});

app.delete("/collaborators/:username", async c => {
  const args = requestActor(c);
  const result = await getServices().repo.removeCollaborator(...args, c.req.param("username"));
  if (result.isErr()) return writeRouteError(c, result.error);
  return c.body(null, 204);
});

app.get("/config", async c => {
  requireTokenScope(c, "read:repository");
  const { owner, repo } = repoOwnerAndName(c);
  const result = await getServices().repo.getLandingSettings(getUser(c) ?? null, owner, repo);
  if (result.isErr()) return writeRouteError(c, result.error);
  return writeJSON(c, 200, settings(result.value));
});

app.put("/config", async c => {
  const args = requestActor(c);
  const body = await fields(c);
  const result = await getServices().repo.updateLandingSettings(...args, body);
  if (result.isErr()) return writeRouteError(c, result.error);
  return writeJSON(c, 200, settings(result.value));
});

export default app;
