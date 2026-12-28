-- name: UpsertProtectedBookmark :one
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
    sqlc.arg(repository_id),
    sqlc.arg(pattern),
    sqlc.arg(require_review),
    sqlc.arg(required_approvals),
    COALESCE(sqlc.arg(required_checks)::text[], '{}'::text[]),
    sqlc.arg(require_status_checks),
    COALESCE(sqlc.arg(required_status_contexts)::text[], '{}'::text[]),
    sqlc.arg(dismiss_stale_reviews),
    COALESCE(sqlc.arg(restrict_push_teams)::text[], '{}'::text[])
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
RETURNING *;

-- name: ListProtectedBookmarksByRepo :many
SELECT *
FROM protected_bookmarks
WHERE repository_id = $1
ORDER BY pattern ASC
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);

-- name: ListAllProtectedBookmarksByRepo :many
SELECT *
FROM protected_bookmarks
WHERE repository_id = $1
ORDER BY pattern ASC;

-- name: DeleteProtectedBookmarkByPattern :execrows
DELETE FROM protected_bookmarks
WHERE repository_id = $1
  AND pattern = $2;

-- name: CreateBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
INSERT INTO protected_bookmarks (
    repository_id, pattern, require_review, required_approvals, require_status_checks,
    dismiss_stale_reviews, block_force_push
)
SELECT target.id, sqlc.arg(pattern)::varchar, sqlc.arg(require_review)::boolean,
       sqlc.arg(required_approvals)::bigint, sqlc.arg(require_status_checks)::boolean,
       sqlc.arg(dismiss_stale_reviews)::boolean, sqlc.arg(block_force_push)::boolean
FROM target
RETURNING *;

-- name: GetBookmarkProtection :one
SELECT * FROM protected_bookmarks
WHERE repository_id = $1 AND id = $2;

-- name: PatchBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
UPDATE protected_bookmarks SET
    pattern = COALESCE(sqlc.narg(pattern)::varchar, pattern),
    require_review = COALESCE(sqlc.narg(require_review)::boolean, require_review),
    required_approvals = COALESCE(sqlc.narg(required_approvals)::bigint, required_approvals),
    require_status_checks = COALESCE(sqlc.narg(require_status_checks)::boolean, require_status_checks),
    dismiss_stale_reviews = COALESCE(sqlc.narg(dismiss_stale_reviews)::boolean, dismiss_stale_reviews),
    block_force_push = COALESCE(sqlc.narg(block_force_push)::boolean, block_force_push),
    updated_at = NOW()
WHERE repository_id = (SELECT target.id FROM target) AND protected_bookmarks.id = sqlc.arg(id)
RETURNING *;

-- name: DeleteBookmarkProtection :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
      AND NOT r.is_archived AND NOT r.is_mirror
    FOR UPDATE
)
DELETE FROM protected_bookmarks
WHERE repository_id = (SELECT target.id FROM target) AND protected_bookmarks.id = sqlc.arg(id)
RETURNING id;
