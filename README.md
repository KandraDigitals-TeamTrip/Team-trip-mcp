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

```sh
npm install
cp .env.example .env
```

Then fill in `.env`:

| setting | what it is |
| --- | --- |
| `TEAMTRIP_API_URL` | the API the dashboard uses |
| `TEAMTRIP_TOKEN` | **your own** dashboard token — see below |
| `TEAMTRIP_IMAGE_ROOTS` | `:`-separated folders it may read images from |

### The token

Use your own account's token, not a shared one. Every upload and every draft
is logged against whoever it belongs to, so a shared token would make the
User log useless and leave you no way to cut off one machine.

Sign in to the dashboard, then in the browser console:

```js
sessionStorage.getItem('auth-token')
```

These tokens **do not expire**. That makes setup easy and a leak permanent —
the only way to invalidate one is to rotate `Secret_Key` on the server, which
signs everybody out. Treat `.env` accordingly; it is gitignored.

### The image roots

This is the server's sandbox, not a convenience setting. It runs with your
credentials and can push what it reads to a public CDN, so it will only ever
read inside the folders you list here — `..`, symlinks out, and sibling
folders with similar names are all refused.

Keep it to folders that actually hold shoot photos. Pointing it at your home
directory would let a vague prompt reach a Downloads folder or a messaging
app's media cache and publish what it finds.

## Connecting it

In your client's MCP config:

```json
{
  "mcpServers": {
    "teamtrip": {
      "command": "node",
      "args": ["/path/to/Team-trip-mcp/src/index.js"],
      "env": {
        "TEAMTRIP_API_URL": "https://api.example.com",
        "TEAMTRIP_TOKEN": "...",
        "TEAMTRIP_IMAGE_ROOTS": "/Users/you/Pictures/TeamTrip"
      }
    }
  }
}
```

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

Plus `teamtrip://field-limits` as a resource — every limit a package field
must satisfy, so the model reads the rules rather than discovering them by
failing validation repeatedly.

### Image slots

`upload_image` takes a `slot`, which fixes the shape so the browser never has
to crop at display time:

| slot | output | budget |
| --- | --- | --- |
| `thumbnail` | 1200×900, 4:3 | 500 KB |
| `gallery` | 1600×1067, 3:2 | 800 KB |
| `line_photo` | 800×800, 1:1 | 300 KB |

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
