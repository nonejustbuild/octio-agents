import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { describe, it } from 'node:test'

import {
  ALL_OCTIO_TOOLS,
  CALL_TIMEOUT_MARGIN_MS,
  DEFAULT_CALL_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TOOL_NAMES,
  HOUSE_ENDPOINTS,
  MAX_ENDPOINT_TIMEOUT_MS,
  Octio,
  callTimeoutMs,
  OctioError,
  SDK_VERSION,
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
    assert.equal(req.url.search, '?q=rsi&healthy=1&limit=5&detail=full')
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

  it('signs a new x402 payment on a retry with the same idempotencyKey (no key)', async () => {
    const offer = () =>
      json(402, { x402Version: 1, error: 'payment required', accepts: [{ scheme: 'exact' }] })
    const dropped = () => {
      throw new TypeError('fetch failed')
    }
    const f = fakeFetch(offer, dropped, offer, () => json(200, envelope({ symbol: 'BTC' })))
    let signed = 0
    const octio = new Octio({
      apiKey: null,
      fetch: f,
      onPaymentRequired: () => ({ 'PAYMENT-SIGNATURE': `payment-${++signed}` }),
    })
    const call = () => octio.markets.snapshot({ symbol: 'BTC' }, { idempotencyKey: 'same-key' })
    const err = await call().catch((e) => e)
    assert.ok(isOctioError(err, 'NETWORK_ERROR'), String(err))
    await call()
    assert.deepEqual(
      f.calls.map((c) => c.headers.get('payment-signature')),
      [null, 'payment-1', null, 'payment-2'],
    )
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

  it('fundingOptions() asks GET /credit/options with the query', async () => {
    const answer = { best: { id: 'topup-usdc-base', reason: 'gasless' }, options: [], account: null }
    const f = fakeFetch(() => json(200, answer))
    const octio = new Octio({ apiKey: null, fetch: f })
    const res = await octio.fundingOptions({ have: 'usdc', chain: 'base', amount: 5 })
    assert.deepEqual(res, answer)
    assert.equal(f.calls[0].method, 'GET')
    assert.equal(f.calls[0].url.href, 'https://www.octio.xyz/v1/credit/options?have=usdc&chain=base&amount=5')
    assert.equal(f.calls[0].headers.get('authorization'), null)
  })

  const OWNER = '0x00000000000000000000000000000000000000aa'
  const TREASURY = '0x0000000000000000000000000000000000000001'
  const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
  const topupOffer = {
    x402Version: 2,
    error: 'Payment required',
    resource: {
      url: 'https://www.octio.xyz/v1/credit/topup',
      description: 'CREDIT top-up',
      mimeType: 'application/json',
    },
    accepts: [
      {
        scheme: 'exact',
        network: 'eip155:8453',
        amount: '5000000',
        asset: USDC,
        payTo: TREASURY,
        maxTimeoutSeconds: 300,
        extra: { name: 'USD Coin', version: '2' },
      },
    ],
  }
  const offer402 = () =>
    json(
      402,
      {
        error: { code: 'PAYMENT_REQUIRED', message: 'Payment required' },
        quote: { usdc: '5', credit: '9.1' },
      },
      { 'payment-required': encodeX402Header(topupOffer) },
    )

  it('topup() gets the offer, has the signer sign EIP-3009 typed data and sends PAYMENT-SIGNATURE', async () => {
    const credited = { credited: '9.1', balance: '9.1', tx_hash: '0xbeef', rate: '0.5315' }
    const f = fakeFetch(offer402, () => json(200, credited))
    const signed = []
    const signer = {
      address: OWNER,
      signTypedData: async (typedData) => {
        signed.push(typedData)
        return '0x' + 'ab'.repeat(65)
      },
    }
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const before = Math.floor(Date.now() / 1000)
    const res = await octio.topup({ usdc: '5', signer })
    assert.deepEqual(res, credited)
    assert.equal(f.calls.length, 2)
    for (const call of f.calls) {
      assert.equal(call.method, 'POST')
      assert.equal(call.url.href, 'https://www.octio.xyz/v1/credit/topup?usdc=5')
      assert.equal(call.headers.get('authorization'), `Bearer ${KEY}`)
    }
    assert.equal(f.calls[0].headers.get('payment-signature'), null)
    const [typed] = signed
    assert.deepEqual(typed.domain, { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC })
    assert.equal(typed.primaryType, 'TransferWithAuthorization')
    assert.deepEqual(
      typed.types.TransferWithAuthorization.map((field) => field.name),
      ['from', 'to', 'value', 'validAfter', 'validBefore', 'nonce'],
    )
    assert.equal(typed.message.from, OWNER)
    assert.equal(typed.message.to, TREASURY)
    assert.equal(typed.message.value, 5000000n)
    assert.equal(typeof typed.message.validBefore, 'bigint')
    assert.ok(typed.message.validBefore >= BigInt(before + 300))
    assert.ok(typed.message.validAfter < BigInt(before))
    assert.match(typed.message.nonce, /^0x[0-9a-f]{64}$/)
    const payment = decodeX402Header(f.calls[1].headers.get('payment-signature'))
    assert.equal(payment.x402Version, 2)
    assert.deepEqual(payment.accepted, topupOffer.accepts[0])
    assert.deepEqual(payment.resource, topupOffer.resource)
    assert.equal(payment.payload.signature, '0x' + 'ab'.repeat(65))
    assert.deepEqual(payment.payload.authorization, {
      from: OWNER,
      to: TREASURY,
      value: '5000000',
      validAfter: typed.message.validAfter.toString(),
      validBefore: typed.message.validBefore.toString(),
      nonce: typed.message.nonce,
    })
  })

  it('topup() reads the owner wallet when the signer has no address, and returns a pending top-up', async () => {
    const pending = { status: 'pending', payment_id: 'pay_1', tx_hash: null }
    const f = fakeFetch(
      offer402,
      () => json(200, { account: { balance: '0', owner_address: OWNER }, options: [] }),
      () => json(202, pending),
    )
    let from = null
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const res = await octio.topup({
      usdc: 5,
      signer: { signTypedData: async (t) => ((from = t.message.from), '0x' + '11'.repeat(65)) },
    })
    assert.deepEqual(res, pending)
    assert.equal(from, OWNER)
    assert.equal(f.calls[1].url.pathname, '/v1/credit/options')
  })

  it('topup() refuses an offer for another amount, chain or token before anything is signed', async () => {
    const base = topupOffer.accepts[0]
    const cases = [
      ['amount', { ...base, amount: '50000000' }],
      ['network', { ...base, network: 'eip155:1' }],
      ['token', { ...base, asset: '0x0000000000000000000000000000000000000bad' }],
      ['usdg chain', { ...base, network: 'eip155:4663' }],
    ]
    for (const [label, accepted] of cases) {
      const f = fakeFetch(() =>
        json(
          402,
          { error: { code: 'PAYMENT_REQUIRED', message: 'Payment required' } },
          { 'payment-required': encodeX402Header({ ...topupOffer, accepts: [accepted] }) },
        ),
      )
      let signed = 0
      const octio = new Octio({ apiKey: KEY, fetch: f })
      const err = await octio
        .topup({ usdc: '5', signer: { address: OWNER, signTypedData: async () => (signed++, '0x') } })
        .catch((e) => e)
      assert.equal(err.code, 'BAD_RESPONSE', label)
      assert.match(err.message, /does not match the request/, label)
      assert.equal(signed, 0, label)
      assert.equal(f.calls.length, 1, label)
    }
    // A USDG top-up takes only USDG on Robinhood Chain.
    const usdgOffer = {
      ...base,
      network: 'eip155:4663',
      asset: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      extra: { name: 'Global Dollar', version: '1' },
    }
    const f = fakeFetch(
      () =>
        json(
          402,
          { error: { code: 'PAYMENT_REQUIRED' } },
          {
            'payment-required': encodeX402Header({ ...topupOffer, accepts: [usdgOffer] }),
          },
        ),
      () => json(200, { credited: '9', balance: '9', tx_hash: '0x1', rate: '0.53' }),
    )
    let domain = null
    const octio = new Octio({ apiKey: KEY, fetch: f })
    await octio.topup({
      usdg: '5',
      signer: { address: OWNER, signTypedData: async (t) => ((domain = t.domain), '0x' + '22'.repeat(65)) },
    })
    assert.deepEqual(domain, {
      name: 'Global Dollar',
      version: '1',
      chainId: 4663,
      verifyingContract: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    })
  })

  it('topup() refuses bad input before any request, and passes server refusals on as OctioError', async () => {
    const signer = { address: OWNER, signTypedData: async () => '0x' }
    const f = fakeFetch(() =>
      json(503, { error: { code: 'FEATURE_DISABLED', message: 'Top-ups in USDG are off' } }),
    )
    const keyless = new Octio({ apiKey: null, fetch: f })
    assert.equal((await keyless.topup({ usdc: 5, signer }).catch((e) => e)).code, 'UNAUTHORIZED')
    const octio = new Octio({ apiKey: KEY, fetch: f })
    assert.equal((await octio.topup({ signer }).catch((e) => e)).code, 'VALIDATION_FAILED')
    assert.equal((await octio.topup({ usdc: 1, usdg: 1, signer }).catch((e) => e)).code, 'VALIDATION_FAILED')
    assert.equal(
      (await octio.topup({ usdc: 1, signer, validForSeconds: 600 }).catch((e) => e)).code,
      'VALIDATION_FAILED',
    )
    assert.equal((await octio.topup({ usdc: '1.1234567', signer }).catch((e) => e)).code, 'VALIDATION_FAILED')
    assert.equal((await octio.topup({ usdc: 0, signer }).catch((e) => e)).code, 'VALIDATION_FAILED')
    assert.equal(f.calls.length, 0)
    const closed = await octio.topup({ usdg: 5, signer }).catch((e) => e)
    assert.equal(closed.code, 'FEATURE_DISABLED')
    assert.equal(closed.status, 503)
    assert.equal(f.calls[0].url.href, 'https://www.octio.xyz/v1/credit/topup?usdg=5')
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

describe('a response that stops partway through its body', () => {
  /** A real server: headers and the start of a JSON body, then `after(res)` and nothing more. */
  async function withPartialServer(status, after, run) {
    let requests = 0
    const server = createServer((req, res) => {
      requests++
      req.resume()
      res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'req-part' })
      res.write('{"data":{"price":')
      after(res)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      await run(`http://127.0.0.1:${server.address().port}`, () => requests)
    } finally {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  }
  const stall = () => {}
  const failure = (promise) =>
    promise.then(
      () => assert.fail('the call should fail'),
      (err) => err,
    )

  for (const status of [200, 502]) {
    it(`throws TIMEOUT when a ${status} body stalls, and sends a paid call once`, async () => {
      await withPartialServer(status, stall, async (baseUrl, requests) => {
        const octio = new Octio({ apiKey: KEY, baseUrl, timeoutMs: 300 })
        const err = await failure(octio.call('/markets/snapshot', { symbol: 'BTC' }, { method: 'GET' }))
        assert.ok(isOctioError(err, 'TIMEOUT'), String(err))
        assert.equal(err.status, status)
        assert.equal(err.requestId, 'req-part')
        assert.equal(err.notCharged, false)
        assert.equal(err.cause?.name, 'TimeoutError')
        assert.equal(requests(), 1)
      })
    })
  }

  it('throws NETWORK_ERROR, not TIMEOUT, when the caller aborts', async () => {
    const abort = new AbortController()
    await withPartialServer(
      200,
      () => setTimeout(() => abort.abort(), 50),
      async (baseUrl) => {
        const octio = new Octio({ apiKey: KEY, baseUrl, timeoutMs: 10_000 })
        const err = await failure(
          octio.call('/markets/snapshot', { symbol: 'BTC' }, { method: 'GET', signal: abort.signal }),
        )
        assert.ok(isOctioError(err, 'NETWORK_ERROR'), String(err))
        assert.equal(err.requestId, 'req-part')
        assert.equal(err.notCharged, false)
      },
    )
  })

  it('throws NETWORK_ERROR when the connection drops', async () => {
    await withPartialServer(
      200,
      (res) => setTimeout(() => res.destroy(), 50),
      async (baseUrl, requests) => {
        const octio = new Octio({ apiKey: KEY, baseUrl, timeoutMs: 10_000 })
        const err = await failure(octio.call('/markets/snapshot', { symbol: 'BTC' }, { method: 'GET' }))
        assert.ok(isOctioError(err, 'NETWORK_ERROR'), String(err))
        assert.equal(requests(), 1)
      },
    )
  })
})

describe('call timeouts', () => {
  /** Runs fn with AbortSignal.timeout recording the ms of every request. */
  async function recordTimeouts(fn) {
    const original = AbortSignal.timeout
    const seen = []
    AbortSignal.timeout = (ms) => {
      seen.push(ms)
      return original.call(AbortSignal, ms)
    }
    try {
      await fn()
    } finally {
      AbortSignal.timeout = original
    }
    return seen
  }
  const detail = (timeoutMs) => ({
    slug: 'enclaus-kestrel-scan',
    method: 'POST',
    path: '/enclaus/kestrel-scan',
    timeout_ms: timeoutMs,
  })

  it('exports the defaults', () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 30_000)
    assert.equal(MAX_ENDPOINT_TIMEOUT_MS, 120_000)
    assert.equal(CALL_TIMEOUT_MARGIN_MS, 15_000)
    assert.equal(DEFAULT_CALL_TIMEOUT_MS, 135_000)
    assert.equal(callTimeoutMs(10_000), 25_000)
    assert.equal(callTimeoutMs(undefined), 135_000)
    assert.equal(callTimeoutMs(null), 135_000)
    assert.equal(callTimeoutMs(0), 135_000)
  })

  it('waits for the slowest allowed call when the endpoint timeout is not known', async () => {
    const f = fakeFetch(() => json(200, envelope({ ok: true })))
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const seen = await recordTimeouts(async () => {
      await octio.call('/enclaus/kestrel-scan', { target: 'x' }, { method: 'POST' })
      await octio.me().catch(() => {})
    })
    assert.deepEqual(seen, [135_000, 30_000])
  })

  it("follows the endpoint's own timeout_ms + 15 s once the client read it", async () => {
    const f = fakeFetch(
      () => json(200, detail(120_000)),
      () => json(200, envelope({ ok: true })),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f })
    const seen = await recordTimeouts(() => octio.callEndpoint('enclaus-kestrel-scan', { target: 'x' }))
    assert.deepEqual(seen, [30_000, 135_000])
    assert.equal(f.calls[1].method, 'POST')

    const g = fakeFetch(
      () => json(200, detail(10_000)),
      () => json(200, envelope({ ok: true })),
    )
    const short = new Octio({ apiKey: KEY, fetch: g })
    const seen2 = await recordTimeouts(async () => {
      await short.catalog.get('enclaus-kestrel-scan')
      await short.call('/enclaus/kestrel-scan', {}, { method: 'POST' })
    })
    assert.deepEqual(seen2, [30_000, 25_000])
  })

  it('keeps a timeout the user set, on the client or on the call', async () => {
    const f = fakeFetch(
      () => json(200, detail(120_000)),
      () => json(200, envelope({ ok: true })),
    )
    const octio = new Octio({ apiKey: KEY, fetch: f, timeoutMs: 50_000 })
    const seen = await recordTimeouts(async () => {
      await octio.callEndpoint('enclaus-kestrel-scan', {})
      await octio.call('/enclaus/kestrel-scan', {}, { method: 'POST', timeoutMs: 7_000 })
    })
    assert.deepEqual(seen, [50_000, 50_000, 7_000])

    const g = fakeFetch(() => json(200, envelope({ ok: true })))
    const plain = new Octio({ apiKey: KEY, fetch: g })
    const seen2 = await recordTimeouts(() =>
      plain.call('/enclaus/kestrel-scan', {}, { method: 'POST', timeoutMs: 9_000 }),
    )
    assert.deepEqual(seen2, [9_000])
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

describe('release', () => {
  it('reports the version in package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.equal(SDK_VERSION, pkg.version)
  })
})

describe('catalog snapshot', () => {
  it('exposes every house endpoint group on the client', () => {
    // A new first path segment in the catalog needs a property in src/client.ts.
    const octio = new Octio({ apiKey: KEY, fetch: fakeFetch() })
    for (const [group, helpers] of Object.entries(octio.house)) {
      assert.ok(octio[group], `client.${group} is missing`)
      for (const name of Object.keys(helpers)) {
        assert.match(name, /^[A-Za-z_$][A-Za-z0-9_$]*$/)
        assert.equal(typeof octio[group][name], 'function', `client.${group}.${name}`)
      }
    }
  })

  it('lists every market symbol in the agent skill', () => {
    const skill = readFileSync(new URL('../../claude-skill/octio/SKILL.md', import.meta.url), 'utf8')
    const listed = /Market `symbol` values: ([^.]+)\./.exec(skill)?.[1].split(/,\s+/)
    const snapshot = HOUSE_ENDPOINTS.find((e) => e.slug === 'markets-snapshot')
    assert.deepEqual(listed, snapshot.params_schema.properties.symbol.enum)
  })

  it('keeps endpoints that were paused at snapshot time out of the README examples', () => {
    const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
    const paused = JSON.parse(read('../../catalog/house-endpoints.json')).paused_at_snapshot ?? []
    const camel = (s) => s.replace(/[-_/]+(.)/g, (_, c) => c.toUpperCase())
    const readmes = ['sdk-ts', 'sdk-python', 'ai-sdk', 'langchain', 'plugin-eliza'].map((p) => [
      p,
      read(`../../${p}/README.md`),
    ])
    for (const path of paused) {
      const [group, ...rest] = path.split('/').filter(Boolean)
      const tool = `octio_${[group, ...rest].join('_').replace(/-/g, '_')}`
      // The path, the tool or action name, and the TypeScript and Python helper calls.
      const forms = [`'${path}'`, `"${path}"`, tool, tool.toUpperCase()]
      if (rest.length) {
        forms.push(`.${group}.${camel(rest.join('/'))}(`, `.${group}.${rest.join('_').replace(/-/g, '_')}(`)
      } else forms.push(`.${group}(`)
      for (const [name, text] of readmes) {
        for (const form of forms) {
          assert.ok(
            !text.includes(form),
            `${name}/README.md uses ${form}, and ${path} was paused at snapshot time`,
          )
        }
      }
    }
  })
})

describe('retry advice', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/[\s*]+/g, ' ')

  // The gateway reads Idempotency-Key only on calls with an API key (idempotency in /.well-known/x402).
  it('promises "never charged twice" only for calls with an API key', () => {
    for (const file of ['../README.md', '../src/types.ts', '../../claude-skill/octio/SKILL.md']) {
      const promises = read(file)
        .split(/(?<=\.)\s/)
        .filter((sentence) => sentence.includes('never charged twice'))
      assert.ok(promises.length > 0, `${file} has no retry advice`)
      for (const sentence of promises) assert.match(sentence, /with (an|your) API key/i, file)
    }
  })

  it('says that a retry of an x402 call is a second payment', () => {
    const readme = read('../README.md')
    const errors = readme.slice(readme.indexOf('## Errors'), readme.indexOf('## Agent tools'))
    const x402 = readme.slice(readme.indexOf('## x402'), readme.indexOf('## Development'))
    for (const text of [errors, x402, read('../../claude-skill/octio/SKILL.md')])
      assert.match(text, /x402[^.]*second payment/)
  })
})

describe('package READMEs', () => {
  it('install every package their framework quickstart imports', () => {
    for (const name of ['ai-sdk', 'langchain', 'plugin-eliza']) {
      const text = readFileSync(new URL(`../../${name}/README.md`, import.meta.url), 'utf8')
      const installed = [...text.matchAll(/^npm install (.+)$/gm)].flatMap((m) => m[1].split(/\s+/))
      const imported = [...text.matchAll(/^import .* from '((?:@[^/']+\/)?[^/']+)/gm)].map((m) => m[1])
      assert.ok(imported.length > 0, `${name}/README.md has no import`)
      for (const pkg of imported)
        assert.ok(installed.includes(pkg), `${name}/README.md never installs ${pkg}`)
    }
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
