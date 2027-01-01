// Writes octio/references/endpoints.md from ../catalog/house-endpoints.json. Run: node scripts/endpoints-md.mjs
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const snap = JSON.parse(
  await readFile(fileURLToPath(new URL('../../catalog/house-endpoints.json', import.meta.url)), 'utf8'),
)

const fmtType = (p) => {
  if (Array.isArray(p.enum)) return p.enum.map((v) => `\`${v}\``).join(' \\| ')
  const t = Array.isArray(p.type) ? p.type.join(' or ') : p.type
  const range = []
  if (p.minimum !== undefined || p.maximum !== undefined) range.push(`${p.minimum ?? ''}–${p.maximum ?? ''}`)
  if (p.maxLength !== undefined) range.push(`max ${p.maxLength} chars`)
  return `${t}${range.length ? ` (${range.join(', ')})` : ''}`
}
const clean = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim()

let md = `# Octio house endpoints

Generated from the live catalog (${snap.source}) on ${snap.fetched_at.slice(0, 10)}. The catalog is the source of
truth: \`GET https://www.octio.xyz/v1/catalog/<slug>\` (or MCP \`get_endpoint\` with \`detail: "full"\`) gives the current
params, response schema, price and an example. This file does not copy prices. Failed calls are not charged.
A health check can pause an endpoint for a while: the catalog then shows \`health: "paused"\` and a call fails with
\`ENDPOINT_PAUSED\` (not charged). This list holds every endpoint that was listed, paused or not.

Call over HTTP: \`<METHOD> https://www.octio.xyz/v1<path>\` with \`Authorization: Bearer <key>\`. GET params go in the
query string, POST params in a JSON body. Over MCP: \`call_endpoint\` with \`endpoint\` = the path or slug and
\`params\` = the object below.

`
function freeCallCatalogLine(endpoint) {
  if (!endpoint.free_calls) return ''
  const pause =
    endpoint.slug === 'ask'
      ? "unless free calls are paused or free /ask is stopped because the gateway balance is low or the day's ask budget is spent"
      : 'unless free calls are paused'
  return ` Free while this account's one free-call counter is under this endpoint's free_calls in the catalog, ${pause}. The counter is per account, not per key, and is shared by every endpoint that lists free calls, including /ask.`
}

for (const e of snap.endpoints) {
  md += `## ${e.method} ${e.path}\n\n`
  const free = freeCallCatalogLine(e)
  md += `Slug \`${e.slug}\`.${free} Price: see the live catalog, \`GET https://www.octio.xyz/v1/catalog/${e.slug}\`. ${clean(e.description)}\n\n`
  const props = e.params_schema?.properties ?? {}
  const required = new Set(e.params_schema?.required ?? [])
  const keys = Object.keys(props)
  if (keys.length) {
    md += `| Param | Type | Req | Default | Notes |\n| --- | --- | --- | --- | --- |\n`
    for (const k of keys) {
      const p = props[k]
      md += `| \`${k}\` | ${fmtType(p)} | ${required.has(k) ? 'yes' : ''} | ${p.default !== undefined ? `\`${JSON.stringify(p.default)}\`` : ''} | ${clean(p.description)} |\n`
    }
    md += '\n'
  } else md += 'No params.\n\n'
  if (e.example_params) {
    md += `Example params: \`${JSON.stringify(e.example_params)}\`\n\n`
  }
}
await writeFile(fileURLToPath(new URL('../octio/references/endpoints.md', import.meta.url)), md)
console.log('wrote octio/references/endpoints.md')
