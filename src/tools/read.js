/**
 * The read-only tools: everything the model needs to know before it can
 * write a package that will actually validate.
 *
 * Segments and event types are returned as id + name together, because a
 * package stores ids. Handing the model only names would have it guess,
 * and a guessed ObjectId fails deep in Mongoose with a message no one
 * can act on.
 */

import { z } from 'zod';
import { get } from '../api.js';

const asList = (rows) => (Array.isArray(rows) ? rows : []);

export const readTools = [
    {
        name: 'list_segments',
        config: {
            title: 'List package segments',
            description:
                'The package segments to choose from, with the id each package must store. ' +
                'A package has exactly one segment. Call this before writing a package.',
            inputSchema: {},
        },
        async run() {
            const rows = asList(await get('/package-segments'));
            return rows.map((r) => ({ id: String(r._id), name: r.name }));
        },
    },
    {
        name: 'list_event_types',
        config: {
            title: 'List event types',
            description:
                'The event types to choose from, with the id each package must store. ' +
                'A package has one to five. Call this before writing a package.',
            inputSchema: {},
        },
        async run() {
            const rows = asList(await get('/event-types'));
            return rows.map((r) => ({ id: String(r._id), name: r.name }));
        },
    },
    {
        name: 'item_suggestions',
        config: {
            title: 'Suggest inclusion items',
            description:
                'Inclusion lines already used on other packages, matching a search. ' +
                'Use this while building the inclusions list so wording, units and ' +
                'icons match what the team already uses, rather than inventing new ' +
                'names for the same thing.',
            inputSchema: {
                q: z.string().min(1).describe('Part of an item name, e.g. "speaker".'),
            },
        },
        async run({ q }) {
            if (!String(q || '').trim()) return [];
            const rows = asList(await get('/packages/item-suggestions', { q }));
            return rows.map((r) => ({
                item: r.item,
                unit: r.unit,
                spec: r.spec || undefined,
                icon: r.icon || undefined,
                used_on: r.count,
            }));
        },
    },
    {
        name: 'whoami',
        config: {
            title: 'Check the connection',
            description:
                'Confirms the API can be reached and the token works, and reports which ' +
                'account actions will be logged against. Useful as a first call.',
            inputSchema: {},
        },
        async run() {
            // /packages is the cheapest authenticated route that proves the
            // token is good; one row is enough to know it answered.
            const rows = await get('/packages', { limit: 1 });
            const list = Array.isArray(rows) ? rows : rows?.packages || [];
            return {
                api_reachable: true,
                token_accepted: true,
                packages_visible: Array.isArray(list) ? list.length : 0,
            };
        },
    },
];
