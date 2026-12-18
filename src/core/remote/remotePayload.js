export const MAX_PAYLOAD_BYTES = 50 * 1024 * 1024;   // network cap (bytes)
export const MAX_PAYLOAD_CHARS = 50_000_000;          // postMessage cap (UTF-16 code units)
export const FETCH_TIMEOUT_MS = 15000;
export const ALLOWED_EXTENSIONS = ['magres', 'cif', 'cell', 'xyz', 'extxyz'];

// Cosmetic only: names are rendered by React (auto-escaped) and never
// touch a filesystem. This just keeps the sidebar list readable.
export function sanitizeModelName(name) {
    if (!name || typeof name !== 'string') return 'remote_model';
    return name
        .replace(/[^\w.-]/g, '_')
        .slice(0, 100)
        || 'remote_model';
}

// Throws on unknown extensions instead of silently coercing — a .cif
// parsed as .magres produces a far more confusing error downstream.
export function validateExtension(ext) {
    const clean = String(ext ?? '').toLowerCase().replace(/^\./, '');
    if (!ALLOWED_EXTENSIONS.includes(clean)) {
        throw new Error(
            `Unsupported file extension '${clean}' ` +
            `(allowed: ${ALLOWED_EXTENSIONS.join(', ')})`
        );
    }
    return clean;
}

// Derive from URL *pathname*, never the raw string — 'file.cif?token=x'
// must not yield extension 'cif?token=x'.
export function deriveFileInfo(urlInput, overrideName, overrideExt) {
    const url = typeof urlInput === 'string' ? new URL(urlInput) : urlInput;
    const filename = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    const name = sanitizeModelName(overrideName || filename.replace(/\.[^.]+$/, ''));
    const ext = validateExtension(overrideExt || filename.split('.').pop());
    return { name, ext };
}

// Best-effort private-host blocklist. NOT a security boundary: it cannot
// catch DNS rebinding, and IPv6 coverage is partial. The real boundaries are
// the browser's CORS policy and credentials:'omit'. This exists only to fail
// fast on obviously-wrong requests. Note: the WHATWG URL parser canonicalises
// IPv4 hosts, so decimal/octal/hex forms (http://2130706433/) arrive here
// already normalised to dotted-quad and are caught.
const PRIVATE_HOST_REGEX = new RegExp(
    '^(localhost|.+\\.localhost|0\\.0\\.0\\.0' +
    '|127\\.\\d+\\.\\d+\\.\\d+' +
    '|10\\.\\d+\\.\\d+\\.\\d+' +
    '|172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+' +
    '|192\\.168\\.\\d+\\.\\d+' +
    '|169\\.254\\.\\d+\\.\\d+' +               // link-local incl. cloud metadata
    '|\\[::1?\\]|\\[f[cde][0-9a-f]{2}:[^\\]]*\\]|\\[fe80:[^\\]]*\\])$',
    'i'
);

export function validateUrl(rawUrl, allowPrivate = false) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('Invalid URL');
    }
    if (!['https:', 'http:'].includes(parsed.protocol)) {
        throw new Error(`Unsupported protocol: ${parsed.protocol}`);
    }
    if (!allowPrivate && PRIVATE_HOST_REGEX.test(parsed.hostname)) {
        throw new Error('Requests to local or private network addresses are blocked');
    }
    return parsed;
}

export async function fetchRemotePayload(rawUrl, allowPrivate = false) {
    const url = validateUrl(rawUrl, allowPrivate);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
        const response = await fetch(url.href, {
            method: 'GET',
            credentials: 'omit',   // never send ambient cookies
            redirect: 'error',     // a redirect could escape validateUrl — refuse it
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}` +
                (response.statusText ? ` ${response.statusText}` : ''));
        }

        // Early reject when the server declares a size. Content-Length is
        // often absent (chunked) or CORS-hidden, so this is advisory only —
        // the streaming loop below is the actual enforcement.
        const declared = parseInt(response.headers.get('content-length') ?? '', 10);
        if (declared > MAX_PAYLOAD_BYTES) {
            throw new Error('File exceeds the 50 MB size limit');
        }

        // Enforce the cap while streaming, not after buffering.
        if (!response.body) {
            // Environments without stream support (some test mocks): fall back
            const text = await response.text();
            if (text.length > MAX_PAYLOAD_CHARS) {
                throw new Error('File exceeds the 50 MB size limit');
            }
            return text;
        }

        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.byteLength;
            if (received > MAX_PAYLOAD_BYTES) {
                controller.abort();
                throw new Error('File exceeds the 50 MB size limit');
            }
            chunks.push(value);
        }
        const blob = new Blob(chunks);
        if (typeof blob.text === 'function') {
            return await blob.text();
        }
        const decoder = new TextDecoder();
        return chunks.map((c) => decoder.decode(c, { stream: true })).join('') + decoder.decode();
    } finally {
        clearTimeout(timer);
    }
}

// VITE_ALLOWED_MESSAGE_ORIGINS: comma-separated origins, or '*' (default).
//
// Default is open reception. Rationale: incoming text is only parsed, never
// executed; the READY handshake and all outbound messages carry no user
// state; worst case is an unwanted model appearing in the list. Deployments
// that want a closed system set this at build time, e.g.:
//   VITE_ALLOWED_MESSAGE_ORIGINS=https://nomad-lab.eu,https://oasis.example.ac.uk
export function getAllowedMessageOrigins() {
    const envVal = import.meta.env?.VITE_ALLOWED_MESSAGE_ORIGINS;
    if (!envVal || envVal === 'undefined') return '*';
    const raw = String(envVal).trim();
    if (raw === '*' || !raw) return '*';
    return raw.split(',').map((o) => o.trim()).filter(Boolean);
}

export function isOriginAllowed(origin, allowed) {
    return allowed === '*' || (Array.isArray(allowed) && allowed.includes(origin));
}
