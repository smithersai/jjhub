-- name: AddIssueDependency :one
INSERT INTO issue_dependencies (issue_id, depends_on_issue_id)
VALUES ($1, $2)
RETURNING *;

-- name: ListIssueDependencies :many
SELECT *
FROM issue_dependencies
WHERE issue_id = $1
ORDER BY depends_on_issue_id ASC;

-- name: ListIssueDependents :many
SELECT *
FROM issue_dependencies
WHERE depends_on_issue_id = $1
ORDER BY issue_id ASC;

-- name: DeleteIssueDependency :exec
DELETE FROM issue_dependencies
WHERE issue_id = $1
  AND depends_on_issue_id = $2;

-- name: DeleteAllIssueDependencies :exec
DELETE FROM issue_dependencies
WHERE issue_id = $1;

-- name: CheckIssueDependency :one
-- Walk the proposed blocker's own blockers before attaching it.
WITH RECURSIVE blockers(id) AS (
    SELECT depends_on_issue_id FROM issue_dependencies WHERE issue_id = sqlc.arg(blocker_id)
    UNION
    SELECT d.depends_on_issue_id
    FROM issue_dependencies d JOIN blockers b ON d.issue_id = b.id
)
SELECT EXISTS (SELECT 1 FROM blockers WHERE id = sqlc.arg(issue_id)::bigint) AS cycle,
       EXISTS (
           SELECT 1 FROM issue_dependencies existing
           WHERE existing.issue_id = sqlc.arg(issue_id) AND existing.depends_on_issue_id = sqlc.arg(blocker_id)
       ) AS duplicate;

-- name: ListRelatedIssues :many
-- Project repository-local issue numbers from either end of each edge.
SELECT (d.issue_id = sqlc.arg(issue_id))::boolean AS blocker, i.number, i.title, i.state
FROM issue_dependencies d
JOIN issues i ON i.id = CASE
    WHEN d.issue_id = sqlc.arg(issue_id) THEN d.depends_on_issue_id
    ELSE d.issue_id
END
WHERE (d.issue_id = sqlc.arg(issue_id) OR d.depends_on_issue_id = sqlc.arg(issue_id))
  AND i.repository_id = sqlc.arg(repository_id)
ORDER BY i.number;
