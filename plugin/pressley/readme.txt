=== Pressley ===
Contributors: rasklat
Tags: ai, mcp, claude, chatgpt, undo
Requires at least: 6.9
Tested up to: 7.1
Requires PHP: 8.1
Stable tag: 0.5.1
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Let Claude or ChatGPT edit your site safely. You set the limits, every change is copied first and logged, and one click puts it back.

== Description ==

A client asks for the lunch menu to go up to 16 €. With an AI assistant that takes
thirty seconds — and today it usually means handing the assistant an administrator
account, with nothing copied, nothing logged, and nobody sure what it touched.

Pressley closes that gap. The assistant gets its own restricted WordPress user, can
only act through the tools you switch on, and every change it makes leaves a copy and
a line in a change log written for you, not for a developer.

= Connect with one address =

The plugin is its own connector. Pressley → Connection shows an address; paste it into
Claude (Settings → Connectors → Add custom connector) or ChatGPT, and WordPress asks
you once to authorize it. No code, no configuration file, no extension. It works in
the web, desktop and mobile apps.

Claude Code, Cursor and local models use an access key instead, offered on the same
screen.

= You decide the limits =

* Four permission areas — content, design, store, system — each a switch.
* Lock any page and the assistant can never touch it, whatever it is asked.
* Structural changes (templates, headers, global styles) can be refused on a live site.
* Approval mode: changes wait in a queue and you see exactly what would change,
  including links and settings, before anything is published.
* Revoke access at any time, or disconnect one app and leave the others working.

= Nothing is lost =

* A copy is taken before every write, at the data layer, and kept for a retention you
  choose.
* The change log shows what changed, where, who asked and through which channel, with
  the text before and after.
* Undo puts any change back. Apply it again if you change your mind.

= What the assistant can do =

53 tools, registered as WordPress abilities, so they also work with the official MCP
Adapter: pages and posts, media and image generation, menus, the block editor, theme
options and CSS, Elementor, SEO (Yoast, Rank Math), custom fields (ACF), translations
(Polylang, WPML), WooCommerce products, and recent orders without customer data.

Abilities registered by other plugins are judged by Pressley's own policy: anything
that returns personal data is refused, and writes that duplicate a Pressley tool are
refused by name.

= Free, with no asterisk =

* No metered calls. The plugin talks to nobody but your own site — there is no relay
  and no daily limit on how often the assistant may work.
* No locked safety. Permissions, copies, the change log, Undo, approval mode, locked
  pages and revoking access are the product, not the upsell.
* No account with us, nothing phoning home, nothing to unlock. The only subscription
  you pay for is your own assistant's, to Anthropic or OpenAI.
* Image generation uses your own provider and your own monthly cap.

Everything above stays in this plugin, free, in every future version. Nothing that
makes the assistant safe to use will ever move behind a price.

= Languages =

English, Catalan, Spanish and French, interface and documentation.

== External services ==

Pressley does not contact any service on its own. Two features reach outside your
site, and only after you have set them up yourself.

= Image generation =

The tool that creates an image from a description sends that description to the
image service **you** choose in Pressley, using **your own** API key. Nothing is
sent until you have entered a key, and no image is generated unless the assistant
is asked for one. What is sent: the description you or the assistant wrote, and
the size of the image. No site content, no visitor data and no personal data are
sent. The generated image is saved to your media library.

The services you can choose are:

* **Hugging Face Inference** (router.huggingface.co) — terms: https://huggingface.co/terms-of-service · privacy: https://huggingface.co/privacy
* **OpenAI Images** (api.openai.com) — terms: https://openai.com/policies/business-terms · privacy: https://openai.com/policies/privacy-policy
* **A service of your own**, at a web address you enter yourself. Its terms and privacy policy are whatever that service publishes.

Leave the image service unset and the plugin makes no outgoing request at all.

= Your AI assistant =

