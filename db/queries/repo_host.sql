-- name: GetRepoHostLocation :one
SELECT COALESCE(u.username, o.name)::text AS owner_name, r.name
FROM repositories AS r
LEFT JOIN users AS u ON u.id = r.user_id
LEFT JOIN organizations AS o ON o.id = r.org_id
WHERE r.id = sqlc.arg(id)
  AND r.user_id IS NOT DISTINCT FROM sqlc.narg(owner_id)::bigint
  AND r.org_id IS NOT DISTINCT FROM sqlc.narg(org_id)::bigint
  AND r.name = sqlc.arg(name);
