# Pressley — design

Date: 2026-11-25 · Status: building · Owner: Nexe (Andorra)

Source documents (kept local, not tracked): *Servei de manteniment WordPress amb
IA* (business and technical brief) and *Maquetes servei WordPress amb IA* (four
approved screens). This document is the tracked source of truth for the build.

## 1. Intent

Nexe sells WordPress maintenance with changes included. A client asks for a
change by email, WhatsApp, a form or directly from their AI assistant; the change
is made in minutes through an MCP server and can always be undone. The MCP is not
the product: it is the internal tool that makes each change cheap. What the
client buys is speed and peace of mind.

Success: two pilot clients working on the system; a typical change takes 10–15
minutes end to end; no change ever reaches a live site without a copy to go back
to; no credential ever appears in a chat.

## 2. Goals, non-goals, anti-goals

**Goals**

- One MCP server for many sites, usable locally (stdio) and hosted (HTTP).
- Works with no plugin (Application Password only) and with the Pressley plugin
  (full catalogue).
- Every write is preceded by a snapshot, logged with a readable before/after, and
  undoable from one button.
- The site owner decides what the assistant may touch, in plain language.
- Client-facing surfaces in Catalan, Spanish, French and English.

**Non-goals (for the MVP)**

- Visual editing for Divi, WPBakery or Bricks (content and WP-CLI still work).
- OAuth 2.1 with PKCE for the hosted connector. The MVP uses scoped bearer
  tokens; OAuth is the next step and is isolated behind the HTTP auth layer.
- Billing, invoicing and plan sign-up. Plans are assigned by Nexe.
- Publishing to npm, WordPress.org or a production server. The repository
  produces installable artefacts; publishing is an explicit owner decision.

**Anti-goals** — things that would make this a failure even if it "works"

- An assistant (or anyone holding its credential) can do more than the owner
  allowed in the Permissions screen.
- A change with no copy behind it.
- A credential, token or API key written to a log, a changelog entry, a tool
  result or the repository.
- The client has to touch JSON, a terminal or a key by hand.

## 3. Approaches considered

1. **WordPress-only (MCP Adapter on every site, no central server).** Least code,
   but it cannot serve sites without the plugin, has no multi-client registry and
   puts every credential in every client. Rejected: the brief requires the
   no-plugin mode and a single place to operate 20+ sites.
2. **Central Node server that re-implements everything over REST.** Works without
   a plugin but cannot reach Elementor data, theme options or full snapshots, and
   ignores abilities that official plugins already publish. Rejected as the only
   mode.
3. **Central Node/TypeScript server + optional PHP plugin (chosen).** The server
   speaks the WordPress Abilities API, so tools from Pressley, Elementor and any
   future plugin appear on their own; where no plugin exists it falls back to the
   core REST API. One codebase runs locally and hosted. This is the decision
   already recorded in the brief.

## 4. Architecture

```
 Claude Desktop / Claude Code / Cursor / LM Studio …        n8n queue (email, WhatsApp, form)
            │ stdio (local)            │ HTTPS + bearer (hosted)        │
            └──────────────┬───────────┘                                │
                    ┌──────▼───────────────────────────────┐            │
                    │  Pressley MCP server (Node, MIT)     │◄───────────┘ operator works requests
                    │  registry · vault · policy · audit   │──signed events──► Request portal (Nexe)
                    └──┬───────────────┬───────────────┬───┘
        REST wp/v2     │  Abilities API│        SSH    │
     (App Password)    │ (App Password)│   WP-CLI allow-list
                 ┌─────▼─────┐   ┌─────▼────────────┐  ┌▼──────────────┐
                 │ Light site│   │ Site + Pressley  │  │ Managed server│
                 │ no plugin │   │ plugin (GPL)     │  │ (Hetzner)     │
                 └───────────┘   └──────────────────┘  └───────────────┘
```

| Part | Path | Licence | Role |
|------|------|---------|------|
| MCP server | `packages/mcp-server` | MIT | Multi-site tools, vault, policy, audit, WP-CLI allow-list |
| WordPress plugin | `plugin/pressley` | GPL-2.0-or-later | Abilities, guard, snapshots, change log, admin screens |
| Request portal | `apps/portal` | Proprietary (Nexe) | Requests, plan quota, monthly report, intake webhook |
| Desktop extension | `extension` | MIT | One-click install for Claude Desktop (`.mcpb`) |
| n8n workflow | `integrations/n8n` | MIT | Email / WhatsApp / form → one queue |

The MIT server contains no GPL code: ideas from GPL projects are re-implemented,
never copied.

### 4.1 Connection modes

