# Pressley: competition, feature gaps, selling from Andorra, and pricing

Research date: 2026-11-25. Every source in the "Sources" section was accessed on 2026-11-25.
Numbers in square brackets refer to that list. "n/s" means "not stated on the page I read".
Prices are quoted in the currency the vendor publishes (mostly USD); I have not converted them.

## Executive summary

1. The category is no longer empty. A WordPress.org search for "mcp" returns about 1,070 plugins [1], and an independent survey counted 143 that mention MCP as of 2026-09-29 [44]. "Connect Claude or ChatGPT to WordPress safely" is the exact pitch of at least 20 actively maintained plugins.
2. The leaders are free and backed by large vendors: Vibe AI / WPVibe by SeedProd (100,000+ installs), AI Engine (90,000+), the official MCP Adapter (80,000+), Easy MCP AI by Themeisle (50,000+, every tool free), Jetpack (3M+, now titled "AI Agents & MCP") and Elementor itself (10M+, "Agent Ready") [1].
3. Permission switches, undo, a change log and a guided connection are now table stakes. Easy MCP AI, Royal MCP, Cowboy MCP, Agent Abilities and AI Engine all ship them in the free version [3][6][9][14][17].
4. Pressley's real differentiators are narrower than the brief assumes: an automatically created low-privilege user, a list of locked pages, a staging-first rule, orders without customer data, Catalan/Spanish/French UI, one local server for many sites, and a local agency behind it.
5. Pressley is behind on: OAuth sign-in for claude.ai and ChatGPT web connectors (nearly every leader has it), SEO-plugin, ACF, forms and WPML/Polylang integrations, a drafts-only/approval mode, Elementor V4 (Atomic), and it has no installs or reviews.
6. Paid prices in this category cluster at USD 59 to 99 per year, usually for 3 to 5 sites, not one. A single-site price of EUR 99 is above the market; EUR 59 for one site matches AI Engine Pro, which bundles far more [7].
7. Recommended ladder: Free on WordPress.org; Pro 1 site EUR 49/year; Pro 5 sites EUR 99/year; Agency 25 sites EUR 199/year; Agency 100 sites EUR 349/year. Launch: first 100 buyers at EUR 39 with the renewal price locked. No lifetime plan at launch.
8. Selling from Andorra: Freemius is the only merchant of record I could confirm lists Andorra as a supported seller country [69]. Stripe does not operate in Andorra [74], which rules out Stripe Managed Payments and most Stripe-based stacks. Lemon Squeezy has closed sign-ups and shuts down on 2027-03-31 [70][71].
9. The plugin alone is unlikely to be a business at these prices against free competitors. Its stronger role is as the entry product for Nexe's managed service, where comparable offers sell for USD 39 to 99 per site per month [65] and EUR 50 to 150 per month locally [66][67].
10. Main risks: Elementor says V3 support for its own MCP is coming "soon" [27]; the WordPress AI team plans admin-enabled MCP and "agent identity" in the AI plugin [22]; and one security incident in a product that creates credentials would be costly.

---

## 1. Direct competitors

### 1.1 What WordPress itself now provides

| Item | Status on 2026-11-25 | Source |
|---|---|---|
| Abilities API | In core since WordPress 6.9. | [20] |
| MCP Adapter (official plugin) | v0.7.2, 80,000+ installs, last updated 2026-11-19, still 0.x with breaking changes in 0.6.0 and 0.7.0. No settings screen, no undo, no OAuth (Application Passwords). It ships no content tools: "you also need abilities on the site for this to be useful". Translated into French, German, Japanese, Portuguese (Brazil), Turkish. | [1][20] |
| Connection experience | Elementor's own blog describes the Adapter as having "no setup screen": you create an application password and edit the client config by hand. This is the gap every third-party plugin fills. | [29] |
| Core roadmap, 7.2 (early December 2026) | AI features stay in the separate AI plugin until they "demonstrate clear adoption and practical value". Planned in the AI plugin: MCP Adapter updated to the latest spec, administrators enable MCP through the AI plugin, work on abilities and "agent identity". Planned in core 7.2 security: Application Password UX changes, an email notification when a password is added, "safer default role handling", and a Secrets API proposal. | [22] |
| Automattic `wordpress-mcp` | Archived on 2026-09-17, README says deprecated; points to the MCP Adapter. 946 stars. | [23] |
| WooCommerce MCP | Official product and order abilities, reported as a developer preview; its docs recommend a dedicated low-privilege user. Third-party report only. | [46] |

Reading: core will not ship an end-user "connect your assistant" product in 7.2, but the official stack keeps absorbing the plumbing. Pressley registering its tools through the Abilities API is the right architectural bet.

### 1.2 Commercial facts

Install counts, ratings and update dates are from the WordPress.org plugin API [1] unless another source is given.

