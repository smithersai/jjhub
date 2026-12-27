import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    clearPrefetchCache,
    clearCachedValue,
    createPrefetchResource,
    getCachedValue,
    loadCachedValue,
    prefetchValue,
    setCachedValue,
} from "./prefetchCache";

describe("prefetchCache", () => {
    beforeEach(() => {
        clearPrefetchCache();
    });

    afterEach(() => {
        clearPrefetchCache();
    });

    it("drops cancelled prefetches instead of caching them", async () => {
        const loader = vi.fn((signal: AbortSignal) => {
            return new Promise<string>((resolve, reject) => {
                signal.addEventListener("abort", () => {
                    reject(new DOMException("Aborted", "AbortError"));
                });

                setTimeout(() => resolve("prefetched"), 25);
            });
        });

        const handle = prefetchValue("issue:42", loader);
        expect(loader).toHaveBeenCalledTimes(1);

        handle.cancel();
        await Promise.resolve();

        expect(getCachedValue("issue:42")).toBeUndefined();
    });

    it("aborts in-flight loads when a cache entry is cleared", async () => {
        const loader = vi.fn((signal: AbortSignal) => {
            return new Promise<string>((resolve, reject) => {
                signal.addEventListener("abort", () => {
                    reject(new DOMException("Aborted", "AbortError"));
                });

                setTimeout(() => resolve("stale"), 25);
            });
        });

        const pending = loadCachedValue("issue:42", loader);
        clearCachedValue("issue:42");

        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });

    it("reload bypasses a fresh cached value", async () => {
        const loader = vi
            .fn<(signal: AbortSignal) => Promise<string>>()
            .mockResolvedValueOnce("prefetched")
            .mockResolvedValueOnce("fresh");

        const resource = createPrefetchResource({
            key: () => "route:issue:42",
            load: loader,
        });

        await expect(resource.load()).resolves.toBe("prefetched");
        await expect(resource.reload()).resolves.toBe("fresh");
        expect(loader).toHaveBeenCalledTimes(2);
    });
});

describe("loadCachedValue", () => {
    beforeEach(() => {
        clearPrefetchCache();
    });

    afterEach(() => {
        clearPrefetchCache();
    });

    it("does not let an older load overwrite a completed reload", async () => {
        let finish!: (value: string) => void;
        const slow = new Promise<string>((resolve) => { finish = resolve; });
        const resource = createPrefetchResource({
            key: () => "issue:42",
            load: vi.fn<() => Promise<string>>().mockReturnValueOnce(slow).mockResolvedValueOnce("fresh"),
        });

        const older = resource.load();
        await expect(resource.reload()).resolves.toBe("fresh");
        finish("stale");
        await expect(older).resolves.toBe("stale");
        expect(resource.peek()).toBe("fresh");
    });

    it("preserves an explicit write while a previous load finishes", async () => {
        const pending = loadCachedValue("issue:42", async () => "stale");
        setCachedValue("issue:42", "edited");
        await pending;
        expect(getCachedValue("issue:42")).toBe("edited");
    });

    it("discards a cancelled result even when the loader ignores the abort signal", async () => {
        const controller = new AbortController();
        const pending = loadCachedValue("issue:42", async () => "stale", { controller });
        controller.abort();
        await pending;
        expect(getCachedValue("issue:42")).toBeUndefined();
        await expect(loadCachedValue("issue:42", async () => "retry")).resolves.toBe("retry");
    });

    it("shares an in-flight load and reuses its resolved value", async () => {
        let calls = 0;
        const loader = async () => {
            calls += 1;
            return "shared";
        };

        const first = loadCachedValue("issue:42", loader);
        const second = loadCachedValue("issue:42", loader);

        expect(second).toBe(first);
        expect(calls).toBe(1);
        await expect(first).resolves.toBe("shared");
        expect(getCachedValue("issue:42")).toBe("shared");
        await expect(loadCachedValue("issue:42", loader)).resolves.toBe("shared");
        expect(calls).toBe(1);
    });
});
