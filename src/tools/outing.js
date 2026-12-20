/**
 * The outing destination tools - the pages under /outing.
 *
 * Same situation as properties: POST /outing does no validation, and creating
 * one writes the new id into the city's list inside the nested location
 * document. So the rules live here, and ids come from lookups rather than
 * being guessed.
 *
 * One thing to know that the model cannot infer: until very recently these
 * pages had no hidden state at all, and anything created was live the moment
 * it saved. is_hidden exists now and every public read filters on it, which is
 * what makes create_outing_draft safe. There is still no publish tool - a
 * person switches On website on in the dashboard.
 */

import { z } from 'zod';
import { get, post, put } from '../api.js';

const bannerSection = z.object({
    heading: z.string().optional().describe('The destination name. The H1 and the listing title.'),
    tag_line: z.string().optional(),
    description: z.string().optional().describe('The intro paragraph.'),
    image: z.string().optional().describe('Upload with slot outing_banner first, then pass the url.'),
    gallery: z.array(z.string()).optional().describe('Banner strip, slot outing_banner.'),
    points: z.array(z.any()).optional(),
});

const tile = z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    image: z.string().optional().describe('Upload with slot outing_tile first, then pass the url.'),
});

export const outingShape = {
    banner_section: bannerSection.optional(),
    reach_destination: z.object({
        map_string: z.string().optional(),
        transport_mode: z.array(z.any()).optional(),
        detials_to_react: z.string().optional().describe('Spelled this way in the model.'),
    }).optional(),
    best_food: z.array(tile).optional(),
    best_activities: z.array(tile).optional(),
    top_activities: z.array(tile).optional(),
    perks: z.array(z.string()).optional(),
    // Range checked in validate_outing_page rather than here: enforced in the
    // schema, the SDK rejects the call with a protocol error and a model asking
    // what is wrong gets no list of problems.
    rating: z.number().optional().describe('Out of 5.'),
    page_slug: z.string().optional()
        .describe('Lowercase letters, numbers and hyphens. Must be unique.'),
    country: z.string().optional().describe('A country id from list_locations.'),
    state: z.string().optional().describe('A state id from list_locations.'),
    city: z.string().optional().describe('A city id from list_locations.'),
    location_type: z.string().optional(),
    faqs_list: z.array(z.any()).optional(),
    property_list_available: z.array(z.string()).optional()
        .describe('Property ids from list_properties.'),
    testimonials_list: z.array(z.string()).optional(),
    meta_title: z.string().optional(),
    meta_description: z.string().optional(),
    meta_key: z.string().optional(),
    meta_robots: z.string().optional(),
    bottom_section: z.array(z.any()).optional(),
    internal_section: z.array(z.any()).optional(),
};

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const SLUG = /^[a-z0-9-]+$/;

function flattenLocations(countries) {
    const rows = [];
    for (const country of countries || []) {
        for (const state of country.states || []) {
            for (const city of state.cities || []) {
                rows.push({
                    city: city.name, city_id: String(city._id),
                    state: state.name, state_id: String(state._id),
                    country: country.name, country_id: String(country._id),
                });
            }
        }
    }
    return rows;
}

