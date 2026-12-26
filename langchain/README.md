# @octio/langchain

[Octio](https://www.octio.xyz) tools for LangChain JS and LangGraph (`@langchain/core` 1.x): pay-per-call data for
trading agents. You get market snapshots and indicators (crypto, US stocks, indexes, commodities), market scans,
order-book liquidity, SEC insider trades, Robinhood stock-token premium, transaction simulate/explain, address checks,
web reading, and any other endpoint in the Octio catalog.

```sh
npm install @octio/langchain @langchain/core
```

```ts
import { createReactAgent } from '@langchain/langgraph/prebuilt'
import { octioTools } from '@octio/langchain'

const agent = createReactAgent({ llm, tools: octioTools() }) // reads OCTIO_API_KEY
await agent.invoke({ messages: [{ role: 'user', content: 'Is TSLA trading at a premium on Robinhood Chain?' }] })
```

Options: `octioTools({ include, exclude, client, clientOptions })`. `include` takes tool names or `'all'`; the default
is the trading set (`octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint`, `octio_get_balance`,
`octio_markets_snapshot`, `octio_markets_indicator`, `octio_markets_candles`, `octio_markets_scan`,
`octio_markets_liquidity`, `octio_stocks_insiders`, `octio_robinhood_premium`, `octio_chain_tx_simulate`,
`octio_chain_tx_explain`, `octio_chain_address_check`, `octio_web_read`). Pass `clientOptions: { maxCost: '0.01' }` to
cap every call.

`octio_chain_tx_simulate`, `octio_chain_tx_explain` and `octio_chain_address_check` call endpoints that were paused when
checked on 2026-12-27: they answer `ENDPOINT_PAUSED`, not charged.

Tools are `DynamicStructuredTool`s with the endpoint's JSON Schema, so `@langchain/core` validates the input before
anything is sent. They return text: an untrusted-data note plus `{data, meta}` JSON, or `{error}` JSON for an Octio
error (not thrown, so the model can retry with fixed params).

Paid calls need an API key (`OCTIO_API_KEY`) and CREDIT balance; catalog search is free. Get a key without a browser:
section 1 of <https://www.octio.xyz/llms-full.txt>. Python: the `octio` package has the
same tools (`octio.tools`). MIT licensed.
