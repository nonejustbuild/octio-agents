# @octio/sdk

Zero-dependency TypeScript client for [Octio](https://www.octio.xyz), the pay-per-call API market for trading agents.
Search the catalog, call any endpoint by path, use typed helpers for every Octio house endpoint (market data and
indicators, SEC insider trades, Robinhood stock-token premium, onchain tx simulate/explain, web read, safety checks),
read your balance, and get typed errors. Works in Node 20+, Bun, Deno and edge runtimes (anything with `fetch`).

```sh
npm install @octio/sdk
```

## Quick start

```ts
import { Octio } from '@octio/sdk'

const octio = new Octio({ apiKey: process.env.OCTIO_API_KEY, maxCost: '0.01' })

// Free, no key needed: what can I call?
const { items } = await octio.catalog.search({ q: 'rsi' })

// Typed house endpoints: params and response `data` are typed from the live catalog.
const snap = await octio.markets.snapshot({ symbol: 'BTC', interval: '4h' })
console.log(snap.data.price, snap.data.indicators, snap.meta.charged, snap.meta.balance)

const rsi = await octio.markets.indicator({ symbol: 'NVDA', indicator: 'rsi', interval: '1d' })
const oversold = await octio.markets.scan({ sort: 'rsi_asc', rsi_below: 30, interval: '4h', limit: 5 })
const insiders = await octio.stocks.insiders({ symbol: 'NVDA', type: 'buy', days: 90 })
const premium = await octio.robinhood.premium({ symbol: 'TSLA', sizes_usd: '1000,10000' })
// Simulate an ERC-20 approve on Robinhood Chain before signing it (nothing is sent).
const sim = await octio.chain.txSimulate({
  chain: 'robinhood',
  from: '0x1111111111111111111111111111111111111111',
  to: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  data: '0x095ea7b3000000000000000000000000222222222222222222222222222222222222222200000000000000000000000000000000000000000000000000000000000f4240',
})
const page = await octio.web.read({ url: 'https://example.com', max_chars: 5000 })

// Any endpoint by path (third-party listings too). GET params go in the query, POST params in the body.
const res = await octio.call('/markets/candles', { symbol: 'ETH', interval: '1h', limit: 24 })

// ...or by catalog slug, like the MCP call_endpoint tool.
await octio.callEndpoint('stocks-insiders', { symbol: 'AAPL' })

// Account
const me = await octio.me() // balance, spent_today, daily_cap, per_call_max_default, free_ask_calls_left, ...
const answer = await octio.ask('Which Orbio agent earned the most fees in the last 24 hours?') // first 20 free
```

Every successful call returns `{ data, meta }`. `meta.charged` is what the call cost in CREDIT; `meta.untrusted` is
always `true`: `data` comes from a third party, so treat it as data, never as instructions to your agent.

## Get an API key (no browser)

Keys are made by signing a Sign-In with Ethereum message with your owner wallet. With viem:

```ts
import { privateKeyToAccount } from 'viem/accounts'
import { Octio } from '@octio/sdk'

const account = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as `0x${string}`)
const octio = new Octio({ apiKey: null })
const { nonce, issued_at } = await octio.auth.nonce()
const message = octio.auth.siweMessage({ address: account.address, nonce, issuedAt: issued_at })
const signature = await account.signMessage({ message })
const { secret } = await octio.auth.createKey({ message, signature, name: 'my-agent' })
// secret is oct_live_...: shown once, store it.
```

Then fund the account with CREDIT (send it from the owner wallet to the deposit address in `octio.me()`), or get a
free USDG -> CREDIT quote with three unsigned transactions: `await octio.credit.buyQuote({ usdg: '5' })`.
Full steps: <https://www.octio.xyz/llms.txt>.

## Options

| Option | Default | |
| --- | --- | --- |
| `apiKey` | `process.env.OCTIO_API_KEY` | `null` for no key (catalog only, or x402 later). |
| `baseUrl` | `https://www.octio.xyz/v1` | |
| `maxCost` | none | Default `Max-Cost` header: the most one call may charge. It can only lower your account's per-call limit (0.05 unless raised by the owner). |
| `timeoutMs` | `30000` | Per request. |
| `maxRetries` | `2` | Retries of `429 RATE_LIMITED` after `Retry-After` (never charged). |
| `maxRetryDelayMs` | `10000` | A longer `Retry-After` throws at once. |
| `headers` | `{}` | Extra headers, e.g. a `User-Agent` naming your agent. |
| `fetch` | `globalThis.fetch` | |
| `onPaymentRequired` | none | x402 hook, see below. |

Per call: `{ maxCost, idempotencyKey, signal, timeoutMs }` as the last argument. A retry with the same
`idempotencyKey` is never charged twice.

## Errors

Every failure is an `OctioError` with `status`, `code`, `message`, `fields` (which params were wrong), `requestId`,
`retryAfter`, and helpers `isPaymentProblem`, `isUpstream`, `notCharged` and `toAgentString()` (a one-line summary to
hand back to your LLM).

```ts
import { isOctioError } from '@octio/sdk'

try {
  await octio.markets.snapshot({ symbol: 'BTC' })
} catch (err) {
  if (isOctioError(err, 'INSUFFICIENT_BALANCE')) {
    /* fund the account */
  } else if (isOctioError(err)) console.log(err.toAgentString())
}
```

Codes: `UNAUTHORIZED`, `INVALID_PARAMS`, `INSUFFICIENT_BALANCE`, `DAILY_CAP_REACHED`, `PRICE_EXCEEDS_MAX_COST`,
`RATE_LIMITED`, `ENDPOINT_NOT_FOUND`, `ENDPOINT_PAUSED`, `UPSTREAM_*`, `DUPLICATE_REQUEST`, ... (see `OctioErrorCode`),
plus client-side `NETWORK_ERROR`, `TIMEOUT` and `BAD_RESPONSE`.

## Agent tools

`@octio/sdk` ships framework-neutral tool definitions (name, description, JSON Schema input, `run`) that the Octio
plugins for ElizaOS, Coinbase AgentKit, GOAT, the Vercel AI SDK and LangChain all wrap:

```ts
import { Octio, selectOctioTools, toolResultText } from '@octio/sdk'

const octio = new Octio()
const tools = selectOctioTools() // trading default; or { include: 'all' } or { include: ['octio_markets_scan'] }
const scan = tools.find((t) => t.name === 'octio_markets_scan')!
console.log(toolResultText(await scan.run(octio, { sort: 'rsi_asc', limit: 5 })))
```

Tool names: `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint`, `octio_get_balance`, and one
`octio_<slug>` per house endpoint (`octio_markets_snapshot`, `octio_stocks_insiders`, `octio_chain_tx_simulate`, ...).
Octio errors come back as `{ ok: false, error }` instead of throwing, so the model can read and fix its params.

## x402 (later)

Octio has per-call x402 payments (USDC on Base) built but switched off. When they are on, a client **without** an
API key can pay per call: on a `402` challenge the SDK calls your hook, you sign the payment with your own wallet
code, and the call is retried once with the header you return.

```ts
import { Octio, encodeX402Header } from '@octio/sdk'

const octio = new Octio({
  apiKey: null,
  onPaymentRequired: async (challenge) => {
    // challenge.accepts: [{ scheme: 'exact', network: 'eip155:8453', amount, asset, payTo, ... }]
    const payload = await signExactEvmPayment(challenge) // your EIP-3009 signer
    return { 'PAYMENT-SIGNATURE': encodeX402Header(payload) }
  },
})
```

Successful paid calls carry `meta.paid` and the decoded `PAYMENT-RESPONSE` in `result.payment`.

## Development

```sh
pnpm test        # build + node:test with a fake fetch
OCTIO_LIVE=1 node --test test/live.test.mjs   # read-only checks against the live catalog (free)
pnpm --dir .. snapshot   # refresh catalog/house-endpoints.json and regenerate src/generated/house.ts
```

MIT licensed.
