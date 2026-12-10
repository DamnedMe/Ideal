# Security policy

## Supported versions

Only the [latest release](https://github.com/DamnedMe/Ideal/releases/latest) gets fixes; the app updates itself.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through
[GitHub security advisories](https://github.com/DamnedMe/Ideal/security/advisories/new)
with the steps to reproduce and the version affected. You will get an answer within a week.

## What Ideal exposes

- **MCP server** (off by default): HTTP on `127.0.0.1` only, bearer token, origin check, read-only by default, destructive actions confirmed in the IDE.
- **Remote access bridge for eco_** (off by default): WebSocket on the Tailscale address (or every interface in the opt-in, unencrypted *LAN* mode); each device is approved on the PC and gets its own revocable token with limited scopes.
- **Secrets**: Azure DevOps PATs and the Anthropic API key are encrypted with the OS keychain and stay in the main process.
- **No telemetry.** Outgoing connections go only to the services you configure, GitHub (updates) and Google Fonts (only for added web fonts).