| Product (vendor) | What it is | Free vs paid | Current price and billing unit | Installs / rating | Last update |
|---|---|---|---|---|---|
| Easy MCP AI (Themeisle) | Self-hosted MCP server, 280+ tools, OAuth 2.1, no relay | Entirely free; "includes all 280+ tools" | USD 0. No paid tier found [3][41] | 50,000+ / 4.9 (18) | 2026-11-24 |
| Vibe AI / WPVibe (SeedProd) | Plugin plus mandatory hosted relay | Free plan, paid plans raise a daily allowance | Free 100 tool calls/day; Pro USD 99/yr (500/day); Power USD 299/yr; Agency USD 599/yr; Scale USD 899/yr. Per account, sites unlimited [5] | 100,000+ / 5.0 (224) | 2026-11-23 |
| AI Engine (Meow Apps) | Chatbot plus MCP server, 140+ tools, in-admin chat | MCP server free "with no monthly fee and no usage cap"; Pro adds Elementor, WooCommerce extras, WPML/Polylang, plugins/themes/database tools [6] | Pro USD 59/yr (1 site), USD 79/yr (5), USD 149/yr (20); lifetime USD 299 to 799 [7]. A third-party article dated 2026-10-20 lists USD 69/99/179 instead [8]; I trust the vendor page | 90,000+ / 4.9 (882) | 2026-11-25 |
| MCP Adapter (WordPress.org) | Official bridge, no tools of its own | Free | USD 0 | 80,000+ / 5.0 (3) | 2026-11-19 |
| Royal MCP (Royal Plugins) | Self-hosted, 400+ tools, OAuth, 72-hour undo | Free core; Pro adds bulk operations, Elementor/Divi authoring, 7-day undo, 90-day audit log, per-connection profiles [12] | Pro reported as USD 79 per site per year (founding) and USD 149 regular [10][11]. Vendor page now shows "Royally" plans that include Pro: Solo USD 89/yr (3 sites), Freelancer USD 249/yr (10), Studio USD 390/yr (50), Agency USD 790/yr (250) [13] | 10,000+ / 5.0 (7) | 2026-11-23 |
| miniOrange Secure MCP Server | 743 tools, gateway-metered | 489 tools free, 254 Pro | Free 100 requests/day; Pro USD 79/yr (500/day); Business USD 149/yr (1,500/day, human approval, data masking); Enterprise USD 299/yr. "Early bird" prices, unlimited sites, top-ups USD 10 per 1,000 requests [16] | 10,000+ / 5.0 (11) | 2026-11-25 |
| Uncanny Automator MCP | Automation plugin with MCP via hosted relay | Free 150 tool uses/day; Pro unlimited | Pro price not on listing [37] | 40,000+ / 4.9 (157) | 2026-11-23 |
| Enable Abilities for MCP | Toggle UI on top of the MCP Adapter, 114 abilities | Free (donations) [33] | USD 0 | 7,000+ / 5.0 (19) | 2026-11-18 |
| WSP MCP | 200+ tools, "100% free ... no paid version" [36] | Free | USD 0 | 3,000+ / 5.0 (10) | 2026-11-25 |
| Cowboy MCP | Up to 203 tools, undo journal, "No Pro tier, no credits" [14] | Free | USD 0 | 2,000+ / 5.0 (9) | 2026-11-20 |
| Agent Abilities for MCP | 229 abilities, all off by default, audit log | Free, "There's no paid tier" [17] | USD 0 | 1,000+ / 4.8 (5) | 2026-11-23 |
| Flex MCP (StifLi) | 122+ tools, undo, in-admin chat | Free; own AI keys for chat [32] | USD 0 | 900+ / 5.0 (4) | 2026-10-13 |
| EMCP Tools (EMCP Lite + Pro) | Elementor-focused, 165 tools free, 606 in Pro, sold through Freemius | Lite free | Starter USD 39.99/yr (3 sites); Pro USD 79.99/yr (10); Business USD 119.99/yr (100); Agency USD 149.99/yr (unlimited, white label). Lifetime exists, price n/s. Black Friday 40% off [18][19] | 500+ / 5.0 (4) | 2026-11-24 |
| GripMCP | New (published 2026-11-13), sold through Freemius | Free "Explorer" | Creator USD 59/yr (5 sites); Operator USD 149/yr (25 sites, WooCommerce, Elementor, WP-CLI); Fleet USD 349/yr (50 sites) [38][39] | fewer than 10 / none | 2026-11-16 |
| IATO MCP | 65 tools, SEO and Elementor (including Atomic), rollback | Free; extra crawl tools need an IATO account [34] | n/s | 200+ / none | 2026-11-21 |
| SiteSkite | MCP plus backups, sandboxes, fleet dashboard, white label | Site MCP free; platform by account | "plans from $2.99/month" per a third-party test [44]; vendor price n/s [35] | 200+ / 5.0 (7) | 2026-11-18 |
| AcrossAI MCP Manager | 357+ abilities on the MCP Adapter | Free core, Pro add-on [40] | n/s | 100+ / 5.0 (1) | 2026-11-22 |
| Novamira | Developer tool: PHP execution, files, WP-CLI. Not on WordPress.org | Free core (AGPL) | Pro EUR 49 or EUR 69/yr for 3 sites (sources conflict), Agency EUR 149/yr (1,000 sites), Agency Lifetime EUR 299 [41][42] | n/a | n/a |
| Respira for WordPress | Edits on a duplicate page, approval, 90-day undo, 19 builders | 7-day trial | Maker EUR 9/month (1 site); Builder EUR 238/yr for 10 sites, or EUR 30/month [43] | n/a | n/a |
| Elementor MCP (official) | Built into Elementor 4.3+; creates editable Atomic structures | "Connecting is free"; Pro elements need a paid plan; some features need the free Angie plugin | Listed in plans from Essential USD 60/yr (1 site) to Expert USD 159/yr (25 sites) [26][27] | 10M+ (Elementor) | 2026-11-24 |
| Elementor Angie | In-admin agent; "Angie MCP" for external clients since v1.1.14 | Free tier with daily credits; "you cannot purchase additional Angie credits" | USD 0 for now [30][31] | 200,000+ / 3.3 (20) | 2026-11-25 |
| Jetpack AI Agents & MCP / WordPress.com MCP | Hosted MCP through a WordPress.com account; 181 tools on the Claude connector | Free vs paid for the MCP part is not stated on the Jetpack listing | Sources conflict: "all paid WordPress.com plans and any Jetpack AI or Complete-connected site" (search snippet) versus "every WordPress.com plan, free sites included" [46]. The Claude connector page says "any site built on WordPress.com or through the Jetpack plugin" [24][25] | 3M+ / 3.8 (2,415) | 2026-11-03 |
| InstaWP InstaMCP | 43 tools, hosting-bound | Included with hosting | USD 2 to 45 per site per month; only for InstaWP-hosted sites [45][47] | n/a | n/a |
| Hostinger AI plugin / Hostinger Agent | In-admin agent plus site MCP server | Included with Business and Cloud hosting; Hostinger only | No separate price [48][49] | n/a | n/a |
| SiteGround AI Agent for WordPress | Agent for WordPress/WooCommerce; also connects external sites | Included for SiteGround clients; external pricing n/s | n/s [49] | n/a | n/a |
| WP Engine | Smart Search AI MCP, read-only | Via sales | n/s [45] | n/a | n/a |
| Kinsta | No first-party MCP found; a build-your-own tutorial | n/a | n/a [45] | n/a | n/a |
| Divi AI / Divi Agent | In-builder agent | USD 5 of agent usage per month included with Divi AI or Divi Pro, per account; top-ups | Metered by tokens [51] | n/a | n/a |
| 10Web | AI site builder with hosting | Free plan; hosting-bound | AI Starter USD 10/month up to Agency Core USD 80/month; credits [50] | n/a | n/a |
| Bricks | Experimental AI abilities through the Abilities API from Bricks 2.4 | Part of Bricks | Search result only [53] | n/a | n/a |
| Kadence AI | Credits for content and layout generation, not an agent | Credits by plan (250 lifetime on free) | Search result only [52] | n/a | n/a |
| elementor-mcp-agent (npm, MIT) | Multi-site Elementor MCP server with snapshots and rollback | Free | Search result only; page returned 403 [55] | n/a | n/a |
| abilities-mcp (@wickedevolutions) | Node stdio server, multi-site routing, OAuth or Application Password, `.mcpb` bundle for Claude Desktop | Free | Search result only [54] | 174 npm downloads when indexed | v1.5.4 |

Not included because they are a different product: ZipWP (site generator; pricing page did not load), CodeWP (code generator; status not verified).

### 1.3 Feature matrix against Pressley's claims

