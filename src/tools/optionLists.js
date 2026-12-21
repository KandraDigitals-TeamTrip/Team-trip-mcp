/**
 * The shared master lists - cuisines, space types, offsite styles and the rest.
 *
 * About a quarter of the fields on a guide or a property hold an id from one
 * of these rather than text, so without this tool an assistant cannot fill
 * them in: it has no way to turn "Italian" into the id the API wants, and a
 * name sent where an id belongs is stored as a broken reference that renders
 * as nothing on the page.
 *
 * Read-only on purpose. Adding a value changes every guide and property that
 * uses the list, and merging two is how duplicates get cleaned up - both are
 * decisions for a person in the dashboard, not a side effect of drafting a
 * page.
 */

import { z } from 'zod';
import { get } from '../api.js';
import { listsForModel } from '../fieldShape.js';

const compact = (v) => ({
    id: String(v._id),
    name: v.name,
    ...(v.parent ? { group: v.parent.name || String(v.parent) } : {}),
});

export const optionListTools = [
    {
        name: 'list_option_lists',
        config: {
            title: 'The shared master lists',
            description:
                'The lists behind every option field on a guide or a property - cuisines, '
                + 'place types, space types, offsite styles and the rest. Call it with no key '
                + 'to see the lists and which fields use each one; with a key to get the '
                + 'values and their ids. Fields that end in an id need one of these, and a '
                + 'name sent instead of an id is stored as a broken reference.',
            inputSchema: {
                key: z.string().optional()
                    .describe('A list key, such as cuisines. Omit to see all the lists.'),
                include_hidden: z.boolean().optional()
                    .describe('Include values switched off in the dashboard. Off by default.'),
            },
        },
        run: async ({ key, include_hidden: includeHidden = false }) => {
            if (!key) {
                const res = await get('/option-lists');
                const rows = res?.data || res || [];
                const usedBy = listsForModel();
                return {
                    lists: rows.map((l) => ({
                        key: l.key,
                        name: l.name,
                        values: l.value_count ?? undefined,
                        used_by: usedBy[l.key] || [],
                    })),
                    note:
                        'Call again with a key to get the values and their ids. used_by names '
                        + 'the fields that draw on each list.',
                };
            }

            const res = await get(`/option-lists/${encodeURIComponent(key)}/values`);
            const body = res?.data || res;
            const values = (body?.values || [])
                .filter((v) => includeHidden || !v.is_hidden)
                .map(compact);

            if (!values.length) {
                return {
                    key,
                    values: [],
                    note:
                        'No values. Either the key is wrong - call with no key to see them - or '
                        + 'the list has not been seeded yet (scripts/seedOptionLists.js).',
                };
            }

            return {
                key,
                values,
                note: `${values.length} value(s). Pass the id, not the name.`,
            };
        },
    },
];
