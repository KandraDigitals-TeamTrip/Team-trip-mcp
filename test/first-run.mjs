/**
 * The first real end-to-end run: real API, real Spaces bucket, real
 * package. Not part of `npm test` on purpose - it leaves things behind.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const env = Object.fromEntries(
    fs.readFileSync(new URL('../.env', import.meta.url), 'utf8')
        .split('\n').filter((l) => l.includes('=') && !l.trim().startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);

const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: { ...process.env, ...env },
    stderr: 'pipe',
});
const client = new Client({ name: 'first-run', version: '1.0.0' });
await client.connect(transport);

const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args || {} });
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${t}`);
    return JSON.parse(t);
};

const step = (s) => console.log(`\n  ── ${s}`);

step('finding the shoot');
const folders = await call('list_image_folders');
console.log('    ' + JSON.stringify(folders[0].shoots));

const listing = await call('list_local_images', { folder: 'coorg-decor' });
for (const i of listing.images) {
    console.log(`    ${i.name.padEnd(14)} ${i.width}x${i.height}  ratio ${i.ratio}  ${i.kb}KB`);
}

step('reading the master lists');
const segments = await call('list_segments');
const types = await call('list_event_types');
const seg = segments.find((s) => s.name === 'Activities');
const want = ['Offsite', 'Team-building day'];
const evts = types.filter((t) => want.includes(t.name));
console.log(`    segment: ${seg.name}`);
console.log(`    event types: ${evts.map((e) => e.name).join(', ')}`);

const pick = (n) => listing.images.find((i) => i.name === n).path;

step('uploading (real Spaces bucket)');
if (process.env.REUSE) { console.log('    reusing the urls from the first attempt'); }
const uploads = [];
const plan = [
    ['image4.png', 'thumbnail', 'A lakeside resort lit at dusk, seen from above'],
    ['image4.png', 'gallery', 'The resort and its lawn above the lake at dusk'],
    ['image1.png', 'gallery', 'Green hills and a valley under low cloud'],
    ['image3.png', 'gallery', 'A waterfall running into a rocky stream in forest'],
];
for (const [file, slot, alt] of plan) {
    const r = await call('upload_image', { path: pick(file), slot, alt });
    uploads.push(r);
    console.log(`    ${file} -> ${slot}  ${r.width}x${r.height} ${r.kb}KB`);
    if (r.notes) r.notes.forEach((n) => console.log(`        note: ${n}`));
    console.log(`        ${r.url}`);
}

const [thumb, ...gallery] = uploads;

step('validating before saving');
const draft = {
    name: 'Coorg Hills Offsite — Two Nights',
    segment: seg.id,
    event_types: evts.map((e) => e.id),
    thumbnail: thumb.url,
    tag_line: 'COORG, LAKE VIEW',
    intro:
        'A two-night offsite in the Coorg hills, run out of a lakeside property with the '
        + 'whole programme built around the landscape: a guided valley walk, a waterfall '
        + 'morning, and evenings on the lawn. We handle the stay, the transfers and the '
        + 'full activity schedule from arrival to checkout.',
    gallery: gallery.map((g) => g.url),
    inclusions: [
        { group: 'Stay', item: 'Lakeside property', quantity: 2, unit: 'days' },
        { group: 'Stay', item: 'Twin-sharing rooms', quantity: 25, unit: 'nos' },
        { group: 'Travel', item: 'Coach transfers', quantity: 2, unit: 'nos', spec: '35-seater' },
        { group: 'Programme', item: 'Guided valley walk', quantity: 1, unit: 'nos' },
        { group: 'Programme', item: 'Waterfall trek', quantity: 1, unit: 'nos' },
        { group: 'Programme', item: 'Lawn bonfire evening', quantity: 2, unit: 'nos' },
        { group: 'Crew', item: 'On-ground coordinator', quantity: 2, unit: 'persons' },
    ],
    key_figures: [
        { label: 'Group size', value: '25-60' },
        { label: 'Duration', value: '2 nights' },
        { label: 'Travel time', value: '5 hrs' },
    ],
    price_note: 'Varies by location',
};

const v = await call('validate_package', { draft });
console.log(`    ok: ${v.ok}`);
v.issues.forEach((i) => console.log(`    issue: ${i}`));

step('creating the draft');
const created = await call('create_package_draft', { draft });
console.log('    ' + JSON.stringify(created, null, 2).split('\n').join('\n    '));

await client.close();
