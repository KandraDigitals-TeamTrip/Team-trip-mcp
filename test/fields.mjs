/**
 * The input schemas carry the whole model, and nothing is silently dropped.
 *
 * This is a regression test for a bug that produced no error at all. Each tool
 * file used to hold a hand-written zod copy of the model, those copies fell
 * about a hundred fields behind, and a plain z.object() strips unknown keys
 * without complaining - so an assistant could send a complete destination
 * guide, have every guide field removed on the way past, and be told it had
 * saved. Nothing in any log recorded the loss.
 *
 * Needs no server and no database.
 */
import { z } from 'zod';
import { shapeFor, unknownFields, manifestInfo, listsForModel } from '../src/fieldShape.js';
import { outingShape } from '../src/tools/outing.js';
import { propertyShape } from '../src/tools/properties.js';

let pass = 0, fail = 0;
const ck = (l, ok, d = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${l}${d ? '  -> ' + d : ''}`); };

ck('the manifest is loaded', manifestInfo.version === 1);
ck('the outing shape is the whole model', Object.keys(outingShape).length > 50,
    `${Object.keys(outingShape).length} fields`);
ck('the property shape is the whole model', Object.keys(propertyShape).length > 75,
    `${Object.keys(propertyShape).length} fields`);

// The fields whose absence was the bug.
for (const f of ['page_level', 'destination_name', 'scope', 'parent_guide', 'areas',
    'seasons', 'routes', 'places', 'time_plans', 'itineraries', 'case_studies', 'cta']) {
    ck(`outing accepts ${f}`, f in outingShape);
}
for (const f of ['verdict', 'room_categories', 'spaces', 'cancellation',
    'location_access', 'connectivity', 'veg_handling']) {
    ck(`property accepts ${f}`, f in propertyShape);
}

/* --------------------------------------------- nothing is silently dropped */

const guide = {
    page_slug: 'a-guide',
    destination_name: 'Goa',
    page_level: 'Destination guide',
    scope: 'Domestic',
    headline: 'Where to take the team',
    areas: [{ name: 'North Goa', budget_band: '₹₹₹', corporate_rating: 4 }],
    seasons: { month_grid: { january: 'Peak', june: 'Off' } },
    places: [{ name: 'A beach shack', area: 'North Goa' }],
    cta: { heading: 'Plan it', turnaround_hours: 24 },
};

const parsed = z.object(shapeFor('outing')).passthrough().parse(guide);
ck('every field survives the schema',
    Object.keys(parsed).length === Object.keys(guide).length,
    `${Object.keys(guide).length} in, ${Object.keys(parsed).length} out`);
ck('nested values survive', parsed.areas[0].name === 'North Goa'
    && parsed.seasons.month_grid.january === 'Peak');

// The exact shape of the original bug.
const stripped = z.object({ page_slug: z.string().optional() }).parse(guide);
ck('the old hand-written shape would have dropped everything',
    Object.keys(stripped).length === 1,
    'which is why this test exists');

/* ---------------------------------------------------- typos are reported */

const probs = unknownFields({
    destinaton_name: 'x',
    banner_section: { headng: 'y' },
    areas: [{ nmae: 'z' }],
    profile_completeness: 50,
}, 'outing');

ck('a top-level typo is reported', probs.some((p) => p.startsWith('destinaton_name')));
ck('it suggests the right field', probs.some((p) => p.includes('Did you mean destination_name?')));
ck('a nested typo is reported', probs.some((p) => p.includes('banner_section.headng')));
ck('a typo inside an array is reported', probs.some((p) => p.includes('areas[0].nmae')));
ck('a server-computed field is called out',
    probs.some((p) => p.includes('profile_completeness') && p.includes('set by the server')));
ck('a correct draft reports nothing', unknownFields(guide, 'outing').length === 0,
    unknownFields(guide, 'outing').join('; '));

/* -------------------------------------------------------- the master lists */

const lists = listsForModel();
ck('option fields know their list', (lists.cuisines || []).length > 0,
    `cuisines used by ${(lists.cuisines || []).join(', ')}`);
ck('place types map to the right list',
    (lists.place_types || []).includes('outing.places[].type'));
ck('seating layouts are found through the hook, not a prop',
    (lists.seating_layouts || []).some((p) => p.includes('capacity_by_layout')));

/* --------------------------------------- enums and limits reach the schema */

const S = z.object(shapeFor('outing')).passthrough();
ck('a bad enum is refused', !S.safeParse({ scope: 'domestic' }).success);
ck('a bad month state is refused',
    !S.safeParse({ seasons: { month_grid: { january: 'Peaky' } } }).success);
ck('a good month state is accepted',
    S.safeParse({ seasons: { month_grid: { january: 'Sweet spot' } } }).success);

ck('the tab lists came across',
    manifestInfo.guideTabs.length === 18 && manifestInfo.propertyTabs.length === 19);
ck('the internal paths came across',
    manifestInfo.internalPaths.property.includes('teamtrip_recommendation'));

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
