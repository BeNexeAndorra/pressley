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
- **BeNexe Pressley Pro** licences are issued by staff here; WordPress sites activate
  and check them, and get Pro updates, through the licence API (see
  *Licences* and *Pro releases and updates*).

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
| `npm run seed -- --staff you@ne-xe.com --name "Your name"` | Create (or promote) a staff user and print a sign-in URL. This is how the first staff account is made. |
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
| `PORTAL_DOWNLOAD_SECRET` | empty | HMAC secret for the BeNexe Pressley Pro download links (update checks, licence emails). Without it, outside production, `download_url` is empty. |
| `CONTACT_WHATSAPP` | empty | Shown in "You can also ask by". Empty hides the row. |
| `CONTACT_EMAIL` | empty | Same. |
| `DEFAULT_LOCALE` | `ca` | `en`, `ca`, `es` or `fr`. |
| `TIME_ZONE` | `Europe/Andorra` | Optional. Decides what "today" and "this month" mean. |
| `PAYMENT_IBAN` | empty | Bank account shown on BeNexe Pressley Pro orders. Empty turns bank transfer off. |
| `PAYMENT_HOLDER` | empty | Account holder shown next to the IBAN. |
| `PAYMENT_PAYPAL` | empty | PayPal email or `https://paypal.me/<name>` link. Empty turns PayPal off. With both payment settings empty, `/buy` says orders are closed. |
| `ORDERS_EMAIL` | `CONTACT_EMAIL` | Who is emailed about each new order (with a link to manage it). |
| `LIFETIME_LIMIT` | `100` | Founder (lifetime) licences on sale; `0` hides them. |
| `SELLER_NAME`, `SELLER_TAX_ID`, `SELLER_ADDRESS` | empty | Who sells Pro, shown on the order form, order page and order email. |
| `TERMS_URL`, `PRIVACY_URL` | empty | Conditions of sale and privacy policy: one https URL, or `ca=…,es=…,en=…,fr=…`. |
| `TERMS_VERSION` | `2026-12-05` | Stored with each order the customer accepts. Change it when the conditions change. |

In production the server refuses to start unless the three secrets are set, at
least 32 characters long and different from each other, and `BASE_URL`, `SMTP_URL`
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

## Licences

BeNexe Pressley Pro is a paid add-on for the WordPress plugin. Nexe staff issue the
licences here by hand once the customer has been invoiced; WordPress sites
running BeNexe Pressley Pro activate and check them through a small public JSON API.
Customers can also order one themselves (see *Orders* below). `issueLicense()`
in `src/licenses.js` creates a licence and writes the audit row, and
`sendLicenseEmail()` sends the key; orders and any future payment webhook use
the same two functions.

### Orders (`/buy`)

1. The visitor opens `/buy` (links may carry `?plan=studio&term=year&lang=ca`),
   picks a yearly or founder (lifetime) licence and bank transfer or PayPal,
   and leaves name, email, country and, for the invoice, company and tax ID.
2. The portal stores the order with a reference such as `PRS-7K3M9Q` and shows
   a private page (`/buy/order/<token>`) with the amount, the IBAN or PayPal
   address and the reference to put in the payment concept. The customer gets
   the same by email; `ORDERS_EMAIL` gets a notice with a button to the order.
3. When the money arrives, staff open **Staff → Orders**, check the reference
   and press **Payment received**: the licence is issued (one year from today,
   or no expiry for a founder licence) and the key is emailed. The order can
   also be cancelled. Both actions only work on a pending order.

