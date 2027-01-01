/** Error codes the Octio API returns in `{"error": {"code"}}` (llms.txt, "Errors"). */
export type OctioErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'NO_AGENT_ACCOUNT'
  | 'VALIDATION_FAILED'
  | 'INVALID_PARAMS'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'LENGTH_REQUIRED'
  | 'RATE_LIMITED'
  | 'INSUFFICIENT_BALANCE'
  | 'DAILY_CAP_REACHED'
  | 'KEY_DAILY_CAP_REACHED'
  | 'PRICE_EXCEEDS_MAX_COST'
  | 'PAYMENT_REQUIRED'
  | 'DUPLICATE_REQUEST'
  | 'CONFLICT'
  | 'ENDPOINT_NOT_FOUND'
  | 'ENDPOINT_PAUSED'
  | 'UPSTREAM_ERROR'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_TOO_LARGE'
  | 'UPSTREAM_INVALID_JSON'
  | 'UPSTREAM_SCHEMA_MISMATCH'
  | 'UPSTREAM_SUSPICIOUS_CONTENT'
  | 'FREE_TIER_LIMIT'
  | 'FREE_TIER_PAUSED'
  | 'FEATURE_DISABLED'
  | 'LLM_UNAVAILABLE'
  | 'EXCHANGE_PAUSED'
  | 'INSUFFICIENT_LIQUIDITY'
  | 'INTERNAL'
  /** Client-side: no complete Octio response (network error, timeout, non-JSON body). A paid call may still be charged. */
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'BAD_RESPONSE'

/** Codes after which the call was not charged (the hold was released or never taken). */
const NOT_CHARGED = new Set<string>([
  'UNAUTHORIZED',
  'VALIDATION_FAILED',
  'INVALID_PARAMS',
  'INSUFFICIENT_BALANCE',
  'DAILY_CAP_REACHED',
  'KEY_DAILY_CAP_REACHED',
  'PRICE_EXCEEDS_MAX_COST',
  'PAYMENT_REQUIRED',
  'DUPLICATE_REQUEST',
  'ENDPOINT_NOT_FOUND',
  'ENDPOINT_PAUSED',
  'RATE_LIMITED',
  'UPSTREAM_ERROR',
  'UPSTREAM_TIMEOUT',
  'UPSTREAM_TOO_LARGE',
  'UPSTREAM_INVALID_JSON',
  'UPSTREAM_SCHEMA_MISMATCH',
  'UPSTREAM_SUSPICIOUS_CONTENT',
])

export class OctioError extends Error {
  override readonly name = 'OctioError'
  /** HTTP status (0 when no response arrived). */
  readonly status: number
  readonly code: OctioErrorCode | (string & {})
  /** Field path -> message, for VALIDATION_FAILED and INVALID_PARAMS. */
  readonly fields: Record<string, string> | undefined
  /** On DUPLICATE_REQUEST: the call that already used this Idempotency-Key. */
  readonly callId: string | undefined
  /** X-Request-Id of the response; quote it to support. */
  readonly requestId: string | undefined
  /** Seconds to wait, from Retry-After on 429. */
  readonly retryAfter: number | undefined
  /** Extra context: the x402 challenge on PAYMENT_REQUIRED. */
  readonly details: unknown

  constructor(init: {
    status: number
    code: string
    message: string
    fields?: Record<string, string>
    callId?: string
    requestId?: string
    retryAfter?: number
    details?: unknown
    cause?: unknown
  }) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause })
    this.status = init.status
    this.code = init.code
    this.fields = init.fields
    this.callId = init.callId
    this.requestId = init.requestId
    this.retryAfter = init.retryAfter
    this.details = init.details
  }

  /** The balance or limits stopped the call: fund the account or raise the limit. */
  get isPaymentProblem(): boolean {
    return (
      this.code === 'INSUFFICIENT_BALANCE' ||
      this.code === 'DAILY_CAP_REACHED' ||
      this.code === 'KEY_DAILY_CAP_REACHED' ||
      this.code === 'PRICE_EXCEEDS_MAX_COST' ||
      this.code === 'PAYMENT_REQUIRED'
    )
  }

  /** The provider failed; the call was not charged and may succeed later. */
  get isUpstream(): boolean {
    return this.code.startsWith('UPSTREAM_')
  }

  /** The API documents this outcome as not charged. */
  get notCharged(): boolean {
    return NOT_CHARGED.has(this.code)
  }

  /** A short line for an LLM: code, message and which fields were wrong. */
  toAgentString(): string {
    const fields = this.fields
      ? ' Fields: ' +
        Object.entries(this.fields)
          .map(([k, v]) => `${k}: ${v}`)
          .join('; ')
      : ''
    const charged = this.notCharged ? ' (not charged)' : ''
    return `Octio error ${this.code}${charged}: ${this.message}${fields}`
  }
}

export function isOctioError(err: unknown, code?: OctioErrorCode): err is OctioError {
  return err instanceof OctioError && (code === undefined || err.code === code)
}
