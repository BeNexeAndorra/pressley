# Security policy

BeNexe Pressley creates a WordPress user, issues OAuth tokens and changes site content, so
security reports are the most important issues we receive. Thank you for taking the
time.

## Reporting a vulnerability

Report it **privately**, not in a public issue or the WordPress.org support forum:

- **Patchstack's vulnerability disclosure programme:**
  <https://patchstack.com/database/vdp/pressley> (free plugin) and
  <https://patchstack.com/database/vdp/pressley-pro> (Pro add-on).

Please include the version, the steps to reproduce, what an attacker gains, and
whether it needs an account (which role) or an existing connection.

We acknowledge every report within **five working days**, keep you informed while we
fix it, and credit you in the changelog unless you prefer otherwise. Patchstack is a
CVE Numbering Authority and assigns a CVE when one applies.

## Supported versions

Only the latest release of each plugin receives security fixes. Updating is safe:
upload the new zip and choose *Replace current with uploaded* — never delete the
plugin to update it, because deleting runs the uninstall.

## Scope

In scope: the WordPress plugin (`plugin/pressley`), the Pro add-on
(`plugin/pressley-pro`), the MCP server (`packages/mcp-server`) and the Claude Desktop
extension (`extension`).

Of particular interest: privilege escalation through the assistant user or its
tokens, bypassing the owner's permission areas, locked pages or approval mode,
changing content without a copy or a log entry, token or authorization-code reuse,
open redirects in the authorization flow, and stored XSS through content the
assistant writes.
