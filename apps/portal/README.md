# pressley-portal

The request portal for Pressley, the WordPress maintenance service by Nexe.

- **Clients** sign in with a link sent by email and see their open and done
  requests, how much of their plan they have used this month, and a monthly
  report they can print or save as PDF. They can ask for a change right there,
  with up to three attachments.
- **Nexe staff** work one queue for every site: set the status, write what was
  done and how long it took, move a misrouted request to another site, create
  sites and give people access.
- **Machines** talk to it over a small signed JSON API: the n8n workflow posts
  requests that arrive by email, WhatsApp or a form; the MCP server posts every
  change it makes (and every undo), which feeds the plan usage and the report.

It is a plain Node application: `node:http`, the built-in `node:sqlite`,
server-rendered HTML, one stylesheet, a dozen lines of optional JavaScript.
No build step. The only runtime dependency is `nodemailer`.

Proprietary (Nexe). See `LICENSE.md` at the repository root. The bundled fonts
are under the SIL Open Font License (`public/fonts/OFL.txt`).

## Quick start

Requires Node 22.13 or newer.

```sh
cd apps/portal
npm install
cp .env.example .env          # optional; the defaults work for local use
npm run seed -- --demo        # demo site + one-time sign-in URLs
npm start                     # http://127.0.0.1:8787
```

`npm run seed -- --demo` creates the site from the approved mockup (Restaurant
El Roure, key `el-roure`, plan Pro, five requests, a few change events), the
client `anna@example.com` and the staff user `staff@example.com`, and prints a
one-time sign-in URL for each. Open a URL and press **Sign in**. Add `--json`
for machine-readable output:

```sh
npm run seed --silent -- --demo --json
# { "baseUrl": "...", "links": [ { "role": "client", "email": "...", "url": "..." }, ... ] }
```

A script can sign in deterministically: load the URL, click
`#confirm-sign-in`, wait for the navigation. The URLs are single use and expire
after 15 minutes, like every sign-in link. Running the demo seed again resets
the demo site.

Other commands:

| Command | What it does |
|---------|--------------|
| `npm run dev` | Start with `node --watch`. |
| `npm test` | Run the test suite (`node --test`, loopback only, no network). |
| `npm run seed -- --staff you@nexe.ad --name "Your name"` | Create (or promote) a staff user and print a sign-in URL. This is how the first staff account is made. |
| `npm run fonts` | Re-copy the woff2 files and `OFL.txt` from the `@fontsource` dev dependencies into `public/fonts/` (only needed when upgrading the fonts). |

Without `SMTP_URL`, outside production, sign-in emails are printed to stdout
instead of being sent, so you can copy the link from the terminal.

## Configuration

Everything comes from environment variables. `npm start`, `npm run dev` and
`npm run seed` also read `.env` when it exists (`node --env-file-if-exists`).
`.env.example` documents every variable.

| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` | Keep loopback and put a reverse proxy in front. |
| `BASE_URL` | `http://HOST:PORT` | Public origin, no path. Used in sign-in links. An `https` origin turns on `Secure` + `__Host-` cookies and HSTS. Required in production. |
| `DATA_DIR` | `./data` | `portal.sqlite` (plus WAL files) and `uploads/`. |
| `NODE_ENV` | `development` | `production` enforces the rules below. |
| `TRUST_PROXY` | `0` | `1` = take the client address from the last entry of `X-Forwarded-For`. Only set it behind a proxy you control. |
| `SMTP_URL` | empty | `smtp://` or `smtps://` URL for nodemailer. Required in production. |
| `MAIL_FROM` | `Pressley <no-reply@localhost>` | Required in production. |
| `PORTAL_INTAKE_SECRET` | empty | HMAC secret for `POST /api/v1/intake` (shared with n8n). |
| `PORTAL_EVENTS_SECRET` | empty | HMAC secret for `POST /api/v1/events` (shared with the MCP server). |
| `CONTACT_WHATSAPP` | empty | Shown in "You can also ask by". Empty hides the row. |
| `CONTACT_EMAIL` | empty | Same. |
| `DEFAULT_LOCALE` | `ca` | `en`, `ca`, `es` or `fr`. |
| `TIME_ZONE` | `Europe/Andorra` | Optional. Decides what "today" and "this month" mean. |

