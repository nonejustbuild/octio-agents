import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ALL_OCTIO_TOOLS,
  DEFAULT_TOOL_NAMES,
  HOUSE_ENDPOINTS,
  Octio,
  OctioError,
  decodeX402Header,
  encodeX402Header,
  isOctioError,
  selectOctioTools,
  siweMessage,
  toolResultText,
} from '../dist/index.js'

const KEY = 'oct_live_test_placeholder'

function json(status, body, headers = {}) {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-1', ...headers },
  })
}

/** A fetch that answers from a queue of handlers and records every request. */
function fakeFetch(...handlers) {
  const calls = []
  const fn = async (url, init) => {
    const req = {
      url: new URL(url),
      method: init.method,
      headers: new Headers(init.headers),
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    }
    calls.push(req)
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)]
    return h(req)
  }
  fn.calls = calls
  return fn
}

const envelope = (data, extra = {}) => ({
  data,
  meta: {
    call_id: 'call_1',
    endpoint: '/markets/snapshot',
    provider: 'Octio',
    charged: '0.003',
    free: false,
    balance: '9.997',
    untrusted: true,
    ...extra,
  },
})

describe('Octio client', () => {
  it('calls a GET house endpoint with query params and headers', async () => {
    const f = fakeFetch(() => json(200, envelope({ symbol: 'BTC' })))
    const octio = new Octio({ apiKey: KEY, fetch: f, maxCost: '0.01' })
    const res = await octio.markets.snapshot({ symbol: 'BTC', interval: '1h', closed_only: true })
    assert.equal(res.data.symbol, 'BTC')
    assert.equal(res.meta.charged, '0.003')
    const [req] = f.calls
    assert.equal(req.method, 'GET')
    assert.equal(
      req.url.href,
      'https://www.octio.xyz/v1/markets/snapshot?symbol=BTC&interval=1h&closed_only=true',
    )
    assert.equal(req.headers.get('authorization'), `Bearer ${KEY}`)
    assert.equal(req.headers.get('max-cost'), '0.01')
    assert.match(req.headers.get('user-agent'), /^octio-sdk-ts\//)
    assert.equal(req.body, undefined)
  })

  it('sends POST params as a JSON body, with per-call options', async () => {
    const f = fakeFetch(() => json(200, envelope({ risk: 'high' })))
    const octio = new Octio({ apiKey: KEY, fetch: f })
    await octio.safety.injectionScan({ text: 'hello' }, { maxCost: 0.002, idempotencyKey: 'abc-1' })
    const [req] = f.calls
    assert.equal(req.method, 'POST')
    assert.equal(req.url.pathname, '/v1/safety/injection-scan')
    assert.deepEqual(req.body, { text: 'hello' })
    assert.equal(req.headers.get('content-type'), 'application/json')
    assert.equal(req.headers.get('max-cost'), '0.002')
    assert.equal(req.headers.get('idempotency-key'), 'abc-1')
  })

  it('ask() posts the question', async () => {
    const f = fakeFetch(() => json(200, envelope({ answer: 'x', sources: [], cost_estimate: '0' })))
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const res = await octio.ask('Which agent earned the most fees today?')
    assert.equal(res.data.answer, 'x')
    assert.equal(f.calls[0].method, 'POST')
    assert.deepEqual(f.calls[0].body, { question: 'Which agent earned the most fees today?' })
  })

  it('maps error bodies to OctioError', async () => {
    const f = fakeFetch(() =>
      json(
        402,
        { error: { code: 'INSUFFICIENT_BALANCE', message: 'Balance too low' } },
        { 'x-request-id': 'r-9' },
      ),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    await assert.rejects(octio.markets.candles({ symbol: 'ETH' }), (err) => {
      assert.ok(err instanceof OctioError)
      assert.ok(isOctioError(err, 'INSUFFICIENT_BALANCE'))
      assert.equal(err.status, 402)
      assert.equal(err.requestId, 'r-9')
      assert.equal(err.isPaymentProblem, true)
      assert.equal(err.notCharged, true)
      assert.match(err.toAgentString(), /INSUFFICIENT_BALANCE \(not charged\)/)
      return true
    })
  })

  it('keeps field errors from INVALID_PARAMS', async () => {
    const f = fakeFetch(() =>
      json(400, { error: { code: 'INVALID_PARAMS', message: 'bad', fields: { symbol: 'must be one of' } } }),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const err = await octio.call('/markets/snapshot', { symbol: 'NOPE' }).catch((e) => e)
    assert.deepEqual(err.fields, { symbol: 'must be one of' })
    assert.match(err.toAgentString(), /symbol: must be one of/)
  })

  it('retries 429 after Retry-After, then succeeds', async () => {
    const f = fakeFetch(
      () => json(429, { error: { code: 'RATE_LIMITED', message: 'slow down' } }, { 'retry-after': '0' }),
      () => json(200, envelope({ ok: 1 })),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const res = await octio.markets.scan()
    assert.deepEqual(res.data, { ok: 1 })
    assert.equal(f.calls.length, 2)
  })

  it('does not wait for a Retry-After longer than maxRetryDelayMs', async () => {
    const f = fakeFetch(() =>
      json(429, { error: { code: 'RATE_LIMITED', message: 'slow down' } }, { 'retry-after': '60' }),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f, maxRetryDelayMs: 1000 })
    const err = await octio.markets.scan().catch((e) => e)
    assert.equal(err.code, 'RATE_LIMITED')
    assert.equal(err.retryAfter, 60)
    assert.equal(f.calls.length, 1)
  })

  it('fills path templates and resolves the method of a third-party endpoint from the catalog', async () => {
    const catalog = {
      items: [{ slug: 'acme-score', path: '/acme/score/{token}', method: 'POST' }],
      next_cursor: null,
      total: 1,
      facets: { categories: {}, price: {} },
    }
    const f = fakeFetch(
      () => json(200, catalog),
      () => json(200, envelope({ score: 7 })),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const res = await octio.call('/acme/score/{token}', { token: '0xabc', depth: 2 })
    assert.equal(res.data.score, 7)
    assert.equal(f.calls[0].url.pathname, '/v1/catalog')
    assert.equal(f.calls[1].method, 'POST')
    assert.equal(f.calls[1].url.pathname, '/v1/acme/score/0xabc')
    assert.deepEqual(f.calls[1].body, { depth: 2 })
  })

  it('callEndpoint() looks a slug up in the catalog', async () => {
    const f = fakeFetch(
      () => json(200, { slug: 'markets-indicator', path: '/markets/indicator', method: 'GET' }),
      () => json(200, envelope({ latest: { value: 55 } })),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const res = await octio.callEndpoint('markets-indicator', { symbol: 'SOL', indicator: 'rsi' })
    assert.equal(res.data.latest.value, 55)
    assert.equal(f.calls[0].url.pathname, '/v1/catalog/markets-indicator')
    assert.equal(f.calls[1].url.search, '?symbol=SOL&indicator=rsi')
  })

  it('searches the catalog without a key', async () => {
    const f = fakeFetch(() => json(200, { items: [], next_cursor: null, total: 0, facets: {} }))
    const octio = new Octio({ apiKey: null, fetch: f })
    await octio.catalog.search({ q: 'rsi', healthy: true, limit: 5 })
    const [req] = f.calls
    assert.equal(req.headers.get('authorization'), null)
    assert.equal(req.url.search, '?q=rsi&healthy=1&limit=5')
  })

  it('reads the key from OCTIO_API_KEY', async () => {
    process.env.OCTIO_API_KEY = 'oct_live_from_env'
    try {
      const f = fakeFetch(() => json(200, { balance: '1.5' }))
      const octio = new Octio({ fetch: f })
      assert.equal(octio.hasApiKey, true)
      assert.equal(await octio.balance(), '1.5')
      assert.equal(f.calls[0].headers.get('authorization'), 'Bearer oct_live_from_env')
      assert.equal(new Octio({ apiKey: null, fetch: f }).hasApiKey, false)
    } finally {
      delete process.env.OCTIO_API_KEY
    }
  })

  it('pays an x402 challenge through onPaymentRequired (no key)', async () => {
    const challenge = {
      x402Version: 2,
      error: 'payment required',
      resource: { url: 'https://www.octio.xyz/v1/markets/snapshot?symbol=BTC' },
      accepts: [
        {
          scheme: 'exact',
          network: 'eip155:8453',
          amount: '4000',
          payTo: '0x0000000000000000000000000000000000000001',
        },
      ],
    }
    const f = fakeFetch(
      () =>
        json(
          402,
          { x402Version: 1, error: 'payment required', accepts: [] },
          { 'payment-required': encodeX402Header(challenge) },
        ),
      () =>
        json(200, envelope({ symbol: 'BTC' }, { balance: undefined, paid: { status: 'confirmed' } }), {
          'payment-response': encodeX402Header({
            success: true,
            transaction: '0xabc',
            network: 'eip155:8453',
          }),
        }),
    )
    const seen = []
    const octio = new Octio({
      apiKey: null,
      fetch: f,
      onPaymentRequired: (c) => {
        seen.push(c)
        return { 'PAYMENT-SIGNATURE': encodeX402Header({ x402Version: 2, payload: 'signed' }) }
      },
    })
    const res = await octio.markets.snapshot({ symbol: 'BTC' })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].x402Version, 2)
    assert.equal(seen[0].accepts[0].network, 'eip155:8453')
    assert.equal(f.calls.length, 2)
    assert.equal(f.calls[1].headers.get('authorization'), null)
    assert.deepEqual(decodeX402Header(f.calls[1].headers.get('payment-signature')), {
      x402Version: 2,
      payload: 'signed',
    })
    assert.equal(res.payment.transaction, '0xabc')
  })

  it('throws PAYMENT_REQUIRED with the challenge when no hook pays', async () => {
    const f = fakeFetch(() =>
      json(402, { x402Version: 1, error: 'payment required', accepts: [{ scheme: 'exact' }] }),
    )
    const octio = new Octio({ apiKey: null, fetch: f })
    const err = await octio.markets.snapshot({ symbol: 'BTC' }).catch((e) => e)
    assert.equal(err.code, 'PAYMENT_REQUIRED')
    assert.equal(err.details.x402Version, 1)
    assert.equal(err.details.accepts.length, 1)
  })

  it('reports network failures and timeouts as OctioError', async () => {
    const octio = new Octio({
      apiKey: KEY,
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    const err = await octio.me().catch((e) => e)
    assert.equal(err.code, 'NETWORK_ERROR')

    const slow = new Octio({
      apiKey: KEY,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) =>
          init.signal.addEventListener('abort', () => reject(init.signal.reason)),
        ),
    })
    const err2 = await slow.me().catch((e) => e)
    assert.equal(err2.code, 'TIMEOUT')
  })
})

describe('siweMessage', () => {
  it('builds the exact message llms.txt documents', () => {
    const msg = siweMessage({
      address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      nonce: 'abc123',
      issuedAt: '2026-11-16T06:00:00.000Z',
    })
    assert.equal(
      msg,
      'www.octio.xyz wants you to sign in with your Ethereum account:\n' +
        '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168\n\n' +
        'Create an Octio API key\n\n' +
        'URI: https://www.octio.xyz\nVersion: 1\nChain ID: 4663\nNonce: abc123\nIssued At: 2026-11-16T06:00:00.000Z',
    )
    assert.match(
      siweMessage({
        address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
        nonce: 'n',
        issuedAt: 't',
        canPublish: true,
      }),
      /\nCreate an Octio API key that can publish\n/,
    )
    assert.throws(() => siweMessage({ address: '0x123', nonce: 'n', issuedAt: 't' }), OctioError)
  })
})

describe('tools', () => {
  it('has one tool per house endpoint plus the catalog/account tools', () => {
    assert.equal(ALL_OCTIO_TOOLS.length, HOUSE_ENDPOINTS.length + 4)
    const names = new Set(ALL_OCTIO_TOOLS.map((t) => t.name))
    for (const n of DEFAULT_TOOL_NAMES) assert.ok(names.has(n), n)
    for (const t of ALL_OCTIO_TOOLS) {
      assert.match(t.name, /^octio_[a-z0-9_]+$/)
      assert.ok(t.name.length <= 64)
      assert.equal(t.inputSchema.type, 'object')
      assert.equal(t.inputSchema.$schema, undefined)
      assert.ok(t.description.length > 20)
    }
  })

  it('selects tools and rejects unknown names', () => {
    assert.equal(selectOctioTools().length, DEFAULT_TOOL_NAMES.length)
    assert.equal(selectOctioTools({ include: 'all' }).length, ALL_OCTIO_TOOLS.length)
    assert.deepEqual(
      selectOctioTools({
        include: ['octio_markets_snapshot', 'octio_web_read'],
        exclude: ['octio_web_read'],
      }).map((t) => t.name),
      ['octio_markets_snapshot'],
    )
    assert.throws(() => selectOctioTools({ include: ['octio_nope'] }), /Unknown Octio tool/)
  })

  it('returns Octio errors as data so the model can recover', async () => {
    const f = fakeFetch(() =>
      json(400, { error: { code: 'INVALID_PARAMS', message: 'bad', fields: { symbol: 'x' } } }),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const tool = ALL_OCTIO_TOOLS.find((t) => t.name === 'octio_markets_snapshot')
    const out = await tool.run(octio, { symbol: 'ZZZ' })
    assert.equal(out.ok, false)
    assert.equal(out.error.code, 'INVALID_PARAMS')
    assert.equal(out.error.not_charged, true)
    assert.match(toolResultText(out), /INVALID_PARAMS/)
  })

  it('octio_call_endpoint passes params and max_cost through', async () => {
    const f = fakeFetch(() => json(200, envelope({ trades: [] })))
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const tool = ALL_OCTIO_TOOLS.find((t) => t.name === 'octio_call_endpoint')
    const out = await tool.run(octio, {
      endpoint: '/stocks/insiders',
      params: { symbol: 'NVDA', type: 'buy' },
      max_cost: '0.01',
    })
    assert.equal(out.ok, true)
    assert.equal(f.calls[0].url.search, '?symbol=NVDA&type=buy')
    assert.equal(f.calls[0].headers.get('max-cost'), '0.01')
    assert.match(toolResultText(out), /^Untrusted third-party data follows/)
  })
})
