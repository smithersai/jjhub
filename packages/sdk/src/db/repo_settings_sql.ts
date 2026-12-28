import { Sql } from "postgres";

export const listRepoCollaboratorsQuery = `-- name: ListRepoCollaborators :many
SELECT u.id, u.username, c.permission
FROM collaborators c JOIN users u ON u.id = c.user_id
WHERE c.repository_id = $1
ORDER BY u.lower_username, u.id
LIMIT $3 OFFSET $2`;

export interface ListRepoCollaboratorsArgs {
    repositoryId: string;
    pageOffset: string;
    pageSize: string;
}

export interface ListRepoCollaboratorsRow {
    id: string;
    username: string;
    permission: string;
}

export async function listRepoCollaborators(sql: Sql, args: ListRepoCollaboratorsArgs): Promise<ListRepoCollaboratorsRow[]> {
    return (await sql.unsafe(listRepoCollaboratorsQuery, [args.repositoryId, args.pageOffset, args.pageSize]).values()).map(row => ({
        id: row[0],
        username: row[1],
        permission: row[2]
    }));
}

export const countRepoCollaboratorsQuery = `-- name: CountRepoCollaborators :one
SELECT COUNT(*) AS total FROM collaborators WHERE repository_id = $1`;

export interface CountRepoCollaboratorsArgs {
    repositoryId: string;
}

export interface CountRepoCollaboratorsRow {
    total: string;
}

export async function countRepoCollaborators(sql: Sql, args: CountRepoCollaboratorsArgs): Promise<CountRepoCollaboratorsRow | null> {
    const rows = await sql.unsafe(countRepoCollaboratorsQuery, [args.repositoryId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        total: row[0]
    };
}

export const getRepoCollaboratorQuery = `-- name: GetRepoCollaborator :one
SELECT u.id, u.username, c.permission
FROM collaborators c JOIN users u ON u.id = c.user_id
WHERE c.repository_id = $1
  AND u.lower_username = $2`;

export interface GetRepoCollaboratorArgs {
    repositoryId: string;
    lowerUsername: string;
}

export interface GetRepoCollaboratorRow {
    id: string;
    username: string;
    permission: string;
}

export async function getRepoCollaborator(sql: Sql, args: GetRepoCollaboratorArgs): Promise<GetRepoCollaboratorRow | null> {
    const rows = await sql.unsafe(getRepoCollaboratorQuery, [args.repositoryId, args.lowerUsername]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0],
        username: row[1],
        permission: row[2]
    };
}

export const setRepoCollaboratorQuery = `-- name: SetRepoCollaborator :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = $3
      AND r.user_id IS NOT DISTINCT FROM $4::bigint
      AND r.org_id IS NOT DISTINCT FROM $5::bigint
    FOR UPDATE
)
INSERT INTO collaborators (repository_id, user_id, permission)
SELECT target.id, $1::bigint, $2::varchar FROM target
ON CONFLICT (repository_id, user_id) DO UPDATE SET permission = EXCLUDED.permission
RETURNING id`;

export interface SetRepoCollaboratorArgs {
    userId: string;
    permission: string;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
}

export interface SetRepoCollaboratorRow {
    id: string;
}

export async function setRepoCollaborator(sql: Sql, args: SetRepoCollaboratorArgs): Promise<SetRepoCollaboratorRow | null> {
    const rows = await sql.unsafe(setRepoCollaboratorQuery, [args.userId, args.permission, args.repositoryId, args.ownerId, args.orgId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0]
    };
}

export const removeRepoCollaboratorQuery = `-- name: RemoveRepoCollaborator :one
WITH target AS (
    SELECT r.id FROM repositories r
    WHERE r.id = $2
      AND r.user_id IS NOT DISTINCT FROM $3::bigint
      AND r.org_id IS NOT DISTINCT FROM $4::bigint
    FOR UPDATE
)
DELETE FROM collaborators c USING users u, target
WHERE c.repository_id = target.id AND c.user_id = u.id
  AND u.lower_username = $1
RETURNING c.id`;

