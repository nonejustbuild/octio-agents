import { OctioError } from './errors.js'
import { createHouseApi, HOUSE_ENDPOINTS } from './generated/house.js'
import type { HouseApi, HouseEndpoints, HousePath } from './generated/house.js'
import type {
  Address,
  AskAnswer,
  CallOptions,
  CallResult,
  CallsPage,
  CatalogPage,
  CatalogQuery,
  CreateKeyResponse,
  CreditBuyResponse,
  EndpointDetail,
  EndpointSummary,
  FundingOptions,
  FundingOptionsQuery,
  HttpMethod,
  Me,
  NonceResponse,
  TopupArgs,
  TopupResult,
  TopupTypedData,
} from './types.js'
import { decodeX402Header, encodeX402Header, readPaymentChallenge } from './x402.js'
import type { PaymentRequiredHandler } from './x402.js'

export const DEFAULT_BASE_URL = 'https://www.octio.xyz/v1'
export const SDK_VERSION = '0.1.1'

/** Timeout of a request that is not an endpoint call (catalog, balance, top-up, ...), in ms. */
export const DEFAULT_TIMEOUT_MS = 30_000
/**
 * The longest an endpoint call may run on Octio's side, in ms: an x402 listing may take up to 120 s
 * (X402_UPSTREAM_TIMEOUT_MS_MAX on the server), every other endpoint up to 30 s.
 */
export const MAX_ENDPOINT_TIMEOUT_MS = 120_000
/** What a call waits on top of the endpoint's own timeout, for the network and Octio's own work. */
export const CALL_TIMEOUT_MARGIN_MS = 15_000
/** Timeout of a call whose endpoint timeout is not known: long enough for the slowest allowed call. */
export const DEFAULT_CALL_TIMEOUT_MS = MAX_ENDPOINT_TIMEOUT_MS + CALL_TIMEOUT_MARGIN_MS

/**
 * The client-side timeout of a call to an endpoint with the given own `timeout_ms` (from
 * `catalog.get`): that timeout + CALL_TIMEOUT_MARGIN_MS, or DEFAULT_CALL_TIMEOUT_MS when not known.
 */
export function callTimeoutMs(endpointTimeoutMs?: number | null): number {
  return typeof endpointTimeoutMs === 'number' && Number.isFinite(endpointTimeoutMs) && endpointTimeoutMs > 0
    ? endpointTimeoutMs + CALL_TIMEOUT_MARGIN_MS
    : DEFAULT_CALL_TIMEOUT_MS
}

export interface OctioClientOptions {
  /** API key (oct_live_...). Defaults to the OCTIO_API_KEY environment variable when one exists. */
  apiKey?: string | null
  /** Defaults to https://www.octio.xyz/v1. */
  baseUrl?: string
  /** A fetch implementation; defaults to globalThis.fetch. */
  fetch?: typeof fetch
  /** Default Max-Cost for every paid call, in CREDIT. Can only lower the account's per-call limit. */
  maxCost?: string | number
  /**
   * Timeout in ms for every request, endpoint calls included. When it is not set, an endpoint call
   * waits the endpoint's own timeout_ms + 15 s when the client has read it (catalog.get, callEndpoint
   * by slug), else 135 s (the slowest allowed call, 120 s, + 15 s); other requests wait 30 s.
   */
  timeoutMs?: number
  /** How often to retry a 429 RATE_LIMITED after its Retry-After (default 2). 429s are never charged. */
  maxRetries?: number
  /** Longest wait for one Retry-After, in ms (default 10000). A longer one throws at once. */
  maxRetryDelayMs?: number
  /** Extra headers on every request (for example a User-Agent that names your agent). */
  headers?: Record<string, string>
  /**
   * x402 hook (per-call payment, no account). Only used without an API key: on a 402 challenge it
   * returns the payment header(s) and the call is retried once.
   */
  onPaymentRequired?: PaymentRequiredHandler
}

interface RequestSpec {
  method: HttpMethod
  path: string
  query?: Record<string, unknown>
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
  /** Send the API key (default true). */
  auth?: boolean
  /** Return a 402 instead of throwing (the top-up offer). */
  allow402?: boolean
}

