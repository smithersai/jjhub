import { Hono } from "hono";
import { timingSafeEqual } from "node:crypto";
import {
  getUser,
  badRequest,
  unauthorized,
  writeError,
  writeJSON,
  writeRouteError,
} from "@jjhub/sdk";
import { getServices } from "../services";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CreateWebhookRequest {
  url: string;
  secret?: string;
  events?: string[];
  is_active?: boolean;
}

interface PatchWebhookRequest {
  url?: string;
  secret?: string;
  events?: string[];
  is_active?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WEBHOOK_SIGNATURE_HEADER = "X-JJHub-Signature-256";
const MAX_REQUEST_BODY_SIZE = 10 * 1024 * 1024; // 10 MB

function parseWebhookDeliveryPagination(
  query: URLSearchParams,
): { cursor: string; limit: number } {
  const cursor = query.get("cursor") ?? "";
  let limit = 30;
  const l = query.get("limit");
  if (l) {
    const n = parseInt(l, 10);
    if (!isNaN(n) && n > 0) {
      limit = Math.min(n, 30);
    }
  }
  return { cursor, limit };
}

/** Lazily resolve the webhook service from the registry on each request. */
function service() {
  return getServices().webhook;
}

/**
 * Map a webhook row from camelCase (sqlc) to snake_case (API response).
 * The sqlc-generated types use camelCase, but the API should return snake_case.
 */
function mapWebhookResponse(row: any): any {
  if (!row) return row;
  if (Array.isArray(row)) return row.map(mapWebhookResponse);
  return {
    id: Number.isSafeInteger(Number(row.id)) ? Number(row.id) : row.id,
    repository_id: row.repositoryId ?? row.repository_id,
    url: row.url,
    secret: row.secret ? "********" : "",
    events: row.events,
    is_active: row.isActive ?? row.is_active,
    last_delivery_at: row.lastDeliveryAt ?? row.last_delivery_at ?? null,
    created_at: row.createdAt instanceof Date ? row.createdAt.toISOString() : (row.created_at ?? row.createdAt),
    updated_at: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : (row.updated_at ?? row.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = new Hono();

function authenticatedRepoHost(authorization: string | undefined): boolean {
  const expected = (process.env.JJHUB_REPO_HOST_AUTH_TOKEN ?? process.env.REPO_HOST_AUTH_TOKEN)?.trim();
  const presented = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!expected || !presented) return false;
  const actual = Buffer.from(presented);
  const secret = Buffer.from(expected);
  return actual.length === secret.length && timingSafeEqual(actual, secret);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

// Only the configured repo host can report a push. User sessions and API
// tokens alone never authorize this endpoint.
app.post("/internal/repo-host/push-events", async c => {
  if (!authenticatedRepoHost(c.req.header("Authorization"))) {
    return writeError(c, unauthorized("repo-host authentication required"));
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }
  if (!body || !nonempty(body.owner) || !nonempty(body.repo) || !nonempty(body.ref_name) ||
      !nonempty(body.pusher_login) || typeof body.pusher_id !== "number" ||
      !Number.isSafeInteger(body.pusher_id) || body.pusher_id <= 0 ||
      (body.before !== undefined && !nonempty(body.before)) ||
      (body.after !== undefined && !nonempty(body.after))) {
    return writeError(c, badRequest("invalid push event"));
  }

  try {
    await service().dispatchPushEvent({
      owner: body.owner.trim(),
      repo: body.repo.trim(),
      ref_name: body.ref_name.trim(),
      pusher_id: body.pusher_id,
      pusher_login: body.pusher_login.trim(),
      before: body.before,
      after: body.after,
    });
    return c.body(null, 204);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

function validWebhookFields(body: PatchWebhookRequest): boolean {
  return body !== null && typeof body === "object" && !Array.isArray(body) &&
    (body.url === undefined || typeof body.url === "string") &&
    (body.secret === undefined || typeof body.secret === "string") &&
    (body.events === undefined || (Array.isArray(body.events) &&
      body.events.every(event => typeof event === "string"))) &&
    (body.is_active === undefined || typeof body.is_active === "boolean");
}

// GET /api/repos/:owner/:repo/hooks
app.get("/api/repos/:owner/:repo/hooks", async (c) => {
  const actor = getUser(c);
  const { owner, repo } = c.req.param();

  try {
    const hooks = await service().listWebhooks(actor, owner, repo);
    return writeJSON(c, 200, mapWebhookResponse(hooks));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/repos/:owner/:repo/hooks
app.post("/api/repos/:owner/:repo/hooks", async (c) => {
  const actor = getUser(c);
  if (!actor) {
    return writeError(c, unauthorized("authentication required"));
  }
  const { owner, repo } = c.req.param();

  let body: CreateWebhookRequest;
  try {
    body = await c.req.json<CreateWebhookRequest>();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }

  if (!validWebhookFields(body) || typeof body.url !== "string") {
    return writeError(c, badRequest("invalid webhook configuration"));
  }
  try {
    const created = await service().createWebhook(actor, owner, repo, {
      url: body.url,
      secret: body.secret ?? "",
      events: body.events ?? [],
      is_active: body.is_active ?? true,
    });
    return writeJSON(c, 201, mapWebhookResponse(created));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// GET /api/repos/:owner/:repo/hooks/:id
app.get("/api/repos/:owner/:repo/hooks/:id", async (c) => {
  const actor = getUser(c);
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  try {
    const hook = await service().getWebhook(actor, owner, repo, webhookId);
    return writeJSON(c, 200, mapWebhookResponse(hook));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// PATCH /api/repos/:owner/:repo/hooks/:id
app.patch("/api/repos/:owner/:repo/hooks/:id", async (c) => {
  const actor = getUser(c);
  if (!actor) {
    return writeError(c, unauthorized("authentication required"));
  }
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  let body: PatchWebhookRequest;
  try {
    body = await c.req.json<PatchWebhookRequest>();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }

  if (!validWebhookFields(body)) {
    return writeError(c, badRequest("invalid webhook configuration"));
  }
  try {
    const updated = await service().updateWebhook(
      actor,
      owner,
      repo,
      webhookId,
      {
        url: body.url,
        secret: body.secret,
        events: body.events,
        is_active: body.is_active,
      },
    );
    return writeJSON(c, 200, mapWebhookResponse(updated));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// DELETE /api/repos/:owner/:repo/hooks/:id
app.delete("/api/repos/:owner/:repo/hooks/:id", async (c) => {
  const actor = getUser(c);
  if (!actor) {
    return writeError(c, unauthorized("authentication required"));
  }
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  try {
    await service().deleteWebhook(actor, owner, repo, webhookId);
    return c.body(null, 204);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/repos/:owner/:repo/hooks/:id/tests
app.post("/api/repos/:owner/:repo/hooks/:id/tests", async (c) => {
  const actor = getUser(c);
  if (!actor) {
    return writeError(c, unauthorized("authentication required"));
  }
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  try {
    await service().testWebhook(actor, owner, repo, webhookId);
    return c.body(null, 204);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/repos/:owner/:repo/hooks/:id/receive (inbound webhook)
app.post("/api/repos/:owner/:repo/hooks/:id/receive", async (c) => {
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  let payload: Uint8Array;
  try {
    const arrayBuf = await c.req.arrayBuffer();
    if (arrayBuf.byteLength > MAX_REQUEST_BODY_SIZE) {
      return writeError(c, badRequest("invalid webhook payload"));
    }
    payload = new Uint8Array(arrayBuf);
  } catch {
    return writeError(c, badRequest("invalid webhook payload"));
  }

  const signature = (c.req.header(WEBHOOK_SIGNATURE_HEADER) ?? "").trim();
  if (!signature) {
    return writeError(c, unauthorized("missing webhook signature"));
  }

  try {
    await service().verifyInboundWebhookSignature(
      owner,
      repo,
      webhookId,
      payload,
      signature,
    );
    return c.body(null, 204);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// GET /api/repos/:owner/:repo/hooks/:id/deliveries
app.get("/api/repos/:owner/:repo/hooks/:id/deliveries", async (c) => {
  const actor = getUser(c);
  const { owner, repo, id } = c.req.param();

  const webhookId = parseInt(id, 10);
  if (isNaN(webhookId)) {
    return writeError(c, badRequest("invalid webhook id"));
  }

  const query = new URL(c.req.url).searchParams;
  const { cursor, limit } = parseWebhookDeliveryPagination(query);
  // Convert cursor-based pagination to page-based
  const page = cursor ? Math.max(1, Math.ceil(parseInt(cursor, 10) / limit)) : 1;

  try {
    const deliveries = await service().listWebhookDeliveries(
      actor,
      owner,
      repo,
      webhookId,
      page,
      limit,
    );
    return writeJSON(c, 200, deliveries.map(row => ({
      id: Number.isSafeInteger(Number(row.id)) ? Number(row.id) : row.id,
      webhook_id: Number.isSafeInteger(Number(row.webhookId)) ? Number(row.webhookId) : row.webhookId,
      event_type: row.eventType,
      payload: row.payload,
      status: row.status,
      response_status: row.responseStatus,
      response_body: row.responseBody,
      attempts: row.attempts,
      delivered_at: row.deliveredAt,
      next_retry_at: row.nextRetryAt,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    })));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

export default app;
