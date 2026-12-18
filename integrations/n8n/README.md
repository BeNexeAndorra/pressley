# Pressley request intake for n8n

An importable n8n workflow (`pressley-intake.json`) that puts requests arriving
by **email**, **WhatsApp** and a **website form** into the Pressley request
portal queue, and acknowledges each one on the channel it came from. MIT licence.

```
Email Trigger (IMAP) ─▶ Normalize email ──────┐
WhatsApp Trigger ─────▶ Normalize WhatsApp ───┼─▶ Resolve site and sign ─▶ Known sender? ─┬─▶ POST /api/v1/intake ─▶ Reply by channel ─┬─▶ Email acknowledgement (SMTP)
Form webhook (POST) ──▶ Normalize form ───────┘                                            │                                          ├─▶ WhatsApp acknowledgement
                                                                                           │                                          └─▶ Form acknowledgement (HTTP 200/502)
                                                                                           └─▶ form? ─┬─▶ Refuse form (HTTP 422)
                                                                                                      └─▶ Ignore unknown sender
```

Each request becomes `{site, channel, from, text, external_id}` and is posted to
`{PRESSLEY_PORTAL_URL}/api/v1/intake` with
`X-Pressley-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`,
exactly as `apps/portal/README.md` specifies; the HTTP node sends the exact
string that was signed. `external_id` (email Message-ID, WhatsApp message id,
form submission id) makes retries idempotent on the portal side.

## Setup

1. **Import**: n8n → *Workflows → Import from file* → `pressley-intake.json`.
2. **Secrets and settings** — never type them into nodes. Create n8n
   *Variables* (Settings → Variables) or, on self-hosted n8n, environment
   variables with the same names:

   | Name | Value |
   |------|-------|
   | `PRESSLEY_PORTAL_URL` | Portal origin, e.g. `https://portal.ne-xe.com` (https; no path) |
   | `PRESSLEY_PORTAL_INTAKE_SECRET` | The portal's `PORTAL_INTAKE_SECRET` (≥ 32 characters) |
   | `PRESSLEY_SITE_MAP` | Optional JSON: sender → site key, e.g. `{"anna@elroure.example":"el-roure","@elroure.example":"el-roure","376000000":"el-roure"}` |
   | `PRESSLEY_REPLY_FROM` | Sender address for email acknowledgements |

   Variables are a paid n8n feature; the Code node falls back to `$env`, which
   self-hosted n8n allows unless `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`. The site
   map can also be edited directly in the `SITE_MAP` table at the top of the
   *Resolve site and sign* Code node (it is not secret).
3. **Self-hosted n8n**: allow the Code node to use `crypto`:
   `NODE_FUNCTION_ALLOW_BUILTIN=crypto` (on the task runners if you use them).
4. **Credentials** (the workflow references them by name; pick or create them
   in each node):
   - *Email (IMAP)* → IMAP account of the requests mailbox; *Email
     acknowledgement* → SMTP account.
   - *WhatsApp* trigger → WhatsApp OAuth (trigger) credential of your Meta app;
     *WhatsApp acknowledgement* → WhatsApp API credential. Meta must be able to
     reach your n8n webhook URL over https.
   - *Form webhook* → *Header Auth* credential (e.g. header `X-Pressley-Form-Key`
     with a long random value). Configure the same header in the form plugin's
     webhook. The webhook path is `/webhook/pressley-form`.
5. **Form fields**: the form sends JSON or urlencoded `name`, `email`,
   `message`, optionally `site` (a site key that must also appear in the site
   map) and `id` (submission id). Contact Form 7 style names (`your-email`,
   `your-message`, `your-name`) also work.
6. Activate the workflow.

## Behaviour

- **Unknown senders are not queued.** Email and WhatsApp from a sender that is
  not in the site map are dropped (*Ignore unknown sender*); a form naming an
  unknown site gets HTTP 422. This keeps spam out of the queue; add senders to
  the map as clients come on board.
- The portal answers `201` (new) or `200 … "duplicate": true` (same
  `external_id`); both are acknowledged with the request number.
- If the portal is unreachable, the form receives HTTP 502; email and WhatsApp
  get a generic acknowledgement. Check n8n's failed executions (the workflow
  keeps failed executions, not successful ones, so message texts are not stored
  needlessly).
- Message text is cut to 20,000 characters and `from` to 200, the portal's limits.

## Development

The Code node sources live in `code/`; `node build-workflow.mjs` regenerates
`pressley-intake.json` from them. The tests run the Code nodes exactly as stored
in the JSON, under Node, and check the result against the portal's own
`verify()`:

```sh
node --test integrations/n8n/test/
```

They check that the JSON parses and is wired consistently, that it holds no
secrets, that the signing reproduces the portal README test vector
(`t=1795000000`, body `{"ping":true}` → `v1=21f41aef…087e`), and that sample
email, WhatsApp (trigger and raw Cloud API payloads) and form requests become
correctly signed intake calls.

Not verified here: importing into a running n8n instance (no n8n on the build
machine). Node parameter names follow the current n8n node versions (Email
Trigger IMAP v2, WhatsApp Trigger v1, Webhook v2, Code v2, IF v2, Switch v3,
HTTP Request v4.2, Send Email v2.1, WhatsApp v1, Respond to Webhook v1.1); after
importing, open each node once to confirm its settings.