In production the server refuses to start unless both secrets are set, at least
32 characters long and different from each other, and `BASE_URL`, `SMTP_URL`
and `MAIL_FROM` are set. Outside production a missing secret is a warning and
the endpoint that needs it answers `503 not_configured`. Generate secrets with
`openssl rand -hex 32`.

## Plans and usage

The plan table lives in `src/plans.js` and nowhere else.

| Plan | Included each calendar month | Reply |
|------|------------------------------|-------|
| Basic | 3 changes | within 48 h |
| Pro | 10 changes | within 24 h |
| Business | up to 4 hours of work | same day |

For Basic and Pro, *used* = requests marked done this month + changes reported
this month with channel `assistant` and status `applied` that are not linked to
a request (a linked change is already counted through its request). For
Business, *used* = the minutes staff recorded on requests marked done this
month. Months are calendar months in `TIME_ZONE`. Going over the quota is
shown, never blocked: billing is not part of this application.

## Machine API

JSON in, JSON out, no cookies. Every failure has the same shape:

```json
{ "error": { "code": "signature_invalid", "message": "The signature does not match the request body." } }
```

### Signing

Every call carries

```
X-Pressley-Signature: t=<unix seconds>,v1=<hex>
```

where `v1 = HMAC-SHA256(secret, t + "." + rawBody)`, hex encoded, computed over
the exact bytes of the body. The server rejects the call when `t` is more than
300 seconds from its own clock, compares in constant time, and never reads more
than 64 KB. The n8n workflow and the MCP server implement the same scheme; do
not change it on one side only.

Node (`sign(secret, body, t)` is exported by `src/signature.js`; the tests use it):

```js
import { sign } from './src/signature.js';

const body = JSON.stringify({ site: 'el-roure', channel: 'email', from: 'anna@example.com', text: 'Change the phone number' });
await fetch('https://portal.example.com/api/v1/intake', {
	method: 'POST',
	headers: { 'Content-Type': 'application/json', 'X-Pressley-Signature': sign(process.env.PORTAL_INTAKE_SECRET, body) },
	body, // send the same string that was signed
});
```

Without the helper it is three lines:

```js
import { createHmac } from 'node:crypto';
const t = Math.floor(Date.now() / 1000);
const header = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
```

curl + openssl:

```sh
BODY='{"site":"el-roure","channel":"email","from":"anna@example.com","text":"Change the phone number","external_id":"msg-0001"}'
T=$(date +%s)
V1=$(printf '%s' "$T.$BODY" | openssl dgst -sha256 -hmac "$PORTAL_INTAKE_SECRET" | sed 's/^.*= *//')
curl -sS https://portal.example.com/api/v1/intake \
  -H 'Content-Type: application/json' \
  -H "X-Pressley-Signature: t=$T,v1=$V1" \
  --data-binary "$BODY"
```

Test vector: secret `pressley-test-secret-0123456789abcdef`, `t = 1795000000`,
body `{"ping":true}` gives
`v1=21f41aefeb2ce5659507d04b762630aed28d8376580457bbe7a75481eb35087e`.

### `POST /api/v1/intake` (secret: `PORTAL_INTAKE_SECRET`)

```json
{
  "site": "el-roure",
  "channel": "email",
  "from": "anna@example.com",
  "text": "Change the phone number on the contact page",
  "external_id": "msg-0001"
}
```

| Field | |
|-------|--|
| `site` | Site key (the stable slug staff chose when creating the site). |
| `channel` | `email`, `whatsapp` or `form`. |
| `from` | Sender as text (address, phone number, name). Optional, up to 200 characters. |
| `text` | The request. Required, up to 20,000 characters. |
| `external_id` | Optional idempotency key, unique per site, up to 200 characters (for example the message id). |

`201 { "id": 42, "status": "received" }` when a request was created.
A repeated `external_id` for the same site creates nothing and answers
`200 { "id": 42, "status": "<current status>", "duplicate": true }`.

### `POST /api/v1/events` (secret: `PORTAL_EVENTS_SECRET`)

```json
{
  "type": "change.applied",
  "site": "el-roure",
  "change": {
    "id": "chg_01HZX",
    "tool": "pages_update",
    "area": "Pages",
    "summary": "Lunch menu price: 15 € → 16 €",
    "object_title": "Menu",
    "client": "Claude Desktop",
    "channel": "assistant",
    "requested_by": "Anna",
    "request_id": 42,
    "at": "2026-11-25T09:40:00Z"
  }
}
```

