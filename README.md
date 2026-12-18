<div align="center">

<img src="plugin/pressley/assets/logo.svg" width="72" alt="">

# BeNexe Pressley

**The butler for your website.**

Connect Claude or ChatGPT to WordPress and let it make the changes — safely.
Every change is copied first, written to a readable log, and can be undone with one click.

[![Free](https://img.shields.io/badge/price-free-00691c)](#what-it-costs)
[![WordPress 6.9+](https://img.shields.io/badge/WordPress-6.9%2B-0e1a2b)](https://wordpress.org/)
[![PHP 8.1+](https://img.shields.io/badge/PHP-8.1%2B-0e1a2b)](https://www.php.net/)
[![Abilities API](https://img.shields.io/badge/Abilities%20API-native-c9a24a)](https://developer.wordpress.org/)
[![MCP](https://img.shields.io/badge/MCP-remote%20connector%20%2B%20OAuth-c9a24a)](https://modelcontextprotocol.io/)
[![Licence](https://img.shields.io/badge/plugin-GPL--2.0--or--later-5e574a)](LICENSE.md)

**Free.** Every tool, every safety feature, no limit on how often the assistant may
work, no account with us, no relay in the middle. [What that means →](#what-it-costs)

📘 **[User Guide (PDF)](docs/guide/Pressley-User-Guide.pdf)** — 38 pages, screenshots of the real product

Also in [català](docs/guide/Pressley-Guia-usuari-ca.pdf) · [español](docs/guide/Pressley-Guia-usuario-es.pdf) · [français](docs/guide/Pressley-Guide-utilisateur-fr.pdf)

</div>

<img src="docs/guide/screenshots/06-home.png" alt="The BeNexe Pressley home screen: connection active, mode, builder detected, changes this month, permissions">

---

## Why

A client writes *"put the lunch menu up to 16 €"*. Today that is a ticket, a login,
a page builder and twenty minutes. With an AI assistant it is thirty seconds — and a
risk: the assistant is an administrator, nothing is copied, nothing is logged, and
nobody knows what it touched.

BeNexe Pressley closes that gap. The assistant gets its own restricted WordPress user, can
only act through tools the owner has switched on, and every write leaves a copy and a
line in a change log that a non-technical owner can read.

## Connect in one minute

No code, no configuration file, no extension. The plugin is its own connector: it
serves an MCP endpoint and its own OAuth server, so the owner pastes one address and
clicks **Authorize** in WordPress. It works in Claude and ChatGPT on the web, on the
desktop and on mobile.

<table>
<tr>
<td width="50%" valign="top">

**1 · Choose the assistant**

<img src="docs/guide/screenshots/02-connect-choose.png" alt="Choosing between Claude, ChatGPT, Gemini, a local model or another MCP client">

</td>
<td width="50%" valign="top">

**2 · Copy the connector address**

<img src="docs/guide/screenshots/03-connect-address.png" alt="The connector address with a Copy button and three steps for Claude">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**3 · Authorize it in WordPress**

<img src="docs/guide/screenshots/04-authorize.png" alt="Claude wants to connect to Restaurant El Roure, with Cancel and Authorize">

</td>
<td width="50%" valign="top">

**4 · Check it arrived**

<img src="docs/guide/screenshots/05-connect-tested.png" alt="Connected. Try asking it: change the lunch menu price to 16 euros">

</td>
</tr>
</table>

The owner never handles a password. Claude registers itself, WordPress asks the owner
once, and the assistant receives a short-lived token that acts as the BeNexe Pressley
assistant user — never as the owner's account. Each connected app is listed and can be
disconnected on its own; **Revoke access** cuts every app off at once.

<details>
<summary><b>For Claude Code, Cursor and local models: an access key instead</b></summary>

<br>

Clients that run on your own machine use an Application Password and the
[MCP server](packages/mcp-server) in this repository, one server for many sites.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/guide/screenshots/15-connect-key-mode.png" alt="Choosing Full or Light mode for an access key"></td>
<td width="50%" valign="top"><img src="docs/guide/screenshots/16-connect-key.png" alt="The connection code, a configuration file download and a Claude Code command"></td>
</tr>
</table>

</details>

## The screens

### Change log — what happened, in plain words

Every change the assistant makes: what it was, which page, who asked and through which
channel, with the text before and after. One button puts it back.

<img src="docs/guide/screenshots/07-change-log.png" alt="The change log with a readable before and after diff of the lunch menu price">

<table>
<tr>
<td width="50%" valign="top">

Undo asks first…

<img src="docs/guide/screenshots/08-undo-confirm.png" alt="Undo this change? confirmation dialog">

</td>
<td width="50%" valign="top">

…and says what it did.

<img src="docs/guide/screenshots/09-undone.png" alt="Change undone, with the option to apply it again">

</td>
</tr>
</table>

### Review before it goes live

Switch on approval mode and the assistant's changes wait in a queue. The owner sees
exactly what would change — including links and settings that are not visible in the
text — and approves or rejects. The site keeps the old version until then.

<img src="docs/guide/screenshots/14-approval-waiting.png" alt="A change waiting for approval, showing what approving would change">

### Permissions — the owner decides the limits

Four areas, each a switch. Structural changes (templates, headers, global styles) can
be refused on a live site. Any page can be locked so the assistant can never touch it,
whatever it is asked.

<table>
<tr>
<td width="60%" valign="top"><img src="docs/guide/screenshots/10-permissions.png" alt="Permission switches for content, design, store and system, plus locked pages"></td>
<td width="40%" valign="top"><img src="docs/guide/screenshots/11-lock-a-page.png" alt="Locking a page by searching for it"></td>
</tr>
</table>

### Images, and the phone

<table>
<tr>
<td width="62%" valign="top">

Generate an image from a description, with alt text written for the library, a monthly
cap and your own provider key.

<img src="docs/guide/screenshots/12-images.png" alt="Generating an image from a prompt with alternative text">

</td>
<td width="38%" valign="top">

Every screen works on a phone, because that is where the owner reads it.

<img src="docs/guide/screenshots/13-home-phone.png" alt="The home screen on a phone">

</td>
</tr>
</table>

### Request portal

For agencies: clients send changes by email, WhatsApp or a form, they land in one
queue, and the client sees their plan usage and a monthly report.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/guide/screenshots/20-portal.png" alt="The client request portal"></td>
<td width="50%" valign="top"><img src="docs/guide/screenshots/21-portal-report.png" alt="The monthly report in the portal"></td>
</tr>
</table>

## How it keeps the site safe

| | |
|---|---|
| **Its own user** | A `pressley_assistant` role based on Editor, minus anything that lets model output run code: no `unfiltered_html`, no plugin, theme or user management. It cannot sign in to the dashboard. |
| **Only through the tools** | Non-GET REST writes by that user are refused outside BeNexe Pressley's abilities, so nothing changes without a copy and a log entry. |
| **A copy before every write** | Taken at the data layer, kept for a retention you choose, and used by Undo. |
| **A log you can read** | "Lunch menu price updated", with the text before and after, who asked, and through which channel. |
| **Owner's limits, enforced in WordPress** | Areas, locked pages, staging-first for structural changes, a rate limit, and approval mode — checked again at approval time, not only when the change was proposed. |
| **HTML that cannot bite** | New markup goes through WordPress's own filter; scripts, event handlers and `javascript:` links are refused, while code already on the page is preserved. |
| **Other plugins' abilities** | WooCommerce, Elementor, ACF and Yoast register their own abilities. BeNexe Pressley judges them: anything returning personal data is refused, writes that duplicate a BeNexe Pressley tool are refused by name, and the rest fall under the owner's permissions. |

The full model is in §5 of the [design document](docs/superpowers/specs/2026-11-25-pressley-design.md)
and chapter 9 of the guide.

## What the assistant can do

53 tools, registered as WordPress abilities (`pressley/*`), so they also work with the
official MCP Adapter and any other Abilities client.

| Area | Tools |
|---|---|
| **Site** | detect how the site is built · site health and pending updates |
| **Content** | list, read, find text, create, update, bin · categories and tags · custom fields (ACF) |
| **Media** | list · edit details · upload · generate an image |
| **Menus** | list · add, edit, remove an item |
| **Blocks** | read, edit one block, insert · patterns · global styles |
| **Design** | theme options · widgets · additional CSS |
| **Elementor** | read · replace text · change an element · replace a document · regenerate CSS |
| **SEO** | read, update, audit titles and descriptions (Yoast, Rank Math) |
| **Languages** | list · show, create a translation · set a page's language (Polylang, WPML) |
| **Store** | products list, read, update · recent orders, without customer data |
| **Changes** | list · undo · apply again · keep a copy now · add a note |
| **System** | clear the cache |

Design and Store tools only appear when the owner allows that area, and integration
tools only when the plugin they need is active.

## What is in this repository

| Part | Path | What it is | Licence |
|------|------|------------|---------|
| **WordPress plugin** | [plugin/pressley](plugin/pressley) | The product: tools as abilities, permissions, copies, change log with Undo, approval mode, dashboard screens, AI images, and the built-in remote connector (MCP endpoint + OAuth) | GPL-2.0-or-later |
| MCP server | [packages/mcp-server](packages/mcp-server) | One server for many sites (stdio and HTTP), encrypted vault, scoped tokens, allow-listed WP-CLI, light mode without the plugin | MIT |
| Request portal | [apps/portal](apps/portal) | Client requests, plan usage, monthly report, staff queue, signed intake and events APIs | Proprietary |
| n8n workflow | [integrations/n8n](integrations/n8n) | Email, WhatsApp and form requests into one queue | MIT |
| Desktop extension | [extension](extension) | Claude Desktop bundle (`.mcpb`) — superseded by the connector, kept for older clients | MIT |

Translated into Catalan, Spanish and French, UI and documentation.

## What it costs

The plugin is **free and GPL-2.0-or-later**. Not free-with-an-asterisk:

- **No metered calls.** Several plugins in this category cap the assistant at 100 or
  150 actions a day on the free plan, or route every call through the vendor's own
  server. BeNexe Pressley talks to nobody but your site.
- **No locked safety.** Permissions, the copy before every write, the change log, Undo,
  approval mode, locked pages and revoking access are the product, not the upsell.
  They will never move behind a price.
- **No account.** Nothing registers with us, nothing phones home, nothing to unlock. Your
  own assistant subscription is the only thing you pay for, to Anthropic or OpenAI.
- **Your own keys.** Image generation uses your provider and your monthly cap.

**BeNexe Pressley Pro** is a separate, paid add-on for agencies (`plugin/pressley-pro`): the
record of who approved each AI change and with which role, monthly client reports in
four languages, rules per connection (read-only, review, end date, daily limit, quiet
hours, two approvers for key pages, protection against instructions hidden in
visitors' text, areas and caller addresses, drafts only), personal data masked
before it reaches the assistant, the owner's rules for other plugins' abilities,
restore points, approval for a date or by e-mail link, bulk find and replace and SEO
with a dry run and one Undo, signed exports, white label, a hub for many client
sites, a site check after every update,
and three jobs a business recognises: the menu from a photo, opening hours in one
place, and prices from a spreadsheet. It attaches through hooks the free plugin offers
to any add-on, and it can only make BeNexe Pressley stricter. Nothing in the free plugin moves
into it, ever.

## Install

**On a site.** Upload the plugin zip in Plugins → Add New → Upload, activate it, and
open BeNexe Pressley → Connection. The site needs WordPress 6.9+, PHP 8.1+, HTTPS and pretty
permalinks.

**Updating.** Upload the new zip and choose *Replace current with uploaded*. Never
delete the plugin first: deleting runs the uninstall, which removes permissions, the
change log and connections.

> [!NOTE]
> If a security plugin or the server blocks `/.well-known/` or strips the
> `Authorization` header, the Connection screen says so and names the fix. WordPress in
> a subdirectory can break OAuth discovery.

## Working on it

Node 22.13 or newer and Chrome. No PHP, Docker or database: WordPress runs locally with
[WordPress Playground](https://wordpress.github.io/wordpress-playground/) (PHP compiled
to WebAssembly, SQLite).

```sh
npm install                                   # root dev tools (Playground, Playwright core)
npm install --prefix plugin/pressley && npm run build --prefix plugin/pressley
npm install --prefix apps/portal --workspaces=false

npm run playground       # WordPress with the plugin at http://127.0.0.1:9400 (admin / password)
npm run e2e              # end-to-end tests against that WordPress (in another terminal)
npm test --prefix apps/portal
npm run i18n             # extract strings and compile the translations
npm run screenshots      # regenerate docs/guide/screenshots from the real product
npm run guide            # rebuild the four PDF guides (add -- ca for one language)
npm run release          # build release/benexe-pressley-<version>.zip
```

The Playground site is rebuilt from
[tools/playground/blueprint.json](tools/playground/blueprint.json) on every start: a
small restaurant website with demo pages.

---

<div align="center">

[Design document](docs/superpowers/specs/2026-11-25-pressley-design.md) ·
[Market and pricing study](docs/market/2026-11-competition-and-pricing.md) ·
[Licences](LICENSE.md)

Made by [BeNexe](https://www.ne-xe.com) in Andorra.

</div>
