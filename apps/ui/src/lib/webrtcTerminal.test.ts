import type { Terminal } from "xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SSEClient } from "./authenticatedEventSource";
import { connectWebRTCTerminal } from "./webrtcTerminal";

class Peer {
    static last: Peer;
    signalingState = "stable";
    connectionState = "new";
    onconnectionstatechange: (() => void) | null = null;
    ondatachannel: ((event: { channel: unknown }) => void) | null = null;
    setRemoteDescription = vi.fn(async () => {});
    createAnswer = vi.fn(async () => ({ type: "answer", sdp: "answer" }));
    setLocalDescription = vi.fn(async () => {});
    addIceCandidate = vi.fn(async () => {});
    close = vi.fn(() => {
        this.signalingState = "closed";
    });
    constructor() {
        Peer.last = this;
    }
}

const offer = { status: "webrtc_update", webrtc: { is_runner: true, sdp: JSON.stringify({ type: "offer", sdp: "offer" }) } };

describe("a workspace terminal connection", () => {
    let signal: (data: unknown) => Promise<void>;
    const onError = vi.fn();
    const onDisconnected = vi.fn();
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));

    beforeEach(async () => {
        vi.clearAllMocks();
        fetchMock.mockImplementation(async () => new Response(null, { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);
        vi.stubGlobal("RTCPeerConnection", Peer);
        vi.stubGlobal("RTCSessionDescription", class {});
        vi.stubGlobal("RTCIceCandidate", class {});
        const eventSource = {
            addEventListener: (_type: string, listener: (event: MessageEvent) => Promise<void>) => {
                signal = (data) => listener(new MessageEvent("status", { data: JSON.stringify(data) }));
            },
            removeEventListener: vi.fn(),
        } as unknown as SSEClient;
        await connectWebRTCTerminal({
            sessionId: "s1",
            term: { onData: vi.fn(() => ({ dispose: vi.fn() })), write: vi.fn() } as unknown as Terminal,
            eventSource,
            repoContext: { owner: "alice", repo: "demo" },
            onDisconnected,
            onError,
        });
    });

    afterEach(() => vi.unstubAllGlobals());

    it("answers the runner's offer without reporting an error", async () => {
        await signal(offer);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(onError).not.toHaveBeenCalled();
        expect(Peer.last.close).not.toHaveBeenCalled();
    });

    it("reports a refused answer once and closes the connection", async () => {
        fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));
        await signal(offer);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0]![0].message).toContain("503");
        expect(Peer.last.close).toHaveBeenCalledTimes(1);

        Peer.last.connectionState = "failed";
        Peer.last.onconnectionstatechange!();
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it("reports an offer the browser can't accept", async () => {
        Peer.last.setRemoteDescription.mockRejectedValueOnce(new Error("bad offer"));
        await signal(offer);
        expect(onError.mock.calls.map(([error]) => error.message)).toEqual(["bad offer"]);
    });

    it("reports a connection that fails later, then tells an open terminal it ended", async () => {
        const channel = { close: vi.fn(), onopen: () => {} };
        Peer.last.ondatachannel!({ channel });
        channel.onopen();
        Peer.last.connectionState = "failed";
        Peer.last.onconnectionstatechange!();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onDisconnected).toHaveBeenCalledTimes(1);
    });
});