interface RawResponse {
  status: number
  json: unknown
  headers: Headers
}

/**
 * The signature window of a top-up: the server takes 60 s to 600 s (USDC) or 3600 s (USDG) ahead.
 * The SDK stays at 540 s at most, so a local clock a minute ahead of the server is still inside.
 */
const TOPUP_DEFAULT_VALIDITY_S = 300
const TOPUP_MIN_VALIDITY_S = 90
const TOPUP_MAX_VALIDITY_S = 540

/**
 * What a top-up offer must ask for before anything is signed: the network and the token contract
 * of each asset. An offer for another chain or token is refused, whoever sent it.
 */
const TOPUP_TOKENS = {
  usdc: { network: 'eip155:8453', chainId: 8453, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
  usdg: { network: 'eip155:4663', chainId: 4663, asset: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' },
} as const

/** A decimal amount with at most 6 decimals as token atoms (USDC and USDG have 6), or null. */
function toAtoms(amount: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(amount.trim())
  if (!match) return null
  return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'))
}
/** validAfter is set in the past so a wallet clock a little ahead still signs a valid authorization. */
const TOPUP_VALID_AFTER_SKEW_S = 600

const TRANSFER_WITH_AUTHORIZATION = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
]

function randomNonce(): `0x${string}` {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

function topupError(message: string, fields?: Record<string, string>): OctioError {
  return new OctioError({ status: 0, code: 'VALIDATION_FAILED', message, fields })
}

const CATALOG_TTL_MS = 10 * 60 * 1000
const HOUSE_METHODS = new Map<string, HttpMethod>(HOUSE_ENDPOINTS.map((e) => [e.path, e.method]))

function envApiKey(): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  const v = proc?.env?.OCTIO_API_KEY
  return v && v.trim() ? v.trim() : undefined
}

function queryValue(v: unknown): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v)
  if (Array.isArray(v)) return v.map(queryValue).join(',')
  return JSON.stringify(v)
}

/** Fills `{name}` placeholders from params; returns the path and the params left over. */
export function fillPathTemplate(
  path: string,
  params: Record<string, unknown> | undefined,
): { path: string; rest: Record<string, unknown> } {
  const rest: Record<string, unknown> = { ...(params ?? {}) }
  const filled = path.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, name: string) => {
    const v = rest[name]
    if (v === undefined || v === null || v === '') {
      throw new OctioError({
        status: 0,
        code: 'VALIDATION_FAILED',
        message: `Missing path param "${name}" for ${path}`,
        fields: { [name]: 'required' },
      })
    }
    delete rest[name]
    return encodeURIComponent(queryValue(v))
  })
  return { path: filled, rest }
}

