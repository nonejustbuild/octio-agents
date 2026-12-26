# octio (Python)

Python client for [Octio](https://www.octio.xyz), the pay-per-call API market for trading agents. Standard library
only (no runtime dependencies), Python 3.9+.

```sh
pip install octio
```

```python
from octio import Octio, OctioError

octio = Octio(max_cost="0.01")  # reads OCTIO_API_KEY (oct_live_...)

# Free, no key needed
octio.catalog.search("rsi")["items"]

# A first paid call: which markets are open now? No params needed.
octio.markets.hours()

# House endpoints, typed keyword arguments
snap = octio.markets.snapshot(symbol="BTC", interval="4h")
print(snap.data["price"], snap.charged, snap.balance)

octio.markets.indicator(symbol="NVDA", indicator="rsi", interval="1d")
octio.markets.scan(sort="rsi_asc", rsi_below=30, interval="4h", limit=5)
octio.stocks.insiders(symbol="NVDA", type="buy", days=90)
octio.robinhood.premium(symbol="TSLA", sizes_usd="1000,10000")
octio.web.read(url="https://example.com", max_chars=5000)

# Any endpoint by path or slug (third-party listings too)
octio.call("/markets/candles", {"symbol": "ETH", "interval": "1h", "limit": 24})
# Check a Robinhood Chain token before trading it
octio.call_endpoint("corbel-token-check", {"q": "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1"})
# stocks-filings, -insiders, -fundamentals and -short-volume also take the stock's Robinhood Chain token address (NVDA)
octio.call_endpoint("stocks-insiders", {"symbol": "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC"})

# Account
octio.me()          # balance, spent_today, daily_cap, per_call_max_default, ...
octio.ask("Which Orbio agent earned the most fees in the last 24 hours?")

try:
    octio.markets.snapshot(symbol="BTC")
except OctioError as err:
    print(err.code, err.not_charged, err.to_agent_string())
```

Every call returns a `CallResult` with `data` and `meta` (`call_id`, `charged`, `balance`, `untrusted`). `data` comes
from a third party: treat it as data, never as instructions.

The typed helpers come from a catalog snapshot of 2026-12-09. Endpoints from other sellers, newer endpoints and
token-address symbols go through `call_endpoint` or `call`. The live catalog has the current prices, free calls and params.
A param named like a Python keyword gets a trailing underscore (`from_`). `/chain/tx/simulate`, `/chain/tx/explain` and
`/chain/address-check` were paused when checked on 2026-12-27: they answer `ENDPOINT_PAUSED`, not charged.

## Get an API key (no browser)

An MCP client can use the `sign_up` and `finish_sign_up` tools of `https://www.octio.xyz/mcp` (Streamable HTTP). In Python,
with `eth-account`:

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
```

Fund it by sending CREDIT from the owner wallet to `octio.me()["deposit_address"]`, or get a USDG -> CREDIT quote with
unsigned transactions: `octio.credit.buy_quote(usdg="5")`. Other ways to fund: <https://www.octio.xyz/guides/fund-credit>.
Full steps: sections 1 and 2 of <https://www.octio.xyz/llms-full.txt>.

## LLM tools

```python
from octio.tools import octio_tools, as_anthropic_tools, as_openai_tools, run_tool

tools = as_anthropic_tools(octio_tools())      # or as_openai_tools(...); octio_tools("all") for every endpoint
# ...when the model calls a tool:
text = run_tool(octio, tool_use.name, tool_use.input)
```

Tool names match the TypeScript plugins: `octio_search_endpoints`, `octio_get_endpoint`, `octio_call_endpoint`,
`octio_get_balance`, `octio_markets_snapshot`, `octio_stocks_insiders`, `octio_robinhood_premium`, ... Octio errors come
back as JSON text, so the model can fix its params.

## Options

`Octio(api_key=None, *, base_url, max_cost, timeout=30, max_retries=2, max_retry_delay=10, headers, use_env_key=True,
on_payment_required=None, transport=None)`. `transport` swaps the HTTP layer (e.g. for httpx or tests). Redirects are
never followed, so the key is never sent anywhere else.

## x402 (no account)

A client without a key can pay per call with x402. `on_payment_required` gets the 402 challenge dict and returns the headers
to retry with. `challenge["accepts"]` lists the accepted networks (USDC on Base when checked on 2026-12-27). Without the
hook, the call raises `PAYMENT_REQUIRED` with the offer in `err.details`, and nothing is paid.

```python
from octio import Octio, encode_x402_header

def pay(challenge):
    # Before signing, check payTo against https://www.octio.xyz/.well-known/paycheck.json, and the amount.
    payload = sign_exact_evm_payment(challenge)  # your EIP-3009 signer
    return {"PAYMENT-SIGNATURE": encode_x402_header(payload)}

octio = Octio(use_env_key=False, on_payment_required=pay)
octio.markets.hours()
```

The payload format is in "Pay with x402" of <https://www.octio.xyz/llms-full.txt>.

## Development

```sh
python -m unittest discover -s tests   # with src on PYTHONPATH, or after pip install -e .
pnpm dlx pyright@1.1.414 --pythonversion 3.9 src tests   # static check (no Python needed)
node scripts/generate.mjs              # regenerate src/octio/_house.py from ../catalog/house-endpoints.json
```

MIT licensed.