`type` is `change.applied` or `change.undone`. The change is upserted by
(`site`, `change.id`): the first event creates the row (`201`), later events
update it (`200`). `change.undone` sets the status to `undone`; a later
`change.applied` sets it back ("apply again").

- `change.id` is required. `change.channel` (`assistant`, `email`, `whatsapp`,
  `form`, `portal`) is required the first time a change is reported; after
  that an event may carry only the `id`.
- Text fields are optional and cut to a maximum length (`tool`, `area`,
  `client` 100; `requested_by` 200; `object_title` 300; `summary` 500).
- `at` is ISO 8601; it defaults to the time of the call. An undo keeps the
  original `at`, so the change stays in the month it was made.
- `request_id` is an optional portal request id. It is only honoured when that
  request belongs to the same site; otherwise the change is stored unlinked and
  the response carries a `warnings` array.

Response: `{ "id": "chg_01HZX", "status": "applied", "request_id": 42 }`.

### `GET /healthz`

`200 { "ok": true }`. No authentication, no details, not rate limited.

### Error codes

| Status | `code` | When |
|--------|--------|------|
| 400 | `invalid_json` | Body is not a UTF-8 JSON object. |
| 401 | `signature_missing`, `signature_malformed`, `signature_invalid`, `signature_expired` | Header absent, unparseable, wrong, or `t` outside ±300 s. |
| 404 | `unknown_site`, `not_found` | No site with that key; no such endpoint. |
| 405 | `method_not_allowed` | With an `Allow` header. |
| 413 | `payload_too_large` | Body over 64 KB. |
| 422 | `validation_failed` | The message names the field. |
| 429 | `rate_limited` | More than 120 calls a minute from one address; see `Retry-After`. |
| 503 | `not_configured` | The secret for this endpoint is not set (never in production). |

## Security notes

- **Sign-in.** Magic links only. The token is 32 random bytes; the database
  keeps its SHA-256 hash. Single use (one atomic `UPDATE`), 15 minutes. The
  form always answers "If that address is registered, we've sent a link", the
  email is sent in the background so timing does not give the answer away, and
  requests are limited per address and per email. Opening the link shows a
  confirmation page and signing in is a POST: mail scanners and link previews
  that fetch URLs cannot use the link up.
- **Sessions.** Random id, stored hashed; cookie is `HttpOnly`,
  `SameSite=Lax`, `Secure` with the `__Host-` prefix when `BASE_URL` is https.
  30-day sliding expiry, a new session at every sign-in, POST-only sign-out.
- **CSRF.** Every state-changing form carries a token derived from the
  session's CSRF secret (HMAC, compared in constant time). The anonymous forms
  (sign-in, language) use a pre-session cookie the same way. The check is in
  the router, so a route cannot forget it, and requests a browser marks as
  cross-site (`Sec-Fetch-Site`) are refused outright.
- **Authorisation.** Every route that takes an id or a site key resolves it
  through one rule (`canAccessSite` / `visibleSites` in `src/store.js`). A
  client asking for another site's dashboard, attachment or report gets the
  same 404 as for something that does not exist. The staff area answers 404
  to clients.
- **Output.** All HTML goes through one tagged template (`src/html.js`) that
  escapes every interpolation unless it is explicitly marked safe. There is no
  string-concatenated HTML. Stored URLs are only linked when they are http(s).
- **Headers.** `Content-Security-Policy: default-src 'none'; style-src 'self';
  img-src 'self'; font-src 'self'; script-src 'self'; form-action 'self';
  frame-ancestors 'none'; base-uri 'none'`: no inline scripts, no `style`
  attributes, nothing from a CDN (the plan meter is a `<progress>` element).
  Also `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`,
  `X-Frame-Options: DENY`, and HSTS when `BASE_URL` is https. Pages are
  `Cache-Control: no-store`.
- **SQL.** Prepared statements with bound parameters only; foreign keys on.
- **Uploads.** PNG, JPEG, WebP, GIF and PDF only, recognised by magic bytes;
  the file name and the browser's mime type are ignored. 10 MB per file, three
  files, about 30 MB per request, enforced while reading. Files are stored
  under random names in `DATA_DIR/uploads` and served only to people who may
  see the request, as downloads (`Content-Disposition: attachment`, `nosniff`,
  sandboxed CSP). The multipart parser is in `src/multipart.js`.
