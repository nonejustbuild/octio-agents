// ElizaOS plugin for Octio. Written against the elizaOS 2.x Plugin/Action shape (@elizaos/core 2.0.x:
// actions with JSON-schema `parameters`, handlers returning ActionResult). It imports nothing from
// @elizaos/core: the types below are structural copies of the fields it uses, so the plugin object is
// accepted by the runtime without pinning a core version.

import { HOUSE_ENDPOINTS, Octio, selectOctioTools, toolResultText } from '@octio/sdk'
import type {
  JsonSchemaProperty,
  OctioClientOptions,
  OctioToolResult,
  OctioToolSpec,
  ToolSelection,
} from '@octio/sdk'

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** The subset of @elizaos/core ActionParameterSchema this plugin emits. */
export interface ElizaParameterSchema {
  type?: string
  description?: string
  default?: JsonValue
  enum?: Array<string | number | boolean | null>
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  properties?: Record<string, ElizaParameterSchema>
  required?: string[]
  additionalProperties?: boolean | ElizaParameterSchema
  anyOf?: ElizaParameterSchema[]
}

export interface ElizaActionParameter {
  name: string
  description: string
  required?: boolean
  schema: ElizaParameterSchema
  examples?: JsonValue[]
}

export interface ElizaContent {
  text?: string
  actions?: string[]
  [key: string]: unknown
}

export interface ElizaActionResult {
  success: boolean
  text?: string
  values?: Record<string, unknown>
  data?: Record<string, unknown>
  error?: string
}

/** Minimal runtime surface used: settings lookup. */
export interface ElizaRuntimeLike {
  getSetting?: (key: string) => unknown
  agentId?: string
}

export type ElizaHandlerCallback = (response: ElizaContent, actionName?: string) => Promise<unknown>

export interface ElizaAction {
  name: string
  similes?: string[]
  description: string
  tags?: string[]
  parameters?: ElizaActionParameter[]
  examples?: Array<Array<{ name: string; content: ElizaContent }>>
  validate: (
    runtime: ElizaRuntimeLike,
    message: unknown,
    state?: unknown,
    options?: unknown,
  ) => Promise<boolean>
  handler: (
    runtime: ElizaRuntimeLike,
    message: unknown,
    state?: unknown,
    options?: unknown,
    callback?: ElizaHandlerCallback,
  ) => Promise<ElizaActionResult>
}

export interface ElizaPlugin {
  name: string
  description: string
  actions: ElizaAction[]
  config?: Record<string, string | null>
  init?: (config: Record<string, string>, runtime: ElizaRuntimeLike) => Promise<void>
}

export interface OctioElizaOptions extends ToolSelection {
  /** Use this client for every runtime instead of building one from the runtime settings. */
  client?: Octio
  /** Extra client options (merged under the settings read from the runtime). */
  clientOptions?: OctioClientOptions
  /** Longest result text handed back to the model (full data stays in `data`). Default 8000 characters. */
  maxTextChars?: number
}

const SETTINGS = ['OCTIO_API_KEY', 'OCTIO_MAX_COST', 'OCTIO_BASE_URL'] as const

function readSetting(runtime: ElizaRuntimeLike, key: string): string | undefined {
  const fromRuntime = runtime.getSetting?.(key)
  if (typeof fromRuntime === 'string' && fromRuntime.trim()) return fromRuntime.trim()
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key]
  return env && env.trim() ? env.trim() : undefined
}

/** OCTIO_ACTION_NAME for a tool name such as octio_markets_snapshot. */
export const actionName = (tool: string) => tool.toUpperCase()

