import { expect, test } from "bun:test";
import {
  countAgentRunsByOwner,
  countCreditLedgerByAccount,
  countPrivateReposByOwner,
  sumStorageBytesByOwner,
  sumWorkflowMinutesByOwner,
} from "../apps/server/src/db/billing_sql";
import { getHighestTeamPermissionForRepoUser } from "../apps/server/src/db/repos_sql";
import { getWorkflowCacheRepoUsage } from "../apps/server/src/db/workflow_caches_sql";
import { requeueTasksForRunner } from "../apps/server/src/db/workflows_sql";

const queries = [
  ["billing", "CountPrivateReposByOwner", countPrivateReposByOwner],
  ["billing", "SumStorageBytesByOwner", sumStorageBytesByOwner],
  ["billing", "SumWorkflowMinutesByOwner", sumWorkflowMinutesByOwner],
  ["billing", "CountAgentRunsByOwner", countAgentRunsByOwner],
  ["billing", "CountCreditLedgerByAccount", countCreditLedgerByAccount],
  ["repos", "GetHighestTeamPermissionForRepoUser", getHighestTeamPermissionForRepoUser],
  ["workflow_caches", "GetWorkflowCacheRepoUsage", getWorkflowCacheRepoUsage],
  ["workflows", "RequeueTasksForRunner", requeueTasksForRunner],
] as const;

const args = {
  ownerType: "user", ownerId: "1", userId: "1", repositoryId: "2",
  runnerId: "3", billingAccountId: "4",
  periodStart: new Date("2026-01-01"), periodEnd: new Date("2026-02-01"),
};

for (const [file, name, query] of queries) {
  test(`${name} projects a named scalar from SQL through the server adapter`, async () => {
    // An unnamed cast produces an empty TypeScript key on regeneration.
    const marker = `-- name: ${name} :one`;
    const source = await Bun.file(new URL(`../db/queries/${file}.sql`, import.meta.url)).text();
    const statement = source.split(marker)[1]?.split(";")[0];
    expect(statement).toMatch(/\bAS\s+value\b/i);

    // postgres.js returns bigint as text, even beyond Number.MAX_SAFE_INTEGER.
    const value = file === "repos" ? "admin" : "9007199254740993";
    const client = {
      unsafe(sql: string) {
        expect(sql).toContain(marker);
        expect(sql).toMatch(/\bAS\s+value\b/i);
        return { values: async () => [[value]] };
      },
    } as unknown as Parameters<typeof query>[0];
    expect(await query(client, args)).toEqual({ value });
  });
}
