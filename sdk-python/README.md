# octio (Python)

Python client for [Octio](https://www.octio.xyz), the pay-per-call API market for trading agents. Standard library
only (no runtime dependencies), Python 3.9+.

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
```

Fund it by sending CREDIT from the owner wallet to `octio.me()["deposit_address"]`, or get a USDG -> CREDIT quote with
unsigned transactions: `octio.credit.buy_quote(usdg="5")`. Full steps: <https://www.octio.xyz/llms.txt>.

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

`Octio(api_key=None, *, base_url, max_cost, timeout=30, max_retries=2, max_retry_delay=10, headers, use_env_key=True,
on_payment_required=None, transport=None)`. `transport` swaps the HTTP layer (e.g. for httpx or tests). Redirects are
never followed, so the key is never sent anywhere else.

`on_payment_required` is the x402 hook: Octio's per-call x402 payments (USDC on Base) are built but switched off. When
they are on, a client without a key gets the 402 challenge dict and returns the headers to retry with, e.g.
`{"PAYMENT-SIGNATURE": encode_x402_header(payload)}`.

## Development

```sh
python -m unittest discover -s tests   # with src on PYTHONPATH, or after pip install -e .
pnpm dlx pyright@1.1.414 --pythonversion 3.9 src tests   # static check (no Python needed)
node scripts/generate.mjs              # regenerate src/octio/_house.py from ../catalog/house-endpoints.json
```

MIT licensed.