function templateMatches(template: string, concrete: string): boolean {
  const a = template.split('/')
  const b = concrete.split('/')
  if (a.length !== b.length) return false
  return a.every((seg, i) => /^\{[^}]+\}$/.test(seg) || seg === b[i])
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class Octio {
  readonly baseUrl: string
  private readonly apiKey: string | undefined
  private readonly fetchImpl: typeof fetch
  private readonly defaultMaxCost: string | undefined
  /** Set by the user: then used for every request. */
  private readonly timeoutMs: number | undefined
  /** timeout_ms of the endpoints read with catalog.get, by catalog path. */
  private readonly endpointTimeouts = new Map<string, number>()
  private readonly maxRetries: number
  private readonly maxRetryDelayMs: number
  private readonly extraHeaders: Record<string, string>
  private readonly onPaymentRequired: PaymentRequiredHandler | undefined
  private catalogCache: { at: number; items: EndpointSummary[] } | null = null

  /** Typed helpers for every Octio house endpoint, grouped by path. */
  readonly house: HouseApi
  readonly markets: HouseApi['markets']
  readonly stocks: HouseApi['stocks']
  readonly robinhood: HouseApi['robinhood']
  readonly chain: HouseApi['chain']
  readonly web: HouseApi['web']
  readonly safety: HouseApi['safety']
  readonly docs: HouseApi['docs']
  readonly agents: HouseApi['agents']
  readonly defi: HouseApi['defi']
  readonly macro: HouseApi['macro']
  readonly options: HouseApi['options']
  readonly llm: HouseApi['llm']
  readonly orbio: HouseApi['orbio']
  readonly predictions: HouseApi['predictions']
  readonly credit: HouseApi['credit'] & {
    /** GET /v1/credit/buy: free quote + three unsigned transactions to buy CREDIT with USDG. */
    buyQuote: (args: { usdg: string; wallet?: Address; slippageBps?: number }) => Promise<CreditBuyResponse>
  }
  readonly catalog: {
    /** GET /v1/catalog: search the endpoint catalog (no key needed). */
    search: (query?: CatalogQuery) => Promise<CatalogPage>
    /** GET /v1/catalog/:slug: params, params_schema, response_schema, price, example. */
    get: (slug: string) => Promise<EndpointDetail>
    /** Every listed endpoint (follows next_cursor; cached for 10 minutes). */
    all: (opts?: { refresh?: boolean }) => Promise<EndpointSummary[]>
  }
  readonly auth: {
    /** GET /v1/auth/nonce */
    nonce: () => Promise<NonceResponse>
    /** The exact SIWE message POST /v1/auth/keys accepts. Sign it with personal_sign. */
    siweMessage: typeof siweMessage
    /** POST /v1/auth/keys: returns the new API key (secret is shown once). */
    createKey: (args: {
      message: string
      signature: `0x${string}`
      name: string
    }) => Promise<CreateKeyResponse>
  }

  constructor(options: OctioClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.apiKey = options.apiKey === null ? undefined : (options.apiKey ?? envApiKey())
    const f = options.fetch ?? globalThis.fetch
    if (typeof f !== 'function') throw new Error('No fetch available: pass options.fetch')
    this.fetchImpl = f.bind(globalThis)
    this.defaultMaxCost = options.maxCost === undefined ? undefined : String(options.maxCost)
    this.timeoutMs = options.timeoutMs
    this.maxRetries = options.maxRetries ?? 2
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 10_000
    this.extraHeaders = options.headers ?? {}
    this.onPaymentRequired = options.onPaymentRequired

    this.house = createHouseApi((path, params, opts) => this.call(path, params, opts))
    this.markets = this.house.markets
    this.stocks = this.house.stocks
    this.robinhood = this.house.robinhood
    this.chain = this.house.chain
    this.web = this.house.web
    this.safety = this.house.safety
    this.docs = this.house.docs
    this.agents = this.house.agents
    this.defi = this.house.defi
    this.macro = this.house.macro
    this.options = this.house.options
    this.llm = this.house.llm
    this.orbio = this.house.orbio
    this.predictions = this.house.predictions
    this.credit = {
      ...this.house.credit,
      buyQuote: ({ usdg, wallet, slippageBps }) =>
        this.request({
          method: 'GET',
          path: '/credit/buy',
          query: { usdg, wallet, slippage_bps: slippageBps },
        }).then((r) => r.json as CreditBuyResponse),
    }
    this.catalog = {
      search: (query = {}) =>
        this.request({
          method: 'GET',
          path: '/catalog',
          query: {
            ...query,
            healthy: query.healthy ? '1' : undefined,
            featured: query.featured ? '1' : undefined,
            // The default items are short; CatalogPage is typed as the full ones.
            detail: 'full',
          },
        }).then((r) => r.json as CatalogPage),
      get: (slug) =>
        this.request({ method: 'GET', path: `/catalog/${encodeURIComponent(slug)}` }).then((r) => {
          const detail = r.json as EndpointDetail
          if (detail && typeof detail.path === 'string' && typeof detail.timeout_ms === 'number') {
            this.endpointTimeouts.set(detail.path, detail.timeout_ms)
          }
          return detail
        }),
      all: (opts) => this.catalogAll(opts?.refresh ?? false),
    }
    this.auth = {
      nonce: () =>
        this.request({ method: 'GET', path: '/auth/nonce', auth: false }).then(
          (r) => r.json as NonceResponse,
        ),
      siweMessage,
      createKey: (args) =>
        this.request({ method: 'POST', path: '/auth/keys', body: args, auth: false }).then(
          (r) => r.json as CreateKeyResponse,
        ),
    }
  }

  /** True when the client has an API key. */
  get hasApiKey(): boolean {
    return this.apiKey !== undefined
  }

  /**
   * Calls an endpoint by path, e.g. `call('/markets/snapshot', { symbol: 'BTC' })`.
   * GET params go in the query string, POST params in the JSON body, `{name}` placeholders are filled
   * from params. The method comes from the house list, `options.method`, or the catalog.
   */
  call<P extends HousePath>(
    path: P,
    params: HouseEndpoints[P]['params'],
    options?: CallOptions & { method?: HttpMethod },
  ): Promise<CallResult<HouseEndpoints[P]['response']>>
  call<T = unknown>(
    path: string,
    params?: Record<string, unknown>,
    options?: CallOptions & { method?: HttpMethod },
  ): Promise<CallResult<T>>
  async call(
    path: string,
    params?: object,
    options: CallOptions & { method?: HttpMethod } = {},
  ): Promise<CallResult> {
    const normalized = path.startsWith('/') ? path : `/${path}`
    const method = options.method ?? (await this.resolveMethod(normalized))
    const { path: filled, rest } = fillPathTemplate(normalized, params as Record<string, unknown> | undefined)
    const headers: Record<string, string> = {}
    const maxCost = options.maxCost ?? this.defaultMaxCost
    if (maxCost !== undefined) headers['Max-Cost'] = String(maxCost)
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
    const res = await this.request({
      method,
      path: filled,
      query: method === 'GET' ? rest : undefined,
      body: method === 'POST' ? rest : undefined,
      headers,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? this.timeoutMs ?? callTimeoutMs(this.endpointTimeouts.get(normalized)),
    })
    const env = res.json as CallResult
    if (!env || typeof env !== 'object' || !('data' in env) || !('meta' in env)) {
      throw new OctioError({ status: 200, code: 'BAD_RESPONSE', message: 'Response is not a call envelope' })
    }
    const paymentHeader = res.headers.get('payment-response') ?? res.headers.get('x-payment-response')
    if (paymentHeader) {
      try {
        return { ...env, payment: decodeX402Header(paymentHeader) }
      } catch {
        return env
      }
    }
    return env
  }

  /**
   * Calls an endpoint named by catalog slug (e.g. "markets-snapshot") or path (e.g. "/markets/snapshot"),
   * the way the MCP call_endpoint tool does.
   */
  async callEndpoint<T = unknown>(
    endpoint: string,
    params?: Record<string, unknown>,
    options?: CallOptions,
  ): Promise<CallResult<T>> {
    const e = endpoint.trim()
    if (e.startsWith('/')) return this.call<T>(e, params, options)
    const detail = await this.catalog.get(e)
    return this.call<T>(detail.path, params, { ...options, method: detail.method })
  }

  /** POST /v1/ask: a short answer from Octio house data. The first 20 questions per account are free. */
  ask(question: string, options?: CallOptions): Promise<CallResult<AskAnswer>> {
    return this.call<AskAnswer>('/ask', { question }, { ...options, method: 'POST' })
  }

  /**
   * GET /v1/credit/options: the open ways to fund an account, ranked for what you hold, with the exact
   * requests, limits, the CREDIT a top-up buys at the current rate and a `best` pick. Free; works
   * without a key (with one, the URLs name your owner wallet).
   */
  async fundingOptions(query: FundingOptionsQuery = {}): Promise<FundingOptions> {
    return (await this.request({ method: 'GET', path: '/credit/options', query: { ...query } }))
      .json as FundingOptions
  }

  /**
   * Tops up the account's CREDIT balance with USDC on Base (`usdc`) or USDG on Robinhood Chain
   * (`usdg`), gasless: asks POST /v1/credit/topup for its x402 offer, has `signer` (the account's owner
   * wallet) sign the EIP-3009 transfer authorization, and sends it. Needs an API key. Returns the
   * credited amount, or `{ status: 'pending', payment_id }` when the transfer was not mined in time
   * (it is credited when it lands).
   */
  async topup(args: TopupArgs): Promise<TopupResult> {
    if (this.apiKey === undefined) {
      throw new OctioError({ status: 0, code: 'UNAUTHORIZED', message: 'topup() needs an API key' })
    }
    const given = (['usdc', 'usdg'] as const).filter((k) => args[k] !== undefined && args[k] !== null)
    if (given.length !== 1) throw topupError('Give exactly one of usdc or usdg', { amount: 'required' })
    const asset = given[0]!
    const amount = String(args[asset]).trim()
    const atoms = toAtoms(amount)
    if (atoms === null || atoms === 0n) {
      throw topupError('The amount must be a positive decimal with at most 6 decimals', { amount: 'invalid' })
    }
    if (typeof args.signer?.signTypedData !== 'function') {
      throw topupError('signer.signTypedData is required', { signer: 'required' })
    }
    const validFor = args.validForSeconds ?? TOPUP_DEFAULT_VALIDITY_S
    if (!Number.isInteger(validFor) || validFor < TOPUP_MIN_VALIDITY_S || validFor > TOPUP_MAX_VALIDITY_S) {
      throw topupError(`validForSeconds must be ${TOPUP_MIN_VALIDITY_S} to ${TOPUP_MAX_VALIDITY_S}`, {
        validForSeconds: 'out of range',
      })
    }

    const spec = { method: 'POST' as const, path: '/credit/topup', query: { [asset]: amount } }
    const offerRes = await this.request({ ...spec, allow402: true })
    const header = offerRes.headers.get('payment-required')
    if (offerRes.status !== 402 || !header) {
      throw new OctioError({
        status: offerRes.status,
        code: 'BAD_RESPONSE',
        message: 'Expected a 402 top-up offer',
      })
    }
    const required = decodeX402Header(header) as {
      resource?: unknown
      accepts?: Array<{
        network: string
        amount: string
        asset: `0x${string}`
        payTo: `0x${string}`
        extra?: { name?: string; version?: string }
      }>
    }
    const offer = required.accepts?.[0]
    const chainId = offer ? Number(offer.network.split(':')[1]) : NaN
    if (!offer || !Number.isSafeInteger(chainId) || !offer.extra?.name || !offer.extra.version) {
      throw new OctioError({
        status: 402,
        code: 'BAD_RESPONSE',
        message: 'The top-up offer is not an x402 v2 EIP-3009 offer',
      })
    }
    // Checked before anything is signed: exactly the amount asked for, on the asset's own chain and token.
    const known = TOPUP_TOKENS[asset]
    // Digits only, so BigInt cannot throw.
    const offerAtoms = /^\d+$/.test(String(offer.amount)) ? BigInt(offer.amount) : null
    const mismatch =
      offerAtoms !== atoms
        ? `amount ${String(offer.amount)} atoms, not ${atoms.toString()}`
        : offer.network !== known.network || chainId !== known.chainId
          ? `network ${offer.network}, not ${known.network}`
          : String(offer.asset).toLowerCase() !== known.asset.toLowerCase()
            ? `token ${offer.asset}, not ${known.asset}`
            : null
    if (mismatch !== null) {
      throw new OctioError({
        status: 402,
        code: 'BAD_RESPONSE',
        message: `The top-up offer does not match the request (${mismatch}); nothing was signed`,
      })
    }

    const from = args.signer.address ?? (await this.fundingOptions()).account?.owner_address
    if (!from) throw topupError('signer.address is required', { signer: 'address required' })
    const now = Math.floor(Date.now() / 1000)
    const authorization = {
      from,
      to: offer.payTo,
      value: offer.amount,
      validAfter: String(Math.max(0, now - TOPUP_VALID_AFTER_SKEW_S)),
      validBefore: String(now + validFor),
      nonce: randomNonce(),
    }
    const typedData: TopupTypedData = {
      domain: {
        name: offer.extra.name,
        version: offer.extra.version,
        chainId,
        verifyingContract: offer.asset,
      },
      types: { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION },
      primaryType: 'TransferWithAuthorization',
      message: {
        ...authorization,
        value: BigInt(authorization.value),
        validAfter: BigInt(authorization.validAfter),
        validBefore: BigInt(authorization.validBefore),
      },
    }
    const signature = await args.signer.signTypedData(typedData)
    const payment = {
      x402Version: 2,
      ...(required.resource === undefined ? {} : { resource: required.resource }),
      accepted: offer,
      payload: { signature, authorization },
    }
    const res = await this.request({ ...spec, headers: { 'PAYMENT-SIGNATURE': encodeX402Header(payment) } })
    return res.json as TopupResult
  }

  /** GET /v1/me: balance, spent today, caps, free calls left, deposit address. */
  async me(): Promise<Me> {
    return (await this.request({ method: 'GET', path: '/me' })).json as Me
  }

  /** The account's CREDIT balance as a decimal string. */
  async balance(): Promise<string> {
    return (await this.me()).balance
  }

  /** GET /v1/me/calls: your recent calls, newest first. */
  async calls(cursor?: string): Promise<CallsPage> {
    return (await this.request({ method: 'GET', path: '/me/calls', query: { cursor } })).json as CallsPage
  }

  /** POST /v1/report: report a bad response. */
  async report(callId: string, reason: string): Promise<unknown> {
    return (await this.request({ method: 'POST', path: '/report', body: { call_id: callId, reason } })).json
  }

  private async catalogAll(refresh: boolean): Promise<EndpointSummary[]> {
    if (!refresh && this.catalogCache && Date.now() - this.catalogCache.at < CATALOG_TTL_MS) {
      return this.catalogCache.items
    }
    const items: EndpointSummary[] = []
    let cursor: string | undefined
    for (let page = 0; page < 50; page++) {
      const res = await this.catalog.search({ limit: 100, cursor })
      items.push(...res.items)
      if (!res.next_cursor) break
      cursor = res.next_cursor
    }
    this.catalogCache = { at: Date.now(), items }
    return items
  }

  private async resolveMethod(path: string): Promise<HttpMethod> {
    const house = HOUSE_METHODS.get(path)
    if (house) return house
    const items = await this.catalogAll(false)
    const exact = items.find((i) => i.path === path)
    if (exact) return exact.method
    const templated = items.find((i) => templateMatches(i.path, path))
    return templated?.method ?? 'GET'
  }

  private buildUrl(path: string, query?: Record<string, unknown>): string {
    const url = new URL(this.baseUrl + path)
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null) continue
        url.searchParams.set(k, queryValue(v))
      }
    }
    return url.toString()
  }

  private async request(spec: RequestSpec): Promise<RawResponse> {
    const url = this.buildUrl(spec.path, spec.query)
    const baseHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': `octio-sdk-ts/${SDK_VERSION}`,
      ...this.extraHeaders,
      ...(spec.headers ?? {}),
    }
    if (spec.body !== undefined) baseHeaders['Content-Type'] = 'application/json'
    const useKey = spec.auth !== false && this.apiKey !== undefined
    if (useKey) baseHeaders.Authorization = `Bearer ${this.apiKey}`
    const body = spec.body === undefined ? undefined : JSON.stringify(spec.body)

    let paymentHeaders: Record<string, string> | null = null
    for (let attempt = 0; ; attempt++) {
      const headers = paymentHeaders ? { ...baseHeaders, ...paymentHeaders } : baseHeaders
      const { res, text } = await this.send(url, spec, headers, body)
      const json = this.parseJson(res, text)
      if (res.ok) return { status: res.status, json, headers: res.headers }
      if (res.status === 402 && spec.allow402) return { status: res.status, json, headers: res.headers }

      if (res.status === 402 && !useKey && this.onPaymentRequired && paymentHeaders === null) {
        const challenge = readPaymentChallenge(res.headers, json, { method: spec.method, url })
        if (challenge) {
          const extra = await this.onPaymentRequired(challenge)
          if (extra && Object.keys(extra).length > 0) {
            paymentHeaders = extra
            continue
          }
        }
      }

      const err = this.toError(res, json, url, spec.method)
      if (err.code === 'RATE_LIMITED' && attempt < this.maxRetries) {
        const waitMs = (err.retryAfter ?? 1) * 1000
        if (waitMs <= this.maxRetryDelayMs) {
          await sleep(waitMs)
          continue
        }
      }
      throw err
    }
  }

  /** Reads the body too: the timeout, the caller's signal or the network can still stop it after the headers. */
  private async send(
    url: string,
    spec: RequestSpec,
    headers: Record<string, string>,
    body: string | undefined,
  ): Promise<{ res: Response; text: string }> {
    const timeout = AbortSignal.timeout(spec.timeoutMs ?? this.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const signal = spec.signal ? AbortSignal.any([spec.signal, timeout]) : timeout
    let res: Response | undefined
    try {
      res = await this.fetchImpl(url, { method: spec.method, headers, body, signal, redirect: 'error' })
      return { res, text: await res.text() }
    } catch (cause) {
      const timedOut = timeout.aborted && !spec.signal?.aborted
      throw new OctioError({
        status: res?.status ?? 0,
        code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut
          ? `${spec.method} ${url} timed out`
          : `${spec.method} ${url} failed: ${(cause as Error)?.message ?? String(cause)}`,
        requestId: res?.headers.get('x-request-id') ?? undefined,
        cause,
      })
    }
  }

  private parseJson(res: Response, text: string): unknown {
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      if (res.ok) {
        throw new OctioError({
          status: res.status,
          code: 'BAD_RESPONSE',
          message: 'Response is not JSON',
          requestId: res.headers.get('x-request-id') ?? undefined,
        })
      }
      return null
    }
  }

  private toError(res: Response, json: unknown, url: string, method: HttpMethod): OctioError {
    const requestId = res.headers.get('x-request-id') ?? undefined
    const retryRaw = res.headers.get('retry-after')
    const retryAfter = retryRaw !== null && /^\d+$/.test(retryRaw.trim()) ? Number(retryRaw) : undefined
    const errObj =
      json && typeof json === 'object' && 'error' in json && json.error && typeof json.error === 'object'
        ? (json.error as Record<string, unknown>)
        : null
    if (errObj && typeof errObj.code === 'string') {
      return new OctioError({
        status: res.status,
        code: errObj.code,
        message: typeof errObj.message === 'string' ? errObj.message : errObj.code,
        fields: (errObj.fields as Record<string, string> | undefined) ?? undefined,
        callId: typeof errObj.call_id === 'string' ? errObj.call_id : undefined,
        requestId: (typeof errObj.request_id === 'string' ? errObj.request_id : undefined) ?? requestId,
        retryAfter,
      })
    }
    if (res.status === 402) {
      const challenge = readPaymentChallenge(res.headers, json, { method, url })
      if (challenge) {
        return new OctioError({
          status: 402,
          code: 'PAYMENT_REQUIRED',
          message: this.apiKey
            ? 'Payment required'
            : 'Payment required: set an API key, or pass onPaymentRequired to pay with x402',
          requestId,
          details: challenge,
        })
      }
    }
    return new OctioError({
      status: res.status,
      code: res.status === 429 ? 'RATE_LIMITED' : 'BAD_RESPONSE',
      message: `${method} ${url}: HTTP ${res.status}`,
      requestId,
      retryAfter,
    })
  }
}

