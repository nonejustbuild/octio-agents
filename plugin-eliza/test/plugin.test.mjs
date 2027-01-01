import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import { DEFAULT_TOOL_NAMES, Octio } from '@octio/sdk'

import octioPlugin, { createOctioPlugin } from '../dist/index.js'

function fakeFetch(calls, status = 200, body) {
  return async (url, init) => {
    calls.push({ url: new URL(url), headers: new Headers(init.headers) })
    return new Response(
      JSON.stringify(
        body ?? {
          data: { symbol: 'TSLA', premium: { vs_perp_bps: 12.5 } },
          meta: {
            call_id: 'c1',
            endpoint: '/robinhood/premium',
            provider: 'Octio',
            charged: '0.003',
            free: false,
            balance: '2',
            untrusted: true,
          },
        },
      ),
      { status, headers: { 'content-type': 'application/json' } },
    )
  }
}

const runtime = (settings = {}) => ({ getSetting: (k) => settings[k] })

describe('@octio/plugin-eliza', () => {
  it('names the version in package.json in its User-Agent', () => {
    const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
    const { version } = JSON.parse(read('../package.json'))
    assert.ok(read('../src/index.ts').includes(`'octio-plugin-eliza/${version}'`))
  })

  it('exports a plugin with one action per default tool', () => {
    assert.equal(octioPlugin.name, 'octio')
    assert.ok(octioPlugin.description.length > 20)
    assert.deepEqual(
      octioPlugin.actions.map((a) => a.name),
      DEFAULT_TOOL_NAMES.map((n) => n.toUpperCase()),
    )
    for (const a of octioPlugin.actions) {
      assert.equal(typeof a.validate, 'function')
      assert.equal(typeof a.handler, 'function')
      assert.ok(Array.isArray(a.parameters))
      for (const p of a.parameters) {
        assert.equal(typeof p.name, 'string')
        assert.equal(typeof p.description, 'string')
        assert.ok(p.schema.type || p.schema.anyOf, `${a.name}.${p.name} has a type`)
      }
    }
    const premium = octioPlugin.actions.find((a) => a.name === 'OCTIO_ROBINHOOD_PREMIUM')
    const symbol = premium.parameters.find((p) => p.name === 'symbol')
    assert.equal(symbol.required, true)
    assert.equal(symbol.schema.type, 'string')
    assert.deepEqual(symbol.examples, ['NVDA'])
    const simulate = octioPlugin.actions.find((a) => a.name === 'OCTIO_CHAIN_TX_SIMULATE')
    const chain = simulate.parameters.find((p) => p.name === 'chain')
    assert.deepEqual(chain.schema.enum, ['robinhood', 'base'])
  })

  it('hides paid actions until OCTIO_API_KEY is set; catalog actions always validate', async () => {
    const plugin = createOctioPlugin({ clientOptions: { fetch: fakeFetch([]) } })
    const premium = plugin.actions.find((a) => a.name === 'OCTIO_ROBINHOOD_PREMIUM')
    const search = plugin.actions.find((a) => a.name === 'OCTIO_SEARCH_ENDPOINTS')
    const saved = process.env.OCTIO_API_KEY
    delete process.env.OCTIO_API_KEY
    try {
      assert.equal(await premium.validate(runtime(), {}), false)
      assert.equal(await search.validate(runtime(), {}), true)
      assert.equal(await premium.validate(runtime({ OCTIO_API_KEY: 'oct_live_test_placeholder' }), {}), true)
    } finally {
      if (saved !== undefined) process.env.OCTIO_API_KEY = saved
    }
  })

  it('runs the handler with options.parameters and reports through the callback', async () => {
    const calls = []
    const plugin = createOctioPlugin({ clientOptions: { fetch: fakeFetch(calls) } })
    const premium = plugin.actions.find((a) => a.name === 'OCTIO_ROBINHOOD_PREMIUM')
    const said = []
    const rt = runtime({ OCTIO_API_KEY: 'oct_live_test_placeholder', OCTIO_MAX_COST: '0.01' })
    const result = await premium.handler(
      rt,
      {},
      undefined,
      { parameters: { symbol: 'TSLA', sizes_usd: '1000' } },
      async (c) => {
        said.push(c)
        return []
      },
    )
    assert.equal(result.success, true)
    assert.equal(result.data.result.premium.vs_perp_bps, 12.5)
    assert.equal(result.values.octioCharged, '0.003')
    assert.equal(calls[0].url.search, '?symbol=TSLA&sizes_usd=1000')
    assert.equal(calls[0].headers.get('authorization'), 'Bearer oct_live_test_placeholder')
    assert.equal(calls[0].headers.get('max-cost'), '0.01')
    assert.equal(said[0].actions[0], 'OCTIO_ROBINHOOD_PREMIUM')
    assert.match(said[0].text, /^Untrusted third-party data follows/)
  })

  it('returns success: false with the Octio error code', async () => {
    const client = new Octio({
      apiKey: 'oct_live_test_placeholder',
      fetch: fakeFetch([], 400, {
        error: { code: 'INVALID_PARAMS', message: 'bad', fields: { symbol: 'not allowed' } },
      }),
    })
    const plugin = createOctioPlugin({ client, include: ['octio_markets_snapshot'] })
    const result = await plugin.actions[0].handler(runtime(), {}, undefined, {
      parameters: { symbol: 'ZZZ' },
    })
    assert.equal(result.success, false)
    assert.match(result.error, /^INVALID_PARAMS/)
    assert.equal(result.data.error.fields.symbol, 'not allowed')
  })
})
