# pressley-mcp

The MCP server of **Pressley** (by Nexe, Andorra). It lets an AI assistant —
Claude Desktop, Claude Code, Cursor, LM Studio or any MCP client — work on one
or many WordPress sites safely:

- With the **BeNexe Pressley plugin** on the site, every plugin tool (a WordPress
  *ability* such as `pressley/content-update`) becomes an MCP tool. The plugin
  enforces the owner's permissions, keeps a copy before every write, logs the
  change with a readable before/after and lets anyone undo it.
- **Without the plugin** (light mode, an application password only), the server
  offers a small content tool set over the core REST API and enforces the same
  principles itself: a local copy before every write, a change list with undo,
  and no scripts from model output.
- For managed servers, an optional **WP-CLI over SSH** tool runs a short
  allow-list of maintenance commands.

MIT licence. Node.js 22.13 or newer. Runtime dependencies: the MCP SDK and zod.

## Three ways to run it

### 1. One site, from a connection code (what the plugin's wizard gives you)

In WordPress: **BeNexe Pressley → Connection** generates a code that starts with
`pressley1.`. That is all the server needs:

```sh
PRESSLEY_CONNECTION=pressley1.eyJ1Ijoi… npx -y pressley-mcp
```

It speaks MCP over stdio, asks the site which abilities it has, and exposes
every `pressley/*` ability as a tool named `wp_<name>` (`pressley/content-update`
→ `wp_content_update`), plus `abilities_list`, `ability_info` and `ability_run`
for everything else the site offers (for example Elementor's abilities). The
list is cached for 5 minutes; `abilities_list` with `refresh: true` reloads it
and notifies the client (`tools/list_changed`). New abilities added to the
plugin show up without any change here.

If the site has no Abilities API or no Pressley abilities, the server falls back
to light mode on its own (force it with `PRESSLEY_MODE=plugin|light`).

### 2. Many sites, operator registry, stdio

The operator (Nexe) registers sites once, from the command line. Tools can never
add or change a site, so a model cannot point the server at another host.

```sh
pressley-mcp sites add el-roure --code pressley1.eyJ1Ijoi… --env production --label "Restaurant El Roure"
pressley-mcp sites add demo-staging --url https://staging.example.com --user pressley-assistant --password-stdin --env staging --mode light
pressley-mcp sites test el-roure
pressley-mcp serve
```

Every tool then takes a `site` argument (`sites_list` lists them): `site_detect`,
`content_list`, `content_get`, `content_find`, `content_update`, `media_list`,
`changes_list`, `change_undo` work on both kinds of site (on plugin sites they
call the matching `pressley/*` ability), and `abilities_list`, `ability_info`,
`ability_run` reach every ability of a plugin site. `wpcli_run` appears when a
site has SSH access registered.

### 3. Many sites over HTTP (Streamable HTTP)

```sh
pressley-mcp tokens create --sites el-roure,demo-staging --label "Nexe laptop"   # prints the token once
pressley-mcp serve --http --host 127.0.0.1 --port 8765
```

Clients connect to `http://127.0.0.1:8765/mcp` with
`Authorization: Bearer <token>`. The server binds to loopback by default and
speaks plain HTTP: **to reach it from elsewhere, put it behind a TLS reverse
proxy** (Caddy, nginx) and keep it bound to loopback. Never expose it directly.

## Connecting clients

**Claude Desktop** — install the Pressley extension (`pressley.mcpb`, offered by
the plugin's wizard; see `extension/`): the connection code is kept in the
system keychain. Or edit `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pressley": {
      "command": "npx",
      "args": ["-y", "pressley-mcp"],
      "env": { "PRESSLEY_CONNECTION": "pressley1.…" }
    }
  }
}
```

**Claude Code**

```sh
claude mcp add pressley --env PRESSLEY_CONNECTION=pressley1.… -- npx -y pressley-mcp
# operator registry:
claude mcp add pressley-ops -- npx -y pressley-mcp serve
# HTTP:
claude mcp add --transport http pressley-hosted http://127.0.0.1:8765/mcp --header "Authorization: Bearer pmcp_…"
```

**Cursor** — `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project) takes the
same `mcpServers` block as Claude Desktop. For HTTP:
`{"mcpServers":{"pressley":{"url":"http://127.0.0.1:8765/mcp","headers":{"Authorization":"Bearer pmcp_…"}}}}`.

**LM Studio** — *Program → Install → Edit mcp.json*, same `mcpServers` block as
Claude Desktop (stdio), or `url` + `headers` for HTTP.

Avoid pasting connection codes into project files that are committed: they
contain the site's application password.

## Configuration

| Variable | Default | Use |
|----------|---------|-----|
| `PRESSLEY_CONNECTION` | — | Connection code for single-site mode. |
| `PRESSLEY_MODE` | `auto` | Single-site: `auto`, `plugin` or `light`. |
| `PRESSLEY_ENVIRONMENT` | — | Single-site: `production` or `staging` (shown in `sites_list`). |
| `PRESSLEY_HOME` | `%APPDATA%\pressley` (Windows), `~/.config/pressley` | Data directory. |
| `PRESSLEY_VAULT_KEY` | — | 32-byte key, base64 (`openssl rand -base64 32`). Without it a key file is created. |
| `PRESSLEY_VAULT_KEY_FILE` | `<home>/keys/vault.key` | Key file location (keep it off backups of the vault, ideally another disk/secret store). |
| `PRESSLEY_CHANNEL`, `PRESSLEY_REQUESTED_BY` | `assistant`, — | Defaults for the change-log context headers. |
| `PRESSLEY_PORTAL_URL`, `PRESSLEY_PORTAL_SITE`, `PRESSLEY_PORTAL_SECRET` | — | Single-site: report changes to the request portal. |
| `PRESSLEY_TIMEOUT_MS` | `30000` | Per-request timeout towards WordPress. |
| `PRESSLEY_AUDIT` | on | `off` disables the audit log. |
| `PRESSLEY_SSH_BIN` | `ssh` | OpenSSH client used by `wpcli_run`. |

Data directory:

```
sites.json        registry (no secrets: credentials are referenced by name)
vault.enc         AES-256-GCM vault with WordPress passwords and portal secrets
keys/vault.key    vault key (when PRESSLEY_VAULT_KEY is not set), owner-only
tokens.json       HTTP tokens: SHA-256 hashes, labels, site scopes
audit.jsonl       one line per tool call
snapshots/<site>/ light-mode copies taken before each write
```

## CLI

```
pressley-mcp                                   single site from PRESSLEY_CONNECTION (stdio)
pressley-mcp serve [--http] [--host 127.0.0.1] [--port 8765] [--rate-limit 120] [--max-body 1048576] [--allow-origin <origin>]
pressley-mcp sites add <id> (--code <code> | --code-stdin | --url <url> --user <name> --password-stdin)
                     [--env production|staging] [--mode plugin|light] [--label …] [--plan …]
                     [--portal-url <url> [--portal-site <key>] --portal-secret-stdin]
                     [--ssh-host <host> --ssh-user <user> --wp-path </abs/path> [--ssh-port 22] [--ssh-key <file>] [--ssh-known-hosts <file>] [--wp-binary wp]]
pressley-mcp sites list [--json] | sites remove <id> | sites test <id>
pressley-mcp tokens create --sites a,b [--label …] | tokens list | tokens revoke <id>
pressley-mcp vault rotate
```

Secrets given with `--…-stdin` are read from standard input, one per line, in
the order password, connection code, portal secret — so they stay out of shell
history. `--code` on the command line works too, as the plugin's wizard shows.

## Security model

- **Fixed targets.** Only operator-registered origins (or the one in the
  connection code) are ever contacted. `https://` is required except for
  `localhost`, `127.0.0.1` and `[::1]`. Redirects are followed by hand: same
  origin only; a redirect to another origin is refused before any credential
  is sent, and a POST is never silently turned into a GET. Every request has a
  timeout (30 s) and a response size cap (8 MB).
- **Secrets.** WordPress credentials and portal secrets live only in the vault
  (AES-256-GCM, random 96-bit IV per write, authenticated; the key is never in
  the vault file) or, for the desktop extension, in the OS keychain. Tools only
  see site ids. HTTP tokens are stored as SHA-256 hashes and compared in
  constant time. Nothing secret is written to logs; log lines go through a
  redactor (passwords, tokens, `Authorization`, connection codes, API keys,
  signatures).
- **Scopes.** Each HTTP token lists the sites it may use; every tool call checks
  its `site` argument against that list, and `sites_list` shows only those
  sites. A session is bound to the token that opened it; a revoked token stops
  working at its next request.
- **HTTP hardening.** Loopback bind by default, bearer token on every request,
  per-token rate limit (120 requests/minute by default), 1 MB request bodies,
  no CORS (requests carrying an `Origin` are refused unless allowed with
  `--allow-origin`), idle sessions closed after 30 minutes.
- **Plugin mode.** All writes go through abilities; the plugin refuses writes by
  the assistant user through `/wp/v2/*`. WordPress's error messages are passed
  to the model verbatim (they are written for it) as tool errors.
- **Light mode.** Before a write, the server stores the fields it is about to
  change in `snapshots/`; undo restores exactly those fields and refuses when
  the post changed since (unless `force`). Scripts, `on*=` handlers,
  `javascript:`/`vbscript:`/`data:text/html` URLs, iframes, objects, forms and
  similar are refused when the model *adds* them (entity tricks included),
  because the site may grant the user `unfiltered_html`; constructs the owner
  already had (an embedded map) are left alone.
- **WP-CLI.** An argv allow-list (`cache flush`, `core version|check-update|update-db`,
  `plugin list|update <slug>…`, `theme list|update <slug>…`, `rewrite flush`,
  `elementor flush-css`, `option get <allow-listed option>`). Refused: `db`,
  `eval*`, `shell`, `package`, `config`, `user`, `search-replace` and other
  families, `--exec`, `--require`, `--ssh`, `--http`, `--path`, `--url`,
  `--user`, `--all`, any shell metacharacter or whitespace. The ssh client is
  spawned without a local shell; each remote word is single-quoted
  (SSH always hands the command to the remote user's shell);
  `BatchMode=yes` and `StrictHostKeyChecking=yes`. Successful writes are recorded
  with `pressley/changelog-write` when the site has the plugin.
- **Audit.** `audit.jsonl` gets one line per tool call: time, token label (or
  `stdio`), client name, site, tool, ok/error code, duration, and the *names*
  of the input fields only.
- **Errors.** Unexpected failures reach the model as a generic message; stack
  traces and credentials never do.
- **Context headers.** `X-Pressley-Client` (the MCP client's name from
  `initialize`), `X-Pressley-Channel`, `X-Pressley-Requested-By`,
  `X-Pressley-Request-Ref` are percent-encoded. They are descriptive only.
- **Portal events.** When a site has a portal URL and events secret, each
  change and undo is posted to `/api/v1/events`, signed
  `X-Pressley-Signature: t=<unix>,v1=<hex HMAC-SHA256>`. A failure to notify
  is logged (without secrets) and never fails the tool call.

## Development

```sh
npm install --workspaces=false
npm run build
npm test                      # unit + server tests, loopback only
# against a real WordPress (WordPress Playground, from the repository root):
node tools/playground/start.mjs --port 9410
PRESSLEY_E2E_URL=http://127.0.0.1:9410 npm run test:integration
```

## Limitations

- WP-CLI execution uses the operator's OpenSSH client. It is unit-tested with a
  stand-in `ssh` binary; it has not been run against a real SSH server in this
  repository's tests.
- The REST API is reached at `<site>/wp-json/`; sites with plain permalinks
  (`?rest_route=`) are not supported yet.
- Light mode edits title, content, excerpt and status of pages, posts and other
  REST-enabled types. It cannot edit Elementor data, menus or settings.
- GET query encoding follows PHP (`input[a][0]=x`); booleans travel as
  `true`/`false` strings and WordPress casts them by schema.
- The rate limiter and HTTP sessions live in memory: run one process.
- OAuth for the hosted connector is not implemented (bearer tokens only).
- In multi-site mode the per-ability `wp_*` tools are not listed (sites differ);
  use `ability_run`.
