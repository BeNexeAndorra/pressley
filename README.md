# Pressley

**The butler for your website.** WordPress maintenance where changes are
included: a client asks in plain words, an AI assistant makes the change in
minutes through an MCP server, and every change can be undone from one button.

> Status: under active construction. See
> [the design](docs/superpowers/specs/2026-11-25-pressley-design.md).

| Part | Path | What it is |
|------|------|------------|
| MCP server | [packages/mcp-server](packages/mcp-server) | One server for many WordPress sites (stdio and HTTP) |
| WordPress plugin | [plugin/pressley](plugin/pressley) | Abilities, permissions, snapshots, change log with Undo |
| Request portal | [apps/portal](apps/portal) | Client requests, plan usage, monthly report |
| Desktop extension | [extension](extension) | One-click install for Claude Desktop |
| n8n workflow | [integrations/n8n](integrations/n8n) | Email, WhatsApp and form into one queue |

Licences differ per part: see [LICENSE.md](LICENSE.md).
