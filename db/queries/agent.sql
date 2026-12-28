-- name: CreateAgentSession :one
INSERT INTO agent_sessions (id, repository_id, user_id, title, status)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetAgentSession :one
-- Returns a non-tombstoned session. Callers that need to inspect tombstoned
-- rows for admin/debug should use GetAgentSessionAnyState instead (ticket 0114).
SELECT *
FROM agent_sessions
WHERE id = $1 AND deleted_at IS NULL;

-- name: GetAgentSessionAnyState :one
-- Returns a session regardless of tombstone state. For admin/debug only; do
-- NOT expose through the public repo-scoped API (ticket 0114).
SELECT *
FROM agent_sessions
WHERE id = $1;

-- name: ListAgentSessionsByRepo :many
SELECT *
FROM agent_sessions
WHERE repository_id = $1 AND deleted_at IS NULL
ORDER BY created_at DESC
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);

-- name: CountAgentSessionsByRepo :one
SELECT COUNT(*) FROM agent_sessions
WHERE repository_id = $1 AND deleted_at IS NULL;

-- name: UpdateAgentSessionStatus :one
UPDATE agent_sessions
SET status = $2, updated_at = NOW()
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;

-- name: UpdateAgentSessionStartedAt :one
UPDATE agent_sessions
SET started_at = COALESCE(started_at, $2), updated_at = NOW()
WHERE id = $1 AND deleted_at IS NULL
RETURNING *;

-- name: UpdateAgentSessionTerminalStatus :one
UPDATE agent_sessions
SET status = $2, finished_at = $3, updated_at = NOW()
WHERE id = $1 AND status = 'active' AND deleted_at IS NULL
RETURNING *;

-- name: UpdateAgentSessionTimedOut :one
UPDATE agent_sessions
SET status = 'timed_out', finished_at = $2, updated_at = NOW()
WHERE id = $1 AND status = 'active' AND deleted_at IS NULL
RETURNING *;

-- name: LockAgentSessionForAppend :one
-- Locks a live agent session row for update to prevent race conditions.
-- Tombstoned sessions are invisible here; message append will fail with ErrNoRows.
-- Returns repository_id so the append path can populate the denormalized
-- repository_id on agent_messages / agent_parts without a second round-trip
-- (tickets 0115, 0118).
SELECT id, repository_id FROM agent_sessions
WHERE id = $1 AND deleted_at IS NULL
FOR UPDATE;

-- name: UpdateAgentSessionWorkflowRun :one
-- Updates the workflow_run_id on an agent session.
UPDATE agent_sessions
SET workflow_run_id = $1, updated_at = NOW()
WHERE id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: DeleteAgentSession :exec
-- Tombstone (soft-delete) an agent session. Idempotent: re-deleting an
-- already-tombstoned row is a no-op. Ticket 0114 keeps the row so Electric
-- subscribers observe a visible->hidden transition via where-clause filtering
-- (deleted_at IS NULL) on the shape.
UPDATE agent_sessions
SET deleted_at = COALESCE(deleted_at, NOW()), updated_at = NOW()
WHERE id = $1 AND user_id = $2;

-- name: CreateAgentMessage :one
-- Ticket 0115: callers must supply repository_id (from the parent session)
-- so the Electric shape filter `repository_id IN (...) AND session_id IN
-- (...)` lines up with a populated column on every insert.
INSERT INTO agent_messages (session_id, repository_id, role, sequence)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetNextAgentMessageSequence :one
SELECT COALESCE(MAX(sequence), -1) + 1 AS next_seq
FROM agent_messages
WHERE session_id = $1;

-- name: CreateAgentMessageWithNextSequence :one
-- Atomically locks the session row, computes the next sequence, and inserts the message.
-- This prevents race conditions when concurrent appends target the same session.
-- Ticket 0115: the denormalized repository_id is taken directly from the
-- locked parent session row, so it cannot drift from the session.
WITH locked_session AS (
    SELECT agent_sessions.id, agent_sessions.repository_id
    FROM agent_sessions
    WHERE agent_sessions.id = sqlc.arg(session_id)
      AND agent_sessions.deleted_at IS NULL
    FOR UPDATE
)
INSERT INTO agent_messages (session_id, repository_id, role, sequence)
SELECT
    ls.id,
    ls.repository_id,
    sqlc.arg(role),
    COALESCE((SELECT MAX(sequence) FROM agent_messages WHERE session_id = ls.id), -1) + 1
FROM locked_session ls
RETURNING *;

