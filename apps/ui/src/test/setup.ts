import { cleanup } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// Node 25 and later define their own localStorage, which is undefined unless Node was started with a storage file.
// Vitest keeps any global Node already has, so put back the storage of the page under test.
declare const jsdom: { window: Window };
for (const name of ["localStorage", "sessionStorage"] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: jsdom.window[name] });
}

afterEach(() => {
    cleanup();
});
