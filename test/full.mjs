/**
 * Every tool, driven as a real MCP client, against a stub API.
 *
 * The stub is what makes this safe to run: uploads parse a real
 * multipart body but never reach the CDN, and creates never reach the
 * database. The one thing it cannot prove is that the real server
 * accepts what we send - that needs one deliberate run against a real
 * API, and is not something a test suite should do by itself.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startStub } from './stub-api.mjs';

const SHOOTS = process.env.TEST_SHOOTS
    || '/private/tmp/claude-501/s/505940905775/scratchpad/shoots';

/**
 * The image fixtures, made here rather than kept on disk.
 *
 * They used to live under the scratchpad and nothing recreated them, so a
 * routine cleanup of that directory silently deleted two and the suite failed
 * on a missing file rather than on anything real. Generating them makes
 * `npm test` depend on nothing outside the repo. Existing files are left
 * alone, so this is cheap on a warm checkout.
 *
 * The sizes matter: small-logo.png is deliberately under every slot width so
 * the enlargement warning fires, and notes.txt is here to be ignored.
 */
async function ensureFixtures() {
    const { default: sharp } = await import('sharp');
    const { mkdirSync, existsSync, writeFileSync } = await import('node:fs');
    const dir = path.join(SHOOTS, 'coorg-dec');
    mkdirSync(dir, { recursive: true });

    const images = [
        ['wide-stage.jpg', 4000, 2250],
        ['portrait-dj.jpg', 2000, 3000],
        ['square-truss.jpg', 1500, 1500],
        ['huge-crowd.jpg', 6000, 4000],
        ['small-logo.png', 400, 300],
    ];
    for (const [name, width, height] of images) {
        const file = path.join(dir, name);
        if (existsSync(file)) continue;
        const img = sharp({
            create: { width, height, channels: 3, background: { r: 90, g: 120, b: 110 } },
        });
        await (name.endsWith('.png') ? img.png() : img.jpeg({ quality: 80 })).toFile(file);
    }

    const notes = path.join(dir, 'notes.txt');
    if (!existsSync(notes)) writeFileSync(notes, 'Not an image. The listing must skip this.\n');
}

await ensureFixtures();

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
        TEAMTRIP_IMAGE_ROOTS: SHOOTS,
    },
    stderr: 'pipe',
});
const client = new Client({ name: 'full', version: '1.0.0' });
await client.connect(transport);

