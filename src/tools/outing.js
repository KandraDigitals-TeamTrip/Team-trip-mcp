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
import { shapeFor, unknownFields, manifestInfo } from '../fieldShape.js';

/**
 * The fields, generated from the website's own Mongoose schema.
 *
 * This was 21 hand-written fields and the model has 58. The destination guide
 * work added page_level, destination_name, scope, areas, seasons, routes,
 * places, time plans, itineraries, case studies and the rest, and none of them
 * were here - so an assistant filling in a guide had them stripped out by zod
 * on the way past and got a success back. See src/fieldShape.js.
 */
export const outingShape = shapeFor('outing');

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
    const problems = [...unknownFields(draft, 'outing')];
    const b = draft.banner_section || {};

    /*
     * Only the web address stops a save, which is the rule the dashboard
     * settled on: the 44 pages that exist were all incomplete when guides
     * arrived, and a form that refuses to save until a page is finished
     * cannot be used to finish it. Everything else here is reported.
     */
    if (!draft.destination_name && !b.heading) {  // eslint-disable-line
        problems.push(
            'Neither destination_name nor banner_section.heading is set, so the page has no '
            + 'name. destination_name is the one the guide layout and the hub read.',
        );
    }

    if (draft.page_level === 'Area page' && !draft.parent_guide) {
        problems.push(
            'page_level is "Area page" but parent_guide is empty. An area page is reached '
            + 'through the guide above it, and without a parent it appears nowhere.',
        );
    }
    if (draft.page_level !== 'Area page' && draft.parent_guide) {
        problems.push('parent_guide is only read when page_level is "Area page".');
    }

    if (draft.page_level === 'Area page' && draft.show_on_hub) {
        problems.push('Area pages are not listed on the hub, so show_on_hub does nothing here.');
    }

    for (const [field, max] of [['destination_name', 60], ['headline', 120]]) {
        if (draft[field] && String(draft[field]).length > max) {
            problems.push(`${field} is longer than ${max} characters and the save will be refused.`);
        }
    }

    if (draft.rough_budget?.from && draft.rough_budget?.to
        && draft.rough_budget.from > draft.rough_budget.to) {
        problems.push('rough_budget.from is greater than rough_budget.to.');
    }
    if (draft.rough_budget && draft.rough_budget.show_on_website === undefined
        && (draft.rough_budget.from || draft.rough_budget.to)) {
        problems.push(
            'rough_budget has a figure but show_on_website is not set. It stays off the '
            + 'website unless you set it to true.',
        );
    }

    if (draft.group_size?.min && draft.group_size?.max
        && draft.group_size.min > draft.group_size.max) {
        problems.push('group_size.min is greater than group_size.max.');
    }

    // Area names are how places, time plans and the comparison table join up.
    const areaNames = new Set((draft.areas || []).map((a) => a && a.name).filter(Boolean));
    for (const p of draft.places || []) {
        if (p?.area && areaNames.size && !areaNames.has(p.area)) {
            problems.push(`places: "${p.name || p.area}" names area "${p.area}", which is not in areas.`);
        }
    }
    for (const t of draft.time_plans || []) {
        if (t?.applies_to && areaNames.size && !areaNames.has(t.applies_to)) {
            problems.push(`time_plans: applies_to "${t.applies_to}" is not one of the areas.`);
        }
    }

    for (const c of draft.custom_sections || []) {
        if (c?.show_after && !manifestInfo.guideTabs.includes(c.show_after)) {
            problems.push(
                `custom_sections: show_after "${c.show_after}" is not a section. One of: `
                + manifestInfo.guideTabs.join(', '),
            );
        }
    }

    for (const v of draft.verified || []) {
        if (v?.tab && !manifestInfo.guideTabs.includes(v.tab)) {
            problems.push(`verified: "${v.tab}" is not one of the tabs.`);
        }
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

    /*
     * Only once the draft is actually a guide. The 44 pages that predate guides
     * are ordinary outing pages and work without any of this, so flagging a
     * missing scope on every one of them would be noise - and noise in a
     * validator is how people learn to stop reading it.
     */
    const isGuide = ['page_level', 'destination_name', 'headline', 'areas', 'seasons',
        'routes', 'places', 'time_plans', 'itineraries', 'budget_band', 'cta']
        .some((k) => draft[k] !== undefined);

    if (isGuide && draft.scope === undefined && draft.page_level !== 'Area page') {
        problems.push(
            'scope is not set. The hub filters on it, and a guide without one is listed '
            + 'under "not yet rated against these filters" rather than under Domestic or '
            + 'International.',
        );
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
        name: o.destination_name || o.banner_section?.heading,
        page_slug: o.page_slug,
        page_level: o.page_level,
        scope: o.scope,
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
