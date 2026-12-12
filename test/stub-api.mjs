/**
 * Stands in for the dashboard API so the image and package tools can be
 * tested without touching the real CDN or database.
 *
 * It is not a mock of the tools' own calls - it is a real HTTP server
 * that parses the real multipart body, so a malformed upload fails here
 * exactly as it would in production. What it does not do is keep
 * anything: an upload returns a plausible URL and is forgotten.
 */
import http from 'node:http';

export function startStub() {
    const seen = { uploads: [], creates: [], updates: [] };

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const send = (code, body) => {
            res.writeHead(code, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };

        if (!req.headers['auth-token']) return send(401, { error: 'no token' });

        if (req.method === 'GET' && url.pathname === '/package-segments') {
            return send(200, { data: [{ _id: 'a'.repeat(24), name: 'Technical & Production' }] });
        }
        if (req.method === 'GET' && url.pathname === '/event-types') {
            return send(200, { data: [{ _id: 'b'.repeat(24), name: 'DJ night / Party' }] });
        }
        if (req.method === 'GET' && url.pathname === '/packages') {
            return send(200, { data: [] });
        }

        if (req.method === 'POST' && url.pathname === '/gallery/main-gallery/upload') {
            // Parse it as a real multipart body; a broken one throws here.
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const buf = Buffer.concat(chunks);
            const ct = req.headers['content-type'] || '';
            if (!ct.startsWith('multipart/form-data') || !ct.includes('boundary=')) {
                return send(400, { error: `not multipart: ${ct}` });
            }
            const nameMatch = buf.toString('latin1').match(/filename="([^"]+)"/);
            const isWebp = buf.includes(Buffer.from('WEBP'));
            seen.uploads.push({ bytes: buf.length, filename: nameMatch?.[1], isWebp });
            return send(200, {
                message: 'Images uploaded successfully.',
                data: [{ _id: 'c'.repeat(24), imagesLink: `https://cdn.example/${nameMatch?.[1] || 'x.webp'}` }],
            });
        }

        if (req.method === 'POST' && url.pathname === '/packages') {
            const body = JSON.parse(await text(req));
            seen.creates.push(body);
            const missing = [];
            if (!body.name) missing.push('name');
            if (!body.thumbnail) missing.push('thumbnail');
            if ((body.gallery || []).length < 2) missing.push('gallery');
            return send(201, {
                data: { _id: 'd'.repeat(24), ...body, is_draft: missing.length > 0, is_hidden: true },
                missing_required: missing,
            });
        }

        if (req.method === 'PUT' && url.pathname.startsWith('/packages/')) {
            const body = JSON.parse(await text(req));
            seen.updates.push(body);
            return send(200, { data: { _id: url.pathname.split('/').pop(), ...body, is_hidden: true }, missing_required: [] });
        }

        send(404, { error: `no stub route for ${req.method} ${url.pathname}` });
    });

    async function text(req) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        return Buffer.concat(chunks).toString('utf8');
    }

    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () =>
            resolve({ url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() })
        );
    });
}
