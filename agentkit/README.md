# Octio for Coinbase AgentKit: plan and upstream-ready action provider

**Status:** no npm package yet. On purpose.

## Why there is no `@octio/agentkit` package today (2026-11-16)

- **Stale npm release.** The latest `@coinbase/agentkit` on npm is 0.10.4 (2025-12-19). It depends on zod 3, and zod
  below 4.6.6 is affected by GHSA-mrhx-c7xc-m3w5 (high). The repo's `main` has been at 0.11.0 (zod 4, LangChain 1, AI
  SDK 6) since 2026-03-23, but that version was never published.
- **Heavy and fragile as a peer.** 0.10.4 pulls in viem, ethers, @solana/web3.js, @coinbase/cdp-sdk, zerodev,
  opensea-js and more. Some of its dependencies have postinstall scripts (`@coinbase/x402`, `opensea-js`), which our
  supply-chain rules refuse. A third-party package would also need `@coinbase/agentkit` as a peer, since `instanceof
  ActionProvider` breaks with two copies.
- **Upstream is how AgentKit users find providers.** They pick from the built-in list, not from npm. Coinbase accepts
  new action providers by PR.

## What is here

`upstream/octio/` holds an action provider in AgentKit's own layout, ready to copy into a fork at
`typescript/agentkit/src/action-providers/octio/`:

- `schemas.ts`: zod 4 schemas with the enums copied from the live Octio catalog.
- `octioActionProvider.ts`: an `ActionProvider` with `@CreateAction` actions:
  - `search_endpoints` and `call_endpoint` (any Octio endpoint)
  - `market_snapshot`, `market_indicator` and `market_scan`
  - `insider_trades` and `robinhood_premium`
  - `simulate_transaction` and `explain_transaction`

  It uses plain `fetch` with no new dependency, never needs a wallet, and supports every network. Paid actions need
  `OCTIO_API_KEY`. An agent opens an account with one wallet signature and no deposit: MCP `sign_up` then
  `finish_sign_up`, or `GET /v1/auth/nonce` and `POST /v1/auth/keys`. While the welcome grant is on, a new account gets
  0.03 CREDIT, once per account owned by a wallet that signs with its own key, house endpoints with reward_credit_ok
  only, expires after 30 days, while the welcome pool lasts. It pays calls to Octio house endpoints that are not x402
  listings and cannot be withdrawn or transferred. Action descriptions point at the live catalog
  (`GET https://www.octio.xyz/v1/catalog/<slug>`) for the price. AgentKit prefixes the final tool names with the class
  name, giving `OctioActionProvider_market_snapshot`.

It was type-checked here against stub `ActionProvider` and `CreateAction` modules and zod 4.6.7. It has not been built
inside the AgentKit repo.

## Upstream PR checklist (coinbase/agentkit, typescript)

1. Fork `coinbase/agentkit` and branch from `main`. Requires Node 22+ and pnpm 10.7+.
2. Run `pnpm run generate:action-provider` (name `octio`, protocol family `all`, no wallet provider). Replace the
   generated files with `upstream/octio/*.ts`.
3. Re-format with their config: `pnpm run format` (the files here use the Octio repo's prettier style).
4. Export it from `typescript/agentkit/src/action-providers/index.ts`: `export * from "./octio";`. Add an `index.ts` in
   the folder that does `export * from "./octioActionProvider"; export * from "./schemas";`.
5. Add `octioActionProvider.test.ts` (jest). Mock `global.fetch` and cover each action, the missing-key message and an
   error body (`{"error":{"code":"INSUFFICIENT_BALANCE"}}`), and the call timeout: the endpoint's `timeout_ms` + 15 s
   for `call_endpoint` by slug, else 135 s (an x402 listing may run 120 s), and `timeoutMs` in the config overriding
   both.
6. Add a README in the folder: what Octio is, `OCTIO_API_KEY`, and that it is read-only (no wallet, no signing).
7. Add a changeset: `pnpm changeset`, minor, "Added Octio action provider for market data, insider trades and tx
   simulation".
8. Open the PR and follow their CONTRIBUTING-TYPESCRIPT.md
   (<https://github.com/coinbase/agentkit/blob/main/CONTRIBUTING-TYPESCRIPT.md#adding-an-action-provider>).

## When to ship `@octio/agentkit` on npm instead

Ship it once `@coinbase/agentkit` 0.11+ (zod 4) is on npm and at least 7 days old. Then:

- Wrap `@octio/sdk`'s tool specs with `customActionProvider` (no decorators needed).
- Use `jsonSchemaToZod(z, spec.inputSchema)` from `@octio/sdk` for the schemas.
- Declare `@coinbase/agentkit` as a peer dependency.
