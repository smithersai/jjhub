import { Hono } from "hono";
import {
  getUser,
  badRequest,
  unauthorized,
  writeError,
  writeJSON,
  writeRouteError,
} from "@jjhub/sdk";
import { requireTokenScope } from "../lib/token-scope";
import { getServices } from "../services";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// The raw CLI submits one string per field. JSON clients send an array.
function redirectUris(value: unknown): string[] {
  if (typeof value === "string") return value.split(",").map(uri => uri.trim());
  if (!Array.isArray(value) || !value.every(uri => typeof uri === "string")) {
    throw badRequest("redirect_uris must contain redirect URLs");
  }
  return value;
}

interface TokenRequest {
  grant_type: string;
  code?: string;
  redirect_uri?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  code_verifier?: string;
}

interface RevokeRequest {
  token: string;
}

/** Lazily resolve the OAuth2 service from the registry on each request. */
function service() {
  return getServices().oauth2;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Parse Basic Auth header and return [username, password] or null.
 */
function parseBasicAuth(
  header: string | undefined,
): [string, string] | null {
  if (!header || !header.startsWith("Basic ")) return null;
  try {
    const decoded = atob(header.slice(6));
    const idx = decoded.indexOf(":");
    if (idx < 0) return null;
    return [decoded.slice(0, idx), decoded.slice(idx + 1)];
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = new Hono();

const applications = new Hono();

applications.onError((error, c) => writeRouteError(c, error));
applications.use("*", async (c, next) => {
  if (!getUser(c)) return writeError(c, unauthorized("authentication required"));
  requireTokenScope(c, c.req.method === "GET" || c.req.method === "HEAD" ? "read:user" : "write:user");
  return next();
});

function applicationId(raw: string) {
  const id = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) throw badRequest("invalid application id");
  return id;
}

async function applicationBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("invalid request body");
  return body;
}

applications.post("/", async c => {
  const body = await applicationBody(c.req.raw);
  const confidential = body.confidential ?? body.confidential_client ??
    (c.req.path === "/api/user/applications/oauth2" ? true : undefined);
  if (typeof body.name !== "string" || typeof confidential !== "boolean") {
    throw badRequest("name and confidential client type are required");
  }
  if (body.scopes !== undefined && (!Array.isArray(body.scopes) || !body.scopes.every(s => typeof s === "string"))) {
    throw badRequest("invalid scopes");
  }
  const result = await service().createApplication(getUser(c)!.id, {
    name: body.name,
    redirect_uris: redirectUris(body.redirect_uris),
    confidential,
    scopes: body.scopes,
  });
  return writeJSON(c, 201, result);
});

applications.get("/", async c =>
  writeJSON(c, 200, await service().listApplications(getUser(c)!.id)));

applications.get("/:id", async c =>
  writeJSON(c, 200, await service().getApplication(applicationId(c.req.param("id")), getUser(c)!.id)));

applications.patch("/:id", async c => {
  const body = await applicationBody(c.req.raw);
  if (Object.keys(body).some(key => key !== "redirect_uris")) {
    throw badRequest("only redirect_uris can be updated");
  }
  const result = await service().updateRedirectUris(
    applicationId(c.req.param("id")), getUser(c)!.id, redirectUris(body.redirect_uris),
  );
  return writeJSON(c, 200, result);
});

applications.delete("/:id", async c => {
  await service().deleteApplication(applicationId(c.req.param("id")), getUser(c)!.id);
  return c.body(null, 204);
});

app.route("/api/oauth2/applications", applications);
app.route("/api/user/applications/oauth2", applications);

// GET /api/oauth2/authorize
app.get("/api/oauth2/authorize", async (c) => {
  const user = getUser(c);
  if (!user) {
    return writeError(c, unauthorized("authentication required"));
  }

  const query = new URL(c.req.url).searchParams;
  const responseType = query.get("response_type") ?? "";
  const clientId = query.get("client_id") ?? "";
  const redirectUri = query.get("redirect_uri") ?? "";
  const scope = query.get("scope") ?? "";
  const state = query.get("state") ?? "";
  const codeChallenge = query.get("code_challenge") ?? "";
  const codeChallengeMethod = query.get("code_challenge_method") ?? "";

  if (responseType !== "code") {
    return writeError(c, badRequest("response_type must be 'code'"));
  }
  if (!clientId.trim()) {
    return writeError(c, badRequest("client_id is required"));
  }
  if (!redirectUri.trim()) {
    return writeError(c, badRequest("redirect_uri is required"));
  }

  try {
    const result = await service().authorize(
      user.id,
      clientId,
      redirectUri,
      scope,
      codeChallenge,
      codeChallengeMethod,
    );

    const resp: Record<string, string> = { code: result.code };
    if (state) {
      resp.state = state;
    }

    return writeJSON(c, 200, resp);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/oauth2/token
// Supports both application/json and application/x-www-form-urlencoded (per RFC 6749).
app.post("/api/oauth2/token", async (c) => {
  let req: TokenRequest;

  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.startsWith("application/x-www-form-urlencoded")) {
    const formData = await c.req.parseBody();
    req = {
      grant_type: String(formData.grant_type ?? ""),
      code: String(formData.code ?? ""),
      redirect_uri: String(formData.redirect_uri ?? ""),
      client_id: String(formData.client_id ?? ""),
      client_secret: String(formData.client_secret ?? ""),
      refresh_token: String(formData.refresh_token ?? ""),
      code_verifier: String(formData.code_verifier ?? ""),
    };
  } else {
    try {
      req = await c.req.json<TokenRequest>();
    } catch {
      return writeError(c, badRequest("invalid request body"));
    }
  }

  // Extract client credentials from Basic auth if not in body
  if (!req.client_id || !req.client_secret) {
    const basicAuth = parseBasicAuth(c.req.header("Authorization"));
    if (basicAuth) {
      if (!req.client_id) req.client_id = basicAuth[0];
      if (!req.client_secret) req.client_secret = basicAuth[1];
    }
  }

  try {
    switch (req.grant_type) {
      case "authorization_code": {
        if (!(req.code ?? "").trim()) {
          return writeError(c, badRequest("code is required"));
        }
        if (!(req.client_id ?? "").trim()) {
          return writeError(c, badRequest("client_id is required"));
        }

        const result = await service().exchangeCode(
          req.client_id!,
          req.client_secret ?? "",
          req.code!,
          req.redirect_uri ?? "",
          req.code_verifier ?? "",
        );
        return writeJSON(c, 200, result);
      }

      case "refresh_token": {
        if (!(req.refresh_token ?? "").trim()) {
          return writeError(c, badRequest("refresh_token is required"));
        }
        if (!(req.client_id ?? "").trim()) {
          return writeError(c, badRequest("client_id is required"));
        }

        const result = await service().refreshToken(
          req.client_id!,
          req.client_secret ?? "",
          req.refresh_token!,
        );
        return writeJSON(c, 200, result);
      }

      default:
        return writeError(
          c,
          badRequest(
            "unsupported grant_type, must be 'authorization_code' or 'refresh_token'",
          ),
        );
    }
  } catch (err) {
    return writeRouteError(c, err);
  }
});

// POST /api/oauth2/revoke (RFC 7009)
// Supports both application/json and application/x-www-form-urlencoded.
app.post("/api/oauth2/revoke", async (c) => {
  let req: RevokeRequest;

  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.startsWith("application/x-www-form-urlencoded")) {
    const formData = await c.req.parseBody();
    req = { token: String(formData.token ?? "") };
  } else {
    try {
      req = await c.req.json<RevokeRequest>();
    } catch {
      return writeError(c, badRequest("invalid request body"));
    }
  }

  if (!(req.token ?? "").trim()) {
    return writeError(c, badRequest("token is required"));
  }

  try {
    await service().revokeToken(req.token);
    return c.body(null, 200);
  } catch (err) {
    return writeRouteError(c, err);
  }
});

export default app;
