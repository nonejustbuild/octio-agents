// Read-only checks against the live API. Skipped unless OCTIO_LIVE=1. Free: no key, no paid call.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { HOUSE_ENDPOINTS, Octio } from '../dist/index.js'

const live = process.env.OCTIO_LIVE === '1'

describe('live catalog', { skip: !live && 'set OCTIO_LIVE=1 to run' }, () => {
  const octio = new Octio({ apiKey: null, baseUrl: process.env.OCTIO_BASE_URL })

  it('searches the catalog', async () => {
    const page = await octio.catalog.search({ q: 'rsi', limit: 5 })
    assert.ok(page.items.length > 0)
    assert.ok(page.items.every((i) => typeof i.price === 'string'))
  })

  it('every house endpoint in the snapshot is still listed with the same method', async () => {
    const all = await octio.catalog.all()
    const byPath = new Map(all.map((i) => [i.path, i]))
    for (const e of HOUSE_ENDPOINTS) {
      const hit = byPath.get(e.path)
      assert.ok(hit, `${e.path} missing from the live catalog`)
      assert.equal(hit.method, e.method, e.path)
    }
  })

  it('reads one endpoint detail', async () => {
    const d = await octio.catalog.get('markets-snapshot')
    assert.equal(d.path, '/markets/snapshot')
    assert.ok(Array.isArray(d.params))
  })

  it('answers a paid call without a key with an x402 offer (402, nothing paid)', async () => {
    // No onPaymentRequired hook is set, so the offer is returned as an error and nothing is signed or sent.
    const err = await octio.markets.snapshot({ symbol: 'BTC' }).catch((e) => e)
    assert.equal(err.code, 'PAYMENT_REQUIRED')
    assert.equal(err.status, 402)
    assert.ok(err.details.accepts.length > 0)
  })
})
