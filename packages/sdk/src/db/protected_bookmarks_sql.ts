import { Sql } from "postgres";

export const upsertProtectedBookmarkQuery = `-- name: UpsertProtectedBookmark :one
INSERT INTO protected_bookmarks (
    repository_id,
    pattern,
    require_review,
    required_approvals,
    required_checks,
    require_status_checks,
    required_status_contexts,
    dismiss_stale_reviews,
    restrict_push_teams
)
VALUES (
    $1,
    $2,
    $3,
    $4,
    COALESCE($5::text[], '{}'::text[]),
    $6,
    COALESCE($7::text[], '{}'::text[]),
    $8,
    COALESCE($9::text[], '{}'::text[])
)
ON CONFLICT (repository_id, pattern)
DO UPDATE SET
    require_review = EXCLUDED.require_review,
    required_approvals = EXCLUDED.required_approvals,
    required_checks = EXCLUDED.required_checks,
    require_status_checks = EXCLUDED.require_status_checks,
    required_status_contexts = EXCLUDED.required_status_contexts,
    dismiss_stale_reviews = EXCLUDED.dismiss_stale_reviews,
    restrict_push_teams = EXCLUDED.restrict_push_teams,
    updated_at = NOW()
RETURNING id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push`;

export interface UpsertProtectedBookmarkArgs {
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
}

export interface UpsertProtectedBookmarkRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function upsertProtectedBookmark(sql: Pick<Sql, "unsafe">, args: UpsertProtectedBookmarkArgs): Promise<UpsertProtectedBookmarkRow | null> {
    const rows = await sql.unsafe(upsertProtectedBookmarkQuery, [args.repositoryId, args.pattern, args.requireReview, args.requiredApprovals, args.requiredChecks, args.requireStatusChecks, args.requiredStatusContexts, args.dismissStaleReviews, args.restrictPushTeams]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    };
}

export const listProtectedBookmarksByRepoQuery = `-- name: ListProtectedBookmarksByRepo :many
SELECT id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push
FROM protected_bookmarks
WHERE repository_id = $1
ORDER BY pattern ASC
LIMIT $3
OFFSET $2`;

export interface ListProtectedBookmarksByRepoArgs {
    repositoryId: string;
    pageOffset: string;
    pageSize: string;
}

export interface ListProtectedBookmarksByRepoRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function listProtectedBookmarksByRepo(sql: Sql, args: ListProtectedBookmarksByRepoArgs): Promise<ListProtectedBookmarksByRepoRow[]> {
    return (await sql.unsafe(listProtectedBookmarksByRepoQuery, [args.repositoryId, args.pageOffset, args.pageSize]).values()).map(row => ({
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    }));
}

export const listAllProtectedBookmarksByRepoQuery = `-- name: ListAllProtectedBookmarksByRepo :many
SELECT id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push
FROM protected_bookmarks
WHERE repository_id = $1
ORDER BY pattern ASC`;

export interface ListAllProtectedBookmarksByRepoArgs {
    repositoryId: string;
}

export interface ListAllProtectedBookmarksByRepoRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function listAllProtectedBookmarksByRepo(sql: Sql, args: ListAllProtectedBookmarksByRepoArgs): Promise<ListAllProtectedBookmarksByRepoRow[]> {
    return (await sql.unsafe(listAllProtectedBookmarksByRepoQuery, [args.repositoryId]).values()).map(row => ({
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    }));
}

export const deleteProtectedBookmarkByPatternQuery = `-- name: DeleteProtectedBookmarkByPattern :execrows
DELETE FROM protected_bookmarks
WHERE repository_id = $1
  AND pattern = $2`;

export interface DeleteProtectedBookmarkByPatternArgs {
    repositoryId: string;
    pattern: string;
}

export const createBookmarkProtectionQuery = `-- name: CreateBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = $7
      AND r.user_id IS NOT DISTINCT FROM $8::bigint
      AND r.org_id IS NOT DISTINCT FROM $9::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
INSERT INTO protected_bookmarks (
    repository_id, pattern, require_review, required_approvals, require_status_checks,
    dismiss_stale_reviews, block_force_push
)
SELECT target.id, $1::varchar, $2::boolean,
       $3::bigint, $4::boolean,
       $5::boolean, $6::boolean
FROM target
RETURNING id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push`;

export interface CreateBookmarkProtectionArgs {
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requireStatusChecks: boolean;
    dismissStaleReviews: boolean;
    blockForcePush: boolean;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
}

export interface CreateBookmarkProtectionRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function createBookmarkProtection(sql: Sql, args: CreateBookmarkProtectionArgs): Promise<CreateBookmarkProtectionRow | null> {
    const rows = await sql.unsafe(createBookmarkProtectionQuery, [args.pattern, args.requireReview, args.requiredApprovals, args.requireStatusChecks, args.dismissStaleReviews, args.blockForcePush, args.repositoryId, args.ownerId, args.orgId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    };
}

export const getBookmarkProtectionQuery = `-- name: GetBookmarkProtection :one
SELECT id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push FROM protected_bookmarks
WHERE repository_id = $1 AND id = $2`;

export interface GetBookmarkProtectionArgs {
    repositoryId: string;
    id: string;
}

export interface GetBookmarkProtectionRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function getBookmarkProtection(sql: Sql, args: GetBookmarkProtectionArgs): Promise<GetBookmarkProtectionRow | null> {
    const rows = await sql.unsafe(getBookmarkProtectionQuery, [args.repositoryId, args.id]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    };
}

export const patchBookmarkProtectionQuery = `-- name: PatchBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = $8
      AND r.user_id IS NOT DISTINCT FROM $9::bigint
      AND r.org_id IS NOT DISTINCT FROM $10::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
UPDATE protected_bookmarks SET
    pattern = COALESCE($1::varchar, pattern),
    require_review = COALESCE($2::boolean, require_review),
    required_approvals = COALESCE($3::bigint, required_approvals),
    require_status_checks = COALESCE($4::boolean, require_status_checks),
    dismiss_stale_reviews = COALESCE($5::boolean, dismiss_stale_reviews),
    block_force_push = COALESCE($6::boolean, block_force_push),
    updated_at = NOW()
WHERE repository_id = (SELECT target.id FROM target) AND protected_bookmarks.id = $7
RETURNING id, repository_id, pattern, require_review, required_approvals, required_checks, require_status_checks, required_status_contexts, dismiss_stale_reviews, restrict_push_teams, created_at, updated_at, block_force_push`;

export interface PatchBookmarkProtectionArgs {
    pattern: string | null;
    requireReview: boolean | null;
    requiredApprovals: string | null;
    requireStatusChecks: boolean | null;
    dismissStaleReviews: boolean | null;
    blockForcePush: boolean | null;
    id: string;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
}

export interface PatchBookmarkProtectionRow {
    id: string;
    repositoryId: string;
    pattern: string;
    requireReview: boolean;
    requiredApprovals: string;
    requiredChecks: string[];
    requireStatusChecks: boolean;
    requiredStatusContexts: string[];
    dismissStaleReviews: boolean;
    restrictPushTeams: string[];
    createdAt: Date;
    updatedAt: Date;
    blockForcePush: boolean;
}

export async function patchBookmarkProtection(sql: Sql, args: PatchBookmarkProtectionArgs): Promise<PatchBookmarkProtectionRow | null> {
    const rows = await sql.unsafe(patchBookmarkProtectionQuery, [args.pattern, args.requireReview, args.requiredApprovals, args.requireStatusChecks, args.dismissStaleReviews, args.blockForcePush, args.id, args.repositoryId, args.ownerId, args.orgId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        repositoryId: row[1],
        pattern: row[2],
        requireReview: row[3],
        requiredApprovals: row[4],
        requiredChecks: row[5],
        requireStatusChecks: row[6],
        requiredStatusContexts: row[7],
        dismissStaleReviews: row[8],
        restrictPushTeams: row[9],
        createdAt: row[10],
        updatedAt: row[11],
        blockForcePush: row[12]
    };
}

export const deleteBookmarkProtectionQuery = `-- name: DeleteBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = $2
      AND r.user_id IS NOT DISTINCT FROM $3::bigint
      AND r.org_id IS NOT DISTINCT FROM $4::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
DELETE FROM protected_bookmarks
WHERE repository_id = (SELECT target.id FROM target) AND protected_bookmarks.id = $1
RETURNING id`;

export interface DeleteBookmarkProtectionArgs {
    id: string;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
}

export interface DeleteBookmarkProtectionRow {
    id: string;
}

export async function deleteBookmarkProtection(sql: Sql, args: DeleteBookmarkProtectionArgs): Promise<DeleteBookmarkProtectionRow | null> {
    const rows = await sql.unsafe(deleteBookmarkProtectionQuery, [args.id, args.repositoryId, args.ownerId, args.orgId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0]
    };
}

