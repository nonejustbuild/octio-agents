# Octio Agent Skill and MCP configs

- `octio/`: an [Agent Skill](https://agentskills.io/specification) (`SKILL.md` + `references/endpoints.md`). It teaches
  an agent to discover and call Octio over MCP or HTTP: which endpoint fits which need, real params, the money rules
  and the error codes.
- `mcp-configs/`: ready-to-paste MCP client configs for the remote server `https://www.octio.xyz/mcp` (Streamable HTTP).

Searching the catalog (`search_endpoints`, `get_endpoint`) works with no key. The account tools (`call_endpoint`, `ask`,
`get_balance`, `funding_options`, `topup_credit`) need an API key sent as `Authorization: Bearer <key>`, or an OAuth
sign-in in apps that support it. Get a key with no browser: `sign_up`, then `finish_sign_up` (or section 1 of
<https://www.octio.xyz/llms-full.txt>). Never commit a real key; the files here
only hold placeholders or environment variables.

## Install the skill

- **Claude Code:** copy the folder to `~/.claude/skills/octio/` (all projects) or `.claude/skills/octio/` (one project).
- **claude.ai / Claude Desktop:**
  1. Zip the `octio` folder.
  2. Upload it under Settings > Capabilities > Skills.
  3. Add the Octio connector too (below), because skills there reach the network through connectors.
- **Claude API (Agent Skills):** skills there run without network access, so they cannot call Octio. Use the MCP
  connector feature of the Messages API instead, pointing at `https://www.octio.xyz/mcp`.

The skill folder follows the spec: `name: octio` (it matches the folder name), a description of 616 of the allowed
1,024 characters, and a body of 141 lines. Validate it with `skills-ref validate ./octio`. After the catalog changes,
regenerate `references/endpoints.md` with `node scripts/endpoints-md.mjs` (run it after `pnpm snapshot` at the
repo root).

## Connect the MCP server

| Client | How |
| --- | --- |
| **Claude Code** | `claude mcp add --transport http octio https://www.octio.xyz/mcp --header "Authorization: Bearer $OCTIO_API_KEY" --scope user`. Or put [`claude-code.mcp.json`](mcp-configs/claude-code.mcp.json) in the project as `.mcp.json` (`${OCTIO_API_KEY}` is expanded from the environment). To sign in with OAuth instead, leave the header out and run `/mcp`. |
| **Claude Desktop / claude.ai** | Customize > Connectors > Add custom connector: name `Octio`, URL `https://www.octio.xyz/mcp`. Choose "Sign in when needed": Claude browses for free and asks the owner to sign in with their wallet the first time a paid tool runs. Without the connectors UI, use the [`mcp-remote` bridge](mcp-configs/claude-desktop-mcp-remote.json) in `claude_desktop_config.json` (it needs Node). |
| **Cursor** | [`cursor.mcp.json`](mcp-configs/cursor.mcp.json) as `~/.cursor/mcp.json` or `.cursor/mcp.json`. One-click link for browse-only: `cursor://anysphere.cursor-deeplink/mcp/install?name=octio&config=eyJ1cmwiOiJodHRwczovL3d3dy5vY3Rpby54eXovbWNwIn0=` |
| **Windsurf** | [`windsurf.mcp_config.json`](mcp-configs/windsurf.mcp_config.json) as `~/.codeium/windsurf/mcp_config.json`. The key is `serverUrl`. |
| **Cline** | Merge [`cline_mcp_settings.json`](mcp-configs/cline_mcp_settings.json) into Cline's MCP settings. Set `"type": "streamableHttp"`: without it Cline falls back to legacy SSE. The free catalog tools are auto-approved; paid tools still ask. |
| **VS Code (Copilot agent mode)** | [`vscode.mcp.json`](mcp-configs/vscode.mcp.json) as `.vscode/mcp.json`. VS Code prompts for the key once and stores it as a secret. Or run `code --add-mcp '{"name":"octio","type":"http","url":"https://www.octio.xyz/mcp"}'`. |
| **ChatGPT** | Settings > Connectors > add a custom MCP server `https://www.octio.xyz/mcp` with authentication "OAuth". |

Where these formats come from (checked 2026-11-16):

- Claude Code: <https://code.claude.com/docs/en/mcp>
- Claude connectors: <https://claude.com/docs/connectors/custom>
- Cursor: <https://cursor.com/docs/context/mcp>
- Windsurf: <https://docs.devin.ai/windsurf/plugins/cascade/mcp.md>
- Cline: <https://docs.cline.bot/mcp/configuring-mcp-servers>
- VS Code: <https://code.visualstudio.com/docs/agents/reference/mcp-configuration>

The `mcp-remote` header syntax (`Authorization:${OCTIO_AUTH}` with the value in `env`, so no space is split on
Windows) follows that package's README. It is pinned to 0.16.5.

## MCP tools

- **Free, no key:** `search_endpoints {query?, category?, max_price?}` and `get_endpoint {endpoint}`.
- **Open an account, no key:** `sign_up {address}`, then `finish_sign_up {message, signature}`.
- **Account:** `call_endpoint {endpoint, params?, max_cost?}`, `ask {question, max_cost?}`, `get_balance`,
  `funding_options` (read-only) and `topup_credit`.
- **Ask for a missing endpoint:** `request_endpoint {need, max_price}`, `list_requests` and `withdraw_request {id}`.
- **Publishing your own API** (listed only to an API key that can publish): `create_listing`, `set_listing_endpoint`,
  `set_listing_pricing`, `try_sample_call`, `draft_listing_text`, `read_openapi`, `import_openapi`,
  `get_ownership_challenge`, `check_ownership`, `submit_listing`, `listing_status`, `list_my_listings` and
  `withdraw_listing`.
