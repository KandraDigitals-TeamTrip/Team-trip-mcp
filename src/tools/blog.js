/**
 * The blog article tools.
 *
 * These are the riskiest tools here, and not for a technical reason. A
 * package or a property is mostly structured facts - a price, a city, a list
 * of inclusions - and a wrong one looks wrong. An article is prose, and a
 * model writing prose about a venue it has never visited produces something
 * fluent and plausible that may be entirely invented. Nothing downstream
 * catches that. So create_article_draft always creates hidden, and the notes
 * it returns say plainly that the body needs reading by someone who knows the
 * subject before it goes anywhere near the site.
 *
 * Mechanically: POST /blogs validates nothing, returns no id, and pushes the
 * article onto its author's and category's lists while incrementing the
 * author's contribution count. slug is unique, so a duplicate fails the save.
 */

import { z } from 'zod';
import { get, post, patch, ApiError } from '../api.js';

export const articleShape = {
    title: z.string().optional().describe('The headline. The H1 and the card title.'),
    slug: z.string().optional()
        .describe('Lowercase letters, numbers and hyphens. Unique - a duplicate fails the save.'),
    smalldesc: z.string().optional().describe('The standfirst, shown on cards and the index.'),
    body: z.string().optional().describe('The article itself. Rich text.'),
    banner_images: z.string().optional()
        .describe('One image. Upload with slot blog_banner first, then pass the url.'),
    author: z.string().optional().describe('An id from list_blog_authors.'),
    category: z.string().optional().describe('An id from list_blog_categories.'),
    faqs: z.array(z.any()).optional(),
    meta_title: z.string().optional(),
    meta_description: z.string().optional(),
    meta_key: z.string().optional(),
    meta_robots: z.string().optional(),
    bottom_section: z.array(z.any()).optional(),
    internal_section: z.array(z.any()).optional(),
};

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const SLUG = /^[a-z0-9-]+$/;

const rows = (res) => {
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.data)) return res.data;
    return [];
};

async function problemsWith(draft, { slugIsTaken } = {}) {
    const problems = [];

    if (!draft.title || !String(draft.title).trim()) {
        problems.push('title is the headline and the card has nothing to show without it.');
    }

    if (!draft.slug) {
        problems.push('slug is required - nothing generates one for an article.');
    } else if (!SLUG.test(draft.slug)) {
        problems.push('slug may only hold lowercase letters, numbers and hyphens.');
    } else if (slugIsTaken === true) {
        problems.push(`slug "${draft.slug}" is already taken. The field is unique and the save will fail.`);
    } else if (slugIsTaken === null) {
        problems.push(`Could not check whether slug "${draft.slug}" is free.`);
    }

    if (!draft.body || String(draft.body).trim().length < 200) {
        problems.push('body is under 200 characters, which is too thin to publish as an article.');
    }

    if (!draft.smalldesc) {
        problems.push('smalldesc is the standfirst on every card and the blog index.');
    }

    if (!draft.banner_images) {
        problems.push('banner_images is missing, so cards and link previews fall back to a stock picture.');
    }

    // author and category are not optional in practice: the create endpoint
    // pushes the article onto both lists, and passing neither leaves the
    // article orphaned from the index the dashboard reads.
    for (const [field, lookup] of [['author', 'list_blog_authors'], ['category', 'list_blog_categories']]) {
        const v = draft[field];
        if (!v) {
            problems.push(`${field} is missing. The dashboard lists articles by category, so one without it is hard to find again.`);
        } else if (!OBJECT_ID.test(String(v))) {
            problems.push(`${field} is not an id. Take one from ${lookup} rather than passing a name.`);
        }
    }

    for (const [field, lookup, route] of [
        ['author', 'list_blog_authors', '/blog-author'],
        ['category', 'list_blog_categories', '/blog-category'],
    ]) {
        const v = draft[field];
        if (v && OBJECT_ID.test(String(v))) {
            try {
                const known = rows(await get(route));
                if (!known.some((r) => String(r._id) === String(v))) {
                    problems.push(`${field} ${v} is not in ${lookup}.`);
                }
            } catch {
                problems.push(`Could not reach ${route} to check the ${field} id.`);
            }
        }
    }

    return problems;
}

/**
 * Whether one slug is already taken.
 *
 * Asks for that slug and reads the status. The obvious alternative - listing
 * every article and collecting their slugs - costs 1.1 MB and several seconds
 * per call, because /blog-category/get-blogs populates every article's full
 * body. A 404 here is a free slug and comes back in about a second.
 *
 * Returns null when the question could not be answered, so the caller can say
 * it did not check rather than claiming the slug is free.
 */
async function slugTaken(slug) {
    try {
        const found = await get(`/blogs/${encodeURIComponent(slug)}`);
        return !!found;
    } catch (e) {
        if (e instanceof ApiError && e.status === 404) return false;
        return null;
    }
}

