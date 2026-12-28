import { expect, it, vi } from "vitest";

const getDiffViewHighlighter = vi.hoisted(() => vi.fn());

vi.mock("@git-diff-view/shiki", () => ({ getDiffViewHighlighter }));

import { getDiffHighlighter } from "./diff-highlighter";

it("retries after the highlighter fails to load", async () => {
    const highlighter = { name: "shiki" };
    getDiffViewHighlighter
        .mockRejectedValueOnce(new Error("chunk failed"))
        .mockResolvedValueOnce(highlighter);

    await expect(getDiffHighlighter()).rejects.toThrow("chunk failed");
    await expect(getDiffHighlighter()).resolves.toBe(highlighter);
    expect(getDiffViewHighlighter).toHaveBeenCalledTimes(2);
});