const raw = (name, args) => client.callTool({ name, arguments: args || {} });
const call = async (name, args) => {
    const r = await raw(name, args);
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${t}`);
    return JSON.parse(t);
};

const { tools } = await client.listTools();
// A count rather than a list: a new tool should make someone look at this
// line and decide, not slip in unnoticed.
check('all tools registered', tools.length === 38, `${tools.length}: ${tools.map(t => t.name).join(', ')}`);

/* ---- finding images ---- */
const folders = await call('list_image_folders');
check('list_image_folders finds the shoot', folders[0]?.shoots?.some((s) => s.name === 'coorg-dec'),
    JSON.stringify(folders[0]?.shoots));

const listing = await call('list_local_images', { folder: 'coorg-dec' });
check('list_local_images accepts a bare shoot name', listing.count === 5, `${listing.count} images`);
check('non-images are skipped', !listing.images.some((i) => i.name.endsWith('.txt')));
check('dimensions and ratio are reported',
    listing.images.every((i) => i.width && i.height && i.ratio));

const outside = await raw('list_local_images', { folder: '/etc' });
check('a folder outside the roots is refused', outside.isError === true);

/* ---- looking at images ---- */
const wide = listing.images.find((i) => i.name === 'wide-stage.jpg').path;
const portrait = listing.images.find((i) => i.name === 'portrait-dj.jpg').path;
const small = listing.images.find((i) => i.name === 'small-logo.png').path;

const previews = await raw('preview_local_images', { paths: [wide, portrait] });
const images = previews.content.filter((c) => c.type === 'image');
check('previews come back as images', images.length === 2);
const biggest = Math.max(...images.map((i) => i.data.length));
check('previews are small enough to look at many', biggest < 30_000,
    `largest ${Math.round(biggest / 1024)}KB base64`);

const sneaky = await raw('preview_local_images', { paths: ['/etc/passwd'] });
check('previewing outside the roots is refused',
    sneaky.content.some((c) => c.type === 'text' && /outside the folders/.test(c.text)));

/* ---- uploading ---- */
const thumb = await call('upload_image', {
    path: wide, slot: 'thumbnail', alt: 'A wide shot of the main stage at dusk',
});
check('upload returns a usable url', /^https:\/\//.test(thumb.url), thumb.url);
check('thumbnail is cropped to 4:3', thumb.width === 1200 && thumb.height === 900);
check('thumbnail is under its 500KB budget', thumb.kb <= 500, `${thumb.kb}KB`);
check('a heavy crop is reported', (thumb.notes || []).some((n) => /cropped/.test(n)),
    (thumb.notes || []).join('; '));
check('the server received real webp multipart', stub.seen.uploads[0]?.isWebp === true);
check('the uploaded file is named for its slot',
    /thumbnail\.webp$/.test(stub.seen.uploads[0]?.filename || ''), stub.seen.uploads[0]?.filename);

const gal = await call('upload_image', { path: portrait, slot: 'gallery', alt: 'The DJ booth' });
check('gallery is 3:2', gal.width === 1600 && gal.height === 1067);
check('gallery is under its 800KB budget', gal.kb <= 800, `${gal.kb}KB`);

const up = await call('upload_image', { path: small, slot: 'gallery', alt: 'Logo' });
check('enlarging a small source is reported',
    (up.notes || []).some((n) => /enlarged/.test(n)), (up.notes || []).join('; '));

const badSlot = await raw('upload_image', { path: wide, slot: 'banner', alt: 'x' });
check('an unknown slot is refused', badSlot.isError === true);

/* ---- validating ---- */
const empty = await call('validate_package', { draft: { name: 'Hi' } });
check('validate catches an empty draft', empty.ok === false && empty.issues.length >= 6,
    `${empty.issues.length} issues`);
check('validate says a draft can still be saved', /saved as a draft/.test(empty.note));

const good = {
    name: 'Coorg DJ Night — Premium',
    segment: 'a'.repeat(24),
    event_types: ['b'.repeat(24)],
    thumbnail: thumb.url,
    tag_line: 'HILLTOP, LAKE VIEW',
    intro: 'A full production DJ night staged on the lawn, with a line array system, '
        + 'moving-head lighting and an LED backdrop, built and struck by our own crew '
        + 'so nothing is left to the venue on the night.',
    gallery: [gal.url, up.url],
    inclusions: [{ group: 'Sound', item: 'Line array', quantity: 8, unit: 'nos', spec: '12-inch' }],
};
const ok = await call('validate_package', { draft: good });
check('validate passes a complete draft', ok.ok === true, ok.issues.join('; '));

/* ---- writing ---- */
const created = await call('create_package_draft', { draft: good });
check('create returns an id', /^[a-f0-9]{24}$/.test(created.id));
check('create never publishes', stub.seen.creates[0].is_hidden === true);
check('create never pins to the home page', stub.seen.creates[0].on_home_page === false);
check('create reports completeness in words', /complete/.test(created.status), created.status);

const partial = await call('create_package_draft', { draft: { name: 'Half a package' } });
check('an incomplete package is still created as a draft',
    partial.missing_required.length > 0 && /draft/.test(partial.status), partial.status);

await call('update_package', { id: 'd'.repeat(24), patch: { tag_line: 'NEW LINE' } });
const patch = stub.seen.updates[0];
check('update passes only what was given', patch.tag_line === 'NEW LINE' && !('name' in patch));
check('update cannot publish',
    !('is_hidden' in patch) && !('is_draft' in patch) && !('on_home_page' in patch));

// Even if a caller tries explicitly.
await call('update_package', { id: 'd'.repeat(24), patch: { is_hidden: false, on_home_page: true } });
const forced = stub.seen.updates[1];
check('an explicit attempt to publish is stripped',
    !('is_hidden' in forced) && !('on_home_page' in forced), JSON.stringify(forced));

check('no tool is named like a publish action',
    !tools.some((t) => /publish|go_live|set_hidden/.test(t.name)));

await client.close();
stub.close();
console.log(failures ? `\n  ${failures} failure(s)` : '\n  all checks passed');
process.exit(failures ? 1 : 0);
