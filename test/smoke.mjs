/**
 * Drives the server as a real MCP client would: spawn it, handshake,
 * list what it offers, call each read tool and read the resource.
 * Exits non-zero on the first thing that does not hold.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const env = Object.fromEntries(
    fs.readFileSync(new URL('../.env', import.meta.url), 'utf8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);

let failures = 0;
const check = (label, ok, detail = '') => {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? '  -> ' + detail : ''}`);
    if (!ok) failures++;
};

const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: { ...process.env, ...env },
    stderr: 'pipe',
});
const client = new Client({ name: 'smoke', version: '1.0.0' });
await client.connect(transport);
console.log('  ok    handshake');

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
// Named rather than counted: this suite is about the read path, and a
// count would fail every time an unrelated tool is added.
const wanted = ['whoami', 'list_segments', 'list_event_types', 'item_suggestions'];
check('the read tools are offered', wanted.every((w) => names.includes(w)), names.join(', '));
check('every tool has a description', tools.every((t) => (t.description || '').length > 20));

const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args || {} });
    const text = r.content?.[0]?.text ?? '';
    if (r.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
};

const who = await call('whoami');
check('whoami reaches the API with the token', who.token_accepted === true);

const segments = await call('list_segments');
check('list_segments returns rows', segments.length > 0, `${segments.length} segments`);
check('segments carry an id and a name',
    segments.every((s) => /^[a-f0-9]{24}$/i.test(s.id) && s.name));

const types = await call('list_event_types');
check('list_event_types returns rows', types.length > 0, `${types.length} types`);

// Driven from whatever this API actually holds: asserting a fixed search
// term passes against one database and fails against the next, which says
// nothing about the tool.
const anyPackage = (await call('list_packages', { limit: 1 }))[0];
if (anyPackage) {
    const line = (await call('get_package', { id: anyPackage.id })).inclusions?.[0];
    const term = line?.item?.split(/\s+/)[0];
    if (term) {
        const sugg = await call('item_suggestions', { q: term });
        check('item_suggestions finds an item that exists', sugg.length > 0, `"${term}" -> ${sugg.length}`);
        check('suggestions carry the item and its unit', sugg.every((s) => s.item && s.unit));
    }
} else {
    console.log('  skip  item_suggestions - no packages on this API yet');
}
const empty = await call('item_suggestions', { q: 'zzzzqqq' });
check('item_suggestions is empty for nonsense', empty.length === 0);

const { resources } = await client.listResources();
check('field-limits resource offered', resources.some((r) => r.uri === 'teamtrip://field-limits'));
const res = await client.readResource({ uri: 'teamtrip://field-limits' });
const md = res.contents[0].text;
check('field limits carry the real numbers', md.includes('5-80') && md.includes('120-400'));

// The error path matters as much as the happy one: a bad call should come
// back as a message, not tear down the connection.
const bad = await client.callTool({ name: 'item_suggestions', arguments: {} });
check('a bad call returns an error, not a crash', bad.isError === true);
const still = await call('list_segments');
check('server still answers after an error', still.length === segments.length);

await client.close();
console.log(failures ? `\n  ${failures} failure(s)` : '\n  all checks passed');
process.exit(failures ? 1 : 0);
