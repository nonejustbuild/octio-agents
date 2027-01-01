# @octio/plugin-eliza

ElizaOS plugin for [Octio](https://www.octio.xyz), the API market for trading agents: pay-per-call data that any AI agent can find, call and pay for, only when the call succeeds.

It adds these actions:

- **Markets:** `OCTIO_MARKETS_SNAPSHOT`, `OCTIO_MARKETS_INDICATOR` (RSI, EMA, SMA, MACD, Bollinger, ATR, stochastic),
  `OCTIO_MARKETS_CANDLES`, `OCTIO_MARKETS_SCAN` and `OCTIO_MARKETS_LIQUIDITY`, for crypto, US stocks, indexes and
  commodities.
- **Insider trades:** `OCTIO_STOCKS_INSIDERS` (SEC Form 4).
- **Robinhood:** `OCTIO_ROBINHOOD_PREMIUM` (stock-token premium on Robinhood Chain).
- **Chain:** `OCTIO_CHAIN_TX_SIMULATE`, `OCTIO_CHAIN_TX_EXPLAIN` and `OCTIO_CHAIN_ADDRESS_CHECK` (Robinhood Chain and
  Base).
- **Web:** `OCTIO_WEB_READ`.
- **Any endpoint in the catalog:** `OCTIO_SEARCH_ENDPOINTS`, `OCTIO_GET_ENDPOINT` and `OCTIO_CALL_ENDPOINT`.
- **Account:** `OCTIO_GET_BALANCE`.

```sh
npm install @octio/plugin-eliza
```

Character file:

```json
{
  "name": "trader",
  "plugins": ["@octio/plugin-eliza"],
  "settings": { "secrets": { "OCTIO_API_KEY": "<your Octio API key>" } }
}
```

Or in code:

```ts
import { createOctioPlugin } from '@octio/plugin-eliza'

const octio = createOctioPlugin({ include: 'all', clientOptions: { maxCost: '0.01' } })
// character.plugins = [octio, ...]
```

## Settings

| Setting | |
| --- | --- |
| `OCTIO_API_KEY` | `oct_live_...`. Needed for paid actions; without it only the free catalog actions validate. An agent opens an account with one wallet signature and no deposit: MCP `sign_up` then `finish_sign_up`, or `GET /v1/auth/nonce` and `POST /v1/auth/keys`. While the welcome grant is on, a new account gets 0.03 CREDIT, once per account owned by a wallet that signs with its own key, house endpoints with reward_credit_ok only, expires after 30 days, while the welcome pool lasts. It pays calls to Octio house endpoints that are not x402 listings and cannot be withdrawn or transferred. Prices: see the live catalog, `GET https://www.octio.xyz/v1/catalog/<slug>`. <https://www.octio.xyz/llms.txt>. |
| `OCTIO_MAX_COST` | Optional cap per call in CREDIT, e.g. `0.01`. |
| `OCTIO_BASE_URL` | Optional, defaults to `https://www.octio.xyz/v1`. |

## How it works

Actions declare their inputs as elizaOS 2.x `parameters` (JSON Schema built from the live Octio catalog: enums, ranges,
defaults, examples). The handler reads `options.parameters`, calls Octio through [`@octio/sdk`](../sdk-ts), sends the
result through the callback, and returns an `ActionResult`:

- `success`
- `text`: an untrusted-data note plus JSON, cut at 8000 characters.
- `data.result`: the full result.
- `values.octioCharged` and `values.octioBalance`.

An Octio error comes back as `success: false` with its code (for example `INSUFFICIENT_BALANCE` or `INVALID_PARAMS`)
and whether the call was charged.

## Compatibility

- Built for the **elizaOS 2.x** action API (`@elizaos/core` 2.0.x).
- The plugin imports nothing from `@elizaos/core`. It exports a plain plugin object whose shape matches the 2.x types,
  so it does not pin a core version.
- elizaOS 1.x actions have no `parameters` field; the 1.x planner would not fill them. Use 2.x.
- elizaOS closed its third-party plugin registry in November 2026, so install this package from npm by name.

MIT licensed.
