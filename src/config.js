/**
 * Configuration, read once at startup from the environment.
 *
 * The image roots are the security boundary of this server. It runs on
 * someone's own machine with their own token and can push what it reads
 * straight to a public CDN, so "which folders may be read" is not a
 * convenience setting - it is the whole of the sandbox. Everything that
 * touches the filesystem goes through resolveInRoots() below.
 */

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const expand = (p) =>
    p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;

function readRoots(raw) {
    return String(raw || '')
        .split(':')
        .map((s) => s.trim())
        .filter(Boolean)
        // realpath so a symlink cannot name a root and then point elsewhere.
        .map((p) => {
            const abs = path.resolve(expand(p));
            try {
                return fs.realpathSync(abs);
            } catch {
                return abs; // kept so startup can report it as missing
            }
        });
}

export const config = {
    apiUrl: String(process.env.TEAMTRIP_API_URL || '').replace(/\/+$/, ''),
    token: process.env.TEAMTRIP_TOKEN || '',
    imageRoots: readRoots(process.env.TEAMTRIP_IMAGE_ROOTS),
};

/** Problems worth refusing to start over, as a list of sentences. */
export function configProblems(c = config) {
    const out = [];
    if (!c.apiUrl) out.push('TEAMTRIP_API_URL is not set.');
    else if (!/^https?:\/\//.test(c.apiUrl)) out.push(`TEAMTRIP_API_URL is not a URL: ${c.apiUrl}`);
    if (!c.token) out.push('TEAMTRIP_TOKEN is not set.');
    for (const r of c.imageRoots) {
        if (!fs.existsSync(r)) out.push(`Image root does not exist: ${r}`);
        else if (!fs.statSync(r).isDirectory()) out.push(`Image root is not a folder: ${r}`);
    }
    return out;
}

/**
 * Resolve a caller-supplied path and prove it sits inside a configured root.
 *
 * Throws rather than returning a flag, so there is no way to use the path
 * without having passed the check. Compares against the real path, so
 * neither '..' nor a symlink out of the root gets through.
 */
export function resolveInRoots(p, roots = config.imageRoots) {
    if (!roots.length) {
        throw new Error('No image roots are configured, so no files can be read. Set TEAMTRIP_IMAGE_ROOTS.');
    }
    const abs = path.resolve(expand(String(p || '')));
    let real;
    try {
        real = fs.realpathSync(abs);
    } catch {
        throw new Error(`No such file or folder: ${abs}`);
    }
    const ok = roots.some((root) => real === root || real.startsWith(root + path.sep));
    if (!ok) {
        throw new Error(
            `${real} is outside the folders this server may read. Allowed: ${roots.join(', ')}`
        );
    }
    return real;
}
