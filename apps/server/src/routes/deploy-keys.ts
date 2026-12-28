import { Hono, type Context } from "hono";
import {
  badRequest,
  getUser,
  repoOwnerAndName,
  unauthorized,
  validationFailed,
  writeRouteError,
} from "@jjhub/sdk";
import { requireTokenScope } from "../lib/token-scope";
import { getServices } from "../services";

const app = new Hono();
app.onError((err, c) => writeRouteError(c, err));

function target(c: Context, scope: "read:repository" | "write:repository") {
  const actor = getUser(c);
  if (!actor) throw unauthorized("authentication required");
  requireTokenScope(c, scope);
  const { owner, repo } = repoOwnerAndName(c);
  return [actor, owner, repo] as const;
}

function keyId(raw: string) {
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0) {
    throw badRequest("invalid deploy key id");
  }
  return id;
}

app.get("/", async (c) => {
  const result = await getServices().repo.listDeployKeys(...target(c, "read:repository"));
  if (result.isErr()) throw result.error;
  return c.json(result.value);
});

app.get("/:id", async (c) => {
  const result = await getServices().repo.getDeployKey(
    ...target(c, "read:repository"), keyId(c.req.param("id")),
  );
  if (result.isErr()) throw result.error;
  return c.json(result.value);
});

app.post("/", async (c) => {
  const destination = target(c, "write:repository");
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body.title !== "string" || typeof body.key !== "string") {
    throw badRequest("title and key are required");
  }
  // The raw CLI's -f fields are strings. Only an explicit false enables writes.
  const readOnly = body.read_only === "true" ? true : body.read_only === "false" ? false : body.read_only;
  if (readOnly !== undefined && typeof readOnly !== "boolean") {
    throw validationFailed({ resource: "DeployKey", field: "read_only", code: "invalid" });
  }
  const result = await getServices().repo.createDeployKey(...destination, {
    title: body.title,
    key: body.key,
    read_only: readOnly,
  });
  if (result.isErr()) throw result.error;
  return c.json(result.value, 201);
});

app.delete("/:id", async (c) => {
  const result = await getServices().repo.deleteDeployKey(
    ...target(c, "write:repository"), keyId(c.req.param("id")),
  );
  if (result.isErr()) throw result.error;
  return c.body(null, 204);
});

export default app;
