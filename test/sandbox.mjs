/**
 * The image-root sandbox is the only thing standing between a stray
 * prompt and a public CDN, so it gets tested on its own, against the
 * ways a path actually escapes: traversal, a symlink pointing out, a
 * sibling folder whose name merely starts with the root's.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveInRoots, isForbidden } from '../src/config.js';

let failures = 0;
const check = (label, ok, detail = '') => {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? '  -> ' + detail : ''}`);
    if (!ok) failures++;
};
const refuses = (label, p, roots) => {
    try {
        const got = resolveInRoots(p, roots);
        check(label, false, `allowed ${got}`);
    } catch {
        check(label, true);
    }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-sandbox-'));
const root = fs.realpathSync(fs.mkdirSync(path.join(tmp, 'shoots'), { recursive: true }) || path.join(tmp, 'shoots'));
const secrets = path.join(tmp, 'secrets');
fs.mkdirSync(secrets, { recursive: true });

// A real file inside, and a secret outside.
const inside = path.join(root, 'coorg', 'a.jpg');
fs.mkdirSync(path.dirname(inside), { recursive: true });
fs.writeFileSync(inside, 'x');
const outside = path.join(secrets, 'id_rsa');
fs.writeFileSync(outside, 'x');

// A sibling whose name starts with the root's, to catch a prefix compare
// that forgot the separator: /shoots-private vs /shoots.
const sibling = path.join(tmp, 'shoots-private');
fs.mkdirSync(sibling, { recursive: true });
const siblingFile = path.join(sibling, 'b.jpg');
fs.writeFileSync(siblingFile, 'x');

// A symlink inside the root pointing at the secret outside it.
const escape = path.join(root, 'escape.jpg');
fs.symlinkSync(outside, escape);

const roots = [root];

check('a file inside a root resolves', resolveInRoots(inside, roots) === fs.realpathSync(inside));
refuses('a file outside every root is refused', outside, roots);
refuses('.. traversal out of the root is refused', path.join(root, '..', 'secrets', 'id_rsa'), roots);
refuses('a symlink pointing outside is refused', escape, roots);
refuses('a sibling sharing the root name prefix is refused', siblingFile, roots);
refuses('a file that does not exist is refused', path.join(root, 'nope.jpg'), roots);
// With no roots set, any folder is readable on purpose - that is what
// "point it at any folder" means. The denylist is what still holds.
check('with no roots configured, an ordinary folder resolves',
    resolveInRoots(inside, []) === fs.realpathSync(inside));

const home = os.homedir();
for (const secret of ['.ssh/id_rsa', '.aws/credentials', 'Library/Keychains/login.keychain']) {
    const full = path.join(home, secret);
    check(`never reads ~/${secret}`, isForbidden(full));
}
check('a dotfile folder anywhere is off limits',
    isForbidden('/Users/x/projects/.config/thing.png'));
check('an ordinary photo folder is not', !isForbidden('/Users/x/Pictures/shoot/a.jpg'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n  ${failures} failure(s)` : '\n  all checks passed');
process.exit(failures ? 1 : 0);
