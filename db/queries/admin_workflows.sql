-- name: ListAdminWorkflowRuns :many
SELECT r.id, r.repository_id, r.workflow_definition_id, d.name AS workflow_name,
       d.path AS workflow_path, r.status, r.trigger_event, r.trigger_ref,
       r.trigger_commit_sha, r.started_at, r.completed_at, r.created_at, r.updated_at
FROM workflow_runs r
JOIN workflow_definitions d ON d.id = r.workflow_definition_id AND d.repository_id = r.repository_id
WHERE sqlc.arg(status_filter)::text = '' OR r.status = sqlc.arg(status_filter)
ORDER BY r.id DESC
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);

-- name: CountAdminWorkflowRuns :one
SELECT COUNT(*) AS count
FROM workflow_runs r
JOIN workflow_definitions d ON d.id = r.workflow_definition_id AND d.repository_id = r.repository_id
WHERE sqlc.arg(status_filter)::text = '' OR r.status = sqlc.arg(status_filter);
