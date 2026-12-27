/**
 * Sync status monitoring for JJHub editor integrations.
 *
 * Provides types and utilities for tracking the daemon's synchronization
 * state with the remote JJHub server.
 */

/** Possible sync states for the daemon. */
export type SyncStatus = "online" | "offline" | "syncing" | "error";

export type SyncStatusInfo = {
  status: SyncStatus;
  last_sync_at: string | null;
  pending_count: number;
  error_message?: string;
};

/** The daemon exposes sync state as part of its overall status. */
export type DaemonStatus = {
  sync_status: SyncStatus;
  last_sync_at: string | null;
  pending_count: number;
  error: string | null;
};

export function syncStatusInfo(data: DaemonStatus): SyncStatusInfo {
  return {
    status: data.sync_status,
    last_sync_at: data.last_sync_at,
    pending_count: data.pending_count,
    ...(data.error ? { error_message: data.error } : {}),
  };
}

/**
 * Poll the daemon's sync status endpoint periodically.
 *
 * Returns a cleanup function that stops polling when called.
 *
 * @param url - The daemon base URL (e.g. "http://127.0.0.1:3000")
 * @param callback - Called with the latest sync status on each poll
 * @param intervalMs - Polling interval in milliseconds (default: 5000)
 * @returns A function to stop polling
 */
export function pollSyncStatus(
  url: string,
  callback: (status: SyncStatusInfo) => void,
  intervalMs = 5_000,
): () => void {
  let stopped = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  async function poll() {
    if (stopped) return;

    let info: SyncStatusInfo;
    try {
      const res = await fetch(`${url}/api/daemon/status`, {
        signal: AbortSignal.timeout(3000),
      });
      info = res.ok
        ? syncStatusInfo(await res.json() as DaemonStatus)
        : {
            status: "error",
            last_sync_at: null,
            pending_count: 0,
            error_message: `HTTP ${res.status}`,
          };
    } catch {
      info = { status: "offline", last_sync_at: null, pending_count: 0 };
    }

    if (stopped) return;
    try {
      await callback(info);
    } catch (error) {
      console.error("JJHub sync listener failed", error);
    }

    if (!stopped) {
      timeoutId = setTimeout(poll, intervalMs);
    }
  }

  // Start the first poll immediately
  poll();

  return () => {
    stopped = true;
    if (timeoutId != null) clearTimeout(timeoutId);
  };
}

/**
 * Get the number of items pending sync with the remote.
 *
 * @param url - The daemon base URL (e.g. "http://127.0.0.1:3000")
 * @returns The pending sync count, or 0 if the daemon is unreachable
 */
export async function getPendingSyncCount(url: string): Promise<number> {
  try {
    const res = await fetch(`${url}/api/daemon/status`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return 0;
    const data = (await res.json()) as DaemonStatus;
    return data.pending_count;
  } catch {
    return 0;
  }
}
