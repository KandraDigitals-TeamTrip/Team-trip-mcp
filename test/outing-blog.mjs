/**
 * The outing and blog tools, against the stub API.
 *
 * The checks that matter most here are the two forced flags and the slug
 * collision. Both of those endpoints validate nothing and a duplicate slug
 * fails the save outright, so a draft that looks fine and cannot be stored is
 * the easy failure to ship.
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
    env: { ...process.env, TEAMTRIP_API_URL: stub.url, TEAMTRIP_TOKEN: 'test-token', TEAMTRIP_IMAGE_ROOTS: '' },
    stderr: 'pipe',
});
const client = new Client({ name: 'outing-blog', version: '1.0.0' });
await client.connect(transport);

const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args || {} });
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${t}`);
    return JSON.parse(t);
};

const AUTHOR = '7'.repeat(24);
const CATEGORY = '8'.repeat(24);
const CITY = 'e'.repeat(24);
const STATE = 'd'.repeat(24);
const COUNTRY = 'c'.repeat(24);

/* ---- outing ---- */
const outEmpty = await call('validate_outing_page', { draft: {} });
check('an empty outing draft is not ok', outEmpty.ok === false);
check('  the heading is named', outEmpty.problems.some((p) => p.includes('heading')));
check('  the missing slug is named', outEmpty.problems.some((p) => p.startsWith('page_slug is required')),
    'nothing generates one for an outing page, unlike a package');
check('  the empty banner is named', outEmpty.problems.some((p) => p.includes('no image and no gallery')));

const outBase = { banner_section: { heading: 'Coorg Offsites', gallery: ['https://x/a.webp'] } };

const outDupe = await call('validate_outing_page', { draft: { ...outBase, page_slug: 'coorg' } });
check('an outing slug already in use is caught', outDupe.problems.some((p) => p.includes('already used')),
    'Outing.js declares the index through a schema option Mongoose ignores, so nothing enforces it');
check('  and the message says the server will not catch it',
    outDupe.problems.some((p) => p.includes('does not actually enforce')),
    'a duplicate is stored silently, serving whichever page findOne reaches first');

const outRating = await call('validate_outing_page', { draft: { ...outBase, page_slug: 'free-one', rating: 9 } });
check('a rating over 5 is caught', outRating.problems.some((p) => p.includes('out of 5')));

const outNames = await call('validate_outing_page', {
    draft: { ...outBase, page_slug: 'free-one', city: 'Bangalore' },
});
check('a name where a city id belongs is caught', outNames.problems.some((p) => p.includes('not an id')));

const outMismatch = await call('validate_outing_page', {
    draft: { ...outBase, page_slug: 'free-one', city: CITY, state: '9'.repeat(24) },
});
check('an outing city in the wrong state is caught', outMismatch.problems.some((p) => p.includes('sits in')));

const outBadProp = await call('validate_outing_page', {
    draft: { ...outBase, page_slug: 'free-one', property_list_available: ['The Oberoi'] },
});
check('a property name where an id belongs is caught',
    outBadProp.problems.some((p) => p.includes('property_list_available')));

const outGood = await call('validate_outing_page', {
    draft: { ...outBase, page_slug: 'free-one', city: CITY, state: STATE, country: COUNTRY, rating: 4.5 },
});
check('a correct outing draft passes', outGood.ok === true, JSON.stringify(outGood.problems));

await call('create_outing_draft', { draft: { ...outBase, page_slug: 'free-one', is_hidden: false, home_page_property_listing: true } });
const outSent = stub.seen.outingCreates.at(-1);
check('create_outing_draft forces is_hidden', outSent.is_hidden === true,
    'these pages were live-on-save until is_hidden existed; this is what replaced that');
check('  and clears the home-page flag', outSent.home_page_property_listing === false);

await call('update_outing_page', { id: '1'.repeat(24), changes: { rating: 5, is_hidden: false } });
const outPatched = stub.seen.outingUpdates.at(-1);
check('update_outing_page cannot change visibility', !('is_hidden' in outPatched));
check('  but passes the real change through', outPatched.rating === 5);

/* ---- blog ---- */
check('list_blog_authors returns authors', (await call('list_blog_authors')).length === 1);
check('list_blog_categories returns categories', (await call('list_blog_categories')).length === 1);
check('list_articles walks the categories', (await call('list_articles')).count === 1);

const artEmpty = await call('validate_article', { draft: {} });
check('an empty article draft is not ok', artEmpty.ok === false, `${artEmpty.problems.length} problems`);
for (const field of ['title', 'slug', 'body', 'smalldesc', 'banner_images', 'author', 'category']) {
    check(`  ${field} is named`, artEmpty.problems.some((p) => p.startsWith(field)));
}

const artBase = {
    title: 'How to Plan an Offsite',
    body: 'x'.repeat(300),
    smalldesc: 'A standfirst',
    banner_images: 'https://x/b.webp',
    author: AUTHOR,
    category: CATEGORY,
};

const artDupe = await call('validate_article', { draft: { ...artBase, slug: 'taken-slug' } });
check('an article slug already in use is caught', artDupe.problems.some((p) => p.includes('already taken')),
    'unlike outing and property slugs, this one really is unique in the schema, so the save would fail');

const artThin = await call('validate_article', { draft: { ...artBase, slug: 'free-slug', body: 'too short' } });
check('a body under 200 characters is caught', artThin.problems.some((p) => p.startsWith('body')));

const artFakeAuthor = await call('validate_article', { draft: { ...artBase, slug: 'free-slug', author: '0'.repeat(24) } });
check('an author id that is not in the list is caught',
    artFakeAuthor.problems.some((p) => p.includes('not in list_blog_authors')));

const artGood = await call('validate_article', { draft: { ...artBase, slug: 'free-slug' } });
check('a correct article passes', artGood.ok === true, JSON.stringify(artGood.problems));

const created = await call('create_article_draft', {
    draft: { ...artBase, slug: 'free-slug', is_hidden: false, show_in_home_page: true },
});
const artSent = stub.seen.articleCreates.at(-1);
check('create_article_draft forces is_hidden', artSent.is_hidden === true);
check('  and clears the home-page flag', artSent.show_in_home_page === false);
check('  and says the body is unverified', /unverified/.test(created.note),
    'a model writing about a venue it has never seen produces fluent invention');
check('  and reports the slug even though create returns no document',
    created.created?.slug === 'free-slug' || created.created?.note,
    'POST /blogs answers with a message only, so this is read back');

await call('update_article', { id: '6'.repeat(24), changes: { title: 'Renamed', is_hidden: false, show_in_home_page: true } });
const artPatched = stub.seen.articleUpdates.at(-1);
check('update_article cannot change visibility',
    !('is_hidden' in artPatched) && !('show_in_home_page' in artPatched));
check('  but passes the real change through', artPatched.title === 'Renamed');

console.log(failures ? `\n  ${failures} FAILED` : '\n  all checks passed');
await client.close();
stub.close();
process.exit(failures ? 1 : 0);