Y = stated on the listing, P = partial, N = stated as absent, n/s = not stated. "Translations" shows Catalan / Spanish / French completeness of the plugin strings on translate.wordpress.org where I checked [84].

| Product | AI permission controls | Snapshots / undo | Change or audit log | Dedicated restricted user | Page locks | Multi-site | Guided connect / OAuth | Approvals or drafts-only | Elementor | WooCommerce | SEO plugins | ACF | Forms | WPML / Polylang | ca / es / fr |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Pressley (per brief)** | Y, by area | Y, 30 days, every write | Y, before/after, undo and re-apply | **Y, created for you** | **Y** | Y, one server, many sites | Y wizard; Application Password; no OAuth | P, staging-first for structural changes | Y, V3 | Y, orders without customer data | N | N | N | N | Y / Y / Y |
| Easy MCP AI [3] | Y, per tool and per token | P, before/after history, retention n/s | Y, 30 days | P, runs as chosen user | N ("cannot restrict access to individual posts") | P, per subsite | Y, guided, OAuth 2.1 | P, draft and strict modes | P | Y, 47 tools | Y | Y | P | n/s | 0% / 2% / 0% |
| Vibe AI [4] | N, follows the connected user | P, revisions and theme backups | Y, approval log, 1,000 entries | N | N | Y, unlimited sites, bulk updates | Y, guided, relay | Y, approval with dry run | Y | Y, bulk edits | N | Y | N | n/s | 0% / 0% / 0% |
| AI Engine [6] | P, tool sets, read-only | Y | Y, 30 days | P, own account per person | N | n/s | Y, OAuth | Y, drafts-only, asks before delete | Pro | Y | Y | Y | Pro | Pro | 0% / 56% / 61% |
| Royal MCP [9][12] | Y, full / read-only / drafts-only per app | Y, 72 hours (7 days Pro) | Y | n/s | N | N, per site (fleet via Royally) | Y, OAuth | Y | Y (authoring in Pro) | Y | Y | Y | Y | P | 0% / 0% / 0% |
| miniOrange [15][16] | Y, per tool and per role | P | Y | P, role-based | P, conflict lock only | P | Y, OAuth 2.1 | Business plan | Y | Y | Y | Y | Y | Pro | n/s |
| Cowboy MCP [14] | Y, per key | Y, 7 days, plus database checkpoints | Y, 30 days | N | N | N | Y, OAuth | Y, safe mode, dry run | Y, 7 tools | Y, 40 tools | Y | Y | Y | n/s | n/s |
| Agent Abilities [17] | Y, all off by default | P, 25 tools, 30 days | Y, CSV export | Y, agent user on the Application Password route | N | P, one connector per site | Y, 3 steps, OAuth | Y, "Needs review" queue | N, refuses builder pages | Y, 52 abilities | Y | Y | N | n/s | n/s |
| WSP MCP [36] | Y, per tool | n/s | Y, 90 days | N | N | N | Y | N | Y | Y | Y | Y | Y | n/s | n/s |
| EMCP Lite [18] | Y | P, where supported | Y | N | N | N | Y, OAuth | N | Y, 64 tools | N | P | Y | P | N | n/s |
| GripMCP [38] | P, capability-based | P, revisions | Y, 3 to 90 days by plan | P, recommended, not created | N | by licence | Y | Y, "Ask me first" | Operator plan | Operator plan | n/s | n/s | n/s | n/s | n/s |
| Elementor MCP [27][28] | P, administrators only | n/s | n/s | N | N | per site | Y, in-plugin steps | Y, always a draft | Y, Atomic (V4) only; V3 "soon" | via Angie | via Angie | via Angie | via Angie | n/s | n/s |
| WordPress.com / Jetpack MCP [24][25][45] | Y, per operation | P, VaultPress restore, 30-day reversible deletes | Y, activity log filterable to AI actions | N | N | Y, one account | Y, OAuth | Y, ask before every change | n/s | n/s | n/s | n/s | n/s | n/s | n/a |
| Respira [43] | n/s | Y, 90 days, edits on a duplicate | n/s | n/s | n/s | 1 to 250 site slots | n/s | Y | Y, 19 builders | n/s | n/s | n/s | n/s | n/s | n/a |

### 1.4 What independent testing says buyers should care about

A test of 21 plugins on a live site (run in September 2026, published by InstaWP, which sells a competing product) judged them mainly on: risky tools off by default, scoped credentials instead of full application passwords, undo that actually covers the changed object, honest success and failure reporting, self-hosted versus relayed traffic, and small tool lists. Problems it counted: false success or failure status (4 plugins), exposed secrets (4), breaking other MCP plugins (3), readme promises the code did not keep (3), undo that damaged data or skipped tools (2) [44].

Two consequences for Pressley: a small, accurate tool set and a snapshot that is proven to restore are worth more than a tool count, and reviewers mark down products that rely on plain application passwords.

---

## 2. Indirect competitors and price anchors

### 2.1 Peace-of-mind plugins (logs, backups, rollback)

| Product | Price | Unit | Source |
|---|---|---|---|
| WP Activity Log (Melapress) Premium | USD 139 (1 site), 249 (5), 349 (10), 449 (25) | per year | [56] |
| Simple History Premium | USD 79 (1 site), 199 (5), 299 (10), 499 (50) | per year | [57] |
| UpdraftPlus Premium | USD 70 (2 sites), 95 (10), 145 (35), 195 (unlimited) | per year | [58] |
| BlogVault | Personal USD 99 list (USD 49.50 on current 50% offer) for 1 site; 5 sites USD 149.50 on offer | per year | [59] |
| WP Umbrella | EUR 1.99 per site per month (about EUR 24/yr); backups 50 days, updates with rollback, white-label reports; lists "MCP & Public API" | per site per month | [60] |
| ManageWP | Backups USD 2 per site per month; most other add-ons USD 1 | per site per month | [62] |
| MainWP Pro | USD 199/yr (page also shows USD 149), USD 29/month, USD 599 lifetime, unlimited sites | per account | [61] |

A site owner already accepts USD 70 to 140 per site per year for a log or a backup product. But that buyer gets the log or the backup for the whole site, not only for AI changes, and several MCP competitors include "undo plus log" at no charge.

### 2.2 Maintenance with edits included

| Provider | Price | What it includes | Source |
|---|---|---|---|
| GoWP | Free; USD 39 per site per month (15 "AI edits"); USD 99 per site per month (50 AI edits and 5 human edits) | Updates with visual checks, daily backups (90 days), security; extra AI edits USD 30 per 10; white label USD 49/month per agency | [65] |
| WP Buffs | USD 89 (no edits), USD 179 ("unlimited website edits"), USD 239, USD 359 per month | One site per plan. The page still showed an offer ending 2025-12-03, so it may be stale | [63] |
| SiteCare | Gold USD 435/month (5 content edits and 5 quick fixes); Diamond USD 2,190/month | Includes hosting; development USD 189/hour | [64] |
| Spain (general range) | EUR 50 to 150 per month for a simple site; plans from EUR 30 | GoDaddy Spain article, search summary only | [66] |
| France (regional agency article) | EUR 60 / 150 / 400 excl. VAT per month; extra hours EUR 60 to 90 excl. VAT | Kolonell (Nantes, Nice), commercial content, search summary only | [67] |

