-- name: ListRepoCollaborators :many
SELECT u.id, u.username, c.permission
FROM collaborators c JOIN users u ON u.id = c.user_id
WHERE c.repository_id = sqlc.arg(repository_id)
ORDER BY u.lower_username, u.id
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: CountRepoCollaborators :one
SELECT COUNT(*) AS total FROM collaborators WHERE repository_id = $1;

-- name: GetRepoCollaborator :one
SELECT u.id, u.username, c.permission
FROM collaborators c JOIN users u ON u.id = c.user_id
WHERE c.repository_id = sqlc.arg(repository_id)
  AND u.lower_username = sqlc.arg(lower_username);

-- name: SetRepoCollaborator :one
-- Serialize with transfers so a grant for the former owner cannot survive a move.
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
    FOR UPDATE
)
INSERT INTO collaborators (repository_id, user_id, permission)
SELECT target.id, sqlc.arg(user_id)::bigint, sqlc.arg(permission)::varchar FROM target
ON CONFLICT (repository_id, user_id) DO UPDATE SET permission = EXCLUDED.permission
RETURNING id;

-- name: RemoveRepoCollaborator :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
    FOR UPDATE
)
DELETE FROM collaborators c USING users u, target
WHERE c.repository_id = target.id AND c.user_id = u.id
  AND u.lower_username = sqlc.arg(lower_username)
RETURNING c.id;

-- name: GetRepoLandingSettings :one
SELECT r.landing_queue_mode,
       COALESCE(s.auto_delete_bookmark_on_land, FALSE)::boolean AS auto_delete_bookmark_on_land,
       COALESCE(s.require_approval_count, 0)::integer AS require_approval_count
FROM repositories r LEFT JOIN repository_landing_settings s ON s.repository_id = r.id
WHERE r.id = sqlc.arg(repository_id);

-- name: UpdateRepoLandingSettings :one
-- A single statement preserves omitted fields even across concurrent partial updates.
WITH updated AS (
    UPDATE repositories r
    SET landing_queue_mode = COALESCE(sqlc.narg(strategy)::varchar, r.landing_queue_mode),
        updated_at = NOW()
    WHERE r.id = sqlc.arg(repository_id)
      AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
      AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
    RETURNING r.id, r.landing_queue_mode
), settings AS (
    INSERT INTO repository_landing_settings AS s
        (repository_id, auto_delete_bookmark_on_land, require_approval_count)
    SELECT updated.id, COALESCE(sqlc.narg(auto_delete)::boolean, FALSE),
           COALESCE(sqlc.narg(approvals)::integer, 0)
    FROM updated
    ON CONFLICT (repository_id) DO UPDATE SET
        auto_delete_bookmark_on_land = COALESCE(sqlc.narg(auto_delete)::boolean, s.auto_delete_bookmark_on_land),
        require_approval_count = COALESCE(sqlc.narg(approvals)::integer, s.require_approval_count)
    RETURNING auto_delete_bookmark_on_land, require_approval_count
)
SELECT updated.landing_queue_mode, settings.auto_delete_bookmark_on_land, settings.require_approval_count
FROM updated CROSS JOIN settings;
