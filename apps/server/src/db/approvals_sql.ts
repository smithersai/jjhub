import { Sql } from "postgres";

export const createApprovalQuery = `-- name: CreateApproval :one

INSERT INTO approvals (
    id, session_id, repository_id, state, kind, title, description, expires_at, payload
)
VALUES (
    $1, $2, $3, 'pending', $4, $5, $6, $7, $8
)
RETURNING id, session_id, repository_id, state, kind, title, description, created_at, decided_at, decided_by, expires_at, payload`;

export interface CreateApprovalArgs {
    id: string;
    sessionId: string;
    repositoryId: string;
    kind: string;
    title: string;
    description: string | null;
    expiresAt: Date | null;
    payload: any;
}

export interface CreateApprovalRow {
    id: string;
    sessionId: string;
    repositoryId: string;
    state: string;
    kind: string;
    title: string;
    description: string | null;
    createdAt: Date;
    decidedAt: Date | null;
    decidedBy: string | null;
    expiresAt: Date | null;
    payload: any;
}

export async function createApproval(sql: Sql, args: CreateApprovalArgs): Promise<CreateApprovalRow | null> {
    const rows = await sql.unsafe(createApprovalQuery, [args.id, args.sessionId, args.repositoryId, args.kind, args.title, args.description, args.expiresAt, args.payload]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        sessionId: row[1],
        repositoryId: row[2],
        state: row[3],
        kind: row[4],
        title: row[5],
        description: row[6],
        createdAt: row[7],
        decidedAt: row[8],
        decidedBy: row[9],
        expiresAt: row[10],
        payload: row[11]
    };
}

export const getApprovalQuery = `-- name: GetApproval :one
SELECT id, session_id, repository_id, state, kind, title, description, created_at, decided_at, decided_by, expires_at, payload FROM approvals WHERE id = $1`;

export interface GetApprovalArgs {
    id: string;
}

export interface GetApprovalRow {
    id: string;
    sessionId: string;
    repositoryId: string;
    state: string;
    kind: string;
    title: string;
    description: string | null;
    createdAt: Date;
    decidedAt: Date | null;
    decidedBy: string | null;
    expiresAt: Date | null;
    payload: any;
}

export async function getApproval(sql: Sql, args: GetApprovalArgs): Promise<GetApprovalRow | null> {
    const rows = await sql.unsafe(getApprovalQuery, [args.id]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        sessionId: row[1],
        repositoryId: row[2],
        state: row[3],
        kind: row[4],
        title: row[5],
        description: row[6],
        createdAt: row[7],
        decidedAt: row[8],
        decidedBy: row[9],
        expiresAt: row[10],
        payload: row[11]
    };
}

export const decideApprovalQuery = `-- name: DecideApproval :one
UPDATE approvals
SET state       = $2,
    decided_at  = NOW(),
    decided_by  = $3
WHERE id = $1
  AND repository_id = $4
  AND state = 'pending'
RETURNING id, session_id, repository_id, state, kind, title, description, created_at, decided_at, decided_by, expires_at, payload`;

export interface DecideApprovalArgs {
    id: string;
    state: string;
    decidedBy: string | null;
    repositoryId: string;
}

export interface DecideApprovalRow {
    id: string;
    sessionId: string;
    repositoryId: string;
    state: string;
    kind: string;
    title: string;
    description: string | null;
    createdAt: Date;
    decidedAt: Date | null;
    decidedBy: string | null;
    expiresAt: Date | null;
    payload: any;
}

export async function decideApproval(sql: Sql, args: DecideApprovalArgs): Promise<DecideApprovalRow | null> {
    const rows = await sql.unsafe(decideApprovalQuery, [args.id, args.state, args.decidedBy, args.repositoryId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        sessionId: row[1],
        repositoryId: row[2],
        state: row[3],
        kind: row[4],
        title: row[5],
        description: row[6],
        createdAt: row[7],
        decidedAt: row[8],
        decidedBy: row[9],
        expiresAt: row[10],
        payload: row[11]
    };
}

export const listPendingApprovalsBySessionQuery = `-- name: ListPendingApprovalsBySession :many
SELECT id, session_id, repository_id, state, kind, title, description, created_at, decided_at, decided_by, expires_at, payload FROM approvals
WHERE repository_id = $1 AND session_id = $2 AND state = 'pending'
ORDER BY created_at DESC`;

export interface ListPendingApprovalsBySessionArgs {
    repositoryId: string;
    sessionId: string;
}

export interface ListPendingApprovalsBySessionRow {
    id: string;
    sessionId: string;
    repositoryId: string;
    state: string;
    kind: string;
    title: string;
    description: string | null;
    createdAt: Date;
    decidedAt: Date | null;
    decidedBy: string | null;
    expiresAt: Date | null;
    payload: any;
}

export async function listPendingApprovalsBySession(sql: Sql, args: ListPendingApprovalsBySessionArgs): Promise<ListPendingApprovalsBySessionRow[]> {
    return (await sql.unsafe(listPendingApprovalsBySessionQuery, [args.repositoryId, args.sessionId]).values()).map(row => ({
        id: row[0],
        sessionId: row[1],
        repositoryId: row[2],
        state: row[3],
        kind: row[4],
        title: row[5],
        description: row[6],
        createdAt: row[7],
        decidedAt: row[8],
        decidedBy: row[9],
        expiresAt: row[10],
        payload: row[11]
    }));
}