GoWP is the most relevant anchor: it already sells "AI edits" as the unit of a care plan. That is the shape of Nexe's managed service, and it sits at 10 to 25 times the annual price of a plugin licence.

---

## 3. Gap analysis

### 3.1 What Pressley has that competitors mostly lack

| Differentiator | How rare it is | Honest strength |
|---|---|---|
| Dedicated low-privilege user created by the wizard, limited to Application Password access | Rare. Agent Abilities offers an agent user on one route [17]; GripMCP and the WooCommerce docs only recommend one [38][46]; most run as the connecting administrator | Strong and easy to explain |
| List of locked pages the AI can never modify | Not found elsewhere. Easy MCP AI states it cannot restrict individual posts [3]; miniOrange's "page lock" is only a conflict check [15] | Strong, concrete, demo-friendly |
| Snapshot before every write, 30 days, with undo and re-apply | Matched or beaten: Agent Abilities 30 days for 25 tools [17], Respira 90 days [43], Cowboy 7 days [14], Royal 72 hours free and 7 days Pro [10] | Parity. Only a differentiator if it is proven to cover every tool, including Elementor data |
| HTML safety (no scripts, iframes, handlers; existing embeds preserved) | GripMCP refuses injected code [38]; embed preservation not seen elsewhere | Moderate; hard to market |
| Staging-first rule for structural changes | Rare. Respira edits a duplicate [43]; SiteSkite has sandboxes [35] | Moderate; needs a staging site to exist |
| WooCommerce orders read-only without customer data | Not seen. Most competitors expose orders and customers | Strong for a GDPR-minded European buyer |
| UI in Catalan, Spanish, French, English | Verified gap: Easy MCP AI, Vibe AI and Royal MCP are at 0% to 2% in all three; AI Engine is 56% Spanish, 61% French, 0% Catalan [84] | Strong locally, irrelevant globally |
| One server for many sites, encrypted vault, no-plugin "light" mode, WP-CLI over SSH | Partial overlap: abilities-mcp and elementor-mcp-agent route multiple sites [54][55]; WPVibe and WordPress.com do it by account [4][25] | Strong for agencies and developers, invisible to an SME owner |
| A local agency that will do it for you | None of the plugin vendors offers this in the target languages | The strongest commercial differentiator |

### 3.2 What competitors have that Pressley lacks

Ranked by how many of the 13 products in the matrix show it, then by apparent buyer value.

| # | Missing in Pressley | Seen in | Buyer value | Note |
|---|---|---|---|---|
| 1 | OAuth 2.1 sign-in from claude.ai and ChatGPT (no local install) | Easy MCP AI, AI Engine, Royal, Cowboy, miniOrange, Agent Abilities, EMCP, WSP, Flex, IATO, WordPress.com | Very high for non-technical owners | Reviewers also penalise plain application passwords [44] |
| 2 | Approvals, drafts-only mode, or preview before apply | Vibe AI, Royal, Cowboy, AI Engine, Agent Abilities, GripMCP, Respira, Elementor MCP, WordPress.com, miniOrange (paid) | High | Pressley's staging rule covers only structural changes |
| 3 | SEO plugin fields (Yoast, Rank Math, AIOSEO, SEOPress) | Easy MCP AI, AI Engine, Royal, Cowboy, miniOrange, Agent Abilities, WSP, Enable Abilities, IATO, SiteSkite | High; the most common first use | Small to build |
| 4 | ACF and custom fields | Easy MCP AI, AI Engine, Royal, Cowboy, miniOrange, Agent Abilities, WSP, EMCP, Vibe AI | High on agency-built sites | |
| 5 | Per-connection access profiles (read-only, drafts-only, custom tool list per client) | Easy MCP AI, Royal, Cowboy, Agent Abilities, AI Engine | Medium to high | Pressley's switches are site-wide per the brief |
| 6 | Forms (Contact Form 7, WPForms, Gravity, Fluent) | Royal, Cowboy, miniOrange, WSP, AI Engine (Pro) | Medium | Reading entries raises personal-data questions |
| 7 | WPML / Polylang | AI Engine (Pro), miniOrange (Pro), Enable Abilities | Medium globally, high in Andorra, Catalonia and France | Sold as a paid feature by two vendors |
| 8 | Bulk operations with dry run (prices, stock, site-wide replace) | Royal Pro, Vibe AI, Angie, BEAR/WOLF bulk editors [1] | Medium to high for shops | |
| 9 | Elementor V4 (Atomic), other builders (Divi, Bricks) | Elementor MCP, EMCP, IATO, Royal Pro, Respira, GripMCP | Rising | Elementor's own MCP is V4-only today, which leaves V3 to third parties for now [27] |
| 10 | Agency fleet dashboard and white label | Vibe AI, SiteSkite, EMCP Agency, Royally, GoWP | High for agencies only | |
| 11 | In-dashboard chat | AI Engine, Flex MCP, Angie, Hostinger, SiteGround | Medium | Needs API keys and cost controls; large effort |
| 12 | Log export (CSV), longer retention tiers | Agent Abilities, GripMCP, Royal Pro | Low to medium | Cheap to add |
| 13 | AI usage and cost controls | Only products with their own chat (AI Engine, Rapls) | Low for an MCP product | Not applicable while the user's own assistant pays |
| — | Visual before/after screenshots | Not found in any listing I read | Unknown | A possible differentiator, not a gap. Not verified exhaustively |
| — | Scheduling | Basic post scheduling appears in content tools (for example Postnova [1]) | Low | |

### 3.3 Recommended additions for selling online

| Priority | Addition | Why | Effort |
|---|---|---|---|
| 1 | OAuth 2.1 (PKCE) remote endpoint in the plugin, with "Connect to Claude" and "Connect to ChatGPT" buttons | Removes the local install for the SME owner and matches every leader | L |
| 2 | Drafts-only / "needs review" mode with a preview link and approve or discard in wp-admin | The feature owners understand fastest; present in most competitors | M |
| 3 | SEO fields for Yoast and Rank Math (then AIOSEO, SEOPress) | Most common request; small surface | S |
| 4 | ACF and registered post meta read/write | Unlocks agency-built sites | S to M |
| 5 | WPML / Polylang awareness (create and link translations) | Fits the Catalan/Spanish/French market and reinforces the language story; competitors charge for it | M |
| 6 | Per-connection profiles (read-only, drafts-only, custom) with per-connection revoke | Cheap extension of the existing permission screen | S to M |
| 7 | Bulk changes with dry-run preview and a single undo (WooCommerce prices and stock, site-wide text replace) | Clear Pro value for shops | M |
| 8 | Before/after screenshot in the change log, and a published restore test covering every tool | Turns "undo" from parity into proof; no competitor shows it | M |

