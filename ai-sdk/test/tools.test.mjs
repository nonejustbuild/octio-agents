import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Octio } from '@octio/sdk'
import { generateText } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'

import { DEFAULT_TOOL_NAMES, octioTools } from '../dist/index.js'

function fakeClient(calls) {
  return new Octio({
    apiKey: 'oct_live_test_placeholder',
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init })
      return new Response(
        JSON.stringify({
          data: { symbol: 'BTC', indicator: 'rsi', latest: { value: 28.4 } },
          meta: {
            call_id: 'c1',
            endpoint: '/markets/indicator',
            provider: 'Octio',
            charged: '0.001',
            free: false,
            balance: '1',
            untrusted: true,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    },
  })
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}

describe('@octio/ai-sdk', () => {
  it('builds one AI SDK tool per selected Octio tool', () => {
    const tools = octioTools({ client: fakeClient([]) })
    assert.deepEqual(Object.keys(tools), [...DEFAULT_TOOL_NAMES])
    const t = tools.octio_markets_indicator
    assert.match(t.description, /indicator/i)
    assert.equal(t.inputSchema.jsonSchema.type, 'object')
    assert.deepEqual(t.inputSchema.jsonSchema.required, ['symbol', 'indicator'])
    assert.equal(typeof t.execute, 'function')
  })

  it('runs inside generateText when the model calls the tool', async () => {
    const calls = []
    let step = 0
    const model = new MockLanguageModelV3({
      doGenerate: async () => {
        step++
        if (step === 1) {
          return {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'call-1',
                toolName: 'octio_markets_indicator',
                input: JSON.stringify({ symbol: 'BTC', indicator: 'rsi', interval: '4h' }),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: undefined },
            usage,
            warnings: [],
          }
        }
        return {
          content: [{ type: 'text', text: 'BTC RSI is 28.4, oversold.' }],
          finishReason: { unified: 'stop', raw: undefined },
          usage,
          warnings: [],
        }
      },
    })
    const { steps, text } = await generateText({
      model,
      tools: octioTools({ client: fakeClient(calls), include: ['octio_markets_indicator'] }),
      stopWhen: ({ steps }) => steps.length >= 2,
      prompt: 'Is BTC oversold on the 4h?',
    })
    assert.equal(text, 'BTC RSI is 28.4, oversold.')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url.pathname, '/v1/markets/indicator')
    assert.equal(calls[0].url.search, '?symbol=BTC&indicator=rsi&interval=4h')
    const toolResult = steps[0].toolResults[0]
    assert.equal(toolResult.output.ok, true)
    assert.equal(toolResult.output.data.latest.value, 28.4)
  })
})
