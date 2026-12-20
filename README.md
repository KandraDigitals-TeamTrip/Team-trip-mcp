# teamtrip-mcp

An MCP server that lets an AI assistant fill in TeamTrip dashboard forms:
read the master lists, build a package from a folder of shoot photos, and
leave it as a draft for a person to review.

It runs **on your own machine**, over stdio, launched by whichever AI client
you point at it. It is never deployed.

## What it can and cannot do

It talks to the same API the dashboard talks to, so every validation rule,
the User log and the cache all behave exactly as they do when a person fills
the form in by hand.

**It cannot publish.** The server forces any incomplete package to stay a
hidden draft, and nothing here flips a package onto the website. A person
makes that call in the dashboard.

## Setup

In the dashboard, open **AI Assistant** in the sidebar, name the machine, and
hit **Create key**. The page shows the key once and gives you the exact config
block with the key already in it. Copy that into your assistant and restart it.

That is the whole setup. Nothing to install and no files to edit — `npx`
fetches the server the first time your assistant starts it.

### Settings

| setting | required | what it is |
| --- | --- | --- |
| `TEAMTRIP_API_KEY` | yes | from the dashboard's AI Assistant page |
| `TEAMTRIP_API_URL` | no | defaults to the live API |
| `TEAMTRIP_IMAGE_ROOTS` | no | `:`-separated folders to pin reading to |

### About the key

It belongs to you. Everything it does is logged against your account, so
whoever created the draft is visible in User logs. Revoke it from the same
page and whatever is holding it stops working immediately — no one else is
affected, which was not true of the session token this replaces.

### About the folders

Left unset, the server will read whatever folder is named in a request. That
is usually what you want on your own machine: point your assistant at any
shoot folder and it works.

It will never read somewhere secrets live — `~/.ssh`, `~/.aws`, keychains,
browser profiles, or any dotfile folder — regardless. But with no roots set
the protection stops there, so on a shared or company laptop set
`TEAMTRIP_IMAGE_ROOTS` to the folders that actually hold photos. This server
can put what it reads on a public CDN, which is the reason to care.

## Connecting it

Paste what the dashboard gives you:

```json
{
  "mcpServers": {
    "teamtrip": {
      "command": "npx",
      "args": ["-y", "@teamtrip/mcp"],
      "env": { "TEAMTRIP_API_KEY": "tt_live_..." }
    }
  }
}
```

Where it goes:

- **Claude Desktop** — Settings → Developer → Edit Config
- **Claude Code** — `claude mcp add teamtrip --env TEAMTRIP_API_KEY=... -- npx -y @teamtrip/mcp`
- **ChatGPT desktop** — Settings → MCP servers, as a local (stdio) server

ChatGPT on the **web** cannot be used. It only reaches servers over the
internet, and this one has to run on the machine the photos are on. The
desktop app can run local servers, but that path is newer and less tested
than Claude's.

## Tools

| tool | what it does |
| --- | --- |
| `whoami` | checks the API is reachable and the token works |
| `list_segments` | the segments, with the id a package must store |
| `list_event_types` | the event types, with their ids |
| `item_suggestions` | inclusion lines used elsewhere, so wording and units match |
| `list_image_folders` | which folders are readable, and the shoots in them |
| `list_local_images` | the images in a shoot, with size and dimensions — text only |
| `preview_local_images` | small previews, to actually look at them before choosing |
| `upload_image` | crops to a slot, compresses to WebP, uploads, returns the URL |
| `validate_package` | checks a draft against the limits without saving |
| `create_package_draft` | creates a package, always hidden |
| `update_package` | changes fields on one |
| `get_package` / `list_packages` | read what exists |

### Properties — the pages under `/stays`

| tool | what it does |
| --- | --- |
| `list_property_types` | the types, with ids |
| `list_amenities` | the amenity names a property may use |
| `list_locations` | every city, with its city, state and country ids |
| `list_outing_pages` | the destinations a property can be filed under |
| `validate_property` | checks a draft and every id against the real lists |
| `create_property_draft` | creates a property, always hidden |
| `update_property` | changes fields on one |
| `get_property` / `list_properties` | read what exists |

### Outing destinations — the pages under `/outing`

| tool | what it does |
| --- | --- |
| `validate_outing_page` | checks a draft, the ids, and that the slug is free |
| `create_outing_draft` | creates a destination, always hidden |
| `update_outing_page` | changes fields on one |
| `get_outing_page` | read one |

### Blog articles

| tool | what it does |
| --- | --- |
| `list_blog_authors` | who an article can be credited to, with ids |
| `list_blog_categories` | what it can be filed under, with ids |
| `list_articles` | existing articles, for house style and free slugs |
| `validate_article` | checks a draft, the author and category ids, the slug |
| `create_article_draft` | creates an article, always hidden |
| `update_article` | changes fields on one |
| `get_article` | read one by slug |