Before ordering, the customer ticks two boxes that are never pre-ticked: the
conditions of sale and privacy policy, and the immediate delivery of the key
(which ends the consumer's 14-day right of withdrawal once the key is sent).
The order stores when they accepted, which version of the conditions, and the
delivery consent. The form also shows the first layer of data protection
information and who sells; the button says the order carries an obligation to pay.

Yearly prices come from `LICENSE_PLANS`; founder prices from
`LIFETIME_PRICES_EUR` in `src/orders.js`. Founder licences disappear from the
form once `LIFETIME_LIMIT` of them have been paid. Limits: 5 orders per address
per hour and 3 per email per day; a hidden field catches simple bots.

### Plans

The plan table lives in `src/licenses.js` (`LICENSE_PLANS`) and nowhere else.
Prices are shown to staff only; nothing is charged.

| Plan | Id | Active sites | Price (display only) |
|------|----|--------------|----------------------|
| Solo | `solo` | 5 | €5.90 / month or €49 / year |
| Studio | `studio` | 25 | €12.90 / month or €119 / year |
| Agency | `agency` | 100 | €24.90 / month or €249 / year |
| Agency 200 | `agency200` | 200 | €34.90 / month or €349 / year |

Plan ids are stored with each licence; the database does not restrict them,
so limits, names and prices can change in that one table. Rename an id only
together with a migration.

### Keys

`PRSLY-XXXX-XXXX-XXXX-XXXX`: 80 random bits in Crockford base32 (no I, L, O
or U), nothing derived from the customer. The database keeps only the SHA-256
of the key and its last four characters. Keys are normalised before hashing:
spaces and hyphens are ignored, letters are upper-cased, and the look-alikes
Crockford allows are mapped (`O` → `0`, `I`/`L` → `1`), so a key typed by hand
still works.

Because only the hash is stored, a key cannot be sent again. Staff use
**Regenerate key** instead: the old key stops working at once (sites already
active keep their seat and simply use the new key from then on).

### Staff flow

**Licences** in the staff navigation (`/staff/licenses`):

- **List.** Search by name, email or the last four characters of the key;
  filter by plan and by status (*active*, *expired*, *revoked*). Each row shows
  sites in use / limit and the expiry date.
- **New licence.** Plan, customer name and email, email language, expiry
  (default: a year from today; or *never expires*), internal note, and
  *Email the key to the customer* (ticked by default). After saving, the key is
  shown **once** on the licence page. It is never stored: it is held in memory
  for that one page view (10 minutes at most, only for the staff member who
  created it), so reloading the page does not show it again.
- **Licence page.** Customer details (full email), plan, sites in use, expiry,
  the last four characters of the key, and the sites using it (address, site
  name, WordPress and Pressley versions, last seen) with **Free this site** to
  release a seat. Actions: renew or extend (new expiry date, or no expiry),
  change plan (sites already active stay active after a downgrade; new ones
  need a free seat), revoke / reactivate, regenerate the key (shown once,
  optionally emailed), edit the customer details, and **Get a download link**
  (see *Pro releases and updates*).

Every action is a POST with a CSRF token, answers with a redirect, and writes
an audit row (`license.create`, `license.email`, `license.expiry`,
`license.plan`, `license.status`, `license.customer`,
`license.regenerate_key`, `license.deactivate`, `license.download_link`). The
key never appears in the audit trail or in the logs.

**The licence email** goes out in the language chosen for the licence. It
holds the plan and its site limit, the expiry date, who the licence belongs
to (name and full email), the key in a monospace box, the activation steps
(*WordPress → BeNexe Pressley → Pro → Licence → paste the key → Activate*), and a
**Download BeNexe Pressley Pro** button: a signed link to the current release, valid
7 days (or `https://www.ne-xe.com` when no release has been published yet).

### API for WordPress sites

JSON in, JSON out, no cookies and no signature: the licence key is the
credential, so call it over https only. Errors have the same shape as the rest
of the API (`{ "error": { "code", "message" } }`); some also carry the
`license` object. Bodies are limited to 8 KB, and each address may make 30
licence calls a minute (`429 rate_limited` with `Retry-After`).

The `license` object:

```json
{
  "plan": "studio",
  "plan_name": "Studio",
  "status": "active",
  "expires_at": "2027-11-25",
  "sites_limit": 25,
  "sites_used": 3,
  "licensee": "Marta Vila",
  "licensee_email": "m***@client.com"
}
```

- `status` is `active`, `expired` or `revoked`. A licence is *expired* once
  `expires_at` (its last valid day) is before today in `TIME_ZONE`;
  `expires_at` is `null` when it never expires. Revoked wins over expired.
- `licensee` is the customer name (`""` when not set); `licensee_email` is the
  customer email masked to its first character and domain. The full address
  is only shown to staff and in the licence email.

#### `POST /api/v1/licenses/activate`

```json
{ "key": "PRSLY-AB12-CD34-EF56-GH78", "site_url": "https://www.client.com", "site_name": "Client", "wp_version": "6.7.1", "plugin_version": "1.2.0" }
```

`site_url` is required (http or https); it is stored as origin + path with no
trailing slash, query or fragment. The other fields are optional strings.

`200 { "license": { ... }, "instance_id": "<32 hex characters>" }`. Keep the
`instance_id`: `check`, `deactivate` and the update check need it. Activating
the same `site_url` again returns the same `instance_id` and does not use
another seat.

#### `POST /api/v1/licenses/check`

`{ "key": "...", "instance_id": "..." }` (optionally `wp_version` and
`plugin_version`, which are recorded). Answers
`200 { "license": { ... }, "instance_id": "..." }` whatever the status:
the site reads `license.status` to decide whether Pro features stay on. Records
the time as *last seen*.

#### `POST /api/v1/licenses/deactivate`

`{ "key": "...", "instance_id": "..." }` → `200 { "ok": true }`. The seat is
free at once.

#### Errors

| Status | `code` | When |
|--------|--------|------|
| 400 | `invalid_request` | Not a JSON object, a missing or malformed field (the message names it), or a key that cannot be a Pressley key. |
| 403 | `license_revoked` | activate: the licence has been revoked. Carries `license`. |
| 403 | `license_expired` | activate: the licence has expired. Carries `license`. |
| 404 | `license_not_found` | No licence has that key (unknown and replaced keys look the same). |
| 404 | `activation_not_found` | check / deactivate / update check: the `instance_id` is not an active site of this licence. |
| 409 | `site_limit_reached` | activate: every seat is in use. Carries `license`. |
| 413 | `payload_too_large` | Body over 8 KB. |
| 429 | `rate_limited` | More than 30 licence calls a minute from one address. |

## Pro releases and updates

BeNexe Pressley Pro is not on WordPress.org: the portal keeps the plugin zip and
hands it only to licensed sites, through links signed with
`PORTAL_DOWNLOAD_SECRET`.

### Publishing a release

**Releases** in the staff navigation (`/staff/releases`): upload
`pressley-pro-<version>.zip` (up to 25 MB) with a changelog, and tick *Offer
this release to licensed sites now* to make it the current release. The portal
checks the file itself:

- it must be a zip (read with a small built-in reader, `src/zip.js`; no ZIP64
  or encryption), with every file inside a `pressley-pro/` folder, so
  WordPress installs it in the right place;
- `Version`, `Requires at least`, `Tested up to` and `Requires PHP` are read
  from the header of `pressley-pro/pressley-pro.php`; a missing or malformed
  `Version` is refused;
- a version can be published once.

The file is stored as `DATA_DIR/releases/pressley-pro-<version>.zip`, outside
`public/`. Exactly one release is current; any older one can be made current
again from the list (to roll back).

From a deploy script, the same thing on the command line:

```sh
node --env-file=.env scripts/release.js dist/pressley-pro-1.2.0.zip --changelog="- Faster saves" [--json]
node --env-file=.env scripts/release.js dist/pressley-pro-1.2.0.zip --changelog-file CHANGELOG.txt --not-current
```

(Write `--changelog="..."` with `=` when the text starts with `-`.) It exits
non-zero with the reason when the zip is refused.

In the changelog, `= 1.2.0 =` or `## 1.2.0` lines become headings and lines
starting with `- ` or `* ` a list; it is escaped and sent to WordPress as
`changelog_html`.

### `POST /api/v1/updates/check`

```json
{ "key": "PRSLY-...", "instance_id": "<from activate>", "slug": "pressley-pro", "version": "1.1.0" }
```

`version` is the installed version (recorded on the site's activation).

```json
{
  "version": "1.2.0",
  "requires": "6.4",
  "requires_php": "8.1",
  "tested": "6.7",
  "last_updated": "2026-11-25T11:00:00.000Z",
  "changelog_html": "<h4>1.2.0</h4>\n<ul><li>Faster saves</li></ul>",
  "download_url": "https://portal.example.com/download/pressley-pro/1.2.0.zip?exp=1795000000&sig=…"
}
```

The answer always describes the current release; the plugin compares
versions. `download_url` is valid for one hour, and is `""` when the licence
is expired or revoked (the site still learns that an update exists). Errors as
for `check` (`license_not_found`, `activation_not_found`, `invalid_request`,
`rate_limited`), plus `404 no_release` before anything has been published.
Same 8 KB body limit and 30 calls a minute.

### `GET /download/pressley-pro/<version>.zip?exp=…&sig=…`

`sig = HMAC-SHA256(PORTAL_DOWNLOAD_SECRET, "pressley-pro/<version>.zip:<exp>")`,
hex, with `exp` in Unix seconds. A valid, unexpired link streams the file as
`application/zip` with `Content-Disposition: attachment;
filename="pressley-pro.zip"`; otherwise `403 link_invalid` or
`403 link_expired` (JSON errors), or `404` for an unknown version. No cookies.

Links handed to customers last 7 days: the one in the licence email, and the
one staff get from **Get a download link** on a licence page (a fresh link
each time, with a *Copy the link* button). Anyone holding a link can download
until it expires; rotating `PORTAL_DOWNLOAD_SECRET` invalidates every link
already handed out.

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
- **Licences and downloads.** Licence keys are stored as SHA-256 hashes only
  and never logged; the licence API is limited per address and to 8 KB
  bodies. Release zips live outside `public/` and are served only through
  HMAC-signed, expiring links (compared in constant time).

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
- **Back up `DATA_DIR`**: it holds everything (database, uploads and Pro releases). For a
  consistent copy of a live database use `sqlite3 data/portal.sqlite ".backup
  backup.sqlite"` or stop the service; copy `uploads/` alongside. Test a
  restore.
- Migrations run at start (`src/db.js`, `PRAGMA user_version`). Append new
  migrations; never edit one that has shipped.
- `SIGTERM` and `SIGINT` shut down cleanly. `GET /healthz` is the health check.
- Example unit: `ExecStart=/usr/bin/node /srv/pressley/apps/portal/src/server.js`
  with the variables in an `EnvironmentFile` readable only by the service user.
- Updating: `scripts/deploy.sh` (run on the server, from the clone) pulls the
  repository, installs dependencies and restarts the service; migrations run
  on start.
- The portal has its own `package-lock.json`: install it from this folder with
  `npm ci --omit=dev --workspaces=false`.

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
src/routes/          auth.js · client.js · staff.js · api.js · licenses.js · orders.js · releases.js
src/views/           layout.js · dashboard.js · report.js · staff.js · pages.js · licenses.js · orders.js · releases.js
src/licenses.js      licence plans, keys, activation rules, licence email
src/orders.js        Pro orders: offers, references, payment instructions, mark paid
src/releases.js      Pro releases: zip checks, storage, signed download links
src/zip.js           minimal zip reader (central directory + inflate)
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
scripts/             seed.js · copy-fonts.js · release.js
test/                node --test suites
```

## Intentionally not included

- **Billing and invoicing.** Plans are assigned by Nexe; usage over the quota
  is displayed, not charged or blocked. BeNexe Pressley Pro orders record what the
  customer owes; checking the bank or PayPal and sending the invoice is done
  by hand.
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
