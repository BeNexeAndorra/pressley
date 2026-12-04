# Changelog

Notable changes to the Pressley WordPress plugin. The plugin is free and
GPL-2.0-or-later. Pressley Pro (`plugin/pressley-pro`) is a separate add-on; nothing
in the free plugin is ever moved into it or limited because of it.

## 0.3.0 — 4 December 2026

Ready for WordPress.org, and ready for add-ons.

### Added

- **Extension points for add-ons.** `PRESSLEY_API_VERSION` (an integer that moves only
  when something add-ons rely on changes), the `pressley_booted` action, and two
  filters that can only make Pressley stricter: `pressley_requires_approval` (hold a
  write for approval; it cannot switch the owner's approval mode off) and
  `pressley_retention_days` (keep copies longer; never shorter than the owner's
  setting).
- **WordPress.org material.** Directory icon, banners and screenshots in
  `.wordpress-org/` (`npm run wporg:assets` re-renders them), a security policy with a
  private reporting channel, Plugin Check in CI on the exact folder that is published,
  and a deploy workflow that publishes a `v*` tag to the plugin's SVN.
- **Pressley Pro 0.3.0**, the first version of the add-on: the dossier (who approved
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
- Pressley's policy for other plugins' abilities is enforced directly on the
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
