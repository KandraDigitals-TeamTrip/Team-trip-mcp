/**
 * The three shapes an image can take on a package page, and the pipeline
 * that turns whatever came off a camera into one of them.
 *
 * The dimensions are the spec's, not a guess: each slot fills a fixed
 * space on the public page, so an image that does not match its slot's
 * ratio gets letterboxed or cropped by the browser at display time,
 * where nobody can control the result. Cropping here, once, is the only
 * place the decision can be made deliberately.
 */

import sharp from 'sharp';

export const SLOTS = {
    thumbnail: { w: 1200, h: 900, maxKB: 500, label: '4:3 card thumbnail' },
    gallery: { w: 1600, h: 1067, maxKB: 800, label: '3:2 banner gallery' },
    line_photo: { w: 800, h: 800, maxKB: 300, label: '1:1 inclusion line photo' },

    // Property slots. The sizes come from the Tailwind classes the stays
    // pages actually render at, doubled for retina: the listing card is
    // w-80 h-72, the banner strip w-96 h-80, the suitable-for tiles h-52
    // across a grid cell. Those images are rendered <Image unoptimized>, so
    // nothing resizes them after upload and the budgets here are the only
    // thing keeping the pages from serving multi-megabyte originals.
    property_card: { w: 1000, h: 900, maxKB: 400, label: '10:9 property listing card' },
    property_banner: { w: 1200, h: 1000, maxKB: 500, label: '6:5 property banner gallery' },
    property_suitable: { w: 800, h: 400, maxKB: 250, label: '2:1 suitable-for tile' },

    // Outing destination pages. The banner is a full-bleed strip (h-80 on
    // phones, auto above that); the food and activity tiles are object-cover
    // in a grid column, h-56 to h-72. Rendered unoptimized, like the stays
    // pages, so these budgets are the only limit on page weight.
    outing_banner: { w: 1600, h: 900, maxKB: 600, label: '16:9 outing banner strip' },
    outing_tile: { w: 800, h: 600, maxKB: 300, label: '4:3 food or activity tile' },

    // One image per article, used three ways: the card on the blog index
    // (md:h-72, full column width), the home-page feature, and og:image for
    // link previews. 16:9 crops acceptably for all three.
    blog_banner: { w: 1200, h: 675, maxKB: 400, label: '16:9 article banner' },

    // Team building games - the /entertainment pages. Three of these repeat
    // geometry that already exists above (game_gallery matches
    // property_banner, game_tile matches outing_tile, game_social matches
    // blog_banner). They are named separately anyway because the slot name is
    // how the model picks, and telling it to put a games gallery in a slot
    // called property_banner invites the wrong choice.
    // game_icon is the one genuinely new shape: the benefit icons render at
    // 50x50, where even line_photo's 800x800 at 300KB is roughly a hundred
    // times more image than the page uses.
    game_social: { w: 1200, h: 675, maxKB: 400, label: '16:9 link preview image' },
    game_gallery: { w: 1200, h: 1000, maxKB: 500, label: '6:5 games banner tile' },
    game_tile: { w: 800, h: 600, maxKB: 300, label: '4:3 activity card' },
    game_icon: { w: 200, h: 200, maxKB: 60, label: '1:1 benefit icon' },
};

export const slotNames = Object.keys(SLOTS);

/**
 * Compress to WebP, stepping quality down until it fits the slot's cap.
 *
 * A single fixed quality cannot serve both a flat graphic and a detailed
 * crowd shot - one comes out needlessly large, the other over the cap.
 * Stepping costs a few re-encodes on the way and keeps every image both
 * under its budget and as good as that budget allows.
 */
async function toWebpUnder(pipeline, maxKB) {
    let last;
    for (const quality of [86, 78, 70, 62, 54, 46]) {
        last = await pipeline.clone().webp({ quality, effort: 4 }).toBuffer();
        if (last.length <= maxKB * 1024) return { buffer: last, quality };
    }
    // Hand back the smallest attempt rather than refusing: the caller is
    // told the size, and an image slightly over budget beats no image.
    return { buffer: last, quality: 46, over: true };
}

/**
 * Fit an image to a slot. Returns the WebP bytes and what was done to it,
 * so the caller can tell a person how much was cropped away.
 */
export async function fitToSlot(path, slot, { position = 'centre' } = {}) {
    const spec = SLOTS[slot];
    if (!spec) throw new Error(`Unknown slot "${slot}". One of: ${slotNames.join(', ')}`);

    const src = sharp(path, { failOn: 'error' });
    const meta = await src.metadata();
    if (!meta.width || !meta.height) throw new Error(`${path} is not an image this can read.`);

    // Upscaling invents detail and looks worse than it sounds, so it is
    // reported rather than done quietly.
    const upscaled = meta.width < spec.w || meta.height < spec.h;

    const pipeline = sharp(path, { failOn: 'error' })
        .rotate() // honour EXIF orientation, or phone shots come out sideways
        .resize(spec.w, spec.h, { fit: 'cover', position, withoutEnlargement: false });

    const { buffer, quality, over } = await toWebpUnder(pipeline, spec.maxKB);

    const srcRatio = meta.width / meta.height;
    const slotRatio = spec.w / spec.h;
    const cropped = Math.abs(srcRatio - slotRatio) > 0.02;

    return {
        buffer,
        bytes: buffer.length,
        width: spec.w,
        height: spec.h,
        quality,
        source: { width: meta.width, height: meta.height, format: meta.format },
        notes: [
            cropped &&
                `cropped from ${srcRatio.toFixed(2)}:1 to ${slotRatio.toFixed(2)}:1 (${position})`,
            upscaled && `enlarged from ${meta.width}x${meta.height}, so it may look soft`,
            over && `still ${Math.round(buffer.length / 1024)}KB, over the ${spec.maxKB}KB budget`,
        ].filter(Boolean),
    };
}

/**
 * A small preview for the model to look at when choosing between shots.
 *
 * Deliberately tiny. Thirty of these is a few thousand tokens, which is
 * what makes "show me the folder and pick the good ones" affordable at
 * all; the full-resolution file never goes near the model.
 */
export async function previewOf(path, px = 200) {
    const buffer = await sharp(path, { failOn: 'error' })
        .rotate()
        .resize(px, px, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 62 })
        .toBuffer();
    return buffer.toString('base64');
}

/** Dimensions and format without decoding the whole file. */
export async function probe(path) {
    const m = await sharp(path).metadata();
    return { width: m.width, height: m.height, format: m.format };
}
