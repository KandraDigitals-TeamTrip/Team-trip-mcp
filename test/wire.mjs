/**
 * What actually leaves the MCP on the wire.
 *
 * test/fields.mjs proves the schemas carry the whole model. This proves the
 * body that reaches the API carries it too, through the real tool, the real
 * zod parse and the real HTTP client - which is where the original bug lived.
 * A complete destination guide went in and a page_slug came out the other
 * side, with a success reported either way, so a test that stops at the
 * schema would not have caught it.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startStub } from './stub-api.mjs';

let pass = 0, fail = 0;
const ck = (l, ok, d = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${l}${d ? '  -> ' + d : ''}`); };

const stub = await startStub();
const transport = new StdioClientTransport({
    command: 'node',
    args: ['src/index.js'],
    env: { ...process.env, TEAMTRIP_API_URL: stub.url, TEAMTRIP_TOKEN: 'test-token', TEAMTRIP_IMAGE_ROOTS: '' },
});
const client = new Client({ name: 'wire', version: '1.0.0' });
await client.connect(transport);
const call = async (n, a) => {
    const r = await client.callTool({ name: n, arguments: a || {} });
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${n}: ${t}`);
    return JSON.parse(t);
};

/* ------------------------------------------------------- the master lists */

const lists = await call('list_option_lists', {});
ck('list_option_lists returns the lists', lists.lists.length === 3);
ck('it names the fields that use a list',
    (lists.lists.find((l) => l.key === 'offsite_styles')?.used_by || [])
        .includes('outing.offsite_styles[]'));
ck('place_types is traced to places[].type',
    (lists.lists.find((l) => l.key === 'place_types')?.used_by || [])
        .includes('outing.places[].type'));

const values = await call('list_option_lists', { key: 'offsite_styles' });
ck('values carry ids', values.values[0].id === 'a'.repeat(24));
ck('hidden values are left out by default', !values.values.some((v) => v.name === 'Hidden one'));
ck('a grouped value carries its group', values.values.some((v) => v.group === 'A group'));
const withHidden = await call('list_option_lists', { key: 'offsite_styles', include_hidden: true });
ck('include_hidden brings them back', withHidden.values.length === 3);

/* ------------------------------------- a whole guide, from tool to the API */

const draft = {
    page_slug: 'zz-wire-guide',
    destination_name: 'Wire Test',
    page_level: 'Destination guide',
    scope: 'International',
    headline: 'Sent through the MCP',
    banner_section: { heading: 'Wire Test', image: 'https://example.com/a.jpg', gallery: ['https://example.com/b.jpg'] },
    budget_band: '₹₹₹',
    offsite_styles: ['a'.repeat(24)],
    group_size: { min: 20, max: 200 },
    trip_length: '3 days',
    corporate_rating: 4,
    areas: [{ name: 'North Side', why_this_rank: 'Most hotels', corporate_rating: 4, veg_food: 'Easy' }],
    seasons: { month_grid: { january: 'Peak', june: 'Off' } },
    routes: [{ from: 'Bangalore', total_time: '~4 h', direct: true }],
    places: [{ name: 'A viewpoint', area: 'North Side', time_needed: 'Half day' }],
    time_plans: [{ applies_to: 'North Side', one_hour: { title: 'A walk' } }],
    itineraries: [{ name: 'Two nights', length: '2N' }],
    case_studies: [{ client_name: 'Acme', head_count: 120, confidential: true }],
    services: [{ note: 'Arranged locally' }],
    custom_sections: [{ heading: 'Extra', show_after: 'areas', visible: true }],
    cta: { heading: 'Plan it', turnaround_hours: 24 },
};

await call('create_outing_draft', { draft });
const sent = stub.seen.outingCreates.at(-1);

ck('the body reached the API', !!sent);
const missing = Object.keys(draft).filter((k) => sent[k] === undefined);
ck('every field sent arrives', missing.length === 0, missing.join(', ') || 'nothing dropped');

ck('nested arrays arrive whole', sent.areas?.[0]?.why_this_rank === 'Most hotels');
ck('the month grid arrives', sent.seasons?.month_grid?.june === 'Off');
ck('deep structures arrive', sent.time_plans?.[0]?.one_hour?.title === 'A walk');
ck('booleans survive', sent.case_studies?.[0]?.confidential === true
    && sent.routes?.[0]?.direct === true);
ck('created hidden, as before', sent.is_hidden === true);

/* --------------------------------------------------- the same for updates */

await call('update_outing_page', { id: 'f'.repeat(24), changes: draft });
const put = stub.seen.outingUpdates.at(-1);
const missingPut = Object.keys(draft).filter((k) => put[k] === undefined);
ck('an update sends every field too', missingPut.length === 0, missingPut.join(', ') || 'nothing dropped');
ck('an update still cannot publish', put.is_hidden === undefined);

/* ------------------------------------------------------------ a property */

const prop = {
    page_slug: 'zz-wire-stay',
    banner_section: { heading: 'Wire Stay', gallery: ['https://example.com/c.jpg'] },
    image: 'https://example.com/c.jpg',
    star_rating: '5',
    total_rooms: 80,
    room_categories: [{ name: 'Deluxe', rooms: 40, max_adults: 2 }],
    verdict: { line: 'Good for large groups', show_on_website: true },
    cancellation: { free_until_days: 30, retention_percent: 50 },
    veg_handling: { level: 'Excellent', note: 'Separate kitchen' },
    location_access: { setting: 'Out of town', coach_parking: true },
};
await call('create_property_draft', { draft: prop });
const sentProp = stub.seen.propertyCreates?.at(-1) || stub.seen.creates.at(-1);
const missingProp = Object.keys(prop).filter((k) => sentProp[k] === undefined);
ck('a property profile arrives whole', missingProp.length === 0,
    missingProp.join(', ') || 'nothing dropped');
ck('the verdict arrives', sentProp.verdict?.line === 'Good for large groups');
ck('room categories arrive', sentProp.room_categories?.[0]?.rooms === 40);

console.log(`\n  ${pass} passed, ${fail} failed`);
await client.close();
stub.close?.();
process.exit(fail ? 1 : 0);
