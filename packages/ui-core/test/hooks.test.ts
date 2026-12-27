import { afterEach, expect, test } from "bun:test";
import { createRoot } from "solid-js";
import { configureApiClient, getApiClientConfig } from "../src/api/client";
import {
    useChanges, useIssues, useLandings, useNotifications, useRepos, useSearch, useUser, useWorkflows,
} from "../src/hooks";

const previous = getApiClientConfig().fetch;
const disposers: Array<() => void> = [];
afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
    configureApiClient({ fetch: previous });
});

function respond(reply: (path: string) => Response) {
    configureApiClient({ fetch: (async (url) => reply(String(url))) as typeof fetch });
}

function mount<T>(setup: () => T): T {
    return createRoot((dispose) => {
        disposers.push(dispose);
        return setup();
    });
}

const repo = () => ({ owner: "example", repo: "example" });
const failure = () => Response.json({ message: "unavailable" }, { status: 500 });

test("failed requests expose errors without throwing from data accessors", async () => {
    respond(failure);
    const hooks = mount(() => ({
        user: useUser(), repos: useRepos(), issues: useIssues(repo), changes: useChanges(repo),
        landings: useLandings(repo), workflows: useWorkflows(repo), search: useSearch(() => "test"),
    }));
    await Bun.sleep(0);
    for (const hook of Object.values(hooks)) {
        expect(hook.loading()).toBe(false);
        expect(hook.error()).toBeInstanceOf(Error);
    }
    expect(hooks.user.user()).toBeUndefined();
    expect(hooks.repos.repos()).toBeUndefined();
    expect(hooks.issues.issues()).toBeUndefined();
    expect(hooks.changes.changes()).toBeUndefined();
    expect(hooks.landings.landings()).toBeUndefined();
    expect(hooks.workflows.workflows()).toBeUndefined();
    expect(hooks.workflows.runs()).toBeUndefined();
    expect(hooks.search.results()).toBeUndefined();
});

function page(start: number, size: number, total: number) {
    return Response.json(
        Array.from({ length: size }, (_, offset) => ({
            id: start + offset, read_at: (start + offset) % 5 === 0 ? "read" : null,
        })),
        { headers: { "X-Total-Count": String(total) } },
    );
}

test("unread spans all pages while notifications keeps the first page", async () => {
    const calls: string[] = [];
    respond((path) => {
        calls.push(path);
        return calls.length === 1 ? page(1, 30, 65)
            : calls.length === 2 ? page(31, 30, 65) : page(61, 5, 65);
    });
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.error()).toBeUndefined();
    expect(feed.notifications()).toHaveLength(30);
    expect(feed.unread()).toBe(52);
    expect(calls).toEqual([1, 2, 3].map((n) => `/api/notifications/list?page=${n}&per_page=30`));
});

test("a failed notification page does not report a partial count and can be retried", async () => {
    respond((path) => path.includes("page=1&") ? page(1, 30, 45) : failure());
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.error()?.message).toBe("unavailable");
    expect(feed.notifications()).toBeUndefined();
    expect(feed.unread()).toBe(0);
    respond(() => page(1, 1, 1));
    feed.refetch();
    await Bun.sleep(0);
    expect(feed.error()).toBeUndefined();
    expect(feed.unread()).toBe(1);
});

test("a failed initial notification request exposes the error without throwing", async () => {
    respond(failure);
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.notifications()).toBeUndefined();
    expect(feed.unread()).toBe(0);
    expect(feed.error()?.message).toBe("unavailable");
});

test("paging stops on a short page and does not double-count overlapping IDs", async () => {
    let calls = 0;
    respond(() => ++calls === 1 ? page(1, 30, 100) : page(29, 4, 32));
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.unread()).toBe(26);
    expect(calls).toBe(2);
});

test("invalid notification rows are reported through error()", async () => {
    respond(() => Response.json([{ id: 12 }]));
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.error()).toBeInstanceOf(Error);
    expect(feed.unread()).toBe(0);
    expect(feed.notifications()).toBeUndefined();
});

test("a refresh keeps the last successful data until a failure settles", async () => {
    respond(() => page(1, 3, 3));
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.unread()).toBe(3);
    respond(failure);
    feed.refetch();
    expect(feed.loading()).toBe(true);
    expect(feed.unread()).toBe(3);
    await Bun.sleep(0);
    expect(feed.unread()).toBe(0);
    expect(feed.error()?.message).toBe("unavailable");
});

test("a repeating full page stops without scanning the reported total", async () => {
    let calls = 0;
    respond(() => {
        calls++;
        return page(1, 30, 300);
    });
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.error()?.message).toBe("Repeated notifications page");
    expect(feed.unread()).toBe(0);
    expect(calls).toBe(2);
});

test("older responses without a total still display the available rows", async () => {
    respond(() => Response.json([{ id: 1, read_at: null }]));
    const feed = mount(useNotifications);
    await Bun.sleep(0);
    expect(feed.unread()).toBe(1);
    expect(feed.notifications()).toHaveLength(1);
});
