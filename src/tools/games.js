/**
 * Team building games - the pages under /entertainment.
 *
 * The simplest of the page types. POST /entertainment answers with the created
 * document, writes no back-references into other collections, and the model
 * already carries is_hidden with both public reads filtering on it. So there
 * is no groundwork to lay here and nothing to reconcile after a create: what
 * comes back is what was stored.
 *
 * That leaves the slug as the only real trap. It is not unique in the schema,
 * so a duplicate does not fail the save - it stores a second page that answers
 * to the same address, and /entertainment/<slug> then serves whichever
 * findOne reaches first. Worse than an error, because nothing reports it. The
 * validator checks it against the live list for that reason.
 */

import { z } from 'zod';
import { get, post, put } from '../api.js';

const tile = z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    image: z.string().optional(),
});

export const gameShape = {
    banner_heading: z.string().optional()
        .describe('The game name. The H1 and the listing title.'),
    page_slug: z.string().optional()
        .describe('Lowercase letters, numbers and hyphens. Not enforced unique by the server - check it.'),
    image: z.string().optional()
        .describe('Link preview only, not shown on the page. Upload with slot game_social.'),
    gallery: z.array(z.string()).optional()
        .describe('The banner grid. Upload with slot game_gallery.'),
    overview: z.string().optional().describe('The intro paragraph.'),
    what_to_expect: z.string().optional(),
    rating: z.string().optional().describe('A string in this model, not a number.'),
    activity: z.array(tile).optional()
        .describe('Activity cards. Images use slot game_tile.'),
    benefits: z.array(tile).optional()
        .describe('Benefit rows. Images render at 50x50 - use slot game_icon.'),
    booking_info: z.array(z.any()).optional(),
    booking_customisation: z.string().optional(),
    faqs_list: z.array(z.any()).optional(),
    meta_title: z.string().optional(),
    meta_description: z.string().optional(),
    meta_key: z.string().optional(),
    meta_robots: z.string().optional(),
    bottom_section: z.array(z.any()).optional(),
    internal_section: z.array(z.any()).optional(),
};

const SLUG = /^[a-z0-9-]+$/;

const rows = (res) => (Array.isArray(res) ? res : res && Array.isArray(res.data) ? res.data : []);

async function slugsInUse() {
    try {
        return new Set(rows(await get('/entertainment')).map((g) => g.page_slug).filter(Boolean));
    } catch {
        return null;
    }
}

async function problemsWith(draft, { existingSlugs } = {}) {
    const problems = [];

    if (!draft.banner_heading || !String(draft.banner_heading).trim()) {
        problems.push('banner_heading is the game name and the page has no title without it.');
    }

    if (!draft.page_slug) {
        problems.push('page_slug is required - nothing generates one, and the page has no address without it.');
    } else if (!SLUG.test(draft.page_slug)) {
        problems.push('page_slug may only hold lowercase letters, numbers and hyphens.');
    } else if (existingSlugs === null) {
        problems.push(`Could not check whether page_slug "${draft.page_slug}" is free.`);
    } else if (existingSlugs.has(draft.page_slug)) {
        // Not a unique index, so this stores a duplicate rather than failing.
        problems.push(
            `page_slug "${draft.page_slug}" is already used by another games page. The server does ` +
            'not enforce this, so saving would create a second page at the same address and the ' +
            'site would serve whichever it found first. Pick a different slug.'
        );
    }

    if (!(draft.gallery || []).length) {
        problems.push('gallery is empty, so the banner grid at the top of the page renders nothing.');
    }

    if (!draft.overview) {
        problems.push('overview is the intro paragraph and the page opens straight into the activities without it.');
    }

    if (draft.rating !== undefined && draft.rating !== null && String(draft.rating).trim() !== '') {
        const n = Number(draft.rating);
        if (Number.isNaN(n)) {
            problems.push('rating is a string in this model but should still read as a number, e.g. "4.5".');
        } else if (n < 0 || n > 5) {
            problems.push('rating is shown out of 5.');
        }
    }

    for (const [field, label] of [['activity', 'activity'], ['benefits', 'benefits']]) {
        (draft[field] || []).forEach((row, i) => {
            if (!row || !row.title) problems.push(`${label}[${i}] has no title, so the card renders blank.`);
        });
    }

    return problems;
}

function summarise(g) {
    if (!g) return null;
    return {
        _id: g._id,
        name: g.banner_heading,
        page_slug: g.page_slug,
        is_hidden: g.is_hidden,
    };
}

export const gameTools = [
    {
        name: 'list_games',
        config: {
            title: 'List team building games',
            description:
                'The games pages that exist, hidden ones included. Worth reading before ' +
                'creating one, both for house style and to see which web addresses are taken.',
            inputSchema: {},
        },
        run: async () => {
            const all = rows(await get('/entertainment')).map(summarise);
            return { count: all.length, games: all };
        },
    },
    {
        name: 'get_game',
        config: {
            title: 'Read a team building game',
            description: 'The whole stored games page, as saved.',
            inputSchema: { id: z.string().describe('The games page _id.') },
        },
        run: async ({ id }) => get(`/entertainment/${id}`),
    },
    {
        name: 'validate_game',
        config: {
            title: 'Check a games page without saving',
            description:
                'Reports what is wrong with a draft and checks the web address is not already ' +
                'in use. That last check matters more here than elsewhere: the server does not ' +
                'enforce unique slugs for these pages, so a duplicate is stored silently rather ' +
                'than refused.',
            inputSchema: {
                draft: z.object(gameShape).describe('The games page as you would save it.'),
            },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            return {
                ok: problems.length === 0,
                problems,
                note: problems.length
                    ? 'Fix these first. A duplicate slug in particular will not be caught by the server.'
                    : 'Nothing outstanding. It will still be created hidden.',
            };
        },
    },
    {
        name: 'create_game_draft',
        config: {
            title: 'Create a team building game',
            description:
                'Creates a games page, always hidden. It will not appear on the website until ' +
                'someone switches it on in the dashboard. Run validate_game first.',
            inputSchema: { draft: z.object(gameShape) },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            const body = { ...draft, is_hidden: true };
            const created = await post('/entertainment', body, { envelope: true });
            return {
                created: summarise(created?.data || created)
                    || { note: 'Saved, but the endpoint returned no document.' },
                problems,
                note:
                    'Created hidden. Review it in the dashboard under CMS > Team Building Games, ' +
                    'then switch it on. The descriptions are unverified - have someone who knows ' +
                    'the activity read them first. ' +
                    (problems.length ? `${problems.length} thing(s) still outstanding.` : ''),
            };
        },
    },
    {
        name: 'update_game',
        config: {
            title: 'Update a team building game',
            description:
                'Changes fields on an existing games page. Only what you pass is changed. Cannot ' +
                'publish or hide one. A page already on the website changes straight away, with ' +
                'no draft step.',
            inputSchema: {
                id: z.string().describe('The games page _id.'),
                changes: z.object(gameShape).describe('Only the fields to change.'),
            },
        },
        run: async ({ id, changes }) => {
            const body = { ...changes };
            delete body.is_hidden;
            const updated = await put(`/entertainment/${id}`, body, { envelope: true });
            return { updated: summarise(updated?.data || updated) || { _id: id, note: 'Saved.' } };
        },
    },
];
