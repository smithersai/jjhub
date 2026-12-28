import { Hono, type Context } from "hono";
import {
  badRequest,
  getUser,
  unauthorized,
  writeJSON,
  writeRouteError,
} from "@jjhub/sdk";
import { requireTokenScope } from "../lib/token-scope";
import { getServices } from "../services";

const sessions = "/api/repos/:owner/:repo/agent/sessions";
const app = new Hono<{ Variables: { repositoryId: string; userId: string } }>();

app.onError((error, c) => writeRouteError(c, error));

app.use(`${sessions}/*`, async (c, next) => {
  const user = getUser(c);
  if (!user) throw unauthorized("authentication required");
  const read = c.req.method === "GET" || c.req.method === "HEAD";
  requireTokenScope(c, read ? "read:repository" : "write:repository");
  const { owner, repo } = c.req.param();
  const service = getServices().repo;
  const repository = read
    ? await service.getRepo(user, owner, repo)
    : await service.getWritableRepo(user, owner, repo);
  if (repository.isErr()) return writeRouteError(c, repository.error);

  c.set("repositoryId", String(repository.value.id));
  c.set("userId", String(user.id));
  await next();
});

function sessionID(c: Context) {
  const id = c.req.param("id")?.trim();
  if (!id) throw badRequest("session id is required");
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    throw badRequest("invalid session id");
  }
  return id;
}

function pagination(c: Context) {
  const page = c.req.query("page") ?? "1";
  const size = c.req.query("per_page") ?? "30";
  const pageSize = Math.min(Number(size), 50);
  const pageOffset = (Number(page) - 1) * pageSize;
  if (!/^\d+$/.test(page) || !/^\d+$/.test(size) || pageSize < 1 ||
      !Number.isSafeInteger(pageOffset) || pageOffset < 0) {
    throw badRequest("invalid pagination");
  }
  return { pageSize: String(pageSize), pageOffset: String(pageOffset) };
}

async function readBody(c: Context) {
  try {
    return await c.req.json<unknown>();
  } catch {
    throw badRequest("invalid request body");
  }
}

app.post(sessions, async (c) => {
  const result = await getServices().agent.createSession(
    c.var.repositoryId, c.var.userId, await readBody(c),
  );
  return result.isErr() ? writeRouteError(c, result.error) : writeJSON(c, 201, result.value);
});

app.get(sessions, async (c) => {
  const result = await getServices().agent.listSessions(c.var.repositoryId, pagination(c));
  c.header("X-Total-Count", String(result.value.total));
  return writeJSON(c, 200, result.value.items);
});

app.get(`${sessions}/:id`, async (c) => {
  const result = await getServices().agent.getSession(c.var.repositoryId, sessionID(c));
  return result.isErr() ? writeRouteError(c, result.error) : writeJSON(c, 200, result.value);
});

app.delete(`${sessions}/:id`, async (c) => {
  const result = await getServices().agent.deleteSession(c.var.repositoryId, sessionID(c), c.var.userId);
  return result.isErr() ? writeRouteError(c, result.error) : c.body(null, 204);
});

app.post(`${sessions}/:id/messages`, async (c) => {
  const result = await getServices().agent.appendMessage(c.var.repositoryId, sessionID(c), await readBody(c));
  return result.isErr() ? writeRouteError(c, result.error) : writeJSON(c, 201, result.value);
});

app.get(`${sessions}/:id/messages`, async (c) => {
  const result = await getServices().agent.listMessages(c.var.repositoryId, sessionID(c), pagination(c));
  return result.isErr() ? writeRouteError(c, result.error) : writeJSON(c, 200, result.value);
});

app.get(`${sessions}/:id/stream`, (c) =>
  writeJSON(c, 501, { message: "SSE streaming not implemented in Community Edition" }),
);

export default app;
