import type { Sql } from "postgres";
import {
  createBookmarkProtection,
  deleteBookmarkProtection,
  getBookmarkProtection,
  listProtectedBookmarksByRepo,
  patchBookmarkProtection,
  type GetBookmarkProtectionRow,
} from "../db/protected_bookmarks_sql";
import { badRequest, conflict, notFound } from "../lib/errors";

const fields = new Set([
  "pattern", "require_review", "require_approvals", "required_approvals",
  "require_status_checks", "dismiss_stale_reviews", "block_force_push", "no_force_push",
]);

// jjhub api -f supplies strings. Accept the corresponding JSON primitives too,
// but never silently coerce invalid input to false or zero.
function parseRule(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw badRequest("expected a bookmark protection object");
  }
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).length || Object.keys(body).some(key => !fields.has(key))) {
    throw badRequest("expected supported bookmark protection fields");
  }
  function field(name: string, alias: string) {
    if (body[name] !== undefined && body[alias] !== undefined) {
      throw badRequest(`provide only one of ${name} and ${alias}`);
    }
    return body[name] === undefined ? body[alias] : body[name];
  }
  function boolean(value: unknown, name: string) {
    if (value === undefined) return null;
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    throw badRequest(`${name} must be a boolean`);
  }

  let pattern: string | null = null;
  if (body.pattern !== undefined) {
    if (typeof body.pattern !== "string") throw badRequest("invalid pattern");
    pattern = body.pattern.trim();
    if (!pattern || pattern.length > 255 || /[\s\x00-\x1f\x7f\[\]\\]/.test(pattern)) {
      throw badRequest("invalid pattern");
    }
  }
  let requiredApprovals: string | null = null;
  const count = field("require_approvals", "required_approvals");
  if (count !== undefined) {
    if ((typeof count !== "number" && typeof count !== "string")
        || !/^\d+$/.test(String(count)) || !Number.isSafeInteger(Number(count))) {
      throw badRequest("require_approvals must be a non-negative integer");
    }
    requiredApprovals = String(count);
  }

  return {
    pattern, requiredApprovals,
    requireReview: boolean(body.require_review, "require_review"),
    requireStatusChecks: boolean(body.require_status_checks, "require_status_checks"),
    dismissStaleReviews: boolean(body.dismiss_stale_reviews, "dismiss_stale_reviews"),
    blockForcePush: boolean(field("block_force_push", "no_force_push"), "block_force_push"),
  };
}

function present(rule: GetBookmarkProtectionRow | null) {
  if (!rule) throw notFound("bookmark protection not found");
  return {
    id: Number(rule.id),
    pattern: rule.pattern,
    require_review: rule.requireReview,
    require_approvals: Number(rule.requiredApprovals),
    required_approvals: Number(rule.requiredApprovals),
    require_status_checks: rule.requireStatusChecks,
    dismiss_stale_reviews: rule.dismissStaleReviews,
    block_force_push: rule.blockForcePush,
    no_force_push: rule.blockForcePush,
    required_checks: rule.requiredChecks,
    required_status_contexts: rule.requiredStatusContexts,
    restrict_push_teams: rule.restrictPushTeams,
    created_at: rule.createdAt,
    updated_at: rule.updatedAt,
  };
}

type AuthorizedRepository = { repositoryId: string; ownerId: string | null; orgId: string | null };

function mapConflict(err: unknown): never {
  if ((err as { code?: string }).code === "23505") {
    throw conflict("bookmark protection already exists");
  }
  throw err;
}

export class ProtectedBookmarkService {
  constructor(private readonly sql: Sql) {}

  async list(repositoryId: string, offset: number, limit: number) {
    const rows = await listProtectedBookmarksByRepo(this.sql, {
      repositoryId, pageOffset: String(offset), pageSize: String(limit),
    });
    return rows.map(present);
  }

  async get(repositoryId: string, id: string) {
    return present(await getBookmarkProtection(this.sql, { repositoryId, id }));
  }

  async create(repo: AuthorizedRepository, input: unknown) {
    const rule = parseRule(input);
    if (!rule.pattern) throw badRequest("pattern is required");
    const row = await createBookmarkProtection(this.sql, {
      ...repo,
      pattern: rule.pattern,
      requireReview: rule.requireReview ?? true,
      requiredApprovals: rule.requiredApprovals ?? "1",
      requireStatusChecks: rule.requireStatusChecks ?? false,
      dismissStaleReviews: rule.dismissStaleReviews ?? false,
      blockForcePush: rule.blockForcePush ?? false,
    }).catch(mapConflict);
    if (!row) throw notFound("repository not found");
    return present(row);
  }

  async update(repo: AuthorizedRepository, id: string, input: unknown) {
    const patch = parseRule(input);
    return present(await patchBookmarkProtection(this.sql, { ...repo, id, ...patch }).catch(mapConflict));
  }

  async remove(repo: AuthorizedRepository, id: string) {
    if (!await deleteBookmarkProtection(this.sql, { ...repo, id })) {
      throw notFound("bookmark protection not found");
    }
  }
}
