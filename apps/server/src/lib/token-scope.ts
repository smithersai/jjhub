import type { Context } from "hono";
import { forbidden, getAuthInfo, normalizeTokenScope } from "@jjhub/sdk";

type Resource = "repository" | "user" | "organization";
type Scope = `${"read" | "write"}:${Resource}`;

/**
 * Token scopes narrow the user's permissions. A session still goes through
 * the route's own authentication and resource authorization checks.
 */
export function requireTokenScope(c: Context, required: Scope): void {
  const auth = getAuthInfo(c);
  if (!auth?.isTokenAuth) return;
  if (!tokenHasScope(auth.rawScopes, required)) {
    throw forbidden(`insufficient ${required.split(":")[1]} scope`);
  }
}

export function tokenHasScope(rawScopes: string, required: Scope): boolean {
  const [, resource] = required.split(":");
  for (const scope of rawScopes.split(/[,\s]+/).map(normalizeTokenScope)) {
    if (scope === "all" || scope === required || scope === `write:${resource}`) return true;
  }
  return false;
}