function summarise(a) {
    if (!a) return null;
    return {
        _id: a._id,
        title: a.title,
        slug: a.slug,
        is_hidden: a.is_hidden,
        on_home_page: a.show_in_home_page,
    };
}

export const blogTools = [
    {
        name: 'list_blog_authors',
        config: {
            title: 'Blog authors to choose from',
            description: 'The authors an article can be credited to, with their ids.',
            inputSchema: {},
        },
        run: async () => rows(await get('/blog-author')).map((a) => ({
            _id: a._id,
            name: a.name,
            designation: a.designation,
            articles: (a.blogs || []).length,
        })),
    },
    {
        name: 'list_blog_categories',
        config: {
            title: 'Blog categories to choose from',
            description: 'The categories an article can be filed under, with their ids.',
            inputSchema: {},
        },
        run: async () => rows(await get('/blog-category')).map((c) => ({
            _id: c._id,
            name: c.name,
            title: c.title,
            articles: (c.blogs || []).length,
        })),
    },
    {
        name: 'list_articles',
        config: {
            title: 'List articles',
            description:
                'Existing articles in a category, or across every category if none is given. ' +
                'Useful for matching house style and for checking a web address is free.',
            inputSchema: {
                category_id: z.string().optional().describe('An id from list_blog_categories.'),
            },
        },
        run: async ({ category_id }) => {
            const cats = category_id
                ? [{ _id: category_id }]
                : rows(await get('/blog-category'));
            const out = [];
            for (const c of cats) {
                const res = await get(`/blog-category/get-blogs?category_id=${c._id}`);
                for (const b of res.blogs || []) out.push(summarise(b));
            }
            return { count: out.length, articles: out };
        },
    },
    {
        name: 'get_article',
        config: {
            title: 'Read an article',
            description: 'The whole stored article, by its web address.',
            inputSchema: { slug: z.string().describe('The article slug.') },
        },
        run: async ({ slug }) => get(`/blogs/${slug}`),
    },
    {
        name: 'validate_article',
        config: {
            title: 'Check an article without saving',
            description:
                'Reports what is wrong with a draft, checks the author and category ids are ' +
                'real, and checks the web address is free. A duplicate slug fails the save ' +
                'outright, so this is worth running first.',
            inputSchema: {
                draft: z.object(articleShape).describe('The article as you would save it.'),
            },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { slugIsTaken: draft.slug ? await slugTaken(draft.slug) : undefined });
            return {
                ok: problems.length === 0,
                problems,
                note: problems.length
                    ? 'Fix these first. Everything but a duplicate slug can still be saved as a draft.'
                    : 'Nothing outstanding. It will still be created hidden, and the body still needs reading.',
            };
        },
    },
    {
        name: 'create_article_draft',
        config: {
            title: 'Create an article',
            description:
                'Creates an article, always hidden. It will not appear on the blog until ' +
                'someone switches it on in the dashboard. Creating one also credits the ' +
                'author and files it under the category. Run validate_article first. ' +
                'The body you write is unverified prose - say so when you hand it over.',
            inputSchema: { draft: z.object(articleShape) },
        },
        run: async ({ draft }) => {
            const problems = await problemsWith(draft, { slugIsTaken: draft.slug ? await slugTaken(draft.slug) : undefined });
            const body = { ...draft, is_hidden: true, show_in_home_page: false };
            await post('/blogs', body, { envelope: true });

            // The endpoint answers with a message and nothing else - no id, no
            // document - so the only way to report what was written is to read
            // it back by the slug we just sent.
            let saved = null;
            if (draft.slug) {
                try { saved = await get(`/blogs/${draft.slug}`); } catch { /* reported below */ }
            }

            return {
                created: summarise(saved) || {
                    slug: draft.slug,
                    note: 'Saved. The create endpoint returns no document, and reading it back did not work.',
                },
                problems,
                note:
                    'Created hidden. Review it in the dashboard under Blog > Articles. ' +
                    'The body is unverified: have someone who knows the subject read it before ' +
                    'switching On website on. ' +
                    (problems.length ? `${problems.length} thing(s) still outstanding.` : ''),
            };
        },
    },
    {
        name: 'update_article',
        config: {
            title: 'Update an article',
            description:
                'Changes fields on an existing article. Only what you pass is changed. Cannot ' +
                'publish or hide one. An article already on the blog changes straight away, ' +
                'with no draft step.',
            inputSchema: {
                id: z.string().describe('The article _id.'),
                changes: z.object(articleShape).describe('Only the fields to change.'),
            },
        },
        run: async ({ id, changes }) => {
            const body = { ...changes };
            delete body.is_hidden;
            delete body.show_in_home_page;
            const updated = await patch(`/blogs/${id}`, body, { envelope: true });
            return { updated: summarise(updated?.data || updated) || { _id: id, note: 'Saved.' } };
        },
    },
];
