/**
 * The package tools.
 *
 * These are deliberately thin. POST /packages already generates a unique
 * slug, works out what is missing, forces anything incomplete to stay a
 * hidden draft, writes the User log and clears the cache. Re-implementing
 * any of that here would mean two sets of rules that drift apart, and the
 * server's set is the one that decides. So these wrap the endpoints and
 * pass the server's own answer back untouched.
 *
 * Nothing here can publish. There is no tool for it on purpose: a person
 * reviews what was written and flips the toggle in the dashboard.
 */

import { z } from 'zod';
import { get, post, put } from '../api.js';

/**
 * The package shape, as the model may send it.
 *
 * Loose on purpose - every limit is checked by the server, and a schema
 * that duplicated them would reject things the server would have accepted
 * and go stale the moment a limit changes. What this does enforce is the
 * shape: that inclusions are objects with the fields the builder expects,
 * that gallery is a list of urls, that ids are ids. Those are the
 * mistakes a model actually makes.
 */
/**
 * The units a line may be counted in.
 *
 * This is an enum on the server, so anything else is refused at save with
 * a Mongoose validation error. Spelling it out here means the model is
 * held to the list when it writes the call, rather than finding out after
 * the images have already been uploaded.
 */
export const UNITS = ['nos', 'sq ft', 'ft', 'sets', 'hours', 'days', 'persons'];

const inclusion = z.object({
    group: z.string().optional().describe('Group heading, e.g. "Sound". Lines with the same group sit together.'),
    item: z.string().describe('What it is, e.g. "Line array".'),
    quantity: z.number().int().min(1).max(9999),
    unit: z.enum(UNITS).describe(
        `How it is counted. Only these: ${UNITS.join(', ')}. ` +
        'There is no unit for nights or sessions - count nights as days, ' +
        'and a one-off as 1 nos.'
    ),
    is_addon: z.boolean().optional().describe('Offered alongside the package rather than included in it.'),
    spec: z.string().optional().describe('A short detail, e.g. "12-inch".'),
    icon: z.string().optional(),
    photo: z.string().optional().describe('A url from upload_image with slot line_photo.'),
});

const figure = z.object({ label: z.string(), value: z.string() });
const faq = z.object({ question: z.string(), answer: z.string() });

const packageShape = {
    name: z.string().optional(),
    page_slug: z.string().optional().describe('Leave out and it is generated from the name.'),
    segment: z.string().optional().describe('An id from list_segments.'),
    event_types: z.array(z.string()).optional().describe('Ids from list_event_types.'),
    tier_group: z.string().optional(),
    tier_label: z.string().optional(),
    tier_order: z.number().int().optional(),
    thumbnail: z.string().optional().describe('A url from upload_image with slot thumbnail.'),

    tag_line: z.string().optional(),
    intro: z.string().optional(),
    gallery: z.array(z.string()).optional().describe('Urls from upload_image with slot gallery. First is the hero.'),
    video_link: z.string().optional(),

    inclusions: z.array(inclusion).optional(),

    key_figures: z.array(figure).optional(),
    price_from: z.number().optional(),
    price_to: z.number().optional(),
    price_note: z.string().optional(),

    about: z.string().optional(),
    not_included: z.array(z.string()).optional(),
    venue_requirements: z.array(z.string()).optional(),
    setup_time: z.string().optional(),
    lead_time: z.string().optional(),
    pairs_well_with: z.array(z.string()).optional(),
    faqs: z.array(faq).optional(),

    meta_title: z.string().optional(),
    meta_description: z.string().optional(),
    meta_key: z.string().optional().describe('Comma-separated keywords.'),
};

/**
 * Turn the server's answer into something the model can act on.
 *
 * "missing_required" on its own reads like a failure; it is not. An
 * incomplete package is a perfectly good draft, and saying so stops the
 * model from thrashing at a save that actually worked.
 */
function describe(result, verb) {
    const pkg = result?.data || result;
    const missing = result?.missing_required || [];
    return {
        id: String(pkg?._id || ''),
        name: pkg?.name,
        page_slug: pkg?.page_slug,
        is_draft: pkg?.is_draft,
        on_website: pkg?.is_hidden === false,
        missing_required: missing,
        status: missing.length
            ? `${verb} as a draft. It needs ${missing.length} more thing(s) before anyone can put it on the website.`
            : `${verb}. It is complete, and a person can now switch it on for the website.`,
    };
}

