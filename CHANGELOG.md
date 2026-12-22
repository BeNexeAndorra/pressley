# Changelog

Notable changes to the BeNexe Pressley WordPress plugin. The plugin is free and
GPL-2.0-or-later. BeNexe Pressley Pro (`plugin/pressley-pro`) is a separate add-on; nothing
in the free plugin is limited because of it.

## 0.5.6 — 22 December 2026

### Free plugin (WordPress.org review, round 4)

- **No custom CSS through the tools.** `Html_Guard` no longer lets inline styles
  through. A new `style`, inline or in a block's attributes, may only hold theme
  presets (`var(--wp--preset--…)`, `var:preset|…`), no spacing (`0`), or a core block's
  own size where the editor writes it (column width, spacer height, image proportions),
  and must survive `safecss_filter_attr()` unchanged. Styling already on the page, on
  the original of a translation or in a registered pattern is kept. Blocks are read
  with WordPress's own parser, so unusual spacing in a block comment changes nothing,
  and the "custom CSS" attributes of block libraries are refused too. The same check
  now covers excerpts and media captions.
- **Elementor.** New atomic (V4) `styles` are refused unless the page already has them,
  and the value of a style field (colour, size…) can no longer end its declaration and
  start another. Custom CSS written by the owner is never changed.
- **Undo/redo authorization.** `Changes::authorize_objects()` checks the before and
  after copies of post, product and meta (SEO, ACF) objects against the post they
  belong to, so a field of a locked page can no longer be restored.
- **Connector permissions.** The `/mcp` route has a real `permission_callback`
  (`Mcp_Server::can_connect()`), which verifies the token before any callback runs.
  `Mcp_Server::run()` calls the ability's own `check_permissions()` before running any
  ability, Pressley's or another plugin's, with defaults applied and input validated
  first, as WordPress does.
- Tests: new cases for each of the above; the locked-page undo tests of ACF and SEO are
  no longer pending. The suite passes on WordPress 6.9 and 7.2.

## 0.5.5 — 18 December 2026

### Free plugin and Pro (WordPress.org ownership check)

- Renamed to **BeNexe Pressley** and **BeNexe Pressley Pro**, after the company, BeNexe.
  The free plugin's slug, folder, main file and text domain are now `benexe-pressley`;
  Pro keeps its `pressley-pro` folder and declares `Requires Plugins: benexe-pressley`.
  Options, tables, the `pressley/v1` REST namespace, abilities and hooks are unchanged,
  so a site keeps its data. On a site with `nexe-pressley/`, deactivate it first and then
  activate the new plugin; do not delete the old one from the dashboard, because
  uninstalling removes the data.
- Portal, emails, order pages and guides use the new name.
- Missing Catalan, Spanish and French strings of 0.5.3 and Pro 0.5.4 translated.
- Tests: the free plugin refuses the image services that moved to Pro; the write-only
  API key is now tested with Pro.

## 0.5.4 — 18 December 2026

### Free plugin (WordPress.org ownership check)

- **Right website.** `Author URI` and the connector's `service_documentation` pointed to
  nexe.ad, which is not our domain. They now point to www.ne-xe.com, as do Pro, the
  Claude Desktop extension and the examples in the docs.

## 0.5.3 — 14 December 2026

### Free plugin (WordPress.org review, round 2)

- **No code through the tools, for anyone.** `Html_Guard` now checks every write,
  not only those of users without `unfiltered_html`: an administrator running
  `content-create` (or any other tool) can no longer add scripts, event handlers or
  `javascript:` links through it. Code is added by a person in the WordPress editor.
- **OAuth resource check.** `same_resource()` compares scheme, host, port and path
  (RFC 8707), so another origin on the same host can no longer pass; the token
  endpoint also refuses a `resource` that is not this connector or differs from the
  one authorized.
