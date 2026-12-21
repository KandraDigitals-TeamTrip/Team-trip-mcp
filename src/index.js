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
import { propertyTools } from './tools/properties.js';
import { outingTools } from './tools/outing.js';
import { optionListTools } from './tools/optionLists.js';
import { blogTools } from './tools/blog.js';
import { gameTools } from './tools/games.js';

const PAGE_FIELDS = `# Outing destinations, blog articles and games

Both were live-on-save until recently - they had no hidden state at all. They
have one now and every public read filters on it, which is what makes the
draft tools safe. Neither endpoint validates anything, so \`validate_outing_page\`
and \`validate_article\` are the only checks there are.

## Outing destinations (/outing)
- banner_section.heading is the name. page_slug is REQUIRED and unique -
  nothing generates one, and a duplicate fails the save outright.
- An image or a gallery, slot \`outing_banner\`. Food and activity tiles use
  slot \`outing_tile\`.
- country, state, city: ids from \`list_locations\`, and all three must agree.
  Creating one files it under the city.
- property_list_available: ids from \`list_properties\`.
- rating is out of 5.

## Blog articles (/blogs)
- title, slug, body, smalldesc, banner_images. slug is unique and required.
- author from \`list_blog_authors\`, category from \`list_blog_categories\`. Both
  matter: the dashboard lists articles by category, so one filed under neither
  is hard to find again. Creating one credits the author and adds to both lists.
- banner_images is one image, slot \`blog_banner\`. It is the card picture, the
  home feature and the link preview.

## Team building games (/entertainment)
- banner_heading is the name. page_slug is required.
- gallery is the banner grid, slot \`game_gallery\`. activity cards use
  \`game_tile\`, benefit rows use \`game_icon\` (they render at 50x50), and the
  top-level \`image\` is the link preview only, slot \`game_social\`.
- overview is the intro. rating is a String in this model, so write "4.5".
- Creating one writes no back-references, and the create endpoint returns the
  stored document.

## Slugs: read this before creating any page
Properties, outing destinations and games all declare a unique index on
page_slug through an \`indexes: []\` schema option that Mongoose does not
support and silently ignores, so no constraint exists in the database. A
duplicate is stored rather than refused, and the public page then serves
whichever document the query reaches first - with nothing reported anywhere.
The validate_* tools check this against the live list because nothing else
will. Blog article slugs are the exception: that one is genuinely unique, and
a duplicate fails the save.

## The part that needs saying out loud
An article, and a games description, is prose. A model writing about a venue or an activity it has never seen
produces something fluent and plausible that may be wholly invented, and
nothing downstream catches it. Draft it, then say plainly that the body is
unverified and needs reading by someone who knows the subject. Do not describe
a draft as ready.
`;

const PROPERTY_FIELDS = `# Property fields

A property is a page under /stays. Unlike a package, the server checks none of
this - \`validate_property\` is the only thing standing between a draft and a
broken page, so run it first.

## What a page needs to render at all
- banner_section.heading: the property name. The H1 and the listing title.
- image: the listing card picture, slot \`property_card\`. Without it the card
  on /stays shows a placeholder.
- banner_section.gallery: the banner strip, slot \`property_banner\`. Empty and
  the page opens with no photographs.

## References - ids, never names
Creating a property also files it under each of these, so a wrong id puts it
in the wrong list rather than failing:
- property_type: an id from \`list_property_types\`.
- country, state, city: ids from \`list_locations\`. All three must agree with
  each other - a city id from a different state is filed under the wrong city.
- outing_page: an id from \`list_outing_pages\`. Optional.
- amenities_list: exact strings from \`list_amenities\`. An invented name does
  not fail, it renders as a blank row.

## Images
- property_card (10:9), property_banner (6:5), property_suitable (2:1).
- These pages render images unoptimized, so nothing resizes them after upload.
  Whatever is uploaded is what every visitor downloads.

## The rest
- page_slug: lowercase, numbers and hyphens. Left out, one is made from the
  heading.
- suitable_for_list: each tile needs a title; image is slot
  \`property_suitable\`.
- about_section.description, faqs_list, meta_* are all optional.

## What cannot be done here
Publishing. \`create_property_draft\` always creates hidden, and
\`update_property\` cannot change that. A person switches On website on in the
dashboard. Note that editing a property already on the website takes effect
straight away - there is no draft step for an update.
`;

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

for (const tool of [...readTools, ...imageTools, ...packageTools, ...propertyTools, ...outingTools,
    ...optionListTools, ...blogTools, ...gameTools]) register(tool);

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


server.registerResource(
    'property-fields',
    'teamtrip://property-fields',
    {
        title: 'Property fields',
        description: 'What a property page needs, and which ids must come from which lookup.',
        mimeType: 'text/markdown',
    },
    async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: PROPERTY_FIELDS }],
    })
);


server.registerResource(
    'page-fields',
    'teamtrip://page-fields',
    {
        title: 'Outing and blog fields',
        description: 'What outing destinations, blog articles and games pages need, and the slug trap they share.',
        mimeType: 'text/markdown',
    },
    async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: PAGE_FIELDS }],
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
