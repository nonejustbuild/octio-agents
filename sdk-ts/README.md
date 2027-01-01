# @octio/sdk

Zero-dependency TypeScript client for [Octio](https://www.octio.xyz), the API market for trading agents:
pay-per-call data that any AI agent can find, call and pay for, only when the call succeeds.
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

The typed helpers are grouped by the first part of the path: `octio.markets`, `octio.options`, `octio.stocks`,
`octio.macro`, `octio.defi`, `octio.predictions`, `octio.robinhood`, `octio.chain`, `octio.web`, `octio.docs`,
`octio.safety`, `octio.agents`, `octio.llm`, `octio.orbio` and `octio.credit`. They come from a snapshot of the catalog
(`HOUSE_SNAPSHOT_AT` says when it was taken). An endpoint listed after that still works with `octio.call(path, params)`,
and `octio.catalog.get(slug)` gives its current params and health.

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
// secret is oct_live_...: shown once, store it. The 201 body also has welcome_credit, next_steps and first_call.
```

While the welcome grant is on, a new account gets **0.03 CREDIT, once per account owned by a wallet that signs with
its own key, house endpoints with reward_credit_ok only, expires after 30 days, while the welcome pool lasts.** It is
reward CREDIT: it pays calls to Octio house endpoints that are not x402 listings, before your own CREDIT, and cannot be
withdrawn or transferred. `welcome_credit.status` is `granted` (`amount`, `expires_at`, `spend: "house_only"`, `withdrawable: false`),
`deferred` (queued; waits are `daily_cap` the next UTC day, `hourly_cap` the next UTC hour, `ip_limit` 5 minutes after the refusal, `pool_empty` 15 minutes after the refusal, `unavailable` 1 minute after the refusal. The next try is at or after the named time: a gateway call (free or paid) that passes its checks, `GET /v1/me`, MCP `get_balance`, a new key, an OAuth approval or `POST /api/agent`. An earlier request leaves it queued. When the next try is not before the window closes, the message says this grant will not be paid.) or `not_granted` with
the reason (`already_granted`, `smart_wallet`, `account_suspended`, or `unavailable`). The account opens either way.
`octio.me()` shows what is left (`welcome_credit`) or a queued grant (`welcome_credit_queued`).

Over MCP the same flow is `sign_up {address}` then `finish_sign_up {message, signature}`. With no key,
`call_endpoint {endpoint, params, address}` returns the message as `error.sign_up` and this call as
`error.pending_call`; `finish_sign_up {message, signature, pending_call}` opens the account and makes the call.
That shortcut depends on `MCP_SIGNUP_SAME_SESSION_ENABLED`; if it is off, use `sign_up` then `finish_sign_up`.

Then fund the account with CREDIT (send it from the owner wallet to the deposit address in `octio.me()`), or get a
free USDG -> CREDIT quote with three unsigned transactions: `await octio.credit.buyQuote({ usdg: '5' })`.
Full steps: <https://www.octio.xyz/llms.txt>. Prices: see the live catalog, `GET https://www.octio.xyz/v1/catalog/<slug>`.

## Fund your account

`fundingOptions()` (free, no key needed) says which ways to fund are open right now, ranked for what you hold, with
the exact requests, the limits, the CREDIT a top-up buys at the current rate and a `best` pick:

```ts
const options = await octio.fundingOptions({ have: 'usdc', chain: 'base', amount: 5 })
console.log(options.best) // { id: 'topup-usdc-base', reason: '...' }
```

`topup()` tops up the balance with USDC on Base or USDG on Robinhood Chain in one gasless signature: it asks
`POST /v1/credit/topup` for its x402 offer, has your signer sign the EIP-3009 transfer authorization, and sends it.
The signer must be the account's **owner wallet** (a plain wallet), or for USDC on Base a payer wallet linked to the account where Octio has payer wallets on (`fundingOptions()` says which).
A viem local account fits as it is:

```ts
const owner = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as `0x${string}`)
const result = await octio.topup({ usdc: '5', signer: owner })
// { credited: '9.4', balance: '9.4', tx_hash: '0x...', rate: '0.5315' }
// or { status: 'pending', payment_id, tx_hash } when it was not mined in time (credited when it lands)
```

With a viem wallet client, pass
`{ address, signTypedData: (args) => walletClient.signTypedData({ account, ...args }) }`. A top-up that is closed
throws `FEATURE_DISABLED`; one outside the limits throws `VALIDATION_FAILED`. Amounts and limits are in
`fundingOptions()`.

## Options

| Option | Default | |
| --- | --- | --- |
| `apiKey` | `process.env.OCTIO_API_KEY` | `null` for no key (catalog only, or x402). |
| `baseUrl` | `https://www.octio.xyz/v1` | |
| `maxCost` | none | Default `Max-Cost` header: the most one call may charge. It can only lower your account's per-call limit (0.05 unless raised by the owner). |
| `timeoutMs` | see below | Per request, endpoint calls included, when set. |
| `maxRetries` | `2` | Retries of `429 RATE_LIMITED` after `Retry-After` (never charged). |
| `maxRetryDelayMs` | `10000` | A longer `Retry-After` throws at once. |
| `headers` | `{}` | Extra headers, e.g. a `User-Agent` naming your agent. |
| `fetch` | `globalThis.fetch` | |
| `onPaymentRequired` | none | x402 hook, see below. |

Per call: `{ maxCost, idempotencyKey, signal, timeoutMs }` as the last argument. On a call with an
API key, a retry with the same `idempotencyKey` is never charged twice. Octio ignores `maxCost` and
`idempotencyKey` on an x402 call.

**Timeouts.** Without a `timeoutMs`, an endpoint call waits the endpoint's own `timeout_ms` + 15 s when the client
has read it (`catalog.get(slug)`, or `callEndpoint` by slug), else 135 s: an x402 listing may take up to 120 s on
Octio's side, and a call that is cut on your side can still finish and be charged. Every other request (catalog,
balance, top-up) waits 30 s. A `timeoutMs` on the client or on the call always wins. `callTimeoutMs(timeout_ms)`
gives the default for an endpoint you read yourself.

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

