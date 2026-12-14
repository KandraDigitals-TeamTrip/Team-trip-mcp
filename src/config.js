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

/**
 * Folders never read, whatever a prompt asks for.
 *
 * With no image roots configured the server will read a folder anyone
 * names, which is what "point it at any folder" means. These stay out of
 * reach regardless: nothing in them is a shoot photo, and this server can
 * put what it reads on a public CDN.
 */
const NEVER = [
    '.ssh', '.aws', '.gnupg', '.config/gcloud', '.kube', '.docker',
    '.password-store', '.mozilla', '.netrc',
    'Library/Keychains', 'Library/Application Support/Google/Chrome',
    'Library/Application Support/Firefox', 'Library/Messages',
    'Library/Containers', 'Library/Group Containers',
];

export const config = {
    // Baked in so a machine only has to be given a key.
    apiUrl: String(process.env.TEAMTRIP_API_URL || 'https://apis.teamtrip.co.in').replace(/\/+$/, ''),
    // An API key from the dashboard. TEAMTRIP_TOKEN is the older session
    // token and still works, so existing setups do not break.
    apiKey: process.env.TEAMTRIP_API_KEY || '',
    token: process.env.TEAMTRIP_TOKEN || '',
    imageRoots: readRoots(process.env.TEAMTRIP_IMAGE_ROOTS),
};

/** True when a path sits inside somewhere nothing should ever be read from. */
export function isForbidden(real) {
    const home = os.homedir();
    return NEVER.some((frag) => {
        const full = path.join(home, frag);
        return real === full || real.startsWith(full + path.sep);
    // A dotfile directory anywhere is also off limits: config and secrets
    // live in them, shoot photos do not.
    }) || real.split(path.sep).some((seg) => seg.startsWith('.') && seg.length > 1);
}

/** Problems worth refusing to start over, as a list of sentences. */
export function configProblems(c = config) {
    const out = [];
    if (!c.apiUrl) out.push('TEAMTRIP_API_URL is not set.');
    else if (!/^https?:\/\//.test(c.apiUrl)) out.push(`TEAMTRIP_API_URL is not a URL: ${c.apiUrl}`);
    if (!c.apiKey && !c.token) {
        out.push('TEAMTRIP_API_KEY is not set. Create one in the dashboard under AI Assistant.');
    }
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
    const abs = path.resolve(expand(String(p || '')));
    let real;
    try {
        real = fs.realpathSync(abs);
    } catch {
        throw new Error(`No such file or folder: ${abs}`);
    }
    if (isForbidden(real)) {
        throw new Error(`${real} is somewhere this server will not read from.`);
    }

    // With no roots configured any folder is fair game, which is the point
    // of leaving it unset. Set TEAMTRIP_IMAGE_ROOTS to pin it down.
    if (!roots.length) return real;

    const ok = roots.some((root) => real === root || real.startsWith(root + path.sep));
    if (!ok) {
        throw new Error(
            `${real} is outside the folders this server may read. Allowed: ${roots.join(', ')}`
        );
    }
    return real;
}
