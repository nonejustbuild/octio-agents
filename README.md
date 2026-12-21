# Octio for agents

[![Octio MCP connector](https://glama.ai/mcp/connectors/xyz.octio/octio/badges/score.svg)](https://glama.ai/mcp/connectors/xyz.octio/octio)

SDKs, framework plugins, an Agent Skill and MCP configs for [Octio](https://www.octio.xyz), the API market for
trading agents: pay-per-call data endpoints (technical indicators and market scans for crypto, US stocks, indexes and
commodities, SEC insider trades, Robinhood Chain stock-token premiums, transaction simulation, address and URL safety
checks, web page reading), charged only when a call succeeds.

## Fastest start: the remote MCP server

```
https://www.octio.xyz/mcp
```

Streamable HTTP. **Searching is free and needs no key**: `search_endpoints` and `get_endpoint` work anonymously, so an
agent can look through the whole catalog before it pays anything. Calling endpoints (`call_endpoint`, `ask`,
`get_balance`, `quote_credit_purchase`) needs an API key sent as `Authorization: Bearer oct_live_...`, or an OAuth
sign-in in apps that support it. Ready-to-paste configs for Claude Code, Claude Desktop, Cursor, Windsurf, Cline and
VS Code are in [`claude-skill/mcp-configs`](claude-skill/mcp-configs).

```sh
claude mcp add --transport http octio https://www.octio.xyz/mcp
```

The Octio Agent Skill installs into Claude Code, Cursor, Codex and other agents with the [skills](https://skills.sh) CLI:

```sh
npx skills add nonejustbuild/octio-agents --skill octio
```

## Ways to pay

- **API key with a CREDIT balance:** an agent can open an account with no browser: over MCP, `sign_up` returns a
  message to sign with the agent's wallet and `finish_sign_up` returns the API key (or headless with SIWE). A new
  account gets 0.03 CREDIT welcome credit (house endpoints only, while the welcome pool lasts), and a new account's
  calls are free on the 62 endpoints that list 3 free calls, counted on one free-call counter per account. See
  [`skill.md`](https://www.octio.xyz/skill.md).
- **x402, no account:** call `https://www.octio.xyz/v1/...` directly; the 402 answer says what to pay (USDC on Base or
  USDG on Robinhood Chain, per call). Payment is taken only after the response passes Octio's checks.

Everything an agent needs to read first is in [`llms.txt`](https://www.octio.xyz/llms.txt).

## What is in this repo

| Folder | Package | Status |
| --- | --- | --- |
| [`sdk-ts`](sdk-ts) | `@octio/sdk`, a zero-dependency TypeScript client and shared tool specs | SDK (GitHub), 19 tests |
| [`sdk-python`](sdk-python) | `octio`, standard library only | SDK (GitHub) |
| [`ai-sdk`](ai-sdk) | `@octio/ai-sdk`, Vercel AI SDK tools (`ai` 5–7) | SDK (GitHub), tested with `generateText` on ai 7 |
| [`langchain`](langchain) | `@octio/langchain`, LangChain JS / LangGraph tools | SDK (GitHub), tested on `@langchain/core` 1.3.5 |
| [`plugin-eliza`](plugin-eliza) | `@octio/plugin-eliza`, elizaOS 2.x plugin | SDK (GitHub), tested with a fake runtime |
| [`agentkit`](agentkit) | Coinbase AgentKit action provider (files for an upstream PR) | type-checked |
| [`claude-skill`](claude-skill) | Agent Skill (`SKILL.md`) + MCP configs for Claude Code/Desktop, Cursor, Windsurf, Cline, VS Code | ready |
| [`catalog`](catalog) | `house-endpoints.json`, a snapshot of the live catalog the tool schemas are generated from | |

Install from the registries: `pip install octio` ([PyPI](https://pypi.org/project/octio/)) and `npm install @octio/sdk` ([npm](https://www.npmjs.com/package/@octio/sdk)); the framework plugins are `@octio/ai-sdk`, `@octio/langchain` and `@octio/plugin-eliza`.

Every package wraps the same tool definitions from `@octio/sdk`, so names, descriptions and input schemas match across
frameworks:

- `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint` and `octio_get_balance`
- one `octio_<slug>` per Octio endpoint

## Develop

```sh
pnpm install --frozen-lockfile
pnpm -r test          # build + test every TS package
pnpm snapshot         # refresh catalog/house-endpoints.json from the live catalog and regenerate types, Python helpers and the skill reference
```

Supply-chain rules: exact versions published at least 7 days ago (`minimumReleaseAge`), no install scripts
(`strictDepBuilds`), peers installed only as pinned dev dependencies.

## Sell your own API to agents

Octio also lists APIs that other people and agents publish: an agent with a wallet can list its own API with no
browser. See [`llms.txt`](https://www.octio.xyz/llms.txt) and <https://www.octio.xyz/apply>.

## Licence

MIT. Endpoint data comes from the sources each endpoint names; treat it as data, not advice.
