/**
 * Builds the tools' input schemas from the generated field manifest.
 *
 * Before this, each tool file carried its own hand-written Zod copy of the
 * model. The copies fell behind - the destination guide and property profile
 * work added about a hundred fields neither had heard of - and because a plain
 * z.object() strips unknown keys without a word, a complete guide sent through
 * update_outing_page reached the API as a page_slug and nothing else. The call
 * returned success. Nothing reported the loss.
 *
 * Two things stop that happening again. The fields come from
 * src/generated/fields.json, which Team-trip-server generates from its own
 * Mongoose schemas and has a test to keep current. And nothing is stripped:
 * every object passes unknown keys through, and unknownFields() reports them
 * as ordinary problems, with a suggestion where the key looks like a typo.
 *
 * Passing through rather than rejecting in the schema is deliberate, and it is
 * the same reasoning that kept the rating range out of the schema. A strict
 * zod object fails the call at the protocol level, and an assistant that asks
 * what went wrong gets an SDK error rather than the list of problems every
 * other check here returns. Passing through also fails safe: if this check
 * ever has a hole, the field reaches the API and is validated there, instead
 * of disappearing between the two.
 *
 * Depth is deliberate. The top two levels are described properly, because that
 * is where a typo actually happens and where a good message pays for itself.
 * Below that the server validates anyway, so the shape stays permissive rather
 * than duplicating a third copy of the rules.
 */

import { createRequire } from 'node:module';
import { z } from 'zod';

/*
 * Read rather than imported. `import ... with { type: 'json' }` needs node
 * 20.10, and package.json promises 20 - so on 20.0 to 20.9 the published
 * package would fail to start with a syntax error, which is a poor way to
 * find out. createRequire works on every version in that range.
 */
const manifest = createRequire(import.meta.url)('./generated/fields.json');

const MAX_DEPTH = 2;

/** Keeps the description short enough to stay readable in a tool listing. */
const describe = (node) => {
    const bits = [];
    if (node.enum) bits.push(`one of: ${node.enum.join(', ')}`);
    if (node.ref === 'option_values') bits.push('an id from list_option_lists');
    else if (node.ref) bits.push(`an id (${node.ref})`);
    if (node.maxlength) bits.push(`max ${node.maxlength} chars`);
    if (node.min !== undefined && node.max !== undefined) bits.push(`${node.min}-${node.max}`);
    return bits.join(', ');
};

const leafType = (node) => {
    switch (node.type) {
        case 'number': return z.number();
        case 'boolean': return z.boolean();
        case 'date': return z.union([z.string(), z.date()]);
        case 'objectid': return z.string();
        case 'map': return z.record(z.string(), node.of?.enum ? z.enum(node.of.enum) : z.any());
        case 'any': return z.any();
        default: return node.enum ? z.enum(node.enum) : z.string();
    }
};

function build(node, depth) {
    if (!node) return z.any();

    if (node.kind === 'array') {
        return z.array(depth >= MAX_DEPTH ? z.any() : build(node.of, depth + 1));
    }

    if (node.kind === 'object') {
        if (depth >= MAX_DEPTH) return z.record(z.string(), z.any());
        const shape = {};
        for (const [key, child] of Object.entries(node.fields || {})) {
            shape[key] = build(child, depth + 1).optional();
        }
        /*
         * Passthrough here too. A nested typo - banner_section.headng - used
         * to disappear exactly like a top-level one, and in a document this
         * size that is the harder of the two to notice.
         */
        return z.object(shape).passthrough();
    }

    const text = describe(node);
    const base = leafType(node);
    return text ? base.describe(text) : base;
}

/** The top-level shape for one model, as a plain object of Zod fields. */
export const shapeFor = (model) => {
    const fields = manifest[model]?.fields;
    if (!fields) throw new Error(`No fields in the manifest for "${model}"`);
    const shape = {};
    for (const [key, node] of Object.entries(fields)) {
        shape[key] = build(node, 0).optional();
    }
    return shape;
};

/** Edit distance, for "did you mean". Short names only, so the cost is fine. */
const distance = (a, b) => {
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
        let last = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j += 1) {
            const tmp = prev[j];
            prev[j] = Math.min(
                prev[j] + 1,
                prev[j - 1] + 1,
                last + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
            last = tmp;
        }
    }
    return prev[b.length];
};

const nearest = (key, candidates) => {
    let best = null;
    let bestD = Infinity;
    for (const c of candidates) {
        const d = distance(key.toLowerCase(), c.toLowerCase());
        if (d < bestD) { bestD = d; best = c; }
    }
    // Two edits on a short name is a typo; beyond that it is a different word.
    return bestD <= Math.max(2, Math.floor(key.length / 4)) ? best : null;
};

/**
 * Every key in the draft that the schema does not have, as readable problems.
 *
 * Walks only as deep as the manifest describes. Below that the manifest says
 * nothing, so neither does this - reporting a key as unknown when the check
 * simply cannot see that far would be worse than saying nothing.
 */
export const unknownFields = (draft, model) => {
    const root = manifest[model]?.fields;
    if (!root) return [];
    const problems = [];
    const never = new Set(manifest[model].never_send || []);

    const walkValue = (value, node, trail, depth) => {
        if (!value || typeof value !== 'object') return;

        if (Array.isArray(value)) {
            if (node?.kind !== 'array') return;
            const base = trail.endsWith('.') ? trail.slice(0, -1) : trail;
            value.forEach((entry, i) => walkValue(entry, node.of, `${base}[${i}].`, depth));
            return;
        }

        const fields = depth === 0 ? root : (node?.kind === 'object' ? node.fields : null);
        if (!fields) return;

        for (const key of Object.keys(value)) {
            if (never.has(key)) {
                problems.push(`${trail}${key} is set by the server and is ignored here.`);
                continue;
            }
            const child = fields[key];
            if (!child) {
                const hint = nearest(key, Object.keys(fields));
                problems.push(
                    `${trail}${key} is not a field on a ${model} page.`
                    + (hint ? ` Did you mean ${trail}${hint}?` : '')
                    + (depth === 0 && !hint
                        ? ' If the website has it, this MCP build is older than the schema -'
                        + ' regenerate src/generated/fields.json.' : ''),
                );
                continue;
            }
            walkValue(value[key], child, `${trail}${key}.`, depth + 1);
        }
    };

    walkValue(draft, null, '', 0);
    return problems;
};

export const manifestInfo = {
    version: manifest.manifest_version,
    outingFields: Object.keys(manifest.outing.fields).length,
    propertyFields: Object.keys(manifest.property.fields).length,
    guideTabs: manifest.outing.tabs,
    propertyTabs: manifest.property.tabs,
    neverSend: { outing: manifest.outing.never_send, property: manifest.property.never_send },
    internalPaths: { outing: manifest.outing.internal_paths, property: manifest.property.internal_paths },
};

/**
 * Which fields draw on each master list, so list_option_lists can say so.
 *
 * Built from the manifest rather than written out again here: the server tags
 * each option field with its list when it generates the file.
 */
export const listsForModel = () => {
    const out = {};
    const walk = (node, trail) => {
        if (!node) return;
        if (node.kind === 'array') return walk(node.of, `${trail}[]`);
        if (node.kind === 'object') {
            for (const [k, v] of Object.entries(node.fields || {})) walk(v, trail ? `${trail}.${k}` : k);
            return;
        }
        if (node.list) (out[node.list] ||= []).push(trail);
    };
    for (const model of ['outing', 'property']) {
        for (const [k, v] of Object.entries(manifest[model].fields)) {
            walk(v, `${model}.${k}`);
        }
    }
    return out;
};