Elementor V4 support is deliberately not in the first eight: it is large, and Elementor's own MCP already covers V4. Keeping V3 working well is the nearer-term opening.

---

## 4. Selling it online from Andorra

### 4.1 Platforms

| Option | Fees | Merchant of record, EU VAT | Licence keys and WordPress updates | Andorra-based seller |
|---|---|---|---|---|
| **Freemius** | 3.8% + USD 0.50, "+ gateway fees", plus 2.3% for the WordPress product. No monthly fee [68] | Yes. Collects and remits EU and UK VAT and US sales tax, validates VAT numbers [68] | Yes. Licensing, multi-site licences, updates SDK, checkout, customer portal, affiliates; "WP.org-compliant GPL SDK" [68] | **Supported.** Andorra is in the "Supported Countries for Payouts" list. Payout by PayPal, Payoneer, wire (SWIFT/IBAN) or Wise; USD 100 minimum, monthly [68][69] |
| Lemon Squeezy | 5% + USD 0.50 [71] | Yes | Licence keys, no WordPress SDK | **Not an option.** "No longer accepting new sign-ups and will shut down on March 31, 2027". Andorra was also absent from the bank-payout list [70][71] |
| Stripe Managed Payments | 3.5% on top of standard Stripe fees [75] | Yes | None for WordPress | **Not available.** Needs a Stripe account, and Andorra is not on Stripe's country list [74] |
| Paddle | 5% + USD 0.50 [72] | Yes | None for WordPress; you build licensing and updates yourself | **Probably, not confirmed.** Paddle "works with software businesses anywhere in the world" except a list of unsupported countries, and Andorra is not on that list [73]. No page states Andorra explicitly |
| EDD + Software Licensing (self-hosted) | Professional pass EUR 209.65/yr (discounted price shown) includes Software Licensing and subscriptions [76], plus gateway fees | No. Nexe is the seller and must handle VAT | Yes, mature | **Blocked on the gateway.** Stripe is unavailable [74]; PayPal operates in Andorra [80] but I could not confirm business withdrawal terms |
| WooCommerce + licence plugin | License Manager for WooCommerce listed at USD 129; Kestrel (formerly WooCommerce) API Manager USD 199/yr; subscriptions add-on extra. Search result figures [78] | No | Yes, with more assembly; the licence plugin has poor recent reviews [78] | **Feasible with a local gateway.** MONEI serves Andorran businesses through Creand: EUR 0.24 + 3.92% per card transaction, requires a Creand account and virtual POS [79] |
| SureCart | Free plan with a 1.9% or 2.9% platform fee (sources conflict), Pro about USD 179 to 199/yr. Search result figures [77] | Not confirmed as merchant of record | Licensing included (not verified on the vendor page, which did not load) | **Poor fit.** Supported processors are Stripe, PayPal, Mollie, Razorpay [77]; Stripe is unavailable in Andorra |

Without a merchant of record, an Andorran seller of digital services to EU consumers charges VAT at the buyer's national rate. The EU's non-Union One Stop Shop lets a business outside the EU register in one member state, file a return every calendar quarter (nil returns included) and pay all the VAT there [81]. That is a recurring administrative cost on top of Andorran obligations, which I did not research.

Recommendation: Freemius. It is the only option here that is confirmed for Andorra, removes EU VAT work, and ships the licensing and update SDK. Two direct competitors already sell through it: GripMCP (stated on its WordPress.org listing [38]) and EMCP Tools (per a search summary of its repository listing, not confirmed on the vendor page). My estimate of the take on a EUR 49 sale is about EUR 5 (6.1% plus USD 0.50 plus an assumed gateway fee of roughly 3% plus EUR 0.30), leaving about EUR 44. The gateway fee and whether the 2.3% stacks at higher volume tiers are not stated on the page and should be confirmed with Freemius.

### 4.2 WordPress.org rules for a free-plus-Pro model

From the Detailed Plugin Guidelines (last modified 2026-03-11) [82] and the review team's common issues page [83]:

| Rule | What it means for Pressley |
|---|---|
| Guideline 5, trialware: "Plugins may not contain functionality that is restricted or locked, only to be made available by payment or upgrade." "Functionality may not be disabled after a trial period or quota is met." | The free plugin must contain no locked Pro code and no usage quotas. Pro code ships outside WordPress.org (a separate add-on or the Freemius premium build) |
| Guideline 5: "Attempting to upsell the user on ad-hoc products and features is acceptable", within guideline 11 | Upsells are allowed |
| Guideline 11: "Upgrade prompts, notices, alerts, and the like must be limited in scope and used sparingly"; site-wide notices "must be dismissible" | Keep upsells on Pressley's own screens |
| Guideline 6, serviceware: interfaces to a paid external service are allowed; not allowed is "a service that exists for the sole purpose of validating licenses or keys" | A hosted relay or the managed service can be offered from the free plugin; a licence server cannot be the "service" |
| Guideline 7: "plugins may not contact external servers without explicit and authorized consent" | No telemetry or remote calls without opt-in. The Freemius opt-in screen is the usual way to comply |
| Common issues: "We do not permit plugins to phone home to other servers for updates" | The free build must not carry a custom updater |
| Common issues: "We require plugins that reach out to other services to disclose this" | If the plugin can talk to a Nexe-hosted endpoint, the readme must name it and link its terms and privacy policy |
| Guideline 8: no remotely loaded executable code; non-font assets must be local. Common issues: remote images are not allowed | Bundle all JavaScript, CSS and upsell images |
| Guideline 9: no "implying users must pay to unlock included features"; no claiming to "guarantee legal compliance" | Do not market the plugin as making a site "GDPR compliant" |
| Guideline 4 and GPL | Readable source and build tools must be public; everything GPL-compatible |
| Guideline 12: "Readmes are to be written for people, not bots" | Competitors' keyword-stuffed titles are a risk to them, not a model |
| Guideline 17: a slug may not begin with another project's trademark | "pressley" is fine. No plugin named Pressley exists in the directory today [85]. Do not start the slug with "claude", "chatgpt", "wordpress" or "elementor" |

### 4.3 Review points for a plugin that creates a user and an Application Password

I found no guideline that specifically addresses creating users or Application Passwords, and the guidelines contain no AI-specific text [82][83]. The general requirements that the review will apply:

