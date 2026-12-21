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
    const seen = { uploads: [], creates: [], updates: [], propertyCreates: [], propertyUpdates: [],
        outingCreates: [], outingUpdates: [], articleCreates: [], articleUpdates: [],
        gameCreates: [], gameUpdates: [] };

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

        /* ---- games / entertainment ---- */
        if (req.method === 'GET' && url.pathname === '/entertainment') {
            return send(200, { data: [
                { _id: '5'.repeat(24), banner_heading: 'Taken Game', page_slug: 'taken-game', is_hidden: false },
            ] });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/entertainment/')) {
            return send(200, { data: { _id: url.pathname.split('/').pop(), banner_heading: 'A Game' } });
        }
        if (req.method === 'POST' && url.pathname === '/entertainment') {
            const body = JSON.parse(await text(req));
            seen.gameCreates.push(body);
            return send(201, { success: true, data: { _id: '3'.repeat(24), ...body } });
        }
        if (req.method === 'PUT' && url.pathname.startsWith('/entertainment/')) {
            const body = JSON.parse(await text(req));
            seen.gameUpdates.push(body);
            return send(200, { data: { _id: url.pathname.split('/').pop(), ...body } });
        }

        /* ---- option lists ---- */
        if (req.method === 'GET' && url.pathname === '/option-lists') {
            return send(200, { data: [
                { key: 'offsite_styles', name: 'Offsite styles', value_count: 5 },
                { key: 'cuisines', name: 'Cuisines', value_count: 12 },
                { key: 'place_types', name: 'Place types', value_count: 8 },
            ] });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/option-lists/')
            && url.pathname.endsWith('/values')) {
            const key = url.pathname.split('/')[2];
            return send(200, { data: { key, values: [
                { _id: 'a'.repeat(24), name: 'Party', is_hidden: false },
                { _id: 'b'.repeat(24), name: 'Hidden one', is_hidden: true },
                { _id: 'c'.repeat(24), name: 'Grouped', is_hidden: false, parent: { name: 'A group' } },
            ] } });
        }

        /* ---- outing ---- */
        if (req.method === 'POST' && url.pathname === '/outing') {
            const body = JSON.parse(await text(req));
            seen.outingCreates.push(body);
            return send(200, { data: { _id: '4'.repeat(24), ...body } });
        }
        if (req.method === 'PUT' && url.pathname.startsWith('/outing/')) {
            const body = JSON.parse(await text(req));
            seen.outingUpdates.push(body);
            return send(200, { data: { _id: url.pathname.split('/').pop(), ...body } });
        }

        /* ---- blog ---- */
        if (req.method === 'GET' && url.pathname === '/blog-author') {
            return send(200, { data: [{ _id: '7'.repeat(24), name: 'A Writer', designation: 'Editor', blogs: [1, 2] }] });
        }
        if (req.method === 'GET' && url.pathname === '/blog-category') {
            return send(200, { data: [{ _id: '8'.repeat(24), name: 'Guides', title: 'Guides', blogs: [1] }] });
        }
        if (req.method === 'GET' && url.pathname === '/blog-category/get-blogs') {
            return send(200, { blogs: [{ _id: '6'.repeat(24), title: 'Taken', slug: 'taken-slug', is_hidden: false }] });
        }
        if (req.method === 'GET' && url.pathname.startsWith('/blogs/')) {
            const slug = url.pathname.split('/').pop();
            if (slug === 'taken-slug') {
                return send(200, { data: { _id: '6'.repeat(24), title: 'Taken', slug, is_hidden: false } });
            }
            return send(404, { success: false, message: 'Article not found' });
        }
        if (req.method === 'POST' && url.pathname === '/blogs') {
            const body = JSON.parse(await text(req));
            seen.articleCreates.push(body);
            // The real endpoint answers with a message and no document.
            return send(200, { message: 'Created Succesfully', success: true });
        }
        if (req.method === 'PATCH' && url.pathname.startsWith('/blogs/')) {
            const body = JSON.parse(await text(req));
            seen.articleUpdates.push(body);
            return send(200, { data: { _id: url.pathname.split('/').pop(), ...body } });
        }

        /* ---- properties ---- */
        if (req.method === 'GET' && url.pathname === '/properties-types') {
            return send(200, [
                { _id: 'a'.repeat(24), name: 'Hotel', property_list: [{ _id: 'x', deep: 'nested' }] },
                { _id: 'b'.repeat(24), name: 'Resort', property_list: [] },
            ]);
        }
        if (req.method === 'GET' && url.pathname === '/amenities/get-types') {
            return send(200, ['Free Parking', 'Swimming Pool', 'Wi-Fi']);
        }
        if (req.method === 'GET' && url.pathname === '/location/countries') {
            return send(200, {
                success: true,
                countries: [{
                    _id: 'c'.repeat(24),
                    name: 'India',
                    states: [{
                        _id: 'd'.repeat(24),
                        name: 'Karnataka',
                        cities: [{ _id: 'e'.repeat(24), name: 'Bangalore' }],
                    }, {
                        _id: 'f'.repeat(24),
                        name: 'Goa',
                        cities: [],
                    }],
                }],
            });
        }
        if (req.method === 'GET' && url.pathname === '/outing') {
            return send(200, [
                { _id: '1'.repeat(24), banner_section: { heading: 'Coorg' }, page_slug: 'coorg', is_hidden: false },
            ]);
        }
        if (req.method === 'GET' && url.pathname === '/properties') {
            return send(200, [
                { _id: '2'.repeat(24), banner_section: { heading: 'A Stay' }, page_slug: 'a-stay', is_hidden: false },
            ]);
        }
        if (req.method === 'POST' && url.pathname === '/properties') {
            const body = JSON.parse(await text(req));
            seen.propertyCreates.push(body);
            return send(200, { data: { _id: '3'.repeat(24), ...body } });
        }
        if (req.method === 'PUT' && url.pathname.startsWith('/properties/')) {
            const body = JSON.parse(await text(req));
            seen.propertyUpdates.push(body);
            return send(200, { data: { _id: url.pathname.split('/').pop(), ...body } });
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
