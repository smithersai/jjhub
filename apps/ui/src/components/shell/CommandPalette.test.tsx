import { fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isCommandPaletteOpen } from "../../stores/workbench";
import CommandPalette from "./CommandPalette";

const { navigate, apiFetch } = vi.hoisted(() => ({ navigate: vi.fn(), apiFetch: vi.fn() }));
vi.mock("@solidjs/router", () => ({
    useLocation: () => ({ pathname: "/" }),
    useNavigate: () => navigate,
}));
vi.mock("../../lib/repoContext", () => ({
    getCurrentRepoContext: () => ({ owner: "", repo: "" }),
    apiFetch,
}));

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    isCommandPaletteOpen.set(true);
    render(() => <CommandPalette />);
});

afterEach(() => {
    isCommandPaletteOpen.set(false);
    window.localStorage.removeItem("jjhub.palette.recent");
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it.each(["Enter", "click"])("keeps issue search focused after choosing help via %s", (method) => {
    const input = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "?" } });
    if (method === "Enter") {
        input.focus();
        fireEvent.keyDown(input, { key: "ArrowDown" });
        fireEvent.keyDown(input, { key: "Enter" });
    } else {
        fireEvent.click(screen.getByRole("option", { name: /Use # for issues/ }));
    }
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveFocus();
    expect(input.value).toBe("#");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1]);
    input.setRangeText("bug", input.selectionStart!, input.selectionEnd!, "end");
    fireEvent.input(input);
    expect(input.value).toBe("#bug");
    expect(window.localStorage.getItem("jjhub.palette.recent")).toBeNull();
});

it("drops old issues during both the debounce and the user request", async () => {
    const input = screen.getByRole("combobox");
    let resolveUsers!: (response: Response) => void;
    apiFetch.mockResolvedValueOnce(Response.json({ items: [
        { id: 1, title: "Bug report", number: 2, repository_owner: "org", repository_name: "repo" },
    ] })).mockReturnValueOnce(new Promise<Response>((resolve) => { resolveUsers = resolve; }));

    fireEvent.input(input, { target: { value: "#bug" } });
    await vi.advanceTimersByTimeAsync(200);
    expect(screen.getByRole("option")).toHaveTextContent("Bug report");
    fireEvent.input(input, { target: { value: "@ada" } });
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(200);
    expect(apiFetch).toHaveBeenLastCalledWith(expect.stringContaining("/users?q=ada"), expect.anything());
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-expanded", "true");

    resolveUsers(Response.json({ items: [{ id: 3, username: "ada" }] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByRole("option")).toHaveTextContent("ada");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/users/ada");
    expect(isCommandPaletteOpen.get()).toBe(false);
    expect(window.localStorage.getItem("jjhub.palette.recent")).toBeNull();
});
