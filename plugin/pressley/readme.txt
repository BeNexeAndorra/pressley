=== BeNexe Pressley ===
Contributors: rasklat
Tags: ai, mcp, claude, chatgpt, undo
Requires at least: 6.9
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 0.5.6
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Let Claude or ChatGPT edit your site safely. You set the limits, every change is copied first and logged, and one click puts it back.

== Description ==

A client asks for the lunch menu to go up to 16 €. With an AI assistant that takes
thirty seconds — and today it usually means handing the assistant an administrator
account, with nothing copied, nothing logged, and nobody sure what it touched.

BeNexe Pressley closes that gap. You, the site owner, choose an AI client (Claude, ChatGPT or
another assistant that speaks MCP) and delegate content editing to it. BeNexe Pressley gives
it its own WordPress user with at most an Editor's permissions (and the same rights
over WooCommerce products, if you allow the store), which you authorise and can
revoke at any time; it can only act through the tools you switch on, and
every change it makes leaves a copy and a line in a change log written for you, not
for a developer.

BeNexe Pressley works on content only: pages and posts, blocks, media, menus, SEO fields,
custom fields, translations, Elementor page content and WooCommerce products. It
cannot change theme options, site settings, plugins, themes, users or code, and it
never writes scripts or custom CSS.

= Connect with one address =

The plugin is its own connector. BeNexe Pressley → Connection shows an address; paste it into
Claude (Settings → Connectors → Add custom connector) or ChatGPT, and WordPress asks
you once to authorize it. No code, no configuration file, no extension. It works in
the web, desktop and mobile apps.

Claude Code, Cursor and local models use an access key instead, offered on the same
screen.

= You decide the limits =

* Permission areas — content, store and cache clearing — each a switch.
* Lock any page and the assistant can never touch it, whatever it is asked.
* Approval mode: changes wait in a queue and you see exactly what would change,
  including links and settings, before anything is published.
* Revoke access at any time, or disconnect one app and leave the others working.

= Nothing is lost =

* A copy is taken before every write, at the data layer, and kept for as long as you
  choose (from one day to ten years).
* The change log shows what changed, where, who asked and through which channel, with
  the text before and after.
* Undo puts any change back. Apply it again if you change your mind.

= What the assistant can do =

45 content tools, registered as WordPress abilities, so they also work with the
official MCP Adapter: pages and posts, media and image generation, menus, the block
editor and its patterns, Elementor page content, SEO (Yoast, Rank Math), custom fields
(ACF), translations (Polylang, WPML), WooCommerce products, and recent orders without
customer data. Every change is made by the assistant's own logged-in WordPress user,
so WordPress's own permission checks apply to it as to any Editor.

Abilities registered by other plugins are judged by BeNexe Pressley's own policy: anything
that returns personal data is refused, and writes that duplicate a BeNexe Pressley tool are
refused by name.

= Free, with no asterisk =

* No metered calls and no relay: your assistant talks to your own site directly, and
  there is no daily limit on how often it may work. The only outgoing requests the
  plugin makes are for image generation, when you have set it up (see External
  services).
* No locked safety. Permissions, copies, the change log, Undo, approval mode, locked
  pages and revoking access are the product, not the upsell.
* No account with us, nothing phoning home, nothing to unlock. The only subscription
  you pay for is your own assistant's, to Anthropic or OpenAI.
* Image generation is optional and goes through WordPress's own AI client, with
  the service you connected to WordPress and your own monthly cap.

Nothing that makes the assistant safe to use will ever move behind a price.

= Languages =

English, Catalan, Spanish and French, interface and documentation.

== External services ==

BeNexe Pressley does not contact any service on its own: activating it, using the
dashboard and the change log make no outgoing requests. Only image generation
reaches outside your site, and only after you have set it up yourself.

= Image generation =

Image generation is optional and off until you turn it on. BeNexe Pressley does not
integrate with any AI provider directly: it uses WordPress's own AI client
(WordPress 7.0 or newer). If you have connected an image-capable AI service to
WordPress and choose "WordPress AI" in BeNexe Pressley → Images, the "Generate an image"
tool and the Images screen hand a description to WordPress's AI client, which sends
it to that service with the credentials stored in WordPress; that service's terms
and privacy policy apply. What is sent, each time: the description of the image and
its shape. No page content, no visitor data and no personal data are sent. The image
that comes back is saved to your media library.

