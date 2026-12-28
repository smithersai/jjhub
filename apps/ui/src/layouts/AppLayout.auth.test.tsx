import { render, waitFor } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    apiFetch: vi.fn(),
    clearLocalAuth: vi.fn(),
    navigate: vi.fn(),
}));

vi.mock("@solidjs/router", () => ({
    useLocation: () => ({ pathname: "/inbox", search: "" }),
    useNavigate: () => mocks.navigate,
}));
vi.mock("../components/Sidebar", () => ({ default: () => null }));
vi.mock("../components/shell/AgentDock", () => ({ default: () => null }));
vi.mock("../components/shell/TerminalDock", () => ({ default: () => null }));
vi.mock("../components/shell/GlobalStrip", () => ({ default: () => null }));
vi.mock("../components/shell/CommandPalette", () => ({ default: () => null }));
vi.mock("../components/keyboard/KeyboardHelpModal", () => ({ default: () => null }));
vi.mock("../components/keyboard/ChordIndicator", () => ({ default: () => null }));
vi.mock("../lib/keyboard", () => ({
    isEditableTarget: () => false,
    requestSearchFocus: () => false,
    useChordShortcut: () => ({ activeChord: () => null }),
}));
vi.mock("../lib/repoContext", () => ({
    apiFetch: mocks.apiFetch,
    clearLocalAuth: mocks.clearLocalAuth,
    getCurrentRepoContext: () => ({ owner: "", repo: "" }),
    getStoredToken: () => "token stored",
    hasRepoContext: () => false,
    logout: vi.fn(),
}));
vi.mock("../lib/sentry", () => ({
    syncSentryRouteContext: vi.fn(),
    syncSentryUser: vi.fn(),
}));
vi.mock("../stores/pinned-pages", () => ({ setPinnedPagesScope: vi.fn() }));

import AppLayout from "./AppLayout";

describe("AppLayout authentication", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each([
        [401, 1],
        [429, 0],
        [503, 0],
    ])("handles a %i from /api/user by clearing the token %i time(s)", async (status, clears) => {
        mocks.apiFetch.mockResolvedValue(new Response(null, { status }));

        render(() => <AppLayout />);

        await waitFor(() => {
            expect(mocks.navigate).toHaveBeenCalledWith("/login", { replace: true });
        });
        expect(mocks.clearLocalAuth).toHaveBeenCalledTimes(clears);
    });
});
