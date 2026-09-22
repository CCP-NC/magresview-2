import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    MAX_PAYLOAD_BYTES,
    MAX_PAYLOAD_CHARS,
    FETCH_TIMEOUT_MS,
    ALLOWED_EXTENSIONS,
    sanitizeModelName,
    validateExtension,
    deriveFileInfo,
    validateUrl,
    fetchRemotePayload,
    getAllowedMessageOrigins,
    isOriginAllowed
} from './remotePayload';

describe('remotePayload utilities', () => {
    describe('sanitizeModelName', () => {
        it('falls back to remote_model for null, undefined, non-string, or empty input', () => {
            expect(sanitizeModelName(null)).toBe('remote_model');
            expect(sanitizeModelName(undefined)).toBe('remote_model');
            expect(sanitizeModelName('')).toBe('remote_model');
            expect(sanitizeModelName(123)).toBe('remote_model');
            expect(sanitizeModelName('   ')).toBe('___');
        });

        it('sanitises path traversal and special characters', () => {
            expect(sanitizeModelName('../../etc/passwd')).toBe('.._.._etc_passwd');
            expect(sanitizeModelName('model:name?*<>|"')).toBe('model_name______');
        });

        it('truncates to 100 characters', () => {
            const longName = 'a'.repeat(150);
            expect(sanitizeModelName(longName)).toHaveLength(100);
        });

        it('preserves valid characters (letters, numbers, dots, dashes, underscores)', () => {
            expect(sanitizeModelName('quartz-nmr_2026.model')).toBe('quartz-nmr_2026.model');
        });
    });

    describe('validateExtension', () => {
        it('accepts allowed extensions regardless of case or leading dot', () => {
            for (const ext of ALLOWED_EXTENSIONS) {
                expect(validateExtension(ext)).toBe(ext);
                expect(validateExtension(`.${ext}`)).toBe(ext);
                expect(validateExtension(ext.toUpperCase())).toBe(ext);
                expect(validateExtension(`.${ext.toUpperCase()}`)).toBe(ext);
            }
        });

        it('throws for unknown extensions', () => {
            expect(() => validateExtension('exe')).toThrow(/unsupported file extension 'exe'/i);
            expect(() => validateExtension('cif?token=x')).toThrow(/unsupported file extension/i);
            expect(() => validateExtension('')).toThrow(/unsupported file extension ''/i);
            expect(() => validateExtension(null)).toThrow(/unsupported file extension ''/i);
        });
    });

    describe('deriveFileInfo', () => {
        it('derives name and ext from URL pathname ignoring query params', () => {
            const url = new URL('https://example.com/structures/ethanol.cif?token=secret&download=true');
            const info = deriveFileInfo(url);
            expect(info).toEqual({ name: 'ethanol', ext: 'cif' });
        });

        it('preserves multi-part names like quartz.nmr.magres', () => {
            const url = new URL('https://example.com/quartz.nmr.magres');
            const info = deriveFileInfo(url);
            expect(info).toEqual({ name: 'quartz.nmr', ext: 'magres' });
        });

        it('handles URL-encoded pathnames', () => {
            const url = new URL('https://example.com/my%20crystal%20file.cell');
            const info = deriveFileInfo(url);
            expect(info).toEqual({ name: 'my_crystal_file', ext: 'cell' });
        });

        it('accepts string input as well as URL object', () => {
            const info = deriveFileInfo('https://example.com/test.xyz');
            expect(info).toEqual({ name: 'test', ext: 'xyz' });
        });

        it('honours overrideName and overrideExt', () => {
            const url = new URL('https://example.com/download?id=123');
            const info = deriveFileInfo(url, 'custom_name', 'magres');
            expect(info).toEqual({ name: 'custom_name', ext: 'magres' });
        });

        it('throws if extension cannot be derived and no override given', () => {
            const url = new URL('https://example.com/download');
            expect(() => deriveFileInfo(url)).toThrow(/unsupported file extension/i);
        });
    });

    describe('validateUrl', () => {
        it('accepts valid public https and http URLs', () => {
            const u1 = validateUrl('https://nomad-lab.eu/files/structure.magres');
            expect(u1.hostname).toBe('nomad-lab.eu');

            const u2 = validateUrl('http://example.org/model.cif');
            expect(u2.hostname).toBe('example.org');
        });

        it('throws for invalid URL strings', () => {
            expect(() => validateUrl('not a url')).toThrow('Invalid URL');
            expect(() => validateUrl('://missing-scheme')).toThrow('Invalid URL');
        });

        it('rejects forbidden protocols', () => {
            expect(() => validateUrl('javascript:alert(1)')).toThrow(/unsupported protocol/i);
            expect(() => validateUrl('data:text/plain;base64,SGVsbG8=')).toThrow(/unsupported protocol/i);
            expect(() => validateUrl('file:///etc/passwd')).toThrow(/unsupported protocol/i);
            expect(() => validateUrl('blob:https://example.com/uuid')).toThrow(/unsupported protocol/i);
            expect(() => validateUrl('ftp://ftp.example.com/file')).toThrow(/unsupported protocol/i);
        });

        it('blocks private and local addresses by default', () => {
            const privateUrls = [
                'http://localhost/file.magres',
                'http://localhost:8080/file.magres',
                'http://foo.localhost/file.magres',
                'http://127.0.0.1/file.magres',
                'http://127.0.0.2:3000/file.magres',
                'http://0.0.0.0/file.magres',
                'http://10.0.0.1/file.magres',
                'http://172.16.0.1/file.magres',
                'http://172.31.255.255/file.magres',
                'http://192.168.1.1/file.magres',
                'http://169.254.169.254/latest/meta-data/', // AWS metadata
                'http://[::1]/file.magres',
                'http://2130706433/file.magres' // Canonicalised by URL parser to 127.0.0.1
            ];

            for (const url of privateUrls) {
                expect(() => validateUrl(url, false)).toThrow(/blocked/i);
            }
        });

        it('permits private addresses when allowPrivate is true', () => {
            const parsed = validateUrl('http://localhost:8000/test.magres', true);
            expect(parsed.hostname).toBe('localhost');
            const parsedIp = validateUrl('http://127.0.0.1:8000/test.magres', true);
            expect(parsedIp.hostname).toBe('127.0.0.1');
        });
    });

    describe('fetchRemotePayload', () => {
        const originalFetch = globalThis.fetch;

        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        });

        afterEach(() => {
            globalThis.fetch = originalFetch;
            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('calls fetch with GET, credentials: omit, and redirect: error', async () => {
            let capturedOptions = null;
            globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
                capturedOptions = opts;
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: new Headers(),
                    body: null,
                    text: () => Promise.resolve('# magres content')
                });
            });

            const content = await fetchRemotePayload('https://example.com/test.magres');
            expect(content).toBe('# magres content');
            expect(capturedOptions.method).toBe('GET');
            expect(capturedOptions.credentials).toBe('omit');
            expect(capturedOptions.redirect).toBe('error');
            expect(capturedOptions.signal).toBeDefined();
        });

        it('throws when HTTP response status is not ok', async () => {
            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 404,
                statusText: 'Not Found',
                headers: new Headers()
            });

            await expect(fetchRemotePayload('https://example.com/missing.magres'))
                .rejects.toThrow(/HTTP 404 Not Found/);
        });

        it('rejects early when declared Content-Length exceeds MAX_PAYLOAD_BYTES', async () => {
            const headers = new Headers();
            headers.set('content-length', String(MAX_PAYLOAD_BYTES + 100));

            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                headers,
                body: null
            });

            await expect(fetchRemotePayload('https://example.com/huge.magres'))
                .rejects.toThrow(/exceeds the 50 MB size limit/);
        });

        it('enforces size cap while streaming and aborts the stream', async () => {
            // Mock a stream delivering chunks that exceed 50 MB
            const chunk = new Uint8Array(20 * 1024 * 1024); // 20 MB chunk
            let readCount = 0;
            const mockReader = {
                read: vi.fn().mockImplementation(() => {
                    readCount++;
                    if (readCount <= 3) {
                        return Promise.resolve({ done: false, value: chunk });
                    }
                    return Promise.resolve({ done: true, value: undefined });
                })
            };

            globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    headers: new Headers(),
                    body: {
                        getReader: () => mockReader
                    }
                });
            });

            await expect(fetchRemotePayload('https://example.com/streaming-huge.magres'))
                .rejects.toThrow(/exceeds the 50 MB size limit/);
            // 3rd chunk pushed received to 60 MB > 50 MB
            expect(readCount).toBe(3);
        });

        it('streams successfully when payload is under limit', async () => {
            const chunk1 = new TextEncoder().encode('Hello ');
            const chunk2 = new TextEncoder().encode('world!');
            const chunks = [chunk1, chunk2];
            let idx = 0;
            const mockReader = {
                read: vi.fn().mockImplementation(() => {
                    if (idx < chunks.length) {
                        return Promise.resolve({ done: false, value: chunks[idx++] });
                    }
                    return Promise.resolve({ done: true, value: undefined });
                })
            };

            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                headers: new Headers(),
                body: {
                    getReader: () => mockReader
                }
            });

            const text = await fetchRemotePayload('https://example.com/stream.magres');
            expect(text).toBe('Hello world!');
        });

        it('aborts on timeout after 15 seconds', async () => {
            let capturedSignal;
            globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
                capturedSignal = opts.signal;
                return new Promise((resolve, reject) => {
                    opts.signal.addEventListener('abort', () => {
                        const err = new Error('The operation was aborted');
                        err.name = 'AbortError';
                        reject(err);
                    });
                });
            });

            const promise = fetchRemotePayload('https://example.com/slow.magres');
            // Advance fake timers by FETCH_TIMEOUT_MS
            vi.advanceTimersByTime(FETCH_TIMEOUT_MS);

            await expect(promise).rejects.toThrow(/aborted/);
            expect(capturedSignal.aborted).toBe(true);
        });
    });

    describe('postMessage origin policy', () => {
        it('returns * when VITE_ALLOWED_MESSAGE_ORIGINS is unset or *', () => {
            expect(getAllowedMessageOrigins()).toBe('*');
            expect(isOriginAllowed('https://random-site.com', '*')).toBe(true);
            expect(isOriginAllowed('https://nomad-lab.eu', '*')).toBe(true);
        });

        it('checks origins against an allowlist array', () => {
            const allowed = ['https://nomad-lab.eu', 'https://oasis.example.ac.uk'];
            expect(isOriginAllowed('https://nomad-lab.eu', allowed)).toBe(true);
            expect(isOriginAllowed('https://oasis.example.ac.uk', allowed)).toBe(true);
            expect(isOriginAllowed('https://evil.com', allowed)).toBe(false);
            expect(isOriginAllowed('http://nomad-lab.eu', allowed)).toBe(false); // protocol mismatch
        });
    });
});
