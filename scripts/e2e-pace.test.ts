import { expect, test } from "bun:test";
import { createCommandBudget } from "../e2e/cli/budget";

test("CLI pacing counts bursts, credits elapsed time and never banks idle time", () => {
  const budget = createCommandBudget();
  expect(budget.delay(0)).toBe(0);
  for (let i = 0; i < 10; i++) budget.start(i * 100);
  expect(budget.delay(1_000)).toBe(5_000);
  expect(budget.delay(5_999.5)).toBe(1);
  expect(budget.delay(7_000)).toBe(0);
  budget.start(20_000);
  expect(budget.delay(20_000)).toBe(600);
  expect(budget.delay(20_601)).toBe(0);
});
