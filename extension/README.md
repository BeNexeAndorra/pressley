# Pressley — Claude Desktop extension

A one-click install of the Pressley MCP server for Claude Desktop, packaged as
an MCP Bundle (`.mcpb`, manifest version 0.3). MIT licence.

When installed, Claude Desktop asks for one thing: the **connection code** from
*BeNexe Pressley → Connection* in the WordPress dashboard. The field is marked
`sensitive`, so Claude Desktop stores it in the operating system's keychain and
passes it to the server as `PRESSLEY_CONNECTION`. The server runs on Claude
Desktop's built-in Node.js; nothing else needs installing.

## Contents

```
manifest.json      name "pressley", display name "Pressley", author BeNexe, user_config.connection_code
icon.png           512×512, rendered from brand/logo.svg (make-icon.mjs)
server/            built by build.mjs: packages/mcp-server/dist + production node_modules
build.mjs          builds, copies, installs production deps, packs and validates
make-icon.mjs      re-renders icon.png with headless Chrome/Edge (playwright-core at the repo root)
.mcpbignore        keeps build tooling out of the bundle
```

## Build

```sh
cd extension
npm install --workspaces=false      # once: installs @anthropic-ai/mcpb (dev only)
node build.mjs                      # → dist/pressley.mcpb, then `mcpb validate manifest.json`
npx mcpb validate manifest.json     # on its own
npx mcpb info dist/pressley.mcpb    # inspect the archive
```

`build.mjs` runs `npm run build` in `packages/mcp-server`, copies `dist/`,
`package.json` (without dev dependencies and scripts), `package-lock.json` and
`LICENSE` into `extension/server/`, runs `npm ci --omit=dev --ignore-scripts`
there, checks that the manifest version equals the server's version, and packs
with the `@anthropic-ai/mcpb` library.

To re-render the icon: `node extension/make-icon.mjs` (needs Chrome or Edge
installed; uses `playwright-core` from the repository root).

## Release step (manual, deliberate)

The plugin's wizard offers the extension for download when
`plugin/pressley/assets/pressley.mcpb` exists. Copying the built file there is a
release decision, not part of the build:

```sh
cp extension/dist/pressley.mcpb plugin/pressley/assets/pressley.mcpb
```

Bump `version` in both `packages/mcp-server/package.json` and
`extension/manifest.json` before a release; the build refuses mismatched
versions.

## Notes

- The bundle runs `node ${__dirname}/server/dist/cli.js` with only
  `PRESSLEY_CONNECTION` set: single-site mode. The audit log and light-mode
  copies go to `%APPDATA%\pressley` (Windows) or `~/.config/pressley`.
- `compatibility.runtimes.node` is `>=22.13.0`, matching the server's
  `engines` field.
- Tools are generated at run time from the site's abilities
  (`tools_generated: true`); the `tools` list in the manifest is a preview.
- The bundle is not signed (`mcpb sign`); sign it before public distribution.
