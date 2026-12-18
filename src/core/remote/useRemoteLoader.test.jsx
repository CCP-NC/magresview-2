import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, act } from '@testing-library/react';
import { useRemoteLoader } from './useRemoteLoader';
import { MAX_PAYLOAD_CHARS } from './remotePayload';

describe('useRemoteLoader hook', () => {
    let mockAppint;
    let originalOpener;
    let originalFetch;

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        originalOpener = window.opener;
        originalFetch = globalThis.fetch;
        import.meta.env.VITE_ALLOWED_MESSAGE_ORIGINS = '*';

        mockAppint = {
            initialised: true,
            loadFromText: vi.fn().mockReturnValue({ success: true, modelName: 'loaded_model' })
        };

        // Reset URL to clean state
        window.history.replaceState({}, '', '/');
    });

    afterEach(() => {
        window.opener = originalOpener;
        globalThis.fetch = originalFetch;
        import.meta.env.VITE_ALLOWED_MESSAGE_ORIGINS = '*';
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('does nothing when viewer is not initialised', () => {
        mockAppint.initialised = false;
        window.opener = { postMessage: vi.fn() };

        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        expect(window.opener.postMessage).not.toHaveBeenCalled();
        expect(result.current.remoteStatus).toBe(null);
    });

    it('sends MAGRESVIEW_READY handshake to window.opener on mount', () => {
        const mockOpener = { postMessage: vi.fn() };
        window.opener = mockOpener;

        renderHook(() => useRemoteLoader(mockAppint));

        expect(mockOpener.postMessage).toHaveBeenCalledWith(
            { type: 'MAGRESVIEW_READY', version: 2 },
            '*'
        );
    });

    it('handles valid MAGRESVIEW_LOAD postMessage and updates status', () => {
        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: {
                    type: 'MAGRESVIEW_LOAD',
                    text: '#$magres-abinitio-v1.0\n[atoms]...',
                    name: 'ethanol',
                    extension: 'magres'
                },
                origin: 'https://nomad-lab.eu'
            }));
        });

        expect(mockAppint.loadFromText).toHaveBeenCalledWith(
            '#$magres-abinitio-v1.0\n[atoms]...',
            'ethanol',
            'magres'
        );
        expect(result.current.remoteStatus).toEqual({
            status: 'success',
            message: "Loaded 'loaded_model'"
        });
    });

    it('handles MAGRESVIEW_LOAD parse error reported by loadFromText', () => {
        mockAppint.loadFromText.mockReturnValue({ success: false, error: 'Bad block header' });
        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: {
                    type: 'MAGRESVIEW_LOAD',
                    text: 'invalid data',
                    name: 'corrupt',
                    extension: 'magres'
                },
                origin: 'https://nomad-lab.eu'
            }));
        });

        expect(result.current.remoteStatus).toEqual({
            status: 'error',
            message: "Could not parse 'corrupt': Bad block header"
        });
    });

    it('rejects postMessage payloads exceeding MAX_PAYLOAD_CHARS', () => {
        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: {
                    type: 'MAGRESVIEW_LOAD',
                    text: 'a'.repeat(MAX_PAYLOAD_CHARS + 10),
                    name: 'too_large'
                },
                origin: 'https://nomad-lab.eu'
            }));
        });

        expect(mockAppint.loadFromText).not.toHaveBeenCalled();
        expect(result.current.remoteStatus).toEqual({
            status: 'error',
            message: 'Incoming payload exceeds the size limit'
        });
    });

    it('ignores postMessage from disallowed origins when allowlist is configured', () => {
        const originalEnv = import.meta.env.VITE_ALLOWED_MESSAGE_ORIGINS;
        import.meta.env.VITE_ALLOWED_MESSAGE_ORIGINS = 'https://nomad-lab.eu,https://trusted.org';

        try {
            const { result } = renderHook(() => useRemoteLoader(mockAppint));

            act(() => {
                window.dispatchEvent(new MessageEvent('message', {
                    data: {
                        type: 'MAGRESVIEW_LOAD',
                        text: 'valid magres',
                        name: 'evil_model'
                    },
                    origin: 'https://untrusted-attacker.com'
                }));
            });

            expect(mockAppint.loadFromText).not.toHaveBeenCalled();
            expect(result.current.remoteStatus).toBe(null);
        } finally {
            import.meta.env.VITE_ALLOWED_MESSAGE_ORIGINS = originalEnv;
        }
    });

    it('fetches and loads payload from URL query parameter, stripping URL', async () => {
        window.history.pushState({}, '', '/?url=https://example.com/structure.cif&name=quartz');

        globalThis.fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers(),
            body: null,
            text: () => Promise.resolve('cif content')
        });

        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        // URL query should be stripped immediately
        expect(window.location.search).toBe('');

        // Wait for fetch to complete
        await act(async () => {
            await Promise.resolve();
        });

        expect(globalThis.fetch).toHaveBeenCalledWith(
            'https://example.com/structure.cif',
            expect.objectContaining({
                method: 'GET',
                credentials: 'omit',
                redirect: 'error'
            })
        );
        expect(mockAppint.loadFromText).toHaveBeenCalledWith('cif content', 'quartz', 'cif');
        expect(result.current.remoteStatus).toEqual({
            status: 'success',
            message: "Loaded 'loaded_model'"
        });
    });

    it('guards against StrictMode double-mount fetching the URL twice', async () => {
        window.history.pushState({}, '', '/?url=https://example.com/test.magres');

        globalThis.fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers(),
            body: null,
            text: () => Promise.resolve('magres text')
        });

        function TestComponent() {
            useRemoteLoader(mockAppint);
            return <div>app</div>;
        }

        // Render under React.StrictMode which mounts, unmounts, and remounts
        render(
            <React.StrictMode>
                <TestComponent />
            </React.StrictMode>
        );

        await act(async () => {
            await Promise.resolve();
        });

        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('reports error banner when URL fetch fails', async () => {
        window.history.pushState({}, '', '/?url=https://example.com/missing.magres');

        globalThis.fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
            statusText: 'Not Found',
            headers: new Headers()
        });

        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        await act(async () => {
            await Promise.resolve();
        });

        expect(result.current.remoteStatus).toEqual({
            status: 'error',
            message: 'Remote load failed: HTTP 404 Not Found'
        });
    });

    it('allows clearing remoteStatus manually', () => {
        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: {
                    type: 'MAGRESVIEW_LOAD',
                    text: 'content',
                    name: 'sample'
                },
                origin: 'https://example.com'
            }));
        });

        expect(result.current.remoteStatus).not.toBe(null);

        act(() => {
            result.current.clearRemoteStatus();
        });

        expect(result.current.remoteStatus).toBe(null);
    });

    it('auto-clears success status after 4 seconds', () => {
        const { result } = renderHook(() => useRemoteLoader(mockAppint));

        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: {
                    type: 'MAGRESVIEW_LOAD',
                    text: 'content',
                    name: 'sample'
                },
                origin: 'https://example.com'
            }));
        });

        expect(result.current.remoteStatus?.status).toBe('success');

        act(() => {
            vi.advanceTimersByTime(4000);
        });

        expect(result.current.remoteStatus).toBe(null);
    });
});
