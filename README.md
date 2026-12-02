# Pressley

**The butler for your website.** WordPress maintenance where changes are
included: a client asks in plain words, an AI assistant makes the change in
minutes through an MCP server, and every change can be undone from one button.

📘 **[User Guide (PDF)](docs/guide/Pressley-User-Guide.pdf)**: 29 pages with
screenshots of the real product. Its source is [docs/guide/guide.html](docs/guide/guide.html).

| Part | Path | What it is | Licence |
|------|------|------------|---------|
| WordPress plugin | [plugin/pressley](plugin/pressley) | Tools as WordPress abilities, permissions, copies before every write, change log with Undo, dashboard screens, AI image generation, and a built-in remote connector (MCP endpoint with OAuth) so Claude or ChatGPT connect with just the site's connector address | GPL-2.0-or-later |
| MCP server | [packages/mcp-server](packages/mcp-server) | One server for many sites (stdio and HTTP), encrypted vault, scoped tokens, light mode without the plugin | MIT |
| Request portal | [apps/portal](apps/portal) | Client requests, plan usage, monthly report, staff queue, signed intake and events APIs | Proprietary |
| Desktop extension | [extension](extension) | One-click install for Claude Desktop (`.mcpb`) | MIT |
| n8n workflow | [integrations/n8n](integrations/n8n) | Email, WhatsApp and form requests into one queue | MIT |

Design: [docs/superpowers/specs/2026-11-25-pressley-design.md](docs/superpowers/specs/2026-11-25-pressley-design.md) ·
Market and pricing study: [docs/market/2026-11-competition-and-pricing.md](docs/market/2026-11-competition-and-pricing.md) ·
Licences: [LICENSE.md](LICENSE.md)

## Working on it

You need Node 22.13 or newer and Chrome. You do not need PHP, Docker or a
database: WordPress runs locally with [WordPress Playground](https://wordpress.github.io/wordpress-playground/)
(PHP compiled to WebAssembly, SQLite).

```sh
npm install                                   # root dev tools (Playground, Playwright core)
npm install --prefix plugin/pressley && npm run build --prefix plugin/pressley
npm install --prefix apps/portal --workspaces=false

npm run playground       # WordPress with the plugin at http://127.0.0.1:9400 (admin / password)
npm run e2e              # end-to-end tests against that WordPress (in another terminal)
npm test --prefix apps/portal
npm run screenshots      # regenerate docs/guide/screenshots from the real product (fresh Playground)
npm run guide            # rebuild the PDF guide
```

The Playground site is rebuilt from [tools/playground/blueprint.json](tools/playground/blueprint.json)
on every start: a small restaurant website with demo pages.

## Connecting an assistant

The plugin is its own connector: **Pressley → Connection** shows the address
`https://<site>/wp-json/pressley/v1/mcp`. The owner pastes it into Claude
(Settings → Connectors → Add custom connector) or ChatGPT, WordPress opens with
an "Authorize" screen, and that is all: no code, file or extension. It works on
the web, desktop and mobile apps. Access keys (Application Passwords) remain for
Claude Code, Cursor and local models through the [MCP server](packages/mcp-server).
The site needs HTTPS and pretty permalinks; the Connection screen warns when the
server blocks `/.well-known/` or strips the `Authorization` header.

## Security in one paragraph

The assistant gets its own WordPress user with a reduced role (no
`unfiltered_html`, no plugin, theme or user management) and one Application
Password. It can write only through Pressley's abilities. Each write is
authorized against the owner's Permissions screen inside WordPress, copied
first, logged with a readable before/after, and can be undone. New HTML that
fails WordPress's own filter is refused, while code that is already on a page is
preserved. The full model is in §5 of the design document and chapter 9 of the guide.
