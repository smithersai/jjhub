import { describe, expect, test } from "bun:test";
import { definePreview } from "./workspace";

describe("definePreview", () => {
  test.each(["", "   ", "\n\t"])("rejects blank start command %j without setup", (start) => {
    expect(() => definePreview({ port: 3000, start })).toThrow(
      "Preview config must specify at least one of 'start' or 'setup'",
    );
  });

  test("accepts a blank start command when setup is provided", () => {
    const config = { port: 3000, start: "   ", setup: async () => {} };

    expect(definePreview(config)).toEqual({ _type: "preview", config });
  });

  test("preserves a non-blank start command", () => {
    const config = { port: 3000, start: " bun run dev " };

    expect(definePreview(config)).toEqual({ _type: "preview", config });
  });
});
