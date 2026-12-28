import { Sql } from "postgres";

export const listAdminWorkflowRunsQuery = `-- name: ListAdminWorkflowRuns :many
SELECT r.id, r.repository_id, r.workflow_definition_id, d.name AS workflow_name,
       d.path AS workflow_path, r.status, r.trigger_event, r.trigger_ref,
       r.trigger_commit_sha, r.started_at, r.completed_at, r.created_at, r.updated_at
FROM workflow_runs r
JOIN workflow_definitions d ON d.id = r.workflow_definition_id AND d.repository_id = r.repository_id
WHERE $1::text = '' OR r.status = $1
ORDER BY r.id DESC
LIMIT $3
OFFSET $2`;

export interface ListAdminWorkflowRunsArgs {
    statusFilter: string;
    pageOffset: string;
    pageSize: string;
}

export interface ListAdminWorkflowRunsRow {
    id: string;
    repositoryId: string;
    workflowDefinitionId: string;
    workflowName: string;
    workflowPath: string;
    status: string;
    triggerEvent: string;
    triggerRef: string;
    triggerCommitSha: string;
    startedAt: Date | null;
    completedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export async function listAdminWorkflowRuns(sql: Sql, args: ListAdminWorkflowRunsArgs): Promise<ListAdminWorkflowRunsRow[]> {
    return (await sql.unsafe(listAdminWorkflowRunsQuery, [args.statusFilter, args.pageOffset, args.pageSize]).values()).map(row => ({
        id: row[0],
        repositoryId: row[1],
        workflowDefinitionId: row[2],
        workflowName: row[3],
        workflowPath: row[4],
        status: row[5],
        triggerEvent: row[6],
        triggerRef: row[7],
        triggerCommitSha: row[8],
        startedAt: row[9],
        completedAt: row[10],
        createdAt: row[11],
        updatedAt: row[12]
    }));
}

export const countAdminWorkflowRunsQuery = `-- name: CountAdminWorkflowRuns :one
SELECT COUNT(*) AS count
FROM workflow_runs r
JOIN workflow_definitions d ON d.id = r.workflow_definition_id AND d.repository_id = r.repository_id
WHERE $1::text = '' OR r.status = $1`;

export interface CountAdminWorkflowRunsArgs {
    statusFilter: string;
}

export interface CountAdminWorkflowRunsRow {
    count: string;
}

export async function countAdminWorkflowRuns(sql: Sql, args: CountAdminWorkflowRunsArgs): Promise<CountAdminWorkflowRunsRow | null> {
    const rows = await sql.unsafe(countAdminWorkflowRunsQuery, [args.statusFilter]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        count: row[0]
    };
}