### Team building games — the pages under `/entertainment`

| tool | what it does |
| --- | --- |
| `list_games` | the games pages, hidden ones included |
| `validate_game` | checks a draft and that the slug is free |
| `create_game_draft` | creates a games page, always hidden |
| `update_game` | changes fields on one |
| `get_game` | read one |

Three resources carry the rules, so the model reads them rather than
discovering them by failing validation repeatedly:
`teamtrip://field-limits` for packages, `teamtrip://property-fields`, and
`teamtrip://page-fields` for outing destinations and articles.

### What the newer tools guard against

Packages are validated by the server, so those tools can hand its verdict
back. Properties, outing destinations and articles are not — `POST` stores
whatever it is given — so the `validate_*` tools are the only checks that
exist for them, and three things are worth knowing:

- **Ids, not names.** Creating a property or a destination also writes it into
  the lists it belongs to, including one nested inside the location document.
  A wrong city id does not mislabel the page, it files it under the wrong
  city. Hence a lookup tool for every reference, and a check that country,
  state and city agree with each other.
- **Slugs are mostly *not* unique, however they look.** `Properties.js`,
  `Outing.js` and `Entertainment.js` each declare a unique index on
  `page_slug` through an `indexes: []` schema option that Mongoose does not
  support and silently ignores, so no constraint reaches the database. A
  duplicate is stored rather than refused, and the public page then serves
  whichever document the query reaches first, with nothing reported anywhere.
  The validators check against the live list because nothing else does. Blog
  article slugs are the one real exception — that index is declared inline and
  works, so a duplicate there does fail the save.
- **Articles and games copy are prose.** A model writing about a venue or an
  activity it has never seen produces fluent invention, and nothing downstream
  catches it. `create_article_draft` and `create_game_draft` return that
  warning with every draft.

### Image slots

`upload_image` takes a `slot`, which fixes the shape so the browser never has
to crop at display time:

| slot | output | budget |
| --- | --- | --- |
| `thumbnail` | 1200×900, 4:3 | 500 KB |
| `gallery` | 1600×1067, 3:2 | 800 KB |
| `line_photo` | 800×800, 1:1 | 300 KB |
| `property_card` | 1000×900, 10:9 | 400 KB |
| `property_banner` | 1200×1000, 6:5 | 500 KB |
| `property_suitable` | 800×400, 2:1 | 250 KB |
| `outing_banner` | 1600×900, 16:9 | 600 KB |
| `outing_tile` | 800×600, 4:3 | 300 KB |
| `blog_banner` | 1200×675, 16:9 | 400 KB |
| `game_social` | 1200×675, 16:9 | 400 KB |
| `game_gallery` | 1200×1000, 6:5 | 500 KB |
| `game_tile` | 800×600, 4:3 | 300 KB |
| `game_icon` | 200×200, 1:1 | 60 KB |

Everything is converted to WebP and compressed down in steps until it fits its
budget. Crops default to the centre; pass `position` for `top`, `attention` and
so on. If an image had to be heavily cropped or enlarged, the result says so.

### Why previews and uploads are separate

Full-size photographs must never reach the model: one 800 KB gallery image is
on the order of 300,000 tokens as base64, and a package takes up to twelve. So
the model looks at 200px previews (about 1 KB each), names the paths it wants,
and the originals are read from disk and sent to the API from inside this
server, where they cost nothing to handle.

## Tests

```sh
npm test
```

52 checks across three suites, all driving the server as a real MCP client
over stdio rather than calling its functions directly.

- `test/sandbox.mjs` — the path sandbox alone: traversal, symlinks pointing
  out of a root, sibling folders sharing a name prefix.
- `test/full.mjs` — every tool against a stub API. The stub is a real HTTP
  server that parses a real multipart body, so a malformed upload fails there
  exactly as it would in production, but nothing reaches the CDN or the
  database. It also asserts the things that must never happen: that create
  forces `is_hidden`, that update strips an explicit attempt to publish.
- `test/smoke.mjs` — the read path against a running API, reading `.env`.
  Point it at a local server, not production.

What the suite deliberately does not do is upload to the real bucket. That
needs one considered run against a real API, which is not something a test
should do on its own.

## It cannot publish

Worth stating twice, because it is the property the whole design rests on.
`create_package_draft` forces `is_hidden`, `update_package` strips any attempt
to set it, there is no tool named for publishing, and the server refuses to put
an incomplete package on the website regardless. A person reviews the draft in
the dashboard and switches it on.

## Requires

A server with the `data` field on the gallery upload response (added alongside
this). Without it an upload succeeds but returns no URL, and `upload_image`
fails rather than guessing which rows were its own.
