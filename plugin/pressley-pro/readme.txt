=== BeNexe Pressley Pro ===
Contributors: rasklat
Requires at least: 6.9
Tested up to: 7.2
Requires PHP: 8.1
Requires Plugins: benexe-pressley
Stable tag: 0.5.5
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

The record agencies answer for: who approved each AI change, with which role, and whether an assistant touched it again.

== Description ==

BeNexe Pressley Pro is an add-on for the free BeNexe Pressley plugin. It does not unlock anything in
Pressley — every safety feature stays in the free plugin — and it adds what an agency
needs to answer for the AI changes it makes on clients' sites.

= The dossier =

For every change Pressley logs, Pro records:

* whether an assistant or a person made it, through which app, and the model when the
  caller reports it;
* who asked for it;
* whether it created the item or modified it;
* whether a person approved or rejected it, with their name and WordPress role, or
  that it went live without review;
* whether an assistant changed the same item again after a person approved it.

Guidance on AI transparency treats a human review as void once AI changes the content
again afterwards. Pro marks those cases and, with the approval lock on, prevents them:
once a person approves a change to a page or product, the assistant's next change to
it waits for approval too.

= Exports and reports =

* CSV export of the dossier for any period.
* A monthly report for the client in English, Catalan, Spanish or French, ready to
  print or save as PDF. Studio and Agency plans add the agency's name and logo.
* Copies of changes kept 90 days.

= Policy =

* Each connection: read-only, drafts only, every change for review, or the usual
  access; limited to parts of the site and to the addresses you list; an end date
  (24 hours, 7 or 30 days); a daily limit of changes.
* Personal data (e-mails, phones, IBANs, cards) masked in what other plugins hand to
  the assistant.
* Quiet hours: changes made then wait for approval.
* Hidden instructions: after the assistant reads visitors' text (comments, reviews,
  form entries), its changes wait for approval for 30 minutes.
* Two people must approve changes to the front page and the pages you choose.
* Other plugins' abilities: block any of them; new ones after an update stay blocked
  until you review them.

= Operations =

* Restore points: go back to "before the summer menu" in one click.
* Approve a change for a date: "the new prices from 1 January".
* Find and replace across the site, and SEO titles and descriptions in bulk, with a
  dry run first and one Undo.
* Signed exports that show any tampering, redaction, and legal hold.
* The monthly report e-mailed to the client; your agency's name in the menu.
* Approval by e-mail link, for clients without a WordPress account.
* A hub for agencies: every client site's waiting changes, figures and site check in
  one screen; approve or reject from there; copy one site's rules to all (Agency).
* Site check after every update: e-mail and notice when a key page breaks.

= Site design =

Changes to the whole site's design are not part of the free plugin, which works on
content only. Pro adds them as a Design area on BeNexe Pressley → Permissions (off until you
switch it on), with the same copy before every change, approval mode, change log and
Undo as every other tool. Changes marked structural are held back on the live site
unless you allow them.

* theme-mods-get, theme-mods-update: the customizer options of a classic theme.
* widgets-list, widget-update: the text of block, text and custom HTML widgets.
* custom-css-get, custom-css-update: the theme's Additional CSS (no HTML, imports or
  script-like values).
* global-styles-get, global-styles-update: colours, fonts and styles of a block theme.

= More image services =

The free plugin creates images only through WordPress's own AI client. Pro adds
Hugging Face, OpenAI and any OpenAI-compatible images API as choices in BeNexe Pressley →
Images, with your own API key (stored encrypted by the free plugin) and the same
monthly cap. Only the description of the image, its size, the model name and your
key are sent, and only when an image is asked for. Hugging Face:
https://huggingface.co/terms-of-service, https://huggingface.co/privacy. OpenAI:
https://openai.com/policies/business-terms, https://openai.com/policies/privacy-policy.

For these, the assistant's role also gets the edit_theme_options capability while
Pro is active and licensed.

= Jobs a business recognises =

* The menu or price list from a photo or PDF, with a readable diff: [pressley_menu].
* Opening hours in one place, with holiday closings that expire by themselves and
  data for search engines: [pressley_hours], [pressley_open_now], [pressley_hours_notice].
* Product prices from a spreadsheet, with a dry run first and one Undo for all.

= Licence =

Paste the licence key you received after buying (PRSLY-XXXX-XXXX-XXXX-XXXX) in
BeNexe Pressley → Pro and press Activate. The same screen shows the plan, expiry date and
how many sites use the licence, and lets you check it again or deactivate it on this
site to free the place for another one.

The key is checked with BeNexe's licence server (portal.ne-xe.com) when you activate,
check or deactivate it, and once a day. Only the key, this site's address and name,
and the WordPress and BeNexe Pressley Pro versions are sent. If the server cannot be reached,
the licence keeps its last known state.

Updates of BeNexe Pressley Pro come from the same server and appear in Dashboard → Updates
like any other plugin. Without an active licence you still see that a new version
exists, but it can only be installed after renewing.

= When a licence expires =

Pro stops adding new behaviour. What it recorded stays in Pressley's change log, and
can be exported for 30 more days. Pressley's own protections are not affected.

== Changelog ==

= 0.5.5 =
* Renamed to BeNexe Pressley Pro. It now requires the free plugin under its new slug, benexe-pressley: install BeNexe Pressley 0.5.5 first. Folder, licences and settings are unchanged.

= 0.5.4 =
* Image services other than WordPress's AI client (Hugging Face, OpenAI, OpenAI-compatible) move from the free plugin to Pro. A site that already used one keeps its settings and key.

= 0.5.3 =
* Renamed to Nexe Pressley Pro, to match the free Nexe Pressley plugin. Folder, licences and updates are unchanged.

= 0.5.2 =
* Design tools (theme options, widgets, custom CSS, global styles) are now part of Pro. Requires the free Nexe Pressley plugin.

= 0.5.1 =
* Licence keys from Nexe: paste the key, see the plan, sites used and expiry, check or deactivate per site. Automatic updates from Nexe's server for sites with an active licence.

= 0.5.0 =
* Connection scopes and drafts only, personal data masking, bulk find and replace, SEO in bulk, approval for a date, the report e-mailed monthly, signed exports, redaction, legal hold and white label.

= 0.4.0 =
* Policy per connection, quiet hours, protection against hidden instructions, two approvers for key pages, rules for other plugins' abilities, restore points, approval by e-mail link, the agency hub with policy templates, the site check, the menu, opening hours and the price import.

= 0.3.0 =
* First version: the dossier, the approval lock, 90-day retention, CSV export and the monthly client report in four languages.
