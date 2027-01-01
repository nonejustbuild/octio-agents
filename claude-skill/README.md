# Octio Agent Skill and MCP configs

- `octio/`: an [Agent Skill](https://agentskills.io/specification) (`SKILL.md` + `references/endpoints.md`). It teaches
  an agent to discover and call Octio over MCP or HTTP: which endpoint fits which need, real params, the money rules
  and the error codes.
- `mcp-configs/`: ready-to-paste MCP client configs for the remote server `https://www.octio.xyz/mcp` (Streamable HTTP).

Searching the catalog (`search_endpoints`, `get_endpoint`) works with no key. Paid tools (`call_endpoint`, `ask`,
`get_balance`, `funding_options`, and `topup_credit` while top-ups are
open) need an API key sent as `Authorization: Bearer <key>`, or an OAuth sign-in in
apps that support it; `call_endpoint_x402` needs neither, only a wallet that pays for the call. An agent opens an account with no key and no deposit: MCP `sign_up` then `finish_sign_up`,
or `GET /v1/auth/nonce` and `POST /v1/auth/keys`. With no key, `call_endpoint {endpoint, params, address}` returns the
message to sign and the call as `pending_call`. That shortcut depends on `MCP_SIGNUP_SAME_SESSION_ENABLED`; if it is
off, use `sign_up` then `finish_sign_up`. While the welcome grant is on, a new account gets 0.03 CREDIT, once
per account owned by a wallet that signs with its own key, house endpoints with reward_credit_ok only, expires after
30 days, while the welcome pool lasts. It pays calls to Octio house endpoints that are not x402 listings and cannot be
withdrawn or transferred. The sign-up answer's `welcome_credit` says `granted`, `deferred` (queued; the waits are `daily_cap`
the next UTC day, `hourly_cap` the next UTC hour, `ip_limit` 5 minutes after the refusal, `pool_empty` 15 minutes
after the refusal, `unavailable` 1 minute after the refusal. The next try is at or after the named time: a gateway
call (free or paid) that passes its checks, `GET /v1/me`, MCP `get_balance`, a new key, an OAuth approval or
`POST /api/agent`. An earlier request leaves it queued. When the next try is not before the window closes, the
message says this grant will not be paid.) or `not_granted`.
Prices: see the live catalog, `GET https://www.octio.xyz/v1/catalog/<slug>`. Full steps:
<https://www.octio.xyz/llms.txt> (section 1) and `octio/SKILL.md`. Never commit a real key. The configs in
`mcp-configs/` hold no key.

The files in `mcp-configs/` send no `Authorization` header. A setup with no key can browse. Add the header only
when it will be `Bearer` plus a real key (see below). An empty value, `Bearer` alone, an unexpanded `${...}` and a
placeholder such as `YOUR_OCTIO_API_KEY` count as no key: `initialize` and `tools/list` succeed, and a paid tool
answers HTTP 200 with a tool error whose message gives the sign-up steps (`sign_up`, then `finish_sign_up`).

## Install the skill

- **Claude Code:** copy the folder to `~/.claude/skills/octio/` (all projects) or `.claude/skills/octio/` (one project).
- **claude.ai / Claude Desktop:**
  1. Zip the `octio` folder.
  2. Upload it under Settings > Capabilities > Skills.
  3. Add the Octio connector too (below), because skills there reach the network through connectors.
- **Claude API (Agent Skills):** skills there run without network access, so they cannot call Octio. Use the MCP
  connector feature of the Messages API instead, pointing at `https://www.octio.xyz/mcp`.

The skill folder follows the spec: `name: octio` (it matches the folder name), a description of 767 of the allowed
1,024 characters, and a body of 231 lines. Validate it with `skills-ref validate ./octio`. After the catalog changes,
regenerate `references/endpoints.md` with `node scripts/endpoints-md.mjs` (run it after `pnpm snapshot` in
`integrations/`).

## Connect the MCP server

| Client | How |
| --- | --- |
| **Claude Code** | Put [`claude-code.mcp.json`](mcp-configs/claude-code.mcp.json) in the project as `.mcp.json`, or run `claude mcp add --transport http octio https://www.octio.xyz/mcp --scope user`. Neither sends a header. To sign in with OAuth, run `/mcp`. |
| **Claude Desktop / claude.ai** | Customize > Connectors > Add custom connector: name `Octio`, URL `https://www.octio.xyz/mcp`. Choose "Sign in now" or "OAuth", whichever it shows: the owner signs in with a browser wallet. With "Sign in when needed", Claude connects and searches, but never asks them to sign in. Without the connectors UI, use the [`mcp-remote` bridge](mcp-configs/claude-desktop-mcp-remote.json) in `claude_desktop_config.json` (it needs Node). That file sends no header. |
| **Cursor** | [`cursor.mcp.json`](mcp-configs/cursor.mcp.json) as `~/.cursor/mcp.json` or `.cursor/mcp.json`. It sends no header. One-click link for the same browse-only setup: `cursor://anysphere.cursor-deeplink/mcp/install?name=octio&config=eyJ1cmwiOiJodHRwczovL3d3dy5vY3Rpby54eXovbWNwIn0=` |
| **Windsurf** | [`windsurf.mcp_config.json`](mcp-configs/windsurf.mcp_config.json) as `~/.codeium/windsurf/mcp_config.json`. The URL field is `serverUrl`. No header. |
| **Cline** | Merge [`cline_mcp_settings.json`](mcp-configs/cline_mcp_settings.json) into Cline's MCP settings. Set `"type": "streamableHttp"`: without it Cline falls back to legacy SSE. No header. The free catalog tools are auto-approved; paid tools still ask. |
| **VS Code (Copilot agent mode)** | [`vscode.mcp.json`](mcp-configs/vscode.mcp.json) as `.vscode/mcp.json`. No header and no key prompt. Same as `code --add-mcp '{"name":"octio","type":"http","url":"https://www.octio.xyz/mcp"}'`. |
| **ChatGPT** | Settings > Connectors > add a custom MCP server `https://www.octio.xyz/mcp` with authentication "OAuth". |