- **Image generation through WordPress only.** The free plugin no longer calls any
  AI provider directly: it creates images with WordPress's own AI client, and the
  feature stays off until the owner chooses it. The Hugging Face, OpenAI and
  OpenAI-compatible services move to Pro 0.5.4 (feature `image_providers`, Solo plan
  and up), added through the existing `pressley_image_providers` filter. Settings and
  the encrypted key are untouched, so a site that used one keeps working once Pro is
  active; without Pro the Images screen shows only WordPress AI.
- **Activation.** Local work only, wrapped so it cannot print or stop half-way. If
  the tables cannot be created, the next attempt waits 10 minutes instead of running
  on every request, and administrators see a notice.

## Pro 0.5.3 — 7 December 2026

- Renamed to **Nexe Pressley Pro** (display name only; folder `pressley-pro`, licences and updates unchanged). Portal, emails and order pages use the new name.

## 0.5.2 — 6 December 2026

### Free plugin (WordPress.org review)

- Renamed to Nexe Pressley (slug `nexe-pressley`): the plugin folder and main file
  are now `nexe-pressley/nexe-pressley.php` and the text domain is `nexe-pressley`.
  Options, tables, the `pressley/v1` REST namespace, `pressley/*` abilities, hooks and
  the admin page slug are unchanged, so a site keeps its data when it moves from the
  old `pressley/` folder to the new one. Nexe Pressley Pro now declares
  `Requires Plugins: nexe-pressley`.
