/**
 * The property tools - the pages under /stays on the public site.
 *
 * These are thicker than the package tools, for one reason: POST /properties
 * does no validation. It is `new Properties(data)` straight through. So where
 * the package tools could hand the server's own verdict back, these have to
 * carry the rules themselves, written from the model and the pages that
 * render it.
 *
 * Creating a property also writes into three other collections - the property
 * type's list, the outing page's list, and the city's list inside the nested
 * location document. A wrong city id does not merely mislabel the property,
 * it files it under the wrong city. That is why ids are never guessed here:
 * every reference has a lookup tool, and validate_property checks the ids it
 * is given are real before anything is written.
 *
 * Nothing here can publish. create_property_draft forces is_hidden, and there
 * is no tool to clear it - a person does that in the dashboard.
 */

import { z } from 'zod';
import { get, post, put } from '../api.js';
import { shapeFor, unknownFields, manifestInfo } from '../fieldShape.js';

/** Suitable-for tiles: the "good for team offsites" row on a stay page. */
/**
 * The fields, generated from the website's own Mongoose schema.
 *
 * This was 21 hand-written fields and the model has 83. The property profile
 * work added the verdict, room categories, spaces, policies, location access,
 * connectivity, seasons and past events, and none of them were here - so an
 * assistant filling in a profile had them stripped out by zod on the way past
 * and got a success back. See src/fieldShape.js.
 */
export const propertyShape = shapeFor('property');

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const SLUG = /^[a-z0-9-]+$/;

function flattenLocations(countries) {
    const rows = [];
    for (const country of countries || []) {
        for (const state of country.states || []) {
            for (const city of state.cities || []) {
                rows.push({
                    city: city.name,
                    city_id: String(city._id),
                    state: state.name,
                    state_id: String(state._id),
                    country: country.name,
                    country_id: String(country._id),
                });
            }
            if (!(state.cities || []).length) {
                rows.push({
                    city: null, city_id: null,
                    state: state.name, state_id: String(state._id),
                    country: country.name, country_id: String(country._id),
                });
            }
        }
    }
    return rows;
}

/**
 * What is wrong with a draft, in the order a person would fix it.
 *
 * Written from the model and from what the stays pages need to render, since
 * the endpoint itself accepts anything.
 */

/**
 * The page_slug values already in use.
 *
 * Returns null when the question could not be answered, so the caller reports
 * that it did not check rather than implying the slug is free.
 */
async function slugsInUse() {
    try {
        const rows = await get('/properties');
        return new Set((Array.isArray(rows) ? rows : []).map((p) => p.page_slug).filter(Boolean));
    } catch {
        return null;
    }
}

