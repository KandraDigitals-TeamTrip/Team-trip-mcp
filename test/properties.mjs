/**
 * The property tools, driven as a real MCP client against the stub API.
 *
 * These carry more weight than the package tests. POST /properties validates
 * nothing, so every rule these tools enforce exists only here - if a check
 * below is wrong, a bad property is stored and nothing downstream objects.
 * The id checks matter most: creating a property files it under a property
 * type, an outing page and a city, so a wrong id writes into the wrong list.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { startStub } from './stub-api.mjs';

let failures = 0;
const check = (label, ok, detail = '') => {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? '  -> ' + detail : ''}`);
    if (!ok) failures++;
};

const stub = await startStub();

const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: {
        ...process.env,
        TEAMTRIP_API_URL: stub.url,
        TEAMTRIP_TOKEN: 'test-token',
        TEAMTRIP_IMAGE_ROOTS: '',
    },
    stderr: 'pipe',
});
const client = new Client({ name: 'properties', version: '1.0.0' });
await client.connect(transport);

const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args || {} });
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${t}`);
    return JSON.parse(t);
};

// Ids the stub serves, so a draft can be built that really resolves.
const CITY = 'e'.repeat(24);
const STATE = 'd'.repeat(24);
const COUNTRY = 'c'.repeat(24);
const OTHER = '9'.repeat(24);

/* ---- the lookups ---- */
const types = await call('list_property_types');
check('list_property_types returns types', types.length === 2, types.map((t) => t.name).join(', '));
check('nested property_list is collapsed to a count',
    types[0].properties === 1 && typeof types[0].property_list === 'undefined',
    'the endpoint nests every property under each type; that is far more than picking one needs');

const amenities = await call('list_amenities');
check('list_amenities returns the known names', amenities.count === 3, amenities.amenities.join(', '));

const locs = await call('list_locations');
check('list_locations flattens country > state > city', locs.count === 2, JSON.stringify(locs.locations));
check('a state with no cities still appears',
    locs.locations.some((r) => r.state === 'Goa' && r.city === null),
    'otherwise a state could never be picked for a property that has no city row yet');
const blr = locs.locations.find((r) => r.city === 'Bangalore');
check('every row carries all three ids',
    blr.city_id === CITY && blr.state_id === STATE && blr.country_id === COUNTRY);

const filtered = await call('list_locations', { q: 'karn' });
check('list_locations filters on any of the three names', filtered.count === 1, filtered.locations[0]?.state);

check('list_outing_pages returns destinations', (await call('list_outing_pages')).length === 1);
check('list_properties returns properties', (await call('list_properties')).count === 1);

/* ---- validation: the part that has to be right ---- */
const empty = await call('validate_property', { draft: {} });
check('an empty draft is not ok', empty.ok === false);
check('  the missing heading is named', empty.problems.some((p) => p.includes('heading')));
check('  the missing card image is named', empty.problems.some((p) => p.startsWith('image')));
check('  the empty gallery is named', empty.problems.some((p) => p.includes('gallery')));

const base = {
    banner_section: { heading: 'A Resort', gallery: ['https://x/a.webp'] },
    image: 'https://x/card.webp',
};

const named = await call('validate_property', {
    draft: { ...base, property_type: 'Hotel', city: 'Bangalore' },
});
check('a name where an id belongs is caught',
    named.problems.filter((p) => p.includes('not an id')).length === 2,
    'both property_type and city');

const mismatch = await call('validate_property', {
    draft: { ...base, city: CITY, state: OTHER, country: COUNTRY },
});
check('a city in a different state is caught',
    mismatch.problems.some((p) => p.includes('sits in Karnataka')),
    mismatch.problems.find((p) => p.includes('sits in')));

const wrongCountry = await call('validate_property', {
    draft: { ...base, city: CITY, state: STATE, country: OTHER },
});
check('a city in a different country is caught',
    wrongCountry.problems.some((p) => p.includes('sits in India')));

const unknownCity = await call('validate_property', {
    draft: { ...base, city: OTHER },
});
check('a city id that is not a city at all is caught',
    unknownCity.problems.some((p) => p.includes('not a city')));

const badAmenity = await call('validate_property', {
    draft: { ...base, amenities_list: ['Free Parking', 'Helipad'] },
});
check('an invented amenity is caught', badAmenity.problems.some((p) => p.includes('Helipad')),
    'these render as a blank row rather than failing, so nothing else would notice');

const badSlug = await call('validate_property', {
    draft: { ...base, page_slug: 'Not A Slug' },
});
check('a slug with spaces or capitals is caught', badSlug.problems.some((p) => p.includes('page_slug')));

const untitledTile = await call('validate_property', {
    draft: { ...base, suitable_for_list: [{ description: 'no title' }] },
});
check('a suitable-for tile with no title is caught',
    untitledTile.problems.some((p) => p.includes('suitable_for_list[0]')));

const good = await call('validate_property', {
    draft: { ...base, city: CITY, state: STATE, country: COUNTRY, amenities_list: ['Wi-Fi'] },
});
check('a correct draft passes', good.ok === true, JSON.stringify(good.problems));

/* ---- writing ---- */
const created = await call('create_property_draft', { draft: { ...base, city: CITY, state: STATE, country: COUNTRY } });
const sent = stub.seen.propertyCreates.at(-1);
check('create_property_draft forces is_hidden', sent.is_hidden === true,
    'the whole safety model rests on this one line');
check('  and keeps it off the home page', sent.home_page_property_listing === false);
check('  and reports what it created', created.created?._id?.length === 24);

const hopeful = await call('create_property_draft', {
    draft: { ...base, city: CITY, state: STATE, country: COUNTRY, is_hidden: false, home_page_property_listing: true },
});
const forced = stub.seen.propertyCreates.at(-1);
check('a draft asking to be published is overridden',
    forced.is_hidden === true && forced.home_page_property_listing === false,
    'a model that passes is_hidden: false does not get its way');
check('  outstanding problems are still reported alongside', Array.isArray(hopeful.problems));

await call('update_property', {
    id: '2'.repeat(24),
    changes: { banner_section: { heading: 'Renamed' }, is_hidden: false, home_page_property_listing: true },
});
const patched = stub.seen.propertyUpdates.at(-1);
check('update_property cannot change visibility',
    !('is_hidden' in patched) && !('home_page_property_listing' in patched),
    'publishing stays a person\'s decision, in the dashboard');
check('  but does pass the real changes through', patched.banner_section?.heading === 'Renamed');

console.log(failures ? `\n  ${failures} FAILED` : '\n  all checks passed');
await client.close();
stub.close();
process.exit(failures ? 1 : 0);
