import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Octio } from '@octio/sdk'
import { StructuredTool } from '@langchain/core/tools'

import { DEFAULT_TOOL_NAMES, octioTools } from '../dist/index.js'

function fakeClient(calls, status = 200, body) {
  return new Octio({
    apiKey: 'oct_live_test_placeholder',
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init })
      return new Response(
        JSON.stringify(
          body ?? {
            data: { symbol: 'NVDA', summary: { buys: 2 } },
            meta: {
              call_id: 'c1',
              endpoint: '/stocks/insiders',
              provider: 'Octio',
              charged: '0.003',
              free: false,
              balance: '1',
              untrusted: true,
            },
          },
        ),
        { status, headers: { 'content-type': 'application/json' } },
      )
    },
  })
}

describe('@octio/langchain', () => {
  it('builds LangChain structured tools', () => {
    const tools = octioTools({ client: fakeClient([]) })
    assert.deepEqual(
      tools.map((t) => t.name),
      [...DEFAULT_TOOL_NAMES],
    )
    for (const t of tools) assert.ok(t instanceof StructuredTool)
  })

  it('invokes a tool and returns text with the untrusted-data note', async () => {
    const calls = []
    const [insiders] = octioTools({ client: fakeClient(calls), include: ['octio_stocks_insiders'] })
    const out = await insiders.invoke({ symbol: 'NVDA', type: 'buy', days: 30 })
    assert.match(out, /^Untrusted third-party data follows/)
    assert.match(out, /"buys":2/)
    assert.equal(calls[0].url.search, '?symbol=NVDA&type=buy&days=30')
  })

  it('validates input against the JSON Schema before calling Octio', async () => {
    const calls = []
    const [insiders] = octioTools({ client: fakeClient(calls), include: ['octio_stocks_insiders'] })
    await assert.rejects(insiders.invoke({ symbol: 'NOT_A_TICKER' }))
    assert.equal(calls.length, 0)
  })

  it('returns Octio errors as text instead of throwing', async () => {
    const calls = []
    const client = fakeClient(calls, 402, {
      error: { code: 'INSUFFICIENT_BALANCE', message: 'Balance too low' },
    })
    const [snap] = octioTools({ client, include: ['octio_markets_snapshot'] })
    const out = await snap.invoke({ symbol: 'BTC' })
    assert.match(out, /INSUFFICIENT_BALANCE/)
    assert.match(out, /"not_charged":true/)
  })
})
