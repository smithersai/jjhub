import * as releaseAssets from "../packages/sdk/src/db/release_assets_sql";
import * as workspace from "../packages/sdk/src/db/workspace_sql";
import * as workflows from "../packages/sdk/src/db/workflows_sql";

// Feed the actual SDK statements to psql on a fresh test database. PREPARE
// resolves relations, columns and parameter types without running the queries.
for (const [area, adapter] of Object.entries({ releaseAssets, workspace, workflows })) {
  let count = 0;
  for (const [name, query] of Object.entries(adapter)) {
    if (!name.endsWith("Query") || typeof query !== "string") continue;
    console.log(`PREPARE ${area}_${name} AS\n${query};`);
    count++;
  }
  if (count === 0) throw new Error(`No queries found in ${area} adapter`);
  console.error(`Sent ${count} ${area} statements to PostgreSQL`);
}