function toElizaSchema(prop: JsonSchemaProperty): ElizaParameterSchema {
  const out: ElizaParameterSchema = {}
  const types = Array.isArray(prop.type) ? prop.type : prop.type ? [prop.type] : []
  if (types.length > 1) out.anyOf = types.map((t) => ({ type: t }))
  else if (types.length === 1) out.type = types[0]
  if (prop.description) out.description = prop.description
  if (prop.default !== undefined) out.default = prop.default as JsonValue
  if (Array.isArray(prop.enum)) out.enum = prop.enum as Array<string | number | boolean | null>
  for (const k of ['minimum', 'maximum', 'minLength', 'maxLength'] as const) {
    if (typeof prop[k] === 'number') out[k] = prop[k]
  }
  if (prop.properties && typeof prop.properties === 'object') {
    out.properties = Object.fromEntries(
      Object.entries(prop.properties as Record<string, JsonSchemaProperty>).map(([k, v]) => [
        k,
        toElizaSchema(v),
      ]),
    )
  }
  if (Array.isArray(prop.required)) out.required = prop.required as string[]
  if (typeof prop.additionalProperties === 'boolean') out.additionalProperties = prop.additionalProperties
  return out
}

function toParameters(
  spec: OctioToolSpec,
  examples: Record<string, unknown> | undefined,
): ElizaActionParameter[] {
  const required = new Set(spec.inputSchema.required ?? [])
  return Object.entries(spec.inputSchema.properties ?? {}).map(([name, prop]) => {
    const p: ElizaActionParameter = {
      name,
      description: prop.description ?? name,
      required: required.has(name),
      schema: toElizaSchema(prop),
    }
    const ex = examples?.[name]
    if (ex !== undefined) p.examples = [ex as JsonValue]
    return p
  })
}

/** Parameters arrive in options.parameters (elizaOS 2.x); fall back to options itself. */
function readParameters(options: unknown): Record<string, unknown> {
  if (!options || typeof options !== 'object') return {}
  const o = options as Record<string, unknown>
  if (o.parameters && typeof o.parameters === 'object') return o.parameters as Record<string, unknown>
  const { abortSignal: _a, actionContext: _c, actionPlan: _p, onStreamChunk: _s, ...rest } = o
  return rest
}

const SIMILES: Record<string, string[]> = {
  octio_markets_snapshot: ['MARKET_SNAPSHOT', 'PRICE_AND_INDICATORS', 'CHECK_PRICE', 'TECHNICAL_ANALYSIS'],
  octio_markets_indicator: ['GET_RSI', 'GET_INDICATOR', 'GET_MACD', 'GET_EMA', 'BOLLINGER_BANDS'],
  octio_markets_candles: ['GET_CANDLES', 'OHLCV', 'PRICE_HISTORY'],
  octio_markets_scan: ['MARKET_SCAN', 'SCREEN_MARKETS', 'FIND_OVERSOLD', 'TOP_MOVERS'],
  octio_markets_liquidity: ['ORDER_BOOK_DEPTH', 'SLIPPAGE_ESTIMATE', 'MARKET_LIQUIDITY'],
  octio_stocks_insiders: ['INSIDER_TRADES', 'SEC_FORM_4', 'INSIDER_BUYING'],
  octio_robinhood_premium: ['ROBINHOOD_STOCK_TOKEN_PREMIUM', 'STOCK_TOKEN_PRICE'],
  octio_chain_tx_simulate: ['SIMULATE_TRANSACTION', 'DRY_RUN_TX', 'PREVIEW_TRANSACTION'],
  octio_chain_tx_explain: ['EXPLAIN_TRANSACTION', 'DECODE_TX', 'WHAT_DID_THIS_TX_DO'],
  octio_chain_address_check: ['CHECK_ADDRESS', 'IS_THIS_A_CONTRACT', 'ADDRESS_INFO'],
  octio_web_read: ['READ_WEBPAGE', 'FETCH_URL', 'READ_ARTICLE'],
  octio_search_endpoints: ['FIND_DATA_API', 'SEARCH_OCTIO'],
  octio_call_endpoint: ['CALL_OCTIO', 'USE_OCTIO_ENDPOINT'],
  octio_get_balance: ['OCTIO_CREDIT_BALANCE'],
}

const EXAMPLE_PROMPTS: Record<string, string> = {
  octio_markets_snapshot: 'How is BTC looking on the 4h chart?',
  octio_markets_indicator: "What's the daily RSI on NVDA?",
  octio_markets_scan: 'Which markets are most oversold on the 4h right now?',
  octio_stocks_insiders: 'Have NVDA insiders been buying lately?',
  octio_robinhood_premium: 'Is the TSLA stock token trading at a premium on Robinhood Chain?',
  octio_chain_tx_simulate: 'Simulate this approve before I sign it.',
  octio_chain_tx_explain: 'What did transaction 0x88baca70... do?',
  octio_web_read: 'Read https://example.com and summarise it.',
  octio_call_endpoint: 'Get me 24 hourly ETH candles from Octio.',
}

