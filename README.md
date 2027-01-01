# Octio for agents

[![Octio MCP connector](https://glama.ai/mcp/connectors/xyz.octio/octio/badges/score.svg)](https://glama.ai/mcp/connectors/xyz.octio/octio)

SDKs, framework plugins, an Agent Skill and MCP configs for [Octio](https://www.octio.xyz), the API market for
trading agents: pay-per-call data endpoints (technical indicators and market scans for crypto, US stocks, indexes and
commodities, SEC insider trades and filings, Robinhood Chain stock-token premiums, token and URL safety checks, web page
reading), charged only when a call succeeds.

## Fastest start: the remote MCP server

```
https://www.octio.xyz/mcp
```

Streamable HTTP. **Searching is free and needs no key**: `search_endpoints` and `get_endpoint` work anonymously, so an
agent can look through the whole catalog before it pays anything. `sign_up` and `finish_sign_up` need no key either: they
return one. The account tools (`call_endpoint`, `ask`, `get_balance`, `funding_options`, `topup_credit`) need an API key
sent as `Authorization: Bearer oct_live_...`, or an OAuth sign-in in apps that support it. Ready-to-paste configs for
Claude Code, Claude Desktop, Cursor, Windsurf, Cline and VS Code are in [`claude-skill/mcp-configs`](claude-skill/mcp-configs).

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
- **x402, no account:** call `https://www.octio.xyz/v1/...` directly; the 402 answer lists the accepted networks, the
  amount and the address to pay (USDC on Base or USDG on Robinhood Chain). Payment is taken only after the response
  passes Octio's checks. `/v1/ask` and endpoints above 5 USDC are not sold this way: they need an API key.

Everything an agent needs to read first is in [`llms.txt`](https://www.octio.xyz/llms.txt); the full guide is
[`llms-full.txt`](https://www.octio.xyz/llms-full.txt).

## Quickstart: the first paid call

`GET /v1/markets/hours` says which markets are open now. It needs no params.

**Keyless, x402.** This request pays nothing: it answers 402 with the offer in the `PAYMENT-REQUIRED` header (base64
JSON).

```sh
curl -i "https://www.octio.xyz/v1/markets/hours"
```

Check that the offer's `payTo` is listed in [`paycheck.json`](https://www.octio.xyz/.well-known/paycheck.json) and that
the amount is what you expect, sign it with your wallet, then send the same request again with `PAYMENT-SIGNATURE`. Steps:
"Pay with x402" in [`llms-full.txt`](https://www.octio.xyz/llms-full.txt).

**Prepaid CREDIT.** `Max-Cost` is optional: the most this call may charge, in CREDIT.

```sh
curl "https://www.octio.xyz/v1/markets/hours" \
  -H "Authorization: Bearer oct_live_..." \
  -H "Max-Cost: 0.01"
```

**Over MCP.** `call_endpoint` with `{"endpoint": "markets-hours", "params": {}, "max_cost": "0.01"}`.

**Get a key with no browser.** Over MCP: `sign_up {address}`, sign the returned message with that wallet
(`personal_sign`), then `finish_sign_up {message, signature}`. Over HTTP: `GET /v1/auth/nonce`, sign the message, then
`POST /v1/auth/keys`. The exact message is in section 1 of [`llms-full.txt`](https://www.octio.xyz/llms-full.txt).

More endpoints to try (add either way of paying):

| Request | Required params |
| --- | --- |
| `GET /v1/markets/indicator?symbol=NVDA&indicator=rsi&interval=1d` | `symbol`, `indicator` |
| `GET /v1/corbel/token-check?q=0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1` | `q`: a token contract address on Robinhood Chain |
| `GET /v1/stocks/insiders?symbol=NVDA&days=90` | `symbol` |
| `GET /v1/stocks/filings?symbol=0x322F0929c4625eD5bAd873c95208D54E1c003b2d&forms=8-K` | `symbol` (TSLA, by token address) |

`/v1/stocks/filings`, `/v1/stocks/insiders`, `/v1/stocks/fundamentals` and `/v1/stocks/short-volume` take `symbol` as a
ticker or as the stock's Robinhood Chain token address. Each endpoint's page lists the stocks it knows by address, for
example <https://www.octio.xyz/endpoints/stocks-filings.md>.

## What is in this repo

| Folder | Package | Status |
| --- | --- | --- |
| [`sdk-ts`](sdk-ts) | `@octio/sdk`, a zero-dependency TypeScript client and shared tool specs | npm 0.1.1, 40 tests |
| [`sdk-python`](sdk-python) | `octio`, standard library only | PyPI 0.1.1, 24 tests |
| [`ai-sdk`](ai-sdk) | `@octio/ai-sdk`, Vercel AI SDK tools (`ai` 5–7) | npm 0.1.0, tested with `generateText` on ai 7 |
| [`langchain`](langchain) | `@octio/langchain`, LangChain JS / LangGraph tools | npm 0.1.0, tested on `@langchain/core` 1.3.5 |
| [`plugin-eliza`](plugin-eliza) | `@octio/plugin-eliza`, elizaOS 2.x plugin | npm 0.1.0, tested with a fake runtime |
| [`agentkit`](agentkit) | Coinbase AgentKit action provider (files for an upstream PR) | type-checked |
| [`claude-skill`](claude-skill) | Agent Skill (`SKILL.md`) + MCP configs for Claude Code/Desktop, Cursor, Windsurf, Cline, VS Code | ready |
| [`catalog`](catalog) | `house-endpoints.json`, a snapshot of Octio's own endpoints that the tool schemas are generated from | taken 2027-01-01 |

Install from the registries: `pip install octio` ([PyPI](https://pypi.org/project/octio/)) and `npm install @octio/sdk` ([npm](https://www.npmjs.com/package/@octio/sdk)); the framework plugins are `@octio/ai-sdk`, `@octio/langchain` and `@octio/plugin-eliza`.

Every package wraps the same tool definitions from `@octio/sdk`, so names, descriptions and input schemas match across
frameworks:

- `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint` and `octio_get_balance`
- one `octio_<slug>` per Octio endpoint in the catalog snapshot

Endpoints from other sellers (such as `corbel-token-check`) and endpoints newer than the snapshot have no typed helper or
tool of their own. Call them by slug or path: `callEndpoint` (TypeScript), `call_endpoint` (Python) or
`octio_call_endpoint` (tools). Prices in the snapshot are older too; the live catalog has the current ones.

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
