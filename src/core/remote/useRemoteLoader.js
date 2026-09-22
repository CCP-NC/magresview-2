import { useEffect, useRef, useState } from 'react';
import {
    fetchRemotePayload, validateUrl, deriveFileInfo,
    sanitizeModelName, validateExtension,
    getAllowedMessageOrigins, isOriginAllowed, MAX_PAYLOAD_CHARS
} from './remotePayload';

export function useRemoteLoader(appint) {
    // { status: 'loading'|'error'|'success', message: string } | null
    const [remoteStatus, setRemoteStatus] = useState(null);

    // Repo pattern (cf. MagresViewApp.jsx selRef): interfaces are rebuilt each
    // render, so effects and async callbacks must read through a ref to avoid
    // acting on stale state.
    const appintRef = useRef(appint);
    appintRef.current = appint;

    // Guards the one-shot URL-param load against StrictMode double-mount.
    const urlHandledRef = useRef(false);

    const initialised = appint.initialised;

    // Auto-dismiss success status after 4 seconds
    useEffect(() => {
        if (remoteStatus?.status === 'success') {
            const timer = setTimeout(() => {
                setRemoteStatus(null);
            }, 4000);
            return () => clearTimeout(timer);
        }
    }, [remoteStatus]);

    useEffect(() => {
        if (!initialised) return;

        // ── 1. URL query parameter (?url=...&name=...&format=...) ──────
        if (!urlHandledRef.current) {
            urlHandledRef.current = true;
            const searchParams = new URLSearchParams(window.location.search);
            const fileUrl = searchParams.get('url');
            if (fileUrl) {
                // Strip params first: F5 / remount must never re-fetch.
                // base:'./' deploys under a subpath; pathname preserves it.
                window.history.replaceState({}, '', window.location.pathname);
                loadFromUrl(fileUrl, searchParams);
            }
        }

        // ── 2. postMessage channel ─────────────────────────────────────
        const allowedOrigins = getAllowedMessageOrigins();

        function handleMessage(event) {
            if (!isOriginAllowed(event.origin, allowedOrigins)) return;
            const data = event.data;
            if (!data || typeof data !== 'object') return;
            if (data.type !== 'MAGRESVIEW_LOAD') return;

            const { text } = data;
            if (typeof text !== 'string' || !text.trim()) return;
            if (text.length > MAX_PAYLOAD_CHARS) {
                setRemoteStatus({
                    status: 'error',
                    message: 'Incoming payload exceeds the size limit'
                });
                return;
            }

            let name, ext;
            try {
                name = sanitizeModelName(data.name || 'remote_model');
                ext = validateExtension(data.extension ?? data.format ?? 'magres');
            } catch (err) {
                setRemoteStatus({ status: 'error', message: err.message });
                return;
            }

            const res = appintRef.current.loadFromText(text, name, ext);
            setRemoteStatus(res.success
                ? { status: 'success', message: `Loaded '${res.modelName}'` }
                : { status: 'error', message: `Could not parse '${name}': ${res.error}` });
        }

        window.addEventListener('message', handleMessage);

        // Announce readiness to the host. Payload is type+version ONLY —
        // never include user state, model data, or storage contents.
        const host = window.opener ?? (window.parent !== window ? window.parent : null);
        host?.postMessage({ type: 'MAGRESVIEW_READY', version: 2 }, '*');

        return () => window.removeEventListener('message', handleMessage);

        async function loadFromUrl(fileUrl, searchParams) {
            const allowPrivate = import.meta.env?.VITE_ALLOW_PRIVATE_NETWORK === 'true';
            try {
                const url = validateUrl(fileUrl, allowPrivate);
                const { name, ext } = deriveFileInfo(
                    url,
                    searchParams.get('name'),
                    searchParams.get('format') || searchParams.get('extension') || searchParams.get('ext')
                );

                setRemoteStatus({
                    status: 'loading',
                    message: `Fetching '${name}' from ${url.hostname}...`
                });

                const text = await fetchRemotePayload(fileUrl, allowPrivate);
                const res = appintRef.current.loadFromText(text, name, ext);
                setRemoteStatus(res.success
                    ? { status: 'success', message: `Loaded '${res.modelName}'` }
                    : { status: 'error', message: `Could not parse '${name}': ${res.error}` });
            } catch (err) {
                setRemoteStatus({
                    status: 'error',
                    message: `Remote load failed: ${err.message}`
                });
            }
        }
    }, [initialised]);

    return { remoteStatus, clearRemoteStatus: () => setRemoteStatus(null) };
}
