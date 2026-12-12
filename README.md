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
| `item_suggestions` | inclusion lines already used elsewhere, so wording and units match |

Plus `teamtrip://field-limits` as a resource — every limit a package field
must satisfy, so the model reads the rules rather than discovering them by
failing validation repeatedly.

## Tests

```sh
npm test
```

`test/sandbox.mjs` covers the path sandbox on its own — traversal, symlinks
out, prefix-sibling folders. `test/smoke.mjs` spawns the server as a real MCP
client and exercises every tool against a running API, including that a bad
call returns an error rather than tearing down the connection.

The smoke test needs an API at `TEAMTRIP_API_URL` and reads `.env`. Point it
at a local server, not production.

## Status

Step 1 of 3. Still to come: the image tools (`list_local_images`,
`preview_local_images`, `upload_image`) and the package tools
(`validate_package`, `create_package_draft`, `update_package`).