Leave the image service set to "None" and the plugin makes no outgoing request at all.

= Your AI assistant =

You decide which AI client edits your content: Claude, ChatGPT or any other
assistant connects **to** your site, as the WordPress user you authorised; the
plugin never calls them. When you ask an assistant to do something, it reads and writes through
this plugin, so whatever it reads passes through its maker's service under your own
agreement with them — Anthropic (https://www.anthropic.com/legal/consumer-terms,
https://www.anthropic.com/legal/privacy) or OpenAI (https://openai.com/policies/terms-of-use,
https://openai.com/policies/privacy-policy). The plugin does not send them anything
by itself, and revoking access in BeNexe Pressley stops it immediately.

== Source code ==

The dashboard is a JavaScript application built with @wordpress/scripts. Its
human-readable sources are included in this plugin: `src/` (JavaScript and SCSS),
`scripts/copy-fonts.mjs`, `package.json` and `package-lock.json`. To rebuild
`build/`, run `npm ci` and then `npm run build` in the plugin folder.

== Installation ==

1. Plugins → Add New → Upload Plugin, choose the zip, install and activate.
2. Open BeNexe Pressley → Connection and follow the three steps.
3. Set what the assistant may touch in BeNexe Pressley → Permissions.

Your site needs WordPress 6.9 or newer, PHP 8.1 or newer, HTTPS and pretty permalinks.

To update, upload the new zip and choose "Replace current with uploaded". Do not
delete the plugin to update it: deleting runs the uninstall, which removes the
permissions, the change log and the connections.

== Frequently Asked Questions ==

= Does my site send content to an AI company? =

Only what you ask the assistant to read, and only while you are talking to it: your
assistant connects to your site, not the other way round. What that assistant does
with the text is governed by your agreement with its maker, such as Anthropic or
OpenAI. BeNexe Pressley itself sends nothing of your content anywhere; image generation, if
you set it up, sends only the description of the image (see External services).

= Can the assistant break my site? =

It can change the content you allow it to change, and anything it changes can be
undone. Its WordPress role is based on Editor and never has more: it cannot change
theme options, site settings, plugins, themes or users, and it cannot run or add
code. New HTML goes through WordPress's own filter, so scripts, event handlers and
custom CSS are refused, even when the tools are run by an administrator.

= What happens if I revoke access? =

Every connected app stops working immediately and every token issued before that
moment is void. The change log and the copies are kept.

= Does it work with Elementor or WooCommerce? =

Yes, when those plugins are active. Elementor pages can be read and edited through
Elementor's own data, and WooCommerce products can be updated; orders can be listed
without customer details.

= Is there a paid version? =

There is an optional add-on for agencies, BeNexe Pressley Pro, sold separately on our own
site. It does not unlock anything in this plugin, which works completely without it
and has no limits, trials or locked settings.

= How do I report a security issue? =

Privately, please, not in the support forum. BeNexe Pressley takes part in Patchstack's
vulnerability disclosure programme: report it at
https://patchstack.com/database/vdp/pressley and it is acknowledged within five
working days. Researchers are credited, and a CVE is assigned when one applies.

= The connection fails. What now? =

The Connection screen checks, from your browser, the two things that usually break:
a server or security plugin blocking /.well-known/ and /wp-json/pressley/, and a
server stripping the Authorization header. It names what to ask your hosting provider
for. WordPress installed in a subdirectory can also prevent an app from finding the
connector.

== Screenshots ==

1. The home screen: whether an assistant is connected, what it may touch, and what it has done this month.
2. Connecting: copy the connector address into Claude or ChatGPT.
3. WordPress asks you to authorize the app, on your own site.
4. The change log, with the text before and after, and Undo.
5. Approval mode: a change waiting, and exactly what approving it would change.
6. Permissions: areas and locked pages.

== Changelog ==

= 0.5.6 =
* Changed: the tools no longer write custom CSS. A new style, inline or in a block's attributes, may only use the theme's presets or a core block's own size (column width, spacer height, image proportions). Styling the page already has, and the patterns of the site, are kept as they are. Excerpts and captions are checked too.
* Changed: in Elementor, new atomic (V4) styles and style values that carry extra CSS are refused.
* Fixed: undo and redo check every copy against the page it belongs to, so an SEO or custom field of a locked page cannot be restored by the assistant.
* Fixed: the connector route verifies the access token in its permission callback, and runs each ability's own permission check, with validated input, before running it.

= 0.5.5 =
* Changed: renamed to BeNexe Pressley (slug benexe-pressley), after the company that makes it, BeNexe. Settings, copies and the change log are kept.
* Fixed: the last untranslated messages in Catalan, Spanish and French.

= 0.5.4 =
* Fixed: the author address in the plugin header and the connector's documentation link point to the right website, www.ne-xe.com.

= 0.5.3 =
* Changed: the tools never write scripts, event handlers or other code, whoever runs them — also for users with the unfiltered_html capability.
* Fixed: the connector's resource check compares the whole origin (scheme, host and port) and the path; the token endpoint checks the resource too.
* Changed: image generation only uses WordPress's own AI client; the plugin no longer calls any AI provider directly. Other image services are available in a separate add-on.
* Fixed: activation only does local work and can no longer print output or stop half-way; if the tables cannot be created, it retries every few minutes instead of on every request and says so on the dashboard.

= 0.5.2 =
* Changed: renamed to Nexe Pressley (slug nexe-pressley).
* Changed: works on content only — theme options, widgets, custom CSS and global styles are no longer part of the plugin.
* Changed: change log retention can be set up to 3,650 days.
* Added: WordPress AI client for image generation when available.
* Fixed: input sanitization in the connector, database index length on older MySQL, activation checks.

= 0.5.1 =
* Fixed: WordPress.org review checks — no mb_chr(), table names passed to queries with the %i placeholder, third-party hook names (WPML, Rank Math) documented.

= 0.5.0 =
* Added: the pressley_tool_result filter, so an add-on can mask personal data in what the assistant reads.

= 0.4.0 =
* Added: more extension points for add-ons — the pressley_tool_groups, pressley_authorize_tool and pressley_before_approve filters, the pressley_foreign_ability_ran action, and the connection a call came from. Like the others, they can only make Nexe Pressley stricter.
* Changed: a tool that ends up changing nothing (a dry run, or an item already as asked) no longer leaves an empty line in the change log.

= 0.3.0 =
* Added: extension points for add-ons — the PRESSLEY_API_VERSION constant, the pressley_booted action, and the pressley_requires_approval and pressley_retention_days filters. Add-ons may only make Nexe Pressley stricter or keep copies longer, never the opposite.
* Changed: the Claude Desktop extension (.mcpb) is no longer bundled in the plugin. The connector address replaces it; Claude Desktop can still use the access key.
* Changed: tested with WordPress 7.1.

= 0.2.2 =
* Added: the plugin is now its own connector — an MCP endpoint and a full OAuth 2.1 server, so Claude and ChatGPT connect with one address and one click, with no code, file or extension.
* Added: connected apps are listed, each with its own Disconnect.
* Added: the Connection screen checks from your browser whether the server blocks the addresses the assistant needs or strips the Authorization header.
* Added: user guide in English, Catalan, Spanish and French.
* Changed: the access key is now the secondary path, for Claude Code, Cursor and local models.
* Changed: every remaining message is translated into Catalan, Spanish and French.
* Changed: Nexe Pressley's policy for other plugins' abilities is enforced on the connector and on the Abilities REST API, since WordPress 6.9 does not fire the filters it relied on.
* Security: the authorization screen names an app by the address it returns to; client registration is rate-limited; revoking access voids every token and code issued before it; refresh tokens have a one-minute grace period and a reused token closes the connection.

= 0.1.0 =
* First release.

== Upgrade Notice ==

= 0.5.0 =
One more extension point for add-ons; nothing changes in how Nexe Pressley works.

= 0.4.0 =
Prepares Nexe Pressley for add-ons; nothing changes in how it works. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.

= 0.3.0 =
Prepares Nexe Pressley for add-ons; nothing changes in how it works. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.

= 0.2.2 =
Connect Claude or ChatGPT with one address and one click. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.