async function problemsWith(draft, { existingSlugs } = {}) {
    const problems = [...unknownFields(draft, 'property')];
    const b = draft.banner_section || {};

    /*
     * The profile fields that are never served to the website. Writing one is
     * allowed - they are what the sales team reads - but an assistant should
     * know it is not writing public copy. The list comes from the schema, so
     * it cannot fall out of step with what the API actually withholds.
     */
    const internal = manifestInfo.internalPaths.property
        .filter((p) => !p.includes('.') && draft[p] !== undefined);
    if (internal.length) {
        problems.push(
            `These are internal and never shown on the website: ${internal.join(', ')}. `
            + 'That is intended - they are for the team - but do not write public copy into them.',
        );
    }

    if (draft.verdict && draft.verdict.show_on_website === undefined
        && (draft.verdict.line || (draft.verdict.good_for || []).length)) {
        problems.push(
            'verdict has content but show_on_website is not set, so none of it reaches the '
            + 'page. Set verdict.show_on_website to true to publish it.',
        );
    }
    if (draft.verdict?.show_watch_out_for && !(draft.verdict.watch_out_for || []).length) {
        problems.push('verdict.show_watch_out_for is on but watch_out_for is empty.');
    }

    if (draft.google && draft.google.show_on_website === undefined && draft.google.rating) {
        problems.push('google.rating is set but google.show_on_website is not, so it stays hidden.');
    }

    if (draft.total_rooms && (draft.room_categories || []).length) {
        const summed = draft.room_categories.reduce((n, r) => n + (Number(r?.rooms) || 0), 0);
        if (summed > draft.total_rooms) {
            problems.push(
                `room_categories add up to ${summed} rooms but total_rooms is ${draft.total_rooms}.`,
            );
        }
    }

    for (const v of draft.verified || []) {
        if (v?.tab && !manifestInfo.propertyTabs.includes(v.tab)) {
            problems.push(`verified: "${v.tab}" is not one of the tabs.`);
        }
    }

    for (const [a, b2, label] of [
        ['quiet_hours_from', 'quiet_hours_to', 'quiet_hours'],
        ['check_in', 'check_out', 'check in/out'],
    ]) {
        if (draft[a] && !draft[b2]) problems.push(`${a} is set but ${b2} is not, so ${label} reads oddly.`);
    }

    if (!b.heading || !String(b.heading).trim()) {
        problems.push('banner_section.heading is the property name and the page has no title without it.');
    } else if (String(b.heading).length > 120) {
        problems.push('banner_section.heading is over 120 characters and will wrap badly as an H1.');
    }

    if (draft.page_slug && !SLUG.test(draft.page_slug)) {
        problems.push('page_slug may only hold lowercase letters, numbers and hyphens.');
    } else if (draft.page_slug && existingSlugs === null) {
        problems.push(`Could not check whether page_slug "${draft.page_slug}" is free.`);
    } else if (draft.page_slug && existingSlugs && existingSlugs.has(draft.page_slug)) {
        // Properties.js declares a unique index on page_slug, but through an
        // `indexes: []` schema option that Mongoose does not support and
        // silently ignores, so no constraint reaches the database. A duplicate
        // is stored rather than refused, and /stays/<slug> then serves
        // whichever document findOne reaches first - worse than an error,
        // because nothing reports it.
        problems.push(
            `page_slug "${draft.page_slug}" is already used by another property. The server does ` +
            'not actually enforce this, so saving would create a second page at the same address ' +
            'and the site would serve whichever it found first. Pick a different slug.'
        );
    }

    if (!draft.image) {
        problems.push('image is the listing card picture. Without it the property shows a placeholder on /stays.');
    }

    const gallery = b.gallery || [];
    if (!gallery.length) {
        problems.push('banner_section.gallery is empty, so the page opens with no photographs.');
    }

    for (const [field, pattern, label] of [
        ['property_type', OBJECT_ID, 'list_property_types'],
        ['country', OBJECT_ID, 'list_locations'],
        ['state', OBJECT_ID, 'list_locations'],
        ['city', OBJECT_ID, 'list_locations'],
        ['outing_page', OBJECT_ID, 'list_outing_pages'],
    ]) {
        const v = draft[field];
        if (v && !pattern.test(String(v))) {
            problems.push(`${field} is not an id. Take one from ${label} rather than passing a name.`);
        }
    }

    // A city id that belongs to a different state files the property under the
    // wrong city, and nothing downstream notices.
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

    if (draft.amenities_list && draft.amenities_list.length) {
        try {
            const known = await get('/amenities/get-types');
            const set = new Set((Array.isArray(known) ? known : []).map(String));
            const unknown = draft.amenities_list.filter((a) => !set.has(String(a)));
            if (unknown.length) {
                problems.push(
                    `These amenities are not in the list and will render blank: ${unknown.slice(0, 8).join(', ')}` +
                    `${unknown.length > 8 ? ` and ${unknown.length - 8} more` : ''}. Use list_amenities.`
                );
            }
        } catch {
            problems.push('Could not reach the amenities list to check the names.');
        }
    }

    for (const [i, tile] of (draft.suitable_for_list || []).entries()) {
        if (!tile.title) problems.push(`suitable_for_list[${i}] has no title.`);
    }

    return problems;
}

function summarise(p) {
    if (!p) return null;
    return {
        _id: p._id,
        name: p.banner_section?.heading,
        page_slug: p.page_slug,
        is_hidden: p.is_hidden,
        on_home_page: p.home_page_property_listing,
    };
}

