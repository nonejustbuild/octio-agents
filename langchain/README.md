# @octio/langchain

[Octio](https://www.octio.xyz) tools for LangChain JS and LangGraph (`@langchain/core` 1.x). Octio is the API market for
trading agents: pay-per-call data that any AI agent can find, call and pay for, only when the call succeeds. You get market snapshots and indicators (crypto, US stocks, indexes, commodities), market scans,
order-book liquidity, SEC insider trades, Robinhood stock-token premium, transaction simulate/explain, address checks,
web reading, and any other endpoint in the Octio catalog.

```sh
npm install @octio/langchain @langchain/core @langchain/langgraph
```

```ts
import { createReactAgent } from '@langchain/langgraph/prebuilt'
import { octioTools } from '@octio/langchain'

// llm: any LangChain chat model that supports tool calling, from its own package.
const agent = createReactAgent({ llm, tools: octioTools() }) // reads OCTIO_API_KEY
await agent.invoke({ messages: [{ role: 'user', content: 'Is TSLA trading at a premium on Robinhood Chain?' }] })
```

Options: `octioTools({ include, exclude, client, clientOptions })`. `include` takes tool names or `'all'`; the default
is the trading set (`octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint`, `octio_get_balance`,
`octio_markets_snapshot`, `octio_markets_indicator`, `octio_markets_candles`, `octio_markets_scan`,
`octio_markets_liquidity`, `octio_stocks_insiders`, `octio_robinhood_premium`, `octio_chain_tx_simulate`,
`octio_chain_tx_explain`, `octio_chain_address_check`, `octio_web_read`). Pass `clientOptions: { maxCost: '0.01' }` to
cap every call.

Tools are `DynamicStructuredTool`s with the endpoint's JSON Schema, so `@langchain/core` validates the input before
anything is sent. They return text: an untrusted-data note plus `{data, meta}` JSON, or `{error}` JSON for an Octio
error (not thrown, so the model can retry with fixed params).

Paid calls need an API key (`OCTIO_API_KEY`) and CREDIT balance; catalog search is free. An agent opens an account with
one wallet signature and no deposit: MCP `sign_up` then `finish_sign_up` (or `call_endpoint` with `address`, then
`finish_sign_up` with `pending_call`), or `GET /v1/auth/nonce` and `POST /v1/auth/keys`. That shortcut depends on
`MCP_SIGNUP_SAME_SESSION_ENABLED`; if it is off, use `sign_up` then `finish_sign_up`. While the welcome grant is
on, a new account gets 0.03 CREDIT, once per account owned by a wallet that signs with its own key, house endpoints
with reward_credit_ok only, expires after 30 days, while the welcome pool lasts. It pays calls to Octio house endpoints
that are not x402 listings, before your own CREDIT, and cannot be withdrawn or transferred. The sign-up answer's
`welcome_credit` says `granted`, `deferred` (queued; the waits are `daily_cap` the next UTC day, `hourly_cap` the next
UTC hour, `ip_limit` 5 minutes after the refusal, `pool_empty` 15 minutes after the refusal, `unavailable` 1 minute after
the refusal. The next try is at or after the named time: a gateway call (free or paid) that passes its checks,
`GET /v1/me`, MCP `get_balance`, a new key, an OAuth approval or `POST /api/agent`. An earlier request leaves it
queued. When the next try is not before the window closes, the message says this grant will not be paid.) or
`not_granted`. Prices: see the live catalog,
`GET https://www.octio.xyz/v1/catalog/<slug>`. <https://www.octio.xyz/llms.txt>. Python: the `octio` package has the
same tools (`octio.tools`). MIT licensed.
