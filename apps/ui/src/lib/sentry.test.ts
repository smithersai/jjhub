import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/solid', () => ({
    init: vi.fn(),
    replayIntegration: vi.fn(() => ({ name: 'Replay' })),
    thirdPartyErrorFilterIntegration: vi.fn(() => ({ name: 'ThirdPartyErrorsFilter' })),
    withScope: vi.fn(),
    captureException: vi.fn(),
    setUser: vi.fn(),
    setContext: vi.fn(),
    setTag: vi.fn(),
}));

vi.mock('@sentry/solid/solidrouter', () => ({
    solidRouterBrowserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
}));

let sentryHelpers: typeof import('./sentry');

beforeAll(async () => {
    sentryHelpers = await import('./sentry');
});

describe('sentry helpers', () => {
    it('falls back for invalid sample rates', () => {
        expect(sentryHelpers.parseSampleRate(undefined, 0.2)).toBe(0.2);
        expect(sentryHelpers.parseSampleRate('2', 0.2)).toBe(0.2);
        expect(sentryHelpers.parseSampleRate('-1', 0.2)).toBe(0.2);
        expect(sentryHelpers.parseSampleRate('0.5', 0.2)).toBe(0.5);
    });

    it('normalizes urls for safe reporting', () => {
        expect(sentryHelpers.stripUrl('/api/repos/foo/bar?token=secret#hash')).toBe('/api/repos/foo/bar');
        expect(sentryHelpers.stripUrl('https://example.com/a/b?x=1')).toBe('https://example.com/a/b');
    });

    it('detects internal api urls from relative or absolute inputs', () => {
        expect(sentryHelpers.isInternalApiUrl('/api/repos/foo/bar', 'http://localhost:3000')).toBe(true);
        expect(sentryHelpers.isInternalApiUrl('http://localhost:3000/api/repos/foo/bar', 'http://localhost:3000')).toBe(true);
        expect(sentryHelpers.isInternalApiUrl('https://example.com/api/repos/foo/bar', 'http://localhost:3000')).toBe(false);
    });

    it('captures only server-side api failures', () => {
        expect(sentryHelpers.shouldCaptureFetchResponse('/api/repos/foo/bar', 500, 'http://localhost:3000')).toBe(true);
        expect(sentryHelpers.shouldCaptureFetchResponse('/api/repos/foo/bar', 404, 'http://localhost:3000')).toBe(false);
        expect(sentryHelpers.shouldCaptureFetchResponse('/api/health', 500, 'http://localhost:3000')).toBe(false);
        expect(sentryHelpers.shouldCaptureFetchResponse('https://example.com/api/repos/foo/bar', 500, 'http://localhost:3000')).toBe(false);
    });

    it('resolves relative request urls against the current origin', () => {
        expect(sentryHelpers.resolveRequestUrl('/api/repos/foo/bar')).toBe(`${window.location.origin}/api/repos/foo/bar`);
    });
});

describe('Sentry viewer identity', () => {
    const user = { id: 42, username: 'alice', email: 'alice@example.test', display_name: 'Alice' };

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
        vi.resetModules();
    });

    async function initialize(flag?: string) {
        vi.resetModules();
        vi.stubGlobal('fetch', undefined);
        vi.stubEnv('VITE_SENTRY_DSN', 'https://example@collector.invalid/1');
        vi.stubEnv('VITE_SENTRY_SEND_DEFAULT_PII', flag);
        const sdk = await import('@sentry/solid');
        const { initSentry, syncSentryUser } = await import('./sentry');
        initSentry();
        vi.mocked(sdk.setContext).mockClear();
        return { sdk, syncSentryUser };
    }

    it.each([undefined, 'false', 'invalid'])('omits identity for the PII flag %s', async flag => {
        const { sdk, syncSentryUser } = await initialize(flag);
        syncSentryUser(user);
        expect(sdk.init).toHaveBeenCalledWith(expect.objectContaining({ sendDefaultPii: false }));
        expect(vi.mocked(sdk.setUser).mock.calls).toEqual([[null]]);
        expect(vi.mocked(sdk.setContext).mock.calls).toEqual([['viewer', null]]);
    });

    it('attaches identity only on opt-in and removes both fields on logout', async () => {
        const { sdk, syncSentryUser } = await initialize('true');
        syncSentryUser(user);
        expect(sdk.init).toHaveBeenCalledWith(expect.objectContaining({ sendDefaultPii: true }));
        expect(sdk.setUser).toHaveBeenCalledWith({ id: '42', username: user.username, email: user.email });
        expect(sdk.setContext).toHaveBeenCalledWith('viewer', {
            username: user.username,
            display_name: user.display_name,
        });
        syncSentryUser(null);
        expect(sdk.setUser).toHaveBeenLastCalledWith(null);
        expect(sdk.setContext).toHaveBeenLastCalledWith('viewer', null);
    });
});
