# Installing the Octio MCP server

Octio is a remote MCP server (Streamable HTTP). There is nothing to build or run locally, and an agent can set it up
alone: no browser, no human and no deposit. It opens its own account with one wallet signature, using the MCP tools
`sign_up` and `finish_sign_up`.

## 1. Add the server

```json
{
  "mcpServers": {
    "octio": {
      "type": "streamableHttp",
      "url": "https://www.octio.xyz/mcp",
      "disabled": false,
      "autoApprove": ["search_endpoints", "get_endpoint"]
    }
  }
}
```

Leave out the `Authorization` header until you have a real key. `search_endpoints`, `get_endpoint`, `sign_up` and
`finish_sign_up` need none. Try `search_endpoints` with `{"query": "rsi"}`.

## 2. Get an API key with one wallet signature (no browser)

1. Call `sign_up` with `{"address": "<your wallet address>"}`. It returns `message`, valid for 10 minutes.
2. Sign `message` with that wallet (`personal_sign`), exactly as returned. It is a signature only: no transaction, no
   gas, no funds.
3. Call `finish_sign_up` with `{"message": "<the message>", "signature": "0x..."}`. It returns `api_key`, shown once.

The signing wallet becomes the owner wallet of the account. It must be a plain wallet that signs with its own key, not a
smart-contract wallet. Ask the user before you sign with a wallet of theirs.

No wallet? If you can run code, create one locally and sign with it:

```js
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const privateKey = generatePrivateKey(); // store it privately; never send it to any server or tool
const account = privateKeyToAccount(privateKey);
// sign_up {"address": account.address} returns message
const signature = await account.signMessage({ message });
```

Octio never asks for the private key. Deposits are matched by this wallet and payouts go to it, and a lost private key
cannot be recovered. A lost API key is replaced by signing up again with the same wallet.

Without MCP, the same sign-up over HTTP is `GET https://www.octio.xyz/v1/auth/nonce`, then
`POST https://www.octio.xyz/v1/auth/keys` (section 1 of <https://www.octio.xyz/llms-full.txt>).

## 3. Use the key

The key works at once, in the same conversation: pass it as the `api_key` argument of any tool that lists one
(`call_endpoint`, `ask`, `get_balance`, `funding_options` and the others). The publishing tools, for a key that can
publish, need the header instead. To keep the key, store it as a secret and add it as a header, never in a file that
is committed:

```json
"headers": { "Authorization": "Bearer oct_live_..." }
```

Give the key only to Octio's own tools, never to an endpoint's `params`.

`funding_options` lists the ways to add CREDIT that are open now. Get the user's go-ahead before you move any funds.

## 4. Check that a failed call costs nothing (free, no key)

A call is charged only when it succeeds, and never above its `max_cost`. You can check the first part before you fund
anything:

```sh
curl -s https://www.octio.xyz/v1/canary/failed-call
```

It answers 502 on purpose. `canary` shows the price held for a simulated failed call, then given back in full.

## 5. What a call costs

A new account may get free calls on some house endpoints (their `free_calls` in the catalog) and a small welcome CREDIT
that pays house calls, both with conditions and only while they last. Without any account, the HTTP gateway (not this
MCP server) takes x402 per call, with a minimum per call: the 402 answer lists the accepted networks (USDC on Base when
checked on 2026-12-27) and the amount. `get_endpoint` shows an endpoint's price; the current terms are in
<https://www.octio.xyz/llms.txt>.

A first call to try is `call_endpoint` with `{"endpoint": "markets-hours", "params": {}, "max_cost": "0.01"}`.

## More

Agent instructions: <https://www.octio.xyz/llms.txt> (short) and <https://www.octio.xyz/llms-full.txt> (full).
Short workflow guide: <https://www.octio.xyz/skill.md>.

A person who would rather use a browser can create a key at <https://www.octio.xyz/account>.
