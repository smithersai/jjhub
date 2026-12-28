// Pace only the full E2E suite. The server allows 120 requests per minute.
// Budget 100 commands per minute to leave room for direct HTTP calls and
// multi-request commands. Bulk cases pay their delay between tests so the
// existing timeout for the assertions and subprocesses stays unchanged.
import { afterEach } from "bun:test";
import { commandBudget } from "./budget";

afterEach(async () => {
  const delay = commandBudget.delay(performance.now());
  if (delay > 0) await Bun.sleep(delay);
}, 15_000);
