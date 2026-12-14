#!/usr/bin/env node
/**
 * TeamTrip MCP server.
 *
 * Runs locally, over stdio, launched by whichever AI client is configured
 * to use it. It is deliberately thin: the dashboard's API already holds
 * every validation rule, writes the User log and clears the cache, so
 * this server calls the same endpoints the dashboard calls rather than
 * re-implementing any of it.
 *
 * It cannot publish. Nothing here flips a package onto the website -
 * the server forces anything incomplete to stay a hidden draft, and a
 * person makes the final call in the dashboard.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { config, configProblems } from './config.js';
import { readTools } from './tools/read.js';
import { imageTools } from './tools/images.js';
import { packageTools } from './tools/packages.js';

const FIELD_LIMITS = `# Package field limits

A package saves as a draft with any of these outstanding. It only goes on
the website once all of them are met, and the server decides that - not you.

## Basics
- Package name: 5-80 chars. Shown as the H1.
- Web address: lowercase, numbers and hyphens only, <= 80 chars, unique.
  Leave it out and it is generated from the name.
- Segment: exactly 1, by id from \`list_segments\`.
- Event types: 1-5, by id from \`list_event_types\`.
- Tier group <= 40 chars, tier label <= 30, tier order 1-20. Optional, but a
  tier group needs a label and an order with it.
- Thumbnail: exactly 1 image, 4:3.

## Banner
- Tag line: 3-40 chars. Shown in orange capitals above the name.
- Intro paragraph: 120-400 chars, plain text.
- Banner gallery: 2-12 images, 3:2. The first is the hero.
- Video link: 0-1, YouTube or Instagram.

## Inclusions
- 1-60 item lines, in 1-8 groups. Group name <= 30 chars.
- Each line needs an item name (<= 60 chars), a quantity (1-9,999) and a unit.
- The unit must be one of: nos, sq ft, ft, sets, hours, days, persons. Nothing
  else is accepted - there is no unit for nights, rooms or sessions. Count
  nights as days, and a one-off as 1 nos.
- Spec <= 40 chars. Icon and photo optional, photo is 1:1.
- Use \`item_suggestions\` so wording and units match existing packages.

## Key figures and pricing
- Key figures: optional, but if used 2-4 pairs. Label <= 20 chars, value <= 12.
- Price: a range or nothing - both ends or neither, never a single price.
- Price note <= 40 chars. Defaults to "Varies by location".

## Details
- About this package: 300-3,000 chars if filled in at all. Rich text.
- Not included / Venue requirements: 0-10 lines each, <= 80 chars per line.
- Setup and dismantle time <= 60 chars, lead time <= 40.
- Pairs well with: 0-4 packages.
- FAQs: 0-8. Question <= 120 chars, answer <= 600.

## SEO
- Search result title: 30-60 chars. Defaults to the package name.
- Search result description: 120-160 chars. Defaults to the trimmed intro.
- Search keywords: 0-10, stored comma-separated.
`;

const server = new McpServer(
    { name: 'teamtrip', version: '0.1.0' },
    {
        instructions:
            'Fills in TeamTrip dashboard forms. Packages are created as hidden drafts; ' +
            'a person reviews and publishes them. Before writing a package, call ' +
            'list_segments and list_event_types so you use real ids, and read the ' +
            'teamtrip://field-limits resource so you write values that will validate.',
    }
);

/**
 * Tool results have to be content blocks. Returning a plain object would
 * be dropped silently, so every tool goes through here: the value is
 * serialised once, and a thrown error comes back as text the model can
 * act on instead of killing the call.
 */
function register({ name, config: cfg, run, raw }) {
    server.registerTool(name, cfg, async (args) => {
        try {
            const value = await run(args || {});
            // A raw tool builds its own content - previews return pictures,
            // which would be meaningless serialised as JSON.
            if (raw) return value;
            return {
                content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
            };
        } catch (e) {
            return {
                isError: true,
                content: [{ type: 'text', text: e.message || String(e) }],
            };
        }
    });
}

for (const tool of [...readTools, ...imageTools, ...packageTools]) register(tool);

/**
 * The field limits, as a resource rather than a tool. The model should
 * read these before writing, not discover them by failing validation
 * eight times.
 */
server.registerResource(
    'field-limits',
    'teamtrip://field-limits',
    {
        title: 'Package field limits',
        description: 'Every limit a package field must satisfy before it can go on the website.',
        mimeType: 'text/markdown',
    },
    async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: FIELD_LIMITS }],
    })
);


const problems = configProblems();
if (problems.length) {
    // stderr, never stdout: stdout is the protocol channel and anything
    // written there that is not a message corrupts the session.
    console.error('teamtrip-mcp cannot start:');
    for (const p of problems) console.error('  - ' + p);
    console.error('\nSee .env.example for what each setting is.');
    process.exit(1);
}

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
    `teamtrip-mcp ready - api ${config.apiUrl}, ` +
    `${config.imageRoots.length} image root(s)`
);