| Mode | Needs on the site | Copy before a write | Enforced by |
|------|-------------------|---------------------|-------------|
| Light | Application Password (WP 5.6+) | Server-side snapshot of the fields about to change + WordPress revisions | MCP server policy |
| Plugin | Pressley plugin (WP 6.9+, PHP 8.1+) | Plugin snapshot table (post, meta incl. `_elementor_data`, options) | Plugin guard, at the data layer |
| SSH | SSH key to a managed server | n/a (system operations) | WP-CLI allow-list |

Light mode cannot edit Elementor's internal content: WordPress does not expose
`_elementor_data` over REST without code on the site.

### 4.2 Plugin

- Registers every tool as a WordPress **ability** (`pressley/*`), exposed over the
  core Abilities REST API and, when the MCP Adapter is active, over MCP directly.
- **Assistant user**: a dedicated `pressley-assistant` user with its own role
  (Editor capabilities, **without** `unfiltered_html`, plugin/theme/user
  management or `manage_options`) and one Application Password created by the
  connection wizard. It cannot log in interactively.
- **Guard**: one pipeline for every write — access not revoked → area enabled →
  page not locked → not a structural change on a live site (unless allowed) →
  rate limit → snapshot → execute → change log. The guard also filters the
  assistant user's capabilities, so calling the plain REST API with the same
  credential cannot bypass the Permissions screen, and any post it updates
  outside a tool is still snapshotted and logged.
- **Snapshots**: `{prefix}pressley_snapshots`, 30-day retention (daily cron).
- **Change log**: `{prefix}pressley_changes`, with a human title, before/after
  excerpt, origin, requester and status (applied, undone).
- **Admin screens** (React, `@wordpress/components`): Home, Connection wizard,
  Change log with Undo / Apply again, Permissions.

### 4.3 MCP server

- Site registry (URL, environment, mode, plan, credential *reference*) and an
  encrypted vault (AES-256-GCM, key outside the vault file). Tools only ever see
  site ids.
- Sites are added by an operator from the CLI, never by a tool call, so a model
  cannot point the server at an arbitrary host.
- Drivers: `PluginDriver` (abilities) and `LightDriver` (REST). Tools that need
  the plugin say so in plain words instead of failing obscurely.
- Generic `abilities_*` tools surface third-party abilities (e.g. Elementor's
  official MCP abilities) without re-implementing them.
- `wpcli_run`: argv-based allow-list over SSH; no `db`, `eval`, `shell`, global
  `--exec/--require/--ssh/--http/--path` flags, or mass deletes.
- Transports: stdio; Streamable HTTP with hashed bearer tokens scoped to site
  ids, bound to loopback by default, rate limited.
- Audit: append-only JSONL of every tool call with secrets redacted; optional
  signed event sink to the portal.

### 4.4 Request portal

Email, WhatsApp and form requests enter one queue through a signed intake
webhook (n8n). Clients sign in with a magic link, see open and done requests,
their plan usage and a monthly report. Nexe staff move requests through
Received → In progress → Done.

## 5. Security model (summary — full text in `docs/security.md`)

- Least privilege by construction: dedicated user, reduced role, capability
  filter tied to the Permissions screen, locked pages via `map_meta_cap`.
- No stored XSS from model output: the assistant user never has
  `unfiltered_html`; everything it writes passes through `kses`.
- Copy before every write; undo restores exactly that copy.
- Staging first: structural changes are refused on production unless the owner
  explicitly allows them.
- Credentials: WordPress credentials only in the vault (hosted) or the OS
  keychain via the desktop extension (local). A client's model API key never
  reaches Nexe's server.
- SSRF: fixed, operator-registered site origins; HTTPS required except loopback;
  no cross-origin redirects with credentials; media fetches blocked from private
  address ranges.
- Kill switch: "Revoke" deletes the Application Password and disables every
  ability at once; the log is kept.

## 6. Decisions made by the builder (correct these if wrong)

- Product name **Pressley**, assistant user `pressley-assistant` (the brief said
  `nexe-ai`; the mockups brand everything Pressley).
- Source strings are English; ca, es and fr ship as translations.
- Repository is **private** until the owner decides what to open-source.
- The hosted connector uses bearer tokens for the MVP; OAuth/PKCE is roadmap.
- Plugin updates run through WP-CLI over SSH, not from inside WordPress: the
  assistant user never gets `update_plugins` / `install_plugins`.
- Fonts (Fraunces, Inter; OFL) are bundled with the plugin and portal; nothing is
  loaded from Google at runtime.

## 7. Left to later work

OAuth for the hosted connector · Elementor V4 atomic editing through the official
Elementor MCP (surfaced via `abilities_*`, not wrapped) · visual before/after
screenshots · WhatsApp Business provider choice · contract and DPA templates
(legal review needed) · publishing to npm / WordPress.org.
