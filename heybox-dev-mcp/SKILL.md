---
name: bhc-dev-mcp
description: Use when debugging BetterHeyboxChat (HeyboxChat) at runtime, inspecting Vuex state, Vue 2 DOM, console, network, storage, or webpack modules via heybox-dev-mcp, or configuring universal MCP clients to connect to HeyboxChat
---

# BetterHeyboxChat Dev MCP (`heybox-dev-mcp`)

## Overview

`heybox-dev-mcp` bridges standard MCP clients to a running HeyboxChat renderer process (**Vue 2.7 + Vuex + Webpack**) without modifying `ELECTRON_ENV` or requiring `--remote-debugging-port`. Inside HeyboxChat, `index.js` listens on `127.0.0.1:19222..19242` and writes a dynamic token to `{dataRoot}/heybox-dev-mcp.json` (default `%APPDATA%\BetterHeyboxChat\heybox-dev-mcp.json`). `mcp-server.mjs` exposes universal **MCP stdio** (auto-matching newline JSON and `Content-Length`) and optional **Streamable HTTP** (`--http`).

## Client Setup Quick Reference

Entry script (installed user plugin path): `%APPDATA%\BetterHeyboxChat\plugins\heybox-dev-mcp\mcp-server.mjs` (or local repo `BetterHeyboxChat-plugins/heybox-dev-mcp/mcp-server.mjs`).

| Client | Format / Command |
| --- | --- |
| Cursor / Claude Desktop / Claude Code (`.mcp.json`) / Windsurf / Cline / Roo Code / Antigravity / BaoCode / Cherry Studio | `{"mcpServers":{"heybox-dev":{"command":"node","args":["<abs-path>/mcp-server.mjs"]}}}` |
| VS Code (`.vscode/mcp.json`) | `{"servers":{"heybox-dev":{"type":"stdio","command":"node","args":["<abs-path>/mcp-server.mjs"]}}}` |
| OpenAI Codex (`~/.codex/config.toml`) | `[mcp_servers.heybox-dev]`<br>`command = "node"`<br>`args = ["<abs-path>/mcp-server.mjs"]` |
| Claude Code / Codex CLI | `claude mcp add heybox-dev -- node "<abs-path>/mcp-server.mjs"` / `codex mcp add heybox-dev -- node "<abs-path>/mcp-server.mjs"` |
| Streamable HTTP (local) | Start `node "<abs-path>/mcp-server.mjs" --http 19223`, connect to `http://127.0.0.1:19223/mcp` |

CLI helpers:
- `node "<abs-path>/mcp-server.mjs" --check` — verify handshake file, bridge `/health`, `status`, and CDP targets.
- `node "<abs-path>/mcp-server.mjs" --config [standard|entry|vscode|codex|cli|http]` — print ready-to-paste config.

Optional env vars: `BETTERHEYBOXCHAT_PROFILE`, `HEYBOX_DEV_MCP_HANDSHAKE`, `HEYBOX_DEV_MCP_URL`, `HEYBOX_DEV_MCP_TOKEN`, `HEYBOX_CDP_PORT`.

## Tool-First Debugging Workflow

Always start with read-only tools before `heybox_eval`:

1. **`heybox_status` first**: Verify `bridge.ok`, `ready`, `hasVue`, `hasStore`, `clientVersion`, `bhchatVersion`, and current `roomId`/`roomName`.
2. **Check plugins & errors**:
   - `heybox_plugins` — confirm target plugin `enabled` vs `loaded` state.
   - `heybox_console` / `heybox_network` — inspect recent console errors and API calls (hooks start after `heybox-dev-mcp` loads).
3. **Inspect UI & State (Vue 2 / Vuex, NOT React)**:
   - `heybox_dom({ selector, mode: "summary" | "attrs" | "html" })` — verify element presence, classes, text, and attributes.
   - `heybox_vuex({ keys })` or `heybox_vuex({ path })` — read `cur_room_data`, `room_list`, or nested `store.state` paths.
   - `heybox_storage({ namespace: "local" | "bhchat", key })` / `heybox_env` / `heybox_paths`.
4. **Locate Webpack Modules Safely**:
   - `heybox_webpack_search({ query })` — search factory source and export keys by stable UI classes, action/mutation names, or event names (never guess numeric IDs across client versions).
   - `heybox_webpack_require({ id })` / `heybox_webpack_ids({ limit })` — inspect exports of a matched module ID.
5. **Targeted Live Execution (last resort)**:
   - `heybox_eval({ code, maxDepth })` — runs async-capable JS with `window`, `BHChat`, `document`, `console` in scope; supports Vue inspection via `document.querySelector(...)?.__vue__`.
   - `heybox_eval_file({ path })` — run a local probe script by absolute path (delete temporary probe scripts afterward).
   - `heybox_open_devtools` — open native DevTools (`F12`).
   - `heybox_cdp_targets` / `heybox_cdp_eval` — fallback only when client launched with `--remote-debugging-port`.

## Security & Discipline Rules

- **Never extract secrets**: Built-in `env`, `vuex`, `storage`, `console`, and `network` automatically redact `pkey`, cookies, `usersig`, `access_token`, and `Bearer` tokens. Do NOT use `heybox_eval` or `heybox_eval_file` to read or print `pkey`, cookies, or session credentials.
- **Never commit handshake tokens**: `heybox-dev-mcp.json` contains an active bearer token and must stay out of git.
- **Never hardcode webpack numeric IDs** in plugins or docs based on a single probe — resolve dynamically via `BHChat` or feature search.

## Troubleshooting

| Symptom | Cause & Fix |
| --- | --- |
| `连不上黑盒开发桥` | HeyboxChat isn't running or `heybox-dev-mcp` is disabled/not restarted. Run `--check` and verify `{dataRoot}/heybox-dev-mcp.json` exists. |
| `握手 token 不匹配` (401) | Client restarted; `mcp-server.mjs` re-reads handshake on every call automatically, so retry once or unset stale `HEYBOX_DEV_MCP_TOKEN`. |
| `Vuex 未就绪` | Client still booting or at login view; wait and re-check `heybox_status` `hasStore`. |
| Newline JSON / framing mismatch | `mcp-server.mjs` auto-matches `Content-Length` vs newline JSON per session, or pass `--framing newline\|content-length`. |