- **Limits.** Method allow-lists (405 with `Allow`), 64 KB for forms and API
  bodies, in-memory rate limits for sign-in, link confirmation, new requests
  and the API.
- **Proxies.** `X-Forwarded-For` is ignored unless `TRUST_PROXY=1`; the scheme
  and host always come from `BASE_URL`, never from request headers.
- **Logs.** One line per request with the path only (query strings can carry
  tokens). Tokens, cookies and signatures are never logged. The one exception
  is deliberate and limited to non-production: without `SMTP_URL` the sign-in
  email, link included, is printed to stdout.
- **Audit.** Every staff action and every sign-in writes a row to `audit`
  (who, what, when, details as JSON).

Things to know:

- The rate limiter lives in the process. Run one portal process, and add a
  limit at the reverse proxy if you want a second layer.
- A signed API call can be replayed within its 5-minute window. Intake is
  protected by `external_id` when the sender supplies one, and events are
  idempotent upserts; keep both endpoints on https.
- Attachments are checked by type, not scanned for malware.

## Deployment notes

- Run it as an unprivileged user on `127.0.0.1` and terminate TLS in a reverse
  proxy (Caddy, nginx, Traefik). Set `BASE_URL` to the public https origin and
  `TRUST_PROXY=1`, and make sure the proxy *sets* (not appends blindly to a
  client-supplied) `X-Forwarded-For`. Allow request bodies of at least 32 MB on
  `/requests`.
- One process is enough; SQLite runs in WAL mode. Do not put `DATA_DIR` on a
  network file system.
- **Back up `DATA_DIR`**: it holds everything (database and uploads). For a
  consistent copy of a live database use `sqlite3 data/portal.sqlite ".backup
  backup.sqlite"` or stop the service; copy `uploads/` alongside. Test a
  restore.
- Migrations run at start (`src/db.js`, `PRAGMA user_version`). Append new
  migrations; never edit one that has shipped.
- `SIGTERM` and `SIGINT` shut down cleanly. `GET /healthz` is the health check.
- Example unit: `ExecStart=/usr/bin/node /srv/pressley/apps/portal/src/server.js`
  with the variables in an `EnvironmentFile` readable only by the service user.
- Inside this repository the portal is an npm workspace: `npm install` at the
  root installs it too. To install only this folder, use
  `npm install --workspaces=false`.

## Languages

English is the source; Catalan, Spanish and French are complete translations
(`src/i18n/`). Catalan and Spanish address the reader as *tu*/*tú*, like the
approved mockups; French uses *vous*. The language is the user's choice (footer
switcher, stored on the account), else the language of their site, else
`Accept-Language`, else `DEFAULT_LOCALE`. Dates come from `Intl` ("Avui,
11:05", "Ahir, 17:48").

## Layout

```
src/server.js        entry point
src/app.js           router, request context, session/CSRF/limits/headers
src/routes/          auth.js · client.js · staff.js · api.js
src/views/           layout.js · dashboard.js · report.js · staff.js · pages.js
src/html.js          the escaping template helper
src/auth.js          magic links, sessions, CSRF, safe redirects
src/signature.js     sign() / verify() for the machine API
src/plans.js         plan table and quota maths
src/db.js            SQLite schema and migrations
src/store.js         shared queries and the authorisation rule
src/multipart.js     multipart/form-data parser
src/uploads.js       attachment rules (magic bytes) and storage
src/dates.js         time-zone aware dates
src/i18n/            en · ca · es · fr
public/              tokens.css (copy of brand/tokens.css) · app.css · app.js · logo.svg · fonts/
scripts/             seed.js · copy-fonts.js
test/                node --test suites
```

## Intentionally not included

- **Billing and invoicing.** Plans are assigned by Nexe; usage over the quota
  is displayed, not charged or blocked.
- **Sign-up.** There is no public registration. Staff create sites and give
  people access; staff accounts are created from the command line.
- Passwords, OAuth and two-factor sign-in. Access is by emailed link.
- Replying to clients from the portal, comments or threads on a request,
  email notifications on status changes.
- Deleting sites, users or requests, and removing someone's access, from the
  interface.
- Malware scanning of attachments, image thumbnails, PDF generation on the
  server (the report prints to PDF from the browser).
- A shared rate-limit store or multi-process clustering.