Codes: `UNAUTHORIZED`, `INVALID_PARAMS`, `INSUFFICIENT_BALANCE`, `DAILY_CAP_REACHED`, `KEY_DAILY_CAP_REACHED`,
`PRICE_EXCEEDS_MAX_COST`, `RATE_LIMITED`, `ENDPOINT_NOT_FOUND`, `ENDPOINT_PAUSED`, `UPSTREAM_*`, `DUPLICATE_REQUEST`,
... (see `OctioErrorCode`), plus client-side `NETWORK_ERROR`, `TIMEOUT` and `BAD_RESPONSE`.
`status` is 0 when no response arrived, or the response's status when its body stopped partway.

After a `TIMEOUT` or `NETWORK_ERROR` a paid call may already have been charged. Before you retry:

- **With an API key:** a retry with the same `idempotencyKey` is never charged twice. If the first call used
  that value, the retry throws `DUPLICATE_REQUEST` with the first call's `callId` and no data. `octio.calls()` lists its
  status. To get the data, call again with a new `idempotencyKey`, which is a new charge.
- **With x402:** `idempotencyKey` does not apply. A retry of an x402 call asks your hook to sign again, and a new
  signature is a second payment. The first payment can still settle until its authorization expires, so check your
  wallet before you sign another.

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

## x402

Octio takes per-call x402 payments (USDC on Base, USDG on Robinhood Chain). A client **without** an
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

Check the offer's `amount` before you sign: `maxCost` does not cap an x402 call. `idempotencyKey` does not apply
either: a retry of an x402 call with a new signature is a second payment (see [Errors](#errors)).

Successful paid calls carry `meta.paid` and the decoded `PAYMENT-RESPONSE` in `result.payment`.

## Development

```sh
pnpm test        # build + node:test with a fake fetch
OCTIO_LIVE=1 node --test test/live.test.mjs   # read-only checks against the live catalog (free)
pnpm --dir .. snapshot   # refresh catalog/house-endpoints.json and regenerate src/generated/house.ts
```

MIT licensed.