- "Input data must be Sanitized, Validated, and Escaped on output"; nonces on every state-changing action; `wpdb::prepare()` for the snapshot tables; prefixes longer than three letters for options, roles and tables; `ABSPATH` guard in executable files [83].
- Use `wp_kses()` with an explicit allowlist for retained HTML (relevant to the HTML-safety feature) [83].

The following are my recommendations, not quoted rules:

- Create the user and password only on an explicit administrator action, behind a capability check and a nonce; give the role the minimum capabilities; show the password once and never store it in plain text.
- Remove the user, role, snapshots and log on uninstall, and say so in the readme.
- Application Passwords need HTTPS outside local environments, so the wizard must detect and explain that case.
- WordPress 7.2 plans an email notification whenever an Application Password is added, plus "safer default role handling" [22]. The wizard copy should tell the owner to expect that email, and the role logic should be retested on 7.2 betas.
- Ship REST routes with real permission callbacks and document every endpoint in the readme; reviewers and independent testers both look for public-by-default endpoints [44].

---

## 5. Pricing recommendation

### 5.1 What the market charges for the same thing

| Vendor | Entry paid tier | Sites | Effective per site per year |
|---|---|---|---|
| EMCP Tools [19] | USD 39.99/yr | 3 | USD 13 |
| Novamira [41][42] | EUR 49 or 69/yr | 3 | EUR 16 to 23 |
| AI Engine Pro [7] | USD 59/yr | 1 | USD 59 (5 sites: USD 16) |
| GripMCP [39] | USD 59/yr | 5 | USD 12 |
| Royal MCP Pro [10][11][13] | USD 79/yr founding (USD 149 regular), or Royally Solo USD 89/yr | 1, or 3 | USD 79, or USD 30 |
| miniOrange [16] | USD 79/yr | unlimited, 500 requests/day | n/a |
| WPVibe [5] | USD 99/yr | unlimited, 500 calls/day | n/a |
| Respira [43] | EUR 9/month, or EUR 238/yr | 1, or 10 | EUR 108, or EUR 24 |
| Elementor Essential, includes Elementor MCP [26] | USD 60/yr | 1 | USD 60, with a page builder attached |

The owner's idea of EUR 59 to 99 per site per year sits at the top of this table for a product with no installs, no reviews and fewer integrations. Only Royal (regular price) and Respira charge more per single site, and both offer more builder coverage.

### 5.2 Proposed ladder (prices exclude VAT; Freemius adds it at checkout)

| Plan | Price | Sites | Positioning |
|---|---|---|---|
| Free (WordPress.org) | EUR 0 | unlimited | Safe connection for content sites |
| Pro | EUR 49/year | 1 | The owner of one site or one shop |
| Pro 5 | EUR 99/year | 5 | Freelancers, small groups of sites; EUR 20 per site |
| Agency | EUR 199/year | 25 | White label, multi-site tooling, priority support |
| Agency 100 | EUR 349/year | 100 | Larger agencies; above that, quote |
| Monthly option | EUR 6/month | 1 | Lowers the first-purchase barrier; yearly stays cheaper |

Reasoning:

- EUR 49 for one site is below AI Engine Pro (USD 59) and Elementor Essential (USD 60), and below the cheapest serious log or backup plugin (USD 70 to 139) [7][26][56][58]. It needs no approval from an accountant.
- EUR 99 for five sites matches the two USD 99 anchors (WPVibe Pro, the price at which most vendors place their second tier) and gives EUR 20 per site, above EMCP and GripMCP, justified by local-language support.
- EUR 199 for 25 sites tracks GripMCP Operator (USD 149 for 25) and EMCP Agency (USD 149.99 unlimited) with a premium for white label and support [19][39]. Unlimited-site plans are avoided because support in four languages is the real cost.
- No request or tool-call metering. Metered plans (WPVibe, miniOrange, Uncanny Automator) depend on a vendor relay; Pressley is self-hosted, and metering a self-hosted GPL plugin is both unenforceable and contrary to the trust message.

Lifetime: do not offer one at launch. Novamira's EUR 299 lifetime for 1,000 sites [41] and AI Engine's USD 299 [7] set anchors too low to fund years of maintenance while WordPress, Elementor and the MCP specification are all changing quickly (the MCP Adapter alone had two breaking releases [20]). If cash is needed early, cap it: 50 seats at EUR 149 for one site.

Launch offer: "Founders": the first 100 customers pay EUR 39 (Pro) or EUR 79 (Pro 5) and keep that renewal price for as long as the subscription stays active. Royal MCP used the same mechanism ("your rate is locked for life") [11]. Reviews are the scarcest asset: Vibe AI has 224 ratings, AI Engine 882, and Pressley none [1]. Ask every founder customer for one, but do not reward reviews: guideline 9 bans "dishonest" conduct [82], and I did not check the exact wording on compensated reviews.

### 5.3 Free versus Pro

Principle: safety is never paywalled. Competitors give undo, logs and permissions away, and charging for the thing that makes the product safe would contradict the pitch. Pro sells breadth, depth of history, scale and support.

| Free (WordPress.org, fully functional, no locked code) | Pro (separate build through Freemius) |
|---|---|
| 3-step wizard, Claude Desktop extension, OAuth connection once built, restricted assistant user, instant revoke | Per-connection profiles (read-only, drafts-only, custom) |
| Permission switches by area and the locked-pages list | Drafts-only / "needs review" queue with preview |
| Content, media, menus, block editor tools, site status | WooCommerce, Elementor, classic-theme tools, global styles and patterns |
| Snapshot before every write, undo and re-apply, change log, 7-day history | 30-day or 90-day history, CSV export, before/after screenshots |
| HTML safety, rate limiting | Staging-first rule, bulk operations with dry run |
| Works with the official MCP Adapter and the open-source light server | SEO, ACF, forms and WPML/Polylang integrations |
| Community support | Email support in Catalan, Spanish, French and English; white label and multi-site tooling on Agency plans |

A 7-day history in the free build is compliant as long as the free code simply implements seven days and the longer retention lives in the Pro build; it must not be a counter that disables a feature (guideline 5) [82].

### 5.4 Assumptions

- Pressley's feature list is as described in the brief; I did not inspect the code.
- Target buyers are SME owners and small agencies in Andorra, Catalonia, Spain and France, reached through WordPress.org and Nexe's own channels.
- A paid conversion of 1% to 3% of active free installs is a rule of thumb, not a verified figure. On that basis about 10,000 active installs would be needed for 100 to 300 paying customers, or roughly EUR 5,000 to 20,000 a year. Royal MCP reached 10,000+ installs, Cowboy 2,000+, Agent Abilities 1,000+ [1].
- Freemius remains available to Andorran sellers on current terms.

### 5.5 Main risks

