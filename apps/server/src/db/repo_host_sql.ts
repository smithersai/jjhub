import { Sql } from "postgres";

export const getRepoHostLocationQuery = `-- name: GetRepoHostLocation :one
SELECT COALESCE(u.username, o.name)::text AS owner_name, r.name
FROM repositories AS r
LEFT JOIN users AS u ON u.id = r.user_id
LEFT JOIN organizations AS o ON o.id = r.org_id
WHERE r.id = $1
  AND r.user_id IS NOT DISTINCT FROM $2::bigint
  AND r.org_id IS NOT DISTINCT FROM $3::bigint
  AND r.name = $4`;

export interface GetRepoHostLocationArgs {
    id: string;
    ownerId: string | null;
    orgId: string | null;
    name: string;
}

export interface GetRepoHostLocationRow {
    ownerName: string;
    name: string;
}

export async function getRepoHostLocation(sql: Sql, args: GetRepoHostLocationArgs): Promise<GetRepoHostLocationRow | null> {
    const rows = await sql.unsafe(getRepoHostLocationQuery, [args.id, args.ownerId, args.orgId, args.name]).values();
    if (rows.length !== 1 || rows[0] === undefined) {
        return null;
    }
    const row = rows[0];
    return {
        ownerName: row[0],
        name: row[1]
    };
}