async function problemsWith(draft, { existingSlugs } = {}) {
    const problems = [];
    const b = draft.banner_section || {};

    if (!b.heading || !String(b.heading).trim()) {
        problems.push('banner_section.heading is the destination name and the page has no title without it.');
    }

    if (!draft.page_slug) {
        problems.push('page_slug is required - unlike a package, nothing generates one for an outing page.');
    } else if (!SLUG.test(draft.page_slug)) {
        problems.push('page_slug may only hold lowercase letters, numbers and hyphens.');
    } else if (existingSlugs && existingSlugs.has(draft.page_slug)) {
        // Outing.js declares a unique index, but it does so through an
        // `indexes: []` schema option that Mongoose does not support and
        // silently ignores, so no constraint exists in the database. A
        // duplicate is therefore stored rather than refused, and
        // /outing/<slug> serves whichever document findOne reaches first.
        // That is worse than an error, because nothing reports it.
        problems.push(
            `page_slug "${draft.page_slug}" is already used by another outing page. The server ` +
            'does not actually enforce this, so saving would create a second page at the same ' +
            'address and the site would serve whichever it found first. Pick a different slug.'
        );
    }

    if (!(b.gallery || []).length && !b.image) {
        problems.push('banner_section has no image and no gallery, so the page opens with nothing to look at.');
    }

    if (draft.rating !== undefined && (draft.rating < 0 || draft.rating > 5)) {
        problems.push('rating is shown out of 5.');
    }

    for (const field of ['country', 'state', 'city']) {
        const v = draft[field];
        if (v && !OBJECT_ID.test(String(v))) {
            problems.push(`${field} is not an id. Take one from list_locations rather than passing a name.`);
        }
    }

    for (const id of draft.property_list_available || []) {
        if (!OBJECT_ID.test(String(id))) {
            problems.push(`property_list_available holds "${id}", which is not an id. Use list_properties.`);
            break;
        }
    }

    if (draft.city && OBJECT_ID.test(String(draft.city))) {
        try {
            const res = await get('/location/countries');
            const rows = flattenLocations(res.countries || res);
            const row = rows.find((r) => r.city_id === String(draft.city));
            if (!row) {
                problems.push(`city ${draft.city} is not a city in the location list.`);
            } else {
                if (draft.state && String(draft.state) !== row.state_id) {
                    problems.push(`city ${row.city} sits in ${row.state}, but state is a different id.`);
                }
                if (draft.country && String(draft.country) !== row.country_id) {
                    problems.push(`city ${row.city} sits in ${row.country}, but country is a different id.`);
                }
            }
        } catch {
            problems.push('Could not reach the location list to check the city id.');
        }
    }

    return problems;
}

async function slugsInUse() {
    try {
        const rows = await get('/outing');
        return new Set((Array.isArray(rows) ? rows : []).map((o) => o.page_slug).filter(Boolean));
    } catch {
        return null;
    }
}

function summarise(o) {
    if (!o) return null;
    return {
        _id: o._id,
        name: o.banner_section?.heading,
        page_slug: o.page_slug,
        is_hidden: o.is_hidden,
        on_home_page: o.home_page_property_listing,
    };
}

export const outingTools = [
    {
        name: 'get_outing_page',
        config: {
            title: 'Read an outing destination',
            description: 'The whole stored destination page, as saved.',
            inputSchema: { id: z.string().describe('The outing page _id.') },
        },
        run: async ({ id }) => get(`/outing/${id}`),
    },
    {
        name: 'validate_outing_page',
        config: {
            title: 'Check an outing page without saving',
            description:
                'Reports what is wrong with a draft, checks the ids against the real lists, ' +
                'and checks the web address is not already taken. Worth running first: the ' +
                'endpoint validates nothing, and a duplicate page_slug fails the save outright.',
            inputSchema: {
                draft: z.object(outingShape).describe('The destination page as you would save it.'),
            },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            return {
                ok: problems.length === 0,
                problems,
                note: problems.length
                    ? 'Fix these first. Everything but a duplicate slug can still be saved as a draft.'
                    : 'Nothing outstanding. It will still be created hidden.',
            };
        },
    },
    {
        name: 'create_outing_draft',
        config: {
            title: 'Create an outing destination',
            description:
                'Creates a destination page, always hidden. It will not appear on the website ' +
                'until someone switches it on in the dashboard. Creating one also files it ' +
                'under its city, so pass real ids from list_locations. Run ' +
                'validate_outing_page first.',
            inputSchema: { draft: z.object(outingShape) },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            const body = { ...draft, is_hidden: true, home_page_property_listing: false };
            const created = await post('/outing', body, { envelope: true });
            const saved = created?.data || created;
            return {
                created: summarise(saved) || { note: 'Saved, but the endpoint returned no document.' },
                problems,
                note:
                    'Created hidden. Review it in the dashboard under CMS > Outing Pages, then ' +
                    'switch On website on. ' +
                    (problems.length ? `${problems.length} thing(s) still outstanding.` : ''),
            };
        },
    },
    {
        name: 'update_outing_page',
        config: {
            title: 'Update an outing destination',
            description:
                'Changes fields on an existing destination page. Only what you pass is ' +
                'changed. Cannot publish or hide one. A page already on the website changes ' +
                'straight away, with no draft step.',
            inputSchema: {
                id: z.string().describe('The outing page _id.'),
                changes: z.object(outingShape).describe('Only the fields to change.'),
            },
        },
        run: async ({ id, changes }) => {
            const body = { ...changes };
            delete body.is_hidden;
            delete body.home_page_property_listing;
            const updated = await put(`/outing/${id}`, body, { envelope: true });
            return { updated: summarise(updated?.data || updated) };
        },
    },
];
