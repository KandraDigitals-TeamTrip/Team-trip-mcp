/**
 * package.json and manifest.json both carry a version, and the extension
 * installs with whichever manifest.json says. Left to drift, someone installs
 * "0.2.0" and gets different code - so this fails the check script instead.
 */
import { readFileSync } from 'node:fs';
const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).version;
const pkg = read('package.json');
const manifest = read('manifest.json');
if (pkg !== manifest) {
    console.error(`package.json is ${pkg} but manifest.json is ${manifest}. Bump both.`);
    process.exit(1);
}
console.log(`version ${pkg}, matching in both files`);