| Risk | Evidence | Mitigation |
|---|---|---|
| Elementor ships the same thing for its own users | Elementor MCP is in every paid plan, "connecting is free", V3 support "soon", every generation lands as a draft [26][27] | Lead with whole-site safety (locks, restricted user, undo across WooCommerce and content), not Elementor editing |
| WordPress absorbs the connection layer | AI plugin roadmap: admin-enabled MCP, agent identity; Application Password hardening in 7.2 [22]; MCP Adapter at 80,000+ installs [1] | Stay on the Abilities API so Pressley becomes the safety and UX layer on top of whatever core ships |
| Free, well-funded competitors | Easy MCP AI states all tools are free; Vibe AI has 100,000+ installs; Jetpack's title now leads with "AI Agents & MCP" [1][3] | Compete on language, locality and service, not on tool count |
| Hosts bundle an agent | Hostinger, WordPress.com, SiteGround, InstaWP [45][48][49] | Most Andorran and Spanish SMEs are on other hosts; verify with Nexe's own client list |
| A security or data-loss incident | 4 of 21 tested plugins exposed secrets and 2 had undo that damaged data [44] | Commission an external security review before listing; publish the restore test |
| Support cost in four languages at EUR 49 | Not measured | Site-limited plans, no unlimited tier, documentation first |
| Payment dependency | One confirmed merchant of record for Andorra [69] | Keep the Creand/MONEI plus WooCommerce route documented as a fallback [79] |
| The plugin cannibalises the managed service | GoWP already sells AI edits inside care plans [65] | Treat the plugin as the entry product and upsell the service from inside it, within guideline 11 |

Plain conclusion: yes, there is heavy competition; Pressley is behind on connection method, integrations and proof; an attractive price is EUR 49 for one site and EUR 99 for five; and the plugin makes most commercial sense as the front door to Nexe's managed plans.

---

## Sources

All accessed 2026-11-25. "Search only" means I saw the page through a search summary and did not fetch it directly.

1. WordPress.org plugin API, search "mcp" (60 results, counts, ratings, update dates): https://api.wordpress.org/plugins/info/1.2/?action=query_plugins&request[search]=mcp&request[per_page]=60
2. WordPress.org plugin search "mcp": https://wordpress.org/plugins/search/mcp/
3. Easy MCP AI: https://wordpress.org/plugins/easy-mcp-ai/
4. Vibe AI: https://wordpress.org/plugins/vibe-ai/
5. WPVibe pricing: https://mcp.wpvibe.ai/pricing
6. AI Engine: https://wordpress.org/plugins/ai-engine/
7. AI Engine Pro pricing: https://meowapps.com/products/ai-engine-pro/
8. eesel.ai on AI Engine pricing (2026-10-20): https://www.eesel.ai/blog/meow-ai-engine-pricing
9. Royal MCP: https://wordpress.org/plugins/royal-mcp/
10. InstaWP review of Royal MCP (updated 2026-11-13): https://instawp.com/royal-mcp-review/
11. WP Mayor on Royal MCP Pro founding pricing: https://wpmayor.com/royal-mcp-pro-founding-member-pricing/
12. Royal MCP product page: https://royalplugins.com/royal-mcp/
13. Royal MCP Pro / Royally plans: https://royalplugins.com/royal-mcp-pro/
14. Cowboy MCP: https://wordpress.org/plugins/cowboy-mcp/
15. miniOrange Secure MCP Server: https://wordpress.org/plugins/miniorange-secure-mcp-server/
16. miniOrange MCP pricing: https://plugins.miniorange.com/mcp-server-ai-policy-enforcement-wordpress
17. Agent Abilities for MCP: https://wordpress.org/plugins/agent-abilities-for-mcp/
18. EMCP Lite: https://wordpress.org/plugins/emcp-lite/
19. EMCP Tools pricing: https://emcptools.com/
20. MCP Adapter: https://wordpress.org/plugins/mcp-adapter/
21. WordPress Developer Blog, "From Abilities to AI Agents" (search only): https://developer.wordpress.org/news/2026/02/from-abilities-to-ai-agents-introducing-the-wordpress-mcp-adapter/
22. Roadmap to WordPress 7.2 (2026-09-18): https://make.wordpress.org/core/2026/09/18/roadmap-to-7-2/
23. Automattic/wordpress-mcp (archived): https://github.com/Automattic/wordpress-mcp
24. Jetpack: https://wordpress.org/plugins/jetpack/
25. Claude connector directory, WordPress.com: https://claude.com/connectors/wordpress-com
26. Elementor pricing (last updated 2026-11-19): https://elementor.com/pricing.md
27. Elementor MCP: https://elementor.com/mcp/
28. webhosting.today on the Elementor MCP beta (2026-09-16): https://webhosting.today/2026/09/16/elementor-opens-an-mcp-beta-to-claude-codex-and-cursor/
29. Elementor blog, "MCP for WordPress" (2026-10-06): https://elementor.com/blog/mcp-for-wordpress-what-each-option-is-and-what-to-install/
30. Angie product page: https://elementor.com/products/angie-ai-for-wordpress
31. Angie plugin: https://wordpress.org/plugins/angie/
32. Flex MCP: https://wordpress.org/plugins/stifli-flex-mcp/
33. Enable Abilities for MCP: https://wordpress.org/plugins/enable-abilities-for-mcp/
34. IATO MCP: https://wordpress.org/plugins/iato-mcp/
35. SiteSkite: https://wordpress.org/plugins/siteskite/
36. WSP MCP: https://wordpress.org/plugins/wsp-mcp-ai-agents-connector/
37. Uncanny Automator: https://wordpress.org/plugins/uncanny-automator/
38. GripMCP: https://wordpress.org/plugins/gripmcp/
39. GripMCP pricing: https://gripmcp.com/pricing
40. AcrossAI MCP Manager: https://wordpress.org/plugins/acrossai-mcp-manager/
41. Themeisle, Novamira vs WPVibe vs MCP Adapter vs Easy MCP AI (updated 2026-11-21; Themeisle makes Easy MCP AI): https://themeisle.com/blog/novamira-vs-wpvibe/
42. WP Mayor, Novamira review: https://wpmayor.com/novamira-review/
43. Respira for WordPress: https://www.respira.press/
44. InstaWP, "Best WordPress MCP Plugins 2026: 21 Tested" (updated 2026-11-13; InstaWP sells InstaMCP): https://instawp.com/best-wordpress-mcp-plugins/
45. InstaWP, "Best WordPress Hosting With MCP" (2026-11-06): https://instawp.com/best-wordpress-hosting-with-mcp/
46. eSEOspace, "Best MCP Servers for WordPress" (2026-10-28): https://eseospace.com/blog/best-mcp-servers-for-wordpress/
47. InstaWP pricing: https://instawp.com/pricing/
48. Hostinger AI plugin docs: https://docs.hostinger.com/wordpress/hostinger-plugins/ai-plugin
49. SiteGround, AI Agent for WordPress vs Hostinger Agent (2026-09-04): https://www.siteground.com/academy/ai-agent-wordpress-vs-hostinger-agent
50. 10Web pricing: https://10web.io/pricing/
51. Elegant Themes, Divi AI Agents pricing (2026-10-21): https://www.elegantthemes.com/blog/divi-resources/how-divi-ai-agents-pricing-works
52. Kadence AI credits (search only): https://www.kadencewp.com/help-center/docs/kadence-theme/kadence-ai-credits/
53. Bricks Academy, AI abilities and skills (search only): https://academy.bricksbuilder.io/builder/features/ai-abilities-and-skills/
54. abilities-mcp (search only): https://github.com/wicked-evolutions/abilities-mcp
55. elementor-mcp-agent (search only; fetch returned 403): https://mcpservers.org/servers/mogacode-ma/elementor-mcp-agent
56. WP Activity Log pricing: https://melapress.com/wordpress-activity-log/pricing/
57. Simple History Premium: https://simple-history.com/add-ons/premium/
58. UpdraftPlus pricing: https://teamupdraft.com/updraftplus/pricing/
59. BlogVault pricing: https://blogvault.net/pricing/
60. WP Umbrella pricing: https://wp-umbrella.com/pricing/
61. MainWP pricing: https://mainwp.com/pricing/
62. ManageWP pricing: https://managewp.com/pricing
63. WP Buffs plans: https://wpbuffs.com/plans/
64. SiteCare pricing: https://sitecare.com/pricing/
65. GoWP pricing: https://www.gowp.com/pricing/
66. GoDaddy Spain on maintenance cost (search only): https://www.godaddy.com/resources/es/crearweb/cuanto-cuesta-mantenimiento-pagina-web
67. Kolonell on French maintenance prices (search only): https://kolonell.com/fr/blog/maintenance-site-wordpress-entreprise-tarif-mensuel-2026 and https://kolonell.com/fr/blog/tarifs-contrat-maintenance-site-wordpress-pme-nice-2026
68. Freemius pricing: https://freemius.com/pricing/
69. Freemius supported countries: https://freemius.com/help/documentation/selling-with-freemius/supported-countries.md
70. Lemon Squeezy supported countries: https://docs.lemonsqueezy.com/help/getting-started/supported-countries
71. Lemon Squeezy pricing: https://www.lemonsqueezy.com/pricing
72. Paddle pricing: https://www.paddle.com/pricing
73. Paddle supported countries: https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle
74. Stripe global availability: https://stripe.com/global
75. Stripe Managed Payments: https://stripe.com/managed-payments
76. Easy Digital Downloads pricing: https://easydigitaldownloads.com/pricing/
77. SureCart pricing, third-party and vendor blog (search only): https://cartmango.com/surecart-pricing/ and https://surecart.com/blog/wordpress-subscription-plugins/
78. WooCommerce licensing extensions (search only): https://woocommerce.com/products/woocommerce-api-manager/ , https://woocommerce.com/products/license-manager-for-woocommerce/ , https://gauravtiwari.org/sell-wordpress-plugins-woocommerce-store/
79. MONEI onboarding by country (Andorra, via Creand): https://docs.monei.com/onboarding/onboarding-by-country/
80. Wise, payment methods in Andorra: https://wise.com/gb/hub/payment-methods/andorra
81. European Commission, One Stop Shop, declare and pay: https://vat-one-stop-shop.ec.europa.eu/one-stop-shop/declare-and-pay-oss_en
82. WordPress.org Detailed Plugin Guidelines: https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/
83. WordPress.org plugin review, common issues: https://developer.wordpress.org/plugins/wordpress-org/common-issues/
84. translate.wordpress.org projects: https://translate.wordpress.org/projects/wp-plugins/easy-mcp-ai/ , https://translate.wordpress.org/projects/wp-plugins/ai-engine/ , https://translate.wordpress.org/projects/wp-plugins/vibe-ai/ , https://translate.wordpress.org/projects/wp-plugins/royal-mcp/
85. WordPress.org plugin API, search "pressley" (0 results): https://api.wordpress.org/plugins/info/1.2/?action=query_plugins&request[search]=pressley

