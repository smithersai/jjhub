export function createCommandBudget() {
  let next = 0;
  return {
    start(now: number) {
      next = Math.max(now, next) + 600;
    },
    delay(now: number) {
      return Math.max(0, Math.ceil(next - now));
    },
  };
}

export const commandBudget = createCommandBudget();
