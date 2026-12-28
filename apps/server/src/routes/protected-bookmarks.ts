import { Hono, type Context } from "hono";
import {
  badRequest, conflict, getUser, parsePagination, repoOwnerAndName, unauthorized, writeRouteError,
} from "@jjhub/sdk";
import { requireTokenScope } from "../lib/token-scope";
import { getServices } from "../services";

const app = new Hono();
const rules = "/api/repos/:owner/:repo/bookmark-protections";

async function authorizedRepository(c: Context, write = false) {
  requireTokenScope(c, write ? "write:repository" : "read:repository");
  const { owner, repo } = repoOwnerAndName(c);
  const actor = getUser(c);
  if (!actor) throw unauthorized("authentication required");
  const result = await getServices().repo.getAdminRepo(actor, owner, repo);
  if (result.isErr()) throw result.error;
  if (write && (result.value.isArchived || result.value.isMirror)) {
    throw conflict("repository is not writable");
  }
  const { id: repositoryId, userId: ownerId, orgId } = result.value;
  return { repositoryId, ownerId, orgId };
}

function ruleId(c: Context) {
  const id = c.req.param("id") ?? "";
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    throw badRequest("invalid bookmark protection id");
  }
  return id;
}

app.onError((err, c) => writeRouteError(c, err));

app.get(rules, async c => {
  const repo = await authorizedRepository(c);
  const { cursor, limit } = parsePagination(c);
  if (!/^\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) {
    throw badRequest("invalid cursor value");
  }
  return c.json(await getServices().protectedBookmark.list(repo.repositoryId, Number(cursor), limit));
});

app.post(rules, async c => {
  const repo = await authorizedRepository(c, true);
  const body = await c.req.json<unknown>().catch(() => null);
  return c.json(await getServices().protectedBookmark.create(repo, body), 201);
});

app.get(`${rules}/:id`, async c => {
  const repo = await authorizedRepository(c);
  return c.json(await getServices().protectedBookmark.get(repo.repositoryId, ruleId(c)));
});

app.patch(`${rules}/:id`, async c => {
  const repo = await authorizedRepository(c, true);
  const body = await c.req.json<unknown>().catch(() => null);
  return c.json(await getServices().protectedBookmark.update(repo, ruleId(c), body));
});

app.delete(`${rules}/:id`, async c => {
  const repo = await authorizedRepository(c, true);
  await getServices().protectedBookmark.remove(repo, ruleId(c));
  return c.body(null, 204);
});

export default app;