## Not verified / open questions

- **Paddle and Andorra.** Andorra is not on Paddle's unsupported list, but no Paddle page names it as a supported seller country. Ask Paddle before relying on it.
- **PayPal business accounts in Andorra.** PayPal is accepted in Andorra [80]; I could not confirm receiving limits or withdrawal to an Andorran bank.
- **Freemius total cost.** Gateway fees are not itemised on the pricing page, and it is unclear whether the 2.3% WordPress surcharge applies at every volume tier. The EUR 5 per EUR 49 sale figure is my estimate.
- **Andorran tax treatment** of exported digital services, and whether Nexe would need non-Union OSS registration if it sold without a merchant of record. Needs the company's adviser.
- **Royal MCP Pro's current single-site price.** USD 79 founding and USD 149 regular come from third parties [10][11]; the vendor page I read lists Royally bundles instead [13].
- **Novamira Pro entry price.** EUR 49 and EUR 69 both appear [41][42]; the vendor site returned 403.
- **AI Engine Pro price.** Vendor page says USD 59/79/149; a third-party article says USD 69/99/179 [7][8].
- **WordPress.com / Jetpack MCP plan requirement.** Three sources disagree on whether free plans are included [24][25][46].
- **Uncanny Automator Pro, SiteSkite, AcrossAI Pro, IATO, EMCP lifetime and EMCP Cloud prices** were not on the pages I read.
- **CodeWP** current status and **ZipWP** pricing: not verified (the ZipWP pricing page returned only its title). Neither is a direct competitor.
- **Kinsta, WP Engine, Bricks, Kadence, elementor-mcp-agent, abilities-mcp:** search summaries or third-party reports only.
- **Spanish, Catalan and French maintenance prices** come from one GoDaddy article and one regional agency's blog through search summaries. I found no public price list from a named Catalan or Andorran provider.
- **WP Buffs prices** may be out of date; the page still carried an offer that ended on 2025-12-03.
- **WordPress.org rules on creating users and Application Passwords.** I found no specific written rule. Section 4.3 separates quoted requirements from my own recommendations. A pre-submission question to the plugin review team would settle it.
- **Visual before/after screenshots.** I did not find the feature in any listing I read, but I did not check every one of the ~1,070 plugins.
- **Translation coverage** was checked for four plugins only (Easy MCP AI, AI Engine, Vibe AI, Royal MCP).
- **The 1% to 3% free-to-paid conversion** used in section 5.4 is an assumption, not a sourced figure.
- **Feature claims in the matrix** come from vendors' own listings. I did not install or test any competitor, and one independent test found three plugins whose readme promised more than the code delivered [44].