export const packageTools = [
    {
        name: 'validate_package',
        config: {
            title: 'Check a package without saving',
            description:
                'Runs a draft past the same rules a save would, and reports what is ' +
                'missing or wrong, without writing anything. Use this before ' +
                'create_package_draft so you are not fixing things one save at a time.',
            inputSchema: { draft: z.object(packageShape).describe('The package as you would save it.') },
        },
        async run({ draft }) {
            // There is no dry-run endpoint, so the checks that can be made
            // locally are made here, against the documented limits. The
            // server remains the authority - this just catches the obvious
            // before a round trip.
            const issues = [];
            const len = (v) => String(v ?? '').trim().length;
            const need = (ok, msg) => { if (!ok) issues.push(msg); };

            need(len(draft.name) >= 5 && len(draft.name) <= 80, 'name must be 5-80 characters');
            need(!!draft.segment, 'segment is required (one id from list_segments)');
            need((draft.event_types || []).length >= 1 && (draft.event_types || []).length <= 5,
                'event_types must have 1-5 ids');
            need(!!draft.thumbnail, 'thumbnail is required (upload_image with slot thumbnail)');
            need(len(draft.tag_line) >= 3 && len(draft.tag_line) <= 40, 'tag_line must be 3-40 characters');
            need(len(draft.intro) >= 120 && len(draft.intro) <= 400, 'intro must be 120-400 characters');
            need((draft.gallery || []).length >= 2 && (draft.gallery || []).length <= 12,
                'gallery must have 2-12 images');

            const lines = draft.inclusions || [];
            need(lines.some((l) => len(l.item) && l.quantity && len(l.unit)),
                'at least one inclusion line needs an item, a quantity and a unit');
            lines.forEach((l, i) => {
                if (len(l.item) > 60) issues.push(`inclusion ${i + 1}: item over 60 characters`);
                if (l.spec && len(l.spec) > 40) issues.push(`inclusion ${i + 1}: spec over 40 characters`);
                if (l.unit && !UNITS.includes(l.unit)) {
                    issues.push(`inclusion ${i + 1}: "${l.unit}" is not a unit. One of: ${UNITS.join(', ')}`);
                }
            });

            const figs = draft.key_figures || [];
            need(figs.length === 0 || (figs.length >= 2 && figs.length <= 4),
                'key_figures must be 2-4, or left out');
            const hasFrom = draft.price_from != null, hasTo = draft.price_to != null;
            need(hasFrom === hasTo, 'price needs both price_from and price_to, or neither');

            if (len(draft.about)) {
                need(len(draft.about) >= 300 && len(draft.about) <= 3000, 'about must be 300-3,000 characters');
            }
            if (len(draft.meta_title)) {
                need(len(draft.meta_title) >= 30 && len(draft.meta_title) <= 60, 'meta_title works best at 30-60 characters');
            }
            if (len(draft.meta_description)) {
                need(len(draft.meta_description) >= 120 && len(draft.meta_description) <= 160,
                    'meta_description works best at 120-160 characters');
            }

            return {
                ok: issues.length === 0,
                issues,
                note: issues.length
                    ? 'It can still be saved as a draft with these outstanding.'
                    : 'Nothing outstanding. Saving this should produce a complete package.',
            };
        },
    },

    {
        name: 'create_package_draft',
        config: {
            title: 'Create a package',
            description:
                'Creates a package. It is saved as a hidden draft unless everything ' +
                'required is present, and even then it is not put on the website - ' +
                'a person does that in the dashboard. Returns the id and anything ' +
                'still missing.',
            inputSchema: { draft: z.object(packageShape) },
        },
        async run({ draft }) {
            // Never let a caller publish, whatever it passed.
            const body = { ...draft, is_hidden: true, on_home_page: false };
            delete body.is_draft;
            const result = await post('/packages', body, { envelope: true });
            return describe(result, 'Created');
        },
    },

    {
        name: 'update_package',
        config: {
            title: 'Update a package',
            description:
                'Changes fields on an existing package. Only the fields you pass are ' +
                'touched. Cannot put a package on the website.',
            inputSchema: {
                id: z.string().describe('The package id.'),
                patch: z.object(packageShape).describe('Only the fields to change.'),
            },
        },
        async run({ id, patch }) {
            const body = { ...patch };
            // Publishing stays a human decision, so these are not passable.
            delete body.is_hidden;
            delete body.is_draft;
            delete body.on_home_page;
            const result = await put(`/packages/${id}`, body, { envelope: true });
            return describe(result, 'Updated');
        },
    },

    {
        name: 'get_package',
        config: {
            title: 'Read a package',
            description: 'The full stored package, to see what is there before changing it.',
            inputSchema: { id: z.string() },
        },
        async run({ id }) {
            return await get(`/packages/${id}`);
        },
    },

    {
        name: 'list_packages',
        config: {
            title: 'List packages',
            description: 'Existing packages, newest first. Useful for pairs_well_with, or to find one to update.',
            inputSchema: {
                q: z.string().optional().describe('Search by name.'),
                limit: z.number().int().min(1).max(50).optional(),
            },
        },
        async run({ q, limit }) {
            const rows = await get('/packages', { search: q, limit: limit || 20 });
            const list = Array.isArray(rows) ? rows : rows?.packages || [];
            return list.map((p) => ({
                id: String(p._id),
                name: p.name,
                page_slug: p.page_slug,
                is_draft: p.is_draft,
                on_website: p.is_hidden === false,
            }));
        },
    },
];