- **Content only.** The site design tools (`theme-mods-get`, `theme-mods-update`,
  `widgets-list`, `widget-update`, `custom-css-get`, `custom-css-update`,
  `global-styles-get`, `global-styles-update`) and the Design area move to Pressley
  Pro. The assistant's role no longer gets `edit_theme_options` and stays at Editor
  level (plus WooCommerce's product capabilities with the Store area); menus,
  including block-theme navigation, remain editable as content. New filters for
  add-ons: `pressley_areas` and `pressley_assistant_capabilities`.
- Elementor tools refuse to write custom CSS or custom code fields.
- Copies can be kept up to 3,650 days from the Permissions screen.
- OAuth and request headers are sanitized where they are read (`esc_url_raw()` for
  `redirect_uri` and `resource`, `sanitize_text_field()` otherwise, a strict pattern
  for Bearer tokens); no `mb_*` functions are needed any more.
- Other plugins' abilities: the policy filters stay hooked for the whole request,
  so abilities run from inside another ability are judged too.
- Activation: index prefixes that fit older InnoDB with utf8mb4 (schema version 2),
  the schema version is recorded only once the tables exist, and nothing is printed.
- Dashboard assets load on Nexe Pressley's own screens only.
- Image generation uses WordPress's AI client (WordPress 7.0+) when the owner
  chooses it; the direct providers remain. The readme lists every external service.
- The WordPress.org zip includes the dashboard sources (`src/`, `package.json`) and
  leaves translations to translate.wordpress.org.

### Nexe Pressley Pro

- Site design tools: theme options, widgets, additional CSS and global styles, with
  the Design area, moved here from the free plugin with the same names, schemas,
  permissions, copies and Undo (feature `design_tools`, Solo and up).
- The licence screen links to the order page when no key is entered yet ("No key yet? Buy a licence").

### Portal

- **Orders:** customers buy Nexe Pressley Pro at `/buy` (yearly or founder licence, bank
  transfer or PayPal), get a reference and payment instructions by email, and the
  owner gets a notice with a link to the order. "Payment received" in Staff → Orders
  issues the licence and emails the key.
- Order form: conditions of sale, privacy policy and immediate-delivery consent (never pre-ticked, stored with the order), data protection notice, seller details, and an "Order with obligation to pay" button.
- `scripts/deploy.sh` updates the portal on the server from GitHub and restarts it.
- Redesigned order form and order page in the ne-xe.com style: plan cards with what each includes, founder licences, payment method cards, a live order summary, copy buttons for IBAN, amount and reference.

## 0.5.1 — 5 December 2026

### Free plugin

- WordPress.org review checks: no `mb_chr()` (the scanner ties it to WordPress 7.1),
  table names passed to queries with the `%i` placeholder, third-party hook names
  (WPML, Rank Math) documented, no mention of a private core function.

### Nexe Pressley Pro 0.5.1

- **Licence keys from Nexe:** paste the key in Nexe Pressley → Pro → Licence; the screen
  shows who it is licensed to, the plan, sites used and the expiry, with "Check now"
  and "Deactivate on this site". Checked once a day; a server outage keeps the last
  known state.
- **Automatic updates** from Nexe's portal for sites with an active licence.

### Portal

- Licences: staff issue keys by plan (Solo 5 sites, Studio 25, Agency 100,
  Agency 200), email them, see activations, renew, change plan, revoke, regenerate.
- Pro releases: upload a zip, signed download links, update API for WordPress.
- Branded HTML emails with logo and signature.

## 0.5.0 — 4 December 2026

### Free plugin

- The `pressley_tool_result` filter (API version 3), so an add-on can mask personal
  data in what the assistant reads.

### Nexe Pressley Pro 0.5.0

Closes the gaps with the paid tiers of Royal MCP Pro, miniOrange, WPVibe Agency and
MainWP:

- **Connection scopes:** each connection limited to parts of the site (content,
  design, shop, system) and to the caller addresses the owner lists; a new
  **drafts only** access level.
- **Personal data masking:** e-mail addresses, phone numbers, IBANs and card numbers
  are masked in what other plugins (orders, forms, comments) hand to the assistant.
- **Bulk operations with a dry run and one Undo:** find and replace across the
  site's content, excerpts, titles and Elementor layouts; SEO titles and descriptions
  in bulk (Yoast SEO, Rank Math).
- **Approve for a date:** a waiting change goes live at a set time.
- **Monthly report e-mailed to the client** automatically.
- **Signed export:** every line chained to the one before and the whole signed with
  the site's Ed25519 key, with a check in the dashboard; redaction of e-mails and
  phones in exports; legal hold.
- **White label:** the agency's name in the menu, and Nexe Pressley Pro hidden from the
  client's administrators (the change log, permissions and connection stay visible).

## 0.4.0 — 4 December 2026

### Free plugin

- **More extension points**, all of which can only make Nexe Pressley stricter:
  `pressley_tool_groups` (add-on tools run through the same permissions, copies,
  approval mode and change log), `pressley_authorize_tool` (refuse a call),
  `pressley_before_approve` (stop an approval), the `pressley_foreign_ability_ran`
  action, and `Request_Context::connection()` (which app made the call).
  `PRESSLEY_API_VERSION` is now 2.
- A tool that ends up changing nothing (a dry run, or an item already as asked) no
  longer leaves an empty entry in the change log.

### Nexe Pressley Pro 0.4.0

- **Policy:** per connection, read-only / every change for review / usual access, an
  end date (24 hours, 7 or 30 days) and a daily limit of changes; quiet hours; changes
  held for approval for 30 minutes after the assistant reads visitors' text; two
  different people to approve changes to key pages.
- **Other plugins (bridge):** block any other plugin's ability, and keep abilities
  that appear after a plugin update blocked until the owner reviews them.
- **Operations:** named restore points with "go back to this point" (Undo of every
  later change, newest first); approval by e-mail link for clients without a WordPress
  account; a hub for agencies with every client site's waiting changes, figures and
  site check in one screen, approve/reject from there, and policy templates copied to
  every site (Agency).
- **Site check:** key pages loaded after every update and daily; e-mail and notice when
  one errors, shows a PHP error or loses most of its text.
- **Business jobs:** the menu or price list as data from a photo or PDF, with a
  readable diff (`[pressley_menu]`); opening hours as the single source of truth, with
  exceptions that expire and structured data (`[pressley_hours]`,
  `[pressley_open_now]`, `[pressley_hours_notice]`); product prices from a spreadsheet
  with a dry run and one Undo for the whole import.

## 0.3.0 — 4 December 2026

Ready for WordPress.org, and ready for add-ons.

### Added

- **Extension points for add-ons.** `PRESSLEY_API_VERSION` (an integer that moves only
  when something add-ons rely on changes), the `pressley_booted` action, and two
  filters that can only make Nexe Pressley stricter: `pressley_requires_approval` (hold a
  write for approval; it cannot switch the owner's approval mode off) and
  `pressley_retention_days` (keep copies longer; never shorter than the owner's
  setting).
- **WordPress.org material.** Directory icon, banners and screenshots in
  `.wordpress-org/` (`npm run wporg:assets` re-renders them), a security policy with a
  private reporting channel, Plugin Check in CI on the exact folder that is published,
  and a deploy workflow that publishes a `v*` tag to the plugin's SVN.
- **Nexe Pressley Pro 0.3.0**, the first version of the add-on: the dossier (who approved
  each change and with which role, AI edits after approval), the approval lock,
  90-day retention, CSV export and a monthly client report in four languages.

### Changed

- The Claude Desktop extension (`.mcpb`) is no longer bundled in the plugin: the
  directory does not accept archives and bundled `node_modules`, and the connector
  address replaced it. Claude Desktop can still connect with the access key.
- The readme says what will always stay free, and answers "is there a paid version?".
- Tested with WordPress 7.1.

## 0.2.2 — 2 December 2026

Connecting an assistant no longer involves a code, a file or an extension: the
plugin is its own connector.

### Added

- **Remote connector.** An MCP endpoint at `/wp-json/pressley/v1/mcp` and a full
  OAuth 2.1 authorization server in the plugin: protected-resource and
  authorization-server metadata, dynamic client registration, authorization code
  with PKCE S256, refresh rotation, and revocation. The owner pastes one address
  into Claude or ChatGPT and clicks **Authorize** on a page of their own site. It
  works on the web, desktop and mobile.
- **Connected apps.** Each app is listed with when it was last used and a
  **Disconnect** button of its own.
- **Connection self-check.** The Connection screen tests, from the owner's
  browser, whether the server blocks `/.well-known/` or strips the
  `Authorization` header, and says what to ask the hosting provider for.
- **Updating documented.** The guide now covers updating, with the warning never
  to delete the plugin to update it.
- **User guide in four languages**: English, Catalan, Spanish and French.

### Changed

- The access key (Application Password) is now the secondary path, offered for
  Claude Code, Cursor and local models.
- Every remaining untranslated string is translated into Catalan, Spanish and
  French — approval mode, SEO, ACF, multilingual and connector messages included.
- The authorization screen names an app by the address it returns to, so an app
  calling itself "Claude" from elsewhere cannot pass for it.
- Revoking access raises a revocation counter, so tokens and authorization codes
  issued before it stop working even if a request in flight writes the old state
  back.
- Nexe Pressley's policy for other plugins' abilities is enforced directly on the
  connector and on the Abilities REST API. It previously relied on
  `wp_pre_execute_ability` and `wp_ability_permission_result`, which WordPress 6.9
  does not fire.
- Reconnecting an app replaces its previous connection instead of adding a second.
- The connector is not offered on sites with plain permalinks, where OAuth
  discovery cannot work.

### Security

- Client registration is rate-limited (10 per address per 10 minutes) and redirect
  URIs are capped at 500 characters.
- The authorization screen is shown only to administrators, and a visitor who is
  not one is never redirected anywhere.
- Refresh tokens have a one-minute grace period for a lost response; a token
  reused after that closes the connection.

### Requirements

WordPress 6.9+, PHP 8.1+, HTTPS, pretty permalinks.

## 0.1.0 — 26 November 2026

First release: tools registered as WordPress abilities, a restricted assistant
user, permissions by area, locked pages, a copy before every write, a change log
with Undo, approval mode, AI image generation, the dashboard screens, the
standalone MCP server for many sites, the request portal and the n8n intake
workflow.
