import { resourceValue } from "./resourceValue";
import { createResource } from "solid-js";
import { apiFetch } from "../api/client";
import type { Notification, NotificationsPage } from "../api/types";

export type UseNotificationsResult = {
    notifications: () => Notification[] | undefined;
    unread: () => number;
    loading: () => boolean;
    error: () => Error | undefined;
    refetch: () => void;
};

const pageSize = 30;

async function fetchPage(page: number): Promise<NotificationsPage> {
    const response = await apiFetch(`/api/notifications/list?page=${page}&per_page=${pageSize}`);
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || `Failed to fetch notifications (${response.status})`);
    }

    const total = Number(response.headers.get("X-Total-Count"));
    const items: unknown = await response.json();
    if (!Array.isArray(items) || items.some((item) =>
        !Number.isSafeInteger(item?.id) || (item.read_at !== null && typeof item.read_at !== "string")
    )) {
        throw new Error("Invalid notifications page");
    }
    return { total, items };
}

async function fetchNotifications() {
    const first = await fetchPage(1);
    // The header counts read and unread rows. Keep the visible list at
    // one page, but count unread IDs across the initial page range. An
    // insertion between requests can shift an ID onto the following page.
    const pages = Number.isSafeInteger(first.total) ? Math.max(1, Math.ceil(first.total / pageSize)) : 1;
    const seen = new Set<number>();
    let unread = 0;
    for (let page = 1; page <= pages; page++) {
        const { items } = page === 1 ? first : await fetchPage(page);
        const previousSize = seen.size;
        for (const item of items) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            if (item.read_at === null) unread++;
        }
        if (items.length < pageSize) break;
        if (seen.size === previousSize) throw new Error("Repeated notifications page");
    }
    return { items: first.items, unread };
}

export function useNotifications(): UseNotificationsResult {
    const [data, { refetch }] = createResource(fetchNotifications);

    return {
        notifications: () => resourceValue(data)?.items,
        unread: () => resourceValue(data)?.unread ?? 0,
        loading: () => data.loading,
        error: () => data.error as Error | undefined,
        refetch,
    };
}
