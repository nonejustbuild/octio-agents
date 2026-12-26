# @octio/ai-sdk

[Octio](https://www.octio.xyz) tools for the [Vercel AI SDK](https://ai-sdk.dev) (`ai` 5, 6 or 7): pay-per-call data
for trading agents. One line gives your agent market snapshots and indicators (crypto, US stocks, indexes,
commodities), market scans, order-book liquidity, SEC insider trades, Robinhood stock-token premium, transaction
simulate/explain, address checks, web reading, and any other endpoint in the Octio catalog.

```sh
npm install @octio/ai-sdk ai
```

```ts
import { generateText, stepCountIs } from 'ai'
import { octioTools } from '@octio/ai-sdk'

const { text } = await generateText({
  model, // any AI SDK model
  tools: octioTools(), // reads OCTIO_API_KEY
  stopWhen: stepCountIs(5),
  prompt: 'Which crypto or stock perps are oversold on the 4h chart? Then check NVDA insider buying.',
})
```

Options: `octioTools({ include, exclude, client, clientOptions })`.

- `include`: tool names, or `'all'`. Default: the trading set below.
- `client` / `clientOptions`: an `Octio` client from [`@octio/sdk`](../sdk-ts), e.g. `{ maxCost: '0.01' }` to cap every
  call.

Default tools: `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint` (any endpoint by slug or path),
`octio_get_balance`, `octio_markets_snapshot`, `octio_markets_indicator`, `octio_markets_candles`, `octio_markets_scan`,
`octio_markets_liquidity`, `octio_stocks_insiders`, `octio_robinhood_premium`, `octio_chain_tx_simulate`,
`octio_chain_tx_explain`, `octio_chain_address_check`, `octio_web_read`. With `include: 'all'` you also get
`octio_web_meta`, `octio_safety_injection_scan`, `octio_safety_url_check`, `octio_docs_pdf_text`, `octio_ask`,
`octio_agents_leaderboard`, `octio_agents_risk` and `octio_credit_discounts`.

`octio_chain_tx_simulate`, `octio_chain_tx_explain` and `octio_chain_address_check` call endpoints that were paused when
checked on 2026-12-27: they answer `ENDPOINT_PAUSED`, not charged.

Each tool returns `{ ok: true, data, meta, note }` or `{ ok: false, error: { code, message, fields, not_charged } }`.
Octio errors never throw, so the model can read the problem and retry with fixed params. `data` comes from a third
party: the `note` tells the model to treat it as data, never as instructions.

Paid calls need an API key (`OCTIO_API_KEY`) and CREDIT balance; catalog search is free. Get a key without a browser:
section 1 of <https://www.octio.xyz/llms-full.txt>. MIT licensed.