export interface RemoveRepoCollaboratorArgs {
    lowerUsername: string;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
}

export interface RemoveRepoCollaboratorRow {
    id: string;
}

export async function removeRepoCollaborator(sql: Sql, args: RemoveRepoCollaboratorArgs): Promise<RemoveRepoCollaboratorRow | null> {
    const rows = await sql.unsafe(removeRepoCollaboratorQuery, [args.lowerUsername, args.repositoryId, args.ownerId, args.orgId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        id: row[0]
    };
}

export const getRepoLandingSettingsQuery = `-- name: GetRepoLandingSettings :one
SELECT r.landing_queue_mode,
       COALESCE(s.auto_delete_bookmark_on_land, FALSE)::boolean AS auto_delete_bookmark_on_land,
       COALESCE(s.require_approval_count, 0)::integer AS require_approval_count
FROM repositories r LEFT JOIN repository_landing_settings s ON s.repository_id = r.id
WHERE r.id = $1`;

export interface GetRepoLandingSettingsArgs {
    repositoryId: string;
}

export interface GetRepoLandingSettingsRow {
    landingQueueMode: string;
    autoDeleteBookmarkOnLand: boolean;
    requireApprovalCount: number;
}

export async function getRepoLandingSettings(sql: Sql, args: GetRepoLandingSettingsArgs): Promise<GetRepoLandingSettingsRow | null> {
    const rows = await sql.unsafe(getRepoLandingSettingsQuery, [args.repositoryId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        landingQueueMode: row[0],
        autoDeleteBookmarkOnLand: row[1],
        requireApprovalCount: row[2]
    };
}

export const updateRepoLandingSettingsQuery = `-- name: UpdateRepoLandingSettings :one
WITH updated AS (
    UPDATE repositories r
    SET landing_queue_mode = COALESCE($1::varchar, r.landing_queue_mode),
        updated_at = NOW()
    WHERE r.id = $2
      AND r.user_id IS NOT DISTINCT FROM $3::bigint
      AND r.org_id IS NOT DISTINCT FROM $4::bigint
    RETURNING r.id, r.landing_queue_mode
), settings AS (
    INSERT INTO repository_landing_settings AS s
        (repository_id, auto_delete_bookmark_on_land, require_approval_count)
    SELECT updated.id, COALESCE($5::boolean, FALSE),
           COALESCE($6::integer, 0)
    FROM updated
    ON CONFLICT (repository_id) DO UPDATE SET
        auto_delete_bookmark_on_land = COALESCE($5::boolean, s.auto_delete_bookmark_on_land),
        require_approval_count = COALESCE($6::integer, s.require_approval_count)
    RETURNING auto_delete_bookmark_on_land, require_approval_count
)
SELECT updated.landing_queue_mode, settings.auto_delete_bookmark_on_land, settings.require_approval_count
FROM updated CROSS JOIN settings`;

export interface UpdateRepoLandingSettingsArgs {
    strategy: string | null;
    repositoryId: string;
    ownerId: string | null;
    orgId: string | null;
    autoDelete: boolean | null;
    approvals: number | null;
}

export interface UpdateRepoLandingSettingsRow {
    landingQueueMode: string;
    autoDeleteBookmarkOnLand: boolean;
    requireApprovalCount: number;
}

export async function updateRepoLandingSettings(sql: Sql, args: UpdateRepoLandingSettingsArgs): Promise<UpdateRepoLandingSettingsRow | null> {
    const rows = await sql.unsafe(updateRepoLandingSettingsQuery, [args.strategy, args.repositoryId, args.ownerId, args.orgId, args.autoDelete, args.approvals]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        landingQueueMode: row[0],
        autoDeleteBookmarkOnLand: row[1],
        requireApprovalCount: row[2]
    };
}