Where these formats come from (rechecked 2026-12-16: `headers` is optional in each of them):

- Claude Code: <https://code.claude.com/docs/en/mcp>
- Claude connectors: <https://claude.com/docs/connectors/custom>
- Cursor: <https://cursor.com/docs/context/mcp>
- Windsurf: <https://docs.devin.ai/windsurf/plugins/cascade/mcp.md>
- Cline: <https://docs.cline.bot/mcp/configuring-mcp-servers>
- VS Code: <https://code.visualstudio.com/docs/agents/reference/mcp-configuration>

`mcp-remote` stays pinned to 0.16.5.

## When you have an API key

Add the header to the config you pasted, and only when the value is a real key. An empty or unexpanded value
counts as no key, so paid tools still answer with the sign-up steps.

**Claude Code.** Inside the `octio` object:

```json
"headers": { "Authorization": "Bearer ${OCTIO_API_KEY}" }
```

`${OCTIO_API_KEY}` expands from the environment. On the command line, only when that variable is set:
`claude mcp add --transport http octio https://www.octio.xyz/mcp --header "Authorization: Bearer $OCTIO_API_KEY" --scope user`.

**Cursor, Windsurf, Cline and VS Code.** Add this to the server entry. VS Code's file uses `servers`, not
`mcpServers`. Windsurf's URL field stays `serverUrl`. Cline expands `${env:OCTIO_API_KEY}` from 3.43 on; an older
Cline should use `Bearer [paste key here]` instead of leaving the variable text in the header.

```json
"headers": { "Authorization": "Bearer ${env:OCTIO_API_KEY}" }
```

VS Code can instead prompt once and store the key as a secret. Add an `inputs` entry and reference it:

```json
"inputs": [
  {
    "type": "promptString",
    "id": "octio-key",
    "description": "Octio API key (oct_live_...)",
    "password": true
  }
],
"headers": { "Authorization": "Bearer ${input:octio-key}" }
```

**Claude Desktop via mcp-remote.** Use this whole server object. The header argument is
`Authorization:${OCTIO_AUTH}` with no space before the value, so Windows does not split the header. That syntax
follows the mcp-remote README.

```json
{
  "mcpServers": {
    "octio": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@0.16.5",
        "https://www.octio.xyz/mcp",
        "--header",
        "Authorization:${OCTIO_AUTH}"
      ],
      "env": { "OCTIO_AUTH": "Bearer [paste key here]" }
    }
  }
}
```

## MCP tools

- **Free, no key:** `search_endpoints {query?, category?, max_price?, limit?}` (up to 8 results, at most 50; a higher
  limit returns more of the same search) and `get_endpoint {endpoint}` (every param),
  `sign_up {address, chain_id?, can_publish?}` and `finish_sign_up {message, signature, name?, pending_call?}`.
- **Account:** `call_endpoint {endpoint, params?, max_cost?, address?}` (`address` only with no key: it returns the
  sign-up message and `pending_call`; that shortcut depends on `MCP_SIGNUP_SAME_SESSION_ENABLED`, and if it is off,
  use `sign_up` then `finish_sign_up`), `ask {question, max_cost?}` and `get_balance`.
- **Pay per call, no account:** `call_endpoint_x402 {endpoint, params?, payment?}`, while the server offers it. Without
  a payment it answers the x402 offer (USDC on Base or USDG on Robinhood Chain) and charges nothing; sign that offer
  with your wallet and make the same call again with the payment in `_meta["x402/payment"]` or `payment`.
- **Fund your account:** two tools, each with an `action`. `funding_options` is read-only:
  `{have?, chain?, amount?, credit?}` (action `options`, the default) ranks the ways open right now for what you hold,
  `{action: "quote_usdg", amount, slippage_bps?}` quotes buying CREDIT with USDG (three unsigned transactions), and
  `any_chain_assets` / `any_chain_status {id}` cover top-ups from another chain. While top-ups are open,
  `topup_credit {asset, amount}` (action `offer`, the default) returns the EIP-712 typed data for the owner wallet to
  sign, `topup_credit {action: "submit", asset, amount, authorization, signature}` credits the account (USDC on Base
  or USDG on Robinhood Chain, gasless), and `topup_credit {action: "any_chain", origin_asset, amount_base_units,
  refund_to}` returns a deposit address for a token on another chain.
- **Ask for an endpoint that is missing:** `request_endpoint`, `list_requests` and `withdraw_request`, while they are
  open.
- **Publishing your own API** (listed only to an API key that can publish): `create_listing`, `set_listing_endpoint`,
  `set_listing_pricing`, `try_sample_call`, `draft_listing_text`, `read_openapi`, `import_openapi`,
  `get_ownership_challenge`, `check_ownership`, `submit_listing`, `listing_status`, `list_my_listings` and
  `withdraw_listing`.
