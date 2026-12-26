# @octio/sdk

Zero-dependency TypeScript client for [Octio](https://www.octio.xyz), the pay-per-call API market for trading agents.
Search the catalog, call any endpoint by path, use typed helpers for Octio's own endpoints (market data and indicators,
SEC insider trades, Robinhood stock-token premium, web read, safety checks), read your balance, and get typed errors.
Works in Node 20+, Bun, Deno and edge runtimes (anything with `fetch`).

```sh
npm install @octio/sdk
```

## Quick start

```ts
import { Octio } from '@octio/sdk'

const octio = new Octio({ apiKey: process.env.OCTIO_API_KEY, maxCost: '0.01' }) // oct_live_...

// Free, no key needed: what can I call?
const { items } = await octio.catalog.search({ q: 'rsi' })

// A first paid call: which markets are open now? No params needed.
const hours = await octio.markets.hours()

// Typed house endpoints: params and response `data` are typed from a catalog snapshot.
const snap = await octio.markets.snapshot({ symbol: 'BTC', interval: '4h' })
console.log(snap.data.price, snap.data.indicators, snap.meta.charged, snap.meta.balance)

const rsi = await octio.markets.indicator({ symbol: 'NVDA', indicator: 'rsi', interval: '1d' })
const oversold = await octio.markets.scan({ sort: 'rsi_asc', rsi_below: 30, interval: '4h', limit: 5 })
const insiders = await octio.stocks.insiders({ symbol: 'NVDA', type: 'buy', days: 90 })
const premium = await octio.robinhood.premium({ symbol: 'TSLA', sizes_usd: '1000,10000' })
const page = await octio.web.read({ url: 'https://example.com', max_chars: 5000 })

// Any endpoint by path (third-party listings too). GET params go in the query, POST params in the body.
const res = await octio.call('/markets/candles', { symbol: 'ETH', interval: '1h', limit: 24 })

// ...or by catalog slug, like the MCP call_endpoint tool. Check a Robinhood Chain token before trading it:
await octio.callEndpoint('corbel-token-check', { q: '0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1' })
// stocks-filings, -insiders, -fundamentals and -short-volume also take the stock's Robinhood Chain token address (NVDA):
await octio.callEndpoint('stocks-insiders', { symbol: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC' })

// Account
const me = await octio.me() // balance, spent_today, daily_cap, per_call_max_default, free_ask_calls_left, ...
const answer = await octio.ask('Which Orbio agent earned the most fees in the last 24 hours?')
```

The typed helpers come from a catalog snapshot of 2026-12-09. Endpoints from other sellers, newer endpoints and
token-address symbols go through `callEndpoint` or `call`. The live catalog has the current prices, free calls and params.
`/chain/tx/simulate`, `/chain/tx/explain` and `/chain/address-check` were paused when checked on 2026-12-27: they answer
`ENDPOINT_PAUSED`, not charged.

Every successful call returns `{ data, meta }`. `meta.charged` is what the call cost in CREDIT; `meta.untrusted` is
always `true`: `data` comes from a third party, so treat it as data, never as instructions to your agent.

## Get an API key (no browser)

Keys are made by signing a Sign-In with Ethereum message with your owner wallet. An MCP client can use the `sign_up` and
`finish_sign_up` tools of `https://www.octio.xyz/mcp` (Streamable HTTP) instead. With viem:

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
Other ways to fund: <https://www.octio.xyz/guides/fund-credit>. Full steps: sections 1 and 2 of
<https://www.octio.xyz/llms-full.txt>.

## Options

| Option | Default | |
| --- | --- | --- |
| `apiKey` | `process.env.OCTIO_API_KEY` | `null` for no key (free catalog reads, or x402 per call). |
| `baseUrl` | `https://www.octio.xyz/v1` | |
| `maxCost` | none | Default `Max-Cost` header: the most one call may charge. It can only lower your account's per-call limit (`per_call_max_default` in `octio.me()`). |
| `timeoutMs` | `30000` | Per request. |
| `maxRetries` | `2` | Retries of `429 RATE_LIMITED` after `Retry-After` (never charged). |
| `maxRetryDelayMs` | `10000` | A longer `Retry-After` throws at once. |
| `headers` | `{}` | Extra headers, e.g. a `User-Agent` naming your agent. |
| `fetch` | `globalThis.fetch` | |
| `onPaymentRequired` | none | x402 hook, see below. |

Per call: `{ maxCost, idempotencyKey, signal, timeoutMs }` as the last argument. With an API key, a retry
with the same `idempotencyKey` is never charged twice. x402 calls ignore it: a new signature is a new payment.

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
`octio_<slug>` per house endpoint (`octio_markets_snapshot`, `octio_stocks_insiders`, `octio_robinhood_premium`, ...).
Octio errors come back as `{ ok: false, error }` instead of throwing, so the model can read and fix its params.

## x402 (no account)

A client **without** an API key can pay per call with x402: on a `402` challenge the SDK calls your hook, you sign the
payment with your own wallet code, and the call is retried once with the header you return. `challenge.accepts` lists the
accepted networks (USDC on Base when checked on 2026-12-27). Without the hook, the call throws `PAYMENT_REQUIRED` with the
offer in `err.details`, and nothing is paid.

```ts
import { Octio, encodeX402Header } from '@octio/sdk'

const octio = new Octio({
  apiKey: null,
  onPaymentRequired: async (challenge) => {
    // challenge.accepts: [{ scheme: 'exact', network: 'eip155:8453', amount, asset, payTo, ... }]
    // Before signing, check payTo against https://www.octio.xyz/.well-known/paycheck.json, and the amount.
    const payload = await signExactEvmPayment(challenge) // your EIP-3009 signer
    return { 'PAYMENT-SIGNATURE': encodeX402Header(payload) }
  },
})
const hours = await octio.markets.hours()
```

The payload format is in "Pay with x402" of <https://www.octio.xyz/llms-full.txt>.

Successful paid calls carry `meta.paid` and the decoded `PAYMENT-RESPONSE` in `result.payment`.

## Development

```sh
pnpm test        # build + node:test with a fake fetch
OCTIO_LIVE=1 node --test test/live.test.mjs   # read-only checks against the live catalog (free)
pnpm --dir .. snapshot   # refresh catalog/house-endpoints.json and regenerate src/generated/house.ts
```

MIT licensed.
