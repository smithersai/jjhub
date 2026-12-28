import { Hono, type Context } from "hono";
import {
  getAuthInfo,
  getUser,
  forbidden,
  type AuthUser,
  badRequest,
  unauthorized,
  writeError,
  writeJSON,
  writeRouteError,
} from "@jjhub/sdk";
import { Result } from "better-result";
import { getServices } from "../services";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface AdminCreateUserRequest {
  username: string;
  email: string;
  display_name: string;
}

interface PatchUserAdminRequest {
  is_admin: boolean;
}

interface PostUserTokenRequest {
  name: string;
  scopes: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function requireAdmin(
  c: Context,
  scope?: "read" | "write",
): { error: Response } | { error?: never; user: AuthUser } {
  const user = getUser(c);
  if (!user) {
    return { error: writeError(c, unauthorized("authentication required")) };
  }
  if (!user.isAdmin) {
    return { error: writeError(c, unauthorized("admin access required")) };
  }
  const auth = getAuthInfo(c);
  if (scope && auth?.isTokenAuth) {
    const allowed = ["all", "admin", "write:admin", "admin:write"];
    if (scope === "read") allowed.push("read:admin", "admin:read");
    if (!auth.rawScopes.toLowerCase().split(/[,\s]+/).some(s => allowed.includes(s))) {
      return { error: writeError(c, forbidden("insufficient admin scope")) };
    }
  }
  return { user };
}

function adminRoute(
  scope: "read" | "write",
  handler: (c: Context, user: AuthUser) => Promise<Response>,
) {
  return async (c: Context) => {
    const admin = requireAdmin(c, scope);
    if (admin.error) return admin.error;
    try {
      return await handler(c, admin.user);
    } catch (err) {
      return writeRouteError(c, err);
    }
  };
}

function unwrap<T, E>(result: Result<T, E>): T {
  if (result.isErr()) throw result.error;
  return result.value;
}

function pagination(c: Context, statuses: string[] = []) {
  const page = c.req.query("page") ?? "1";
  const size = c.req.query("per_page") ?? c.req.query("limit") ?? "30";
  for (const value of [page, size]) {
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
      throw badRequest("invalid pagination");
    }
  }
  const limit = Math.min(Number(size), 50);
  const offset = (Number(page) - 1) * limit;
  if (!Number.isSafeInteger(offset)) throw badRequest("invalid page");
  const statusFilter = (c.req.query("status") ?? "").trim();
  if (statusFilter && !statuses.includes(statusFilter)) throw badRequest("invalid status");
  return { pageSize: String(limit), pageOffset: String(offset), statusFilter };
}

async function readBody(c: Context) {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("invalid request body");
  }
  return (field: string): string => {
    const value = (body as Record<string, unknown>)[field];
    if (value === undefined) return "";
    if (typeof value !== "string") throw badRequest("invalid " + field);
    return value.trim();
  };
}

// ---------------------------------------------------------------------------
// Remaining stubs for account mutations, organization, repository and audit routes.
// ---------------------------------------------------------------------------

const userService = {
  createUser: async (_input: any): Promise<any> => ({}),
  deleteUser: async (_username: string): Promise<void> => {},
  setUserAdmin: async (
    _username: string,
    _isAdmin: boolean,
  ): Promise<any> => ({}),
  createTokenForUser: async (
    _username: string,
    _req: any,
  ): Promise<any> => ({}),
};

const repoService = {
  listAllRepos: async (
    _input: any,
  ): Promise<{ items: any[]; total: number }> => ({ items: [], total: 0 }),
};

const orgService = {
  listAllOrgs: async (
    _input: any,
  ): Promise<{ items: any[]; total: number }> => ({ items: [], total: 0 }),
};

const auditService = {
  listAuditLogs: async (
    _since: string,
    _offset: number,
    _limit: number,
  ): Promise<any[]> => [],
};

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = new Hono();

app.get("/api/admin/runners", adminRoute("read", async c => {
  const page = pagination(c, ["idle", "busy", "offline", "draining"]);
  const { items, total } = unwrap(await getServices().admin.listRunners(page));
  c.header("X-Total-Count", String(total));
  return writeJSON(c, 200, items);
}));

app.get("/api/admin/workflows/runs", adminRoute("read", async c => {
  const page = pagination(c, ["queued", "running", "success", "failure", "cancelled"]);
  const { items, total } = unwrap(await getServices().admin.listWorkflowRuns(page));
  c.header("X-Total-Count", String(total));
  return writeJSON(c, 200, items);
}));

// ----------------------------- Users ---------------------------------------

app.get("/api/admin/users", adminRoute("read", async c => {
  const { items, total } = unwrap(await getServices().admin.listUsers(pagination(c)));
  c.header("X-Total-Count", String(total));
  return writeJSON(c, 200, items);
}));