/**
 * Builds the exact Sign-In with Ethereum message that POST /v1/auth/keys accepts (llms.txt section 1).
 * `address` must be EIP-55 checksummed (viem's `account.address` is). `issuedAt` is the server's
 * `issued_at` from GET /v1/auth/nonce, copied verbatim. Lines end in LF, no trailing newline.
 */
export function siweMessage(args: {
  address: string
  nonce: string
  issuedAt: string
  /** A key that can also publish APIs (section 4 of llms.txt). Default false. */
  canPublish?: boolean
  /** Defaults to www.octio.xyz / https://www.octio.xyz; only change for a self-hosted Octio. */
  domain?: string
  uri?: string
  chainId?: number
}): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(args.address)) {
    throw new OctioError({
      status: 0,
      code: 'VALIDATION_FAILED',
      message: 'address must be 0x followed by 40 hex characters (EIP-55 checksummed)',
      fields: { address: 'invalid' },
    })
  }
  const statement = args.canPublish ? 'Create an Octio API key that can publish' : 'Create an Octio API key'
  return [
    `${args.domain ?? 'www.octio.xyz'} wants you to sign in with your Ethereum account:`,
    args.address,
    '',
    statement,
    '',
    `URI: ${args.uri ?? 'https://www.octio.xyz'}`,
    'Version: 1',
    `Chain ID: ${args.chainId ?? 4663}`,
    `Nonce: ${args.nonce}`,
    `Issued At: ${args.issuedAt}`,
  ].join('\n')
}
