import { z } from 'zod'

// Enums copied from the live Octio catalog (GET https://www.octio.xyz/v1/catalog/<slug>), 2026-11-16.
const MARKET_SYMBOLS = [
  'BTC',
  'ETH',
  'SOL',
  'XRP',
  'HYPE',
  'BNB',
  'DOGE',
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'MU',
  'COIN',
  'MSTR',
  'HOOD',
  'PLTR',
  'INTC',
  'TSM',
  'SOFTBANK',
  'KIOXIA',
  'SP500',
  'XYZ100',
  'JP225',
  'GOLD',
  'SILVER',
  'CL',
  'BRENTOIL',
  'NATGAS',
  'JPY',
  'EUR',
] as const
const INTERVALS = ['15m', '1h', '4h', '1d', '1w'] as const
const INSIDER_SYMBOLS = [
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'META',
  'TSLA',
  'AMD',
  'MU',
  'COIN',
  'MSTR',
  'HOOD',
  'PLTR',
  'INTC',
] as const
const CHAINS = ['robinhood', 'base'] as const
const address = z.string().length(42).describe('0x followed by 40 hex characters (lowercase or EIP-55)')

export const SearchEndpointsSchema = z
  .object({
    query: z.string().max(200).optional().describe('Free-text search, e.g. "rsi", "insider", "simulate"'),
    limit: z.number().int().min(1).max(50).optional().describe('How many results (default 20)'),
  })
  .strict()

export const CallEndpointSchema = z
  .object({
    endpoint: z
      .string()
      .min(1)
      .max(200)
      .describe('Catalog slug ("markets-indicator") or path ("/markets/indicator")'),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('The endpoint params, e.g. {"symbol": "BTC"}'),
    maxCost: z.string().max(20).optional().describe('Most CREDIT this call may charge, e.g. "0.01"'),
  })
  .strict()

export const MarketSnapshotSchema = z
  .object({
    symbol: z.enum(MARKET_SYMBOLS).describe('Crypto, US or Japan stock, index, commodity or currency symbol'),
    interval: z.enum(INTERVALS).optional().describe('Candle interval (default 4h)'),
  })
  .strict()

export const MarketIndicatorSchema = z
  .object({
    symbol: z.enum(MARKET_SYMBOLS),
    indicator: z.enum(['rsi', 'ema', 'sma', 'macd', 'bbands', 'atr', 'stoch']),
    interval: z.enum(INTERVALS).optional().describe('Candle interval (default 4h)'),
    period: z.number().int().min(2).max(200).optional().describe('Look-back length (rsi 14, ema 20, ...)'),
    limit: z.number().int().min(1).max(200).optional().describe('1 = latest value; more = a series'),
  })
  .strict()

export const MarketScanSchema = z
  .object({
    sort: z
      .enum([
        'rsi_asc',
        'rsi_desc',
        'change_24h_desc',
        'change_24h_asc',
        'funding_desc',
        'funding_asc',
        'volume_desc',
        'open_interest_desc',
        'atr_pct_desc',
      ])
      .optional(),
    interval: z.enum(INTERVALS).optional(),
    asset_class: z.enum(['crypto', 'stock', 'index', 'commodity', 'currency']).optional(),
    rsi_below: z.number().min(0).max(100).optional(),
    rsi_above: z.number().min(0).max(100).optional(),
    limit: z.number().int().min(1).max(34).optional(),
  })
  .strict()

export const InsiderTradesSchema = z
  .object({
    symbol: z.enum(INSIDER_SYMBOLS),
    type: z.enum(['buy', 'sell', 'all']).optional(),
    days: z.number().int().min(1).max(365).optional().describe('Filings in the last N days (default 90)'),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict()

export const RobinhoodPremiumSchema = z
  .object({
    symbol: z.string().min(1).max(16).describe('Any Robinhood stock token symbol, e.g. NVDA, TSLA or SPY'),
    sizes_usd: z.string().min(3).max(64).optional().describe('Comma-separated USD sizes, e.g. "1000,10000"'),
  })
  .strict()

export const SimulateTransactionSchema = z
  .object({
    chain: z.enum(CHAINS).optional().describe('robinhood (4663) or base (8453); default robinhood'),
    from: address.describe('The sender'),
    to: address.describe('The contract or account called'),
    data: z.string().max(131074).optional().describe('0x-prefixed call data'),
    value: z.string().max(80).optional().describe('Native value in wei'),
  })
  .strict()

export const ExplainTransactionSchema = z
  .object({
    chain: z.enum(CHAINS).optional(),
    hash: z.string().length(66).describe('Transaction hash'),
  })
  .strict()