// POST /api/admin/users
app.post("/api/admin/users", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  let body: AdminCreateUserRequest;
  try {
    body = await c.req.json<AdminCreateUserRequest>();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }

  try {
    const profile = await userService.createUser({
      username: (body.username ?? "").trim(),
      email: (body.email ?? "").trim(),
      displayName: (body.display_name ?? "").trim(),
    });
    return writeJSON(c, 201, profile);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// DELETE /api/admin/users/:username
app.delete("/api/admin/users/:username", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const { username } = c.req.param();
  if (!username.trim()) {
    return writeError(c, badRequest("username is required"));
  }

  try {
    await userService.deleteUser(username);
    return c.body(null, 204);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// PATCH /api/admin/users/:username/admin
app.patch("/api/admin/users/:username/admin", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const { username } = c.req.param();
  if (!username.trim()) {
    return writeError(c, badRequest("username is required"));
  }

  let body: PatchUserAdminRequest;
  try {
    body = await c.req.json<PatchUserAdminRequest>();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }

  try {
    const profile = await userService.setUserAdmin(username, body.is_admin);
    return writeJSON(c, 200, profile);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/admin/users/:username/tokens
app.post("/api/admin/users/:username/tokens", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const { username } = c.req.param();
  if (!username.trim()) {
    return writeError(c, badRequest("username is required"));
  }

  let body: PostUserTokenRequest;
  try {
    body = await c.req.json<PostUserTokenRequest>();
  } catch {
    return writeError(c, badRequest("invalid request body"));
  }

  try {
    const result = await userService.createTokenForUser(username, {
      name: body.name,
      scopes: body.scopes,
    });
    return writeJSON(c, 201, result);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// ----------------------------- Orgs ----------------------------------------

// GET /api/admin/orgs
app.get("/api/admin/orgs", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const query = new URL(c.req.url).searchParams;
  const page = parseInt(query.get("page") ?? "1", 10);
  const perPage = Math.min(parseInt(query.get("per_page") ?? "30", 10), 50);

  try {
    const { items, total } = await orgService.listAllOrgs({ page, perPage });
    c.header("X-Total-Count", String(total));
    return writeJSON(c, 200, items);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// ----------------------------- Repos ---------------------------------------

// GET /api/admin/repos
app.get("/api/admin/repos", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const query = new URL(c.req.url).searchParams;
  const page = parseInt(query.get("page") ?? "1", 10);
  const perPage = Math.min(parseInt(query.get("per_page") ?? "30", 10), 50);

  try {
    const { items, total } = await repoService.listAllRepos({ page, perPage });
    c.header("X-Total-Count", String(total));
    return writeJSON(c, 200, items);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// ----------------------------- Audit Logs ----------------------------------

// GET /api/admin/audit-logs
app.get("/api/admin/audit-logs", async (c) => {
  const { error } = requireAdmin(c);
  if (error) return error;

  const query = new URL(c.req.url).searchParams;
  const sinceStr = (query.get("since") ?? "").trim();

  if (!sinceStr) {
    return writeError(c, badRequest("since parameter is required"));
  }

  // Validate since format: RFC3339 or YYYY-MM-DD
  const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
  if (!rfc3339.test(sinceStr) && !dateOnly.test(sinceStr)) {
    return writeError(
      c,
      badRequest("invalid since format, expected RFC3339 or YYYY-MM-DD"),
    );
  }

  // Verify the date is actually parseable
  const parsed = new Date(sinceStr);
  if (isNaN(parsed.getTime())) {
    return writeError(
      c,
      badRequest("invalid since format, expected RFC3339 or YYYY-MM-DD"),
    );
  }

  const page = parseInt(query.get("page") ?? "1", 10);
  // Audit log defaults to 50 per page (matching Go: if limit == 30 { limit = 50 })
  let perPage = parseInt(query.get("per_page") ?? "50", 10);
  perPage = Math.min(perPage, 100);

  const offset = (page - 1) * perPage;

  try {
    const logs = await auditService.listAuditLogs(sinceStr, offset, perPage);
    return writeJSON(c, 200, logs);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// ----------------------------- Alpha Access --------------------------------

app.post("/api/alpha/waitlist", async c => {
  try {
    const field = await readBody(c);
    const result = await getServices().admin.joinWaitlist(field("email"), field("note"), field("source"));
    return writeJSON(c, 201, unwrap(result));
  } catch (err) {
    return writeRouteError(c, err);
  }
});

app.get("/api/admin/alpha/waitlist", adminRoute("read", async c => {
  const page = pagination(c, ["pending", "approved", "rejected"]);
  const entries = unwrap(await getServices().admin.listWaitlist(page));
  c.header("X-Total-Count", String(entries.total));
  return writeJSON(c, 200, entries);
}));

app.post("/api/admin/alpha/waitlist/approve", adminRoute("write", async (c, user) => {
  const field = await readBody(c);
  const result = await getServices().admin.approveWaitlist(field("email"), user.id);
  return writeJSON(c, 200, unwrap(result));
}));

app.get("/api/admin/alpha/whitelist", adminRoute("read", async c => {
  return writeJSON(c, 200, unwrap(await getServices().admin.listWhitelist()));
}));

app.post("/api/admin/alpha/whitelist", adminRoute("write", async (c, user) => {
  const field = await readBody(c);
  const result = await getServices().admin.addWhitelist(field("identity_type"), field("identity_value"), user.id);
  return writeJSON(c, 201, unwrap(result));
}));

app.delete("/api/admin/alpha/whitelist/:identity_type/:identity_value", adminRoute("write", async c => {
  const { identity_type, identity_value } = c.req.param();
  unwrap(await getServices().admin.removeWhitelist(identity_type ?? "", identity_value ?? ""));
  return c.body(null, 204);
}));

export default app;
