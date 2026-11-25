// x402 support hook. Octio's per-call x402 payments (USDC on Base) are built but switched off in
// production, so nothing here is needed today. When they are on, a request sent WITHOUT an API key
// to a payable endpoint gets HTTP 402 with a challenge; the client hands it to `onPaymentRequired`,
// which signs a payment with whatever wallet library you use and returns the header(s) to retry with.
// A request with an API key is never offered x402 (key + payment header is a 400).

import type { HttpMethod } from './types.js'

export interface PaymentChallenge {
  /** 2 when the PAYMENT-REQUIRED header was present, else 1 (challenge in the body). */
  x402Version: number
  /** The payment options the server accepts (scheme, network, amount or maxAmountRequired, asset, payTo, ...). */
  accepts: unknown[]
  /** Decoded PAYMENT-REQUIRED header (v2), or null. */
  header: unknown
  /** The parsed 402 body (v1 challenge), or null. */
  body: unknown
  /** The request that was refused. */
  request: { method: HttpMethod; url: string }
}

/**
 * Return the headers to retry with, for example `{ 'PAYMENT-SIGNATURE': encodeX402Header(payload) }`
 * (v2) or `{ 'X-PAYMENT': ... }` (v1). Return null to give up (the client throws PAYMENT_REQUIRED).
 */
export type PaymentRequiredHandler = (
  challenge: PaymentChallenge,
) => Promise<Record<string, string> | null | undefined> | Record<string, string> | null | undefined

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

function fromBase64(b64: string): string {
  const bin = atob(b64.trim())
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

/** x402 header values are standard base64 of JSON. */
export function encodeX402Header(value: unknown): string {
  return toBase64(JSON.stringify(value))
}

export function decodeX402Header(value: string): unknown {
  return JSON.parse(fromBase64(value))
}

/** Reads an x402 challenge from a 402 response, or returns null when the 402 is an ordinary Octio error. */
export function readPaymentChallenge(
  headers: Headers,
  body: unknown,
  request: PaymentChallenge['request'],
): PaymentChallenge | null {
  const raw = headers.get('payment-required')
  let header: unknown = null
  if (raw) {
    try {
      header = decodeX402Header(raw)
    } catch {
      header = null
    }
  }
  const bodyObj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  const bodyIsChallenge = bodyObj !== null && typeof bodyObj.x402Version === 'number'
  if (header === null && !bodyIsChallenge) return null
  const fromHeader =
    header && typeof header === 'object' ? (header as Record<string, unknown>).accepts : undefined
  const accepts = Array.isArray(fromHeader)
    ? fromHeader
    : bodyIsChallenge && Array.isArray(bodyObj.accepts)
      ? bodyObj.accepts
      : []
  return {
    x402Version: header !== null ? 2 : (bodyObj?.x402Version as number),
    accepts,
    header,
    body: bodyIsChallenge ? bodyObj : null,
    request,
  }
}