export const propertyTools = [
    {
        name: 'list_property_types',
        config: {
            title: 'Property types to choose from',
            description:
                'The property types a property can be filed under, with their ids. ' +
                'Pass the id, never the name.',
            inputSchema: {},
        },
        run: async () => {
            const rows = await get('/properties-types');
            // The endpoint returns every property nested under each type, which
            // is far more than anyone needs to pick one.
            return (Array.isArray(rows) ? rows : []).map((t) => ({
                _id: t._id,
                name: t.name,
                properties: (t.property_list || []).length,
            }));
        },
    },
    {
        name: 'list_amenities',
        config: {
            title: 'Amenities to choose from',
            description:
                'Every amenity name the site knows. amenities_list must hold these exact ' +
                'strings - anything else renders as a blank row on the page.',
            inputSchema: {},
        },
        run: async () => {
            const rows = await get('/amenities/get-types');
            return { count: Array.isArray(rows) ? rows.length : 0, amenities: rows };
        },
    },
    {
        name: 'list_locations',
        config: {
            title: 'Countries, states and cities',
            description:
                'Every city the site knows, with the state and country it sits in and the ' +
                'id of each. A property needs all three ids, and they must agree.',
            inputSchema: {
                q: z.string().optional().describe('Filter by city, state or country name.'),
            },
        },
        run: async ({ q }) => {
            const res = await get('/location/countries');
            let rows = flattenLocations(res.countries || res);
            if (q) {
                const needle = String(q).toLowerCase();
                rows = rows.filter((r) =>
                    [r.city, r.state, r.country].some((v) => v && String(v).toLowerCase().includes(needle))
                );
            }
            return { count: rows.length, locations: rows };
        },
    },
    {
        name: 'list_outing_pages',
        config: {
            title: 'Outing destinations to link to',
            description:
                'The outing destination pages a property can be attached to, with their ids. ' +
                'Linking one adds the property to that destination\'s list.',
            inputSchema: {},
        },
        run: async () => {
            const rows = await get('/outing');
            return (Array.isArray(rows) ? rows : []).map((o) => ({
                _id: o._id,
                name: o.banner_section?.heading,
                page_slug: o.page_slug,
                is_hidden: o.is_hidden,
            }));
        },
    },
    {
        name: 'list_properties',
        config: {
            title: 'List properties',
            description: 'Existing properties, newest last. Useful for matching house style.',
            inputSchema: {
                q: z.string().optional().describe('Filter by name or web address.'),
            },
        },
        run: async ({ q }) => {
            const rows = await get('/properties');
            let list = (Array.isArray(rows) ? rows : []).map(summarise);
            if (q) {
                const needle = String(q).toLowerCase();
                list = list.filter((p) =>
                    [p.name, p.page_slug].some((v) => v && String(v).toLowerCase().includes(needle))
                );
            }
            return { count: list.length, properties: list };
        },
    },
    {
        name: 'get_property',
        config: {
            title: 'Read a property',
            description: 'The whole stored property, as saved.',
            inputSchema: { id: z.string().describe('The property _id.') },
        },
        run: async ({ id }) => get(`/properties/${id}`),
    },
    {
        name: 'validate_property',
        config: {
            title: 'Check a property without saving',
            description:
                'Reports what is wrong with a draft and checks every id against the real ' +
                'lists. Worth running before create_property_draft: the endpoint itself ' +
                'validates nothing, so a bad id is only noticed once it is stored.',
            inputSchema: {
                draft: z.object(propertyShape).describe('The property as you would save it.'),
            },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            return {
                ok: problems.length === 0,
                problems,
                note: problems.length
                    ? 'Fix these first. A draft can still be saved with them outstanding.'
                    : 'Nothing outstanding. It will still be created hidden.',
            };
        },
    },
    {
        name: 'create_property_draft',
        config: {
            title: 'Create a property',
            description:
                'Creates a property, always hidden. It will not appear on the website until ' +
                'someone switches it on in the dashboard. Creating one also files it under ' +
                'its property type, outing page and city, so pass real ids from the lookup ' +
                'tools. Run validate_property first.',
            inputSchema: { draft: z.object(propertyShape) },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { existingSlugs: await slugsInUse() });
            const body = { ...draft, is_hidden: true, home_page_property_listing: false };
            const created = await post('/properties', body, { envelope: true });
            const saved = created?.data || created;
            return {
                created: summarise(saved),
                problems,
                note:
                    'Created hidden. Review it in the dashboard under Property Pages, fix the ' +
                    'wording, then switch On website on. ' +
                    (problems.length ? `${problems.length} thing(s) still outstanding.` : ''),
            };
        },
    },
    {
        name: 'update_property',
        config: {
            title: 'Update a property',
            description:
                'Changes fields on an existing property. Only what you pass is changed. ' +
                'Cannot publish or hide a property - that is the dashboard switch. Note that ' +
                'a property already on the website changes straight away, with no draft step.',
            inputSchema: {
                id: z.string().describe('The property _id.'),
                changes: z.object(propertyShape).describe('Only the fields to change.'),
            },
        },
        run: async ({ id, changes }) => {
            const body = { ...changes };
            // Visibility is a person's call, whatever the model passes.
            delete body.is_hidden;
            delete body.home_page_property_listing;
            const updated = await put(`/properties/${id}`, body, { envelope: true });
            return { updated: summarise(updated?.data || updated) };
        },
    },
];
