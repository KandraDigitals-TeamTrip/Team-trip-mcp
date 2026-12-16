/**
 * Thin client over the dashboard's own API.
 *
 * Every rule a package must satisfy already lives on the server, which
 * also writes the User log and clears the cache. So this server adds no
 * validation of its own - it calls the same endpoints the dashboard
 * calls, and lets the server be the authority.
 */

import { config } from './config.js';

export class ApiError extends Error {
    constructor(status, body, url) {
        // Surface the server's own wording. It is written for a person and
        // says things like which field is missing, which is exactly what
        // the model needs to fix its next attempt.
        const detail =
            (body && (body.error || body.message)) ||
            (typeof body === 'string' ? body.slice(0, 300) : '') ||
            `HTTP ${status}`;
        super(detail);
        this.status = status;
        this.body = body;
        this.url = url;
    }
}

export async function api(method, route, { query, body, form, envelope } = {}) {
    const url = new URL(config.apiUrl + route);
    for (const [k, v] of Object.entries(query || {})) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }

    let res;
    try {
        res = await fetch(url, {
            method,
            headers: {
                // A key when there is one, the older session token otherwise.
                ...(config.apiKey ? { 'x-api-key': config.apiKey } : { 'auth-token': config.token }),
                // FormData sets its own content-type with the multipart
                // boundary; setting one here would corrupt the body.
                ...(body ? { 'content-type': 'application/json' } : {}),
            },
            body: form ? form : body ? JSON.stringify(body) : undefined,
            // Uploads are slower than reads and go over the open internet.
            signal: AbortSignal.timeout(form ? 180_000 : 30_000),
        });
    } catch (e) {
        throw new Error(`Could not reach ${config.apiUrl}: ${e.message}`);
    }

    const text = await res.text();
    let parsed;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = text;
    }

    if (res.status === 401) {
        throw new ApiError(401, { error: config.apiKey
            ? 'That API key was rejected. It may have been revoked - make a new one in the dashboard under AI Assistant.'
            : 'The token was rejected. Check TEAMTRIP_TOKEN.' }, String(url));
    }
    if (!res.ok) throw new ApiError(res.status, parsed, String(url));

    // Most routes answer { data: ... }; a few answer the object directly.
    // Unwrapping loses anything sitting beside data - /packages returns
    // missing_required there, which is the whole point of the call - so a
    // caller that needs the envelope asks for it.
    if (envelope) return parsed;
    return parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
}

export const get = (route, query) => api('GET', route, { query });
export const post = (route, body, opts) => api('POST', route, { body, ...opts });
export const put = (route, body, opts) => api('PUT', route, { body, ...opts });
export const patch = (route, body, opts) => api('PATCH', route, { body, ...opts });
export const postForm = (route, form) => api('POST', route, { form });
