// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

vi.mock("./featureFlags", () => ({ isFeatureEnabled: () => true }));
vi.mock("./sentry", () => ({ captureHandledError: vi.fn(), shouldIgnoreError: () => false }));

import { initGlobalErrorHandlers } from "./errorReporting";

afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

it("reports assets that fail to load", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    initGlobalErrorHandlers();

    const image = document.createElement("img");
    image.src = "https://assets.example.test/missing.png";
    document.body.append(image);
    image.dispatchEvent(new Event("error"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).error.message).toBe(
        "Resource failed to load: https://assets.example.test/missing.png",
    );
});
