=== Pressley Pro ===
Contributors: nexeandorra
Requires at least: 6.9
Tested up to: 7.1
Requires PHP: 8.1
Requires Plugins: pressley
Stable tag: 0.5.0
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

The record agencies answer for: who approved each AI change, with which role, and whether an assistant touched it again.

== Description ==

Pressley Pro is an add-on for the free Pressley plugin. It does not unlock anything in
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

= Jobs a business recognises =

* The menu or price list from a photo or PDF, with a readable diff: [pressley_menu].
* Opening hours in one place, with holiday closings that expire by themselves and
  data for search engines: [pressley_hours], [pressley_open_now], [pressley_hours_notice].
* Product prices from a spreadsheet, with a dry run first and one Undo for all.

= When a licence expires =

Pro stops adding new behaviour. What it recorded stays in Pressley's change log, and
can be exported for 30 more days. Pressley's own protections are not affected.

== Changelog ==

= 0.5.0 =
* Connection scopes and drafts only, personal data masking, bulk find and replace, SEO in bulk, approval for a date, the report e-mailed monthly, signed exports, redaction, legal hold and white label.

= 0.4.0 =
* Policy per connection, quiet hours, protection against hidden instructions, two approvers for key pages, rules for other plugins' abilities, restore points, approval by e-mail link, the agency hub with policy templates, the site check, the menu, opening hours and the price import.

= 0.3.0 =
* First version: the dossier, the approval lock, 90-day retention, CSV export and the monthly client report in four languages.
