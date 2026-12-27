/**
 * Sync status management for the JJHub desktop app.
 *
 * Periodically checks whether the remote JJHub instance is reachable,
 * tracks pending sync queue items, recent repos, and notification counts.
 * Exposes the current state for the system tray menu.
 */

export enum SyncStatus {
  Online = "online",
  Offline = "offline",
  Syncing = "syncing",
  Error = "error",
}

export interface RecentRepo {
  /** Full name, e.g. "owner/repo" */
  fullName: string;
  /** Timestamp of last access */
  lastAccessed: Date;
}

export interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  unreadNotifications: number;
  recentRepos: RecentRepo[];
  lastChecked: Date | null;
  lastError: string | null;
}

export type SyncStatusCallback = (state: Readonly<SyncState>) => void;

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

const state: SyncState = {
  status: SyncStatus.Offline,
  pendingCount: 0,
  unreadNotifications: 0,
  recentRepos: [],
  lastChecked: null,
  lastError: null,
};

let pollTimer: ReturnType<typeof setInterval> | null = null;
let callback: SyncStatusCallback | null = null;
let daemonBaseUrl = "http://localhost:4000";

const POLL_INTERVAL_MS = 10_000; // 10 seconds

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Return the full current sync state (read-only snapshot). */
export function currentState(): Readonly<SyncState> {
  return {
    ...state,
    lastChecked: state.lastChecked && new Date(state.lastChecked),
    recentRepos: state.recentRepos.map((repo) => ({
      ...repo,
      lastAccessed: new Date(repo.lastAccessed),
    })),
  };
}

/** Return the current sync status. */
export function currentStatus(): SyncStatus {
  return state.status;
}

/** Return the number of items waiting to sync. */
export function pendingCount(): number {
  return state.pendingCount;
}

/** Return the number of unread notifications. */
export function unreadNotificationCount(): number {
  return state.unreadNotifications;
}

/** Human-readable label for the tray menu. */
export function getSyncStatusLabel(status: SyncStatus, pending: number): string {
  switch (status) {
    case SyncStatus.Online:
      return pending > 0
        ? `Sync Status: Online (${pending} pending)`
        : "Sync Status: Online";
    case SyncStatus.Syncing:
      return "Sync Status: Syncing...";
    case SyncStatus.Offline:
      return "Sync Status: Offline";
    case SyncStatus.Error:
      return "Sync Status: Error";
  }
}

/** Start the periodic sync monitor. */
export function startSyncMonitor(
  daemonUrl: string,
  onStatusChange: SyncStatusCallback,
): void {
  daemonBaseUrl = daemonUrl;
  callback = onStatusChange;

  // Run an initial check immediately
  checkSync(daemonUrl);

  pollTimer = setInterval(() => {
    checkSync(daemonUrl);
  }, POLL_INTERVAL_MS);
}

/** Stop the periodic sync monitor. */
export function stopSyncMonitor(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  callback = null;
}

/** Trigger an immediate sync attempt. */
export function forceSyncNow(): void {
  const url = daemonBaseUrl;
  state.status = SyncStatus.Syncing;
  state.lastError = null;
  notify();

  fetch(`${url}/api/daemon/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
    .then((res) => {
      if (!res.ok) {
        updateState(SyncStatus.Error, state.pendingCount, `Sync returned ${res.status}`);
        return;
      }
      return checkSync(url);
    })
    .catch((err) => {
      updateState(SyncStatus.Offline, state.pendingCount, String(err));
    });
}

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

async function checkSync(daemonUrl: string): Promise<void> {
  try {
    const res = await fetch(`${daemonUrl}/api/daemon/status`, {
      signal: AbortSignal.timeout(5_000),
    });

    if (!res.ok) {
      updateState(SyncStatus.Error, 0, `Daemon status returned ${res.status}`);
      return;
    }

    const body = (await res.json()) as {
      sync_status?: SyncStatus;
      pending_count?: number;
      error?: string | null;
      pendingSyncCount?: number;
      unreadNotifications?: number;
      recentRepos?: Array<{ fullName: string; lastAccessed: string }>;
    };

    const pending = body.pending_count ?? body.pendingSyncCount ?? 0;
    const status = body.sync_status ?? (pending > 0 ? SyncStatus.Syncing : SyncStatus.Online);
    const unread = body.unreadNotifications ?? state.unreadNotifications;
    if (
      !Object.values(SyncStatus).includes(status) ||
      !Number.isSafeInteger(pending) || pending < 0 ||
      !Number.isSafeInteger(unread) || unread < 0
    ) {
      updateState(SyncStatus.Error, state.pendingCount, "Invalid daemon sync status");
      return;
    }
    const repos = body.recentRepos?.map((r) => ({
      fullName: r.fullName,
      lastAccessed: new Date(r.lastAccessed),
    })) ?? state.recentRepos;

    // Compare values, not freshly decoded objects or the poll timestamp.
    const menuChanged =
      unread !== state.unreadNotifications ||
      repos.length !== state.recentRepos.length ||
      repos.some((repo, index) => {
        const previous = state.recentRepos[index];
        return repo.fullName !== previous.fullName ||
          !Object.is(repo.lastAccessed.getTime(), previous.lastAccessed.getTime());
      });

    state.unreadNotifications = unread;
    state.recentRepos = repos;
    updateState(status, pending, body.error ?? null, menuChanged);
  } catch (err) {
    updateState(SyncStatus.Offline, 0, String(err));
  }
}

function updateState(
  status: SyncStatus,
  pending: number,
  error: string | null,
  menuChanged = false,
): void {
  const changed =
    menuChanged ||
    state.status !== status ||
    state.pendingCount !== pending;

  state.status = status;
  state.pendingCount = pending;
  state.lastChecked = new Date();
  state.lastError = error;

  if (changed) {
    notify();
  }
}

function notify(): void {
  if (callback) {
    callback(currentState());
  }
}
