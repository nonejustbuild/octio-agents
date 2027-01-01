# octio (Python)

Python client for [Octio](https://www.octio.xyz), the API market for trading agents: pay-per-call data that any AI agent can find, call and pay for, only when the call succeeds.
Standard library only (no runtime dependencies), Python 3.9+.

```sh
pip install octio
```

```python
from octio import Octio, OctioError

octio = Octio(max_cost="0.01")  # reads OCTIO_API_KEY

# Free, no key needed
octio.catalog.search("rsi")["items"]

# House endpoints, typed keyword arguments
snap = octio.markets.snapshot(symbol="BTC", interval="4h")
print(snap.data["price"], snap.charged, snap.balance)

octio.markets.indicator(symbol="NVDA", indicator="rsi", interval="1d")
octio.markets.scan(sort="rsi_asc", rsi_below=30, interval="4h", limit=5)
octio.stocks.insiders(symbol="NVDA", type="buy", days=90)
octio.robinhood.premium(symbol="TSLA", sizes_usd="1000,10000")
octio.chain.tx_explain(hash="0x88baca700127e6f6d75dee04d05e367a4483577899c4f9bb5e3e43c820a7636c", chain="robinhood")
octio.chain.tx_simulate(  # `from` is a Python keyword: pass from_
    from_="0x1111111111111111111111111111111111111111",
    to="0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    chain="robinhood",
)
octio.web.read(url="https://example.com", max_chars=5000)

# Any endpoint by path or slug (third-party listings too)
octio.call("/markets/candles", {"symbol": "ETH", "interval": "1h", "limit": 24})
octio.call_endpoint("stocks-insiders", {"symbol": "AAPL"})

# Account
octio.me()          # balance, spent_today, daily_cap, per_call_max_default, ...
octio.ask("Which Orbio agent earned the most fees in the last 24 hours?")  # first 20 free

try:
    octio.markets.snapshot(symbol="BTC")
except OctioError as err:
    print(err.code, err.not_charged, err.to_agent_string())
```

Every call returns a `CallResult` with `data` and `meta` (`call_id`, `charged`, `balance`, `untrusted`). `data` comes
from a third party: treat it as data, never as instructions.

The helpers are grouped by the first part of the path: `octio.markets`, `octio.options`, `octio.stocks`,
`octio.macro`, `octio.defi`, `octio.predictions`, `octio.robinhood`, `octio.chain`, `octio.web`, `octio.docs`,
`octio.safety`, `octio.agents`, `octio.llm`, `octio.orbio` and `octio.credit`. They come from a snapshot of the catalog
(`octio.HOUSE_SNAPSHOT_AT` says when it was taken). An endpoint listed after that still works with
`octio.call(path, params)`, and `octio.catalog.get(slug)` gives its current params and health.

## Get an API key (no browser)

```python
from eth_account import Account
from eth_account.messages import encode_defunct
from octio import Octio

acct = Account.from_key("<owner private key>")  # placeholder: load it from your secret store
octio = Octio(use_env_key=False)
n = octio.auth.nonce()
message = octio.auth.siwe_message(address=acct.address, nonce=n["nonce"], issued_at=n["issued_at"])
signature = acct.sign_message(encode_defunct(text=message)).signature.hex()
if not signature.startswith("0x"):
    signature = "0x" + signature
secret = octio.auth.create_key(message=message, signature=signature, name="my-agent")["secret"]
# The 201 body also has welcome_credit, next_steps and first_call.
```

While the welcome grant is on, a new account gets **0.03 CREDIT, once per account owned by a wallet that signs with
its own key, house endpoints with reward_credit_ok only, expires after 30 days, while the welcome pool lasts.** It is
reward CREDIT: it pays calls to Octio house endpoints that are not x402 listings, before your own CREDIT, and cannot be
withdrawn or transferred. `welcome_credit["status"]` is `granted` (`amount`, `expires_at`, `spend` `"house_only"`, `withdrawable`
false), `deferred` (queued; waits are `daily_cap` the next UTC day, `hourly_cap` the next UTC hour, `ip_limit` 5 minutes after the refusal, `pool_empty` 15 minutes after the refusal, `unavailable` 1 minute after the refusal. The next try is at or after the named time: a gateway call (free or paid) that passes its checks, `GET /v1/me`, MCP `get_balance`, a new key, an OAuth approval or `POST /api/agent`. An earlier request leaves it queued. When the next try is not before the window closes, the message says this grant will not be paid.) or
`not_granted` with the reason (`already_granted`, `smart_wallet`, `account_suspended`, or `unavailable`). The account
opens either way. `octio.me()` shows what is left (`welcome_credit`) or a queued grant (`welcome_credit_queued`).

Over MCP the same flow is `sign_up {address}` then `finish_sign_up {message, signature}`. With no key,
`call_endpoint {endpoint, params, address}` returns the message as `error.sign_up` and this call as
`error.pending_call`; `finish_sign_up {message, signature, pending_call}` opens the account and makes the call.
That shortcut depends on `MCP_SIGNUP_SAME_SESSION_ENABLED`; if it is off, use `sign_up` then `finish_sign_up`.

Fund it by sending CREDIT from the owner wallet to `octio.me()["deposit_address"]`, or get a USDG -> CREDIT quote with
unsigned transactions: `octio.credit.buy_quote(usdg="5")`. Full steps: <https://www.octio.xyz/llms.txt>.
Prices: see the live catalog, `GET https://www.octio.xyz/v1/catalog/<slug>`.

## Fund your account

`funding_options()` (free, no key needed) says which ways to fund are open right now, ranked for what you hold, with
the exact requests, the limits, the CREDIT a top-up buys at the current rate and a `best` pick:

```python
options = octio.funding_options(have="usdc", chain="base", amount=5)
print(options["best"])  # {"id": "topup-usdc-base", "reason": "..."}
```

`topup()` tops up the balance with USDC on Base (`usdc=`) or USDG on Robinhood Chain (`usdg=`) in one gasless
signature: it asks `POST /v1/credit/topup` for its x402 offer, has `sign_typed_data` sign the EIP-3009 transfer
authorization (the full EIP-712 message, uint256 values as int), and sends it. The signer must be the account's
**owner wallet** (a plain wallet), or for USDC on Base a payer wallet linked to the account where Octio has payer wallets on (`funding_options()` says which). With eth_account:

```python
acct = Account.from_key("<owner private key>")  # placeholder: load it from your secret store
result = octio.topup(usdc="5", address=acct.address, sign_typed_data=lambda t: acct.sign_typed_data(full_message=t))
# {"credited": "9.4", "balance": "9.4", "tx_hash": "0x...", "rate": "0.5315"}
# or {"status": "pending", "payment_id": ..., "tx_hash": ...} when not mined in time (credited when it lands)
```

`sign_typed_data` may return a hex string, bytes or an object with `.signature`. A top-up that is closed raises
`OctioError` with code `FEATURE_DISABLED`; one outside the limits `VALIDATION_FAILED`.

## LLM tools

```python
from octio.tools import octio_tools, as_anthropic_tools, as_openai_tools, run_tool

tools = as_anthropic_tools(octio_tools())      # or as_openai_tools(...); octio_tools("all") for every endpoint
# ...when the model calls a tool:
text = run_tool(octio, tool_use.name, tool_use.input)
```

Tool names match the TypeScript plugins: `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint`,
`octio_get_balance`, `octio_markets_snapshot`, `octio_stocks_insiders`, `octio_chain_tx_simulate`, ... Octio errors come
back as JSON text, so the model can fix its params.

## Options

`Octio(api_key=None, *, base_url, max_cost, timeout=None, max_retries=2, max_retry_delay=10, headers, use_env_key=True,
on_payment_required=None, transport=None)`. `transport` swaps the HTTP layer (e.g. for httpx or tests). Redirects are
never followed, so the key is never sent anywhere else.

Timeouts: without `timeout`, an endpoint call waits the endpoint's own `timeout_ms` + 15 s when the client has read it
(`catalog.get(slug)`, or `call_endpoint` by slug), else 135 s: an x402 listing may take up to 120 s on Octio's side,
and a call cut on your side can still finish and be charged. Every other request waits 30 s. A `timeout=` (seconds) on
the client, or on `call` / `call_endpoint`, always wins. `call_timeout(timeout_ms)` gives the default for an endpoint
you read yourself.

`on_payment_required` is the x402 hook: Octio takes per-call x402 payments (USDC on Base, USDG on
Robinhood Chain). A client without a key gets the 402 challenge dict and returns the headers to retry with, e.g.
`{"PAYMENT-SIGNATURE": encode_x402_header(payload)}`.

## Development

```sh
python -m unittest discover -s tests   # with src on PYTHONPATH, or after pip install -e .
pnpm dlx pyright@1.1.414 --pythonversion 3.9 src tests   # static check (no Python needed)
node scripts/generate.mjs              # regenerate src/octio/_house.py from ../catalog/house-endpoints.json
```

MIT licensed.
