/**
 * Platform-agnostic storage abstraction.
 *
 * In a browser, this uses localStorage by default. In a terminal UI,
 * the storage backend can be swapped to a file-based or in-memory store
 * via `configureStorage()`.
 */

import { atom } from "nanostores";

export type StorageBackend = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

let storageBackend: StorageBackend | null = null;

// An atom keeps its binding alive through its listener. The registry must
// not keep discarded atoms (including caller-created ones) alive.
type Binding = { reload(): void };
const bindings = new Set<WeakRef<Binding>>();

/**
 * Configure the storage backend and reload existing persistent atoms.
 * Missing keys use their defaults so values do not leak between backends.
 * If not called, stores will attempt to use window.localStorage
 * and fall back to no-op in non-browser environments.
 */
export function configureStorage(backend: StorageBackend): void {
    storageBackend = backend;
    for (const ref of bindings) {
        const binding = ref.deref();
        if (binding) binding.reload();
        else bindings.delete(ref);
    }
}

function getStorage(): StorageBackend | null {
    if (storageBackend) {
        return storageBackend;
    }
    if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
    }
    return null;
}

export function readStoredString(key: string): string | null {
    try {
        return getStorage()?.getItem(key) ?? null;
    } catch {
        return null;
    }
}

export function writeStoredString(key: string, value: string): void {
    try {
        getStorage()?.setItem(key, value);
    } catch {
        // Ignore storage failures and keep the in-memory value.
    }
}

export function removeStoredString(key: string): void {
    try {
        getStorage()?.removeItem(key);
    } catch {
        // Ignore storage errors.
    }
}

export function readStoredJSON<T>(key: string): T | null {
    const raw = readStoredString(key);
    if (raw == null) {
        return null;
    }
    try {
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

export function writeStoredJSON(key: string, value: unknown): void {
    writeStoredString(key, JSON.stringify(value));
}

/** Bind an atom to a storage format without persisting hydration as an edit. */
export function createStoredAtom<T>(read: () => T, write: (value: T) => void) {
    const store = atom<T>(read());
    const binding = {
        loading: false,
        reload() {
            this.loading = true;
            try {
                store.set(read());
            } finally {
                this.loading = false;
            }
        },
    };
    store.listen((value) => {
        if (!binding.loading) write(value);
    });
    bindings.add(new WeakRef(binding));
    return store;
}

/** Create an atom that persists its value as JSON. */
export function createPersistentAtom<T>(key: string, fallback: T) {
    return createStoredAtom<T>(
        () => readStoredJSON<T>(key) ?? fallback,
        (value) => writeStoredJSON(key, value),
    );
}
