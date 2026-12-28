import { Sql } from "postgres";

export const upsertDevtoolsSnapshotQuery = `-- name: UpsertDevtoolsSnapshot :one

INSERT INTO devtools_snapshots (
    session_id, repository_id, kind, payload, timestamp
)
VALUES (
    $1, $2, $3, $4, NOW()
)
ON CONFLICT (session_id, kind) DO UPDATE
SET payload       = EXCLUDED.payload,
    -- repository_id is derived from the session context on the server, so
    -- it should never change for a given session_id. Update it defensively
    -- in case of a schema-level migration or a recovered session rebind.
    repository_id = EXCLUDED.repository_id,
    timestamp     = NOW()
RETURNING session_id, repository_id, kind, payload, timestamp`;

export interface UpsertDevtoolsSnapshotArgs {
    sessionId: string;
    repositoryId: string;
    kind: string;
    payload: any;
}

export interface UpsertDevtoolsSnapshotRow {
    sessionId: string;
    repositoryId: string;
    kind: string;
    payload: any;
    timestamp: Date;
}

export async function upsertDevtoolsSnapshot(sql: Sql, args: UpsertDevtoolsSnapshotArgs): Promise<UpsertDevtoolsSnapshotRow | null> {
    const rows = await sql.unsafe(upsertDevtoolsSnapshotQuery, [args.sessionId, args.repositoryId, args.kind, args.payload]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        sessionId: row[0],
        repositoryId: row[1],
        kind: row[2],
        payload: row[3],
        timestamp: row[4]
    };
}

export const getDevtoolsSnapshotQuery = `-- name: GetDevtoolsSnapshot :one
SELECT session_id, repository_id, kind, payload, timestamp FROM devtools_snapshots
WHERE session_id = $1 AND kind = $2`;

export interface GetDevtoolsSnapshotArgs {
    sessionId: string;
    kind: string;
}

export interface GetDevtoolsSnapshotRow {
    sessionId: string;
    repositoryId: string;
    kind: string;
    payload: any;
    timestamp: Date;
}

export async function getDevtoolsSnapshot(sql: Sql, args: GetDevtoolsSnapshotArgs): Promise<GetDevtoolsSnapshotRow | null> {
    const rows = await sql.unsafe(getDevtoolsSnapshotQuery, [args.sessionId, args.kind]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        sessionId: row[0],
        repositoryId: row[1],
        kind: row[2],
        payload: row[3],
        timestamp: row[4]
    };
}

export const listDevtoolsSnapshotsBySessionQuery = `-- name: ListDevtoolsSnapshotsBySession :many
SELECT session_id, repository_id, kind, payload, timestamp FROM devtools_snapshots
WHERE repository_id = $1 AND session_id = $2
ORDER BY kind`;

export interface ListDevtoolsSnapshotsBySessionArgs {
    repositoryId: string;
    sessionId: string;
}

export interface ListDevtoolsSnapshotsBySessionRow {
    sessionId: string;
    repositoryId: string;
    kind: string;
    payload: any;
    timestamp: Date;
}

export async function listDevtoolsSnapshotsBySession(sql: Sql, args: ListDevtoolsSnapshotsBySessionArgs): Promise<ListDevtoolsSnapshotsBySessionRow[]> {
    return (await sql.unsafe(listDevtoolsSnapshotsBySessionQuery, [args.repositoryId, args.sessionId]).values()).map(row => ({
        sessionId: row[0],
        repositoryId: row[1],
        kind: row[2],
        payload: row[3],
        timestamp: row[4]
    }));
}

