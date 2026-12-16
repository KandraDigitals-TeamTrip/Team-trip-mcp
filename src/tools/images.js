/**
 * The image tools: find the shoot, look at it, upload what was chosen.
 *
 * The split between looking and uploading is the whole design. Full-size
 * photographs must never cross into the model's context - one 800KB
 * gallery image is on the order of 300,000 tokens as base64, and a
 * package needs up to twelve. So the model sees 200px previews, names
 * the paths it wants, and the originals are read from disk and sent to
 * the API from here, where they cost nothing to handle.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { config, resolveInRoots, isForbidden } from '../config.js';
import { SLOTS, slotNames, fitToSlot, previewOf, probe } from '../slots.js';
import { api } from '../api.js';

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.tif', '.tiff']);

/** Walk a folder for images, without following symlinks back out of it. */
async function walk(dir, depth = 0) {
    if (depth > 4) return [];
    const out = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...(await walk(full, depth + 1)));
        else if (entry.isFile() && IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full);
    }
    return out;
}

export const imageTools = [
    {
        name: 'list_image_folders',
        config: {
            title: 'List the folders available',
            description:
                'The folders this server is allowed to read images from, and the shoot ' +
                'folders inside them. Start here if you do not know what is available.',
            inputSchema: {},
        },
        async run() {
            if (!config.imageRoots.length) {
                return {
                    roots: [],
                    note: 'No folders are pinned down, so any folder can be read - '
                        + 'ask the person which one holds the photos and pass its full '
                        + 'path to list_local_images.',
                };
            }
            const out = [];
            for (const root of config.imageRoots) {
                const shoots = [];
                for (const e of await fs.readdir(root, { withFileTypes: true })) {
                    if (e.isDirectory() && !e.name.startsWith('.')) {
                        shoots.push({ name: e.name, images: (await walk(path.join(root, e.name))).length });
                    }
                }
                out.push({ root, shoots });
            }
            return out;
        },
    },

    {
        name: 'list_local_images',
        config: {
            title: 'List images in a folder',
            description:
                'The images in a shoot folder, with their size and dimensions. This is ' +
                'text only and cheap - it does not show you the pictures. Use ' +
                'preview_local_images to actually look at them before choosing.',
            inputSchema: {
                folder: z.string().describe('A shoot folder, e.g. "coorg-dec" or a full path inside an allowed root.'),
            },
        },
        async run({ folder }) {
            // Accept either a bare shoot name or a full path.
            let dir;
            try {
                dir = resolveInRoots(folder);
            } catch (e) {
                if (!config.imageRoots.length) throw e;   // nothing to look under
                const tried = config.imageRoots.map((r) => path.join(r, folder));
                dir = tried.find((t) => {
                    try { resolveInRoots(t); return true; } catch { return false; }
                });
                if (!dir) throw e;
                dir = resolveInRoots(dir);
            }

            const files = await walk(dir);
            if (!files.length) return { folder: dir, images: [], note: 'No images in this folder.' };

            const images = await Promise.all(files.map(async (f) => {
                const st = await fs.stat(f);
                let dims = {};
                try { dims = await probe(f); } catch { dims = { unreadable: true }; }
                return {
                    path: f,
                    name: path.basename(f),
                    kb: Math.round(st.size / 1024),
                    width: dims.width,
                    height: dims.height,
                    ratio: dims.width && dims.height ? +(dims.width / dims.height).toFixed(2) : undefined,
                    taken: st.mtime.toISOString().slice(0, 10),
                };
            }));
            return { folder: dir, count: images.length, images };
        },
    },

    {
        name: 'preview_local_images',
        config: {
            title: 'Look at images',
            description:
                'Small previews of specific images, so you can see what is in them and ' +
                'choose. Pass the paths from list_local_images. Previews are about ' +
                '200px - enough to judge a shot, cheap enough to look at thirty.',
            inputSchema: {
                paths: z.array(z.string()).min(1).max(40)
                    .describe('Full paths from list_local_images.'),
            },
        },
        // Returns content blocks directly: these are pictures, not data.
        raw: true,
        async run({ paths }) {
            const content = [];
            for (const p of paths) {
                let real;
                try {
                    real = resolveInRoots(p);
                } catch (e) {
                    content.push({ type: 'text', text: `${p}: ${e.message}` });
                    continue;
                }
                try {
                    content.push({ type: 'text', text: path.basename(real) + '  ' + real });
                    content.push({ type: 'image', data: await previewOf(real), mimeType: 'image/jpeg' });
                } catch (e) {
                    content.push({ type: 'text', text: `${path.basename(real)}: could not read - ${e.message}` });
                }
            }
            return { content };
        },
    },

    {
        name: 'upload_image',
        config: {
            title: 'Upload an image for a page slot',
            description:
                'Crops and compresses a local image to the shape a slot needs, ' +
                'uploads it, and returns the URL to put in the package or property. ' +
                `Slots: ${Object.entries(SLOTS).map(([k, v]) => `${k} (${v.label})`).join(', ')}. ` +
                'The alt text is required and should describe what is actually in the ' +
                'photo - write it from the preview you looked at.',
            inputSchema: {
                path: z.string().describe('Full path of the original, from list_local_images.'),
                slot: z.enum(slotNames).describe('Which slot the image is for.'),
                alt: z.string().min(3).describe('What is in the photo, for screen readers and SEO.'),
                position: z.enum(['centre', 'top', 'bottom', 'left', 'right', 'attention'])
                    .optional()
                    .describe('Which part to keep when cropping. Default centre; "attention" picks the busiest region.'),
            },
        },
        async run({ path: src, slot, alt, position }) {
            const real = resolveInRoots(src);
            const fitted = await fitToSlot(real, slot, { position: position || 'centre' });

            const form = new FormData();
            const name = path.basename(real).replace(/\.[^.]+$/, '') + `-${slot}.webp`;
            form.append('images', new Blob([fitted.buffer], { type: 'image/webp' }), name);

            const saved = await api('POST', '/gallery/main-gallery/upload', { form });
            const url = Array.isArray(saved) ? saved[0]?.imagesLink : saved?.imagesLink;
            if (!url) {
                throw new Error('The upload succeeded but returned no URL, so it cannot be used.');
            }

            return {
                url,
                alt,
                slot,
                width: fitted.width,
                height: fitted.height,
                kb: Math.round(fitted.bytes / 1024),
                from: { file: path.basename(real), ...fitted.source },
                notes: fitted.notes.length ? fitted.notes : undefined,
            };
        },
    },
];
