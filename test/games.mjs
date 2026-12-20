/**
 * The team building games tools, against the stub API.
 *
 * The check that matters most here is the duplicate slug. Properties, outing
 * pages and games all declare a unique index on page_slug through an
 * `indexes: []` schema option that Mongoose does not support and silently
 * ignores, so no constraint reaches the database. A duplicate is stored
 * instead of refused, and the public page then serves whichever document
 * findOne reaches first. Nothing reports it, which is why the validator has to.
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
const client = new Client({ name: 'games', version: '1.0.0' });
await client.connect(transport);

const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args || {} });
    const t = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${t}`);
    return JSON.parse(t);
};

check('list_games reads the list', (await call('list_games')).count === 1);
check('get_game reads one', (await call('get_game', { id: '5'.repeat(24) }))._id === '5'.repeat(24));

const empty = await call('validate_game', { draft: {} });
check('an empty draft is not ok', empty.ok === false, `${empty.problems.length} problems`);
for (const field of ['banner_heading', 'page_slug', 'gallery', 'overview']) {
    check(`  ${field} is named`, empty.problems.some((p) => p.startsWith(field)));
}

const base = { banner_heading: 'Tug of War', gallery: ['https://x/a.webp'], overview: 'An intro.' };

const dupe = await call('validate_game', { draft: { ...base, page_slug: 'taken-game' } });
check('a slug already in use is caught', dupe.problems.some((p) => p.includes('already used')));
check('  and the message says the server will not catch it',
    dupe.problems.some((p) => p.includes('does not enforce')),
    'a duplicate is stored silently, so the warning has to carry that');

check('a slug with spaces or capitals is caught',
    (await call('validate_game', { draft: { ...base, page_slug: 'Tug Of War' } }))
        .problems.some((p) => p.includes('lowercase')));

check('a rating over 5 is caught',
    (await call('validate_game', { draft: { ...base, page_slug: 'free', rating: '9' } }))
        .problems.some((p) => p.includes('out of 5')));

check('a rating that is not a number is caught',
    (await call('validate_game', { draft: { ...base, page_slug: 'free', rating: 'great' } }))
        .problems.some((p) => p.includes('read as a number')),
    'the field is typed String in the model, so anything saves');

check('an activity card with no title is caught',
    (await call('validate_game', { draft: { ...base, page_slug: 'free', activity: [{ description: 'x' }] } }))
        .problems.some((p) => p.includes('activity[0]')));

check('a benefit row with no title is caught',
    (await call('validate_game', { draft: { ...base, page_slug: 'free', benefits: [{ description: 'x' }] } }))
        .problems.some((p) => p.includes('benefits[0]')));

const good = await call('validate_game', { draft: { ...base, page_slug: 'free', rating: '4.5' } });
check('a correct draft passes', good.ok === true, JSON.stringify(good.problems));

const created = await call('create_game_draft', {
    draft: { ...base, page_slug: 'free', is_hidden: false },
});
const sent = stub.seen.gameCreates.at(-1);
check('create_game_draft forces is_hidden', sent.is_hidden === true,
    'a draft asking to be published does not get its way');
check('  and reports what it created', created.created?.page_slug === 'free');
check('  and says the copy is unverified', /unverified/.test(created.note));

await call('update_game', { id: '5'.repeat(24), changes: { overview: 'Rewritten.', is_hidden: false } });
const patched = stub.seen.gameUpdates.at(-1);
check('update_game cannot change visibility', !('is_hidden' in patched),
    'publishing stays a person\'s decision, in the dashboard');
check('  but passes the real change through', patched.overview === 'Rewritten.');

console.log(failures ? `\n  ${failures} FAILED` : '\n  all checks passed');
await client.close();
stub.close();
process.exit(failures ? 1 : 0);
