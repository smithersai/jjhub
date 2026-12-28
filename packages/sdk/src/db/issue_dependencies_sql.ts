import { Sql } from "postgres";

export const addIssueDependencyQuery = `-- name: AddIssueDependency :one
INSERT INTO issue_dependencies (issue_id, depends_on_issue_id)
VALUES ($1, $2)
RETURNING issue_id, depends_on_issue_id, created_at`;

export interface AddIssueDependencyArgs {
    issueId: string;
    dependsOnIssueId: string;
}

export interface AddIssueDependencyRow {
    issueId: string;
    dependsOnIssueId: string;
    createdAt: Date;
}

export async function addIssueDependency(sql: Pick<Sql, "unsafe">, args: AddIssueDependencyArgs): Promise<AddIssueDependencyRow | null> {
    const rows = await sql.unsafe(addIssueDependencyQuery, [args.issueId, args.dependsOnIssueId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        issueId: row[0],
        dependsOnIssueId: row[1],
        createdAt: row[2]
    };
}

export const listIssueDependenciesQuery = `-- name: ListIssueDependencies :many
SELECT issue_id, depends_on_issue_id, created_at
FROM issue_dependencies
WHERE issue_id = $1
ORDER BY depends_on_issue_id ASC`;

export interface ListIssueDependenciesArgs {
    issueId: string;
}

export interface ListIssueDependenciesRow {
    issueId: string;
    dependsOnIssueId: string;
    createdAt: Date;
}

export async function listIssueDependencies(sql: Sql, args: ListIssueDependenciesArgs): Promise<ListIssueDependenciesRow[]> {
    return (await sql.unsafe(listIssueDependenciesQuery, [args.issueId]).values()).map(row => ({
        issueId: row[0],
        dependsOnIssueId: row[1],
        createdAt: row[2]
    }));
}

export const listIssueDependentsQuery = `-- name: ListIssueDependents :many
SELECT issue_id, depends_on_issue_id, created_at
FROM issue_dependencies
WHERE depends_on_issue_id = $1
ORDER BY issue_id ASC`;

export interface ListIssueDependentsArgs {
    dependsOnIssueId: string;
}

export interface ListIssueDependentsRow {
    issueId: string;
    dependsOnIssueId: string;
    createdAt: Date;
}

export async function listIssueDependents(sql: Sql, args: ListIssueDependentsArgs): Promise<ListIssueDependentsRow[]> {
    return (await sql.unsafe(listIssueDependentsQuery, [args.dependsOnIssueId]).values()).map(row => ({
        issueId: row[0],
        dependsOnIssueId: row[1],
        createdAt: row[2]
    }));
}

export const deleteIssueDependencyQuery = `-- name: DeleteIssueDependency :exec
DELETE FROM issue_dependencies
WHERE issue_id = $1
  AND depends_on_issue_id = $2`;

export interface DeleteIssueDependencyArgs {
    issueId: string;
    dependsOnIssueId: string;
}

export async function deleteIssueDependency(sql: Sql, args: DeleteIssueDependencyArgs): Promise<void> {
    await sql.unsafe(deleteIssueDependencyQuery, [args.issueId, args.dependsOnIssueId]);
}

export const deleteAllIssueDependenciesQuery = `-- name: DeleteAllIssueDependencies :exec
DELETE FROM issue_dependencies
WHERE issue_id = $1`;

export interface DeleteAllIssueDependenciesArgs {
    issueId: string;
}

export async function deleteAllIssueDependencies(sql: Sql, args: DeleteAllIssueDependenciesArgs): Promise<void> {
    await sql.unsafe(deleteAllIssueDependenciesQuery, [args.issueId]);
}

export const checkIssueDependencyQuery = `-- name: CheckIssueDependency :one
WITH RECURSIVE blockers(id) AS (
    SELECT depends_on_issue_id FROM issue_dependencies WHERE issue_id = $2
    UNION
    SELECT d.depends_on_issue_id
    FROM issue_dependencies d JOIN blockers b ON d.issue_id = b.id
)
SELECT EXISTS (SELECT 1 FROM blockers WHERE id = $1::bigint) AS cycle,
       EXISTS (
           SELECT 1 FROM issue_dependencies existing
           WHERE existing.issue_id = $1 AND existing.depends_on_issue_id = $2
       ) AS duplicate`;

export interface CheckIssueDependencyArgs {
    issueId: string;
    blockerId: string;
}

export interface CheckIssueDependencyRow {
    cycle: boolean;
    duplicate: boolean;
}

export async function checkIssueDependency(sql: Pick<Sql, "unsafe">, args: CheckIssueDependencyArgs): Promise<CheckIssueDependencyRow | null> {
    const rows = await sql.unsafe(checkIssueDependencyQuery, [args.issueId, args.blockerId]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        cycle: row[0],
        duplicate: row[1]
    };
}

export const listRelatedIssuesQuery = `-- name: ListRelatedIssues :many
SELECT (d.issue_id = $1)::boolean AS blocker, i.number, i.title, i.state
FROM issue_dependencies d
JOIN issues i ON i.id = CASE
    WHEN d.issue_id = $1 THEN d.depends_on_issue_id
    ELSE d.issue_id
END
WHERE (d.issue_id = $1 OR d.depends_on_issue_id = $1)
  AND i.repository_id = $2
ORDER BY i.number`;

export interface ListRelatedIssuesArgs {
    issueId: string;
    repositoryId: string;
}

export interface ListRelatedIssuesRow {
    blocker: boolean;
    number: string;
    title: string;
    state: string;
}

export async function listRelatedIssues(sql: Sql, args: ListRelatedIssuesArgs): Promise<ListRelatedIssuesRow[]> {
    return (await sql.unsafe(listRelatedIssuesQuery, [args.issueId, args.repositoryId]).values()).map(row => ({
        blocker: row[0],
        number: row[1],
        title: row[2],
        state: row[3]
    }));
}