Claude, ChatGPT or any other assistant connects **to** your site; the plugin never
calls them. When you ask an assistant to do something, it reads and writes through
this plugin, so whatever it reads passes through its maker's service under your own
agreement with them — Anthropic (https://www.anthropic.com/legal/consumer-terms,
https://www.anthropic.com/legal/privacy) or OpenAI (https://openai.com/policies/terms-of-use,
https://openai.com/policies/privacy-policy). The plugin does not send them anything
by itself, and revoking access in Pressley stops it immediately.

== Installation ==

1. Plugins → Add New → Upload Plugin, choose the zip, install and activate.
2. Open Pressley → Connection and follow the three steps.
3. Set what the assistant may touch in Pressley → Permissions.

Your site needs WordPress 6.9 or newer, PHP 8.1 or newer, HTTPS and pretty permalinks.

To update, upload the new zip and choose "Replace current with uploaded". Do not
delete the plugin to update it: deleting runs the uninstall, which removes the
permissions, the change log and the connections.

== Frequently Asked Questions ==

= Does my site send content to an AI company? =

Only what you ask the assistant to read, and only while you are talking to it. Pressley
itself sends nothing anywhere: your assistant connects to your site, not the other way
round. What that assistant does with the text is governed by your agreement with
Anthropic or OpenAI.

= Can the assistant break my site? =

It can change what you allow it to change, and anything it changes can be undone. It
cannot install or edit plugins and themes, manage users, or run code: its WordPress
role does not include those capabilities, and new HTML goes through WordPress's own
filter, so scripts and event handlers are refused.

= What happens if I revoke access? =

Every connected app stops working immediately and every token issued before that
moment is void. The change log and the copies are kept.

= Does it work with Elementor or WooCommerce? =

Yes, when those plugins are active. Elementor pages can be read and edited through
Elementor's own data, and WooCommerce products can be updated; orders can be listed
without customer details.

= Is there a paid version? =

There is an optional add-on for agencies, Pressley Pro, sold separately. It does not
unlock anything in this plugin: it adds a record of who approved each change and with
which role, exports, monthly reports for clients, and longer retention. This plugin
works completely without it, and no feature of this plugin will ever be removed or
limited to push you towards it.

= How do I report a security issue? =

Privately, please, not in the support forum. Pressley takes part in Patchstack's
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
6. Permissions: areas, locked pages and staging-first.

== Changelog ==

= 0.5.1 =
* Fixed: WordPress.org review checks — no mb_chr(), table names passed to queries with the %i placeholder, third-party hook names (WPML, Rank Math) documented.

= 0.5.0 =
* Added: the pressley_tool_result filter, so an add-on can mask personal data in what the assistant reads.

= 0.4.0 =
* Added: more extension points for add-ons — the pressley_tool_groups, pressley_authorize_tool and pressley_before_approve filters, the pressley_foreign_ability_ran action, and the connection a call came from. Like the others, they can only make Pressley stricter.
* Changed: a tool that ends up changing nothing (a dry run, or an item already as asked) no longer leaves an empty line in the change log.

= 0.3.0 =
* Added: extension points for add-ons — the PRESSLEY_API_VERSION constant, the pressley_booted action, and the pressley_requires_approval and pressley_retention_days filters. Add-ons may only make Pressley stricter or keep copies longer, never the opposite.
* Changed: the Claude Desktop extension (.mcpb) is no longer bundled in the plugin. The connector address replaces it; Claude Desktop can still use the access key.
* Changed: tested with WordPress 7.1.

= 0.2.2 =
* Added: the plugin is now its own connector — an MCP endpoint and a full OAuth 2.1 server, so Claude and ChatGPT connect with one address and one click, with no code, file or extension.
* Added: connected apps are listed, each with its own Disconnect.
* Added: the Connection screen checks from your browser whether the server blocks the addresses the assistant needs or strips the Authorization header.
* Added: user guide in English, Catalan, Spanish and French.
* Changed: the access key is now the secondary path, for Claude Code, Cursor and local models.
* Changed: every remaining message is translated into Catalan, Spanish and French.
* Changed: Pressley's policy for other plugins' abilities is enforced on the connector and on the Abilities REST API, since WordPress 6.9 does not fire the filters it relied on.
* Security: the authorization screen names an app by the address it returns to; client registration is rate-limited; revoking access voids every token and code issued before it; refresh tokens have a one-minute grace period and a reused token closes the connection.

= 0.1.0 =
* First release.

== Upgrade Notice ==

= 0.5.0 =
One more extension point for add-ons; nothing changes in how Pressley works.

= 0.4.0 =
Prepares Pressley for add-ons; nothing changes in how it works. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.

= 0.3.0 =
Prepares Pressley for add-ons; nothing changes in how it works. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.

= 0.2.2 =
Connect Claude or ChatGPT with one address and one click. Upload the new zip and choose "Replace current with uploaded" — do not delete the plugin to update it.