-- name: CreateAgentPart :one
-- Ticket 0118: callers must supply repository_id + session_id (from the
-- parent message's session). The values are the same as the parent
-- agent_messages row's; the Electric shape filter
-- `repository_id IN (...) AND session_id IN (...)` is evaluated purely
-- against agent_parts columns to avoid a join.
INSERT INTO agent_parts (message_id, repository_id, session_id, part_index, part_type, content)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: ListAgentMessageParts :many
SELECT *
FROM agent_parts
WHERE message_id = $1
ORDER BY part_index ASC;

-- name: ListAgentMessages :many
SELECT *
FROM agent_messages
WHERE session_id = $1
ORDER BY sequence ASC
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);

-- name: GetAgentSessionWorkflowRunID :one
SELECT workflow_run_id FROM agent_sessions
WHERE id = $1 AND deleted_at IS NULL;

-- name: ListStaleActiveSessions :many
-- Reaper query: only scan live sessions. Tombstoned rows are by definition
-- no longer running, so skip them.
SELECT *
FROM agent_sessions
WHERE status = 'active'
  AND deleted_at IS NULL
  AND started_at IS NOT NULL
  AND started_at < $1
ORDER BY started_at ASC;

-- name: NotifyAgentMessage :exec
-- Sends a pg_notify on the agent_session_{session_id_no_dashes} channel.
-- Called after inserting an agent message so SSE subscribers receive the event.
SELECT pg_notify(
    'agent_session_' || replace(sqlc.arg(session_id)::text, '-', ''),
    sqlc.arg(payload)::text
);

-- name: CountAgentMessagesBySession :one
SELECT COUNT(*) FROM agent_messages WHERE session_id = $1;

-- name: ListAgentSessionsByRepoWithMessageCount :many
-- Lists sessions enriched with message_count for list/detail views.
-- Excludes tombstoned rows (ticket 0114).
SELECT
    s.id,
    s.repository_id,
    s.user_id,
    s.workflow_run_id,
    s.title,
    s.status,
    s.started_at,
    s.finished_at,
    s.created_at,
    s.updated_at,
    COALESCE(mc.cnt, 0)::bigint AS message_count
FROM agent_sessions s
LEFT JOIN (
    SELECT session_id, COUNT(*) AS cnt
    FROM agent_messages
    GROUP BY session_id
) mc ON mc.session_id = s.id
WHERE s.repository_id = $1 AND s.deleted_at IS NULL
ORDER BY s.created_at DESC
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);

-- name: GetAgentSessionWithMessageCount :one
-- Returns a single session enriched with message_count.
-- Excludes tombstoned rows (ticket 0114).
SELECT
    s.id,
    s.repository_id,
    s.user_id,
    s.workflow_run_id,
    s.title,
    s.status,
    s.started_at,
    s.finished_at,
    s.created_at,
    s.updated_at,
    COALESCE(mc.cnt, 0)::bigint AS message_count
FROM agent_sessions s
LEFT JOIN (
    SELECT session_id, COUNT(*) AS cnt
    FROM agent_messages
    GROUP BY session_id
) mc ON mc.session_id = s.id
WHERE s.id = $1 AND s.deleted_at IS NULL;

-- name: NotifyAgentSession :exec
-- Sends a pg_notify on the agent_session_{session_id} channel for session-level events.
-- session_id must already have dashes stripped by the caller.
SELECT pg_notify(
    'agent_session_' || sqlc.arg(session_id)::text,
    sqlc.arg(payload)::text
);

-- name: ListAgentMessagesAfterID :many
-- Returns messages with id > after_id for a given session, ordered ascending.
-- Used by the SSE handler to replay missed events on reconnection.
SELECT id, session_id, repository_id, role, sequence, created_at
FROM agent_messages
WHERE session_id = $1 AND id > @after_id
ORDER BY id ASC
LIMIT @max_results;

-- name: TouchAgentSessionForAppend :one
-- Take the lock in a separate statement so the next sequence calculation
-- sees any concurrent append that committed while we were waiting.
UPDATE agent_sessions
SET updated_at = clock_timestamp()
WHERE id = $1 AND repository_id = $2 AND deleted_at IS NULL
RETURNING id;

-- name: ListAgentMessagesWithParts :many
-- Page messages, keeping all parts of each message together and in order.
SELECT m.id, m.session_id, m.role, m.sequence, m.created_at,
    COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'part_index', p.part_index, 'type', p.part_type, 'content', p.content
        ) ORDER BY p.part_index)
        FROM agent_parts p
        WHERE p.message_id = m.id AND p.repository_id = m.repository_id AND p.session_id = m.session_id
    ), '[]'::jsonb)::jsonb AS parts
FROM agent_messages m
JOIN agent_sessions s ON s.id = m.session_id AND s.repository_id = m.repository_id
WHERE m.session_id = $1 AND m.repository_id = $2 AND s.deleted_at IS NULL
ORDER BY m.sequence
LIMIT sqlc.arg(page_size)
OFFSET sqlc.arg(page_offset);
