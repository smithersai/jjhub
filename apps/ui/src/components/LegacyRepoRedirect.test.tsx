import { render } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());

vi.mock("@solidjs/router", () => ({
    useNavigate: () => navigate,
    useParams: () => ({ repo: "demo" }),
}));

import LegacyRepoRedirect from "./LegacyRepoRedirect";

afterEach(() => {
    navigate.mockReset();
    vi.unstubAllEnvs();
    window.history.replaceState({}, "", "/");
});

it("uses the ~ owner when PUBLIC_REPO_OWNER is empty", () => {
    vi.stubEnv("PUBLIC_REPO_OWNER", "");
    window.history.replaceState({}, "", "/repo/demo/issues");

    render(() => <LegacyRepoRedirect />);

    expect(navigate).toHaveBeenCalledWith("/~/demo/issues", { replace: true });
});