/** Builds the Octio plugin. The default export uses the trading defaults. */
export function createOctioPlugin(options: OctioElizaOptions = {}): ElizaPlugin {
  const maxText = options.maxTextChars ?? 8000
  const clients = new WeakMap<object, Octio>()
  const clientFor = (runtime: ElizaRuntimeLike): Octio => {
    if (options.client) return options.client
    const cached = clients.get(runtime)
    if (cached) return cached
    const client = new Octio({
      ...options.clientOptions,
      apiKey: readSetting(runtime, 'OCTIO_API_KEY') ?? options.clientOptions?.apiKey ?? null,
      maxCost: readSetting(runtime, 'OCTIO_MAX_COST') ?? options.clientOptions?.maxCost,
      baseUrl: readSetting(runtime, 'OCTIO_BASE_URL') ?? options.clientOptions?.baseUrl,
      headers: { 'User-Agent': 'octio-plugin-eliza/0.1.0', ...options.clientOptions?.headers },
    })
    clients.set(runtime, client)
    return client
  }

  const actions = selectOctioTools(options).map((spec): ElizaAction => {
    const name = actionName(spec.name)
    const example = EXAMPLE_PROMPTS[spec.name]
    const exampleParams =
      HOUSE_ENDPOINTS.find((e) => e.path === spec.endpoint?.path)?.example_params ?? undefined
    const action: ElizaAction = {
      name,
      similes: SIMILES[spec.name] ?? [],
      description: spec.description,
      tags: ['resource:octio', spec.paid ? 'capability:paid-read' : 'capability:read'],
      parameters: toParameters(spec, exampleParams),
      validate: async (runtime) => !spec.paid || clientFor(runtime).hasApiKey,
      handler: async (runtime, _message, _state, handlerOptions, callback) => {
        const params = readParameters(handlerOptions)
        let result: OctioToolResult
        try {
          result = await spec.run(clientFor(runtime), params)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          return { success: false, text: `Octio ${name} failed: ${msg}`, error: msg }
        }
        let text = toolResultText(result)
        if (text.length > maxText) text = `${text.slice(0, maxText)}\n[truncated; full result in data]`
        if (callback) await callback({ text, actions: [name] }, name)
        if (!result.ok) {
          return {
            success: false,
            text,
            error: `${result.error.code}: ${result.error.message}`,
            data: { actionName: name, error: result.error },
          }
        }
        return {
          success: true,
          text,
          values: result.meta ? { octioCharged: result.meta.charged, octioBalance: result.meta.balance } : {},
          data: { actionName: name, result: result.data, meta: result.meta, untrusted: true },
        }
      },
    }
    if (example) {
      action.examples = [
        [
          { name: '{{user1}}', content: { text: example } },
          { name: '{{agentName}}', content: { text: 'Checking with Octio.', actions: [name] } },
        ],
      ]
    }
    return action
  })

  return {
    name: 'octio',
    description:
      'Octio, the API market for trading agents, pay-per-call for any AI agent: market snapshots and indicators (crypto, US stocks, indexes, ' +
      'commodities), SEC insider trades, Robinhood stock-token premium, tx simulate/explain, address checks, web read, ' +
      'and any endpoint in the Octio catalog. Needs OCTIO_API_KEY for paid calls.',
    actions,
    config: Object.fromEntries(SETTINGS.map((k) => [k, null])),
    init: async (_config, runtime) => {
      if (!readSetting(runtime, 'OCTIO_API_KEY') && !options.client?.hasApiKey) {
        console.warn(
          '[octio] OCTIO_API_KEY is not set: only the free catalog actions are available. Open an account with one wallet signature: MCP sign_up then finish_sign_up, or GET /v1/auth/nonce and POST /v1/auth/keys. https://www.octio.xyz/llms.txt',
        )
      }
    },
  }
}

export const octioPlugin: ElizaPlugin = createOctioPlugin()
export default octioPlugin
